// Kết nối WebSocket ra ngoài (Gemini Live, Soniox, OpenAI) bằng tokio-tungstenite.
// Lỗi được đổi sang thông điệp kiểu Node (ECONNREFUSED, "network", code 1006…) để bộ phân loại lỗi dùng chung regex.

use std::time::Duration;

use futures_util::stream::{SplitSink, SplitStream};
use futures_util::StreamExt;
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::{self, Message};
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

use crate::server::errors::Failure;

pub type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;
pub type WsTx = SplitSink<Ws, Message>;
pub type WsRx = SplitStream<Ws>;

/// Lỗi bắt tay HTTP (máy chủ trả 4xx/5xx thay vì nâng cấp WebSocket).
pub struct HttpReject {
    pub status: u16,
    pub body: String,
    pub status_text: String,
}

pub enum ConnectError {
    Http(HttpReject),
    Other(Failure),
}

pub async fn connect(url: &str, headers: &[(&str, String)], timeout_ms: u64) -> Result<Ws, ConnectError> {
    let mut req = url.into_client_request().map_err(|e| ConnectError::Other(Failure::msg(format!("URL không hợp lệ: {e}"))))?;
    for (k, v) in headers {
        if let Ok(hv) = HeaderValue::from_str(v) {
            if let Ok(name) = tungstenite::http::HeaderName::from_bytes(k.as_bytes()) {
                req.headers_mut().insert(name, hv);
            }
        }
    }
    let fut = tokio_tungstenite::connect_async_tls_with_config(req, None, false, None);
    match tokio::time::timeout(Duration::from_millis(timeout_ms), fut).await {
        Err(_) => Err(ConnectError::Other(Failure::msg("Opening handshake has timed out"))),
        Ok(Ok((ws, _))) => Ok(ws),
        Ok(Err(e)) => Err(map_connect_error(e)),
    }
}

fn map_connect_error(e: tungstenite::Error) -> ConnectError {
    match e {
        tungstenite::Error::Http(resp) => {
            let status = resp.status();
            let body = resp.body().as_ref().map(|b| String::from_utf8_lossy(b).into_owned()).unwrap_or_default();
            ConnectError::Http(HttpReject { status: status.as_u16(), body, status_text: status.canonical_reason().unwrap_or("").to_string() })
        }
        other => ConnectError::Other(map_error(other)),
    }
}

/// Lỗi giữa chừng/kết nối → Failure có từ khóa mạng như Node.
pub fn map_error(e: tungstenite::Error) -> Failure {
    use std::io::ErrorKind as K;
    match e {
        tungstenite::Error::Io(io) => {
            let code = match io.kind() {
                K::ConnectionRefused => "ECONNREFUSED",
                K::ConnectionReset => "ECONNRESET",
                K::ConnectionAborted => "ECONNABORTED",
                K::TimedOut => "ETIMEDOUT",
                K::NotConnected | K::BrokenPipe | K::UnexpectedEof => "ECONNRESET",
                _ => {
                    let m = io.to_string().to_lowercase();
                    if m.contains("dns") || m.contains("lookup") || m.contains("resolve") || m.contains("no such host") || m.contains("name or service") {
                        "ENOTFOUND"
                    } else {
                        "network"
                    }
                }
            };
            Failure::msg(format!("{code}: network error: {io}"))
        }
        tungstenite::Error::Tls(t) => Failure::msg(format!("network TLS error: {t}")),
        tungstenite::Error::ConnectionClosed | tungstenite::Error::AlreadyClosed => Failure::msg("socket hang up (code 1006)"),
        tungstenite::Error::Protocol(p) => Failure::msg(format!("network protocol error (code 1006): {p}")),
        other => Failure::msg(format!("{other}")),
    }
}

/// Đọc tin kế tiếp: Some(Ok(text|binary)), Some(Err(close code, reason)) khi đóng, None khi luồng kết thúc.
pub enum Incoming {
    Text(String),
    Binary(Vec<u8>),
    Closed(u16, String),
}

pub async fn next(rx: &mut WsRx) -> Incoming {
    loop {
        match rx.next().await {
            None => return Incoming::Closed(1006, String::new()),
            Some(Err(e)) => {
                let f = map_error(e);
                return Incoming::Closed(1006, f.message);
            }
            Some(Ok(Message::Text(t))) => return Incoming::Text(t.to_string()),
            Some(Ok(Message::Binary(b))) => return Incoming::Binary(b.to_vec()),
            Some(Ok(Message::Close(c))) => {
                return match c {
                    Some(f) => Incoming::Closed(f.code.into(), f.reason.to_string()),
                    None => Incoming::Closed(1005, String::new()),
                }
            }
            Some(Ok(_)) => continue,
        }
    }
}

pub fn text(s: impl Into<String>) -> Message {
    Message::Text(s.into().into())
}

pub fn binary(b: Vec<u8>) -> Message {
    Message::Binary(b.into())
}
