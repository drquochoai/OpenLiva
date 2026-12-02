# Đóng góp

## Chuẩn bị

Node.js 22.12+ và Rust, rồi:

```bash
npm install
cp .env.example .env     # Windows: copy .env.example .env
npm run dev              # http://127.0.0.1:5173/admin
```

Không cần API key để làm việc với giao diện: dùng chế độ MOCK.

## Trước khi gửi pull request

```bash
npm run check
```

Và tự trả lời (đặc tả O4):

- Thay đổi có làm lộ API key ra trình duyệt, log, URL hay file preset không?
- Route mới có được kiểm tra quyền ở **server** không, hay chỉ ẩn nút?
- Có thêm đường nào gọi Google mà không có trần thử lại không?
- Có ghi audio hoặc transcript xuống đĩa không? (mặc định không được phép)

## Quy ước

- Giao diện và thông báo cho người dùng viết bằng tiếng Việt.
- Không thêm thư viện khi API có sẵn của Rust/trình duyệt làm được.
- Mỗi thay đổi đáng kể thêm một dòng vào `CHANGELOG.md`.

Kiến trúc: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Giấy phép phần đóng góp

Khi gửi mã nguồn, tài liệu hay hình ảnh, bạn đồng ý phát hành phần đó theo **AGPL-3.0-or-later** như dự án, và xác nhận bạn có quyền gửi nó.
