// Phím tắt OpenLiva. Định dạng "accelerator" của Electron (vd. "CommandOrControl+Alt+T"):
//  - app desktop: phím tắt TOÀN HỆ THỐNG (đang ở PowerPoint, YouTube… vẫn bấm được);
//  - trang Admin trong trình duyệt: chỉ khi tab Admin đang được chọn.

export type HotkeyAction =
  | 'toggleTranslate'
  | 'toggleOverlay'
  | 'editOverlay'
  | 'toggleMute'
  | 'clearCaption'
  | 'fontUp'
  | 'fontDown'
  | 'nextPreset'
  | 'openAdmin';

export type HotkeyMap = Record<HotkeyAction, string>;

export const HOTKEY_ACTIONS: { id: HotkeyAction; vi: string; en: string }[] = [
  { id: 'toggleTranslate', vi: 'Bắt đầu / dừng dịch', en: 'Start / stop translating' },
  { id: 'toggleOverlay', vi: 'Ẩn / hiện phụ đề nổi', en: 'Show / hide desktop captions' },
  { id: 'editOverlay', vi: 'Mở bảng chỉnh nhanh phụ đề (kéo thả)', en: 'Open quick caption editor (drag & drop)' },
  { id: 'toggleMute', vi: 'Tạm dừng / tiếp tục nhận tiếng', en: 'Pause / resume input' },
  { id: 'clearCaption', vi: 'Xóa phụ đề đang hiện', en: 'Clear the caption on screen' },
  { id: 'fontUp', vi: 'Tăng cỡ chữ', en: 'Bigger text' },
  { id: 'fontDown', vi: 'Giảm cỡ chữ', en: 'Smaller text' },
  { id: 'nextPreset', vi: 'Đổi sang mẫu phụ đề kế tiếp', en: 'Next caption preset' },
  { id: 'openAdmin', vi: 'Mở trang điều khiển', en: 'Open the control page' },
];

export const DEFAULT_HOTKEYS: HotkeyMap = {
  toggleTranslate: 'CommandOrControl+Alt+T',
  toggleOverlay: 'CommandOrControl+Alt+O',
  editOverlay: 'CommandOrControl+Alt+E',
  toggleMute: 'CommandOrControl+Alt+M',
  clearCaption: 'CommandOrControl+Alt+C',
  fontUp: 'CommandOrControl+Alt+=',
  fontDown: 'CommandOrControl+Alt+-',
  nextPreset: 'CommandOrControl+Alt+P',
  openAdmin: 'CommandOrControl+Alt+A',
};

export function isHotkeyAction(s: string): s is HotkeyAction {
  return HOTKEY_ACTIONS.some((a) => a.id === s);
}

const CODE_KEYS: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Equal: '=',
  Minus: '-',
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Backslash: '\\',
  Space: 'Space',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Tab: 'Tab',
  NumpadAdd: 'numadd',
  NumpadSubtract: 'numsub',
};

/** Tên phím theo vị trí (không phụ thuộc bộ gõ tiếng Việt/bàn phím). */
function keyFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (/^Numpad\d$/.test(code)) return `num${code.slice(6)}`;
  return CODE_KEYS[code] ?? null;
}

interface KeyLike {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** Tổ hợp phím từ một sự kiện bàn phím; null nếu chỉ là phím bổ trợ hoặc thiếu Ctrl/Alt. */
export function acceleratorFromEvent(e: KeyLike): string | null {
  const key = keyFromCode(e.code);
  if (!key) return null;
  const mods: string[] = [];
  if (e.ctrlKey || e.metaKey) mods.push('CommandOrControl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  // Phím tắt toàn hệ thống phải có Ctrl hoặc Alt (trừ F1–F24) để không cướp phím gõ chữ.
  if (!mods.some((m) => m === 'CommandOrControl' || m === 'Alt') && !/^F\d+$/.test(key)) return null;
  return [...mods, key].join('+');
}

export function normalizeAccelerator(acc: string): string {
  const parts = acc.split('+').map((p) => p.trim());
  // "Ctrl++" → phím "+" (Plus)
  const key = parts.pop() || (acc.endsWith('+') ? 'Plus' : '');
  const mods = new Set(parts.filter(Boolean).map((m) => (/^(ctrl|control|cmd|command|commandorcontrol|cmdorctrl|super|meta)$/i.test(m) ? 'CommandOrControl' : /^(alt|option)$/i.test(m) ? 'Alt' : /^shift$/i.test(m) ? 'Shift' : m)));
  const order = ['CommandOrControl', 'Alt', 'Shift'];
  return [...order.filter((m) => mods.has(m)), key.length === 1 ? key.toUpperCase() : key].join('+');
}

export function matchesAccelerator(acc: string, e: KeyLike): boolean {
  const got = acceleratorFromEvent(e);
  return !!acc && got !== null && normalizeAccelerator(acc) === got;
}

/** Hiển thị cho người dùng: "Ctrl + Alt + T". */
export function prettyAccelerator(acc: string): string {
  if (!acc) return '—';
  return normalizeAccelerator(acc)
    .split('+')
    .map((p) => ({ CommandOrControl: 'Ctrl', Up: '↑', Down: '↓', Left: '←', Right: '→', numadd: 'Num +', numsub: 'Num −' })[p] ?? p)
    .join(' + ');
}
