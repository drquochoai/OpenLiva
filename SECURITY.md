# Bảo mật

## Mô hình bảo vệ

- **API key chỉ ở server.** Đọc từ `.env`, không gửi xuống trình duyệt, không vào bundle web, không ghi log. Giao diện chỉ hiện nhãn `key#1`, `key#2`.
- **Trang điều khiển chỉ trên loopback.** Server operator nghe trên `127.0.0.1:8787` và từ chối khởi động nếu cấu hình địa chỉ khác.
- **Chống DNS rebinding và CSRF.** Mọi request tới cổng operator phải có Host `127.0.0.1`/`localhost`/`[::1]` đúng cổng; `/api/*` và `/ws/*` còn phải có Origin loopback (cổng 8787, hoặc 5173 khi dev).
- **Viewer chỉ đọc.** Overlay/watch dùng token ngẫu nhiên 24 byte, so sánh hằng thời gian, đổi được. Kênh viewer không nhận văn bản gốc và bỏ qua mọi tin gửi lên.
- **Cổng LAN tách riêng, mặc định tắt.** Khi bật, cổng 8788 chỉ phục vụ `GET` trang xem và WS phụ đề; chặn `/api`, `/admin` và WS điều khiển.
- **Kiểm tra dữ liệu vào**; giới hạn kích thước body (256 KB) và khung WS (1 MB).
- **Chống tốn phí ngoài ý muốn.** Xoay key có trần số lần thử; Test Mode tự dừng ở phút 15.

## Ngoài phạm vi

- Ai đã có quyền dùng máy chạy OpenLiva thì đọc được `.env`. Hãy dùng tài khoản Windows có mật khẩu.
- Chưa có HTTPS cho cổng LAN (Giai đoạn 6).

## Báo lỗ hổng

Đừng mở issue công khai. Gửi mô tả và cách tái hiện cho người duy trì dự án qua mục **Security → Report a vulnerability** của kho mã trên GitHub. Chúng tôi phản hồi trong vòng 7 ngày.
