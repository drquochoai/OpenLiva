import { describe, expect, it } from 'vitest';
import { extractApiKeys, looksLikeApiKey } from '../src/shared/apiKey.ts';

// Key GIẢ, chỉ đúng hình dạng. Không bao giờ đưa key thật vào test.
const NEW = 'AQ.Ab8RFAKEfakeFAKE1234567890_abcdEFGHij-klmn';
const OLD = 'AIzaSyFAKE' + 'x'.repeat(25) + '0123';

describe('nhận dạng API key mọi dạng (lỗi 0.4.0: chặn key AQ.… mới của AI Studio)', () => {
  it('chấp nhận dạng cũ AIza… và dạng mới AQ.…', () => {
    expect(looksLikeApiKey(OLD)).toBe(true);
    expect(looksLikeApiKey(NEW)).toBe(true);
    expect(looksLikeApiKey(`  ${NEW}\n`)).toBe(true);
  });
  it('loại chuỗi chắc chắn không phải key', () => {
    expect(looksLikeApiKey('abc')).toBe(false);
    expect(looksLikeApiKey('có khoảng trắng 1234567890 abcdefghij')).toBe(false);
    expect(looksLikeApiKey('sk-abc')).toBe(false);
    expect(looksLikeApiKey('1'.repeat(40))).toBe(false); // không có chữ cái nào
    expect(looksLikeApiKey('AIzaSyTEST_' + 'x'.repeat(28))).toBe(true); // không có số vẫn có thể là key
  });
  it('tách key từ đoạn dán lẫn tên project, dấu câu; giữ thứ tự, bỏ trùng', () => {
    const text = `Project A: ${NEW}.\nProject B - ${OLD}, rác sk-abc\n${NEW}\nhttps://aistudio.google.com/apikey`;
    expect(extractApiKeys(text)).toEqual([NEW, OLD]);
  });
});
