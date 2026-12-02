// Hợp đồng sự kiện dùng chung server ↔ web (đặc tả mục C4, C5).
// Mọi event JSON đều mang các trường tối thiểu trong EventEnvelope.

export const PROTOCOL_VERSION = 1 as const;

/** Mã ngôn ngữ BCP-47 (xem src/shared/languages.ts). */
export type Lang = string;
/**
 * VOICE   = Gemini Live Translate: tự nhận ngôn ngữ nguồn, trả chữ dịch + giọng dịch (chế độ chính).
 * CAPTION = Phụ đề nhanh: cùng Live Translate nhưng chỉ dùng chữ dịch (bỏ giọng, không giữ phụ đề chờ giọng).
 *           Đo 2026-11-08: chữ đầu tiên 3,4 s sau khi bắt đầu nói, xong câu ~1 s sau khi dứt. Chi phí = VOICE.
 * TEXT   = Tiết kiệm: Gemini Transcribe Live (chép lời) + model dịch văn bản. Chỉ có chữ, rẻ hơn, có glossary.
 * MOCK   = phụ đề mẫu, không gọi Google.
 */
export type Mode = 'TEXT' | 'VOICE' | 'CAPTION' | 'MOCK';

/** Hai chế độ dùng Gemini Live Translate (dịch thẳng giọng nói → bản dịch, chạy song song với lời nói). */
export const isLiveTranslate = (m: Mode | null | undefined): m is 'VOICE' | 'CAPTION' => m === 'VOICE' || m === 'CAPTION';

export interface TranslationSettings {
  mode: Mode;
  /** 1..MAX_TARGETS ngôn ngữ đích; phần tử đầu là ngôn ngữ chính (overlay mặc định). */
  targets: Lang[];
  /** Ngôn ngữ nguồn: 'auto' để model tự nhận. */
  sourceLang: 'auto' | Lang;
  /** Không gửi khoảng lặng dài lên Google (Google tính phí cả im lặng). */
  silenceGate: boolean;
  /** Trần chi phí ước tính mỗi phiên (USD). 0 = không giới hạn. Tới 80 % cảnh báo, tới 100 % tự dừng. */
  budgetUsd: number;
}

export type RoomState =
  | 'IDLE'
  | 'PREPARING'
  | 'READY'
  | 'RUNNING'
  | 'PAUSED'
  | 'STOPPING'
  | 'STOPPED'
  | 'SOURCE_LOST'
  | 'GOOGLE_DISCONNECTED'
  | 'DEGRADED'
  | 'FATAL';

export interface EventEnvelope {
  protocol_version: typeof PROTOCOL_VERSION;
  room_id: string;
  session_id: string | null;
  event_type: string;
  sequence: number;
  timestamp_monotonic: number;
  source_epoch: number;
}

export interface CaptionEvent extends EventEnvelope {
  event_type: 'translation.partial' | 'translation.final';
  utterance_id: string;
  revision: number;
  is_final: boolean;
  source_lang: Lang;
  target_lang: Lang;
  /** Chỉ gửi tới kênh operator; kênh viewer bị lọc bỏ. */
  source_text?: string;
  translated_text: string;
  display_hold_ms: number;
  correction_status: 'none' | 'corrected';
}

export interface CaptionClearEvent extends EventEnvelope {
  event_type: 'caption.clear';
}

export interface CaptionStyleEvent extends EventEnvelope {
  event_type: 'caption.style';
  style: OverlayStyle;
  /** Mã QR cho khán giả hiện ở góc Overlay (Admin → Khán giả & QR); null = không hiện. */
  qr?: OverlayQr | null;
}

export type QrCorner = 'tl' | 'tr' | 'bl' | 'br';
export interface OverlayQr {
  /** SVG của mã QR (server tạo sẵn, Overlay chỉ việc vẽ). */
  svg: string;
  url: string;
  label: string;
  position: QrCorner;
  /** Cạnh mã QR theo % chiều cao khung 1080. */
  sizePct: number;
}

/** Codec giọng dịch gửi tới điện thoại khán giả: ulaw16 128 kbit/s · adpcm16 64 kbit/s (hội trường đông). */
export type AudienceCodec = 'ulaw16' | 'adpcm16';

/** Độ đệm giọng dịch ở trình phát: low 0,3 s · balanced 0,5 s · stable 0,8 s. */
export type VoiceBuffer = 'low' | 'balanced' | 'stable';

export interface SessionStatusEvent extends EventEnvelope {
  event_type: 'session.status';
  state: RoomState;
  mode: Mode;
  targets: Lang[];
  sourceLang: 'auto' | Lang;
  /** Nhà cung cấp đang chạy (google | soniox | openai). */
  provider?: string;
  message?: string;
  /** Độ đệm giọng Admin chọn — mặc định cho trang Nghe (người nghe vẫn tự đổi được). */
  voice_buffer?: VoiceBuffer;
  audience_codec?: AudienceCodec;
}

export interface AsrPartialEvent extends EventEnvelope {
  event_type: 'asr.partial' | 'asr.final';
  text: string;
  language?: string;
}

export interface UsageEvent extends EventEnvelope {
  event_type: 'usage.update';
  usage: UsageSnapshot;
}

export interface UsageSnapshot {
  /** Giây audio đã gửi lên Google (mỗi phiên Live tính riêng). */
  audio_seconds_sent: number;
  /** Giây im lặng KHÔNG gửi nhờ bộ lọc khoảng lặng. */
  audio_seconds_skipped: number;
  /** Token Live (VOICE) do Google báo, cộng mọi ngôn ngữ đích. */
  live_input_tokens: number;
  live_output_tokens: number;
  translate_requests: number;
  translate_input_tokens: number;
  translate_output_tokens: number;
  /** Câu diễn giả nói đúng ngôn ngữ đích → hiện nguyên văn, không gọi dịch. */
  passthrough_segments: number;
  /** Ước tính USD theo bảng giá (paid tier). */
  estimated_usd: number;
  /** Nhãn rõ: số nào là ước tính, số nào Google trả về. */
  note: string;
}

export interface SourceStateEvent extends EventEnvelope {
  event_type: 'source.state';
  rms: number;
  clipping: boolean;
  track_state: 'live' | 'ended' | 'muted' | 'none';
}

export interface LogEvent extends EventEnvelope {
  event_type: 'log';
  level: 'info' | 'warn' | 'error' | 'rate';
  message: string;
}

export type ViewerEvent = CaptionEvent | CaptionClearEvent | CaptionStyleEvent | SessionStatusEvent;
/** Server phát hiện câu lặp lại (âm thanh Admin phát ra bị thu lại → dịch lại). */
export interface EchoEvent extends EventEnvelope {
  event_type: 'echo.detected';
  count: number;
  /** 'voice': lời nguồn trùng câu DỊCH (giọng dịch lọt vào nguồn — vọng thật). 'source': lời nguồn lặp lời nguồn. */
  kind: 'voice' | 'source';
  text: string;
}

/** Đã lưu bản ghi phiên (thư mục trên máy). */
export interface RecordingSavedEvent extends EventEnvelope {
  event_type: 'recording.saved';
  dir: string;
}

/** Phím tắt cần trang Admin xử lý (ví dụ bắt đầu dịch: cần trình duyệt mở nguồn âm thanh). */
export interface HotkeyEvent extends EventEnvelope {
  event_type: 'hotkey';
  action: string;
}

/** Phiên vừa mở xong với một nhà cung cấp (lúc bắt đầu hoặc sau khi tự chuyển dự phòng). */
export interface ProviderActiveEvent extends EventEnvelope {
  event_type: 'provider.active';
  /** Đang chạy dự phòng (null = đúng nhà cung cấp ưu tiên). */
  fallback?: import('./providers.ts').ProviderFallbackInfo | null;
  provider: string;
  /** Nhà cung cấp dự phòng còn lại, theo thứ tự. */
  fallbacks: string[];
}

/** Độ trễ dịch đuổi (EVS) của model theo từng ngôn ngữ đích — mỗi giây (src-tauri/src/server/audio/lag_tracker.rs). */
export interface VoiceLagEvent extends EventEnvelope {
  event_type: 'voice.lag';
  lanes: Record<string, { lag_s: number; kind: 'drain' | 'est' | 'idle'; k: number; drains: number }>;
}

export type OperatorEvent = ViewerEvent | AsrPartialEvent | UsageEvent | SourceStateEvent | LogEvent | EchoEvent | RecordingSavedEvent | HotkeyEvent | ProviderActiveEvent | VoiceLagEvent;

// ---------------- Overlay style (đặc tả G3, G4) ----------------

/** Bốn cạnh, đơn vị px trên khung tham chiếu 1920×1080 (renderer tự co giãn theo kích thước thật). */
export interface Sides {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Khung tham chiếu: mọi số đo px trong OverlayStyle tính trên khung này. */
export const STAGE_WIDTH = 1920;
export const STAGE_HEIGHT = 1080;

export interface OverlayStyle {
  version: 2;
  presetId: string;
  // --- Chữ ---
  fontFamily: string;
  fontSizePx: number;
  fontWeight: 400 | 500 | 600 | 700 | 800;
  italic: boolean;
  textColor: string;
  lineHeight: number;
  letterSpacingPx: number;
  wordSpacingPx: number;
  maxLines: 1 | 2 | 3 | 4;
  textAlign: 'left' | 'center' | 'right';
  /** Viền chữ (0 = tắt). */
  outlineWidthPx: number;
  outlineColor: string;
  textShadow: boolean;
  // --- Chữ mới & cách chạy chữ (v0.3.1) ---
  /** Tô màu phần chữ vừa được thêm vào câu đang dịch để mắt dễ bám theo. */
  highlightNew: boolean;
  highlightColor: string;
  /** Sau bao lâu phần chữ mới trở về màu thường (ms). */
  highlightMs: number;
  /** Độ rõ của câu trước (khi chạy liên tục): 1 = như chữ thường. */
  olderOpacity: number;
  /**
   * continuous: giữ câu trước phía trên (mờ hơn), chữ mới nối tiếp và cuộn lên — hộp không bị trống/nhảy giữa hai câu.
   * sentence: mỗi câu mới xóa câu cũ (kiểu cũ).
   */
  captionFlow: 'continuous' | 'sentence';
  /** Dòng mới trượt lên mượt thay vì nhảy. */
  smoothScroll: boolean;
  // --- Hộp phụ đề ---
  backgroundColor: string;
  backgroundOpacity: number;
  borderRadiusPx: number;
  /** Khoảng đệm trong hộp, giữa nền và chữ. */
  padding: Sides;
  /**
   * Khoảng cách từ mép màn hình tới hộp. Trái/phải quyết định chiều rộng hộp;
   * trên/dưới giới hạn vùng hộp được đặt, hộp bám theo vAlign trong vùng đó.
   */
  margin: Sides;
  vAlign: 'top' | 'middle' | 'bottom';
  /** Nền trang overlay: transparent cho OBS, chroma cho máy chiếu không có alpha. */
  pageBackground: 'transparent' | 'black' | 'chroma-green';
}

/** Lệnh từ trang Admin gửi lên server qua /ws/admin. */
export type AdminCommand =
  | { type: 'start'; settings: TranslationSettings }
  | { type: 'stop' }
  | { type: 'mute'; muted: boolean }
  | { type: 'set-translation'; settings: TranslationSettings }
  | { type: 'set-style'; style: OverlayStyle }
  | { type: 'clear-caption' }
  | { type: 'mock-caption'; text: string };
