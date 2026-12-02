// Theme giao diện Admin: Tự động / Sáng / Tối + màu nhấn. Lưu theo trình duyệt (localStorage).
// Áp bằng thuộc tính trên <html>: data-theme="system|dark" (không có = sáng) và data-accent="…".
// Mọi màu trong CSS đi qua biến (--bg, --surface, --accent…) nên đổi theme không cần tải lại trang.

import { useEffect, useRef, useState } from 'react';
import { L } from '../i18n.tsx';

export type ThemeMode = 'system' | 'light' | 'dark';
export type Accent = 'blue' | 'violet' | 'teal' | 'orange' | 'rose';

export const ACCENTS: { id: Accent; vi: string; en: string; swatch: string }[] = [
  { id: 'blue', vi: 'Xanh dương', en: 'Blue', swatch: '#1f6feb' },
  { id: 'violet', vi: 'Tím', en: 'Violet', swatch: '#7c5cf0' },
  { id: 'teal', vi: 'Xanh ngọc', en: 'Teal', swatch: '#0f9d8a' },
  { id: 'orange', vi: 'Cam', en: 'Orange', swatch: '#e2711d' },
  { id: 'rose', vi: 'Hồng', en: 'Rose', swatch: '#e0457b' },
];

interface ThemePrefs {
  mode: ThemeMode;
  accent: Accent;
}

// v2: giao diện mới mặc định SÁNG (xanh dương + cam). Đổi khóa để mọi máy bắt đầu lại từ Sáng.
const KEY = 'openliva.theme.v2';
const DEFAULTS: ThemePrefs = { mode: 'light', accent: 'blue' };

function read(): ThemePrefs {
  try {
    const j = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<ThemePrefs>;
    return {
      mode: j.mode === 'system' || j.mode === 'dark' ? j.mode : 'light',
      accent: ACCENTS.some((a) => a.id === j.accent) ? (j.accent as Accent) : 'blue',
    };
  } catch {
    return DEFAULTS;
  }
}

export function applyTheme(p: ThemePrefs = read()): void {
  const el = document.documentElement;
  // Không có data-theme = sáng (xem styles.css); 'system' mới theo hệ điều hành.
  if (p.mode === 'light') el.removeAttribute('data-theme');
  else el.setAttribute('data-theme', p.mode);
  if (p.accent === 'blue') el.removeAttribute('data-accent');
  else el.setAttribute('data-accent', p.accent);
}

function useTheme(): [ThemePrefs, (patch: Partial<ThemePrefs>) => void] {
  const [prefs, setPrefs] = useState<ThemePrefs>(read);
  const set = (patch: Partial<ThemePrefs>) => {
    setPrefs((cur) => {
      const next = { ...cur, ...patch };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* localStorage bị chặn: vẫn đổi trong phiên này */
      }
      applyTheme(next);
      return next;
    });
  };
  return [prefs, set];
}

const MODES: { id: ThemeMode; vi: string; en: string; glyph: string }[] = [
  { id: 'system', vi: 'Tự động', en: 'Auto', glyph: '◐' },
  { id: 'light', vi: 'Sáng', en: 'Light', glyph: '☀' },
  { id: 'dark', vi: 'Tối', en: 'Dark', glyph: '☾' },
];

/** Nút theme trên thanh trên cùng: bấm mở bảng chọn Sáng/Tối/Tự động + màu nhấn. */
export function ThemeMenu() {
  const [prefs, set] = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const cur = MODES.find((m) => m.id === prefs.mode)!;
  return (
    <div className="theme-menu" ref={ref}>
      <button type="button" className="ghost theme-btn" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)} title={L('Giao diện: sáng / tối, màu nhấn', 'Theme: light / dark, accent colour')}>
        <span aria-hidden="true" className="theme-glyph">{cur.glyph}</span>
        <span className="theme-dot" aria-hidden="true" style={{ background: ACCENTS.find((a) => a.id === prefs.accent)!.swatch }} />
      </button>
      {open && (
        <div className="theme-pop" role="dialog" aria-label={L('Giao diện', 'Theme')}>
          <span className="field-label">{L('Nền', 'Background')}</span>
          <div className="seg wide" role="radiogroup" aria-label={L('Nền', 'Background')}>
            {MODES.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={prefs.mode === m.id} className={prefs.mode === m.id ? 'on' : ''} onClick={() => set({ mode: m.id })}>
                <span aria-hidden="true">{m.glyph}</span> {L(m.vi, m.en)}
              </button>
            ))}
          </div>
          <span className="field-label">{L('Màu nhấn', 'Accent colour')}</span>
          <div className="theme-swatches" role="radiogroup" aria-label={L('Màu nhấn', 'Accent colour')}>
            {ACCENTS.map((a) => (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={prefs.accent === a.id}
                className={`swatch ${prefs.accent === a.id ? 'on' : ''}`}
                style={{ background: a.swatch }}
                title={L(a.vi, a.en)}
                aria-label={L(a.vi, a.en)}
                onClick={() => set({ accent: a.id })}
              />
            ))}
          </div>
          <p className="muted small">{L('Chỉ đổi giao diện điều khiển trên máy này. Màn chiếu và điện thoại khán giả không bị ảnh hưởng.', 'Only changes this control panel on this computer. The screen and audience phones are unaffected.')}</p>
        </div>
      )}
    </div>
  );
}
