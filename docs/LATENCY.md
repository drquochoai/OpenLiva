# Độ trễ dịch đuổi (EVS) — đo, chuẩn, cách đuổi kịp

Tài liệu cho người phát triển OpenLiva. Mã nguồn: [lag_tracker.rs](../src-tauri/src/server/audio/lag_tracker.rs) (đo),
[catchUp.ts](../src/shared/catchUp.ts) (chính sách), [timeStretch.ts](../src/shared/timeStretch.ts) (nói nhanh giữ cao độ),
[pcmPlayer.ts](../web/src/audio/pcmPlayer.ts) (trình phát), [latency_stats.rs](../src-tauri/src/server/latency_stats.rs) (thống kê),
[latency_analysis.rs](../src-tauri/src/server/latency_analysis.rs) (chặng, kết luận, chẩn đoán), [latency_export.rs](../src-tauri/src/server/latency_export.rs) (xuất file),
[clockSync.ts](../src/shared/clockSync.ts) (đồng bộ đồng hồ).

## 1. Chuẩn

**EVS (ear–voice span):** khoảng từ lúc diễn giả nói một ý tới lúc người nghe nghe bản dịch của ý đó.

- Phiên dịch viên hội nghị (nghiên cứu EVS): trung bình **2–3 s**, thường gặp 1–5 s. Quá ~4–5 s thì trí nhớ ngắn hạn
  quá tải và bắt đầu sót ý. AIIC/ISO **không** quy định một con số giây.
- Người nói quá nhanh: phiên dịch viên **nén nội dung**, không nói nhanh theo.
- Dịch máy (IWSLT Simultaneous): mức trễ "thấp" ≤ 2 s, "cao" ≤ 4 s.

Bậc của OpenLiva (màu hiển thị, mức đuổi): **≤ 3 s tốt · 3–5 s chấp nhận · 5–8 s kém · > 8 s quá trễ.**

**Kết luận cả phiên** ([latency_analysis.rs](../src-tauri/src/server/latency_analysis.rs)). Nghiên cứu và IWSLT đều nói về EVS
*trung bình*, nên xét **trung vị theo thời gian có lời**, kèm **p95** để bắt các đoạn quá tải:

| Mức | Trung vị | p95 |
|---|---|---|
| Xuất sắc (mức trễ thấp IWSLT) | ≤ 2 s | ≤ 4 s |
| **Đạt chuẩn cabin** | **≤ 3 s** | **≤ 5 s** |
| Chấp nhận (mức trễ cao IWSLT) | ≤ 4 s | ≤ 8 s |
| Không đạt | còn lại | |

Căn cứ là EVS đo tại tai người nghe nếu có ≥ 20 s lời được phát. Chưa có người nghe thì lấy trễ model mỗi giây cộng các
chặng còn lại (chặng chưa đo lấy giá trị điển hình: đệm 0,35 s, mạng lên/xuống 0,02 s, loa 0,02 s).
**Liền mạch:** ≤ 1 lần giật mỗi 10 phút lời nói.

Một bản trước dùng "≥ 90% thời gian ≤ 3 s". Tiêu chí đó đòi cả p90 ≤ 3 s, chặt hơn chính nghiên cứu nó dựa vào: phiên 1×
trễ trung vị 2,6 s vẫn bị chấm "chấp nhận".

## 2. Công thức đo

```
EVS_tai = L_model + Q + trễ loa
```

| Thành phần | Đo ở đâu | Cách đo |
|---|---|---|
| `L_model` | server | lagTracker (bên dưới), theo lúc giọng dịch **tới server** |
| `Q` | trình duyệt | giây giọng đã nhận nhưng chưa phát (`nextAt − currentTime`) |
| trễ loa | trình duyệt | `AudioContext.baseLatency + outputLatency` |

Mạng xuống (server → điện thoại) không cộng riêng: trong mạng LAN chỉ vài ms.

### L_model: ba nguồn thông tin

1. **Mốc chính xác (drain).** Diễn giả ngừng lúc `Ts` (khung 20 ms có tiếng cuối cùng). Giọng dịch nói nốt rồi ngừng lúc
   `To`, trong khi diễn giả vẫn chưa nói tiếp, thì `L = To − Ts`. Cách này không cần ghép câu và đúng cho mọi nhà cung cấp.
   Nó chỉ có được khi khoảng ngừng dài hơn `L + 0,8 s`.
2. **Khớp đường tiến độ (liên tục).** Gọi `S(t)` và `O(t)` là tổng giây có tiếng của lời nguồn và của giọng dịch.
   Giả định giọng dịch đi theo lời nguồn chậm `L` giây và dài hay ngắn hơn `k` lần:

   ```
   O(t) − O(t₀) ≈ k · [S(t − L) − S(t₀ − L)]
   ```

   Trong cửa sổ 20 s gần nhất, thuật toán thử `L` từ 0 tới 15 s (bước 0,1 s) và tính `k` tối ưu cho mỗi `L` bằng bình
   phương tối thiểu. Nó chọn `L` có sai số nhỏ nhất, cộng một khoản phạt nhỏ khi `L` đổi đột ngột (`fitSmoothness`).
   Các khoảng ngừng của diễn giả là "dấu vân tay" để khớp. Cách này không cần biết `k` trước.
3. **Cận dưới chắc chắn.**
   - Diễn giả đã ngừng lúc `Ts` mà giọng dịch vẫn đang nói, thì `L ≥ now − Ts`.
   - Diễn giả nói tiếp từ `Tr` mà giọng dịch chưa nói gì thêm, thì `L ≥ now − Tr`.

Kết quả là `max(khớp tiến độ, cận dưới)`, sau đó làm mượt với hằng số thời gian 1–1,5 s.

## 3. Số đo thật (2026-11-13, Gemini `gemini-3.5-live-translate-preview` → vi)

Script `speedLag.ts (script bản cũ)` phát đoạn mẫu `web/public/sync-test.wav` lặp lại vào phiên thật, đã đổi tốc nhưng giữ cao độ
như khi trình duyệt phát video x2.

| Nguồn | Giây giọng dịch (cùng nội dung) | Tỉ lệ k | Trễ thật (mốc) |
|---|---|---|---|
| 1× | 53,9 s / 4 lần lặp | 0,84–0,87 | **1,8–2,1 s** |
| 1,5× | 29,1 s / 3 lần lặp | 0,94 | 2,2 s |
| 2× | 35,3 s / 4 lần lặp | 1,03–1,09 | **2,6–3,7 s** (kể cả 60 s nói liền) |

- **Gemini tự nén nội dung khi nguồn nói nhanh**, giống phiên dịch viên. Ở 2× giọng dịch ngắn hơn khoảng 35% so với 1×.
  Trễ tăng nhưng không dồn mãi.
- Bộ ước lượng bản đầu dùng `k` cố định và sai tới 15 s, vì `k` thật đổi theo tốc độ nguồn. Bản khớp tiến độ hiện tại
  được kiểm định bằng `lagReplay.ts (script bản cũ)` (6 mốc): **|sai số| p50 0,26 s · trung bình 0,38 s · lớn nhất 1,13 s**.
  Lỗi lớn nhất là mốc đầu, lúc bộ đo vừa khởi động. Bỏ phần phạt đổi `L` đột ngột thì có lần sai tới 11 s.
- Mẫu kiểm định còn nhỏ. Hãy xem lại khi đã có thống kê từ phiên thật (mục 5).

## 4. Đuổi kịp: chính sách và công thức

Trình phát chỉ rút được phần **Q vượt mức đệm mục tiêu**. Phần trễ nằm trong model thì do server xử lý.

0. **Mức đệm tự giãn** (`PlayoutPolicy` trong catchUp.ts). Gemini gửi khung 250 ms, trung bình đúng nhịp thời gian thực,
   nhưng ở nguồn 2× thì lúc gửi trước nhịp, lúc khựng tới 1 s: khoảng cách giữa hai khung p90 0,48 s, p99 0,74 s.
   - Độ lệch nhịp của mỗi khung: `dev = lúc tới − (mốc + tổng giây đã nhận)`. Mức đệm cần là
     `max(dev) − min(dev)` trong 15 s gần nhất, cộng 0,15 s; mỗi lần hết đệm cộng thêm 0,25 s (giảm 0,02 s/s); trần 1,5 s.
   - **Phần "dư" sau khi model gửi trước nhịp chính là đệm cho lần khựng sau**: không được rút nó đi.
   - Mô phỏng trên dữ liệu thật (`playerSim.ts (script bản cũ)`), nguồn 2×:
     - Đệm cố định 0,3 s: hết đệm 6 lần/70 s.
     - Bản trước (tăng tốc khi dư 0,08 s): vẫn 6 lần hết đệm, cộng thêm 166 lần đổi tốc. Đây chính là chứng "giật + tốc độ không đều".
     - Đệm tự giãn: **1 lần** hết đệm (lúc khởi động), 20 lần đổi tốc. Đệm trung bình 0,75 s.

1. **Rút khoảng lặng** giữa câu, nhưng giữ lại một nhịp nghỉ: 0,25 s ở bậc tốt, xuống 0,12 s ở bậc quá trễ.
2. **Nói nhanh hơn, giữ cao độ** (WSOLA: đoạn 40 ms, chồng mép 8 ms, tìm chỗ khớp trong 15 ms). Chỉ bật khi
   **dư thật**: hơn 0,6 s trên mức đệm, tắt khi dư còn < 0,15 s. Trường hợp này gặp khi dữ liệu tới dồn (OpenAI, mạng nối lại).
   - Để rút phần dư `E` trong `D = 4 s` lời nói, cần tốc độ `r = 1 / (1 − E/D)`. Mỗi giây phát ở tốc `r` rút được
     `1 − 1/r` giây.
   - Trần theo bậc EVS: **1,10× · 1,20× · 1,30× · 1,35×**.
   - Tốc độ đổi tối đa 0,04× mỗi khung để tai không nhận ra bước nhảy.
   - Trước đây dùng `playbackRate`, làm giọng cao lên: 1,12× ≈ +2 nửa cung.
3. **Bỏ phần cũ tại khoảng lặng.** Ngưỡng là Q dư > 3 s ở bậc tốt/chấp nhận, > 2 s ở bậc kém, > 1,2 s ở bậc quá trễ.
   Trình phát cắt ở khung im lặng đầu tiên còn trong hàng chờ. Nếu 1,5 s mà không có khung im lặng thì cắt ở cuối khung
   đang phát, có fade 30 ms. Phụ đề vẫn còn đủ chữ.
4. **Đồng bộ lại phiên model** (server, `sync.resyncLagS`, mặc định 10 s, 0 = tắt).
   - Điều kiện: `L_model` ước lượng vượt ngưỡng liên tục 6 s.
   - Hành động: mở phiên mới rồi đóng ngay phiên cũ, bỏ phần model còn nợ.
   - Giới hạn: tối đa 1 lần/45 s, ưu tiên làm lúc diễn giả vừa ngừng (ép làm sau 15 s nếu không có lúc ngừng).
   - Với Gemini, theo số đo ở mục 3, đây chỉ là lưới an toàn.

### Vì sao giọng dịch KHÔNG nhanh 2× theo video

Model gửi giọng đúng 1 giây âm thanh mỗi giây. Phát nhanh hơn thì hết đệm sau vài giây, và từ đó cứ cách quãng lại im
(giật). Muốn "theo" nguồn nhanh, model chỉ có cách **nén nội dung**: ở 2×, Gemini nói ít hơn khoảng 35%, giọng vẫn ở tốc
độ tự nhiên, trễ 2,6–3,7 s. Đó là cách làm đúng của phiên dịch viên. Video phát 2× vốn vượt khả năng dịch đuổi của cả
người lẫn máy: nên xem 1×–1,25×, còn phụ đề vẫn đủ chữ.

### Vì sao không "luôn đọc nhanh hơn" để thành thời gian thực

3 s là ngưỡng của bậc **tốt**, không phải mức tối đa. Ở 1×, EVS tại tai người nghe ≈ **2,3–2,6 s**:

| Thành phần | Giây | Giảm được không |
|---|---|---|
| Thu âm nguồn (khung 40 ms, trước là 100 ms) + mạng lên | ~0,05 | đã giảm ~30 ms |
| **Model nghe đủ ý rồi mới dịch** (gồm khung 250 ms của Gemini) | **1,9–2,4** | chỉ model/nhà cung cấp quyết định |
| Đệm trình phát (tự giãn theo độ khựng) | 0,33–0,40 | sàn do độ khựng của luồng |
| Loa | ~0,02 | — |

Đọc nhanh hơn chỉ rút được phần **đệm của trình phát**. Model gửi đúng 1 giây giọng mỗi giây, không thể nói trước điều
diễn giả chưa nói. Đọc nhanh hơn mức đó thì hết giọng để phát, rồi im, rồi giật. Mô phỏng trên dữ liệu thật ở 1×
(110 s, Wi-Fi giật thêm 0–150 ms):

| Trình phát | Hết đệm | Im chèn vào | Hàng chờ TB lúc có lời |
|---|---|---|---|
| Bình thường (đệm tự giãn) | 0 | 0 s | 0,38 s |
| Ép đọc 1,15× | 10 lần | 6,9 s | **0,50 s** (trễ hơn!) |
| Ép đọc 1,30× | 13 lần | 12,5 s | **0,61 s** |
| Hạ đệm tối thiểu 0,3 → 0,15 s | 0 | 0 s | 0,33 s (chỉ bớt 0,05 s) |

Ép đọc nhanh làm trễ **tăng**: mỗi lần hết đệm, bộ đệm tự giãn để chống giật. Nói nhanh chỉ có ích khi giọng tới dồn
(OpenAI, mạng nối lại), và trình phát đã tự làm việc đó.

### Nói CHẬM khi hàng chờ sắp cạn

Ngược với nói nhanh: model khựng hoặc Wi-Fi chậm làm hàng chờ tụt. Trước đây trình phát phát hết rồi im (giật). Nay khi
hàng chờ < 50% mức đệm, trình phát nói chậm **0,9×** (WSOLA, giữ cao độ) cho phần còn lại kéo dài tới lúc giọng mới tới,
và về 1× khi hàng chờ > 90% mức đệm. WebRTC NetEQ cũng làm như vậy.

Mô phỏng trên 5 file dữ liệu thật (playerSweep.ts (bản cũ)), tổng số lần giật / giây im chèn vào:

| Wi-Fi giật thêm | Không nói chậm | **Chậm 0,9× dưới 50%** | Chậm 0,85× dưới 90% |
|---|---|---|---|
| 0 ms | 2 lần / 1,9 s | **1 / 0,9 s** | 1 / 0,9 s |
| 0–150 ms | 2 / 1,7 s | **1 / 0,9 s** | 1 / 0,9 s |
| 0–300 ms | 2 / 1,7 s | **0 / 0 s** | 0 / 0 s |
| Hàng chờ TB lúc có lời | 0,53–0,55 s | **0,52–0,56 s** | 0,60–0,74 s |

Chọn 0,9× dưới 50%: bớt giật như cấu hình mạnh hơn mà hàng chờ (độ trễ) gần như không đổi. Thời gian nói chậm chiếm
~3–9% thời gian lời nói.

**Đã thử, không áp dụng** (đo thật, 2026-11-13):

- **Báo model "hết lời" ngay khi diễn giả ngừng 0,4 s** (`audioStreamEnd`, `--flush-pause 400`): mốc p50 2,04 → 1,90 s,
  max 2,38 → 2,28 s. Chênh ~0,1 s, nằm trong dao động giữa hai lần chạy. Chữ dịch 1072 → 1038 (model cắt câu sớm).
  Không đáng đổi. Với OpenAI càng không: `endAudio` chèn 600 ms im.
- **Hạ đệm tối thiểu 0,3 → 0,2 s**: bớt 0,02–0,05 s hàng chờ ở 1×, nhưng với Wi-Fi giật 0–300 ms thì có file bị 1 lần
  hết đệm (0,8 s im) mà 0,3 s thì không. Giữ 0,3 s.

## 5. Đo từng chặng và từng gói

Một ý của diễn giả đi qua 7 chặng; EVS tại tai = tổng:

| # | Chặng | Đo thế nào | Ngân sách |
|---|---|---|---|
| ① | capture: trình duyệt nguồn gom khung | ước tính = khung/2 (+ baseLatency vào) | 0,06 s |
| ② | uplink: máy nguồn → server | **đo 4 lần/s** (đồng hồ đồng bộ, xem dưới) | 0,15 s |
| ③ | model: server → nhà cung cấp → giọng về server | lagTracker: liên tục + mốc cuối câu + **trễ đầu câu** | 2,5 s |
| ④ | hub: server gộp gói khi ≥ 500 người nghe | biết chính xác (0 / 80 / 120 ms) | 0,06 s |
| ⑤ | downlink: server → điện thoại | RTT/2, điện thoại ping mỗi 2 s | 0,15 s |
| ⑥ | buffer: hàng chờ trình phát | điện thoại đo, trung bình theo thời gian có lời | 0,5 s |
| ⑦ | speaker: loa | AudioContext.baseLatency + outputLatency | 0,06 s |

Tổng ngân sách ≈ 3,4 s, nhưng phần lớn chặng thường dùng rất ít (mạng LAN vài chục ms), nên EVS thực ~2,5 s.

**Đồng bộ đồng hồ (kiểu NTP)** ([clockSync.ts](../src/shared/clockSync.ts)). Máy khách gửi `{type:'ping', c}`, server
trả `{type:'pong', c, s}`, máy khách nhận lúc c1: RTT = c1 − c, offset = s − (c + c1)/2. Lấy offset của mẫu có RTT nhỏ
nhất trong 30 mẫu gần nhất, sai số ≤ RTT/2. Máy nguồn gửi kèm `ct` (lúc gửi khung, đã đổi sang giờ server) trong tin
`source.state` 4 lần/s, nên server tính được **mạng lên = lúc nhận − ct**.

**Vì sao không lấy "giờ gửi gói − giờ nhận gói" làm độ trễ dịch:** gói giọng trả về không phải bản dịch của gói vừa gửi.
Model gom nhiều gói thành một ý rồi mới nói, câu dịch dài/ngắn khác câu gốc. Độ trễ dịch phải đo theo nội dung (khớp
đường tiến độ, mốc ngừng/mở lời). Bảng từng gói vẫn được ghi để xem nhịp gửi/nhận, khoảng hở, lúc nhà cung cấp khựng.

**Trễ đầu câu (onset)**: diễn giả mở lời sau khoảng ngừng ≥ 0,45 s khi giọng dịch đang im, tới lúc giọng dịch mở lời.
Bổ sung cho mốc cuối câu (drain): drain cho biết model nói *xong* trễ bao lâu, onset cho biết model *chờ* bao lâu mới nói.
Trên dữ liệu thật 1×: onset p50 2,2–2,7 s, drain p50 1,8–2,0 s.

**Khựng (stall)**: với luồng gửi liên tục (Gemini gửi cả khung im), gói kế tới sau ≥ 600 ms khi đang có lời.

## 6. Thống kê đã lưu và xuất

- `data/latency/latency-YYYY-MM.jsonl`: một dòng mỗi phiên VOICE. Mỗi ngôn ngữ có:
  - `model_lag_s`: p50/p90/p95/max, tỉ lệ thời gian ≤ 3 s / ≤ 5 s / > 8 s.
  - `drain_lag_s`, `ratio_k`, `resyncs`.
  - `listener.evs_s`: EVS tại tai người nghe, gộp từ mọi điện thoại gửi về mỗi 10 s.
  - `saved_by_speed_s`, `trimmed_silence_s`, `skipped_s`, `skips`, `underruns`.
  - Bản 2 thêm: `onset_lag_s`, `rx` (gói, giây giọng, nhịp gói p50/p99, số lần khựng), `hub`, `listener` (thiết bị,
    hàng chờ, độ lệch nhịp, mạng xuống, loa, giây nói chậm), `source` (mạng lên, RTT), **`verdict`, `stages`, `findings`**.
- `data/latency/sessions/YYYY-MM-DD_<id>.json`: chi tiết gồm histogram (biên ô: `edges_s`), mọi mốc cuối câu (kèm ước
  lượng ngay trước mốc để đánh giá sai số), trễ đầu câu, sự kiện (khựng, đồng bộ lại, xoay phiên, nối lại, đổi nhà cung
  cấp), báo cáo 10 s của từng điện thoại, mẫu mạng lên, dòng thời gian mỗi giây (11 cột, xem bảng `timeline` khi xuất).
  File được ghi lại mỗi 2 phút.
- `data/latency/packets/YYYY-MM-DD_<id>.tsv`: **từng gói**, ghi dần: `src` (gói nguồn tới server), `up` (một lần đo
  mạng lên), `rx` (gói giọng dịch tới; `value_ms` = trễ model lúc đó). Khoảng 4 MB mỗi giờ mỗi ngôn ngữ.
- Phân vị trễ model lấy **chính xác** từ mẫu mỗi giây (không còn làm tròn lên biên ô histogram 0,5 s); EVS của người
  nghe vẫn là histogram (điện thoại chỉ gửi histogram) nhưng nội suy trong ô.

**Xuất một file cho người/AI đọc:** Admin → Thống kê & nhật ký → **Độ trễ & xuất dữ liệu**. Chọn phiên, chọn
Markdown / TSV / CSV, tùy chọn kèm từng gói, bấm **Xuất**. File có phần "cách đọc", tiêu chí, **từ điển cột** của mọi bảng,
rồi các bảng dạng dài (mỗi dòng có `session_id`, `lane`): `sessions`, `lanes`, `stages`, `diagnosis`, `drains`,
`onsets`, `events`, `listeners`, `timeline`, `packets`. TSV/CSV: mỗi bảng mở đầu bằng dòng `## table: <tên>`.
API: `GET /api/latency/sessions?n=50`, `GET /api/latency/export?ids=a,b&format=md|tsv|csv&packets=0|1`.
- `GET /api/latency?n=20`: phiên đang chạy, số đo trực tiếp và các phiên gần đây. Admin xem ở Dịch → Đồng bộ → ③.
- Phiên thử đồng bộ (đoạn mẫu) và khung "Nghe trong Admin" không được tính vào thống kê.

## 7. Đo lại

```
```

`--gap 6` tạo khoảng nghỉ 6 s giữa các lần lặp để có nhiều mốc chính xác. `lagReplay` in sai số của bộ ước lượng so với
từng mốc. Dùng nó để chỉnh `DEFAULT_LAG_TUNING` mà không tốn tiền API.
