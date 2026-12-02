# OpenLiva

Phiên dịch hội nghị thời gian thực, mã nguồn mở, chạy ngay trên máy của bạn.
Nói một thứ tiếng, khán giả đọc phụ đề và nghe giọng dịch bằng tiếng của họ.

*Real-time conference interpretation that runs on your own computer: live captions and translated voice. The app has a Vietnamese and English interface.*

## Làm được gì

- Dịch từ micro, mixer, hoặc âm thanh của một tab trình duyệt (YouTube, Meet, Zoom web).
- Phụ đề nổi trong suốt trên mọi cửa sổ, kể cả PowerPoint đang trình chiếu.
- Khán giả quét mã QR để đọc phụ đề hoặc nghe giọng dịch trên điện thoại.
- Đưa phụ đề vào OBS, chọn trong hơn 30 mẫu có sẵn.
- Chạy trên Windows (bản chính) và Android.

Bạn cần tự có API key, ví dụ key Google Gemini lấy tại [Google AI Studio](https://aistudio.google.com/apikey).
Key nằm trên máy bạn. Âm thanh được gửi tới nhà cung cấp AI mà bạn chọn, xem [PRIVACY.md](PRIVACY.md).

## Cài trên Windows

1. Tải bản **setup** (cài đặt) hoặc **portable** (chạy ngay) ở mục Releases của kho mã này.
2. Mở OpenLiva. Trang điều khiển tự hiện trong trình duyệt.
3. Vào **Cài đặt → API key**, dán key rồi bấm **Lưu & kiểm tra**.
4. Bấm **Bắt đầu dịch** và chọn nguồn âm thanh.

| Phím tắt | Tác dụng |
|---|---|
| Ctrl+Alt+T | Bắt đầu / dừng dịch |
| Ctrl+Alt+O | Ẩn / hiện phụ đề nổi |
| Ctrl+Alt+E | Chỉnh nhanh phụ đề trên màn hình |

Nên có Chrome hoặc Edge, vì Firefox không thu được âm thanh của một tab.

## Tự build

Cần [Node.js 22.12+](https://nodejs.org), [Rust](https://rustup.rs) và Visual Studio Build Tools (C++).
Bản Android cần thêm các công cụ ghi trong [docs/android.md](docs/android.md).

```bash
npm install
npm run win:setup      # Windows: file cài đặt
npm run win:portable   # Windows: file portable
npm run apk            # Android: file APK
```

File ra nằm trong `release/`.

## Cấu trúc thư mục

```
src-tauri/    Phần lõi bằng Rust (Tauri 2)
  src/server/     server, phiên dịch, kết nối nhà cung cấp AI
  src/platform/   phần riêng của từng hệ điều hành
  src/desktop.rs  phụ đề nổi, khay hệ thống, phím tắt
  gen/android/    phần Android
web/          Giao diện React (điều khiển, phụ đề, trang khán giả)
src/shared/   Dữ liệu dùng chung: mẫu phụ đề, ngôn ngữ, phím tắt
scripts/      Script build
test/         Kiểm thử phần dùng chung
docs/         Tài liệu
```

## Tài liệu

[Danh mục tài liệu](docs/README.md) · [Đóng góp](CONTRIBUTING.md) · [Bảo mật](SECURITY.md) · [Lịch sử thay đổi](CHANGELOG.md)

## Giấy phép

[GNU AGPL-3.0 trở lên](LICENSE). Copyright (C) 2026 OpenLiva, by bsquochoainew.

Ai cũng được dùng, sửa và chia sẻ. Nếu bạn sửa rồi phát hành, hoặc cho người khác dùng qua mạng, bạn phải công khai mã nguồn đã sửa.
Thư viện bên thứ ba: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
