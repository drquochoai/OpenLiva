// Nhà cung cấp dịch giọng nói và thứ tự dự phòng (dùng chung server + Admin).
//
// Hai loại đầu ra, chọn nhà cung cấp theo hai chuỗi RIÊNG:
//  • PHỤ ĐỀ (chế độ CAPTION "Phụ đề nhanh" và TEXT "Thuật ngữ"): giọng nói vào → chữ dịch ra.
//  • GIỌNG (chế độ VOICE): giọng nói vào → giọng dịch + chữ dịch ra.
// Chế độ quyết định HÌNH DẠNG đường xử lý, nhà cung cấp quyết định AI LÀM phần nghe:
//  - CAPTION: dịch thẳng giọng nói → chữ (Google Live Translate · Soniox RT translation).
//  - TEXT   : chép lời → dịch từng câu bằng model chữ, bảng thuật ngữ lọc theo TỪNG câu (Google Transcribe · Soniox STT).
// Đang dùng nhà cung cấp đầu chuỗi; hỏng hẳn (mọi key lỗi/hết hạn mức) → tự chuyển sang nhà cung cấp kế tiếp.

import type { Mode } from './events.ts';

export type ProviderId = 'google' | 'soniox' | 'openai';
export const PROVIDER_IDS: readonly ProviderId[] = ['google', 'soniox', 'openai'];

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  /** Trang lấy API key. */
  keyUrl: string;
  /** Tiền tố nhãn key, vd "soniox#2". Google giữ nhãn cũ "key#N". */
  labelPrefix: string;
  /** Biến môi trường: <ENV>_API_KEY_1, <ENV>_API_KEYS, <ENV>_API_KEY. */
  env: string;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  google: { id: 'google', name: 'Google AI Studio', keyUrl: 'https://aistudio.google.com/apikey', labelPrefix: 'key', env: 'GEMINI' },
  soniox: { id: 'soniox', name: 'Soniox', keyUrl: 'https://console.soniox.com', labelPrefix: 'soniox', env: 'SONIOX' },
  openai: { id: 'openai', name: 'OpenAI', keyUrl: 'https://platform.openai.com/api-keys', labelPrefix: 'openai', env: 'OPENAI' },
};

export const isProviderId = (v: unknown): v is ProviderId => typeof v === 'string' && (PROVIDER_IDS as readonly string[]).includes(v);

/** Đường xử lý thật của phiên. */
export type Pipeline = 'voice' | 'caption' | 'text';
export const pipelineOf = (mode: Mode): Pipeline | null => (mode === 'VOICE' ? 'voice' : mode === 'CAPTION' ? 'caption' : mode === 'TEXT' ? 'text' : null);

/** Nhà cung cấp làm được đường xử lý nào (đã tích hợp trong code). */
export const CAPABILITIES: Record<ProviderId, Record<Pipeline, boolean>> = {
  google: { voice: true, caption: true, text: true },
  soniox: { voice: false, caption: true, text: true },
  // gpt-realtime-translate: giọng + chữ dịch (VOICE) hoặc chỉ lấy chữ (Phụ đề nhanh). Chép lời cho Thuật ngữ: chưa tích hợp.
  openai: { voice: true, caption: true, text: false },
};

/**
 * Kiểu model của nhà cung cấp cho PHỤ ĐỀ:
 *  - direct-text: dịch thẳng giọng nói → CHỮ (Soniox) — nhận bảng thuật ngữ, rẻ, không tạo giọng.
 *  - voice-model: model dịch giọng nói → GIỌNG + chữ (Google Live Translate, OpenAI gpt-realtime-translate) — chế độ Chỉ chữ
 *    chỉ lấy phần chữ; không nhận bảng thuật ngữ, vẫn tính tiền như có giọng.
 */
export type ProviderStyle = 'direct-text' | 'voice-model';
export const PROVIDER_STYLE: Record<ProviderId, ProviderStyle> = { google: 'voice-model', soniox: 'direct-text', openai: 'voice-model' };

/** Phiên đang chạy bằng nhà cung cấp dự phòng (không phải nhà cung cấp ưu tiên số 1). */
export interface ProviderFallbackInfo {
  /** Nhà cung cấp ưu tiên số 1 của phiên (đầu chuỗi, có key). */
  from: ProviderId;
  /** Nhà cung cấp đang chạy. */
  to: ProviderId;
  /** Vì sao không dùng được nhà cung cấp ưu tiên. */
  reason: string;
  at: number;
  /** Operator tự bấm chuyển (không phải sự cố). */
  manual: boolean;
  /** Chỉ chữ: từ dịch thẳng ra chữ (Soniox) rơi xuống model dạng voice (Google/OpenAI). */
  toVoiceModel: boolean;
  /** Bảng thuật ngữ đang có mục nhưng nhà cung cấp mới không áp được. */
  glossaryLost: boolean;
}

/** Bảng thuật ngữ áp dụng thế nào với từng (nhà cung cấp × đường xử lý) — hiện cho operator. */
export function glossarySupport(p: ProviderId, pl: Pipeline): 'full' | 'session' | 'none' {
  if (pl === 'text') return 'full'; // dịch từng câu bằng model chữ, lọc thuật ngữ theo câu
  if (p === 'soniox' && pl === 'caption') return 'session'; // gửi một lần khi mở phiên, giới hạn ~10 000 ký tự
  return 'none';
}

export interface ChainItem {
  id: ProviderId;
  enabled: boolean;
}

export interface ProviderSettings {
  /** Thứ tự nhà cung cấp cho PHỤ ĐỀ (CAPTION + TEXT). Đầu danh sách = dùng trước. */
  subtitleChain: ChainItem[];
  /** Thứ tự nhà cung cấp cho GIỌNG (VOICE). */
  voiceChain: ChainItem[];
  /** Nhà cung cấp đang dùng hỏng hẳn → tự chuyển sang nhà cung cấp kế tiếp (không dừng phiên). */
  autoFailover: boolean;
  soniox: {
    /** Model real-time, vd "stt-rt-v6". */
    model: string;
  };
  google: {
    /** Model Live Translate (giọng + phụ đề dịch thẳng), vd "gemini-4-live-translate". */
    voiceModel: string;
  };
  /** Phiên bản thứ tự mặc định đã áp (để chỉ đổi cài đặt cũ MỘT lần, không ghi đè thứ tự người dùng tự chọn). */
  chainVersion?: number;
}

/**
 * Thứ tự ưu tiên (quyết định 2026-11-09):
 *  - GIỌNG: Google Live Translate → OpenAI gpt-realtime-translate (cùng loại: giọng vào → giọng + chữ dịch ra).
 *  - PHỤ ĐỀ (chỉ chữ): DỊCH THẲNG giọng nói → chữ trước — Soniox (nhận bảng thuật ngữ, rẻ) → Google Live Translate →
 *    OpenAI gpt-realtime-translate. Kiểu "chép lời rồi dịch bằng model khác" (chế độ Thuật ngữ) là DỰ PHÒNG CUỐI:
 *    hai lần gọi API, hạn mức lượt/phút, cắt câu sai, trễ hơn — đo thực tế chất lượng kém hơn dịch thẳng.
 */
export const CHAIN_VERSION = 2;

export const DEFAULT_PROVIDER_SETTINGS: ProviderSettings = {
  subtitleChain: [
    { id: 'soniox', enabled: true },
    { id: 'google', enabled: true },
    { id: 'openai', enabled: true },
  ],
  voiceChain: [
    { id: 'google', enabled: true },
    { id: 'openai', enabled: true },
  ],
  autoFailover: true,
  soniox: { model: 'stt-rt-v6' },
  google: { voiceModel: 'gemini-4-live-translate' },
  chainVersion: CHAIN_VERSION,
};

/** Model Google Live Translate cho chọn trong Admin. Đầu danh sách = mặc định. Cùng cấu hình phiên, chỉ khác tên model. */
export const GOOGLE_VOICE_MODELS: readonly { id: string; label: string; note: [vi: string, en: string] }[] = [
  { id: 'gemini-4-live-translate', label: 'Gemini 4 Live Translate', note: ['mặc định, bắt đầu nói nhanh hơn', 'default, starts speaking sooner'] },
  { id: 'gemini-3.5-live-translate-preview', label: 'Gemini 3.5 Live Translate (preview)', note: ['bản cũ, dự phòng khi Gemini 4 lỗi', 'previous model, fallback if Gemini 4 misbehaves'] },
];

/** Chuẩn hóa chuỗi: bỏ trùng, bỏ id lạ, thêm nhà cung cấp còn thiếu (tắt) ở cuối để giao diện luôn đủ dòng. */
export function normalizeChain(chain: readonly ChainItem[], pipeline: 'subtitle' | 'voice'): ChainItem[] {
  const seen = new Set<ProviderId>();
  const out: ChainItem[] = [];
  for (const c of chain) {
    if (!isProviderId(c.id) || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push({ id: c.id, enabled: !!c.enabled });
  }
  const can = (p: ProviderId) => (pipeline === 'voice' ? CAPABILITIES[p].voice : CAPABILITIES[p].caption || CAPABILITIES[p].text);
  for (const p of PROVIDER_IDS) if (!seen.has(p) && can(p)) out.push({ id: p, enabled: false });
  return out;
}

/**
 * Thứ tự nhà cung cấp sẽ thử cho một phiên: bật, làm được đường xử lý này, có key.
 * `hasKeys` cho biết nhà cung cấp có ít nhất một key.
 */
export function providerOrder(settings: ProviderSettings, mode: Mode, hasKeys: (p: ProviderId) => boolean): ProviderId[] {
  const pl = pipelineOf(mode);
  if (!pl) return [];
  const chain = pl === 'voice' ? settings.voiceChain : settings.subtitleChain;
  return chain.filter((c) => c.enabled && CAPABILITIES[c.id][pl] && hasKeys(c.id)).map((c) => c.id);
}
