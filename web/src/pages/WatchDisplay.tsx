// Bảng "Trình chiếu" của tab Đọc phụ đề: lề, chữ, màu, ẩn/hiện, mẫu nhanh (kèm hình), mẫu riêng, phím tắt 1 ký tự.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { L, uiLang } from '../i18n.tsx';
import {
  DEFAULT_DISPLAY,
  DISPLAY_PRESETS,
  FONT_CHOICES,
  MAX_USER_PRESETS,
  STORAGE_KEY,
  URL_PARAM,
  USER_PRESETS_KEY,
  decodeDisplay,
  encodeDisplay,
  nextAlign,
  nextLines,
  nextShadow,
  presetIndexOfKey,
  presetKey,
  presetValue,
  sameDisplay,
  sanitizeDisplay,
  sanitizeUserPresets,
  type UserPreset,
  type WatchDisplay,
} from '../lib/watchDisplay.ts';

function readJson<T>(key: string, parse: (v: unknown) => T, fallback: T): T {
  try {
    const s = localStorage.getItem(key);
    return s ? parse(JSON.parse(s)) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, v: unknown): void {
  try {
    const s = JSON.stringify(v);
    if (localStorage.getItem(key) !== s) localStorage.setItem(key, s);
  } catch {
    /* chế độ riêng tư: vẫn dùng được trong phiên */
  }
}
/** Nghe thay đổi từ cửa sổ khác (sự kiện storage chỉ bắn ở các cửa sổ KHÁC cửa sổ vừa ghi). */
function useStorageSync(key: string, enabled: boolean, onValue: (raw: unknown) => void): void {
  const cb = useRef(onValue);
  cb.current = onValue;
  useEffect(() => {
    if (!enabled) return;
    const on = (e: StorageEvent) => {
      if (e.key !== key) return;
      try {
        cb.current(e.newValue ? JSON.parse(e.newValue) : null);
      } catch {
        /* bỏ qua giá trị hỏng */
      }
    };
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, [key, enabled]);
}

/**
 * Cài đặt hiển thị của cửa sổ này. Không có ?display= → lưu localStorage và chạy theo các cửa sổ /watch khác
 * trên cùng máy (chỉnh ở laptop, máy chiếu đổi theo). Có ?display= → cửa sổ được ghim, chỉ ghi lại vào đường dẫn.
 * Có hoàn tác (phím Z): kéo liên tục cùng một thanh trượt chỉ tính một bước.
 */
export function useWatchDisplay() {
  const pinnedAtStart = useMemo(() => {
    const p = new URLSearchParams(location.search).get(URL_PARAM);
    return p ? decodeDisplay(p) : null;
  }, []);
  const [pinned, setPinned] = useState(pinnedAtStart !== null);
  const [d, setD] = useState<WatchDisplay>(() => pinnedAtStart ?? readJson(STORAGE_KEY, sanitizeDisplay, DEFAULT_DISPLAY));
  const cur = useRef(d);
  cur.current = d;
  const undoStack = useRef<{ stack: WatchDisplay[]; at: number; key: string | null }>({ stack: [], at: 0, key: null });

  useEffect(() => {
    if (!pinned) return writeJson(STORAGE_KEY, d);
    const u = new URL(location.href);
    u.searchParams.set(URL_PARAM, encodeDisplay(d));
    history.replaceState(null, '', u);
  }, [d, pinned]);
  useStorageSync(STORAGE_KEY, !pinned, (raw) => setD(raw ? sanitizeDisplay(raw) : DEFAULT_DISPLAY));

  /** mergeKey: kéo cùng một ô (vd. thanh cỡ chữ) trong 0,7 s thì gộp một bước hoàn tác; phím tắt/mẫu luôn là bước riêng. */
  const commit = (next: WatchDisplay, mergeKey: string | null = null) => {
    const prev = cur.current;
    if (sameDisplay(prev, next)) return;
    const u = undoStack.current;
    const now = Date.now();
    if (!(mergeKey && mergeKey === u.key && now - u.at < 700)) {
      u.stack.push(prev);
      if (u.stack.length > 40) u.stack.shift();
    }
    u.at = now;
    u.key = mergeKey;
    cur.current = next;
    setD(next);
  };
  /** Từ ô điều khiển trong bảng (gộp khi kéo). Phím tắt dùng hotkey() để mỗi lần bấm là một bước hoàn tác. */
  const update = (patch: Partial<WatchDisplay>) => commit(sanitizeDisplay({ ...cur.current, ...patch }), Object.keys(patch).sort().join(','));
  const hotkey = (patch: Partial<WatchDisplay>) => commit(sanitizeDisplay({ ...cur.current, ...patch }));
  const replace = (next: WatchDisplay) => commit(sanitizeDisplay(next));
  const undo = (): boolean => {
    const prev = undoStack.current.stack.pop();
    if (!prev) return false;
    undoStack.current.key = null;
    cur.current = prev;
    setD(prev);
    return true;
  };
  const unpin = () => {
    const u = new URL(location.href);
    u.searchParams.delete(URL_PARAM);
    history.replaceState(null, '', u);
    setPinned(false);
  };
  return { d, update, hotkey, replace, undo, pinned, unpin };
}
export type DisplayCtl = ReturnType<typeof useWatchDisplay>;

/** Mẫu có sẵn + mẫu người dùng tự lưu, theo đúng thứ tự phím số 1…9, 0. */
export type PresetItem = { id: string; name: string; value: WatchDisplay; user: boolean };

export function useUserPresets() {
  const [list, setList] = useState<UserPreset[]>(() => readJson(USER_PRESETS_KEY, sanitizeUserPresets, []));
  useEffect(() => writeJson(USER_PRESETS_KEY, list), [list]);
  useStorageSync(USER_PRESETS_KEY, true, (raw) => setList(sanitizeUserPresets(raw)));
  const save = (name: string, value: WatchDisplay) =>
    setList((l) => [...l, { id: `u${Date.now().toString(36)}`, name: name.trim().slice(0, 40), value }].slice(0, MAX_USER_PRESETS));
  const overwrite = (id: string, value: WatchDisplay) => setList((l) => l.map((p) => (p.id === id ? { ...p, value } : p)));
  const rename = (id: string, name: string) => setList((l) => l.map((p) => (p.id === id && name.trim() ? { ...p, name: name.trim().slice(0, 40) } : p)));
  const remove = (id: string) => setList((l) => l.filter((p) => p.id !== id));
  const all: PresetItem[] = [
    ...DISPLAY_PRESETS.map((p) => ({ id: p.id, name: L(p.vi, p.en), value: presetValue(p.id), user: false })),
    ...list.map((p) => ({ id: p.id, name: p.name, value: p.value, user: true })),
  ];
  return { list, all, save, overwrite, rename, remove };
}
export type PresetsCtl = ReturnType<typeof useUserPresets>;

export function toggleFullscreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  else void document.documentElement.requestFullscreen?.().catch(() => undefined);
}

// ---------------------------------------------------------------------------------------------------------------
// Phím tắt 1 ký tự (trang chỉ để xem nên không sợ đụng ô nhập; vẫn bỏ qua khi đang gõ trong ô của bảng cài đặt).

export type PanelTab = 'presets' | 'show' | 'margins' | 'text' | 'colors' | 'keys';

export const HOTKEYS: { keys: string; vi: string; en: string }[] = [
  { keys: 'C', vi: 'Mở / đóng cài đặt', en: 'Open / close settings' },
  { keys: '1 … 9, 0', vi: 'Chọn mẫu theo số (cả mẫu bạn lưu)', en: 'Pick preset by number (incl. yours)' },
  { keys: 'H', vi: 'Ẩn / hiện giao diện (thanh trên, tab, chân trang)', en: 'Hide / show page chrome' },
  { keys: 'F', vi: 'Toàn màn hình', en: 'Fullscreen' },
  { keys: '+  −', vi: 'Cỡ chữ to / nhỏ', en: 'Text larger / smaller' },
  { keys: '[  ]', vi: 'Lề hai bên hẹp / rộng', en: 'Side margins narrower / wider' },
  { keys: 'A', vi: 'Canh lề: trái → giữa → phải', en: 'Align: left → center → right' },
  { keys: 'B', vi: 'Chữ dồn xuống đáy / chảy từ trên', en: 'Stick to bottom / flow from top' },
  { keys: 'L', vi: 'Số dòng: 1 → 2 → 3 → 5 → 8 → tất cả', en: 'Lines: 1 → 2 → 3 → 5 → 8 → all' },
  { keys: 'I', vi: 'Đảo màu nền ↔ chữ', en: 'Swap background ↔ text colour' },
  { keys: 'O', vi: 'Viền / bóng chữ', en: 'Outline / shadow' },
  { keys: 'U', vi: 'VIẾT HOA', en: 'ALL CAPS' },
  { keys: 'P', vi: 'Hiện / ẩn dòng đang nói dở', en: 'Show / hide in-progress line' },
  { keys: 'Z', vi: 'Hoàn tác', en: 'Undo' },
  { keys: '?', vi: 'Xem bảng phím tắt', en: 'Show this list' },
  { keys: 'Esc', vi: 'Đóng cài đặt', en: 'Close settings' },
];

function themeColor(name: '--bg' | '--text', fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
}

export function useDisplayHotkeys(opts: {
  enabled: boolean;
  ctl: DisplayCtl;
  presets: PresetsCtl;
  panelOpen: boolean;
  openPanel: (tab?: PanelTab) => void;
  closePanel: () => void;
  flash: (msg: string) => void;
}): void {
  const o = useRef(opts);
  o.current = opts;
  useEffect(() => {
    if (!opts.enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey || (e.repeat && !'+=-_[]'.includes(e.key))) return;
      if (t && (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable)) {
        if (e.key === 'Escape') t.blur();
        return;
      }
      const { ctl, presets, panelOpen, openPanel, closePanel, flash } = o.current;
      const d = ctl.d;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const on = (b: boolean) => (b ? L('bật', 'on') : L('tắt', 'off'));
      const idx = presetIndexOfKey(k);
      if (idx !== null) {
        const p = presets.all[idx];
        if (!p) return flash(L(`Chưa có mẫu số ${k}`, `No preset ${k}`));
        ctl.replace(p.value);
        flash(`${k} · ${p.name}`);
      } else if (k === 'c') {
        if (panelOpen) closePanel();
        else openPanel();
      }
      else if (k === 'Escape') closePanel();
      else if (k === '?' || k === '/') openPanel('keys');
      else if (k === 'h') {
        const hide = !d.hideHeader;
        ctl.hotkey({ hideHeader: hide, hideTabs: hide, hideFooter: hide });
        flash(hide ? L('Đã ẩn giao diện — H để hiện lại', 'Chrome hidden — H to show') : L('Hiện giao diện', 'Chrome shown'));
      } else if (k === 'f') toggleFullscreen();
      else if (k === '+' || k === '=') {
        ctl.hotkey({ fontSize: d.fontSize + 4 });
        flash(`${L('Cỡ chữ', 'Size')} ${Math.min(240, d.fontSize + 4)} px`);
      } else if (k === '-' || k === '_') {
        ctl.hotkey({ fontSize: d.fontSize - 4 });
        flash(`${L('Cỡ chữ', 'Size')} ${Math.max(10, d.fontSize - 4)} px`);
      } else if (k === '[' || k === ']') {
        const step = k === ']' ? 20 : -20;
        ctl.hotkey({ marginLeft: d.marginLeft + step, marginRight: d.marginRight + step });
        flash(`${L('Lề hai bên', 'Side margins')} ${Math.max(0, d.marginLeft + step)} px`);
      } else if (k === 'a') {
        const a = nextAlign(d.align);
        ctl.hotkey({ align: a });
        flash(`${L('Canh lề', 'Align')}: ${{ left: L('trái', 'left'), center: L('giữa', 'center'), right: L('phải', 'right'), justify: '' }[a]}`);
      } else if (k === 'b') {
        const a = d.anchor === 'bottom' ? 'top' : 'bottom';
        ctl.hotkey({ anchor: a });
        flash(a === 'bottom' ? L('Chữ dồn xuống đáy', 'Stick to bottom') : L('Chữ chảy từ trên', 'Flow from top'));
      } else if (k === 'l') {
        const n = nextLines(d.lines);
        ctl.hotkey({ lines: n });
        flash(n ? L(`${n} dòng`, `${n} line(s)`) : L('Hiện tất cả các dòng', 'All lines'));
      } else if (k === 'i') {
        ctl.hotkey({ bgColor: d.textColor ?? themeColor('--text', '#ffffff'), textColor: d.bgColor ?? themeColor('--bg', '#000000') });
        flash(L('Đã đảo màu nền ↔ chữ', 'Colours swapped'));
      } else if (k === 'o') {
        const s = nextShadow(d.shadow);
        ctl.hotkey({ shadow: s });
        flash(`${L('Viền chữ', 'Outline')}: ${{ none: L('không', 'none'), soft: L('bóng mờ', 'soft'), outline: L('viền đen', 'outline') }[s]}`);
      } else if (k === 'u') {
        ctl.hotkey({ uppercase: !d.uppercase });
        flash(`${L('Viết hoa', 'All caps')}: ${on(!d.uppercase)}`);
      } else if (k === 'p') {
        ctl.hotkey({ showPartial: !d.showPartial });
        flash(`${L('Dòng đang nói dở', 'In-progress line')}: ${on(!d.showPartial)}`);
      } else if (k === 'z') flash(ctl.undo() ? L('Đã hoàn tác', 'Undone') : L('Không còn gì để hoàn tác', 'Nothing to undo'));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [opts.enabled]);
}

// ---------------------------------------------------------------------------------------------------------------
// Hình minh hoạ mẫu: dựng thu nhỏ bằng HTML/CSS đúng tỉ lệ cửa sổ hiện tại (không dùng ảnh).

const SAMPLE_VI = ['Kính thưa quý vị,', 'hôm nay chúng ta bàn về', 'phẫu thuật tim ít xâm lấn', 'và kết quả sau 5 năm.'];
const SAMPLE_EN = ['Dear colleagues,', 'today we discuss', 'minimally invasive surgery', 'and five-year results.'];

export function PresetThumb({ d }: { d: WatchDisplay }) {
  // Quy về màn 1280 px; chữ phóng 1,6× để hình nhỏ vẫn đọc được (là hình minh hoạ, lề vẫn đúng tỉ lệ).
  const ref = 1280;
  const pct = (px: number) => `${(px / ref) * 100}cqw`;
  const big = (px: number) => `${((px * 1.6) / ref) * 100}cqw`;
  const sample = uiLang() === 'vi' ? SAMPLE_VI : SAMPLE_EN;
  const n = d.lines > 0 ? Math.min(d.lines, 4) : 4;
  const lines = sample.slice(-n);
  const chrome = !d.hideHeader;
  const style: CSSProperties = {
    background: d.bgColor ?? 'var(--bg)',
    padding: `${chrome ? `max(11%, ${pct(d.marginTop)})` : pct(d.marginTop)} ${pct(d.marginRight)} ${pct(d.marginBottom)} ${pct(d.marginLeft)}`,
    justifyContent: d.anchor === 'bottom' ? 'flex-end' : 'flex-start',
    alignItems: 'center',
  };
  const body: CSSProperties = {
    width: '100%',
    maxWidth: d.maxWidth > 0 ? pct(d.maxWidth) : undefined,
    fontFamily: d.fontFamily.trim() || undefined,
    fontSize: `max(6px, ${big(d.fontSize)})`,
    lineHeight: d.lineHeight,
    display: 'flex',
    flexDirection: 'column',
    gap: big(d.gap),
    textAlign: d.align,
    textTransform: d.uppercase ? 'uppercase' : 'none',
    letterSpacing: pct(d.letterSpacing),
    textShadow: d.shadow === 'outline' ? '0 0 1px #000, 0 0 1px #000' : d.shadow === 'soft' ? '0 0.05em 0.15em rgb(0 0 0 / .7)' : 'none',
  };
  return (
    <div className="wd-thumb" style={style} aria-hidden="true">
      {chrome && <div className="wd-thumb-bar" />}
      <div style={body}>
        {lines.map((t, i) => {
          const latest = i === lines.length - 1;
          return (
            <div
              key={i}
              style={{
                color: latest ? (d.textColor ?? 'var(--text)') : (d.oldColor ?? 'var(--muted)'),
                opacity: latest ? 1 : d.oldOpacity,
                fontSize: latest ? '1em' : `${d.oldScale / 100}em`,
                fontWeight: latest && d.latestBold ? Math.max(600, d.fontWeight) : d.fontWeight,
              }}
            >
              {t}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Ô điều khiển nhỏ.

function Num(props: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  const { label, value, min, max, step = 1, unit, onChange } = props;
  const set = (s: string) => {
    const n = Number(s);
    if (s !== '' && Number.isFinite(n)) onChange(n);
  };
  return (
    <label className="wd-row">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(e.target.value)} />
      <input type="number" min={min} max={max} step={step} value={value} onChange={(e) => set(e.target.value)} />
      <small>{unit ?? ''}</small>
    </label>
  );
}
function Check({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="wd-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> <span>{label}</span>
      {hint && <kbd>{hint}</kbd>}
    </label>
  );
}
function Color({ label, value, fallback, onChange }: { label: string; value: string | null; fallback: string; onChange: (v: string | null) => void }) {
  return (
    <label className="wd-row wd-color">
      <span>{label}</span>
      <input type="color" value={value ?? fallback} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className={value ? 'chip' : 'chip on'} onClick={() => onChange(null)} title={L('Theo giao diện sáng/tối', 'Follow light/dark theme')}>
        {L('Tự động', 'Auto')}
      </button>
    </label>
  );
}
function Seg<T extends string>({ value, options, onChange, label, hint }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string; hint?: string }) {
  return (
    <div className="wd-row wd-seg" role="radiogroup" aria-label={label}>
      <span>{label} {hint && <kbd>{hint}</kbd>}</span>
      <div>
        {options.map(([v, text]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'chip on' : 'chip'} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

const SWATCHES = ['#000000', '#ffffff', '#101418', '#0b1f3a', '#ffe680', '#00b140', '#0047bb', '#ff00ff'];

// ---------------------------------------------------------------------------------------------------------------

export function WatchDisplayPanel(props: { ctl: DisplayCtl; presets: PresetsCtl; tab: PanelTab; onTab: (t: PanelTab) => void; onClose: () => void; flash: (m: string) => void }) {
  const { ctl, presets, tab, onTab, onClose, flash } = props;
  const { d, update, replace, pinned, unpin } = ctl;
  const tabs: [PanelTab, string][] = [
    ['presets', L('Mẫu', 'Presets')],
    ['show', L('Hiển thị', 'Layout')],
    ['margins', L('Lề', 'Margins')],
    ['text', L('Chữ', 'Text')],
    ['colors', L('Màu', 'Colours')],
    ['keys', L('Phím tắt', 'Keys')],
  ];
  return (
    <>
      {/* Bấm ra ngoài bảng là đóng (lớp trong suốt: vẫn nhìn thấy phụ đề đổi trực tiếp phía sau). */}
      <div className="wd-backdrop" onPointerDown={onClose} />
      <aside className="wd-panel" role="dialog" aria-label={L('Cài đặt trình chiếu', 'Display settings')}>
        <div className="wd-panel-head">
          <strong>{L('Trình chiếu', 'Display')}</strong>
          <span className="muted small">{L('C để đóng', 'C to close')}</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={L('Đóng', 'Close')}>✕</button>
        </div>
        <nav className="wd-tabs" role="tablist">
          {tabs.map(([id, text]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => onTab(id)}>{text}</button>
          ))}
        </nav>
        <div className="wd-body" role="tabpanel">
          {tab === 'presets' && <PresetsTab ctl={ctl} presets={presets} flash={flash} />}
          {tab === 'show' && (
            <>
              <h4>{L('Ẩn / hiện', 'Show / hide')}</h4>
              <Check label={L('Ẩn thanh trên (logo, ngôn ngữ, trạng thái)', 'Hide top bar (logo, language, status)')} hint="H" checked={d.hideHeader} onChange={(v) => update({ hideHeader: v })} />
              <Check label={L('Ẩn thanh chọn Nghe / Đọc', 'Hide Listen / Read tabs')} checked={d.hideTabs} onChange={(v) => update({ hideTabs: v })} />
              <Check label={L('Ẩn chân trang', 'Hide footer')} checked={d.hideFooter} onChange={(v) => update({ hideFooter: v })} />
              <Check label={L('Ẩn con trỏ chuột khi đứng yên', 'Hide idle mouse cursor')} checked={d.hideCursor} onChange={(v) => update({ hideCursor: v })} />
              <Check label={L('Hiện dòng đang nói dở (in nghiêng)', 'Show in-progress line (italic)')} hint="P" checked={d.showPartial} onChange={(v) => update({ showPartial: v })} />
              <h4>{L('Bố cục', 'Layout')}</h4>
              <Seg label={L('Vị trí chữ', 'Text position')} hint="B" value={d.anchor} onChange={(v) => update({ anchor: v })}
                options={[['top', L('Chảy từ trên', 'Flow from top')], ['bottom', L('Dồn xuống đáy', 'Stick to bottom')]]} />
              <Num label={L('Số dòng hiện (0 = tất cả)', 'Lines shown (0 = all)')} value={d.lines} min={0} max={20} onChange={(v) => update({ lines: v })} />
              <Seg label={L('Canh lề chữ', 'Alignment')} hint="A" value={d.align} onChange={(v) => update({ align: v })}
                options={[['left', L('Trái', 'Left')], ['center', L('Giữa', 'Center')], ['right', L('Phải', 'Right')], ['justify', L('Đều', 'Justify')]]} />
              <h4>{L('Màn hình', 'Screen')}</h4>
              <ScreenActions ctl={ctl} flash={flash} />
              <p className="muted small">
                {pinned
                  ? L('Cửa sổ này GHIM cài đặt theo đường dẫn (không chạy theo cửa sổ khác).', 'This window is PINNED to the settings in its link (not synced).')
                  : L('Cài đặt lưu trên máy và đồng bộ ngay sang mọi cửa sổ phụ đề khác — chỉnh ở laptop, máy chiếu đổi theo.', 'Saved on this computer and synced live to every other captions window.')}{' '}
                {pinned && <button type="button" className="link" onClick={unpin}>{L('Bỏ ghim', 'Unpin')}</button>}
              </p>
            </>
          )}
          {tab === 'margins' && (
            <>
              <MarginDiagram d={d} />
              <Num label={L('Trên', 'Top')} value={d.marginTop} min={0} max={600} unit="px" onChange={(v) => update({ marginTop: v })} />
              <Num label={L('Dưới', 'Bottom')} value={d.marginBottom} min={0} max={600} unit="px" onChange={(v) => update({ marginBottom: v })} />
              <Num label={L('Trái', 'Left')} value={d.marginLeft} min={0} max={600} unit="px" onChange={(v) => update({ marginLeft: v })} />
              <Num label={L('Phải', 'Right')} value={d.marginRight} min={0} max={600} unit="px" onChange={(v) => update({ marginRight: v })} />
              <div className="wd-chips">
                <span className="muted small">{L('Cả bốn lề:', 'All four:')}</span>
                {[0, 16, 40, 80, 120].map((m) => (
                  <button key={m} type="button" className="chip" onClick={() => update({ marginTop: m, marginRight: m, marginBottom: m, marginLeft: m })}>{m}</button>
                ))}
              </div>
              <Num label={L('Bề ngang chữ tối đa (0 = hết màn)', 'Max text width (0 = full)')} value={d.maxWidth} min={0} max={3000} step={10} unit="px" onChange={(v) => update({ maxWidth: v })} />
              <p className="muted small">{L('Phím [ ] thu hẹp / nới rộng lề hai bên.', 'Keys [ ] narrow / widen side margins.')}</p>
            </>
          )}
          {tab === 'text' && <TextTab ctl={ctl} />}
          {tab === 'colors' && (
            <>
              <Color label={L('Nền', 'Background')} value={d.bgColor} fallback="#000000" onChange={(v) => update({ bgColor: v })} />
              <div className="wd-swatches">
                {SWATCHES.map((c) => <button key={c} type="button" className={`swatch ${d.bgColor === c ? 'on' : ''}`} style={{ background: c }} title={c} onClick={() => update({ bgColor: c })} />)}
              </div>
              <Color label={L('Chữ dòng mới', 'Latest line')} value={d.textColor} fallback="#ffffff" onChange={(v) => update({ textColor: v })} />
              <div className="wd-swatches">
                {SWATCHES.map((c) => <button key={c} type="button" className={`swatch ${d.textColor === c ? 'on' : ''}`} style={{ background: c }} title={c} onClick={() => update({ textColor: c })} />)}
              </div>
              <Color label={L('Chữ dòng cũ', 'Older lines')} value={d.oldColor} fallback="#aaaaaa" onChange={(v) => update({ oldColor: v })} />
              <Num label={L('Độ đậm dòng cũ', 'Older lines opacity')} value={d.oldOpacity} min={0.1} max={1} step={0.05} onChange={(v) => update({ oldOpacity: v })} />
              <Num label={L('Cỡ dòng cũ', 'Older lines size')} value={d.oldScale} min={30} max={100} step={5} unit="%" onChange={(v) => update({ oldScale: v })} />
              <div className="wd-actions">
                <button type="button" className="ghost" onClick={() => replace({ ...d, bgColor: null, textColor: null, oldColor: null })}>↺ {L('Màu theo giao diện', 'Theme colours')}</button>
              </div>
              <p className="muted small">{L('Phím I đảo màu nền ↔ chữ.', 'Key I swaps background ↔ text.')}</p>
            </>
          )}
          {tab === 'keys' && (
            <table className="wd-keys">
              <tbody>
                {HOTKEYS.map((h) => (
                  <tr key={h.keys}><td><kbd>{h.keys}</kbd></td><td>{L(h.vi, h.en)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </aside>
    </>
  );
}

function ScreenActions({ ctl, flash }: { ctl: DisplayCtl; flash: (m: string) => void }) {
  const copyLink = async () => {
    const u = new URL(location.href);
    u.searchParams.set(URL_PARAM, encodeDisplay(ctl.d));
    try {
      await navigator.clipboard.writeText(u.toString());
      flash(L('Đã chép đường dẫn kèm cài đặt', 'Link with settings copied'));
    } catch {
      window.prompt(L('Chép đường dẫn này:', 'Copy this link:'), u.toString());
    }
  };
  const openWindow = () => {
    const u = new URL(location.href);
    u.searchParams.delete(URL_PARAM);
    window.open(u.toString(), '_blank', 'popup,width=1280,height=720');
  };
  return (
    <div className="wd-actions">
      <button type="button" onClick={toggleFullscreen}>⛶ {L('Toàn màn hình', 'Fullscreen')} <kbd>F</kbd></button>
      <button type="button" className="ghost" onClick={openWindow}>🗗 {L('Mở cửa sổ trình chiếu', 'Open display window')}</button>
      <button type="button" className="ghost" onClick={() => void copyLink()}>🔗 {L('Chép đường dẫn kèm cài đặt', 'Copy link with settings')}</button>
      <button type="button" className="ghost" onClick={() => ctl.replace(DEFAULT_DISPLAY)}>↺ {L('Về mặc định', 'Reset')}</button>
    </div>
  );
}

function MarginDiagram({ d }: { d: WatchDisplay }) {
  const ref = Math.max(360, window.innerWidth || 1280);
  const p = (px: number) => `${Math.min(45, (px / ref) * 100)}%`;
  return (
    <div className="wd-margin-fig" aria-hidden="true">
      <div className="wd-margin-in" style={{ top: p(d.marginTop * 16 / 9), bottom: p(d.marginBottom * 16 / 9), left: p(d.marginLeft), right: p(d.marginRight) }}>
        <span>{L('Vùng chữ', 'Text area')}</span>
      </div>
    </div>
  );
}

function TextTab({ ctl }: { ctl: DisplayCtl }) {
  const { d, update } = ctl;
  const customFont = d.fontFamily !== '' && !FONT_CHOICES.some((f) => f.value === d.fontFamily);
  return (
    <>
      <label className="wd-row wd-wide">
        <span>{L('Phông chữ', 'Font')}</span>
        <select value={customFont ? '__custom' : d.fontFamily} onChange={(e) => update({ fontFamily: e.target.value === '__custom' ? 'Arial' : e.target.value })}>
          {FONT_CHOICES.map((f) => <option key={f.label} value={f.value} style={{ fontFamily: f.value || undefined }}>{f.label}</option>)}
          <option value="__custom">{L('Phông khác (gõ tên)…', 'Other font (type name)…')}</option>
        </select>
      </label>
      {customFont && (
        <label className="wd-row wd-wide">
          <span>{L('Tên phông đã cài trên máy', 'Installed font name')}</span>
          <input type="text" value={d.fontFamily} onChange={(e) => update({ fontFamily: e.target.value })} placeholder="Arial" />
        </label>
      )}
      <Num label={L('Cỡ chữ  (+ / −)', 'Size  (+ / −)')} value={d.fontSize} min={12} max={160} unit="px" onChange={(v) => update({ fontSize: v })} />
      <Num label={L('Độ đậm', 'Weight')} value={d.fontWeight} min={100} max={900} step={100} onChange={(v) => update({ fontWeight: v })} />
      <Check label={L('Dòng mới nhất in đậm', 'Latest line bold')} checked={d.latestBold} onChange={(v) => update({ latestBold: v })} />
      <Num label={L('Giãn dòng', 'Line height')} value={d.lineHeight} min={0.9} max={2.5} step={0.05} onChange={(v) => update({ lineHeight: v })} />
      <Num label={L('Khoảng cách giữa câu', 'Gap between lines')} value={d.gap} min={0} max={120} unit="px" onChange={(v) => update({ gap: v })} />
      <Num label={L('Giãn chữ', 'Letter spacing')} value={d.letterSpacing} min={-3} max={10} step={0.5} unit="px" onChange={(v) => update({ letterSpacing: v })} />
      <Check label={L('VIẾT HOA TOÀN BỘ', 'ALL CAPS')} hint="U" checked={d.uppercase} onChange={(v) => update({ uppercase: v })} />
      <Seg label={L('Viền / bóng chữ', 'Outline / shadow')} hint="O" value={d.shadow} onChange={(v) => update({ shadow: v })}
        options={[['none', L('Không', 'None')], ['soft', L('Bóng mờ', 'Soft')], ['outline', L('Viền đen', 'Outline')]]} />
    </>
  );
}

function PresetsTab({ ctl, presets, flash }: { ctl: DisplayCtl; presets: PresetsCtl; flash: (m: string) => void }) {
  const [name, setName] = useState('');
  const full = presets.list.length >= MAX_USER_PRESETS;
  const saveNew = () => {
    const n = name.trim() || L(`Mẫu của tôi ${presets.list.length + 1}`, `My preset ${presets.list.length + 1}`);
    presets.save(n, ctl.d);
    setName('');
    const k = presetKey(presets.all.length);
    flash(k ? L(`Đã lưu “${n}” — phím ${k}`, `Saved “${n}” — key ${k}`) : L(`Đã lưu “${n}”`, `Saved “${n}”`));
  };
  return (
    <>
      <p className="muted small">{L('Bấm để áp dụng, hoặc nhấn phím số ngay trên trang (không cần mở bảng này).', 'Click to apply, or press the number key on the page (no need to open this panel).')}</p>
      <div className="wd-presets">
        {presets.all.map((p, i) => {
          const key = presetKey(i);
          const active = sameDisplay(p.value, ctl.d);
          return (
            <div key={p.id} className={`wd-preset ${active ? 'on' : ''}`}>
              <button type="button" className="wd-preset-pick" onClick={() => { ctl.replace(p.value); flash(`${key ?? ''} · ${p.name}`); }} aria-pressed={active}>
                <PresetThumb d={p.value} />
                <span className="wd-preset-name">{key && <kbd>{key}</kbd>} {p.name}</span>
              </button>
              {p.user && (
                <div className="wd-preset-tools">
                  <button type="button" className="chip" title={L('Ghi đè bằng cài đặt hiện tại', 'Overwrite with current settings')} onClick={() => { presets.overwrite(p.id, ctl.d); flash(L(`Đã cập nhật “${p.name}”`, `Updated “${p.name}”`)); }}>⤓</button>
                  <button type="button" className="chip" title={L('Đổi tên', 'Rename')} onClick={() => { const n = window.prompt(L('Tên mới:', 'New name:'), p.name); if (n) presets.rename(p.id, n); }}>✎</button>
                  <button type="button" className="chip" title={L('Xoá', 'Delete')} onClick={() => { if (window.confirm(L(`Xoá mẫu “${p.name}”?`, `Delete “${p.name}”?`))) presets.remove(p.id); }}>🗑</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <h4>{L('Lưu cài đặt hiện tại thành mẫu của bạn', 'Save current settings as your preset')}</h4>
      <form className="wd-save" onSubmit={(e) => { e.preventDefault(); if (!full) saveNew(); }}>
        <input type="text" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder={L('Tên mẫu, vd. Hội trường A', 'Name, e.g. Hall A')} />
        <button type="submit" disabled={full}>＋ {L('Lưu mẫu', 'Save')}</button>
      </form>
      <p className="muted small">
        {full
          ? L(`Đã đủ ${MAX_USER_PRESETS} mẫu — xoá bớt để lưu thêm.`, `${MAX_USER_PRESETS} presets max — delete one to save more.`)
          : L('Mẫu lưu trên máy này, dùng được ở mọi cửa sổ. Phím số nhận 10 mẫu đầu (1…9, 0).', 'Saved on this computer for every window. Number keys reach the first 10 (1…9, 0).')}
      </p>
    </>
  );
}
