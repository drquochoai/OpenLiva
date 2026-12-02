// Model dịch chữ và xoay vòng hạn mức miễn phí (port src/shared/textModels.ts).

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextProvider {
    Google,
    Openai,
}

impl TextProvider {
    pub fn as_str(self) -> &'static str {
        match self {
            TextProvider::Google => "google",
            TextProvider::Openai => "openai",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct TextModelCfg {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<TextProvider>,
    pub rpd: f64,
    pub rpm: f64,
    pub tpm: f64,
    pub enabled: bool,
}

impl TextModelCfg {
    pub fn provider(&self) -> TextProvider {
        self.provider.unwrap_or(TextProvider::Google)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TextRotationOrder {
    KeyFirst,
    ModelFirst,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct TextRouting {
    pub models: Vec<TextModelCfg>,
    pub order: TextRotationOrder,
}

pub fn openai_default_text_model() -> TextModelCfg {
    TextModelCfg { id: "gpt-6-luna".into(), provider: Some(TextProvider::Openai), rpd: 1_000_000.0, rpm: 500.0, tpm: 2_000_000.0, enabled: true }
}

impl Default for TextRouting {
    fn default() -> Self {
        let g = |id: &str| TextModelCfg { id: id.into(), provider: Some(TextProvider::Google), rpd: 500.0, rpm: 15.0, tpm: 250_000.0, enabled: true };
        TextRouting { order: TextRotationOrder::KeyFirst, models: vec![g("gemini-3.5-flash-lite"), g("gemini-3.1-flash-lite"), openai_default_text_model()] }
    }
}

/// ≈ 3 ký tự/token (đếm theo UTF-16 như JS `.length`) + phần trả lời.
pub fn estimate_tokens(text: &str, max_out: usize) -> usize {
    text.encode_utf16().count().div_ceil(3) + max_out
}

pub fn is_gemma(model: &str) -> bool {
    model.to_ascii_lowercase().starts_with("gemma-")
}

pub fn migrate_text_routing(r: TextRouting) -> TextRouting {
    let legacy = r.models.iter().all(|m| m.provider.is_none());
    let mut models: Vec<TextModelCfg> = r
        .models
        .into_iter()
        .filter(|m| !is_gemma(&m.id))
        .map(|mut m| {
            m.provider = Some(m.provider());
            m
        })
        .collect();
    if models.is_empty() {
        return TextRouting::default();
    }
    if legacy && models.len() < 12 {
        models.push(openai_default_text_model());
    }
    TextRouting { models, order: r.order }
}
