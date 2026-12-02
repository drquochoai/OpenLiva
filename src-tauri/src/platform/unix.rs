// macOS / Linux: chưa dùng Keychain/Secret Service — bí mật lưu dạng thường, file quyền 0600 (ngang mức an toàn của .env).

use std::path::Path;

pub const SECRET_CODEC: &str = "không mã hóa";
pub const HAS_SECRET_PROTECTION: bool = false;

pub fn protect_secret(_data: &[u8]) -> Option<Vec<u8>> {
    None
}

pub fn unprotect_secret(_data: &[u8]) -> Option<Vec<u8>> {
    None
}

pub fn free_bytes(p: &Path) -> Option<u64> {
    super::statvfs_free(p)
}

/// macOS: giữ một tiến trình `caffeinate` gắn với PID của app. Linux: chưa hỗ trợ.
pub struct KeepAwake {
    #[cfg(target_os = "macos")]
    child: Option<std::process::Child>,
}

impl KeepAwake {
    pub fn new() -> Self {
        KeepAwake {
            #[cfg(target_os = "macos")]
            child: None,
        }
    }

    pub fn set(&mut self, on: bool) {
        #[cfg(target_os = "macos")]
        {
            if on {
                if self.child.is_none() {
                    self.child = std::process::Command::new("caffeinate").args(["-d", "-i", "-w", &std::process::id().to_string()]).spawn().ok();
                }
            } else if let Some(mut c) = self.child.take() {
                let _ = c.kill();
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = on;
    }
}

/// Linux hỏi xdg-settings. macOS chưa hỗ trợ (luôn mở trình duyệt mặc định).
pub fn default_browser_is_firefox() -> bool {
    std::process::Command::new("xdg-settings")
        .args(["get", "default-web-browser"])
        .output()
        .is_ok_and(|o| String::from_utf8_lossy(&o.stdout).to_lowercase().contains("firefox"))
}
