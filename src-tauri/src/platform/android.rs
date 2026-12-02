// Android: dữ liệu nằm trong thư mục riêng của app (/data/data/vn.openliva.app) — app khác không đọc được
// nếu máy chưa root. Chưa dùng Android Keystore nên bí mật trong thư mục đó lưu dạng thường.
// Giữ màn hình sáng do MainActivity (FLAG_KEEP_SCREEN_ON) lo, không cần gọi từ Rust.

use std::path::Path;

pub const SECRET_CODEC: &str = "bộ nhớ riêng của app (Android)";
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

pub struct KeepAwake;

impl KeepAwake {
    pub fn new() -> Self {
        KeepAwake
    }

    pub fn set(&mut self, _on: bool) {}
}

#[allow(dead_code)]
pub fn default_browser_is_firefox() -> bool {
    false
}
