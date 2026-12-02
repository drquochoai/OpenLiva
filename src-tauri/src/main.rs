#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Bản máy tính. Toàn bộ code nằm trong lib.rs để bản Android dùng chung.
fn main() {
    openliva_lib::run();
}
