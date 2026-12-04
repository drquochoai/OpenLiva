# Changelog

## 1.0.2 (2026-12-04)

- **Gemini 4 Live Translate là model mặc định** (`gemini-4-live-translate`). Admin → Dịch & âm thanh → Kiểu dịch & ngôn ngữ → Nhà cung cấp có ô chọn
  model Google: đổi qua lại với `gemini-3.5-live-translate-preview` bất cứ lúc nào, áp dụng từ lần Bắt đầu kế tiếp.
  Lựa chọn lưu trong `settings.json`; biến `VOICE_MODEL` trong `.env` không còn dùng (khởi động sẽ nhắc nếu còn đặt).
- **Phụ đề nổi lên đúng màn chiếu khi một máy có hai màn hình.**
  - Màn hình đã chọn được **nhớ** (theo tên thiết bị, vd `DISPLAY2`), mở lại app không còn nhảy về màn hình chính.
  - Chưa chọn lần nào mà máy có từ 2 màn hình → mặc định màn hình **phụ** (máy chiếu), giống PowerPoint.
  - Nút chọn "Màn hình 1 / Màn hình 2" ngay ở **Điều khiển trực tiếp** (ô Màn chiếu) và Cài đặt → Phụ đề nổi; bấm là
    chuyển sang và hiện luôn. Trong khay hệ thống, chọn màn hình cũng bật phụ đề luôn.
  - Màn hình đánh số từ trái sang phải, nhãn ghi rõ chính/phụ, trái/phải, độ phân giải.
  - Hai màn hình khác tỉ lệ (laptop 125–150 %, máy chiếu 100 %): cửa sổ phụ đề đặt lại tới khi phủ đúng màn đích, và
    tự kéo về nếu bị Windows dời đi (đổi chế độ chiếu, cắm lại cáp).
  - Chỉ thấy 1 màn hình → Admin nhắc bấm Win + P → Mở rộng.

## 1.0.1 (2026-12-02)

- **Bỏ hẳn dòng "Bản dùng cá nhân"** ở Overlay, trang Xem và cửa sổ ghim.
- **Ctrl+Alt+E gọn hơn:** chia 3 mục (Mẫu, Chữ & vị trí, Màu & hiệu ứng). Mẫu xếp theo nhóm, có ô xem trước màu.
- **Mở trang Admin bằng trình duyệt mặc định** thay vì luôn mở Chrome/Edge.
- **Lệnh xuất file:** `npm run win:setup`, `npm run win:portable`, `npm run apk`. File ra ở `release/`.
- **Mã nguồn mở AGPL-3.0**, bỏ mã giấy phép thương mại.
- **Rust là bản chính.** Gỡ hẳn server Node và vỏ Electron cũ.
- Trình duyệt mặc định là Firefox thì mở trang Admin bằng Chrome/Edge nếu máy có.

- **App Android** ([docs/android.md](docs/android.md)). Chạy cùng server OpenLiva ngay trong điện thoại, trang Admin mở
  trong app, thu bằng micro.
  - Build: `npm run android:run` (máy ảo) hoặc `npm run android:phone` (điện thoại cắm USB). Không cần bật Developer
    Mode trên Windows.
  - Code tách thành lõi dùng chung (`lib.rs`, `server/`) và lớp mỏng `platform/` riêng từng hệ điều hành. Khay, phím tắt,
    phụ đề nổi chỉ build trên máy tính.
  - Android dùng rustls thay OpenSSL. Bản máy tính giữ TLS của hệ điều hành và giữ nguyên định dạng key DPAPI.
  - Trang Admin tự ẩn lựa chọn "tab trình duyệt" khi trình duyệt/WebView không hỗ trợ thu tab.
  - **Dịch âm thanh đang phát trên điện thoại** (YouTube, trang web, app họp; Android 10+). Nguồn mới "Âm thanh trên
    điện thoại" thu bằng dịch vụ chạy nền nên vẫn dịch khi bạn ở app khác. Phụ đề nổi đè lên app đang xem; khán giả
    nghe giọng dịch qua QR.
  - **Nghe giọng dịch ngay trên điện thoại đang xem YouTube.** Giọng dịch phát trong dịch vụ chạy nền, YouTube tự nhỏ
    lại khi có lời (dùng chung âm lượng và "Tự giảm âm gốc" của mục Nghe).

- **Đo độ trễ theo 7 chặng, ghi từng gói âm thanh, xuất 1 file cho người/AI phân tích** ([docs/LATENCY.md](docs/LATENCY.md) mục 5–6).
  - **Admin → Thống kê & nhật ký → Độ trễ & xuất dữ liệu (mới):** mỗi phiên có kết luận theo chuẩn cabin, độ liền
    mạch, điểm nghẽn. Bấm một dòng để xem từng chặng so với ngân sách, kèm việc nên làm.
  - **Nút Xuất:** chọn phiên rồi xuất một file Markdown, TSV hoặc CSV. File có sẵn phần cách đọc và từ điển cột, để dán
    thẳng cho AI. Gồm 10 bảng: phiên, ngôn ngữ, chặng, chẩn đoán, mốc cuối câu, trễ đầu câu, sự kiện, từng điện thoại,
    mỗi giây, và từng gói nếu chọn.
  - **Đo đủ 7 chặng:** thu âm, mạng lên, model, server gộp gói, mạng xuống, hàng chờ, loa.
    - Mạng lên đo 4 lần/s, nhờ đồng bộ đồng hồ máy nguồn với server kiểu NTP.
    - Mạng xuống đo bằng ping mỗi 2 s từ điện thoại.
    - EVS người nghe thấy nay đã gồm cả mạng xuống.
  - **Trễ đầu câu (mới):** đo từ lúc diễn giả mở lời tới lúc giọng dịch mở lời, bổ sung cho mốc cuối câu. Trên dữ liệu
    thật ở 1×: đầu câu p50 2,2–2,7 s, cuối câu 1,8–2,0 s.
  - **Khựng của nhà cung cấp:** ghi lại mỗi lần gói kế tới trễ ≥ 600 ms khi đang có lời.
  - **Từng gói ghi vào `data/latency/packets/*.tsv`:** gói nguồn, lần đo mạng lên, gói giọng dịch, mỗi gói có thời
    điểm, kích thước, độ dài, mức âm, khoảng hở.
  - **Từng điện thoại báo mỗi 10 s:** hàng chờ, độ lệch nhịp, RTT, trễ loa, số lần giật, thời gian nói chậm.
  - **Tiêu chí đạt chuẩn:** xét EVS trung vị kèm p95. Xuất sắc ≤ 2 / ≤ 4 s; đạt chuẩn cabin ≤ 3 / ≤ 5 s; chấp nhận
    ≤ 4 / ≤ 8 s. Phân vị trễ model nay tính chính xác từ mẫu mỗi giây, không còn làm tròn lên ô 0,5 s.
- **Giọng dịch đọc chậm lại khi sắp hết** (0,9×, giữ nguyên giọng) thay vì im rồi giật.
  - Mô phỏng trên dữ liệu thật: giật 2 → 1 lần khi mạng tốt, 2 → 0 lần khi Wi-Fi chập chờn.
  - Độ trễ gần như không đổi.

- **Độ trễ dịch đuổi (EVS) theo chuẩn phiên dịch cabin: đo đúng, đuổi kịp, lưu thống kê** ([docs/LATENCY.md](docs/LATENCY.md)).
  - **Đo thật trễ so với diễn giả.** Trước đây chỉ biết hàng chờ của trình phát. Nay server đo trễ của model theo từng
    ngôn ngữ: chính xác ở mỗi chỗ diễn giả ngừng, và liên tục bằng cách khớp đường tiến độ nói `O(t) ≈ k·S(t − L)`
    (sai số p50 0,26 s so với mốc thật).
  - Người nghe thấy "Trễ so với diễn giả ~2,1 s · như phiên dịch cabin", tô màu theo bậc ≤ 3 / 5 / 8 s.
  - Đo thật với Gemini: trễ 1,8–2,1 s ở 1×, 2,6–3,7 s khi video phát 2×. Model tự nén nội dung khi nguồn nhanh.
  - **Nói nhanh mà giữ nguyên giọng** (WSOLA, tự viết). Trước đây giọng bị cao lên khi tăng tốc. Trần tốc 1,10–1,35×
    tăng theo bậc trễ, đổi tốc từ từ.
  - **Bỏ đoạn trễ tại chỗ ngắt câu, có fade**, thay vì cắt ngang giữa từ khi hàng chờ vượt 2,8 s. Khoảng lặng chỉ được
    rút đến mức còn giữ một nhịp nghỉ, để câu không dính nhau.
  - **Đồng bộ lại phiên dịch khi model trễ quá xa** (mặc định > 10 s liên tục 6 s; Admin chọn Tắt / 8 / 10 / 15 s): mở
    phiên mới, bỏ phần còn nợ. Áp cho Gemini và OpenAI.
  - **Thống kê lưu theo phiên** ở `data/latency/`: model và tai người nghe (p50/p90/p95, % thời gian ≤ 3 s, số lần bỏ
    đoạn, số lần giật). Điện thoại người nghe gửi về mỗi 10 s. Có `GET /api/latency` và bảng trong Admin → Đồng bộ → ③.
  - **Sửa giật và tốc độ không đều khi nguồn nhanh (video 2×).**
    - Nguyên nhân: ở 2× model khựng tới 1 s rồi gửi bù, trong khi đệm cố định chỉ 0,3 s. Bản trước còn tăng tốc ngay khi dư
      0,08 s, ăn mất phần đệm chống khựng.
    - Nay đệm tự giãn theo độ lệch nhịp đo được (0,3 → ~0,75 s khi nguồn 2×, tự co lại khi hết khựng), và chỉ nói nhanh khi
      dư thật > 0,6 s.
    - Mô phỏng trên dữ liệu thật: giật 6 → 1 lần/70 s, đổi tốc 166 → 20 lần.
  - **Thu âm nguồn gửi khung 40 ms** (trước 100 ms): bớt ~30 ms trễ. Đồng hồ mức âm vẫn cập nhật ~10 lần/s.
  - Không ép đọc nhanh hơn để "thành thời gian thực": mô phỏng cho thấy ép 1,15× gây 10 lần giật và làm trễ tăng
    (giải thích ở docs/LATENCY.md mục 4).
  - Script `spike/speedLag.ts` đo ở nhiều tốc độ nguồn; `spike/playerSim.ts` mô phỏng trình phát; `spike/lagReplay.ts` phát lại offline để chỉnh bộ đo mà không
    tốn API.

- **Thống kê: chi phí VNĐ + theo từng API key.** Thống kê & nhật ký có ô tỉ giá (mặc định 26.000 ₫/USD, nhớ theo máy) — chi phí tổng, mỗi giờ, theo ngày, theo phút, từng phiên đều có VNĐ; thanh trên cùng hiện `$… ≈ … ₫` khi đang dịch. Bảng mới **Theo API key**: nhà cung cấp, nhãn + key che (4 đầu…4 cuối), số phiên, token Live ⇡/⇣, câu dịch chữ + token, tổng token, giây audio, USD, VNĐ, tỉ lệ, dùng gần nhất. Server ghi `keys` vào bản ghi phiên (chỉ nhãn + dạng che, không bao giờ ghi key); chi phí theo thời gian (Soniox, OpenAI realtime, Gemini chép lời) chốt mỗi khi luồng đổi key và chia đều cho các luồng song song. CSV có thêm cột `keys`. Phiên cũ không có phân bổ được báo riêng.
- **Mẫu có sẵn theo tình huống: 19 → 35 mẫu, 8 nhóm.** Nhóm mới **Họp & họp online**, **Học tập**, **Lễ & sân khấu**. Mẫu mới: Hội nghị lớn — nghìn chỗ, Hội nghị khoa học / y khoa, Tọa đàm / panel, Zoom / Google Meet / Teams (trên thanh công cụ cuộc họp), Họp nhiều người — dải trên, Phòng họp công ty, Chia sẻ màn hình — cột phải, Giao ban / hội chẩn, Lớp học — máy chiếu, Khóa học online (Coursera/Udemy/edX), YouTube / video trên web, Học ngoại ngữ, Lớp thiếu nhi, Livestream game, Lễ — nhà thờ/chùa, Sân khấu — phụ đề trên cao. Trang Bắt đầu hiện 6 mẫu đại diện cho 6 tình huống hay gặp.
- **Giao diện mới sáng (xanh dương + cam)**, mặc định Sáng cho mọi trang; thêm dòng "by bsquochoainew" dưới tên OpenLiva. Mixer "Nghe trong Admin" đổi sang thanh trượt ngang.
- **Mẫu có sẵn: 9 → 19 mẫu, lọc theo tình huống** (Hội nghị · Màn riêng / LED · Phát sóng & video · Livestream & OBS · Dễ đọc & tiếp cận). Mẫu mới: Hội trường tối — dịu mắt, Màu thương hiệu sự kiện, Màn phụ cạnh sân khấu (nền đen, 4 dòng rất to), Tương phản tối đa (vàng/đen, vượt WCAG AAA), Chuẩn phát sóng (2 dòng, vùng an toàn 10 %), Phim trực tuyến (không hộp, viền mảnh + bóng), Góc màn hình (webinar), Một dòng chạy chữ, Phông xanh (bàn trộn hình), Dễ đọc — chữ thoáng (Verdana giãn chữ/từ, nền kem). Ảnh thu nhỏ của mẫu có nền trang đen/phông xanh hiện đúng nền thật. Trang Bắt đầu chỉ hiện 6 mẫu tiêu biểu.
- **Overlay Studio: khung xem trước nổi bật theo theme** — nền và viền theo màu nhấn, tiêu đề "Xem trước màn chiếu 1920×1080", báo đang hiện câu dịch thật hay chữ mẫu, tên mẫu đang dùng; màn chiếu có viền như màn hình thật.
- Sửa: nút chọn màu nhấn của theme làm đổi kích thước ô màu trong Overlay Studio.

- **Menu trái gọn lại, hết mục trùng.** 12 mục → 9 mục chia 4 nhóm (Vận hành · Thiết lập · Theo dõi · Hệ thống). Gộp: *Nguồn âm thanh* → thẻ con của **Dịch & âm thanh**; *Liên kết* → thẻ **Đường dẫn OBS & màn chiếu** trong **Khán giả & đường dẫn**; *Chẩn đoán* → thẻ **API key & nhật ký** trong **Thống kê & nhật ký**. "Tổng quan" đổi tên **Điều khiển trực tiếp**; thẻ "Phiên & màn chiếu" chỉ còn tóm tắt phiên + xem trước (cài đặt ở Bắt đầu / Dịch, không lặp lại). Bỏ thẻ "Phụ đề trực tiếp" trùng trong Dịch. Đường dẫn cũ `#/source`, `#/links`, `#/diagnostics` tự mở đúng chỗ mới.
- **Đổi theme dễ dàng.** Nút theme trên thanh trên cùng: **Tự động / Sáng / Tối** và 5 màu nhấn (xanh dương, tím, xanh ngọc, cam, hồng), nhớ theo trình duyệt. Chỉ áp cho trang điều khiển; màn chiếu và trang khán giả không đổi. Màu nhấn đi qua biến CSS (`--acc-l` / `--acc-d`), biểu đồ Thống kê đổi màu theo.
- **Bản ghi: tìm kiếm + phân trang 10 phiên/trang.** Server chỉ đọc chi tiết các phiên của trang đang xem (`GET /api/recordings?page=&limit=&q=`; không tham số → toàn bộ như cũ). Tìm theo ngày, giờ, kiểu, ngôn ngữ (vd `2026-11-07 VOICE`). Làm mới 30 s/lần khi không dịch (trước 20 s, tải toàn bộ).
- **Cài đặt phiên dịch dễ hiểu hơn.** Dịch → Kiểu dịch & ngôn ngữ chia 4 nhóm có số (Kiểu dịch · Ngôn ngữ · Chi phí · Chạy), hai nhóm quan trọng được tô nổi; giải thích dài chuyển vào dấu **?** (rê chuột/bấm để xem). Khung Nhà cung cấp, model Soniox, tự chuyển dự phòng, trần chi phí cũng có **?**.
- **Trang Bắt đầu hiện đủ 3 kiểu dịch** cạnh nhau, có nhãn: Chỉ chữ (*khuyên dùng*), Giọng dịch + phụ đề (*có giọng nói*), **AI 1 chép lời + Sau đó AI 2 dịch** (*dự phòng cuối* — tên mới của "Chép lời + dịch"). Tên mới dùng thống nhất ở mọi chỗ.
- Sửa: **Google đóng phiên vì im lâu (`1008: Session closed due to client inactivity`) bị tính oan là lỗi key** và làm xoay key. Lỗi này xảy ra khi lâu không gửi audio (bộ lọc khoảng lặng, Tắt tiếng, giải lao). Nay: không cộng lỗi key, không xoay key, không báo "đang nối lại"; khi có tiếng trở lại thì mở phiên mới bằng cùng key, audio trong lúc mở được gửi bù.
- Trang Bản ghi vẫn phân trang đúng khi server là bản cũ (chưa có `?page`).
- Bỏ nút **Xóa phụ đề** trên thanh trên cùng (trùng với Điều khiển trực tiếp → Nút nhanh và Overlay Studio, nơi vẫn còn nút này).

- **Trang Bắt đầu gọn lại theo cách chọn nhà cung cấp mới.** Bước 1 chỉ còn hai ô: **Giọng dịch + phụ đề** và **Chỉ chữ**; "Chép lời + dịch" thu vào "Kiểu khác (dự phòng cuối)". Dưới đó là dải **Sẽ dịch bằng**: các nhà cung cấp theo thứ tự ưu tiên, mỗi cái có bao nhiêu key (chưa có thì link thêm key), cái nào dùng trước/đang dùng, bảng thuật ngữ có được áp không, cảnh báo key lỗi/hết tiền từ lần dùng gần nhất, link "Đổi thứ tự / tắt bớt". Chi phí ước tính theo đúng nhà cung cấp sẽ dùng. Nút Bắt đầu chỉ báo thiếu key khi kiểu dịch đã chọn KHÔNG có nhà cung cấp nào có key (trước: chỉ xét key Google).
- **Chỉ chữ tự rơi sang model dạng voice khi Soniox hỏng — và BÁO admin.** Soniox (dịch thẳng) không dùng được (hết tiền, key lỗi, mất kết nối hẳn) lúc bắt đầu hay giữa phiên → tự chuyển sang Google Live Translate rồi OpenAI gpt-realtime-translate (vẫn chỉ hiện chữ, không phát giọng). Admin: thông báo ngay + sự cố "Soniox lỗi — đang chạy dự phòng Google" (kêu bíp/thông báo máy tính như các sự cố khác) ghi lý do, bảng thuật ngữ không còn được áp, chi phí mới mỗi giờ; nút **Thử lại Soniox** (vd sau khi nạp tiền) và **Xem key**. Quay lại được nhà cung cấp ưu tiên thì cảnh báo tự tắt. Áp cho mọi chế độ: chạy bằng nhà cung cấp không phải số 1 đều được báo.
- **Ưu tiên DỊCH THẲNG giọng nói, "chép lời rồi dịch" xuống dự phòng cuối.** Chuỗi phụ đề mặc định đổi thành **Soniox (dịch thẳng, có bảng thuật ngữ) → Google Live Translate → OpenAI gpt-realtime-translate**; giọng vẫn Google → OpenAI. Cài đặt cũ (Google trước Soniox) được đổi MỘT lần, giữ bật/tắt; thứ tự operator tự sắp sau đó được giữ nguyên. Đổi tên chế độ: "Phụ đề nhanh" → **Chỉ chữ — dịch thẳng**; "Thuật ngữ" → **Chép lời + dịch (dự phòng)** — hai lần gọi API, hạn mức lượt/phút, cắt câu sai, trễ hơn; chỉ dùng khi không dịch thẳng được.

- **OpenAI gpt-realtime-translate — dự phòng cho VOICE (giọng + chữ dịch) và Phụ đề nhanh.** Tương đương Live Translate của Google: giọng vào → giọng dịch + chữ dịch ra, mỗi ngôn ngữ một phiên, 13 ngôn ngữ đích (có tiếng Việt), $0,034/phút audio. Chuỗi mặc định: Giọng = Google → OpenAI; Phụ đề = Google → Soniox → OpenAI (cài đặt cũ được thêm OpenAI ở cuối, bật — chỉ chạy khi có key). Không nhận bảng thuật ngữ (OpenAI chưa hỗ trợ) → nhật ký cảnh báo khi bảng có mục. Ngôn ngữ đích ngoài 13 thứ tiếng → bỏ qua OpenAI. Audio 16 kHz được nâng lên 24 kHz theo luồng. `npm run spike:openai-translate -- --file x.wav --target vi` (lưu giọng dịch ra WAV).
- **Thử key phát hiện tài khoản chưa nạp tiền.** Soniox và OpenAI liệt kê model miễn phí cả khi tài khoản hết tiền → nay mở thêm một phiên rất ngắn (không gửi audio): hết số dư thì báo "key HỢP LỆ nhưng tài khoản CHƯA CÓ TIỀN" thay vì "Key hoạt động".
- **Bảng so sánh chi phí theo nhà cung cấp** (Hướng dẫn → Dự trù API): Google Live / Google Thuật ngữ / Soniox dịch thẳng / Soniox + dịch chữ / OpenAI realtime-translate / OpenAI gpt-6-luna — USD mỗi giờ mỗi hội trường và cả hội nghị theo số hội trường × giờ × ngày × ngôn ngữ, chỉnh được % thời gian có tiếng nói. Ô ước tính chi phí ở tab Phiên dịch tính theo nhà cung cấp sẽ dùng (kể cả OpenAI).
- Sửa: một ngôn ngữ Soniox/OpenAI hỏng hẳn giữa phiên (không còn dự phòng) không xóa trạng thái "đang nối lại" của ngôn ngữ đó.
- **OpenAI — model dịch chữ nhỏ, rẻ, có bảng dịch ép (chế độ Thuật ngữ).**
  - Danh sách *Model dịch chữ* (Dịch → Thuật ngữ) có thêm cột **Nhà cung cấp** (Google / OpenAI). Mặc định thêm `gpt-6-luna` (OpenAI, ~$0,10 / 1M token vào, $0,50 / 1M ra, `reasoning_effort: none` → trả lời ngay) ở **cuối** danh sách: dùng hết mọi ô Google miễn phí trước, hết/đang nghỉ mới sang OpenAI. Cài đặt cũ được tự thêm model này một lần; xóa đi thì không thêm lại.
  - Cùng câu lệnh và **bảng dịch ép lọc theo từng câu** như Google — không có đường nào dịch mà thiếu glossary.
  - Key OpenAI: Cài đặt → API key → **OpenAI** (thử key bằng liệt kê model, miễn phí), xoay vòng nhiều key; key hết số dư (`insufficient_quota`) → key kế tiếp. Model không nhận `reasoning_effort` (đời cũ) → tự gửi lại không có tham số này.
  - Chế độ Thuật ngữ **không còn bắt buộc key Google**: chỉ cần Soniox (chép lời) + OpenAI (dịch) là chạy.
  - Chi phí ước tính tính theo giá OpenAI cho các câu do OpenAI dịch (~$0,005/giờ nói/ngôn ngữ).
  - `npm run spike:translate -- --openai`: thử dịch thật bằng key OpenAI, có kèm bảng dịch ép mẫu.
- **Soniox — nhà cung cấp phụ đề dự phòng thứ 2 sau Google AI Studio.**
  - *Chọn nhà cung cấp theo loại đầu ra*: hai chuỗi riêng — **Phụ đề** (Phụ đề nhanh, Thuật ngữ) và **Giọng** (VOICE). Mặc định phụ đề: Google → Soniox; giọng: chỉ Google (Soniox không có giọng dịch). Chỉnh ở *Dịch → Kiểu dịch & ngôn ngữ → Nhà cung cấp*: kéo thứ tự ↑↓, bật/tắt từng nhà cung cấp, tắt/bật tự chuyển.
  - *Tự chuyển giữa phiên*: nhà cung cấp đang dùng hỏng hẳn (mọi key bị từ chối, hết hạn mức/số dư, model không mở được) → mở nhà cung cấp kế tiếp, **phiên không dừng**, giữ bản ghi, sổ chi phí, người xem. Lúc bắt đầu cũng vậy: Google không mở được thì mở Soniox. Mất mạng thì vẫn nối lại như cũ (không chuyển, vì nhà cung cấp khác cũng không tới được). Đang chạy, operator bấm **Chuyển sang** để đổi tay.
  - *Phụ đề nhanh + Soniox*: dịch thẳng giọng nói (Soniox Real-time translation, mỗi ngôn ngữ đích một stream). Bảng thuật ngữ gửi một lần khi mở phiên: bảng dịch ép → `translation_terms`, gợi ý nhận dạng → `terms`; giới hạn ~10 000 ký tự, ưu tiên bảng dịch ép, phần bị cắt được báo trong nhật ký.
  - *Thuật ngữ + Soniox*: Soniox chỉ chép lời (có gợi ý nhận dạng), bước dịch vẫn là model chữ Google với bảng dịch ép lọc theo từng câu (đầy đủ, không giới hạn). Soniox báo dứt câu → chốt câu ngay, dịch sớm hơn.
  - *Key Soniox*: Cài đặt → API key → chọn **Soniox**. Dán một hoặc nhiều key, thử key miễn phí (liệt kê model), xoay vòng y như Google (key lỗi/hết số dư → key kế tiếp). Hoặc `SONIOX_API_KEY_1=…` trong `.env`.
  - Chi phí ước tính Soniox: ~$0,12/giờ chỉ chép lời, ~$0,18/giờ có dịch, **tính cả lúc im lặng**.
  - `npm run spike:soniox -- --file mau.wav --target vi`: thử thật bằng key Soniox, in phụ đề và độ trễ.

- **Trang Đọc phụ đề (/watch) dùng làm màn trình chiếu phụ**: nút ⚙ (hoặc phím **C**, bấm lần nữa để đóng; bấm ra ngoài bảng cũng đóng) mở bảng *Trình chiếu* chia thẻ: Mẫu · Hiển thị · Lề · Chữ · Màu · Phím tắt. Chỉnh được lề bốn phía, bề ngang tối đa, phông, cỡ chữ, độ đậm, giãn dòng/giãn chữ, khoảng cách giữa câu, canh lề, viết hoa, viền/bóng chữ, màu nền, màu dòng mới và dòng cũ (độ mờ, cỡ), số dòng hiện, chữ chảy từ trên hay dồn xuống đáy. Ẩn được thanh trên, thanh Nghe/Đọc, chân trang, dấu góc và con trỏ chuột. Mẫu nhanh có hình minh hoạ dựng bằng HTML (máy chiếu nền đen/trắng, dải phụ đề chân màn hình, nền xanh chroma key, chữ to nhiều dòng); người dùng **lưu được mẫu riêng** (ghi đè, đổi tên, xoá). Phím tắt 1 ký tự: **1…9, 0** chọn mẫu (kể cả mẫu tự lưu), **H** ẩn/hiện giao diện, **F** toàn màn hình, **+ / −** cỡ chữ, **[ ]** lề hai bên, **A** canh lề, **B** dồn đáy, **L** số dòng, **I** đảo màu, **O** viền chữ, **U** viết hoa, **P** dòng nói dở, **Z** hoàn tác, **?** bảng phím tắt; mỗi lần bấm hiện thông báo ngắn. Cài đặt lưu trên máy và đồng bộ ngay giữa các cửa sổ (chỉnh ở laptop, máy chiếu đổi theo). "Chép đường dẫn kèm cài đặt" tạo link ghim cài đặt riêng cho từng màn hình.

### 0.4.0
- **Bắt đầu dịch = bắt đầu chia sẻ; dừng dịch = dừng chia sẻ.** Mọi cách dừng (nút Dừng, Ctrl+Alt+T, hết trần chi phí, Test Mode, lỗi Google) đều đóng luôn tab, màn hình hoặc micro đang chia sẻ. Bấm "Dừng chia sẻ" của trình duyệt cũng dừng dịch. Mỗi lần bấm **Bắt đầu dịch** (cả ở trang Bắt đầu) đều mở lại hộp chọn tab, không tự dùng lại tab cũ. Nếu Google không mở được phiên thì nguồn cũng được đóng, không để chia sẻ "treo". Đã bỏ hai công tắc "chọn nguồn là dịch ngay" và "dừng chia sẻ thì dừng dịch" vì hai việc nay luôn đi cùng nhau.
- **Phím tắt toàn hệ thống khi nguồn là tab**: trình duyệt không cho phím tắt mở hộp chọn tab. Thay vì báo lỗi, Admin hiện một nút to **Chọn tab & dịch**, bấm một lần là chạy.
- **Thẻ ngang trong từng mục**:
  - *Tổng quan*: Điều khiển trực tiếp · Phiên & màn chiếu · Nghe giọng dịch.
  - *Dịch*: Kiểu dịch & ngôn ngữ · Đồng bộ giọng – chữ · Thuật ngữ · Phụ đề trực tiếp.
  - *Liên kết*: OBS & màn chiếu · Theo từng ngôn ngữ · Bảo mật đường dẫn.
  - *Cài đặt*: API key · Bắt đầu & dừng · Phụ đề nổi · Phím tắt · Giấy phép.
  - Thẻ đang mở nằm trong đường dẫn (vd. `#/settings/keys`).
- **Mục mới "Khán giả & QR"**:
  - *Mã QR*: bật cho điện thoại vào, rồi **chọn mạng in lên QR**. Mọi mạng của máy hiện thành thẻ (Wi-Fi, dây LAN, Tailscale, VPN, mạng ảo), mạng hợp với khán giả xếp đầu. Mạng không phù hợp có ghi chú lý do. Chọn mở trang Nghe hay trang Xem, và ngôn ngữ mở sẵn.
  - *Tờ in (Ctrl+P)*: tờ A4 song ngữ Việt–Anh, có tiêu đề hội nghị, mã QR **vào Wi-Fi** (điền tên và mật khẩu) và mã QR nghe dịch. **Ctrl+P ở bất kỳ trang Admin nào** cũng in tờ này.
  - *QR trên màn chiếu*: hiện mã QR ở một góc Overlay (OBS và phụ đề nổi), chọn góc, cỡ và dòng chữ. Đổi token hoặc đổi mạng thì mã trên màn tự đổi theo.
  - *Sức chứa & âm thanh*: chế độ **Tiết kiệm băng thông** (ADPCM 16 kHz, 64 kbit/s, bằng nửa trước đây), bảng băng thông Wi-Fi cần có theo số người, số người đang nghe/xem.
- **Bảng điều khiển trực tiếp** (Tổng quan → Điều khiển trực tiếp):
  - Tám ô sức khỏe: phiên, nguồn âm, Google/API key, khán giả, giọng & phụ đề, chi phí, máy chủ, màn chiếu.
  - Nút nhanh: xóa phụ đề, cỡ chữ, mẫu, phụ đề nổi, QR lên màn, gõ dòng thông báo lên màn chiếu.
  - **Tự phát hiện 21 loại sự cố**, mỗi loại kèm nút sửa một chạm. Ví dụ: mất nguồn → *Chọn lại nguồn*; Google kẹt → *Mở lại phiên* (giữ nguyên nguồn); Wi-Fi nghẽn → *Bật tiết kiệm*; sắp chạm trần → *+$20*.
  - Có sự cố mới: tiếng bíp, thông báo Windows (tùy chọn), tiêu đề tab đổi thành "⚠ (n)", nút đỏ nhấp nháy trên thanh trên cùng, và ô sự cố ở góc dưới **mọi trang** Admin.
- **Sẵn sàng cho hơn 1000 người**: thử tải 1200 người nghe và 1000 người xem trên một laptop: không rớt kết nối, không bỏ khung, RAM 190 MB. `MAX_LISTENERS` mặc định tăng từ 300 lên 1500. Phân tích điểm nghẽn, 18 sự cố có thể gặp, kế hoạch mạng, kiểm tra trước giờ G và phương án máy dự phòng nằm ở `docs/SCALING_1000.md`. Script thử tải: `scripts/loadtest.mjs`.
- **App desktop không cho Windows ngủ hay tắt màn hình khi đang dịch.**
- **Sửa lỗi: key dạng mới của AI Studio (`AQ.…`) bị báo "không giống Google API key".** Bản cũ chặn mọi key không bắt đầu bằng `AIza`. Nay máy chỉ loại chuỗi chắc chắn không phải key (có khoảng trắng, ký tự lạ, ngắn hơn 20 ký tự), còn đúng hay sai do Google trả lời. App thử phiên giọng dịch trước. Nếu phiên đó không mở được, app hỏi thêm `models.list` (miễn phí): Google xác nhận key thật thì vẫn lưu và ghi rõ là chưa mở được giọng dịch, Google từ chối thì mới không lưu. Dán nhiều key một lần nhận cả hai dạng. Nhật ký che cả `AQ.***`.

### 0.3.1
- **Trang "Bắt đầu" cho người mới** (trang mặc định khi mở Admin): 3 bước to rõ: ① kiểu dịch (giọng + phụ đề / chỉ phụ đề, kèm chi phí ước tính mỗi giờ, ngôn ngữ đích) → ② lấy âm thanh từ đâu (tab trình duyệt và TỪNG micro/mixer đang cắm hiện thành thẻ, bấm một cái là chọn) → ③ phụ đề trông thế nào (xem trước, mẫu, cỡ chữ, số dòng, phông) → thanh **Bắt đầu dịch** luôn nằm ở đáy. Các tab cũ giữ nguyên cho người cần chỉnh sâu.
- **Overlay Studio bố cục thẻ (kiểu CapCut), mặc định**: khung xem trước ở trên, thanh thẻ Mẫu / Vị trí / Chữ / Chữ mới / Viền & bóng / Nền / Thử lên màn ở dưới. Bố cục cũ (xem trước trái, bảng chỉnh phải) vẫn còn: nút *Cổ điển* trên thanh công cụ khung xem; lựa chọn được nhớ trên máy.
- **Chữ mẫu đủ số dòng**: khung xem trước (Studio, trang Bắt đầu, chỉnh nhanh Ctrl+Alt+E) tự dùng đoạn mẫu dài vừa đủ "Số dòng tối đa" đang chọn, ước lượng theo độ rộng hộp và cỡ chữ.
- **Bảng "Đồng bộ giọng & phụ đề"** ở đầu tab Dịch (bản gọn −/+ trong khung *Nghe trong Admin*), đổi được ngay khi đang hội nghị, tự lưu trong `settings.json` trên máy:
  - ① *Phụ đề chờ giọng* (mặc định 0,7 s, 0–3 s, bước 0,1 s): server giữ phụ đề lại để chữ hiện cùng lúc với giọng — áp dụng cho Overlay, phụ đề nổi, trang Xem, trang Nghe. Chỉ ở chế độ VOICE. Có số đo thực tế tại máy và nút *Khớp tự động*.
  - ② *Độ mượt giọng*: Nhanh 0,3 s / Cân bằng 0,5 s / Chắc 0,8 s. Đổi mức thì ① tự cộng/trừ tương ứng. Trang Nghe của khán giả theo mức này trừ khi họ tự chọn.
  - *Thử 20 giây với đoạn mẫu*: phát đoạn tiếng Anh có sẵn (`web/public/sync-test.wav`) qua Google ở chế độ VOICE (khoảng 25 s, chưa tới $0,01, không ghi bản ghi) để chỉnh trước buổi.
- **Sửa: Ctrl+Alt+E không bấm được gì.** Ở bản miễn phí, lớp chữ chìm "Bản dùng cá nhân" phủ cả màn hình và nằm trên bảng chỉnh nhanh, nuốt mọi cú bấm. Đã cho lớp này bỏ qua chuột; kiểm tra bằng cú bấm chuột thật trên cửa sổ phụ đề nổi.
- **Thanh trên cùng gọn lại**: trạng thái + giờ + chi phí gộp một cụm; ba cụm Overlay/Trang xem/Nghe (6 nút) gộp vào một nút *Đường dẫn ▾*; chữ trong nút không xuống dòng. Không còn chồng chữ ở màn 1366–1600 px.
- **Khôi phục bản ghi bị bỏ dở**: phiên đang ghi mà app/máy tắt ngang (thư mục còn nhãn `dang-ghi`) được tự đóng lại khi mở app lần sau, với giờ kết thúc = lần ghi cuối.
- **Giọng dịch không còn chậm 5–6 s so với phụ đề.** Đo thật (3 lần, `src/spike/voiceSync.ts`): Google gửi chữ và giọng gần như cùng lúc, giọng chỉ chậm hơn chữ khoảng 0,45 s. Phần trễ còn lại do bộ đệm của OpenLiva: Google gửi giọng liên tục kể cả lúc im lặng, nên mỗi lần Wi-Fi khựng 1–2 s thì phần dồn lại nằm mãi trong hàng chờ (khựng 2 s → trễ thêm 1,9 s vĩnh viễn), cộng dồn tới 2,5 s ở trình phát và khoảng 2,7 s ở server. Nay:
  - Trình phát giữ hàng chờ quanh 0,3 s: dư thì bỏ khung im lặng, đang có lời thì phát nhanh hơn nhẹ (tối đa 1,12×), dồn quá 2,8 s thì cắt hẳn và dừng các khung đã xếp lịch (trước đây phát chồng).
  - Server bỏ khung im lặng cho người nghe chậm hơn 0,6 s và bỏ mọi khung khi chậm hơn 1,5 s (trước: 2,7 s).
  - Trang Nghe có lựa chọn *Độ trễ: Thấp nhất / Ổn định (Wi-Fi yếu)* và hiện "giọng chậm hơn chữ ~x s"; Admin cũng hiện con số này.
  - Mô phỏng trên dòng thời gian thật của Google kèm một lần khựng mạng 2 s: trình phát cũ trễ 1,93 s mãi mãi, trình phát mới về 0,3 s sau vài giây.
- **Phụ đề dễ theo dõi hơn** (Studio → mục mới *Chữ mới & cách chạy chữ*, và bảng chỉnh nhanh Ctrl+Alt+E):
  - *Tô màu chữ vừa dịch*: phần vừa nối vào câu hiện màu nổi (mặc định vàng nhạt) rồi trở về màu thường sau 1,5 s (chỉnh được 0,5–5 s, chọn màu). Phần bị Google sửa lại cũng được tô; chữ bị cắt giữa từ thì tô cả từ.
  - *Chạy liên tục*: sang câu mới thì câu trước vẫn nằm phía trên (mờ hơn, chỉnh độ rõ), hộp không còn trống rồi nhảy. Chọn *Xóa câu cũ* để giữ kiểu cũ.
  - *Dòng mới trượt lên mượt* thay vì nhảy.
  - Nút *Xem thử chữ chạy* trong Studio để xem hiệu ứng trước buổi.

### 0.3.0
- **Ghi phiên trên máy (không lên mây)**: mỗi lần Bắt đầu → Dừng là một thư mục `<ngày>/<HHhMM>-<HHhMM>_<N>ph_<CHẾ ĐỘ>-<ngôn ngữ>/` gồm `goc.wav` (âm gốc 16 kHz), `giong-<lang>.wav` (giọng dịch 24 kHz), `<lang>.srt` + `loi-goc.srt` (phụ đề SubRip để ghép vào video), bản `.txt` có mốc giờ, `session.json` (các mốc mất nguồn/mất mạng). Mốc 00:00 chung cho WAV và SRT; khoảng mất nguồn là im lặng nên luôn khớp. Ghi bất đồng bộ, header WAV cập nhật liên tục (mất điện vẫn mở được). Tab **Bản ghi**: nghe thử, tải file, tải SRT có dời giờ (`?offset=`), xóa, mở thư mục. App desktop lưu ở `C:\Users\<tên>\OpenLiva Recordings` (không dùng Documents vì OneDrive đồng bộ lên mây; có cảnh báo nếu thư mục ghi nằm trong OneDrive/Dropbox).
- **Phím tắt** (toàn hệ thống trong app desktop, trong tab Admin khi dùng trình duyệt), đổi được trong Cài đặt: Ctrl+Alt+T bắt đầu/dừng dịch, O ẩn/hiện phụ đề nổi, E chỉnh nhanh, M tạm dừng nhận tiếng, C xóa phụ đề, = / − cỡ chữ, P đổi mẫu, A mở Admin. Báo phím nào bị app khác giữ.
- **Chỉnh nhanh trên màn hình thật**: phụ đề nổi tạm nhận chuột — kéo hộp, kéo mép đổi độ rộng, bảng nổi (kéo được) đổi mẫu, cỡ chữ, độ rộng, khoảng cách mép, số dòng, màu chữ, nền, viền; Esc là xong. Đổi ở đâu thì OBS/trang xem/Admin cùng đổi.
- **Quy trình nhanh**: cài trước, rồi một nút "Chia sẻ & dịch" — chọn tab xong là dịch ngay. Bấm "Dừng chia sẻ" của trình duyệt → tự dừng dịch. Dừng dịch giữ nguồn nên bắt đầu lại (kể cả bằng phím tắt) là chạy liền. App desktop tự hiện phụ đề nổi khi bắt đầu.
- **Hàng chục API key**: tối đa 100; dán cả danh sách một lần (tự tách key AIza…, thử song song, bỏ trùng), đặt tên theo project, Thử tất cả. Hướng dẫn từng bước tạo nhiều Google project (hạn mức tính theo project, không theo key) kèm lưu ý điều khoản Google.

- **App Windows cài một cú bấm** (`release/OpenLiva-Setup-0.2.0.exe`, khoảng 131 MB, `npm run dist:win`): không cần cài Node hay gõ lệnh. Cài xong app tự chạy, nằm ở khay hệ thống và mở trang Admin bằng Chrome/Edge. Dữ liệu nằm ở `%APPDATA%\openliva\data`. Cổng 8787 bận thì app tự dùng 8797 / 8807 / 8817.
- **Phụ đề nổi trên toàn desktop**: cửa sổ trong suốt, luôn nằm trên cùng (kể cả PowerPoint trình chiếu), chuột bấm xuyên qua; chọn màn hình nếu có nhiều màn hình. Bật ở khay hệ thống hoặc Admin → Cài đặt.
- **Tab Cài đặt**: dán và kiểm tra API key ngay trong Admin (lưu mã hóa bằng Windows DPAPI, chỉ hiện dạng `AIza…ABCD`); bật/tắt cho điện thoại trong mạng LAN kèm mã QR; phụ đề nổi; giấy phép.
- **Chống vọng âm (echo loop)**: khi chia sẻ cả màn hình hoặc cả cửa sổ trình duyệt, Admin phát giọng dịch ra loa, âm đó bị thu lại và Google dịch lặp một câu mãi. Cách sửa: (1) xin trình duyệt không thu âm của chính tab Admin (`restrictOwnAudio`); (2) nguồn là màn hình hoặc cửa sổ thì Admin tự tắt mọi âm phát ra; (3) server bỏ câu trùng (giống ≥ 85 % một câu đã hiện trong 45 s) và cảnh báo trong Admin.
- **Trần chi phí mỗi phiên**: mặc định $50, chỉnh được kể cả khi đang chạy (0 = không giới hạn). Đạt 80 % thì cảnh báo, 100 % thì tự dừng.
- **Giấy phép PolyForm Noncommercial 1.0.0** + giấy phép thương mại (`COMMERCIAL.md`). Bản miễn phí hiện dòng "OpenLiva · Bản dùng cá nhân" ở Overlay và trang Xem. Mã kích hoạt `OLV1.…` được kiểm tra offline bằng chữ ký Ed25519 (`npm run license`).
- **Chịu sự cố khi vận hành** (giả lập bằng 36 test trong `test/chaos.test.ts`, danh mục ở `docs/FAILURE_MODES.md`):
  - Rớt mạng tới Google không còn dừng phiên: tự nối lại liên tục tới `LIVE_MAX_OUTAGE_SECONDS` (mặc định 300 s), giữ 5 s lời nói để gửi bù. Trước đây rớt mạng khoảng 1 s là dừng cả phiên.
  - Phân loại lỗi mạng / key / model: lỗi mạng không còn bị tính là lỗi key; model không tồn tại thì báo ngay, không thử hết key.
  - Một ngôn ngữ hỏng giữa phiên chỉ bị bỏ riêng ngôn ngữ đó, các ngôn ngữ khác chạy tiếp; lời nguồn tự chuyển phiên.
  - Mất nguồn âm thanh rồi có lại thì tự dịch tiếp (trước đây kẹt ở SOURCE_LOST); nguồn im hẳn 8 s thì báo.
  - Admin giữ micro/tab và tự nối lại khi server khởi động lại hoặc rớt WebSocket.
  - Nguồn thứ hai bị từ chối không còn làm rớt nguồn đang phát.
  - Xoay phiên định kỳ không còn báo "Mất kết nối Google"; xoay thất bại thì giữ phiên cũ.
  - `settings.json` hỏng: giữ bản hỏng để cứu dữ liệu, báo rõ viewer token đã đổi. Lưu cấu hình chịu được antivirus/OneDrive khóa file.
  - Lỗi chưa xử lý được ghi nhật ký thay vì tắt server; cảnh báo khi `TEST_MODE` bật.
- **Quy mô**: `MAX_VIEWERS` (mặc định 2.000); phụ đề tạm gộp tối đa 5 lần/giây mỗi ngôn ngữ; người xem/người nghe kết nối lại có ngẫu nhiên. Đo tải thật: khoảng 5.000 người xem + 1.000 người nghe trên một laptop.
- Overlay: câu dài hơn số dòng cho phép giờ giữ dòng cuối (chữ mới nhất) thay vì cắt mất; `dir="auto"` cho tiếng Ả Rập, Do Thái, Ba Tư, Urdu.
- Tài liệu mới: `docs/FAILURE_MODES.md`, `docs/LICENSING.md`, `docs/ROADMAP.md`.

- **Giao diện song ngữ Tiếng Việt / English**: nút VI | EN ở mọi trang (Admin, Xem, Nghe), nhớ lựa chọn, đổi ngay không tải lại; `?ui=en` trong đường dẫn. Lỗi từ server có mã (`code`) để hiện đúng ngôn ngữ. Nhật ký server vẫn bằng tiếng Việt.
- **Ô chọn ngôn ngữ có tìm kiếm + cờ quốc gia** (77 ngôn ngữ): gõ không dấu ("nhat"), tên tiếng Anh ("korean"), tên bản địa ("日本語") hay mã ("ja"); phím ↑ ↓ Enter Esc. Cờ lấy từ `flag-icons` (đóng gói sẵn, chạy offline).
- **Thuật ngữ chuyên ngành** ghi rõ phạm vi: áp dụng cho chế độ Tiết kiệm (gợi ý nhận dạng + ép cách dịch với `=>`); không áp dụng cho VOICE (Live Translate không nhận bảng thuật ngữ).
- **MOCK không còn là chế độ dịch**: thành nút *Chạy thử màn chiếu* (miễn phí, không cần micro) để dựng OBS/Overlay. Chạy thử không ghi đè chế độ đã lưu và không ghi vào sổ chi phí.
- **Overlay Studio**: 9 mẫu có sẵn (thêm Điện ảnh viền chữ, Tin tức canh trái, Kính mờ sáng, Băng trên cùng, Chữ cỡ lớn) dạng thẻ xem trước; **lưu mẫu của riêng bạn** (tối đa 40, `POST/DELETE /api/presets`); bảng chỉnh chia nhóm Vị trí / Chữ / Viền / Nền, mỗi nhóm có nút **Đặt lại** về mẫu gốc, thêm *Đặt lại tất cả*, chip cỡ chữ nhanh, ô màu nhanh.
- **Nghe trong Admin (VOICE)**: bảng trộn 2 thanh âm lượng *Âm gốc* (tab đang thu) và *Giọng dịch*; tự giảm âm gốc còn 25 % khi giọng dịch đang nói (ducking); tự bật nghe khi bắt đầu. Thu tab dùng `suppressLocalAudioPlayback` để âm gốc không phát hai lần.
- **Người nghe đông**: luồng giọng cho `/listen` mặc định μ-law 16 kHz (16 KB/s, nhẹ hơn 3 lần PCM 24 kHz), mã hóa một lần cho mọi người nghe; giới hạn `MAX_LISTENERS` (mặc định 300, quá thì đóng mã 4429). Chi phí Google không tăng theo số người nghe.
- **Sổ chi phí + tab Thống kê**: mỗi phút và mỗi phiên ghi một dòng JSON vào `data/usage/usage-YYYY-MM.jsonl` (token, giây audio, USD, người xem/nghe cao nhất). Tab *Thống kê* có KPI, chi phí theo ngày, biểu đồ theo phút, bảng phiên, xuất CSV (`/api/usage.csv`). Chạy thử không ghi sổ.
- **Nhật ký mới**: terminal có màu, nhãn mức, dòng `RATE` mỗi phút (`⏱ 01:00 │ 🎙 42s ⏸ 18s │ ⇡1.1k ⇣1.1k tok │ +$0.0267 │ Σ … │ ≈ $/h`) và khung *Tổng kết phiên* khi dừng; đồng thời ghi file thuần chữ `data/logs/openliva-YYYY-MM-DD.log`. Tab Chẩn đoán có bộ lọc *Chi phí*.
- **VOICE (Gemini Live Translate) là chế độ chính.** Tự nhận ngôn ngữ nguồn; mỗi ngôn ngữ đích một phiên Google; phụ đề lấy từ chữ dịch của model (có phụ đề tạm khi đang nói), giọng dịch phát cho người nghe qua `/ws/audio/{room}/{lang}` và trang mới `/listen`. Đường cũ Transcribe + dịch chữ giữ làm chế độ **Tiết kiệm (chữ)**.
- **Chọn ngôn ngữ đích**: 1–4 ngôn ngữ trong 77 ngôn ngữ Live Translate hỗ trợ, ngôn ngữ đầu là ngôn ngữ chính; chọn "Ngôn ngữ diễn giả" hoặc để tự nhận. Thay cho cặp cố định en→vi / vi→en. Cấu hình cũ tự chuyển đổi. API mới `PUT /api/translation`; `POST /api/rooms/:room/start` nhận `{mode, targets, sourceLang, silenceGate}`.
- Overlay nhận `?lang=` (mỗi ngôn ngữ một Browser Source); Trang xem và trang Nghe có ô chọn ngôn ngữ; tab Liên kết có link Overlay/Xem/Nghe cho từng ngôn ngữ.
- Tối ưu token: bộ lọc khoảng lặng (`SILENCE_THRESHOLD_DBFS`, `SILENCE_HANGOVER_MS`); không mở phiên VOICE cho ngôn ngữ trùng diễn giả; câu đúng ngôn ngữ đích hiện nguyên văn; câu lệnh dịch chữ rút gọn. Tab Chẩn đoán hiện token Live, giây audio gửi/bỏ và chi phí ước tính. Xem `docs/TOKEN_OPTIMIZATION.md`.
- `npm run dev` chạy thêm `vite build --watch` nên mọi trang ở cổng 8787 luôn là bản mới; server kiểm tra giao diện đã build ở mỗi request và in sẵn đường dẫn Admin/Overlay/Xem/Nghe khi khởi động.
- Sửa: người xem mới vào nhận lại phụ đề của phiên trước. Sửa: chế độ chữ để sót từ tiếng Anh trong bản dịch tiếng Nhật ("30日 mortality").

- Sửa: bấm *Bắt đầu dịch* (TEXT) thì mọi key đều lỗi `Live error: Unexpected server response: 404`. Nguyên nhân: `@google/genai` 3.x mặc định gọi API `v1`, Live API chỉ có ở `v1beta`. Phiên ASR giờ chỉ định `apiVersion: 'v1beta'`.
- `spike:models`: `models.list` không liệt kê model Live, nên trước đây báo FAIL sai cho `ASR_MODEL`/`VOICE_MODEL`. Giờ thử bắt tay Live trực tiếp.
- Giao diện Admin làm lại: thanh trên cùng (Bắt đầu/Dừng, tắt tiếng, xóa phụ đề, mức âm, chép/mở đường dẫn Overlay và Trang xem), sidebar 6 tab (Tổng quan, Nguồn âm thanh, Dịch, Overlay Studio, Liên kết, Chẩn đoán), tab nhớ theo URL `#/...`, cảnh báo trước khi đóng trang khi đang thu.
- Overlay Studio: kéo thả hộp phụ đề trên khung xem trước, kéo mép để đổi độ rộng, bắt dính giữa, phím mũi tên; lề và đệm đủ 4 cạnh (ô số kéo được, liên kết Riêng / Trái = Phải / Đều); bám trên/giữa/dưới; thêm in nghiêng, viền chữ, khoảng cách từ, căn phải, tối đa 4 dòng; preset "Gọn nhẹ"; gửi câu thử lên màn chiếu.
- Style overlay đổi sang dạng v2 (`padding`/`margin` 4 cạnh, tính trên khung 1920×1080, renderer tự co giãn theo kích thước thật). Cấu hình cũ trong `data/settings.json` tự chuyển đổi.
- Tab Dịch có ô sửa thuật ngữ (glossary) dùng API sẵn có.

- Sửa: `npm run dev` báo `ws proxy error: write ECONNABORTED`, WebSocket qua Vite bị server từ chối vì sai Host. Thêm `changeOrigin: true` cho proxy `/ws` và `/api`.
- Tài liệu: thêm `docs/README.md` (mục lục), `ARCHITECTURE`, `BACKLOG`, `TEST_PLAN` (T01–T40), `INSTALL_WINDOWS`, `AUDIO_SOURCE_HELP`, `OVERLAY_HELP`, `TROUBLESHOOTING`, `COMPATIBILITY_MATRIX`; thêm `PRIVACY.md`, `SECURITY.md`, `CONTRIBUTING.md` ở thư mục gốc. Cập nhật `docs/STATUS.md` với môi trường Windows.

## 0.1.0 — 2026-11-07 (sprint 0)

- Khung dự án TypeScript: server Node (Fastify 5 + WebSocket), giao diện React 19 + Vite 8, kiểm thử Vitest.
- Xoay vòng nhiều Google API key từ `.env` (key 1 → 2 → … → quay lại 1), có trần số lần thử và che key trong log.
- Giai đoạn 0: trang `/admin`, `/overlay/main`, `/watch/main`; chế độ MOCK không tốn phí; phân quyền operator (loopback, kiểm tra Host/Origin) và viewer (token chỉ đọc, cổng LAN tách riêng, mặc định tắt).
- Giai đoạn 1 (đã code, chưa thử với key thật): thu micro/tab trong trình duyệt → PCM16 16 kHz → Gemini Transcribe Live → tách câu → Gemini dịch văn bản → phụ đề; xoay phiên ASR trước 10 phút và khi nhận goAway; Test Mode tự dừng ở phút 15.
- Overlay Studio: 3 preset (Hội nghị dải dưới, Màn LED tương phản cao, Dải phụ đề nền đen), chỉnh font/cỡ/màu/nền/vị trí/số dòng áp dụng ngay; font Noto Sans đóng gói sẵn (đủ dấu tiếng Việt, chạy offline).
- Script spike: `spike:models`, `spike:translate`, `spike:transcribe` (hỗ trợ WAV hoặc tự tạo giọng mẫu bằng Gemini TTS).
