// OpenAI Chat Completions: dịch chữ bằng model nhỏ + thử key.
// Gửi reasoning_effort "none"; model không nhận → gửi lại không có nó và nhớ cho các câu sau.

use std::collections::HashSet;
use std::time::Duration;

use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde_json::{json, Value};

use crate::server::errors::{Failure, Res};

pub struct ChatResult {
    pub text: String,
    pub input_tokens: f64,
    pub output_tokens: f64,
}

fn openai_error(status: u16, code: &str, msg: &str) -> Failure {
    let mut f = Failure::new("OpenAIError", format!("OpenAI {status}{}: {msg}", if code.is_empty() { String::new() } else { format!(" {code}") }));
    f.status = Some(status);
    if !code.is_empty() {
        f.code = Some(code.into());
    }
    f
}

async fn read_error(res: reqwest::Response) -> Failure {
    let status = res.status();
    let mut code = String::new();
    let mut msg = status.canonical_reason().unwrap_or("lỗi").to_string();
    if let Ok(j) = res.json::<Value>().await {
        let e = &j["error"];
        if e.is_object() {
            code = e["code"].as_str().or(e["type"].as_str()).unwrap_or("").to_string();
            if let Some(m) = e["message"].as_str() {
                msg = m.to_string();
            }
            if let Some(p) = e["param"].as_str() {
                if !msg.contains(p) {
                    msg += &format!(" (param: {p})");
                }
            }
        }
    }
    openai_error(status.as_u16(), &code, &msg)
}

pub struct OpenAIChat {
    base: String,
    client: reqwest::Client,
    no_effort: Mutex<HashSet<String>>,
}

impl OpenAIChat {
    pub fn new(base: &str, client: reqwest::Client) -> Self {
        OpenAIChat { base: base.trim_end_matches('/').to_string(), client, no_effort: Mutex::new(HashSet::new()) }
    }

    pub async fn complete(&self, api_key: &str, model: &str, system: &str, user: &str, max_tokens: u32, timeout_ms: u64) -> Res<ChatResult> {
        static EFFORT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)reasoning[_.]effort|reasoning").unwrap());
        let with = !self.no_effort.lock().contains(model);
        match self.send(api_key, model, system, user, max_tokens, timeout_ms, with).await {
            Err(e) if with && e.status == Some(400) && e.name == "OpenAIError" && EFFORT.is_match(&e.message) => {
                self.no_effort.lock().insert(model.to_string());
                self.send(api_key, model, system, user, max_tokens, timeout_ms, false).await
            }
            r => r,
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn send(&self, api_key: &str, model: &str, system: &str, user: &str, max_tokens: u32, timeout_ms: u64, effort: bool) -> Res<ChatResult> {
        let mut body = json!({
            "model": model,
            "messages": [{ "role": "system", "content": system }, { "role": "user", "content": user }],
            "max_completion_tokens": max_tokens,
        });
        if effort {
            body["reasoning_effort"] = json!("none");
        }
        let res = self.client.post(format!("{}/chat/completions", self.base)).bearer_auth(api_key).json(&body).timeout(Duration::from_millis(timeout_ms)).send().await?;
        if !res.status().is_success() {
            return Err(read_error(res).await);
        }
        let j: Value = res.json().await?;
        Ok(ChatResult {
            text: j["choices"][0]["message"]["content"].as_str().unwrap_or("").to_string(),
            input_tokens: j["usage"]["prompt_tokens"].as_f64().unwrap_or(0.0),
            output_tokens: j["usage"]["completion_tokens"].as_f64().unwrap_or(0.0),
        })
    }
}

/// Thử key: liệt kê model (miễn phí). Ok(ms, models) | Err(kind, message).
pub async fn check_openai_key(client: &reqwest::Client, api_key: &str, base: &str, timeout_ms: u64) -> Result<(u64, Vec<String>), (&'static str, String)> {
    static INTERESTING: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)luna|nano|mini|transcribe|realtime-translate|whisper").unwrap());
    let t0 = crate::util::now_ms();
    let res = match client.get(format!("{}/models", base.trim_end_matches('/'))).bearer_auth(api_key).timeout(Duration::from_millis(timeout_ms)).send().await {
        Ok(r) => r,
        Err(e) => return Err(("network", Failure::from(e).message)),
    };
    let status = res.status().as_u16();
    if !res.status().is_success() {
        let e = read_error(res).await;
        let kind = match status {
            401 | 403 => "key",
            429 => "quota",
            _ => "other",
        };
        return Err((kind, e.message));
    }
    let j: Value = res.json().await.unwrap_or(Value::Null);
    let mut ids: Vec<String> = j["data"].as_array().map(|a| a.iter().filter_map(|m| m["id"].as_str().map(String::from)).filter(|id| INTERESTING.is_match(id)).collect()).unwrap_or_default();
    ids.sort();
    ids.truncate(20);
    Ok(((crate::util::now_ms() - t0) as u64, ids))
}
