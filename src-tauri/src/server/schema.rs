// Bộ kiểm tra dữ liệu nhỏ thay cho zod: kiểm tra JSON theo mô tả, trả bản đã làm sạch
// (object chỉ giữ các trường đã khai báo — như zod mặc định bỏ trường lạ).

use regex::Regex;
use serde_json::{Map, Value};

pub enum S {
    Any,
    Bool,
    /// Số: min, max, phải nguyên.
    Num { min: f64, max: f64, int: bool },
    /// Chuỗi: độ dài min..max (sau trim nếu `trim`), regex tùy chọn.
    Str { min: usize, max: usize, trim: bool, re: Option<Regex> },
    Enum(&'static [&'static str]),
    Lits(&'static [f64]),
    Obj(Vec<(&'static str, S)>),
    Arr { item: Box<S>, min: usize, max: usize },
    Nullable(Box<S>),
    /// Thiếu trường / undefined → bỏ qua.
    Opt(Box<S>),
    /// Thiếu trường → giá trị mặc định.
    Def(Box<S>, Value),
}

pub fn num(min: f64, max: f64) -> S {
    S::Num { min, max, int: false }
}
pub fn int(min: f64, max: f64) -> S {
    S::Num { min, max, int: true }
}
pub fn string(max: usize) -> S {
    S::Str { min: 0, max, trim: false, re: None }
}
pub fn tstr(min: usize, max: usize) -> S {
    S::Str { min, max, trim: true, re: None }
}
pub fn tstr_re(min: usize, max: usize, re: &str) -> S {
    S::Str { min, max, trim: true, re: Some(Regex::new(re).unwrap()) }
}
pub fn hex() -> S {
    S::Str { min: 0, max: usize::MAX, trim: false, re: Some(Regex::new(r"^#[0-9a-fA-F]{6}$").unwrap()) }
}
pub fn arr(item: S, min: usize, max: usize) -> S {
    S::Arr { item: Box::new(item), min, max }
}
pub fn opt(s: S) -> S {
    S::Opt(Box::new(s))
}
pub fn nullable(s: S) -> S {
    S::Nullable(Box::new(s))
}
pub fn def(s: S, v: Value) -> S {
    S::Def(Box::new(s), v)
}

/// Kiểm tra `v`; lỗi → thông báo kèm đường dẫn trường.
pub fn parse(s: &S, v: &Value) -> Result<Value, String> {
    parse_at(s, v, "")
}

fn parse_at(s: &S, v: &Value, path: &str) -> Result<Value, String> {
    let err = |m: &str| Err(if path.is_empty() { m.to_string() } else { format!("{path}: {m}") });
    match s {
        S::Any => Ok(v.clone()),
        S::Bool => match v {
            Value::Bool(_) => Ok(v.clone()),
            _ => err("Expected boolean"),
        },
        S::Num { min, max, int } => {
            let Some(x) = v.as_f64().filter(|x| x.is_finite()) else { return err("Expected number") };
            if *int && x.fract() != 0.0 {
                return err("Expected integer");
            }
            if x < *min {
                return err(&format!("Number must be greater than or equal to {min}"));
            }
            if x > *max {
                return err(&format!("Number must be less than or equal to {max}"));
            }
            Ok(v.clone())
        }
        S::Str { min, max, trim, re } => {
            let Some(raw) = v.as_str() else { return err("Expected string") };
            let t = if *trim { raw.trim() } else { raw };
            let len = t.encode_utf16().count();
            if len < *min {
                return err(&format!("String must contain at least {min} character(s)"));
            }
            if len > *max {
                return err(&format!("String must contain at most {max} character(s)"));
            }
            if let Some(r) = re {
                if !r.is_match(t) {
                    return err("Invalid");
                }
            }
            Ok(Value::String(t.to_string()))
        }
        S::Enum(opts) => match v.as_str() {
            Some(x) if opts.contains(&x) => Ok(v.clone()),
            _ => err(&format!("Invalid enum value. Expected {}", opts.iter().map(|o| format!("'{o}'")).collect::<Vec<_>>().join(" | "))),
        },
        S::Lits(opts) => match v.as_f64() {
            Some(x) if opts.contains(&x) => Ok(v.clone()),
            _ => err("Invalid literal value"),
        },
        S::Obj(fields) => {
            let Some(o) = v.as_object() else { return err("Expected object") };
            let mut out = Map::new();
            for (k, fs) in fields {
                let p = if path.is_empty() { k.to_string() } else { format!("{path}.{k}") };
                match (o.get(*k), fs) {
                    (None, S::Opt(_)) => {}
                    (None, S::Def(_, d)) => {
                        out.insert(k.to_string(), d.clone());
                    }
                    (None, _) => return Err(format!("{p}: Required")),
                    (Some(x), S::Opt(inner)) => {
                        out.insert(k.to_string(), parse_at(inner, x, &p)?);
                    }
                    (Some(x), S::Def(inner, _)) => {
                        out.insert(k.to_string(), parse_at(inner, x, &p)?);
                    }
                    (Some(x), _) => {
                        out.insert(k.to_string(), parse_at(fs, x, &p)?);
                    }
                }
            }
            Ok(Value::Object(out))
        }
        S::Arr { item, min, max } => {
            let Some(a) = v.as_array() else { return err("Expected array") };
            if a.len() < *min {
                return err(&format!("Array must contain at least {min} element(s)"));
            }
            if a.len() > *max {
                return err(&format!("Array must contain at most {max} element(s)"));
            }
            let mut out = Vec::with_capacity(a.len());
            for (i, x) in a.iter().enumerate() {
                out.push(parse_at(item, x, &format!("{path}[{i}]"))?);
            }
            Ok(Value::Array(out))
        }
        S::Nullable(inner) => {
            if v.is_null() {
                Ok(Value::Null)
            } else {
                parse_at(inner, v, path)
            }
        }
        S::Opt(inner) | S::Def(inner, _) => parse_at(inner, v, path),
    }
}

/// `.partial()` của zod: mọi trường của object thành tùy chọn. Lỗi ở bất kỳ trường có mặt → None.
pub fn parse_partial(s: &S, v: &Value) -> Option<Map<String, Value>> {
    let S::Obj(fields) = s else { return None };
    let o = v.as_object()?;
    let mut out = Map::new();
    for (k, fs) in fields {
        if let Some(x) = o.get(*k) {
            out.insert(k.to_string(), parse(fs, x).ok()?);
        }
    }
    Some(out)
}

/// `{ ...defaults, ...partial }`.
pub fn with_defaults(defaults: &Value, s: &S, v: &Value) -> Value {
    let mut d = defaults.clone();
    if let (Some(obj), Some(p)) = (d.as_object_mut(), parse_partial(s, v)) {
        for (k, x) in p {
            obj.insert(k, x);
        }
    }
    d
}
