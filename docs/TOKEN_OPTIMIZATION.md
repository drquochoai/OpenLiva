# Tối ưu token và chi phí

Dành cho chủ dự án và lập trình viên. Mọi con số dưới đây là **đo thật** ngày 2026-11-07 (Windows 11, Live API `v1beta`, đoạn tiếng Anh 12 s giọng TTS), trừ khi ghi "ước tính". Giá lấy từ trang pricing Gemini API (paid tier) cùng ngày. Free tier không tính tiền nhưng giới hạn số lượt, nên vẫn nên tối ưu.

## 1. Tiền nằm ở đâu

| Chế độ | Gửi lên | Nhận về | Giá (USD / 1 triệu token) | ≈ USD / phút audio |
|---|---|---|---|---|
| **VOICE** — `gemini-3.5-live-translate-preview`, mỗi ngôn ngữ đích một phiên | audio 25 token/s | **audio 25 token/s** + chữ dịch | vào 3,50 · ra 21 | **0,0368 / ngôn ngữ đích** |
| **Tiết kiệm (chữ)** — `gemini-3.5-transcribe-live` | audio 25 token/s | chữ nguồn | vào 3,50 · ra 21 | 0,009 (dùng chung cho mọi ngôn ngữ) |
| + `gemini-3.5-flash-lite` dịch từng câu | ~170 token/câu | ~40 token/câu | vào 0,30 · ra 2,50 | ≈ 0,0018 / ngôn ngữ đích (12 câu/phút) |

Từ bảng này:

- Trong VOICE, **85 % chi phí là audio trả về** (giọng dịch). Phần audio gửi lên chỉ chiếm 15 %.
- VOICE nhân tiền theo số ngôn ngữ đích. Tiết kiệm (chữ) gần như không đổi khi thêm ngôn ngữ.
- Một giờ nói liên tục: VOICE 1 ngôn ngữ ≈ **$2,2**; Tiết kiệm 1 ngôn ngữ ≈ **$0,65**; Tiết kiệm 3 ngôn ngữ ≈ $0,86.

## 2. Phát hiện khi đo

| # | Thí nghiệm | Kết quả |
|---|---|---|
| D1 | Gửi 10 s **im lặng** vào Live Translate | bị tính 200 token vào **và 200 token ra**, nhận về 14 s audio câm |
| D2 | Bật/tắt `inputAudioTranscription` / `outputAudioTranscription` | không đổi số token: chép lời là **miễn phí** |
| D3 | Live Translate, xin `responseModalities: TEXT` | vẫn trả audio và vẫn tính audio ra. Không có cách tắt giọng |
| D4 | `usageMetadata` của Live | đến khoảng 1 lần/giây, là **phần tăng thêm** (delta), vào:ra = 1:1 |
| D5 | Transcribe Live | không trả `usageMetadata`, nên chỉ ước tính được theo giây audio |
| D6 | flash-lite dịch 1 câu | ~170 token vào (≈120 là câu lệnh hệ thống), 37 ra; không có "thinking" mặc định |
| D7 | VOICE vi+en, nguồn tiếng Anh, chưa khai báo ngôn ngữ diễn giả | phiên `en` không dịch gì nhưng vẫn tính 325 token ra (âm câm) |
| D8 | Như D7, khai báo diễn giả = `en` → không mở phiên `en` | token giảm một nửa: 650 → 325 mỗi chiều; $0,016 → $0,008 |
| D9 | Bộ lọc khoảng lặng, 12 s nói + 8 s im | gửi 13 s, bỏ 7 s |

## 3. Đã làm (có trong code)

| Biện pháp | Tiết kiệm | Ở đâu |
|---|---|---|
| **Bộ lọc khoảng lặng**: im quá 2 s thì ngừng gửi và báo `audioStreamEnd`; có tiếng lại thì gửi kèm 400 ms trước đó. Khi đang nói vẫn gửi liên tục (không cắt câu theo khoảng lặng, đúng đặc tả A3.5) | Hội nghị thường có 30–50 % thời gian không nói (chuyển diễn giả, hỏi đáp, giải lao). Với VOICE, mỗi giây im lặng bị tính cả vào lẫn ra (D1) | `src-tauri/src/server/audio/silence_gate.rs`; công tắc ở tab Dịch; `SILENCE_THRESHOLD_DBFS`, `SILENCE_HANGOVER_MS` trong `.env` |
| **Không mở phiên cho ngôn ngữ trùng diễn giả** (VOICE, khi đã chọn "Ngôn ngữ diễn giả") | 100 % chi phí của ngôn ngữ đó (D8) | `Room.startVoice` |
| **Câu đúng ngôn ngữ đích thì hiện nguyên văn**, không gọi dịch. VOICE dùng `echoTargetLanguage: false` | lượt dịch chữ của câu đó | `Room.onInputSegment` (đếm ở mục `passthrough_segments`) |
| Chế độ **Tiết kiệm (chữ)** vẫn giữ: rẻ hơn ~4 lần, có bảng thuật ngữ | ~75 % so với VOICE | tab Dịch |
| Câu lệnh hệ thống dịch chữ rút gọn (lặp lại ở mọi câu) | ~40 % token vào của flash-lite | `buildSystemInstruction` |
| Chỉ gửi 2 câu ngữ cảnh trước | giới hạn token vào mỗi câu | `buildUserPrompt` |
| Không bật thinking cho flash-lite (D6) | — | mặc định |
| Đếm token thật Google trả về, hiện chi phí ước tính theo phiên | thấy ngay nếu tốn bất thường | tab Chẩn đoán |
| Test Mode: cảnh báo phút 10, tự dừng phút 15 | chặn quên tắt | `.env` |
| Dừng phiên = đóng mọi kết nối Google | không tính tiền khi không dùng | `Room.stop` |

## 4. Kế hoạch tiếp

Xếp theo hiệu quả / công sức.

| Ưu tiên | Việc | Ước tính tiết kiệm | Ghi chú |
|---|---|---|---|
| P1 | **Ngân sách theo phiên**: đặt trần USD (ví dụ $5); tới 80 % thì cảnh báo, tới 100 % thì tự chuyển VOICE → Tiết kiệm, không cắt phụ đề | tránh vượt dự toán | dựa trên `estimated_usd` đã có |
| P1 | **Mở phiên VOICE theo người nghe**: ngôn ngữ chỉ cần giọng (không chiếu phụ đề) thì chỉ mở khi `/listen` có người nghe, đóng sau 60 s không còn ai | tới 100 % cho ngôn ngữ không ai nghe | đã có `listenerCounts()`; cần chế độ "chỉ chữ" cho ngôn ngữ đó (dùng đường Tiết kiệm) |
| P1 | **Lai**: ngôn ngữ chính dùng VOICE, ngôn ngữ phụ dùng Transcribe + dịch chữ (dùng chung một phiên Transcribe) | ngôn ngữ phụ rẻ hơn ~20 lần | hiện mỗi phiên chỉ chọn một chế độ |
| P2 | Tự hiệu chỉnh ngưỡng lọc khoảng lặng theo tiếng ồn nền 10 s đầu | thêm 5–15 % ở phòng ồn | ngưỡng cố định −48 dBFS có thể mở cổng vì tiếng quạt/máy lạnh |
| P2 | Gộp câu ngắn ("Yes.", "Thank you.") với câu kế trước khi dịch chữ | ~10 % lượt dịch | câu lệnh hệ thống tính lại mỗi lượt |
| P2 | Bộ nhớ đệm bản dịch cho câu lặp (lời chào, "next slide") | nhỏ | chỉ chế độ Tiết kiệm |
| P3 | Context caching cho câu lệnh hệ thống + bảng thuật ngữ dài | đáng kể khi glossary > 1.000 token | cần đo: cache có ngưỡng tối thiểu token |
| P3 | Batch API cho bản dịch hậu kỳ (biên bản sau hội nghị) | 50 % giá | không dùng cho thời gian thực |

Không làm:

- **Hạ tần số mẫu hay nén audio**: Live API tính theo *giây* audio (25 token/s), không theo byte, nên không giảm được.
- **Tắt chép lời** (`inputAudioTranscription`): miễn phí (D2) và cần cho phụ đề nguồn, ngữ cảnh, câu trùng ngôn ngữ.
- **Gửi gộp nhiều giây một lần**: không đổi số token, chỉ làm tăng độ trễ.

## 5. 100 người cùng nghe thì sao?

**Chi phí Google không đổi.** Mỗi ngôn ngữ đích chỉ có **một** phiên Live tới Google, dù 1 hay 300 người nghe. Server nhận giọng dịch một lần rồi tự phát lại (fanout) cho mọi người nghe trong mạng LAN. 100 người nghe tiếng Việt vẫn tính tiền như 1 người: ~$0,037/phút cho ngôn ngữ đó.

**Băng thông mạng nội bộ** mới là thứ tăng theo số người nghe:

| Codec | Dùng ở | Mỗi người nghe | 100 người | 300 người |
|---|---|---|---|---|
| `ulaw16` (μ-law 16 kHz) | `/listen` (mặc định) | 16 KB/s ≈ 128 kbps | ≈ 12,8 Mbps | ≈ 38 Mbps |
| `pcm24` (PCM 24 kHz) | Admin; `/listen?codec=pcm24` | 48 KB/s ≈ 384 kbps | ≈ 38 Mbps | ≈ 115 Mbps |

- Mã hóa μ-law **một lần cho mỗi đoạn**, dùng chung cho mọi người nghe; CPU server không tăng theo số người.
- Server chạy trên laptop cắm dây LAN thì 100 người dùng ulaw16 không đáng lo. Nút nghẽn thường là **điểm phát WiFi**: một access point gia đình chịu tốt khoảng 30–50 thiết bị. Hội trường trên 100 người nên dùng WiFi doanh nghiệp, nhiều access point.
- Giới hạn cứng `MAX_LISTENERS` (mặc định 1500 từ 0.4.0) trong `.env`. Quá giới hạn, kết nối mới bị đóng với mã 4429 và trang Nghe báo "phòng nghe đã đầy".
- Người nghe mạng chậm: server bỏ khung khi hàng đợi gửi của client đầy, trang Nghe tự bỏ phần trễ quá 2,5 s. Một người mạng yếu không làm chậm người khác.
- Không mở phiên Google cho mỗi người nghe; muốn tiết kiệm hơn nữa, xem P1 "Mở phiên VOICE theo người nghe" ở mục 4.

## 6. Sổ chi phí và nhật ký

| Nơi | Nội dung |
|---|---|
| Terminal | dòng `RATE` mỗi phút: thời gian phiên, giây audio gửi/bỏ, token vào/ra, chi phí phút, tổng, tốc độ $/giờ; khung *Tổng kết phiên* khi dừng |
| `data/logs/openliva-YYYY-MM-DD.log` | toàn bộ nhật ký, thuần chữ (không mã màu), đã che key |
| `data/usage/usage-YYYY-MM.jsonl` | mỗi dòng một JSON: `{"t":"minute",…}` mỗi phút và `{"t":"session",…}` khi kết thúc phiên (chế độ, ngôn ngữ, model, token, giây audio, USD, người xem/nghe cao nhất, lý do dừng) |
| Admin → **Thống kê** | KPI 7/30/90 ngày, chi phí theo ngày, biểu đồ phút, bảng phiên, nút xuất CSV |
| `GET /api/usage?days=30`, `GET /api/usage.csv` | dữ liệu cho bảng tính (CSV có BOM, mở thẳng bằng Excel) |

Chạy thử màn chiếu (MOCK) không ghi sổ. Số liệu là **ước tính** theo bảng giá trong code; đối soát với hóa đơn Google.

## 7. Cách kiểm tra lại số liệu

1. Tab **Thống kê** (lịch sử) và tab **Chẩn đoán** → mục "Mức dùng phiên này" (phiên đang chạy): giây audio gửi/bỏ, token Live vào/ra, lượt dịch chữ, câu không cần dịch, chi phí ước tính.
2. Đối soát với hóa đơn Google Cloud (Billing → Reports, lọc theo SKU Gemini). Con số trong OpenLiva chỉ là **ước tính**.
3. Kịch bản đo tự động ở thư mục scratchpad của phiên phát triển (`e2e-voice.mjs`): phát file WAV 16 kHz vào `/ws/source/main` theo thời gian thực, ghi lại phụ đề, giây audio nhận được và usage.
