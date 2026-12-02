// Điều phối hạn mức miễn phí cho dịch chữ: chọn ô (API key × model) còn lượt cho TỪNG câu.
//  - 429 "PerDay" → ô hết lượt tới hết ngày (giờ Thái Bình Dương); 429 khác → nghỉ 60 s;
//  - key sai/bị khóa → mọi ô của key nghỉ 10 phút; model không tồn tại → tắt tới hết ngày;
//  - lỗi tạm thời → nghỉ 15 s → 1 phút → 5 phút → 15 phút; lỗi do chính câu → báo lỗi luôn.
// Không ghi key ra đĩa/log: chỉ nhãn + dấu vân tay sha256 rút gọn.

use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use futures_util::stream::{FuturesUnordered, StreamExt};
use once_cell::sync::Lazy;
use parking_lot::Mutex;
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::errors::{describe, Failure, Res};
use super::key_pool::KeyEntry;
use super::logger::Logger;
use crate::shared::text_models::{TextProvider, TextRotationOrder, TextRouting};
use crate::util::{now_ms, trunc};

const LOG: Logger = Logger::new("quota");
pub const TRANSIENT_BACKOFF_MS: [i64; 4] = [15_000, 60_000, 300_000, 900_000];

/// Ngày theo giờ Thái Bình Dương (America/Los_Angeles, quy tắc giờ mùa hè của Mỹ).
pub fn pacific_day(ms: i64) -> String {
    use chrono::{Datelike, Duration as CD, NaiveDate, TimeZone, Utc, Weekday};
    let utc = Utc.timestamp_millis_opt(ms).single().unwrap_or_else(Utc::now);
    let y = utc.year();
    let nth_sunday = |month: u32, n: u32| -> NaiveDate {
        let first = NaiveDate::from_ymd_opt(y, month, 1).unwrap();
        let offset = (7 + Weekday::Sun.num_days_from_monday() as i64 - first.weekday().num_days_from_monday() as i64) % 7;
        first + CD::days(offset + 7 * (n as i64 - 1))
    };
    // Bắt đầu: Chủ nhật thứ 2 tháng 3, 02:00 PST = 10:00 UTC. Kết thúc: Chủ nhật đầu tháng 11, 02:00 PDT = 09:00 UTC.
    let start = Utc.from_utc_datetime(&nth_sunday(3, 2).and_hms_opt(10, 0, 0).unwrap());
    let end = Utc.from_utc_datetime(&nth_sunday(11, 1).and_hms_opt(9, 0, 0).unwrap());
    let offset_h = if utc >= start && utc < end { -7 } else { -8 };
    (utc + CD::hours(offset_h)).format("%Y-%m-%d").to_string()
}

fn fp(k: &KeyEntry) -> String {
    let h = Sha256::digest(k.value.as_bytes());
    hex::encode(h)[..12].to_string()
}

#[derive(Default, Clone)]
struct Slot {
    used: f64,
    minute: Vec<i64>,
    tokens: Vec<(i64, f64, u64)>,
    exhausted_day: Option<String>,
    cool_until: i64,
    last_error: Option<String>,
    fails: usize,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum FailureKind {
    Day,
    Minute,
    Key,
    Model,
    Transient,
    Request,
}

pub fn classify_error(err: &Failure) -> FailureKind {
    static INSUFF: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)insufficient_quota|exceeded your current quota").unwrap());
    static QUOTA: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)RESOURCE_EXHAUSTED|quota|rate limit").unwrap());
    static DAY: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)per ?day|PerDay|daily").unwrap());
    static KEY: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)API[_ ]KEY[_ ]INVALID|API key not valid|PERMISSION_DENIED|API key expired|billing").unwrap());
    static MODEL: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)not found|model_not_found|does not exist|is not supported for generateContent|unknown model").unwrap());
    static SYS: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)developer instruction|system instruction").unwrap());
    let status = err.status;
    let msg = describe(err);
    if INSUFF.is_match(&msg) {
        return FailureKind::Key;
    }
    if status == Some(429) || QUOTA.is_match(&msg) {
        return if DAY.is_match(&msg) { FailureKind::Day } else { FailureKind::Minute };
    }
    if KEY.is_match(&msg) || status == Some(401) || status == Some(403) {
        return FailureKind::Key;
    }
    if status == Some(404) || MODEL.is_match(&msg) {
        return FailureKind::Model;
    }
    if status == Some(400) && !SYS.is_match(&msg) {
        return FailureKind::Request;
    }
    FailureKind::Transient
}

pub type KeysFn = Arc<dyn Fn(TextProvider) -> Vec<KeyEntry> + Send + Sync>;
pub type RoutingFn = Arc<dyn Fn() -> TextRouting + Send + Sync>;

struct Row {
    key: KeyEntry,
    model: String,
    provider: TextProvider,
    rpd: f64,
    rpm: f64,
    tpm: f64,
}

struct State {
    slots: HashMap<String, Slot>,
    day: String,
    last_pick: String,
    avg_tokens: f64,
    save_pending: bool,
    tok_seq: u64,
}

pub struct QuotaRouter {
    get_keys: KeysFn,
    get_routing: RoutingFn,
    dir: Option<PathBuf>,
    st: Mutex<State>,
}

pub struct Picked {
    pub key: KeyEntry,
    pub model: String,
    pub provider: TextProvider,
}

pub struct RunOptions {
    pub est_tokens: f64,
    pub max_attempts: usize,
    pub hedge_ms: u64,
    pub deadline_ms: u64,
}

pub type Attempt<T> = Pin<Box<dyn Future<Output = Res<T>> + Send>>;

impl QuotaRouter {
    pub fn new(get_keys: KeysFn, get_routing: RoutingFn, dir: Option<PathBuf>) -> Arc<Self> {
        let r = Arc::new(QuotaRouter { get_keys, get_routing, dir, st: Mutex::new(State { slots: HashMap::new(), day: pacific_day(now_ms()), last_pick: String::new(), avg_tokens: 0.0, save_pending: false, tok_seq: 0 }) });
        r.load();
        r
    }

    fn order(&self) -> Vec<Row> {
        let r = (self.get_routing)();
        let all: Vec<_> = r.models.iter().filter(|m| m.enabled && !m.id.trim().is_empty()).collect();
        let mut providers: Vec<TextProvider> = Vec::new();
        for m in &all {
            if !providers.contains(&m.provider()) {
                providers.push(m.provider());
            }
        }
        let mut out = Vec::new();
        for p in providers {
            let models: Vec<_> = all.iter().filter(|m| m.provider() == p).collect();
            let keys = (self.get_keys)(p);
            let row = |k: &KeyEntry, m: &crate::shared::text_models::TextModelCfg| Row { key: k.clone(), model: m.id.clone(), provider: p, rpd: m.rpd, rpm: m.rpm, tpm: m.tpm };
            if r.order == TextRotationOrder::ModelFirst {
                for m in &models {
                    for k in &keys {
                        out.push(row(k, m));
                    }
                }
            } else {
                for k in &keys {
                    for m in &models {
                        out.push(row(k, m));
                    }
                }
            }
        }
        out
    }

    pub fn has_slots(&self, provider: Option<TextProvider>) -> bool {
        self.order().iter().any(|o| provider.map(|p| p == o.provider).unwrap_or(true))
    }

    fn roll_day(st: &mut State) {
        let d = pacific_day(now_ms());
        if d == st.day {
            return;
        }
        st.day = d.clone();
        st.slots.clear();
        LOG.info(format!("Sang ngày hạn mức mới ({d}, giờ Thái Bình Dương): mọi model dịch chữ có lại đủ lượt miễn phí."));
    }

    fn slot<'a>(st: &'a mut State, key: &KeyEntry, model: &str) -> &'a mut Slot {
        Self::roll_day(st);
        st.slots.entry(format!("{}|{}", fp(key), model)).or_default()
    }

    fn minute_tokens(s: &mut Slot, t: i64) -> f64 {
        s.tokens.retain(|x| t - x.0 < 60_000);
        s.tokens.iter().map(|x| x.1).sum()
    }

    fn state_of(day: &str, s: &mut Slot, rpd: f64, rpm: f64, tpm: f64, t: i64, need: f64) -> &'static str {
        if s.exhausted_day.as_deref() == Some(day) || s.used >= rpd {
            return "exhausted";
        }
        if s.cool_until > t {
            return "cooling";
        }
        s.minute.retain(|x| t - x < 60_000);
        if s.minute.len() as f64 >= rpm {
            return "busy";
        }
        if Self::minute_tokens(s, t) + need > tpm {
            return "busy";
        }
        "ok"
    }

    pub fn pick(&self, skip: &HashSet<String>, need: f64) -> Option<Picked> {
        let t = now_ms();
        let order = self.order();
        let mut st = self.st.lock();
        for o in order {
            let id = format!("{}|{}", o.key.label, o.model);
            if skip.contains(&id) {
                continue;
            }
            let day = { Self::roll_day(&mut st); st.day.clone() };
            let s = Self::slot(&mut st, &o.key, &o.model);
            if Self::state_of(&day, s, o.rpd, o.rpm, o.tpm, t, need) == "ok" {
                return Some(Picked { key: o.key, model: o.model, provider: o.provider });
            }
        }
        None
    }

    /// Chạy một yêu cầu dịch: chọn ô còn lượt; lỗi hạn mức/key/model/tạm thời → ô khác. Ô chậm quá `hedge_ms` →
    /// gửi song song ô kế tiếp, bản nào về trước dùng bản đó. Trả (kết quả, model, nhãn key, nhà cung cấp).
    pub async fn run<T: Send + 'static>(
        self: &Arc<Self>,
        f: impl Fn(KeyEntry, String, TextProvider) -> Attempt<T>,
        tokens_of: impl Fn(&T) -> f64,
        opts: RunOptions,
    ) -> Res<(T, String, String, TextProvider)> {
        let mut tried: HashSet<String> = HashSet::new();
        let need = opts.est_tokens.max(self.st.lock().avg_tokens.round());
        let mut attempts = 0usize;
        let mut last_error: Option<Failure> = None;
        type Fut<T> = Pin<Box<dyn Future<Output = (Res<T>, KeyEntry, String, TextProvider, u64)> + Send>>;
        let mut inflight: FuturesUnordered<Fut<T>> = FuturesUnordered::new();

        let launch = |tried: &mut HashSet<String>, attempts: &mut usize, inflight: &mut FuturesUnordered<Fut<T>>| -> bool {
            if *attempts >= opts.max_attempts {
                return false;
            }
            let Some(p) = self.pick(tried, need) else { return false };
            *attempts += 1;
            let id = format!("{}|{}", p.key.label, p.model);
            tried.insert(id.clone());
            let tok_id = {
                let mut st = self.st.lock();
                if id != st.last_pick {
                    if !st.last_pick.is_empty() {
                        LOG.info(format!("Dịch chữ chuyển sang {} · {}", p.model, p.key.label));
                    }
                    st.last_pick = id;
                }
                st.tok_seq += 1;
                let seq = st.tok_seq;
                let s = Self::slot(&mut st, &p.key, &p.model);
                let t = now_ms();
                s.minute.push(t);
                s.tokens.push((t, need, seq));
                seq
            };
            let fut = f(p.key.clone(), p.model.clone(), p.provider);
            let (k, m, pr) = (p.key, p.model, p.provider);
            inflight.push(Box::pin(async move { (fut.await, k, m, pr, tok_id) }));
            true
        };

        if !launch(&mut tried, &mut attempts, &mut inflight) {
            return Err(all_busy(None));
        }
        let deadline = tokio::time::Instant::now() + Duration::from_millis(if opts.deadline_ms > 0 { opts.deadline_ms } else { 86_400_000 });
        let mut hedge_at = if opts.hedge_ms > 0 { Some(tokio::time::Instant::now() + Duration::from_millis(opts.hedge_ms)) } else { None };
        loop {
            tokio::select! {
                Some((res, key, model, provider, tok_id)) = inflight.next() => {
                    match res {
                        Ok(r) => {
                            let real = tokens_of(&r);
                            {
                                let mut st = self.st.lock();
                                if real > 0.0 {
                                    st.avg_tokens = if st.avg_tokens > 0.0 { st.avg_tokens * 0.8 + real * 0.2 } else { real };
                                }
                                let s = Self::slot(&mut st, &key, &model);
                                if real > 0.0 {
                                    if let Some(t) = s.tokens.iter_mut().find(|x| x.2 == tok_id) { t.1 = real; }
                                }
                                s.used += 1.0;
                                s.last_error = None;
                                s.fails = 0;
                            }
                            self.schedule_save();
                            return Ok((r, model, key.label, provider));
                        }
                        Err(err) => {
                            let kind = classify_error(&err);
                            let le = trunc(&describe(&err), 200);
                            {
                                let mut st = self.st.lock();
                                Self::slot(&mut st, &key, &model).last_error = Some(le.clone());
                            }
                            if kind == FailureKind::Request {
                                last_error = Some(err.clone());
                                if inflight.is_empty() { return Err(err); }
                                continue;
                            }
                            last_error = Some(err);
                            self.mark_failure(&key, &model, kind, &le);
                            if launch(&mut tried, &mut attempts, &mut inflight) {
                                hedge_at = if opts.hedge_ms > 0 { Some(tokio::time::Instant::now() + Duration::from_millis(opts.hedge_ms)) } else { None };
                            } else if inflight.is_empty() {
                                return Err(all_busy(last_error.as_ref()));
                            }
                        }
                    }
                }
                _ = sleep_opt(hedge_at) => {
                    hedge_at = None;
                    if launch(&mut tried, &mut attempts, &mut inflight) && opts.hedge_ms > 0 {
                        hedge_at = Some(tokio::time::Instant::now() + Duration::from_millis(opts.hedge_ms));
                    }
                }
                _ = tokio::time::sleep_until(deadline) => {
                    let why = last_error.as_ref().map(|e| format!(" Lỗi cuối: {}", describe(e))).unwrap_or_default();
                    return Err(Failure::msg(format!("Quá {} s chưa dịch xong (đã thử {} ô) → bỏ câu này để các câu sau không bị kẹt.{}", (opts.deadline_ms as f64 / 1000.0).round(), attempts, why)));
                }
            }
        }
    }

    pub fn mark_failure(&self, key: &KeyEntry, model: &str, kind: FailureKind, reason: &str) {
        let t = now_ms();
        let models: Vec<String> = (self.get_routing)().models.iter().map(|m| m.id.clone()).collect();
        let mut st = self.st.lock();
        let day = st.day.clone();
        match kind {
            FailureKind::Day => {
                Self::slot(&mut st, key, model).exhausted_day = Some(day);
                LOG.warn(format!("{} đã HẾT lượt miễn phí hôm nay của {} → dùng ô kế tiếp.", key.label, model));
            }
            FailureKind::Model => {
                Self::slot(&mut st, key, model).exhausted_day = Some(day);
                LOG.warn(format!("Model {} không dùng được với {} (không tồn tại / không hỗ trợ) → bỏ qua tới hết ngày.", model, key.label));
            }
            FailureKind::Key => {
                for m in &models {
                    Self::slot(&mut st, key, m).cool_until = t + 10 * 60_000;
                }
                let r = if reason.is_empty() { String::new() } else { format!(": {}", trunc(reason, 120)) };
                LOG.warn(format!("{} bị từ chối (key sai/hết hạn/không có quyền/hết số dư{r}) → tạm bỏ key này 10 phút cho dịch chữ.", key.label));
            }
            FailureKind::Minute => Self::slot(&mut st, key, model).cool_until = t + 60_000,
            _ => {
                let s = Self::slot(&mut st, key, model);
                s.fails += 1;
                let ms = TRANSIENT_BACKOFF_MS[s.fails.min(TRANSIENT_BACKOFF_MS.len()) - 1];
                s.cool_until = t + ms;
                let rest = if ms >= 60_000 { format!("{} phút", ms / 60_000) } else { format!("{} s", ms / 1000) };
                let r = if reason.is_empty() { String::new() } else { format!(": {}", trunc(reason, 120)) };
                LOG.warn(format!("{} · {} lỗi tạm thời (lần {} liên tiếp{r}) → nghỉ {rest}, dùng ô khác.", model, key.label, s.fails));
            }
        }
        drop(st);
        self.schedule_save();
    }

    pub fn status(&self) -> Value {
        let t = now_ms();
        let r = (self.get_routing)();
        let mut providers: Vec<TextProvider> = Vec::new();
        for m in &r.models {
            if !providers.contains(&m.provider()) {
                providers.push(m.provider());
            }
        }
        let mut total_left = 0.0;
        let mut keys_out = Vec::new();
        for p in providers {
            for k in (self.get_keys)(p) {
                let mut slots = Vec::new();
                for m in r.models.iter().filter(|m| m.provider() == p) {
                    let mut st = self.st.lock();
                    let day = { Self::roll_day(&mut st); st.day.clone() };
                    let s = Self::slot(&mut st, &k, &m.id);
                    let state = if m.enabled { Self::state_of(&day, s, m.rpd, m.rpm, m.tpm, t, 0.0) } else { "off" };
                    if m.enabled && state != "exhausted" {
                        total_left += (m.rpd - s.used).max(0.0);
                    }
                    let mt = Self::minute_tokens(s, t);
                    slots.push(json!({ "model": m.id, "used": s.used, "rpd": m.rpd, "minuteUsed": s.minute.len(), "rpm": m.rpm, "minuteTokens": mt, "tpm": m.tpm, "state": state, "lastError": s.last_error }));
                }
                keys_out.push(json!({ "label": k.label, "provider": p.as_str(), "slots": slots }));
            }
        }
        let n = self.pick(&HashSet::new(), 0.0);
        let day = self.st.lock().day.clone();
        json!({
            "day": day,
            "order": r.order,
            "keys": keys_out,
            "next": n.map(|n| json!({ "key": n.key.label, "model": n.model })),
            "totalLeft": total_left,
        })
    }

    fn file(&self, day: &str) -> Option<PathBuf> {
        self.dir.as_ref().map(|d| d.join(format!("text-quota-{day}.json")))
    }

    fn load(&self) {
        let mut st = self.st.lock();
        let Some(f) = self.file(&st.day) else { return };
        let Ok(text) = std::fs::read_to_string(f) else { return };
        let Ok(Value::Object(j)) = serde_json::from_str::<Value>(&text) else { return };
        let day = st.day.clone();
        for (id, v) in j {
            let used = v["used"].as_f64().unwrap_or(0.0).trunc();
            let ex = v["exhausted"].as_bool().unwrap_or(false);
            st.slots.insert(id, Slot { used, exhausted_day: if ex { Some(day.clone()) } else { None }, ..Default::default() });
        }
    }

    /// File nhỏ (vài chục dòng) → ghi ngay, không cần hẹn giờ gộp như bản JS.
    fn schedule_save(&self) {
        if self.dir.is_some() {
            self.flush();
        }
    }

    pub fn flush(&self) {
        let mut st = self.st.lock();
        st.save_pending = false;
        let Some(f) = self.file(&st.day) else { return };
        let day = st.day.clone();
        let mut out = serde_json::Map::new();
        for (id, s) in &st.slots {
            if s.used > 0.0 || s.exhausted_day.is_some() {
                out.insert(id.clone(), json!({ "used": s.used as i64, "exhausted": s.exhausted_day.as_deref() == Some(day.as_str()) }));
            }
        }
        drop(st);
        if let Some(p) = f.parent() {
            let _ = std::fs::create_dir_all(p);
        }
        if let Err(e) = std::fs::write(&f, Value::Object(out).to_string()) {
            LOG.warn(format!("Không lưu được bộ đếm hạn mức: {e}"));
        }
    }
}

fn all_busy(last: Option<&Failure>) -> Failure {
    let tail = last.map(|e| format!(" Lỗi cuối: {}", describe(e))).unwrap_or_default();
    Failure::new("AllSlotsBusyError", format!("Hết ô dịch chữ còn lượt (mọi key × model đều hết hạn mức hoặc đang nghỉ).{tail}").trim().to_string())
}

async fn sleep_opt(t: Option<tokio::time::Instant>) {
    match t {
        Some(t) => tokio::time::sleep_until(t).await,
        None => std::future::pending::<()>().await,
    }
}
