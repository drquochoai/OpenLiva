// Nhận dạng API key trong chữ người dùng dán vào (port src/shared/apiKey.ts).
// Không kiểm tra theo tiền tố cố định — Google đổi dạng key (AIza… / AQ.…); đúng sai do nhà cung cấp trả lời.

use once_cell::sync::Lazy;
use regex::Regex;

static KEY_CHARS: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[A-Za-z0-9._-]+$").unwrap());
static WORD: Lazy<Regex> = Lazy::new(|| Regex::new(r"[A-Za-z0-9][A-Za-z0-9._-]{19,199}").unwrap());
static TRAIL: Lazy<Regex> = Lazy::new(|| Regex::new(r"[.\-_]+$").unwrap());
static OLD: Lazy<Regex> = Lazy::new(|| Regex::new(r"^AIza[0-9A-Za-z_-]{30,}$").unwrap());
static NEW: Lazy<Regex> = Lazy::new(|| Regex::new(r"^AQ\.[A-Za-z0-9._-]{20,}$").unwrap());

pub fn looks_like_api_key(v: &str) -> bool {
    let s = v.trim();
    s.len() >= 20 && s.len() <= 200 && KEY_CHARS.is_match(s) && s.chars().any(|c| c.is_ascii_alphabetic())
}

pub fn extract_api_keys(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for m in WORD.find_iter(text) {
        let raw = TRAIL.replace(m.as_str(), "").to_string();
        let known = OLD.is_match(&raw) || NEW.is_match(&raw);
        let generic = raw.len() >= 30 && looks_like_api_key(&raw) && !raw.to_ascii_lowercase().starts_with("http");
        if (known || generic) && !out.contains(&raw) {
            out.push(raw);
        }
    }
    out
}
