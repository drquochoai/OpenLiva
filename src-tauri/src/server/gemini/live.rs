// Gemini Live — gọi thẳng WebSocket BidiGenerateContent v1beta, không cần SDK.
//  - ASR (Transcribe Live): chữ tạm + chữ chốt của lời nguồn (chốt sớm bằng StableTranscript).
//  - VOICE / Phụ đề nhanh (Live Translate): thêm chữ dịch và giọng dịch PCM16 24 kHz.

use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use bytes::Bytes;
use futures_util::{SinkExt, StreamExt};
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};
use tokio::sync::mpsc;
use tokio::time::Instant;

use crate::server::errors::{describe, Failure, Res};
use crate::server::key_pool::KeyEntry;
use crate::server::live::driver::{is_network_message, BoxFut, ConnCmd, ConnEv, ConnEvent, ConnHandle, Kind, Provider};
use crate::server::live::ws::{self, ConnectError, Incoming};
use crate::server::logger::Logger;
use crate::server::pipeline::stable_transcript::{StableTranscript, StableTranscriptOptions};
use crate::util::perf_ms;

const LOG: Logger = Logger::new("asr");
const B64: base64::engine::GeneralPurpose = base64::engine::general_purpose::STANDARD;

pub fn live_url(api_key: &str) -> String {
    let base = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService";
    if api_key.starts_with("auth_tokens/") {
        format!("{base}.BidiGenerateContentConstrained?access_token={}", crate::util::enc(api_key))
    } else {
        format!("{base}.BidiGenerateContent?key={}", crate::util::enc(api_key))
    }
}

fn model_path(m: &str) -> String {
    if m.contains('/') {
        m.to_string()
    } else {
        format!("models/{m}")
    }
}

/// Cấu hình chỉ-chép-lời.
pub fn asr_config(language_codes: &[String], vocabulary: &[String]) -> Value {
    let mut iat = serde_json::Map::new();
    if !language_codes.is_empty() {
        iat.insert("languageCodes".into(), json!(language_codes));
    }
    if !vocabulary.is_empty() {
        iat.insert("customVocabulary".into(), json!(vocabulary));
    }
    json!({ "generationConfig": { "responseModalities": ["TEXT"] }, "inputAudioTranscription": iat })
}

/// Live Translate: tự nhận ngôn ngữ nguồn, dịch sang `target`, trả chữ nguồn + chữ dịch + giọng dịch.
pub fn voice_config(target: &str) -> Value {
    json!({
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "translationConfig": { "targetLanguageCode": target, "echoTargetLanguage": false }
        },
        "inputAudioTranscription": {},
        "outputAudioTranscription": {}
    })
}

fn setup_message(model: &str, cfg: &Value) -> String {
    let mut setup = cfg.clone();
    setup["model"] = json!(model_path(model));
    json!({ "setup": setup }).to_string()
}

pub fn classify_live_error(err: &Failure) -> Kind {
    static IDLE: Lazy<Regex> = Lazy::new(|| Regex::new(r"inactivity|idle timeout").unwrap());
    static KEY: Lazy<Regex> = Lazy::new(|| Regex::new(r"api.?key|permission|denied|unauthori[sz]ed|\b40[13]\b|quota|resource.?exhausted|\b429\b|billing|rate.?limit|exceeded|suspended|expired").unwrap());
    static MODEL: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b404\b|not found|not supported|unsupported model|is not found|invalid model").unwrap());
    let m = describe(err.root()).to_lowercase();
    if IDLE.is_match(&m) {
        Kind::Idle
    } else if KEY.is_match(&m) {
        Kind::Key
    } else if MODEL.is_match(&m) {
        Kind::Model
    } else if is_network_message(&m) {
        Kind::Network
    } else {
        Kind::Other
    }
}

pub struct GeminiLive {
    pub model: String,
    pub config: Value,
    pub label: String,
    pub rotate_after_ms: u64,
    pub setup_timeout_ms: u64,
}

impl Provider for GeminiLive {
    fn tag(&self) -> String {
        self.label.clone()
    }
    fn vendor(&self) -> &'static str {
        "Google"
    }
    fn classify(&self, e: &Failure) -> Kind {
        classify_live_error(e)
    }
    fn rotate_after_ms(&self) -> u64 {
        self.rotate_after_ms
    }
    fn drain_ms(&self) -> u64 {
        3000
    }
    fn rotate_retry_ms(&self) -> Option<u64> {
        Some(30_000)
    }
    fn open(&self, id: u64, key: KeyEntry, events: mpsc::UnboundedSender<ConnEvent>) -> BoxFut<Res<ConnHandle>> {
        let model = self.model.clone();
        let cfg = self.config.clone();
        let setup_ms = self.setup_timeout_ms;
        LOG.info(format!("Mở phiên {} #{} ({}) bằng {}", self.label, id, self.model, key.label));
        Box::pin(async move {
            let deadline = Instant::now() + Duration::from_millis(setup_ms);
            let timeout_err = || Failure::msg(format!("Hết thời gian chờ setupComplete ({}s)", (setup_ms as f64 / 1000.0).round()));
            let ws = match tokio::time::timeout_at(deadline, ws::connect(&live_url(&key.value), &[], setup_ms)).await {
                Err(_) => return Err(timeout_err()),
                Ok(Err(ConnectError::Http(h))) => {
                    let body = crate::util::trunc(&h.body, 300);
                    return Err(Failure::msg(format!("Live error: HTTP {} {}{}", h.status, h.status_text, if body.is_empty() { String::new() } else { format!(": {body}") })).with_status(h.status));
                }
                Ok(Err(ConnectError::Other(f))) => return Err(Failure::msg(format!("Live error: {}", f.message))),
                Ok(Ok(ws)) => ws,
            };
            let (mut tx, mut rx) = ws.split();
            if let Err(e) = tx.send(ws::text(setup_message(&model, &cfg))).await {
                return Err(ws::map_error(e));
            }
            // Chờ setupComplete.
            loop {
                let inc = match tokio::time::timeout_at(deadline, ws::next(&mut rx)).await {
                    Err(_) => {
                        let _ = tx.close().await;
                        return Err(timeout_err());
                    }
                    Ok(i) => i,
                };
                match inc {
                    Incoming::Closed(code, reason) => return Err(close_err(code, &reason)),
                    Incoming::Text(t) => {
                        if parse(t.as_bytes()).map(|v| v.get("setupComplete").is_some()).unwrap_or(false) {
                            break;
                        }
                    }
                    Incoming::Binary(b) => {
                        if parse(&b).map(|v| v.get("setupComplete").is_some()).unwrap_or(false) {
                            break;
                        }
                    }
                }
            }
            let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
            tokio::spawn(conn_task(id, tx, rx, cmd_rx, events));
            Ok(ConnHandle { id, key, tx: cmd_tx })
        })
    }
}

fn parse(b: &[u8]) -> Option<Value> {
    serde_json::from_slice(b).ok()
}

fn close_err(code: u16, reason: &str) -> Failure {
    Failure::msg(format!("Live đóng (code {code}{})", if reason.is_empty() { String::new() } else { format!(": {reason}") }))
}

struct ConnState {
    id: u64,
    final_so_far: String,
    output_so_far: String,
    stable: StableTranscript,
    draining: bool,
}

async fn conn_task(id: u64, mut tx: ws::WsTx, mut rx: ws::WsRx, mut cmd_rx: mpsc::UnboundedReceiver<ConnCmd>, events: mpsc::UnboundedSender<ConnEvent>) {
    let mut st = ConnState { id, final_so_far: String::new(), output_so_far: String::new(), stable: StableTranscript::new(StableTranscriptOptions::default()), draining: false };
    let emit = |ev: ConnEv| {
        let _ = events.send(ConnEvent { id, ev });
    };
    let mut tick = tokio::time::interval(Duration::from_millis(100));
    loop {
        tokio::select! {
            c = cmd_rx.recv() => match c {
                None | Some(ConnCmd::Close) => { let _ = tx.close().await; return; }
                Some(ConnCmd::Audio(pcm)) => {
                    let m = json!({ "realtimeInput": { "audio": { "data": B64.encode(&pcm), "mimeType": "audio/pcm;rate=16000" } } });
                    if let Err(e) = tx.send(ws::text(m.to_string())).await {
                        LOG.warn(format!("Gửi audio lỗi trên phiên #{}: {}", id, describe(&ws::map_error(e))));
                    }
                }
                Some(ConnCmd::EndAudio) => { let _ = tx.send(ws::text(r#"{"realtimeInput":{"audioStreamEnd":true}}"#)).await; }
                Some(ConnCmd::Drain) => {
                    st.draining = true;
                    let _ = tx.send(ws::text(r#"{"realtimeInput":{"audioStreamEnd":true}}"#)).await;
                }
            },
            inc = ws::next(&mut rx) => match inc {
                Incoming::Closed(code, reason) => { emit(ConnEv::Closed(close_err(code, &reason))); return; }
                Incoming::Text(t) => if let Some(v) = parse(t.as_bytes()) { handle(&mut st, &v, &emit) },
                Incoming::Binary(b) => if let Some(v) = parse(&b) { handle(&mut st, &v, &emit) },
            },
            _ = tick.tick() => {
                for (d, l) in st.stable.tick(perf_ms()) { emit(ConnEv::Final(d, l)); }
            }
        }
    }
}

static GAP_END: Lazy<Regex> = Lazy::new(|| Regex::new(r"[A-Za-z0-9.,!?;:À-ɏ]$").unwrap());
static GAP_START: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9À-ɏ]").unwrap());

fn handle(st: &mut ConnState, msg: &Value, emit: &impl Fn(ConnEv)) {
    let sc = &msg["serverContent"];
    let lang = |v: &Value| v["languageCode"].as_str().map(String::from);
    if let Some(t) = sc["interimInputTranscription"]["text"].as_str().filter(|t| !t.is_empty()) {
        if !st.draining {
            let l = lang(&sc["interimInputTranscription"]);
            emit(ConnEv::Partial(t.to_string(), l.clone()));
            for (d, l) in st.stable.interim(t, l.as_deref(), perf_ms()) {
                emit(ConnEv::Final(d, l));
            }
        }
    }
    let it = &sc["inputTranscription"];
    if let Some(text) = it["text"].as_str().filter(|t| !t.is_empty()) {
        let gap = if GAP_END.is_match(&st.final_so_far) && GAP_START.is_match(text) { " " } else { "" };
        st.final_so_far = if text.starts_with(&st.final_so_far) { text.to_string() } else { format!("{}{}{}", st.final_so_far, gap, text) };
        let l = lang(it);
        let fs = st.final_so_far.clone();
        for (d, l) in st.stable.final_text(&fs, l.as_deref()) {
            emit(ConnEv::Final(d, l));
        }
    }
    let turn_complete = sc["turnComplete"].as_bool().unwrap_or(false);
    if it["finished"].as_bool().unwrap_or(false) || turn_complete {
        st.final_so_far.clear();
        for (d, l) in st.stable.end_turn() {
            emit(ConnEv::Final(d, l));
        }
    }
    let o = &sc["outputTranscription"];
    if let Some(text) = o["text"].as_str().filter(|t| !t.is_empty()) {
        let mut delta = text.to_string();
        if !st.output_so_far.is_empty() && text.starts_with(&st.output_so_far) {
            delta = text[st.output_so_far.len()..].to_string();
        }
        st.output_so_far = if text.starts_with(&st.output_so_far) { text.to_string() } else { format!("{}{}", st.output_so_far, text) };
        if !delta.is_empty() {
            emit(ConnEv::Output(delta, lang(o)));
        }
    }
    if let Some(parts) = sc["modelTurn"]["parts"].as_array() {
        for p in parts {
            if let Some(d) = p["inlineData"]["data"].as_str().filter(|d| !d.is_empty()) {
                if let Ok(b) = B64.decode(d) {
                    emit(ConnEv::Audio(Bytes::from(b)));
                }
            }
        }
    }
    if o["finished"].as_bool().unwrap_or(false) || turn_complete {
        st.output_so_far.clear();
    }
    if turn_complete {
        emit(ConnEv::TurnComplete);
    }
    let u = &msg["usageMetadata"];
    let (pi, ro) = (u["promptTokenCount"].as_f64().unwrap_or(0.0), u["responseTokenCount"].as_f64().unwrap_or(0.0));
    if pi > 0.0 || ro > 0.0 {
        emit(ConnEv::Usage(pi, ro));
    }
    if let Some(g) = msg.get("goAway") {
        let left = g["timeLeft"].as_str().map(String::from).unwrap_or_else(|| "?".into());
        emit(ConnEv::GoAway(left));
    }
    let _ = st.id;
}

/// Thử key: mở phiên Live Translate, chờ setupComplete rồi đóng (không gửi audio → không tốn token).
pub async fn test_live_key(api_key: &str, model: &str, timeout_ms: u64) -> Result<u64, (Kind, String)> {
    let t0 = crate::util::now_ms();
    let p = Arc::new(GeminiLive { model: model.into(), config: voice_config("vi"), label: "TEST".into(), rotate_after_ms: 0, setup_timeout_ms: timeout_ms });
    let (ev_tx, _ev_rx) = mpsc::unbounded_channel();
    let key = KeyEntry { label: "test".into(), value: api_key.into() };
    let fut = async {
        let mut f = p.open(0, key, ev_tx);
        (&mut f).await
    };
    match tokio::time::timeout(Duration::from_millis(timeout_ms + 500), fut).await {
        Ok(Ok(h)) => {
            let _ = h.tx.send(ConnCmd::Close);
            Ok((crate::util::now_ms() - t0) as u64)
        }
        Ok(Err(e)) => {
            let e = if e.message.starts_with("Hết thời gian chờ setupComplete") { Failure::msg(format!("Hết thời gian chờ Google ({}s)", (timeout_ms as f64 / 1000.0).round())) } else { e };
            Err((classify_live_error(&e), describe(&e)))
        }
        Err(_) => {
            let e = Failure::msg(format!("Hết thời gian chờ Google ({}s)", (timeout_ms as f64 / 1000.0).round()));
            Err((classify_live_error(&e), describe(&e)))
        }
    }
}

/// Hỏi Google key có hợp lệ không bằng models.list (miễn phí). "ok" | "key" | "network".
pub async fn check_key_rest(client: &reqwest::Client, api_key: &str, timeout_ms: u64) -> &'static str {
    match client
        .get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1")
        .header("x-goog-api-key", api_key)
        .timeout(Duration::from_millis(timeout_ms))
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => "ok",
        Ok(r) if r.status().as_u16() >= 500 => "network",
        Ok(_) => "key",
        Err(_) => "network",
    }
}
