// Cấu hình từ biến môi trường + .env.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use super::errors::{Failure, Res};
use super::key_pool::{load_keys_from_env, KeyEntry};
use crate::shared::providers::{ProviderId, PROVIDER_IDS};

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub asr_model: String,
    pub text_model: String,
    pub voice_model: String,
    pub soniox_ws_url: String,
    pub soniox_api_url: String,
    pub openai_api_url: String,
    pub operator_host: String,
    pub operator_port: u16,
    pub lan_viewer_enabled: bool,
    pub lan_viewer_host: String,
    pub lan_viewer_port: u16,
    pub key_rotation_max_rounds: usize,
    pub key_cooldown_seconds: u64,
    pub test_mode: bool,
    pub test_mode_warn_minutes: u64,
    pub test_mode_stop_minutes: u64,
    pub asr_rotate_seconds: u64,
    pub silence_threshold_dbfs: f64,
    pub silence_hangover_ms: u64,
    pub max_listeners: usize,
    pub mock_audio: bool,
    pub max_viewers: usize,
    pub live_max_outage_seconds: u64,
    pub data_dir: PathBuf,
    pub recordings_dir: String,
    /// Google (giữ tên cũ).
    pub keys: Vec<KeyEntry>,
    pub provider_keys: HashMap<ProviderId, Vec<KeyEntry>>,
}

/// Thư mục gần nhất phía trên chứa package.json (chạy thử từ mã nguồn); không có → thư mục hiện tại.
pub fn project_root() -> PathBuf {
    let start = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let mut dir = start.clone();
    loop {
        if dir.join("package.json").exists() {
            return dir;
        }
        match dir.parent() {
            Some(p) => dir = p.to_path_buf(),
            None => return start,
        }
    }
}

/// Biến môi trường của tiến trình.
pub fn process_env() -> HashMap<String, String> {
    std::env::vars().collect()
}

/// Nạp file .env vào `env` (biến đã có giữ nguyên, như process.loadEnvFile).
pub fn load_dot_env(env: &mut HashMap<String, String>, file: &Path) -> bool {
    let Ok(text) = std::fs::read_to_string(file) else { return false };
    for raw in text.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").unwrap_or(line);
        let Some(eq) = line.find('=') else { continue };
        let k = line[..eq].trim().to_string();
        let mut v = line[eq + 1..].trim().to_string();
        if (v.starts_with('"') && v.ends_with('"') && v.len() >= 2) || (v.starts_with('\'') && v.ends_with('\'') && v.len() >= 2) {
            let q = v.starts_with('"');
            v = v[1..v.len() - 1].to_string();
            if q {
                v = v.replace("\\n", "\n");
            }
        } else if let Some(h) = v.find(" #") {
            v = v[..h].trim().to_string();
        }
        if !k.is_empty() && !env.contains_key(&k) {
            env.insert(k, v);
        }
    }
    true
}

fn s(env: &HashMap<String, String>, k: &str, def: &str) -> String {
    env.get(k).map(|v| v.trim()).filter(|v| !v.is_empty()).unwrap_or(def).to_string()
}

fn b(env: &HashMap<String, String>, k: &str) -> bool {
    matches!(env.get(k).map(|v| v.trim().to_lowercase()).as_deref(), Some("1" | "true" | "yes" | "on"))
}

fn n(env: &HashMap<String, String>, k: &str, def: u64) -> Res<u64> {
    match env.get(k).map(|v| v.trim()).filter(|v| !v.is_empty()) {
        None => Ok(def),
        Some(v) => {
            // parseInt: lấy phần số đầu chuỗi.
            let digits: String = v.chars().take_while(|c| c.is_ascii_digit() || *c == '-').collect();
            match digits.parse::<i64>() {
                Ok(x) if x >= 0 => Ok(x as u64),
                _ => Err(Failure::new("ZodError", format!("{k}: phải là số nguyên không âm"))),
            }
        }
    }
}

pub fn load_config(env: &HashMap<String, String>) -> Res<AppConfig> {
    let operator_host = s(env, "OPERATOR_HOST", "127.0.0.1");
    if !["127.0.0.1", "::1", "localhost"].contains(&operator_host.as_str()) {
        return Err(Failure::msg(format!("OPERATOR_HOST={operator_host} không được phép. Trang điều khiển chỉ chạy trên loopback (127.0.0.1).")));
    }
    let test_mode = match env.get("TEST_MODE").map(|v| v.trim()) {
        None | Some("") => true,
        Some(v) => ["1", "true", "yes", "on"].contains(&v.to_lowercase().as_str()),
    };
    let silence = match env.get("SILENCE_THRESHOLD_DBFS").map(|v| v.trim()).filter(|v| !v.is_empty()) {
        None => -48.0,
        Some(v) => {
            let x: f64 = v.parse().map_err(|_| Failure::new("ZodError", "SILENCE_THRESHOLD_DBFS không hợp lệ"))?;
            if !(-90.0..=-10.0).contains(&x) {
                return Err(Failure::new("ZodError", "SILENCE_THRESHOLD_DBFS phải trong khoảng -90..-10"));
            }
            x
        }
    };
    let data_dir = PathBuf::from(s(env, "DATA_DIR", &project_root().join("data").to_string_lossy()));
    let cfg = AppConfig {
        asr_model: s(env, "ASR_MODEL", "gemini-3.5-transcribe-live"),
        text_model: s(env, "TEXT_MODEL", "gemini-3.5-flash-lite"),
        voice_model: s(env, "VOICE_MODEL", "gemini-3.5-live-translate-preview"),
        soniox_ws_url: s(env, "SONIOX_WS_URL", "wss://stt-rt.soniox.com/transcribe-websocket"),
        soniox_api_url: s(env, "SONIOX_API_URL", "https://api.soniox.com"),
        openai_api_url: s(env, "OPENAI_API_URL", "https://api.openai.com/v1"),
        operator_host,
        operator_port: n(env, "OPERATOR_PORT", 8787)? as u16,
        lan_viewer_enabled: b(env, "LAN_VIEWER_ENABLED"),
        lan_viewer_host: s(env, "LAN_VIEWER_HOST", "0.0.0.0"),
        lan_viewer_port: n(env, "LAN_VIEWER_PORT", 8788)? as u16,
        key_rotation_max_rounds: n(env, "KEY_ROTATION_MAX_ROUNDS", 1)? as usize,
        key_cooldown_seconds: n(env, "KEY_COOLDOWN_SECONDS", 30)?,
        test_mode,
        test_mode_warn_minutes: n(env, "TEST_MODE_WARN_MINUTES", 10)?,
        test_mode_stop_minutes: n(env, "TEST_MODE_STOP_MINUTES", 15)?,
        asr_rotate_seconds: n(env, "ASR_ROTATE_SECONDS", 540)?,
        silence_threshold_dbfs: silence,
        silence_hangover_ms: n(env, "SILENCE_HANGOVER_MS", 2000)?,
        max_listeners: n(env, "MAX_LISTENERS", 5000)? as usize,
        mock_audio: b(env, "MOCK_AUDIO"),
        max_viewers: n(env, "MAX_VIEWERS", 8000)? as usize,
        live_max_outage_seconds: n(env, "LIVE_MAX_OUTAGE_SECONDS", 300)?,
        data_dir,
        recordings_dir: s(env, "RECORDINGS_DIR", ""),
        keys: load_keys_from_env(env, "GEMINI", "key"),
        provider_keys: HashMap::new(),
    };
    if cfg.lan_viewer_enabled && cfg.lan_viewer_port == cfg.operator_port {
        return Err(Failure::msg("LAN_VIEWER_PORT phải khác OPERATOR_PORT."));
    }
    let mut cfg = cfg;
    for p in PROVIDER_IDS {
        let info = p.info();
        let ks = if p == ProviderId::Google { cfg.keys.clone() } else { load_keys_from_env(env, info.env, info.label_prefix) };
        cfg.provider_keys.insert(p, ks);
    }
    Ok(cfg)
}
