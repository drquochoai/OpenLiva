// OpenAI Realtime Translate: giọng dịch + chữ dịch trên MỘT WebSocket.
// Logic nối lại/xoay/xả nằm ở live::driver; file này chỉ lo giao thức OpenAI:
//  - mở: chờ session.created (tối đa 1.5 s) → session.update → chờ `accept_ms` xem có lỗi không;
//  - audio: PCM16 16 kHz đổi lên 24 kHz, gửi base64 qua session.input_audio_buffer.append;
//  - xả: session.close → OpenAI trả nốt rồi session.closed.

use std::time::Duration;

use base64::Engine;
use bytes::Bytes;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::sync::mpsc;
use tokio::time::Instant;

use crate::server::errors::{describe, Failure, Res};
use crate::server::key_pool::KeyEntry;
use crate::server::live::driver::{is_network_message, BoxFut, ConnCmd, ConnEv, ConnEvent, ConnHandle, Kind, Provider};
use crate::server::live::ws::{self, ConnectError, Incoming};
use crate::server::logger::Logger;

const LOG: Logger = Logger::new("openai");
const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

pub const OPENAI_REALTIME_TRANSLATE_URL: &str = "wss://api.openai.com/v1/realtime/translations";
pub const OPENAI_TRANSLATE_MODEL: &str = "gpt-realtime-translate";
pub const OPENAI_TRANSLATE_TARGETS: [&str; 13] = ["en", "es", "pt", "fr", "ja", "ru", "zh", "de", "ko", "hi", "id", "vi", "it"];

pub fn openai_target_lang(code: &str) -> Option<String> {
    let lower = code.to_lowercase();
    let base = lower.split(['-', '_']).next().unwrap_or("");
    OPENAI_TRANSLATE_TARGETS.contains(&base).then(|| base.to_string())
}

pub fn realtime_error(status: u16, code: &str, message: &str) -> Failure {
    let head = format!("OpenAI {}{}", if status > 0 { status.to_string() } else { String::new() }, if code.is_empty() { String::new() } else { format!(" {code}") });
    let mut f = Failure::new("OpenAIRealtimeError", format!("{head}: {message}").replacen("  ", " ", 1));
    if status > 0 {
        f.status = Some(status);
    }
    if !code.is_empty() {
        f.code = Some(code.into());
    }
    f
}

pub fn classify_openai_realtime_error(err: &Failure) -> Kind {
    use once_cell::sync::Lazy;
    use regex::Regex;
    static KEY: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)invalid_api_key|insufficient_quota|rate_limit|billing|organization").unwrap());
    static MODEL: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)model_not_found|unsupported|invalid_value|invalid_language|not supported").unwrap());
    let e = err.root();
    if e.name == "OpenAIRealtimeError" {
        let s = e.status.unwrap_or(0);
        let cm = format!("{}{}", e.code.as_deref().unwrap_or(""), e.message);
        if matches!(s, 401 | 402 | 403 | 429) || KEY.is_match(&cm) {
            return Kind::Key;
        }
        if s == 404 || s == 400 || MODEL.is_match(&cm) {
            return Kind::Model;
        }
        return Kind::Other;
    }
    if is_network_message(&describe(e).to_lowercase()) {
        Kind::Network
    } else {
        Kind::Other
    }
}

/// Đổi tần số PCM16 mono bằng nội suy tuyến tính, giữ pha giữa các khối.
pub struct Pcm16Resampler {
    pos: f64,
    prev: i16,
    step: f64,
}

impl Pcm16Resampler {
    pub fn new(from: u32, to: u32) -> Self {
        Pcm16Resampler { pos: 0.0, prev: 0, step: from as f64 / to as f64 }
    }

    pub fn push(&mut self, pcm: &[u8]) -> Vec<u8> {
        let n = pcm.len() / 2;
        if n == 0 {
            return vec![];
        }
        let at = |i: usize| i16::from_le_bytes([pcm[i * 2], pcm[i * 2 + 1]]) as f64;
        let mut out = Vec::with_capacity((n as f64 / self.step) as usize * 2 + 4);
        let prev = self.prev as f64;
        let src = |i: i64| if i < 0 { prev } else { at(i as usize) };
        while self.pos <= (n - 1) as f64 {
            let i = self.pos.floor() as i64;
            let f = self.pos - i as f64;
            let a = src(i);
            let has_next = i + 1 <= n as i64 - 1;
            let b = if has_next { src(i + 1) } else { a };
            let v = if has_next || f == 0.0 { (a + (b - a) * f + 0.5).floor() } else { a };
            out.extend_from_slice(&(v.clamp(-32768.0, 32767.0) as i16).to_le_bytes());
            self.pos += self.step;
        }
        self.pos -= n as f64;
        self.prev = at(n - 1) as i16;
        out
    }
}

pub fn build_translate_session_update(target: &str, input_transcription: bool) -> Value {
    let mut input = json!({ "noise_reduction": { "type": "far_field" } });
    if input_transcription {
        input["transcription"] = json!({ "model": "gpt-realtime-whisper" });
    }
    json!({ "type": "session.update", "session": { "audio": { "input": input, "output": { "language": target } } } })
}

pub struct OpenAIRealtime {
    pub target: String,
    pub model: String,
    pub input_transcription: bool,
    pub label: String,
    pub url: String,
    pub rotate_after_ms: u64,
    pub accept_ms: u64,
    pub setup_timeout_ms: u64,
    pub tail_silence_ms: u64,
}

impl OpenAIRealtime {
    pub fn new(target: &str, label: Option<String>) -> Self {
        OpenAIRealtime {
            target: target.into(),
            model: OPENAI_TRANSLATE_MODEL.into(),
            input_transcription: true,
            label: label.unwrap_or_else(|| format!("OPENAI→{target}")),
            url: OPENAI_REALTIME_TRANSLATE_URL.into(),
            rotate_after_ms: 55 * 60_000,
            accept_ms: 1200,
            setup_timeout_ms: 12_000,
            tail_silence_ms: 600,
        }
    }
}

fn parse_err_body(status: u16, body: &str, status_text: &str) -> Failure {
    let mut code = String::new();
    let mut msg = if body.is_empty() { if status_text.is_empty() { "bị từ chối".to_string() } else { status_text.to_string() } } else { crate::util::trunc(body, 300) };
    if let Ok(j) = serde_json::from_str::<Value>(body) {
        if let Some(c) = j["error"]["code"].as_str() {
            code = c.into();
        }
        if let Some(m) = j["error"]["message"].as_str() {
            msg = m.into();
        }
    }
    realtime_error(status, &code, &msg)
}

fn event_error(v: &Value) -> Option<Failure> {
    if v["type"].as_str() != Some("error") && v.get("error").map(|e| e.is_null()).unwrap_or(true) {
        return None;
    }
    let e = &v["error"];
    let code = e["code"].as_str().or(e["type"].as_str()).unwrap_or("");
    Some(realtime_error(0, code, e["message"].as_str().unwrap_or("lỗi")))
}

async fn open_session(url: &str, api_key: &str, update: &Value, accept_ms: u64, setup_ms: u64) -> Res<(ws::WsTx, ws::WsRx)> {
    let deadline = Instant::now() + Duration::from_millis(setup_ms);
    let timeout_err = || Failure::msg(format!("Hết thời gian chờ OpenAI ({} s)", (setup_ms as f64 / 1000.0).round()));
    let headers = [("Authorization", format!("Bearer {api_key}"))];
    let sock = match tokio::time::timeout_at(deadline, ws::connect(url, &headers, setup_ms.min(10_000))).await {
        Err(_) => return Err(timeout_err()),
        Ok(Err(ConnectError::Http(h))) => return Err(parse_err_body(h.status, &h.body, &h.status_text)),
        Ok(Err(ConnectError::Other(f))) => return Err(f),
        Ok(Ok(s)) => s,
    };
    let (mut tx, mut rx) = sock.split();
    let close_err = |code: u16, reason: &str| {
        if reason.is_empty() {
            Failure::msg(format!("OpenAI đóng kết nối (code {code})"))
        } else {
            realtime_error(0, "", &format!("{reason} (code {code})"))
        }
    };
    // Pha 1: chờ session.created (tối đa 1.5 s); pha 2: sau session.update chờ accept_ms.
    let mut configured = false;
    let mut phase_end = (Instant::now() + Duration::from_millis(1500)).min(deadline);
    loop {
        match tokio::time::timeout_at(phase_end, ws::next(&mut rx)).await {
            Err(_) => {
                if Instant::now() >= deadline {
                    let _ = tx.close().await;
                    return Err(timeout_err());
                }
                if configured {
                    return Ok((tx, rx));
                }
                configured = true;
                tx.send(ws::text(update.to_string())).await.map_err(ws::map_error)?;
                phase_end = (Instant::now() + Duration::from_millis(accept_ms)).min(deadline);
            }
            Ok(Incoming::Closed(code, reason)) => return Err(close_err(code, &reason)),
            Ok(Incoming::Text(t)) => {
                let Ok(v) = serde_json::from_str::<Value>(&t) else { continue };
                if let Some(e) = event_error(&v) {
                    let _ = tx.close().await;
                    return Err(e);
                }
                if v["type"].as_str() == Some("session.created") && !configured {
                    configured = true;
                    tx.send(ws::text(update.to_string())).await.map_err(ws::map_error)?;
                    phase_end = (Instant::now() + Duration::from_millis(accept_ms)).min(deadline);
                }
            }
            Ok(Incoming::Binary(_)) => {}
        }
    }
}

impl Provider for OpenAIRealtime {
    fn tag(&self) -> String {
        self.label.clone()
    }
    fn vendor(&self) -> &'static str {
        "OpenAI"
    }
    fn classify(&self, e: &Failure) -> Kind {
        classify_openai_realtime_error(e)
    }
    fn rotate_after_ms(&self) -> u64 {
        self.rotate_after_ms
    }
    fn drain_ms(&self) -> u64 {
        4000
    }
    fn end_audio_silence(&self) -> Option<Bytes> {
        (self.tail_silence_ms > 0).then(|| Bytes::from(vec![0u8; ((self.tail_silence_ms as f64 / 1000.0) * 16_000.0).round() as usize * 2]))
    }
    fn open(&self, id: u64, key: KeyEntry, events: mpsc::UnboundedSender<ConnEvent>) -> BoxFut<Res<ConnHandle>> {
        let url = format!("{}?model={}", self.url, crate::util::enc(&self.model));
        let update = build_translate_session_update(&self.target, self.input_transcription);
        let (accept, setup, target) = (self.accept_ms, self.setup_timeout_ms, self.target.clone());
        LOG.info(format!("Mở phiên {} #{} ({} → {}) bằng {}", self.label, id, self.model, self.target, key.label));
        Box::pin(async move {
            let (tx, rx) = open_session(&url, &key.value, &update, accept, setup).await?;
            let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
            tokio::spawn(conn_task(id, tx, rx, cmd_rx, events, target));
            Ok(ConnHandle { id, key, tx: cmd_tx })
        })
    }
}

async fn conn_task(id: u64, mut tx: ws::WsTx, mut rx: ws::WsRx, mut cmd_rx: mpsc::UnboundedReceiver<ConnCmd>, events: mpsc::UnboundedSender<ConnEvent>, target: String) {
    let emit = |ev: ConnEv| {
        let _ = events.send(ConnEvent { id, ev });
    };
    let mut resampler = Pcm16Resampler::new(16_000, 24_000);
    let mut draining = false;
    loop {
        tokio::select! {
            c = cmd_rx.recv() => match c {
                None | Some(ConnCmd::Close) => {
                    if !draining { let _ = tx.send(ws::text(r#"{"type":"session.close"}"#)).await; }
                    let _ = tx.close().await;
                    return;
                }
                Some(ConnCmd::Audio(pcm)) => {
                    let up = resampler.push(&pcm);
                    if up.is_empty() { continue; }
                    let m = json!({ "type": "session.input_audio_buffer.append", "audio": B64.encode(&up) });
                    if let Err(e) = tx.send(ws::text(m.to_string())).await {
                        LOG.warn(format!("gửi audio lỗi trên phiên #{id}: {}", describe(&ws::map_error(e))));
                    }
                }
                Some(ConnCmd::EndAudio) => {}
                Some(ConnCmd::Drain) => {
                    draining = true;
                    let _ = tx.send(ws::text(r#"{"type":"session.close"}"#)).await;
                }
            },
            inc = ws::next(&mut rx) => match inc {
                Incoming::Closed(code, reason) => {
                    emit(ConnEv::Closed(Failure::msg(format!("OpenAI đóng kết nối (code {code}{})", if reason.is_empty() { String::new() } else { format!(": {reason}") }))));
                    return;
                }
                Incoming::Text(t) => {
                    let Ok(v) = serde_json::from_str::<Value>(&t) else { continue };
                    if let Some(err) = event_error(&v) {
                        let kind = classify_openai_realtime_error(&err);
                        if matches!(kind, Kind::Key | Kind::Model) {
                            emit(ConnEv::Closed(err));
                            let _ = tx.close().await;
                            return;
                        }
                        LOG.warn(format!("#{id}: OpenAI báo lỗi (phiên vẫn chạy): {}", err.message));
                        continue;
                    }
                    let delta = v["delta"].as_str().filter(|d| !d.is_empty());
                    match v["type"].as_str().unwrap_or("") {
                        "session.input_transcript.delta" => if let Some(d) = delta { emit(ConnEv::Final(d.to_string(), None)) },
                        "session.output_transcript.delta" => if let Some(d) = delta { emit(ConnEv::Output(d.to_string(), Some(target.clone()))) },
                        "session.output_audio.delta" => if let Some(d) = delta {
                            if let Ok(b) = B64.decode(d) { emit(ConnEv::Audio(Bytes::from(b))) }
                        },
                        "session.closed" => {
                            if draining { emit(ConnEv::Finished) } else { emit(ConnEv::Closed(Failure::msg("OpenAI đóng phiên"))) }
                            let _ = tx.close().await;
                            return;
                        }
                        _ => {}
                    }
                }
                Incoming::Binary(_) => {}
            },
        }
    }
}

/// Thử mở một phiên dịch thật (không gửi audio). Ok(()) | Err(kind, message).
pub async fn probe_openai_translate(api_key: &str, target: &str) -> Result<(), (Kind, String)> {
    let p = OpenAIRealtime::new(target, None);
    let url = format!("{}?model={}", p.url, crate::util::enc(&p.model));
    let update = build_translate_session_update(target, false);
    match open_session(&url, api_key, &update, p.accept_ms, p.setup_timeout_ms).await {
        Ok((mut tx, _rx)) => {
            let _ = tx.send(ws::text(r#"{"type":"session.close"}"#)).await;
            let _ = tx.close().await;
            Ok(())
        }
        Err(e) => Err((classify_openai_realtime_error(&e), describe(&e))),
    }
}
