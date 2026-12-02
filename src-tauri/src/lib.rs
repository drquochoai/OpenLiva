// Điểm khởi động chung. Máy tính: main.rs gọi run(). Android: Tauri gọi run() qua #[mobile_entry_point].
//
//   server/, shared/, util   lõi dùng chung mọi nền tảng
//   platform/                lớp mỏng riêng từng hệ điều hành (mã hóa bí mật, ổ đĩa, chống ngủ)
//   desktop.rs               khay hệ thống, phím tắt toàn máy, phụ đề nổi — chỉ build trên máy tính
//   mobile.rs                một cửa sổ mở trang Admin — chỉ build trên Android/iOS
#![allow(dead_code)]

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;
mod platform;
mod server;
mod shared;
mod util;

/// `openliva --server`: chỉ chạy server (không cửa sổ, không khay) — thay `npm start`; Ctrl+C để tắt.
#[cfg(desktop)]
fn run_headless() {
    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().expect("tokio");
    rt.block_on(async {
        let opts = server::http::StartOptions { ports: vec![], codec: server::secrets::Codec::new(None), env: Default::default() };
        let srv = match server::http::start_server(opts).await {
            Ok(s) => s,
            Err(e) => {
                eprintln!("Không khởi động được: {}", server::errors::describe(&e));
                std::process::exit(1);
            }
        };
        let _ = tokio::signal::ctrl_c().await;
        srv.close().await;
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    util::init_clock();
    #[cfg(desktop)]
    {
        if std::env::args().any(|a| a == "--server") {
            run_headless();
        } else {
            desktop::run();
        }
    }
    #[cfg(mobile)]
    mobile::run();
}
