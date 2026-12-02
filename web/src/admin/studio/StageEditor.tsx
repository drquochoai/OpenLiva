import { useRef, useState } from 'react';
import { STAGE_HEIGHT as H, STAGE_WIDTH as W, type OverlayStyle, type Sides } from '../../../../src/shared/events.ts';
import { CaptionBlock, CaptionStage, pageBackground } from '../../components/CaptionView.tsx';
import { L } from '../../i18n.tsx';
import type { LinkMode } from './BoxModelEditor.tsx';

export type Backdrop = 'slide-dark' | 'slide-light' | 'checker' | 'page' | 'none';

const MIN_BOX_W = 200;
const SNAP = 12; // px trên khung 1920

type DragKind = 'move' | 'left' | 'right';
interface DragState {
  kind: DragKind;
  x: number;
  y: number;
  m0: Sides;
  boxH: number;
  scale: number;
}

/**
 * Khung xem trước 16:9 có thể KÉO hộp phụ đề:
 *  - kéo thân hộp: di chuyển (ngang đổi lề trái/phải, dọc đổi lề trên hoặc dưới theo kiểu bám);
 *  - kéo mép trái/phải: đổi độ rộng; khi lề đang "Trái = Phải" hoặc "Đều" thì co giãn đối xứng;
 *  - nhấp đúp: căn giữa ngang; phím mũi tên: dịch 1 px (Shift: 10 px).
 */
export function StageEditor({
  style,
  text,
  utteranceId,
  lang,
  backdrop,
  marginLink,
  onMargin,
  fill = false,
}: {
  style: OverlayStyle;
  text: string;
  /** Mã câu (để tô sáng chữ mới đúng câu); bỏ trống khi xem chữ mẫu. */
  utteranceId?: string;
  lang: string;
  backdrop: Backdrop;
  marginLink: LinkMode;
  onMargin: (m: Sides) => void;
  /** Lấp đầy cửa sổ (chỉnh nhanh trên màn hình thật) thay vì khung 16:9 thu nhỏ. */
  fill?: boolean;
}) {
  const drag = useRef<DragState | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<DragKind | null>(null);
  const [snapped, setSnapped] = useState(false);
  const m = style.margin;
  const symmetric = marginLink !== 'none';

  const begin = (kind: DragKind, scale: number) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const boxH = (boxRef.current?.offsetHeight ?? 100) / scale;
    drag.current = { kind, x: e.clientX, y: e.clientY, m0: { ...m }, boxH, scale };
    setActive(kind);
  };

  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) / d.scale;
    const dy = (e.clientY - d.y) / d.scale;
    const { m0 } = d;
    let next: Sides = { ...m0 };
    let snap = false;

    if (d.kind === 'move') {
      const total = m0.left + m0.right;
      let left = clamp(Math.round(m0.left + dx), 0, total);
      if (Math.abs(left - total / 2) < SNAP) {
        left = Math.round(total / 2);
        snap = true;
      }
      next.left = left;
      next.right = total - left;
      if (style.vAlign === 'bottom') next.bottom = clamp(Math.round(m0.bottom - dy), 0, H - m0.top - d.boxH);
      else if (style.vAlign === 'top') next.top = clamp(Math.round(m0.top + dy), 0, H - m0.bottom - d.boxH);
      else {
        const ddy = clamp(Math.round(dy), -m0.top, m0.bottom);
        next.top = m0.top + ddy;
        next.bottom = m0.bottom - ddy;
      }
    } else {
      const delta = d.kind === 'left' ? dx : -dx;
      const edge = d.kind;
      const other = edge === 'left' ? 'right' : 'left';
      if (symmetric) {
        const v = clamp(Math.round(m0[edge] + delta), 0, (W - MIN_BOX_W) / 2);
        next.left = v;
        next.right = v;
      } else {
        next[edge] = clamp(Math.round(m0[edge] + delta), 0, W - MIN_BOX_W - m0[other]);
      }
    }
    setSnapped(snap);
    onMargin(next);
  };

  const end = () => {
    drag.current = null;
    setActive(null);
    setSnapped(false);
  };

  const nudge = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 10 : 1;
    const n = { ...m };
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const total = m.left + m.right;
        n.left = clamp(m.left + (e.key === 'ArrowLeft' ? -step : step), 0, total);
        n.right = total - n.left;
        break;
      }
      case 'ArrowUp':
      case 'ArrowDown': {
        const up = e.key === 'ArrowUp';
        if (style.vAlign === 'bottom') n.bottom = Math.max(0, m.bottom + (up ? step : -step));
        else if (style.vAlign === 'top') n.top = Math.max(0, m.top + (up ? -step : step));
        else {
          n.top = Math.max(0, m.top + (up ? -step : step));
          n.bottom = Math.max(0, m.bottom + (up ? step : -step));
        }
        break;
      }
      default:
        return;
    }
    e.preventDefault();
    onMargin(n);
  };

  const boxW = W - m.left - m.right;
  const bg = backdrop === 'page' ? pageBackground(style) : undefined;

  return (
    <CaptionStage fill={fill} className={fill ? `stage-fill backdrop-${backdrop}` : `stage backdrop-${backdrop}`} style={bg ? { background: bg === 'transparent' ? undefined : bg } : undefined}>
      {(scale) => (
        <>
          {(backdrop === 'slide-dark' || backdrop === 'slide-light') && <MockSlide scale={scale} />}

          {/* Vùng lề: viền nét đứt cho thấy 4 cạnh lề */}
          <div
            className={`margin-guide ${active ? 'show' : ''}`}
            style={{ top: m.top * scale, right: m.right * scale, bottom: m.bottom * scale, left: m.left * scale }}
          />
          {snapped && <div className="snap-line" />}

          <CaptionBlock
            text={text}
            utteranceId={utteranceId}
            style={style}
            scale={scale}
            lang={lang}
            forceVisible
            boxRef={boxRef}
            boxProps={{
              className: `edit-box ${active ? 'dragging' : ''}`,
              tabIndex: 0,
              role: 'group',
              'aria-label': L('Hộp phụ đề — kéo để di chuyển, phím mũi tên để dịch từng điểm ảnh', 'Caption box — drag to move, arrow keys to nudge'),
              onPointerDown: begin('move', scale),
              onPointerMove: move,
              onPointerUp: end,
              onPointerCancel: end,
              onDoubleClick: () => {
                const half = Math.round((m.left + m.right) / 2);
                onMargin({ ...m, left: half, right: half });
              },
              onKeyDown: nudge,
            }}
            boxExtras={
              <>
                <span className="handle handle-l" onPointerDown={begin('left', scale)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} title={L('Kéo để đổi độ rộng', 'Drag to resize')} />
                <span className="handle handle-r" onPointerDown={begin('right', scale)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} title={L('Kéo để đổi độ rộng', 'Drag to resize')} />
                {active && (
                  <span className="drag-readout">
                    {active === 'move'
                      ? `${L('Trái', 'Left')} ${m.left} · ${L('Phải', 'Right')} ${m.right} · ${style.vAlign === 'top' ? `${L('Trên', 'Top')} ${m.top}` : style.vAlign === 'bottom' ? `${L('Dưới', 'Bottom')} ${m.bottom}` : `${L('Trên', 'Top')} ${m.top} · ${L('Dưới', 'Bottom')} ${m.bottom}`}`
                      : `${L('Rộng', 'Width')} ${boxW} px (${Math.round((boxW / W) * 100)}%)`}
                  </span>
                )}
              </>
            }
          />
        </>
      )}
    </CaptionStage>
  );
}

export function MockSlide({ scale }: { scale: number }) {
  const k = scale;
  return (
    <div className="mock-slide" aria-hidden="true" style={{ padding: `${70 * k}px ${110 * k}px` }}>
      <div className="ms-title" style={{ height: 46 * k, width: '58%' }} />
      <div className="ms-sub" style={{ height: 20 * k, width: '36%', marginTop: 22 * k }} />
      <div className="ms-body" style={{ marginTop: 56 * k, gap: 40 * k }}>
        <div className="ms-bullets" style={{ gap: 20 * k }}>
          {[82, 74, 88, 64, 70].map((w, i) => (
            <div key={i} style={{ height: 16 * k, width: `${w}%` }} />
          ))}
        </div>
        <div className="ms-chart" style={{ gap: 18 * k, padding: 24 * k }}>
          {[40, 65, 52, 80, 70, 92].map((h, i) => (
            <div key={i} style={{ height: `${h}%` }} />
          ))}
        </div>
      </div>
    </div>
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(min, max), Math.max(min, v));
}
