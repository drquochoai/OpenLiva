// Chốt sớm lời nguồn từ chữ TẠM cộng dồn.
// Hẹn giờ "chữ tạm đứng yên" thành hạn chót: chủ gọi `tick(now)`.

use once_cell::sync::Lazy;
use regex::Regex;

use crate::util::jlen;

#[derive(Clone, Copy)]
pub struct StableTranscriptOptions {
    pub max_pending_chars: usize,
    pub clause_chars: usize,
    pub tail_words: usize,
    pub idle_ms: f64,
}

impl Default for StableTranscriptOptions {
    fn default() -> Self {
        StableTranscriptOptions { max_pending_chars: 160, clause_chars: 90, tail_words: 4, idle_ms: 1500.0 }
    }
}

static SENTENCE_END_TOKEN: Lazy<Regex> = Lazy::new(|| Regex::new(r#"[.!?…。？！]["'”’)\]]*$"#).unwrap());
static CLAUSE_END: Lazy<Regex> = Lazy::new(|| Regex::new(r"[,;:，、；]$").unwrap());
static TOKEN: Lazy<Regex> = Lazy::new(|| Regex::new(r"[^\s。？！]+[。？！]?|[。？！]").unwrap());
static NON_WORD: Lazy<Regex> = Lazy::new(|| Regex::new(r"[^\p{L}\p{N}]").unwrap());

pub fn tokenize(text: &str) -> Vec<String> {
    TOKEN.find_iter(text).map(|m| m.as_str().to_string()).collect()
}

fn norm(w: Option<&String>) -> String {
    NON_WORD.replace_all(&w.map(|s| s.to_lowercase()).unwrap_or_default(), "").into_owned()
}

fn same_prefix(a: &[String], b: &[String]) -> bool {
    let n = 3.min(a.len()).min(b.len());
    let diff = (0..n).filter(|&i| norm(a.get(i)) != norm(b.get(i))).count();
    diff <= if n >= 3 { 1 } else { 0 }
}

/// Một mẩu chữ đã chốt: (delta, ngôn ngữ).
pub type Emitted = (String, Option<String>);

pub struct StableTranscript {
    emitted: usize,
    anchor: (String, String),
    ever_emitted: bool,
    last_interim: Vec<String>,
    lang: Option<String>,
    idle_at: Option<f64>,
    opts: StableTranscriptOptions,
}

impl StableTranscript {
    pub fn new(opts: StableTranscriptOptions) -> Self {
        StableTranscript { emitted: 0, anchor: (String::new(), String::new()), ever_emitted: false, last_interim: vec![], lang: None, idle_at: None, opts }
    }

    pub fn interim(&mut self, text: &str, lang: Option<&str>, now: f64) -> Vec<Emitted> {
        let words = tokenize(text);
        if let Some(l) = lang.filter(|l| !l.is_empty()) {
            self.lang = Some(l.into());
        }
        if self.emitted > 0 && words.len() < self.last_interim.len() && !same_prefix(&words, &self.last_interim) {
            self.emitted = 0;
        }
        self.realign(&words);
        self.last_interim = words.clone();
        let mut stable = 0usize;
        let mut i = words.len() as i64 - 2;
        while i >= self.emitted as i64 {
            if SENTENCE_END_TOKEN.is_match(&words[i as usize]) {
                stable = i as usize + 1;
                break;
            }
            i -= 1;
        }
        if stable == 0 && self.opts.clause_chars > 0 {
            let mut i = words.len() as i64 - 3;
            while i >= self.emitted as i64 {
                let iu = i as usize;
                if CLAUSE_END.is_match(&words[iu]) && jlen(&words[self.emitted..=iu].join(" ")) >= self.opts.clause_chars {
                    stable = iu + 1;
                    break;
                }
                i -= 1;
            }
        }
        if stable == 0 {
            let pending = words.get(self.emitted..).map(|w| w.join(" ")).unwrap_or_default();
            if jlen(&pending) > self.opts.max_pending_chars {
                stable = words.len().saturating_sub(self.opts.tail_words);
            }
        }
        let out = self.commit(stable);
        self.arm_idle(now);
        out
    }

    pub fn final_text(&mut self, cumulative: &str, lang: Option<&str>) -> Vec<Emitted> {
        if let Some(l) = lang.filter(|l| !l.is_empty()) {
            self.lang = Some(l.into());
        }
        let words = tokenize(cumulative);
        self.realign(&words);
        if words.len() >= self.emitted {
            self.last_interim = words.clone();
        }
        self.commit(words.len())
    }

    pub fn end_turn(&mut self) -> Vec<Emitted> {
        let out = self.commit(self.last_interim.len());
        self.idle_at = None;
        self.emitted = 0;
        self.anchor = (String::new(), String::new());
        self.last_interim.clear();
        out
    }

    pub fn tick(&mut self, now: f64) -> Vec<Emitted> {
        match self.idle_at {
            Some(t) if now >= t => {
                self.idle_at = None;
                self.commit(self.last_interim.len())
            }
            _ => vec![],
        }
    }

    fn commit(&mut self, up_to: usize) -> Vec<Emitted> {
        if up_to <= self.emitted {
            return vec![];
        }
        let up_to = up_to.min(self.last_interim.len());
        if up_to <= self.emitted {
            self.emitted = up_to.max(self.emitted);
            return vec![];
        }
        let words = self.last_interim[self.emitted..up_to].to_vec();
        self.emitted = up_to;
        if words.is_empty() {
            return vec![];
        }
        self.anchor = (if up_to >= 2 { norm(self.last_interim.get(up_to - 2)) } else { String::new() }, norm(self.last_interim.get(up_to - 1)));
        let delta = format!("{}{}", if self.ever_emitted { " " } else { "" }, words.join(" "));
        self.ever_emitted = true;
        vec![(delta, self.lang.clone())]
    }

    fn realign(&mut self, words: &[String]) {
        if self.emitted == 0 || self.anchor.1.is_empty() {
            return;
        }
        let at = |j: usize| norm(words.get(j - 1)) == self.anchor.1 && (self.anchor.0.is_empty() || j < 2 || norm(words.get(j - 2)) == self.anchor.0);
        for d in [0i64, -1, 1, -2, 2, -3, 3] {
            let j = self.emitted as i64 + d;
            if j >= 1 && j as usize <= words.len() && at(j as usize) {
                self.emitted = j as usize;
                return;
            }
        }
    }

    fn arm_idle(&mut self, now: f64) {
        self.idle_at = if self.last_interim.len() <= self.emitted { None } else { Some(now + self.opts.idle_ms) };
    }
}
