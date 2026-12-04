// Bảng điều khiển TRỰC TIẾP: nhìn một màn là biết mọi thứ có ổn không, sự cố hiện kèm nút sửa một chạm.
// IncidentDock: sự cố hiện ở góc dưới MỌI trang Admin (không phải đứng ở trang này mới thấy).

import { useState } from 'react';
import { formatUsd } from '../../../../src/shared/pricing.ts';
import { languageName } from '../../../../src/shared/languages.ts';
import { L, useUiLang } from '../../i18n.tsx';
import { Icon, type IconName } from '../icons.tsx';
import { readAlertPrefs, writeAlertPref, type Incident } from '../live/incidents.ts';
import { stateLabel, type AdminController } from '../useAdminController.ts';
import { SyncQuick } from './SyncPanel.tsx';
import { DisplayPicker } from '../live/DisplayPicker.tsx';
import { modeLabel } from '../modeLabels.ts';
import { openStartDialog } from './QuickStartTab.tsx';

const action = (name: string) => fetch(`/api/action/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => undefined);

function fmtUptime(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${m} ph` : `${m} ph`;
}

export function IncidentList({ incidents, snooze, compact }: { incidents: Incident[]; snooze?: (id: string) => void; compact?: boolean }) {
  return (
    <ul className={`incidents ${compact ? 'compact' : ''}`}>
      {incidents.map((i) => (
        <li key={i.id} className={`incident lvl-${i.level}`} role={i.level === 'bad' ? 'alert' : undefined}>
          <Icon name={i.level === 'info' ? 'bell' : 'alert'} size={compact ? 18 : 22} />
          <div className="incident-text">
            <b>{i.title}</b>
            {i.detail && !compact && <span>{i.detail}</span>}
          </div>
          <div className="incident-actions">
            {(compact ? i.actions.filter((a) => a.primary).slice(0, 1) : i.actions).map((a) => (
              <button key={a.label} type="button" className={a.primary ? '' : 'ghost'} onClick={a.run}>
                {a.icon && <Icon name={a.icon} size={15} />} {a.label}
              </button>
            ))}
            {snooze && i.level !== 'bad' && (
              <button type="button" className="ghost small" onClick={() => snooze(i.id)} title={L('Ẩn 5 phút', 'Hide for 5 min')}>
                <Icon name="close" size={14} />
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Góc dưới mọi trang: sự cố đang có + nút sửa. Ẩn ở trang Điều khiển trực tiếp (đã có danh sách đầy đủ). */
export function IncidentDock({ incidents, snooze, onLive }: { incidents: Incident[]; snooze: (id: string) => void; onLive: boolean }) {
  const shown = incidents.filter((i) => i.level !== 'info').slice(0, 3);
  if (onLive || shown.length === 0) return null;
  return (
    <aside className="incident-dock" aria-label={L('Sự cố đang có', 'Active incidents')}>
      <IncidentList incidents={shown} snooze={snooze} compact />
      {incidents.length > shown.length && (
        <a href="#/dashboard/live" className="small">{L(`+${incidents.length - shown.length} việc khác`, `+${incidents.length - shown.length} more`)}</a>
      )}
    </aside>
  );
}

function Tile({ icon, title, tone = 'ok', children, foot }: { icon: IconName; title: string; tone?: 'ok' | 'warn' | 'bad' | 'off'; children: React.ReactNode; foot?: React.ReactNode }) {
  return (
    <section className={`tile tone-${tone}`}>
      <header>
        <Icon name={icon} size={16} />
        <span>{title}</span>
        <span className={`dot ${tone === 'off' ? 'off' : tone}`} aria-hidden="true" />
      </header>
      <div className="tile-body">{children}</div>
      {foot && <footer>{foot}</footer>}
    </section>
  );
}

function AlertPrefs() {
  const [p, setP] = useState(readAlertPrefs);
  const perm = 'Notification' in window ? Notification.permission : 'denied';
  const set = async (k: 'sound' | 'desktop', on: boolean) => {
    if (k === 'desktop' && on && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
    writeAlertPref(k, on);
    setP(readAlertPrefs());
  };
  return (
    <div className="alert-prefs">
      <Icon name="bell" size={15} />
      <span>{L('Báo động khi có sự cố:', 'Alert on incidents:')}</span>
      <label className="chk"><input type="checkbox" checked={p.sound} onChange={(e) => void set('sound', e.target.checked)} /> {L('tiếng bíp', 'beep')}</label>
      <label className="chk">
        <input type="checkbox" checked={p.desktop && perm === 'granted'} disabled={perm === 'denied'} onChange={(e) => void set('desktop', e.target.checked)} />
        {L('thông báo Windows', 'Windows notification')}
        {perm === 'denied' && <span className="muted small"> ({L('trình duyệt đang chặn', 'blocked by the browser')})</span>}
      </label>
    </div>
  );
}

export function LiveConsole({ c, incidents, snooze }: { c: AdminController; incidents: Incident[]; snooze: (id: string) => void }) {
  const ui = useUiLang();
  const st = c.status;
  const h = st?.health;
  const live = c.running && c.sessionMode !== 'MOCK';
  const [msg, setMsg] = useState('');
  const bad = incidents.filter((i) => i.level === 'bad').length;
  const warn = incidents.filter((i) => i.level === 'warn').length;
  const activeKey = st?.keys.find((k) => k.active);
  const keyFails = st?.keys.reduce((a, k) => a + k.failures, 0) ?? 0;
  const cap = c.translation.budgetUsd;
  const spent = c.usage?.estimated_usd ?? 0;
  const listenersByLang = Object.entries(st?.room.listeners ?? {});
  const desktop = st?.desktop?.available;

  return (
    <div className="live-console">
      <section className={`live-banner ${bad ? 'bad' : warn ? 'warn' : 'ok'}`}>
        <Icon name={bad || warn ? 'alert' : 'check'} size={26} />
        <div>
          <b>
            {bad
              ? L(`${bad} sự cố cần xử lý ngay`, `${bad} incident(s) need action now`)
              : warn
                ? L(`${warn} việc cần để ý`, `${warn} thing(s) to watch`)
                : c.running
                  ? L('Mọi thứ đang ổn', 'Everything is fine')
                  : L('Chưa chạy — sẵn sàng', 'Not running — ready')}
          </b>
          <span className="muted small">{L('Tự kiểm tra mỗi giây. Sự cố mới sẽ bíp và hiện ở góc dưới mọi trang.', 'Checked every second. New incidents beep and show in the corner of every page.')}</span>
        </div>
        <AlertPrefs />
      </section>

      {incidents.length > 0 && <IncidentList incidents={incidents} snooze={snooze} />}

      <div className="tiles">
        <Tile icon="translate" title={L('Phiên dịch', 'Session')} tone={c.state === 'FATAL' ? 'bad' : c.running ? (c.state === 'RUNNING' ? 'ok' : 'warn') : 'off'}>
          <div className="tile-big">{c.sessionMode === 'MOCK' ? L('Đang chạy thử', 'Test run') : stateLabel(c.state)}</div>
          <div className="muted small">
            {c.elapsed && <span className="mono">{c.elapsed} · </span>}
            {modeLabel(c.translation.mode)} → {c.translation.targets.map((t) => languageName(t, ui)).join(', ')}
          </div>
          <div className="tile-actions">
            {c.running ? (
              <button type="button" className="danger" onClick={() => void c.stop()}><Icon name="stop" size={15} /> {L('Dừng dịch & chia sẻ', 'Stop translating & sharing')}</button>
            ) : (
              <button type="button" onClick={openStartDialog}><Icon name="play" size={15} /> {L('Bắt đầu dịch', 'Start translating')}</button>
            )}
          </div>
        </Tile>

        <Tile icon="mic" title={L('Nguồn âm thanh', 'Audio source')} tone={c.capture ? (c.level.clipping ? 'warn' : 'ok') : live ? 'bad' : 'off'}>
          <div className="tile-big ellipsis" title={c.capture?.label}>{c.capture ? c.capture.label : L('Chưa chia sẻ', 'Not sharing')}</div>
          <div className="vu small-vu" aria-hidden="true"><div className={`vu-bar ${c.level.clipping ? 'clip' : ''}`} style={{ width: `${c.capture ? c.vu : 0}%` }} /></div>
          <div className="tile-actions">
            <button type="button" className="ghost" onClick={() => void c.pickSource()}><Icon name="refresh" size={15} /> {c.running ? L('Đổi nguồn', 'Change source') : L('Chọn nguồn & dịch', 'Pick source & start')}</button>
            {c.running && c.sessionMode !== 'MOCK' && (
              <button type="button" className="ghost" onClick={c.toggleMute}><Icon name={c.state === 'PAUSED' ? 'mic' : 'micOff'} size={15} /> {c.state === 'PAUSED' ? L('Bật tiếng', 'Unmute') : L('Tắt tiếng', 'Mute')}</button>
            )}
          </div>
        </Tile>

        <Tile icon="key" title="Google · API key" tone={c.state === 'GOOGLE_DISCONNECTED' ? 'bad' : keyFails > 0 ? 'warn' : st?.keys.length ? 'ok' : 'bad'}>
          <div className="tile-big">{activeKey ? activeKey.label : st?.keys.length ? L(`${st.keys.length} key`, `${st.keys.length} keys`) : L('Chưa có key', 'No key')}</div>
          <div className="muted small">{L(`${st?.keys.length ?? 0} key · ${keyFails} lần lỗi (tự đổi key khi lỗi)`, `${st?.keys.length ?? 0} keys · ${keyFails} failures (auto-rotates)`)}</div>
          <div className="tile-actions">
            <button type="button" className="ghost" disabled={!live} onClick={() => void c.restartSession()} title={L('Đóng và mở lại phiên Google, giữ nguyên nguồn', 'Close and reopen the Google session, keep the source')}>
              <Icon name="refresh" size={15} /> {L('Mở lại phiên', 'Reopen session')}
            </button>
            <a className="btn ghost" href="#/settings/keys"><Icon name="key" size={15} /> {L('Key', 'Keys')}</a>
          </div>
        </Tile>

        <Tile
          icon="users"
          title={L('Khán giả', 'Audience')}
          tone={!h ? 'off' : h.listeners >= h.maxListeners * 0.85 || h.audioDropPct >= 5 ? 'warn' : 'ok'}
        >
          <div className="tile-big">
            {h ? (
              <>
                <Icon name="headphones" size={18} /> {h.listeners}
                <span className="muted small"> / {h.maxListeners}</span>
                <span className="tile-sep" />
                <Icon name="layers" size={18} /> {h.viewers}
                <span className="muted small"> / {h.maxViewers}</span>
              </>
            ) : '—'}
          </div>
          <div className="muted small">
            {listenersByLang.length > 0 && <>{listenersByLang.map(([l, n]) => `${l}: ${n}`).join(' · ')} · </>}
            {h ? L(`tiếng ra ${h.audioOutMbps} Mbit/s · mất ${h.audioDropPct}%`, `audio out ${h.audioOutMbps} Mbit/s · ${h.audioDropPct}% dropped`) : ''}
          </div>
          <div className="tile-actions">
            <a className="btn ghost" href="#/audience/qr"><Icon name="qr" size={15} /> {L('Mã QR', 'QR code')}</a>
            <a className="btn ghost" href="#/audience/capacity"><Icon name="zap" size={15} /> {c.audience.codec === 'adpcm16' ? L('Tiết kiệm: bật', 'Saver: on') : L('Tiết kiệm: tắt', 'Saver: off')}</a>
          </div>
        </Tile>

        <Tile icon="headphones" title={L('Giọng & phụ đề', 'Voice & captions')} tone={c.translation.mode === 'VOICE' ? 'ok' : 'off'}>
          <SyncQuick c={c} />
          <div className="tile-actions">
            {c.sessionMode === 'VOICE' && (
              <button type="button" className={`ghost ${c.monitorOn ? 'live' : ''}`} onClick={() => c.setMonitorOn(!c.monitorOn)}>
                <Icon name="headphones" size={15} /> {c.monitorOn ? L('Đang nghe', 'Listening') : L('Nghe thử', 'Listen')}
              </button>
            )}
          </div>
        </Tile>

        <Tile icon="chart" title={L('Chi phí phiên', 'Session cost')} tone={cap > 0 && spent >= cap * 0.8 ? 'warn' : 'ok'}>
          <div className="tile-big">{formatUsd(spent)}<span className="muted small"> / {cap > 0 ? formatUsd(cap) : L('không trần', 'no cap')}</span></div>
          {cap > 0 && (
            <div className="vu small-vu" aria-hidden="true"><div className="vu-bar" style={{ width: `${Math.min(100, (spent / cap) * 100)}%` }} /></div>
          )}
          <div className="tile-actions">
            {cap > 0 && <button type="button" className="ghost" onClick={() => void c.updateTranslation({ budgetUsd: Math.ceil(cap + 20) })}>+ $20</button>}
          </div>
        </Tile>

        <Tile icon="activity" title={L('Máy chủ OpenLiva', 'OpenLiva server')} tone={!h ? 'off' : h.loopLagMs > 300 ? 'bad' : h.loopLagMs > 120 ? 'warn' : c.conn === 'open' ? 'ok' : 'bad'}>
          <div className="tile-big">{h ? L(`trễ ${h.loopLagMs} ms`, `${h.loopLagMs} ms lag`) : '—'}</div>
          <div className="muted small">{h ? L(`RAM ${h.rssMb} MB · chạy ${fmtUptime(h.uptimeS)}`, `RAM ${h.rssMb} MB · up ${fmtUptime(h.uptimeS)}`) : ''}</div>
          <div className="tile-actions">
            <a className="btn ghost" href="#/usage/diagnostics"><Icon name="activity" size={15} /> {L('Nhật ký', 'Log')}</a>
          </div>
        </Tile>

        <Tile icon="layers" title={L('Màn chiếu', 'Screen')} tone={desktop && st?.desktop?.overlayVisible === false && live ? 'warn' : 'ok'}>
          <div className="tile-big">{c.style.fontSizePx}px · {c.style.maxLines} {L('dòng', 'lines')}</div>
          <div className="muted small">{c.audience.overlay ? L('Đang hiện mã QR trên màn chiếu', 'QR shown on screen') : L('Không hiện mã QR', 'QR hidden')}</div>
          {desktop && <DisplayPicker c={c} />}
          <div className="tile-actions">
            <button type="button" className="ghost" onClick={() => c.updateAudience({ overlay: !c.audience.overlay })}>
              <Icon name="qr" size={15} /> {c.audience.overlay ? L('Ẩn QR', 'Hide QR') : L('Hiện QR', 'Show QR')}
            </button>
            <a className="btn ghost" href="#/studio"><Icon name="layers" size={15} /> Studio</a>
          </div>
        </Tile>
      </div>

      <section className="pad" aria-label={L('Nút nhanh', 'Quick buttons')}>
        <h3>{L('Nút nhanh khi đang chiếu', 'Quick buttons while live')}</h3>
        <div className="pad-grid">
          <button type="button" className="ghost" onClick={c.clearCaption}><Icon name="eraser" size={18} /> {L('Xóa phụ đề', 'Clear captions')}</button>
          <button type="button" className="ghost" onClick={() => void action('fontDown')}><b>A−</b> {L('Chữ nhỏ lại', 'Smaller')}</button>
          <button type="button" className="ghost" onClick={() => void action('fontUp')}><b>A+</b> {L('Chữ to lên', 'Bigger')}</button>
          <button type="button" className="ghost" onClick={() => void action('nextPreset')}><Icon name="layers" size={18} /> {L('Mẫu kế tiếp', 'Next preset')}</button>
          {desktop && (
            <>
              <button type="button" className="ghost" onClick={() => void action('toggleOverlay').then(() => c.refreshStatus())}>
                <Icon name="layers" size={18} /> {st?.desktop?.overlayVisible ? L('Ẩn phụ đề nổi', 'Hide desktop captions') : L('Hiện phụ đề nổi', 'Show desktop captions')}
              </button>
              <button type="button" className="ghost" onClick={() => void action('editOverlay')}><Icon name="grid" size={18} /> {L('Kéo thả phụ đề', 'Drag captions')}</button>
            </>
          )}
          <button type="button" className="ghost" onClick={() => c.updateAudience({ overlay: !c.audience.overlay })}><Icon name="qr" size={18} /> {c.audience.overlay ? L('Ẩn QR trên màn', 'Hide on-screen QR') : L('QR lên màn chiếu', 'QR on screen')}</button>
        </div>
        <form
          className="announce"
          onSubmit={(e) => {
            e.preventDefault();
            c.sendTestCaption(msg);
            setMsg('');
          }}
        >
          <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={L('Gõ một dòng thông báo để hiện lên màn chiếu (vd. “Giải lao 15 phút”)…', 'Type a line to show on screen (e.g. “15-minute break”)…')} maxLength={200} />
          <button type="submit" disabled={!msg.trim() || !c.running}><Icon name="send" size={15} /> {L('Hiện lên màn', 'Show')}</button>
        </form>
        {!c.running && <p className="muted small">{L('Dòng thông báo chỉ gửi được khi đang dịch hoặc chạy thử.', 'Announcements work while translating or in a test run.')}</p>}
      </section>
    </div>
  );
}
