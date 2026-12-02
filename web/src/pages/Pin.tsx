import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { L, LangSwitch } from '../i18n.tsx';
import { setLangParam, useCaptionFeed, viewerQuery } from '../lib/captions.ts';
import { AudienceLangSelect, stateText } from './Watch.tsx';

/**
 * PHƯƠNG ÁN B — máy của DIỄN GIẢ nối thẳng máy chiếu (máy Admin chỉ dịch, không chiếu).
 * /pin/{room}?token=…&lang=…  mở trên máy diễn giả (cùng mạng với máy Admin, cổng LAN 8788).
 *
 * Không cài gì: bấm "Mở phụ đề nổi" → Chrome/Edge (116+) mở một cửa sổ Picture-in-Picture LUÔN NẰM TRÊN mọi cửa sổ,
 * kể cả PowerPoint đang trình chiếu toàn màn hình. Kéo cửa sổ đó xuống dưới slide (hoặc sang màn hình máy chiếu nếu
 * đang dùng Presenter View), kéo cạnh để đổi kích thước — trình duyệt nhớ vị trí cho lần sau.
 * Trình duyệt khác: mở cửa sổ popup thường (không luôn nổi) — khi đó dùng app desktop OpenLiva (phụ đề trong suốt).
 *
 * Tiết kiệm: trang chỉ nhận CHỮ đã dịch từ máy Admin qua WebSocket (vài trăm byte mỗi câu) — không gọi API nào.
 */

interface PipApi {
  requestWindow(opts: { width: number; height: number; disallowReturnToOpener?: boolean }): Promise<Window>;
  window: Window | null;
}
const pipApi = (): PipApi | null => (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture ?? null;

interface View {
  size: number;
  lines: 1 | 2;
  theme: 'dark' | 'light' | 'green';
}

const readView = (): View => {
  try {
    return { size: 34, lines: 2, theme: 'dark', ...(JSON.parse(localStorage.getItem('openliva.pin') ?? '{}') as Partial<View>) };
  } catch {
    return { size: 34, lines: 2, theme: 'dark' };
  }
};

export function PinPage() {
  const q = viewerQuery();
  const popup = new URLSearchParams(location.search).get('popup') === '1';
  const [lang, setLang] = useState<string | null>(q.lang);
  const feed = useCaptionFeed(q.token ? `/ws/caption/${q.room}?token=${encodeURIComponent(q.token)}` : null, 4, lang);
  const [view, setViewState] = useState<View>(readView);
  const [pip, setPip] = useState<Window | null>(null);
  const setView = (p: Partial<View>) =>
    setViewState((v) => {
      const n = { ...v, ...p };
      try {
        localStorage.setItem('openliva.pin', JSON.stringify(n));
      } catch {
        /* riêng tư */
      }
      return n;
    });

  useEffect(() => () => pip?.close(), [pip]);

  if (!q.token || feed.conn.closeCode === 4401) {
    return <main className="watch"><p className="muted">{L('Đường dẫn không hợp lệ. Xin lại link “Máy trình chiếu” từ máy Admin.', 'Invalid link. Ask the Admin computer for the “Presenter screen” link again.')}</p></main>;
  }

  const caption = <PinCaption feed={feed} view={view} />;
  // Cửa sổ popup (trình duyệt không có Picture-in-Picture): chỉ hiện phụ đề, kín cửa sổ.
  if (popup) return caption;

  const openPip = async () => {
    const api = pipApi();
    if (!api) {
      window.open(`${location.pathname}${location.search}${location.search ? '&' : '?'}popup=1`, 'openliva-pin', 'popup,width=1100,height=190');
      return;
    }
    const w = await api.requestWindow({ width: 1100, height: view.lines === 2 ? 190 : 120 });
    // Chép CSS của trang sang cửa sổ nổi (font Noto Sans đóng gói sẵn, đủ dấu tiếng Việt).
    for (const ss of Array.from(document.styleSheets)) {
      try {
        const st = w.document.createElement('style');
        st.textContent = Array.from(ss.cssRules).map((r) => r.cssText).join('\n');
        w.document.head.appendChild(st);
      } catch {
        if (ss.href) {
          const link = w.document.createElement('link');
          link.rel = 'stylesheet';
          link.href = ss.href;
          w.document.head.appendChild(link);
        }
      }
    }
    w.document.title = 'OpenLiva — phụ đề';
    w.document.body.className = 'pin-body';
    w.addEventListener('pagehide', () => setPip(null));
    setPip(w);
  };

  const state = feed.status?.state ?? 'IDLE';
  return (
    <main className="watch pin-launch">
      <header className="watch-head">
        <strong>OpenLiva · {L('Phụ đề cho máy trình chiếu', 'Captions for the presenter screen')}</strong>
        <AudienceLangSelect value={feed.lang} targets={feed.targets} onChange={(l) => { setLang(l); setLangParam(l); }} label={L('Ngôn ngữ phụ đề', 'Caption language')} />
        <span className={`pill ${state === 'RUNNING' ? 'ok' : ''}`}>{feed.conn.state !== 'open' ? L('Đang kết nối máy Admin…', 'Connecting to Admin…') : stateText(state)}</span>
        <LangSwitch />
      </header>

      <section className="pin-actions">
        {pip ? (
          <button type="button" className="listen-btn on" onClick={() => pip.close()}>■ {L('Đóng phụ đề nổi', 'Close floating captions')}</button>
        ) : (
          <button type="button" className="listen-btn" onClick={() => void openPip()}>▶ {L('Mở phụ đề nổi', 'Open floating captions')}</button>
        )}
        <p className="muted small">
          {pipApi()
            ? L('Cửa sổ phụ đề luôn nằm trên PowerPoint/Keynote/PDF kể cả khi trình chiếu toàn màn hình. Kéo nó tới chỗ muốn đặt; kéo cạnh để đổi cỡ.', 'The caption window stays above PowerPoint/Keynote/PDF even in full-screen slideshow. Drag it into place; drag an edge to resize.')
            : L('Trình duyệt này không có cửa sổ luôn-nổi → sẽ mở cửa sổ thường. Nên dùng Chrome hoặc Edge, hoặc app desktop OpenLiva (phụ đề trong suốt).', 'This browser has no always-on-top window → a normal window opens. Use Chrome or Edge, or the OpenLiva desktop app (transparent captions).')}
        </p>
      </section>

      <section className="pin-settings">
        <label className="listen-vol">
          {L('Cỡ chữ', 'Text size')}
          <input type="range" min={18} max={72} step={1} value={view.size} onChange={(e) => setView({ size: Number(e.target.value) })} />
          <span className="mono">{view.size}px</span>
        </label>
        <div className="listen-latency">
          <span>{L('Số dòng', 'Lines')}</span>
          {([1, 2] as const).map((n) => (
            <button key={n} type="button" className={view.lines === n ? 'chip on' : 'chip'} onClick={() => setView({ lines: n })}>{n}</button>
          ))}
          <span>{L('Nền', 'Background')}</span>
          {(['dark', 'light', 'green'] as const).map((t) => (
            <button key={t} type="button" className={view.theme === t ? 'chip on' : 'chip'} onClick={() => setView({ theme: t })}>
              {t === 'dark' ? L('Tối', 'Dark') : t === 'light' ? L('Sáng', 'Light') : L('Xanh (key màu)', 'Green (chroma)')}
            </button>
          ))}
        </div>
      </section>

      <h3 className="small muted">{L('Xem trước', 'Preview')}</h3>
      <div className="pin-preview">{caption}</div>

      <details className="gl-help">
        <summary>{L('Cần phụ đề TRONG SUỐT phủ thẳng lên slide?', 'Need TRANSPARENT captions right on the slides?')}</summary>
        <p className="small">
          {L(
            'Cài app desktop OpenLiva trên máy này → biểu tượng khay hệ thống → “Nhận phụ đề từ máy Admin khác…” → dán link Overlay mà máy Admin đưa (Khán giả & đường dẫn → Đường dẫn OBS & màn chiếu → Máy trình chiếu của diễn giả). Phụ đề hiện trong suốt, chuột bấm xuyên qua, luôn trên PowerPoint.',
            'Install the OpenLiva desktop app here → tray icon → “Receive captions from another Admin…” → paste the Overlay link from the Admin computer (Audience & links → OBS & screen links → Presenter laptop). Captions are transparent, click-through and always above PowerPoint.',
          )}
        </p>
      </details>
      {pip && createPortal(caption, pip.document.body)}
    </main>
  );
}

function PinCaption({ feed, view }: { feed: ReturnType<typeof useCaptionFeed>; view: View }) {
  const cur = feed.current;
  const prev = view.lines === 2 ? feed.history.filter((c) => c.is_final && c !== cur).at(-1) : undefined;
  return (
    <div className={`pin-caption theme-${view.theme}`} lang={feed.lang} style={{ fontSize: view.size }}>
      {prev && <p className="pin-prev">{prev.translated_text}</p>}
      <p className={`pin-cur ${cur && !cur.is_final ? 'partial' : ''}`}>{cur?.translated_text ?? '…'}</p>
    </div>
  );
}
