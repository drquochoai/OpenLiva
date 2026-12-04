// Cấu hình bền vững (data/settings.json). KHÔNG chứa API key.

use std::path::PathBuf;

use once_cell::sync::Lazy;
use serde_json::{json, Map, Value};

use super::logger::Logger;
use super::schema::*;
use crate::shared::events::{Mode, TranslationSettings};
use crate::shared::glossary::{migrate_legacy_glossary, Glossary, MAX_ASR_HINTS, MAX_TERMS};
use crate::shared::hotkeys::{default_hotkeys, HOTKEY_ACTIONS};
use crate::shared::languages::{is_supported_language, MAX_TARGETS};
use crate::shared::presets::{default_style, migrate_style};
use crate::shared::providers::{normalize_chain, ProviderId, ProviderSettings, CHAIN_VERSION};
use crate::shared::text_models::{migrate_text_routing, TextRouting};

const LOG: Logger = Logger::new("store");

pub const MAX_CUSTOM_PRESETS: usize = 40;
pub const DEFAULT_BUDGET_USD: f64 = 50.0;

pub fn default_flow() -> Value {
    json!({ "autoStartOnShare": true, "autoStopOnShareEnd": true, "autoShowOverlay": true })
}
pub fn default_sync() -> Value {
    json!({ "captionDelayMs": 700, "voiceBuffer": "low", "resyncLagS": 10 })
}
pub fn default_recording() -> Value {
    json!({ "enabled": true, "sourceAudio": true, "voiceAudio": true })
}
pub fn default_audience() -> Value {
    json!({
        "address": null, "page": "listen", "lang": null, "title": "", "wifiSsid": "", "wifiPassword": "",
        "wifiSecurity": "WPA", "overlay": false, "overlayPosition": "tr", "overlaySizePct": 22,
        "overlayLabel": "Quét để nghe dịch", "codec": "ulaw16"
    })
}
pub fn default_translation() -> TranslationSettings {
    TranslationSettings { mode: Mode::Voice, targets: vec!["vi".into()], source_lang: "auto".into(), silence_gate: true, budget_usd: DEFAULT_BUDGET_USD }
}

pub static SYNC_SCHEMA: Lazy<S> = Lazy::new(|| S::Obj(vec![("captionDelayMs", int(0.0, 4000.0)), ("voiceBuffer", S::Enum(&["low", "balanced", "stable"])), ("resyncLagS", num(0.0, 30.0))]));

pub static AUDIENCE_SCHEMA: Lazy<S> = Lazy::new(|| {
    S::Obj(vec![
        ("address", nullable(string(64))),
        ("page", S::Enum(&["listen", "watch"])),
        ("lang", nullable(string(16))),
        ("title", string(120)),
        ("wifiSsid", string(64)),
        ("wifiPassword", string(128)),
        ("wifiSecurity", S::Enum(&["WPA", "WEP", "nopass"])),
        ("overlay", S::Bool),
        ("overlayPosition", S::Enum(&["tl", "tr", "bl", "br"])),
        ("overlaySizePct", int(8.0, 45.0)),
        ("overlayLabel", string(60)),
        ("codec", S::Enum(&["ulaw16", "adpcm16"])),
    ])
});

pub static RECORDING_SCHEMA: Lazy<S> = Lazy::new(|| S::Obj(vec![("enabled", S::Bool), ("sourceAudio", S::Bool), ("voiceAudio", S::Bool)]));
pub static FLOW_SCHEMA: Lazy<S> = Lazy::new(|| S::Obj(vec![("autoStartOnShare", S::Bool), ("autoStopOnShareEnd", S::Bool), ("autoShowOverlay", S::Bool)]));
pub static HOTKEYS_SCHEMA: Lazy<S> = Lazy::new(|| S::Obj(HOTKEY_ACTIONS.iter().map(|a| (a.0, string(60))).collect()));

pub static GLOSSARY_SCHEMA: Lazy<S> = Lazy::new(|| {
    S::Obj(vec![
        ("asr", arr(tstr(1, 200), 0, MAX_ASR_HINTS * 5)),
        ("terms", arr(S::Obj(vec![("src", tstr(1, 300)), ("tgt", tstr(1, 300)), ("lang", string(16))]), 0, MAX_TERMS)),
        ("asrFromTerms", S::Bool),
    ])
});

pub static TEXT_ROUTING_SCHEMA: Lazy<S> = Lazy::new(|| {
    S::Obj(vec![
        ("order", S::Enum(&["key-first", "model-first"])),
        (
            "models",
            arr(
                S::Obj(vec![
                    ("id", tstr_re(1, 80, r"^[a-zA-Z0-9._-]+$")),
                    ("provider", opt(S::Enum(&["google", "openai"]))),
                    ("rpd", int(1.0, 10_000_000.0)),
                    ("rpm", int(1.0, 100_000.0)),
                    ("tpm", def(int(1000.0, 100_000_000.0), json!(16000))),
                    ("enabled", S::Bool),
                ]),
                1,
                12,
            ),
        ),
    ])
});

fn chain_schema() -> S {
    arr(S::Obj(vec![("id", S::Enum(&["google", "soniox", "openai"])), ("enabled", S::Bool)]), 0, 8)
}

pub static PROVIDER_SETTINGS_SCHEMA: Lazy<S> = Lazy::new(|| {
    S::Obj(vec![
        ("subtitleChain", chain_schema()),
        ("voiceChain", chain_schema()),
        ("autoFailover", S::Bool),
        ("soniox", S::Obj(vec![("model", tstr_re(1, 60, r"^[a-zA-Z0-9._-]+$"))])),
        ("google", opt(S::Obj(vec![("voiceModel", tstr_re(1, 80, r"^[a-zA-Z0-9._-]+$"))]))),
        ("chainVersion", opt(int(0.0, 100.0))),
    ])
});

static STYLE_SCHEMA: Lazy<S> = Lazy::new(|| {
    let sides = |m: f64| S::Obj(vec![("top", num(0.0, m)), ("right", num(0.0, m)), ("bottom", num(0.0, m)), ("left", num(0.0, m))]);
    S::Obj(vec![
        ("version", S::Lits(&[2.0])),
        ("presetId", string(64)),
        ("fontFamily", string(200)),
        ("fontSizePx", num(12.0, 200.0)),
        ("fontWeight", S::Lits(&[400.0, 500.0, 600.0, 700.0, 800.0])),
        ("italic", S::Bool),
        ("textColor", hex()),
        ("lineHeight", num(0.9, 2.5)),
        ("letterSpacingPx", num(-4.0, 20.0)),
        ("wordSpacingPx", num(-10.0, 40.0)),
        ("maxLines", S::Lits(&[1.0, 2.0, 3.0, 4.0])),
        ("textAlign", S::Enum(&["left", "center", "right"])),
        ("outlineWidthPx", num(0.0, 12.0)),
        ("outlineColor", hex()),
        ("textShadow", S::Bool),
        ("highlightNew", S::Bool),
        ("highlightColor", hex()),
        ("highlightMs", num(300.0, 6000.0)),
        ("olderOpacity", num(0.2, 1.0)),
        ("captionFlow", S::Enum(&["continuous", "sentence"])),
        ("smoothScroll", S::Bool),
        ("backgroundColor", hex()),
        ("backgroundOpacity", num(0.0, 1.0)),
        ("borderRadiusPx", num(0.0, 120.0)),
        ("padding", sides(240.0)),
        ("margin", sides(1000.0)),
        ("vAlign", S::Enum(&["top", "middle", "bottom"])),
        ("pageBackground", S::Enum(&["transparent", "black", "chroma-green"])),
    ])
});

/// Kiểm tra style (sau khi chuyển dạng cũ). Hộp phải còn ≥ 200 px chiều rộng.
pub fn validate_style(input: &Value) -> Result<Value, String> {
    let s = parse(&STYLE_SCHEMA, &migrate_style(input))?;
    let l = s["margin"]["left"].as_f64().unwrap_or(0.0);
    let r = s["margin"]["right"].as_f64().unwrap_or(0.0);
    if l + r > 1920.0 - 200.0 {
        return Err("Lề trái + phải quá lớn".into());
    }
    Ok(s)
}

pub fn sanitize_style(input: &Value, fallback: &Value) -> Value {
    match validate_style(input) {
        Ok(s) => s,
        Err(e) => {
            LOG.warn(format!("Bỏ qua style không hợp lệ: {e}"));
            fallback.clone()
        }
    }
}

/// Kiểm tra cấu hình dịch (dữ liệu lưu và lệnh từ Admin). Bỏ trùng ngôn ngữ đích.
pub fn parse_translation(v: &Value) -> Result<TranslationSettings, String> {
    let o = v.as_object().ok_or("Expected object")?;
    let mode = o.get("mode").and_then(|m| m.as_str()).and_then(Mode::parse).ok_or("mode: Invalid enum value")?;
    let targets_raw = o.get("targets").and_then(|t| t.as_array()).ok_or("targets: Expected array")?;
    let mut targets: Vec<String> = Vec::new();
    for t in targets_raw {
        let s = t.as_str().ok_or("targets: Expected string")?;
        if !is_supported_language(s) {
            return Err("Ngôn ngữ không được hỗ trợ".into());
        }
        targets.push(s.to_string());
    }
    if targets.is_empty() {
        return Err("targets: Array must contain at least 1 element(s)".into());
    }
    if targets.len() > MAX_TARGETS {
        return Err(format!("targets: Array must contain at most {MAX_TARGETS} element(s)"));
    }
    let mut uniq: Vec<String> = Vec::new();
    for t in targets {
        if !uniq.contains(&t) {
            uniq.push(t);
        }
    }
    let source_lang = o.get("sourceLang").and_then(|s| s.as_str()).ok_or("sourceLang: Required")?;
    if source_lang != "auto" && !is_supported_language(source_lang) {
        return Err("sourceLang: Invalid input".into());
    }
    let silence_gate = o.get("silenceGate").and_then(|b| b.as_bool()).ok_or("silenceGate: Expected boolean")?;
    let budget_usd = match o.get("budgetUsd") {
        None => DEFAULT_BUDGET_USD,
        Some(b) => {
            let x = b.as_f64().ok_or("budgetUsd: Expected number")?;
            if !(0.0..=100_000.0).contains(&x) {
                return Err("budgetUsd: out of range".into());
            }
            x
        }
    };
    Ok(TranslationSettings { mode, targets: uniq, source_lang: source_lang.into(), silence_gate, budget_usd })
}

/// Cấu hình nhà cung cấp đã lưu → bản đầy đủ.
pub fn migrate_providers(raw: &Value) -> ProviderSettings {
    let d = ProviderSettings::default();
    let p = parse_partial(&PROVIDER_SETTINGS_SCHEMA, raw).unwrap_or_default();
    let d_json = serde_json::to_value(&d).unwrap();
    let chain = |k: &str| -> Vec<Value> { p.get(k).or(d_json.get(k)).and_then(|v| v.as_array()).cloned().unwrap_or_default() };
    let with_openai = |mut c: Vec<Value>| {
        if !c.iter().any(|x| x["id"] == "openai") {
            c.push(json!({ "id": "openai", "enabled": true }));
        }
        c
    };
    let mut subtitle = normalize_chain(&with_openai(chain("subtitleChain")), false);
    let cv = p.get("chainVersion").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    if cv < CHAIN_VERSION {
        let pos = |id: ProviderId| subtitle.iter().position(|c| c.id == id).map(|i| i as i64).unwrap_or(-1);
        if pos(ProviderId::Google) < pos(ProviderId::Soniox) {
            let rank = |id: ProviderId| d.subtitle_chain.iter().position(|c| c.id == id).map(|i| i as i64).unwrap_or(-1);
            subtitle.sort_by_key(|c| rank(c.id));
        }
    }
    let voice = normalize_chain(&with_openai(chain("voiceChain")), true);
    let soniox_model = p.get("soniox").and_then(|s| s.get("model")).and_then(|m| m.as_str()).map(String::from).unwrap_or(d.soniox.model.clone());
    let google_voice = p.get("google").and_then(|s| s.get("voiceModel")).and_then(|m| m.as_str()).map(String::from).unwrap_or(d.google.voice_model.clone());
    ProviderSettings {
        subtitle_chain: subtitle,
        voice_chain: voice,
        auto_failover: p.get("autoFailover").and_then(|v| v.as_bool()).unwrap_or(d.auto_failover),
        soniox: crate::shared::providers::SonioxSettings { model: soniox_model },
        google: crate::shared::providers::GoogleSettings { voice_model: google_voice },
        chain_version: Some(CHAIN_VERSION),
    }
}

pub fn new_token() -> String {
    crate::util::random_b64url(24)
}

#[derive(Clone, Debug)]
pub struct Settings {
    pub viewer_token: String,
    pub style: Value,
    pub translation: TranslationSettings,
    pub glossary: Glossary,
    pub text_routing: TextRouting,
    /// [{id, name, style, createdAt}]
    pub custom_presets: Vec<Value>,
    pub lan_enabled: Option<bool>,
    pub recording: Value,
    pub flow: Value,
    pub hotkeys: Value,
    pub sync: Value,
    pub audience: Value,
    pub providers: ProviderSettings,
}

impl Settings {
    fn fallback() -> Self {
        Settings {
            viewer_token: new_token(),
            style: default_style(),
            translation: default_translation(),
            glossary: Glossary::default(),
            text_routing: TextRouting::default(),
            custom_presets: vec![],
            lan_enabled: None,
            recording: default_recording(),
            flow: default_flow(),
            hotkeys: Value::Object(default_hotkeys()),
            sync: default_sync(),
            audience: default_audience(),
            providers: migrate_providers(&Value::Null),
        }
    }
    pub fn caption_delay_ms(&self) -> f64 {
        self.sync["captionDelayMs"].as_f64().unwrap_or(700.0)
    }
    pub fn resync_lag_s(&self) -> f64 {
        self.sync["resyncLagS"].as_f64().unwrap_or(10.0)
    }
    pub fn voice_buffer(&self) -> String {
        self.sync["voiceBuffer"].as_str().unwrap_or("low").to_string()
    }
    pub fn audience_codec(&self) -> String {
        self.audience["codec"].as_str().unwrap_or("ulaw16").to_string()
    }
    pub fn flow_bool(&self, k: &str) -> bool {
        self.flow[k].as_bool().unwrap_or(true)
    }
    pub fn recording_bool(&self, k: &str) -> bool {
        self.recording[k].as_bool().unwrap_or(true)
    }
}

pub struct SettingsStore {
    file: PathBuf,
    data: Settings,
}

impl SettingsStore {
    pub fn new(data_dir: &std::path::Path) -> Self {
        let _ = std::fs::create_dir_all(data_dir);
        let file = data_dir.join("settings.json");
        let mut s = SettingsStore { data: Settings::fallback(), file };
        s.data = s.load();
        s.save();
        s
    }

    pub fn get(&self) -> &Settings {
        &self.data
    }

    /// Sửa cấu hình rồi lưu ngay.
    pub fn update(&mut self, f: impl FnOnce(&mut Settings)) -> &Settings {
        f(&mut self.data);
        self.save();
        &self.data
    }

    fn load(&self) -> Settings {
        let fallback = Settings::fallback();
        if !self.file.exists() {
            return fallback;
        }
        let keep_corrupt = |why: &str| {
            let bak = PathBuf::from(format!("{}.corrupt-{}", self.file.display(), crate::util::now_ms()));
            let _ = std::fs::copy(&self.file, &bak);
            LOG.error(format!("settings.json hỏng ({why}) → dùng cấu hình mặc định, VIEWER TOKEN MỚI (link Overlay/Xem cũ hết hiệu lực). Bản cũ: {}", bak.display()));
            Settings::fallback()
        };
        let text = match std::fs::read_to_string(&self.file) {
            Ok(t) => t,
            Err(e) => return keep_corrupt(&e.to_string()),
        };
        let d: Value = match serde_json::from_str(text.trim_start_matches('\u{feff}')) {
            Ok(v) => v,
            Err(e) => return keep_corrupt(&e.to_string()),
        };
        let Some(o) = d.as_object() else { return keep_corrupt("sai cấu trúc") };
        let viewer_token = match o.get("viewerToken").and_then(|v| v.as_str()) {
            Some(t) if t.encode_utf16().count() >= 16 => t.to_string(),
            _ => return keep_corrupt("viewerToken: String must contain at least 16 character(s)"),
        };
        if !o.get("style").map(|s| s.is_object()).unwrap_or(false) {
            return keep_corrupt("style: Invalid input");
        }
        let legacy_glossary: Vec<String> = match o.get("glossary") {
            None => vec![],
            Some(Value::Array(a)) if a.iter().all(|x| x.is_string()) => a.iter().map(|x| x.as_str().unwrap().to_string()).collect(),
            Some(_) => return keep_corrupt("glossary: Expected array"),
        };
        let translation = match o.get("translation").map(parse_translation) {
            Some(Ok(t)) => t,
            _ => match o.get("direction").and_then(|v| v.as_str()) {
                Some("en-vi") => TranslationSettings { targets: vec!["vi".into()], ..default_translation() },
                Some("vi-en") => TranslationSettings { targets: vec!["en".into()], ..default_translation() },
                _ => default_translation(),
            },
        };
        let glossary = o
            .get("glossaryV2")
            .and_then(|g| parse(&GLOSSARY_SCHEMA, g).ok())
            .and_then(|g| serde_json::from_value::<Glossary>(g).ok())
            .unwrap_or_else(|| migrate_legacy_glossary(&legacy_glossary));
        let text_routing = migrate_text_routing(o.get("textRouting").and_then(|t| parse(&TEXT_ROUTING_SCHEMA, t).ok()).and_then(|t| serde_json::from_value(t).ok()).unwrap_or_default());
        let custom_presets = o
            .get("customPresets")
            .and_then(|v| v.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|p| {
                        let id = p.get("id")?.as_str()?;
                        let name = p.get("name")?.as_str()?;
                        let mut style = migrate_style(p.get("style").unwrap_or(&Value::Null));
                        style["presetId"] = json!(id);
                        let created = p.get("createdAt").and_then(|c| c.as_str()).map(String::from).unwrap_or_else(|| crate::util::iso(0));
                        Some(json!({ "id": id, "name": crate::util::trunc(name, 60), "style": style, "createdAt": created }))
                    })
                    .collect()
            })
            .unwrap_or_default();
        let null = Value::Null;
        let g = |k: &str| o.get(k).unwrap_or(&null);
        Settings {
            viewer_token,
            style: migrate_style(&o["style"]),
            translation,
            glossary,
            text_routing,
            custom_presets,
            lan_enabled: o.get("lanEnabled").and_then(|v| v.as_bool()),
            recording: with_defaults(&default_recording(), &RECORDING_SCHEMA, g("recording")),
            flow: with_defaults(&default_flow(), &FLOW_SCHEMA, g("flow")),
            hotkeys: with_defaults(&Value::Object(default_hotkeys()), &HOTKEYS_SCHEMA, g("hotkeys")),
            sync: with_defaults(&default_sync(), &SYNC_SCHEMA, g("sync")),
            audience: with_defaults(&default_audience(), &AUDIENCE_SCHEMA, g("audience")),
            providers: migrate_providers(g("providers")),
        }
    }

    pub fn to_json(&self) -> Value {
        let d = &self.data;
        let mut m = Map::new();
        m.insert("viewerToken".into(), json!(d.viewer_token));
        m.insert("style".into(), d.style.clone());
        m.insert("translation".into(), serde_json::to_value(&d.translation).unwrap());
        m.insert("textRouting".into(), serde_json::to_value(&d.text_routing).unwrap());
        m.insert("customPresets".into(), Value::Array(d.custom_presets.clone()));
        if let Some(l) = d.lan_enabled {
            m.insert("lanEnabled".into(), json!(l));
        }
        m.insert("recording".into(), d.recording.clone());
        m.insert("flow".into(), d.flow.clone());
        m.insert("hotkeys".into(), d.hotkeys.clone());
        m.insert("sync".into(), d.sync.clone());
        m.insert("audience".into(), d.audience.clone());
        m.insert("providers".into(), serde_json::to_value(&d.providers).unwrap());
        m.insert("glossary".into(), json!([]));
        m.insert("glossaryV2".into(), serde_json::to_value(&d.glossary).unwrap());
        Value::Object(m)
    }

    fn save(&self) {
        let json = serde_json::to_string_pretty(&self.to_json()).unwrap_or_default();
        if let Err(e) = crate::util::write_atomic(&self.file, json.as_bytes()) {
            LOG.error(format!("Không lưu được settings.json: {e}. Thay đổi chỉ còn trong bộ nhớ tới khi tắt server."));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn google_voice_model_defaults_to_gemini_4_and_keeps_choice() {
        // Cài đặt cũ chưa có mục google → mặc định Gemini 4.
        let old = json!({ "soniox": { "model": "stt-rt-v6" } });
        assert_eq!(migrate_providers(&old).google.voice_model, "gemini-4-live-translate");
        // Operator chọn lại bản 3.5 → giữ nguyên, lưu/đọc lại vẫn đúng.
        let chosen = json!({ "soniox": { "model": "stt-rt-v6" }, "google": { "voiceModel": "gemini-3.5-live-translate-preview" } });
        let p = migrate_providers(&chosen);
        assert_eq!(p.google.voice_model, "gemini-3.5-live-translate-preview");
        let round = serde_json::to_value(&p).unwrap();
        assert_eq!(round["google"]["voiceModel"], "gemini-3.5-live-translate-preview");
        assert_eq!(migrate_providers(&round).google.voice_model, "gemini-3.5-live-translate-preview");
        // Tên model lạ (ký tự không hợp lệ) bị loại ở schema.
        assert!(parse(&PROVIDER_SETTINGS_SCHEMA, &json!({ "subtitleChain": [], "voiceChain": [], "autoFailover": true, "soniox": { "model": "x" }, "google": { "voiceModel": "bad model!" } })).is_err());
    }
}
