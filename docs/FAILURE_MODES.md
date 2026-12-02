# Sự cố khi vận hành và cách OpenLiva phản ứng

Danh mục các tình huống có thể hỏng khi chạy thật ở hội nghị, hành vi hiện tại của phần mềm, và cách kiểm chứng.
Cập nhật 2026-11-07.

**Ký hiệu**
- ✅ đã xử lý, có test tự động (mã test trong `test/chaos.test.ts`).
- 🟡 xử lý một phần hoặc chỉ kiểm thử bằng tay.
- ❌ chưa xử lý, đã đưa vào kế hoạch.
- 📋 không sửa được bằng phần mềm, cần quy trình vận hành.

Chạy toàn bộ giả lập: `npx vitest run test/chaos.test.ts` (36 test, khoảng 8 s, không tốn tiền: Google được thay bằng máy chủ giả).

## 1. Mạng giữa máy OpenLiva và Google

| # | Tình huống | Trước khi sửa | Hiện tại | |
|---|---|---|---|---|
| N1 | Rớt Wi-Fi/Internet vài giây | Lần nối lại đầu thất bại → **dừng cả phiên** | Tự nối lại, lùi dần 0,5 → 8 s, thử liên tục tới `LIVE_MAX_OUTAGE_SECONDS` (mặc định 300 s) | ✅ S07, R03 |
| N2 | Lời nói trong lúc mất mạng | Mất hẳn | Giữ 5 s audio gần nhất, gửi bù khi nối lại | ✅ S07, S09 |
| N3 | Mất mạng bị tính là "key lỗi" | Cả 3 key bị phạt nghỉ, nhật ký báo đổi key sai | Lỗi mạng không đổi key, không tính lỗi cho key | ✅ S07 |
| N4 | Mất mạng quá 5 phút | — | Dừng phiên, ghi rõ lý do, sổ chi phí đóng phiên | ✅ S08 |
| N5 | Mất mạng đúng lúc bấm Bắt đầu | — | Báo lỗi ngay (FATAL), không treo, không mở nửa vời | ✅ R08 |
| N6 | Mất mạng đúng lúc xoay phiên định kỳ / goAway | Xoay thất bại → dừng phiên | Giữ phiên cũ, thử xoay lại; Google cắt phiên cũ thì nối lại như N1 | ✅ S11 |
| N7 | Trạng thái "Mất kết nối Google" nhấp nháy mỗi 9 phút khi xoay phiên | Có | Xoay phiên không còn báo mất kết nối | ✅ S10 |
| N8 | Wi-Fi hội trường chập chờn kéo dài, độ trễ cao (> 2 s) | — | Không đo được trong test; phụ đề trễ theo mạng | 📋 dùng dây LAN hoặc 4G/5G dự phòng (xem mục 8) |
| N9 | Tường lửa công ty chặn WebSocket ra ngoài (`generativelanguage.googleapis.com:443`) | — | Bắt đầu thất bại, nhật ký báo lỗi mạng | 📋 thử trước 1 ngày tại hội trường |

## 2. Google API và API key

| # | Tình huống | Hành vi hiện tại | |
|---|---|---|---|
| K1 | Key sai/bị thu hồi | Đổi ngay sang key kế tiếp, phiên vẫn mở | ✅ S01 |
| K2 | Key đang chạy hết hạn mức (429) giữa phiên | Nối lại bằng key kế tiếp, mất khoảng 0,5–1 s | ✅ S02 |
| K3 | Tất cả key hết hạn mức / hết tiền | Thử có giới hạn (5 vòng) rồi dừng phiên, báo rõ | ✅ S03 |
| K4 | Model bị Google đổi tên/ngừng (404) | Báo ngay, không thử key khác (vô ích), không phạt key | ✅ S04 |
| K5 | Google không trả `setupComplete` (treo bắt tay) | Hết 15 s → thử key kế tiếp | ✅ S05 |
| K6 | Google lỗi nội bộ 1011 | Nối lại | ✅ S06 |
| K7 | goAway (phiên sắp hết hạn) | Mở phiên mới trước, phiên cũ dịch nốt rồi đóng | ✅ S10 |
| K8 | Một ngôn ngữ hỏng hẳn giữa phiên (ví dụ ja) | Trước: **dừng cả phiên**. Nay: bỏ riêng ngôn ngữ đó, các ngôn ngữ khác chạy tiếp | ✅ R01 |
| K9 | Phiên đang cung cấp lời nguồn hỏng | Lời nguồn tự chuyển sang phiên còn sống | ✅ R02 |
| K10 | Ba key cùng một Google Cloud project | Đổi key **không** giúp khi hết hạn mức (hạn mức tính theo project) | 📋 mỗi key một project/billing riêng |
| K11 | Google tăng giá / đổi cách tính token | Chi phí ước tính sai | 🟡 đối soát với hóa đơn Google (TOKEN_OPTIMIZATION mục 7) |
| K12 | Free tier: dữ liệu có thể được Google dùng để cải thiện model | Rủi ro bảo mật nội dung hội nghị | 📋 dùng paid tier cho nội dung nhạy cảm (PRIVACY.md) |
| K13 | Ngân sách vượt dự toán (quên tắt, chạy cả ngày) | Chỉ có Test Mode (tự dừng phút 15) | ❌ trần USD theo phiên (BACKLOG P1) |

## 3. Nguồn âm thanh (máy Admin)

| # | Tình huống | Hành vi hiện tại | |
|---|---|---|---|
| A1 | Lỡ bấm "Dừng chia sẻ" của Chrome / đóng tab nguồn | SOURCE_LOST, báo Google dịch nốt câu dở; chọn lại nguồn là chạy tiếp, không cần Dừng/Bắt đầu | ✅ R04 |
| A2 | Trang Admin tải lại / bị đóng | SOURCE_LOST trong vòng 0–8 s; mở lại Admin và chọn lại nguồn → tự RUNNING | ✅ R04 (trình duyệt bắt chọn lại tab vì lý do bảo mật) |
| A3 | Server khởi động lại khi đang thu | Trước: thu dừng hẳn, phải chọn lại tab. Nay: **giữ micro/tab**, tự nối lại WebSocket, báo "đang nối lại (lần n)" | 🟡 thử tay; phiên dịch phải bấm Bắt đầu lại (trạng thái phiên không lưu qua restart) |
| A4 | Trình duyệt treo / laptop ngủ: nguồn vẫn nối nhưng không còn audio | Trước: không phát hiện. Nay: sau 8 s im hẳn → SOURCE_LOST | ✅ R05 |
| A5 | Micro rút ra / đổi thiết bị USB | Track `ended` → như A1 | 🟡 |
| A6 | Mở Admin ở hai cửa sổ, cả hai bấm chọn nguồn | Nguồn thứ hai bị từ chối (4409), **không làm rớt** nguồn đang phát (trước đây có làm) | ✅ L03 |
| A7 | Âm lượng quá nhỏ / rè / clipping | Hiện mức âm + cảnh báo clipping | 🟡 chưa có cảnh báo "Input Too Low" (BACKLOG giai đoạn 2) |
| A8 | **Vọng lại**: loa hội trường phát giọng dịch, micro diễn giả thu lại → dịch lại bản dịch | Không phát hiện | 📋 không phát giọng dịch ra loa chung; người nghe dùng tai nghe/điện thoại |
| A9 | Diễn giả đổi ngôn ngữ giữa chừng | VOICE tự nhận; Tiết kiệm dùng `sourceLang` đã khai | 🟡 để "Tự nhận" khi phiên nhiều ngôn ngữ |
| A10 | Tiếng ồn nền vượt ngưỡng lọc khoảng lặng | Gửi liên tục, tốn tiền hơn | 🟡 chỉnh `SILENCE_THRESHOLD_DBFS` (TOKEN_OPTIMIZATION) |

## 4. Máy chủ OpenLiva (laptop)

| # | Tình huống | Hành vi hiện tại | |
|---|---|---|---|
| H1 | Lỗi lập trình chưa bắt (exception) | Trước: tắt server giữa hội nghị. Nay: ghi nhật ký, server chạy tiếp | 🟡 |
| H2 | `settings.json` hỏng (mất điện, sửa tay sai) | Chạy bằng mặc định, **giữ bản hỏng** `settings.json.corrupt-…` để cứu viewer token/glossary, báo rõ link Overlay đã đổi | ✅ L04 |
| H3 | Antivirus/OneDrive khóa file khi lưu cấu hình | Trước: thao tác Bắt đầu thất bại. Nay: thử lại, ghi thẳng, cùng lắm chỉ ghi log | 🟡 |
| H4 | Ổ đĩa đầy / không ghi được sổ chi phí, nhật ký | Bỏ qua, phiên dịch không ảnh hưởng | ✅ L05 |
| H5 | Laptop ngủ / Windows Update khởi động lại / hết pin | Mọi thứ dừng | 📋 cắm sạc, Power plan "Không bao giờ ngủ", tạm hoãn Windows Update |
| H6 | Quên tắt `TEST_MODE` → phiên tự dừng ở phút 15 giữa hội nghị | Server cảnh báo ngay khi khởi động; Admin hiện dòng Test Mode | 🟡 |
| H7 | Cổng 8787/8788 bị chiếm | Không khởi động, báo `EADDRINUSE` | 🟡 TROUBLESHOOTING |
| H8 | Đồng hồ máy sai | Sổ chi phí ghi sai ngày | 📋 bật đồng bộ giờ |

## 5. Khán giả: Overlay, trang Xem, trang Nghe

| # | Tình huống | Hành vi hiện tại | |
|---|---|---|---|
| V1 | Một người xem mạng rất chậm | Bị bỏ tin, không làm chậm người khác | ✅ L01 |
| V2 | Người nghe mạng chậm | Server bỏ khung khi trễ > 2,7 s; trang Nghe tự bỏ phần trễ > 2,5 s | ✅ (test codec) |
| V3 | Rớt mạng → hàng nghìn người cùng kết nối lại một lúc | Trước: cùng mili-giây. Nay: lùi dần + ngẫu nhiên ±50 % | 🟡 |
| V4 | Câu dài hơn số dòng cho phép | Trước: **cắt mất phần cuối** (chữ mới nhất). Nay: giữ dòng cuối, ẩn dòng đầu | ✅ kiểm tra trên Edge |
| V5 | Tiếng Ả Rập, Do Thái, Ba Tư, Urdu (viết phải sang trái) | Trước: sai chiều. Nay: `dir="auto"` | 🟡 cần xem bằng mắt với chữ thật |
| V6 | Chữ Thái/Khmer/Hindi/CJK | Font Noto Sans đóng gói chỉ có Latin/Việt; ngôn ngữ khác dùng font hệ thống | ❌ đóng gói Noto Sans CJK/Thai… hoặc hướng dẫn cài font cho máy OBS |
| V7 | Quá nhiều người xem | `MAX_VIEWERS` (mặc định 8.000 từ 0.4.x) → đóng 4429 | ✅ L03 |
| V8 | Quá nhiều người nghe | `MAX_LISTENERS` (mặc định 5000); ≥500 người nghe tự gộp gói tiếng 80–120 ms để server không trễ | ✅ audience.test |
| V9 | Lộ link xem (token dùng chung) | Ai có link đều xem được; đổi token thì **mọi** người bị ngắt | ❌ token theo phiên, có hạn, QR mới (giai đoạn 6) |
| V10 | iPhone khóa màn hình / chuyển app | Safari dừng âm thanh trang web chạy nền → mất tiếng | ❌ Wake Lock + hướng dẫn "giữ màn hình mở"; lâu dài: HLS (mục 8) |
| V11 | Trang Nghe trên HTTP thường ở LAN | Một số trình duyệt di động hạn chế | ❌ HTTPS LAN (giai đoạn 6) |
| V12 | Model dịch "ảo giác" khi im lặng/ồn ("Cảm ơn đã theo dõi") | Bộ lọc khoảng lặng giảm phần lớn | 🟡 nút ẩn/sửa phụ đề (G5, BACKLOG) |
| V13 | Dịch sai thuật ngữ y khoa ở VOICE | VOICE không nhận glossary | 🟡 dùng chế độ Tiết kiệm cho phiên nhiều thuật ngữ |

## 6. Dữ liệu xấu, thao tác sai

| # | Tình huống | Hành vi hiện tại | |
|---|---|---|---|
| D1 | Tin JSON hỏng, lệnh lạ, style sai kiểu, câu thử 100.000 ký tự | Bỏ qua/cắt 500 ký tự, server sống | ✅ L03 |
| D2 | Khung audio lẻ byte, JSON rác ở kênh nguồn | Bỏ qua | ✅ L03 |
| D3 | Bấm Bắt đầu hai lần liên tiếp | Lần hai bị từ chối, không mở trùng phiên Google (không trả tiền đôi) | ✅ R07 |
| D4 | Đổi ngôn ngữ khi đang chạy | Từ chối, mã `LOCKED_WHILE_RUNNING` | ✅ server.test |
| D5 | Hai người cùng chỉnh Overlay Studio | Lần ghi sau thắng | 📋 một người điều khiển |

## 7. Đo tải thật (2026-11-07)

Máy: AMD Ryzen AI MAX+ 392 (24 luồng), Windows 11. Server và chương trình giả lập khán giả **chạy chung một máy** qua loopback (khán giả giả lập cũng ăn CPU, nên số đo thiên về bi quan). Không qua Wi-Fi thật. Tải: 2 phụ đề chốt + 5 phụ đề tạm mỗi giây, giọng dịch μ-law 16 kHz.

| Người xem phụ đề | Người nghe giọng | Trễ phụ đề p50 / p95 / p99 | Giọng nhận được / người | Bộ nhớ server | Đánh giá |
|---|---|---|---|---|---|
| 500 | 100 | 11 / 18 / 21 ms | 14,6 KB/s (đủ) | 149 MB | tốt |
| 2.000 | 300 | 33 / 56 / 60 ms | 14,7 KB/s (đủ) | 202 MB | tốt |
| 5.000 | 1.000 | 73 / 129 / 137 ms | 14,1 KB/s (đủ) | 279 MB | dùng được, sát giới hạn |
| 10.000 | 2.000 | 138 / 246 / 259 ms | **10,4 KB/s (thiếu, giọng bị ngắt quãng)** | 302 MB | **quá tải** (event loop trễ 200 ms) |

Kết luận cho **một laptop**: khoảng 5.000 người xem + 1.000 người nghe là trần kỹ thuật của phần mềm. Trên thực tế, **Wi-Fi hội trường hết trước**: một access point chịu khoảng 50–100 thiết bị, và 1.000 người nghe μ-law cần khoảng 128 Mbps.

Kịch bản đo: `load-server.ts` + `load-client.mjs` (thư mục scratchpad của phiên phát triển; sẽ đưa vào `scripts/` khi làm giai đoạn 8).

## 8. Hội nghị hàng chục, hàng trăm nghìn người

Chi phí Google **không đổi** theo số khán giả: vẫn một phiên mỗi ngôn ngữ, khoảng $2,2/giờ/ngôn ngữ ở VOICE. Thứ vỡ là **phân phối**:

| Quy mô | Phụ đề | Giọng dịch | Kiến trúc |
|---|---|---|---|
| ≤ 300 người, một phòng | laptop | laptop, Wi-Fi tốt | hiện tại |
| ≤ 5.000 | laptop cắm dây LAN | **không** qua Wi-Fi một AP; cần Wi-Fi doanh nghiệp nhiều AP | hiện tại + hạ tầng mạng |
| 5.000 – 100.000+ | **chuyển tiếp lên cloud** | **HLS/LL-HLS qua CDN** (trễ 2–6 s) hoặc WebRTC SFU (trễ < 1 s, đắt hơn) | cần làm (BACKLOG giai đoạn 8) |

Kiến trúc đề xuất cho quy mô lớn:

```
Laptop OpenLiva ──(1 kết nối/ngôn ngữ)──► Relay cloud ──► CDN / pub-sub ──► 100.000 điện thoại (4G/5G)
   (Google, key, Admin, OBS)               (đóng gói HLS,      (phụ đề: WebSocket pub-sub hoặc WebVTT trong HLS;
                                            phát phụ đề)         giọng: HLS segment 1–2 s)
```

Ước tính băng thông CDN cho giọng dịch: 128 kbps × 3.600 s ≈ 57,6 MB/người/giờ. 100.000 người ≈ 5,8 TB/giờ, khoảng $100–450/giờ tùy CDN. Chi phí này lớn hơn chi phí Google nhiều lần. Phụ đề chữ nhẹ hơn khoảng 100 lần.

Những lỗi riêng của quy mô lớn, cần thiết kế khi làm relay:

- **Kết nối lại ồ ạt** sau một lần rớt: đã có lùi dần + ngẫu nhiên phía client; relay cần thêm giới hạn tốc độ nhận kết nối.
- **Một điểm hỏng duy nhất** (laptop): cần laptop dự phòng chạy song song (hot standby) và cơ chế chuyển nguồn.
- **4G/5G quá tải** khi cả sân vận động cùng xem: ưu tiên phụ đề chữ (vài KB/s) hơn giọng.
- **Đồng bộ**: HLS trễ 2–6 s so với diễn giả; phụ đề trên màn chiếu (OBS) vẫn đi đường nhanh.

## 9. Diễn tập trước hội nghị (khuyến nghị)

Làm tại hội trường, trên đúng máy và mạng sẽ dùng, trước ngày hội nghị:

1. `TEST_MODE=false`, cắm sạc, tắt chế độ ngủ, tạm hoãn Windows Update.
2. Bấm **Chạy thử màn chiếu**, căn Overlay trên OBS và máy chiếu thật.
3. Chạy VOICE thật 15 phút với diễn giả thật; trong lúc chạy:
   - tắt Wi-Fi 10 s rồi bật lại: phụ đề phải tự chạy lại;
   - bấm "Dừng chia sẻ" rồi chọn lại tab;
   - tải lại một trang Xem trên điện thoại.
4. Mở trang Nghe trên 3–5 điện thoại khác hãng, khóa màn hình thử.
5. Xem tab **Thống kê**: chi phí/giờ đúng dự toán.
6. Ghi lại link Overlay/Xem/Nghe (viewer token) và **không** đổi token sau khi đã in QR.
