import { APP_VERSION } from '../lib/project.ts';
import { useEffect, useRef, useState } from 'react';
import { formatUsd } from '../../../src/shared/pricing.ts';
import { L, LangSwitch } from '../i18n.tsx';
import { Icon, type IconName } from './icons.tsx';
import { StudioTab } from './tabs/StudioTab.tsx';
import { UsageTab } from './tabs/UsageTab.tsx';
import { LatencyTab } from './tabs/LatencyTab.tsx';
import { SettingsTab } from './tabs/SettingsTab.tsx';
import { GuideTab } from './tabs/GuideTab.tsx';
import { RecordingsTab } from './tabs/RecordingsTab.tsx';
import { QuickStartTab, START_DIALOG_EVENT, StartDialog, openStartDialog } from './tabs/QuickStartTab.tsx';
import { AudienceTab, PrintSheet } from './tabs/AudienceTab.tsx';
import { IncidentDock } from './tabs/LiveTab.tsx';
import { useIncidentAlerts, useIncidents } from './live/incidents.ts';
import { DashboardTab, DiagnosticsTab, TranslateTab } from './tabs/tabs.tsx';
import { SubTabs, useSubTab } from './controls.tsx';
import { modeShort } from './modeLabels.ts';
import { ThemeMenu } from './theme.tsx';
import { formatVnd, useVndRate } from './vnd.ts';
import { stateLabel, useAdminController, type AdminController } from './useAdminController.ts';

type TabId = 'start' | 'dashboard' | 'translate' | 'studio' | 'audience' | 'recordings' | 'usage' | 'settings' | 'guide';
type Group = 'run' | 'setup' | 'data' | 'system';

// Menu trái: 9 mục, chia 4 nhóm. Các mục cũ trùng nội dung đã gộp lại:
//  • Nguồn âm thanh → Dịch & âm thanh / Nguồn âm thanh   • Liên kết → Khán giả & đường dẫn / Đường dẫn
//  • Chẩn đoán → Thống kê & nhật ký / API key & nhật ký   Đường dẫn cũ (#/source, #/links, #/diagnostics) vẫn mở đúng chỗ mới.
const TABS = (): { id: TabId; group: Group; label: string; icon: IconName; desc: string }[] => [
  { id: 'start', group: 'run', label: L('Bắt đầu', 'Start here'), icon: 'play', desc: L('3 bước: chọn kiểu dịch → chọn nguồn âm thanh → chọn kiểu phụ đề, rồi bấm Bắt đầu', '3 steps: how to translate → where the sound comes from → caption style, then press Start') },
  { id: 'dashboard', group: 'run', label: L('Điều khiển trực tiếp', 'Live control'), icon: 'dashboard', desc: L('Khi đang chiếu: sức khỏe hệ thống, sự cố kèm nút sửa một chạm, nút nhanh, xem trước màn chiếu', 'While live: system health, incidents with one-click fixes, quick buttons, screen preview') },
  { id: 'translate', group: 'setup', label: L('Dịch & âm thanh', 'Translation & audio'), icon: 'translate', desc: L('Cài chi tiết: kiểu dịch, ngôn ngữ, nhà cung cấp, chi phí, nguồn âm thanh, đồng bộ giọng, thuật ngữ', 'Details: mode, languages, providers, cost, audio source, voice sync, glossary') },
  { id: 'studio', group: 'setup', label: 'Overlay Studio', icon: 'layers', desc: L('Mẫu có sẵn, kéo thả vị trí, kiểu chữ, nền', 'Presets, drag-and-drop layout, text, background') },
  { id: 'audience', group: 'setup', label: L('Khán giả & đường dẫn', 'Audience & links'), icon: 'qr', desc: L('Điện thoại khán giả (mã QR, tờ in, sức chứa) và đường dẫn OBS / màn chiếu / máy diễn giả', 'Audience phones (QR, printout, capacity) and OBS / screen / presenter links') },
  { id: 'recordings', group: 'data', label: L('Bản ghi', 'Recordings'), icon: 'headphones', desc: L('Âm thanh gốc, giọng dịch (WAV) và phụ đề SRT của từng phiên, lưu trên máy', 'Original audio, translated voice (WAV) and SRT subtitles per session, stored locally') },
  { id: 'usage', group: 'data', label: L('Thống kê & nhật ký', 'Usage & log'), icon: 'chart', desc: L('Chi phí theo phiên/ngày, tình trạng API key, nhật ký hệ thống', 'Cost per session/day, API key health, system log') },
  { id: 'settings', group: 'system', label: L('Cài đặt', 'Settings'), icon: 'settings', desc: L('API key, bắt đầu & dừng, phụ đề nổi, phím tắt, giấy phép', 'API keys, start & stop, desktop captions, hotkeys, license') },
  { id: 'guide', group: 'system', label: L('Hướng dẫn', 'Guide'), icon: 'book', desc: L('Giới thiệu, vận hành từng bước, hội nghị 4 000+ người, xử lý mọi sự cố, tác giả', 'About, step-by-step operation, 4,000+ events, every incident and its fix, author') },
];

const GROUPS = (): { id: Group; label: string }[] => [
  { id: 'run', label: L('Vận hành', 'Run') },
  { id: 'setup', label: L('Thiết lập', 'Set up') },
  { id: 'data', label: L('Theo dõi', 'Review') },
  { id: 'system', label: L('Hệ thống', 'System') },
];

/** Mục cũ → chỗ mới (giữ link/bookmark cũ chạy được). */
const LEGACY: Record<string, string> = { source: 'translate/source', links: 'audience/links', diagnostics: 'usage/diagnostics' };

function readHash(): TabId {
  const h = location.hash.replace(/^#\/?/, '').split('/')[0] ?? '';
  const legacy = LEGACY[h];
  if (legacy) {
    history.replaceState(null, '', '#/' + legacy);
    return legacy.split('/')[0] as TabId;
  }
  return TABS().some((t) => t.id === h) ? (h as TabId) : 'start';
}

export function AdminShell() {
  const c = useAdminController();
  const [tab, setTab] = useState<TabId>(readHash);

  useEffect(() => {
    const on = () => setTab(readHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = (id: string) => {
    location.hash = `/${LEGACY[id] ?? id}`;
  };

  // Nút "Bắt đầu dịch" ngoài trang Bắt đầu → hộp thoại chứa đúng các bước của trang Bắt đầu.
  // Đang ở trang Bắt đầu thì mọi lựa chọn đã hiện sẵn: chỉ cuộn lên đầu.
  const [startOpen, setStartOpen] = useState(false);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  useEffect(() => {
    const on = () => {
      if (tabRef.current === 'start') window.scrollTo({ top: 0, behavior: 'smooth' });
      else setStartOpen(true);
    };
    window.addEventListener(START_DIALOG_EVENT, on);
    return () => window.removeEventListener(START_DIALOG_EVENT, on);
  }, []);

  // Cảnh báo trước khi đóng/tải lại trang khi đang thu: trình duyệt sẽ ngắt micro/tab (đặc tả O6).
  useEffect(() => {
    if (!c.capture) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [c.capture]);

  const incidents = useIncidents(c);
  const [snoozed, setSnoozed] = useState<Map<string, number>>(new Map());
  const now = Date.now();
  const snoozedIds = new Set([...snoozed].filter(([, until]) => until > now).map(([id]) => id));
  const visible = incidents.filter((i) => !snoozedIds.has(i.id));
  const snooze = (id: string) => setSnoozed((m) => new Map(m).set(id, Date.now() + 5 * 60_000));
  useIncidentAlerts(visible, snoozedIds);
  const onLive = tab === 'dashboard' && !/^#\/?dashboard\/(screen|listen)/.test(location.hash);

  const tabs = TABS();
  const current = tabs.find((t) => t.id === tab)!;
  const modeName = modeShort(c.mode);

  return (
    <div className="shell">
      <TopBar c={c} go={go} incidents={visible.filter((i) => i.level !== 'info').length} bad={visible.some((i) => i.level === 'bad')} />
      <nav className="sidebar" aria-label={L('Mục điều khiển', 'Sections')}>
        {GROUPS().map((g) => (
          <div key={g.id} className="nav-group">
            <span className="nav-group-label">{g.label}</span>
            {tabs.filter((t) => t.group === g.id).map((t) => (
              <a key={t.id} href={'#/' + t.id} className={'nav-item ' + (tab === t.id ? 'on' : '')} aria-current={tab === t.id ? 'page' : undefined}>
                <Icon name={t.icon} size={18} />
                <span className="nav-label">{t.label}</span>
                {t.id === 'dashboard' && visible.length > 0 ? <span className={'dot pulse ' + (visible.some((i) => i.level === 'bad') ? 'bad' : 'warn')} /> : <NavBadge id={t.id} c={c} />}
              </a>
            ))}
          </div>
        ))}
        <div className="sidebar-foot">
          <span className="muted small">OpenLiva {APP_VERSION} · <span className="brand-by">by bsquochoainew</span></span>
          <span className="muted small">{L('Chế độ', 'Mode')}: <b>{modeName}</b> → {c.translation.targets.join(', ')}</span>
        </div>
      </nav>

      <main className="content">
        <header className="content-head">
          <h1>{current.label}</h1>
          <p className="muted">{current.desc}</p>
        </header>
        {c.error && (
          <div className="alert" role="alert">
            <span>{c.error}</span>
            <button type="button" className="link" onClick={() => c.setError(null)}>{L('Đóng', 'Dismiss')}</button>
          </div>
        )}
        {c.status && c.status.keys.length === 0 && tab !== 'settings' && (
          <div className="alert warn">
            <span>{L('Chưa có Google API key. Chỉ dùng được “Chạy thử màn chiếu” (phụ đề mẫu, không tốn phí).', 'No Google API key yet. Only “Test run screen” works (sample captions, free).')}</span>
            <a className="btn" href="#/settings"><Icon name="key" size={15} /> {L('Dán API key', 'Add API key')}</a>
          </div>
        )}
        {tab === 'start' && <QuickStartTab c={c} />}
        {tab === 'dashboard' && <DashboardTab c={c} go={go} incidents={visible} snooze={snooze} />}
        {tab === 'audience' && <AudienceTab c={c} />}
        {tab === 'translate' && <TranslateTab c={c} />}
        {tab === 'studio' && <StudioTab c={c} />}
        {tab === 'usage' && <UsageAndLog c={c} />}
        {tab === 'recordings' && <RecordingsTab c={c} />}
        {tab === 'settings' && <SettingsTab c={c} />}
        {tab === 'guide' && <GuideTab />}
      </main>

      <IncidentDock incidents={visible} snooze={snooze} onLive={onLive} />
      {c.needsClick && !c.running && (
        <div className="needs-click" role="dialog" aria-modal="true" aria-label={L('Chọn tab để dịch', 'Pick the tab to translate')}>
          <div className="needs-click-box">
            <Icon name="play" size={34} />
            <h2>{L('Phím tắt muốn bắt đầu dịch', 'The hotkey wants to start translating')}</h2>
            <p>{L('Trình duyệt chỉ cho chọn tab khi bạn bấm trực tiếp. Bấm nút dưới, chọn tab và tích “Chia sẻ âm thanh”.', 'Browsers only open the tab picker on a direct click. Press below, pick the tab and tick “Share audio”.')}</p>
            <button type="button" className="primary-xl" autoFocus onClick={() => void c.start()}>
              <Icon name="play" size={20} /> {L('Chọn tab & dịch', 'Pick tab & translate')}
            </button>
            <button type="button" className="ghost" onClick={c.dismissNeedsClick}>{L('Để sau', 'Not now')}</button>
          </div>
        </div>
      )}
      {startOpen && <StartDialog c={c} onClose={() => setStartOpen(false)} />}
      <PrintSheet c={c} />
      {c.toast && (
        <div className="toast" role="status">
          <Icon name="check" size={16} /> {c.toast}
        </div>
      )}
    </div>
  );
}

function NavBadge({ id, c }: { id: TabId; c: AdminController }) {
  if (id === 'recordings' && c.status?.recording?.current) return <span className="dot bad pulse" title={L('Đang ghi', 'Recording')} />;
  if (id === 'translate') {
    if (c.running) return <span className="dot ok pulse" title={L('Đang dịch', 'Translating')} />;
    return c.capture ? <span className="dot ok" title={L('Đang thu âm thanh', 'Capturing audio')} /> : null;
  }
  if (id === 'usage') {
    if (c.running && c.usage && c.usage.estimated_usd > 0) return <span className="nav-cost mono">{formatUsd(c.usage.estimated_usd)}</span>;
    const bad = c.status?.keys.some((k) => k.failures > 0);
    return bad ? <span className="dot warn" title={L('Có key từng lỗi', 'A key has failed')} /> : null;
  }
  return null;
}

function TopBar({ c, go, incidents, bad }: { c: AdminController; go: (tab: string) => void; incidents: number; bad: boolean }) {
  const overlay = c.links.find((l) => l.id === 'overlay');
  const watch = c.links.find((l) => l.id === 'watch');
  const listen = c.mode === 'VOICE' ? c.links.find((l) => l.id === 'listen') : undefined;
  const [vndRate] = useVndRate();
  return (
    <header className="topbar">
      <a className="brand" href="#/dashboard">
        <span className="brand-mark" aria-hidden="true">OL</span>
        <span className="brand-text">
          <span className="brand-name">OpenLiva</span>
          <span className="brand-by">by bsquochoainew</span>
        </span>
      </a>

      <div className={`top-status state-${c.state}`}>
        <span className="top-state">{c.sessionMode === 'MOCK' ? L('Đang chạy thử', 'Test run') : stateLabel(c.state)}</span>
        {c.running && c.elapsed && <span className="mono">{c.elapsed}</span>}
        {c.running && c.usage && c.sessionMode !== 'MOCK' && (
          <span
            className={`mono hide-lg ${c.translation.budgetUsd > 0 && c.usage.estimated_usd >= c.translation.budgetUsd * 0.8 ? 'cost-warn' : ''}`}
            title={`${L('Chi phí ước tính phiên này', 'Estimated cost of this session')}: ${formatUsd(c.usage.estimated_usd)} ≈ ${formatVnd(c.usage.estimated_usd, vndRate)}${c.translation.budgetUsd > 0 ? ` · ${L('trần', 'cap')} ${formatUsd(c.translation.budgetUsd)}` : ''}`}
          >
            {formatUsd(c.usage.estimated_usd)} <span className="muted">≈ {formatVnd(c.usage.estimated_usd, vndRate)}</span>
          </span>
        )}
      </div>

      <div className="top-actions" role="toolbar" aria-label={L('Thao tác nhanh', 'Quick actions')}>
        {c.running ? (
          <>
            <button type="button" className="danger" onClick={() => void c.stop()} title={L('Dừng dịch và dừng chia sẻ (đóng Google, ngừng tính phí)', 'Stop translating and sharing (closes Google, stops billing)')}>
              <Icon name="stop" size={16} /> <span className="hide-sm">{L('Dừng', 'Stop')}</span>
            </button>
            {c.sessionMode !== 'MOCK' && (
              <button type="button" className="ghost" onClick={c.toggleMute} title={c.state === 'PAUSED' ? L('Bật lại đầu vào', 'Unmute input') : L('Tắt tiếng đầu vào (phiên Google vẫn mở)', 'Mute input (Google session stays open)')}>
                <Icon name={c.state === 'PAUSED' ? 'mic' : 'micOff'} size={16} />
                <span className="hide-sm">{c.state === 'PAUSED' ? L('Bật tiếng', 'Unmute') : L('Tắt tiếng', 'Mute')}</span>
              </button>
            )}
            {(c.sessionMode === 'VOICE' || c.capture?.kind === 'tab') && <QuickMixer c={c} />}
          </>
        ) : (
          <button type="button" onClick={openStartDialog} title={L('Chọn kiểu dịch, nguồn âm thanh, phụ đề rồi bắt đầu', 'Pick mode, audio source and captions, then start')}>
            <Icon name="play" size={16} /> <span className="hide-sm">{L('Bắt đầu dịch', 'Start')}</span>
          </button>
        )}
        <button type="button" className={`ghost ${c.capture ? 'live' : ''}`} onClick={() => go('translate/source')} title={L('Nguồn âm thanh', 'Audio source')}>
          <Icon name="mic" size={16} />
          <span className="mini-vu" aria-hidden="true"><span style={{ height: `${c.capture ? Math.max(8, c.vu) : 0}%` }} /></span>
        </button>
      </div>

      <div className="top-right">
        {incidents > 0 && (
          <a className={`top-incidents ${bad ? 'bad' : 'warn'}`} href="#/dashboard/live" title={L('Mở bảng điều khiển trực tiếp', 'Open live control')}>
            <Icon name="alert" size={16} /> {incidents} <span className="hide-sm">{L('sự cố', 'issues')}</span>
          </a>
        )}
        <LinksMenu c={c} links={[overlay, watch, listen].filter((l): l is NonNullable<typeof l> => Boolean(l))} />
        <ThemeMenu />
        <LangSwitch />
        <span
          className={`conn ${c.conn === 'open' ? 'ok' : 'bad'}`}
          title={c.conn === 'open' ? L('Đã kết nối server local', 'Connected to the local server') : L('Mất kết nối server local', 'Local server disconnected')}
          aria-label={c.conn === 'open' ? L('Đã kết nối server', 'Server connected') : L('Mất kết nối server', 'Server offline')}
        >
          <span className="dot" />
          {c.conn !== 'open' && <span>{L('Mất kết nối', 'Offline')}</span>}
        </span>
      </div>
    </header>
  );
}

/**
 * Nghe trong Admin — chỉnh NHANH ngay trên thanh trên cùng: nút bật/tắt lồng tiếng + ▾ mở 2 thanh kéo ngang
 * (Âm gốc, Giọng dịch). Tắt lồng tiếng → âm gốc tự trở về mức đã nhớ cho chế độ "chỉ âm gốc".
 */
function QuickMixer({ c }: { c: AdminController }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  const voice = c.sessionMode === 'VOICE';
  const m = c.monitor;
  const origKey = c.dubbing || c.capture?.kind !== 'tab' ? 'original' : 'originalSolo';
  const orig = m[origKey];
  const canOriginal = c.capture?.kind === 'tab' && c.capture.localPlaybackSuppressed;
  return (
    <div className="quick-mixer" ref={ref}>
      {voice && (
        <button type="button" className={`ghost ${c.monitorOn ? 'live' : ''}`} onClick={() => c.setMonitorOn(!c.monitorOn)} title={c.monitorOn ? L('Đang lồng tiếng — bấm để chỉ nghe âm gốc', 'Dubbing — click for original only') : L('Bật giọng dịch (lồng tiếng) tại máy này', 'Turn on the dubbed voice here')}>
          <Icon name="headphones" size={16} /> <span className="hide-md">{c.monitorOn ? L('Lồng tiếng', 'Dubbed') : L('Âm gốc', 'Original')}</span>
        </button>
      )}
      <button type="button" className="ghost qm-caret" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)} title={L('Chỉnh nhanh âm lượng', 'Quick volume')}>
        {!voice && <Icon name="headphones" size={16} />}
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="qm-pop" role="dialog" aria-label={L('Nghe trong Admin', 'Listen in Admin')}>
          {voice && (
            <div className="seg qm-mode">
              <button type="button" className={c.monitorOn ? 'on' : ''} onClick={() => c.setMonitorOn(true)}>{L('Lồng tiếng', 'Dubbed')}</button>
              <button type="button" className={!c.monitorOn ? 'on' : ''} onClick={() => c.setMonitorOn(false)}>{L('Chỉ âm gốc', 'Original only')}</button>
            </div>
          )}
          <label className="qm-row">
            <span>{L('Âm gốc', 'Original')}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={orig}
              disabled={!canOriginal}
              onChange={(e) => c.setMonitor({ [origKey]: Number(e.target.value) })}
            />
            <span className="mono">{Math.round(orig * 100)}%</span>
          </label>
          {voice && (
            <label className="qm-row">
              <span>{L('Giọng dịch', 'Dubbed voice')}</span>
              <input type="range" min={0} max={1.5} step={0.01} value={m.voice} disabled={!c.monitorOn} onChange={(e) => c.setMonitor({ voice: Number(e.target.value) })} />
              <span className="mono">{Math.round(m.voice * 100)}%</span>
            </label>
          )}
          <p className="muted small">
            {!canOriginal
              ? L('Âm gốc chỉ chỉnh được khi nguồn là một tab Chrome/Edge.', 'Original level works only when the source is a Chrome/Edge tab.')
              : c.dubbing
                ? L('Mức âm gốc khi lồng tiếng. Tắt lồng tiếng → tự trả về mức "chỉ âm gốc".', 'Original level while dubbing. Turning dubbing off restores the "original only" level.')
                : L('Mức âm gốc khi KHÔNG lồng tiếng (được nhớ riêng).', 'Original level with dubbing OFF (remembered separately).')}
          </p>
        </div>
      )}
    </div>
  );
}

/** Một nút "Đường dẫn" thay cho 3 cụm Overlay / Trang xem / Nghe (mỗi cụm 2 nút) — gọn thanh trên cùng. */
function LinksMenu({ c, links }: { c: AdminController; links: { id: string; label: string; url: string }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div className="links-menu" ref={ref}>
      <button type="button" className="ghost" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)} title={L('Đường dẫn Overlay (OBS), trang xem, trang nghe', 'Overlay (OBS), watch and listen links')}>
        <Icon name="link" size={16} /> <span className="hide-sm">{L('Đường dẫn', 'Links')}</span> <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="links-pop" role="menu">
          {links.map((l) => (
            <div key={l.id} className="links-row" role="none">
              <span className="links-name">{l.label}</span>
              <button type="button" className="ghost small" role="menuitem" onClick={() => { void c.copy(l.url, l.label); setOpen(false); }}>
                <Icon name="copy" size={14} /> {L('Chép', 'Copy')}
              </button>
              <a className="btn ghost small" role="menuitem" href={l.url} target="_blank" rel="noreferrer" onClick={() => setOpen(false)}>
                <Icon name="external" size={14} /> {L('Mở', 'Open')}
              </a>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const USAGE_SUBS = ['stats', 'latency', 'diagnostics'] as const;
type UsageSub = (typeof USAGE_SUBS)[number];

/** Thống kê chi phí + API key & nhật ký (trước là hai mục riêng "Thống kê" và "Chẩn đoán"). */
function UsageAndLog({ c }: { c: AdminController }) {
  const [sub, setSub] = useSubTab<UsageSub>('usage', USAGE_SUBS);
  const keyBad = c.status?.keys.some((k) => k.failures > 0);
  return (
    <>
      <SubTabs<UsageSub>
        ariaLabel={L('Thống kê & nhật ký', 'Usage & log')}
        value={sub}
        onChange={setSub}
        tabs={[
          { id: 'stats', label: L('Chi phí & thống kê', 'Cost & usage'), icon: 'chart' },
          { id: 'latency', label: L('Độ trễ & xuất dữ liệu', 'Delay & data export'), icon: 'activity' },
          { id: 'diagnostics', label: L('API key & nhật ký', 'API keys & log'), icon: 'activity', badge: keyBad ? 'warn' : null },
        ]}
      />
      {sub === 'stats' && <UsageTab c={c} />}
      {sub === 'latency' && <LatencyTab />}
      {sub === 'diagnostics' && <DiagnosticsTab c={c} />}
    </>
  );
}
