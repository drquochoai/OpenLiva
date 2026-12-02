import { useEffect, useState } from 'react';
import { CaptionBlock, CaptionStage } from '../../components/CaptionView.tsx';
import { L, useUiLang } from '../../i18n.tsx';
import { TARGET_S, type LatencyMode } from '../../audio/pcmPlayer.ts';
import { Panel } from '../controls.tsx';
import { Icon } from '../icons.tsx';
import { DEFAULT_SYNC, type AdminController } from '../useAdminController.ts';
import { EVS_BANDS, evsBand, type EvsBand } from '../../../../src/shared/catchUp.ts';
import { languageName } from '../../../../src/shared/languages.ts';

// Đồng bộ giọng dịch và phụ đề (chế độ VOICE) — viết cho người không rành kỹ thuật:
// ① "Phụ đề chờ giọng": server giữ phụ đề lại N giây để chữ hiện cùng lúc với giọng.
// ② "Độ mượt giọng": bộ đệm của trình phát (nhanh / cân bằng / chắc).
// ③ "Trễ so với diễn giả" (EVS, chuẩn phiên dịch cabin): số đo trực tiếp, ngưỡng đồng bộ lại, thống kê đã lưu.
// Đổi lúc nào cũng được (kể cả đang hội nghị), có hiệu lực ngay, lưu trên máy (settings.json).

/** Google gửi giọng sau chữ ~0,45 s (đo 2026-11-07, voiceSync.ts (script bản cũ)). */
const GOOGLE_VOICE_LAG_S = 0.45;
const MAX_DELAY_MS = 3000;
const STEP_MS = 100;

const BUFFERS: { id: LatencyMode; vi: string; en: string }[] = [
  { id: 'low', vi: 'Nhanh', en: 'Fast' },
  { id: 'balanced', vi: 'Cân bằng', en: 'Balanced' },
  { id: 'stable', vi: 'Chắc (Wi-Fi yếu)', en: 'Steady (weak Wi-Fi)' },
];

function useSec() {
  const ui = useUiLang();
  return (s: number) => `${(Math.round(s * 10) / 10).toFixed(1).replace('.', ui === 'vi' ? ',' : '.')} s`;
}

/** Độ lệch đo được tại máy này: giọng tới loa sau chữ gốc bao lâu (null nếu chưa nghe). */
function measuredLag(c: AdminController): number | null {
  const m = c.monitorConn;
  if (!m || m.conn !== 'open' || m.chunks < 3) return null;
  return GOOGLE_VOICE_LAG_S + m.latency;
}

export function SyncPanel({ c }: { c: AdminController }) {
  const sec = useSec();
  const { sync } = c;
  const delayS = sync.captionDelayMs / 1000;
  const voiceMode = c.translation.mode === 'VOICE' || c.sessionMode === 'VOICE';
  const isDefault = sync.captionDelayMs === DEFAULT_SYNC.captionDelayMs && sync.voiceBuffer === DEFAULT_SYNC.voiceBuffer && sync.resyncLagS === DEFAULT_SYNC.resyncLagS;
  const lag = measuredLag(c);
  const setDelay = (ms: number) => c.updateSync({ captionDelayMs: Math.max(0, Math.min(MAX_DELAY_MS, Math.round(ms / STEP_MS) * STEP_MS)) });
  // Đổi độ đệm thì giọng chậm/nhanh thêm đúng chừng đó → tự dời phụ đề theo để vẫn khớp.
  const setBuffer = (b: LatencyMode) => {
    const diff = (TARGET_S[b] - TARGET_S[sync.voiceBuffer]) * 1000;
    c.updateSync({ voiceBuffer: b, captionDelayMs: Math.max(0, Math.min(MAX_DELAY_MS, Math.round((sync.captionDelayMs + diff) / STEP_MS) * STEP_MS)) });
  };

  return (
    <Panel
      title={L('Đồng bộ giọng & phụ đề', 'Voice & caption sync')}
      icon="headphones"
      className="sync-panel"
      actions={
        <button type="button" className="ghost small" disabled={isDefault} onClick={() => c.updateSync({ ...DEFAULT_SYNC })}>
          <Icon name="reset" size={14} /> {L('Mặc định', 'Defaults')}
        </button>
      }
    >
      <p className="sync-lead">
        {L(
          'Giọng dịch luôn tới tai chậm hơn chữ một chút. OpenLiva giữ phụ đề lại để chữ và giọng đi cùng nhau. Thấy còn lệch thì chỉnh mục ①, thay đổi có hiệu lực ngay cả khi đang hội nghị.',
          'The translated voice always reaches the ear a little after the text. OpenLiva holds captions back so they match. If they still drift, adjust ① — it applies instantly, even mid-event.',
        )}
      </p>
      {!voiceMode && (
        <p className="sync-note">
          <Icon name="translate" size={14} />{' '}
          {L('Chế độ hiện tại chỉ có chữ (không có giọng dịch) nên không cần chỉnh. Mục này dùng cho chế độ VOICE.', 'The current mode has text only (no voice), so nothing to sync. This applies to VOICE mode.')}
        </p>
      )}

      <div className="sync-step">
        <div className="sync-step-head">
          <span className="sync-num">①</span>
          <span className="sync-title">{L('Phụ đề chờ giọng', 'Captions wait for the voice')}</span>
          <span className="sync-default">{L(`mặc định ${sec(DEFAULT_SYNC.captionDelayMs / 1000)}`, `default ${sec(DEFAULT_SYNC.captionDelayMs / 1000)}`)}</span>
        </div>
        <div className="sync-dial">
          <button type="button" className="sync-pm" onClick={() => setDelay(sync.captionDelayMs - STEP_MS)} disabled={sync.captionDelayMs <= 0} aria-label={L('Giảm 0,1 giây', 'Decrease 0.1 s')}>
            −
          </button>
          <output className="sync-value" aria-live="polite">{sec(delayS)}</output>
          <button type="button" className="sync-pm" onClick={() => setDelay(sync.captionDelayMs + STEP_MS)} disabled={sync.captionDelayMs >= MAX_DELAY_MS} aria-label={L('Tăng 0,1 giây', 'Increase 0.1 s')}>
            +
          </button>
        </div>
        <input
          type="range"
          className="sync-range"
          min={0}
          max={MAX_DELAY_MS}
          step={STEP_MS}
          value={sync.captionDelayMs}
          onChange={(e) => setDelay(Number(e.target.value))}
          aria-label={L('Phụ đề chờ giọng (giây)', 'Caption delay (seconds)')}
        />
        <div className="sync-scale" aria-hidden="true">
          <span>{L('0 — chữ hiện ngay', '0 — text at once')}</span>
          <span>3 s</span>
        </div>
        <div className="sync-rules">
          <span className="sync-rule">
            <b>{L('Chữ hiện TRƯỚC giọng', 'Text comes BEFORE the voice')}</b> → {L('bấm', 'press')} <kbd>+</kbd>
          </span>
          <span className="sync-rule">
            <b>{L('Chữ hiện SAU giọng', 'Text comes AFTER the voice')}</b> → {L('bấm', 'press')} <kbd>−</kbd>
          </span>
        </div>
        {lag !== null && (
          <div className="sync-measure">
            <Icon name="activity" size={14} />
            <span>
              {L(`Đo tại máy này: giọng tới loa sau chữ khoảng ${sec(lag)}.`, `Measured here: the voice reaches the speaker about ${sec(lag)} after the text.`)}
            </span>
            {Math.abs(lag - delayS) >= 0.2 && (
              <button type="button" className="small" onClick={() => setDelay(lag * 1000)}>
                {L(`Khớp tự động (${sec(lag)})`, `Auto-match (${sec(lag)})`)}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="sync-step">
        <div className="sync-step-head">
          <span className="sync-num">②</span>
          <span className="sync-title">{L('Độ mượt giọng', 'Voice smoothness')}</span>
          <span className="sync-default">{L('mặc định Nhanh', 'default Fast')}</span>
        </div>
        <div className="sync-buffers" role="radiogroup" aria-label={L('Độ mượt giọng', 'Voice smoothness')}>
          {BUFFERS.map((b) => (
            <button key={b.id} type="button" role="radio" aria-checked={sync.voiceBuffer === b.id} className={sync.voiceBuffer === b.id ? 'on' : ''} onClick={() => setBuffer(b.id)}>
              <span>{L(b.vi, b.en)}</span>
              <small>{L(`đệm ${sec(TARGET_S[b.id])}`, `buffer ${sec(TARGET_S[b.id])}`)}</small>
            </button>
          ))}
        </div>
        <p className="muted small">
          {L(
            'Tiếng bị rè hoặc ngắt quãng → chọn mức chắc hơn. Giọng sẽ chậm thêm một chút; mục ① tự cộng thêm tương ứng để chữ vẫn khớp. Điện thoại khán giả theo mức này, trừ khi họ tự chọn khác.',
            'Crackly or choppy sound → pick a steadier level. The voice gets slightly later; ① is adjusted automatically so captions still match. Audience phones follow this unless they pick their own.',
          )}
        </p>
      </div>

      <LagStep c={c} />

      <SyncTest c={c} />

      <p className="sync-saved">
        <Icon name="check" size={14} /> {L('Tự lưu trên máy này, lần sau mở lại vẫn giữ nguyên.', 'Saved on this computer automatically; kept next time.')}
      </p>
    </Panel>
  );
}

function SyncTest({ c }: { c: AdminController }) {
  const sec = useSec();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!c.syncTest) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [c.syncTest]);

  if (c.syncTest) {
    const left = Math.max(0, Math.ceil((c.syncTest.until - now) / 1000));
    return (
      <div className="sync-test on">
        <div className="sync-test-head">
          <span className="rec-dot" aria-hidden="true" />
          <b>{L(`Đang thử — còn ${left} giây`, `Testing — ${left} s left`)}</b>
          <button type="button" className="ghost small" onClick={c.stopSyncTest}>
            <Icon name="stop" size={14} /> {L('Dừng thử', 'Stop test')}
          </button>
        </div>
        <p className="muted small">{L('Vừa nghe giọng dịch vừa nhìn chữ bên dưới, bấm − / + ở mục ① cho tới khi khớp.', 'Listen to the voice while watching the text below; press − / + in ① until they match.')}</p>
        <CaptionStage className="sync-test-stage">
          {(scale) => <CaptionBlock text={c.latest?.translated_text ?? ''} utteranceId={c.latest?.utterance_id} style={c.style} scale={scale} lang={c.latest?.target_lang ?? 'vi'} forceVisible />}
        </CaptionStage>
      </div>
    );
  }

  const blocked = c.running;
  return (
    <div className="sync-test">
      <button type="button" className="primary-xl" disabled={blocked} onClick={() => void c.runSyncTest()}>
        <Icon name="play" size={18} /> {L('Thử 20 giây với đoạn mẫu', 'Try a 20-second sample')}
      </button>
      <p className="muted small">
        {blocked
          ? L('Đang dịch thật: không cần thử, cứ bấm − / + ở mục ①, thay đổi có hiệu lực ngay với câu kế tiếp.', 'Translating live: no test needed — press − / + in ①; it applies from the next sentence.')
          : L(
              `Phát một đoạn tiếng Anh mẫu qua Google, dịch sang ${c.translation.targets[0] ?? 'vi'} và phát giọng tại máy này (cần loa/tai nghe). Khoảng 25 giây, tốn chưa tới $0,01, không lưu bản ghi. Nếu đang chia sẻ tab, chia sẻ sẽ dừng.`,
              `Plays an English sample through Google, translates to ${c.translation.targets[0] ?? 'vi'} and plays the voice here (speakers/headphones needed). About 25 s, under $0.01, not recorded. Any shared tab is stopped.`,
            )}
        {!blocked && ` ${L(`(độ đệm hiện tại ${sec(TARGET_S[c.sync.voiceBuffer])})`, `(current buffer ${sec(TARGET_S[c.sync.voiceBuffer])})`)}`}
      </p>
    </div>
  );
}

/** Bản gọn cho khung "Nghe trong Admin": chỉnh nhanh ① ngay trong hội nghị. */
export function SyncQuick({ c }: { c: AdminController }) {
  const sec = useSec();
  const ms = c.sync.captionDelayMs;
  const set = (v: number) => c.updateSync({ captionDelayMs: Math.max(0, Math.min(MAX_DELAY_MS, v)) });
  return (
    <div className="sync-quick">
      <span>{L('Phụ đề chờ giọng', 'Caption delay')}</span>
      <button type="button" className="sync-pm small" onClick={() => set(ms - STEP_MS)} disabled={ms <= 0} aria-label={L('Giảm 0,1 giây', 'Decrease 0.1 s')}>−</button>
      <output>{sec(ms / 1000)}</output>
      <button type="button" className="sync-pm small" onClick={() => set(ms + STEP_MS)} disabled={ms >= MAX_DELAY_MS} aria-label={L('Tăng 0,1 giây', 'Increase 0.1 s')}>+</button>
      <a href="#/translate" className="muted small">{L('Chi tiết', 'More')}</a>
    </div>
  );
}

// ---------------- ③ Trễ so với diễn giả (EVS) ----------------

interface Dist {
  p50: number | null;
  p90: number | null;
  p95: number | null;
  max: number | null;
}
interface LaneSummary {
  lang: string;
  provider: string;
  drains: number;
  drain_lag_s: Dist;
  model_lag_s: Dist & { share_le3: number | null; share_le5: number | null; share_gt8: number | null; measured_s: number };
  ratio_k: number;
  resyncs: number;
  listener: {
    reports: number;
    played_s: number;
    evs_s: Dist & { share_le3: number | null; share_le5: number | null; share_gt8: number | null };
    saved_by_speed_s: number;
    trimmed_silence_s: number;
    skipped_s: number;
    skips: number;
    underruns: number;
  };
}
interface SessionSummary {
  session_id: string;
  started_at: string;
  duration_s: number;
  lanes: LaneSummary[];
}

const BAND_LABEL: Record<EvsBand, [string, string]> = {
  good: ['tốt', 'good'],
  ok: ['chấp nhận', 'acceptable'],
  poor: ['kém', 'poor'],
  bad: ['quá trễ', 'too late'],
};
const RESYNC_CHOICES = [0, 8, 10, 15];

function pctText(v: number | null): string {
  return v === null ? '—' : `${Math.round(v * 100)}%`;
}

function LagStep({ c }: { c: AdminController }) {
  const sec = useSec();
  const ui = useUiLang();
  const [report, setReport] = useState<{ current: SessionSummary | null; recent: SessionSummary[] } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch('/api/latency?n=6')
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (alive && j) setReport(j as { current: SessionSummary | null; recent: SessionSummary[] });
        })
        .catch(() => undefined);
    void load();
    const t = window.setInterval(load, 10_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  const live = c.voiceLag && Date.now() - c.voiceLag.at < 4000 ? Object.entries(c.voiceLag.lanes) : [];
  const s = (v: number | null) => (v === null ? '—' : sec(v));
  const rows = report ? [...(report.current ? [{ ...report.current, live: true }] : []), ...report.recent.filter((r) => r.session_id !== report.current?.session_id).map((r) => ({ ...r, live: false }))].slice(0, 6) : [];

  return (
    <div className="sync-step">
      <div className="sync-step-head">
        <span className="sync-num">③</span>
        <span className="sync-title">{L('Trễ so với diễn giả', 'Delay behind the speaker')}</span>
        <span className="sync-default">{L(`chuẩn cabin ≤ ${EVS_BANDS.good} s`, `booth norm ≤ ${EVS_BANDS.good} s`)}</span>
      </div>
      <p className="muted small">
        {L(
          'Phiên dịch viên cabin thường nói sau diễn giả 2–3 s; quá 4–5 s bắt đầu sót ý. OpenLiva đo khoảng này liên tục (chính xác ở mỗi chỗ diễn giả ngừng) và tự đuổi: rút khoảng lặng, nói nhanh hơn 1,1–1,35× mà giữ nguyên giọng, quá xa thì bỏ một đoạn tại chỗ ngắt câu (phụ đề vẫn đủ chữ). Nguồn phát nhanh (video x1,5–x2): model tự nén nội dung, trễ thường 3–4 s.',
          'Booth interpreters usually run 2–3 s behind the speaker; past 4–5 s ideas get lost. OpenLiva measures this continuously (exactly at every speaker pause) and catches up on its own: trims silences, speaks 1.1–1.35× faster with the same voice pitch, and if far behind skips a passage at a pause (captions keep every word). Fast sources (video at 1.5–2×): the model condenses, delay is usually 3–4 s.',
        )}
      </p>
      {live.length > 0 && (
        <div className="sync-lag-live">
          {live.map(([lang, v]) => {
            const band = evsBand(v.lag_s);
            const [vi, en] = BAND_LABEL[band];
            return (
              <span key={lang} className={`sync-lag evs-${v.kind === 'idle' ? 'idle' : band}`}>
                <b>{languageName(lang, ui)}</b> {v.kind === 'idle' ? L('đang nghỉ', 'idle') : `${sec(v.lag_s)} · ${L(vi, en)}${v.kind === 'drain' ? ` · ${L('vừa đo chính xác', 'exact')}` : ''}`}
              </span>
            );
          })}
          <small className="muted">{L('(trễ của model; người nghe thêm ~0,3–0,8 s đệm)', '(model delay; listeners add ~0.3–0.8 s buffer)')}</small>
        </div>
      )}
      <div className="sync-buffers" role="radiogroup" aria-label={L('Đồng bộ lại khi trễ quá', 'Resync when delay exceeds')}>
        {RESYNC_CHOICES.map((v) => (
          <button key={v} type="button" role="radio" aria-checked={c.sync.resyncLagS === v} className={c.sync.resyncLagS === v ? 'on' : ''} onClick={() => c.updateSync({ resyncLagS: v })}>
            <span>{v === 0 ? L('Tắt', 'Off') : `> ${v} s`}</span>
            <small>{v === 0 ? L('không bỏ đoạn', 'never skip') : v === DEFAULT_SYNC.resyncLagS ? L('mặc định', 'default') : v < DEFAULT_SYNC.resyncLagS ? L('sát hơn', 'tighter') : L('ít bỏ hơn', 'skip less')}</small>
          </button>
        ))}
      </div>
      <p className="muted small">
        {L(
          'Model trễ vượt ngưỡng này liên tục 6 s → mở lại phiên dịch của ngôn ngữ đó, bỏ phần còn nợ để bắt kịp (tối đa 1 lần/45 s, ưu tiên lúc diễn giả ngừng).',
          'If the model stays past this threshold for 6 s, its translation session is reopened and the backlog dropped to catch up (at most once per 45 s, preferably at a speaker pause).',
        )}
      </p>
      {rows.length > 0 && (
        <div className="sync-lag-stats">
          <table>
            <thead>
              <tr>
                <th>{L('Phiên', 'Session')}</th>
                <th>{L('Ngôn ngữ', 'Language')}</th>
                <th title={L('Trễ của model: trung vị / 90% thời gian dưới mức này', 'Model delay: median / 90th percentile')}>{L('Model p50 / p90', 'Model p50 / p90')}</th>
                <th title={L('Tỉ lệ thời gian trễ ≤ 3 s', 'Share of time ≤ 3 s')}>≤ 3 s</th>
                <th title={L('Tại tai người nghe (gồm đệm)', 'At the listener ear (incl. buffer)')}>{L('Người nghe p50 / p90', 'Listener p50 / p90')}</th>
                <th>{L('Bỏ đoạn / giật', 'Skips / gaps')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.flatMap((r) =>
                r.lanes.map((l, i) => (
                  <tr key={`${r.session_id}-${l.lang}`}>
                    <td>{i === 0 ? (r.live ? L('Đang chạy', 'Live') : `${r.started_at.slice(5, 16).replace('T', ' ')} · ${Math.round(r.duration_s / 60)}′`) : ''}</td>
                    <td>{languageName(l.lang, ui)}</td>
                    <td>
                      {s(l.model_lag_s.p50)} / {s(l.model_lag_s.p90)}
                    </td>
                    <td>{pctText(l.model_lag_s.share_le3)}</td>
                    <td>{l.listener.reports ? `${s(l.listener.evs_s.p50)} / ${s(l.listener.evs_s.p90)}` : '—'}</td>
                    <td>
                      {l.listener.skips + l.resyncs} / {l.listener.underruns}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
          <small className="muted">{L('Lưu tại data/latency (mỗi phiên một dòng + file chi tiết).', 'Saved in data/latency (one line per session + a detail file).')}</small>
        </div>
      )}
    </div>
  );
}
