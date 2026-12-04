// Chọn màn hình cho cửa sổ phụ đề nổi (app desktop). Dùng ở Điều khiển trực tiếp và Cài đặt → Phụ đề nổi.
// Hội nghị một máy hai màn hình: màn 1 điều khiển, màn 2 chiếu lên hội trường + chia sẻ Zoom → chọn màn 2.

import { L, serverError, useUiLang } from '../../i18n.tsx';
import type { AdminController } from '../useAdminController.ts';

export async function setDesktopOverlay(c: AdminController, body: { visible?: boolean; displayId?: number; edit?: boolean }): Promise<void> {
  try {
    const r = await fetch('/api/desktop/overlay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(serverError((await r.json().catch(() => ({}))) as { error?: string }));
  } catch (e) {
    c.setError((e as Error).message);
  }
  await c.refreshStatus();
}

/** Mỗi màn hình một nút; bấm = chuyển phụ đề nổi sang màn đó và hiện luôn. */
export function DisplayPicker({ c, showLabels = false }: { c: AdminController; showLabels?: boolean }) {
  useUiLang();
  const d = c.status?.desktop;
  if (!d?.available) return null;
  if (d.displays.length < 2) {
    return (
      <p className="hint">
        {L(
          'Windows chỉ thấy 1 màn hình. Muốn phụ đề ở màn chiếu riêng: bấm Win + P → chọn “Mở rộng” (Extend), không chọn “Nhân bản” (Duplicate).',
          'Windows sees only 1 display. To put captions on the projector only: press Win + P → “Extend”, not “Duplicate”.',
        )}
      </p>
    );
  }
  return (
    <div>
      <div className="seg-mini" role="group" aria-label={L('Hiện phụ đề nổi ở màn hình', 'Show desktop captions on display')}>
        {d.displays.map((x) => {
          const on = d.displayId === x.id && !!d.overlayVisible;
          return (
            <button key={x.id} type="button" className={on ? 'on' : ''} aria-pressed={on} title={x.label} onClick={() => void setDesktopOverlay(c, { displayId: x.id, visible: true })}>
              {L(`Màn hình ${x.id}`, `Display ${x.id}`)}
              {x.primary ? ` (${L('chính', 'primary')})` : ''}
            </button>
          );
        })}
      </div>
      {showLabels && (
        <ul className="muted small">
          {d.displays.map((x) => (
            <li key={x.id}>{x.label}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
