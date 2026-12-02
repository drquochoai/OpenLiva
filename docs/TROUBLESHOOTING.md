# Xử lý sự cố

## `npm run dev` báo `[vite] ws proxy error: write ECONNABORTED`

**Nguyên nhân:** proxy WebSocket của Vite giữ nguyên header `Host: 127.0.0.1:5173`. Server OpenLiva chỉ chấp nhận Host đúng cổng 8787 (chống DNS rebinding), nên trả 403 và đóng kết nối. Trên Admin, trạng thái kết nối nhảy liên tục, phụ đề và mức âm không cập nhật.

**Đã sửa** ngày 2026-11-07 trong `vite.config.ts` bằng `changeOrigin: true` cho `/ws` và `/api`. Nếu vẫn gặp, kiểm tra hai dòng proxy trong file đó.

Kiểm tra nhanh: mở http://127.0.0.1:5173/admin, mục *5. Chẩn đoán* phải hiện bảng key và nhật ký.

## Bắt đầu dịch thì mọi key lỗi `Live error: Unexpected server response: 404`

**Đã sửa** ngày 2026-11-07. Thư viện `@google/genai` 3.x mặc định gọi API `v1`, nhưng Live API (nhận dạng giọng nói trực tiếp) chỉ có ở `v1beta`. Code giờ chỉ định `v1beta` (hằng `LIVE_API_VERSION` trong `src-tauri/src/server/gemini/live.rs`).

Nếu gặp lại lỗi 404 hoặc mã đóng `1008 ... not found`: kiểm tra tên model trong `.env`. Lỗi kiểu này không phải do key, nên xoay sang key khác cũng không hết.

## Dán key `AQ.…` (AI Studio mới) bị báo "Đây không giống Google API key (phải bắt đầu bằng AIza…)"
Lỗi của bản 0.4.0 cũ: app kiểm tra key bằng tiền tố `AIza`. Đã sửa: cài bản mới, rồi dán lại key. Bản mới nhận mọi dạng key và hỏi Google để biết đúng hay sai.
- "Google xác nhận key HỢP LỆ… nhưng chưa mở được phiên giọng dịch": key vẫn được lưu. Project đó có thể chưa được dùng model Live. Bật API Gemini cho project, hoặc dùng key của project khác.
- "Đây không giống API key": đoạn dán có khoảng trắng hoặc ký tự lạ. Hãy chép lại đúng cả key.

## Trang Overlay/Watch ở cổng 8787 báo "Giao diện chưa được build"

Cổng 8787 chỉ phục vụ giao diện đã build, và server chỉ kiểm tra thư mục `dist/web` **lúc khởi động**. Chạy `npm run build` rồi khởi động lại server. Khi dev, dùng link ở cổng 5173 (Admin đã tự sinh link theo cổng đang mở, sửa ngày 2026-11-07).

## Báo `EADDRINUSE` hoặc `Port 5173 is in use`

OpenLiva hoặc Vite từ lần chạy trước vẫn đang mở. Đóng cửa sổ PowerShell cũ, hoặc tìm tiến trình:

```powershell
netstat -ano | findstr ":8787 :5173"
taskkill /PID <số PID> /F
```

## "Không tìm thấy file .env — chỉ dùng được chế độ MOCK"

Chưa sao chép `.env.example` thành `.env` trong thư mục gốc dự án. Xem [INSTALL_WINDOWS.md](INSTALL_WINDOWS.md).

## Chọn tab nhưng báo "Nguồn đã chọn KHÔNG có âm thanh"

Chưa bật *Chia sẻ âm thanh của thẻ*, hoặc chọn *Cửa sổ*/*Toàn màn hình* thay vì *Tab*. Xem [AUDIO_SOURCE_HELP.md](AUDIO_SOURCE_HELP.md).

## "Đã có một nguồn khác đang phát"

Một tab Admin khác đang thu. Dừng thu ở tab đó hoặc đóng nó.

## Nhật ký báo "Chuyển API key key#1 → key#2"

Key 1 gặp lỗi (hết hạn mức, sai key, mạng). OpenLiva tự sang key kế tiếp. Bảng key ở mục *5. Chẩn đoán* cho biết số lỗi và lỗi gần nhất của từng key. Mọi key đều lỗi thì phiên dừng và báo lỗi; không thử lại vô hạn.

## Overlay bị trắng/đen thay vì trong suốt trong OBS

Kiểm tra *Nền trang* trong Overlay Studio là *Trong suốt (OBS)*. Preset *Dải phụ đề nền đen* cố ý dùng nền đen.

## Trang Nghe không có tiếng

1. Phiên phải ở chế độ **VOICE**. Chế độ Tiết kiệm (chữ) và Chạy thử màn chiếu không có giọng dịch; trang sẽ báo "chỉ có phụ đề chữ".
2. Bấm **Bắt đầu nghe**: trình duyệt chỉ cho phát âm thanh sau một lần chạm.
3. Ngôn ngữ trùng "Ngôn ngữ diễn giả" không có giọng (không mở phiên Google để tiết kiệm). Người nghe nghe trực tiếp diễn giả.
4. Có câu "Đã bỏ N đoạn trễ": mạng chậm, trang tự bỏ phần cũ để bắt kịp thời gian thực.

## Giọng dịch chậm hơn phụ đề

Từ bản 0.3.1, OpenLiva giữ phụ đề lại 0,7 s (mặc định) để chữ hiện cùng lúc với giọng. Vẫn thấy lệch: tab **Dịch → Đồng bộ giọng & phụ đề**:

- Chữ hiện **trước** giọng → bấm **+**; chữ hiện **sau** giọng → bấm **−**. Có hiệu lực ngay với câu kế tiếp, kể cả đang hội nghị.
- Khi đang nghe trong Admin, bảng hiện số đo thật tại máy và nút **Khớp tự động**.
- Muốn chỉnh trước buổi: bấm **Thử 20 giây với đoạn mẫu**.

Nếu độ trễ lớn hơn nhiều:

1. Wi-Fi yếu: trình phát tự đuổi kịp trong vài giây sau mỗi lần khựng. Nếu tiếng bị ngắt quãng thường xuyên, chọn *Độ trễ: Ổn định (Wi-Fi yếu)* (đệm 0,8 s).
2. Tai nghe Bluetooth tự thêm 0,2–0,3 s; tai nghe có dây không bị.
3. Bản trước 0.3.1 có lỗi dồn trễ tới 5–6 s; hãy cập nhật.

## Nghe trong Admin bị vọng / nghe âm gốc hai lần

Trình duyệt không hỗ trợ `suppressLocalAudioPlayback` (Chrome/Edge cũ, Firefox) thì tab vẫn tự phát âm gốc. Khi đó thanh *Âm gốc* trong bảng trộn mặc định 0 để không bị đôi; chỉnh âm gốc bằng âm lượng của chính tab đó. Dùng tai nghe để micro không thu lại giọng dịch.

## Trang Nghe báo "phòng nghe đã đầy"

Đã đạt `MAX_LISTENERS` (mặc định 1500 từ 0.4.0). Tăng trong `.env` rồi khởi động lại, nhưng kiểm tra băng thông WiFi trước: xem [TOKEN_OPTIMIZATION.md](TOKEN_OPTIMIZATION.md) mục 5.

## File log có ký tự lạ `[30;46m`

Bản cũ ghi cả mã màu ANSI vào file. Đã sửa; các dòng ghi trước bản sửa vẫn còn ký tự này, xóa file log cũ nếu muốn.

## Chi phí cao hơn dự kiến

Xem tab **Chẩn đoán** → "Mức dùng phiên này". Nếu "Audio bỏ qua (im lặng)" luôn là 0 khi có quãng nghỉ: tiếng ồn nền vượt ngưỡng. Tăng `SILENCE_THRESHOLD_DBFS` (ví dụ −42) trong `.env` rồi khởi động lại. Chi tiết: [TOKEN_OPTIMIZATION.md](TOKEN_OPTIMIZATION.md).

## Phụ đề lặp lại một câu mãi (vọng âm)

Thường do chia sẻ **cả màn hình** hoặc **cả cửa sổ trình duyệt** có cả tab Admin: giọng dịch phát ra bị thu lại và dịch lại. OpenLiva tự tắt âm phát ra của Admin và bỏ câu trùng, kèm cảnh báo vàng. Cách gốc rễ: dừng, bấm **Đổi nguồn** và chọn đúng **tab** YouTube/Meet. Nếu buộc phải chia sẻ màn hình, nghe giọng dịch bằng điện thoại (trang Nghe) thay vì loa máy Admin.

## Phụ đề nổi không thấy trên PowerPoint

App định kỳ đưa phụ đề lên lớp trên cùng mỗi 4 giây. Nếu vẫn bị che, dùng PowerPoint ở chế độ *Browsed by an individual (window)* hoặc tắt rồi bật lại phụ đề nổi ở khay hệ thống.

## Điện thoại khán giả mất tiếng khi tắt màn hình

iPhone/Android ngắt âm thanh trình duyệt khi khóa màn hình. Nhắc khán giả để màn hình sáng (hạ độ sáng) khi nghe.

## Bấm phím tắt Bắt đầu dịch nhưng không chạy, Admin báo "cần chọn tab/màn hình một lần"

Trình duyệt chỉ cho mở hộp chọn tab khi bạn thao tác TRÊN trang. Phím tắt toàn hệ thống không tính. Bấm "Chia sẻ & dịch" một lần bằng chuột; sau đó Dừng/Bắt đầu bằng phím tắt sẽ chạy ngay vì nguồn được giữ lại. Nguồn là micro/mixer USB thì phím tắt chạy ngay từ đầu.

## Ctrl+Alt+E mở bảng chỉnh nhanh nhưng bấm không ăn

Lỗi của bản 0.3.0 (bản miễn phí): lớp chữ chìm che bảng chỉnh. Cập nhật lên 0.3.1.

## Thư mục bản ghi có chữ `dang-ghi`

Phiên đang ghi thì app hoặc máy bị tắt ngang. Mở lại OpenLiva là thư mục tự được đóng lại (đổi tên theo giờ kết thúc). File WAV bên trong vẫn nghe được.

## Phím tắt báo "app khác đang giữ phím này"

Unikey/EVKey, phần mềm card đồ họa hoặc Zoom có thể đã chiếm tổ hợp đó. Vào Cài đặt → Phím tắt, bấm vào phím và nhấn tổ hợp khác.

## Bản ghi nằm ở đâu? File WAV quá lớn?

App desktop: `C:\Users\<tên>\OpenLiva Recordings\<ngày>\`. Một giờ âm gốc khoảng 115 MB, mỗi giọng dịch khoảng 170 MB. Có thể tắt ghi giọng dịch hoặc âm gốc trong tab Bản ghi; phụ đề SRT luôn được ghi khi bật ghi phiên. Đừng đặt thư mục ghi trong OneDrive nếu không muốn bị tải lên mây.
