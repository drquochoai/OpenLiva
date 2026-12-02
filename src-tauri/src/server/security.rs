// Kiểm tra quyền ở tầng server.

use once_cell::sync::Lazy;
use regex::Regex;

const LOOPBACK: [&str; 3] = ["127.0.0.1", "localhost", "[::1]"];

/// Host header phải là loopback đúng cổng (chặn DNS rebinding).
pub fn is_allowed_operator_host(host: Option<&str>, port: u16) -> bool {
    static RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^(\[[^\]]+\]|[^:]+)(?::(\d+))?$").unwrap());
    let Some(h) = host else { return false };
    let h = h.trim().to_lowercase();
    let Some(c) = RE.captures(&h) else { return false };
    let p: u32 = c.get(2).and_then(|m| m.as_str().parse().ok()).unwrap_or(80);
    LOOPBACK.contains(&&c[1]) && p == port as u32
}

/// Origin (nếu có) phải là chính trang operator hoặc Vite dev trên loopback.
pub fn is_allowed_operator_origin(origin: Option<&str>, port: u16) -> bool {
    let Some(o) = origin else { return true };
    let Ok(u) = url::Url::parse(o) else { return false };
    if u.scheme() != "http" && u.scheme() != "https" {
        return false;
    }
    let host = match u.host() {
        Some(url::Host::Ipv6(a)) => format!("[{a}]"),
        Some(h) => h.to_string(),
        None => return false,
    };
    let p = u.port_or_known_default().unwrap_or(80);
    LOOPBACK.contains(&host.as_str()) && (p == port || p == 5173)
}

/// So sánh hằng thời gian.
pub fn tokens_equal(a: Option<&str>, b: &str) -> bool {
    let Some(a) = a else { return false };
    let (x, y) = (a.as_bytes(), b.as_bytes());
    if x.len() != y.len() {
        return false;
    }
    x.iter().zip(y).fold(0u8, |acc, (p, q)| acc | (p ^ q)) == 0
}

/// Đường dẫn cổng LAN (chỉ đọc) được phép phục vụ.
pub fn is_lan_allowed_path(path: &str) -> bool {
    let p = path.split('?').next().unwrap_or("");
    if p.starts_with("/api/") || p == "/api" || p.starts_with("/admin") {
        return false;
    }
    if p.starts_with("/ws/") {
        return p.starts_with("/ws/caption/") || p.starts_with("/ws/audio/");
    }
    true
}
