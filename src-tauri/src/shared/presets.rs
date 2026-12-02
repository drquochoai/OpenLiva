// Mẫu phụ đề và chuyển style cũ (port src/shared/presets.ts — dữ liệu mẫu lấy từ shared.json).

use serde_json::{json, Map, Value};

use super::events::{STAGE_HEIGHT, STAGE_WIDTH};
use super::json::{merge, num_or};

pub fn presets() -> &'static Map<String, Value> {
    static EMPTY: once_cell::sync::Lazy<Map<String, Value>> = once_cell::sync::Lazy::new(Map::new);
    super::data::get("presets").as_object().unwrap_or(&EMPTY)
}

pub fn preset_order() -> Vec<String> {
    super::data::get("presetOrder").as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default()
}

pub fn default_style() -> Value {
    super::data::get("defaultStyle").clone()
}

/// Style đã lưu (kể cả dạng v1: paddingPx/bottomOffsetPct/widthPct) → dạng v2 đủ trường. Không kiểm tra miền giá trị.
pub fn migrate_style(input: &Value) -> Value {
    let base = default_style();
    let Some(s) = input.as_object() else { return base };
    if s.get("version").and_then(|v| v.as_f64()) == Some(2.0) {
        let mut out = merge(&base, input);
        out["padding"] = merge(&base["padding"], s.get("padding").unwrap_or(&Value::Null));
        out["margin"] = merge(&base["margin"], s.get("margin").unwrap_or(&Value::Null));
        out["version"] = json!(2);
        return out;
    }
    let p = num_or(s.get("paddingPx"), 18.0);
    let side = ((100.0 - num_or(s.get("widthPct"), 86.0)) / 2.0 / 100.0 * STAGE_WIDTH).round();
    let bottom = (num_or(s.get("bottomOffsetPct"), 5.0) / 100.0 * STAGE_HEIGHT).round();
    let mut rest = s.clone();
    rest.remove("paddingPx");
    rest.remove("bottomOffsetPct");
    rest.remove("widthPct");
    let mut out = merge(&base, &Value::Object(rest));
    let px = (p * 1.4).round();
    out["version"] = json!(2);
    out["padding"] = json!({ "top": p, "right": px, "bottom": p, "left": px });
    out["margin"] = json!({ "top": 54, "right": side, "bottom": bottom, "left": side });
    out["vAlign"] = json!("bottom");
    out
}
