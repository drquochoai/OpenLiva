// Nhật ký: màu ANSI trên terminal + file thuần chữ data/logs/openliva-YYYY-MM-DD.log.
// Mọi dòng đi qua redact_secrets (không bao giờ in API key).

use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;

use once_cell::sync::Lazy;
use parking_lot::{Mutex, RwLock};

use super::key_pool::redact_secrets;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Level {
    Debug,
    Info,
    Warn,
    Error,
    Rate,
}

impl Level {
    pub fn as_str(self) -> &'static str {
        match self {
            Level::Debug => "debug",
            Level::Info => "info",
            Level::Warn => "warn",
            Level::Error => "error",
            Level::Rate => "rate",
        }
    }
}

pub type Listener = Arc<dyn Fn(Level, &str) + Send + Sync>;

static LISTENERS: Lazy<RwLock<Vec<(u64, Listener)>>> = Lazy::new(|| RwLock::new(Vec::new()));
static NEXT_ID: Lazy<Mutex<u64>> = Lazy::new(|| Mutex::new(0));
static LOG_DIR: Lazy<RwLock<Option<PathBuf>>> = Lazy::new(|| RwLock::new(None));
static FILE_LOCK: Lazy<Mutex<()>> = Lazy::new(|| Mutex::new(()));
static COLOR: Lazy<bool> = Lazy::new(|| std::env::var_os("NO_COLOR").is_none() && (std::env::var_os("FORCE_COLOR").is_some() || is_tty()));
static DEBUG: Lazy<bool> = Lazy::new(|| std::env::var_os("OPENLIVA_DEBUG").is_some());

fn is_tty() -> bool {
    use std::io::IsTerminal;
    std::io::stdout().is_terminal()
}

fn paint(code: &str, s: &str) -> String {
    if *COLOR {
        format!("\x1b[{code}m{s}\x1b[0m")
    } else {
        s.to_string()
    }
}

pub fn configure_log_file(dir: PathBuf) -> PathBuf {
    let _ = std::fs::create_dir_all(&dir);
    *LOG_DIR.write() = Some(dir);
    log_file_path()
}

fn log_file_path() -> PathBuf {
    let day = crate::util::local(crate::util::now_ms()).format("%Y-%m-%d").to_string();
    LOG_DIR.read().clone().unwrap_or_else(|| PathBuf::from(".")).join(format!("openliva-{day}.log"))
}

fn write_file(line: &str) {
    if LOG_DIR.read().is_none() {
        return;
    }
    let _g = FILE_LOCK.lock();
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(log_file_path()) {
        let _ = writeln!(f, "{line}");
    }
}

fn clock() -> String {
    crate::util::local(crate::util::now_ms()).format("%H:%M:%S%.3f").to_string()
}

fn scope_color(scope: &str) -> &'static str {
    let mut h: u32 = 0;
    for ch in scope.encode_utf16() {
        h = h.wrapping_mul(31).wrapping_add(ch as u32);
    }
    ["36", "32", "33", "34", "35"][(h % 5) as usize]
}

pub fn emit(level: Level, scope: &str, text: &str) {
    if level == Level::Debug && !*DEBUG {
        return;
    }
    let text = redact_secrets(text);
    let lvl = format!("{:<5}", level.as_str().to_uppercase());
    let sc: String = format!("{scope:<6}").chars().take(6).collect();
    let badge = match level {
        Level::Debug => paint("90", &format!(" {lvl}")),
        Level::Info => paint("30;46", &format!(" {lvl}")),
        Level::Warn => paint("30;43", &format!(" {lvl}")),
        Level::Error => paint("97;41", &format!(" {lvl}")),
        Level::Rate => paint("30;45", &format!(" {lvl}")),
    };
    let body = match level {
        Level::Error => paint("31", &text),
        Level::Warn => paint("33", &text),
        _ => text.clone(),
    };
    let pretty = format!("{} {} {} {}{}", paint("90", &clock()), badge, paint(scope_color(scope), &sc), paint("90", "▏"), body);
    if matches!(level, Level::Error | Level::Warn) {
        eprintln!("{pretty}");
    } else {
        println!("{pretty}");
    }
    let plain = strip_ansi(&text);
    write_file(&format!("{} {} [{}] {}", crate::util::iso_now(), lvl, scope, plain));
    notify(level, &format!("[{scope}] {plain}"));
}

fn notify(level: Level, msg: &str) {
    let ls: Vec<Listener> = LISTENERS.read().iter().map(|(_, l)| l.clone()).collect();
    for l in ls {
        l(level, msg);
    }
}

#[derive(Clone)]
pub struct Logger {
    scope: &'static str,
}

impl Logger {
    pub const fn new(scope: &'static str) -> Self {
        Logger { scope }
    }
    pub fn debug(&self, m: impl AsRef<str>) {
        emit(Level::Debug, self.scope, m.as_ref())
    }
    pub fn info(&self, m: impl AsRef<str>) {
        emit(Level::Info, self.scope, m.as_ref())
    }
    pub fn warn(&self, m: impl AsRef<str>) {
        emit(Level::Warn, self.scope, m.as_ref())
    }
    pub fn error(&self, m: impl AsRef<str>) {
        emit(Level::Error, self.scope, m.as_ref())
    }
    pub fn rate(&self, m: impl AsRef<str>) {
        emit(Level::Rate, self.scope, m.as_ref())
    }
}

fn visible_width(s: &str) -> usize {
    strip_ansi(s)
        .chars()
        .map(|ch| {
            let cp = ch as u32;
            if cp >= 0x1f300 || (0x2600..=0x27bf).contains(&cp) || (0x1100..=0x115f).contains(&cp) || (0x2e80..=0xa4cf).contains(&cp) || (0xac00..=0xd7a3).contains(&cp) {
                2
            } else {
                1
            }
        })
        .sum()
}

/// Khung tổng kết ╭─ … ╮ trên terminal + file + trang Admin.
pub fn print_box(title: &str, rows: &[(String, String)], scope: &str) {
    let label_w = rows.iter().map(|(l, _)| visible_width(l)).max().unwrap_or(0);
    let lines: Vec<String> = rows.iter().map(|(l, v)| format!("{}  {}", paint("90", &format!("{}{}", l, " ".repeat(label_w - visible_width(l)))), v)).collect();
    let inner = lines.iter().map(|l| visible_width(l)).max().unwrap_or(0).max(visible_width(title) + 4) + 2;
    let top = format!("╭─ {} {}╮", paint("1", title), "─".repeat(inner.saturating_sub(visible_width(title) + 3)));
    println!("  {top}");
    for l in &lines {
        println!("  │ {}{}│", l, " ".repeat(inner.saturating_sub(visible_width(l) + 1)));
    }
    println!("  ╰{}╯", "─".repeat(inner));
    let mut file = vec![format!("{} RATE  [{}] {}", crate::util::iso_now(), scope, title)];
    for (l, v) in rows {
        file.push(format!("    {:<w$}  {}", l, strip_ansi(v), w = label_w));
    }
    write_file(&file.join("\n"));
    let joined = rows.iter().map(|(a, b)| format!("{a}: {b}")).collect::<Vec<_>>().join(" · ");
    notify(Level::Rate, &strip_ansi(&format!("[{scope}] {title} — {joined}")));
}

/// Đăng ký nhận log (đã che bí mật). Trả id để hủy bằng `off_log`.
pub fn on_log(l: Listener) -> u64 {
    let mut id = NEXT_ID.lock();
    *id += 1;
    LISTENERS.write().push((*id, l));
    *id
}

pub fn off_log(id: u64) {
    LISTENERS.write().retain(|(i, _)| *i != id);
}

pub fn strip_ansi(s: &str) -> String {
    static RE: Lazy<regex::Regex> = Lazy::new(|| regex::Regex::new(r"\x1b\[[0-9;]*m").unwrap());
    RE.replace_all(s, "").into_owned()
}
