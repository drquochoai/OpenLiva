import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { STAGE_WIDTH, type OverlayStyle } from '../../../src/shared/events.ts';
import { advanceCaption, EMPTY_LIVE, type LiveCaption } from '../../../src/shared/liveCaption.ts';

// Renderer phụ đề DÙNG CHUNG cho Overlay (OBS), Watch và bản xem trước trong Admin (đặc tả G3: một renderer).
// Mọi số đo trong OverlayStyle tính trên khung 1920×1080; renderer nhân với `scale` = chiều rộng thật / 1920.

export function hexToRgba(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Khung 16:9 (hoặc lấp đầy cửa sổ) tự đo kích thước và truyền tỉ lệ cho phần con. */
export function CaptionStage({
  fill = false,
  className,
  style,
  children,
}: {
  fill?: boolean;
  className?: string;
  style?: CSSProperties;
  children: (scale: number) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(fill ? window.innerWidth / STAGE_WIDTH : 0.5);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setScale(el.clientWidth / STAGE_WIDTH || 1);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const base: CSSProperties = fill
    ? { position: 'fixed', inset: 0, overflow: 'hidden' }
    : { position: 'relative', width: '100%', aspectRatio: '16 / 9', overflow: 'hidden' };
  return (
    <div ref={ref} className={className} style={{ ...base, ...style }}>
      {children(scale)}
    </div>
  );
}

export interface CaptionBlockProps {
  text: string;
  style: OverlayStyle;
  scale: number;
  lang?: string;
  /** Luôn hiện hộp kể cả khi không có chữ (dùng cho trình chỉnh sửa). */
  forceVisible?: boolean;
  boxRef?: Ref<HTMLDivElement>;
  boxProps?: HTMLAttributes<HTMLDivElement>;
  /** Phần tử phụ đặt trong hộp (tay nắm kéo, nhãn kích thước…). */
  boxExtras?: ReactNode;
  /** Mã câu: đổi mã = câu mới (câu trước thành ngữ cảnh khi chạy liên tục). */
  utteranceId?: string;
}

/** Chữ đang chạy chia theo lúc xuất hiện + câu trước; tự vẽ lại khi phần tô sáng hết hạn. */
function useLiveCaption(text: string, uid: string | undefined, style: OverlayStyle): LiveCaption {
  const ref = useRef<LiveCaption>(EMPTY_LIVE);
  const continuous = style.captionFlow !== 'sentence';
  // Tính trong lúc render: cùng đầu vào thì trả lại đúng đối tượng cũ, nên render lặp (StrictMode) vô hại.
  ref.current = advanceCaption(ref.current, text, uid, performance.now(), continuous);
  if (!continuous && ref.current.context) ref.current = { ...ref.current, context: '' };
  const live = ref.current;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!style.highlightNew) return;
    const now = performance.now();
    const left = live.segs.map((s) => s.at + style.highlightMs - now).filter((d) => d > 0);
    if (left.length === 0) return;
    const t = window.setTimeout(() => tick((n) => n + 1), Math.min(...left) + 30);
    return () => window.clearTimeout(t);
  });
  return live;
}

/** Dòng mới trượt lên mượt: khi khối chữ cao thêm, đẩy nó xuống đúng phần cao thêm rồi trượt về 0. */
function useRollUp(enabled: boolean, deps: unknown[]) {
  const el = useRef<HTMLSpanElement>(null);
  const lastH = useRef(0);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    const h = node.offsetHeight;
    const grew = h - lastH.current;
    lastH.current = h;
    if (!enabled || grew <= 0 || grew > h * 0.8) return; // chỉ khi thêm dòng, không khi đổi hẳn câu
    node.style.transition = 'none';
    node.style.transform = `translateY(${grew}px)`;
    void node.offsetHeight;
    node.style.transition = 'transform 260ms ease-out';
    node.style.transform = 'translateY(0)';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return el;
}

export function CaptionBlock({ text, style, scale: k, lang = 'vi', forceVisible, boxRef, boxProps, boxExtras, utteranceId }: CaptionBlockProps) {
  const live = useLiveCaption(text, utteranceId, style);
  const roll = useRollUp(style.smoothScroll, [live.full, live.context, k, style.fontSizePx]);
  const now = performance.now();
  const m = style.margin;
  const p = style.padding;
  // Vùng đặt hộp = khung trừ lề 4 cạnh; hộp rộng hết vùng và bám trên/giữa/dưới.
  const region: CSSProperties = {
    position: 'absolute',
    top: m.top * k,
    right: m.right * k,
    bottom: m.bottom * k,
    left: m.left * k,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: style.vAlign === 'top' ? 'flex-start' : style.vAlign === 'middle' ? 'center' : 'flex-end',
    pointerEvents: 'none',
  };
  const box: CSSProperties = {
    position: 'relative',
    boxSizing: 'border-box',
    width: '100%',
    padding: `${p.top * k}px ${p.right * k}px ${p.bottom * k}px ${p.left * k}px`,
    background: hexToRgba(style.backgroundColor, style.backgroundOpacity),
    borderRadius: style.borderRadiusPx * k,
    textAlign: style.textAlign,
    visibility: text || forceVisible ? 'visible' : 'hidden',
    pointerEvents: boxProps ? 'auto' : 'none',
  };
  const shadow = style.textShadow ? `0 ${2 * k}px ${4 * k}px rgba(0,0,0,.9), 0 0 ${2 * k}px rgba(0,0,0,.9)` : 'none';
  const textStyle: CSSProperties = {
    margin: 0,
    fontFamily: style.fontFamily,
    fontSize: style.fontSizePx * k,
    fontWeight: style.fontWeight,
    fontStyle: style.italic ? 'italic' : 'normal',
    color: style.textColor,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacingPx * k,
    wordSpacing: style.wordSpacingPx * k,
    textShadow: shadow,
    WebkitTextStroke: style.outlineWidthPx > 0 ? `${style.outlineWidthPx * k}px ${style.outlineColor}` : undefined,
    paintOrder: 'stroke fill',
    // Câu dài hơn số dòng cho phép: giữ các dòng CUỐI (chữ mới nhất), ẩn dòng đầu — không cắt mất phần vừa nói.
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'flex-end',
    maxHeight: style.maxLines * style.fontSizePx * k * style.lineHeight,
    overflow: 'hidden',
    overflowWrap: 'anywhere',
  };
  return (
    <div style={region}>
      <div ref={boxRef} style={box} aria-live="polite" {...boxProps}>
        <p style={textStyle} lang={lang} dir="auto">
          {/* Một khối duy nhất bên trong (p là flex cột để giữ các dòng cuối) — các span phải chảy cùng dòng. */}
          <span ref={roll} style={{ display: 'block', willChange: style.smoothScroll ? 'transform' : undefined }}>
            {live.context && <span style={{ opacity: style.olderOpacity }}>{live.context} </span>}
            {live.segs.length === 0
              ? forceVisible
                ? ' '
                : ''
              : live.segs.map((s, i) => (
                  <span
                    key={i}
                    style={{
                      color: style.highlightNew && now - s.at < style.highlightMs ? style.highlightColor : undefined,
                      transition: 'color 700ms ease',
                    }}
                  >
                    {s.text}
                  </span>
                ))}
          </span>
        </p>
        {boxExtras}
      </div>
    </div>
  );
}

export function pageBackground(style: OverlayStyle): string {
  return style.pageBackground === 'black' ? '#000' : style.pageBackground === 'chroma-green' ? '#00b140' : 'transparent';
}
