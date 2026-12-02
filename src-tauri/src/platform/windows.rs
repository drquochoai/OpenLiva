// Windows: DPAPI (chỉ đúng tài khoản Windows đó giải mã được), GetDiskFreeSpaceExW, SetThreadExecutionState.

use std::path::Path;

use windows_sys::Win32::Foundation::{LocalFree, HLOCAL};
use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN};

pub const SECRET_CODEC: &str = "Windows DPAPI";
pub const HAS_SECRET_PROTECTION: bool = true;

fn dpapi(data: &[u8], protect: bool) -> Option<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 };
    let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
    // SAFETY: các con trỏ trỏ tới bộ nhớ hợp lệ trong suốt lời gọi; out.pbData được giải phóng bằng LocalFree.
    let ok = unsafe {
        if protect {
            CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        } else {
            CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
        }
    };
    if ok == 0 || out.pbData.is_null() {
        return None;
    }
    let v = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
    unsafe { LocalFree(out.pbData as HLOCAL) };
    Some(v)
}

pub fn protect_secret(data: &[u8]) -> Option<Vec<u8>> {
    dpapi(data, true)
}

pub fn unprotect_secret(data: &[u8]) -> Option<Vec<u8>> {
    dpapi(data, false)
}

pub fn free_bytes(p: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let w: Vec<u16> = p.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let mut avail: u64 = 0;
    // SAFETY: chuỗi kết thúc 0, con trỏ hợp lệ trong lời gọi.
    let ok = unsafe { GetDiskFreeSpaceExW(w.as_ptr(), &mut avail, std::ptr::null_mut(), std::ptr::null_mut()) };
    (ok != 0).then_some(avail)
}

/// Không cho máy ngủ / tắt màn hình. Gọi từ cùng một luồng (cờ của SetThreadExecutionState gắn với luồng).
pub struct KeepAwake;

impl KeepAwake {
    pub fn new() -> Self {
        KeepAwake
    }

    pub fn set(&mut self, on: bool) {
        use windows_sys::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
        // SAFETY: chỉ đổi cờ năng lượng của luồng hiện tại.
        unsafe {
            SetThreadExecutionState(if on { ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS });
        }
    }
}

/// Đọc lựa chọn trình duyệt của người dùng cho http (ProgId, ví dụ "FirefoxURL-308046B0AF4A39CB").
pub fn default_browser_is_firefox() -> bool {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    let w = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let key = w(r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice");
    let name = w("ProgId");
    let mut buf = [0u16; 256];
    let mut len = std::mem::size_of_val(&buf) as u32;
    // SAFETY: chuỗi kết thúc bằng 0, buf và len khớp nhau.
    let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr() as *mut _, &mut len) };
    r == 0 && String::from_utf16_lossy(&buf[..(len as usize / 2).min(buf.len())]).to_lowercase().starts_with("firefox")
}
