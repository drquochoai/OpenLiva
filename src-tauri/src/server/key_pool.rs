// Nhiều API key, xoay vòng khi lỗi.
//  - Luôn dùng key hiện tại; key lỗi → key kế tiếp (ưu tiên key không đang nghỉ); hết danh sách → quay lại.
//  - Một yêu cầu thử tối đa `max_rounds` vòng. Không bao giờ log nội dung key, chỉ nhãn "key#N".

use std::collections::HashMap;
use std::future::Future;
use std::sync::Arc;

use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde::Serialize;

use super::errors::{describe, Failure, Res};
use crate::util::now_ms;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KeyEntry {
    pub label: String,
    pub value: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    pub label: String,
    pub active: bool,
    pub failures: u32,
    pub last_error: Option<String>,
    pub cooling_down_ms: i64,
}

pub type RotateHook = Arc<dyn Fn(&str, &str, &str) + Send + Sync>;

struct Inner {
    keys: Vec<KeyEntry>,
    current: usize,
    failures: Vec<u32>,
    last_errors: Vec<Option<String>>,
    cooldown_until: Vec<i64>,
}

pub struct KeyPool {
    inner: Mutex<Inner>,
    max_rounds: usize,
    cooldown_ms: i64,
    on_rotate: Mutex<Option<RotateHook>>,
}

impl KeyPool {
    pub fn new(keys: Vec<KeyEntry>, max_rounds: usize, cooldown_ms: i64) -> Self {
        let n = keys.len();
        KeyPool {
            inner: Mutex::new(Inner { keys, current: 0, failures: vec![0; n], last_errors: vec![None; n], cooldown_until: vec![0; n] }),
            max_rounds: max_rounds.max(1),
            cooldown_ms: cooldown_ms.max(0),
            on_rotate: Mutex::new(None),
        }
    }

    pub fn set_on_rotate(&self, hook: RotateHook) {
        *self.on_rotate.lock() = Some(hook);
    }

    pub fn entries(&self) -> Vec<KeyEntry> {
        self.inner.lock().keys.clone()
    }

    pub fn size(&self) -> usize {
        self.inner.lock().keys.len()
    }

    pub fn replace_keys(&self, keys: Vec<KeyEntry>) {
        let mut g = self.inner.lock();
        let old: HashMap<String, usize> = g.keys.iter().enumerate().map(|(i, k)| (k.value.clone(), i)).collect();
        g.failures = keys.iter().map(|k| old.get(&k.value).map(|&i| g.failures[i]).unwrap_or(0)).collect();
        g.last_errors = keys.iter().map(|k| old.get(&k.value).and_then(|&i| g.last_errors[i].clone())).collect();
        g.cooldown_until = keys.iter().map(|k| old.get(&k.value).map(|&i| g.cooldown_until[i]).unwrap_or(0)).collect();
        g.keys = keys;
        g.current = 0;
    }

    pub fn current_key(&self) -> Res<KeyEntry> {
        let g = self.inner.lock();
        g.keys.get(g.current).cloned().ok_or_else(Failure::no_api_key)
    }

    pub fn report_failure(&self, label: &str, error: &Failure) -> Res<KeyEntry> {
        let desc = describe(error);
        let rotated = {
            let mut g = self.inner.lock();
            let Some(idx) = g.keys.iter().position(|k| k.label == label) else {
                drop(g);
                return self.current_key();
            };
            g.failures[idx] += 1;
            g.last_errors[idx] = Some(desc.clone());
            g.cooldown_until[idx] = now_ms() + self.cooldown_ms;
            if idx == g.current && g.keys.len() > 1 {
                let next = pick_next(&g, idx);
                let r = (g.keys[idx].label.clone(), g.keys[next].label.clone());
                g.current = next;
                Some(r)
            } else {
                None
            }
        };
        if let Some((from, to)) = rotated {
            let hook = self.on_rotate.lock().clone();
            if let Some(h) = hook {
                h(&from, &to, &desc);
            }
        }
        self.current_key()
    }

    pub fn report_success(&self, label: &str) {
        let mut g = self.inner.lock();
        if let Some(idx) = g.keys.iter().position(|k| k.label == label) {
            g.last_errors[idx] = None;
        }
    }

    /// Chạy `f` với key hiện tại; lỗi → xoay key và thử lại (tối đa `max_rounds` vòng).
    pub async fn run<T, F, Fut>(&self, mut f: F, should_rotate: impl Fn(&Failure) -> bool) -> Res<T>
    where
        F: FnMut(KeyEntry) -> Fut,
        Fut: Future<Output = Res<T>>,
    {
        let n = self.size();
        if n == 0 {
            return Err(Failure::no_api_key());
        }
        let max_attempts = n * self.max_rounds;
        let mut last: Option<Failure> = None;
        for _ in 0..max_attempts {
            let key = self.current_key()?;
            match f(key.clone()).await {
                Ok(v) => {
                    self.report_success(&key.label);
                    return Ok(v);
                }
                Err(e) => {
                    if !should_rotate(&e) {
                        return Err(e);
                    }
                    self.report_failure(&key.label, &e)?;
                    last = Some(e);
                }
            }
        }
        let last_desc = last.as_ref().map(describe).unwrap_or_default();
        let mut err = Failure::new("AllKeysFailedError", format!("Tất cả API key đều lỗi sau {max_attempts} lần thử. Lỗi cuối: {last_desc}"));
        if let Some(l) = last {
            err.status = l.status;
            err.code = l.code.clone();
            err.cause = Some(Box::new(l));
        }
        Err(err)
    }

    pub fn status(&self) -> Vec<KeyStatus> {
        let g = self.inner.lock();
        let now = now_ms();
        g.keys
            .iter()
            .enumerate()
            .map(|(i, k)| KeyStatus { label: k.label.clone(), active: i == g.current, failures: g.failures[i], last_error: g.last_errors[i].clone(), cooling_down_ms: (g.cooldown_until[i] - now).max(0) })
            .collect()
    }
}

fn pick_next(g: &Inner, from: usize) -> usize {
    let n = g.keys.len();
    let now = now_ms();
    for step in 1..n {
        let i = (from + step) % n;
        if g.cooldown_until[i] <= now {
            return i;
        }
    }
    (from + 1) % n
}

static R1: Lazy<Regex> = Lazy::new(|| Regex::new(r"AIza[0-9A-Za-z_-]{20,}").unwrap());
static R2: Lazy<Regex> = Lazy::new(|| Regex::new(r"AQ.[A-Za-z0-9._-]{10,}").unwrap());
static R3: Lazy<Regex> = Lazy::new(|| Regex::new(r"sk-[A-Za-z0-9_-]{16,}").unwrap());
static R4: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)(Bearer\s+)[A-Za-z0-9._-]{12,}").unwrap());
static R5: Lazy<Regex> = Lazy::new(|| Regex::new(r#"(?i)([?&](?:key|api_key|access_token)=)[^&\s"']+"#).unwrap());

/// Che các chuỗi giống API key và tham số key= trong URL.
pub fn redact_secrets(text: &str) -> String {
    let s = R1.replace_all(text, "AIza***");
    let s = R2.replace_all(&s, "AQ.***");
    let s = R3.replace_all(&s, "sk-***");
    let s = R4.replace_all(&s, "${1}***");
    R5.replace_all(&s, "${1}***").into_owned()
}

/// Đọc key từ biến môi trường: <PREFIX>_API_KEY_1.., <PREFIX>_API_KEYS (phẩy), <PREFIX>_API_KEY.
pub fn load_keys_from_env(env: &HashMap<String, String>, prefix: &str, label_prefix: &str) -> Vec<KeyEntry> {
    let mut out: Vec<KeyEntry> = Vec::new();
    let mut add = |value: Option<&String>, label: String| {
        let Some(v) = value.map(|s| s.trim().to_string()) else { return };
        if v.is_empty() || out.iter().any(|k| k.value == v) {
            return;
        }
        out.push(KeyEntry { label, value: v });
    };
    let re = Regex::new(&format!(r"^{prefix}_API_KEY_(\d+)$")).unwrap();
    let mut numbered: Vec<(String, u64)> = env.keys().filter_map(|name| re.captures(name).map(|c| (name.clone(), c[1].parse::<u64>().unwrap_or(0)))).collect();
    numbered.sort_by_key(|x| x.1);
    for (name, n) in numbered {
        add(env.get(&name), format!("{label_prefix}#{n}"));
    }
    if let Some(list) = env.get(&format!("{prefix}_API_KEYS")) {
        for (i, v) in list.split(',').enumerate() {
            add(Some(&v.to_string()), format!("{label_prefix}s[{}]", i + 1));
        }
    }
    add(env.get(&format!("{prefix}_API_KEY")), format!("{prefix}_API_KEY"));
    if prefix == "GEMINI" {
        add(env.get("GOOGLE_API_KEY"), "GOOGLE_API_KEY".into());
    }
    out
}
