// Tiện ích nhỏ dùng khắp nơi: đồng hồ (giống Date.now / performance.now của JS), định dạng số, chuỗi an toàn UTF-8.

use std::sync::OnceLock;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

static START: OnceLock<Instant> = OnceLock::new();

/// Gọi sớm khi khởi động để `perf_ms()` tính từ lúc mở app.
pub fn init_clock() {
    START.get_or_init(Instant::now);
}

/// Giờ thật, mili giây từ 1970 (như `Date.now()`).
pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Đồng hồ đơn điệu, mili giây (như `performance.now()`).
pub fn perf_ms() -> f64 {
    START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.0
}

/// Mốc performance → giờ thật (ms).
pub fn wall(perf: f64) -> i64 {
    now_ms() - (perf_ms() - perf).round() as i64
}

/// ISO 8601 UTC có mili giây, giống `new Date(ms).toISOString()`.
pub fn iso(ms: i64) -> String {
    use chrono::{TimeZone, Utc};
    match Utc.timestamp_millis_opt(ms) {
        chrono::LocalResult::Single(d) => d.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(),
        _ => "1970-01-01T00:00:00.000Z".into(),
    }
}

pub fn iso_now() -> String {
    iso(now_ms())
}

/// Đọc ISO 8601 → ms (như `Date.parse`); lỗi → None.
pub fn parse_iso(s: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(s).ok().map(|d| d.timestamp_millis())
}

/// Ngày theo giờ máy, "YYYY-MM-DD".
pub fn local_day(ms: i64) -> String {
    local(ms).format("%Y-%m-%d").to_string()
}

pub fn local(ms: i64) -> chrono::DateTime<chrono::Local> {
    use chrono::TimeZone;
    match chrono::Local.timestamp_millis_opt(ms) {
        chrono::LocalResult::Single(d) => d,
        chrono::LocalResult::Ambiguous(d, _) => d,
        chrono::LocalResult::None => chrono::Local::now(),
    }
}

/// Cắt chuỗi tối đa `n` ký tự (không cắt giữa ký tự UTF-8), như `s.slice(0, n)` với chữ thường.
pub fn trunc(s: &str, n: usize) -> String {
    match s.char_indices().nth(n) {
        Some((i, _)) => s[..i].to_string(),
        None => s.to_string(),
    }
}

/// Số ký tự (code point) — gần với `.length` của JS cho chữ Việt (NFC).
pub fn clen(s: &str) -> usize {
    s.chars().count()
}

/// `v.toFixed(d)`.
pub fn fixed(v: f64, d: usize) -> String {
    format!("{:.*}", d, v)
}

pub fn round_to(v: f64, d: i32) -> f64 {
    let p = 10f64.powi(d);
    (v * p).round() / p
}

/// JS `Math.round` (làm tròn .5 lên, kể cả số âm: -2.5 → -2).
pub fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

pub fn usd(v: f64) -> String {
    if v < 1.0 {
        format!("${}", fixed(v, 4))
    } else {
        format!("${}", fixed(v, 2))
    }
}

pub fn mmss(sec: f64) -> String {
    let s = sec.max(0.0).round() as i64;
    let h = s / 3600;
    let m = (s % 3600) / 60;
    if h > 0 {
        format!("{h}:{m:02}:{:02}", s % 60)
    } else {
        format!("{m:02}:{:02}", s % 60)
    }
}

pub fn kfmt(n: f64) -> String {
    if n >= 1000.0 {
        format!("{}k", fixed(n / 1000.0, 1))
    } else {
        format!("{}", n.round() as i64)
    }
}

/// Số nguyên có dấu phẩy ngăn cách hàng nghìn (như `toLocaleString('en-US')`).
pub fn thousands(n: f64) -> String {
    let v = n.round() as i64;
    let s = v.abs().to_string();
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    if v < 0 {
        format!("-{out}")
    } else {
        out
    }
}

/// Token ngẫu nhiên base64url (như `randomBytes(n).toString('base64url')`).
pub fn random_b64url(bytes: usize) -> String {
    use base64::Engine;
    use rand::RngCore;
    let mut b = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut b);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}

pub fn random_hex(bytes: usize) -> String {
    use rand::RngCore;
    let mut b = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

/// encodeURIComponent.
pub fn enc(s: &str) -> String {
    use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
    const SET: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'!').remove(b'~').remove(b'*').remove(b'\'').remove(b'(').remove(b')');
    utf8_percent_encode(s, SET).to_string()
}

/// Ghi file nguyên tử: file tạm → rename (thử lại vài lần khi Windows/antivirus khóa file).
pub fn write_atomic(path: &std::path::Path, data: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension(format!("{}.tmp", path.extension().and_then(|e| e.to_str()).unwrap_or("")));
    std::fs::write(&tmp, data)?;
    let mut last = None;
    for i in 0..5 {
        match std::fs::rename(&tmp, path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last = Some(e);
                std::thread::sleep(std::time::Duration::from_millis(20 * (i + 1)));
            }
        }
    }
    // Vẫn lỗi: ghi thẳng.
    let _ = std::fs::remove_file(&tmp);
    std::fs::write(path, data).map_err(|e| last.unwrap_or(e))
}

/// JSON.parse an toàn.
pub fn parse_json(s: &str) -> Option<serde_json::Value> {
    serde_json::from_str(s).ok()
}

/// Số JSON giống JS: số nguyên in không có ".0".
pub fn jnum(v: f64) -> serde_json::Value {
    if v.is_finite() && v.fract() == 0.0 && v.abs() < 9e15 {
        serde_json::Value::from(v as i64)
    } else if v.is_finite() {
        serde_json::Value::from(v)
    } else {
        serde_json::Value::Null
    }
}

/// `String(n)` của JS.
pub fn num_str(v: f64) -> String {
    if v.is_finite() && v.fract() == 0.0 && v.abs() < 9e15 {
        format!("{}", v as i64)
    } else {
        format!("{v}")
    }
}

/// Đổi mọi số thực nguyên (12.0) thành số nguyên (12) trong cây JSON — để JSON gửi đi giống hệt bản JS.
pub fn js_numbers(v: &mut serde_json::Value) {
    match v {
        serde_json::Value::Number(n) => {
            if let Some(f) = n.as_f64() {
                if n.is_f64() && f.fract() == 0.0 && f.abs() < 9e15 {
                    *v = serde_json::Value::from(f as i64);
                }
            }
        }
        serde_json::Value::Array(a) => a.iter_mut().for_each(js_numbers),
        serde_json::Value::Object(o) => o.values_mut().for_each(js_numbers),
        _ => {}
    }
}

/// JSON.stringify với số kiểu JS.
pub fn to_js_string(v: &serde_json::Value) -> String {
    let mut c = v.clone();
    js_numbers(&mut c);
    serde_json::to_string(&c).unwrap_or_default()
}

/// Độ dài chuỗi theo đơn vị UTF-16 (đúng như `.length` của JS).
pub fn jlen(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `s.slice(0, n)` theo đơn vị UTF-16 (không cắt giữa ký tự) — trả chỉ số byte.
pub fn byte_at_u16(s: &str, n: usize) -> usize {
    let mut u = 0;
    for (i, ch) in s.char_indices() {
        if u >= n {
            return i;
        }
        u += ch.len_utf16();
    }
    s.len()
}
