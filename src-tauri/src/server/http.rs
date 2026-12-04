// Server HTTP/WebSocket.
//  - Cổng operator 127.0.0.1:8787: trang Admin, API điều khiển, WS audio vào, WS phụ đề.
//  - Cổng LAN 8788 (mặc định TẮT): chỉ trang /overlay, /watch, /listen và WS phụ đề/giọng, có viewer token.
// API key chỉ nằm ở server, không bao giờ gửi xuống trình duyệt.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::body::{Body, Bytes};
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::{DefaultBodyLimit, Path as UrlPath, Query, Request, State};
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{get, post, put};
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use once_cell::sync::Lazy;
use parking_lot::{Mutex, RwLock};
use regex::Regex;
use rust_embed::RustEmbed;
use serde_json::{json, Map, Value};
use tokio::sync::{mpsc, watch};

use super::audio::codec::AudioCodec;
use super::config::{load_config, load_dot_env, process_env, project_root, AppConfig};
use super::errors::{describe, Failure, Res};
use super::gemini::live::{check_key_rest, test_live_key};
use super::key_pool::{KeyEntry, KeyPool, KeyStatus};
use super::latency_export::ExportFormat;
use super::live::driver::kind_name;
use super::logger::{configure_log_file, Logger};
use super::network::{list_networks, pick_address};
use super::openai::chat::check_openai_key;
use super::openai::realtime::probe_openai_translate;
use super::outbox::{OutMsg, Outbox};
use super::recorder::{shift_srt, RecordingManager};
use super::room::{Room, RoomDeps};
use super::schema::{parse, parse_partial};
use super::secrets::{mask_key, Codec, SecretStore};
use super::security::{is_allowed_operator_host, is_allowed_operator_origin, is_lan_allowed_path, tokens_equal};
use super::soniox::stream::{check_soniox_key, probe_soniox_stream};
use super::store::*;
use super::usage_ledger::UsageLedger;
use crate::shared::api_key::{extract_api_keys, looks_like_api_key};
use crate::shared::data;
use crate::shared::glossary::{asr_vocabulary, dedupe_terms, Glossary};
use crate::shared::hotkeys::{default_hotkeys, is_hotkey_action, normalize_accelerator};
use crate::shared::languages::MAX_TARGETS;
use crate::shared::presets::preset_order;
use crate::shared::providers::{ProviderId, CHAIN_VERSION, PROVIDER_IDS};
use crate::shared::text_models::TextRouting;
use crate::util::{enc, iso, iso_now, jnum, now_ms, trunc};

const LOG: Logger = Logger::new("server");

/// Giao diện đã build (dist/web) nhúng vào file chạy. Bản debug đọc thẳng từ đĩa (vite build --watch thấy ngay).
#[derive(RustEmbed)]
#[folder = "../dist/web/"]
struct WebAssets;

/// App desktop cắm vào để Admin điều khiển cửa sổ phụ đề nổi.
pub trait DesktopHost: Send + Sync {
    /// {overlayVisible, editing, displays:[{id,label,primary}], displayId}
    fn info(&self) -> Value;
    fn set_overlay(&self, visible: Option<bool>, display_id: Option<i64>, edit: Option<bool>);
    fn open_path(&self, p: &Path);
    fn open_admin(&self);
    /// Đăng ký phím tắt toàn hệ thống; trả {action: true/false}.
    fn apply_hotkeys(&self, map: &Value) -> Value;
    fn hotkey_results(&self) -> Value;
}

struct LanServer {
    stop: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

#[derive(Default)]
struct HealthState {
    at: i64,
    sent: u64,
    dropped: u64,
    bytes: u64,
    rates: (f64, f64, f64),
    lags: Vec<f64>,
}

pub struct AppCtx {
    pub config: Arc<AppConfig>,
    pub pools: HashMap<ProviderId, Arc<KeyPool>>,
    pub store: Arc<Mutex<SettingsStore>>,
    pub room: Arc<Room>,
    pub ledger: Arc<UsageLedger>,
    pub secrets: Mutex<SecretStore>,
    pub recordings: Arc<RecordingManager>,
    pub client: reqwest::Client,
    desktop: RwLock<Option<Arc<dyn DesktopHost>>>,
    lan: tokio::sync::Mutex<Option<LanServer>>,
    lan_running: std::sync::atomic::AtomicBool,
    lan_error: Mutex<Option<String>>,
    publisher: Mutex<Option<Outbox>>,
    health: Mutex<HealthState>,
    started: Instant,
    port: AtomicU16,
    shutdown: watch::Sender<bool>,
}

fn env_keys(config: &AppConfig, p: ProviderId) -> Vec<KeyEntry> {
    if p == ProviderId::Google {
        config.keys.clone()
    } else {
        config.provider_keys.get(&p).cloned().unwrap_or_default()
    }
}

/// Key dùng thật = key nhập trong Admin (theo thứ tự) + key trong .env (không trùng).
fn merged_keys(config: &AppConfig, secrets: &SecretStore, p: ProviderId) -> Vec<KeyEntry> {
    let app: Vec<KeyEntry> = secrets.list_keys(p).into_iter().map(|k| KeyEntry { label: k.label, value: k.value }).collect();
    let seen: HashSet<String> = app.iter().map(|k| k.value.clone()).collect();
    let mut out = app;
    out.extend(env_keys(config, p).into_iter().filter(|k| !seen.contains(&k.value)).map(|k| KeyEntry { label: format!("env:{}", k.label), value: k.value }));
    out
}

impl AppCtx {
    pub fn create(config: AppConfig, codec: Codec) -> Arc<AppCtx> {
        let config = Arc::new(config);
        let secrets = SecretStore::new(&config.data_dir, codec);
        let mut pools = HashMap::new();
        for p in PROVIDER_IDS {
            let pool = Arc::new(KeyPool::new(merged_keys(&config, &secrets, p), config.key_rotation_max_rounds, config.key_cooldown_seconds as i64 * 1000));
            pool.set_on_rotate(Arc::new(move |from, to, reason| {
                let who = if p == ProviderId::Google { String::new() } else { format!("{} ", p.name()) };
                LOG.warn(format!("Chuyển API key {who}{from} → {to}. Lý do: {reason}"));
            }));
            pools.insert(p, pool);
        }
        let store = Arc::new(Mutex::new(SettingsStore::new(&config.data_dir)));
        let ledger = Arc::new(UsageLedger::new(&config.data_dir));
        let rec_root = if config.recordings_dir.is_empty() { config.data_dir.join("recordings") } else { PathBuf::from(&config.recordings_dir) };
        let recordings = Arc::new(RecordingManager::new(rec_root));
        // Phiên bị bỏ dở lần trước (mất điện, tắt ngang) → đóng lại cho gọn.
        recordings.recover_orphans();
        let client = reqwest::Client::builder().build().unwrap_or_default();
        let room = Room::new(RoomDeps {
            config: config.clone(),
            pools: pools.clone(),
            store: store.clone(),
            ledger: Some(ledger.clone()),
            recordings: Some(recordings.clone()),
            quota_dir: Some(config.data_dir.join("usage")),
            latency_dir: Some(config.data_dir.join("latency")),
            client: client.clone(),
        });
        let ctx = Arc::new(AppCtx {
            port: AtomicU16::new(config.operator_port),
            config,
            pools,
            store,
            room,
            ledger,
            secrets: Mutex::new(secrets),
            recordings,
            client,
            desktop: RwLock::new(None),
            lan: tokio::sync::Mutex::new(None),
            lan_running: Default::default(),
            lan_error: Mutex::new(None),
            publisher: Mutex::new(None),
            health: Mutex::new(HealthState { at: now_ms(), ..Default::default() }),
            started: Instant::now(),
            shutdown: watch::channel(false).0,
        });
        ctx
    }

    pub fn port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    pub fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port())
    }

    pub fn viewer_token(&self) -> String {
        self.store.lock().get().viewer_token.clone()
    }

    pub fn desktop(&self) -> Option<Arc<dyn DesktopHost>> {
        self.desktop.read().clone()
    }

    /// App desktop gắn vào sau khi server đã chạy.
    pub fn set_desktop(self: &Arc<Self>, d: Arc<dyn DesktopHost>) {
        *self.desktop.write() = Some(d);
        self.watch_auto_overlay();
    }

    pub fn refresh_keys(&self) {
        let s = self.secrets.lock();
        for p in PROVIDER_IDS {
            self.pools[&p].replace_keys(merged_keys(&self.config, &s, p));
        }
    }

    pub fn lan_running(&self) -> bool {
        self.lan_running.load(Ordering::Relaxed)
    }

    pub async fn lan_start(self: &Arc<Self>) -> Res<()> {
        let mut g = self.lan.lock().await;
        if g.is_some() {
            return Ok(());
        }
        let addr = format!("{}:{}", self.config.lan_viewer_host, self.config.lan_viewer_port);
        let listener = match tokio::net::TcpListener::bind(&addr).await {
            Ok(l) => l,
            Err(e) => {
                let msg = format!("listen {addr}: {e}");
                *self.lan_error.lock() = Some(msg.clone());
                return Err(Failure::msg(msg));
            }
        };
        let (stop, mut stop_rx) = watch::channel(false);
        let app = lan_router(self.clone(), stop.subscribe());
        let task = tokio::spawn(async move {
            let _ = axum::serve(listener, app.into_make_service_with_connect_info::<std::net::SocketAddr>())
                .with_graceful_shutdown(async move {
                    let _ = stop_rx.changed().await;
                })
                .await;
        });
        *self.lan_error.lock() = None;
        *g = Some(LanServer { stop, task });
        self.lan_running.store(true, Ordering::Relaxed);
        LOG.info(format!("Cổng LAN cho khán giả (chỉ đọc) đã mở ở cổng {}: {}", self.config.lan_viewer_port, or_none(&lan_addresses().join(", "))));
        Ok(())
    }

    pub async fn lan_stop(&self) {
        let Some(s) = self.lan.lock().await.take() else { return };
        self.lan_running.store(false, Ordering::Relaxed);
        let _ = s.stop.send(true);
        let mut task = s.task;
        if tokio::time::timeout(Duration::from_secs(3), &mut task).await.is_err() {
            task.abort();
        }
        LOG.info("Đã tắt cổng LAN cho khán giả.");
    }

    /// Đường dẫn khán giả (qua cổng LAN); None nếu cổng LAN tắt hoặc máy không có mạng.
    pub fn audience_url(&self) -> Option<String> {
        let (a, token) = {
            let s = self.store.lock();
            (s.get().audience.clone(), s.get().viewer_token.clone())
        };
        let address = pick_address(&list_networks(), a["address"].as_str())?;
        if !self.lan_running() {
            return None;
        }
        let targets = self.room.translation().targets;
        let lang = a["lang"].as_str().filter(|l| targets.iter().any(|t| t == l)).map(String::from).or_else(|| targets.first().cloned()).unwrap_or_else(|| "vi".into());
        Some(format!(
            "http://{}:{}/{}/{}?token={}&lang={}",
            address,
            self.config.lan_viewer_port,
            a["page"].as_str().unwrap_or("listen"),
            self.room.id,
            enc(&token),
            enc(&lang)
        ))
    }

    /// Cập nhật mã QR ở góc Overlay theo cài đặt hiện tại.
    pub fn refresh_audience_qr(&self) {
        let a = self.store.lock().get().audience.clone();
        let url = if a["overlay"].as_bool().unwrap_or(false) { self.audience_url() } else { None };
        let Some(url) = url else {
            self.room.hub.set_qr(Value::Null);
            return;
        };
        match qr_svg(&url) {
            Some(svg) => self.room.hub.set_qr(json!({ "svg": svg, "url": url, "label": a["overlayLabel"], "position": a["overlayPosition"], "sizePct": a["overlaySizePct"] })),
            None => LOG.warn("Không tạo được mã QR cho Overlay."),
        }
    }

    fn overlay_qr(&self) -> Value {
        let q = self.room.hub.get_qr();
        if q.is_null() {
            Value::Null
        } else {
            json!({ "url": q["url"] })
        }
    }

    /// App desktop: phiên chuyển sang RUNNING → tự hiện phụ đề nổi (nếu bật trong Cài đặt).
    fn watch_auto_overlay(self: &Arc<Self>) {
        let (ob, mut rx) = Outbox::new();
        self.room.hub.add_operator(ob.clone());
        let ctx = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut last = String::new();
            while let Some(m) = rx.recv().await {
                ob.sent(m.len());
                let OutMsg::Text(data) = m else { continue };
                if !data.contains("\"session.status\"") {
                    continue;
                }
                let Some(ctx) = ctx.upgrade() else { return };
                let st: Value = serde_json::from_str(&data).unwrap_or(Value::Null);
                let state = st["state"].as_str().unwrap_or("");
                if state == "RUNNING" && last != "RUNNING" && st["mode"] != "MOCK" && ctx.store.lock().get().flow_bool("autoShowOverlay") {
                    if let Some(d) = ctx.desktop() {
                        if d.info()["overlayVisible"] != true {
                            d.set_overlay(Some(true), None, None);
                        }
                    }
                }
                if !state.is_empty() {
                    last = state.to_string();
                }
            }
        });
    }

    /// Số đo sức khỏe cho bảng điều khiển trực tiếp.
    fn health_snapshot(&self) -> Value {
        let (sent, dropped, bytes) = self.room.hub.audio_stats();
        let now = now_ms();
        let mut h = self.health.lock();
        let dt = (now - h.at) as f64 / 1000.0;
        if dt >= 2.0 {
            let s = (sent - h.sent) as f64;
            let d = (dropped - h.dropped) as f64;
            h.rates = (
                (s / dt).round(),
                if s + d > 0.0 { (d / (s + d) * 1000.0).round() / 10.0 } else { 0.0 },
                ((bytes - h.bytes) as f64 * 8.0 / dt / 1e6 * 10.0).round() / 10.0,
            );
            h.at = now;
            h.sent = sent;
            h.dropped = dropped;
            h.bytes = bytes;
        }
        let mut lags = std::mem::take(&mut h.lags);
        lags.sort_by(|a, b| a.total_cmp(b));
        let p99 = if lags.is_empty() { 0.0 } else { lags[((lags.len() as f64 * 0.99).ceil() as usize).saturating_sub(1).min(lags.len() - 1)] };
        let rss = memory_stats::memory_stats().map(|m| m.physical_mem).unwrap_or(0);
        let mut v = json!({
            "loopLagMs": p99.round(),
            "rssMb": (rss as f64 / 1e6).round(),
            "uptimeS": self.started.elapsed().as_secs_f64().round(),
            "viewers": self.room.hub.viewer_count(),
            "listeners": self.room.hub.listener_total(),
            "maxViewers": self.config.max_viewers,
            "maxListeners": self.config.max_listeners,
            "audioOutMbps": h.rates.2,
            "audioDropPct": h.rates.1,
        });
        crate::util::js_numbers(&mut v);
        v
    }

    fn spawn_health_probe(self: &Arc<Self>) {
        // Đo độ trễ của runtime: nhịp 20 ms trễ > 50 ms là server bắt đầu quá tải.
        let w = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut last = Instant::now();
            loop {
                tokio::time::sleep(Duration::from_millis(20)).await;
                let Some(ctx) = w.upgrade() else { return };
                let late = (last.elapsed().as_secs_f64() * 1000.0 - 20.0).max(0.0);
                last = Instant::now();
                let mut h = ctx.health.lock();
                if h.lags.len() < 50_000 {
                    h.lags.push(late);
                }
            }
        });
    }

    fn key_view(&self, p: ProviderId) -> Value {
        let st: HashMap<String, KeyStatus> = self.pools[&p].status().into_iter().map(|k| (k.label.clone(), k)).collect();
        let s = self.secrets.lock();
        let app = s.list_keys(p);
        let mut keys: Vec<Value> = app
            .iter()
            .map(|k| {
                let mut o = json!({ "id": k.id, "label": k.label, "masked": mask_key(&k.value), "source": "app", "addedAt": k.added_at });
                merge_status(&mut o, st.get(&k.label));
                o
            })
            .collect();
        for k in env_keys(&self.config, p).into_iter().filter(|k| !app.iter().any(|a| a.value == k.value)) {
            let label = format!("env:{}", k.label);
            let mut o = json!({ "id": label, "label": label, "masked": mask_key(&k.value), "source": "env", "addedAt": null });
            merge_status(&mut o, st.get(&label));
            keys.push(o);
        }
        json!({ "provider": p.as_str(), "codec": s.codec_name(), "keys": keys })
    }

    /// Mọi key (app + .env) của mọi nhà cung cấp, tìm theo id.
    fn find_key(&self, id: &str) -> Option<(String, ProviderId)> {
        if let Some(k) = self.secrets.lock().all_keys().iter().find(|k| k.id == id) {
            return Some((k.value.clone(), k.provider));
        }
        for p in PROVIDER_IDS {
            if let Some(e) = env_keys(&self.config, p).into_iter().find(|k| format!("env:{}", k.label) == id) {
                return Some((e.value, p));
            }
        }
        None
    }

    /// Model Google Live Translate đang chọn (Admin → Nhà cung cấp). Trả bản sao: không giữ khóa store qua await.
    pub fn voice_model(&self) -> String {
        self.store.lock().get().providers.google.voice_model.clone()
    }

    /// Thử key. keyValid=false mới là key sai → không lưu.
    async fn run_key_test(&self, value: &str, p: ProviderId) -> Value {
        let fail = |kind: &str, message: &str, valid: bool| json!({ "ok": false, "kind": kind, "message": message, "keyValid": valid });
        match p {
            ProviderId::Soniox => {
                let (ms, models) = match check_soniox_key(&self.client, value, &self.config.soniox_api_url, 15_000).await {
                    Ok(r) => r,
                    Err((kind, msg)) => return fail(kind, &msg, false),
                };
                // REST trả 200 cả khi tài khoản chưa nạp tiền → mở thử một stream rất ngắn.
                let model = self.store.lock().get().providers.soniox.model.clone();
                match probe_soniox_stream(value, &self.config.soniox_ws_url, &model, 1500).await {
                    Ok(()) => json!({ "ok": true, "ms": ms, "keyValid": true, "models": models }),
                    Err((_, kind, msg)) => fail(kind, &msg, kind != "key"),
                }
            }
            ProviderId::Openai => {
                let (ms, models) = match check_openai_key(&self.client, value, &self.config.openai_api_url, 10_000).await {
                    Ok(r) => r,
                    Err((kind, msg)) => return fail(kind, &msg, kind == "quota"),
                };
                match probe_openai_translate(value, "vi").await {
                    Ok(()) => json!({ "ok": true, "ms": ms, "keyValid": true, "models": models }),
                    Err((kind, msg)) => {
                        static BAL: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)insufficient_quota|billing|balance|exceeded your current quota").unwrap());
                        let k = if BAL.is_match(&msg) { "balance" } else { kind_name(kind) };
                        fail(k, &msg, true)
                    }
                }
            }
            ProviderId::Google => match test_live_key(value, &self.voice_model(), 12_000).await {
                Ok(ms) => json!({ "ok": true, "ms": ms, "keyValid": true }),
                Err((kind, msg)) => {
                    let k = kind_name(kind);
                    if k == "network" {
                        return fail(k, &msg, false);
                    }
                    let rest = check_key_rest(&self.client, value, 8000).await;
                    fail(k, &msg, rest == "ok")
                }
            },
        }
    }
}

fn merge_status(o: &mut Value, s: Option<&KeyStatus>) {
    let v = match s {
        Some(s) => json!({ "active": s.active, "failures": s.failures, "lastError": s.last_error, "coolingDownMs": s.cooling_down_ms }),
        None => json!({ "active": false, "failures": 0, "lastError": null, "coolingDownMs": 0 }),
    };
    if let (Value::Object(a), Value::Object(b)) = (o, v) {
        a.extend(b);
    }
}

fn or_none(s: &str) -> String {
    if s.is_empty() {
        "chưa có mạng".into()
    } else {
        s.into()
    }
}

fn lan_addresses() -> Vec<String> {
    list_networks().into_iter().map(|n| n.address).collect()
}

/// Mã QR dạng SVG (lề 1 ô, mức sửa lỗi M).
pub fn qr_svg(text: &str) -> Option<String> {
    use qrcode::{Color, EcLevel, QrCode};
    let code = QrCode::with_error_correction_level(text.as_bytes(), EcLevel::M).ok()?;
    let w = code.width();
    let colors = code.to_colors();
    let size = w + 2;
    let mut path = String::new();
    for y in 0..w {
        let mut x = 0;
        while x < w {
            if colors[y * w + x] == Color::Dark {
                let start = x;
                while x < w && colors[y * w + x] == Color::Dark {
                    x += 1;
                }
                path.push_str(&format!("M{} {}h{}v1h-{}z", start + 1, y + 1, x - start, x - start));
            } else {
                x += 1;
            }
        }
    }
    Some(format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{s}\" height=\"{s}\" viewBox=\"0 0 {s} {s}\" shape-rendering=\"crispEdges\"><path fill=\"#ffffff\" d=\"M0 0h{s}v{s}H0z\"/><path fill=\"#000000\" d=\"{path}\"/></svg>\n",
        s = size
    ))
}

// ───────────────────────── tiện ích phản hồi ─────────────────────────

fn ok_json(v: Value) -> Response {
    let mut v = v;
    crate::util::js_numbers(&mut v);
    (StatusCode::OK, [(header::CONTENT_TYPE, "application/json; charset=utf-8")], crate::util::to_js_string(&v)).into_response()
}

fn err(status: u16, msg: &str, code: Option<&str>) -> Response {
    let mut v = json!({ "error": msg });
    if let Some(c) = code {
        v["code"] = json!(c);
    }
    (StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST), [(header::CONTENT_TYPE, "application/json; charset=utf-8")], v.to_string()).into_response()
}

fn err_of(status: u16, e: &Failure) -> Response {
    err(status, &describe(e), e.user_code())
}

fn body_json(b: &Bytes) -> Option<Value> {
    if b.is_empty() {
        return None;
    }
    serde_json::from_slice(b).ok()
}

type Q = Query<HashMap<String, String>>;

/// Số nguyên trong query (như z.coerce.number().int().min().max().default()).
fn qint(q: &HashMap<String, String>, k: &str, min: i64, max: i64, def: i64) -> Result<i64, Response> {
    match q.get(k) {
        None => Ok(def),
        Some(s) => match s.trim().parse::<f64>() {
            Ok(v) if v.fract() == 0.0 && v >= min as f64 && v <= max as f64 => Ok(v as i64),
            _ => Err(err(400, &format!("{k}: không hợp lệ"), Some("INVALID"))),
        },
    }
}

fn provider_of(v: Option<&str>) -> ProviderId {
    v.and_then(ProviderId::parse).unwrap_or(ProviderId::Google)
}

// ───────────────────────── WebSocket chung ─────────────────────────

/// Task ghi socket: lấy tin trong hàng gửi, ghi ra, trừ bộ đếm byte chờ.
async fn pump(mut sink: futures_util::stream::SplitSink<WebSocket, Message>, mut rx: mpsc::UnboundedReceiver<OutMsg>, ob: Outbox) {
    while let Some(m) = rx.recv().await {
        let n = m.len();
        let r = match m {
            OutMsg::Text(s) => sink.send(Message::Text(s.into())).await,
            OutMsg::Binary(b) => sink.send(Message::Binary(b)).await,
            OutMsg::Close(code, reason) => {
                let _ = sink.send(Message::Close(Some(CloseFrame { code, reason: reason.into() }))).await;
                break;
            }
        };
        ob.sent(n);
        if r.is_err() {
            break;
        }
    }
    ob.mark_closed();
    let _ = sink.close().await;
}

async fn reject(mut socket: WebSocket, code: u16, reason: &str) {
    let _ = socket.send(Message::Close(Some(CloseFrame { code, reason: reason.to_string().into() }))).await;
}

/// Đọc tin đến cho tới khi socket đóng hoặc server tắt (cổng LAN tắt / app thoát).
async fn next_msg(rx: &mut futures_util::stream::SplitStream<WebSocket>, stop: &mut watch::Receiver<bool>) -> Option<Message> {
    if *stop.borrow() {
        return None;
    }
    tokio::select! {
        m = rx.next() => match m {
            Some(Ok(Message::Close(_))) | Some(Err(_)) | None => None,
            Some(Ok(m)) => Some(m),
        },
        _ = stop.changed() => None,
    }
}

fn pong(ob: &Outbox, m: &Value) -> bool {
    if m["type"] != "ping" {
        return false;
    }
    if let Some(c) = m["c"].as_f64() {
        ob.send_text(format!("{{\"type\":\"pong\",\"c\":{},\"s\":{}}}", jnum(c), now_ms()));
    }
    true
}

#[derive(Clone)]
struct Srv {
    ctx: Arc<AppCtx>,
    stop: watch::Receiver<bool>,
}

async fn ws_caption(State(s): State<Srv>, UrlPath(room): UrlPath<String>, Query(q): Q, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(1 << 20).on_upgrade(move |socket| async move {
        let ctx = s.ctx;
        if room != ctx.room.id || !tokens_equal(q.get("token").map(|s| s.as_str()), &ctx.viewer_token()) {
            return reject(socket, 4401, "viewer token không hợp lệ").await;
        }
        if ctx.room.hub.viewer_count() >= ctx.config.max_viewers {
            return reject(socket, 4429, "quá số người xem tối đa").await;
        }
        let (sink, mut rx) = socket.split();
        let (ob, orx) = Outbox::new();
        tokio::spawn(pump(sink, orx, ob.clone()));
        ctx.room.hub.add_viewer(ob.clone());
        let mut stop = s.stop;
        // Kênh viewer chỉ đọc: bỏ qua mọi tin gửi lên.
        while next_msg(&mut rx, &mut stop).await.is_some() {}
        ctx.room.hub.remove_viewer(ob.id);
        ob.close(1001, "");
    })
}

async fn ws_audio(State(s): State<Srv>, UrlPath((room, lang)): UrlPath<(String, String)>, Query(q): Q, ws: WebSocketUpgrade) -> Response {
    let codec = match q.get("codec") {
        None => Some(AudioCodec::Pcm24),
        Some(c) => AudioCodec::parse(c),
    };
    let (Some(codec), true) = (codec, lang.chars().count() <= 16) else {
        return err(400, "Tham số không hợp lệ", Some("INVALID"));
    };
    ws.max_message_size(1 << 20).on_upgrade(move |socket| async move {
        let ctx = s.ctx;
        if room != ctx.room.id || !tokens_equal(q.get("token").map(|s| s.as_str()), &ctx.viewer_token()) {
            return reject(socket, 4401, "viewer token không hợp lệ").await;
        }
        if ctx.room.hub.listener_total() >= ctx.config.max_listeners {
            return reject(socket, 4429, "quá số người nghe tối đa").await;
        }
        let (sink, mut rx) = socket.split();
        let (ob, orx) = Outbox::new();
        tokio::spawn(pump(sink, orx, ob.clone()));
        ctx.room.hub.add_listener(&lang, ob.clone(), codec);
        let mut stop = s.stop;
        // Trình phát gửi thống kê độ trễ mỗi 10 s + ping đồng bộ đồng hồ.
        while let Some(m) = next_msg(&mut rx, &mut stop).await {
            let Message::Text(t) = m else { continue };
            if t.len() > 4096 {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(&t) else { continue };
            if !pong(&ob, &v) {
                ctx.room.on_listener_stats(&lang, &v);
            }
        }
        ctx.room.hub.remove_listener(&lang, codec, ob.id);
        ob.close(1001, "");
    })
}

async fn ws_admin(State(s): State<Srv>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(1 << 20).on_upgrade(move |socket| async move {
        let ctx = s.ctx;
        let (sink, mut rx) = socket.split();
        let (ob, orx) = Outbox::new();
        tokio::spawn(pump(sink, orx, ob.clone()));
        ctx.room.hub.add_operator(ob.clone());
        let mut stop = s.stop;
        while let Some(m) = next_msg(&mut rx, &mut stop).await {
            if let Message::Text(t) = m {
                let (ctx, ob) = (ctx.clone(), ob.clone());
                let t = t.to_string();
                tokio::spawn(async move { handle_admin_command(&ctx, &t, &ob).await });
            }
        }
        ctx.room.hub.remove_operator(ob.id);
        ob.close(1001, "");
    })
}

async fn ws_source(State(s): State<Srv>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(1 << 20).on_upgrade(move |socket| async move {
        let ctx = s.ctx;
        let (sink, mut rx) = socket.split();
        let (ob, orx) = Outbox::new();
        {
            let mut p = ctx.publisher.lock();
            if p.as_ref().map(|o| !o.is_closed()).unwrap_or(false) {
                drop(p);
                tokio::spawn(pump(sink, orx, ob.clone()));
                ob.close(4409, "Đã có một nguồn đang phát cho phòng này");
                return;
            }
            *p = Some(ob.clone());
        }
        tokio::spawn(pump(sink, orx, ob.clone()));
        ctx.room.set_source_connected(true);
        LOG.info("Nguồn audio đã kết nối");
        let mut stop = s.stop;
        while let Some(m) = next_msg(&mut rx, &mut stop).await {
            match m {
                Message::Binary(b) => ctx.room.on_audio(b),
                Message::Text(t) => {
                    let Ok(v) = serde_json::from_str::<Value>(&t) else { continue };
                    if pong(&ob, &v) {
                        continue;
                    }
                    if let Some((rms, clipping, track, ct, rtt, input)) = parse_source_state(&v) {
                        ctx.room.on_source_state(rms, clipping, &track);
                        if let Some(ct) = ct {
                            ctx.room.on_source_clock(ct, rtt, input);
                        }
                    }
                }
                _ => {}
            }
        }
        let mine = ctx.publisher.lock().as_ref().map(|o| o.id == ob.id).unwrap_or(false);
        ob.close(1001, "");
        if !mine {
            return;
        }
        *ctx.publisher.lock() = None;
        ctx.room.set_source_connected(false);
        LOG.info("Nguồn audio đã ngắt");
        ctx.room.on_source_state(0.0, false, "none");
    })
}

type SourceState = (f64, bool, String, Option<f64>, Option<f64>, Option<f64>);

fn parse_source_state(v: &Value) -> Option<SourceState> {
    if v["type"] != "source.state" {
        return None;
    }
    let rms = v["rms"].as_f64()?;
    let clipping = v["clipping"].as_bool()?;
    let track = v["track"].as_str().filter(|t| ["live", "ended", "muted", "none"].contains(t))?;
    let opt_num = |k: &str, max: f64| -> Result<Option<f64>, ()> {
        match v.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(x) => x.as_f64().filter(|n| (0.0..=max).contains(n)).map(Some).ok_or(()),
        }
    };
    let ct = match v.get("ct") {
        None => None,
        Some(x) => Some(x.as_f64()?),
    };
    let rtt = opt_num("rtt", 60_000.0).ok()?;
    let input = opt_num("in_ms", 5000.0).ok()?;
    Some((rms, clipping, track.to_string(), ct, rtt, input))
}

async fn handle_admin_command(ctx: &Arc<AppCtx>, raw: &str, ob: &Outbox) {
    let Ok(cmd) = serde_json::from_str::<Value>(raw) else { return };
    let Some(t) = cmd.get("type").and_then(|t| t.as_str()) else { return };
    let room = &ctx.room;
    let res: Res<()> = match t {
        "start" => room.start(cmd.get("settings").filter(|v| !v.is_null()), false).await,
        "stop" => {
            room.stop("operator").await;
            Ok(())
        }
        "mute" => {
            room.set_muted(crate::shared::json::truthy(cmd.get("muted")));
            Ok(())
        }
        "set-translation" => room.set_translation(&cmd["settings"]).map(|_| ()),
        "set-style" => {
            room.set_style(sanitize_style(&cmd["style"], &room.hub.get_style()));
            Ok(())
        }
        "clear-caption" => {
            room.hub.clear_captions();
            Ok(())
        }
        "mock-caption" => {
            let text = match &cmd["text"] {
                Value::String(s) => s.clone(),
                Value::Null => "null".into(),
                v => v.to_string(),
            };
            room.publish_mock_caption(&trunc(&text, 500));
            Ok(())
        }
        _ => Ok(()),
    };
    if let Err(e) = res {
        let mut m = json!({ "event_type": "command.error", "message": describe(&e) });
        if let Some(c) = e.user_code() {
            m["code"] = json!(c);
        }
        ob.send_text(m.to_string());
    }
}

/// Thao tác của phím tắt (app desktop: phím toàn hệ thống; Admin: phím khi tab đang chọn).
pub async fn run_action(ctx: &Arc<AppCtx>, action: &str) -> String {
    let room = &ctx.room;
    let style = room.hub.get_style();
    match action {
        "toggleTranslate" => {
            if room.is_running() {
                room.stop("operator").await;
                return "stopped".into();
            }
            // Bắt đầu dịch cần trình duyệt mở nguồn âm thanh → chuyển cho trang Admin xử lý.
            room.hub.publish_operator(&room.hub.envelope("hotkey", json!({ "action": "start" })));
            "start-requested".into()
        }
        "toggleMute" => {
            if !room.is_running() {
                return "not-running".into();
            }
            room.set_muted(room.state().as_str() != "PAUSED");
            if room.state().as_str() == "PAUSED" { "muted" } else { "unmuted" }.into()
        }
        "clearCaption" => {
            room.hub.clear_captions();
            "cleared".into()
        }
        "fontUp" | "fontDown" => {
            let cur = style["fontSizePx"].as_f64().unwrap_or(48.0);
            let size = (cur + if action == "fontUp" { 4.0 } else { -4.0 }).clamp(20.0, 160.0);
            let mut s = style.clone();
            s["fontSizePx"] = jnum(size);
            s["presetId"] = json!("custom");
            room.set_style(s);
            crate::util::num_str(size)
        }
        "nextPreset" => {
            let custom = ctx.store.lock().get().custom_presets.clone();
            let mut ids = preset_order();
            ids.extend(custom.iter().filter_map(|p| p["id"].as_str().map(String::from)));
            let cur = style["presetId"].as_str().unwrap_or("");
            let i = ids.iter().position(|x| x == cur).map(|i| i as i64).unwrap_or(-1);
            let id = ids[((i + 1) as usize) % ids.len()].clone();
            let p = data::get("presets").get(&id).cloned().or_else(|| custom.iter().find(|c| c["id"] == id.as_str()).map(|c| c["style"].clone()));
            if let Some(mut p) = p {
                p["presetId"] = json!(id);
                room.set_style(p);
            }
            id
        }
        "toggleOverlay" => {
            let Some(d) = ctx.desktop() else { return "no-desktop".into() };
            d.set_overlay(Some(d.info()["overlayVisible"] != true), None, None);
            if d.info()["overlayVisible"] == true { "shown" } else { "hidden" }.into()
        }
        "editOverlay" => {
            let Some(d) = ctx.desktop() else { return "no-desktop".into() };
            d.set_overlay(Some(true), None, Some(d.info()["editing"] != true));
            if d.info()["editing"] == true { "editing" } else { "locked" }.into()
        }
        "openAdmin" => {
            if let Some(d) = ctx.desktop() {
                d.open_admin();
            }
            "opened".into()
        }
        _ => "unknown".into(),
    }
}

// ───────────────────────── giao diện tĩnh ─────────────────────────

fn web_root_override() -> Option<PathBuf> {
    std::env::var("OPENLIVA_WEB_ROOT").ok().filter(|s| !s.is_empty()).map(PathBuf::from)
}

fn web_file(path: &str) -> Option<(Vec<u8>, String)> {
    let path = path.trim_start_matches('/');
    if path.is_empty() || path.split('/').any(|seg| seg == ".." || seg.starts_with('.')) {
        return None;
    }
    let mime = mime_guess::from_path(path).first_or_octet_stream().to_string();
    if let Some(root) = web_root_override() {
        let p = root.join(path);
        return p.is_file().then(|| std::fs::read(&p).ok()).flatten().map(|d| (d, mime));
    }
    WebAssets::get(path).map(|f| (f.data.into_owned(), mime))
}

fn with_charset(m: &str) -> String {
    if m.starts_with("text/") || m == "application/javascript" || m == "application/json" || m == "image/svg+xml" {
        format!("{m}; charset=utf-8")
    } else {
        m.to_string()
    }
}

async fn static_or_index(req: Request) -> Response {
    let path = req.uri().path().to_string();
    if req.method() == Method::GET || req.method() == Method::HEAD {
        let decoded = percent_encoding::percent_decode_str(&path).decode_utf8_lossy().to_string();
        if let Some((data, mime)) = web_file(&decoded) {
            // Tệp có mã băm (assets/) cache lâu; còn lại luôn hỏi lại.
            let cache = if decoded.starts_with("/assets/") { "public, max-age=31536000, immutable" } else { "public, max-age=0" };
            return ([(header::CONTENT_TYPE, with_charset(&mime)), (header::CACHE_CONTROL, cache.into())], data).into_response();
        }
        if !path.starts_with("/api/") && !path.starts_with("/ws/") {
            if let Some((data, _)) = web_file("index.html") {
                return ([(header::CONTENT_TYPE, "text/html; charset=utf-8"), (header::CACHE_CONTROL, "no-cache")], data).into_response();
            }
            return (
                [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
                "<p>Giao diện đang được build hoặc chưa build. Chờ vài giây rồi tải lại; hoặc chạy <code>npm run build</code>. Khi phát triển cũng có thể mở <a href=\"http://127.0.0.1:5173/admin\">http://127.0.0.1:5173/admin</a>.</p>",
            )
                .into_response();
        }
    }
    err(404, "Không tìm thấy", None)
}

fn common_routes(r: Router<Srv>) -> Router<Srv> {
    r.route("/ws/caption/{room}", get(ws_caption)).route("/ws/audio/{room}/{lang}", get(ws_audio)).fallback(static_or_index)
}

fn lan_router(ctx: Arc<AppCtx>, stop: watch::Receiver<bool>) -> Router {
    async fn guard(req: Request, next: Next) -> Response {
        if req.method() != Method::GET || !is_lan_allowed_path(req.uri().path()) {
            return err(403, "Cổng LAN chỉ phục vụ trang xem phụ đề", None);
        }
        next.run(req).await
    }
    common_routes(Router::new()).layer(middleware::from_fn(guard)).layer(DefaultBodyLimit::max(1024)).with_state(Srv { ctx, stop })
}

// ───────────────────────── API operator ─────────────────────────

async fn operator_guard(State(s): State<Srv>, req: Request, next: Next) -> Response {
    let port = s.ctx.port();
    let verdict = {
        let h = |k: header::HeaderName| req.headers().get(k).and_then(|v| v.to_str().ok()).map(String::from);
        let p = req.uri().path();
        if !is_allowed_operator_host(h(header::HOST).as_deref(), port) {
            Some("Host không hợp lệ")
        } else if (p.starts_with("/api/") || p.starts_with("/ws/")) && !is_allowed_operator_origin(h(header::ORIGIN).as_deref(), port) {
            Some("Origin không hợp lệ")
        } else {
            None
        }
    };
    if let Some(m) = verdict {
        return err(403, m, None);
    }
    next.run(req).await
}

async fn api_status(State(s): State<Srv>) -> Response {
    let ctx = &s.ctx;
    let room = ctx.room.get_state();
    let st = ctx.store.lock().get().clone();
    let networks = list_networks();
    let health: Map<String, Value> = PROVIDER_IDS
        .iter()
        .map(|p| {
            let ks = ctx.pools[p].status();
            let usable = ks.iter().filter(|k| k.cooling_down_ms <= 0).count();
            let last = ks.iter().find_map(|k| k.last_error.clone());
            (p.as_str().to_string(), json!({ "usable": usable, "lastError": last }))
        })
        .collect();
    let text_models: Vec<String> = st.text_routing.models.iter().filter(|m| m.enabled).map(|m| m.id.clone()).collect();
    let desktop = match ctx.desktop() {
        Some(d) => {
            let mut v = json!({ "available": true });
            if let (Value::Object(a), Value::Object(b)) = (&mut v, d.info()) {
                a.extend(b);
            }
            v["hotkeys"] = d.hotkey_results();
            v
        }
        None => json!({ "available": false }),
    };
    let mut recording = st.recording.clone();
    recording["root"] = json!(ctx.recordings.root.to_string_lossy());
    recording["current"] = json!(ctx.room.recording_dir().map(|p| p.to_string_lossy().into_owned()));
    let addresses: Vec<String> = networks.iter().map(|n| n.address.clone()).collect();
    let address = pick_address(&networks, st.audience["address"].as_str());
    ok_json(json!({
        "room": room,
        "keys": ctx.pools[&ProviderId::Google].status(),
        "appKeys": ctx.secrets.lock().list_keys(ProviderId::Google).len(),
        "desktop": desktop,
        "recording": recording,
        "flow": st.flow,
        "hotkeys": st.hotkeys,
        "sync": st.sync,
        "models": {
            "asr": ctx.config.asr_model,
            "text": if text_models.is_empty() { ctx.config.text_model.clone() } else { text_models.join(" → ") },
            "voice": st.providers.google.voice_model,
            "soniox": st.providers.soniox.model,
        },
        "providers": {
            "settings": st.providers,
            "keys": PROVIDER_IDS.iter().map(|p| (p.as_str().to_string(), json!(ctx.pools[p].size()))).collect::<Map<_, _>>(),
            "health": health,
            "active": room["provider"],
            "fallbacks": room["fallbacks"],
        },
        "viewerToken": st.viewer_token,
        "style": ctx.room.hub.get_style(),
        "languages": data::get("languages"),
        "maxTargets": MAX_TARGETS,
        "presets": data::get("presets"),
        "customPresets": st.custom_presets,
        "lan": {
            "enabled": ctx.lan_running(),
            "controllable": true,
            "error": *ctx.lan_error.lock(),
            "port": ctx.config.lan_viewer_port,
            "addresses": addresses,
            "networks": networks,
            "address": address,
        },
        "audience": st.audience,
        "overlayQr": ctx.overlay_qr(),
        "health": ctx.health_snapshot(),
        "testMode": {
            "enabled": ctx.config.test_mode,
            "warnMinutes": ctx.config.test_mode_warn_minutes,
            "stopMinutes": ctx.config.test_mode_stop_minutes,
        },
    }))
}

async fn api_start(State(s): State<Srv>, UrlPath(_room): UrlPath<String>, Query(q): Q, body: Bytes) -> Response {
    let room = &s.ctx.room;
    let input = body_json(&body).filter(|v| !v.is_null()).unwrap_or_else(|| serde_json::to_value(room.translation()).unwrap());
    if let Err(m) = parse_translation(&input) {
        return err(400, &m, Some("INVALID"));
    }
    // ?test=1: thử đồng bộ bằng đoạn mẫu (không ghi bản ghi).
    let test = q.get("test").map(|v| v == "1").unwrap_or(false);
    match room.start(Some(&input), test).await {
        Ok(()) => ok_json(json!({ "ok": true, "room": room.get_state() })),
        Err(e) => err_of(409, &e),
    }
}

async fn api_stop(State(s): State<Srv>) -> Response {
    s.ctx.room.stop("operator").await;
    ok_json(json!({ "ok": true, "room": s.ctx.room.get_state() }))
}

async fn api_translation(State(s): State<Srv>, body: Bytes) -> Response {
    match s.ctx.room.set_translation(&body_json(&body).unwrap_or(Value::Null)) {
        Ok(t) => {
            s.ctx.refresh_audience_qr();
            ok_json(json!({ "ok": true, "translation": t }))
        }
        Err(e) => err_of(400, &e),
    }
}

async fn api_latency(State(s): State<Srv>, Query(q): Q) -> Response {
    match qint(&q, "n", 1, 200, 20) {
        Ok(n) => ok_json(s.ctx.room.latency_report(n as usize)),
        Err(r) => r,
    }
}

async fn api_latency_sessions(State(s): State<Srv>, Query(q): Q) -> Response {
    match qint(&q, "n", 1, 500, 50) {
        Ok(n) => ok_json(json!({ "current": s.ctx.room.latency_current_id(), "sessions": s.ctx.room.latency_sessions(n as usize) })),
        Err(r) => r,
    }
}

async fn api_latency_export(State(s): State<Srv>, Query(q): Q) -> Response {
    static ID: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[\w-]{4,64}$").unwrap());
    let ids_raw = q.get("ids").cloned().unwrap_or_default();
    let fmt = ExportFormat::parse(q.get("format").map(|s| s.as_str()).unwrap_or("md"));
    let packets = q.get("packets").map(|s| s.as_str()).unwrap_or("0");
    let (Some(fmt), true, true) = (fmt, (1..=20_000).contains(&ids_raw.len()), packets == "0" || packets == "1") else {
        return err(400, "Tham số không hợp lệ", Some("INVALID"));
    };
    let mut ids: Vec<String> = Vec::new();
    for x in ids_raw.split(',').map(|x| x.trim()).filter(|x| ID.is_match(x)) {
        if !ids.iter().any(|i| i == x) {
            ids.push(x.to_string());
        }
    }
    ids.truncate(200);
    let out = if ids.is_empty() { None } else { s.ctx.room.export_latency(&ids, fmt, packets == "1") };
    match out {
        Some(o) if o.sessions > 0 => (
            [
                (header::CONTENT_TYPE, o.content_type.to_string()),
                (header::CACHE_CONTROL, "no-store".into()),
                (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{}\"", o.filename)),
            ],
            o.body,
        )
            .into_response(),
        _ => err(404, "Không tìm thấy dữ liệu của các phiên đã chọn.", None),
    }
}

async fn api_usage(State(s): State<Srv>, Query(q): Q) -> Response {
    match qint(&q, "days", 1, 366, 30) {
        Ok(d) => ok_json(s.ctx.ledger.report(d as f64)),
        Err(r) => r,
    }
}

async fn api_usage_csv(State(s): State<Srv>, Query(q): Q) -> Response {
    let days = match qint(&q, "days", 1, 366, 365) {
        Ok(d) => d,
        Err(r) => return r,
    };
    (
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"openliva-usage-{}.csv\"", &iso(now_ms())[..10])),
        ],
        format!("\u{FEFF}{}", s.ctx.ledger.csv(days as f64)),
    )
        .into_response()
}

async fn api_presets_add(State(s): State<Srv>, body: Bytes) -> Response {
    let b = body_json(&body).unwrap_or(Value::Null);
    let name = b["name"].as_str().map(|n| n.trim().to_string()).filter(|n| !n.is_empty() && n.chars().count() <= 60);
    let Some(name) = name else { return err(400, "Tên mẫu không hợp lệ", Some("INVALID")) };
    let ctx = &s.ctx;
    if ctx.store.lock().get().custom_presets.len() >= MAX_CUSTOM_PRESETS {
        return err(400, &format!("Tối đa {MAX_CUSTOM_PRESETS} mẫu"), Some("INVALID"));
    }
    let id = format!("user-{}", &new_token()[..10]);
    let mut style = sanitize_style(b.get("style").unwrap_or(&Value::Null), &ctx.room.hub.get_style());
    style["presetId"] = json!(id);
    let preset = json!({ "id": id, "name": name, "style": style, "createdAt": iso_now() });
    ctx.store.lock().update(|st| st.custom_presets.push(preset.clone()));
    ok_json(json!({ "ok": true, "preset": preset }))
}

async fn api_presets_del(State(s): State<Srv>, UrlPath(id): UrlPath<String>) -> Response {
    s.ctx.store.lock().update(|st| st.custom_presets.retain(|p| p["id"] != id.as_str()));
    ok_json(json!({ "ok": true }))
}

// ---------- API key ----------

async fn api_keys_get(State(s): State<Srv>, Query(q): Q) -> Response {
    ok_json(s.ctx.key_view(provider_of(q.get("provider").map(|s| s.as_str()))))
}

async fn api_keys_add(State(s): State<Srv>, body: Bytes) -> Response {
    let ctx = &s.ctx;
    let b = body_json(&body).unwrap_or(Value::Null);
    let value = b["value"].as_str().map(|v| v.trim().to_string()).filter(|v| (10..=300).contains(&v.chars().count()));
    let label = b.get("label").and_then(|l| l.as_str()).map(String::from);
    let label_ok = b.get("label").map(|l| l.as_str().map(|s| s.chars().count() <= 40).unwrap_or(false)).unwrap_or(true);
    let test_ok = b.get("test").map(|t| t.is_boolean()).unwrap_or(true);
    let (Some(value), true, true) = (value, label_ok, test_ok) else { return err(400, "Key không hợp lệ", Some("INVALID")) };
    let do_test = b["test"].as_bool().unwrap_or(true);
    let provider = provider_of(b["provider"].as_str());
    if !looks_like_api_key(&value) {
        return err(400, "Đây không giống API key (key không có khoảng trắng, chỉ gồm chữ, số và . _ -). Hãy chép lại đúng cả key.", Some("KEY_FORMAT"));
    }
    let mut test = Value::Null;
    if do_test {
        test = ctx.run_key_test(&value, provider).await;
        // Lỗi mạng: vẫn lưu. Key sai/model sai: không lưu.
        if test["ok"] == false && test["kind"] != "network" && test["keyValid"] != true {
            let mut r = json!({ "error": test["message"], "code": "KEY_REJECTED", "kind": test["kind"] });
            crate::util::js_numbers(&mut r);
            return (StatusCode::BAD_REQUEST, [(header::CONTENT_TYPE, "application/json; charset=utf-8")], r.to_string()).into_response();
        }
    }
    if let Err(e) = ctx.secrets.lock().add_key(&value, label.as_deref(), provider) {
        return err(400, &e.message, Some("INVALID"));
    }
    ctx.refresh_keys();
    let note = if test.is_null() {
        String::new()
    } else if test["ok"] == true {
        format!(" (thử OK {} ms)", test["ms"])
    } else {
        " (chưa thử được: lỗi mạng)".into()
    };
    LOG.info(format!("Đã thêm API key {} {} từ Admin{note}.", provider.name(), mask_key(&value)));
    let mut out = json!({ "ok": true, "test": test });
    if let (Value::Object(a), Value::Object(b)) = (&mut out, ctx.key_view(provider)) {
        a.extend(b);
    }
    ok_json(out)
}

async fn api_keys_bulk(State(s): State<Srv>, body: Bytes) -> Response {
    let ctx = s.ctx.clone();
    let b = body_json(&body).unwrap_or(Value::Null);
    let text = b["text"].as_str().filter(|t| t.chars().count() <= 100_000);
    let prefix_ok = b.get("labelPrefix").map(|l| l.as_str().map(|s| s.chars().count() <= 30).unwrap_or(false)).unwrap_or(true);
    let (Some(text), true) = (text, prefix_ok) else { return err(400, "Dữ liệu không hợp lệ", Some("INVALID")) };
    let do_test = b["test"].as_bool().unwrap_or(true);
    let provider = provider_of(b["provider"].as_str());
    let prefix = b["labelPrefix"].as_str().map(String::from);
    let found = extract_api_keys(text);
    if found.is_empty() {
        return err(400, "Không thấy API key nào trong nội dung đã dán (key dài, không có khoảng trắng)", Some("KEY_FORMAT"));
    }
    let existing: HashSet<String> = {
        let s = ctx.secrets.lock();
        s.all_keys().iter().map(|k| k.value.clone()).chain(PROVIDER_IDS.iter().flat_map(|p| env_keys(&ctx.config, *p).into_iter().map(|k| k.value))).collect()
    };
    // Thử song song 4 key một lúc, giữ đúng thứ tự đã dán.
    let mut rows: Vec<Value> = futures_util::stream::iter(found.clone())
        .map(|v| {
            let (ctx, dup) = (ctx.clone(), existing.contains(&v));
            async move {
                let masked = mask_key(&v);
                if dup {
                    return json!({ "masked": masked, "result": "duplicate" });
                }
                let t = if do_test { Some(ctx.run_key_test(&v, provider).await) } else { None };
                match t {
                    Some(t) if t["ok"] == false && t["kind"] != "network" && t["keyValid"] != true => json!({ "masked": masked, "result": "rejected", "message": t["message"] }),
                    Some(t) if t["ok"] == false && t["keyValid"] != true => json!({ "masked": masked, "result": "added-untested" }),
                    Some(t) if t["ok"] == false => json!({ "masked": masked, "result": "added", "message": t["message"] }),
                    _ => json!({ "masked": masked, "result": "added" }),
                }
            }
        })
        .buffered(4)
        .collect()
        .await;
    {
        let mut sec = ctx.secrets.lock();
        let mut n = sec.list_keys(provider).len();
        for (i, r) in rows.iter_mut().enumerate() {
            if r["result"] != "added" && r["result"] != "added-untested" {
                continue;
            }
            n += 1;
            let label = prefix.as_ref().map(|p| format!("{} {}", p.trim(), n));
            if let Err(e) = sec.add_key(&found[i], label.as_deref(), provider) {
                r["result"] = json!("full");
                r["message"] = json!(e.message);
            }
        }
    }
    ctx.refresh_keys();
    let count = |k: &str| rows.iter().filter(|r| r["result"] == k).count();
    let added = count("added") + count("added-untested");
    LOG.info(format!("Thêm hàng loạt {}: {}/{} key mới (trùng {}, bị từ chối {}).", provider.name(), added, found.len(), count("duplicate"), count("rejected")));
    let mut out = json!({ "ok": true, "rows": rows });
    if let (Value::Object(a), Value::Object(b)) = (&mut out, ctx.key_view(provider)) {
        a.extend(b);
    }
    ok_json(out)
}

async fn api_key_rename(State(s): State<Srv>, UrlPath(id): UrlPath<String>, body: Bytes) -> Response {
    let b = body_json(&body).unwrap_or(Value::Null);
    let Some(label) = b["label"].as_str().filter(|l| l.chars().count() <= 40) else { return err(400, "Tên không hợp lệ", Some("INVALID")) };
    if let Err(e) = s.ctx.secrets.lock().rename_key(&id, label) {
        return err(400, &e.message, Some("INVALID"));
    }
    s.ctx.refresh_keys();
    let p = s.ctx.find_key(&id).map(|k| k.1).unwrap_or(ProviderId::Google);
    ok_json(s.ctx.key_view(p))
}

async fn api_keys_test_all(State(s): State<Srv>, Query(q): Q) -> Response {
    let ctx = s.ctx.clone();
    let provider = provider_of(q.get("provider").map(|s| s.as_str()));
    let all: Vec<(String, String)> = {
        let sec = ctx.secrets.lock();
        let app = sec.list_keys(provider);
        let mut v: Vec<(String, String)> = app.iter().map(|k| (k.id.clone(), k.value.clone())).collect();
        v.extend(env_keys(&ctx.config, provider).into_iter().filter(|k| !app.iter().any(|a| a.value == k.value)).map(|k| (format!("env:{}", k.label), k.value)));
        v
    };
    let results: Vec<(String, Value)> = futures_util::stream::iter(all)
        .map(|(id, v)| {
            let ctx = ctx.clone();
            async move { (id, ctx.run_key_test(&v, provider).await) }
        })
        .buffered(4)
        .collect()
        .await;
    ok_json(json!({ "results": results.into_iter().collect::<Map<_, _>>() }))
}

async fn api_key_test(State(s): State<Srv>, UrlPath(id): UrlPath<String>) -> Response {
    let Some((v, p)) = s.ctx.find_key(&id) else { return err(404, "Không tìm thấy key", None) };
    ok_json(json!({ "test": s.ctx.run_key_test(&v, p).await }))
}

async fn api_key_first(State(s): State<Srv>, UrlPath(id): UrlPath<String>) -> Response {
    s.ctx.secrets.lock().move_first(&id);
    s.ctx.refresh_keys();
    let p = s.ctx.find_key(&id).map(|k| k.1).unwrap_or(ProviderId::Google);
    ok_json(s.ctx.key_view(p))
}

async fn api_key_delete(State(s): State<Srv>, UrlPath(id): UrlPath<String>) -> Response {
    let p = s.ctx.find_key(&id).map(|k| k.1).unwrap_or(ProviderId::Google);
    s.ctx.secrets.lock().remove_key(&id);
    s.ctx.refresh_keys();
    ok_json(s.ctx.key_view(p))
}

// ---------- Nhà cung cấp ----------

fn provider_view(ctx: &AppCtx) -> Value {
    let room = ctx.room.get_state();
    let caps: Map<String, Value> = PROVIDER_IDS
        .iter()
        .map(|p| {
            use crate::shared::providers::{capable, Pipeline};
            (p.as_str().to_string(), json!({ "voice": capable(*p, Pipeline::Voice), "caption": capable(*p, Pipeline::Caption), "text": capable(*p, Pipeline::Text) }))
        })
        .collect();
    json!({
        "settings": ctx.store.lock().get().providers,
        "capabilities": caps,
        "keys": PROVIDER_IDS.iter().map(|p| (p.as_str().to_string(), json!(ctx.pools[p].size()))).collect::<Map<_, _>>(),
        "active": room["provider"],
        "fallbacks": room["fallbacks"],
    })
}

async fn api_providers_get(State(s): State<Srv>) -> Response {
    ok_json(provider_view(&s.ctx))
}

async fn api_providers_put(State(s): State<Srv>, body: Bytes) -> Response {
    let mut v = match parse(&PROVIDER_SETTINGS_SCHEMA, &body_json(&body).unwrap_or(Value::Null)) {
        Ok(v) => v,
        Err(m) => return err(400, &format!("Cấu hình nhà cung cấp không hợp lệ: {m}"), Some("INVALID")),
    };
    // Thứ tự do operator tự sắp: đánh dấu phiên bản hiện tại để không bị đổi lại khi nạp cài đặt.
    v["chainVersion"] = json!(CHAIN_VERSION);
    let p = migrate_providers(&v);
    s.ctx.store.lock().update(|st| st.providers = p);
    ok_json(provider_view(&s.ctx))
}

async fn api_provider_switch(State(s): State<Srv>, body: Bytes) -> Response {
    let b = body_json(&body).unwrap_or(Value::Null);
    let Some(p) = b["provider"].as_str().and_then(ProviderId::parse) else { return err(400, "Nhà cung cấp không hợp lệ", Some("INVALID")) };
    if !s.ctx.room.is_running() {
        return err(409, "Chưa có phiên đang chạy", Some("INVALID"));
    }
    match s.ctx.room.switch_provider("operator chuyển tay", Some(p)).await {
        Ok(()) => ok_json(provider_view(&s.ctx)),
        Err(e) => err_of(400, &e),
    }
}

// ---------- Cổng LAN + QR ----------

async fn api_lan(State(s): State<Srv>, body: Bytes) -> Response {
    let b = body_json(&body).unwrap_or(Value::Null);
    let Some(enabled) = b["enabled"].as_bool() else { return err(400, "enabled: Expected boolean", Some("INVALID")) };
    let ctx = &s.ctx;
    if enabled {
        if let Err(e) = ctx.lan_start().await {
            return err(409, &describe(&e), Some("LAN_FAILED"));
        }
    } else {
        ctx.lan_stop().await;
    }
    ctx.store.lock().update(|st| st.lan_enabled = Some(enabled));
    ctx.refresh_audience_qr();
    ok_json(json!({ "ok": true, "enabled": ctx.lan_running(), "addresses": lan_addresses(), "port": ctx.config.lan_viewer_port }))
}

async fn api_audience(State(s): State<Srv>, body: Bytes) -> Response {
    let Some(part) = parse_partial(&AUDIENCE_SCHEMA, &body_json(&body).unwrap_or(Value::Null)) else { return err(400, "Dữ liệu không hợp lệ", Some("INVALID")) };
    let ctx = &s.ctx;
    let prev = ctx.store.lock().get().audience.clone();
    let mut next = default_audience();
    for src in [&prev, &Value::Object(part.clone())] {
        if let (Value::Object(a), Value::Object(b)) = (&mut next, src) {
            a.extend(b.clone());
        }
    }
    ctx.store.lock().update(|st| st.audience = next);
    if part.get("codec").map(|c| *c != prev["codec"]).unwrap_or(false) {
        ctx.room.audience_changed();
    }
    ctx.refresh_audience_qr();
    ok_json(json!({ "audience": ctx.store.lock().get().audience, "overlayQr": ctx.overlay_qr() }))
}

async fn api_qr(Query(q): Q) -> Response {
    let Some(text) = q.get("text").filter(|t| (1..=1000).contains(&t.chars().count())) else { return err(400, "text: không hợp lệ", Some("INVALID")) };
    match qr_svg(text) {
        Some(svg) => ([(header::CONTENT_TYPE, "image/svg+xml"), (header::CACHE_CONTROL, "no-store")], svg).into_response(),
        None => err(400, "Nội dung quá dài cho mã QR", Some("INVALID")),
    }
}

// ---------- Overlay nổi (app desktop) ----------

async fn api_desktop_overlay(State(s): State<Srv>, body: Bytes) -> Response {
    let Some(d) = s.ctx.desktop() else { return err(400, "Chỉ có trong app OpenLiva desktop", Some("NO_DESKTOP")) };
    let b = body_json(&body).unwrap_or(json!({}));
    let display = b.get("displayId").and_then(|v| v.as_f64()).filter(|v| v.fract() == 0.0).map(|v| v as i64);
    d.set_overlay(b["visible"].as_bool(), display, b["edit"].as_bool());
    let mut out = json!({ "ok": true });
    if let (Value::Object(a), Value::Object(i)) = (&mut out, d.info()) {
        a.extend(i);
    }
    ok_json(out)
}

// ---------- Quy trình / đồng bộ / bản ghi ----------

fn merge_into(base: &Value, defaults: Value, part: Map<String, Value>) -> Value {
    let mut next = defaults;
    if let Value::Object(a) = &mut next {
        if let Value::Object(b) = base {
            a.extend(b.clone());
        }
        a.extend(part);
    }
    next
}

async fn api_flow(State(s): State<Srv>, body: Bytes) -> Response {
    let Some(part) = parse_partial(&FLOW_SCHEMA, &body_json(&body).unwrap_or(Value::Null)) else { return err(400, "Dữ liệu không hợp lệ", Some("INVALID")) };
    let mut st = s.ctx.store.lock();
    let next = merge_into(&st.get().flow, default_flow(), part);
    st.update(|x| x.flow = next);
    ok_json(json!({ "flow": st.get().flow }))
}

async fn api_sync(State(s): State<Srv>, body: Bytes) -> Response {
    let Some(part) = parse_partial(&SYNC_SCHEMA, &body_json(&body).unwrap_or(Value::Null)) else { return err(400, "Dữ liệu không hợp lệ", Some("INVALID")) };
    let sync = {
        let mut st = s.ctx.store.lock();
        let next = merge_into(&st.get().sync, default_sync(), part);
        st.update(|x| x.sync = next).sync.clone()
    };
    s.ctx.room.sync_changed();
    ok_json(json!({ "sync": sync }))
}

async fn api_recording_settings(State(s): State<Srv>, body: Bytes) -> Response {
    let Some(part) = parse_partial(&RECORDING_SCHEMA, &body_json(&body).unwrap_or(Value::Null)) else { return err(400, "Dữ liệu không hợp lệ", Some("INVALID")) };
    let mut st = s.ctx.store.lock();
    let next = merge_into(&st.get().recording, json!({}), part);
    st.update(|x| x.recording = next);
    ok_json(json!({ "recording": st.get().recording }))
}

// ---------- Phím tắt ----------

fn apply_hotkeys(ctx: &AppCtx, next: &Value) -> Value {
    ctx.desktop().map(|d| d.apply_hotkeys(next)).unwrap_or_else(|| json!({}))
}

async fn api_hotkeys(State(s): State<Srv>, body: Bytes) -> Response {
    let Some(part) = parse_partial(&HOTKEYS_SCHEMA, &body_json(&body).unwrap_or(Value::Null)) else { return err(400, "Dữ liệu không hợp lệ", Some("INVALID")) };
    let mut next = s.ctx.store.lock().get().hotkeys.clone();
    for (k, v) in part {
        if is_hotkey_action(&k) {
            let acc = v.as_str().filter(|x| !x.is_empty()).map(normalize_accelerator).unwrap_or_default();
            next[k] = json!(acc);
        }
    }
    let mut used: HashSet<String> = HashSet::new();
    if let Value::Object(m) = &next {
        for v in m.values().filter_map(|v| v.as_str()).filter(|v| !v.is_empty()) {
            if !used.insert(v.to_string()) {
                return err(400, &format!("Phím {v} bị dùng cho hai việc"), Some("HOTKEY_DUP"));
            }
        }
    }
    s.ctx.store.lock().update(|st| st.hotkeys = next.clone());
    let results = apply_hotkeys(&s.ctx, &next);
    ok_json(json!({ "hotkeys": next, "results": results }))
}

async fn api_hotkeys_reset(State(s): State<Srv>) -> Response {
    let next = Value::Object(default_hotkeys());
    s.ctx.store.lock().update(|st| st.hotkeys = next.clone());
    let results = apply_hotkeys(&s.ctx, &next);
    ok_json(json!({ "hotkeys": next, "results": results }))
}

async fn api_action(State(s): State<Srv>, UrlPath(action): UrlPath<String>) -> Response {
    if !is_hotkey_action(&action) {
        return err(404, "Không có thao tác này", None);
    }
    ok_json(json!({ "ok": true, "result": run_action(&s.ctx, &action).await }))
}

// ---------- Bản ghi phiên ----------

async fn api_recordings(State(s): State<Srv>, Query(q): Q) -> Response {
    let ctx = &s.ctx;
    let root = ctx.recordings.root.to_string_lossy().into_owned();
    let current = ctx.room.recording_dir().map(|p| p.to_string_lossy().into_owned());
    if !q.contains_key("page") && !q.contains_key("limit") && !q.contains_key("q") {
        let rm = ctx.recordings.clone();
        let items = tokio::task::spawn_blocking(move || rm.list()).await.unwrap_or_default();
        return ok_json(json!({ "root": root, "current": current, "items": items }));
    }
    let page = match q.get("page") {
        None => None,
        Some(_) => match qint(&q, "page", 1, i64::MAX, 1) {
            Ok(v) => Some(v as f64),
            Err(r) => return r,
        },
    };
    let limit = match q.get("limit") {
        None => None,
        Some(_) => match qint(&q, "limit", 1, 50, 10) {
            Ok(v) => Some(v as f64),
            Err(r) => return r,
        },
    };
    let text = q.get("q").cloned().unwrap_or_default();
    if text.chars().count() > 100 {
        return err(400, "q: quá dài", Some("INVALID"));
    }
    let rm = ctx.recordings.clone();
    let mut out = tokio::task::spawn_blocking(move || rm.page(&text, page, limit)).await.unwrap_or(json!({}));
    if let Value::Object(m) = &mut out {
        let mut head = Map::new();
        head.insert("root".into(), json!(root));
        head.insert("current".into(), json!(current));
        head.extend(std::mem::take(m));
        *m = head;
    }
    ok_json(out)
}

async fn api_recording_file(State(s): State<Srv>, UrlPath((day, name, file)): UrlPath<(String, String, String)>, Query(q): Q) -> Response {
    let offset = match q.get("offset") {
        None => None,
        Some(v) => match v.trim().parse::<f64>() {
            Ok(x) if (-86_400.0..=86_400.0).contains(&x) => Some(x),
            _ => return err(400, "offset: không hợp lệ", Some("INVALID")),
        },
    };
    let Some(path) = s.ctx.recordings.resolve(&day, &name, Some(&file)) else { return err(404, "Không tìm thấy tệp", None) };
    let lower = file.to_lowercase();
    let ctype = if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".srt") {
        "application/x-subrip; charset=utf-8"
    } else if lower.ends_with(".json") {
        "application/json; charset=utf-8"
    } else {
        "text/plain; charset=utf-8"
    };
    let mut headers = vec![(header::CONTENT_TYPE, HeaderValue::from_static(ctype)), (header::CACHE_CONTROL, HeaderValue::from_static("no-store"))];
    if !q.contains_key("inline") {
        let v = format!("attachment; filename*=UTF-8''{}", enc(&format!("{day}_{name}_{file}")));
        if let Ok(h) = HeaderValue::from_str(&v) {
            headers.push((header::CONTENT_DISPOSITION, h));
        }
    }
    let mut resp = if let (Some(off), true) = (offset.filter(|o| *o != 0.0), lower.ends_with(".srt")) {
        let text = tokio::fs::read_to_string(&path).await.unwrap_or_default();
        Response::new(Body::from(shift_srt(&text, (off * 1000.0).round() as i64)))
    } else {
        match tokio::fs::File::open(&path).await {
            Ok(f) => Response::new(Body::from_stream(tokio_util::io::ReaderStream::new(f))),
            Err(_) => return err(404, "Không tìm thấy tệp", None),
        }
    };
    for (k, v) in headers {
        resp.headers_mut().insert(k, v);
    }
    resp
}

async fn api_recording_delete(State(s): State<Srv>, UrlPath((day, name)): UrlPath<(String, String)>) -> Response {
    let ctx = &s.ctx;
    let dir = ctx.recordings.resolve(&day, &name, None);
    if dir.is_some() && dir == ctx.room.recording_dir() {
        return err(409, "Phiên này đang ghi. Dừng dịch trước khi xóa.", Some("RECORDING_ACTIVE"));
    }
    if !ctx.recordings.remove(&day, &name) {
        return err(404, "Không tìm thấy bản ghi", None);
    }
    LOG.info(format!("Đã xóa bản ghi {day}/{name}"));
    ok_json(json!({ "ok": true }))
}

async fn api_recordings_open(State(s): State<Srv>, body: Bytes) -> Response {
    let ctx = &s.ctx;
    let Some(d) = ctx.desktop() else {
        let mut r = json!({ "error": "Chỉ mở được thư mục trong app OpenLiva desktop", "code": "NO_DESKTOP", "root": ctx.recordings.root.to_string_lossy() });
        crate::util::js_numbers(&mut r);
        return (StatusCode::BAD_REQUEST, [(header::CONTENT_TYPE, "application/json; charset=utf-8")], r.to_string()).into_response();
    };
    let b = body_json(&body).unwrap_or(json!({}));
    let dir = match (b["day"].as_str(), b["name"].as_str()) {
        (Some(day), Some(name)) => ctx.recordings.resolve(day, name, None),
        _ => Some(ctx.recordings.root.clone()),
    };
    let Some(dir) = dir else { return err(404, "Không tìm thấy bản ghi", None) };
    d.open_path(&dir);
    ok_json(json!({ "ok": true }))
}

async fn api_viewer_token_rotate(State(s): State<Srv>) -> Response {
    let t = new_token();
    s.ctx.store.lock().update(|st| st.viewer_token = t.clone());
    s.ctx.refresh_audience_qr();
    ok_json(json!({ "viewerToken": t }))
}

// ---------- Thuật ngữ + model dịch chữ ----------

async fn api_glossary_put(State(s): State<Srv>, body: Bytes) -> Response {
    let v = match parse(&GLOSSARY_SCHEMA, &body_json(&body).unwrap_or(Value::Null)) {
        Ok(v) => v,
        Err(m) => return err(400, &format!("Thuật ngữ không hợp lệ: {m}"), None),
    };
    let mut g: Glossary = match serde_json::from_value(v) {
        Ok(g) => g,
        Err(e) => return err(400, &format!("Thuật ngữ không hợp lệ: {e}"), None),
    };
    g.terms = dedupe_terms(g.terms);
    let (asr, terms) = (asr_vocabulary(&g).len(), g.terms.len());
    s.ctx.store.lock().update(|st| st.glossary = g);
    ok_json(json!({ "ok": true, "asr": asr, "terms": terms }))
}

async fn api_glossary_get(State(s): State<Srv>) -> Response {
    ok_json(serde_json::to_value(&s.ctx.store.lock().get().glossary).unwrap_or(Value::Null))
}

async fn api_text_quota(State(s): State<Srv>) -> Response {
    let routing = s.ctx.store.lock().get().text_routing.clone();
    ok_json(json!({ "routing": routing, "quota": s.ctx.room.text_quota.status() }))
}

async fn api_text_routing(State(s): State<Srv>, body: Bytes) -> Response {
    let v = match parse(&TEXT_ROUTING_SCHEMA, &body_json(&body).unwrap_or(Value::Null)) {
        Ok(v) => v,
        Err(m) => return err(400, &format!("Cấu hình model không hợp lệ: {m}"), None),
    };
    let r: TextRouting = match serde_json::from_value(v) {
        Ok(r) => r,
        Err(e) => return err(400, &format!("Cấu hình model không hợp lệ: {e}"), None),
    };
    s.ctx.store.lock().update(|st| st.text_routing = r.clone());
    ok_json(json!({ "routing": r, "quota": s.ctx.room.text_quota.status() }))
}

fn operator_router(ctx: Arc<AppCtx>) -> Router {
    let srv = Srv { ctx: ctx.clone(), stop: ctx.shutdown.subscribe() };
    let r = Router::new()
        .route("/", get(|| async { Redirect::to("/admin") }))
        .route("/api/status", get(api_status))
        .route("/api/rooms/{room}/start", post(api_start))
        .route("/api/rooms/{room}/stop", post(api_stop))
        .route("/api/rooms/{room}/provider", post(api_provider_switch))
        .route("/api/translation", put(api_translation))
        .route("/api/latency", get(api_latency))
        .route("/api/latency/sessions", get(api_latency_sessions))
        .route("/api/latency/export", get(api_latency_export))
        .route("/api/usage", get(api_usage))
        .route("/api/usage.csv", get(api_usage_csv))
        .route("/api/presets", post(api_presets_add))
        .route("/api/presets/{id}", axum::routing::delete(api_presets_del))
        .route("/api/keys", get(api_keys_get).post(api_keys_add))
        .route("/api/keys/bulk", post(api_keys_bulk))
        .route("/api/keys/test-all", post(api_keys_test_all))
        .route("/api/keys/{id}", axum::routing::patch(api_key_rename).delete(api_key_delete))
        .route("/api/keys/{id}/test", post(api_key_test))
        .route("/api/keys/{id}/first", post(api_key_first))
        .route("/api/providers", get(api_providers_get).put(api_providers_put))
        .route("/api/lan", post(api_lan))
        .route("/api/audience", put(api_audience))
        .route("/api/qr", get(api_qr))
        .route("/api/desktop/overlay", post(api_desktop_overlay))
        .route("/api/flow", put(api_flow))
        .route("/api/sync", put(api_sync))
        .route("/api/hotkeys", put(api_hotkeys))
        .route("/api/hotkeys/reset", post(api_hotkeys_reset))
        .route("/api/action/{action}", post(api_action))
        .route("/api/recording-settings", put(api_recording_settings))
        .route("/api/recordings", get(api_recordings))
        .route("/api/recordings/open", post(api_recordings_open))
        .route("/api/recordings/{day}/{name}", axum::routing::delete(api_recording_delete))
        .route("/api/recordings/{day}/{name}/{file}", get(api_recording_file))
        .route("/api/viewer-token/rotate", post(api_viewer_token_rotate))
        .route("/api/glossary", put(api_glossary_put).layer(DefaultBodyLimit::max(8 * 1024 * 1024)).get(api_glossary_get))
        .route("/api/text-quota", get(api_text_quota))
        .route("/api/text-routing", put(api_text_routing))
        .route("/ws/admin", get(ws_admin))
        .route("/ws/source/{room}", get(ws_source));
    common_routes(r).layer(middleware::from_fn_with_state(srv.clone(), operator_guard)).layer(DefaultBodyLimit::max(256 * 1024)).with_state(srv)
}

// ───────────────────────── khởi động ─────────────────────────

pub struct StartOptions {
    /// Thử lần lượt các cổng operator (cổng 8787 bận thì sang cổng khác).
    pub ports: Vec<u16>,
    pub codec: Codec,
    /// Biến môi trường bổ sung (đè lên môi trường tiến trình và .env).
    pub env: HashMap<String, String>,
}

pub struct RunningServer {
    pub ctx: Arc<AppCtx>,
    pub port: u16,
    pub base_url: String,
    task: tokio::task::JoinHandle<()>,
    qr_task: tokio::task::JoinHandle<()>,
}

impl RunningServer {
    pub async fn close(&self) {
        LOG.info("Đang tắt, đóng mọi kết nối nhà cung cấp...");
        self.qr_task.abort();
        self.ctx.room.stop("shutdown").await;
        self.ctx.lan_stop().await;
        let _ = self.ctx.shutdown.send(true);
        tokio::time::sleep(Duration::from_millis(100)).await;
        self.task.abort();
    }
}

/// Khởi động server thật (dùng cho app desktop và chế độ dòng lệnh).
pub async fn start_server(opts: StartOptions) -> Res<RunningServer> {
    // Thứ tự ưu tiên như bản Node/Electron: biến môi trường thật > giá trị mặc định của app desktop > .env.
    let mut env = process_env();
    for (k, v) in opts.env {
        env.entry(k).or_insert(v);
    }
    let has_env = load_dot_env(&mut env, &project_root().join(".env"));
    let ports = if opts.ports.is_empty() { vec![env.get("OPERATOR_PORT").and_then(|p| p.parse().ok()).unwrap_or(8787)] } else { opts.ports };
    env.insert("OPERATOR_PORT".into(), ports[0].to_string());
    let config = load_config(&env)?;
    let voice_env = env.contains_key("VOICE_MODEL");
    let log_file = configure_log_file(config.data_dir.join("logs"));
    let mut bound = None;
    let mut last_err = String::new();
    for port in &ports {
        match tokio::net::TcpListener::bind((config.operator_host.as_str(), *port)).await {
            Ok(l) => {
                bound = Some((l, *port));
                break;
            }
            Err(e) => {
                last_err = e.to_string();
                LOG.warn(format!("Cổng {port} đang bận ({e}), thử cổng khác…"));
            }
        }
    }
    let Some((listener, port)) = bound else { return Err(Failure::msg(format!("Không có cổng nào khả dụng: {last_err}"))) };
    let ctx = AppCtx::create(config, opts.codec);
    ctx.port.store(port, Ordering::Relaxed);
    ctx.spawn_health_probe();
    let app = operator_router(ctx.clone());
    let task = tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app).await {
            LOG.error(format!("Server dừng: {e}"));
        }
    });

    let base = ctx.base_url();
    let tok = enc(&ctx.viewer_token());
    let cfg = &ctx.config;
    LOG.info(format!("Nhật ký: {} · Sổ mức dùng/chi phí: {}", log_file.display(), ctx.ledger.dir.display()));
    let rec_root = ctx.recordings.root.to_string_lossy().into_owned();
    LOG.info(format!("Bản ghi phiên (WAV + SRT): {}{}", rec_root, if ctx.store.lock().get().recording_bool("enabled") { "" } else { " — ĐANG TẮT" }));
    if Regex::new(r"(?i)onedrive|dropbox|google drive|icloud").unwrap().is_match(&rec_root) {
        LOG.warn("Thư mục bản ghi nằm trong thư mục đồng bộ đám mây (OneDrive/Dropbox…): file ghi âm sẽ bị tải lên mây. Đổi RECORDINGS_DIR nếu cần giữ trên máy.");
    }
    LOG.info("OpenLiva đang chạy. Các trang (cùng một server, mở được ngay):");
    LOG.info(format!("  Admin   : {base}/admin"));
    LOG.info(format!("  Overlay : {base}/overlay/main?token={tok}"));
    LOG.info(format!("  Xem     : {base}/watch/main?token={tok}"));
    LOG.info(format!("  Nghe    : {base}/listen/main?token={tok}"));
    if web_file("index.html").is_none() {
        LOG.warn("Chưa có giao diện đã build (dist/web). Chạy \"npm run build\" trước.");
    }
    let (app_keys, codec) = {
        let s = ctx.secrets.lock();
        (s.list_keys(ProviderId::Google).len(), s.codec_name())
    };
    let env_part = if has_env { format!(" + {} key trong .env", cfg.keys.len()) } else { String::new() };
    let none = if ctx.pools[&ProviderId::Google].size() == 0 { " CHƯA CÓ KEY — mở Admin → Cài đặt để dán key." } else { "" };
    LOG.info(format!("API key: {app_keys} key nhập trong Admin ({codec}){env_part}.{none}"));
    LOG.info(format!("Model: VOICE={} · ASR={} · dịch chữ={}", ctx.voice_model(), cfg.asr_model, cfg.text_model));
    if voice_env {
        LOG.warn("VOICE_MODEL trong .env/biến môi trường không còn dùng: chọn model Google Live Translate ở Admin → Dịch & âm thanh → Kiểu dịch & ngôn ngữ → Nhà cung cấp.");
    }
    let others: Vec<String> = PROVIDER_IDS.iter().filter(|p| **p != ProviderId::Google && ctx.pools[*p].size() > 0).map(|p| format!("{} {} key", p.name(), ctx.pools[p].size())).collect();
    let chain: Vec<&str> = ctx.store.lock().get().providers.subtitle_chain.iter().filter(|c| c.enabled).map(|c| c.id.name()).collect();
    LOG.info(format!("Phụ đề: {}{}", chain.join(" → "), if others.is_empty() { String::new() } else { format!(" · {}", others.join(", ")) }));

    let lan_wanted = ctx.store.lock().get().lan_enabled.unwrap_or(cfg.lan_viewer_enabled);
    if lan_wanted {
        if let Err(e) = ctx.lan_start().await {
            LOG.error(format!("Không mở được cổng LAN: {}", describe(&e)));
        }
    }
    ctx.refresh_audience_qr();
    // Đổi mạng giữa chừng (rút dây, đổi Wi-Fi, bật VPN) → mã QR trên Overlay theo kịp.
    let w = Arc::downgrade(&ctx);
    let qr_task = tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(15)).await;
            let Some(c) = w.upgrade() else { return };
            c.refresh_audience_qr();
        }
    });
    if cfg.test_mode {
        LOG.warn(format!("TEST_MODE đang BẬT: mọi phiên tự dừng ở phút {}. Đặt TEST_MODE=false trong .env trước khi dùng cho hội nghị thật.", cfg.test_mode_stop_minutes));
    }
    Ok(RunningServer { ctx: ctx.clone(), port, base_url: base, task, qr_task })
}
