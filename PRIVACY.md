# Quyền riêng tư

OpenLiva chạy trên máy của người tổ chức. Không có máy chủ OpenLiva trên Internet, không có tài khoản, không có telemetry.

## Dữ liệu đi đâu

| Dữ liệu | Đi tới | Lưu trên đĩa? |
|---|---|---|
| Âm thanh từ micro/tab (chế độ TEXT) | Google Gemini API, bằng API key **của bạn** | Không |
| Văn bản nhận dạng và bản dịch | Google Gemini API (để dịch); trang Admin, overlay, watch trên máy/mạng của bạn | Không |
| Thuật ngữ (glossary) | Google, kèm mỗi yêu cầu dịch | Có, `data/settings.json` |
| Kiểu chữ, viewer token, chiều dịch | — | Có, `data/settings.json` |
| API key | Google | Có, chỉ trong `.env` do bạn tạo |
| Nhật ký kỹ thuật | màn hình console | Không ghi file; không chứa key, không chứa nội dung lời nói |

Chế độ MOCK không gửi gì ra ngoài.

Google xử lý dữ liệu theo điều khoản Gemini API áp dụng cho key của bạn. Với key miễn phí, Google có thể dùng dữ liệu để cải thiện sản phẩm. Kiểm tra điều khoản trước khi dịch nội dung nhạy cảm (ví dụ thông tin bệnh nhân).

## Trách nhiệm của người tổ chức

- Báo cho diễn giả và khán giả rằng lời nói được gửi tới dịch vụ AI của Google.
- Chỉ thu nội dung bạn có quyền sử dụng.
- Khi bật cổng LAN, ai có đường dẫn kèm token đều xem được phụ đề. Đổi token sau mỗi sự kiện.
