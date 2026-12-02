// Kho bí mật: API key, file data/secrets.json.
// Mã hóa do platform/ lo. Windows: DPAPI (chỉ đúng tài khoản Windows đó giải mã được) — tiền tố "dpapi2:".
// Key cũ của bản Electron ("dpapi:" = safeStorage, AES-256-GCM, khóa trong "<userData>/Local State") được giải mã
// một lần rồi lưu lại bằng DPAPI trực tiếp. macOS/Linux/Android: lưu dạng thường ("plain:"), file quyền 0600; Android thêm lớp thư mục riêng của app.
// Không bao giờ trả key đầy đủ ra API.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::errors::{Failure, Res};
use super::logger::Logger;
use crate::platform;
use crate::shared::providers::ProviderId;

const LOG: Logger = Logger::new("secrets");
pub const MAX_APP_KEYS: usize = 100;

#[derive(Clone, Debug)]
pub struct StoredKey {
    pub id: String,
    pub provider: ProviderId,
    pub label: String,
    pub value: String,
    pub added_at: String,
}

/// Mã hóa bí mật khi lưu file.
pub struct Codec {
    /// Thư mục userData của bản Electron cũ (chứa "Local State") để đọc key cũ.
    legacy_user_data: Option<PathBuf>,
    legacy_key: parking_lot::Mutex<Option<Option<Vec<u8>>>>,
}

impl Codec {
    pub fn new(legacy_user_data: Option<PathBuf>) -> Self {
        Codec { legacy_user_data, legacy_key: parking_lot::Mutex::new(None) }
    }

    pub fn name(&self) -> &'static str {
        platform::SECRET_CODEC
    }

    pub fn encrypt(&self, plain: &str) -> String {
        // Tiền tố "dpapi2:" có từ trước khi tách platform/; hiện chỉ Windows trả Some nên giữ nguyên định dạng file.
        if let Some(b) = platform::protect_secret(plain.as_bytes()) {
            use base64::Engine;
            return format!("dpapi2:{}", base64::engine::general_purpose::STANDARD.encode(b));
        }
        format!("plain:{plain}")
    }

    /// Giải mã; trả (giá trị, cần lưu lại bằng định dạng mới).
    pub fn decrypt(&self, enc: &str) -> Res<(String, bool)> {
        use base64::Engine;
        if let Some(p) = enc.strip_prefix("plain:") {
            return Ok((p.to_string(), platform::HAS_SECRET_PROTECTION));
        }
        if let Some(b) = enc.strip_prefix("dpapi2:") {
            let raw = base64::engine::general_purpose::STANDARD.decode(b).map_err(|_| Failure::msg("base64 hỏng"))?;
            let out = platform::unprotect_secret(&raw).ok_or_else(|| Failure::msg(if platform::HAS_SECRET_PROTECTION { "DPAPI không giải mã được" } else { "Key mã hóa DPAPI chỉ đọc được trên Windows" }))?;
            return Ok((String::from_utf8_lossy(&out).into_owned(), false));
        }
        if let Some(b) = enc.strip_prefix("dpapi:") {
            let raw = base64::engine::general_purpose::STANDARD.decode(b).map_err(|_| Failure::msg("base64 hỏng"))?;
            return self.decrypt_electron(&raw).map(|v| (v, true));
        }
        // Không có tiền tố: dạng thường rất cũ.
        Ok((enc.to_string(), true))
    }

    /// safeStorage của Electron/Chromium trên Windows: "v10" + nonce 12 byte + AES-256-GCM(ciphertext + tag).
    fn decrypt_electron(&self, raw: &[u8]) -> Res<String> {
        #[cfg(windows)]
        {
            use aes_gcm::aead::{Aead, KeyInit};
            if raw.len() < 3 + 12 + 16 || &raw[..3] != b"v10" {
                // Bản Chromium cũ: DPAPI trực tiếp.
                return platform::unprotect_secret(raw).map(|v| String::from_utf8_lossy(&v).into_owned()).ok_or_else(|| Failure::msg("Không giải mã được key cũ"));
            }
            let key = self.legacy_master_key().ok_or_else(|| Failure::msg("Không đọc được khóa của bản Electron cũ (Local State)"))?;
            let cipher = aes_gcm::Aes256Gcm::new_from_slice(&key).map_err(|_| Failure::msg("Khóa cũ sai độ dài"))?;
            let nonce = aes_gcm::Nonce::from_slice(&raw[3..15]);
            let out = cipher.decrypt(nonce, &raw[15..]).map_err(|_| Failure::msg("Không giải mã được key cũ"))?;
            Ok(String::from_utf8_lossy(&out).into_owned())
        }
        #[cfg(not(windows))]
        {
            let _ = raw;
            Err(Failure::msg("Key của bản Electron cũ chỉ đọc được trên Windows"))
        }
    }

    #[cfg(windows)]
    fn legacy_master_key(&self) -> Option<Vec<u8>> {
        use base64::Engine;
        let mut cache = self.legacy_key.lock();
        if let Some(k) = cache.as_ref() {
            return k.clone();
        }
        let key = (|| {
            let dir = self.legacy_user_data.as_ref()?;
            let text = std::fs::read_to_string(dir.join("Local State")).ok()?;
            let v: Value = serde_json::from_str(&text).ok()?;
            let b64 = v["os_crypt"]["encrypted_key"].as_str()?;
            let raw = base64::engine::general_purpose::STANDARD.decode(b64).ok()?;
            let body = raw.strip_prefix(b"DPAPI")?;
            platform::unprotect_secret(body)
        })();
        *cache = Some(key.clone());
        key
    }
}

pub struct SecretStore {
    file: PathBuf,
    codec: Codec,
    keys: Vec<StoredKey>,
}

impl SecretStore {
    pub fn new(data_dir: &Path, codec: Codec) -> Self {
        let _ = std::fs::create_dir_all(data_dir);
        let mut s = SecretStore { file: data_dir.join("secrets.json"), codec, keys: vec![] };
        if s.load() {
            s.save();
        }
        s
    }

    pub fn codec_name(&self) -> &'static str {
        self.codec.name()
    }

    pub fn list_keys(&self, provider: ProviderId) -> Vec<StoredKey> {
        self.keys.iter().filter(|k| k.provider == provider).cloned().collect()
    }

    pub fn all_keys(&self) -> &[StoredKey] {
        &self.keys
    }

    pub fn add_key(&mut self, value: &str, label: Option<&str>, provider: ProviderId) -> Res<StoredKey> {
        let v = value.trim().to_string();
        if self.keys.iter().any(|k| k.value == v) {
            return Err(Failure::msg("Key này đã có trong danh sách"));
        }
        if self.list_keys(provider).len() >= MAX_APP_KEYS {
            return Err(Failure::msg(format!("Tối đa {MAX_APP_KEYS} key")));
        }
        let pre = provider.info().label_prefix;
        let re = regex::Regex::new(&format!(r"^{pre}#(\d+)$")).unwrap();
        let n = self.keys.iter().filter_map(|k| re.captures(&k.label).and_then(|c| c[1].parse::<u64>().ok())).max().unwrap_or(0) + 1;
        let want = label.map(|l| crate::util::trunc(l.trim(), 40)).filter(|l| !l.is_empty());
        let label = match want {
            Some(w) => self.unique_label(&w),
            None => format!("{pre}#{n}"),
        };
        let k = StoredKey { id: crate::util::random_hex(6), provider, label, value: v, added_at: crate::util::iso_now() };
        self.keys.push(k.clone());
        self.save();
        Ok(k)
    }

    pub fn rename_key(&mut self, id: &str, label: &str) -> Res<StoredKey> {
        let want = crate::util::trunc(label.trim(), 40);
        if !self.keys.iter().any(|x| x.id == id) {
            return Err(Failure::msg("Không tìm thấy key"));
        }
        if want.is_empty() {
            return Err(Failure::msg("Tên key trống"));
        }
        if want.to_lowercase().starts_with("env:") {
            return Err(Failure::msg("Tên không được bắt đầu bằng \"env:\""));
        }
        if self.keys.iter().any(|x| x.id != id && x.label.to_lowercase() == want.to_lowercase()) {
            return Err(Failure::msg(format!("Đã có key tên \"{want}\"")));
        }
        let k = self.keys.iter_mut().find(|x| x.id == id).unwrap();
        k.label = want;
        let out = k.clone();
        self.save();
        Ok(out)
    }

    fn unique_label(&self, want: &str) -> String {
        let taken: std::collections::HashSet<String> = self.keys.iter().map(|k| k.label.to_lowercase()).collect();
        if !taken.contains(&want.to_lowercase()) {
            return want.to_string();
        }
        (2..).map(|i| format!("{want} ({i})")).find(|c| !taken.contains(&c.to_lowercase())).unwrap()
    }

    pub fn remove_key(&mut self, id: &str) {
        self.keys.retain(|k| k.id != id);
        self.save();
    }

    pub fn move_first(&mut self, id: &str) {
        if let Some(i) = self.keys.iter().position(|k| k.id == id) {
            let k = self.keys.remove(i);
            self.keys.insert(0, k);
            self.save();
        }
    }

    /// Đọc file; trả true nếu nên ghi lại (chuyển định dạng mã hóa cũ).
    fn load(&mut self) -> bool {
        let Ok(text) = std::fs::read_to_string(&self.file) else { return false };
        let d: Value = match serde_json::from_str(&text) {
            Ok(v) => v,
            Err(e) => {
                LOG.error(format!("secrets.json hỏng: {e}. Hãy nhập lại API key trong Admin → Cài đặt."));
                return false;
            }
        };
        let mut resave = false;
        for k in d["keys"].as_array().cloned().unwrap_or_default() {
            let (Some(id), Some(label), Some(enc), Some(added)) = (k["id"].as_str(), k["label"].as_str(), k["enc"].as_str(), k["addedAt"].as_str()) else { continue };
            match self.codec.decrypt(enc) {
                Ok((value, again)) => {
                    resave |= again;
                    let provider = k["provider"].as_str().and_then(ProviderId::parse).unwrap_or(ProviderId::Google);
                    self.keys.push(StoredKey { id: id.into(), provider, label: label.into(), value, added_at: added.into() });
                }
                Err(_) => LOG.error(format!("Không giải mã được {label} (file được tạo trên máy/tài khoản Windows khác?). Hãy nhập lại key.")),
            }
        }
        resave
    }

    fn save(&self) {
        let data = json!({
            "codec": self.codec.name(),
            "keys": self.keys.iter().map(|k| json!({ "id": k.id, "provider": k.provider, "label": k.label, "enc": self.codec.encrypt(&k.value), "addedAt": k.added_at })).collect::<Vec<_>>(),
        });
        let _ = crate::util::write_atomic(&self.file, serde_json::to_string_pretty(&data).unwrap_or_default().as_bytes());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&self.file, std::fs::Permissions::from_mode(0o600));
        }
    }
}

/// "AIza…abcd" — 4 ký tự đầu và cuối.
pub fn mask_key(v: &str) -> String {
    let chars: Vec<char> = v.chars().collect();
    let head: String = chars.iter().take(4).collect();
    let tail: String = chars[chars.len().saturating_sub(4)..].iter().collect();
    format!("{head}…{tail}")
}
