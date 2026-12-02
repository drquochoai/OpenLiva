// Soniox realtime: chép lời + dịch một chiều trên MỘT WebSocket.
// Logic nối lại/xoay/xả nằm ở live::driver; file này chỉ lo giao thức Soniox:
//  - mở: gửi cấu hình JSON, chờ `accept_ms` xem có error_code không rồi mới coi là sẵn sàng;
//  - audio: khung nhị phân PCM16 16 kHz; endAudio = {"type":"finalize"}; keepalive khi im > 8 s;
//  - xả: gửi khung rỗng → Soniox trả nốt rồi `finished`.

use std::time::Duration;

use futures_util::SinkExt;
use serde_json::{json, Value};
use tokio::sync::mpsc;
use tokio::time::Instant;

use crate::server::errors::{describe, Failure, Res};
use crate::server::key_pool::KeyEntry;
use crate::server::live::driver::{is_network_message, BoxFut, ConnCmd, ConnEv, ConnEvent, ConnHandle, Kind, Provider};
use crate::server::live::ws::{self, ConnectError, Incoming};
use crate::server::logger::Logger;

const LOG: Logger = Logger::new("soniox");

pub const SONIOX_WS_URL: &str = "wss://stt-rt.soniox.com/transcribe-websocket";

pub fn soniox_error(code: u16, message: &str) -> Failure {
    Failure::new("SonioxError", format!("Soniox {code}: {message}")).with_status(code)
}

pub fn classify_soniox_error(err: &Failure) -> Kind {
    let e = err.root();
    if e.name == "SonioxError" {
        return match e.status.unwrap_or(0) {
            401 | 402 | 403 | 429 => Kind::Key,
            400 | 404 => Kind::Model,
            413 => Kind::Rotate,
            _ => Kind::Other,
        };
    }
    if is_network_message(&describe(e).to_lowercase()) {
        Kind::Network
    } else {
        Kind::Other
    }
}

#[derive(Clone)]
pub struct SonioxConfig {
    pub model: String,
    pub target: Option<String>,
    pub language_hints: Vec<String>,
    pub context: Option<Value>,
}

pub fn build_soniox_config(o: &SonioxConfig) -> Value {
    let mut v = json!({
        "model": o.model,
        "audio_format": "pcm_s16le",
        "sample_rate": 16000,
        "num_channels": 1,
        "enable_language_identification": true,
        "enable_endpoint_detection": true,
    });
    if !o.language_hints.is_empty() {
        v["language_hints"] = json!(o.language_hints);
    }
    if let Some(c) = &o.context {
        v["context"] = c.clone();
    }
    if let Some(t) = &o.target {
        v["translation"] = json!({ "type": "one_way", "target_language": t });
    }
    v["client_reference_id"] = json!("openliva");
    v
}

pub struct SonioxStream {
    pub cfg: SonioxConfig,
    pub label: String,
    pub url: String,
    pub rotate_after_ms: u64,
    pub accept_ms: u64,
    pub setup_timeout_ms: u64,
    pub keepalive_ms: u64,
}

impl SonioxStream {
    pub fn new(cfg: SonioxConfig, label: Option<String>) -> Self {
        SonioxStream {
            cfg,
            label: label.unwrap_or_else(|| "SONIOX".into()),
            url: SONIOX_WS_URL.into(),
            rotate_after_ms: 270 * 60_000,
            accept_ms: 1500,
            setup_timeout_ms: 12_000,
            keepalive_ms: 8000,
        }
    }
}

fn http_reject(status: u16, body: &str) -> Failure {
    let b = crate::util::trunc(body, 300);
    soniox_error(status, &format!("HTTP {status}{}", if b.is_empty() { String::new() } else { format!(": {b}") }))
}

fn close_err(code: u16, reason: &str) -> Failure {
    Failure::msg(format!("Soniox đóng kết nối (code {code}{})", if reason.is_empty() { String::new() } else { format!(": {reason}") }))
}

fn message_error(v: &Value) -> Option<Failure> {
    let code = v["error_code"].as_u64().filter(|c| *c != 0)?;
    Some(soniox_error(code as u16, v["error_message"].as_str().unwrap_or("lỗi")))
}

/// Mở WebSocket + gửi cấu hình + chờ cửa sổ chấp nhận. Trả (tx, rx) đã sẵn sàng.
async fn open_socket(url: &str, api_key: &str, config: &Value, accept_ms: u64, setup_ms: u64) -> Res<(ws::WsTx, ws::WsRx)> {
    use futures_util::StreamExt;
    let deadline = Instant::now() + Duration::from_millis(setup_ms);
    let timeout_err = || Failure::msg(format!("Hết thời gian chờ Soniox ({} s)", (setup_ms as f64 / 1000.0).round()));
    let headers = [("Authorization", format!("Bearer {api_key}"))];
    let sock = match tokio::time::timeout_at(deadline, ws::connect(url, &headers, setup_ms.min(10_000))).await {
        Err(_) => return Err(timeout_err()),
        Ok(Err(ConnectError::Http(h))) => return Err(http_reject(h.status, &h.body)),
        Ok(Err(ConnectError::Other(f))) => return Err(f),
        Ok(Ok(s)) => s,
    };
    let (mut tx, mut rx) = sock.split();
    tx.send(ws::text(config.to_string())).await.map_err(ws::map_error)?;
    let accept_at = (Instant::now() + Duration::from_millis(accept_ms)).min(deadline);
    loop {
        match tokio::time::timeout_at(accept_at, ws::next(&mut rx)).await {
            Err(_) => {
                if Instant::now() >= deadline {
                    return Err(timeout_err());
                }
                return Ok((tx, rx));
            }
            Ok(Incoming::Closed(code, reason)) => return Err(close_err(code, &reason)),
            Ok(Incoming::Text(t)) => {
                if let Some(e) = serde_json::from_str::<Value>(&t).ok().as_ref().and_then(message_error) {
                    let _ = tx.close().await;
                    return Err(e);
                }
            }
            Ok(Incoming::Binary(_)) => {}
        }
    }
}

impl Provider for SonioxStream {
    fn tag(&self) -> String {
        self.label.clone()
    }
    fn vendor(&self) -> &'static str {
        "Soniox"
    }
    fn classify(&self, e: &Failure) -> Kind {
        classify_soniox_error(e)
    }
    fn rotate_after_ms(&self) -> u64 {
        self.rotate_after_ms
    }
    fn drain_ms(&self) -> u64 {
        4000
    }
    fn unit(&self) -> &'static str {
        "stream"
    }
    fn open(&self, id: u64, key: KeyEntry, events: mpsc::UnboundedSender<ConnEvent>) -> BoxFut<Res<ConnHandle>> {
        let config = build_soniox_config(&self.cfg);
        let (url, accept, setup, keepalive) = (self.url.clone(), self.accept_ms, self.setup_timeout_ms, self.keepalive_ms);
        LOG.info(format!(
            "Mở stream {} #{} ({}{}) bằng {}",
            self.label,
            id,
            self.cfg.model,
            self.cfg.target.as_ref().map(|t| format!(" → {t}")).unwrap_or_else(|| ", chỉ chép lời".into()),
            key.label
        ));
        Box::pin(async move {
            let (tx, rx) = open_socket(&url, &key.value, &config, accept, setup).await?;
            let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
            tokio::spawn(conn_task(id, tx, rx, cmd_rx, events, keepalive));
            Ok(ConnHandle { id, key, tx: cmd_tx })
        })
    }
}

#[derive(Default)]
struct ConnState {
    src_turn: String,
    last_lang: Option<String>,
    last_tr_partial: String,
}

async fn conn_task(id: u64, mut tx: ws::WsTx, mut rx: ws::WsRx, mut cmd_rx: mpsc::UnboundedReceiver<ConnCmd>, events: mpsc::UnboundedSender<ConnEvent>, keepalive_ms: u64) {
    let emit = |ev: ConnEv| {
        let _ = events.send(ConnEvent { id, ev });
    };
    let mut st = ConnState::default();
    let mut last_send = Instant::now();
    let mut sent_since_finalize = false;
    let every = Duration::from_millis(keepalive_ms.max(1000));
    let mut ka = tokio::time::interval(every);
    ka.tick().await;
    loop {
        tokio::select! {
            c = cmd_rx.recv() => match c {
                None | Some(ConnCmd::Close) => { let _ = tx.close().await; return; }
                Some(ConnCmd::Audio(pcm)) => {
                    match tx.send(ws::binary(pcm.to_vec())).await {
                        Ok(()) => { last_send = Instant::now(); sent_since_finalize = true; }
                        Err(e) => LOG.warn(format!("gửi audio lỗi trên stream #{id}: {}", describe(&ws::map_error(e)))),
                    }
                }
                Some(ConnCmd::EndAudio) => {
                    if sent_since_finalize {
                        sent_since_finalize = false;
                        let _ = tx.send(ws::text(r#"{"type":"finalize"}"#)).await;
                        last_send = Instant::now();
                    }
                }
                Some(ConnCmd::Drain) => { let _ = tx.send(ws::text("")).await; }
            },
            inc = ws::next(&mut rx) => match inc {
                Incoming::Closed(code, reason) => { emit(ConnEv::Closed(close_err(code, &reason))); return; }
                Incoming::Text(t) => {
                    let Ok(v) = serde_json::from_str::<Value>(&t) else { continue };
                    if let Some(e) = message_error(&v) { emit(ConnEv::Closed(e)); let _ = tx.close().await; return; }
                    handle(&mut st, &v, &emit);
                }
                Incoming::Binary(_) => {}
            },
            _ = ka.tick() => {
                if last_send.elapsed() >= every {
                    let _ = tx.send(ws::text(r#"{"type":"keepalive"}"#)).await;
                }
            }
        }
    }
}

fn handle(st: &mut ConnState, msg: &Value, emit: &impl Fn(ConnEv)) {
    let (mut src_final, mut src_temp, mut tr_final, mut tr_temp) = (String::new(), String::new(), String::new(), String::new());
    let (mut src_lang, mut tr_lang): (Option<String>, Option<String>) = (None, None);
    let mut endpoint = false;
    if let Some(tokens) = msg["tokens"].as_array() {
        for t in tokens {
            let text = t["text"].as_str().unwrap_or("");
            let is_final = t["is_final"].as_bool();
            if text == "<end>" || text == "<fin>" {
                if is_final != Some(false) {
                    endpoint = true;
                }
                continue;
            }
            if text.is_empty() {
                continue;
            }
            let lang = t["language"].as_str().filter(|l| !l.is_empty()).map(String::from);
            if t["translation_status"].as_str() == Some("translation") {
                if is_final == Some(true) { tr_final += text } else { tr_temp += text }
                if lang.is_some() {
                    tr_lang = lang;
                }
            } else {
                if is_final == Some(true) { src_final += text } else { src_temp += text }
                if lang.is_some() {
                    src_lang = lang;
                }
            }
        }
    }
    if src_lang.is_some() {
        st.last_lang = src_lang;
    }
    if !src_final.is_empty() {
        st.src_turn += &src_final;
        emit(ConnEv::Final(src_final.clone(), st.last_lang.clone()));
    }
    if !src_final.is_empty() || !src_temp.is_empty() {
        let p = format!("{}{}", st.src_turn, src_temp).trim().to_string();
        if !p.is_empty() {
            emit(ConnEv::Partial(p, st.last_lang.clone()));
        }
    }
    if !tr_final.is_empty() {
        emit(ConnEv::Output(tr_final.clone(), tr_lang));
    }
    if tr_temp != st.last_tr_partial || !tr_final.is_empty() {
        st.last_tr_partial = tr_temp.clone();
        emit(ConnEv::OutputPartial(tr_temp));
    }
    if endpoint {
        st.src_turn.clear();
        emit(ConnEv::Endpoint);
    }
    if msg["finished"].as_bool() == Some(true) {
        emit(ConnEv::Finished);
    }
}

/// Thử key bằng REST (miễn phí): Ok(ms, models rt) | Err(kind, message).
pub async fn check_soniox_key(client: &reqwest::Client, api_key: &str, base: &str, timeout_ms: u64) -> Result<(u64, Vec<String>), (&'static str, String)> {
    let t0 = crate::util::now_ms();
    let res = match client.get(format!("{}/v1/models", base.trim_end_matches('/'))).bearer_auth(api_key).timeout(Duration::from_millis(timeout_ms)).send().await {
        Ok(r) => r,
        Err(e) => return Err(("network", Failure::from(e).message)),
    };
    let status = res.status().as_u16();
    let body: Value = res.json().await.unwrap_or(Value::Null);
    if (200..300).contains(&status) {
        let models = body["models"].as_array().map(|a| a.iter().filter_map(|m| m["id"].as_str()).filter(|id| id.contains("rt")).map(String::from).collect()).unwrap_or_default();
        return Ok(((crate::util::now_ms() - t0) as u64, models));
    }
    let msg = body["message"].as_str().map(String::from).unwrap_or_else(|| format!("HTTP {status}"));
    let kind = match status {
        401 | 402 | 403 => "key",
        s if s >= 500 => "network",
        _ => "other",
    };
    Err((kind, msg))
}

/// Mở stream thật (không gửi audio), chờ `wait_ms` xem Soniox có từ chối (hết tiền, model sai…) không.
/// Ok(()) | Err(code, kind, message) với kind: balance | key | model | network | other.
pub async fn probe_soniox_stream(api_key: &str, url: &str, model: &str, wait_ms: u64) -> Result<(), (u16, &'static str, String)> {
    let cfg = build_soniox_config(&SonioxConfig { model: model.into(), target: None, language_hints: vec![], context: None });
    let fail = |code: u16, message: String| {
        let kind = match code {
            402 => "balance",
            401 | 403 => "key",
            400 => "model",
            c if c == 0 || c >= 500 => "network",
            _ => "other",
        };
        Err((code, kind, message))
    };
    match open_socket(url, api_key, &cfg, wait_ms, wait_ms + 10_000).await {
        Ok((mut tx, _rx)) => {
            let _ = tx.send(ws::text("")).await;
            let _ = tx.close().await;
            Ok(())
        }
        Err(e) if e.name == "SonioxError" => fail(e.status.unwrap_or(0), e.message),
        Err(e) if e.message.starts_with("Hết thời gian") => Ok(()),
        Err(e) => fail(0, e.message),
    }
}
