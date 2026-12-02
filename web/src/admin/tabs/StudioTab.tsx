import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { OverlayStyle } from '../../../../src/shared/events.ts';
import { DEFAULT_PRESET_ID, FONT_STACK, PRESETS, PRESET_CATEGORIES, PRESET_META, PRESET_ORDER, type PresetCategory } from '../../../../src/shared/presets.ts';
import { CaptionBlock, CaptionStage } from '../../components/CaptionView.tsx';
import { L, useUiLang } from '../../i18n.tsx';
import { ColorField, IconButton, Section, SectionFlatContext, Segmented, SliderField, Toggle } from '../controls.tsx';
import { Icon, type IconName } from '../icons.tsx';
import { SHORT_SAMPLE, sampleText } from '../studio/sample.ts';
import { BoxModelEditor, type LinkMode } from '../studio/BoxModelEditor.tsx';
import { MockSlide, StageEditor, type Backdrop } from '../studio/StageEditor.tsx';
import type { AdminController } from '../useAdminController.ts';

const SAMPLE = SHORT_SAMPLE;

type StudioLayout = 'tabs' | 'classic';
type EditTab = 'presets' | 'position' | 'text' | 'flow' | 'outline' | 'background' | 'test';
const EDIT_TABS = (): { id: EditTab; label: string; icon: IconName }[] => [
  { id: 'presets', label: L('Mẫu', 'Presets'), icon: 'grid' },
  { id: 'position', label: L('Vị trí', 'Position'), icon: 'layers' },
  { id: 'text', label: L('Chữ', 'Text'), icon: 'translate' },
  { id: 'flow', label: L('Chữ mới', 'New words'), icon: 'play' },
  { id: 'outline', label: L('Viền & bóng', 'Outline'), icon: 'centerH' },
  { id: 'background', label: L('Nền', 'Background'), icon: 'dashboard' },
  { id: 'test', label: L('Thử lên màn', 'Test'), icon: 'send' },
];
const LAYOUT_KEY = 'openliva.studio.layout';
const TAB_KEY = 'openliva.studio.tab';
function readLocal<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}
function writeLocal(key: string, v: string): void {
  try {
    localStorage.setItem(key, v);
  } catch {
    /* chế độ riêng tư */
  }
}

export const FONTS = () => [
  { label: L('Noto Sans (đóng gói sẵn, đủ dấu)', 'Noto Sans (bundled, full diacritics)'), value: FONT_STACK },
  { label: 'Arial', value: 'Arial, "Noto Sans", sans-serif' },
  { label: 'Segoe UI', value: '"Segoe UI", "Noto Sans", sans-serif' },
  { label: 'Tahoma', value: 'Tahoma, "Noto Sans", sans-serif' },
  { label: 'Verdana', value: 'Verdana, "Noto Sans", sans-serif' },
  { label: L('Times New Roman (có chân)', 'Times New Roman (serif)'), value: '"Times New Roman", serif' },
];

/** Hai câu dùng cho "Xem thử chữ chạy": chữ hiện dần từng từ như khi dịch thật. */
const DEMO = {
  vi: ['Hôm nay chúng ta bàn về điều trị tăng huyết áp ở người cao tuổi,', 'đặc biệt là mục tiêu huyết áp và cách chọn thuốc phù hợp cho từng bệnh nhân.'],
  en: ['Today we will discuss hypertension treatment in older adults,', 'especially blood pressure targets and how to choose the right drug for each patient.'],
};
const HIGHLIGHT_SWATCHES = ['#ffe066', '#ffffff', '#7dd3fc', '#86efac', '#fca5a5', '#1d4ed8'];

const TEXT_SWATCHES = ['#ffffff', '#ffeb3b', '#fde68a', '#a7f3d0', '#bfdbfe', '#111827'];
const BG_SWATCHES = ['#000000', '#111827', '#0b3d91', '#1e293b', '#7f1d1d', '#ffffff'];

/** Trường của từng nhóm — nút "Đặt lại" chỉ trả các trường này về mẫu gốc. */
const GROUPS = {
  position: ['margin', 'padding', 'vAlign'],
  text: ['fontFamily', 'fontSizePx', 'fontWeight', 'italic', 'textColor', 'lineHeight', 'letterSpacingPx', 'wordSpacingPx', 'maxLines', 'textAlign'],
  outline: ['outlineWidthPx', 'outlineColor', 'textShadow'],
  flow: ['highlightNew', 'highlightColor', 'highlightMs', 'olderOpacity', 'captionFlow', 'smoothScroll'],
  background: ['backgroundColor', 'backgroundOpacity', 'borderRadiusPx', 'pageBackground'],
} as const satisfies Record<string, readonly (keyof OverlayStyle)[]>;
type Group = keyof typeof GROUPS;

const BASE_KEY = 'openliva.studio.base';
function readBase(): string {
  try {
    return localStorage.getItem(BASE_KEY) ?? DEFAULT_PRESET_ID;
  } catch {
    return DEFAULT_PRESET_ID;
  }
}

export function StudioTab({ c }: { c: AdminController }) {
  const ui = useUiLang();
  const { style, updateStyle } = c;
  const [backdrop, setBackdrop] = useState<Backdrop>('slide-dark');
  const [marginLink, setMarginLink] = useState<LinkMode>(style.margin.left === style.margin.right ? 'x' : 'none');
  const [paddingLink, setPaddingLink] = useState<LinkMode>('x');
  const [sampleLang, setSampleLang] = useState<'vi' | 'en'>(ui);
  const [useLive, setUseLive] = useState(true);
  const [testText, setTestText] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const [cat, setCat] = useState<PresetCategory | 'all'>('all');
  const [layout, setLayout] = useState<StudioLayout>(() => readLocal(LAYOUT_KEY, ['tabs', 'classic'] as const, 'tabs'));
  const chooseLayout = (v: StudioLayout) => {
    setLayout(v);
    writeLocal(LAYOUT_KEY, v);
  };
  const [editTab, setEditTab] = useState<EditTab>(() => readLocal(TAB_KEY, EDIT_TABS().map((t) => t.id), 'presets'));
  const chooseEditTab = (v: EditTab) => {
    setEditTab(v);
    writeLocal(TAB_KEY, v);
  };
  const [baseId, setBaseId] = useState(() => (style.presetId !== 'custom' ? style.presetId : readBase()));

  // Mẫu gốc để "Đặt lại": mẫu được chọn gần nhất (kể cả mẫu tự lưu).
  const effectiveBase = style.presetId !== 'custom' ? style.presetId : baseId;
  const base = c.findPreset(effectiveBase) ?? PRESETS[DEFAULT_PRESET_ID]!;

  const liveText = c.latest?.translated_text ?? '';
  const [demo, setDemo] = useState<{ text: string; uid: string } | null>(null);
  const demoTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(demoTimer.current), []);
  const playDemo = () => {
    window.clearTimeout(demoTimer.current);
    const steps: { text: string; uid: string }[] = [];
    DEMO[sampleLang].forEach((sentence, i) => {
      const words = sentence.split(' ');
      // Mỗi lần thêm 1–2 từ, giống nhịp chữ dịch về từ Google.
      for (let n = 1; n <= words.length; n += 1 + (n % 2)) steps.push({ text: words.slice(0, n).join(' '), uid: `demo${i}` });
      steps.push({ text: sentence, uid: `demo${i}` });
    });
    let k = 0;
    const next = () => {
      if (k >= steps.length) {
        demoTimer.current = window.setTimeout(() => setDemo(null), 2500);
        return;
      }
      setDemo(steps[k++]!);
      demoTimer.current = window.setTimeout(next, 420);
    };
    next();
  };
  // Chữ mẫu dài đủ "Số dòng tối đa" đang chọn để thấy đúng hộp 2–4 dòng.
  const previewText = demo ? demo.text : useLive && liveText ? liveText : sampleText(sampleLang, style);
  const previewUid = demo ? demo.uid : useLive && liveText ? c.latest?.utterance_id : undefined;
  const set = (patch: Partial<OverlayStyle>) => updateStyle({ ...patch, presetId: 'custom' });
  const fonts = FONTS();
  const fontKnown = fonts.some((f) => f.value === style.fontFamily);

  const choosePreset = (id: string) => {
    setBaseId(id);
    try {
      localStorage.setItem(BASE_KEY, id);
    } catch {
      /* bỏ qua */
    }
    c.applyPreset(id);
  };
  const resetGroup = (g: Group) => {
    const patch: Partial<OverlayStyle> = {};
    for (const k of GROUPS[g]) (patch as Record<string, unknown>)[k] = structuredClone(base[k]);
    const next = { ...style, ...patch };
    const same = (Object.keys(base) as (keyof OverlayStyle)[]).every((k) => k === 'presetId' || JSON.stringify(next[k]) === JSON.stringify(base[k]));
    updateStyle({ ...patch, presetId: same ? effectiveBase : 'custom' });
    if (g === 'position') setMarginLink(base.margin.left === base.margin.right ? 'x' : 'none');
  };
  const changed = (g: Group) => GROUPS[g].some((k) => JSON.stringify(style[k]) !== JSON.stringify(base[k]));
  const baseName = PRESET_META[effectiveBase]?.name[ui] ?? c.customPresets.find((p) => p.id === effectiveBase)?.name ?? effectiveBase;

  const previewHead = (
        <div className="preview-head">
          <span className="preview-title">
            <Icon name="layers" size={16} /> {L('Xem trước màn chiếu', 'Screen preview')}
            <span className="preview-res">1920×1080</span>
          </span>
          <span className={`preview-live ${c.running && useLive && liveText ? 'on' : ''}`}>
            <span className="dot" aria-hidden="true" />
            {c.running && useLive && liveText ? L('Đang hiện câu dịch thật', 'Showing live caption') : L('Chữ mẫu', 'Sample text')}
          </span>
          <span className="preview-preset">{style.presetId === 'custom' ? L(`Tự chỉnh từ “${baseName}”`, `Custom from “${baseName}”`) : baseName}</span>
        </div>
  );
  const toolbar = (
        <div className="stage-toolbar">
          <Segmented<Backdrop>
            value={backdrop}
            onChange={setBackdrop}
            ariaLabel={L('Nền xem trước', 'Preview background')}
            options={[
              { value: 'slide-dark', label: L('Slide tối', 'Dark slide') },
              { value: 'slide-light', label: L('Slide sáng', 'Light slide') },
              { value: 'checker', label: L('Trong suốt', 'Transparent') },
              { value: 'page', label: L('Nền trang thật', 'Real page bg') },
            ]}
          />
          <span className="spacer" />
          <Segmented<'vi' | 'en'> value={sampleLang} onChange={setSampleLang} ariaLabel={L('Ngôn ngữ chữ mẫu', 'Sample text language')} options={[{ value: 'vi', label: 'VI' }, { value: 'en', label: 'EN' }]} />
          <label className="inline-check" title={L('Khi đang dịch, xem trước bằng câu dịch mới nhất', 'While translating, preview with the latest caption')}>
            <input type="checkbox" checked={useLive} onChange={(e) => setUseLive(e.target.checked)} /> {L('Dùng câu đang dịch', 'Use live caption')}
          </label>
          <Segmented<StudioLayout>
            value={layout}
            onChange={chooseLayout}
            ariaLabel={L('Bố cục Studio', 'Studio layout')}
            options={[
              { value: 'tabs', label: L('Bố cục thẻ', 'Tabs'), title: L('Xem trước ở trên, các thẻ chỉnh ở dưới (như CapCut)', 'Preview on top, edit tabs below (CapCut-style)') },
              { value: 'classic', label: L('Cổ điển', 'Classic'), title: L('Xem trước bên trái, bảng chỉnh bên phải', 'Preview left, inspector right') },
            ]}
          />
        </div>
  );
  const stageEl = (
        <StageEditor
          style={style}
          text={previewText}
          utteranceId={previewUid}
          lang={useLive && liveText ? (c.latest?.target_lang ?? 'vi') : sampleLang}
          backdrop={backdrop}
          marginLink={marginLink}
          onMargin={(margin) => {
            if (marginLink === 'x' && margin.left !== margin.right) setMarginLink('none');
            set({ margin });
          }}
        />
  );
  const help = (
        <p className="stage-help">
          <Icon name="layers" size={14} />{' '}
          {L(
            'Kéo hộp phụ đề để di chuyển · kéo hai mép trái/phải để đổi độ rộng · nhấp đúp để căn giữa · chọn hộp rồi dùng phím mũi tên để chỉnh từng điểm ảnh. Khung xem trước là thu nhỏ của màn hình 1920×1080.',
            'Drag the caption box to move it · drag the left/right edges to resize · double-click to center · select it and use arrow keys for pixel nudges. The preview is a scaled 1920×1080 screen.',
          )}
        </p>
  );
  const testRow = (
        <div className="test-row">
          <input
            value={testText}
            onChange={(e) => setTestText(e.target.value)}
            placeholder={L('Gõ một câu và gửi lên màn chiếu thật để thử…', 'Type a sentence and send it to the real screen…')}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                c.sendTestCaption(testText);
                setTestText('');
              }
            }}
          />
          <button type="button" onClick={() => { c.sendTestCaption(testText || SAMPLE[sampleLang]); setTestText(''); }}>
            <Icon name="send" size={16} /> {L('Gửi câu thử', 'Send test')}
          </button>
          <button type="button" className="ghost" onClick={c.clearCaption}>
            <Icon name="eraser" size={16} /> {L('Xóa', 'Clear')}
          </button>
        </div>
  );
  const gallery = (
        <section className="preset-gallery" aria-label={L('Mẫu có sẵn', 'Presets')}>
          <header className="gallery-head">
            <h2><Icon name="grid" size={16} /> {L('Mẫu có sẵn', 'Presets')}</h2>
            <span className="muted small">
              {style.presetId === 'custom'
                ? L(`Đang tự chỉnh từ mẫu “${baseName}”`, `Customised from “${baseName}”`)
                : L(`Đang dùng: ${baseName}`, `In use: ${baseName}`)}
            </span>
            <span className="spacer" />
            {saving === null ? (
              <button type="button" onClick={() => setSaving('')}><Icon name="save" size={16} /> {L('Lưu kiểu hiện tại thành mẫu', 'Save current style as preset')}</button>
            ) : (
              <form
                className="save-preset"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (saving.trim()) void c.savePreset(saving.trim()).then(() => setSaving(null));
                }}
              >
                <input autoFocus value={saving} maxLength={60} onChange={(e) => setSaving(e.target.value)} placeholder={L('Tên mẫu, vd: Hội trường A', 'Preset name, e.g. Hall A')} />
                <button type="submit" disabled={!saving.trim()}>{L('Lưu', 'Save')}</button>
                <button type="button" className="ghost" onClick={() => setSaving(null)}>{L('Hủy', 'Cancel')}</button>
              </form>
            )}
          </header>
          <div className="preset-cats" role="group" aria-label={L('Lọc theo tình huống', 'Filter by use')}>
            <button type="button" className={`chip ${cat === 'all' ? 'on' : ''}`} aria-pressed={cat === 'all'} onClick={() => setCat('all')}>
              {L('Tất cả', 'All')} <span className="muted">{PRESET_ORDER.length}</span>
            </button>
            {PRESET_CATEGORIES.map((g) => (
              <button key={g.id} type="button" className={`chip ${cat === g.id ? 'on' : ''}`} aria-pressed={cat === g.id} title={g.hint[ui]} onClick={() => setCat(g.id)}>
                {g.name[ui]} <span className="muted">{PRESET_ORDER.filter((id) => PRESET_META[id]!.category === g.id).length}</span>
              </button>
            ))}
          </div>
          {cat !== 'all' && <p className="muted small preset-cat-hint">{PRESET_CATEGORIES.find((g) => g.id === cat)!.hint[ui]}</p>}
          <div className="preset-grid">
            {PRESET_ORDER.filter((id) => cat === 'all' || PRESET_META[id]!.category === cat).map((id) => (
              <PresetCard key={id} id={id} style={PRESETS[id]!} name={PRESET_META[id]!.name[ui]} desc={PRESET_META[id]!.description[ui]} tag={PRESET_META[id]!.tags[0]?.[ui]} on={style.presetId === id} onPick={() => choosePreset(id)} sample={SAMPLE[sampleLang]} />
            ))}
          </div>
          {c.customPresets.length > 0 && (
            <>
              <h3 className="gallery-sub">{L('Mẫu của bạn', 'Your presets')}</h3>
              <div className="preset-grid">
                {c.customPresets.map((p) => (
                  <PresetCard
                    key={p.id}
                    id={p.id}
                    style={p.style}
                    name={p.name}
                    desc={new Date(p.createdAt).toLocaleDateString(ui === 'vi' ? 'vi-VN' : 'en-GB')}
                    tag={L('Tự lưu', 'Saved')}
                    on={style.presetId === p.id}
                    onPick={() => choosePreset(p.id)}
                    onDelete={() => void c.deletePreset(p.id)}
                    sample={SAMPLE[sampleLang]}
                  />
                ))}
              </div>
            </>
          )}
        </section>
  );
  const inspectorHead = (
        <div className="inspector-head">
          <span className="muted small">{L('Kéo thanh trượt hoặc kéo ngang trên ô số', 'Drag a slider or drag across a number')}</span>
          <button type="button" className="ghost small" disabled={style.presetId !== 'custom'} onClick={() => choosePreset(effectiveBase)} title={L(`Trả mọi thứ về mẫu “${baseName}”`, `Reset everything to “${baseName}”`)}>
            <Icon name="reset" size={14} /> {L('Đặt lại tất cả', 'Reset all')}
          </button>
        </div>
  );
  const secPosition = (
        <Section id="position" title={L('Vị trí, lề và đệm', 'Position, margin & padding')} icon="layers" onReset={() => resetGroup('position')} resetDisabled={!changed('position')}>
          <div className="field">
            <span className="field-label">{L('Bám theo chiều dọc', 'Vertical anchor')}</span>
            <div className="row-tight">
              <Segmented<OverlayStyle['vAlign']>
                value={style.vAlign}
                onChange={(vAlign) => set({ vAlign })}
                ariaLabel={L('Bám theo chiều dọc', 'Vertical anchor')}
                options={[
                  { value: 'top', icon: 'vTop', label: L('Trên', 'Top') },
                  { value: 'middle', icon: 'vMiddle', label: L('Giữa', 'Middle') },
                  { value: 'bottom', icon: 'vBottom', label: L('Dưới', 'Bottom') },
                ]}
              />
              <IconButton
                icon="centerH"
                label={L('Căn giữa theo chiều ngang', 'Center horizontally')}
                onClick={() => {
                  const half = Math.round((style.margin.left + style.margin.right) / 2);
                  set({ margin: { ...style.margin, left: half, right: half } });
                }}
              />
            </div>
          </div>
          <BoxModelEditor
            margin={style.margin}
            padding={style.padding}
            onMargin={(margin) => set({ margin })}
            onPadding={(padding) => set({ padding })}
            marginLink={marginLink}
            paddingLink={paddingLink}
            onMarginLink={setMarginLink}
            onPaddingLink={setPaddingLink}
          />
          <p className="muted small">
            {L(
              'Lề trái + phải quyết định độ rộng hộp. Lề trên/dưới là khoảng cách tối thiểu tới mép màn hình.',
              'Left + right margins set the box width. Top/bottom margins are the minimum distance to the screen edge.',
            )}
          </p>
        </Section>
  );
  const secText = (
        <Section id="text" title={L('Chữ', 'Text')} icon="translate" onReset={() => resetGroup('text')} resetDisabled={!changed('text')}>
          <div className="field">
            <span className="field-label">{L('Phông chữ', 'Font')}</span>
            <select value={fontKnown ? style.fontFamily : '__custom'} onChange={(e) => e.target.value !== '__custom' && set({ fontFamily: e.target.value })}>
              {fonts.map((f) => <option key={f.label} value={f.value}>{f.label}</option>)}
              {!fontKnown && <option value="__custom">{L('Tùy chỉnh', 'Custom')}: {style.fontFamily}</option>}
            </select>
          </div>
          <SliderField label={L('Cỡ chữ', 'Font size')} value={style.fontSizePx} onChange={(fontSizePx) => set({ fontSizePx })} min={20} max={140} unit="px" />
          <div className="quick-row" role="group" aria-label={L('Cỡ chữ nhanh', 'Quick sizes')}>
            {[['S', 36], ['M', 48], ['L', 60], ['XL', 76]].map(([k, v]) => (
              <button key={k} type="button" className={`chip ${style.fontSizePx === v ? 'on' : ''}`} onClick={() => set({ fontSizePx: v as number })}>{k} <span className="muted">{v}</span></button>
            ))}
          </div>
          <div className="field-2">
            <div className="field">
              <span className="field-label">{L('Độ đậm', 'Weight')}</span>
              <Segmented<OverlayStyle['fontWeight']>
                value={style.fontWeight}
                onChange={(fontWeight) => set({ fontWeight })}
                ariaLabel={L('Độ đậm', 'Weight')}
                options={([400, 500, 600, 700, 800] as const).map((w) => ({ value: w, label: String(w / 100), title: String(w) }))}
              />
            </div>
            <div className="field">
              <span className="field-label">{L('Căn chữ', 'Align')}</span>
              <Segmented<OverlayStyle['textAlign']>
                value={style.textAlign}
                onChange={(textAlign) => set({ textAlign })}
                ariaLabel={L('Căn chữ', 'Align')}
                options={[
                  { value: 'left', icon: 'alignLeft', title: L('Trái', 'Left') },
                  { value: 'center', icon: 'alignCenter', title: L('Giữa', 'Center') },
                  { value: 'right', icon: 'alignRight', title: L('Phải', 'Right') },
                ]}
              />
            </div>
          </div>
          <div className="field">
            <span className="field-label">{L('Số dòng tối đa', 'Max lines')}</span>
            <Segmented<OverlayStyle['maxLines']> value={style.maxLines} onChange={(maxLines) => set({ maxLines })} ariaLabel={L('Số dòng', 'Lines')} wide options={[1, 2, 3, 4].map((n) => ({ value: n as OverlayStyle['maxLines'], label: String(n) }))} />
          </div>
          <SliderField label={L('Giãn dòng', 'Line height')} value={style.lineHeight} onChange={(lineHeight) => set({ lineHeight })} min={0.9} max={2.2} step={0.05} />
          <SliderField label={L('Khoảng cách chữ', 'Letter spacing')} value={style.letterSpacingPx} onChange={(letterSpacingPx) => set({ letterSpacingPx })} min={-4} max={20} step={0.5} unit="px" />
          <SliderField label={L('Khoảng cách từ', 'Word spacing')} value={style.wordSpacingPx} onChange={(wordSpacingPx) => set({ wordSpacingPx })} min={-10} max={40} unit="px" />
          <ColorField label={L('Màu chữ', 'Text color')} value={style.textColor} onChange={(textColor) => set({ textColor })} />
          <Swatches colors={TEXT_SWATCHES} value={style.textColor} onPick={(textColor) => set({ textColor })} />
          <Toggle label={L('In nghiêng', 'Italic')} checked={style.italic} onChange={(italic) => set({ italic })} />
        </Section>
  );
  const secFlow = (
        <Section id="flow" title={L('Chữ mới & cách chạy chữ', 'New words & caption flow')} icon="translate" onReset={() => resetGroup('flow')} resetDisabled={!changed('flow')}>
          <p className="muted small">
            {L(
              'Chữ dịch về từng mẩu và được nối vào cuối câu. Tô màu phần vừa thêm giúp mắt biết đang đọc tới đâu; giữ câu trước phía trên giúp hộp không bị trống rồi nhảy khi sang câu mới.',
              'Translations arrive in small pieces appended to the sentence. Colouring the newest words shows where to keep reading; keeping the previous sentence above stops the box from emptying and jumping between sentences.',
            )}
          </p>
          <button type="button" className="ghost" onClick={playDemo}>
            <Icon name="play" size={14} /> {L('Xem thử chữ chạy', 'Preview live flow')}
          </button>
          <Toggle label={L('Tô màu chữ vừa dịch', 'Highlight new words')} checked={style.highlightNew} onChange={(highlightNew) => set({ highlightNew })} />
          {style.highlightNew && (
            <>
              <ColorField label={L('Màu chữ mới', 'New-word colour')} value={style.highlightColor} onChange={(highlightColor) => set({ highlightColor })} />
              <Swatches colors={HIGHLIGHT_SWATCHES} value={style.highlightColor} onPick={(highlightColor) => set({ highlightColor })} />
              <SliderField
                label={L('Giữ màu trong', 'Keep colour for')}
                value={style.highlightMs / 1000}
                onChange={(v) => set({ highlightMs: Math.round(v * 1000) })}
                min={0.5}
                max={5}
                step={0.1}
                unit="s"
              />
            </>
          )}
          <div className="field">
            <span className="field-label">{L('Khi sang câu mới', 'On a new sentence')}</span>
            <Segmented<OverlayStyle['captionFlow']>
              value={style.captionFlow}
              onChange={(captionFlow) => set({ captionFlow })}
              ariaLabel={L('Cách chạy chữ', 'Caption flow')}
              wide
              options={[
                { value: 'continuous', label: L('Chạy liên tục', 'Continuous') },
                { value: 'sentence', label: L('Xóa câu cũ', 'Clear old') },
              ]}
            />
          </div>
          {style.captionFlow === 'continuous' && (
            <SliderField
              label={L('Độ rõ câu trước', 'Previous sentence')}
              value={Math.round(style.olderOpacity * 100)}
              onChange={(v) => set({ olderOpacity: v / 100 })}
              min={20}
              max={100}
              unit="%"
            />
          )}
          <Toggle label={L('Dòng mới trượt lên mượt', 'Smooth roll-up')} checked={style.smoothScroll} onChange={(smoothScroll) => set({ smoothScroll })} />
        </Section>
  );
  const secOutline = (
        <Section id="outline" title={L('Viền và bóng chữ', 'Outline & shadow')} icon="layers" onReset={() => resetGroup('outline')} resetDisabled={!changed('outline')}>
          <SliderField label={L('Độ dày viền', 'Outline width')} value={style.outlineWidthPx} onChange={(outlineWidthPx) => set({ outlineWidthPx })} min={0} max={12} step={0.5} unit="px" />
          {style.outlineWidthPx > 0 && <ColorField label={L('Màu viền', 'Outline color')} value={style.outlineColor} onChange={(outlineColor) => set({ outlineColor })} />}
          <Toggle label={L('Đổ bóng chữ', 'Text shadow')} checked={style.textShadow} onChange={(textShadow) => set({ textShadow })} />
        </Section>
  );
  const secBackground = (
        <Section id="background" title={L('Nền', 'Background')} icon="grid" onReset={() => resetGroup('background')} resetDisabled={!changed('background')}>
          <ColorField label={L('Màu nền hộp', 'Box color')} value={style.backgroundColor} onChange={(backgroundColor) => set({ backgroundColor })} />
          <Swatches colors={BG_SWATCHES} value={style.backgroundColor} onPick={(backgroundColor) => set({ backgroundColor })} />
          <SliderField label={L('Độ đậm nền', 'Box opacity')} value={Math.round(style.backgroundOpacity * 100)} onChange={(v) => set({ backgroundOpacity: v / 100 })} min={0} max={100} unit="%" />
          <SliderField label={L('Bo góc', 'Corner radius')} value={style.borderRadiusPx} onChange={(borderRadiusPx) => set({ borderRadiusPx })} min={0} max={60} unit="px" />
          <div className="field">
            <span className="field-label">{L('Nền cả trang overlay', 'Overlay page background')}</span>
            <Segmented<OverlayStyle['pageBackground']>
              value={style.pageBackground}
              onChange={(pageBackground) => set({ pageBackground })}
              ariaLabel={L('Nền trang', 'Page background')}
              wide
              options={[
                { value: 'transparent', label: L('Trong suốt', 'Transparent'), title: L('Dùng với OBS, chồng lên slide', 'For OBS, over the slides') },
                { value: 'black', label: L('Đen', 'Black'), title: L('Dải phụ đề riêng', 'Dedicated caption screen') },
                { value: 'chroma-green', label: 'Chroma', title: L('Cho máy trộn hình không hỗ trợ alpha', 'For vision mixers without alpha') },
              ]}
            />
          </div>
        </Section>
  );

  if (layout === 'classic') {
    return (
      <div className="studio">
        <div className="studio-stage">
          {previewHead}
          {toolbar}
          {stageEl}
          {help}
          {testRow}
          {gallery}
        </div>
        <aside className="inspector">
          {inspectorHead}
          {secPosition}
          {secText}
          {secFlow}
          {secOutline}
          {secBackground}
        </aside>
      </div>
    );
  }

  // Bố cục thẻ: khung xem trước ở trên, thanh thẻ ở giữa, nội dung một thẻ ở dưới.
  const panels: Record<EditTab, ReactNode> = {
    presets: gallery,
    position: secPosition,
    text: secText,
    flow: secFlow,
    outline: secOutline,
    background: secBackground,
    test: testRow,
  };
  return (
    <div className="studio-v2">
      <div className="sv2-preview">
        {previewHead}
        {toolbar}
        {stageEl}
        {help}
      </div>
      <div className="sv2-tabbar">
        <div className="sv2-tabs" role="tablist" aria-label={L('Nhóm chỉnh', 'Edit groups')}>
          {EDIT_TABS().map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={editTab === t.id} className={`sv2-tab ${editTab === t.id ? 'on' : ''}`} onClick={() => chooseEditTab(t.id)}>
              <Icon name={t.icon} size={20} />
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        <button type="button" className="ghost small" disabled={style.presetId !== 'custom'} onClick={() => choosePreset(effectiveBase)} title={L(`Trả mọi thứ về mẫu “${baseName}”`, `Reset everything to “${baseName}”`)}>
          <Icon name="reset" size={14} /> {L('Đặt lại tất cả', 'Reset all')}
        </button>
      </div>
      <div className="sv2-panel" role="tabpanel">
        <SectionFlatContext.Provider value={true}>{panels[editTab]}</SectionFlatContext.Provider>
      </div>
    </div>
  );
}

function Swatches({ colors, value, onPick }: { colors: string[]; value: string; onPick: (c: string) => void }) {
  return (
    <div className="swatches" role="group">
      {colors.map((col) => (
        <button key={col} type="button" className={`swatch ${value.toLowerCase() === col ? 'on' : ''}`} style={{ background: col }} onClick={() => onPick(col)} aria-label={col} title={col} />
      ))}
    </div>
  );
}

function PresetCard({
  id,
  style,
  name,
  desc,
  tag,
  on,
  onPick,
  onDelete,
  sample,
}: {
  id: string;
  style: OverlayStyle;
  name: string;
  desc: string;
  tag?: string;
  on: boolean;
  onPick: () => void;
  onDelete?: () => void;
  sample: string;
}) {
  const page = style.pageBackground;
  return (
    <div className={`preset-card ${on ? 'on' : ''}`} data-preset={id}>
      <button type="button" className="preset-hit" onClick={onPick} aria-pressed={on} aria-label={name}>
        <CaptionStage className={`preset-thumb ${page === 'transparent' ? 'backdrop-slide-dark' : `thumb-page-${page}`}`}>
          {(scale) => (
            <>
              {page === 'transparent' && <MockSlide scale={scale} />}
              <CaptionBlock text={sample} style={style} scale={scale} forceVisible />
            </>
          )}
        </CaptionStage>
        <span className="preset-body">
          <span className="preset-name">{name}</span>
          <span className="preset-desc">{desc}</span>
        </span>
        {tag && <span className="preset-tag">{tag}</span>}
        {on && <span className="preset-check" aria-hidden="true"><Icon name="check" size={14} /></span>}
      </button>
      {onDelete && (
        <button type="button" className="preset-del" onClick={onDelete} aria-label={L(`Xóa mẫu ${name}`, `Delete preset ${name}`)} title={L('Xóa mẫu', 'Delete preset')}>
          <Icon name="trash" size={14} />
        </button>
      )}
    </div>
  );
}
