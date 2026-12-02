// Sổ ghi mức dùng data/usage/usage-YYYY-MM.jsonl.
// Chỉ ghi SỐ LIỆU — không ghi lời nói hay bản dịch.

use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::util::{local_day, now_ms, parse_iso, round_to};

pub const COUNTER_KEYS: [&str; 9] = ["audio_sent_s", "audio_skipped_s", "live_in", "live_out", "tr_req", "tr_in", "tr_out", "passthrough", "usd"];

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct UsageCounters {
    #[serde(default)]
    pub audio_sent_s: f64,
    #[serde(default)]
    pub audio_skipped_s: f64,
    #[serde(default)]
    pub live_in: f64,
    #[serde(default)]
    pub live_out: f64,
    #[serde(default)]
    pub tr_req: f64,
    #[serde(default)]
    pub tr_in: f64,
    #[serde(default)]
    pub tr_out: f64,
    #[serde(default)]
    pub passthrough: f64,
    #[serde(default)]
    pub usd: f64,
}

impl UsageCounters {
    fn zip(&self, b: &UsageCounters, f: impl Fn(f64, f64, i32) -> f64) -> UsageCounters {
        UsageCounters {
            audio_sent_s: f(self.audio_sent_s, b.audio_sent_s, 1),
            audio_skipped_s: f(self.audio_skipped_s, b.audio_skipped_s, 1),
            live_in: f(self.live_in, b.live_in, 1),
            live_out: f(self.live_out, b.live_out, 1),
            tr_req: f(self.tr_req, b.tr_req, 1),
            tr_in: f(self.tr_in, b.tr_in, 1),
            tr_out: f(self.tr_out, b.tr_out, 1),
            passthrough: f(self.passthrough, b.passthrough, 1),
            usd: f(self.usd, b.usd, 6),
        }
    }
    pub fn add(&self, b: &UsageCounters) -> UsageCounters {
        self.zip(b, |x, y, d| round_to(x + y, d))
    }
    pub fn diff(&self, b: &UsageCounters) -> UsageCounters {
        self.zip(b, |x, y, d| round_to(x - y, d))
    }
    pub fn to_json(&self) -> serde_json::Map<String, Value> {
        match serde_json::to_value(self) {
            Ok(Value::Object(m)) => m,
            _ => Default::default(),
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct KeyUsage {
    pub provider: String,
    pub label: String,
    pub masked: String,
    pub live_in: f64,
    pub live_out: f64,
    pub tr_req: f64,
    pub tr_in: f64,
    pub tr_out: f64,
    pub audio_s: f64,
    pub usd: f64,
}

impl KeyUsage {
    fn tokens(&self) -> f64 {
        self.live_in + self.live_out + self.tr_in + self.tr_out
    }
}

pub struct UsageLedger {
    pub dir: PathBuf,
}

impl UsageLedger {
    pub fn new(data_dir: &Path) -> Self {
        let dir = data_dir.join("usage");
        let _ = std::fs::create_dir_all(&dir);
        UsageLedger { dir }
    }

    pub fn append(&self, rec: &Value) {
        let d = crate::util::local(now_ms());
        let file = self.dir.join(format!("usage-{}.jsonl", d.format("%Y-%m")));
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
            let _ = writeln!(f, "{}", crate::util::to_js_string(rec));
        }
    }

    pub fn read(&self, days: f64) -> Vec<Value> {
        let since = now_ms() as f64 - days * 86_400_000.0;
        let mut out = Vec::new();
        let re = regex::Regex::new(r"^usage-\d{4}-\d{2}\.jsonl$").unwrap();
        let mut files: Vec<String> = std::fs::read_dir(&self.dir).map(|rd| rd.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| re.is_match(n)).collect()).unwrap_or_default();
        files.sort();
        for f in files {
            let Ok(text) = std::fs::read_to_string(self.dir.join(&f)) else { continue };
            for line in text.split('\n') {
                if line.trim().is_empty() {
                    continue;
                }
                let Ok(r) = serde_json::from_str::<Value>(line) else { continue };
                let ts = if r["t"] == "session" { r["ended"].as_str() } else { r["ts"].as_str() };
                if let Some(t) = ts.and_then(parse_iso) {
                    if t as f64 >= since {
                        out.push(r);
                    }
                }
            }
        }
        out
    }

    pub fn report(&self, days: f64) -> Value {
        let recs = self.read(days);
        let mut sessions: Vec<Value> = recs.iter().filter(|r| r["t"] == "session").cloned().collect();
        sessions.sort_by(|a, b| b["ended"].as_str().unwrap_or("").cmp(a["ended"].as_str().unwrap_or("")));
        let mut by_day: Vec<(String, UsageCounters, f64, f64)> = Vec::new();
        let mut total = UsageCounters::default();
        let (mut total_sessions, mut total_dur) = (0.0, 0.0);
        for s in &sessions {
            let c: UsageCounters = serde_json::from_value(s.clone()).unwrap_or_default();
            let dur = s["duration_s"].as_f64().unwrap_or(0.0);
            let day = s["started"].as_str().and_then(parse_iso).map(local_day).unwrap_or_default();
            match by_day.iter_mut().find(|d| d.0 == day) {
                Some(d) => {
                    d.1 = d.1.add(&c);
                    d.2 += 1.0;
                    d.3 += dur;
                }
                None => by_day.push((day, UsageCounters::default().add(&c), 1.0, dur)),
            }
            total = total.add(&c);
            total_sessions += 1.0;
            total_dur += dur;
        }
        by_day.sort_by(|a, b| b.0.cmp(&a.0));
        let days_json: Vec<Value> = by_day
            .into_iter()
            .map(|(day, c, n, dur)| {
                let mut m = c.to_json();
                m.insert("day".into(), json!(day));
                m.insert("sessions".into(), json!(n));
                m.insert("duration_s".into(), json!(dur));
                Value::Object(m)
            })
            .collect();
        let mut tot = total.to_json();
        tot.insert("sessions".into(), json!(total_sessions));
        tot.insert("duration_s".into(), json!(total_dur));
        let minutes: Vec<Value> = {
            let all: Vec<&Value> = recs.iter().filter(|r| r["t"] == "minute").collect();
            all[all.len().saturating_sub(240)..].iter().map(|v| (*v).clone()).collect()
        };
        let without = sessions.iter().filter(|s| s.get("keys").is_none()).count();
        json!({
            "keys": key_totals(&sessions),
            "sessions": sessions,
            "days": days_json,
            "total": tot,
            "minutes": minutes,
            "sessions_without_keys": without,
            "file_dir": self.dir.to_string_lossy(),
        })
    }

    pub fn csv(&self, days: f64) -> String {
        let cols = ["id", "started", "ended", "duration_s", "mode", "targets", "source", "models", "audio_sent_s", "audio_skipped_s", "live_in", "live_out", "tr_req", "tr_in", "tr_out", "passthrough", "usd", "peak_viewers", "peak_listeners", "stop_reason", "keys"];
        let rep = self.report(days);
        let mut lines = vec![cols.join(",")];
        for s in rep["sessions"].as_array().cloned().unwrap_or_default() {
            let row: Vec<String> = cols
                .iter()
                .map(|c| {
                    let str = if *c == "keys" {
                        let ks: Vec<KeyUsage> = serde_json::from_value(s["keys"].clone()).unwrap_or_default();
                        ks.iter()
                            .map(|k| {
                                let t = k.tokens();
                                format!("{}:{}=${:.4}{}", k.provider, k.label, k.usd, if t != 0.0 { format!(" ({} tok)", crate::util::num_str(t)) } else { String::new() })
                            })
                            .collect::<Vec<_>>()
                            .join("; ")
                    } else {
                        js_string(&s[*c])
                    };
                    if str.contains(['"', ',', '\n']) {
                        format!("\"{}\"", str.replace('"', "\"\""))
                    } else {
                        str
                    }
                })
                .collect();
            lines.push(row.join(","));
        }
        lines.join("\r\n") + "\r\n"
    }
}

/// `String(v)` của JS cho giá trị JSON (mảng nối bằng dấu cách ở đây như bản gốc).
fn js_string(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Number(n) => crate::util::num_str(n.as_f64().unwrap_or(0.0)),
        Value::Bool(b) => b.to_string(),
        Value::Array(a) => a.iter().map(js_string).collect::<Vec<_>>().join(" "),
        Value::Object(_) => "[object Object]".into(),
    }
}

pub fn key_totals(sessions: &[Value]) -> Vec<Value> {
    let mut by: Vec<(String, KeyUsage, f64, String)> = Vec::new();
    for s in sessions {
        let ended = s["ended"].as_str().unwrap_or("").to_string();
        let ks: Vec<KeyUsage> = serde_json::from_value(s["keys"].clone()).unwrap_or_default();
        for k in ks {
            let id = format!("{}|{}", k.provider, k.label);
            let i = match by.iter().position(|x| x.0 == id) {
                Some(i) => i,
                None => {
                    by.push((id, KeyUsage { provider: k.provider.clone(), label: k.label.clone(), masked: k.masked.clone(), ..Default::default() }, 0.0, String::new()));
                    by.len() - 1
                }
            };
            let t = &mut by[i];
            t.1.live_in += k.live_in;
            t.1.live_out += k.live_out;
            t.1.tr_req += k.tr_req;
            t.1.tr_in += k.tr_in;
            t.1.tr_out += k.tr_out;
            t.1.audio_s = round_to(t.1.audio_s + k.audio_s, 1);
            t.1.usd = round_to(t.1.usd + k.usd, 6);
            t.2 += 1.0;
            if !k.masked.is_empty() {
                t.1.masked = k.masked.clone();
            }
            if ended > t.3 {
                t.3 = ended.clone();
            }
        }
    }
    by.sort_by(|a, b| b.1.usd.partial_cmp(&a.1.usd).unwrap_or(std::cmp::Ordering::Equal).then(b.1.tokens().partial_cmp(&a.1.tokens()).unwrap_or(std::cmp::Ordering::Equal)));
    by.into_iter()
        .map(|(_, k, n, last)| {
            let mut v = serde_json::to_value(&k).unwrap();
            v["sessions"] = json!(n);
            v["last_used"] = json!(last);
            v
        })
        .collect()
}
