import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { LANGUAGES, languageFlag, languageName, languageNative } from '../../../src/shared/languages.ts';
import { L, useUiLang } from '../i18n.tsx';

// Cờ SVG đóng gói sẵn từ gói flag-icons (chạy offline, không phụ thuộc emoji — Windows không vẽ cờ emoji).
const FLAG_URLS = import.meta.glob('../../../node_modules/flag-icons/flags/4x3/*.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const FLAG_BY_CODE = new Map(Object.entries(FLAG_URLS).map(([p, url]) => [p.split('/').pop()!.replace('.svg', ''), url]));

export function Flag({ lang, size = 18 }: { lang: string; size?: number }) {
  const cc = languageFlag(lang);
  const url = cc ? FLAG_BY_CODE.get(cc) : undefined;
  if (!url) return <span className="flag flag-none" style={{ width: size * 1.333, height: size }} aria-hidden="true" />;
  return <img className="flag" src={url} alt="" width={Math.round(size * 1.333)} height={size} loading="lazy" decoding="async" aria-hidden="true" />;
}

/** Bỏ dấu để gõ "tieng nhat" vẫn tìm ra "Tiếng Nhật". */
function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

export interface LanguageOption {
  code: string;
  label?: string;
}

/**
 * Ô chọn ngôn ngữ có tìm kiếm (combobox chuẩn ARIA): gõ để lọc theo tên Việt/Anh/bản địa/mã,
 * ↑/↓ để di chuyển, Enter để chọn, Esc để đóng. Có cờ cho mỗi ngôn ngữ.
 */
export function LanguageSelect({
  value,
  onChange,
  exclude = [],
  placeholder,
  disabled,
  allowAuto,
  ariaLabel,
  clearOnSelect,
}: {
  value: string | null;
  onChange: (code: string) => void;
  exclude?: string[];
  placeholder?: string;
  disabled?: boolean;
  /** Thêm lựa chọn "Tự nhận" (giá trị 'auto'). */
  allowAuto?: boolean;
  ariaLabel: string;
  /** Sau khi chọn thì trả ô về trống (dùng cho nút "Thêm ngôn ngữ"). */
  clearOnSelect?: boolean;
}) {
  const ui = useUiLang();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const options = useMemo(() => {
    const q = fold(query.trim());
    const all = [
      ...(allowAuto ? [{ code: 'auto', name: L('Tự nhận ngôn ngữ', 'Auto-detect'), alt: 'auto detect tu nhan', native: '' }] : []),
      ...LANGUAGES.filter((l) => !exclude.includes(l.code)).map((l) => ({
        code: l.code,
        name: languageName(l.code, ui),
        alt: `${l.vi} ${l.en} ${languageNative(l.code) ?? ''} ${l.code}`,
        native: languageNative(l.code) ?? '',
      })),
    ];
    if (!q) return all;
    // Khớp đầu từ xếp trước, khớp giữa xếp sau.
    const scored = all
      .map((o) => {
        const hay = fold(`${o.name} ${o.alt}`);
        const idx = hay.indexOf(q);
        if (idx < 0) return null;
        const wordStart = idx === 0 || hay[idx - 1] === ' ' || hay[idx - 1] === '(';
        return { o, score: (fold(o.code) === q ? 0 : wordStart ? 1 : 2) * 1000 + idx };
      })
      .filter((x): x is { o: (typeof all)[number]; score: number } => !!x)
      .sort((a, b) => a.score - b.score);
    return scored.map((s) => s.o);
  }, [query, exclude, allowAuto, ui]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDoc);
    return () => document.removeEventListener('pointerdown', onDoc);
  }, [open]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const choose = (code: string) => {
    onChange(code);
    setOpen(false);
    setQuery('');
    if (!clearOnSelect) inputRef.current?.blur();
  };

  const current = value && value !== 'auto' ? value : null;
  const currentLabel = value === 'auto' ? L('Tự nhận ngôn ngữ', 'Auto-detect') : current ? languageName(current, ui) : '';

  return (
    <div ref={rootRef} className={`lang-select ${open ? 'open' : ''} ${disabled ? 'disabled' : ''}`}>
      <div className="lang-select-control" onClick={() => !disabled && (setOpen(true), inputRef.current?.focus())}>
        {!clearOnSelect && current && !query && <Flag lang={current} />}
        {!clearOnSelect && value === 'auto' && !query && <span className="flag-auto" aria-hidden="true">✦</span>}
        <input
          ref={inputRef}
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${listId}-${options[active]!.code}` : undefined}
          disabled={disabled}
          value={query}
          placeholder={clearOnSelect ? (placeholder ?? '') : currentLabel || placeholder}
          className={!clearOnSelect && currentLabel && !query ? 'has-value' : ''}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(options.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const o = options[active];
              if (open && o) choose(o.code);
            } else if (e.key === 'Escape') {
              setOpen(false);
              setQuery('');
            }
          }}
        />
        <span className="lang-select-caret" aria-hidden="true">▾</span>
      </div>
      {open && !disabled && (
        <ul ref={listRef} id={listId} role="listbox" className="lang-select-list">
          {options.length === 0 && <li className="lang-select-empty">{L('Không tìm thấy ngôn ngữ', 'No matching language')}</li>}
          {options.map((o, i) => (
            <li
              key={o.code}
              id={`${listId}-${o.code}`}
              role="option"
              data-i={i}
              aria-selected={o.code === value}
              className={`${i === active ? 'active' : ''} ${o.code === value ? 'selected' : ''}`}
              onPointerEnter={() => setActive(i)}
              onPointerDown={(e) => {
                e.preventDefault();
                choose(o.code);
              }}
            >
              {o.code === 'auto' ? <span className="flag-auto" aria-hidden="true">✦</span> : <Flag lang={o.code} />}
              <span className="ls-name">{o.name}</span>
              {o.native && o.native !== o.name && <span className="ls-native">{o.native}</span>}
              <code className="ls-code">{o.code}</code>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
