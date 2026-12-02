# Ma trận tương thích

Chỉ ghi `PASS` khi đã thử **thật** trên đúng môi trường đó (đặc tả D5, M). Mỗi ô ghi ngày và phiên bản trình duyệt.

Ký hiệu: `PASS` · `FAIL` · `NOT RUN` · `KHÔNG HỖ TRỢ` (giới hạn của trình duyệt/OS, đã xác nhận).

## Nguồn âm thanh

| Nguồn | Windows 11 + Chrome | Windows 11 + Edge | macOS + Chrome | Ghi chú |
|---|---|---|---|---|
| Micro tích hợp | NOT RUN | NOT RUN | NOT RUN | đã thử micro giả trên Chromium headless (Linux) |
| Micro USB | NOT RUN | NOT RUN | NOT RUN | |
| Mixer qua sound card USB | NOT RUN | NOT RUN | NOT RUN | |
| Tab YouTube | NOT RUN | NOT RUN | NOT RUN | |
| Tab Google Meet | NOT RUN | NOT RUN | NOT RUN | |
| Tab Zoom web | NOT RUN | NOT RUN | NOT RUN | |
| Zoom desktop qua loopback ảo | NOT RUN | NOT RUN | NOT RUN | xem AUDIO_SOURCE_HELP |
| Chia sẻ cửa sổ ứng dụng (không loopback) | KHÔNG HỖ TRỢ (dự kiến) | KHÔNG HỖ TRỢ (dự kiến) | | trình duyệt không cấp âm thanh cửa sổ; cần xác nhận |

## Hiển thị

| Kiểu | Môi trường | Kết quả | Ghi chú |
|---|---|---|---|
| Overlay trong trình duyệt | Chromium headless (Linux) | PASS | e2e sprint 0 |
| OBS Browser Source + PowerPoint, màn thứ hai | Windows 11 + OBS | NOT RUN | |
| Overlay 4K | | NOT RUN | |
| Document PiP | | chưa làm | Giai đoạn 3 |

## Chạy server

| Môi trường | `npm run dev` | `npm start` | Ghi chú |
|---|---|---|---|
| Linux container, Node 22.23 | PASS | PASS | sprint 0 |
| Windows 11, Node 26.12 | PASS (sau khi sửa proxy WS, 2026-11-07) | NOT RUN | test + typecheck PASS |
