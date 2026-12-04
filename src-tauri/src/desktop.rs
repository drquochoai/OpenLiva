// App desktop OpenLiva (Tauri 2).
//  - Chạy server OpenLiva ngay trong app (một file chạy, không cần Node, không gói Chromium).
//  - Mở trang Admin bằng trình duyệt mặc định của hệ thống (thu âm thanh từng TAB cần Chrome/Edge).
//  - Cửa sổ "phụ đề nổi": trong suốt, luôn trên cùng (kể cả trên PowerPoint trình chiếu), chuột bấm xuyên qua.
//  - Biểu tượng ở khay hệ thống: mở Admin, bật/tắt phụ đề nổi, chọn màn hình, thoát.
//  - Phím tắt toàn hệ thống; đang dịch thì không cho máy ngủ; chỉ chạy một bản.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::{json, Map, Value};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;

use crate::server::http::{run_action, start_server, AppCtx, DesktopHost, RunningServer, StartOptions};
use crate::server::logger::Logger;
use crate::server::secrets::Codec;
use crate::util::enc;

const LOG: Logger = Logger::new("desktop");
const OVERLAY: &str = "overlay";
const TRAY: &str = "main";

struct DState {
    overlay_visible: bool,
    editing: bool,
    display_id: Option<i64>,
    display_key: Option<String>,
    hotkey_results: Value,
    remote: Option<String>,
}

pub struct Desktop {
    app: AppHandle,
    srv: RunningServer,
    user_data: PathBuf,
    data_dir: PathBuf,
    st: Mutex<DState>,
}

struct Display {
    id: i64,
    /// Tên thiết bị Windows (vd "DISPLAY2") — ổn định hơn số thứ tự khi cắm/rút máy chiếu.
    key: String,
    label: String,
    primary: bool,
    pos: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
}

/// Link Overlay / Phụ đề nổi / trang khán giả của máy Admin → link Overlay trong suốt cho cửa sổ nổi.
pub fn to_remote_overlay(raw: &str) -> Option<String> {
    let mut u = url::Url::parse(raw.trim()).ok()?;
    if !matches!(u.scheme(), "http" | "https") || u.query_pairs().find(|(k, _)| k == "token").map(|(_, v)| v.is_empty()).unwrap_or(true) {
        return None;
    }
    let re = regex::Regex::new(r"^/(overlay|pin|watch|listen|join)/([^/]+)").unwrap();
    let room = re.captures(u.path())?.get(2)?.as_str().to_string();
    u.set_path(&format!("/overlay/{room}"));
    let pairs: Vec<(String, String)> = u.query_pairs().filter(|(k, _)| k != "popup" && k != "desktop").map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
    {
        let mut q = u.query_pairs_mut();
        q.clear();
        for (k, v) in &pairs {
            q.append_pair(k, v);
        }
        q.append_pair("desktop", "1");
    }
    Some(u.to_string())
}

impl Desktop {
    fn ctx(&self) -> &Arc<AppCtx> {
        &self.srv.ctx
    }

    fn remote_file(&self) -> PathBuf {
        self.user_data.join("remote-overlay.json")
    }

    fn display_file(&self) -> PathBuf {
        self.user_data.join("overlay-display.json")
    }

    fn displays(&self) -> Vec<Display> {
        let primary = self.app.primary_monitor().ok().flatten();
        let mut ms = self.app.available_monitors().unwrap_or_default();
        // Đánh số từ trái sang phải (giống cách người dùng nhìn bàn làm việc), không theo thứ tự hệ điều hành trả về.
        ms.sort_by_key(|m| (m.position().x, m.position().y));
        let n = ms.len();
        ms.iter()
            .enumerate()
            .map(|(i, m)| {
                let is_primary = primary.as_ref().map(|p| p.position() == m.position() && p.size() == m.size()).unwrap_or(i == 0);
                let key = m.name().cloned().filter(|n| !n.is_empty()).map(|n| n.trim_start_matches(r"\\.\").to_string()).unwrap_or_else(|| format!("{}x{}@{},{}", m.size().width, m.size().height, m.position().x, m.position().y));
                let side = if n < 2 { "" } else if i == 0 { ", bên trái" } else if i == n - 1 { ", bên phải" } else { ", ở giữa" };
                let role = if is_primary { "chính" } else { "phụ" };
                let label = format!("Màn hình {} ({role}{side}) · {}×{} · {key}", i + 1, m.size().width, m.size().height);
                Display { id: i as i64 + 1, key, label, primary: is_primary, pos: *m.position(), size: *m.size() }
            })
            .collect()
    }

    /// Màn hình đã chọn (lưu theo tên thiết bị, sống qua khởi động lại). Chưa chọn lần nào:
    /// có từ 2 màn hình → màn hình PHỤ đầu tiên (thường là máy chiếu, giống PowerPoint), không thì màn hình chính.
    fn target_display(&self) -> Option<Display> {
        let (want_id, want_key) = {
            let s = self.st.lock();
            (s.display_id, s.display_key.clone())
        };
        let mut ds = self.displays();
        let i = want_key
            .as_ref()
            .and_then(|k| ds.iter().position(|d| &d.key == k))
            .or_else(|| ds.iter().position(|d| Some(d.id) == want_id))
            .or_else(|| ds.iter().position(|d| !d.primary))
            .or_else(|| ds.iter().position(|d| d.primary))
            .unwrap_or(0);
        (i < ds.len()).then(|| ds.swap_remove(i))
    }

    fn choose_display(&self, id: i64) {
        let key = self.displays().into_iter().find(|d| d.id == id).map(|d| d.key);
        {
            let mut s = self.st.lock();
            s.display_id = Some(id);
            if key.is_some() {
                s.display_key = key.clone();
            }
        }
        if let Some(k) = key {
            let _ = std::fs::write(self.display_file(), json!({ "key": k }).to_string());
            LOG.info(format!("Phụ đề nổi: chọn màn hình {id} ({k})"));
        }
    }

    fn overlay_url(&self) -> String {
        if let Some(r) = self.st.lock().remote.clone() {
            return r;
        }
        format!("{}/overlay/main?token={}&desktop=1", self.srv.base_url, enc(&self.ctx().viewer_token()))
    }

    fn overlay(&self) -> Option<WebviewWindow> {
        self.app.get_webview_window(OVERLAY)
    }

    fn fit(&self, w: &WebviewWindow) {
        let Some(d) = self.target_display() else { return };
        // Hai màn hình khác tỉ lệ (laptop 150 %, máy chiếu 100 %): chuyển sang màn kia làm Windows tự co giãn cửa sổ
        // theo DPI mới → đặt lại vị trí + kích thước tới khi khớp đúng khung màn hình đích.
        for _ in 0..3 {
            let _ = w.set_position(d.pos);
            let _ = w.set_size(d.size);
            if fits(w, &d) {
                return;
            }
        }
    }

    fn show_overlay(self: &Arc<Self>) {
        let w = match self.overlay() {
            Some(w) => w,
            None => {
                let Ok(url) = self.overlay_url().parse() else { return };
                let me = self.clone();
                let built = WebviewWindowBuilder::new(&self.app, OVERLAY, WebviewUrl::External(url))
                    .title("OpenLiva — phụ đề")
                    .transparent(true)
                    .decorations(false)
                    .resizable(false)
                    .maximizable(false)
                    .minimizable(false)
                    .focusable(false)
                    .focused(false)
                    .skip_taskbar(true)
                    .shadow(false)
                    .always_on_top(true)
                    .visible(false)
                    .build();
                let w = match built {
                    Ok(w) => w,
                    Err(e) => {
                        LOG.error(format!("Không mở được cửa sổ phụ đề nổi: {e}"));
                        return;
                    }
                };
                w.on_window_event(move |ev| {
                    if let tauri::WindowEvent::Destroyed = ev {
                        let mut s = me.st.lock();
                        s.overlay_visible = false;
                        s.editing = false;
                        drop(s);
                        me.refresh_tray();
                    }
                });
                // Chuột bấm xuyên qua tới PowerPoint/cửa sổ bên dưới.
                let _ = w.set_ignore_cursor_events(true);
                let _ = w.set_visible_on_all_workspaces(true);
                w
            }
        };
        self.fit(&w);
        let _ = w.show();
        raise_topmost(&w);
        self.st.lock().overlay_visible = true;
        self.refresh_tray();
    }

    /// Chế độ chỉnh nhanh: cửa sổ phụ đề nhận chuột/bàn phím để kéo thả, chỉnh cỡ chữ, chọn mẫu.
    fn set_editing(self: &Arc<Self>, on: bool) {
        let (remote, visible) = {
            let s = self.st.lock();
            (s.remote.is_some(), s.overlay_visible)
        };
        if on && remote {
            return; // chỉnh kiểu phụ đề ở máy Admin (máy này chỉ nhận)
        }
        if on && !visible {
            self.show_overlay();
        }
        let Some(w) = self.overlay() else { return };
        self.st.lock().editing = on;
        let _ = w.set_ignore_cursor_events(!on);
        let _ = w.set_focusable(on);
        if on {
            let _ = w.show();
            let _ = w.set_focus();
        }
        let _ = w.eval(&format!("window.dispatchEvent(new CustomEvent('ol-edit', {{ detail: {on} }}))"));
        self.refresh_tray();
    }

    fn hide_overlay(self: &Arc<Self>) {
        if self.st.lock().editing {
            self.set_editing(false);
        }
        if let Some(w) = self.overlay() {
            let _ = w.hide();
        }
        self.st.lock().overlay_visible = false;
        self.refresh_tray();
    }

    pub fn set_overlay(self: &Arc<Self>, visible: Option<bool>, display_id: Option<i64>, edit: Option<bool>) {
        if let Some(id) = display_id {
            self.choose_display(id);
            if let Some(w) = self.overlay() {
                self.fit(&w);
                raise_topmost(&w);
            }
        }
        match visible {
            Some(true) => self.show_overlay(),
            Some(false) => self.hide_overlay(),
            None => {}
        }
        if let (Some(e), false) = (edit, visible == Some(false)) {
            self.set_editing(e);
        }
    }

    fn set_remote(self: &Arc<Self>, url: Option<String>) {
        self.st.lock().remote = url.clone();
        let _ = std::fs::write(self.remote_file(), json!({ "url": url }).to_string());
        if self.st.lock().editing {
            self.set_editing(false);
        }
        if let Some(w) = self.overlay() {
            if let Ok(u) = self.overlay_url().parse() {
                let _ = w.navigate(u);
            }
        }
        if url.is_some() {
            self.show_overlay();
        }
        self.refresh_tray();
    }

    fn receive_from_clipboard(self: &Arc<Self>) {
        let text = self.app.clipboard().read_text().unwrap_or_default();
        match to_remote_overlay(&text) {
            None => message_box(
                "Nhận phụ đề từ máy Admin khác",
                "Chưa có link hợp lệ trong clipboard.\n\nTrên máy Admin: Liên kết → “Máy trình chiếu của diễn giả” → Chép link (cần bật “Cho điện thoại trong cùng mạng vào xem/nghe”). Gửi link sang máy này (Zalo, email, USB…), CHÉP link đó rồi bấm lại mục này.\n\nHai máy phải cùng mạng Wi-Fi/LAN.",
                false,
            ),
            Some(url) => {
                let host = url::Url::parse(&url).ok().and_then(|u| u.host_str().map(|h| format!("{}:{}", h, u.port_or_known_default().unwrap_or(80)))).unwrap_or_default();
                self.set_remote(Some(url));
                self.notify(&format!("Đang hiện phụ đề từ máy Admin {host}"));
            }
        }
    }

    pub fn notify(&self, body: &str) {
        let _ = self.app.notification().builder().title("OpenLiva").body(body).show();
    }

    /// Mở Admin bằng trình duyệt mặc định. Mặc định là Firefox (không thu được âm thanh tab) thì mở bằng Chrome/Edge nếu có.
    pub fn open_admin(&self) {
        let url = format!("{}/admin", self.srv.base_url);
        if crate::platform::default_browser_is_firefox() {
            if let Some(exe) = find_chromium() {
                let mut c = std::process::Command::new(exe);
                c.arg("--new-window").arg(&url);
                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    c.creation_flags(0x0000_0008); // DETACHED_PROCESS
                }
                if c.spawn().is_ok() {
                    return;
                }
            }
        }
        let _ = open::that_detached(&url);
    }

    fn apply_hotkeys(self: &Arc<Self>, map: &Value) -> Value {
        let gs = self.app.global_shortcut();
        let _ = gs.unregister_all();
        let mut out = Map::new();
        let mut bad = vec![];
        if let Value::Object(m) = map {
            for (action, acc) in m {
                let Some(acc) = acc.as_str().filter(|a| !a.is_empty()) else { continue };
                let me = self.clone();
                let a = action.clone();
                let ok = gs
                    .on_shortcut(acc, move |_app, _sc, ev| {
                        if ev.state() == ShortcutState::Pressed {
                            let (me, a) = (me.clone(), a.clone());
                            tauri::async_runtime::spawn(async move { me.run_hotkey(&a).await });
                        }
                    })
                    .is_ok();
                if !ok {
                    bad.push(format!("{action} ({acc})"));
                }
                out.insert(action.clone(), json!(ok));
            }
        }
        if !bad.is_empty() {
            LOG.warn(format!("Không đăng ký được phím tắt (app khác đang dùng): {}", bad.join(", ")));
        }
        let v = Value::Object(out);
        self.st.lock().hotkey_results = v.clone();
        self.refresh_tray();
        v
    }

    async fn run_hotkey(self: &Arc<Self>, action: &str) {
        let r = run_action(self.ctx(), action).await;
        if action == "toggleTranslate" && r == "start-requested" {
            // Bắt đầu dịch cần trang Admin (trình duyệt) mở nguồn âm thanh. Không có Admin → mở và nhắc.
            tokio::time::sleep(Duration::from_millis(2500)).await;
            if !self.ctx().room.is_running() {
                self.open_admin();
                self.notify("Chưa bắt đầu được: hãy bấm \"Chia sẻ & dịch\" trong trang điều khiển (trình duyệt cần bạn chọn tab/màn hình một lần).");
            }
        }
        if action == "toggleTranslate" && r == "stopped" {
            self.notify("Đã dừng dịch.");
        }
        if action == "toggleMute" && r != "not-running" {
            self.notify(if r == "muted" { "Đã tạm dừng nhận tiếng." } else { "Đã tiếp tục nhận tiếng." });
        }
    }

    fn build_menu(&self) -> tauri::Result<Menu<Wry>> {
        let app = &self.app;
        let (visible, editing, remote) = {
            let s = self.st.lock();
            (s.overlay_visible, s.editing, s.remote.clone())
        };
        let menu = Menu::new(app)?;
        menu.append(&MenuItem::with_id(app, "admin", "Mở trang điều khiển OpenLiva", true, None::<&str>)?)?;
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        let where_ = if self.displays().len() > 1 { self.target_display().map(|d| format!(" — Màn hình {}", d.id)).unwrap_or_default() } else { String::new() };
        menu.append(&CheckMenuItem::with_id(app, "overlay", format!("Phụ đề nổi trên màn hình{where_}"), true, visible, None::<&str>)?)?;
        menu.append(&MenuItem::with_id(app, "edit", if editing { "Xong chỉnh phụ đề (khóa lại)" } else { "Chỉnh nhanh phụ đề (kéo thả)…" }, remote.is_none(), None::<&str>)?)?;
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        match &remote {
            Some(r) => {
                let host = url::Url::parse(r).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default();
                menu.append(&MenuItem::with_id(app, "remote-off", format!("Đang nhận phụ đề từ {host} — bấm để dùng lại phụ đề máy này"), true, None::<&str>)?)?;
            }
            None => menu.append(&MenuItem::with_id(app, "remote", "Nhận phụ đề từ máy Admin khác (dán link đã chép)…", true, None::<&str>)?)?,
        }
        let ds = self.displays();
        if ds.len() > 1 {
            let target = self.target_display().map(|d| d.id);
            let sub = Submenu::with_id(app, "displays", "Hiện phụ đề ở màn hình", true)?;
            for d in &ds {
                sub.append(&CheckMenuItem::with_id(app, format!("disp:{}", d.id), &d.label, true, Some(d.id) == target, None::<&str>)?)?;
            }
            menu.append(&sub)?;
        }
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        menu.append(&MenuItem::with_id(app, "rec", "Mở thư mục bản ghi (âm thanh + phụ đề SRT)", true, None::<&str>)?)?;
        menu.append(&MenuItem::with_id(app, "data", "Mở thư mục dữ liệu (nhật ký, thống kê)", true, None::<&str>)?)?;
        menu.append(&MenuItem::with_id(app, "addr", format!("Địa chỉ: {}", self.srv.base_url), false, None::<&str>)?)?;
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        menu.append(&MenuItem::with_id(app, "quit", "Thoát OpenLiva", true, None::<&str>)?)?;
        Ok(menu)
    }

    pub fn refresh_tray(&self) {
        let Some(tray) = self.app.tray_by_id(TRAY) else { return };
        if let Ok(m) = self.build_menu() {
            let _ = tray.set_menu(Some(m));
        }
        let visible = self.st.lock().overlay_visible;
        let _ = tray.set_tooltip(Some(format!("OpenLiva — {}", if visible { "đang hiện phụ đề nổi" } else { "đang chạy" })));
    }

    fn on_menu(self: &Arc<Self>, id: &str) {
        let me = self.clone();
        let id = id.to_string();
        // Không mở/đóng cửa sổ ngay trong xử lý sự kiện menu (luồng giao diện) → chạy ở luồng nền.
        tauri::async_runtime::spawn(async move {
            match id.as_str() {
                "admin" => me.open_admin(),
                "overlay" => {
                    let v = me.st.lock().overlay_visible;
                    me.set_overlay(Some(!v), None, None);
                }
                "edit" => {
                    let e = me.st.lock().editing;
                    me.set_editing(!e);
                }
                "remote" => me.receive_from_clipboard(),
                "remote-off" => me.set_remote(None),
                "rec" => {
                    let _ = std::fs::create_dir_all(&me.ctx().recordings.root);
                    let _ = open::that_detached(&me.ctx().recordings.root);
                }
                "data" => {
                    let _ = open::that_detached(&me.data_dir);
                }
                "quit" => {
                    me.srv.close().await;
                    me.app.exit(0);
                }
                other => {
                    if let Some(id) = other.strip_prefix("disp:").and_then(|x| x.parse::<i64>().ok()) {
                        // Chọn màn hình = muốn thấy phụ đề ở đó → bật luôn.
                        me.set_overlay(Some(true), Some(id), None);
                    }
                    me.refresh_tray();
                }
            }
        });
    }
}

/// Cầu nối cho server (Admin điều khiển cửa sổ phụ đề nổi qua HTTP).
struct Host(Arc<Desktop>);

impl DesktopHost for Host {
    fn info(&self) -> Value {
        let d = &self.0;
        let displays: Vec<Value> = d.displays().iter().map(|x| json!({ "id": x.id, "label": x.label, "primary": x.primary })).collect();
        let target = d.target_display().map(|x| x.id);
        let s = d.st.lock();
        json!({ "overlayVisible": s.overlay_visible, "editing": s.editing, "displays": displays, "displayId": target })
    }
    fn set_overlay(&self, visible: Option<bool>, display_id: Option<i64>, edit: Option<bool>) {
        self.0.set_overlay(visible, display_id, edit);
    }
    fn open_path(&self, p: &Path) {
        let _ = open::that_detached(p);
    }
    fn open_admin(&self) {
        self.0.open_admin();
    }
    fn apply_hotkeys(&self, map: &Value) -> Value {
        self.0.apply_hotkeys(map)
    }
    fn hotkey_results(&self) -> Value {
        self.0.st.lock().hotkey_results.clone()
    }
}

/// Cửa sổ phụ đề đang phủ đúng khung màn hình `d` (sai số 2 px).
fn fits(w: &WebviewWindow, d: &Display) -> bool {
    let (Ok(p), Ok(s)) = (w.outer_position(), w.outer_size()) else { return true };
    (p.x - d.pos.x).abs() <= 2 && (p.y - d.pos.y).abs() <= 2 && (s.width as i64 - d.size.width as i64).abs() <= 2 && (s.height as i64 - d.size.height as i64).abs() <= 2
}

/// Ứng dụng trình chiếu đôi khi giành lớp trên cùng → đưa phụ đề lên lại.
fn raise_topmost(w: &WebviewWindow) {
    let _ = w.set_always_on_top(true);
    #[cfg(windows)]
    if let Ok(h) = w.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE};
        unsafe {
            SetWindowPos(h.0 as _, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }
}

fn find_chromium() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let env = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.to_string());
        let pf = env("PROGRAMFILES", r"C:\Program Files");
        let pf86 = env("PROGRAMFILES(X86)", r"C:\Program Files (x86)");
        let local = env("LOCALAPPDATA", "");
        let c = [
            Path::new(&pf).join(r"Google\Chrome\Application\chrome.exe"),
            Path::new(&pf86).join(r"Google\Chrome\Application\chrome.exe"),
            Path::new(&local).join(r"Google\Chrome\Application\chrome.exe"),
            Path::new(&pf86).join(r"Microsoft\Edge\Application\msedge.exe"),
            Path::new(&pf).join(r"Microsoft\Edge\Application\msedge.exe"),
        ];
        c.into_iter().find(|p| p.exists())
    }
    #[cfg(target_os = "macos")]
    {
        ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
            .iter()
            .map(PathBuf::from)
            .find(|p| p.exists())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let path = std::env::var("PATH").unwrap_or_default();
        ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]
            .iter()
            .flat_map(|n| path.split(':').map(move |d| Path::new(d).join(n)))
            .find(|p| p.exists())
    }
}

/// Hộp thông báo hệ thống (lỗi khởi động, nhắc người dùng).
pub fn message_box(title: &str, text: &str, error: bool) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_ICONINFORMATION, MB_OK, MB_SETFOREGROUND};
        let w = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let (t, m) = (w(title), w(text));
        let icon = if error { MB_ICONERROR } else { MB_ICONINFORMATION };
        unsafe {
            MessageBoxW(std::ptr::null_mut(), m.as_ptr(), t.as_ptr(), MB_OK | icon | MB_SETFOREGROUND);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = error;
        eprintln!("{title}: {text}");
        #[cfg(target_os = "macos")]
        let _ = std::process::Command::new("osascript").arg("-e").arg(format!("display dialog {:?} with title {:?} buttons {{\"OK\"}}", text, title)).spawn();
        #[cfg(all(unix, not(target_os = "macos")))]
        let _ = std::process::Command::new("zenity").arg(if error { "--error" } else { "--info" }).arg(format!("--title={title}")).arg(format!("--text={text}")).spawn();
    }
}

/// Đang dịch thì KHÔNG cho máy ngủ / tắt màn hình; dừng dịch thì trả lại bình thường.
fn keep_awake_while_translating(ctx: Arc<AppCtx>) {
    std::thread::spawn(move || {
        let mut awake = crate::platform::KeepAwake::new();
        let mut on = false;
        loop {
            std::thread::sleep(Duration::from_secs(2));
            let running = ctx.room.is_running();
            if running == on {
                continue;
            }
            on = running;
            awake.set(on);
        }
    });
}

/// Thư mục dữ liệu: cùng chỗ với bản Electron cũ (%APPDATA%\OpenLiva) để giữ nguyên key, cài đặt, thống kê.
/// Bản portable (file chạy tên có "portable" hoặc có thư mục OpenLiva-data cạnh file chạy): mọi thứ nằm cạnh file chạy.
fn paths() -> (PathBuf, Option<PathBuf>) {
    let exe = std::env::current_exe().ok();
    let exe_dir = exe.as_ref().and_then(|e| e.parent().map(Path::to_path_buf));
    let portable_name = exe.as_ref().and_then(|e| e.file_name()).map(|n| n.to_string_lossy().to_lowercase().contains("portable")).unwrap_or(false);
    if let Some(dir) = exe_dir {
        let root = dir.join("OpenLiva-data");
        if portable_name || root.is_dir() {
            let _ = std::fs::create_dir_all(&root);
            return (root.clone(), Some(root.join("Recordings")));
        }
    }
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from(".")).join("OpenLiva");
    let _ = std::fs::create_dir_all(&base);
    (base, None)
}

pub fn run() {
    let (user_data, portable_rec) = paths();
    let data_dir = std::env::var("DATA_DIR").map(PathBuf::from).unwrap_or_else(|_| user_data.join("data"));
    let mut env: HashMap<String, String> = HashMap::new();
    env.insert("DATA_DIR".into(), data_dir.to_string_lossy().into_owned());
    // Bản cài cho người dùng cuối: an toàn chi phí do "Trần chi phí mỗi phiên" lo, không tự dừng ở phút 15.
    env.insert("TEST_MODE".into(), "false".into());
    // Bản ghi phiên ở <home>\OpenLiva Recordings: dễ tìm, KHÔNG nằm trong Documents (thường bị OneDrive đồng bộ).
    let rec = portable_rec.unwrap_or_else(|| dirs::home_dir().unwrap_or_else(|| user_data.clone()).join("OpenLiva Recordings"));
    env.insert("RECORDINGS_DIR".into(), rec.to_string_lossy().into_owned());
    let display_key: Option<String> = std::fs::read_to_string(user_data.join("overlay-display.json")).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).and_then(|v| v["key"].as_str().map(String::from));
    let remote: Option<String> = std::fs::read_to_string(user_data.join("remote-overlay.json")).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).and_then(|v| v["url"].as_str().map(String::from));

    let ud = user_data.clone();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(d) = app.try_state::<Arc<Desktop>>() {
                d.open_admin();
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(move |app| {
            let handle = app.handle().clone();
            let opts = StartOptions { ports: vec![8787, 8797, 8807, 8817], codec: Codec::new(Some(ud.clone())), env };
            let srv = match tauri::async_runtime::block_on(start_server(opts)) {
                Ok(s) => s,
                Err(e) => {
                    message_box("OpenLiva không khởi động được", &format!("{}\n\nThử khởi động lại máy, hoặc đóng phần mềm đang dùng cổng 8787.", crate::server::errors::describe(&e)), true);
                    std::process::exit(1);
                }
            };
            let d = Arc::new(Desktop {
                app: handle.clone(),
                srv,
                user_data: ud.clone(),
                data_dir: data_dir.clone(),
                st: Mutex::new(DState { overlay_visible: false, editing: false, display_id: None, display_key, hotkey_results: json!({}), remote }),
            });
            app.manage(d.clone());
            let ctx = d.ctx().clone();
            tauri::async_runtime::block_on(async { ctx.set_desktop(Arc::new(Host(d.clone()))) });
            let _ = std::fs::create_dir_all(&ctx.recordings.root);
            keep_awake_while_translating(ctx.clone());

            let (dm, dt) = (d.clone(), d.clone());
            let mut tray = TrayIconBuilder::with_id(TRAY)
                .tooltip("OpenLiva")
                .show_menu_on_left_click(false)
                .on_menu_event(move |_app, ev| dm.on_menu(ev.id().as_ref()))
                .on_tray_icon_event(move |_tray, ev| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                        dt.open_admin();
                    }
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            if let Ok(m) = d.build_menu() {
                tray = tray.menu(&m);
            }
            tray.build(app)?;
            let hk = ctx.store.lock().get().hotkeys.clone();
            d.apply_hotkeys(&hk);
            if d.st.lock().remote.is_some() {
                d.show_overlay();
            }

            // Màn hình cắm/rút, đổi độ phân giải → cửa sổ phụ đề theo kịp; ứng dụng trình chiếu giành lớp trên cùng → đưa lên lại.
            let dk = d.clone();
            tauri::async_runtime::spawn(async move {
                let mut last = String::new();
                let mut n = 0u64;
                let mut warned = false;
                loop {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    n += 1;
                    let sig: String = dk.displays().iter().map(|x| format!("{}:{:?}{:?};", x.label, x.pos, x.size)).collect();
                    if sig != last {
                        if !last.is_empty() {
                            if let Some(w) = dk.overlay() {
                                dk.fit(&w);
                            }
                            dk.refresh_tray();
                        }
                        last = sig;
                    }
                    if dk.st.lock().overlay_visible {
                        if let Some(w) = dk.overlay() {
                            // Lệch khỏi màn hình đã chọn (đổi DPI, Windows dồn cửa sổ khi đổi chế độ chiếu…) → đưa về lại.
                            if let Some(d) = dk.target_display() {
                                if !fits(&w, &d) {
                                    dk.fit(&w);
                                    if !fits(&w, &d) && !warned {
                                        warned = true;
                                        let (p, sz) = (w.outer_position().ok(), w.outer_size().ok());
                                        LOG.warn(format!("Cửa sổ phụ đề không khớp {}: đang ở {:?} {:?}", d.label, p, sz));
                                    }
                                }
                            }
                            if n % 2 == 0 {
                                raise_topmost(&w);
                            }
                        }
                    }
                }
            });
            if std::env::var("OPENLIVA_NO_BROWSER").map(|v| v.is_empty()).unwrap_or(true) {
                d.open_admin();
            }
            Ok(())
        })
        .build(tauri::generate_context!());
    let app = match app {
        Ok(a) => a,
        Err(e) => {
            message_box("OpenLiva không khởi động được", &format!("{e}\n\nTrên Windows cần Microsoft Edge WebView2 Runtime (có sẵn trên Windows 10/11)."), true);
            std::process::exit(1);
        }
    };
    app.run(|app, ev| match ev {
        // Không thoát khi đóng cửa sổ phụ đề: app sống ở khay hệ thống.
        RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
        RunEvent::Exit => {
            let _ = app.global_shortcut().unregister_all();
        }
        _ => {}
    });
}
