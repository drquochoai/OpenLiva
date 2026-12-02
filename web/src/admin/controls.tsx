import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { L } from '../i18n.tsx';
import { Icon, type IconName } from './icons.tsx';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const roundStep = (v: number, step: number) => Math.round(v / step) * step;
const fmt = (v: number, step: number) => (step < 1 ? v.toFixed(String(step).split('.')[1]?.length ?? 2) : String(Math.round(v)));

/**
 * Ô số có thể KÉO: giữ chuột trên nhãn (hoặc trên ô khi chưa focus) rồi kéo ngang để đổi giá trị.
 * Shift = bước ×10, Alt = bước ÷10. Vẫn gõ số và dùng phím mũi tên được.
 */
export function ScrubNumber({
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
  step = 1,
  label,
  unit,
  title,
  className = '',
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  label?: ReactNode;
  unit?: string;
  title?: string;
  className?: string;
}) {
  const drag = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (document.activeElement === inputRef.current && e.target === inputRef.current) return; // đang gõ
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, v: value, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 2) d.moved = true;
    const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    onChange(clamp(roundStep(d.v + Math.round(dx / 2) * step * mult, step * (e.altKey ? 0.1 : 1)), min, max));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  };

  return (
    <label className={`scrub ${className}`} title={title ?? L('Kéo ngang để chỉnh · Shift: nhanh · Alt: chậm', 'Drag sideways to adjust · Shift: fast · Alt: fine')}>
      {label !== undefined && (
        <span className="scrub-label" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
          {label}
        </span>
      )}
      <span className="scrub-field" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
        <input
          ref={inputRef}
          type="number"
          inputMode="decimal"
          value={fmt(value, step)}
          min={Number.isFinite(min) ? min : undefined}
          max={Number.isFinite(max) ? max : undefined}
          step={step}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (e.target.value !== '' && Number.isFinite(v)) onChange(clamp(v, min, max));
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const d = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
              onChange(clamp(roundStep(value + d, step), min, max));
            }
          }}
        />
        {unit && <span className="scrub-unit">{unit}</span>}
      </span>
    </label>
  );
}

/** Thanh trượt + ô số kéo được, cùng một giá trị. */
export function SliderField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  unit?: string;
}) {
  return (
    <div className="field slider-field">
      <div className="field-head">
        <span className="field-label">{label}</span>
        <ScrubNumber value={value} onChange={onChange} min={min} max={max} step={step} unit={unit} className="compact" />
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ ['--pct' as string]: `${((value - min) / (max - min)) * 100}%` }}
      />
    </div>
  );
}

export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="field color-field">
      <span className="field-label">{label}</span>
      <span className="color-input">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} />
        <input
          className="hex"
          value={value}
          maxLength={7}
          spellCheck={false}
          onChange={(e) => {
            const v = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`;
            if (/^#[0-9a-fA-F]{6}$/.test(v)) onChange(v.toLowerCase());
          }}
        />
      </span>
    </div>
  );
}

export interface SegOption<T extends string | number> {
  value: T;
  label?: string;
  icon?: IconName;
  title?: string;
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
  ariaLabel,
  wide,
}: {
  value: T;
  options: SegOption<T>[];
  onChange: (v: T) => void;
  disabled?: boolean;
  ariaLabel?: string;
  wide?: boolean;
}) {
  return (
    <div className={`seg ${wide ? 'wide' : ''}`} role="radiogroup" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? 'on' : ''}
          title={o.title ?? o.label}
          disabled={disabled}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <Icon name={o.icon} size={16} />}
          {o.label && <span>{o.label}</span>}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ label, checked, onChange, help }: { label: string; checked: boolean; onChange: (v: boolean) => void; help?: ReactNode }) {
  return (
    <label className="toggle">
      <span className="field-label">
        {label}
        {help && <Help text={help} />}
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-track" aria-hidden="true" />
    </label>
  );
}

/**
 * Dấu "?" nhỏ: rê chuột hoặc Tab tới là hiện giải thích ngắn; bấm (điện thoại) thì bật/tắt.
 * Thay cho những đoạn chữ xám dài: màn hình gọn mà ai cần vẫn đọc được.
 */
export function Help({ text, wide }: { text: ReactNode; wide?: boolean }) {
  const [open, setOpen] = useState(false); // bấm (điện thoại)
  const [hover, setHover] = useState(false); // rê chuột / Tab tới
  const shown = open || hover;
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; arrow: number; below: boolean } | null>(null);

  // Tooltip vẽ thẳng vào <body> (position: fixed) nên không bị khung cuộn/overflow cắt;
  // tự dịch vào trong khi sát mép màn hình và lật xuống dưới khi phía trên không đủ chỗ.
  useLayoutEffect(() => {
    if (!shown) {
      setPos(null);
      return;
    }
    const place = () => {
      const b = btn.current?.getBoundingClientRect();
      const t = tip.current;
      if (!b || !t) return;
      const M = 8;
      const GAP = 10;
      const w = t.offsetWidth;
      const h = t.offsetHeight;
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const cx = b.left + b.width / 2;
      const left = clamp(cx - w / 2, M, Math.max(M, vw - w - M));
      const below = b.top - h - GAP < M && b.bottom + h + GAP <= vh - M;
      setPos({ left, top: below ? b.bottom + GAP : b.top - h - GAP, arrow: clamp(cx - left, 12, w - 12), below });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [shown]);

  const style = (pos ? { left: pos.left, top: pos.top, '--arrow': `${pos.arrow}px` } : { left: 0, top: 0, visibility: 'hidden' }) as CSSProperties;
  return (
    <span className="help" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button
        ref={btn}
        type="button"
        className="help-btn"
        aria-label={L('Giải thích', 'Explain')}
        aria-expanded={shown}
        aria-describedby={shown ? id : undefined}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (shown) {
            setOpen(false);
            setHover(false);
          } else setOpen(true);
        }}
        onFocus={() => setHover(true)}
        onBlur={() => {
          setOpen(false);
          setHover(false);
        }}
      >
        ?
      </button>
      {shown &&
        createPortal(
          <span ref={tip} id={id} className={`help-tip ${wide ? 'wide' : ''} ${pos?.below ? 'below' : ''}`} role="tooltip" style={style}>
            {text}
          </span>,
          // Trong hộp thoại modal (lớp trên cùng) thì vẽ vào chính hộp thoại, không sẽ bị che.
          btn.current?.closest('dialog') ?? document.body,
        )}
    </span>
  );
}

/** Nhãn ô nhập + dấu "?" (tuỳ chọn) + huy hiệu "quan trọng" (tuỳ chọn). */
export function FieldLabel({ children, help, important, htmlFor }: { children: ReactNode; help?: ReactNode; important?: boolean; htmlFor?: string }) {
  const body = (
    <>
      {children}
      {important && <span className="req-badge">{L('quan trọng', 'key')}</span>}
      {help && <Help text={help} />}
    </>
  );
  return htmlFor ? (
    <label className={`field-label ${important ? 'important' : ''}`} htmlFor={htmlFor}>{body}</label>
  ) : (
    <span className={`field-label ${important ? 'important' : ''}`}>{body}</span>
  );
}

export function Panel({ title, icon, actions, children, className = '', help }: { title: ReactNode; icon?: IconName; actions?: ReactNode; children: ReactNode; className?: string; help?: ReactNode }) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-head">
        {icon && <Icon name={icon} size={16} />}
        <h2>{title}</h2>
        {help && <Help text={help} wide />}
        {actions && <div className="panel-actions">{actions}</div>}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function IconButton({ icon, label, onClick, variant = 'ghost', disabled, href }: { icon: IconName; label: string; onClick?: () => void; variant?: 'ghost' | 'primary' | 'danger'; disabled?: boolean; href?: string }) {
  if (href) {
    return (
      <a className={`icon-btn ${variant}`} href={href} target="_blank" rel="noreferrer" title={label} aria-label={label}>
        <Icon name={icon} size={16} />
      </a>
    );
  }
  return (
    <button type="button" className={`icon-btn ${variant}`} onClick={onClick} title={label} aria-label={label} disabled={disabled}>
      <Icon name={icon} size={16} />
    </button>
  );
}

/** Nhóm chỉnh thu gọn được, có nút "Đặt lại" riêng. Trạng thái mở/đóng nhớ theo trình duyệt. */
/** true: Section hiện phẳng (luôn mở) — dùng trong bố cục thẻ của Studio. */
export const SectionFlatContext = createContext(false);

export function Section({
  id,
  title,
  icon,
  onReset,
  resetDisabled,
  children,
}: {
  id: string;
  title: ReactNode;
  icon?: IconName;
  onReset?: () => void;
  resetDisabled?: boolean;
  children: ReactNode;
}) {
  const flat = useContext(SectionFlatContext);
  const key = `openliva.section.${id}`;
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(key) !== '0';
    } catch {
      return true;
    }
  });
  const toggle = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(key, o ? '0' : '1');
      } catch {
        /* bỏ qua */
      }
      return !o;
    });
  };
  // Bố cục thẻ (Studio kiểu CapCut): mỗi thẻ chỉ hiện một nhóm → luôn mở, không cần tiêu đề gập/mở.
  if (flat) {
    return (
      <div className="section-flat">
        {onReset && (
          <div className="section-flat-head">
            <button type="button" className="ghost small" onClick={onReset} disabled={resetDisabled} title={L('Đặt lại nhóm này về mẫu gốc', 'Reset this group to the base preset')}>
              <Icon name="reset" size={14} /> {L('Đặt lại nhóm này', 'Reset this group')}
            </button>
          </div>
        )}
        <div className="section-flat-body">{children}</div>
      </div>
    );
  }
  return (
    <section className={`panel section ${open ? 'open' : 'closed'}`}>
      <header className="panel-head section-head">
        <button type="button" className="section-toggle" onClick={toggle} aria-expanded={open}>
          {icon && <Icon name={icon} size={16} />}
          <h2>{title}</h2>
          <Icon name="chevron" size={16} className="section-chevron" />
        </button>
        {onReset && (
          <button type="button" className="ghost small section-reset" onClick={onReset} disabled={resetDisabled} title={L('Đặt lại nhóm này về mẫu gốc', 'Reset this group to the base preset')}>
            <Icon name="reset" size={14} /> {L('Đặt lại', 'Reset')}
          </button>
        )}
      </header>
      {open && <div className="panel-body">{children}</div>}
    </section>
  );
}

export interface SubTab<T extends string> {
  id: T;
  label: string;
  icon?: IconName;
  /** Chấm nhỏ báo trạng thái (vd. có lỗi) cạnh tên thẻ. */
  badge?: 'ok' | 'warn' | 'bad' | null;
}

/**
 * Thanh thẻ NGANG ở đầu nội dung mỗi mục (Dịch, Tổng quan, Liên kết, Cài đặt, Khán giả & QR).
 * Thẻ đang chọn nằm trong đường dẫn (#/settings/keys) nên có thể gửi link thẳng tới một thẻ.
 */
export function SubTabs<T extends string>({ tabs, value, onChange, ariaLabel }: { tabs: SubTab<T>[]; value: T; onChange: (id: T) => void; ariaLabel: string }) {
  return (
    <div className="subtabs" role="tablist" aria-label={ariaLabel}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={t.id === value} className={`subtab ${t.id === value ? 'on' : ''}`} onClick={() => onChange(t.id)}>
          {t.icon && <Icon name={t.icon} size={16} />}
          <span>{t.label}</span>
          {t.badge && <span className={`dot ${t.badge}`} aria-hidden="true" />}
        </button>
      ))}
    </div>
  );
}

/** Đọc/ghi thẻ con từ đường dẫn: #/{tab}/{sub}. Sai hoặc thiếu → thẻ đầu tiên. */
export function useSubTab<T extends string>(tab: string, ids: readonly T[]): [T, (id: T) => void] {
  const read = (): T => {
    const sub = location.hash.replace(/^#\/?/, '').split('/')[1] as T | undefined;
    return sub && ids.includes(sub) ? sub : ids[0]!;
  };
  const [sub, setSub] = useState<T>(read);
  // Thẻ con chỉ đọc lại từ đường dẫn khi đổi mục (vd. bấm link #/audience/links từ trang khác).
  useEffect(() => {
    const on = () => setSub(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  const go = (id: T) => {
    history.replaceState(null, '', `#/${tab}/${id}`);
    setSub(id);
  };
  return [sub, go];
}
