// Nhận dạng Google API key trong chữ người dùng dán vào (dùng chung server + Admin).
//
// BÀI HỌC (2026-11-07): KHÔNG kiểm tra key bằng tiền tố cố định. Google đổi dạng key:
//   - dạng cũ:  AIza + 35 ký tự
//   - dạng mới (AI Studio 2026): AQ.Ab8R…  (có dấu chấm, độ dài khác)
// Bản 0.3/0.4 chặn mọi key không bắt đầu bằng "AIza" → key mới hợp lệ bị báo "không giống Google API key".
// Nay: ở máy chỉ loại chuỗi chắc chắn không phải key (có khoảng trắng, ký tự lạ, quá ngắn);
// đúng/sai do GOOGLE trả lời khi thử key qua mạng (server: testLiveKey + checkKeyRest).

const KEY_CHARS = /^[A-Za-z0-9._-]+$/;
const MIN_LEN = 20;
const MAX_LEN = 200;

/** Chuỗi có thể là một API key (chưa chắc đúng — phải thử với Google). */
export function looksLikeApiKey(v: string): boolean {
  const s = v.trim();
  // Không đòi "phải có chữ số" hay tiền tố nào: mọi luật hình dạng tự đặt ra đều có thể chặn nhầm key thật.
  return s.length >= MIN_LEN && s.length <= MAX_LEN && KEY_CHARS.test(s) && /[A-Za-z]/.test(s);
}

/**
 * Lấy mọi key trong đoạn dán (mỗi dòng một key, hoặc lẫn tên project, dấu phẩy, dấu hai chấm…), giữ thứ tự, bỏ trùng.
 * Nhận dạng cũ (AIza…), dạng mới (AQ.…) và mọi "từ" dài ≥ 30 ký tự gồm chữ + số + . _ - (dạng sau này của Google).
 */
export function extractApiKeys(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[A-Za-z0-9][A-Za-z0-9._-]{19,199}/g)) {
    const raw = m[0].replace(/[.\-_]+$/, ''); // bỏ dấu chấm/gạch cuối câu
    const known = /^AIza[0-9A-Za-z_-]{30,}$/.test(raw) || /^AQ\.[A-Za-z0-9._-]{20,}$/.test(raw);
    const generic = raw.length >= 30 && looksLikeApiKey(raw) && !/^https?/i.test(raw);
    if ((known || generic) && !out.includes(raw)) out.push(raw);
  }
  return out;
}
