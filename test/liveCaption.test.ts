import { describe, expect, it } from 'vitest';
import { advanceCaption, EMPTY_LIVE, type LiveCaption } from '../src/shared/liveCaption.ts';
import { migrateStyle } from '../src/shared/presets.ts';

const run = (steps: [string, string | undefined, number][], continuous = true): LiveCaption =>
  steps.reduce<LiveCaption>((s, [t, u, at]) => advanceCaption(s, t, u, at, continuous), EMPTY_LIVE);

describe('chữ mới trong phụ đề', () => {
  it('phần nối thêm là đoạn mới, phần cũ giữ nguyên thời điểm', () => {
    const s = run([
      ['Hôm nay', 'u1', 0],
      ['Hôm nay chúng ta', 'u1', 1000],
    ]);
    expect(s.segs).toEqual([
      { text: 'Hôm nay', at: 0 },
      { text: ' chúng ta', at: 1000 },
    ]);
    expect(s.segs.map((x) => x.text).join('')).toBe(s.full);
  });

  it('chữ bị cắt giữa từ thì tô cả từ', () => {
    const s = run([
      ['we discuss transl', 'u1', 0],
      ['we discuss translation today', 'u1', 500],
    ]);
    expect(s.segs.at(-1)).toEqual({ text: 'translation today', at: 500 });
  });

  it('phần bị sửa lại được coi là mới', () => {
    const s = run([
      ['điều trị tăng áp', 'u1', 0],
      ['điều trị tăng huyết áp', 'u1', 800],
    ]);
    expect(s.segs.at(-1)!.text).toBe('huyết áp');
    expect(s.segs.at(-1)!.at).toBe(800);
  });

  it('câu mới: chạy liên tục giữ câu trước làm ngữ cảnh; chế độ xóa thì không', () => {
    const steps: [string, string | undefined, number][] = [
      ['Câu một.', 'u1', 0],
      ['Câu hai', 'u2', 1000],
    ];
    expect(run(steps, true).context).toBe('Câu một.');
    expect(run(steps, false).context).toBe('');
    // Câu thứ ba thay câu một bằng câu hai.
    expect(run([...steps, ['Câu ba', 'u3', 2000]]).context).toBe('Câu hai');
  });

  it('không có mã câu: đổi hẳn chữ = câu mới', () => {
    expect(run([['Hello there', undefined, 0], ['Goodbye', undefined, 1]]).context).toBe('Hello there');
  });

  it('chữ trống (hết giờ hiển thị) xóa cả ngữ cảnh; cùng đầu vào trả lại đúng đối tượng', () => {
    const s = run([['A b', 'u1', 0], ['C', 'u2', 1]]);
    expect(advanceCaption(s, '', 'u2', 2, true)).toBe(EMPTY_LIVE);
    expect(advanceCaption(s, 'C', 'u2', 99, true)).toBe(s);
  });

  it('câu rất dài bị gộp bớt đoạn nhưng vẫn ghép đúng chữ', () => {
    let s = EMPTY_LIVE;
    let t = '';
    for (let i = 0; i < 80; i++) {
      t += ` w${i}`;
      s = advanceCaption(s, t.trim(), 'u', i, true);
    }
    expect(s.segs.length).toBeLessThanOrEqual(24);
    expect(s.segs.map((x) => x.text).join('')).toBe(t.trim());
    expect(s.segs.at(-1)!.at).toBe(79);
  });

  it('style cũ (chưa có trường mới) được bù mặc định', () => {
    const old = { version: 2, presetId: 'x', textColor: '#ffffff' };
    const s = migrateStyle(old);
    expect(s.highlightNew).toBe(true);
    expect(s.captionFlow).toBe('continuous');
    expect(s.highlightMs).toBe(1500);
  });
});
