import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DISPLAY,
  DISPLAY_PRESETS,
  decodeDisplay,
  displayVars,
  encodeDisplay,
  nextAlign,
  nextLines,
  presetIndexOfKey,
  presetKey,
  presetValue,
  sanitizeDisplay,
  sanitizeUserPresets,
} from '../web/src/lib/watchDisplay.ts';

describe('cài đặt trình chiếu /watch', () => {
  it('dữ liệu rác → mặc định; số bị kẹp trong giới hạn; màu/phông độc bị loại', () => {
    expect(sanitizeDisplay(null)).toEqual(DEFAULT_DISPLAY);
    expect(sanitizeDisplay('x')).toEqual(DEFAULT_DISPLAY);
    const d = sanitizeDisplay({
      fontSize: 9999,
      marginTop: -5,
      lines: 3.6,
      fontWeight: 651,
      align: 'diagonal',
      bgColor: 'red; background:url(x)',
      textColor: '#ABCDEF',
      fontFamily: 'Arial; } body { display:none',
    });
    expect(d.fontSize).toBe(240);
    expect(d.marginTop).toBe(0);
    expect(d.lines).toBe(4);
    expect(d.fontWeight).toBe(700);
    expect(d.align).toBe('left');
    expect(d.bgColor).toBeNull();
    expect(d.textColor).toBe('#abcdef');
    expect(d.fontFamily).not.toMatch(/[;{}:]/);
  });

  it('đường dẫn kèm cài đặt: mã hoá rồi giải mã ra đúng như cũ (kể cả tên phông tiếng Việt)', () => {
    const d = sanitizeDisplay({ ...presetValue('projector-dark'), fontFamily: 'Phông Việt Nam' });
    const s = encodeDisplay(d);
    expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeDisplay(s)).toEqual(d);
    expect(encodeDisplay(DEFAULT_DISPLAY)).toBe('e30'); // "{}" — mặc định không làm dài đường dẫn
    expect(decodeDisplay('%%%')).toBeNull();
  });

  it('mọi mẫu nhanh đều hợp lệ; mẫu máy chiếu ẩn thanh trên và dồn chữ xuống đáy', () => {
    for (const p of DISPLAY_PRESETS) expect(sanitizeDisplay(presetValue(p.id))).toEqual(presetValue(p.id));
    const pj = presetValue('projector-dark');
    expect(pj.hideHeader).toBe(true);
    expect(pj.anchor).toBe('bottom');
  });

  it('biến CSS: mặc định giữ bề ngang 720 px như trước; màu "tự động" không đặt biến', () => {
    const v = displayVars(DEFAULT_DISPLAY);
    expect(v['--wd-max']).toBe('720px');
    expect(v['--wd-pad']).toBe('0px 16px 40px 16px');
    expect(v['--wd-bg']).toBeUndefined();
    expect(displayVars({ ...DEFAULT_DISPLAY, maxWidth: 0 })['--wd-max']).toBe('none');
  });
});


describe('phím tắt và mẫu riêng của trang /watch', () => {
  it('phím số ↔ vị trí mẫu: 1…9 rồi 0', () => {
    expect(presetKey(0)).toBe('1');
    expect(presetKey(8)).toBe('9');
    expect(presetKey(9)).toBe('0');
    expect(presetKey(10)).toBeNull();
    expect(presetIndexOfKey('1')).toBe(0);
    expect(presetIndexOfKey('0')).toBe(9);
    expect(presetIndexOfKey('a')).toBeNull();
  });

  it('L xoay vòng số dòng, A xoay vòng canh lề', () => {
    const seq = [0];
    for (let i = 0; i < 6; i++) seq.push(nextLines(seq.at(-1)!));
    expect(seq).toEqual([0, 1, 2, 3, 5, 8, 0]);
    expect(nextLines(4)).toBe(5);
    expect(nextAlign('left')).toBe('center');
    expect(nextAlign('right')).toBe('left');
    expect(nextAlign('justify')).toBe('left');
  });

  it('mẫu riêng: bỏ mục hỏng/trùng id, cắt tên dài, giá trị được làm sạch', () => {
    const list = sanitizeUserPresets([
      { id: 'u1', name: '  Hội trường A  ', value: { fontSize: 9999 } },
      { id: 'u1', name: 'trùng', value: {} },
      { id: 'bad id!', name: 'x', value: {} },
      { id: 'u2', name: '', value: {} },
      { id: 'u3', name: 'x'.repeat(80), value: null },
      'rác',
    ]);
    expect(list.map((p) => p.id)).toEqual(['u1', 'u3']);
    expect(list[0]!.name).toBe('Hội trường A');
    expect(list[0]!.value.fontSize).toBe(240);
    expect(list[1]!.name).toHaveLength(40);
    expect(sanitizeUserPresets({})).toEqual([]);
  });
});
