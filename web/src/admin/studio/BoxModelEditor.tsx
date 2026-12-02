import type { Sides } from '../../../../src/shared/events.ts';
import { L } from '../../i18n.tsx';
import { ScrubNumber, Segmented } from '../controls.tsx';

export type LinkMode = 'none' | 'x' | 'all';

/** Áp thay đổi một cạnh theo chế độ liên kết: riêng lẻ, trái = phải, hoặc cả 4 cạnh bằng nhau. */
export function applySide(s: Sides, side: keyof Sides, v: number, link: LinkMode): Sides {
  if (link === 'all') return { top: v, right: v, bottom: v, left: v };
  if (link === 'x' && (side === 'left' || side === 'right')) return { ...s, left: v, right: v };
  return { ...s, [side]: v };
}

const LINK_OPTIONS = () => [
  { value: 'none' as const, label: L('Riêng', 'Each'), title: L('Chỉnh từng cạnh', 'Edit each side') },
  { value: 'x' as const, label: L('Trái = Phải', 'Left = Right'), title: L('Giữ hộp ở giữa theo chiều ngang', 'Keep the box centered horizontally') },
  { value: 'all' as const, label: L('Đều 4 cạnh', 'All 4'), title: L('Một giá trị cho cả 4 cạnh', 'One value for all four sides') },
];

/**
 * Sơ đồ hộp kiểu DevTools: vòng ngoài là LỀ (khoảng cách tới mép màn hình), vòng trong là ĐỆM
 * (khoảng cách từ nền tới chữ). Mỗi số kéo ngang được để chỉnh trực tiếp.
 */
export function BoxModelEditor({
  margin,
  padding,
  onMargin,
  onPadding,
  marginLink,
  paddingLink,
  onMarginLink,
  onPaddingLink,
}: {
  margin: Sides;
  padding: Sides;
  onMargin: (s: Sides) => void;
  onPadding: (s: Sides) => void;
  marginLink: LinkMode;
  paddingLink: LinkMode;
  onMarginLink: (m: LinkMode) => void;
  onPaddingLink: (m: LinkMode) => void;
}) {
  const side = (which: 'margin' | 'padding', s: keyof Sides, max: number) => {
    const vals = which === 'margin' ? margin : padding;
    const set = (v: number) =>
      which === 'margin' ? onMargin(applySide(margin, s, v, marginLink)) : onPadding(applySide(padding, s, v, paddingLink));
    return (
      <ScrubNumber
        className={`bm-num bm-${s}`}
        value={vals[s]}
        onChange={set}
        min={0}
        max={max}
        title={`${which === 'margin' ? L('Lề', 'Margin') : L('Đệm', 'Padding')} ${sideName(s)} ${L('(px trên khung 1920×1080) — kéo ngang để chỉnh', '(px on a 1920×1080 frame) — drag sideways')}`}
      />
    );
  };

  return (
    <div className="boxmodel">
      <div className="bm-margin">
        <span className="bm-tag">{L('Lề (margin)', 'Margin')}</span>
        {side('margin', 'top', 1000)}
        {side('margin', 'left', 860)}
        <div className="bm-padding">
          <span className="bm-tag">{L('Đệm (padding)', 'Padding')}</span>
          {side('padding', 'top', 240)}
          {side('padding', 'left', 240)}
          <div className="bm-content">{L('Chữ', 'Text')}</div>
          {side('padding', 'right', 240)}
          {side('padding', 'bottom', 240)}
        </div>
        {side('margin', 'right', 860)}
        {side('margin', 'bottom', 1000)}
      </div>
      <div className="bm-links">
        <span className="field-label">{L('Lề', 'Margin')}</span>
        <Segmented value={marginLink} options={LINK_OPTIONS()} onChange={onMarginLink} ariaLabel={L('Liên kết lề', 'Margin link')} />
        <span className="field-label">{L('Đệm', 'Padding')}</span>
        <Segmented value={paddingLink} options={LINK_OPTIONS()} onChange={onPaddingLink} ariaLabel={L('Liên kết đệm', 'Padding link')} />
      </div>
    </div>
  );
}

const sideName = (s: keyof Sides) =>
  ({ top: L('trên', 'top'), right: L('phải', 'right'), bottom: L('dưới', 'bottom'), left: L('trái', 'left') })[s];
