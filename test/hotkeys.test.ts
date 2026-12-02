import { describe, expect, it } from 'vitest';
import { acceleratorFromEvent, matchesAccelerator, normalizeAccelerator, prettyAccelerator } from '../src/shared/hotkeys.ts';

const ev = (code: string, m: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) => ({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...m });

describe('phím tắt', () => {
  it('đọc theo vị trí phím (không phụ thuộc bộ gõ Telex/VNI)', () => {
    expect(acceleratorFromEvent(ev('KeyT', { ctrlKey: true, altKey: true }))).toBe('CommandOrControl+Alt+T');
    expect(acceleratorFromEvent(ev('Equal', { ctrlKey: true, altKey: true }))).toBe('CommandOrControl+Alt+=');
    expect(acceleratorFromEvent(ev('F9'))).toBe('F9');
  });
  it('không nhận phím chữ trơn hay chỉ Shift (tránh cướp phím gõ chữ)', () => {
    expect(acceleratorFromEvent(ev('KeyT'))).toBeNull();
    expect(acceleratorFromEvent(ev('KeyT', { shiftKey: true }))).toBeNull();
    expect(acceleratorFromEvent(ev('ControlLeft', { ctrlKey: true }))).toBeNull();
  });
  it('chuẩn hóa và so khớp', () => {
    expect(normalizeAccelerator('ctrl+shift+alt+p')).toBe('CommandOrControl+Alt+Shift+P');
    expect(matchesAccelerator('Ctrl+Alt+O', ev('KeyO', { ctrlKey: true, altKey: true }))).toBe(true);
    expect(matchesAccelerator('Ctrl+Alt+O', ev('KeyO', { ctrlKey: true, altKey: true, shiftKey: true }))).toBe(false);
    expect(prettyAccelerator('CommandOrControl+Alt+Up')).toBe('Ctrl + Alt + ↑');
  });
});
