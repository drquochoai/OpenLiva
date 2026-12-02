// Chỉnh nhanh phụ đề NGAY TRÊN MÀN HÌNH THẬT (app desktop, phím tắt "Chỉnh nhanh phụ đề").
// Cửa sổ phụ đề nổi tạm nhận chuột: kéo hộp phụ đề, kéo mép đổi độ rộng, bảng nổi để đổi cỡ chữ, mẫu, nền…
// Mọi thay đổi gửi về server ngay (cùng kênh với Overlay Studio) nên OBS/trang xem cũng đổi theo. Esc = xong.

import { useEffect, useRef, useState } from 'react';
import type { OverlayStyle } from '../../../src/shared/events.ts';
import { FEATURED_PRESETS, PRESETS, PRESET_CATEGORIES, PRESET_META, PRESET_ORDER, type PresetCategory } from '../../../src/shared/presets.ts';
import { prettyAccelerator } from '../../../src/shared/hotkeys.ts';
import { Segmented, SliderField, Toggle } from '../admin/controls.tsx';
import { Icon } from '../admin/icons.tsx';
import { StageEditor } from '../admin/studio/StageEditor.tsx';
import { sampleText } from '../admin/studio/sample.ts';
import { L, useUiLang } from '../i18n.tsx';
import { useJsonSocket } from '../lib/socket.ts';

const TEXT_COLORS = ['#ffffff', '#ffeb3b', '#fde68a', '#a7f3d0', '#bfdbfe', '#111827'];
const BG_COLORS = ['#000000', '#111827', '#0b3d91', '#7f1d1d', '#ffffff'];
const W = 1920;

interface Custom {
  id: string;
  name: string;
  style: OverlayStyle;
}

type QeTab = 'presets' | 'text' | 'look';
type PresetGroup = 'featured' | 'mine' | PresetCategory;

/** Ô nhỏ cho thấy ngay màu chữ / nền / viền của mẫu, khỏi phải đọc tên. */
function PresetSwatch({ style: s }: { style: OverlayStyle }) {
  const alpha = Math.round(Math.max(0, Math.min(1, s.backgroundOpacity)) * 100);
  return (
    <span className="qe-swatch" aria-hidden="true">
      <span
        style={{
          color: s.textColor,
          background: `color-mix(in srgb, ${s.backgroundColor} ${alpha}%, transparent)`,
          ...(s.outlineWidthPx > 0 ? { textShadow: `0 0 2px ${s.outlineColor}, 0 0 2px ${s.outlineColor}` } : {}),
        }}
      >
        Aa
      </span>
    </span>
  );
}

function usePanelPos() {
  const read = () => {
    try {
      const v = JSON.parse(localStorage.getItem('openliva.qe.pos') ?? 'null') as { x: number; y: number } | null;
      if (v && v.x >= 0 && v.y >= 0 && v.x < window.innerWidth - 80 && v.y < window.innerHeight - 60) return v;
    } catch {
      /* bỏ qua */
    }
    return { x: Math.max(16, window.innerWidth - 400), y: 24 };
  };
  const [pos, setPos] = useState(read);
  const save = (p: { x: number; y: number }) => {
    setPos(p);
    try {
      localStorage.setItem('openliva.qe.pos', JSON.stringify(p));
    } catch {
      /* bỏ qua */
    }
  };
  return [pos, save] as const;
}

export function OverlayEditor({ style: liveStyle, text, lang, onDone, doneKey }: { style: OverlayStyle; text: string; lang: string; onDone: () => void; doneKey?: string }) {
  const ui = useUiLang();
  const [style, setStyle] = useState(liveStyle);
  const initial = useRef(liveStyle);
  const lastLocal = useRef(0);
  const admin = useJsonSocket('/ws/admin', () => undefined);
  const [custom, setCustom] = useState<Custom[]>([]);
  const [pos, setPos] = usePanelPos();
  const [collapsed, setCollapsed] = useState(false);
  const [tab, setTab] = useState<QeTab>('presets');
  const [group, setGroup] = useState<PresetGroup>(() => (FEATURED_PRESETS.includes(liveStyle.presetId) ? 'featured' : (PRESET_META[liveStyle.presetId]?.category ?? 'featured')));
  const timer = useRef<number | undefined>(undefined);

  // Kiểu bị đổi từ nơi khác (Admin, phím tắt) khi đang chỉnh → nhận theo, trừ khi vừa tự kéo.
  useEffect(() => {
    if (Date.now() - lastLocal.current > 800) setStyle(liveStyle);
  }, [liveStyle]);
  useEffect(() => {
    void fetch('/api/status')
      .then((r) => r.json())
      .then((j: { customPresets?: Custom[] }) => setCustom(j.customPresets ?? []))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDone();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDone]);

  const set = (patch: Partial<OverlayStyle>, keepPreset = false) => {
    lastLocal.current = Date.now();
    setStyle((s) => {
      const next = { ...s, ...patch, ...(keepPreset ? {} : { presetId: 'custom' }) };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => admin.send({ type: 'set-style', style: next }), 40);
      return next;
    });
  };
  const pick = (id: string, st: OverlayStyle) => set({ ...structuredClone(st), presetId: id }, true);
  const shown: { id: string; name: string; style: OverlayStyle; desc?: string }[] =
    group === 'mine'
      ? custom
      : (group === 'featured' ? FEATURED_PRESETS : PRESET_ORDER.filter((id) => PRESET_META[id]!.category === group)).map((id) => ({
          id,
          name: PRESET_META[id]!.name[ui],
          style: PRESETS[id]!,
          desc: PRESET_META[id]!.description[ui],
        }));
  const currentName = PRESET_META[style.presetId]?.name[ui] ?? custom.find((p) => p.id === style.presetId)?.name ?? L('Tự chỉnh', 'Custom');
  const widthPct = Math.round(((W - style.margin.left - style.margin.right) / W) * 100);
  const setWidth = (pct: number) => {
    const w = Math.round((W * pct) / 100);
    const centre = style.margin.left + (W - style.margin.left - style.margin.right) / 2;
    let left = Math.round(centre - w / 2);
    left = Math.max(0, Math.min(W - w, left));
    set({ margin: { ...style.margin, left, right: W - w - left } });
  };
  const edgeKey = style.vAlign === 'top' ? 'top' : 'bottom';

  // Kéo thanh tiêu đề để dời bảng.
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    setPos({ x: Math.max(0, Math.min(window.innerWidth - 120, e.clientX - drag.current.dx)), y: Math.max(0, Math.min(window.innerHeight - 40, e.clientY - drag.current.dy)) });
  };

  return (
    <div className="qe-root">
      <div className="qe-dim" />
      <StageEditor style={style} text={text || sampleText(ui, style)} lang={text ? lang : ui} backdrop="none" marginLink="none" onMargin={(margin) => set({ margin })} fill />

      <section className={`qe-panel ${collapsed ? 'collapsed' : ''}`} style={{ left: pos.x, top: pos.y }} aria-label={L('Chỉnh nhanh phụ đề', 'Quick caption editor')}>
        <header className="qe-head" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => (drag.current = null)}>
          <Icon name="layers" size={16} />
          <strong>{L('Chỉnh nhanh phụ đề', 'Quick caption edit')}</strong>
          <span className="spacer" />
          <button type="button" className="ghost small" onClick={() => setCollapsed(!collapsed)} title={collapsed ? L('Mở rộng', 'Expand') : L('Thu gọn', 'Collapse')}>
            <Icon name="chevron" size={14} />
          </button>
        </header>
        {!collapsed && (
          <div className="qe-body">
            <Segmented<QeTab>
              wide
              ariaLabel={L('Mục chỉnh', 'Sections')}
              value={tab}
              onChange={setTab}
              options={[
                { value: 'presets', label: L('Mẫu', 'Presets') },
                { value: 'text', label: L('Chữ & vị trí', 'Text & place') },
                { value: 'look', label: L('Màu & hiệu ứng', 'Colour & effects') },
              ]}
            />

            {tab === 'presets' && (
              <>
                <select className="qe-group" value={group} onChange={(e) => setGroup(e.target.value as PresetGroup)} aria-label={L('Nhóm mẫu', 'Preset group')}>
                  <option value="featured">{L('Hay dùng', 'Popular')} ({FEATURED_PRESETS.length})</option>
                  {custom.length > 0 && <option value="mine">★ {L('Mẫu của bạn', 'Your presets')} ({custom.length})</option>}
                  {PRESET_CATEGORIES.map((g) => (
                    <option key={g.id} value={g.id}>{g.name[ui]} ({PRESET_ORDER.filter((id) => PRESET_META[id]!.category === g.id).length})</option>
                  ))}
                </select>
                <div className="qe-presets" role="group" aria-label={L('Mẫu', 'Presets')}>
                  {shown.map((p) => (
                    <button key={p.id} type="button" className={`qe-preset ${style.presetId === p.id ? 'on' : ''}`} aria-pressed={style.presetId === p.id} title={p.desc ?? p.name} onClick={() => pick(p.id, p.style)}>
                      <PresetSwatch style={p.style} />
                      <span>{p.name}</span>
                    </button>
                  ))}
                </div>
                <p className="qe-help">{L('Đang dùng', 'Current')}: <strong>{currentName}</strong></p>
              </>
            )}

            {tab === 'text' && (
              <>
                <SliderField label={L('Cỡ chữ', 'Font size')} value={style.fontSizePx} onChange={(fontSizePx) => set({ fontSizePx })} min={20} max={160} unit="px" />
                <div className="quick-row">
                  {[['S', 36], ['M', 48], ['L', 60], ['XL', 76], ['XXL', 96]].map(([k, v]) => (
                    <button key={k} type="button" className={`chip ${style.fontSizePx === v ? 'on' : ''}`} onClick={() => set({ fontSizePx: v as number })}>{k}</button>
                  ))}
                </div>
                <SliderField label={L('Độ rộng hộp', 'Box width')} value={widthPct} onChange={setWidth} min={15} max={100} unit="%" />
                <SliderField
                  label={style.vAlign === 'top' ? L('Cách mép trên', 'From top edge') : L('Cách mép dưới', 'From bottom edge')}
                  value={style.margin[edgeKey]}
                  onChange={(v) => set({ margin: { ...style.margin, [edgeKey]: v } })}
                  min={0}
                  max={700}
                  unit="px"
                />
                <div className="field-2">
                  <div className="field">
                    <span className="field-label">{L('Vị trí', 'Anchor')}</span>
                    <Segmented<OverlayStyle['vAlign']>
                      value={style.vAlign}
                      onChange={(vAlign) => set({ vAlign })}
                      options={[
                        { value: 'top', icon: 'vTop', title: L('Trên', 'Top') },
                        { value: 'middle', icon: 'vMiddle', title: L('Giữa', 'Middle') },
                        { value: 'bottom', icon: 'vBottom', title: L('Dưới', 'Bottom') },
                      ]}
                    />
                  </div>
                  <div className="field">
                    <span className="field-label">{L('Số dòng', 'Lines')}</span>
                    <Segmented<OverlayStyle['maxLines']> value={style.maxLines} onChange={(maxLines) => set({ maxLines })} options={[1, 2, 3, 4].map((n) => ({ value: n as OverlayStyle['maxLines'], label: String(n) }))} />
                  </div>
                </div>
              </>
            )}

            {tab === 'look' && (
              <>
                <div className="field">
                  <span className="field-label">{L('Màu chữ', 'Text colour')}</span>
                  <div className="swatches">
                    {TEXT_COLORS.map((col) => (
                      <button key={col} type="button" className={`swatch ${style.textColor.toLowerCase() === col ? 'on' : ''}`} style={{ background: col }} onClick={() => set({ textColor: col })} aria-label={col} />
                    ))}
                  </div>
                </div>
                <div className="field">
                  <span className="field-label">{L('Nền hộp', 'Box background')}</span>
                  <div className="swatches">
                    {BG_COLORS.map((col) => (
                      <button key={col} type="button" className={`swatch ${style.backgroundColor.toLowerCase() === col ? 'on' : ''}`} style={{ background: col }} onClick={() => set({ backgroundColor: col, backgroundOpacity: style.backgroundOpacity || 0.7 })} aria-label={col} />
                    ))}
                  </div>
                </div>
                <SliderField label={L('Độ đậm nền', 'Background opacity')} value={Math.round(style.backgroundOpacity * 100)} onChange={(v) => set({ backgroundOpacity: v / 100 })} min={0} max={100} unit="%" />
                <Toggle label={L('Viền chữ đen (dễ đọc trên mọi nền)', 'Black text outline (readable on any background)')} checked={style.outlineWidthPx > 0} onChange={(v) => set({ outlineWidthPx: v ? 3 : 0, outlineColor: '#000000' })} />
                <Toggle label={L('Đổ bóng chữ', 'Text shadow')} checked={style.textShadow} onChange={(textShadow) => set({ textShadow })} />
                <Toggle label={L('Tô màu chữ vừa dịch', 'Highlight new words')} checked={style.highlightNew} onChange={(highlightNew) => set({ highlightNew })} />
                <Toggle
                  label={L('Giữ câu trước (chạy liên tục)', 'Keep previous sentence (continuous)')}
                  checked={style.captionFlow === 'continuous'}
                  onChange={(v) => set({ captionFlow: v ? 'continuous' : 'sentence' })}
                />
              </>
            )}

            <div className="qe-actions">
              <button type="button" className="ghost" onClick={() => set({ ...initial.current }, true)}>
                <Icon name="reset" size={14} /> {L('Hoàn tác', 'Undo all')}
              </button>
              <span className="spacer" />
              <button type="button" onClick={onDone}>
                <Icon name="check" size={15} /> {L('Xong', 'Done')} <kbd>Esc</kbd>
              </button>
            </div>
            <p className="qe-help">
              {L('Kéo hộp phụ đề để di chuyển · kéo mép trái/phải để đổi độ rộng · nhấp đúp để căn giữa · mũi tên để dịch từng điểm ảnh.', 'Drag the caption box to move · drag left/right edges to resize · double-click to center · arrow keys to nudge.')}
              {doneKey ? ` ${L('Phím tắt', 'Hotkey')}: ${prettyAccelerator(doneKey)}.` : ''}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
