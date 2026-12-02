// Phần dùng chung của trang khán giả (Audience.tsx).
import { languageName } from '../../../src/shared/languages.ts';
import { Flag } from '../components/LanguageSelect.tsx';
import { L, useUiLang } from '../i18n.tsx';

export function stateText(state: string): string {
  const m: Record<string, [string, string]> = {
    RUNNING: ['Đang phát', 'Live'],
    PAUSED: ['Tạm ngắt micro', 'Mic paused'],
    STOPPED: ['Không có chương trình', 'Off air'],
    IDLE: ['Không có chương trình', 'Off air'],
    PREPARING: ['Đang chuẩn bị…', 'Starting…'],
    GOOGLE_DISCONNECTED: ['Đang kết nối lại…', 'Reconnecting…'],
    SOURCE_LOST: ['Mất nguồn âm thanh', 'Audio source lost'],
  };
  const v = m[state];
  return v ? L(...v) : state;
}

/** Ô chọn ngôn ngữ của khán giả: cờ + tên theo ngôn ngữ giao diện + tên bản địa. */
export function AudienceLangSelect({ value, targets, onChange, label }: { value: string; targets: string[]; onChange: (l: string) => void; label: string }) {
  const ui = useUiLang();
  if (targets.length < 2) return null;
  return (
    <span className="watch-lang-wrap">
      <Flag lang={value} size={14} />
      <select className="watch-lang" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {targets.map((t) => <option key={t} value={t}>{languageName(t, ui)}</option>)}
      </select>
    </span>
  );
}
