// Thống kê độ trễ cho từng phiên: gói vào/ra (TSV), trễ model theo thời gian,
// báo cáo từ trình phát của người nghe; cuối phiên ghi tóm tắt (jsonl theo tháng) + chi tiết (sessions/*.json).

use std::collections::{BTreeMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::server::audio::lag_tracker::{DrainRecord, LagKind, LagReading, OnsetRecord};
use crate::server::latency_analysis::{analyze_lane, r2, Dist, LaneFacts, SourceFacts};
use crate::server::logger::Logger;
use crate::shared::catch_up::{empty_hist, evs_bin, hist_percentile_interp, hist_share_interp, EVS_EDGES};
use crate::util::{iso, now_ms};

const LOG: Logger = Logger::new("latency");
const MAX_DRAINS: usize = 5000;
const MAX_TIMELINE: usize = 6 * 3600;
const MAX_SAMPLES: usize = 200_000;
const MAX_ROWS: usize = 20_000;
const MAX_EVENTS: usize = 5000;
const FLUSH_EVERY_MS: i64 = 120_000;
pub const STALL_MS: f64 = 600.0;
const OUT_SPEECH_DB: f64 = -45.0;

pub const PACKET_COLUMNS: [&str; 8] = ["t_ms", "dir", "lane", "bytes", "audio_ms", "dbfs", "gap_ms", "value_ms"];

/// Báo cáo định kỳ từ trình phát của người nghe (đã kiểm tra miền giá trị như ListenerStatsSchema).
#[derive(Clone, Debug, Default)]
pub struct ListenerStats {
    pub hist: Vec<f64>,
    pub played_s: f64,
    pub saved_s: f64,
    pub trimmed_s: f64,
    pub skipped_s: f64,
    pub skips: f64,
    pub underruns: f64,
    pub max_evs_s: f64,
    pub id: Option<String>,
    pub dev: Option<String>,
    pub codec: Option<String>,
    pub slow_s: Option<f64>,
    pub q_avg_s: Option<f64>,
    pub q_max_s: Option<f64>,
    pub target_s: Option<f64>,
    pub jitter_s: Option<f64>,
    pub rtt_ms: Option<f64>,
    pub rtt_max_ms: Option<f64>,
    pub hw_ms: Option<f64>,
    pub gap_p95_ms: Option<f64>,
    pub evs_p50_s: Option<f64>,
    pub evs_net: Option<bool>,
}

pub fn parse_listener_stats(v: &Value) -> Option<ListenerStats> {
    if v["type"] != "stats" {
        return None;
    }
    let req = |k: &str, max: f64| v.get(k).and_then(|x| x.as_f64()).filter(|x| *x >= 0.0 && *x <= max);
    let int = |k: &str, max: f64| req(k, max).filter(|x| x.fract() == 0.0);
    // Trường tuỳ chọn: thiếu → None; có mà sai → toàn bộ báo cáo bị loại (như zod).
    let mut bad = false;
    let mut optn = |k: &str, max: f64, nullable: bool| -> Option<f64> {
        match v.get(k) {
            None => None,
            Some(Value::Null) if nullable => None,
            Some(x) => match x.as_f64().filter(|x| *x >= 0.0 && *x <= max) {
                Some(n) => Some(n),
                None => {
                    bad = true;
                    None
                }
            },
        }
    };
    let slow_s = optn("slow_s", 3600.0, false);
    let q_avg_s = optn("q_avg_s", 60.0, false);
    let q_max_s = optn("q_max_s", 60.0, false);
    let target_s = optn("target_s", 10.0, false);
    let jitter_s = optn("jitter_s", 60.0, false);
    let rtt_ms = optn("rtt_ms", 60_000.0, true);
    let rtt_max_ms = optn("rtt_max_ms", 60_000.0, true);
    let hw_ms = optn("hw_ms", 5000.0, false);
    let gap_p95_ms = optn("gap_p95_ms", 600_000.0, true);
    let evs_p50_s = optn("evs_p50_s", 600.0, true);
    if bad {
        return None;
    }
    let hist: Vec<f64> = v["hist"].as_array()?.iter().map(|x| x.as_f64().filter(|n| *n >= 0.0 && *n <= 3600.0)).collect::<Option<Vec<_>>>()?;
    if hist.len() != EVS_EDGES.len() + 1 {
        return None;
    }
    let s16 = |k: &str, max: usize| -> Result<Option<String>, ()> {
        match v.get(k) {
            None => Ok(None),
            Some(Value::String(s)) if s.chars().count() <= max => Ok(Some(s.clone())),
            _ => Err(()),
        }
    };
    let dev = match v.get("dev") {
        None => None,
        Some(Value::String(s)) if s == "mobile" || s == "desktop" => Some(s.clone()),
        _ => return None,
    };
    let evs_net = match v.get("evs_net") {
        None => None,
        Some(Value::Bool(b)) => Some(*b),
        _ => return None,
    };
    Some(ListenerStats {
        hist,
        played_s: req("played_s", 3600.0)?,
        saved_s: req("saved_s", 3600.0)?,
        trimmed_s: req("trimmed_s", 3600.0)?,
        skipped_s: req("skipped_s", 3600.0)?,
        skips: int("skips", 10_000.0)?,
        underruns: int("underruns", 10_000.0)?,
        max_evs_s: req("max_evs_s", 600.0)?,
        id: s16("id", 16).ok()?,
        dev,
        codec: s16("codec", 8).ok()?,
        slow_s,
        q_avg_s,
        q_max_s,
        target_s,
        jitter_s,
        rtt_ms,
        rtt_max_ms,
        hw_ms,
        gap_p95_ms,
        evs_p50_s,
        evs_net,
    })
}

fn r1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn dist(values: &[f64], round: fn(f64) -> f64) -> Dist {
    if values.is_empty() {
        return Dist::default();
    }
    let mut s = values.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let n = s.len();
    let at = |p: f64| s[((p / 100.0 * n as f64).ceil() as i64 - 1).clamp(0, n as i64 - 1) as usize];
    let f = |v: f64| Some(round(v)).filter(|x| x.is_finite());
    Dist { p50: f(at(50.0)), p90: f(at(90.0)), p95: f(at(95.0)), p99: f(at(99.0)), max: f(s[n - 1]) }
}
fn rr2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}
fn rint(v: f64) -> f64 {
    v.round()
}

fn hist_dist(h: &[f64], max: Option<f64>) -> Dist {
    Dist { p50: hist_percentile_interp(h, 50.0), p90: hist_percentile_interp(h, 90.0), p95: hist_percentile_interp(h, 95.0), p99: None, max: r2(max) }
}

fn shares(h: &[f64]) -> (Option<f64>, Option<f64>, Option<f64>) {
    let le8 = hist_share_interp(h, 8.0);
    (r2(hist_share_interp(h, 3.0)), r2(hist_share_interp(h, 5.0)), le8.and_then(|v| r2(Some(1.0 - v))))
}

pub fn pcm_dbfs(pcm: &[u8]) -> f64 {
    let n = pcm.len() / 2;
    if n == 0 {
        return -120.0;
    }
    let (mut e, mut c) = (0.0, 0usize);
    let mut i = 0;
    while i < n {
        let v = i16::from_le_bytes([pcm[i * 2], pcm[i * 2 + 1]]) as f64 / 32768.0;
        e += v * v;
        c += 1;
        i += 2;
    }
    (10.0 * (e / c.max(1) as f64 + 1e-12).log10()).max(-120.0)
}

#[derive(Default)]
struct Sec {
    rx_ms: f64,
    rx_speech_ms: f64,
    max_gap: f64,
    chars: f64,
}

#[derive(Default)]
struct Rx {
    n: u64,
    audio_s: f64,
    speech_s: f64,
    first_at: f64,
    last_at: f64,
    gaps: Vec<f64>,
    stalls: u64,
    last_speech: bool,
    silent_n: u64,
}

#[derive(Default)]
struct Net {
    listeners: f64,
    batch_ms: f64,
    batch_sum: f64,
    batch_n: f64,
    dropped: f64,
}

#[derive(Default)]
struct Listener {
    reports: u64,
    hist: Vec<f64>,
    played_s: f64,
    saved_s: f64,
    trimmed_s: f64,
    skipped_s: f64,
    skips: f64,
    underruns: f64,
    max_evs_s: f64,
    slow_s: f64,
    q_weighted: f64,
    q_weight: f64,
    q_max: f64,
    hw_sum: f64,
    hw_n: f64,
    jitter_sum: f64,
    jitter_n: f64,
    downlink: Vec<f64>,
    ids: HashSet<String>,
}

struct DrainT {
    t: f64,
    d: DrainRecord,
}

struct LaneData {
    lang: String,
    provider: String,
    model_hist: Vec<f64>,
    model_max: f64,
    drains: Vec<DrainT>,
    drains_null: u64,
    onsets: Vec<(f64, f64)>,
    k: f64,
    resyncs: u32,
    timeline: Vec<Value>,
    timeline_last_t: f64,
    last_lag_ms: f64,
    last_src_s: f64,
    sec: Sec,
    rx: Rx,
    net: Net,
    listener: Listener,
    rows: Vec<Value>,
}

struct Session {
    id: String,
    started_at: i64,
    mode: String,
}

struct Src {
    frames: u64,
    last_at: f64,
    frame_ms: f64,
    input_ms: Option<f64>,
    uplink: Vec<(f64, f64, Option<f64>)>,
    last_uplink: Option<f64>,
}

impl Default for Src {
    fn default() -> Self {
        Src { frames: 0, last_at: 0.0, frame_ms: 40.0, input_ms: None, uplink: vec![], last_uplink: None }
    }
}

pub struct LatencyStats {
    dir: Option<PathBuf>,
    session: Option<Session>,
    lanes: BTreeMap<String, LaneData>,
    lane_order: Vec<String>,
    source_speech_s: f64,
    last_flush: i64,
    pkt: Option<BufWriter<File>>,
    pkt_path: Option<PathBuf>,
    src: Src,
    events: Vec<Value>,
}

impl LatencyStats {
    pub fn new(dir: Option<PathBuf>) -> Self {
        LatencyStats { dir, session: None, lanes: BTreeMap::new(), lane_order: vec![], source_speech_s: 0.0, last_flush: 0, pkt: None, pkt_path: None, src: Src::default(), events: vec![] }
    }

    /// Room cập nhật tổng giây lời nói của nguồn (thay cho hàm callback của bản JS).
    pub fn set_source_speech_s(&mut self, v: f64) {
        self.source_speech_s = v;
    }

    pub fn begin(&mut self, id: &str, mode: &str) {
        self.close_packets();
        self.session = Some(Session { id: id.into(), started_at: now_ms(), mode: mode.into() });
        self.lanes.clear();
        self.lane_order.clear();
        self.events.clear();
        self.src = Src::default();
        self.source_speech_s = 0.0;
        self.last_flush = now_ms();
        if let Some(dir) = &self.dir {
            let dir = dir.join("packets");
            let stem = self.file_stem();
            let r = (|| -> std::io::Result<(BufWriter<File>, PathBuf)> {
                fs::create_dir_all(&dir)?;
                let p = dir.join(format!("{stem}.tsv"));
                let mut w = BufWriter::with_capacity(64 * 1024, OpenOptions::new().create(true).write(true).truncate(true).open(&p)?);
                writeln!(w, "{}", PACKET_COLUMNS.join("\t"))?;
                Ok((w, p))
            })();
            match r {
                Ok((w, p)) => {
                    self.pkt = Some(w);
                    self.pkt_path = Some(p);
                }
                Err(e) => LOG.warn(format!("Không mở được file gói: {e}")),
            }
        }
    }

    pub fn active(&self) -> bool {
        self.session.is_some()
    }

    fn file_stem(&self) -> String {
        let s = self.session.as_ref().unwrap();
        format!("{}_{}", &iso(s.started_at)[..10], s.id.chars().take(8).collect::<String>())
    }

    fn rel(&self, now: f64) -> f64 {
        self.session.as_ref().map(|s| now - s.started_at as f64).unwrap_or(0.0)
    }

    #[allow(clippy::too_many_arguments)]
    fn row(&mut self, t: f64, dir: &str, lane: &str, bytes: usize, audio_ms: Option<f64>, dbfs: Option<f64>, gap: Option<f64>, value: Option<f64>) {
        let Some(w) = self.pkt.as_mut() else { return };
        let f = |v: Option<f64>| v.map(|x| format!("{}", x.round() as i64)).unwrap_or_default();
        if let Err(e) = writeln!(w, "{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}", t.round() as i64, dir, lane, bytes, f(audio_ms), f(dbfs), f(gap), f(value)) {
            LOG.warn(format!("Không ghi được file gói: {e}"));
            self.pkt = None;
        }
    }

    fn lane(&mut self, lang: &str, provider: &str) -> &mut LaneData {
        if !self.lanes.contains_key(lang) {
            let src_s = self.source_speech_s;
            self.lanes.insert(
                lang.to_string(),
                LaneData {
                    lang: lang.into(),
                    provider: provider.into(),
                    model_hist: empty_hist(),
                    model_max: 0.0,
                    drains: vec![],
                    drains_null: 0,
                    onsets: vec![],
                    k: 1.0,
                    resyncs: 0,
                    timeline: vec![],
                    timeline_last_t: f64::NEG_INFINITY,
                    last_lag_ms: 0.0,
                    last_src_s: src_s,
                    sec: Sec::default(),
                    rx: Rx::default(),
                    net: Net::default(),
                    listener: Listener { hist: empty_hist(), ..Default::default() },
                    rows: vec![],
                },
            );
            self.lane_order.push(lang.to_string());
        }
        let l = self.lanes.get_mut(lang).unwrap();
        if !provider.is_empty() && !l.provider.split('+').any(|p| p == provider) {
            l.provider = if l.provider.is_empty() { provider.into() } else { format!("{}+{}", l.provider, provider) };
        }
        l
    }

    pub fn set_provider(&mut self, lang: &str, provider: &str) {
        if self.session.is_some() {
            self.lane(lang, provider);
        }
    }

    pub fn source_frame(&mut self, pcm: &[u8], now: f64) {
        if self.session.is_none() {
            return;
        }
        let gap = (self.src.last_at > 0.0).then(|| now - self.src.last_at);
        self.src.last_at = now;
        self.src.frames += 1;
        let audio_ms = pcm.len() as f64 / 32.0;
        if (10.0..=200.0).contains(&audio_ms) {
            self.src.frame_ms = audio_ms.round();
        }
        let t = self.rel(now);
        if self.pkt.is_some() {
            self.row(t, "src", "-", pcm.len(), Some(audio_ms), Some(pcm_dbfs(pcm)), gap, None);
        }
    }

    pub fn source_clock(&mut self, now: f64, ct_server: f64, rtt_ms: Option<f64>, input_ms: Option<f64>) {
        if self.session.is_none() {
            return;
        }
        if input_ms.is_some() {
            self.src.input_ms = input_ms;
        }
        let up = now - ct_server;
        if !(up > -2000.0 && up < 60_000.0) {
            return;
        }
        let v = up.max(0.0);
        self.src.last_uplink = Some(v);
        let t = self.rel(now);
        if self.src.uplink.len() < MAX_SAMPLES {
            self.src.uplink.push((t.round(), v.round(), rtt_ms.map(|r| r.round())));
        }
        self.row(t, "up", "-", 0, None, None, None, Some(v));
    }

    pub fn rx(&mut self, lang: &str, pcm: &[u8], now: f64, sample_rate: f64) {
        if self.session.is_none() {
            return;
        }
        let audio_ms = (pcm.len() as f64 / 2.0 / sample_rate) * 1000.0;
        let db = pcm_dbfs(pcm);
        let speech = db > OUT_SPEECH_DB;
        let mut stall: Option<f64> = None;
        let (gap, lag) = {
            let l = self.lane(lang, "");
            let r = &mut l.rx;
            let gap = (r.last_at > 0.0).then(|| now - r.last_at);
            if let Some(g) = gap {
                if r.gaps.len() < MAX_SAMPLES {
                    r.gaps.push(g);
                }
                l.sec.max_gap = l.sec.max_gap.max(g);
                if g >= STALL_MS && r.last_speech && r.silent_n > 0 {
                    r.stalls += 1;
                    stall = Some(g);
                }
            }
            r.n += 1;
            r.audio_s += audio_ms / 1000.0;
            if speech {
                r.speech_s += audio_ms / 1000.0;
            } else {
                r.silent_n += 1;
            }
            if r.first_at == 0.0 {
                r.first_at = now;
            }
            r.last_at = now;
            r.last_speech = speech;
            l.sec.rx_ms += audio_ms;
            if speech {
                l.sec.rx_speech_ms += audio_ms;
            }
            (gap, l.last_lag_ms)
        };
        if let Some(g) = stall {
            self.event(lang, "stall", &format!("gói giọng dịch tới sau {} ms (đang có lời)", g.round()), Some(now));
        }
        let t = self.rel(now);
        self.row(t, "rx", lang, pcm.len(), Some(audio_ms), Some(db), gap, Some(lag));
    }

    pub fn text(&mut self, lang: &str, chars: usize) {
        if self.session.is_some() {
            self.lane(lang, "").sec.chars += chars as f64;
        }
    }

    pub fn net(&mut self, lang: &str, listeners: usize, batch_ms: f64, dropped: f64) {
        if self.session.is_none() {
            return;
        }
        let n = &mut self.lane(lang, "").net;
        n.listeners = listeners as f64;
        n.batch_ms = batch_ms;
        if listeners > 0 {
            n.batch_sum += batch_ms;
            n.batch_n += 1.0;
        }
        n.dropped = dropped;
    }

    pub fn drain(&mut self, lang: &str, d: &DrainRecord) {
        let Some(s) = &self.session else { return };
        let t = ((d.at - s.started_at as f64) / 100.0).round() / 10.0;
        let l = self.lane(lang, "");
        if d.lag_s.is_none() {
            l.drains_null += 1;
        } else if l.drains.len() < MAX_DRAINS {
            l.drains.push(DrainT { t, d: d.clone() });
        }
    }

    pub fn onset(&mut self, lang: &str, o: &OnsetRecord) {
        if self.session.is_none() {
            return;
        }
        let t = (self.rel(o.src_at) / 100.0).round() / 10.0;
        let l = self.lane(lang, "");
        if l.onsets.len() < MAX_DRAINS {
            l.onsets.push((t, (o.lag_s * 100.0).round() / 100.0));
        }
    }

    pub fn event(&mut self, lane: &str, kind: &str, detail: &str, now: Option<f64>) {
        if self.session.is_none() || self.events.len() >= MAX_EVENTS {
            return;
        }
        let t = (self.rel(now.unwrap_or(now_ms() as f64)) / 100.0).round() / 10.0;
        self.events.push(json!({ "t": t, "lane": lane, "kind": kind, "detail": detail }));
    }

    pub fn sample(&mut self, lang: &str, r: &LagReading, dt_s: f64, now: f64) {
        if self.session.is_none() {
            return;
        }
        let t = (self.rel(now) / 1000.0).round();
        let src_s = self.source_speech_s;
        let last_uplink = self.src.last_uplink;
        let l = self.lane(lang, "");
        l.k = r.k;
        l.last_lag_ms = r.lag_s * 1000.0;
        if r.kind != LagKind::Idle && dt_s > 0.0 {
            l.model_hist[evs_bin(r.lag_s)] += dt_s;
            l.model_max = l.model_max.max(r.lag_s);
        }
        if l.timeline_last_t < t && l.timeline.len() < MAX_TIMELINE {
            let kind = match r.kind {
                LagKind::Idle => 0,
                LagKind::Est => 1,
                LagKind::Drain => 2,
            };
            let s = &l.sec;
            l.timeline.push(json!([
                t,
                (r.lag_s * 100.0).round() / 100.0,
                kind,
                ((src_s - l.last_src_s) * 1000.0).round(),
                s.rx_ms.round(),
                s.rx_speech_ms.round(),
                s.max_gap.round(),
                last_uplink.map(|u| u.round()),
                l.net.listeners,
                l.net.batch_ms,
                s.chars,
            ]));
            l.timeline_last_t = t;
            l.last_src_s = src_s;
            l.sec = Sec::default();
        }
        if now as i64 - self.last_flush > FLUSH_EVERY_MS {
            self.last_flush = now as i64;
            self.write_detail(false, None);
        }
    }

    pub fn resync(&mut self, lang: &str, lag_s: f64) {
        if self.session.is_none() {
            return;
        }
        self.lane(lang, "").resyncs += 1;
        self.event(lang, "resync", &format!("model trễ {:.1} s → mở lại phiên dịch, bỏ phần còn nợ", lag_s), None);
    }

    pub fn listener(&mut self, lang: &str, s: &ListenerStats) {
        if self.session.is_none() {
            return;
        }
        let t = (self.rel(now_ms() as f64) / 1000.0).round();
        let l = self.lane(lang, "");
        let li = &mut l.listener;
        li.reports += 1;
        for (i, v) in s.hist.iter().enumerate() {
            if let Some(h) = li.hist.get_mut(i) {
                *h += v;
            }
        }
        li.played_s += s.played_s;
        li.saved_s += s.saved_s;
        li.trimmed_s += s.trimmed_s;
        li.skipped_s += s.skipped_s;
        li.skips += s.skips;
        li.underruns += s.underruns;
        li.max_evs_s = li.max_evs_s.max(s.max_evs_s);
        li.slow_s += s.slow_s.unwrap_or(0.0);
        if let Some(q) = s.q_avg_s {
            if s.played_s > 0.0 {
                li.q_weighted += q * s.played_s;
                li.q_weight += s.played_s;
            }
        }
        if let Some(q) = s.q_max_s {
            li.q_max = li.q_max.max(q);
        }
        if let Some(h) = s.hw_ms {
            li.hw_sum += h;
            li.hw_n += 1.0;
        }
        if let Some(j) = s.jitter_s {
            li.jitter_sum += j;
            li.jitter_n += 1.0;
        }
        if let Some(r) = s.rtt_ms {
            if li.downlink.len() < MAX_SAMPLES {
                li.downlink.push(r / 2.0);
            }
        }
        if let Some(id) = &s.id {
            li.ids.insert(id.clone());
        }
        if l.rows.len() < MAX_ROWS {
            l.rows.push(json!({
                "t": t,
                "id": s.id.clone().unwrap_or_default(),
                "dev": s.dev.clone().unwrap_or_default(),
                "codec": s.codec.clone().unwrap_or_default(),
                "played_s": r1(s.played_s),
                "evs_p50_s": s.evs_p50_s.or_else(|| hist_percentile_interp(&s.hist, 50.0)),
                "evs_max_s": r2(Some(s.max_evs_s)).unwrap_or(0.0),
                "q_avg_s": s.q_avg_s.and_then(|v| r2(Some(v))),
                "q_max_s": s.q_max_s.and_then(|v| r2(Some(v))),
                "target_s": s.target_s.and_then(|v| r2(Some(v))),
                "jitter_s": s.jitter_s.and_then(|v| r2(Some(v))),
                "rtt_ms": s.rtt_ms,
                "rtt_max_ms": s.rtt_max_ms,
                "hw_ms": s.hw_ms,
                "gap_p95_ms": s.gap_p95_ms,
                "underruns": s.underruns,
                "skips": s.skips,
                "saved_s": r1(s.saved_s),
                "slow_s": r1(s.slow_s.unwrap_or(0.0)),
                "trimmed_s": r1(s.trimmed_s),
                "skipped_s": r1(s.skipped_s),
                "evs_net": s.evs_net.unwrap_or(false),
            }));
        }
    }

    pub fn summary(&self, ended: bool) -> Option<Value> {
        let s = self.session.as_ref()?;
        let now = now_ms();
        let duration_s = ((now - s.started_at) as f64 / 1000.0).round();
        let uplink_ms = dist(&self.src.uplink.iter().map(|u| u.1).collect::<Vec<_>>(), rint);
        let rtt_ms = dist(&self.src.uplink.iter().filter_map(|u| u.2).collect::<Vec<_>>(), rint);
        let source_speech_s = self.source_speech_s.round();
        let lanes: Vec<Value> = self
            .lane_order
            .iter()
            .filter_map(|k| self.lanes.get(k))
            .map(|l| {
                let lags: Vec<f64> = l.drains.iter().filter_map(|d| d.d.lag_s).collect();
                let measured: f64 = l.model_hist.iter().sum();
                let li = &l.listener;
                let r = &l.rx;
                let drain = dist(&lags, rr2);
                let onset = dist(&l.onsets.iter().map(|o| o.1).collect::<Vec<_>>(), rr2);
                let gap_ms = dist(&r.gaps, rint);
                let span_min = if r.first_at > 0.0 && r.last_at > r.first_at { (r.last_at - r.first_at) / 60_000.0 } else { 0.0 };
                let downlink = dist(&li.downlink, rint);
                let buffer_avg = (li.q_weight > 0.0).then(|| rr2(li.q_weighted / li.q_weight));
                let hw_ms = (li.hw_n > 0.0).then(|| (li.hw_sum / li.hw_n).round());
                let batch_ms = if l.net.batch_n > 0.0 { (l.net.batch_sum / l.net.batch_n).round() } else { l.net.batch_ms };
                let samples: Vec<f64> = l.timeline.iter().filter(|r| r[2] != 0).filter_map(|r| r[1].as_f64()).collect();
                let (model_stats, sh) = if !samples.is_empty() {
                    let d = dist(&samples, rr2);
                    let n = samples.len() as f64;
                    let share = |f: &dyn Fn(f64) -> bool| r2(Some(samples.iter().filter(|x| f(**x)).count() as f64 / n));
                    (d, (share(&|x| x <= 3.0), share(&|x| x <= 5.0), share(&|x| x > 8.0)))
                } else {
                    (hist_dist(&l.model_hist, (measured > 0.0).then_some(l.model_max)), shares(&l.model_hist))
                };
                let model_dist = Dist { p50: model_stats.p50, p90: model_stats.p90, p95: model_stats.p95, p99: None, max: if measured > 0.0 { r2(Some(l.model_max)) } else { model_stats.max } };
                let ratio_k = rr2(l.k);
                let (stages, verdict, findings) = analyze_lane(
                    &LaneFacts {
                        model_hist: &l.model_hist,
                        model_samples: &samples,
                        model_measured_s: measured,
                        model: model_dist,
                        drain,
                        drain_n: lags.len(),
                        onset,
                        onset_n: l.onsets.len(),
                        ratio_k,
                        rx_gap_ms: gap_ms,
                        rx_stalls_per_min: (span_min >= 0.5).then(|| r.stalls as f64 / span_min),
                        rx_rate: (span_min > 0.0).then(|| r.audio_s / (span_min * 60.0)),
                        resyncs: l.resyncs,
                        listener_hist: &li.hist,
                        played_s: li.played_s,
                        underruns: li.underruns,
                        skips: li.skips,
                        buffer_avg_s: buffer_avg,
                        buffer_max_s: (li.q_weight > 0.0).then(|| rr2(li.q_max)),
                        downlink_ms: downlink,
                        hw_ms,
                        batch_ms,
                        hub_dropped: l.net.dropped,
                        slowed_s: li.slow_s,
                        saved_s: li.saved_s,
                    },
                    &SourceFacts { frame_ms: self.src.frame_ms, input_ms: self.src.input_ms, uplink_ms, source_speech_s, duration_s },
                );
                let lsh = shares(&li.hist);
                let mut evs = hist_dist(&li.hist, (li.reports > 0).then_some(li.max_evs_s)).to_json();
                evs["share_le3"] = json!(lsh.0);
                evs["share_le5"] = json!(lsh.1);
                evs["share_gt8"] = json!(lsh.2);
                let mut model = model_dist.to_json();
                model["share_le3"] = json!(sh.0);
                model["share_le5"] = json!(sh.1);
                model["share_gt8"] = json!(sh.2);
                model["measured_s"] = json!(measured.round());
                let mut onset_j = onset.to_json();
                onset_j["n"] = json!(l.onsets.len());
                json!({
                    "lang": l.lang,
                    "provider": l.provider,
                    "drains": l.drains.len() as u64 + l.drains_null,
                    "drain_lag_s": drain.to_json(),
                    "model_lag_s": model,
                    "ratio_k": ratio_k,
                    "resyncs": l.resyncs,
                    "listener": {
                        "reports": li.reports,
                        "played_s": li.played_s.round(),
                        "evs_s": evs,
                        "saved_by_speed_s": r1(li.saved_s),
                        "trimmed_silence_s": r1(li.trimmed_s),
                        "skipped_s": r1(li.skipped_s),
                        "skips": li.skips,
                        "underruns": li.underruns,
                        "slowed_s": r1(li.slow_s),
                        "devices": li.ids.len(),
                        "buffer_avg_s": buffer_avg,
                        "buffer_max_s": (li.q_weight > 0.0).then(|| rr2(li.q_max)),
                        "jitter_avg_s": (li.jitter_n > 0.0).then(|| rr2(li.jitter_sum / li.jitter_n)),
                        "hw_ms": hw_ms,
                        "downlink_ms": downlink.to_json(),
                    },
                    "onset_lag_s": onset_j,
                    "rx": {
                        "packets": r.n,
                        "audio_s": r1(r.audio_s),
                        "speech_s": r1(r.speech_s),
                        "rate": (span_min > 0.0).then(|| rr2(r.audio_s / (span_min * 60.0))),
                        "gap_ms": gap_ms.to_json99(),
                        "stalls": r.stalls,
                        "stalls_per_min": (span_min >= 0.5).then(|| rr2(r.stalls as f64 / span_min)),
                    },
                    "hub": { "batch_ms": batch_ms, "dropped": l.net.dropped },
                    "verdict": verdict,
                    "stages": stages,
                    "findings": findings,
                })
            })
            .collect();
        let mut out = json!({
            "session_id": s.id,
            "started_at": iso(s.started_at),
            "ended_at": if ended { json!(iso(now)) } else { Value::Null },
            "duration_s": duration_s,
            "mode": s.mode,
            "source_speech_s": source_speech_s,
            "lanes": lanes,
            "source": {
                "frame_ms": self.src.frame_ms,
                "input_ms": self.src.input_ms.map(|v| v.round()),
                "uplink_ms": uplink_ms.to_json(),
                "rtt_ms": rtt_ms.to_json(),
                "uplink_samples": self.src.uplink.len(),
                "frames": self.src.frames,
            },
            "packets_file": self.pkt_path.as_ref().and_then(|p| p.file_name()).map(|f| f.to_string_lossy().into_owned()),
        });
        crate::util::js_numbers(&mut out);
        Some(out)
    }

    pub fn flush(&mut self) {
        if self.session.is_some() {
            self.write_detail(false, None);
        }
        if let Some(w) = self.pkt.as_mut() {
            let _ = w.flush();
        }
    }

    pub fn close(&mut self) -> Option<Value> {
        let sum = self.summary(true);
        if let (Some(sum), Some(dir)) = (&sum, self.dir.clone()) {
            let lanes = sum["lanes"].as_array().cloned().unwrap_or_default();
            if lanes.iter().any(|l| l["model_lag_s"]["measured_s"].as_f64().unwrap_or(0.0) > 0.0 || l["listener"]["reports"].as_f64().unwrap_or(0.0) > 0.0) {
                let r = (|| -> std::io::Result<()> {
                    fs::create_dir_all(&dir)?;
                    let month = sum["started_at"].as_str().unwrap_or("").chars().take(7).collect::<String>();
                    let mut f = OpenOptions::new().create(true).append(true).open(dir.join(format!("latency-{month}.jsonl")))?;
                    writeln!(f, "{}", sum)?;
                    Ok(())
                })();
                match r {
                    Ok(()) => {
                        self.write_detail(true, Some(sum.clone()));
                        let parts: Vec<String> = lanes
                            .iter()
                            .map(|x| {
                                let m = &x["model_lag_s"];
                                let v = |k: &str| m[k].as_f64().map(crate::util::num_str).unwrap_or_else(|| "—".into());
                                let le3 = m["share_le3"].as_f64().map(|s| format!("{}%", (s * 100.0).round())).unwrap_or_else(|| "—".into());
                                format!("{}: {} · model p50 {} s · p90 {} s · ≤3 s {}", x["lang"].as_str().unwrap_or(""), x["verdict"]["level"].as_str().unwrap_or(""), v("p50"), v("p90"), le3)
                            })
                            .collect();
                        LOG.info(format!("Độ trễ dịch đuổi — {}. Đã lưu vào {}.", parts.join(" | "), dir.display()));
                    }
                    Err(e) => LOG.warn(format!("Không ghi được thống kê độ trễ: {e}")),
                }
            }
        }
        self.close_packets();
        self.session = None;
        self.lanes.clear();
        self.lane_order.clear();
        sum
    }

    fn close_packets(&mut self) {
        if let Some(mut w) = self.pkt.take() {
            let _ = w.flush();
        }
        self.pkt_path = None;
    }

    fn write_detail(&mut self, final_: bool, sum: Option<Value>) {
        let Some(dir) = self.dir.clone() else { return };
        let Some(sum) = sum.or_else(|| self.summary(final_)) else { return };
        let lanes: Vec<Value> = self
            .lane_order
            .iter()
            .filter_map(|k| self.lanes.get(k))
            .map(|l| {
                json!({
                    "lang": l.lang,
                    "provider": l.provider,
                    "model_hist_s": l.model_hist.iter().map(|v| r1(*v)).collect::<Vec<_>>(),
                    "listener_hist_s": l.listener.hist.iter().map(|v| r1(*v)).collect::<Vec<_>>(),
                    "drains": l.drains.iter().map(|d| json!({ "t": d.t, "lag_s": r2(d.d.lag_s), "pause_s": r2(Some(d.d.pause_s)), "src_s": r2(Some(d.d.src_s)), "out_s": r2(Some(d.d.out_s)), "est_s": r2(Some(d.d.est_s)) })).collect::<Vec<_>>(),
                    "drains_without_voice": l.drains_null,
                    "onsets": l.onsets.iter().map(|(t, lag)| json!({ "t": t, "lag_s": lag })).collect::<Vec<_>>(),
                    "resyncs": self.events.iter().filter(|e| e["lane"] == l.lang.as_str() && e["kind"] == "resync").map(|e| json!({ "t": e["t"], "detail": e["detail"] })).collect::<Vec<_>>(),
                    "listeners": l.rows,
                    "timeline": l.timeline,
                })
            })
            .collect();
        let mut detail = json!({
            "version": 2,
            "summary": sum,
            "edges_s": EVS_EDGES.to_vec(),
            "source": { "uplink": self.src.uplink.iter().map(|u| json!([u.0, u.1, u.2])).collect::<Vec<_>>() },
            "events": self.events,
            "lanes": lanes,
        });
        crate::util::js_numbers(&mut detail);
        let stem = self.file_stem();
        let r = (|| -> std::io::Result<()> {
            let d = dir.join("sessions");
            fs::create_dir_all(&d)?;
            fs::write(d.join(format!("{stem}.json")), detail.to_string())
        })();
        if let Err(e) = r {
            LOG.warn(format!("Không ghi được chi tiết độ trễ: {e}"));
        }
    }

    pub fn recent(&self, n: usize) -> Vec<Value> {
        let Some(dir) = &self.dir else { return vec![] };
        recent_in(dir, n)
    }

    pub fn directory(&self) -> Option<&Path> {
        self.dir.as_deref()
    }

    pub fn current_id(&self) -> Option<String> {
        self.session.as_ref().map(|s| s.id.clone())
    }
}

pub fn recent_in(dir: &Path, n: usize) -> Vec<Value> {
    let re = regex::Regex::new(r"^latency-\d{4}-\d{2}\.jsonl$").unwrap();
    let mut files: Vec<String> = fs::read_dir(dir).map(|rd| rd.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|f| re.is_match(f)).collect()).unwrap_or_default();
    files.sort();
    files.reverse();
    let mut out = vec![];
    for f in files {
        let txt = fs::read_to_string(dir.join(&f)).unwrap_or_default();
        for line in txt.lines().filter(|l| !l.is_empty()).rev() {
            if let Ok(v) = serde_json::from_str::<Value>(line) {
                out.push(v);
            }
            if out.len() >= n {
                return out;
            }
        }
    }
    out
}
