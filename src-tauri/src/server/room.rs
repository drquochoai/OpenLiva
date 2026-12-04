// Room: điều phối một phiên dịch.
// Một vòng sự kiện (kênh RoomEv) nhận sự kiện của các luồng nhà cung cấp + kết quả dịch chữ;
// một bộ nhịp 20 ms thay cho các setTimeout/setInterval của bản JS (hạn chót lưu trong Inner).
// Không giữ khoá Inner qua await: thao tác bất đồng bộ (mở luồng, dừng, chuyển nhà cung cấp, resync) chạy ngoài khoá.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde_json::{json, Map, Value};
use tokio::sync::mpsc;
use unicode_normalization::UnicodeNormalization;

use crate::server::audio::lag_tracker::{LagKind, LagReading, LagTuning, LaneLagTracker, SourceActivity};
use crate::server::audio::silence_gate::{SilenceGate, SilenceGateOptions};
use crate::server::caption_hub::{audio_batch_ms, CaptionHub};
use crate::server::config::AppConfig;
use crate::server::errors::{describe, Failure, Res};
use crate::server::gemini::live::{asr_config, voice_config, GeminiLive};
use crate::server::gemini::translate::{TranslateRequest, TranslateResult, Translator};
use crate::server::key_pool::KeyPool;
use crate::server::latency_export::{export_latency, list_sessions, ExportFormat, ExportResult};
use crate::server::latency_stats::{parse_listener_stats, LatencyStats};
use crate::server::live::driver::{self, DriverOptions, Provider, SpeechStream, StreamEvent};
use crate::server::logger::{on_log, print_box, Level, Logger};
use crate::server::openai::chat::OpenAIChat;
use crate::server::openai::realtime::{openai_target_lang, OpenAIRealtime, OPENAI_TRANSLATE_MODEL};
use crate::server::pipeline::segmenter::{Segment, Segmenter, SegmenterOptions};
use crate::server::quota_router::QuotaRouter;
use crate::server::recorder::{RecordingManager, RecordingSettings, SessionInfo, SessionRecorder};
use crate::server::secrets::mask_key;
use crate::server::soniox::context::{build_soniox_context, soniox_lang, SonioxContextResult};
use crate::server::soniox::stream::{SonioxConfig, SonioxStream};
use crate::server::store::{parse_translation, SettingsStore};
use crate::server::usage_ledger::{KeyUsage, UsageCounters, UsageLedger};
use crate::shared::events::{Mode, RoomState, TranslationSettings, UsageSnapshot};
use crate::shared::glossary::{asr_vocabulary, relevant_terms, MAX_TERMS_PER_REQUEST};
use crate::shared::languages::{language_name_vi, same_language};
use crate::shared::pricing::*;
use crate::shared::providers::{capable, glossary_support, pipeline_of, provider_order, ProviderFallbackInfo, ProviderId};
use crate::shared::text_models::{is_gemma, TextProvider};
use crate::util::{iso, kfmt, mmss, now_ms, perf_ms, usd, wall};

const LOG: Logger = Logger::new("room");
const PARTIAL_MIN_INTERVAL_MS: i64 = 200;
const ECHO_WINDOW_MS: i64 = 45_000;
const ECHO_MIN_CHARS: usize = 16;
const SOURCE_STALL_MS: i64 = 8000;
const LAG_TICK_MS: i64 = 250;
const RESYNC_HOLD_MS: f64 = 6000.0;
const RESYNC_FORCE_MS: f64 = 15_000.0;
const RESYNC_PAUSE_MS: f64 = 250.0;
const RESYNC_COOLDOWN_MS: f64 = 45_000.0;

fn voice_seg() -> SegmenterOptions {
    SegmenterOptions { idle_flush_ms: 2000.0, ..Default::default() }
}
fn soniox_seg() -> SegmenterOptions {
    SegmenterOptions { idle_flush_ms: 1500.0, ..Default::default() }
}
fn input_seg() -> SegmenterOptions {
    SegmenterOptions { clause_chars: Some(90), ..Default::default() }
}

const MOCK_EN: [&str; 4] = [
    "Good morning everyone, and welcome to the annual conference.",
    "Today we will discuss new approaches in minimally invasive cardiac surgery.",
    "The thirty-day mortality was below two percent in our cohort.",
    "Please note that these results are still preliminary.",
];
const MOCK_VI: [&str; 4] = [
    "Chào buổi sáng tất cả mọi người, chào mừng đến với hội nghị thường niên.",
    "Hôm nay chúng ta sẽ thảo luận các hướng tiếp cận mới trong phẫu thuật tim ít xâm lấn.",
    "Tỷ lệ tử vong trong 30 ngày dưới hai phần trăm trong nhóm bệnh nhân của chúng tôi.",
    "Xin lưu ý rằng các kết quả này vẫn còn là sơ bộ.",
];

const GRAY: &str = "\x1b[90m";
const GREEN: &str = "\x1b[32m";
const CYAN: &str = "\x1b[36m";
const BOLD: &str = "\x1b[1m";
const RESET: &str = "\x1b[0m";
fn paint(c: &str, s: &str) -> String {
    format!("{c}{s}{RESET}")
}

#[derive(Clone, Copy)]
struct CueTiming {
    start: i64,
    end: i64,
}

struct Lane {
    sid: u64,
    name: String,
    target: String,
    provider: ProviderId,
    stream: SpeechStream,
    temp: String,
    segmenter: Segmenter,
    partial_revision: u64,
    last_partial_at: i64,
    partial_due: Option<i64>,
}

struct AsrStream {
    sid: u64,
    name: String,
    provider: ProviderId,
    stream: SpeechStream,
}

struct LaneLag {
    tracker: LaneLagTracker,
    reading: LagReading,
    at: f64,
    over_since: f64,
    last_resync_at: f64,
    resyncing: bool,
}

struct EngineCost {
    since: i64,
    audio_at: f64,
    per_audio_s: f64,
    per_wall_s: f64,
}

#[derive(Default)]
struct TrChain {
    next_assign: u64,
    next_emit: u64,
    pending: BTreeMap<u64, Option<(TranslateResult, SegInfo)>>,
}

#[derive(Clone)]
struct SegInfo {
    id: String,
    language: Option<String>,
    text: String,
    timing: CueTiming,
}

enum RoomEv {
    Stream { sid: u64, ev: StreamEvent },
    Translated { epoch: u64, target: String, seq: u64, res: Option<(TranslateResult, SegInfo)> },
}

struct Inner {
    state: RoomState,
    translation: TranslationSettings,
    session_id: Option<String>,
    source_epoch: u64,
    muted: bool,
    lanes: Vec<Lane>,
    asr: Option<AsrStream>,
    source_sid: Option<u64>,
    input_segmenter: Option<Segmenter>,
    gate: Option<SilenceGate>,
    context: Vec<String>,
    tr_chains: HashMap<String, TrChain>,
    started_at: i64,
    usage: UsageSnapshot,
    minute_index: u64,
    last_minute: UsageCounters,
    peak_viewers: usize,
    peak_listeners: usize,
    session_targets: Vec<String>,
    session_models: Vec<String>,
    reconnecting: Vec<String>,
    provider: Option<ProviderId>,
    fallbacks: Vec<ProviderId>,
    switching: bool,
    engine_cost: Option<EngineCost>,
    key_usage: Vec<KeyUsage>,
    engine_keys: HashMap<String, (ProviderId, String)>,
    last_audio_at: i64,
    source_connected: bool,
    recent_texts: Vec<(Vec<u16>, i64, bool)>,
    echo_count: u64,
    dup_count: u64,
    last_echo_warn_at: i64,
    budget_warned: bool,
    rec: Option<SessionRecorder>,
    latency: LatencyStats,
    src_activity: Option<SourceActivity>,
    lane_lag: BTreeMap<String, LaneLag>,
    lag_ticks: u64,
    preferred_provider: Option<ProviderId>,
    provider_fallback: Option<ProviderFallbackInfo>,
    last_provider_failure: String,
    manual_target: Option<ProviderId>,
    delayed: Vec<(i64, u64, Value)>,
    // Hạn chót thay cho setInterval/setTimeout.
    usage_next: Option<i64>,
    lag_next: Option<i64>,
    minute_next: Option<i64>,
    test_warn_at: Option<i64>,
    test_stop_at: Option<i64>,
    mock_next: Option<i64>,
    mock_i: usize,
    mock_audio_next: Option<i64>,
    mock_audio_n: u64,
}

pub struct RoomDeps {
    pub config: Arc<AppConfig>,
    pub pools: HashMap<ProviderId, Arc<KeyPool>>,
    pub store: Arc<Mutex<SettingsStore>>,
    pub ledger: Option<Arc<UsageLedger>>,
    pub recordings: Option<Arc<RecordingManager>>,
    pub quota_dir: Option<PathBuf>,
    pub latency_dir: Option<PathBuf>,
    pub client: reqwest::Client,
}

pub struct Room {
    pub id: &'static str,
    pub hub: Arc<CaptionHub>,
    pub text_quota: Arc<QuotaRouter>,
    translator: Arc<Translator>,
    config: Arc<AppConfig>,
    pools: HashMap<ProviderId, Arc<KeyPool>>,
    empty_pool: Arc<KeyPool>,
    store: Arc<Mutex<SettingsStore>>,
    ledger: Option<Arc<UsageLedger>>,
    recordings: Option<Arc<RecordingManager>>,
    inner: Mutex<Inner>,
    ev_tx: mpsc::UnboundedSender<RoomEv>,
    next_sid: AtomicU64,
    inflight: Arc<AtomicUsize>,
    op: tokio::sync::Mutex<()>,
}

fn empty_usage() -> UsageSnapshot {
    UsageSnapshot {
        note: "Token Live và token dịch: số Google trả về. Chi phí: ƯỚC TÍNH theo bảng giá paid tier; free tier không tính phí. Giây audio tính cho một luồng.".into(),
        ..Default::default()
    }
}

/// Chuẩn hoá để so trùng/vọng: chữ thường, NFC, bỏ dấu câu/ký hiệu.
pub fn normalize_for_echo(s: &str) -> String {
    static PS: Lazy<Regex> = Lazy::new(|| Regex::new(r"[\p{P}\p{S}]").unwrap());
    static WS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
    let n: String = s.to_lowercase().nfc().collect();
    WS.replace_all(&PS.replace_all(&n, " "), " ").trim().to_string()
}

/// Hệ số Dice trên cặp ký tự (đơn vị UTF-16 như bản JS).
pub fn similarity(a: &[u16], b: &[u16]) -> f64 {
    if a == b {
        return 1.0;
    }
    if a.len() < 2 || b.len() < 2 {
        return 0.0;
    }
    let mut grams: HashMap<(u16, u16), i32> = HashMap::new();
    for w in a.windows(2) {
        *grams.entry((w[0], w[1])).or_insert(0) += 1;
    }
    let mut hit = 0;
    for w in b.windows(2) {
        if let Some(n) = grams.get_mut(&(w[0], w[1])) {
            if *n > 0 {
                *n -= 1;
                hit += 1;
            }
        }
    }
    (2 * hit) as f64 / (a.len() + b.len() - 2) as f64
}

fn is_running_state(s: RoomState) -> bool {
    matches!(s, RoomState::Running | RoomState::Paused | RoomState::Preparing | RoomState::GoogleDisconnected | RoomState::SourceLost)
}

impl Room {
    pub fn new(deps: RoomDeps) -> Arc<Room> {
        let (translation, style) = {
            let s = deps.store.lock();
            (s.get().translation.clone(), s.get().style.clone())
        };
        let hub = CaptionHub::new("main", style);
        let pools = deps.pools.clone();
        let empty = Arc::new(KeyPool::new(vec![], 1, 0));
        let (p2, e2) = (pools.clone(), empty.clone());
        let store2 = deps.store.clone();
        let text_quota = QuotaRouter::new(
            Arc::new(move |p| {
                let id = if p == TextProvider::Openai { ProviderId::Openai } else { ProviderId::Google };
                p2.get(&id).unwrap_or(&e2).entries()
            }),
            Arc::new(move || store2.lock().get().text_routing.clone()),
            deps.quota_dir.clone(),
        );
        let openai = Arc::new(OpenAIChat::new(&deps.config.openai_api_url, deps.client.clone()));
        let translator = Arc::new(Translator::new(text_quota.clone(), deps.client.clone(), openai));
        let (ev_tx, ev_rx) = mpsc::unbounded_channel();
        let room = Arc::new(Room {
            id: "main",
            hub: hub.clone(),
            text_quota,
            translator,
            config: deps.config.clone(),
            pools,
            empty_pool: empty,
            store: deps.store.clone(),
            ledger: deps.ledger.clone(),
            recordings: deps.recordings.clone(),
            inner: Mutex::new(Inner {
                state: RoomState::Idle,
                translation,
                session_id: None,
                source_epoch: 0,
                muted: false,
                lanes: vec![],
                asr: None,
                source_sid: None,
                input_segmenter: None,
                gate: None,
                context: vec![],
                tr_chains: HashMap::new(),
                started_at: 0,
                usage: empty_usage(),
                minute_index: 0,
                last_minute: UsageCounters::default(),
                peak_viewers: 0,
                peak_listeners: 0,
                session_targets: vec![],
                session_models: vec![],
                reconnecting: vec![],
                provider: None,
                fallbacks: vec![],
                switching: false,
                engine_cost: None,
                key_usage: vec![],
                engine_keys: HashMap::new(),
                last_audio_at: 0,
                source_connected: false,
                recent_texts: vec![],
                echo_count: 0,
                dup_count: 0,
                last_echo_warn_at: 0,
                budget_warned: false,
                rec: None,
                latency: LatencyStats::new(deps.latency_dir.clone()),
                src_activity: None,
                lane_lag: BTreeMap::new(),
                lag_ticks: 0,
                preferred_provider: None,
                provider_fallback: None,
                last_provider_failure: String::new(),
                manual_target: None,
                delayed: vec![],
                usage_next: None,
                lag_next: None,
                minute_next: None,
                test_warn_at: None,
                test_stop_at: None,
                mock_next: None,
                mock_i: 0,
                mock_audio_next: None,
                mock_audio_n: 0,
            }),
            ev_tx,
            next_sid: AtomicU64::new(1),
            inflight: Arc::new(AtomicUsize::new(0)),
            op: tokio::sync::Mutex::new(()),
        });
        // Nhật ký → bảng operator.
        let hub_log = hub.clone();
        on_log(Arc::new(move |level, message| {
            if level == Level::Debug {
                return;
            }
            hub_log.publish_operator(&hub_log.envelope("log", json!({ "level": level.as_str(), "message": message })));
        }));
        {
            let g = room.inner.lock();
            room.publish_status(&g, None);
        }
        room.spawn_loops(ev_rx);
        room
    }

    fn spawn_loops(self: &Arc<Self>, mut ev_rx: mpsc::UnboundedReceiver<RoomEv>) {
        let weak = Arc::downgrade(self);
        tokio::spawn(async move {
            while let Some(ev) = ev_rx.recv().await {
                let Some(room) = weak.upgrade() else { return };
                room.on_event(ev);
            }
        });
        let weak = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut iv = tokio::time::interval(Duration::from_millis(20));
            iv.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                iv.tick().await;
                let Some(room) = weak.upgrade() else { return };
                room.on_tick();
            }
        });
    }

    fn pool_for(&self, p: ProviderId) -> Arc<KeyPool> {
        self.pools.get(&p).cloned().unwrap_or_else(|| self.empty_pool.clone())
    }

    // ───────────────────────── trạng thái ─────────────────────────

    pub fn get_state(&self) -> Value {
        let g = self.inner.lock();
        json!({
            "state": g.state.as_str(),
            "mode": g.translation.mode.as_str(),
            "translation": g.translation,
            "provider": g.provider.map(|p| p.as_str()),
            "fallbacks": g.fallbacks.iter().map(|p| p.as_str()).collect::<Vec<_>>(),
            "providerFallback": g.provider_fallback,
            "muted": g.muted,
            "sessionId": g.session_id,
            "sourceEpoch": g.source_epoch,
            "startedAt": if g.started_at > 0 { json!(g.started_at) } else { Value::Null },
            "usage": g.usage,
            "viewers": self.hub.viewer_count(),
            "listeners": self.hub.listener_counts(),
        })
    }

    pub fn state(&self) -> RoomState {
        self.inner.lock().state
    }

    pub fn is_running(&self) -> bool {
        is_running_state(self.inner.lock().state)
    }

    pub fn translation(&self) -> TranslationSettings {
        self.inner.lock().translation.clone()
    }

    pub fn provider_fallback(&self) -> Option<ProviderFallbackInfo> {
        self.inner.lock().provider_fallback.clone()
    }

    pub fn recording_dir(&self) -> Option<PathBuf> {
        self.inner.lock().rec.as_ref().map(|r| r.dir().to_path_buf())
    }

    fn sync_ctx(&self, g: &Inner) {
        self.hub.set_ctx(g.session_id.clone(), g.source_epoch);
    }

    pub fn set_translation(&self, input: &Value) -> Res<TranslationSettings> {
        let next = parse_translation(input).map_err(|m| Failure::new("ZodError", m).with_code("INVALID"))?;
        let mut g = self.inner.lock();
        if is_running_state(g.state) {
            let cur = g.translation.clone();
            let same = next.mode == cur.mode && next.source_lang == cur.source_lang && next.targets == cur.targets;
            if !same {
                return Err(Failure::user("LOCKED_WHILE_RUNNING", "Đang dịch: hãy Dừng trước khi đổi chế độ hoặc ngôn ngữ."));
            }
            if next.silence_gate != cur.silence_gate {
                g.gate = if next.silence_gate { Some(self.make_gate()) } else { None };
            }
            if next.budget_usd != cur.budget_usd {
                g.budget_warned = false;
                LOG.info(format!("Trần chi phí phiên đổi thành {}.", if next.budget_usd > 0.0 { usd(next.budget_usd) } else { "không giới hạn".into() }));
            }
        }
        g.translation = next.clone();
        self.store.lock().update(|s| s.translation = next.clone());
        self.publish_status(&g, None);
        Ok(next)
    }

    fn provider_order_for(&self, mode: Mode) -> Vec<ProviderId> {
        let ps = self.store.lock().get().providers.clone();
        let order = provider_order(&ps, mode, |p| self.pool_for(p).size() > 0);
        if ps.auto_failover {
            order
        } else {
            order.into_iter().take(1).collect()
        }
    }

    fn can_failover(&self, g: &Inner) -> bool {
        !g.fallbacks.is_empty() && self.store.lock().get().providers.auto_failover
    }

    // ───────────────────────── bắt đầu / dừng ─────────────────────────

    pub async fn start(self: &Arc<Self>, input: Option<&Value>, test: bool) -> Res<()> {
        let _op = self.op.lock().await;
        let order;
        {
            let mut g = self.inner.lock();
            if is_running_state(g.state) {
                return Err(Failure::user("SESSION_RUNNING", "Phiên đang chạy. Hãy dừng trước khi bắt đầu phiên mới."));
            }
            let settings = match input {
                None => g.translation.clone(),
                Some(v) => parse_translation(v).map_err(|m| Failure::new("ZodError", m).with_code("INVALID"))?,
            };
            order = if settings.mode == Mode::Mock { vec![] } else { self.provider_order_for(settings.mode) };
            if settings.mode != Mode::Mock && order.is_empty() {
                return Err(Failure::user(
                    "NO_API_KEY",
                    if self.pool_for(ProviderId::Google).size() == 0 {
                        "Chưa có Google API key. Mở Admin → Cài đặt để dán key (hoặc dùng Chạy thử màn chiếu)."
                    } else {
                        "Không có nhà cung cấp nào bật, làm được chế độ này và có key. Mở Admin → Dịch → Nhà cung cấp."
                    },
                ));
            }
            if settings.mode == Mode::Text && !self.text_quota.has_slots(None) {
                return Err(Failure::user("NO_API_KEY", "Chế độ Thuật ngữ cần key cho bước dịch chữ: Google API key (model flash-lite) hoặc OpenAI key (model gpt-6-luna). Mở Admin → Cài đặt → API key; kiểm tra model đang bật ở Dịch → Thuật ngữ."));
            }
            g.translation = settings.clone();
            if settings.mode != Mode::Mock {
                self.store.lock().update(|s| s.translation = settings.clone());
            }
            let sid = uuid::Uuid::new_v4().to_string();
            g.session_id = Some(sid.clone());
            g.source_epoch += 1;
            self.sync_ctx(&g);
            g.usage = empty_usage();
            g.context.clear();
            g.tr_chains.clear();
            self.hub.clear_captions();
            g.reconnecting.clear();
            g.muted = false;
            g.last_audio_at = now_ms();
            g.recent_texts.clear();
            g.echo_count = 0;
            g.dup_count = 0;
            g.budget_warned = false;
            g.gate = if settings.mode != Mode::Mock && settings.silence_gate { Some(self.make_gate()) } else { None };
            g.lane_lag.clear();
            g.src_activity = if settings.mode == Mode::Voice { Some(SourceActivity::new(self.config.silence_threshold_dbfs, 16_000.0)) } else { None };
            if g.src_activity.is_some() && !test {
                g.latency.begin(&sid, settings.mode.as_str());
            }
            self.set_state(&mut g, RoomState::Preparing, None);
            g.delayed.clear();
            if settings.mode != Mode::Mock && !test {
                if let Some(rm) = &self.recordings {
                    let s = self.store.lock().get().recording.clone();
                    let rs = RecordingSettings {
                        enabled: s["enabled"].as_bool().unwrap_or(true),
                        source_audio: s["sourceAudio"].as_bool().unwrap_or(true),
                        voice_audio: s["voiceAudio"].as_bool().unwrap_or(true),
                    };
                    g.rec = rm.begin(SessionInfo { id: sid, mode: settings.mode.as_str().into(), targets: settings.targets.clone(), source_lang: settings.source_lang.clone() }, rs);
                }
            }
            g.session_models.clear();
            g.key_usage.clear();
            g.engine_keys.clear();
            g.preferred_provider = order.first().copied();
            g.provider_fallback = None;
            g.last_provider_failure.clear();
            g.manual_target = None;
        }
        let mode = self.inner.lock().translation.mode;
        let res = if mode == Mode::Mock {
            self.start_mock();
            Ok(())
        } else {
            self.start_engine(&order).await
        };
        match res {
            Ok(()) => {
                let mut g = self.inner.lock();
                let now = now_ms();
                g.started_at = now;
                self.arm_test_mode(&mut g);
                g.usage_next = Some(now + 2000);
                if g.src_activity.is_some() {
                    g.lag_next = Some(now + LAG_TICK_MS);
                }
                g.minute_index = 0;
                g.last_minute = UsageCounters::default();
                g.peak_viewers = self.hub.viewer_count();
                g.peak_listeners = 0;
                g.session_targets = g.translation.targets.clone();
                g.minute_next = Some(now + 60_000);
                self.set_state(&mut g, RoomState::Running, None);
                LOG.info(format!(
                    "Bắt đầu phiên {} → {}{} ({})",
                    g.translation.mode.as_str(),
                    g.translation.targets.join(", "),
                    g.provider.map(|p| format!(" · {}", p.name())).unwrap_or_default(),
                    g.session_id.clone().unwrap_or_default()
                ));
                Ok(())
            }
            Err(e) => {
                LOG.error(format!("Không thể bắt đầu: {}", describe(&e)));
                self.teardown().await;
                self.close_recording(&format!("lỗi: {}", describe(&e))).await;
                let mut g = self.inner.lock();
                self.set_state(&mut g, RoomState::Fatal, Some(&describe(&e)));
                Err(e)
            }
        }
    }

    pub async fn stop(self: &Arc<Self>, reason: &str) {
        let _op = self.op.lock().await;
        {
            let mut g = self.inner.lock();
            if matches!(g.state, RoomState::Idle | RoomState::Stopped) {
                return;
            }
            self.set_state(&mut g, RoomState::Stopping, None);
        }
        self.teardown().await;
        {
            let mut g = self.inner.lock();
            self.publish_usage(&mut g);
            LOG.info(format!("Đã dừng phiên ({reason}). Kết nối Google đã đóng."));
            self.close_session(&mut g, reason);
            g.latency.close();
        }
        self.close_recording(reason).await;
        let mut g = self.inner.lock();
        if g.translation.mode == Mode::Mock {
            g.translation = self.store.lock().get().translation.clone();
        }
        self.set_state(&mut g, RoomState::Stopped, if reason == "operator" { None } else { Some(reason) });
    }

    /// Dừng ở nền (gọi từ chỗ không await được).
    fn stop_later(self: &Arc<Self>, reason: String) {
        let r = self.clone();
        tokio::spawn(async move { r.stop(&reason).await });
    }

    async fn close_recording(&self, reason: &str) {
        let rec = self.inner.lock().rec.take();
        let Some(mut r) = rec else { return };
        let reason = reason.to_string();
        let dir = tokio::task::spawn_blocking(move || r.close(&reason)).await;
        match dir {
            Ok(d) => self.hub.publish_operator(&self.hub.envelope("recording.saved", json!({ "dir": d.to_string_lossy() }))),
            Err(e) => LOG.error(format!("Không đóng được bản ghi phiên: {e}")),
        }
    }

    pub fn set_muted(&self, muted: bool) {
        let mut g = self.inner.lock();
        g.muted = muted;
        if muted {
            self.for_each_stream(&g, |s| s.end_audio());
        }
        let st = if muted {
            RoomState::Paused
        } else if g.state == RoomState::Paused {
            RoomState::Running
        } else {
            g.state
        };
        self.set_state(&mut g, st, None);
    }

    pub fn set_style(&self, style: Value) {
        self.store.lock().update(|s| s.style = style.clone());
        self.hub.set_style(style);
    }

    // ───────────────────────── nguồn âm thanh ─────────────────────────

    pub fn on_audio(&self, pcm: Bytes) {
        let mut g = self.inner.lock();
        if !matches!(g.state, RoomState::Running | RoomState::GoogleDisconnected | RoomState::SourceLost) {
            return;
        }
        g.last_audio_at = now_ms();
        if g.state == RoomState::SourceLost {
            LOG.info("Nguồn âm thanh đã có lại → tiếp tục dịch.");
            let st = if g.reconnecting.is_empty() { RoomState::Running } else { RoomState::GoogleDisconnected };
            self.set_state(&mut g, st, None);
        }
        if g.muted {
            return;
        }
        let g = &mut *g;
        if let Some(act) = g.src_activity.as_mut() {
            let now = now_ms() as f64;
            act.push(&pcm, now);
            g.latency.set_source_speech_s(act.speech_s());
            g.latency.source_frame(&pcm, now);
        }
        if let Some(r) = g.rec.as_mut() {
            r.source_audio(&pcm);
        }
        let (frames, closed) = match g.gate.as_mut() {
            Some(gate) => {
                let o = gate.process(pcm);
                (o.frames, o.closed)
            }
            None => {
                g.usage.audio_seconds_sent += pcm.len() as f64 / 32000.0;
                (vec![pcm], false)
            }
        };
        for f in frames {
            self.for_each_stream(g, |s| s.send_pcm(f.clone()));
        }
        if closed {
            self.for_each_stream(g, |s| s.end_audio());
        }
    }

    pub fn on_source_state(&self, rms: f64, clipping: bool, track_state: &str) {
        self.hub.publish_operator(&self.hub.envelope("source.state", json!({ "rms": rms, "clipping": clipping, "track_state": track_state })));
        let mut g = self.inner.lock();
        if (track_state == "ended" || track_state == "none") && matches!(g.state, RoomState::Running | RoomState::GoogleDisconnected) {
            let none = track_state == "none";
            LOG.warn(if none { "Mất kết nối nguồn âm thanh (trang Admin đóng/tải lại hoặc rớt WebSocket)." } else { "Nguồn âm thanh đã kết thúc (tab/micro bị đóng)." });
            self.set_state(&mut g, RoomState::SourceLost, Some(if none { "Mất kết nối nguồn âm thanh" } else { "Nguồn âm thanh đã kết thúc" }));
            self.for_each_stream(&g, |s| s.end_audio());
        }
    }

    pub fn on_source_clock(&self, ct_server: f64, rtt_ms: Option<f64>, input_ms: Option<f64>) {
        self.inner.lock().latency.source_clock(now_ms() as f64, ct_server, rtt_ms, input_ms);
    }

    pub fn set_source_connected(&self, connected: bool) {
        let mut g = self.inner.lock();
        g.source_connected = connected;
        if connected {
            g.last_audio_at = now_ms();
        }
    }

    fn check_source_stall(&self, g: &mut Inner) {
        if g.state != RoomState::Running || g.muted || g.translation.mode == Mode::Mock {
            return;
        }
        if now_ms() - g.last_audio_at > SOURCE_STALL_MS {
            LOG.warn(format!("Không nhận được audio {} s{}.", SOURCE_STALL_MS / 1000, if g.source_connected { " (nguồn vẫn kết nối — trình duyệt bị treo/ngủ?)" } else { "" }));
            self.set_state(g, RoomState::SourceLost, Some("Không nhận được audio"));
        }
    }

    pub fn publish_mock_caption(&self, text: &str) {
        let mut g = self.inner.lock();
        let targets = g.translation.targets.clone();
        for t in targets {
            self.emit_caption(&mut g, &format!("m-{}-{}", now_ms(), t), None, &t, text, text, None);
        }
    }

    // ───────────────────────── nhà cung cấp ─────────────────────────

    async fn start_engine(self: &Arc<Self>, order: &[ProviderId]) -> Res<()> {
        let mut last_err = Failure::msg("Không có nhà cung cấp");
        for (i, &p) in order.iter().enumerate() {
            let streams = {
                let mut g = self.inner.lock();
                g.provider = Some(p);
                g.fallbacks = order[i + 1..].to_vec();
                g.engine_keys.clear();
                if g.translation.mode == Mode::Text {
                    self.build_text(&mut g, p)
                } else {
                    self.build_lanes(&mut g, p)
                }
            };
            let res = match streams {
                Err(e) => Err(e),
                Ok(list) => {
                    let results = futures_util::future::join_all(list.iter().map(|s| s.start())).await;
                    results.into_iter().find_map(|r| r.err()).map_or(Ok(()), Err)
                }
            };
            match res {
                Ok(()) => {
                    let mut g = self.inner.lock();
                    self.mark_engine_cost(&mut g, p);
                    self.note_fallback(&mut g, p);
                    self.hub.publish_operator(&self.hub.envelope(
                        "provider.active",
                        json!({ "provider": p.as_str(), "fallbacks": g.fallbacks.iter().map(|x| x.as_str()).collect::<Vec<_>>(), "fallback": g.provider_fallback }),
                    ));
                    return Ok(());
                }
                Err(e) => {
                    {
                        let mut g = self.inner.lock();
                        g.last_provider_failure = format!("{}: {}", p.name(), crate::util::trunc(&describe(&e), 200));
                    }
                    self.teardown_streams();
                    last_err = e;
                    let Some(next) = order.get(i + 1) else { break };
                    LOG.warn(format!("{} không mở được ({}) → thử {}.", p.name(), crate::util::trunc(&describe(&last_err), 160), next.name()));
                }
            }
        }
        let mut g = self.inner.lock();
        g.provider = None;
        g.fallbacks.clear();
        Err(last_err)
    }

    fn note_fallback(&self, g: &mut Inner, p: ProviderId) {
        let from = g.preferred_provider;
        let manual = g.manual_target == Some(p);
        g.manual_target = None;
        let Some(from) = from.filter(|f| *f != p) else {
            if g.provider_fallback.is_some() {
                LOG.info(format!("✓ Đã quay lại nhà cung cấp ưu tiên {}.", p.name()));
            }
            g.provider_fallback = None;
            return;
        };
        let mode = g.translation.mode;
        let to_voice_model = mode == Mode::Caption && !from.is_voice_model() && p.is_voice_model();
        let pl = pipeline_of(mode).unwrap();
        let glossary_lost = !self.store.lock().get().glossary.terms.is_empty() && glossary_support(from, pl) != "none" && glossary_support(p, pl) == "none";
        let reason = if manual {
            "operator chuyển tay".to_string()
        } else if g.last_provider_failure.is_empty() {
            "không rõ".into()
        } else {
            g.last_provider_failure.clone()
        };
        g.provider_fallback = Some(ProviderFallbackInfo { from, to: p, reason: reason.clone(), at: now_ms(), manual, to_voice_model, glossary_lost });
        if manual {
            return;
        }
        let cost = estimate_usd_per_hour(mode, 1, 1.0, p);
        LOG.warn(format!(
            "⚠ {} không dùng được ({}) → đang chạy DỰ PHÒNG: {}{}{}; chi phí ~{}/giờ mỗi ngôn ngữ. Sửa xong (vd nạp tiền, thêm key) bấm \"Thử lại {}\" ở Admin.",
            from.name(),
            reason,
            p.name(),
            if to_voice_model { " — model dạng VOICE, chỉ lấy phần chữ" } else { "" },
            if glossary_lost { "; bảng thuật ngữ KHÔNG còn được áp" } else { "" },
            format_usd(cost),
            from.name()
        ));
    }

    pub async fn switch_provider(self: &Arc<Self>, reason: &str, to: Option<ProviderId>) -> Res<()> {
        let order;
        {
            let mut g = self.inner.lock();
            if !is_running_state(g.state) || g.translation.mode == Mode::Mock || g.switching {
                return Ok(());
            }
            let pl = pipeline_of(g.translation.mode).unwrap();
            if let Some(to) = to {
                if !capable(to, pl) {
                    return Err(Failure::invalid(format!("{} không làm được chế độ này.", to.name())));
                }
                if self.pool_for(to).size() == 0 {
                    return Err(Failure::user("NO_API_KEY", format!("Chưa có API key {}. Mở Admin → Cài đặt.", to.name())));
                }
                if Some(to) == g.provider {
                    return Ok(());
                }
            }
            order = match to {
                Some(to) => std::iter::once(to).chain(self.provider_order_for(g.translation.mode).into_iter().filter(|p| *p != to)).collect::<Vec<_>>(),
                None => g.fallbacks.clone(),
            };
            if order.is_empty() {
                return Ok(());
            }
            let from = g.provider;
            g.switching = true;
            g.manual_target = to;
            if to.is_none() {
                g.last_provider_failure = reason.into();
            }
            LOG.warn(format!("⇄ Chuyển nhà cung cấp {} → {} ({}). Phụ đề có thể ngắt quãng 1–3 s.", from.map(|f| f.name()).unwrap_or("?"), order[0].name(), reason));
            self.set_state(&mut g, RoomState::GoogleDisconnected, Some(&format!("Đang chuyển sang {}: {}", order[0].name(), reason)));
            self.close_engine_cost(&mut g);
        }
        let _op = self.op.lock().await;
        self.teardown_streams();
        let res = self.start_engine(&order).await;
        let mut g = self.inner.lock();
        g.switching = false;
        match res {
            Ok(()) => {
                let name = g.provider.map(|p| p.name()).unwrap_or("?");
                self.set_state(&mut g, RoomState::Running, Some(&format!("Đang dùng {name}")));
            }
            Err(e) => {
                LOG.error(format!("Không chuyển được nhà cung cấp: {}", describe(&e)));
                drop(g);
                self.stop_later(format!("Mọi nhà cung cấp đều lỗi: {}", crate::util::trunc(&describe(&e), 200)));
            }
        }
        Ok(())
    }

    fn on_stream_failed(self: &Arc<Self>, g: &mut Inner, name: &str, detail: &str, lane_sid: Option<u64>) {
        if g.switching {
            return;
        }
        if self.can_failover(g) {
            let r = self.clone();
            let reason = format!("{}: {}", name, crate::util::trunc(detail, 160));
            tokio::spawn(async move {
                let _ = r.switch_provider(&reason, None).await;
            });
            return;
        }
        match lane_sid {
            Some(sid) => self.drop_lane(g, sid, detail),
            None => {
                let p = g.provider.map(|p| p.name()).unwrap_or("Google");
                self.stop_later(format!("Mất kết nối {p} ({name}): {detail}"));
            }
        }
    }

    fn mark_engine_cost(&self, g: &mut Inner, p: ProviderId) {
        let mode = g.translation.mode;
        let streams = if mode == Mode::Text { 1.0 } else { g.lanes.len() as f64 };
        let per_audio_s = if p == ProviderId::Google && mode == Mode::Text {
            TRANSCRIBE_PER_MIN / 60.0
        } else if p == ProviderId::Openai && mode != Mode::Text {
            OPENAI_REALTIME_TRANSLATE_MIN * streams / 60.0
        } else {
            0.0
        };
        let per_wall_s = if p == ProviderId::Soniox { (if mode == Mode::Text { SONIOX_TRANSCRIBE_HOUR } else { SONIOX_TRANSLATE_HOUR }) * streams / 3600.0 } else { 0.0 };
        self.counters(g);
        g.engine_cost = Some(EngineCost { since: now_ms(), audio_at: g.usage.audio_seconds_sent, per_audio_s, per_wall_s });
        // Không giữ khóa store khi gọi text_quota (QuotaRouter đọc cấu hình model qua store → tự khóa chết).
        let (soniox_model, voice_model, text_models) = {
            let st = self.store.lock();
            (st.get().providers.soniox.model.clone(), st.get().providers.google.voice_model.clone(), st.get().text_routing.models.clone())
        };
        let model = match p {
            ProviderId::Google => if mode == Mode::Text { self.config.asr_model.clone() } else { voice_model },
            ProviderId::Openai => format!("openai:{OPENAI_TRANSLATE_MODEL}"),
            ProviderId::Soniox => format!("soniox:{soniox_model}"),
        };
        let mut models = vec![model];
        if mode == Mode::Text {
            models.extend(text_models.iter().filter(|m| m.enabled && self.text_quota.has_slots(Some(m.provider()))).map(|m| m.id.clone()));
        }
        for m in models {
            if !g.session_models.contains(&m) {
                g.session_models.push(m);
            }
        }
    }

    fn running_engine_usd(&self, g: &Inner) -> f64 {
        let Some(e) = &g.engine_cost else { return 0.0 };
        (g.usage.audio_seconds_sent - e.audio_at).max(0.0) * e.per_audio_s + ((now_ms() - e.since) as f64 / 1000.0) * e.per_wall_s
    }

    fn close_engine_cost(&self, g: &mut Inner) {
        if g.engine_cost.is_none() {
            return;
        }
        self.settle_engine_cost(g);
        g.engine_cost = None;
        g.engine_keys.clear();
    }

    fn settle_engine_cost(&self, g: &mut Inner) {
        if g.engine_cost.is_none() {
            return;
        }
        self.counters(g);
        let cost = self.running_engine_usd(g);
        let e = g.engine_cost.as_mut().unwrap();
        let audio = (g.usage.audio_seconds_sent - e.audio_at).max(0.0);
        g.usage.estimated_usd += cost;
        e.since = now_ms();
        e.audio_at = g.usage.audio_seconds_sent;
        let keys: Vec<(ProviderId, String)> = g.engine_keys.values().cloned().collect();
        if keys.is_empty() || (cost <= 0.0 && audio <= 0.0) {
            return;
        }
        let n = keys.len() as f64;
        for (p, l) in keys {
            self.add_key_usage(g, p, &l, KeyUsage { usd: cost / n, audio_s: audio / n, ..Default::default() });
        }
    }

    fn add_key_usage(&self, g: &mut Inner, provider: ProviderId, label: &str, d: KeyUsage) {
        if g.translation.mode == Mode::Mock {
            return;
        }
        let idx = match g.key_usage.iter().position(|u| u.provider == provider.as_str() && u.label == label) {
            Some(i) => i,
            None => {
                let masked = self.pool_for(provider).entries().iter().find(|k| k.label == label).map(|k| mask_key(&k.value)).unwrap_or_default();
                g.key_usage.push(KeyUsage { provider: provider.as_str().into(), label: label.into(), masked, ..Default::default() });
                g.key_usage.len() - 1
            }
        };
        let u = &mut g.key_usage[idx];
        u.live_in += d.live_in;
        u.live_out += d.live_out;
        u.tr_req += d.tr_req;
        u.tr_in += d.tr_in;
        u.tr_out += d.tr_out;
        u.audio_s += d.audio_s;
        u.usd += d.usd;
    }

    fn spawn_stream(self: &Arc<Self>, provider: Arc<dyn Provider>, pool: Arc<KeyPool>, max_reconnects: u32, can_resync: bool) -> (u64, SpeechStream) {
        let sid = self.next_sid.fetch_add(1, Ordering::Relaxed);
        let tx = self.ev_tx.clone();
        let opts = DriverOptions { max_reconnects, max_outage_ms: self.config.live_max_outage_seconds as i64 * 1000, ..Default::default() };
        let s = driver::spawn(provider, pool, opts, can_resync, Arc::new(move |ev| {
            let _ = tx.send(RoomEv::Stream { sid, ev });
        }));
        (sid, s)
    }

    fn soniox_provider(&self, g: &Inner, label: &str, target: Option<String>, context: Value) -> SonioxStream {
        let st = self.store.lock();
        let src = &g.translation.source_lang;
        let mut s = SonioxStream::new(
            SonioxConfig {
                model: st.get().providers.soniox.model.clone(),
                target,
                language_hints: if src == "auto" { vec![] } else { vec![soniox_lang(src)] },
                context: Some(context),
            },
            Some(label.into()),
        );
        s.url = self.config.soniox_ws_url.clone();
        s
    }

    fn report_soniox_glossary(&self, target: Option<&str>, r: &SonioxContextResult) {
        let where_ = target.map(|t| format!("Soniox→{t}")).unwrap_or_else(|| "Soniox (chép lời)".into());
        if r.terms_total == 0 && r.hints_total == 0 {
            return;
        }
        let mut parts = vec![];
        if target.is_some() {
            parts.push(format!("thuật ngữ dịch ép {}/{}", r.terms_used, r.terms_total));
        }
        parts.push(format!("gợi ý nhận dạng {}/{}", r.hints_used, r.hints_total));
        if r.terms_used < r.terms_total || r.hints_used < r.hints_total {
            LOG.warn(format!(
                "{}: bảng thuật ngữ quá giới hạn một phiên của Soniox (~10 000 ký tự) → chỉ gửi {}. {}",
                where_,
                parts.join(", "),
                if target.is_some() { "Cần áp đủ bảng lớn: dùng chế độ Thuật ngữ (lọc theo từng câu, không giới hạn)." } else { "" }
            ));
        } else {
            LOG.info(format!("{}: gửi {}.", where_, parts.join(", ")));
        }
    }

    fn build_lanes(self: &Arc<Self>, g: &mut Inner, provider: ProviderId) -> Res<Vec<SpeechStream>> {
        let targets = g.translation.targets.clone();
        let src = g.translation.source_lang.clone();
        let mut lane_targets: Vec<String> = if src == "auto" { targets.clone() } else { targets.iter().filter(|t| !same_language(Some(&src), Some(t))).cloned().collect() };
        if lane_targets.is_empty() {
            lane_targets = vec![targets[0].clone()];
        }
        let skipped: Vec<&String> = targets.iter().filter(|t| !lane_targets.contains(t)).collect();
        if !skipped.is_empty() {
            LOG.info(format!("Không mở phiên dịch cho {} (trùng ngôn ngữ nguồn): hiện nguyên văn.", skipped.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", ")));
        }
        g.input_segmenter = Some(Segmenter::new(input_seg(), &format!("src{}", g.source_epoch)));
        let glossary = self.store.lock().get().glossary.clone();
        if provider == ProviderId::Openai {
            let unsupported: Vec<String> = lane_targets.iter().filter(|t| openai_target_lang(t).is_none()).map(|t| language_name_vi(t)).collect();
            if !unsupported.is_empty() {
                return Err(Failure::msg(format!("OpenAI gpt-realtime-translate không dịch sang {} (chỉ 13 ngôn ngữ đích).", unsupported.join(", "))));
            }
            if !glossary.terms.is_empty() {
                LOG.warn("OpenAI gpt-realtime-translate không nhận bảng thuật ngữ — thuật ngữ có thể dịch khác bảng. Cần ép thuật ngữ: dùng chế độ Thuật ngữ.");
            }
        }
        let max_rec = if self.can_failover(g) { 2 } else { 5 };
        let mut out = vec![];
        for (i, target) in lane_targets.iter().enumerate() {
            let (name, p): (String, Arc<dyn Provider>) = match provider {
                ProviderId::Openai => {
                    let name = format!("OPENAI→{target}");
                    (name.clone(), Arc::new(OpenAIRealtime::new(&openai_target_lang(target).unwrap(), Some(name))))
                }
                ProviderId::Soniox => {
                    let name = format!("SONIOX→{target}");
                    let ctx = build_soniox_context(&glossary, Some(target), crate::server::soniox::context::SONIOX_CONTEXT_CHARS);
                    self.report_soniox_glossary(Some(target), &ctx);
                    (name.clone(), Arc::new(self.soniox_provider(g, &name, Some(soniox_lang(target)), ctx.context)))
                }
                ProviderId::Google => {
                    let name = format!("VOICE→{target}");
                    (
                        name.clone(),
                        Arc::new(GeminiLive { model: self.store.lock().get().providers.google.voice_model.clone(), config: voice_config(target), label: name, rotate_after_ms: self.config.asr_rotate_seconds * 1000, setup_timeout_ms: 15_000 }),
                    )
                }
            };
            let (sid, stream) = self.spawn_stream(p, self.pool_for(provider), max_rec, provider != ProviderId::Soniox);
            let seg_opts = if provider == ProviderId::Soniox { soniox_seg() } else { voice_seg() };
            if i == 0 {
                g.source_sid = Some(sid);
            }
            if g.translation.mode == Mode::Voice {
                self.lag_for(g, target, provider);
            }
            out.push(stream.clone());
            g.lanes.push(Lane {
                sid,
                name,
                target: target.clone(),
                provider,
                stream,
                temp: String::new(),
                segmenter: Segmenter::new(seg_opts, &format!("v{}-{}-{}", g.source_epoch, provider.as_str(), target)),
                partial_revision: 0,
                last_partial_at: 0,
                partial_due: None,
            });
        }
        Ok(out)
    }

    fn build_text(self: &Arc<Self>, g: &mut Inner, provider: ProviderId) -> Res<Vec<SpeechStream>> {
        let src = g.translation.source_lang.clone();
        let glossary = self.store.lock().get().glossary.clone();
        g.input_segmenter = Some(Segmenter::new(input_seg(), &format!("s{}-{}", g.source_epoch, provider.as_str())));
        let name = if provider == ProviderId::Soniox { "SONIOX-ASR" } else { "ASR" };
        let p: Arc<dyn Provider> = if provider == ProviderId::Soniox {
            let ctx = build_soniox_context(&glossary, None, crate::server::soniox::context::SONIOX_CONTEXT_CHARS);
            self.report_soniox_glossary(None, &ctx);
            Arc::new(self.soniox_provider(g, name, None, ctx.context))
        } else {
            let langs = if src == "auto" { vec![] } else { vec![src.clone()] };
            Arc::new(GeminiLive { model: self.config.asr_model.clone(), config: asr_config(&langs, &asr_vocabulary(&glossary)), label: name.into(), rotate_after_ms: self.config.asr_rotate_seconds * 1000, setup_timeout_ms: 15_000 })
        };
        let max_rec = if self.can_failover(g) { 2 } else { 5 };
        let (sid, stream) = self.spawn_stream(p, self.pool_for(provider), max_rec, false);
        g.source_sid = Some(sid);
        g.asr = Some(AsrStream { sid, name: name.into(), provider, stream: stream.clone() });
        Ok(vec![stream])
    }

    fn drop_lane(self: &Arc<Self>, g: &mut Inner, sid: u64, detail: &str) {
        let Some(idx) = g.lanes.iter().position(|l| l.sid == sid) else { return };
        let mut lane = g.lanes.remove(idx);
        g.reconnecting.retain(|n| n != &lane.name);
        let segs = lane.segmenter.flush("idle", perf_ms());
        for s in segs {
            self.on_voice_segment(g, &lane.target, &mut lane.partial_revision, s);
        }
        lane.stream.stop();
        if g.lanes.is_empty() {
            self.stop_later(format!("Mất kết nối nhà cung cấp ({}): {}", lane.name, detail));
            return;
        }
        if g.source_sid == Some(sid) {
            g.source_sid = Some(g.lanes[0].sid);
        }
        LOG.error(format!(
            "Bỏ ngôn ngữ {} khỏi phiên ({}). Các ngôn ngữ khác vẫn chạy: {}.",
            language_name_vi(&lane.target),
            detail,
            g.lanes.iter().map(|l| l.target.as_str()).collect::<Vec<_>>().join(", ")
        ));
        let st = if !g.reconnecting.is_empty() {
            RoomState::GoogleDisconnected
        } else if g.state == RoomState::GoogleDisconnected {
            RoomState::Running
        } else {
            g.state
        };
        self.set_state(g, st, Some(&format!("Đã bỏ {}: {}", lane.target, detail)));
    }

    // ───────────────────────── sự kiện luồng ─────────────────────────

    fn on_event(self: &Arc<Self>, ev: RoomEv) {
        let mut guard = self.inner.lock();
        let g = &mut *guard;
        match ev {
            RoomEv::Translated { epoch, target, seq, res } => self.on_translated(g, epoch, &target, seq, res),
            RoomEv::Stream { sid, ev } => self.on_stream_event(g, sid, ev),
        }
    }

    fn on_stream_event(self: &Arc<Self>, g: &mut Inner, sid: u64, ev: StreamEvent) {
        let lane_idx = g.lanes.iter().position(|l| l.sid == sid);
        let is_asr = g.asr.as_ref().map(|a| a.sid == sid).unwrap_or(false);
        if lane_idx.is_none() && !is_asr {
            return; // luồng đã gỡ
        }
        let (name, provider) = match lane_idx {
            Some(i) => (g.lanes[i].name.clone(), g.lanes[i].provider),
            None => {
                let a = g.asr.as_ref().unwrap();
                (a.name.clone(), a.provider)
            }
        };
        let is_source = g.source_sid == Some(sid);
        let now = perf_ms();
        match ev {
            StreamEvent::Partial(text, lang) => {
                if is_source {
                    self.hub.publish_operator(&self.hub.envelope("asr.partial", json!({ "text": text, "language": lang })));
                }
            }
            StreamEvent::Endpoint => {
                if is_source {
                    if let Some(s) = g.input_segmenter.as_mut() {
                        let segs = s.flush("punctuation", now);
                        for seg in segs {
                            self.on_input_segment(g, seg);
                        }
                    }
                }
            }
            StreamEvent::Final(text, lang) => {
                if is_source {
                    self.hub.publish_operator(&self.hub.envelope("asr.final", json!({ "text": text, "language": lang })));
                    let lang = lang.or_else(|| if g.translation.source_lang == "auto" { None } else { Some(g.translation.source_lang.clone()) });
                    if let Some(s) = g.input_segmenter.as_mut() {
                        let segs = s.push(&text, lang.as_deref(), now);
                        for seg in segs {
                            self.on_input_segment(g, seg);
                        }
                    }
                }
            }
            StreamEvent::Output(text, _) => {
                if let Some(i) = lane_idx {
                    let segs = g.lanes[i].segmenter.push(&text, None, now);
                    let target = g.lanes[i].target.clone();
                    for seg in segs {
                        let mut rev = g.lanes[i].partial_revision;
                        self.on_voice_segment(g, &target, &mut rev, seg);
                        if let Some(l) = g.lanes.get_mut(i) {
                            l.partial_revision = rev;
                            l.partial_due = None;
                        }
                    }
                    self.schedule_partial(g, i);
                    if g.translation.mode == Mode::Voice {
                        g.latency.text(&target, crate::util::jlen(&text));
                    }
                }
            }
            StreamEvent::OutputPartial(text) => {
                if let Some(i) = lane_idx {
                    g.lanes[i].temp = text;
                    self.schedule_partial(g, i);
                }
            }
            StreamEvent::Audio(pcm) => {
                if let Some(i) = lane_idx {
                    if g.translation.mode == Mode::Voice {
                        let target = g.lanes[i].target.clone();
                        let t = now_ms() as f64;
                        if let Some(l) = g.lane_lag.get_mut(&target) {
                            l.tracker.push_output(&pcm, t);
                        }
                        g.latency.rx(&target, &pcm, t, 24_000.0);
                        self.hub.publish_audio(&target, pcm.clone());
                        if let Some(r) = g.rec.as_mut() {
                            r.voice_audio(&target, &pcm);
                        }
                    }
                }
            }
            StreamEvent::Key(label) => {
                self.settle_engine_cost(g);
                g.engine_keys.insert(name.clone(), (provider, label.clone()));
                self.add_key_usage(g, provider, &label, KeyUsage::default());
            }
            StreamEvent::Usage(i, o) => {
                let cost = (i * LIVE_IN_AUDIO + o * LIVE_OUT_AUDIO) / 1e6;
                g.usage.live_input_tokens += i;
                g.usage.live_output_tokens += o;
                g.usage.estimated_usd += cost;
                if let Some((p, l)) = g.engine_keys.get(&name).cloned() {
                    self.add_key_usage(g, p, &l, KeyUsage { live_in: i, live_out: o, usd: cost, ..Default::default() });
                }
            }
            StreamEvent::Rotated(reason) => match lane_idx {
                Some(i) => {
                    let segs = g.lanes[i].segmenter.flush("idle", now);
                    let target = g.lanes[i].target.clone();
                    for seg in segs {
                        let mut rev = g.lanes[i].partial_revision;
                        self.on_voice_segment(g, &target, &mut rev, seg);
                        g.lanes[i].partial_revision = rev;
                    }
                    g.latency.event(&target, "rotate", &format!("{}: mở phiên mới ({})", provider.as_str(), reason), None);
                }
                None => {
                    if let Some(s) = g.input_segmenter.as_mut() {
                        let segs = s.flush("idle", now);
                        for seg in segs {
                            self.on_input_segment(g, seg);
                        }
                    }
                    LOG.info(format!("Đã xoay phiên {name} ({reason}); có thể có khoảng hở ngắn ở ranh giới phiên."));
                }
            },
            StreamEvent::Status(state, detail) => self.on_status(g, sid, lane_idx.is_some(), &name, state, detail.unwrap_or_default()),
            StreamEvent::TurnComplete => {}
        }
    }

    fn on_status(self: &Arc<Self>, g: &mut Inner, sid: u64, is_lane: bool, name: &str, state: &str, detail: String) {
        let lane = name.split_once('→').map(|(_, t)| t.to_string()).unwrap_or_else(|| "-".into());
        if state == "reconnecting" || state == "failed" {
            let d: String = format!("{name}: {detail}").chars().take(200).collect();
            g.latency.event(&lane, if state == "failed" { "failed" } else { "reconnect" }, &d, None);
        }
        if state == "connected" && g.reconnecting.iter().any(|n| n == name) {
            g.latency.event(&lane, "connected", &format!("{name}: đã nối lại"), None);
        }
        match state {
            "reconnecting" => {
                if !g.reconnecting.iter().any(|n| n == name) {
                    g.reconnecting.push(name.into());
                }
                if matches!(g.state, RoomState::Running | RoomState::GoogleDisconnected) {
                    self.set_state(g, RoomState::GoogleDisconnected, Some(&format!("{name}: {detail}")));
                }
            }
            "connected" => {
                g.reconnecting.retain(|n| n != name);
                if g.state == RoomState::GoogleDisconnected && g.reconnecting.is_empty() {
                    self.set_state(g, RoomState::Running, None);
                }
            }
            "failed" if g.state != RoomState::Stopping => {
                g.reconnecting.retain(|n| n != name);
                self.on_stream_failed(g, name, &detail, if is_lane { Some(sid) } else { None });
            }
            _ => {}
        }
    }

    fn schedule_partial(&self, g: &mut Inner, i: usize) {
        let now = now_ms();
        let lane = &mut g.lanes[i];
        if lane.partial_due.is_some() {
            return;
        }
        let wait = PARTIAL_MIN_INTERVAL_MS - (now - lane.last_partial_at);
        if wait > 0 {
            lane.partial_due = Some(now + wait);
            return;
        }
        self.publish_partial(g, i);
    }

    fn publish_partial(&self, g: &mut Inner, i: usize) {
        static WS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
        let lane = &mut g.lanes[i];
        lane.last_partial_at = now_ms();
        let (id, text) = lane.segmenter.peek();
        let text = WS.replace_all(&format!("{}{}", text, lane.temp), " ").trim().to_string();
        if text.is_empty() {
            return;
        }
        lane.partial_revision += 1;
        let e = self.hub.envelope(
            "translation.partial",
            json!({
                "utterance_id": id,
                "revision": lane.partial_revision,
                "is_final": false,
                "source_lang": "auto",
                "target_lang": lane.target,
                "translated_text": text,
                "display_hold_ms": 4000,
                "correction_status": "none",
            }),
        );
        self.publish_synced(g, e);
    }

    fn on_voice_segment(&self, g: &mut Inner, target: &str, partial_revision: &mut u64, seg: Segment) {
        *partial_revision = 0;
        if self.is_duplicate_translation(g, &seg.text) {
            return;
        }
        let timing = CueTiming { start: wall(seg.first_text_at), end: wall(seg.closed_at) + 1500 };
        self.emit_caption(g, &seg.id, None, target, "", &seg.text, Some(timing));
    }

    fn on_input_segment(self: &Arc<Self>, g: &mut Inner, seg: Segment) {
        if self.is_source_repeat(g, &seg.text) {
            return;
        }
        self.remember_shown(g, &seg.text, false);
        let lang = seg.language.clone();
        let timing = CueTiming { start: wall(seg.first_text_at), end: wall(seg.closed_at) + 1200 };
        if let Some(r) = g.rec.as_mut() {
            r.caption("source", &seg.text, timing.start, timing.end);
        }
        let context = g.context.clone();
        g.context.push(seg.text.clone());
        let n = g.context.len();
        if n > 3 {
            g.context.drain(..n - 3);
        }
        for target in g.translation.targets.clone() {
            if same_language(lang.as_deref(), Some(&target)) {
                g.usage.passthrough_segments += 1.0;
                self.emit_caption(g, &format!("{}-{}", seg.id, target), lang.as_deref(), &target, &seg.text, &seg.text, Some(timing));
                continue;
            }
            if g.translation.mode == Mode::Text {
                self.translate_segment(g, &seg, &target, context.clone(), timing);
            }
        }
    }

    fn translate_segment(self: &Arc<Self>, g: &mut Inner, seg: &Segment, target: &str, context: Vec<String>, timing: CueTiming) {
        let epoch = g.source_epoch;
        let chain = g.tr_chains.entry(target.to_string()).or_default();
        let seq = chain.next_assign;
        chain.next_assign += 1;
        let glossary = relevant_terms(&self.store.lock().get().glossary, &seg.text, target, MAX_TERMS_PER_REQUEST);
        let req = TranslateRequest { text: seg.text.clone(), source: seg.language.clone(), target: target.into(), context, glossary };
        let info = SegInfo { id: seg.id.clone(), language: seg.language.clone(), text: seg.text.clone(), timing };
        let (tr, tx, inflight, target) = (self.translator.clone(), self.ev_tx.clone(), self.inflight.clone(), target.to_string());
        inflight.fetch_add(1, Ordering::SeqCst);
        tokio::spawn(async move {
            let res = match tr.translate(&req).await {
                Ok(r) => Some((r, info)),
                Err(e) => {
                    LOG.error(format!("Không dịch được câu {} sang {}: {}", info.id, language_name_vi(&target), describe(&e)));
                    None
                }
            };
            let _ = tx.send(RoomEv::Translated { epoch, target, seq, res });
            inflight.fetch_sub(1, Ordering::SeqCst);
        });
    }

    fn on_translated(&self, g: &mut Inner, epoch: u64, target: &str, seq: u64, res: Option<(TranslateResult, SegInfo)>) {
        if epoch != g.source_epoch {
            return;
        }
        let Some(chain) = g.tr_chains.get_mut(target) else { return };
        chain.pending.insert(seq, res);
        let mut ready = vec![];
        while let Some(r) = chain.pending.remove(&chain.next_emit) {
            chain.next_emit += 1;
            ready.push(r);
        }
        for (r, info) in ready.into_iter().flatten() {
            self.remember_shown(g, &r.text, true);
            g.usage.translate_requests += 1.0;
            g.usage.translate_input_tokens += r.input_tokens;
            g.usage.translate_output_tokens += r.output_tokens;
            let price = if r.provider == TextProvider::Openai {
                Some((OPENAI_TEXT_INPUT, OPENAI_TEXT_OUTPUT))
            } else if is_gemma(&r.model) {
                None
            } else {
                Some((TEXT_INPUT, TEXT_OUTPUT))
            };
            let tr_usd = price.map(|(i, o)| (r.input_tokens * i + r.output_tokens * o) / 1e6).unwrap_or(0.0);
            g.usage.estimated_usd += tr_usd;
            if !r.key_label.is_empty() {
                let p = if r.provider == TextProvider::Openai { ProviderId::Openai } else { ProviderId::Google };
                self.add_key_usage(g, p, &r.key_label, KeyUsage { tr_req: 1.0, tr_in: r.input_tokens, tr_out: r.output_tokens, usd: tr_usd, ..Default::default() });
            }
            self.emit_caption(g, &format!("{}-{}", info.id, target), info.language.as_deref(), target, &info.text, &r.text, Some(info.timing));
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn emit_caption(&self, g: &mut Inner, id: &str, source: Option<&str>, target: &str, source_text: &str, translated: &str, timing: Option<CueTiming>) {
        if let (Some(t), Some(r)) = (timing, g.rec.as_mut()) {
            r.caption(target, translated, t.start, t.end);
        }
        let mut extra = json!({
            "utterance_id": id,
            "revision": 1,
            "is_final": true,
            "source_lang": source.unwrap_or("auto"),
            "target_lang": target,
        });
        if !source_text.is_empty() {
            extra["source_text"] = json!(source_text);
        }
        extra["translated_text"] = json!(translated);
        extra["display_hold_ms"] = json!((3000 + crate::util::jlen(translated) * 60).min(12_000));
        extra["correction_status"] = json!("none");
        let e = self.hub.envelope("translation.final", extra);
        self.publish_synced(g, e);
    }

    fn publish_synced(&self, g: &mut Inner, e: Value) {
        let delay = if g.translation.mode == Mode::Voice { self.store.lock().get().caption_delay_ms() } else { 0.0 };
        if delay <= 0.0 {
            self.hub.publish_caption(e);
            return;
        }
        g.delayed.push((now_ms() + delay as i64, g.source_epoch, e));
    }

    pub fn audience_changed(&self) {
        let g = self.inner.lock();
        self.publish_status(&g, None);
    }

    pub fn sync_changed(&self) {
        self.audience_changed();
    }

    // ───────────────────────── độ trễ giọng dịch ─────────────────────────

    fn lag_for(&self, g: &mut Inner, target: &str, provider: ProviderId) {
        let now = now_ms() as f64;
        let Some(src) = g.src_activity.as_ref() else { return };
        if let Some(l) = g.lane_lag.get_mut(target) {
            l.tracker.rebase(src, now);
            g.latency.event(target, "provider", &format!("đổi sang {}: đo lại từ đầu", provider.as_str()), None);
        } else {
            let tracker = LaneLagTracker::new(src, LagTuning::default(), 24_000.0, now);
            g.lane_lag.insert(
                target.into(),
                LaneLag { tracker, reading: LagReading { lag_s: 0.0, kind: LagKind::Idle, k: 1.0, drains: 0 }, at: now, over_since: 0.0, last_resync_at: 0.0, resyncing: false },
            );
        }
        g.latency.set_provider(target, provider.as_str());
    }

    fn tick_lag(self: &Arc<Self>, g: &mut Inner) {
        let Some(src) = g.src_activity.as_ref() else { return };
        let now = now_ms() as f64;
        g.lag_ticks += 1;
        let counts = self.hub.listener_counts();
        let batch_ms = audio_batch_ms(self.hub.listener_total()) as f64;
        let dropped = self.hub.audio_stats().2 as f64;
        g.latency.set_source_speech_s(src.speech_s());
        let mut lanes = Map::new();
        let langs: Vec<String> = g.lane_lag.keys().cloned().collect();
        let resync_limit = self.store.lock().get().resync_lag_s();
        for lang in langs {
            let Inner { lane_lag, latency, src_activity, .. } = g;
            let src = src_activity.as_ref().unwrap();
            let l = lane_lag.get_mut(&lang).unwrap();
            latency.net(&lang, counts.get(&lang).and_then(|v| v.as_u64()).unwrap_or(0) as usize, batch_ms, dropped);
            let dt = (now - l.at) / 1000.0;
            l.at = now;
            let r = l.tracker.tick(src, now);
            let (drains, onsets) = l.tracker.take_records();
            for d in &drains {
                latency.drain(&lang, d);
            }
            for o in &onsets {
                latency.onset(&lang, o);
            }
            l.reading = r;
            latency.sample(&lang, &r, dt, now);
            let lag_s = (r.lag_s * 100.0).round() / 100.0;
            if g.lag_ticks % 2 == 0 {
                self.hub.publish_voice_meta(&lang, &json!({ "type": "lag", "lag_s": lag_s, "kind": r.kind.as_str(), "batch_ms": batch_ms }).to_string());
            }
            lanes.insert(lang.clone(), json!({ "lag_s": lag_s, "kind": r.kind.as_str(), "k": (r.k * 100.0).round() / 100.0, "drains": r.drains }));
            self.check_catch_up(g, &lang, now, resync_limit);
        }
        if g.lag_ticks % 4 == 0 && !lanes.is_empty() {
            let mut v = Value::Object(lanes);
            crate::util::js_numbers(&mut v);
            self.hub.publish_operator(&self.hub.envelope("voice.lag", json!({ "lanes": v })));
        }
    }

    fn check_catch_up(self: &Arc<Self>, g: &mut Inner, lang: &str, now: f64, limit: f64) {
        let silent = g.src_activity.as_ref().map(|s| s.silent_for_ms(now)).unwrap_or(0.0);
        let Some(l) = g.lane_lag.get_mut(lang) else { return };
        let r = l.reading;
        if limit <= 0.0 || r.kind != LagKind::Est || r.lag_s < limit {
            l.over_since = 0.0;
            return;
        }
        if l.over_since == 0.0 {
            l.over_since = now;
        }
        let held = now - l.over_since;
        if l.resyncing || held < RESYNC_HOLD_MS || now - l.last_resync_at < RESYNC_COOLDOWN_MS {
            return;
        }
        if held < RESYNC_FORCE_MS && silent < RESYNC_PAUSE_MS {
            return;
        }
        let Some(lane) = g.lanes.iter().find(|x| x.target == lang) else { return };
        if !lane.stream.can_resync {
            return;
        }
        l.resyncing = true;
        l.last_resync_at = now;
        LOG.warn(format!("{}: giọng dịch trễ {:.1} s so với diễn giả (ngưỡng {} s) → đồng bộ lại phiên dịch, bỏ phần còn nợ để bắt kịp.", lane.name, r.lag_s, crate::util::num_str(limit)));
        let (stream, name, lang_s, room) = (lane.stream.clone(), lane.name.clone(), lang.to_string(), self.clone());
        g.latency.resync(lang, r.lag_s);
        tokio::spawn(async move {
            let res = stream.resync().await;
            let mut guard = room.inner.lock();
            let g = &mut *guard;
            if let Err(e) = res {
                LOG.warn(format!("{name}: đồng bộ lại không được, giữ phiên cũ: {}", describe(&e)));
            }
            let Inner { lane_lag, src_activity, .. } = g;
            if let Some(l) = lane_lag.get_mut(&lang_s) {
                if let (true, Some(src)) = (true, src_activity.as_ref()) {
                    l.tracker.rebase(src, now_ms() as f64);
                }
                l.resyncing = false;
                l.over_since = 0.0;
            }
        });
    }

    pub fn on_listener_stats(&self, lang: &str, raw: &Value) {
        if let Some(s) = parse_listener_stats(raw) {
            self.inner.lock().latency.listener(lang, &s);
        }
    }

    pub fn latency_current_id(&self) -> Option<String> {
        self.inner.lock().latency.current_id()
    }

    pub fn latency_sessions(&self, n: usize) -> Vec<Value> {
        let mut g = self.inner.lock();
        g.latency.flush();
        list_sessions(g.latency.directory(), n)
    }

    pub fn export_latency(&self, ids: &[String], format: ExportFormat, packets: bool) -> Option<ExportResult> {
        let mut g = self.inner.lock();
        let dir = g.latency.directory()?.to_path_buf();
        g.latency.flush();
        drop(g);
        Some(export_latency(&dir, ids, format, packets))
    }

    pub fn latency_report(&self, n: usize) -> Value {
        let g = self.inner.lock();
        let mut live = Map::new();
        for (lang, l) in &g.lane_lag {
            live.insert(lang.clone(), json!({ "lagS": l.reading.lag_s, "kind": l.reading.kind.as_str(), "k": l.reading.k, "drains": l.reading.drains }));
        }
        json!({ "current": g.latency.summary(false), "live": live, "recent": g.latency.recent(n) })
    }

    // ───────────────────────── trùng / vọng ─────────────────────────

    fn match_recent(&self, g: &mut Inner, text: &str) -> Option<bool> {
        let norm: Vec<u16> = normalize_for_echo(text).encode_utf16().collect();
        let now = now_ms();
        g.recent_texts.retain(|r| now - r.1 < ECHO_WINDOW_MS);
        if norm.len() < ECHO_MIN_CHARS {
            return None;
        }
        g.recent_texts.iter().find(|r| similarity(&r.0, &norm) >= 0.85).map(|r| r.2)
    }

    fn is_duplicate_translation(&self, g: &mut Inner, text: &str) -> bool {
        if self.match_recent(g, text).is_some() {
            g.dup_count += 1;
            LOG.debug(format!("Bỏ câu dịch trùng (#{}): \"{}\"", g.dup_count, crate::util::trunc(text, 80)));
            return true;
        }
        self.remember_shown(g, text, true);
        false
    }

    fn is_source_repeat(&self, g: &mut Inner, text: &str) -> bool {
        let Some(is_tr) = self.match_recent(g, text) else { return false };
        let kind = if is_tr { "voice" } else { "source" };
        g.echo_count += 1;
        self.hub.publish_operator(&self.hub.envelope("echo.detected", json!({ "count": g.echo_count, "kind": kind, "text": crate::util::trunc(text, 200) })));
        let now = now_ms();
        if kind == "voice" && now - g.last_echo_warn_at > 20_000 {
            g.last_echo_warn_at = now;
            LOG.warn(format!("Phát hiện VỌNG (lần {}): lời nguồn trùng câu dịch vừa phát \"{}\" — giọng dịch đang lọt ngược vào nguồn. Đã bỏ câu lặp.", g.echo_count, crate::util::trunc(text, 80)));
        }
        true
    }

    fn remember_shown(&self, g: &mut Inner, text: &str, is_tr: bool) {
        let norm: Vec<u16> = normalize_for_echo(text).encode_utf16().collect();
        if norm.len() >= ECHO_MIN_CHARS && !g.recent_texts.iter().any(|r| r.0 == norm) {
            g.recent_texts.push((norm, now_ms(), is_tr));
        }
    }

    // ───────────────────────── chi phí ─────────────────────────

    fn check_budget(self: &Arc<Self>, g: &mut Inner, spent: f64) {
        let cap = g.translation.budget_usd;
        if cap <= 0.0 || g.translation.mode == Mode::Mock || !is_running_state(g.state) {
            return;
        }
        if spent >= cap {
            LOG.warn(format!("Đạt trần chi phí {} (đã dùng ~{}) → tự dừng phiên.", usd(cap), usd(spent)));
            self.stop_later(format!("Đạt trần chi phí {}", usd(cap)));
        } else if !g.budget_warned && spent >= cap * 0.8 {
            g.budget_warned = true;
            LOG.warn(format!("Chi phí phiên đã tới 80 % trần ({} / {}). Phiên sẽ tự dừng khi chạm trần — tăng trần trong tab Dịch nếu cần.", usd(spent), usd(cap)));
        }
    }

    // ───────────────────────── chạy thử ─────────────────────────

    fn start_mock(&self) {
        let mut g = self.inner.lock();
        g.mock_i = 0;
        self.mock_tick(&mut g);
        g.mock_next = Some(now_ms() + 3500);
        if self.config.mock_audio {
            g.mock_audio_n = 0;
            g.mock_audio_next = Some(now_ms() + 40);
        }
    }

    fn mock_tick(&self, g: &mut Inner) {
        let i = g.mock_i;
        let k = i % MOCK_EN.len();
        for t in g.translation.targets.clone() {
            let (src, dst) = if same_language(Some(&t), Some("en")) {
                (MOCK_VI[k].to_string(), MOCK_EN[k].to_string())
            } else if same_language(Some(&t), Some("vi")) {
                (MOCK_EN[k].to_string(), MOCK_VI[k].to_string())
            } else {
                (MOCK_EN[k].to_string(), format!("[{}] {}", language_name_vi(&t), MOCK_EN[k]))
            };
            self.emit_caption(g, &format!("mock-{i}-{t}"), None, &t, &src, &dst, None);
        }
        g.mock_i += 1;
    }

    fn mock_audio(&self, g: &mut Inner) {
        let n = g.mock_audio_n;
        let mut pcm = vec![0u8; 1920];
        let speaking = (n / 50) % 3 != 2;
        if speaking {
            for i in 0..960u64 {
                let v = (4000.0 * (2.0 * std::f64::consts::PI * 300.0 * (n * 960 + i) as f64 / 24000.0).sin()).round() as i16;
                pcm[i as usize * 2..i as usize * 2 + 2].copy_from_slice(&v.to_le_bytes());
            }
        }
        g.mock_audio_n += 1;
        let b = Bytes::from(pcm);
        for t in &g.translation.targets {
            self.hub.publish_audio(t, b.clone());
        }
    }

    fn make_gate(&self) -> SilenceGate {
        SilenceGate::new(SilenceGateOptions { threshold_dbfs: self.config.silence_threshold_dbfs, hangover_ms: self.config.silence_hangover_ms as f64, pre_roll_ms: 400.0, bytes_per_ms: 32.0 })
    }

    fn for_each_stream(&self, g: &Inner, f: impl Fn(&SpeechStream)) {
        if let Some(a) = &g.asr {
            f(&a.stream);
        }
        for l in &g.lanes {
            f(&l.stream);
        }
    }

    fn arm_test_mode(&self, g: &mut Inner) {
        if !self.config.test_mode || g.translation.mode == Mode::Mock {
            return;
        }
        let now = now_ms();
        if self.config.test_mode_warn_minutes > 0 {
            g.test_warn_at = Some(now + self.config.test_mode_warn_minutes as i64 * 60_000);
        }
        if self.config.test_mode_stop_minutes > 0 {
            g.test_stop_at = Some(now + self.config.test_mode_stop_minutes as i64 * 60_000);
        }
    }

    // ───────────────────────── nhịp 20 ms ─────────────────────────

    fn on_tick(self: &Arc<Self>) {
        let mut guard = self.inner.lock();
        let g = &mut *guard;
        let now = now_ms();
        let perf = perf_ms();
        // Phụ đề hoãn (đồng bộ với giọng dịch).
        if !g.delayed.is_empty() {
            let epoch = g.source_epoch;
            let (due, rest): (Vec<_>, Vec<_>) = std::mem::take(&mut g.delayed).into_iter().partition(|d| d.0 <= now);
            g.delayed = rest;
            for (_, ep, e) in due {
                if ep == epoch {
                    self.hub.publish_caption(e);
                }
            }
        }
        // Segmenter hết hạn chờ.
        if let Some(s) = g.input_segmenter.as_mut() {
            let segs = s.tick(perf);
            for seg in segs {
                self.on_input_segment(g, seg);
            }
        }
        for i in 0..g.lanes.len() {
            let segs = g.lanes[i].segmenter.tick(perf);
            if !segs.is_empty() {
                let target = g.lanes[i].target.clone();
                for seg in segs {
                    let mut rev = g.lanes[i].partial_revision;
                    self.on_voice_segment(g, &target, &mut rev, seg);
                    g.lanes[i].partial_revision = rev;
                    g.lanes[i].partial_due = None;
                }
            }
            if g.lanes[i].partial_due.map(|d| d <= now).unwrap_or(false) {
                g.lanes[i].partial_due = None;
                self.publish_partial(g, i);
            }
        }
        if g.lag_next.map(|t| t <= now).unwrap_or(false) {
            g.lag_next = Some(now + LAG_TICK_MS);
            self.tick_lag(g);
        }
        if g.usage_next.map(|t| t <= now).unwrap_or(false) {
            g.usage_next = Some(now + 2000);
            self.publish_usage(g);
            self.check_source_stall(g);
        }
        if g.minute_next.map(|t| t <= now).unwrap_or(false) {
            g.minute_next = Some(now + 60_000);
            self.close_minute(g, false);
        }
        if g.mock_next.map(|t| t <= now).unwrap_or(false) {
            g.mock_next = Some(now + 3500);
            self.mock_tick(g);
        }
        if g.mock_audio_next.map(|t| t <= now).unwrap_or(false) {
            g.mock_audio_next = Some(g.mock_audio_next.unwrap() + 40);
            self.mock_audio(g);
        }
        if g.test_warn_at.map(|t| t <= now).unwrap_or(false) {
            g.test_warn_at = None;
            LOG.warn(format!("Test Mode: phiên đã chạy {} phút.", self.config.test_mode_warn_minutes));
        }
        if g.test_stop_at.map(|t| t <= now).unwrap_or(false) {
            g.test_stop_at = None;
            self.stop_later(format!("Test Mode tự dừng sau {} phút", self.config.test_mode_stop_minutes));
        }
    }

    // ───────────────────────── gỡ phiên ─────────────────────────

    async fn teardown(self: &Arc<Self>) {
        {
            let mut g = self.inner.lock();
            g.test_warn_at = None;
            g.test_stop_at = None;
            g.mock_next = None;
            g.mock_audio_next = None;
            g.usage_next = None;
            g.lag_next = None;
            g.lane_lag.clear();
            g.src_activity = None;
            g.minute_next = None;
            self.close_engine_cost(&mut g);
        }
        self.teardown_streams();
        {
            let mut g = self.inner.lock();
            g.provider = None;
            g.fallbacks.clear();
            g.preferred_provider = None;
            g.provider_fallback = None;
        }
        // Chờ các câu đang dịch (tối đa 5 s) rồi mới đổi epoch.
        let deadline = now_ms() + 5000;
        while self.inflight.load(Ordering::SeqCst) > 0 && now_ms() < deadline {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        tokio::time::sleep(Duration::from_millis(10)).await; // để vòng sự kiện nhận kết quả cuối
        let mut g = self.inner.lock();
        g.source_epoch += 1;
        self.sync_ctx(&g);
    }

    fn teardown_streams(self: &Arc<Self>) {
        let mut guard = self.inner.lock();
        let g = &mut *guard;
        let perf = perf_ms();
        if let Some(mut s) = g.input_segmenter.take() {
            let segs = s.flush("idle", perf);
            // Câu cuối vẫn được xử lý (dịch/hiện) như bản JS.
            g.input_segmenter = Some(Segmenter::new(input_seg(), "tail"));
            for seg in segs {
                self.on_input_segment(g, seg);
            }
            g.input_segmenter = None;
        }
        let mut streams = vec![];
        let mut lanes = std::mem::take(&mut g.lanes);
        for l in lanes.iter_mut() {
            let segs = l.segmenter.flush("idle", perf);
            for seg in segs {
                self.on_voice_segment(g, &l.target, &mut l.partial_revision, seg);
            }
            streams.push(l.stream.clone());
        }
        if let Some(a) = g.asr.take() {
            streams.push(a.stream);
        }
        g.source_sid = None;
        g.reconnecting.clear();
        for s in streams {
            s.stop();
        }
    }

    fn set_state(&self, g: &mut Inner, state: RoomState, message: Option<&str>) {
        g.state = state;
        if let Some(r) = g.rec.as_mut() {
            r.event(state.as_str(), message);
        }
        self.publish_status(g, message);
    }

    fn publish_status(&self, g: &Inner, message: Option<&str>) {
        let st = self.store.lock();
        let mut extra = json!({
            "state": g.state.as_str(),
            "mode": g.translation.mode.as_str(),
            "targets": g.translation.targets,
            "sourceLang": g.translation.source_lang,
        });
        if let Some(p) = g.provider {
            extra["provider"] = json!(p.as_str());
        }
        if let Some(m) = message {
            extra["message"] = json!(m);
        }
        extra["voice_buffer"] = json!(st.get().voice_buffer());
        extra["audience_codec"] = json!(st.get().audience_codec());
        drop(st);
        self.hub.set_status(self.hub.envelope("session.status", extra));
    }

    fn publish_usage(self: &Arc<Self>, g: &mut Inner) {
        g.peak_viewers = g.peak_viewers.max(self.hub.viewer_count());
        let total: u64 = self.hub.listener_counts().values().filter_map(|v| v.as_u64()).sum();
        g.peak_listeners = g.peak_listeners.max(total as usize);
        let c = self.counters(g);
        let mut snap = g.usage.clone();
        snap.audio_seconds_sent = c.audio_sent_s.round();
        snap.audio_seconds_skipped = c.audio_skipped_s.round();
        snap.estimated_usd = (c.usd * 10_000.0).round() / 10_000.0;
        let mut u = serde_json::to_value(&snap).unwrap_or(Value::Null);
        crate::util::js_numbers(&mut u);
        self.hub.publish_operator(&self.hub.envelope("usage.update", json!({ "usage": u })));
        self.check_budget(g, c.usd);
    }

    fn counters(&self, g: &mut Inner) -> UsageCounters {
        if let Some(gate) = &g.gate {
            let (sent, skipped, _) = gate.stats();
            g.usage.audio_seconds_sent = sent / 1000.0;
            g.usage.audio_seconds_skipped = skipped / 1000.0;
        }
        let asr_usd = self.running_engine_usd(g);
        let u = &g.usage;
        UsageCounters {
            audio_sent_s: u.audio_seconds_sent,
            audio_skipped_s: u.audio_seconds_skipped,
            live_in: u.live_input_tokens,
            live_out: u.live_output_tokens,
            tr_req: u.translate_requests,
            tr_in: u.translate_input_tokens,
            tr_out: u.translate_output_tokens,
            passthrough: u.passthrough_segments,
            usd: u.estimated_usd + asr_usd,
        }
    }

    fn close_minute(&self, g: &mut Inner, partial: bool) {
        let Some(sid) = g.session_id.clone() else { return };
        if g.translation.mode == Mode::Mock {
            return;
        }
        let cur = self.counters(g);
        let d = cur.diff(&g.last_minute);
        g.last_minute = cur;
        g.minute_index += 1;
        if partial && d.audio_sent_s == 0.0 && d.usd == 0.0 {
            return;
        }
        if let Some(l) = &self.ledger {
            let mut rec = json!({
                "t": "minute",
                "ts": iso(now_ms()),
                "session": sid,
                "minute": g.minute_index,
                "mode": g.translation.mode.as_str(),
                "targets": g.session_targets,
            });
            if let Value::Object(m) = &mut rec {
                m.extend(d.to_json());
            }
            l.append(&rec);
        }
        let elapsed_h = ((now_ms() - g.started_at) as f64 / 3_600_000.0).max(1.0 / 60.0);
        let sep = paint(GRAY, " │ ");
        LOG.rate(
            [
                format!("⏱ {}", mmss((now_ms() - g.started_at) as f64 / 1000.0)),
                format!("🎙 {}s {}", d.audio_sent_s.round(), paint(GRAY, &format!("⏸ {}s", d.audio_skipped_s.round()))),
                if g.translation.mode.is_live_translate() {
                    format!("Live ⇡{} ⇣{} tok", kfmt(d.live_in), kfmt(d.live_out))
                } else {
                    format!("dịch {} câu ⇡{} ⇣{} tok", d.tr_req, kfmt(d.tr_in), kfmt(d.tr_out))
                },
                paint(GREEN, &format!("+{}", usd(d.usd))),
                paint(BOLD, &format!("Σ {}", usd(cur.usd))),
                paint(GRAY, &format!("≈ {}/h", usd(cur.usd / elapsed_h))),
            ]
            .join(&sep),
        );
    }

    fn close_session(&self, g: &mut Inner, reason: &str) {
        let Some(sid) = g.session_id.clone() else { return };
        if g.started_at == 0 || g.translation.mode == Mode::Mock {
            return;
        }
        self.settle_engine_cost(g);
        self.close_minute(g, true);
        let c = self.counters(g);
        let r6 = |v: f64| (v * 1e6).round() / 1e6;
        let keys: Vec<Value> = g
            .key_usage
            .iter()
            .map(|k| {
                let mut k = k.clone();
                k.audio_s = (k.audio_s * 10.0).round() / 10.0;
                k.usd = r6(k.usd);
                serde_json::to_value(k).unwrap_or(Value::Null)
            })
            .collect();
        let duration = ((now_ms() - g.started_at) as f64 / 1000.0).round();
        if let Some(l) = &self.ledger {
            let mut rec = json!({
                "t": "session",
                "id": sid,
                "started": iso(g.started_at),
                "ended": iso(now_ms()),
                "duration_s": duration,
                "mode": g.translation.mode.as_str(),
                "targets": g.session_targets,
                "source": g.translation.source_lang,
                "models": g.session_models,
                "peak_viewers": g.peak_viewers,
                "peak_listeners": g.peak_listeners,
                "stop_reason": reason,
            });
            if let Value::Object(m) = &mut rec {
                m.extend(c.to_json());
                m.insert("audio_sent_s".into(), json!((c.audio_sent_s * 10.0).round() / 10.0));
                m.insert("audio_skipped_s".into(), json!((c.audio_skipped_s * 10.0).round() / 10.0));
                m.insert("usd".into(), json!(r6(c.usd)));
                m.insert("keys".into(), json!(keys));
            }
            crate::util::js_numbers(&mut rec);
            l.append(&rec);
        }
        let total = c.audio_sent_s + c.audio_skipped_s;
        let saved = if total > 0.0 { (c.audio_skipped_s / total * 100.0).round() } else { 0.0 };
        let th = |v: f64| crate::util::thousands(v);
        let mut rows: Vec<(String, String)> = vec![
            ("Chế độ".into(), format!("{} → {}  {}", paint(CYAN, g.translation.mode.as_str()), g.session_targets.join(", "), paint(GRAY, &g.session_models.join(" + ")))),
            ("Thời lượng".into(), format!("{}  {}", mmss(duration), paint(GRAY, &format!("(dừng: {reason})")))),
            ("Audio".into(), format!("gửi {} s · bỏ im lặng {} s {}", c.audio_sent_s.round(), c.audio_skipped_s.round(), paint(GREEN, &format!("(-{saved}%)")))),
        ];
        if c.live_in > 0.0 || c.live_out > 0.0 {
            rows.push(("Token Live".into(), format!("⇡ {}  ⇣ {}", th(c.live_in), th(c.live_out))));
        }
        if c.tr_req > 0.0 {
            rows.push(("Dịch chữ".into(), format!("{} câu · ⇡ {} ⇣ {} tok", c.tr_req, th(c.tr_in), th(c.tr_out))));
        }
        if c.passthrough > 0.0 {
            rows.push(("Không cần dịch".into(), format!("{} câu (trùng ngôn ngữ đích)", c.passthrough)));
        }
        rows.push(("Người xem/nghe".into(), format!("tối đa {} / {}", g.peak_viewers, g.peak_listeners)));
        rows.push(("Chi phí ước tính".into(), format!("{}{}", paint(BOLD, &paint(GREEN, &usd(c.usd))), paint(GRAY, &format!("  ≈ {}/h · paid tier", usd(c.usd / (duration / 3600.0).max(1.0 / 60.0)))))));
        print_box(&format!("✦ TỔNG KẾT PHIÊN {}", sid.chars().take(8).collect::<String>()), &rows, "room");
    }
}
