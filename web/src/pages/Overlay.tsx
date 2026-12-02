import { useEffect, useState } from 'react';
import { OverlayEditor } from './OverlayEditor.tsx';
import { CaptionBlock, CaptionStage, pageBackground } from '../components/CaptionView.tsx';
import { L } from '../i18n.tsx';
import { useCaptionFeed, viewerQuery } from '../lib/captions.ts';
import { QrCornerBox } from '../admin/tabs/AudienceTab.tsx';

/**
 * /overlay/{room}?token=...&lang=vi — lớp phụ đề nền trong suốt, chỉ đọc.
 * Dùng làm OBS Browser Source (1920×1080) đặt trên slide; không chứa điều khiển admin.
 * Không có ?lang → hiện ngôn ngữ đích chính của phiên. Nhiều ngôn ngữ: mỗi ngôn ngữ một Browser Source.
 */
export function OverlayPage() {
  const { room, token, lang } = viewerQuery();
  // ?desktop=1: cửa sổ nổi của app desktop — luôn trong suốt, bỏ qua nền đen/xanh của mẫu.
  const desktop = new URLSearchParams(location.search).get('desktop') === '1';
  const feed = useCaptionFeed(token ? `/ws/caption/${room}?token=${encodeURIComponent(token)}` : null, 4, lang);
  const editing = useDesktopEditing(desktop);

  useEffect(() => {
    const bg = desktop ? 'transparent' : pageBackground(feed.style);
    document.documentElement.style.background = bg;
    document.body.style.background = bg;
    document.body.style.margin = '0';
    document.body.style.overflow = 'hidden';
  }, [feed.style, desktop]);

  if (!token || feed.conn.closeCode === 4401) {
    return <div className="overlay-error">{L('Thiếu hoặc sai viewer token. Sao chép đường dẫn Overlay từ trang Admin.', 'Missing or invalid viewer token. Copy the Overlay link from the Admin page.')}</div>;
  }

  if (editing.on) {
    return (
      <OverlayEditor style={feed.style} text={feed.current?.translated_text ?? ''} lang={feed.lang} onDone={editing.done} {...(editing.key ? { doneKey: editing.key } : {})} />
    );
  }

  return (
    <CaptionStage fill>
      {(scale) => (
        <>
          <CaptionBlock text={feed.current?.translated_text ?? ''} utteranceId={feed.current?.utterance_id} style={feed.style} scale={scale} lang={feed.lang} />
          {feed.qr && <QrCornerBox svg={feed.qr.svg} label={feed.qr.label} position={feed.qr.position} sizePct={feed.qr.sizePct} scale={scale} />}
        </>
      )}
    </CaptionStage>
  );
}

/** App desktop: chế độ chỉnh nhanh do app bật/tắt (phím tắt, khay hệ thống, Admin). */
function useDesktopEditing(desktop: boolean) {
  const [on, setOn] = useState(false);
  const [key, setKey] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!desktop) return;
    const h = (e: Event) => setOn(Boolean((e as CustomEvent<boolean>).detail));
    window.addEventListener('ol-edit', h);
    // Trang vừa tải lại giữa lúc đang chỉnh → hỏi trạng thái.
    void fetch('/api/status')
      .then((r) => r.json())
      .then((j: { desktop?: { editing?: boolean }; hotkeys?: { editOverlay?: string } }) => {
        if (j.desktop?.editing) setOn(true);
        setKey(j.hotkeys?.editOverlay);
      })
      .catch(() => undefined);
    return () => window.removeEventListener('ol-edit', h);
  }, [desktop]);
  const done = () => {
    setOn(false);
    void fetch('/api/desktop/overlay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ edit: false }) }).catch(() => undefined);
  };
  return { on, key, done };
}
