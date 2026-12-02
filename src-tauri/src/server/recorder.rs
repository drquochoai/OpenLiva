// Ghi phiên ra đĩa: âm gốc + giọng dịch (WAV), phụ đề (SRT + TXT), session.json.
// Mọi mốc tính từ lúc bắt đầu phiên; khoảng mất nguồn được bù bằng im lặng để các file khớp nhau.

use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Map, Value};

use crate::server::logger::Logger;
use crate::util::{iso, local, now_ms, parse_iso};

const LOG: Logger = Logger::new("rec");

#[derive(Clone, Copy, Debug)]
pub struct RecordingSettings {
    pub enabled: bool,
    pub source_audio: bool,
    pub voice_audio: bool,
}

impl Default for RecordingSettings {
    fn default() -> Self {
        RecordingSettings { enabled: true, source_audio: true, voice_audio: true }
    }
}

const SOURCE_RATE: u32 = 16_000;
const VOICE_RATE: u32 = 24_000;
const FLUSH_BYTES: usize = 64 * 1024;
const SOURCE_GAP_S: f64 = 1.0;
const VOICE_GAP_S: f64 = 0.3;

fn wav_header(rate: u32, data_bytes: u32) -> [u8; 44] {
    let mut h = [0u8; 44];
    h[0..4].copy_from_slice(b"RIFF");
    h[4..8].copy_from_slice(&(36 + data_bytes).to_le_bytes());
    h[8..12].copy_from_slice(b"WAVE");
    h[12..16].copy_from_slice(b"fmt ");
    h[16..20].copy_from_slice(&16u32.to_le_bytes());
    h[20..22].copy_from_slice(&1u16.to_le_bytes());
    h[22..24].copy_from_slice(&1u16.to_le_bytes());
    h[24..28].copy_from_slice(&rate.to_le_bytes());
    h[28..32].copy_from_slice(&(rate * 2).to_le_bytes());
    h[32..34].copy_from_slice(&2u16.to_le_bytes());
    h[34..36].copy_from_slice(&16u16.to_le_bytes());
    h[36..40].copy_from_slice(b"data");
    h[40..44].copy_from_slice(&data_bytes.to_le_bytes());
    h
}

pub struct WavWriter {
    pub file: PathBuf,
    pub rate: u32,
    fd: Option<File>,
    pending: Vec<u8>,
    data_bytes: u64,
    samples: u64,
    t0: i64,
    gap_s: f64,
    failed: bool,
    closed: bool,
}

impl WavWriter {
    pub fn new(file: PathBuf, rate: u32, t0: i64, gap_s: f64) -> std::io::Result<Self> {
        let mut fd = OpenOptions::new().create(true).write(true).truncate(true).open(&file)?;
        fd.write_all(&wav_header(rate, 0))?;
        Ok(WavWriter { file, rate, fd: Some(fd), pending: Vec::with_capacity(FLUSH_BYTES), data_bytes: 0, samples: 0, t0, gap_s, failed: false, closed: false })
    }

    pub fn seconds(&self) -> f64 {
        self.samples as f64 / self.rate as f64
    }

    pub fn push(&mut self, pcm: &[u8], at: i64) {
        if self.closed || self.failed || pcm.len() < 2 {
            return;
        }
        let n = pcm.len() / 2;
        let due = (((at - self.t0) as f64 / 1000.0) * self.rate as f64).floor() as i64 - n as i64;
        if (due - self.samples as i64) as f64 > self.gap_s * self.rate as f64 {
            self.silence((due - self.samples as i64) as u64);
        }
        self.add(&pcm[..n * 2]);
    }

    pub fn pad_to(&mut self, at: i64) {
        let due = (((at - self.t0) as f64 / 1000.0) * self.rate as f64).floor() as i64;
        if due > self.samples as i64 {
            self.silence((due - self.samples as i64) as u64);
        }
    }

    fn silence(&mut self, samples: u64) {
        let mut left = samples.min(self.rate as u64 * 6 * 3600);
        let zeros = vec![0u8; self.rate as usize * 2];
        while left > 0 {
            let n = left.min(self.rate as u64) as usize;
            self.add(&zeros[..n * 2]);
            left -= n as u64;
        }
    }

    fn add(&mut self, buf: &[u8]) {
        self.pending.extend_from_slice(buf);
        self.samples += (buf.len() / 2) as u64;
        if self.pending.len() >= FLUSH_BYTES {
            self.flush();
        }
    }

    pub fn flush(&mut self) {
        if self.pending.is_empty() || self.failed {
            return;
        }
        let Some(fd) = self.fd.as_mut() else { return };
        let pos = 44 + self.data_bytes;
        let res = (|| -> std::io::Result<()> {
            fd.seek(SeekFrom::Start(pos))?;
            fd.write_all(&self.pending)?;
            let total = self.data_bytes + self.pending.len() as u64;
            fd.seek(SeekFrom::Start(0))?;
            fd.write_all(&wav_header(self.rate, total.min(u32::MAX as u64 - 36) as u32))?;
            Ok(())
        })();
        match res {
            Ok(()) => {
                self.data_bytes += self.pending.len() as u64;
                self.pending.clear();
            }
            Err(e) => {
                LOG.error(format!("Không ghi được {}: {}. Dừng ghi file này (phiên dịch vẫn chạy).", file_name(&self.file), e));
                self.failed = true;
                self.pending.clear();
            }
        }
    }

    pub fn close(&mut self) {
        if self.closed {
            return;
        }
        self.closed = true;
        self.flush();
        self.fd = None;
    }
}

fn file_name(p: &Path) -> String {
    p.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

pub fn srt_time(ms: f64) -> String {
    let t = ms.round().max(0.0) as i64;
    format!("{:02}:{:02}:{:02},{:03}", t / 3_600_000, (t % 3_600_000) / 60_000, (t % 60_000) / 1000, t % 1000)
}

fn clock_time(ms: f64) -> String {
    srt_time(ms)[..8].to_string()
}

struct Cue {
    start: f64,
    end: f64,
    text: String,
}

pub struct SrtTrack {
    pub srt_file: PathBuf,
    pub txt_file: PathBuf,
    last: Option<Cue>,
    index: u32,
    pub count: u32,
    t0: i64,
}

static WS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());

impl SrtTrack {
    pub fn new(srt_file: PathBuf, txt_file: PathBuf, t0: i64) -> std::io::Result<Self> {
        fs::write(&srt_file, "")?;
        fs::write(&txt_file, "")?;
        Ok(SrtTrack { srt_file, txt_file, last: None, index: 0, count: 0, t0 })
    }

    pub fn add(&mut self, text: &str, start: i64, end: i64) {
        let clean = WS.replace_all(text, " ").trim().to_string();
        if clean.is_empty() {
            return;
        }
        let s = (start - self.t0).max(0) as f64;
        let mut cue = Cue { start: s, end: (s + 700.0).max((end - self.t0) as f64), text: clean };
        if let Some(mut last) = self.last.take() {
            if cue.start < last.start + 500.0 {
                cue.start = last.start + 500.0;
            }
            last.end = last.end.min(cue.start - 1.0);
            self.write(&last);
        }
        if cue.end <= cue.start {
            cue.end = cue.start + 700.0;
        }
        self.last = Some(cue);
        self.count += 1;
    }

    pub fn close(&mut self) {
        if let Some(l) = self.last.take() {
            self.write(&l);
        }
    }

    fn write(&mut self, c: &Cue) {
        self.index += 1;
        let r = (|| -> std::io::Result<()> {
            let mut f = OpenOptions::new().append(true).open(&self.srt_file)?;
            write!(f, "{}\r\n{} --> {}\r\n{}\r\n\r\n", self.index, srt_time(c.start), srt_time(c.end), wrap_lines(&c.text, 42))?;
            let mut t = OpenOptions::new().append(true).open(&self.txt_file)?;
            write!(t, "[{}] {}\r\n", clock_time(c.start), c.text)?;
            Ok(())
        })();
        if let Err(e) = r {
            LOG.error(format!("Không ghi được phụ đề {}: {}", file_name(&self.srt_file), e));
        }
    }
}

/// Chia một câu dài thành 2 dòng cân nhau (độ dài tính theo UTF-16 như bản JS).
pub fn wrap_lines(text: &str, max: usize) -> String {
    use crate::util::jlen;
    if jlen(text) <= max {
        return text.to_string();
    }
    let words: Vec<&str> = text.split(' ').collect();
    if words.len() < 2 {
        return text.to_string();
    }
    let total = jlen(text) as i64;
    let (mut best, mut best_diff, mut left) = (1usize, i64::MAX, 0i64);
    for i in 1..words.len() {
        left += jlen(words[i - 1]) as i64 + if i > 1 { 1 } else { 0 };
        let diff = (left - (total - left - 1)).abs();
        if diff < best_diff {
            best_diff = diff;
            best = i;
        }
    }
    format!("{}\r\n{}", words[..best].join(" "), words[best..].join(" "))
}

pub fn shift_srt(srt: &str, offset_ms: i64) -> String {
    if offset_ms == 0 {
        return srt.to_string();
    }
    static T: Lazy<Regex> = Lazy::new(|| Regex::new(r"(\d+):(\d+):(\d+),(\d+)").unwrap());
    static BLOCK: Lazy<Regex> = Lazy::new(|| Regex::new(r"\r?\n\r?\n").unwrap());
    static LINE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\r?\n").unwrap());
    let parse = |t: &str| -> i64 {
        T.captures(t)
            .map(|m| {
                let g = |i: usize| m[i].parse::<i64>().unwrap_or(0);
                ((g(1) * 60 + g(2)) * 60 + g(3)) * 1000 + g(4)
            })
            .unwrap_or(0)
    };
    let mut out = vec![];
    let mut n = 0;
    for block in BLOCK.split(srt) {
        let lines: Vec<&str> = LINE.split(block).collect();
        let Some(ti) = lines.iter().position(|l| l.contains("-->")) else { continue };
        let parts: Vec<&str> = lines[ti].split("-->").collect();
        let (a, b) = (parse(parts[0].trim()), parse(parts.get(1).map(|s| s.trim()).unwrap_or("")));
        let (s, e) = (a + offset_ms, b + offset_ms);
        if e <= 0 {
            continue;
        }
        n += 1;
        out.push(format!("{n}\r\n{} --> {}\r\n{}", srt_time(s.max(0) as f64), srt_time(e as f64), lines[ti + 1..].join("\r\n")));
    }
    if out.is_empty() {
        String::new()
    } else {
        format!("{}\r\n\r\n", out.join("\r\n\r\n"))
    }
}

#[derive(Clone, Debug)]
pub struct SessionInfo {
    pub id: String,
    pub mode: String,
    pub targets: Vec<String>,
    pub source_lang: String,
}

fn day_of(ms: i64) -> String {
    local(ms).format("%Y-%m-%d").to_string()
}
fn hm(ms: i64) -> String {
    local(ms).format("%Hh%M").to_string()
}

pub struct SessionRecorder {
    pub t0: i64,
    dir_path: PathBuf,
    root: PathBuf,
    day: String,
    pub info: SessionInfo,
    settings: RecordingSettings,
    source: Option<WavWriter>,
    voices: BTreeMap<String, WavWriter>,
    voice_order: Vec<String>,
    tracks: BTreeMap<String, SrtTrack>,
    track_order: Vec<String>,
    events: Vec<Value>,
    closed: bool,
}

impl SessionRecorder {
    pub fn new(root: &Path, info: SessionInfo, settings: RecordingSettings) -> std::io::Result<Self> {
        let t0 = now_ms();
        let day = day_of(t0);
        let base = root.join(&day);
        fs::create_dir_all(&base)?;
        let dir_path = unique_dir(base.join(format!("{}_dang-ghi_{}", hm(t0), tag(&info))));
        fs::create_dir_all(&dir_path)?;
        let source = if settings.source_audio { Some(WavWriter::new(dir_path.join("goc.wav"), SOURCE_RATE, t0, SOURCE_GAP_S)?) } else { None };
        let r = SessionRecorder {
            t0,
            dir_path,
            root: root.to_path_buf(),
            day,
            info,
            settings,
            source,
            voices: BTreeMap::new(),
            voice_order: vec![],
            tracks: BTreeMap::new(),
            track_order: vec![],
            events: vec![],
            closed: false,
        };
        r.write_meta(None);
        LOG.info(format!("Ghi phiên vào: {}", r.dir_path.display()));
        Ok(r)
    }

    pub fn dir(&self) -> &Path {
        &self.dir_path
    }

    pub fn source_audio(&mut self, pcm: &[u8]) {
        if let Some(w) = self.source.as_mut() {
            w.push(pcm, now_ms());
        }
    }

    pub fn voice_audio(&mut self, lang: &str, pcm: &[u8]) {
        if self.closed || !self.settings.voice_audio {
            return;
        }
        if !self.voices.contains_key(lang) {
            match WavWriter::new(self.dir_path.join(format!("giong-{}.wav", safe_name(lang))), VOICE_RATE, self.t0, VOICE_GAP_S) {
                Ok(w) => {
                    self.voices.insert(lang.to_string(), w);
                    self.voice_order.push(lang.to_string());
                }
                Err(e) => {
                    LOG.error(format!("Không tạo được file giọng dịch {lang}: {e}"));
                    return;
                }
            }
        }
        if let Some(w) = self.voices.get_mut(lang) {
            w.push(pcm, now_ms());
        }
    }

    pub fn caption(&mut self, track: &str, text: &str, start: i64, end: i64) {
        if self.closed {
            return;
        }
        if !self.tracks.contains_key(track) {
            let name = if track == "source" { "loi-goc".to_string() } else { safe_name(track) };
            match SrtTrack::new(self.dir_path.join(format!("{name}.srt")), self.dir_path.join(format!("{name}.txt")), self.t0) {
                Ok(t) => {
                    self.tracks.insert(track.to_string(), t);
                    self.track_order.push(track.to_string());
                }
                Err(e) => {
                    LOG.error(format!("Không tạo được file phụ đề {name}: {e}"));
                    return;
                }
            }
        }
        if let Some(t) = self.tracks.get_mut(track) {
            t.add(text, start, end);
        }
    }

    pub fn event(&mut self, state: &str, message: Option<&str>) {
        if self.closed {
            return;
        }
        if self.events.last().map(|l| l["state"] == state).unwrap_or(false) {
            return;
        }
        let mut e = json!({ "t_s": ((now_ms() - self.t0) as f64 / 100.0).round() / 10.0, "state": state });
        if let Some(m) = message.filter(|m| !m.is_empty()) {
            e["message"] = json!(m);
        }
        self.events.push(e);
    }

    pub fn close(&mut self, reason: &str) -> PathBuf {
        if self.closed {
            return self.dir_path.clone();
        }
        self.closed = true;
        let end = now_ms();
        for t in self.tracks.values_mut() {
            t.close();
        }
        if let Some(w) = self.source.as_mut() {
            w.pad_to(end);
            w.close();
        }
        for w in self.voices.values_mut() {
            w.pad_to(end);
            w.close();
        }
        let mins = (((end - self.t0) as f64 / 60_000.0).round() as i64).max(1);
        let target = unique_dir(self.root.join(&self.day).join(format!("{}-{}_{}ph_{}", hm(self.t0), hm(end), mins, tag(&self.info))));
        for i in 0..5 {
            if fs::rename(&self.dir_path, &target).is_ok() {
                self.dir_path = target.clone();
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(150 * (i + 1)));
        }
        self.write_meta(Some((end, reason)));
        LOG.info(format!("Đã lưu phiên ({} phút): {}", mins, self.dir_path.display()));
        self.dir_path.clone()
    }

    fn write_meta(&self, done: Option<(i64, &str)>) {
        let voice: Vec<Value> = self.voice_order.iter().map(|l| json!({ "lang": l, "file": format!("giong-{}.wav", safe_name(l)), "rate": VOICE_RATE })).collect();
        let subs: Vec<Value> = self.track_order.iter().filter_map(|k| self.tracks.get(k).map(|t| json!({ "track": k, "file": file_name(&t.srt_file), "cues": t.count }))).collect();
        let meta = json!({
            "app": "OpenLiva",
            "id": self.info.id,
            "mode": self.info.mode,
            "targets": self.info.targets,
            "sourceLang": self.info.source_lang,
            "started": iso(self.t0),
            "ended": done.map(|(e, _)| json!(iso(e))).unwrap_or(Value::Null),
            "duration_s": done.map(|(e, _)| json!(((e - self.t0) as f64 / 1000.0).round() as i64)).unwrap_or(Value::Null),
            "stop_reason": done.map(|(_, r)| json!(r)).unwrap_or(Value::Null),
            "recording": done.is_none(),
            "timeline_note": "Mọi mốc thời gian (WAV, SRT, TXT) tính từ 00:00:00 = lúc bắt đầu phiên. Khoảng mất nguồn/tạm dừng là im lặng.",
            "audio": { "source": if self.settings.source_audio { json!({ "file": "goc.wav", "rate": SOURCE_RATE }) } else { Value::Null }, "voice": voice },
            "subtitles": subs,
            "events": self.events,
        });
        let mut meta = meta;
        crate::util::js_numbers(&mut meta);
        if let Err(e) = fs::write(self.dir_path.join("session.json"), serde_json::to_string_pretty(&meta).unwrap_or_default()) {
            LOG.error(format!("Không ghi được session.json: {e}"));
        }
    }
}

impl Drop for SessionRecorder {
    fn drop(&mut self) {
        if !self.closed {
            self.close("phiên kết thúc");
        }
    }
}

fn tag(info: &SessionInfo) -> String {
    let t: Vec<String> = info.targets.iter().map(|s| safe_name(s)).collect();
    format!("{}-{}", info.mode, t.join("-"))
}

fn safe_name(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' }).take(24).collect()
}

fn unique_dir(p: PathBuf) -> PathBuf {
    if !p.exists() {
        return p;
    }
    let mut i = 2;
    loop {
        let c = PathBuf::from(format!("{}_{}", p.display(), i));
        if !c.exists() {
            return c;
        }
        i += 1;
    }
}

static DAY_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\d{4}-\d{2}-\d{2}$").unwrap());
static NAME_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r#"^[^/\\:*?"<>|]+$"#).unwrap());

fn safe_readdir(p: &Path) -> Vec<String> {
    let mut v: Vec<String> = fs::read_dir(p).map(|rd| rd.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default();
    v.sort();
    v
}

fn mtime_ms(p: &Path) -> i64 {
    fs::metadata(p).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn file_kind(f: &str) -> &'static str {
    let l = f.to_lowercase();
    if l.ends_with(".wav") {
        "audio"
    } else if l.ends_with(".srt") {
        "subtitle"
    } else if l.ends_with(".txt") {
        "text"
    } else if l.ends_with(".json") {
        "meta"
    } else {
        "other"
    }
}

fn kind_order(k: &str) -> usize {
    ["subtitle", "audio", "text", "meta", "other"].iter().position(|x| *x == k).unwrap_or(9)
}

fn free_bytes(p: &Path) -> Option<u64> {
    crate::platform::free_bytes(p)
}

pub struct RecordingManager {
    pub root: PathBuf,
}

impl RecordingManager {
    pub fn new(root: PathBuf) -> Self {
        RecordingManager { root }
    }

    pub fn recover_orphans(&self) -> Vec<PathBuf> {
        let mut fixed = vec![];
        if !self.root.exists() {
            return fixed;
        }
        for day in safe_readdir(&self.root).into_iter().filter(|d| DAY_RE.is_match(d)) {
            for name in safe_readdir(&self.root.join(&day)).into_iter().filter(|n| n.contains("_dang-ghi_")) {
                let dir = self.root.join(&day).join(&name);
                let r = (|| -> std::io::Result<PathBuf> {
                    let mut end = mtime_ms(&dir);
                    for f in safe_readdir(&dir) {
                        end = end.max(mtime_ms(&dir.join(f)));
                    }
                    let meta_file = dir.join("session.json");
                    let mut meta: Map<String, Value> = fs::read_to_string(&meta_file).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
                    let started = meta.get("started").and_then(|v| v.as_str()).and_then(parse_iso).unwrap_or(end);
                    let mins = (((end - started) as f64 / 60_000.0).round() as i64).max(1);
                    let (start_hm, rest) = name.split_once("_dang-ghi_").unwrap_or((&name, ""));
                    let target = unique_dir(self.root.join(&day).join(format!("{}-{}_{}ph_{}", start_hm, hm(end), mins, rest)));
                    fs::rename(&dir, &target)?;
                    meta.insert("ended".into(), json!(iso(end)));
                    meta.insert("duration_s".into(), json!(((end - started) as f64 / 1000.0).round() as i64));
                    meta.insert("stop_reason".into(), json!("app bị tắt đột ngột — đã khôi phục khi mở lại"));
                    meta.insert("recording".into(), json!(false));
                    fs::write(target.join("session.json"), serde_json::to_string_pretty(&Value::Object(meta)).unwrap_or_default())?;
                    Ok(target)
                })();
                match r {
                    Ok(t) => {
                        LOG.warn(format!("Khôi phục bản ghi bị bỏ dở: {}", t.display()));
                        fixed.push(t);
                    }
                    Err(e) => LOG.error(format!("Không khôi phục được bản ghi {}: {}", dir.display(), e)),
                }
            }
        }
        fixed
    }

    pub fn begin(&self, info: SessionInfo, s: RecordingSettings) -> Option<SessionRecorder> {
        if !s.enabled {
            return None;
        }
        let r = (|| {
            fs::create_dir_all(&self.root)?;
            if let Some(free) = free_bytes(&self.root) {
                if free < 2_000_000_000 {
                    LOG.warn(format!("Ổ đĩa chứa bản ghi còn {:.1} GB — một giờ âm gốc ~115 MB, mỗi giọng dịch ~170 MB.", free as f64 / 1e9));
                }
            }
            SessionRecorder::new(&self.root, info, s)
        })();
        match r {
            Ok(rec) => Some(rec),
            Err(e) => {
                LOG.error(format!("Không bắt đầu ghi phiên được ({e}). Phiên dịch vẫn chạy, KHÔNG có bản ghi."));
                None
            }
        }
    }

    fn ids(&self) -> Vec<(String, String)> {
        if !self.root.exists() {
            return vec![];
        }
        let mut out = vec![];
        for day in safe_readdir(&self.root).into_iter().filter(|d| DAY_RE.is_match(d)) {
            for name in safe_readdir(&self.root.join(&day)) {
                if !name.starts_with('.') {
                    out.push((day.clone(), name));
                }
            }
        }
        out.sort_by(|x, y| y.0.cmp(&x.0).then(y.1.cmp(&x.1)));
        out
    }

    pub fn list(&self) -> Vec<Value> {
        self.ids().iter().filter_map(|(d, n)| self.entry(d, n)).collect()
    }

    pub fn page(&self, q: &str, page: Option<f64>, limit: Option<f64>) -> Value {
        let limit = (limit.unwrap_or(10.0).floor() as i64).clamp(1, 50) as usize;
        let terms: Vec<String> = q.to_lowercase().split_whitespace().map(String::from).collect();
        let ids: Vec<(String, String)> = self.ids().into_iter().filter(|(d, n)| {
            let hay = format!("{d}/{n}").to_lowercase();
            terms.iter().all(|t| hay.contains(t))
        }).collect();
        let pages = ids.len().div_ceil(limit).max(1);
        let page = (page.unwrap_or(1.0).floor() as i64).clamp(1, pages as i64) as usize;
        let items: Vec<Value> = ids.iter().skip((page - 1) * limit).take(limit).filter_map(|(d, n)| self.entry(d, n)).collect();
        json!({ "items": items, "total": ids.len(), "page": page, "pages": pages, "limit": limit })
    }

    fn entry(&self, day: &str, name: &str) -> Option<Value> {
        let dir = self.root.join(day).join(name);
        if !fs::metadata(&dir).map(|m| m.is_dir()).unwrap_or(false) {
            return None;
        }
        let meta: Value = fs::read_to_string(dir.join("session.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(json!({}));
        let mut files: Vec<(String, u64, &'static str)> = safe_readdir(&dir)
            .into_iter()
            .filter_map(|f| {
                let m = fs::metadata(dir.join(&f)).ok()?;
                m.is_file().then(|| {
                    let k = file_kind(&f);
                    (f, m.len(), k)
                })
            })
            .collect();
        files.sort_by(|a, b| kind_order(a.2).cmp(&kind_order(b.2)).then(a.0.cmp(&b.0)));
        let bytes: u64 = files.iter().map(|f| f.1).sum();
        let s = |k: &str| meta.get(k).and_then(|v| v.as_str()).map(|s| json!(s)).unwrap_or(Value::Null);
        Some(json!({
            "id": format!("{day}/{name}"),
            "day": day,
            "name": name,
            "started": s("started"),
            "ended": s("ended"),
            "duration_s": meta.get("duration_s").filter(|v| v.is_number()).cloned().unwrap_or(Value::Null),
            "mode": s("mode"),
            "targets": meta.get("targets").filter(|v| v.is_array()).cloned().unwrap_or(json!([])),
            "recording": meta.get("recording") == Some(&Value::Bool(true)),
            "bytes": bytes,
            "files": files.iter().map(|(n, b, k)| json!({ "name": n, "bytes": b, "kind": k })).collect::<Vec<_>>(),
        }))
    }

    pub fn resolve(&self, day: &str, name: &str, file: Option<&str>) -> Option<PathBuf> {
        if !DAY_RE.is_match(day) || !NAME_RE.is_match(name) || name.starts_with('.') || name == ".." {
            return None;
        }
        if let Some(f) = file {
            if !NAME_RE.is_match(f) || f.starts_with('.') {
                return None;
            }
        }
        let mut p = self.root.join(day).join(name);
        if let Some(f) = file {
            p = p.join(f);
        }
        p.exists().then_some(p)
    }

    pub fn remove(&self, day: &str, name: &str) -> bool {
        match self.resolve(day, name, None) {
            Some(p) => fs::remove_dir_all(p).is_ok(),
            None => false,
        }
    }
}
