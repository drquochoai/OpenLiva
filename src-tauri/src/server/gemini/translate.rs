// Dịch chữ từng câu: ô Google (generateContent REST) hoặc ô OpenAI (Chat
// Completions) — QuotaRouter chọn ô. Có timeout; không bao giờ "bịa" phụ đề khi lỗi.

use std::sync::Arc;
use std::time::Duration;

use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Value};

use crate::server::errors::{Failure, Res};
use crate::server::openai::chat::OpenAIChat;
use crate::server::quota_router::{QuotaRouter, RunOptions};
use crate::shared::glossary::GlossaryTerm;
use crate::shared::languages::language_name_en;
use crate::shared::text_models::{estimate_tokens, is_gemma, TextProvider};
use crate::util::perf_ms;

pub struct TranslateRequest {
    pub text: String,
    pub source: Option<String>,
    pub target: String,
    pub context: Vec<String>,
    pub glossary: Vec<GlossaryTerm>,
}

#[derive(Clone, Debug)]
pub struct TranslateResult {
    pub text: String,
    pub provider: TextProvider,
    pub key_label: String,
    pub model: String,
    pub input_tokens: f64,
    pub output_tokens: f64,
    pub latency_ms: f64,
}

pub fn build_system_instruction(source: Option<&str>, target: &str, glossary: &[GlossaryTerm]) -> String {
    let src = source.map(language_name_en).unwrap_or_else(|| "the speaker's language".into());
    let tgt = if target == "vi" { "Vietnamese (full diacritics)".to_string() } else { language_name_en(target) };
    let mut lines = vec![
        format!("Live conference subtitle interpreter. Translate the CURRENT segment from {src} into {tgt}."),
        "Output only the translation. Input is speech recognition and may have errors: render the intended meaning concisely.".to_string(),
        "Translate every ordinary word. Keep only numbers, units, drug/gene names, abbreviations and proper nouns as in the source. Never add content.".to_string(),
    ];
    if !glossary.is_empty() {
        lines.push("Mandatory glossary — when a source term appears, use EXACTLY this translation:".into());
        for g in glossary {
            lines.push(format!("{} => {}", g.src, g.tgt));
        }
    }
    lines.join("\n")
}

pub fn build_user_prompt(req: &TranslateRequest) -> String {
    let ctx: Vec<&String> = req.context.iter().filter(|c| !c.is_empty()).collect();
    let ctx = &ctx[ctx.len().saturating_sub(2)..];
    let head = if ctx.is_empty() { String::new() } else { format!("Context (do not translate):\n{}\n", ctx.iter().map(|s| s.as_str()).collect::<Vec<_>>().join("\n")) };
    format!("{head}\nCURRENT:\n{}", req.text)
}

pub fn clean_output(text: &str) -> String {
    static THINK: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?is)<think(?:ing)?>.*?</think(?:ing)?>").unwrap());
    static LABEL: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^\s*(?:translation|bản dịch|current)\s*:\s*").unwrap());
    let t = THINK.replace_all(text, "");
    LABEL.replace(&t, "").trim().to_string()
}

pub struct Translator {
    router: Arc<QuotaRouter>,
    client: reqwest::Client,
    openai: Arc<OpenAIChat>,
    timeout_ms: u64,
    hedge_ms: u64,
    deadline_ms: u64,
}

struct Raw {
    text: String,
    input_tokens: f64,
    output_tokens: f64,
    latency_ms: f64,
}

impl Translator {
    pub fn new(router: Arc<QuotaRouter>, client: reqwest::Client, openai: Arc<OpenAIChat>) -> Self {
        Translator { router, client, openai, timeout_ms: 6000, hedge_ms: 2500, deadline_ms: 15_000 }
    }

    pub async fn translate(&self, req: &TranslateRequest) -> Res<TranslateResult> {
        let system = build_system_instruction(req.source.as_deref(), &req.target, &req.glossary);
        let user = build_user_prompt(req);
        let est = estimate_tokens(&format!("{system}{user}"), 160) as f64;
        let (client, openai, timeout) = (self.client.clone(), self.openai.clone(), self.timeout_ms);
        let (r, model, key_label, provider) = self
            .router
            .run(
                move |key, model, provider| {
                    let (client, openai, system, user) = (client.clone(), openai.clone(), system.clone(), user.clone());
                    Box::pin(async move {
                        let started = perf_ms();
                        if provider == TextProvider::Openai {
                            let r = openai.complete(&key.value, &model, &system, &user, 512, timeout).await?;
                            let text = clean_output(&r.text);
                            if text.is_empty() {
                                return Err(Failure::msg("Model trả về bản dịch rỗng"));
                            }
                            return Ok(Raw { text, input_tokens: r.input_tokens, output_tokens: r.output_tokens, latency_ms: (perf_ms() - started).round() });
                        }
                        let gemma = is_gemma(&model);
                        let mut body = json!({
                            "contents": [{ "role": "user", "parts": [{ "text": if gemma { format!("{system}\n\n{user}") } else { user.clone() } }] }],
                            "generationConfig": { "temperature": 0.2, "maxOutputTokens": 512 },
                        });
                        if gemma {
                            body["generationConfig"]["thinkingConfig"] = json!({ "thinkingLevel": "MINIMAL" });
                        } else {
                            body["systemInstruction"] = json!({ "role": "user", "parts": [{ "text": system }] });
                        }
                        let url = format!("https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent", model);
                        let res = client.post(url).header("x-goog-api-key", &key.value).json(&body).timeout(Duration::from_millis(timeout)).send().await?;
                        let status = res.status();
                        if !status.is_success() {
                            let txt = res.text().await.unwrap_or_default();
                            return Err(Failure::new("ApiError", if txt.is_empty() { format!("got status: {}", status) } else { txt }).with_status(status.as_u16()));
                        }
                        let j: Value = res.json().await?;
                        let mut out = String::new();
                        if let Some(parts) = j["candidates"][0]["content"]["parts"].as_array() {
                            for p in parts {
                                if p["thought"].as_bool() == Some(true) {
                                    continue;
                                }
                                if let Some(t) = p["text"].as_str() {
                                    out.push_str(t);
                                }
                            }
                        }
                        let text = clean_output(&out);
                        if text.is_empty() {
                            return Err(Failure::msg("Model trả về bản dịch rỗng"));
                        }
                        Ok(Raw {
                            text,
                            input_tokens: j["usageMetadata"]["promptTokenCount"].as_f64().unwrap_or(0.0),
                            output_tokens: j["usageMetadata"]["candidatesTokenCount"].as_f64().unwrap_or(0.0),
                            latency_ms: (perf_ms() - started).round(),
                        })
                    })
                },
                |r: &Raw| r.input_tokens + r.output_tokens,
                RunOptions { est_tokens: est, max_attempts: 8, hedge_ms: self.hedge_ms, deadline_ms: self.deadline_ms },
            )
            .await?;
        Ok(TranslateResult { text: r.text, provider, key_label, model, input_tokens: r.input_tokens, output_tokens: r.output_tokens, latency_ms: r.latency_ms })
    }
}
