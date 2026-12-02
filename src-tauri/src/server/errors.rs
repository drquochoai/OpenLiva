// Lỗi dùng trong server.

use std::fmt;

/// Lỗi có tên (giống `err.name` của JS) để phân loại và in nhật ký: "UserError", "NoApiKeyError", "ApiError"…
#[derive(Clone, Debug)]
pub struct Failure {
    pub name: String,
    pub message: String,
    /// Mã HTTP / mã đóng WebSocket nếu có.
    pub status: Option<u16>,
    /// Mã lỗi người dùng (SESSION_RUNNING | NO_API_KEY | LOCKED_WHILE_RUNNING | INVALID) hoặc mã của nhà cung cấp.
    pub code: Option<String>,
    /// Lỗi gốc (AllKeysFailedError giữ lỗi cuối cùng).
    pub cause: Option<Box<Failure>>,
}

impl Failure {
    pub fn new(name: &str, message: impl Into<String>) -> Self {
        Failure { name: name.into(), message: message.into(), status: None, code: None, cause: None }
    }
    pub fn msg(message: impl Into<String>) -> Self {
        Failure::new("Error", message)
    }
    pub fn user(code: &str, message: impl Into<String>) -> Self {
        Failure { name: "UserError".into(), message: message.into(), status: None, code: Some(code.into()), cause: None }
    }
    pub fn invalid(message: impl Into<String>) -> Self {
        Failure::user("INVALID", message)
    }
    pub fn with_status(mut self, s: u16) -> Self {
        self.status = Some(s);
        self
    }
    pub fn with_code(mut self, c: impl Into<String>) -> Self {
        self.code = Some(c.into());
        self
    }
    pub fn no_api_key() -> Self {
        Failure::new("NoApiKeyError", "Chưa có API key nào cho nhà cung cấp này (Admin → Cài đặt → API key).")
    }
    /// Lỗi thật để phân loại (bỏ lớp AllKeysFailedError).
    pub fn root(&self) -> &Failure {
        match &self.cause {
            Some(c) if self.name == "AllKeysFailedError" => c,
            _ => self,
        }
    }
    pub fn is(&self, name: &str) -> bool {
        self.name == name
    }
    /// Mã lỗi để giao diện hiện đúng ngôn ngữ (chỉ với lỗi người dùng).
    pub fn user_code(&self) -> Option<&str> {
        if self.name == "UserError" || self.name == "ZodError" {
            Some(self.code.as_deref().unwrap_or("INVALID"))
        } else {
            None
        }
    }
}

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        write!(f, "{}: {}", self.name, self.message)
    }
}

impl std::error::Error for Failure {}

impl From<std::io::Error> for Failure {
    fn from(e: std::io::Error) -> Self {
        Failure::new("Error", e.to_string())
    }
}

impl From<serde_json::Error> for Failure {
    fn from(e: serde_json::Error) -> Self {
        Failure::new("SyntaxError", e.to_string())
    }
}

impl From<reqwest::Error> for Failure {
    fn from(e: reqwest::Error) -> Self {
        let name = if e.is_timeout() { "TimeoutError" } else { "TypeError" };
        let mut f = Failure::new(name, if e.is_timeout() { "The operation was aborted due to timeout".to_string() } else { format!("fetch failed: {e}") });
        f.status = e.status().map(|s| s.as_u16());
        f
    }
}

pub type Res<T> = Result<T, Failure>;

/// Mô tả lỗi ngắn gọn, đã che bí mật (≤ 500 ký tự).
pub fn describe(err: &Failure) -> String {
    crate::util::trunc(&super::key_pool::redact_secrets(&err.to_string()), 500)
}
