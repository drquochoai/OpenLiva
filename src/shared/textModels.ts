// Danh sách model dịch chữ (chế độ Tiết kiệm) và cách xoay vòng hạn mức miễn phí.
//
// Mỗi cặp (API key × model) là một "ô hạn mức" riêng: Google tính hạn mức miễn phí theo TỪNG MODEL trong TỪNG
// PROJECT. Một key hết lượt model này vẫn còn nguyên lượt của model khác → dùng hết mọi ô trước khi trả tiền.
// Lưu ý: hai key cùng một Google Cloud project DÙNG CHUNG hạn mức — muốn cộng dồn thì mỗi key một project.

/** Nhà cung cấp model dịch chữ. Google: hạn mức miễn phí xoay vòng; OpenAI: trả phí, rẻ (dự phòng khi hết ô miễn phí). */
export type TextProvider = 'google' | 'openai';
export const TEXT_PROVIDERS: readonly TextProvider[] = ['google', 'openai'];

export interface TextModelCfg {
  /** Tên model của nhà cung cấp, vd "gemini-3.5-flash-lite", "gpt-6-luna". */
  id: string;
  /** Không ghi = google (cài đặt cũ). */
  provider?: TextProvider;
  /** Số yêu cầu mỗi ngày (RPD) của gói miễn phí cho một project. Hết ngày theo giờ Thái Bình Dương (Google). */
  rpd: number;
  /** Số yêu cầu mỗi phút (RPM). Đủ phút thì tạm chuyển ô khác, phút sau quay lại. */
  rpm: number;
  /** Số token mỗi phút (TPM, vào + ra). flash-lite miễn phí: 250 000. */
  tpm: number;
  enabled: boolean;
}

export type TextRotationOrder = 'key-first' | 'model-first';

export interface TextRouting {
  models: TextModelCfg[];
  /**
   * key-first  : dùng hết mọi model của key 1 (theo thứ tự danh sách) rồi mới sang key 2.
   * model-first: dùng model 1 trên mọi key, hết mới sang model 2 (chất lượng đồng đều hơn).
   */
  order: TextRotationOrder;
}

/**
 * Mặc định: CHỈ dòng flash-lite (hạn mức AI Studio 2026-11-08: 15 RPM · 250K TPM · 500 RPD mỗi model mỗi project).
 * Gemma 4 đã bỏ (2026-11-08): "suy nghĩ" 11–28 s mỗi câu, lỗi 500 thường xuyên — không hợp phụ đề trực tiếp.
 * flash-lite trả lời ~0,8 s.
 */
export const DEFAULT_TEXT_ROUTING: TextRouting = {
  order: 'key-first',
  models: [
    { id: 'gemini-3.5-flash-lite', provider: 'google', rpd: 500, rpm: 15, tpm: 250_000, enabled: true },
    { id: 'gemini-3.1-flash-lite', provider: 'google', rpd: 500, rpm: 15, tpm: 250_000, enabled: true },
    openaiDefaultTextModel(),
  ],
};

/**
 * OpenAI gpt-6-luna (developers.openai.com/api/docs/models, đọc 2026-11-08): model nhỏ rẻ nhất hiện hành,
 * $0,10 / 1M token vào · $0,50 / 1M ra, reasoning_effort "none" (trả lời ngay, không suy nghĩ). Không có gói miễn phí →
 * đặt SAU các model Google: chỉ dùng khi mọi ô miễn phí đã hết/đang nghỉ. Hạn mức bậc thấp nhất (Build): 5 000 RPM, 2M TPM.
 * Chỉ có tác dụng khi đã thêm key OpenAI.
 */
export function openaiDefaultTextModel(): TextModelCfg {
  return { id: 'gpt-6-luna', provider: 'openai', rpd: 1_000_000, rpm: 500, tpm: 2_000_000, enabled: true };
}

export const textProviderOf = (m: Pick<TextModelCfg, 'provider'>): TextProvider => m.provider ?? 'google';

/** Ước số token của một yêu cầu trước khi gửi (≈ 3 ký tự/token, dư phần trả lời) để không vượt TPM. */
export const estimateTokens = (text: string, maxOut = 160) => Math.ceil(text.length / 3) + maxOut;

/** Gemma: không nhận systemInstruction riêng → câu lệnh được ghép vào nội dung (chỉ khi người dùng tự thêm model Gemma). */
export const isGemma = (model: string) => /^gemma-/i.test(model);

export type SlotState = 'ok' | 'busy' | 'cooling' | 'exhausted' | 'off';

export interface SlotStatus {
  model: string;
  used: number;
  rpd: number;
  minuteUsed: number;
  rpm: number;
  minuteTokens: number;
  tpm: number;
  state: SlotState;
  lastError: string | null;
}

export interface TextQuotaStatus {
  /** Ngày hạn mức hiện tại (giờ Thái Bình Dương), vd "2026-11-08". */
  day: string;
  order: TextRotationOrder;
  /** Mỗi key chỉ có ô của các model CÙNG nhà cung cấp. */
  keys: { label: string; provider: TextProvider; slots: SlotStatus[] }[];
  /** Ô sẽ được dùng cho câu kế tiếp. */
  next: { key: string; model: string } | null;
  totalLeft: number;
}

/**
 * Cài đặt đã lưu → bản dùng được: bỏ Gemma (bản trước mặc định có Gemma); ghi rõ nhà cung cấp; cài đặt CŨ (chưa từng có
 * trường provider) được thêm model OpenAI mặc định ở cuối. Không còn model nào thì về mặc định.
 */
export function migrateTextRouting(r: TextRouting): TextRouting {
  const legacy = r.models.every((m) => m.provider === undefined);
  const models: TextModelCfg[] = r.models.filter((m) => !isGemma(m.id)).map((m) => ({ ...m, provider: textProviderOf(m) }));
  if (!models.length) return structuredClone(DEFAULT_TEXT_ROUTING);
  if (legacy && models.length < 12) models.push(openaiDefaultTextModel());
  return { ...r, models };
}
