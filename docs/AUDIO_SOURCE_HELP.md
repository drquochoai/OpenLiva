# Chọn nguồn âm thanh

OpenLiva chỉ dịch được thứ nó **nghe rõ**. Nguồn sạch quan trọng hơn mọi cài đặt khác.
Mức độ đã thử thật của từng nguồn: xem [COMPATIBILITY_MATRIX.md](COMPATIBILITY_MATRIX.md).

## Thứ tự ưu tiên tại hội trường

1. **Ngõ ra AUX/REC của mixer → sound card USB → laptop.** Tín hiệu lời nói sạch, không lẫn tiếng loa và khán giả. Nên dùng.
2. Micro USB đặt gần diễn giả.
3. Micro laptop: chỉ để thử. Nó thu cả tiếng vang từ loa PA nên dịch kém.

Nếu có cả diễn giả tại chỗ và người nói từ xa (Zoom), nhờ kỹ thuật âm thanh phối thành **một đường** ra mixer rồi đưa vào OpenLiva.

## Micro / Mixer USB

1. Trang Admin → *1. Nguồn âm thanh* → **Micro / Mixer USB**.
2. Lần đầu trình duyệt hỏi quyền micro: chọn *Cho phép*. Bấm *Làm mới* để thấy tên thiết bị.
3. Chọn đúng thiết bị (ví dụ "USB Audio CODEC"), bấm **Bắt đầu thu**.
4. Cho diễn giả nói thử, xem thanh mức âm:
   - gần như không nhúc nhích → tăng gain ở mixer, hoặc chọn sai thiết bị;
   - chạm đỏ (clipping) liên tục → giảm gain ở mixer.

OpenLiva tắt khử vọng, khử ồn và tự động tăng âm của trình duyệt để giữ tín hiệu gốc từ mixer.

## Tab trình duyệt (YouTube, Google Meet, Zoom web)

1. Mở nội dung trong một **tab** Chrome/Edge.
2. Admin → **Tab trình duyệt** → **Bắt đầu thu**.
3. Trong hộp thoại chia sẻ: chọn thẻ **Tab** → chọn đúng tab → **bật "Chia sẻ âm thanh của thẻ"** → Chia sẻ.
4. Nếu quên bật âm thanh, OpenLiva báo lỗi và không mở phiên Google (không tốn tiền).

Trình duyệt bắt buộc chia sẻ cả hình, nhưng OpenLiva chỉ dùng âm thanh, không gửi hình lên Google.
Bấm *Dừng chia sẻ* trên thanh của Chrome hoặc đóng tab thì OpenLiva ngừng thu và báo trên Admin.

## Zoom desktop, Teams và ứng dụng khác (Windows)

Trình duyệt **không lấy được âm thanh của ứng dụng desktop** khi chia sẻ cửa sổ. Hai cách:

- **Dùng bản web** của Zoom/Teams trong tab Chrome, rồi làm như mục trên.
- **Loopback ảo**: cài một thiết bị âm thanh ảo (ví dụ VB-Audio Virtual Cable), trong Zoom chọn loa ra là `CABLE Input`, trong OpenLiva chọn micro là `CABLE Output`. Muốn vẫn nghe được Zoom, bật *Listen to this device* cho `CABLE Output` trong Sound Control Panel của Windows.

> Cách loopback ảo CHƯA được thử trong dự án này. Ghi kết quả vào COMPATIBILITY_MATRIX khi thử.

## Tránh vòng lặp âm thanh

- Không phát âm thanh của OpenLiva hoặc của tab đang thu ra loa hội trường mà micro lại thu vào.
- Chỉ **một** nguồn được phát vào một phòng. Mở Admin ở tab thứ hai và bấm thu sẽ bị từ chối ("Đã có một nguồn khác đang phát").

## Về quyền nội dung

Chỉ thu và gửi lên Google nội dung mà bạn có quyền sử dụng. OpenLiva không vượt DRM.
