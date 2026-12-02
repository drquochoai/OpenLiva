// Bảng dữ liệu tĩnh xuất từ TS (scripts/export-shared.ts → src-tauri/data/shared.json): mẫu phụ đề, ngôn ngữ,
// phím tắt mặc định. Nhúng vào file chạy, đọc một lần.

use once_cell::sync::Lazy;
use serde_json::Value;

static RAW: &str = include_str!("../../data/shared.json");

pub static SHARED: Lazy<Value> = Lazy::new(|| serde_json::from_str(RAW).expect("shared.json hỏng"));

pub fn get(key: &str) -> &'static Value {
    &SHARED[key]
}
