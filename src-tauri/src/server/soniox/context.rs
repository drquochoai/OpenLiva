// Bảng thuật ngữ → `context` của Soniox, gửi MỘT LẦN khi mở phiên.
// Soniox giới hạn ~8 000 token → cắt theo ngân sách ký tự, ưu tiên bảng dịch ép.

use serde_json::{json, Value};

use crate::shared::glossary::{asr_vocabulary, Glossary};
use crate::util::jlen;

pub const SONIOX_CONTEXT_CHARS: usize = 7_500;

pub fn soniox_lang(code: &str) -> String {
    let base = code.split('-').next().unwrap_or("").to_lowercase();
    if base == "fil" {
        "tl".into()
    } else {
        base
    }
}

fn matches_target(term_lang: &str, target: &str) -> bool {
    let l = term_lang.to_lowercase();
    let t = target.to_lowercase();
    l.is_empty() || l == t || t.starts_with(&format!("{l}-")) || l.starts_with(&format!("{t}-")) || soniox_lang(&l) == soniox_lang(&t)
}

fn clean(s: &str) -> String {
    let mut out = String::new();
    let mut in_ctrl = false;
    for c in s.chars() {
        if (c as u32) < 0x20 {
            if !in_ctrl {
                out.push(' ');
            }
            in_ctrl = true;
        } else {
            out.push(c);
            in_ctrl = false;
        }
    }
    out.trim().to_string()
}

pub struct SonioxContextResult {
    pub context: Value,
    pub terms_used: usize,
    pub terms_total: usize,
    pub hints_used: usize,
    pub hints_total: usize,
}

pub fn build_soniox_context(glossary: &Glossary, target: Option<&str>, budget: usize) -> SonioxContextResult {
    let general = json!([{ "key": "setting", "value": "live conference talk, subtitles" }]);
    let mut left = budget as i64 - jlen(&json!({ "general": general }).to_string()) as i64;
    let mut pairs: Vec<_> = match target {
        Some(t) => glossary.terms.iter().filter(|x| matches_target(&x.lang, t)).collect(),
        None => vec![],
    };
    pairs.sort_by(|a, b| (!b.lang.is_empty()).cmp(&!a.lang.is_empty()).then(jlen(&b.src).cmp(&jlen(&a.src))));
    let mut translation_terms: Vec<Value> = vec![];
    let mut seen = std::collections::HashSet::new();
    for p in &pairs {
        let (s, t) = (clean(&p.src), clean(&p.tgt));
        let k = s.to_lowercase();
        if s.is_empty() || t.is_empty() || seen.contains(&k) {
            continue;
        }
        let item = json!({ "source": s, "target": t });
        let cost = jlen(&item.to_string()) as i64 + 1;
        if cost > left {
            break;
        }
        left -= cost;
        seen.insert(k);
        translation_terms.push(item);
    }
    let hints_all: Vec<String> = asr_vocabulary(glossary).iter().map(|h| clean(h)).filter(|h| !h.is_empty()).collect();
    let mut terms: Vec<String> = vec![];
    for h in &hints_all {
        let cost = jlen(&Value::String(h.clone()).to_string()) as i64 + 1;
        if cost > left {
            break;
        }
        left -= cost;
        terms.push(h.clone());
    }
    let mut context = json!({ "general": general });
    if !terms.is_empty() {
        context["terms"] = json!(terms);
    }
    if !translation_terms.is_empty() {
        context["translation_terms"] = json!(translation_terms);
    }
    let total: std::collections::HashSet<String> = pairs.iter().map(|p| p.src.to_lowercase()).collect();
    SonioxContextResult { context, terms_used: translation_terms.len(), terms_total: total.len(), hints_used: terms.len(), hints_total: hints_all.len() }
}
