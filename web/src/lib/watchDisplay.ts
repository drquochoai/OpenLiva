/**
 * Cài đặt TRÌNH CHIẾU cho tab "Đọc phụ đề" (/watch/{room}) — dùng khi kéo cửa sổ này sang màn hình phụ / máy chiếu.
 *
 * Lưu ở đâu:
 *   - localStorage (mặc định): mọi cửa sổ /watch trên cùng máy dùng chung và ĐỒNG BỘ TRỰC TIẾP — chỉnh ở cửa sổ
 *     trên laptop thì cửa sổ trên máy chiếu đổi theo ngay, không cần với chuột sang màn hình kia.
 *   - ?display=… trên đường dẫn ("Sao chép đường dẫn kèm cài đặt"): cửa sổ mở bằng đường dẫn đó GHIM cài đặt riêng,
 *     không chạy theo cửa sổ khác (khi cần hai màn hình hiển thị khác nhau).
 * Không có gì gửi lên máy chủ: đây là tuỳ chọn hiển thị phía người xem.
 */

export type Align = 'left' | 'center' | 'right' | 'justify';
export type Anchor = 'top' | 'bottom';
export type Shadow = 'none' | 'soft' | 'outline';

export type WatchDisplay = {
  // Bố cục / ẩn hiện
  hideHeader: boolean;
  hideTabs: boolean;
  hideFooter: boolean;
  hideCursor: boolean;
  anchor: Anchor;
  lines: number; // số dòng hiển thị, 0 = tất cả
  showPartial: boolean; // hiện dòng đang nói dở (in nghiêng)
  // Lề (px)
  marginTop: number;
  marginRight: number;
  marginBottom: number;
  marginLeft: number;
  maxWidth: number; // 0 = toàn bề ngang
  // Chữ
  fontFamily: string; // '' = phông của ứng dụng
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  letterSpacing: number; // px
  gap: number; // khoảng cách giữa các dòng (px)
  align: Align;
  uppercase: boolean;
  shadow: Shadow;
  // Màu (null = theo giao diện sáng/tối của ứng dụng)
  bgColor: string | null;
  textColor: string | null;
  oldColor: string | null;
  oldOpacity: number; // 0.1..1 — độ đậm các dòng cũ
  oldScale: number; // % cỡ chữ các dòng cũ so với dòng mới nhất
  latestBold: boolean;
};

/** Mặc định = đúng giao diện cũ của trang (không ai bị đổi gì khi chưa chỉnh). */
export const DEFAULT_DISPLAY: WatchDisplay = {
  hideHeader: false,
  hideTabs: false,
  hideFooter: false,
  hideCursor: true,
  anchor: 'top',
  lines: 0,
  showPartial: true,
  marginTop: 0,
  marginRight: 16,
  marginBottom: 40,
  marginLeft: 16,
  maxWidth: 688, // + 2×16 lề = 720 px như trước
  fontFamily: '',
  fontSize: 20,
  fontWeight: 400,
  lineHeight: 1.5,
  letterSpacing: 0,
  gap: 14,
  align: 'left',
  uppercase: false,
  shadow: 'none',
  bgColor: null,
  textColor: null,
  oldColor: null,
  oldOpacity: 1,
  oldScale: 100,
  latestBold: true,
};

/** Phông có sẵn trên Windows/macOS có đủ dấu tiếng Việt (ứng dụng chạy offline nên không tải phông web). */
export const FONT_CHOICES: { value: string; label: string }[] = [
  { value: '', label: 'Noto Sans (mặc định / default)' },
  { value: '"Segoe UI", Arial, sans-serif', label: 'Segoe UI' },
  { value: 'Arial, Helvetica, sans-serif', label: 'Arial' },
  { value: 'Roboto, Arial, sans-serif', label: 'Roboto' },
  { value: '"Be Vietnam Pro", Arial, sans-serif', label: 'Be Vietnam Pro' },
  { value: 'Tahoma, Verdana, sans-serif', label: 'Tahoma' },
  { value: 'Verdana, Tahoma, sans-serif', label: 'Verdana' },
  { value: 'Calibri, Arial, sans-serif', label: 'Calibri' },
  { value: '"Times New Roman", Times, serif', label: 'Times New Roman' },
  { value: 'Georgia, "Times New Roman", serif', label: 'Georgia' },
  { value: 'Cambria, Georgia, serif', label: 'Cambria' },
  { value: 'Consolas, "Courier New", monospace', label: 'Consolas (mono)' },
];

const num = (v: unknown, min: number, max: number, def: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def);
const pick = <T extends string>(v: unknown, allowed: readonly T[], def: T): T => (allowed.includes(v as T) ? (v as T) : def);
const color = (v: unknown): string | null => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);
// Phông tự gõ đi thẳng vào CSS → chỉ giữ ký tự hợp lệ cho tên phông.
const font = (v: unknown): string => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} ,"'_-]/gu, '').slice(0, 160) : ''); // không trim: người dùng đang gõ "Times New …"

/** Nhận dữ liệu bất kỳ (localStorage, đường dẫn người khác gửi) → cài đặt hợp lệ, thiếu thì lấy mặc định. */
export function sanitizeDisplay(raw: unknown): WatchDisplay {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_DISPLAY;
  return {
    hideHeader: bool(r.hideHeader, d.hideHeader),
    hideTabs: bool(r.hideTabs, d.hideTabs),
    hideFooter: bool(r.hideFooter, d.hideFooter),
    hideCursor: bool(r.hideCursor, d.hideCursor),
    anchor: pick(r.anchor, ['top', 'bottom'] as const, d.anchor),
    lines: Math.round(num(r.lines, 0, 50, d.lines)),
    showPartial: bool(r.showPartial, d.showPartial),
    marginTop: num(r.marginTop, 0, 1000, d.marginTop),
    marginRight: num(r.marginRight, 0, 1000, d.marginRight),
    marginBottom: num(r.marginBottom, 0, 1000, d.marginBottom),
    marginLeft: num(r.marginLeft, 0, 1000, d.marginLeft),
    maxWidth: num(r.maxWidth, 0, 4000, d.maxWidth),
    fontFamily: font(r.fontFamily),
    fontSize: num(r.fontSize, 10, 240, d.fontSize),
    fontWeight: Math.round(num(r.fontWeight, 100, 900, d.fontWeight) / 100) * 100,
    lineHeight: num(r.lineHeight, 0.8, 3, d.lineHeight),
    letterSpacing: num(r.letterSpacing, -5, 20, d.letterSpacing),
    gap: num(r.gap, 0, 200, d.gap),
    align: pick(r.align, ['left', 'center', 'right', 'justify'] as const, d.align),
    uppercase: bool(r.uppercase, d.uppercase),
    shadow: pick(r.shadow, ['none', 'soft', 'outline'] as const, d.shadow),
    bgColor: color(r.bgColor),
    textColor: color(r.textColor),
    oldColor: color(r.oldColor),
    oldOpacity: num(r.oldOpacity, 0.1, 1, d.oldOpacity),
    oldScale: num(r.oldScale, 30, 100, d.oldScale),
    latestBold: bool(r.latestBold, d.latestBold),
  };
}

/** Mẫu nhanh cho các tình huống trình chiếu hay gặp. */
export const DISPLAY_PRESETS: { id: string; vi: string; en: string; value: Partial<WatchDisplay> }[] = [
  { id: 'default', vi: 'Mặc định (điện thoại)', en: 'Default (phone)', value: {} },
  {
    id: 'projector-dark',
    vi: 'Máy chiếu — nền đen',
    en: 'Projector — dark',
    value: {
      hideHeader: true, hideTabs: true, hideFooter: true, anchor: 'bottom', lines: 3,
      marginTop: 40, marginRight: 80, marginBottom: 60, marginLeft: 80, maxWidth: 0,
      fontSize: 56, fontWeight: 600, lineHeight: 1.3, gap: 18, align: 'center',
      bgColor: '#000000', textColor: '#ffffff', oldColor: '#bfc6d4', oldOpacity: 0.6, oldScale: 85,
    },
  },
  {
    id: 'projector-light',
    vi: 'Máy chiếu — nền trắng',
    en: 'Projector — light',
    value: {
      hideHeader: true, hideTabs: true, hideFooter: true, anchor: 'bottom', lines: 3,
      marginTop: 40, marginRight: 80, marginBottom: 60, marginLeft: 80, maxWidth: 0,
      fontSize: 56, fontWeight: 600, lineHeight: 1.3, gap: 18, align: 'center',
      bgColor: '#ffffff', textColor: '#111111', oldColor: '#555b66', oldOpacity: 0.7, oldScale: 85,
    },
  },
  {
    id: 'subtitle-strip',
    vi: 'Dải phụ đề chân màn hình',
    en: 'Bottom subtitle strip',
    value: {
      hideHeader: true, hideTabs: true, hideFooter: true, anchor: 'bottom', lines: 2,
      marginTop: 0, marginRight: 60, marginBottom: 50, marginLeft: 60, maxWidth: 0,
      fontSize: 48, fontWeight: 700, lineHeight: 1.25, gap: 8, align: 'center', shadow: 'outline',
      bgColor: '#000000', textColor: '#ffffff', oldColor: '#ffffff', oldOpacity: 0.55, oldScale: 100,
    },
  },
  {
    id: 'chroma',
    vi: 'Nền xanh (chroma key)',
    en: 'Green screen (chroma key)',
    value: {
      hideHeader: true, hideTabs: true, hideFooter: true, anchor: 'bottom', lines: 2,
      marginTop: 0, marginRight: 60, marginBottom: 50, marginLeft: 60, maxWidth: 0,
      fontSize: 52, fontWeight: 700, lineHeight: 1.25, gap: 8, align: 'center', shadow: 'outline',
      bgColor: '#00b140', textColor: '#ffffff', oldColor: '#ffffff', oldOpacity: 1, oldScale: 100,
    },
  },
  {
    id: 'big-reading',
    vi: 'Chữ to dễ đọc (nhiều dòng)',
    en: 'Large reading (many lines)',
    value: {
      hideHeader: true, hideTabs: true, hideFooter: true, anchor: 'bottom', lines: 8,
      marginTop: 40, marginRight: 60, marginBottom: 40, marginLeft: 60, maxWidth: 1400,
      fontSize: 40, fontWeight: 500, lineHeight: 1.4, gap: 14, align: 'left',
      bgColor: '#101418', textColor: '#ffe680', oldColor: '#e8ecf2', oldOpacity: 0.75, oldScale: 90,
    },
  },
];

export const presetValue = (id: string): WatchDisplay => sanitizeDisplay({ ...DEFAULT_DISPLAY, ...(DISPLAY_PRESETS.find((p) => p.id === id)?.value ?? {}) });

export const STORAGE_KEY = 'openliva.watch.display.v1';
export const URL_PARAM = 'display';

/** Chỉ mã hoá phần khác mặc định → đường dẫn ngắn. base64url của JSON (UTF-8). */
export function encodeDisplay(d: WatchDisplay): string {
  const diff: Partial<Record<keyof WatchDisplay, unknown>> = {};
  for (const k of Object.keys(DEFAULT_DISPLAY) as (keyof WatchDisplay)[]) if (d[k] !== DEFAULT_DISPLAY[k]) diff[k] = d[k];
  const bytes = new TextEncoder().encode(JSON.stringify(diff));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeDisplay(s: string): WatchDisplay | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return sanitizeDisplay(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

/** Biến cài đặt thành biến CSS gắn lên khung trang (styles: .watch.read …). */
export function displayVars(d: WatchDisplay): Record<string, string> {
  const shadow =
    d.shadow === 'soft'
      ? '0 0.04em 0.15em rgb(0 0 0 / 0.7)'
      : d.shadow === 'outline'
        ? '-0.04em -0.04em 0 #000, 0.04em -0.04em 0 #000, -0.04em 0.04em 0 #000, 0.04em 0.04em 0 #000, 0 0 0.12em #000'
        : 'none';
  const v: Record<string, string> = {
    '--wd-pad': `${d.marginTop}px ${d.marginRight}px ${d.marginBottom}px ${d.marginLeft}px`,
    '--wd-max': d.maxWidth > 0 ? `${d.maxWidth + d.marginLeft + d.marginRight}px` : 'none',
    '--wd-size': `${d.fontSize}px`,
    '--wd-weight': String(d.fontWeight),
    '--wd-latest-weight': String(d.latestBold ? Math.max(600, d.fontWeight) : d.fontWeight),
    '--wd-lh': String(d.lineHeight),
    '--wd-ls': `${d.letterSpacing}px`,
    '--wd-gap': `${d.gap}px`,
    '--wd-align': d.align,
    '--wd-transform': d.uppercase ? 'uppercase' : 'none',
    '--wd-shadow': shadow,
    '--wd-old-opacity': String(d.oldOpacity),
    '--wd-old-scale': String(d.oldScale / 100),
  };
  if (d.fontFamily.trim()) v['--wd-font'] = d.fontFamily.trim();
  if (d.bgColor) v['--wd-bg'] = d.bgColor;
  if (d.textColor) v['--wd-text'] = d.textColor;
  if (d.oldColor) v['--wd-old'] = d.oldColor;
  return v;
}

// ---------------------------------------------------------------------------------------------------------------
// Mẫu của người dùng (lưu localStorage, đồng bộ giữa các cửa sổ như cài đặt).

export type UserPreset = { id: string; name: string; value: WatchDisplay };
export const USER_PRESETS_KEY = 'openliva.watch.presets.v1';
export const MAX_USER_PRESETS = 20;

export function sanitizeUserPresets(raw: unknown): UserPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: UserPreset[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const id = typeof o.id === 'string' && /^[\w-]{1,40}$/.test(o.id) ? o.id : null;
    const name = typeof o.name === 'string' ? o.name.trim().slice(0, 40) : '';
    if (!id || !name || out.some((p) => p.id === id)) continue;
    out.push({ id, name, value: sanitizeDisplay(o.value) });
    if (out.length >= MAX_USER_PRESETS) break;
  }
  return out;
}

export const sameDisplay = (a: WatchDisplay, b: WatchDisplay): boolean =>
  (Object.keys(DEFAULT_DISPLAY) as (keyof WatchDisplay)[]).every((k) => a[k] === b[k]);

/** Phím số chọn mẫu: 1…9 rồi 0 cho mẫu thứ 10. */
export const presetKey = (index: number): string | null => (index < 9 ? String(index + 1) : index === 9 ? '0' : null);
export const presetIndexOfKey = (key: string): number | null => (/^[1-9]$/.test(key) ? Number(key) - 1 : key === '0' ? 9 : null);

// ---------------------------------------------------------------------------------------------------------------
// Bước nhảy cho phím tắt (thuần, để test được).

const cycle = <T>(list: readonly T[], cur: T): T => list[(list.indexOf(cur) + 1) % list.length]!;
export const LINE_STEPS = [1, 2, 3, 5, 8, 0] as const;
export const nextLines = (cur: number): number => LINE_STEPS.find((n) => n !== 0 && n > cur) ?? (cur === 0 ? 1 : 0);
export const nextAlign = (cur: Align): Align => cycle(['left', 'center', 'right'] as const, cur === 'justify' ? 'right' : cur);
export const nextShadow = (cur: Shadow): Shadow => cycle(['none', 'soft', 'outline'] as const, cur);
