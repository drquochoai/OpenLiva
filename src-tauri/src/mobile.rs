// App Android (và iOS sau này): chạy CÙNG server OpenLiva ngay trong app, một cửa sổ mở thẳng trang Admin.
// Khác bản máy tính: không khay hệ thống, không phím tắt toàn máy, không phụ đề nổi, không mở Chrome ngoài —
// trang Admin chạy trong WebView của app. Nguồn âm thanh: micro (WebView không có getDisplayMedia).

use std::collections::HashMap;

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

use crate::server::http::{start_server, RunningServer, StartOptions};
use crate::server::logger::Logger;
use crate::server::secrets::Codec;

const LOG: Logger = Logger::new("mobile");

pub fn run() {
    // reqwest và tokio-tungstenite dùng rustls trên Android; chọn rõ bộ mã hóa để không phụ thuộc thứ tự nạp crate.
    let _ = rustls::crypto::ring::default_provider().install_default();

    tauri::Builder::default()
        .setup(|app| {
            // /data/data/vn.openliva.app/... — thư mục riêng của app, gỡ app là mất.
            let base = app.path().app_data_dir()?;
            let data_dir = base.join("data");
            let rec = base.join("Recordings");
            std::fs::create_dir_all(&data_dir)?;
            std::fs::create_dir_all(&rec)?;

            let mut env: HashMap<String, String> = HashMap::new();
            env.insert("DATA_DIR".into(), data_dir.to_string_lossy().into_owned());
            env.insert("RECORDINGS_DIR".into(), rec.to_string_lossy().into_owned());
            env.insert("TEST_MODE".into(), "false".into());

            let opts = StartOptions { ports: vec![8787, 8797, 8807, 8817], codec: Codec::new(None), env };
            let srv: RunningServer = tauri::async_runtime::block_on(start_server(opts)).map_err(|e| crate::server::errors::describe(&e))?;
            let url = format!("{}/admin", srv.base_url);
            LOG.info(format!("Server chạy ở {}", srv.base_url));
            app.manage(srv);

            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?)).build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("OpenLiva không khởi động được");
}
