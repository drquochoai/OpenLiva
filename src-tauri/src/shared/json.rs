// Đọc JSON kiểu "lỏng" như JS: thiếu trường / sai kiểu → giá trị mặc định.

use serde_json::Value;

pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|x| x != 0.0 && !x.is_nan()).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

pub fn num(v: Option<&Value>) -> Option<f64> {
    v.and_then(|x| x.as_f64()).filter(|x| x.is_finite())
}

pub fn num_or(v: Option<&Value>, def: f64) -> f64 {
    num(v).unwrap_or(def)
}

pub fn str_of(v: Option<&Value>) -> Option<&str> {
    v.and_then(|x| x.as_str())
}

pub fn string_or(v: Option<&Value>, def: &str) -> String {
    str_of(v).unwrap_or(def).to_string()
}

/// Gộp nông kiểu `{...a, ...b}` (b ghi đè a). Cả hai phải là object; ngược lại trả `b` hoặc `a`.
pub fn merge(a: &Value, b: &Value) -> Value {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            let mut o = x.clone();
            for (k, v) in y {
                o.insert(k.clone(), v.clone());
            }
            Value::Object(o)
        }
        (_, Value::Object(_)) => b.clone(),
        _ => a.clone(),
    }
}
