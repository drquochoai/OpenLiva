import { useCallback, useEffect, useRef, useState } from 'react';
import type { CaptionEvent, OverlayQr, OverlayStyle, SessionStatusEvent, ViewerEvent } from '../../../src/shared/events.ts';
import { DEFAULT_PRESET_ID, PRESETS } from '../../../src/shared/presets.ts';
import { useJsonSocket } from './socket.ts';

interface LangFeed {
  current: CaptionEvent | null;
  history: CaptionEvent[];
}

interface FeedState {
  byLang: Record<string, LangFeed>;
  style: OverlayStyle;
  status: SessionStatusEvent | null;
  qr: OverlayQr | null;
}

/**
 * Nhận luồng phụ đề (mọi ngôn ngữ đích của phòng) và giữ phụ đề hiện tại cho TỪNG ngôn ngữ.
 * `lang` = ngôn ngữ muốn xem; bỏ trống → ngôn ngữ đích chính (đầu tiên) của phiên.
 * Phụ đề tự ẩn sau display_hold_ms; mất kết nối thì ẩn phụ đề cũ (đặc tả M14).
 */
export function useCaptionFeed(path: string | null, historySize = 50, lang?: string | null) {
  const [state, setState] = useState<FeedState>({
    byLang: {},
    style: structuredClone(PRESETS[DEFAULT_PRESET_ID]!),
    status: null,
    qr: null,
  });
  const hideTimers = useRef(new Map<string, number>());

  const onMessage = useCallback(
    (e: ViewerEvent) => {
      switch (e.event_type) {
        case 'translation.final':
        case 'translation.partial': {
          const l = e.target_lang;
          window.clearTimeout(hideTimers.current.get(l));
          hideTimers.current.set(
            l,
            window.setTimeout(
              () => setState((s) => ({ ...s, byLang: { ...s.byLang, [l]: { history: s.byLang[l]?.history ?? [], current: null } } })),
              Math.max(2000, e.display_hold_ms),
            ),
          );
          setState((s) => {
            const prev = s.byLang[l] ?? { current: null, history: [] };
            const history = e.is_final ? [...prev.history.filter((h) => h.utterance_id !== e.utterance_id), e].slice(-historySize) : prev.history;
            return { ...s, byLang: { ...s.byLang, [l]: { current: e, history } } };
          });
          break;
        }
        case 'caption.clear':
          for (const t of hideTimers.current.values()) window.clearTimeout(t);
          setState((s) => ({
            ...s,
            byLang: Object.fromEntries(Object.entries(s.byLang).map(([k, v]) => [k, { ...v, current: null }])),
          }));
          break;
        case 'caption.style':
          setState((s) => ({ ...s, style: e.style, qr: e.qr ?? null }));
          break;
        case 'session.status':
          setState((s) => ({ ...s, status: e }));
          break;
      }
    },
    [historySize],
  );

  const conn = useJsonSocket<ViewerEvent>(path, onMessage);

  useEffect(() => {
    if (conn.state === 'closed')
      setState((s) => ({ ...s, byLang: Object.fromEntries(Object.entries(s.byLang).map(([k, v]) => [k, { ...v, current: null }])) }));
  }, [conn.state]);

  useEffect(() => () => hideTimers.current.forEach((t) => window.clearTimeout(t)), []);

  const targets = state.status?.targets ?? [];
  const activeLang = lang || targets[0] || Object.keys(state.byLang)[0] || 'vi';
  const feed = state.byLang[activeLang] ?? { current: null, history: [] };
  return { ...feed, style: state.style, status: state.status, qr: state.qr, conn, lang: activeLang, targets };
}

export function viewerQuery(): { room: string; token: string; lang: string | null } {
  const room = location.pathname.split('/')[2] || 'main';
  const q = new URLSearchParams(location.search);
  return { room, token: q.get('token') ?? '', lang: q.get('lang') };
}

/** Đổi tham số ?lang= trên thanh địa chỉ mà không tải lại trang. */
export function setLangParam(lang: string): void {
  const u = new URL(location.href);
  u.searchParams.set('lang', lang);
  history.replaceState(null, '', u);
}
