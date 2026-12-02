// Giá tham khảo để ƯỚC TÍNH chi phí trên giao diện. Nguồn: trang pricing Gemini API (paid tier), đọc ngày 2026-11-07.
// Giá thật do Google quyết định; luôn đối soát với hóa đơn Google Cloud. Free tier: không tính phí.

export const PRICING_SOURCE_DATE = '2026-11-07';

/** USD cho 1 triệu token. */
export const PRICE_PER_M = {
  liveTranslate: { inAudio: 3.5, outAudio: 21 },
  transcribeLive: { inAudio: 3.5, outText: 21 },
  textModel: { input: 0.3, output: 2.5 },
  /** OpenAI gpt-6-luna (developers.openai.com, đọc 2026-11-08). Model OpenAI khác: ước theo giá này. */
  openaiText: { input: 0.1, output: 0.5 },
} as const;

/** Đo thực tế 2026-11-07: Live API tính 25 token cho mỗi giây audio, kể cả im lặng. */
export const AUDIO_TOKENS_PER_SECOND = 25;

/** Ước tính USD/phút (paid tier) theo bảng giá. */
export const PRICE_PER_MINUTE = {
  /** Mỗi ngôn ngữ đích: audio vào + audio ra. */
  voicePerTarget: 0.0053 + 0.0315,
  /** Transcribe Live: audio vào + chữ ra (dùng chung cho mọi ngôn ngữ đích). */
  transcribe: 0.005 + 0.004,
  /** Dịch văn bản, mỗi ngôn ngữ đích: ~12 câu/phút × (170 token vào + 40 ra). */
  textPerTarget: 12 * ((170 * 0.3 + 40 * 2.5) / 1e6),
} as const;

/**
 * Soniox (soniox.com/pricing, đọc 2026-11-08): tính theo THỜI LƯỢNG STREAM (cả lúc im lặng, kể cả keepalive).
 * Chỉ chép lời ~$0,12/giờ; có dịch ~$0,18/giờ (bảng so sánh của Soniox, 06/2026). Mỗi ngôn ngữ đích một stream.
 */
export const PRICE_PER_HOUR = {
  sonioxTranscribe: 0.12,
  sonioxTranslate: 0.18,
} as const;
export const SONIOX_PRICING_DATE = '2026-11-08';

/**
 * OpenAI (developers.openai.com/api/docs/models, đọc 2026-11-09): tính theo THỜI LƯỢNG AUDIO GỬI LÊN, mỗi ngôn ngữ đích
 * một phiên. gpt-realtime-translate (giọng + chữ dịch) $0,034/phút; gpt-live-transcribe (chỉ chép lời) $0,017/phút.
 * Bộ lọc khoảng lặng giảm được tiền (không gửi audio lúc im).
 */
export const OPENAI_PER_MINUTE = {
  realtimeTranslate: 0.034,
  liveTranscribe: 0.017,
} as const;
export const OPENAI_PRICING_DATE = '2026-11-09';

export function estimateUsdPerHour(mode: 'VOICE' | 'CAPTION' | 'TEXT' | 'MOCK', targets: number, speechRatio = 1, provider: 'google' | 'soniox' | 'openai' = 'google'): number {
  if (mode === 'MOCK') return 0;
  if (provider === 'openai' && (mode === 'VOICE' || mode === 'CAPTION')) {
    // Phụ đề nhanh vẫn trả giọng (bỏ đi ở máy mình) → cùng giá.
    return OPENAI_PER_MINUTE.realtimeTranslate * targets * 60 * speechRatio;
  }
  if (provider === 'soniox') {
    // Soniox tính cả thời gian im lặng → bộ lọc khoảng lặng không giảm tiền stream (chỉ giảm số câu phải dịch chữ).
    if (mode === 'CAPTION') return PRICE_PER_HOUR.sonioxTranslate * targets;
    if (mode === 'TEXT') return PRICE_PER_HOUR.sonioxTranscribe + PRICE_PER_MINUTE.textPerTarget * targets * 60 * speechRatio;
  }
  const perMin =
    // Phụ đề nhanh tính như VOICE: Google vẫn tạo giọng (đo 2026-11-08), chỉ là máy mình bỏ đi.
    mode === 'VOICE' || mode === 'CAPTION'
      ? PRICE_PER_MINUTE.voicePerTarget * targets
      : PRICE_PER_MINUTE.transcribe + PRICE_PER_MINUTE.textPerTarget * targets;
  return perMin * 60 * speechRatio;
}

/** Dịch chữ bằng OpenAI gpt-6-luna, mỗi ngôn ngữ đích: ~12 câu/phút × (170 token vào + 40 ra). */
export const OPENAI_TEXT_PER_TARGET_MIN = 12 * ((170 * PRICE_PER_M.openaiText.input + 40 * PRICE_PER_M.openaiText.output) / 1e6);

export interface CostRow {
  id: string;
  provider: 'google' | 'soniox' | 'openai';
  /** Chế độ OpenLiva dùng phương án này. */
  modes: ('VOICE' | 'CAPTION' | 'TEXT')[];
  voice: boolean;
  glossary: 'full' | 'session' | 'none';
  /** USD mỗi giờ cho MỘT ngôn ngữ đích (phần dùng chung như chép lời tính riêng ở sharedPerHour). */
  perTargetHour: number;
  /** USD mỗi giờ dùng chung cho mọi ngôn ngữ đích (vd chép lời một lần). */
  sharedPerHour: number;
  /** Tính cả lúc im lặng (Soniox) — bộ lọc khoảng lặng không giảm tiền. */
  wallClock: boolean;
  free: boolean;
}

/**
 * Bảng so sánh chi phí các phương án (paid tier, giá đọc ngày ghi trong file). `speechRatio`: tỉ lệ thời gian diễn giả
 * nói (bộ lọc khoảng lặng chỉ gửi lúc có tiếng); phương án tính theo thời gian thực (Soniox) không được giảm.
 */
export function costRows(speechRatio = 0.6): CostRow[] {
  const r = speechRatio;
  return [
    { id: 'google-live', provider: 'google', modes: ['VOICE', 'CAPTION'], voice: true, glossary: 'none', perTargetHour: PRICE_PER_MINUTE.voicePerTarget * 60 * r, sharedPerHour: 0, wallClock: false, free: true },
    { id: 'google-text', provider: 'google', modes: ['TEXT'], voice: false, glossary: 'full', perTargetHour: PRICE_PER_MINUTE.textPerTarget * 60 * r, sharedPerHour: PRICE_PER_MINUTE.transcribe * 60 * r, wallClock: false, free: true },
    { id: 'soniox-translate', provider: 'soniox', modes: ['CAPTION'], voice: false, glossary: 'session', perTargetHour: PRICE_PER_HOUR.sonioxTranslate, sharedPerHour: 0, wallClock: true, free: false },
    { id: 'soniox-text', provider: 'soniox', modes: ['TEXT'], voice: false, glossary: 'full', perTargetHour: OPENAI_TEXT_PER_TARGET_MIN * 60 * r, sharedPerHour: PRICE_PER_HOUR.sonioxTranscribe, wallClock: true, free: false },
    { id: 'openai-translate', provider: 'openai', modes: ['VOICE', 'CAPTION'], voice: true, glossary: 'none', perTargetHour: OPENAI_PER_MINUTE.realtimeTranslate * 60 * r, sharedPerHour: 0, wallClock: false, free: false },
    { id: 'openai-text', provider: 'openai', modes: ['TEXT'], voice: false, glossary: 'full', perTargetHour: OPENAI_TEXT_PER_TARGET_MIN * 60 * r, sharedPerHour: 0, wallClock: false, free: false },
  ];
}

export function formatUsd(v: number): string {
  return v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`;
}
