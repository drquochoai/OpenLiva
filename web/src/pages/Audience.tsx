import { REPO_URL } from '../lib/project.ts';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { languageName } from '../../../src/shared/languages.ts';
import { connectVoice, type LatencyMode, type PcmPlayer, type VoiceState } from '../audio/pcmPlayer.ts';
import { Flag } from '../components/LanguageSelect.tsx';
import { L, LangSwitch, useUiLang } from '../i18n.tsx';
import { setLangParam, useCaptionFeed, viewerQuery } from '../lib/captions.ts';
import { wsUrl } from '../lib/socket.ts';
import { displayVars, type WatchDisplay } from '../lib/watchDisplay.ts';
import { AudienceLangSelect, stateText } from './Watch.tsx';
import { WatchDisplayPanel, toggleFullscreen, useDisplayHotkeys, useUserPresets, useWatchDisplay, type PanelTab } from './WatchDisplay.tsx';

type View = 'listen' | 'read';
type Feed = ReturnType<typeof useCaptionFeed>;

/**
 * TRANG KHÁN GIẢ DUY NHẤT — một mã QR, một đường dẫn: tab "Nghe" (giọng dịch) và tab "Đọc" (phụ đề).
 *   /listen/{room}?token=…  → mở sẵn tab Nghe      /watch/{room}?token=… → mở sẵn tab Đọc
 *   (QR cũ đã in vẫn dùng được; chuyển tab chỉ đổi đường dẫn trên thanh địa chỉ, không tải lại trang.)
 * Tiết kiệm tài nguyên: luồng phụ đề (chữ, rất nhẹ) dùng chung; luồng ÂM THANH chỉ mở khi đang ở tab Nghe
 * và đã bấm "Bắt đầu nghe" — chuyển sang tab Đọc là ngắt luồng âm thanh (không tốn pin, không tốn băng thông).
 */
export function AudiencePage({ initial }: { initial: View | null }) {
  const q = viewerQuery();
  const [lang, setLang] = useState<string | null>(q.lang);
  const feed = useCaptionFeed(q.token ? `/ws/caption/${q.room}?token=${encodeURIComponent(q.token)}` : null, 200, lang);
  const [chosen, setChosen] = useState<View | null>(initial);
  const voice = feed.status?.mode === 'VOICE';
  // Chưa chọn tab (đường dẫn /join): phiên có giọng → Nghe; chỉ có chữ → Đọc.
  const view: View = chosen ?? (feed.status && !voice ? 'read' : 'listen');

  const pick = (v: View) => {
    setChosen(v);
    const u = new URL(location.href);
    u.pathname = `/${v === 'listen' ? 'listen' : 'watch'}/${q.room}`;
    history.replaceState(null, '', u);
  };
  const choose = (l: string) => {
    setLang(l);
    setLangParam(l);
  };

  // Trình chiếu (chỉ áp cho tab Đọc): lề, chữ, màu, ẩn thanh trên… — xem WatchDisplay.tsx.
  const display = useWatchDisplay();
  const presets = useUserPresets();
  const d = display.d;
  const reading = view === 'read';
  const [panel, setPanel] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>(() => {
    try {
      const t = localStorage.getItem('openliva.watch.panelTab');
      return t && ['presets', 'show', 'margins', 'text', 'colors', 'keys'].includes(t) ? (t as PanelTab) : 'presets';
    } catch {
      return 'presets';
    }
  });
  const changeTab = (t: PanelTab) => {
    setPanelTab(t);
    try {
      localStorage.setItem('openliva.watch.panelTab', t);
    } catch {
      /* chế độ riêng tư */
    }
  };
  const [toast, setToast] = useState<{ msg: string; n: number } | null>(null);
  const flash = (msg: string) => setToast((t) => ({ msg, n: (t?.n ?? 0) + 1 }));
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 1600);
    return () => window.clearTimeout(id);
  }, [toast]);
  const awake = useMouseAwake();
  const hideHeader = reading && d.hideHeader;
  useDisplayHotkeys({
    enabled: reading,
    ctl: display,
    presets,
    panelOpen: panel,
    openPanel: (t) => {
      if (t) changeTab(t);
      setPanel(true);
    },
    closePanel: () => setPanel(false),
    flash,
  });

  if (!q.token || feed.conn.closeCode === 4401) {
    return <main className="watch"><p className="muted">{L('Đường dẫn không hợp lệ. Hãy quét lại mã QR của ban tổ chức.', 'Invalid link. Please scan the organiser’s QR code again.')}</p></main>;
  }
  const state = feed.status?.state ?? 'IDLE';

  return (
    <main
      className={[
        'watch audience',
        reading ? 'read wd' : 'listen',
        reading && d.anchor === 'bottom' ? 'wd-bottom' : '',
        reading && d.hideCursor && hideHeader && !awake && !panel ? 'wd-nocursor' : '',
      ].join(' ')}
      style={reading ? (displayVars(d) as CSSProperties) : undefined}
    >
      {!hideHeader && (
        <header className="watch-head">
          <strong className="brand-text">
            <span className="brand-name">OpenLiva</span>
            <span className="brand-by">by bsquochoainew</span>
          </strong>
          <AudienceLangSelect value={feed.lang} targets={feed.targets} onChange={choose} label={L('Ngôn ngữ', 'Language')} />
          <span className={`pill ${state === 'RUNNING' ? 'ok' : ''}`}>{feed.conn.state !== 'open' ? L('Đang kết nối…', 'Connecting…') : stateText(state)}</span>
          {reading && (
            <button type="button" className="icon-btn" onClick={() => setPanel((p) => !p)} title={L('Trình chiếu: lề, cỡ chữ, phông, màu… (phím C)', 'Display: margins, size, font, colours… (key C)')} aria-label={L('Cài đặt trình chiếu', 'Display settings')}>⚙</button>
          )}
          <LangSwitch />
        </header>
      )}
      {hideHeader && (
        <div className={`wd-float ${awake || panel ? 'on' : ''}`}>
          <button type="button" className="icon-btn" onClick={() => display.hotkey({ hideHeader: false, hideTabs: false, hideFooter: false })} title={L('Hiện lại thanh trên (phím H)', 'Show top bar (key H)')} aria-label={L('Hiện thanh trên', 'Show top bar')}>☰</button>
          <button type="button" className="icon-btn" onClick={toggleFullscreen} title={L('Toàn màn hình (phím F)', 'Fullscreen (key F)')} aria-label={L('Toàn màn hình', 'Fullscreen')}>⛶</button>
          <button type="button" className="icon-btn" onClick={() => setPanel((p) => !p)} title={L('Cài đặt trình chiếu (phím C)', 'Display settings (key C)')} aria-label={L('Cài đặt trình chiếu', 'Display settings')}>⚙</button>
        </div>
      )}
      {!(reading && d.hideTabs) && (
      <nav className="aud-tabs" role="tablist" aria-label={L('Nghe hoặc đọc', 'Listen or read')}>
        <button type="button" role="tab" aria-selected={view === 'listen'} className={view === 'listen' ? 'on' : ''} onClick={() => pick('listen')}>
          🎧 {L('Nghe', 'Listen')}
          {!voice && feed.status && <small> · {L('không có giọng', 'no voice')}</small>}
        </button>
        <button type="button" role="tab" aria-selected={view === 'read'} className={view === 'read' ? 'on' : ''} onClick={() => pick('read')}>
          📝 {L('Đọc phụ đề', 'Read captions')}
        </button>
      </nav>
      )}
      {/* Chỉ tab đang mở được gắn vào trang → tab kia không chạy gì. */}
      {view === 'listen' ? <ListenPanel feed={feed} room={q.room} token={q.token} /> : <ReadPanel feed={feed} d={d} />}
      {!(reading && d.hideFooter) && (
        <footer className="aud-foot">
          <a href="/about" target="_blank" rel="noreferrer">{L('Giới thiệu & hướng dẫn', 'About & help')}</a>
          {' · '}
          <a href={REPO_URL} target="_blank" rel="noreferrer">{L('Mã nguồn (AGPL-3.0)', 'Source code (AGPL-3.0)')}</a>
        </footer>
      )}
      {reading && panel && <WatchDisplayPanel ctl={display} presets={presets} tab={panelTab} onTab={changeTab} onClose={() => setPanel(false)} flash={flash} />}
      {reading && toast && <div key={toast.n} className="wd-toast" role="status">{toast.msg}</div>}
    </main>
  );
}

/** Chuột vừa động trong 2,5 s gần nhất → hiện nút nổi / con trỏ (khi đã ẩn thanh trên để trình chiếu). */
function useMouseAwake(ms = 2500): boolean {
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    let timer = window.setTimeout(() => setAwake(false), ms);
    const poke = () => {
      setAwake(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAwake(false), ms);
    };
    const evs = ['mousemove', 'pointerdown', 'keydown'] as const;
    for (const e of evs) window.addEventListener(e, poke);
    return () => {
      window.clearTimeout(timer);
      for (const e of evs) window.removeEventListener(e, poke);
    };
  }, [ms]);
  return awake;
}

function ReadPanel({ feed, d }: { feed: Feed; d: WatchDisplay }) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // "Dồn xuống đáy": khung tự cắt dòng cũ phía trên, không cuộn trang.
    if (d.anchor !== 'bottom') endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [feed.history.length, feed.current?.translated_text, d.anchor]);
  const live = d.showPartial && feed.current && !feed.current.is_final ? feed.current : null;
  const keep = d.lines > 0 ? Math.max(0, d.lines - (live ? 1 : 0)) : feed.history.length;
  const shown = keep > 0 ? feed.history.slice(-keep) : [];
  return (
    <section className="watch-list" lang={feed.lang} role="tabpanel">
      {feed.history.length === 0 && !live && <p className="muted">{L('Phụ đề đã dịch sẽ xuất hiện ở đây.', 'Translated captions will appear here.')}</p>}
      {shown.map((c) => (
        <p key={c.utterance_id} className={c === feed.current ? 'latest' : ''}>{c.translated_text}</p>
      ))}
      {live && <p className="latest partial-line">{live.translated_text}</p>}
      <div ref={endRef} />
    </section>
  );
}

/**
 * Nghe giọng dịch (VOICE). Codec theo ban tổ chức đặt (Admin → Khán giả & QR); ?codec=pcm24|ulaw16|adpcm16 để ép.
 * Trình duyệt chỉ cho phát âm thanh sau một lần chạm → nút "Bắt đầu nghe".
 */
function ListenPanel({ feed, room, token }: { feed: Feed; room: string; token: string }) {
  const ui = useUiLang();
  const forced = new URLSearchParams(location.search).get('codec');
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(1);
  const [stats, setStats] = useState<Omit<VoiceState, 'conn'> & { conn: VoiceState['conn'] | 'idle' }>({ conn: 'idle', chunks: 0, skips: 0, latency: 0, evs: null, band: 'good', tempo: 1 });
  const [ownLatency, setOwnLatency] = useState<LatencyMode | null>(() => {
    try {
      const v = localStorage.getItem('openliva.listen.latency');
      return v === 'low' || v === 'balanced' || v === 'stable' ? v : null;
    } catch {
      return null;
    }
  });
  const latency: LatencyMode = ownLatency ?? feed.status?.voice_buffer ?? 'low';
  const setLatency = (m: LatencyMode) => {
    setOwnLatency(m);
    try {
      localStorage.setItem('openliva.listen.latency', m);
    } catch {
      /* chế độ riêng tư */
    }
  };
  const player = useRef<PcmPlayer | null>(null);
  const codec = forced === 'pcm24' || forced === 'ulaw16' || forced === 'adpcm16' ? forced : (feed.status?.audience_codec ?? 'ulaw16');

  useEffect(() => {
    player.current?.setVolume(volume);
  }, [volume]);
  useEffect(() => {
    player.current?.setLatencyMode(latency);
  }, [latency]);
  // Điện thoại tự khóa màn hình → trình duyệt ngắt tiếng (hay gặp nhất ở hội trường). Khi đang nghe: giữ màn hình
  // sáng (Wake Lock); quay lại trang thì xin lại vì trình duyệt tự nhả khi trang bị ẩn.
  const [wakeLock, setWakeLock] = useState<'on' | 'unsupported' | 'off'>('off');
  useEffect(() => {
    if (!playing) return;
    const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (!wl) {
      setWakeLock('unsupported');
      return;
    }
    let lock: { release(): Promise<void> } | null = null;
    let alive = true;
    const acquire = () => {
      if (document.visibilityState !== 'visible') return;
      wl.request('screen').then(
        (l) => {
          if (alive) {
            lock = l;
            setWakeLock('on');
          } else void l.release();
        },
        () => setWakeLock('unsupported'),
      );
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release().catch(() => undefined);
      setWakeLock('off');
    };
  }, [playing]);

  useEffect(() => {
    if (!playing) return;
    const v = connectVoice({
      url: (c) => wsUrl(`/ws/audio/${room}/${encodeURIComponent(feed.lang)}?token=${encodeURIComponent(token)}&codec=${c}`),
      codec,
      volume,
      latency,
      onState: setStats,
    });
    player.current = v.player;
    return () => {
      v.stop();
      player.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, feed.lang, room, token, codec]);

  const state = feed.status?.state ?? 'IDLE';
  const voice = feed.status?.mode === 'VOICE';
  const statusText = !voice
    ? state === 'RUNNING'
      ? L('Phiên hiện tại chỉ có phụ đề chữ (không có giọng dịch) — mở tab “Đọc phụ đề”.', 'This session has text captions only (no voice) — open “Read captions”.')
      : L('Chưa có chương trình. Giữ trang mở, âm thanh sẽ phát khi phiên bắt đầu.', 'Nothing on air yet. Keep this page open; audio starts with the session.')
    : !playing
      ? L('Bấm “Bắt đầu nghe”. Nên dùng tai nghe.', 'Tap “Start listening”. Headphones recommended.')
      : stats.conn === 'full'
        ? L('Đã đủ số người nghe tối đa. Thử lại sau ít phút, hoặc dùng tab “Đọc phụ đề”.', 'The listener limit is reached. Try again shortly, or use “Read captions”.')
        : stats.conn === 'open'
          ? stats.chunks > 0
            ? L('Đang phát giọng dịch.', 'Playing the translation.')
            : L('Đã kết nối, chờ diễn giả nói…', 'Connected, waiting for speech…')
          : L('Đang kết nối…', 'Connecting…');

  return (
    <section className="listen-card" role="tabpanel">
      <p className="listen-lang"><Flag lang={feed.lang} size={20} /> {languageName(feed.lang, ui)}</p>
      {playing ? (
        <button type="button" className="listen-btn on" onClick={() => setPlaying(false)}>■ {L('Dừng nghe', 'Stop')}</button>
      ) : (
        <button type="button" className="listen-btn" onClick={() => setPlaying(true)}>▶ {L('Bắt đầu nghe', 'Start listening')}</button>
      )}
      <label className="listen-vol">
        {L('Âm lượng', 'Volume')}
        <input type="range" min={0} max={1.5} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
      </label>
      <div className="listen-latency" role="radiogroup" aria-label={L('Độ trễ giọng', 'Voice delay')}>
        <span>{L('Giọng', 'Voice')}</span>
        {(['low', 'balanced', 'stable'] as const).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={latency === m} className={latency === m ? 'chip on' : 'chip'} onClick={() => setLatency(m)}>
            {m === 'low' ? L('Nhanh', 'Fast') : m === 'balanced' ? L('Cân bằng', 'Balanced') : L('Chắc (Wi-Fi yếu)', 'Steady (weak Wi-Fi)')}
          </button>
        ))}
      </div>
      <p className="muted small">
        {statusText}
        {playing && stats.conn === 'open' && stats.chunks > 0 &&
          ` ${L(`Đệm ~${stats.latency.toFixed(1)} s. Tiếng bị ngắt quãng → chọn “Chắc”.`, `Buffer ~${stats.latency.toFixed(1)} s. Choppy sound → choose “Steady”.`)}`}
      </p>
      {playing && stats.conn === 'open' && stats.evs !== null && (
        <p className={`listen-evs evs-${stats.band}`} aria-live="off">
          {L(`Trễ so với diễn giả ~${stats.evs.toFixed(1)} s`, `Behind the speaker ~${stats.evs.toFixed(1)} s`)}
          {stats.band === 'good' ? ` · ${L('như phiên dịch cabin', 'like a booth interpreter')}` : ''}
          {stats.tempo > 1.02 ? ` · ${L(`đang đuổi kịp (${stats.tempo.toFixed(2)}×)`, `catching up (${stats.tempo.toFixed(2)}×)`)}` : ''}
        </p>
      )}
      {playing && (
        <p className="muted small">
          {wakeLock === 'on'
            ? L('🔆 Màn hình được giữ sáng để không mất tiếng. Có thể giảm độ sáng.', '🔆 Screen kept awake so audio keeps playing. You may dim it.')
            : L('⚠ Đừng khóa màn hình: một số điện thoại sẽ ngắt tiếng.', '⚠ Do not lock the screen: some phones stop the audio.')}
        </p>
      )}
      {feed.current && <p className="listen-caption" lang={feed.lang}>{feed.current.translated_text}</p>}
      {stats.skips > 0 && <p className="muted small">{L(`Đã bỏ ${stats.skips} đoạn trễ (tại chỗ ngắt câu) để bắt kịp diễn giả — phụ đề vẫn đủ chữ.`, `Skipped ${stats.skips} late passages (at pauses) to keep up — captions still have every word.`)}</p>}
    </section>
  );
}
