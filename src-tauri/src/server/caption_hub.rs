// Caption Event Hub: phát phụ đề tới viewer (overlay/khán giả) và operator (Admin);
// phát giọng dịch tới người nghe, client chậm bị bỏ khung, không chặn ai.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use parking_lot::Mutex;
use serde_json::{json, Map, Value};

use super::audio::codec::{encode, AudioCodec, AUDIO_CODECS};
use super::outbox::Outbox;
use crate::shared::adpcm::AdpcmEncoder;
use crate::shared::events::PROTOCOL_VERSION;
use crate::util::{perf_ms, to_js_string};

const MAX_BUFFERED: usize = 1_000_000;
const AUDIO_DROP_SILENT_S: f64 = 0.6;
const AUDIO_DROP_ALL_S: f64 = 1.5;
const PCM24_BYTES_PER_MS: usize = 48;
const SILENT_RMS_INT16: f64 = 130.0;
const SNAPSHOT_CAPTIONS: usize = 4;

pub fn audio_batch_ms(listeners: usize) -> u64 {
    if listeners >= 2000 {
        120
    } else if listeners >= 500 {
        80
    } else {
        0
    }
}

#[derive(Default)]
pub struct AudioStats {
    pub sent_frames: u64,
    pub dropped_frames: u64,
    pub bytes_out: u64,
}

#[derive(Default)]
struct Pending {
    chunks: Vec<Bytes>,
    bytes: usize,
    timer: bool,
}

struct Inner {
    sequence: u64,
    session_id: Option<String>,
    source_epoch: u64,
    viewers: Vec<Outbox>,
    operators: Vec<Outbox>,
    recent: Vec<Value>,
    listeners: HashMap<(String, AudioCodec), Vec<Outbox>>,
    adpcm: HashMap<String, AdpcmEncoder>,
    stats: AudioStats,
    style: Value,
    status: Option<Value>,
    qr: Value,
    pending: HashMap<String, Pending>,
}

pub struct CaptionHub {
    pub room_id: String,
    started: f64,
    inner: Mutex<Inner>,
}

impl CaptionHub {
    pub fn new(room_id: &str, style: Value) -> Arc<Self> {
        Arc::new(CaptionHub {
            room_id: room_id.into(),
            started: perf_ms(),
            inner: Mutex::new(Inner {
                sequence: 0,
                session_id: None,
                source_epoch: 0,
                viewers: vec![],
                operators: vec![],
                recent: vec![],
                listeners: HashMap::new(),
                adpcm: HashMap::new(),
                stats: AudioStats::default(),
                style,
                status: None,
                qr: Value::Null,
                pending: HashMap::new(),
            }),
        })
    }

    /// Room báo phiên/epoch hiện tại (thay hàm ctx() của bản JS).
    pub fn set_ctx(&self, session_id: Option<String>, source_epoch: u64) {
        let mut g = self.inner.lock();
        g.session_id = session_id;
        g.source_epoch = source_epoch;
    }

    fn env_locked(&self, g: &mut Inner, event_type: &str) -> Map<String, Value> {
        g.sequence += 1;
        let mut m = Map::new();
        m.insert("protocol_version".into(), json!(PROTOCOL_VERSION));
        m.insert("room_id".into(), json!(self.room_id));
        m.insert("session_id".into(), json!(g.session_id));
        m.insert("event_type".into(), json!(event_type));
        m.insert("sequence".into(), json!(g.sequence));
        m.insert("timestamp_monotonic".into(), json!((perf_ms() - self.started).round() as i64));
        m.insert("source_epoch".into(), json!(g.source_epoch));
        m
    }

    /// Phong bì sự kiện (thêm trường bằng `extra`).
    pub fn envelope(&self, event_type: &str, extra: Value) -> Value {
        let mut g = self.inner.lock();
        let mut m = self.env_locked(&mut g, event_type);
        if let Value::Object(x) = extra {
            m.extend(x);
        }
        Value::Object(m)
    }

    pub fn add_viewer(&self, s: Outbox) {
        let mut g = self.inner.lock();
        for e in self.snapshot(&mut g) {
            send_raw(&s, &to_js_string(&to_viewer(&e)));
        }
        g.viewers.push(s);
    }

    pub fn remove_viewer(&self, id: u64) {
        self.inner.lock().viewers.retain(|s| s.id != id);
    }

    pub fn add_operator(&self, s: Outbox) {
        let mut g = self.inner.lock();
        for e in self.snapshot(&mut g) {
            send_raw(&s, &to_js_string(&e));
        }
        g.operators.push(s);
    }

    pub fn remove_operator(&self, id: u64) {
        self.inner.lock().operators.retain(|s| s.id != id);
    }

    pub fn viewer_count(&self) -> usize {
        self.inner.lock().viewers.len()
    }

    pub fn publish_caption(&self, e: Value) {
        let mut g = self.inner.lock();
        if e["is_final"].as_bool() == Some(true) {
            let lang = e["target_lang"].clone();
            let utt = e["utterance_id"].clone();
            let mut others: Vec<Value> = g.recent.iter().filter(|c| c["target_lang"] != lang).cloned().collect();
            let mut same: Vec<Value> = g.recent.iter().filter(|c| c["target_lang"] == lang && c["utterance_id"] != utt).cloned().collect();
            same.push(e.clone());
            let skip = same.len().saturating_sub(SNAPSHOT_CAPTIONS);
            others.extend(same.into_iter().skip(skip));
            g.recent = others;
        }
        self.broadcast_locked(&mut g, &e);
    }

    // ---------------- Giọng dịch ----------------

    pub fn add_listener(&self, lang: &str, s: Outbox, codec: AudioCodec) {
        self.inner.lock().listeners.entry((lang.to_string(), codec)).or_default().push(s);
    }

    pub fn remove_listener(&self, lang: &str, codec: AudioCodec, id: u64) {
        if let Some(v) = self.inner.lock().listeners.get_mut(&(lang.to_string(), codec)) {
            v.retain(|s| s.id != id);
        }
    }

    pub fn listener_total(&self) -> usize {
        self.inner.lock().listeners.values().map(|v| v.len()).sum()
    }

    /// Một khung tiếng 24 kHz; hội trường đông thì gộp lại rồi mới gửi.
    pub fn publish_audio(self: &Arc<Self>, lang: &str, pcm: Bytes) {
        let mut g = self.inner.lock();
        let total: usize = g.listeners.values().map(|v| v.len()).sum();
        let batch_ms = audio_batch_ms(total);
        if batch_ms == 0 {
            if g.pending.get(lang).map(|p| p.bytes > 0).unwrap_or(false) {
                self.flush_locked(&mut g, lang);
            }
            Self::send_audio_locked(&mut g, lang, &pcm);
            return;
        }
        let p = g.pending.entry(lang.to_string()).or_default();
        p.bytes += pcm.len();
        p.chunks.push(pcm);
        if p.bytes >= batch_ms as usize * PCM24_BYTES_PER_MS {
            self.flush_locked(&mut g, lang);
        } else if !p.timer {
            p.timer = true;
            let me = self.clone();
            let l = lang.to_string();
            tokio::spawn(async move {
                tokio::time::sleep(Duration::from_millis(batch_ms)).await;
                let mut g = me.inner.lock();
                me.flush_locked(&mut g, &l);
            });
        }
    }

    fn flush_locked(&self, g: &mut Inner, lang: &str) {
        let Some(p) = g.pending.get_mut(lang) else { return };
        p.timer = false;
        if p.bytes == 0 {
            return;
        }
        let chunks = std::mem::take(&mut p.chunks);
        p.bytes = 0;
        let pcm: Bytes = if chunks.len() == 1 { chunks.into_iter().next().unwrap() } else { Bytes::from(chunks.concat()) };
        Self::send_audio_locked(g, lang, &pcm);
    }

    fn send_audio_locked(g: &mut Inner, lang: &str, pcm: &[u8]) {
        let mut silent: Option<bool> = None;
        for codec in AUDIO_CODECS {
            let key = (lang.to_string(), codec);
            let has = g.listeners.get(&key).map(|v| !v.is_empty()).unwrap_or(false);
            if !has {
                continue;
            }
            let enc = g.adpcm.entry(lang.to_string()).or_default();
            let data = Bytes::from(encode(codec, pcm, enc));
            let sil = *silent.get_or_insert_with(|| is_silent_pcm16(pcm));
            let bps = codec.bytes_per_sec();
            let subs = g.listeners.get(&key).cloned().unwrap_or_default();
            for s in subs {
                let behind = s.buffered() as f64 / bps;
                if behind > AUDIO_DROP_ALL_S || (sil && behind > AUDIO_DROP_SILENT_S) {
                    g.stats.dropped_frames += 1;
                    continue;
                }
                g.stats.sent_frames += 1;
                g.stats.bytes_out += data.len() as u64;
                s.send_binary(data.clone());
            }
        }
    }

    /// Tin văn bản nhỏ tới mọi người nghe một ngôn ngữ; ai đang nghẽn thì bỏ qua.
    pub fn publish_voice_meta(&self, lang: &str, text: &str) {
        let g = self.inner.lock();
        for codec in AUDIO_CODECS {
            let Some(set) = g.listeners.get(&(lang.to_string(), codec)) else { continue };
            for s in set {
                if s.buffered() as f64 / codec.bytes_per_sec() > AUDIO_DROP_SILENT_S {
                    continue;
                }
                s.send_text(text);
            }
        }
    }

    pub fn listener_counts(&self) -> Map<String, Value> {
        let g = self.inner.lock();
        let mut out: Map<String, Value> = Map::new();
        for ((lang, _), set) in &g.listeners {
            if !set.is_empty() {
                let n = out.get(lang).and_then(|v| v.as_u64()).unwrap_or(0) + set.len() as u64;
                out.insert(lang.clone(), json!(n));
            }
        }
        out
    }

    pub fn audio_stats(&self) -> (u64, u64, u64) {
        let g = self.inner.lock();
        (g.stats.sent_frames, g.stats.dropped_frames, g.stats.bytes_out)
    }

    pub fn clear_captions(&self) {
        let mut g = self.inner.lock();
        g.recent.clear();
        let e = Value::Object(self.env_locked(&mut g, "caption.clear"));
        self.broadcast_locked(&mut g, &e);
    }

    pub fn set_style(&self, style: Value) {
        let mut g = self.inner.lock();
        g.style = style;
        let e = self.style_event(&mut g);
        self.broadcast_locked(&mut g, &e);
    }

    pub fn set_qr(&self, qr: Value) {
        let mut g = self.inner.lock();
        if g.qr == qr {
            return;
        }
        g.qr = qr;
        let e = self.style_event(&mut g);
        self.broadcast_locked(&mut g, &e);
    }

    pub fn get_qr(&self) -> Value {
        self.inner.lock().qr.clone()
    }

    pub fn get_style(&self) -> Value {
        self.inner.lock().style.clone()
    }

    fn style_event(&self, g: &mut Inner) -> Value {
        let mut m = self.env_locked(g, "caption.style");
        m.insert("style".into(), g.style.clone());
        m.insert("qr".into(), g.qr.clone());
        Value::Object(m)
    }

    pub fn set_status(&self, e: Value) {
        let mut g = self.inner.lock();
        g.status = Some(e.clone());
        self.broadcast_locked(&mut g, &e);
    }

    /// Sự kiện chỉ dành cho operator (asr.partial, usage, log, source.state…).
    pub fn publish_operator(&self, e: &Value) {
        let data = to_js_string(e);
        let g = self.inner.lock();
        for s in &g.operators {
            send_raw(s, &data);
        }
    }

    fn broadcast_locked(&self, g: &mut Inner, e: &Value) {
        g.operators.retain(|s| !s.is_closed());
        g.viewers.retain(|s| !s.is_closed());
        let op = to_js_string(e);
        for s in &g.operators {
            send_raw(s, &op);
        }
        if g.viewers.is_empty() {
            return;
        }
        let vd = to_js_string(&to_viewer(e));
        for s in &g.viewers {
            send_raw(s, &vd);
        }
    }

    fn snapshot(&self, g: &mut Inner) -> Vec<Value> {
        let mut out = vec![self.style_event(g)];
        if let Some(s) = &g.status {
            out.push(s.clone());
        }
        out.extend(g.recent.iter().cloned());
        out
    }
}

/// PCM16LE gần như im lặng (lấy mẫu thưa).
pub fn is_silent_pcm16(pcm: &[u8]) -> bool {
    let n = pcm.len() / 2;
    if n == 0 {
        return true;
    }
    let step = if n > 2000 { 4 } else { 1 };
    let (mut e, mut k) = (0.0f64, 0.0f64);
    let mut i = 0;
    while i < n {
        let v = i16::from_le_bytes([pcm[i * 2], pcm[i * 2 + 1]]) as f64;
        e += v * v;
        k += 1.0;
        i += step;
    }
    (e / k).sqrt() < SILENT_RMS_INT16
}

/// Lọc trường nhạy cảm trước khi gửi cho viewer.
pub fn to_viewer(e: &Value) -> Value {
    match e["event_type"].as_str() {
        Some("translation.final" | "translation.partial") => {
            let mut c = e.clone();
            if let Some(o) = c.as_object_mut() {
                o.remove("source_text");
            }
            c
        }
        Some("session.status") => {
            let mut c = e.clone();
            if let Some(o) = c.as_object_mut() {
                o.remove("message");
            }
            c
        }
        _ => e.clone(),
    }
}

fn send_raw(s: &Outbox, data: &str) {
    if s.buffered() > MAX_BUFFERED {
        return;
    }
    s.send_text(data.to_string());
}
