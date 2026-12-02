// Lớp mỏng riêng từng hệ điều hành. Phần lõi (server/, shared/) chỉ gọi các hàm ở đây, không tự viết #[cfg].
//
// Mỗi file nền tảng PHẢI có đủ các mục dưới đây (cùng tên, cùng chữ ký) — thiếu là build lỗi ngay trên nền tảng đó:
//   const SECRET_CODEC: &str                              tên cách bảo vệ bí mật (hiện cho người dùng)
//   const HAS_SECRET_PROTECTION: bool                     có kho mã hóa của hệ điều hành không
//   fn protect_secret(&[u8]) -> Option<Vec<u8>>           None = nền tảng không có kho mã hóa của hệ điều hành
//   fn unprotect_secret(&[u8]) -> Option<Vec<u8>>
//   fn free_bytes(&Path) -> Option<u64>                   dung lượng trống của ổ chứa đường dẫn
//   fn default_browser_is_firefox() -> bool               trình duyệt mặc định có phải Firefox không
//   struct KeepAwake { fn new() -> Self; fn set(&mut self, on: bool) }   giữ máy không ngủ khi đang dịch
//
// Chọn file lúc BIÊN DỊCH: bản Android không chứa code Windows và ngược lại.

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use self::windows::*;

#[cfg(target_os = "android")]
mod android;
#[cfg(target_os = "android")]
pub use self::android::*;

#[cfg(all(unix, not(target_os = "android")))]
mod unix;
#[cfg(all(unix, not(target_os = "android")))]
pub use self::unix::*;

/// statvfs dùng chung cho Linux, macOS, Android.
#[cfg(unix)]
fn statvfs_free(p: &std::path::Path) -> Option<u64> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let c = CString::new(p.as_os_str().as_bytes()).ok()?;
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: c là chuỗi C hợp lệ, s là bộ nhớ đủ chỗ.
    let r = unsafe { libc::statvfs(c.as_ptr(), &mut s) };
    (r == 0).then(|| s.f_bavail as u64 * s.f_frsize as u64)
}
