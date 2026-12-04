// Nhà cung cấp dịch giọng nói và thứ tự dự phòng (port src/shared/providers.ts).

use serde::{Deserialize, Serialize};

use super::events::Mode;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
pub enum ProviderId {
    Google,
    Soniox,
    Openai,
}

pub const PROVIDER_IDS: [ProviderId; 3] = [ProviderId::Google, ProviderId::Soniox, ProviderId::Openai];

pub struct ProviderInfo {
    pub name: &'static str,
    pub key_url: &'static str,
    pub label_prefix: &'static str,
    pub env: &'static str,
}

impl ProviderId {
    pub fn as_str(self) -> &'static str {
        match self {
            ProviderId::Google => "google",
            ProviderId::Soniox => "soniox",
            ProviderId::Openai => "openai",
        }
    }
    pub fn parse(s: &str) -> Option<ProviderId> {
        match s {
            "google" => Some(ProviderId::Google),
            "soniox" => Some(ProviderId::Soniox),
            "openai" => Some(ProviderId::Openai),
            _ => None,
        }
    }
    pub fn info(self) -> ProviderInfo {
        match self {
            ProviderId::Google => ProviderInfo { name: "Google AI Studio", key_url: "https://aistudio.google.com/apikey", label_prefix: "key", env: "GEMINI" },
            ProviderId::Soniox => ProviderInfo { name: "Soniox", key_url: "https://console.soniox.com", label_prefix: "soniox", env: "SONIOX" },
            ProviderId::Openai => ProviderInfo { name: "OpenAI", key_url: "https://platform.openai.com/api-keys", label_prefix: "openai", env: "OPENAI" },
        }
    }
    pub fn name(self) -> &'static str {
        self.info().name
    }
    /// Kiểu model cho PHỤ ĐỀ: Soniox dịch thẳng ra chữ; Google/OpenAI là model giọng.
    pub fn is_voice_model(self) -> bool {
        !matches!(self, ProviderId::Soniox)
    }
}

impl std::fmt::Display for ProviderId {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Pipeline {
    Voice,
    Caption,
    Text,
}

pub fn pipeline_of(mode: Mode) -> Option<Pipeline> {
    match mode {
        Mode::Voice => Some(Pipeline::Voice),
        Mode::Caption => Some(Pipeline::Caption),
        Mode::Text => Some(Pipeline::Text),
        Mode::Mock => None,
    }
}

pub fn capable(p: ProviderId, pl: Pipeline) -> bool {
    match (p, pl) {
        (ProviderId::Google, _) => true,
        (ProviderId::Soniox, Pipeline::Voice) => false,
        (ProviderId::Soniox, _) => true,
        (ProviderId::Openai, Pipeline::Text) => false,
        (ProviderId::Openai, _) => true,
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderFallbackInfo {
    pub from: ProviderId,
    pub to: ProviderId,
    pub reason: String,
    pub at: i64,
    pub manual: bool,
    pub to_voice_model: bool,
    pub glossary_lost: bool,
}

pub fn glossary_support(p: ProviderId, pl: Pipeline) -> &'static str {
    if pl == Pipeline::Text {
        return "full";
    }
    if p == ProviderId::Soniox && pl == Pipeline::Caption {
        return "session";
    }
    "none"
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ChainItem {
    pub id: ProviderId,
    pub enabled: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct SonioxSettings {
    pub model: String,
}

/// Model Google Live Translate mặc định (thay thế trực tiếp bản 3.5, cùng cấu hình phiên).
pub const DEFAULT_GOOGLE_VOICE_MODEL: &str = "gemini-4-live-translate";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GoogleSettings {
    /// Model Live Translate cho GIỌNG và PHỤ ĐỀ dịch thẳng, vd "gemini-4-live-translate".
    pub voice_model: String,
}

impl Default for GoogleSettings {
    fn default() -> Self {
        GoogleSettings { voice_model: DEFAULT_GOOGLE_VOICE_MODEL.into() }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderSettings {
    pub subtitle_chain: Vec<ChainItem>,
    pub voice_chain: Vec<ChainItem>,
    pub auto_failover: bool,
    pub soniox: SonioxSettings,
    #[serde(default)]
    pub google: GoogleSettings,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chain_version: Option<u32>,
}

pub const CHAIN_VERSION: u32 = 2;

impl Default for ProviderSettings {
    fn default() -> Self {
        let c = |id| ChainItem { id, enabled: true };
        ProviderSettings {
            subtitle_chain: vec![c(ProviderId::Soniox), c(ProviderId::Google), c(ProviderId::Openai)],
            voice_chain: vec![c(ProviderId::Google), c(ProviderId::Openai)],
            auto_failover: true,
            soniox: SonioxSettings { model: "stt-rt-v6".into() },
            google: GoogleSettings::default(),
            chain_version: Some(CHAIN_VERSION),
        }
    }
}

/// Bỏ trùng, bỏ id lạ, thêm nhà cung cấp còn thiếu (tắt) ở cuối. `chain` là JSON thô.
pub fn normalize_chain(chain: &[serde_json::Value], voice: bool) -> Vec<ChainItem> {
    let mut out: Vec<ChainItem> = Vec::new();
    for c in chain {
        let Some(id) = c.get("id").and_then(|v| v.as_str()).and_then(ProviderId::parse) else { continue };
        if out.iter().any(|x| x.id == id) {
            continue;
        }
        out.push(ChainItem { id, enabled: super::json::truthy(c.get("enabled")) });
    }
    for p in PROVIDER_IDS {
        let can = if voice { capable(p, Pipeline::Voice) } else { capable(p, Pipeline::Caption) || capable(p, Pipeline::Text) };
        if can && !out.iter().any(|x| x.id == p) {
            out.push(ChainItem { id: p, enabled: false });
        }
    }
    out
}

pub fn provider_order(settings: &ProviderSettings, mode: Mode, has_keys: impl Fn(ProviderId) -> bool) -> Vec<ProviderId> {
    let Some(pl) = pipeline_of(mode) else { return vec![] };
    let chain = if pl == Pipeline::Voice { &settings.voice_chain } else { &settings.subtitle_chain };
    chain.iter().filter(|c| c.enabled && capable(c.id, pl) && has_keys(c.id)).map(|c| c.id).collect()
}
