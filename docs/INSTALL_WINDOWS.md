# Cài và chạy trên Windows

## Cách dễ nhất: bộ cài (cho người không rành máy tính)

1. Tải `OpenLiva-Setup-0.4.0.exe`, bấm đúp. App tự cài và tự mở, không hỏi gì thêm.
   - Windows có thể hiện "Windows protected your PC" (vì bộ cài chưa ký số): bấm **More info → Run anyway**.
   - Lần đầu Windows hỏi tường lửa: chọn **Private networks** để điện thoại trong Wi-Fi hội trường xem được phụ đề.
2. Trang điều khiển mở bằng trình duyệt mặc định của máy (muốn thu âm thanh từng tab thì nên dùng Chrome/Edge). Vào **Cài đặt → API key**: mở link Google AI Studio, tạo key, dán vào, bấm **Lưu & kiểm tra**.
3. Chọn chế độ, ngôn ngữ trước. Bấm **Chia sẻ & dịch** (hoặc Ctrl+Alt+T) → chọn tab YouTube/Meet (nên chọn *tab*, không chọn cả màn hình) → phụ đề chạy ngay.
4. Phụ đề nổi tự hiện khi bắt đầu dịch. Ctrl+Alt+O ẩn/hiện, Ctrl+Alt+E để kéo thả và chỉnh nhanh ngay trên màn hình (Esc là xong).
5. Khán giả dùng điện thoại: **Cài đặt → Khán giả** → bật LAN → chiếu mã QR.
6. Bản ghi (âm thanh + phụ đề SRT) của từng phiên: tab **Bản ghi**, hoặc thư mục `C:\Users\<tên>\OpenLiva Recordings`.

Đóng trình duyệt không tắt OpenLiva. Muốn tắt hẳn: khay hệ thống → **Thoát OpenLiva**. Gỡ cài: Settings → Apps → OpenLiva.

Nhà phát triển đóng gói bằng `npm run win:setup` (bộ cài) hoặc `npm run win:portable` (bản portable), file nằm ở `release/`, chạy thử app desktop bằng `npm run dev:app`.

## Cách cho nhà phát triển (chạy từ mã nguồn)

## 1. Chuẩn bị

- Windows 10/11, Chrome hoặc Edge bản mới.
- Node.js **22.12 trở lên** từ https://nodejs.org (chọn bản LTS). Kiểm tra: mở PowerShell, gõ `node -v`.
- Một hoặc nhiều Google API key lấy tại https://aistudio.google.com/apikey. Không có key vẫn chạy được chế độ MOCK để thử giao diện.

## 2. Cài

Mở PowerShell trong thư mục dự án:

```powershell
npm install
copy .env.example .env
notepad .env
```

Trong Notepad, điền key vào `GEMINI_API_KEY_1=`, `GEMINI_API_KEY_2=`… rồi lưu. Không chia sẻ file `.env` cho ai.

## 3. Chạy để dùng (khuyên dùng tại hội nghị)

```powershell
npm run build
npm start
```

Mở **http://127.0.0.1:8787/admin**. Cửa sổ PowerShell phải để mở suốt buổi; đóng nó là OpenLiva dừng.

Dừng: bấm *Dừng và ngắt Google* trên trang Admin, rồi bấm `Ctrl+C` trong PowerShell.

## 4. Chạy để phát triển giao diện

```powershell
npm run dev
```

Mở **http://127.0.0.1:5173/admin**. Trang tự nạp lại khi sửa code.
Đường dẫn Overlay/Trang xem trên Admin dùng cùng cổng với trang Admin đang mở (5173 khi dev). Tại hội nghị nên chạy bản build (`npm start`, cổng 8787) để OBS không phụ thuộc vào dev server.

## 5. Tường lửa

Mặc định OpenLiva chỉ nghe trên `127.0.0.1`, Windows Firewall không hỏi gì. Nếu bật `LAN_VIEWER_ENABLED=true`, Windows sẽ hỏi cho phép OpenLiva trên mạng: chỉ chọn **Private network**.

Gặp lỗi: xem [TROUBLESHOOTING.md](TROUBLESHOOTING.md).
