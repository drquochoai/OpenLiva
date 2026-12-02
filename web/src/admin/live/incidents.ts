// Phát hiện sự cố khi đang trình chiếu trực tiếp + báo động ngay (tiếng bíp, thông báo hệ thống, tiêu đề tab nhấp nháy).
// Mỗi sự cố đi kèm NÚT SỬA một chạm, hiện ở bảng điều khiển trực tiếp và ở góc dưới mọi trang Admin.

import { useEffect, useRef, useState } from 'react';
import { estimateUsdPerHour, formatUsd } from '../../../../src/shared/pricing.ts';
import { PROVIDERS, type ProviderId } from '../../../../src/shared/providers.ts';
import { L } from '../../i18n.tsx';
import type { IconName } from '../icons.tsx';
import type { AdminController } from '../useAdminController.ts';

export type IncidentLevel = 'bad' | 'warn' | 'info';

export interface IncidentAction {
  label: string;
  icon?: IconName;
  run: () => void;
  primary?: boolean;
}

export interface Incident {
  id: string;
  level: IncidentLevel;
  title: string;
  detail?: string;
  actions: IncidentAction[];
}

const go = (hash: string) => {
  location.hash = `/${hash}`;
};
const switchProvider = (p: ProviderId) =>
  void fetch('/api/rooms/main/provider', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: p }) }).catch(() => undefined);
const action = (name: string) => void fetch(`/api/action/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => undefined);

/** Bao lâu không có tiếng (đang dịch) thì báo. */
const SILENT_WARN_MS = 15_000;
/** Có tiếng mà không ra phụ đề bao lâu thì báo. */
const NO_CAPTION_WARN_MS = 40_000;

export function useIncidents(c: AdminController): Incident[] {
  const now = Date.now();
  const loudAt = useRef(now);
  const clipStreak = useRef(0);
  const captionAt = useRef(now);
  const lastCaptionId = useRef<string | undefined>(undefined);
  const runningSince = useRef<number | null>(null);
  // Đồng hồ 1 s để các luật "đã im bao lâu" tự cập nhật kể cả khi không có sự kiện mới.
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setTick((x) => x + 1), 1000);
    return () => window.clearInterval(t);
  }, []);

  if (c.running && runningSince.current === null) {
    runningSince.current = now;
    loudAt.current = now;
    captionAt.current = now;
  }
  if (!c.running) runningSince.current = null;
  if (c.vu > 6) loudAt.current = now;
  clipStreak.current = c.level.clipping ? clipStreak.current + 1 : Math.max(0, clipStreak.current - 1);
  const lastId = c.captions.at(-1)?.utterance_id;
  if (lastId !== lastCaptionId.current) {
    lastCaptionId.current = lastId;
    captionAt.current = now;
  }

  const out: Incident[] = [];
  const st = c.status;
  const live = c.running && c.sessionMode !== 'MOCK' && !c.syncTest;

  if (c.conn !== 'open') {
    out.push({
      id: 'conn',
      level: 'bad',
      title: L('Mất kết nối với server OpenLiva', 'Lost connection to the OpenLiva server'),
      detail: L('Đang tự nối lại. Nếu quá 10 giây: kiểm tra app OpenLiva còn chạy không, rồi tải lại trang.', 'Reconnecting. If it takes over 10 s: check the OpenLiva app is still running, then reload.'),
      actions: [{ label: L('Tải lại trang', 'Reload page'), icon: 'refresh', run: () => location.reload(), primary: true }],
    });
  }
  if (c.needsClick) {
    out.push({
      id: 'needs-click',
      level: 'bad',
      title: L('Phím tắt muốn bắt đầu dịch — cần bạn chọn tab', 'Hotkey wants to start — pick the tab'),
      actions: [{ label: L('Chọn tab & dịch', 'Pick tab & translate'), icon: 'play', run: () => void c.start(), primary: true }],
    });
  }
  if (c.state === 'FATAL') {
    out.push({
      id: 'fatal',
      level: 'bad',
      title: L('Phiên dịch bị lỗi và đã dừng', 'The session failed and stopped'),
      ...(c.session?.message ? { detail: c.session.message } : {}),
      actions: [
        { label: L('Bắt đầu lại', 'Start again'), icon: 'play', run: () => void c.start(), primary: true },
        { label: L('Xem API key', 'Check API keys'), icon: 'key', run: () => go('settings/keys') },
      ],
    });
  }
  if (c.state === 'GOOGLE_DISCONNECTED') {
    out.push({
      id: 'google',
      level: 'bad',
      title: L('Nhà cung cấp mất kết nối — đang tự nối lại', 'Provider disconnected — reconnecting'),
      detail: c.session?.message ?? L('Thường tự hết sau vài giây; hỏng hẳn thì tự chuyển nhà cung cấp dự phòng (Dịch → Nhà cung cấp). Lâu hơn 15 giây: bấm “Mở lại phiên”, nguồn âm thanh vẫn giữ nguyên.', 'Usually recovers in seconds; if it fails completely the backup provider takes over (Translate → Providers). Over 15 s: press “Reopen session”; the audio source is kept.'),
      actions: [
        { label: L('Mở lại phiên ngay', 'Reopen session now'), icon: 'refresh', run: () => void c.restartSession(), primary: true },
        { label: L('Xem API key', 'Check API keys'), icon: 'key', run: () => go('settings/keys') },
      ],
    });
  }
  const fb = st?.room.providerFallback;
  if (c.running && fb) {
    const from = PROVIDERS[fb.from].name;
    const to = PROVIDERS[fb.to].name;
    const usd = c.sessionMode && c.sessionMode !== 'MOCK' ? estimateUsdPerHour(c.sessionMode, 1, 1, fb.to) : 0;
    const notes = [
      fb.toVoiceModel
        ? L(`Chỉ chữ đã rơi từ dịch thẳng (${from}) sang model dạng VOICE (${to}) — vẫn chỉ hiện chữ, không phát giọng.`, `Text only fell back from direct translation (${from}) to a VOICE model (${to}) — still text only, no voice played.`)
        : '',
      fb.glossaryLost ? L('Bảng thuật ngữ KHÔNG còn được áp.', 'The glossary is NOT applied any more.') : '',
      usd ? L(`Chi phí ~${formatUsd(usd)}/giờ mỗi ngôn ngữ.`, `Cost ~${formatUsd(usd)}/hour per language.`) : '',
      fb.manual ? '' : L(`Lý do: ${fb.reason}`, `Reason: ${fb.reason}`),
    ].filter(Boolean);
    out.push({
      id: `provider-fallback-${fb.from}-${fb.to}`,
      level: fb.manual ? 'info' : 'warn',
      title: fb.manual
        ? L(`Đang dùng ${to} (bạn chọn) thay vì ${from}`, `Using ${to} (your choice) instead of ${from}`)
        : L(`${from} lỗi — đang chạy dự phòng ${to}`, `${from} failed — running on backup ${to}`),
      detail: notes.join(' '),
      actions: [
        { label: L(`Thử lại ${from}`, `Retry ${from}`), icon: 'refresh', run: () => switchProvider(fb.from), primary: true },
        { label: L(`Xem key ${from}`, `Check ${from} keys`), icon: 'key', run: () => go('settings/keys') },
      ],
    });
  }
  if ((c.state === 'SOURCE_LOST' && c.sessionMode !== 'MOCK') || (live && !c.capture)) {
    out.push({
      id: 'source-lost',
      level: 'bad',
      title: L('Mất nguồn âm thanh', 'Audio source lost'),
      detail: L('Tab/micro đang chia sẻ đã đóng hoặc bị rút. Chọn lại nguồn để dịch tiếp, phiên Google vẫn mở.', 'The shared tab/mic closed or was unplugged. Pick the source again; the Google session stays open.'),
      actions: [{ label: L('Chọn lại nguồn', 'Pick source again'), icon: 'mic', run: () => void c.pickSource(), primary: true }],
    });
  }
  if (c.state === 'PAUSED') {
    out.push({
      id: 'muted',
      level: 'warn',
      title: L('Đang tắt tiếng đầu vào — khán giả không nghe được gì', 'Input is muted — the audience hears nothing'),
      actions: [{ label: L('Bật lại tiếng', 'Unmute'), icon: 'mic', run: c.toggleMute, primary: true }],
    });
  }
  if (live && c.capture && c.state === 'RUNNING' && now - loudAt.current > SILENT_WARN_MS) {
    out.push({
      id: 'silent',
      level: 'warn',
      title: L(`Không nghe thấy tiếng ${Math.round((now - loudAt.current) / 1000)} giây`, `No sound for ${Math.round((now - loudAt.current) / 1000)} s`),
      detail: L('Diễn giả đang nghỉ? Nếu không: kiểm tra tab có đang phát, mixer có mở fader, dây có lỏng.', 'Is the speaker pausing? If not: check the tab is playing, the mixer fader is up, the cable is in.'),
      actions: [{ label: L('Đổi nguồn khác', 'Change source'), icon: 'mic', run: () => void c.pickSource(), primary: true }],
    });
  }
  if (live && clipStreak.current > 20) {
    out.push({
      id: 'clip',
      level: 'warn',
      title: L('Âm vào quá to, bị méo', 'Input too loud, distorting'),
      detail: L('Hạ gain/fader ở mixer cho thanh mức âm dừng ở giữa. Âm méo làm dịch sai.', 'Lower the mixer gain/fader so the meter sits mid-way. Distortion hurts accuracy.'),
      actions: [{ label: L('Xem mức âm', 'Show level'), icon: 'mic', run: () => go('translate/source') }],
    });
  }
  if (live && c.state === 'RUNNING' && now - loudAt.current < 3000 && now - captionAt.current > NO_CAPTION_WARN_MS) {
    out.push({
      id: 'no-captions',
      level: 'warn',
      title: L(`Có tiếng nhưng ${Math.round((now - captionAt.current) / 1000)} giây chưa ra phụ đề`, `Sound but no captions for ${Math.round((now - captionAt.current) / 1000)} s`),
      detail: L('Google có thể đang kẹt. Mở lại phiên mất ~3 giây, nguồn âm thanh giữ nguyên.', 'Google may be stuck. Reopening takes ~3 s; the source is kept.'),
      actions: [{ label: L('Mở lại phiên Google', 'Reopen Google session'), icon: 'refresh', run: () => void c.restartSession(), primary: true }],
    });
  }
  if (st && st.keys.length === 0) {
    out.push({
      id: 'no-key',
      level: 'info',
      title: L('Chưa có Google API key', 'No Google API key'),
      actions: [{ label: L('Dán API key', 'Add API key'), icon: 'key', run: () => go('settings/keys'), primary: true }],
    });
  } else if (st && st.keys.length > 0 && st.keys.every((k) => k.coolingDownMs > 0 || (k.failures > 0 && !k.active))) {
    out.push({
      id: 'keys-down',
      level: 'bad',
      title: L('Mọi API key đang lỗi hoặc tạm nghỉ', 'Every API key is failing or cooling down'),
      detail: st.keys.find((k) => k.lastError)?.lastError ?? undefined,
      actions: [{ label: L('Thêm / kiểm tra key', 'Add / check keys'), icon: 'key', run: () => go('settings/keys'), primary: true }],
    });
  }
  const cap = c.translation.budgetUsd;
  const spent = c.usage?.estimated_usd ?? 0;
  if (live && cap > 0 && spent >= cap * 0.8) {
    out.push({
      id: 'budget',
      level: spent >= cap * 0.95 ? 'bad' : 'warn',
      title: L(`Sắp chạm trần chi phí: ${formatUsd(spent)} / ${formatUsd(cap)}`, `Near the cost cap: ${formatUsd(spent)} / ${formatUsd(cap)}`),
      detail: L('Chạm trần thì phiên tự dừng.', 'The session stops at the cap.'),
      actions: [{ label: L('Nâng trần thêm $20', 'Raise cap by $20'), icon: 'zap', run: () => void c.updateTranslation({ budgetUsd: Math.ceil(cap + 20) }), primary: true }],
    });
  }
  if (c.echoDetected) {
    out.push({
      id: 'echo',
      level: 'warn',
      title: L('Nghi có tiếng vọng — tạm tắt âm Admin 20 giây', 'Possible echo — Admin audio paused for 20 s'),
      detail: L(
        'Tự bật lại, không cần bấm gì. Phụ đề và người nghe KHÔNG bị ảnh hưởng. Lặp lại thường xuyên → chia sẻ đúng một TAB thay vì cả màn hình, hoặc đeo tai nghe thay vì loa.',
        'Resumes automatically. Captions and listeners are NOT affected. If it keeps happening, share a single TAB instead of the screen, or use headphones instead of speakers.',
      ),
      actions: [{ label: L('Bật lại ngay', 'Resume now'), icon: 'headphones', run: c.clearEcho }],
    });
  }
  const h = st?.health;
  if (h) {
    if (h.loopLagMs > 120) {
      out.push({
        id: 'lag',
        level: h.loopLagMs > 300 ? 'bad' : 'warn',
        title: L(`Server chậm (trễ xử lý ${h.loopLagMs} ms)`, `Server is slow (${h.loopLagMs} ms processing lag)`),
        detail: L('Máy quá tải: đóng bớt ứng dụng nặng, cắm sạc, tắt quét virus tạm thời. Đông người: dùng âm thanh tiết kiệm.', 'Overloaded: close heavy apps, plug in power, pause antivirus scans. Large audience: use the bandwidth saver.'),
        actions: [{ label: L('Xem sức khỏe', 'View health'), icon: 'activity', run: () => go('dashboard/live') }],
      });
    }
    if (h.maxListeners > 0 && h.listeners >= h.maxListeners * 0.85) {
      out.push({
        id: 'listeners-full',
        level: h.listeners >= h.maxListeners ? 'bad' : 'warn',
        title: L(`Sắp đầy chỗ nghe: ${h.listeners}/${h.maxListeners}`, `Listening slots almost full: ${h.listeners}/${h.maxListeners}`),
        detail: L('Người tới sau sẽ bị từ chối. Tăng MAX_LISTENERS trong file .env rồi khởi động lại (giữa giờ nghỉ).', 'Late comers get refused. Raise MAX_LISTENERS in .env and restart (during a break).'),
        actions: [{ label: L('Xem khán giả', 'View audience'), icon: 'users', run: () => go('audience/capacity') }],
      });
    }
    if (h.listeners > 0 && h.audioDropPct >= 5) {
      const saver = c.audience.codec === 'adpcm16';
      out.push({
        id: 'wifi-congested',
        level: h.audioDropPct >= 15 ? 'bad' : 'warn',
        title: L(`Wi-Fi khán giả nghẽn: mất ${h.audioDropPct}% tiếng`, `Audience Wi-Fi congested: ${h.audioDropPct}% audio dropped`),
        detail: saver
          ? L('Đã ở chế độ tiết kiệm. Cần thêm điểm phát Wi-Fi hoặc nhờ khán giả dùng trang Xem phụ đề.', 'Already in saver mode. Add Wi-Fi access points or ask some people to use the captions page.')
          : L('Chuyển sang âm thanh tiết kiệm (64 kbit/s) giảm một nửa băng thông.', 'Switch to the bandwidth saver (64 kbit/s) to halve the load.'),
        actions: saver ? [] : [{ label: L('Bật tiết kiệm băng thông', 'Turn on bandwidth saver'), icon: 'zap', run: () => c.updateAudience({ codec: 'adpcm16' }), primary: true }],
      });
    }
  }
  if (st?.lan.error) {
    out.push({
      id: 'lan-error',
      level: 'bad',
      title: L('Không mở được cổng cho điện thoại khán giả', 'Cannot open the audience port'),
      detail: st.lan.error,
      actions: [{ label: L('Mở Khán giả & QR', 'Open Audience & QR'), icon: 'qr', run: () => go('audience/qr'), primary: true }],
    });
  }
  if (c.audience.overlay && st && !st.lan.enabled) {
    out.push({
      id: 'qr-no-lan',
      level: 'warn',
      title: L('Mã QR trên màn chiếu đang ẩn vì chưa bật cho điện thoại vào', 'The on-screen QR is hidden: phone access is off'),
      actions: [{ label: L('Bật cho điện thoại vào', 'Allow phones'), icon: 'wifi', run: () => void c.setLan(true), primary: true }],
    });
  }
  const net = st?.lan.networks?.find((n) => n.address === st.lan.address);
  if (st?.lan.enabled && net && !net.audienceFriendly) {
    out.push({
      id: 'qr-network',
      level: 'warn',
      title: L(`Mã QR đang dùng mạng “${net.name}” — điện thoại khán giả thường không vào được`, `The QR uses “${net.name}” — audience phones usually cannot reach it`),
      actions: [{ label: L('Chọn mạng khác', 'Pick another network'), icon: 'wifi', run: () => go('audience/qr'), primary: true }],
    });
  }
  if (st?.desktop?.available && live && st.desktop.overlayVisible === false) {
    out.push({
      id: 'overlay-hidden',
      level: 'info',
      title: L('Phụ đề nổi trên màn hình đang ẩn', 'Desktop captions are hidden'),
      actions: [{ label: L('Hiện phụ đề nổi', 'Show desktop captions'), icon: 'layers', run: () => action('toggleOverlay'), primary: true }],
    });
  }
  if (c.lastError && now - c.lastError.at < 120_000 && !out.some((i) => i.level === 'bad')) {
    out.push({
      id: `log-${c.lastError.at}`,
      level: 'warn',
      title: L('Lỗi vừa xảy ra', 'An error just happened'),
      detail: c.lastError.message.replace(/^\[[^\]]+\]\s*/, '').slice(0, 220),
      actions: [
        { label: L('Xem nhật ký', 'Open log'), icon: 'activity', run: () => go('usage/diagnostics') },
        { label: L('Bỏ qua', 'Dismiss'), icon: 'close', run: c.clearLastError },
      ],
    });
  }
  return out;
}

// ---------------- Báo động ----------------

function beep(level: IncidentLevel): void {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = level === 'bad' ? 880 : 660;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + (level === 'bad' ? 0.5 : 0.25));
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.55);
    o.onended = () => void ctx.close();
  } catch {
    /* trình duyệt chặn âm thanh khi chưa có thao tác */
  }
}

export function readAlertPrefs(): { sound: boolean; desktop: boolean } {
  try {
    return { sound: localStorage.getItem('openliva.alert.sound') !== '0', desktop: localStorage.getItem('openliva.alert.desktop') === '1' };
  } catch {
    return { sound: true, desktop: false };
  }
}
export function writeAlertPref(key: 'sound' | 'desktop', on: boolean): void {
  try {
    localStorage.setItem(`openliva.alert.${key}`, on ? '1' : '0');
  } catch {
    /* bỏ qua */
  }
}

/**
 * Sự cố MỚI xuất hiện → bíp (lỗi nặng 880 Hz, cảnh báo 660 Hz), thông báo hệ thống (nếu đã cho phép),
 * tiêu đề tab đổi thành "⚠ (n) …" để thấy ngay cả khi đang ở cửa sổ khác. Sự cố đã báo không bíp lại.
 */
export function useIncidentAlerts(incidents: Incident[], snoozed: Set<string>): void {
  const seen = useRef(new Set<string>());
  const baseTitle = useRef(document.title);
  useEffect(() => {
    const active = incidents.filter((i) => i.level !== 'info' && !snoozed.has(i.id));
    const prefs = readAlertPrefs();
    for (const i of active) {
      if (seen.current.has(i.id)) continue;
      seen.current.add(i.id);
      if (prefs.sound) beep(i.level);
      if (prefs.desktop && i.level === 'bad' && 'Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification(`OpenLiva: ${i.title}`, { body: i.detail ?? '', tag: i.id, silent: true });
        } catch {
          /* bỏ qua */
        }
      }
    }
    // Sự cố đã hết → lần sau xuất hiện lại sẽ báo lại.
    for (const id of [...seen.current]) if (!active.some((i) => i.id === id)) seen.current.delete(id);
    const bad = active.filter((i) => i.level === 'bad').length;
    document.title = active.length ? `${bad ? '⛔' : '⚠'} (${active.length}) ${baseTitle.current}` : baseTitle.current;
  }, [incidents, snoozed]);
  useEffect(() => () => void (document.title = baseTitle.current), []);
}
