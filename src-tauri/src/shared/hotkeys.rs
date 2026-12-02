// Phím tắt (port src/shared/hotkeys.ts). Định dạng accelerator kiểu Electron: "CommandOrControl+Alt+T".

use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{Map, Value};

pub const HOTKEY_ACTIONS: [(&str, &str, &str); 9] = [
    ("toggleTranslate", "Bắt đầu / dừng dịch", "Start / stop translating"),
    ("toggleOverlay", "Ẩn / hiện phụ đề nổi", "Show / hide desktop captions"),
    ("editOverlay", "Mở bảng chỉnh nhanh phụ đề (kéo thả)", "Open quick caption editor (drag & drop)"),
    ("toggleMute", "Tạm dừng / tiếp tục nhận tiếng", "Pause / resume input"),
    ("clearCaption", "Xóa phụ đề đang hiện", "Clear the caption on screen"),
    ("fontUp", "Tăng cỡ chữ", "Bigger text"),
    ("fontDown", "Giảm cỡ chữ", "Smaller text"),
    ("nextPreset", "Đổi sang mẫu phụ đề kế tiếp", "Next caption preset"),
    ("openAdmin", "Mở trang điều khiển", "Open the control page"),
];

pub fn default_hotkeys() -> Map<String, Value> {
    let d = [
        ("toggleTranslate", "CommandOrControl+Alt+T"),
        ("toggleOverlay", "CommandOrControl+Alt+O"),
        ("editOverlay", "CommandOrControl+Alt+E"),
        ("toggleMute", "CommandOrControl+Alt+M"),
        ("clearCaption", "CommandOrControl+Alt+C"),
        ("fontUp", "CommandOrControl+Alt+="),
        ("fontDown", "CommandOrControl+Alt+-"),
        ("nextPreset", "CommandOrControl+Alt+P"),
        ("openAdmin", "CommandOrControl+Alt+A"),
    ];
    d.iter().map(|(k, v)| (k.to_string(), Value::String(v.to_string()))).collect()
}

pub fn is_hotkey_action(s: &str) -> bool {
    HOTKEY_ACTIONS.iter().any(|a| a.0 == s)
}

static CMD: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(ctrl|control|cmd|command|commandorcontrol|cmdorctrl|super|meta)$").unwrap());
static ALT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(alt|option)$").unwrap());
static SHIFT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^shift$").unwrap());

pub fn normalize_accelerator(acc: &str) -> String {
    let mut parts: Vec<String> = acc.split('+').map(|p| p.trim().to_string()).collect();
    let popped = parts.pop().unwrap_or_default();
    let key = if !popped.is_empty() { popped } else if acc.ends_with('+') { "Plus".to_string() } else { String::new() };
    let mut mods: Vec<String> = Vec::new();
    for m in parts.iter().filter(|m| !m.is_empty()) {
        let n = if CMD.is_match(m) {
            "CommandOrControl".to_string()
        } else if ALT.is_match(m) {
            "Alt".to_string()
        } else if SHIFT.is_match(m) {
            "Shift".to_string()
        } else {
            m.clone()
        };
        if !mods.contains(&n) {
            mods.push(n);
        }
    }
    let mut out: Vec<String> = ["CommandOrControl", "Alt", "Shift"].iter().filter(|o| mods.iter().any(|m| m == *o)).map(|s| s.to_string()).collect();
    out.push(if key.chars().count() == 1 { key.to_uppercase() } else { key });
    out.join("+")
}

pub fn pretty_accelerator(acc: &str) -> String {
    if acc.is_empty() {
        return "—".into();
    }
    normalize_accelerator(acc)
        .split('+')
        .map(|p| match p {
            "CommandOrControl" => "Ctrl",
            "Up" => "↑",
            "Down" => "↓",
            "Left" => "←",
            "Right" => "→",
            "numadd" => "Num +",
            "numsub" => "Num −",
            o => o,
        })
        .collect::<Vec<_>>()
        .join(" + ")
}
