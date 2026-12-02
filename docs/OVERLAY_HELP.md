# Đặt phụ đề lên màn chiếu

Overlay là một trang web chỉ có dòng phụ đề, nền trong suốt. Nó **không sửa file PowerPoint**. Slide vẫn chạy bình thường nếu OpenLiva hoặc mạng gặp sự cố.

## Cách khuyên dùng: OBS

Chuẩn bị: OBS Studio (https://obsproject.com), OpenLiva chạy bằng `npm run build` + `npm start`.

1. Trên thanh trên cùng của Admin, bấm biểu tượng chép cạnh chữ **Overlay** (hoặc tab *Liên kết* → *Chép*).
2. Trong OBS tạo Scene mới, thêm 2 nguồn, thứ tự từ dưới lên:
   - **Display Capture** hoặc **Window Capture** chọn cửa sổ trình chiếu PowerPoint;
   - **Browser**: dán đường dẫn vừa sao chép, Width `1920`, Height `1080`, bỏ chọn *Shutdown source when not visible*.
3. Chuột phải vào khung xem trước → **Fullscreen Projector (Preview)** → chọn màn hình máy chiếu/LED.
4. Trước giờ G, ở tab *Overlay Studio* gõ một câu rồi bấm **Gửi câu thử**: câu đó hiện ngay trên màn chiếu thật. Hoặc ở tab *Dịch* chọn **MOCK (miễn phí)** rồi bấm *Bắt đầu*: phụ đề mẫu chạy liên tục, không tốn phí Google.

Màn chiếu chỉ thấy slide + phụ đề. Trang Admin, API key và lỗi chỉ hiện ở màn hình của bạn.

### Hai màn hình, một máy

- Màn 1 (của bạn): PowerPoint Presenter View, OBS, trang Admin.
- Màn 2 (máy chiếu): chỉ Fullscreen Projector của OBS.
- PowerPoint nên trình chiếu ở chế độ *Browsed by an individual (window)* để OBS bắt được cửa sổ dễ dàng.

> Quy trình OBS + PowerPoint trên màn thứ hai CHƯA được thử thật (T20, T26).

## Mẫu có sẵn

| Mẫu | Dùng khi |
|---|---|
| Hội nghị — dải dưới | mặc định; hai dòng chữ trắng nền đen mờ ở đáy |
| Màn LED tương phản cao | phòng sáng, LED lớn; chữ vàng to, nền gần đặc |
| Dải phụ đề nền đen | không muốn chữ đè lên slide; nền trang đen, dải chữ tràn ngang |
| Gọn nhẹ | muốn che slide ít nhất; hộp nhỏ, nền mờ nhẹ |

Overlay Studio có 35 mẫu chia 8 nhóm tình huống (lọc bằng các nút phía trên lưới mẫu). Mẫu theo tình huống:

| Tình huống | Mẫu | Ghi chú |
|---|---|---|
| Hội nghị lớn | Hội nghị lớn — nghìn chỗ | chữ 70 px đậm, nền gần đặc |
| Hội nghị khoa học / y khoa | Hội nghị khoa học / y khoa | dải mảnh sát đáy, che ít biểu đồ |
| Tọa đàm | Tọa đàm / panel | 3 dòng canh trái, câu trước mờ dần |
| Họp Zoom / Google Meet / Teams | Zoom / Google Meet / Teams | nằm trên thanh công cụ cuộc họp; dùng app desktop (phụ đề nổi) hoặc OBS |
| Họp nhiều người (lưới camera) | Họp nhiều người — dải trên | không che mặt người |
| Phòng họp công ty | Phòng họp công ty | hộp trắng, chữ xanh đen |
| Chia sẻ màn hình | Chia sẻ màn hình — cột phải | cột 4 dòng bên phải |
| Giao ban / hội chẩn | Giao ban / hội chẩn | góc trên trái, chừa giữa cho phim chụp |
| Lớp học | Lớp học — máy chiếu | chữ đen trên trắng, rõ khi phòng sáng |
| Coursera, Udemy, edX | Khóa học online | từng câu như phụ đề video |
| YouTube, video trên web | YouTube / video trên web | nền đen sát chữ |
| Học ngoại ngữ | Học ngoại ngữ | 4 dòng, câu cũ vẫn rõ |
| Lớp thiếu nhi | Lớp thiếu nhi | chữ to, hộp vàng kem bo tròn |
| Livestream game | Livestream game / giải trí | chữ viền dày ở trên giữa |
| Nhà thờ, chùa, lễ | Lễ — nhà thờ, chùa | màn riêng nền đen, chữ ấm |
| Kịch, nhạc kịch | Sân khấu — phụ đề trên cao | từng câu một, màn đen |

> Họp online và video trên web: OpenLiva nghe tab trình duyệt (Zoom/Meet bản web, YouTube, Coursera) hoặc âm thanh máy. Dùng **app OpenLiva cho Windows** để phụ đề nổi trong suốt ngay trên cửa sổ đó, bấm xuyên qua được.

## Chỉnh vị trí bằng kéo thả (tab Overlay Studio)

Khung xem trước là màn hình 1920×1080 thu nhỏ. Mọi số đo tính theo khung này; OBS ở độ phân giải khác thì tự co giãn đúng tỉ lệ.

- **Kéo hộp phụ đề** để di chuyển. Kéo về gần giữa sẽ tự bắt dính và hiện vạch hồng.
- **Kéo hai mép trái/phải** để đổi độ rộng.
- **Nhấp đúp** vào hộp để căn giữa. Chọn hộp rồi dùng **phím mũi tên** để dịch từng điểm ảnh (giữ Shift: 10 điểm ảnh).
- **Bám theo chiều dọc**: *Dưới* thì hộp giữ khoảng cách với đáy màn hình, câu dài hơn thì hộp cao lên phía trên (hợp với phụ đề); *Trên* thì ngược lại; *Giữa* thì hộp nằm giữa vùng lề trên và lề dưới.

### Lề và đệm 4 cạnh

Sơ đồ hộp có hai vòng:

- **Lề (margin)**, vòng cam nét đứt: khoảng cách từ mép màn hình tới hộp. Lề trái + phải quyết định độ rộng hộp.
- **Đệm (padding)**, vòng xanh: khoảng cách từ mép nền tới chữ.

Mỗi số có thể gõ trực tiếp, hoặc **giữ chuột và kéo ngang** để tăng/giảm (giữ Shift: nhanh, giữ Alt: chậm). Chế độ liên kết: *Riêng* chỉnh từng cạnh; *Trái = Phải* giữ hộp ở giữa; *Đều 4 cạnh* dùng một giá trị cho cả bốn.

Nền xem trước đổi được giữa *Slide tối*, *Slide sáng*, *Trong suốt* và *Nền trang thật* để thử độ đọc.

Mọi chỉnh sửa áp dụng **ngay** lên màn chiếu, kể cả khi đang dịch.

## Khi có sự cố

- Bấm **Xóa phụ đề trên màn chiếu** để xóa chữ đang hiện.
- Mất kết nối giữa overlay và server: overlay tự ẩn chữ cũ, không treo câu cũ trên màn hình.
- Tắt hẳn phụ đề: ẩn nguồn Browser trong OBS (biểu tượng con mắt).

## Đường dẫn overlay chứa viewer token

Token trong đường dẫn chỉ cho **xem** phụ đề, không điều khiển được. Nếu lỡ lộ đường dẫn, vào tab *Liên kết* → **Đổi viewer token**, rồi dán đường dẫn mới vào OBS.

## Chưa có

PiP nổi trên slide, preset Bottom Band chia slide 80/20, song ngữ, nền gradient, lưu/nhập/xuất preset riêng, đóng băng/sửa tay phụ đề: xem kế hoạch nội bộ, Giai đoạn 3.

## Nhiều ngôn ngữ đích

- Đường dẫn Overlay không có `&lang=` hiện **ngôn ngữ chính** (ngôn ngữ đầu tiên ở tab Dịch, có nhãn "chính").
- Muốn chiếu ngôn ngữ khác: tab **Liên kết** → mục "Theo từng ngôn ngữ đích" → chép Overlay của ngôn ngữ đó. Trong OBS thêm một Browser Source cho mỗi ngôn ngữ, đặt ở hai vị trí khác nhau (hoặc hai màn hình).
- Kiểu chữ (Overlay Studio) dùng chung cho mọi ngôn ngữ.
