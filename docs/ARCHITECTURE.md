# Kiến trúc

Tài liệu cho lập trình viên. Mô tả code **hiện có** (v0.1.0), đối chiếu với 16 module của đặc tả mục C3.

## Luồng dữ liệu

Ba chế độ, chọn ở tab Dịch (`TranslationSettings` trong `src/shared/events.ts`, lưu ở `data/settings.json`):

```
VOICE (chính)
  PCM 16 kHz → SilenceGate → mỗi ngôn ngữ đích một GeminiLiveStream (VOICE_MODEL, translationConfig)
     ├─ inputTranscription (chỉ phiên đầu) → lời nguồn cho operator + Segmenter nguồn
     │     └─ câu đúng ngôn ngữ đích → phụ đề nguyên văn (passthrough)
     ├─ outputTranscription → Segmenter riêng → translation.partial / translation.final
     └─ audio PCM 24 kHz → CaptionHub.publishAudio(lang) → WS /ws/audio/main/{lang} → /listen
TIẾT KIỆM (TEXT)
  PCM → SilenceGate → GeminiLiveStream (ASR_MODEL, chỉ chép lời) → Segmenter
     → mỗi ngôn ngữ đích: passthrough hoặc GeminiTranslator (TEXT_MODEL) → phụ đề
MOCK: câu mẫu cho từng ngôn ngữ đích.
```

Ngôn ngữ đích trùng "Ngôn ngữ diễn giả" (khi đã khai báo) không được mở phiên VOICE. Chi tiết chi phí: [TOKEN_OPTIMIZATION.md](TOKEN_OPTIMIZATION.md).

### Đường thu và phát (chung)

```
Trình duyệt Admin (127.0.0.1)
  getUserMedia / getDisplayMedia
  → AudioWorklet pcm-worklet.js (đổi về PCM16 mono 16 kHz, khung 100 ms, đo RMS/clipping)
  → WS /ws/source/main  (nhị phân: PCM; JSON: source.state)
Server Node 127.0.0.1:8787
  → Room.onAudio → AsrSession (Gemini Transcribe Live, xoay phiên ở 540 s hoặc khi nhận goAway)
  → Segmenter (gom partial thành câu ổn định)
  → Translator (Gemini text, có glossary và ngữ cảnh câu trước)
  → CaptionHub
       ├─ WS /ws/admin           operator: đủ trường, có source_text, usage, log
       └─ WS /ws/caption/main    overlay/watch: chỉ bản dịch, cần viewer token
Overlay (OBS Browser Source) / Watch
```

Chế độ MOCK bỏ qua Google: Room phát câu mẫu thẳng vào CaptionHub.

## Nhà cung cấp (Google, Soniox, OpenAI) và tự chuyển dự phòng

Chế độ quyết định **hình dạng** đường xử lý, nhà cung cấp quyết định **ai nghe**:

| Chế độ | Google AI Studio | Soniox | OpenAI | Thuật ngữ |
|---|---|---|---|---|
| VOICE (giọng + chữ) | Live Translate | — (không có giọng) | gpt-realtime-translate | không |
| CAPTION (Phụ đề nhanh) | Live Translate, bỏ giọng | RT translation one_way, mỗi đích một stream | gpt-realtime-translate, bỏ giọng | Soniox: `context` một lần/phiên, ~10 000 ký tự; Google/OpenAI: không |
| TEXT (Thuật ngữ) | Transcribe Live → model chữ | STT → model chữ | — (chưa có chép lời) | đầy đủ, lọc theo câu |

Bước dịch chữ của TEXT: `QuotaRouter` chọn ô (key × model) — model Google (miễn phí xoay vòng) trước, model OpenAI `gpt-6-luna` (trả phí) sau; cùng câu lệnh + bảng dịch ép lọc theo câu (`gemini/translate.ts`, `openai/chat.ts`).
- `src-tauri/src/server/openai/realtime.rs`: `OpenAIRealtimeTranslateStream` (giao diện `SpeechStream`): WebSocket `/v1/realtime/translations`, `session.update` (ngôn ngữ đích, chép lời nguồn bằng gpt-realtime-whisper), audio 16→24 kHz base64; `input_transcript` → `final`, `output_transcript` → `output`, `output_audio` → `audio`. Xoay key, nối lại, mở phiên mới mỗi 55 phút.

- `src/shared/providers.ts`: `ProviderId`, `CAPABILITIES`, `ProviderSettings` (`subtitleChain`, `voiceChain`, `autoFailover`, `soniox.model`), `providerOrder()`.
- `src-tauri/src/server/soniox/stream.rs`: `SonioxStream` — cùng giao diện `SpeechStream` với `GeminiLiveStream` (sự kiện `partial/final/output/outputPartial/endpoint/status/rotated`). WebSocket `ws` với header `Authorization: Bearer`, cấu hình JSON, audio nhị phân, `keepalive` khi không có audio 8 s, `finalize` khi bộ lọc khoảng lặng ngừng gửi, xoay key qua `KeyPool` riêng, giữ 5 s audio khi nối lại, mở stream mới trước giới hạn 300 phút.
- `src-tauri/src/server/soniox/context.rs`: glossary → `context` (ngân sách ký tự, ưu tiên `translation_terms` đúng ngôn ngữ đích).
- `Room`: `startEngine(order)` thử lần lượt; luồng báo `failed` → `switchProvider()` (đóng luồng cũ, mở nhà cung cấp kế tiếp, giữ phiên). Chi phí theo thời gian (Soniox) / theo audio (Gemini Transcribe) chốt mỗi lần đổi nhà cung cấp.
- Key: `SecretStore` lưu `provider` cho từng key (key cũ = google); `AppContext.pools` một `KeyPool` mỗi nhà cung cấp. API: `/api/keys?provider=`, `/api/providers` (GET/PUT), `POST /api/rooms/main/provider` (chuyển tay).

## Module ↔ file

| ID | Module | File | Tình trạng |
|---|---|---|---|
| M01 | Source Selector | `web/src/admin/tabs/tabs.tsx` (SourceControls), `web/src/audio/capture.ts` | micro + tab; chưa có hướng dẫn chọn loopback trong giao diện |
| M02 | Browser Audio Capture | `web/src/audio/capture.ts` | có; báo track ended, chặn tab không có âm thanh |
| M03 | Resample/Transport | `web/public/pcm-worklet.js`, `src-tauri/src/server/audio/` | có; chưa đánh `seq`/timestamp từng khung |
| M04 | Key Vault/Auth | `src-tauri/src/server/key_pool.rs`, `src-tauri/src/server/security.rs`, `src-tauri/src/server/config.rs` | key đọc từ `.env`; chưa có nhập key trong giao diện (đặc tả I1) |
| M05 | Room/Session | `src-tauri/src/server/room.rs` | có; một phòng `main`, một publisher |
| M06 | Gemini ASR | `src-tauri/src/server/gemini/live.rs` | đã code, CHƯA KIỂM CHỨNG với key thật |
| M07 | Segmenter | `src-tauri/src/server/pipeline/segmenter.rs` | có, có unit test |
| M08 | Language Policy | `src/shared/languages.ts`, `store.ts` (`TranslationSchema`), `room.ts` | ngôn ngữ nguồn tự nhận (Live) hoặc khai báo; 1–4 ngôn ngữ đích; passthrough khi trùng |
| M09 | Glossary | `PUT/GET /api/glossary`, ô sửa ở tab Dịch; dùng trong `translate.ts` và `customVocabulary` của ASR | chưa có nhập/xuất CSV |
| M10 | Gemini Text | `src-tauri/src/server/gemini/translate.rs` | đã code, CHƯA KIỂM CHỨNG |
| M11 | Caption Hub | `src-tauri/src/server/caption_hub.rs` | có; lọc `source_text` khỏi kênh viewer |
| M12 | Gemini Voice | `src-tauri/src/server/gemini/live.rs` (`GeminiLiveStream` + `buildVoiceConnectConfig`), `room.ts` (`startVoice`) | có; đã chạy thật vi/en |
| M13 | PCM Fanout | `captionHub.ts` (`addListener(lang, sink, codec)`/`publishAudio`, mã hóa một lần mỗi codec, bỏ khung khi client chậm), `src-tauri/src/server/audio/codec.rs` (`pcm24`, `ulaw16`, `adpcm16`), `index.ts` (`/ws/audio/:room/:lang?codec=`, `MAX_LISTENERS`) | có |
| M14 | Overlay Renderer/Studio | `web/src/components/CaptionView.tsx` (renderer), `web/src/admin/studio/` (kéo thả, sơ đồ lề/đệm), `web/src/admin/tabs/StudioTab.tsx`, `src/shared/presets.ts` | một renderer dùng chung; chưa có PiP |
| M15 | Audience Player | `web/src/pages/Watch.tsx` (chữ, chọn ngôn ngữ), `web/src/pages/Listen.tsx` (giọng dịch, WebAudio, tự bắt kịp khi trễ > 2,5 s) | chưa thử trên điện thoại thật |
| M16 | Metrics/Diagnostics | `src-tauri/src/server/logger.rs` (màu, `RATE`, `printBox`, file log), `src-tauri/src/server/usage_ledger.rs` (sổ JSONL, báo cáo, CSV), `web/src/admin/tabs/UsageTab.tsx` | log che key, bảng key, sổ chi phí, tab Thống kê; chưa có installer |
| — | Giao diện song ngữ | `web/src/i18n.tsx` (`L(vi, en)`, `useUiLang`, `LangSwitch`, `serverError`), `src-tauri/src/server/errors.rs` (`UserError` có `code`) | VI/EN cho mọi trang; nhật ký server tiếng Việt |
| — | Chọn ngôn ngữ | `web/src/components/LanguageSelect.tsx` (combobox ARIA, tìm không dấu, cờ `flag-icons`), `src/shared/languages.ts` (`LANGUAGE_FLAG`) | có |
| — | Nghe trong Admin | `web/src/audio/pcmPlayer.ts` (`PcmPlayer`, `connectVoice`), `useAdminController.ts` (ducking), `capture.ts` (`setMonitorVolume`) | có |

Hợp đồng sự kiện (C5) và trạng thái phòng (C4): `src/shared/events.ts`.

## Giao diện Admin

```
web/src/admin/
  AdminShell.tsx          thanh trên cùng + sidebar + định tuyến tab theo #/tab
  useAdminController.ts   toàn bộ trạng thái và hành động (socket, thu âm, phiên, style, liên kết)
  controls.tsx            ô số kéo được, thanh trượt, chọn màu, nhóm nút, công tắc, panel
  icons.tsx               icon SVG vẽ tay
  tabs/tabs.tsx           Tổng quan, Nguồn, Dịch, Liên kết, Chẩn đoán
  tabs/StudioTab.tsx      Overlay Studio
  studio/StageEditor.tsx  khung xem trước kéo thả
  studio/BoxModelEditor.tsx  sơ đồ lề/đệm 4 cạnh
```

Trạng thái nằm ở `useAdminController`, nằm trên các tab, nên chuyển tab không dừng việc thu âm (đặc tả O6).

## Style overlay (v2)

`OverlayStyle` trong `src/shared/events.ts`. Mọi số đo px tính trên khung 1920×1080; `CaptionStage` đo kích thước thật và truyền `scale` cho `CaptionBlock`. Hộp phụ đề nằm trong vùng = khung trừ `margin` 4 cạnh, rộng hết vùng và bám theo `vAlign`. `migrateStyle()` chuyển dạng v1 cũ (`paddingPx`, `bottomOffsetPct`, `widthPct`); server kiểm tra lại bằng zod (`sanitizeStyle` trong `src-tauri/src/server/http.rs`).

## Gemini Live

Live API chỉ có ở `v1beta`; `@google/genai` 3.x mặc định `v1` (→ HTTP 404). Mọi `GoogleGenAI` dùng cho Live phải truyền `httpOptions.apiVersion = LIVE_API_VERSION`.

## Phân quyền (đặc tả C6, I2)

| Cổng | Lắng nghe | Phục vụ | Kiểm tra |
|---|---|---|---|
| Operator 8787 | chỉ `127.0.0.1` (config từ chối địa chỉ khác) | mọi trang, `/api/*`, `/ws/admin`, `/ws/source/*`, `/ws/caption/*` | Host phải là loopback **đúng cổng 8787** (chống DNS rebinding); Origin của `/api` và `/ws` phải là loopback cổng 8787 hoặc 5173 |
| LAN 8788 | `0.0.0.0`, **mặc định tắt** | chỉ `GET` trang overlay/watch và `/ws/caption/*` | chặn `/api`, `/admin`, mọi WS khác |

`/ws/caption/*` cần viewer token (so sánh hằng thời gian). Token lưu ở `data/settings.json`, đổi được bằng `POST /api/viewer-token/rotate`.

Khi phát triển (`npm run dev`), Vite ở cổng 5173 chuyển `/api` và `/ws` về 8787 với `changeOrigin: true` để Host thành `127.0.0.1:8787`. Bỏ tùy chọn này thì server trả 403 cho mọi WebSocket (xem [TROUBLESHOOTING.md](TROUBLESHOOTING.md)).

## Lưu trữ

- `.env`: API key và cấu hình. Không commit.
- `data/settings.json`: viewer token, style overlay, cấu hình dịch, glossary, mẫu overlay tự lưu (`customPresets`). Không chứa key.
- `data/usage/usage-YYYY-MM.jsonl`: sổ chi phí (dòng phút + dòng phiên). Chỉ số liệu, không có nội dung lời nói.
- `data/logs/openliva-YYYY-MM-DD.log`: nhật ký thuần chữ, đã che key.
- Không ghi audio hay transcript xuống đĩa (đặc tả I4).

## Xoay vòng API key

`KeyPool` (`src-tauri/src/server/key_pool.rs`): dùng key 1 trước; key lỗi thì sang key kế tiếp, hết danh sách thì quay lại key 1. Mỗi yêu cầu tối đa `KEY_ROTATION_MAX_ROUNDS` vòng. Key lỗi bị "nghỉ" `KEY_COOLDOWN_SECONDS` giây. Log và API chỉ hiện nhãn `key#N`.
