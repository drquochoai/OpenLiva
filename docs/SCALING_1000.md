# Triển khai cho hội nghị trên 1000 người

Tài liệu cho người tổ chức kỹ thuật. Nội dung gồm điểm nghẽn, lỗi có thể gặp, cách phòng, cách xử lý tại chỗ và việc cần kiểm tra trước giờ G. Số liệu đo ngày 2026-11-07 trên laptop phát triển (Windows 11) bằng `scripts/loadtest.mjs`.

## 1. Tóm tắt

| Phần | Giới hạn thật | Kết luận |
|---|---|---|
| Chi phí Google | Không tăng theo số người. Mỗi ngôn ngữ đích chỉ có 1 phiên. | Không lo. |
| Server OpenLiva (một laptop) | Đã đo: 1200 nghe + 1000 xem (mục 3); 2026-11-08: 4 000 nghe (ADPCM) + 4 000 xem = 8 000 kết nối, trễ 89–108 ms nhờ gộp gói tiếng, RAM ~265 MB, 0 rớt. | Đủ cho 4 000+ người; giới hạn là Wi-Fi. |
| **Wi-Fi hội trường** | Khoảng 50–60 điện thoại cho mỗi điểm phát. Cần 64–140 Mbit/s cho 1000 người nghe. | **Điểm nghẽn số 1.** |
| **Cấp địa chỉ IP (DHCP)** | Router gia đình chỉ có khoảng 250 địa chỉ. | **Điểm nghẽn số 2.** Cần dải /22 trở lên. |
| Wi-Fi cách ly thiết bị (AP/client isolation) | Wi-Fi khách của khách sạn thường bật sẵn tính năng này. | Mã QR mở không lên. Phải kiểm tra trước. |
| Laptop vận hành | Một máy duy nhất, có thể ngủ, hết pin hoặc bị cập nhật Windows. | Cần máy dự phòng và chạy thử trước. |

Âm thanh (giọng dịch) gửi tới từng điện thoại riêng, vì trình duyệt không nhận được multicast. Băng thông vì thế tăng tuyến tính theo số người nghe. Phụ đề chữ chỉ tốn vài KB mỗi câu, nên 1000 người xem phụ đề gần như không tốn băng thông.

## 2. Băng thông Wi-Fi cần có

| Người nghe | Tiêu chuẩn (μ-law 128 kbit/s) | Tiết kiệm (ADPCM 64 kbit/s) |
|---|---|---|
| 200 | 28 Mbit/s | 14 Mbit/s |
| 500 | 70 Mbit/s | 36 Mbit/s |
| 1000 | 140 Mbit/s | 72 Mbit/s |
| 2000 | 280 Mbit/s | 144 Mbit/s |

Bảng đã cộng khoảng 10% phần đầu gói tin. Từ khoảng 200 người nghe trở lên, bật **Admin → Khán giả & QR → Sức chứa & âm thanh → Tiết kiệm**. Băng thông giảm một nửa và giọng vẫn ở 16 kHz, rõ hơn điện thoại thường. Người đang nghe tự chuyển sang chế độ mới trong vài giây, không cần quét lại mã.

Lưu ý: Wi-Fi phát lại từng gói cho từng máy và chia sẻ thời gian phát trên mỗi kênh. Con số thực tế cần gấp khoảng 2 lần bảng trên. Hãy coi bảng là mức tối thiểu.

## 3. Kết quả thử tải (đo trên một laptop)

Lệnh thử:

```
MOCK_AUDIO=true MAX_LISTENERS=3000 MAX_VIEWERS=3000 OPERATOR_PORT=8899 DATA_DIR=./data-loadtest node dist/server/server/index.js
node scripts/loadtest.mjs --port 8899 --listeners 1200 --viewers 1000 --codec adpcm16 --seconds 24
```

| Chỉ số | Không có ai | 1200 nghe (ADPCM) + 1000 xem | 1200 nghe (μ-law) + 1000 xem |
|---|---|---|---|
| Thời gian mở 2200 kết nối | — | 1,1 s, không lỗi, không bị từ chối | 1,2 s |
| Trễ xử lý server (p99) | 33 ms (nền của bộ đếm giờ Windows) | 56–66 ms | ≤ 64 ms |
| RAM | 93 MB | 189 MB | 174 MB |
| Băng thông tiếng ra | 0 | 66 Mbit/s | 132 Mbit/s |
| Khung tiếng bị bỏ vì client chậm | — | 0% | 0% |
| Chênh lệch giữa người nhận phụ đề sớm nhất và muộn nhất | — | trung vị 30 ms, p95 32 ms | 31 / 33 ms |
| Kết nối rớt giữa chừng | — | 0 | 0 |

Giới hạn của phép đo:

- Client thử chạy cùng máy với server, nên phép đo **không kiểm tra Wi-Fi**. Nó chỉ chứng minh server một laptop không phải điểm nghẽn.
- Tiếng giả trong bài thử do một bộ đếm 40 ms tạo ra. Trên Windows bộ đếm này chạy chậm khoảng 15%, vì vậy số khung nhận chỉ bằng khoảng 85% con số lý thuyết. Bộ đếm "khung bị bỏ" của server báo 0%, nên đây không phải mất khung.

## 4. Lỗi có thể gặp, cách phòng và cách xử lý

Bảng **Tổng quan → Điều khiển trực tiếp** tự phát hiện các lỗi dưới đây mỗi giây. Khi có lỗi mới, Admin phát tiếng bíp và có thể hiện thông báo Windows. Lỗi cũng hiện ở góc dưới mọi trang Admin, kèm nút sửa một chạm.

| # | Sự cố | Dấu hiệu | Phòng trước | Nút sửa trên bảng điều khiển |
|---|---|---|---|---|
| 1 | Wi-Fi nghẽn | Khán giả nghe bị vấp. Ô *Khán giả* báo "mất X% tiếng". | Đủ điểm phát Wi-Fi (mục 5); bật Tiết kiệm từ đầu. | **Bật tiết kiệm băng thông**. Nếu vẫn nghẽn: mời bớt người chuyển sang trang Xem phụ đề. |
| 2 | Hết địa chỉ IP | Điện thoại vào Wi-Fi nhưng báo "không có Internet/IP". OpenLiva không thấy được lỗi này. | DHCP dải /22 (1022 địa chỉ) trở lên, thời gian thuê 1–2 giờ. | Kỹ thuật mạng xử lý. |
| 3 | Wi-Fi cách ly thiết bị | Quét QR thì trang không mở. | Thử bằng 2 điện thoại thật trước giờ G (mục 6). | Đổi sang mạng của mình. |
| 4 | QR in sai mạng (Tailscale/VPN) | Cảnh báo "QR đang dùng mạng … điện thoại thường không vào được". | Chọn đúng mạng ở **Khán giả & QR → Mã QR**. | **Chọn mạng khác**. |
| 5 | Đầy chỗ nghe | "Sắp đầy chỗ nghe x/y". | Đặt `MAX_LISTENERS` theo số khách cộng 20% (mặc định 5000; MAX_VIEWERS 8000 vì trang khán giả luôn mở kết nối phụ đề). | Sửa `.env` và khởi động lại trong giờ nghỉ. |
| 6 | Google rớt | "Google mất kết nối". | Mạng Internet thứ hai (4G/5G) cho laptop; nhiều API key. | **Mở lại phiên ngay** (giữ nguyên nguồn âm thanh). |
| 7 | Mọi API key lỗi | "Mọi API key đang lỗi". | Nạp 3–5 key từ các project khác nhau. | **Thêm/kiểm tra key**. |
| 8 | Mất nguồn âm thanh | "Mất nguồn âm thanh". | Dùng dây từ mixer qua sound card USB thay cho micro laptop. | **Chọn lại nguồn**. |
| 9 | Im lặng lâu | "Không nghe thấy tiếng 15 giây". | Kiểm tra fader ở mixer. | **Đổi nguồn khác**. |
| 10 | Có tiếng nhưng không ra phụ đề | Báo sau 40 giây. | — | **Mở lại phiên Google**. |
| 11 | Chạm trần chi phí | Báo ở 80%; phiên tự dừng khi chạm trần. | Đặt trần cao hơn ước tính 30%. | **Nâng trần thêm $20**. |
| 12 | Server quá tải | "Server chậm (trễ xử lý …)". | Cắm sạc, chế độ hiệu năng cao, tắt phần mềm nặng, tạm dừng quét virus. | Xem mục sức khỏe máy chủ. |
| 13 | Laptop ngủ hoặc tắt màn hình | Toàn bộ dừng. | App desktop 0.4.0 tự chặn ngủ khi đang dịch. Vẫn nên cắm sạc và tắt cập nhật Windows. | — |
| 14 | Tiếng vọng | "Phát hiện tiếng vọng". | Chia sẻ một tab thay vì cả màn hình. | **Đã hiểu** (Admin đã tự tắt tiếng). |
| 15 | Trang Admin mất kết nối server | Báo đỏ, có tiếng bíp. | Không đóng app OpenLiva. | **Tải lại trang**. |
| 16 | Lộ đường dẫn | Có người lạ vào xem. | — | **Liên kết → Bảo mật → Đổi token**, rồi in lại QR. Mã QR trên màn chiếu tự đổi theo. |
| 17 | Điện thoại khóa màn hình làm mất tiếng | Khán giả báo mất tiếng. | Tờ in đã có dòng nhắc "giữ màn hình sáng". | Khán giả mở lại trang. Trang tự nối lại. |
| 18 | Nhiều người vào lại cùng lúc sau sự cố | Có thể làm server khựng. | Client nối lại theo thời gian tăng dần, có ngẫu nhiên (0,25–15 s). | Tự xử lý. |

## 5. Mạng cho 1000+ người

- **Điểm phát Wi-Fi:** loại doanh nghiệp, Wi-Fi 6. Mỗi điểm phát khoảng 50–60 điện thoại, nên 1000 người cần **ít nhất 17–20 điểm phát**. Các điểm phát nối dây về switch, đặt rải đều trong hội trường và chia kênh 5 GHz không trùng nhau.
- **Tên Wi-Fi riêng cho khán giả**, không cách ly thiết bị, có thể không có Internet. OpenLiva chỉ cần mạng nội bộ.
- **DHCP:** dải /22 trở lên (vd. 10.10.0.0/22), thời gian thuê ngắn.
- **Laptop OpenLiva cắm dây LAN 1 Gbit** vào cùng switch, không dùng Wi-Fi. Chọn card "Ethernet" ở **Khán giả & QR → Mã QR**.
- **Internet cho Google:** đường riêng, ưu tiên có đường thứ hai (USB 4G/5G) để dự phòng. Google chỉ cần khoảng 0,1 Mbit/s cho mỗi ngôn ngữ đích.
- Nếu hạ tầng không đạt: khuyên phần lớn khán giả dùng **trang Xem phụ đề** (gần như không tốn băng thông), để phần Nghe cho người thật sự cần.

## 6. Kiểm tra trước giờ G (30 phút)

1. Cắm sạc laptop. Bật chế độ hiệu năng cao. Tạm dừng cập nhật Windows.
2. **Khán giả & QR → Mã QR:** bật cho điện thoại vào và chọn đúng mạng. Dùng 2 điện thoại thật (một iPhone, một Android) quét mã, bấm "Bắt đầu nghe" và kiểm tra có tiếng.
3. **Sức chứa & âm thanh:** với trên 200 người nghe, chọn **Tiết kiệm**.
4. **In tờ QR:** Ctrl+P ở bất kỳ trang Admin nào sẽ in tờ có mã vào Wi-Fi và mã nghe dịch. Nếu muốn, bật thêm **QR trên màn chiếu** lúc khai mạc và giờ nghỉ.
5. **Dịch → Đồng bộ giọng – chữ:** chạy thử 25 giây.
6. **Tổng quan → Điều khiển trực tiếp:** bật "tiếng bíp" và "thông báo Windows". Chạy thử miễn phí 1 phút và xem mọi ô đều xanh.
7. Chuẩn bị **laptop dự phòng** cài sẵn OpenLiva, cùng API key. Sao chép `data/settings.json` sang để giữ cùng viewer token, khi đó mã QR đã in vẫn dùng được nếu máy dự phòng nhận cùng địa chỉ IP (đặt IP tĩnh hoặc giữ chỗ trong DHCP).

## 7. Xử lý khi máy chính hỏng

1. Máy dự phòng: mở OpenLiva và bắt đầu dịch.
2. Nếu máy dự phòng nhận **cùng địa chỉ IP** (IP tĩnh hoặc giữ chỗ DHCP) và dùng **cùng settings.json**: khán giả chỉ cần tải lại trang, không cần quét lại mã.
3. Nếu khác IP: bật **QR trên màn chiếu** để khán giả quét lại.

## 8. Việc chưa làm (cần hạ tầng ngoài OpenLiva)

- Phát qua máy chủ trung gian (relay) trên Internet cho người xem từ xa. Hiện có thể dùng Tailscale cho số ít người.
- Nhiều server OpenLiva chia tải theo điểm phát Wi-Fi. Chưa cần: một laptop đã chịu được 8 000 kết nối.
- HTTPS trên LAN: cần để Wake Lock giữ màn hình điện thoại sáng (trình duyệt chỉ cho phép trên HTTPS). Hiện trang Nghe nhắc người nghe không khóa màn hình.
- Tự mở lại phiên dịch sau khi khởi động lại server (hiện người vận hành bấm Bắt đầu).
- Đo trên Wi-Fi thật với hàng trăm điện thoại. Đây là phần cần kiểm tra tại địa điểm (mục 6).
