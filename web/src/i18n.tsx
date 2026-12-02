// Song ngữ giao diện: CHỈ Tiếng Việt và English.
// Cách dùng: L('Bắt đầu dịch', 'Start translating') — hai bản đặt cạnh nhau để không bao giờ thiếu bản dịch.
// Đổi ngôn ngữ: setUiLang('en'); gốc ứng dụng gọi useUiLang() nên toàn bộ cây giao diện vẽ lại
// (không remount, nên việc thu âm ở trang Admin không bị ngắt).

import { useSyncExternalStore } from 'react';

export type UiLang = 'vi' | 'en';

const KEY = 'openliva.uiLang';
const subs = new Set<() => void>();

function initial(): UiLang {
  try {
    const q = new URLSearchParams(location.search).get('ui');
    if (q === 'vi' || q === 'en') return q;
    const s = localStorage.getItem(KEY);
    if (s === 'vi' || s === 'en') return s;
  } catch {
    /* localStorage bị chặn: dùng ngôn ngữ trình duyệt */
  }
  return (navigator.language || 'vi').toLowerCase().startsWith('vi') ? 'vi' : 'en';
}

let current: UiLang = initial();
if (typeof document !== 'undefined') document.documentElement.lang = current;

export function L(vi: string, en: string): string {
  return current === 'en' ? en : vi;
}

export function uiLang(): UiLang {
  return current;
}

export function setUiLang(lang: UiLang): void {
  if (lang === current) return;
  current = lang;
  document.documentElement.lang = lang;
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    /* bỏ qua */
  }
  for (const f of subs) f();
}

export function useUiLang(): UiLang {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => current,
  );
}

/** Định dạng số theo ngôn ngữ giao diện (1.234,5 / 1,234.5). */
export function fmtNum(n: number, digits = 0): string {
  return n.toLocaleString(current === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

/** Thông báo lỗi có mã từ server → câu theo ngôn ngữ giao diện. */
export function serverError(body: { error?: string; code?: string } | null | undefined): string {
  switch (body?.code) {
    case 'SESSION_RUNNING':
      return L('Phiên đang chạy. Hãy dừng trước khi bắt đầu phiên mới.', 'A session is already running. Stop it before starting a new one.');
    case 'NO_API_KEY':
      // Server nói rõ thiếu key nhà cung cấp nào (Google, Soniox…) — tiếng Việt dùng nguyên câu đó.
      return L(
        body.error || 'Chưa có API key. Vào mục Cài đặt để dán key (hoặc dùng Chạy thử màn chiếu).',
        'Missing API key for the selected provider(s). Open Settings to paste one (or use Test run).',
      );
    case 'LOCKED_WHILE_RUNNING':
      return L('Đang dịch: hãy Dừng trước khi đổi chế độ hoặc ngôn ngữ.', 'Translating: stop the session before changing mode or languages.');
    case 'INVALID':
      return L('Dữ liệu không hợp lệ: ', 'Invalid data: ') + (body.error ?? '');
    default:
      return body?.error ?? L('Lỗi không rõ', 'Unknown error');
  }
}

/** Nút đổi ngôn ngữ giao diện VI | EN. */
export function LangSwitch({ className = '' }: { className?: string }) {
  const lang = useUiLang();
  return (
    <span className={`ui-lang ${className}`} role="group" aria-label="Language / Ngôn ngữ">
      {(['vi', 'en'] as const).map((l) => (
        <button key={l} type="button" className={lang === l ? 'on' : ''} aria-pressed={lang === l} onClick={() => setUiLang(l)} title={l === 'vi' ? 'Tiếng Việt' : 'English'}>
          {l.toUpperCase()}
        </button>
      ))}
    </span>
  );
}
