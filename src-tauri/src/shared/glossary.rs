// Thuật ngữ (port src/shared/glossary.ts): ① gợi ý nhận dạng cho model chép lời, ② bảng dịch ép cho model dịch chữ.

use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct GlossaryTerm {
    pub src: String,
    pub tgt: String,
    #[serde(default)]
    pub lang: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Glossary {
    pub asr: Vec<String>,
    pub terms: Vec<GlossaryTerm>,
    pub asr_from_terms: bool,
}

impl Default for Glossary {
    fn default() -> Self {
        Glossary { asr: vec![], terms: vec![], asr_from_terms: true }
    }
}

pub const MAX_ASR_HINTS: usize = 1000;
pub const MAX_TERMS: usize = 20_000;
pub const MAX_TERMS_PER_REQUEST: usize = 60;

pub fn asr_vocabulary(g: &Glossary) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    let mut add = |s: &str| {
        let t = s.trim();
        if !t.is_empty() && seen.insert(t.to_lowercase()) {
            out.push(t.to_string());
        }
    };
    for a in &g.asr {
        add(a);
    }
    if g.asr_from_terms {
        for t in &g.terms {
            add(&t.src);
        }
    }
    out.truncate(MAX_ASR_HINTS);
    out
}

static PUNCT: Lazy<Regex> = Lazy::new(|| Regex::new(r"[\p{P}\p{S}]+").unwrap());
static WS: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());

fn norm(s: &str) -> String {
    let l: String = s.to_lowercase().nfc().collect();
    let p = PUNCT.replace_all(&l, " ");
    format!(" {} ", WS.replace_all(&p, " ").trim())
}

pub fn relevant_terms(g: &Glossary, text: &str, target: &str, max: usize) -> Vec<GlossaryTerm> {
    let hay = norm(text);
    let tgt = target.to_lowercase();
    let mut v: Vec<&GlossaryTerm> = g
        .terms
        .iter()
        .filter(|t| {
            let l = t.lang.to_lowercase();
            (l.is_empty() || l == tgt || tgt.starts_with(&format!("{l}-"))) && hay.contains(&norm(&t.src))
        })
        .collect();
    // sort ổn định theo độ dài giảm dần (như Array.sort của JS).
    v.sort_by(|a, b| b.src.encode_utf16().count().cmp(&a.src.encode_utf16().count()));
    v.into_iter().take(max).cloned().collect()
}

pub fn dedupe_terms(terms: Vec<GlossaryTerm>) -> Vec<GlossaryTerm> {
    // Map của JS: giữ vị trí lần chèn đầu, giá trị của lần sau cùng.
    let mut order: Vec<String> = Vec::new();
    let mut m: std::collections::HashMap<String, GlossaryTerm> = std::collections::HashMap::new();
    for t in terms {
        let k = format!("{}|{}", t.src.to_lowercase(), t.lang.to_lowercase());
        if !m.contains_key(&k) {
            order.push(k.clone());
        }
        m.insert(k, t);
    }
    order.into_iter().filter_map(|k| m.remove(&k)).collect()
}

static LANG_SUFFIX: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s@([a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?)\s*$").unwrap());
static LANG_CODE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^[a-z]{2,3}(-[a-z0-9]{2,8})?$").unwrap());

fn parse_term_line(line: &str) -> Option<GlossaryTerm> {
    let mut line = line.to_string();
    let mut lang = String::new();
    if let Some(c) = LANG_SUFFIX.captures(&line) {
        lang = c[1].to_string();
        let at = c.get(0).unwrap().start();
        line = line[..at].trim().to_string();
    }
    let sep = if line.contains("=>") {
        "=>"
    } else if line.contains('\t') {
        "\t"
    } else {
        return None;
    };
    let i = line.find(sep)?;
    let src = line[..i].trim().to_string();
    let tgt = line[i + sep.len()..].trim().to_string();
    if src.is_empty() || tgt.is_empty() {
        None
    } else {
        Some(GlossaryTerm { src, tgt, lang })
    }
}

pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let t: Vec<char> = text.trim_start_matches('\u{feff}').chars().collect();
    let first: String = t.iter().take_while(|&&c| c != '\n' && c != '\r').collect();
    let mut delim = ',';
    let mut best = 0;
    for d in [',', ';', '\t'] {
        let n = first.split(d).count();
        if n > best {
            best = n;
            delim = d;
        }
    }
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut cell = String::new();
    let mut q = false;
    let mut i = 0;
    while i < t.len() {
        let ch = t[i];
        if q {
            if ch == '"' && t.get(i + 1) == Some(&'"') {
                cell.push('"');
                i += 1;
            } else if ch == '"' {
                q = false;
            } else {
                cell.push(ch);
            }
        } else if ch == '"' && cell.is_empty() {
            q = true;
        } else if ch == delim {
            row.push(std::mem::take(&mut cell));
        } else if ch == '\n' || ch == '\r' {
            if ch == '\r' && t.get(i + 1) == Some(&'\n') {
                i += 1;
            }
            row.push(std::mem::take(&mut cell));
            rows.push(std::mem::take(&mut row));
        } else {
            cell.push(ch);
        }
        i += 1;
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows.into_iter().map(|r| r.into_iter().map(|c| c.trim().to_string()).collect::<Vec<_>>()).filter(|r| r.iter().any(|c| !c.is_empty())).collect()
}

pub struct ImportResult {
    pub terms: Vec<GlossaryTerm>,
    pub asr: Vec<String>,
}

static H_SRC: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(source|src|term|english|en|nguồn|nguon|thuật ngữ|thuat ngu|gốc|goc|từ gốc|original)$").unwrap());
static H_TGT: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(target|tgt|translation|dịch|dich|bản dịch|ban dich|nghĩa|nghia|việt|viet|vi|vietnamese)$").unwrap());
static H_LANG: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(lang|language|ngôn ngữ|ngon ngu|target_lang|đích|dich_lang)$").unwrap());
static H_TYPE: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)^(type|loại|loai|kind|dùng cho|dung cho)$").unwrap());

pub fn rows_to_glossary(rows: &[Vec<String>]) -> ImportResult {
    let mut out = ImportResult { terms: vec![], asr: vec![] };
    if rows.is_empty() {
        return out;
    }
    let h: Vec<String> = rows[0].iter().map(|c| c.trim().to_string()).collect();
    let find = |re: &Regex| h.iter().position(|c| re.is_match(c)).map(|i| i as i64).unwrap_or(-1);
    let has_head = find(&H_SRC) >= 0 || find(&H_TGT) >= 0;
    let (src_i, tgt_i, lang_i, type_i) = if has_head { (find(&H_SRC).max(0), find(&H_TGT), find(&H_LANG), find(&H_TYPE)) } else { (0, 1, 2, -1) };
    let cell = |r: &Vec<String>, i: i64| if i >= 0 { r.get(i as usize).map(|s| s.trim().to_string()).unwrap_or_default() } else { String::new() };
    for r in rows.iter().skip(if has_head { 1 } else { 0 }) {
        let src = cell(r, src_i);
        let tgt = cell(r, tgt_i);
        let ty = cell(r, type_i).to_lowercase();
        let lang = cell(r, lang_i);
        if src.is_empty() {
            continue;
        }
        if tgt.is_empty() || ty == "asr" || ty == "nhận dạng" || ty == "nhan dang" {
            out.asr.push(src);
        } else {
            out.terms.push(GlossaryTerm { src, tgt, lang: if LANG_CODE.is_match(&lang) { lang } else { String::new() } });
        }
    }
    out.terms = dedupe_terms(std::mem::take(&mut out.terms));
    out
}

pub fn import_text(text: &str) -> ImportResult {
    let lines: Vec<String> = text.trim_start_matches('\u{feff}').lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty() && !l.starts_with('#')).collect();
    let csvish = lines.iter().filter(|l| l.contains(',') || l.contains(';')).count() as f64;
    if !lines.is_empty() && !lines.iter().any(|l| l.contains("=>")) && csvish > lines.len() as f64 * 0.6 {
        return rows_to_glossary(&parse_csv(text));
    }
    let mut out = ImportResult { terms: vec![], asr: vec![] };
    for l in &lines {
        match parse_term_line(l) {
            Some(t) => out.terms.push(t),
            None => out.asr.push(l.clone()),
        }
    }
    out.terms = dedupe_terms(std::mem::take(&mut out.terms));
    out
}

pub fn migrate_legacy_glossary(lines: &[String]) -> Glossary {
    let r = import_text(&lines.join("\n"));
    Glossary { asr: r.asr, terms: r.terms, asr_from_terms: true }
}
