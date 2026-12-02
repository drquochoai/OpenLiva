// Ngôn ngữ (port src/shared/languages.ts — danh sách lấy từ shared.json).

use std::collections::HashMap;

use once_cell::sync::Lazy;
use serde_json::Value;

pub const MAX_TARGETS: usize = 4;

pub struct LanguageInfo {
    pub code: String,
    pub vi: String,
    pub en: String,
}

pub static LANGUAGES: Lazy<Vec<LanguageInfo>> = Lazy::new(|| {
    super::data::get("languages")
        .as_array()
        .map(|a| {
            a.iter()
                .map(|l| LanguageInfo {
                    code: l["code"].as_str().unwrap_or_default().to_string(),
                    vi: l["vi"].as_str().unwrap_or_default().to_string(),
                    en: l["en"].as_str().unwrap_or_default().to_string(),
                })
                .collect()
        })
        .unwrap_or_default()
});

static BY_CODE: Lazy<HashMap<String, usize>> = Lazy::new(|| LANGUAGES.iter().enumerate().map(|(i, l)| (l.code.to_lowercase(), i)).collect());

pub fn languages_json() -> &'static Value {
    super::data::get("languages")
}

pub fn is_supported_language(code: &str) -> bool {
    BY_CODE.contains_key(&code.to_lowercase())
}

pub fn language_info(code: &str) -> Option<&'static LanguageInfo> {
    if code.is_empty() {
        return None;
    }
    BY_CODE.get(&code.to_lowercase()).or_else(|| BY_CODE.get(&base_lang(code))).map(|&i| &LANGUAGES[i])
}

pub fn language_name_vi(code: &str) -> String {
    language_info(code).map(|l| l.vi.clone()).unwrap_or_else(|| if code.is_empty() { "?".into() } else { code.into() })
}

pub fn language_name_en(code: &str) -> String {
    language_info(code).map(|l| l.en.clone()).unwrap_or_else(|| code.into())
}

pub fn base_lang(code: &str) -> String {
    code.to_lowercase().split(['-', '_']).next().unwrap_or("").to_string()
}

pub fn same_language(a: Option<&str>, b: Option<&str>) -> bool {
    let (Some(a), Some(b)) = (a, b) else { return false };
    if a.is_empty() || b.is_empty() {
        return false;
    }
    let x = base_lang(a);
    let y = base_lang(b);
    if x == y {
        return true;
    }
    let nb = ["no", "nb", "nn"];
    nb.contains(&x.as_str()) && nb.contains(&y.as_str())
}
