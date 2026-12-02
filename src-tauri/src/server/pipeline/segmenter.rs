// Gom transcript chốt của ASR thành đoạn đủ ổn định để dịch.
// Hẹn giờ "không có chữ mới" thành hạn chót: chủ gọi `tick(now)` định kỳ.

use once_cell::sync::Lazy;
use regex::Regex;

use crate::util::{byte_at_u16, jlen};

#[derive(Clone, Copy)]
pub struct SegmenterOptions {
    pub min_chars: usize,
    pub max_chars: usize,
    pub idle_flush_ms: f64,
    pub clause_chars: Option<usize>,
}

impl Default for SegmenterOptions {
    fn default() -> Self {
        SegmenterOptions { min_chars: 12, max_chars: 140, idle_flush_ms: 1200.0, clause_chars: None }
    }
}

#[derive(Clone, Debug)]
pub struct Segment {
    pub id: String,
    pub index: u64,
    pub text: String,
    pub language: Option<String>,
    pub first_text_at: f64,
    pub closed_at: f64,
    pub reason: &'static str,
}

pub struct Segmenter {
    buffer: String,
    language: Option<String>,
    first_text_at: f64,
    index: u64,
    idle_at: Option<f64>,
    opts: SegmenterOptions,
    id_prefix: String,
}

const CLOSERS: &[char] = &['"', '\'', '”', '’', ')', ']'];
const ENDS: &[char] = &['.', '!', '?', '…', '。', '？', '！'];

impl Segmenter {
    pub fn new(opts: SegmenterOptions, id_prefix: &str) -> Self {
        Segmenter { buffer: String::new(), language: None, first_text_at: 0.0, index: 0, idle_at: None, opts, id_prefix: id_prefix.into() }
    }

    pub fn push(&mut self, text: &str, language: Option<&str>, now: f64) -> Vec<Segment> {
        if text.is_empty() {
            return vec![];
        }
        if self.buffer.trim().is_empty() {
            self.first_text_at = now;
        }
        self.buffer = join_text(&self.buffer, text);
        if let Some(l) = language.filter(|l| !l.is_empty()) {
            self.language = Some(l.to_string());
        }
        let out = self.drain(now);
        self.idle_at = if self.buffer.trim().is_empty() { None } else { Some(now + self.opts.idle_flush_ms) };
        out
    }

    /// Hạn chót "không có chữ mới" đã tới → chốt phần đang chờ.
    pub fn tick(&mut self, now: f64) -> Vec<Segment> {
        match self.idle_at {
            Some(t) if now >= t => self.flush("idle", now),
            _ => vec![],
        }
    }

    pub fn flush(&mut self, reason: &'static str, now: f64) -> Vec<Segment> {
        self.idle_at = None;
        let rest = self.buffer.trim().to_string();
        self.buffer.clear();
        if rest.is_empty() {
            vec![]
        } else {
            vec![self.emit(rest, reason, now)]
        }
    }

    pub fn peek(&self) -> (String, String) {
        (format!("{}-{}", self.id_prefix, self.index + 1), self.buffer.trim().to_string())
    }

    pub fn reset(&mut self) {
        self.idle_at = None;
        self.buffer.clear();
    }

    fn drain(&mut self, now: f64) -> Vec<Segment> {
        let mut out = vec![];
        loop {
            if let Some(cut) = self.find_sentence_cut() {
                out.extend(self.take(cut, "punctuation", now));
                continue;
            }
            if let Some(cut) = self.find_clause_cut() {
                out.extend(self.take(cut, "punctuation", now));
                continue;
            }
            if jlen(self.buffer.trim()) > self.opts.max_chars {
                let c = self.find_soft_cut();
                out.extend(self.take(c, "max-length", now));
                continue;
            }
            break;
        }
        out
    }

    /// Byte ngay sau dấu kết câu đầu tiên (sau nó: dấu đóng rồi khoảng trắng/hết chuỗi) mà câu đủ dài.
    fn find_sentence_cut(&self) -> Option<usize> {
        let b = &self.buffer;
        for (i, ch) in b.char_indices() {
            if !ENDS.contains(&ch) {
                continue;
            }
            let end = i + ch.len_utf8();
            let mut rest = b[end..].chars().skip_while(|c| CLOSERS.contains(c));
            let ok = match rest.next() {
                None => true,
                Some(c) => c.is_whitespace(),
            };
            if ok && jlen(b[..end].trim()) >= self.opts.min_chars {
                return Some(end);
            }
        }
        None
    }

    fn find_clause_cut(&self) -> Option<usize> {
        let min = self.opts.clause_chars?;
        if min == 0 || jlen(self.buffer.trim()) < min {
            return None;
        }
        let b = &self.buffer;
        let mut u16pos = 0;
        for (i, ch) in b.char_indices() {
            let here = u16pos;
            u16pos += ch.len_utf16();
            if ![',', ';', ':', '，', '、', '；'].contains(&ch) {
                continue;
            }
            let end = i + ch.len_utf8();
            let ok = match b[end..].chars().next() {
                None => true,
                Some(c) => c.is_whitespace(),
            };
            if ok && here + 1 >= min {
                return Some(end);
            }
        }
        None
    }

    fn find_soft_cut(&self) -> usize {
        let limit = self.opts.max_chars;
        let wend = byte_at_u16(&self.buffer, limit);
        let window = &self.buffer[..wend];
        let comma = [", ", "; ", ": "].iter().filter_map(|p| window.rfind(p)).max();
        let lim = limit as f64 * 0.4;
        if let Some(c) = comma {
            if jlen(&window[..c]) as f64 > lim {
                return c + 1;
            }
        }
        if let Some(sp) = window.rfind(' ') {
            if jlen(&window[..sp]) as f64 > lim {
                return sp;
            }
        }
        wend
    }

    fn take(&mut self, end: usize, reason: &'static str, now: f64) -> Vec<Segment> {
        let text = self.buffer[..end].trim().to_string();
        self.buffer = self.buffer[end..].trim_start().to_string();
        let out = if text.is_empty() { vec![] } else { vec![self.emit(text, reason, now)] };
        self.first_text_at = if self.buffer.is_empty() { 0.0 } else { now };
        out
    }

    fn emit(&mut self, text: String, reason: &'static str, now: f64) -> Segment {
        self.index += 1;
        Segment {
            id: format!("{}-{}", self.id_prefix, self.index),
            index: self.index,
            text,
            language: self.language.clone(),
            first_text_at: if self.first_text_at != 0.0 { self.first_text_at } else { now },
            closed_at: now,
            reason,
        }
    }
}

/// Nối mẩu chữ mới; delta của ASR đã mang sẵn khoảng trắng đầu từ. Chỉ gộp khoảng trắng thừa.
pub fn join_text(a: &str, b: &str) -> String {
    static SP: Lazy<Regex> = Lazy::new(|| Regex::new(r"[ \t]{2,}").unwrap());
    if a.is_empty() {
        return b.trim_start().to_string();
    }
    SP.replace_all(&format!("{a}{b}"), " ").into_owned()
}
