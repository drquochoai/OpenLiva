import { useCallback, useEffect, useState } from 'react';
import { languageName } from '../../../../src/shared/languages.ts';
import { formatUsd } from '../../../../src/shared/pricing.ts';
import { Flag } from '../../components/LanguageSelect.tsx';
import { L, fmtNum, useUiLang } from '../../i18n.tsx';
import { IconButton, Panel, Segmented } from '../controls.tsx';
import { Icon } from '../icons.tsx';
import type { AdminController } from '../useAdminController.ts';
import { modeShort } from '../modeLabels.ts';
import type { Mode } from '../../../../src/shared/events.ts';
import { PROVIDERS, isProviderId } from '../../../../src/shared/providers.ts';
import { DEFAULT_VND_RATE, formatVnd, useVndRate } from '../vnd.ts';

// Thống kê mức dùng và chi phí từ sổ ghi data/usage/*.jsonl (server ghi mỗi phút và khi dừng phiên).

interface Counters {
  audio_sent_s: number;
  audio_skipped_s: number;
  live_in: number;
  live_out: number;
  tr_req: number;
  tr_in: number;
  tr_out: number;
  passthrough: number;
  usd: number;
}
interface SessionRec extends Counters {
  id: string;
  started: string;
  ended: string;
  duration_s: number;
  mode: 'VOICE' | 'CAPTION' | 'TEXT';
  targets: string[];
  models: string[];
  peak_viewers: number;
  peak_listeners: number;
  stop_reason: string;
}
interface DayRec extends Counters {
  day: string;
  sessions: number;
  duration_s: number;
}
interface MinuteRec extends Counters {
  ts: string;
  session: string;
  minute: number;
}
interface KeyRec {
  provider: string;
  label: string;
  masked: string;
  live_in: number;
  live_out: number;
  tr_req: number;
  tr_in: number;
  tr_out: number;
  audio_s: number;
  usd: number;
  sessions: number;
  last_used: string;
}
interface Report {
  sessions: SessionRec[];
  keys?: KeyRec[];
  sessions_without_keys?: number;
  days: DayRec[];
  total: Counters & { sessions: number; duration_s: number };
  minutes: MinuteRec[];
  file_dir: string;
}

const hms = (s: number) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h${String(m).padStart(2, '0')}` : `${m}m${String(Math.round(s % 60)).padStart(2, '0')}`;
};
const kfmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));

export function UsageTab({ c }: { c: AdminController }) {
  const ui = useUiLang();
  const [days, setDays] = useState<'7' | '30' | '90'>('30');
  const [r, setR] = useState<Report | null>(null);
  const [rate, setRate] = useVndRate();
  const vnd = (usd: number) => formatVnd(usd, rate);
  const load = useCallback(async () => {
    const res = await fetch(`/api/usage?days=${days}`).catch(() => null);
    if (res?.ok) setR((await res.json()) as Report);
  }, [days]);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!c.running) void load();
  }, [c.running, load]);

  const t = r?.total;
  const hours = t ? t.duration_s / 3600 : 0;
  const totalAudio = t ? t.audio_sent_s + t.audio_skipped_s : 0;
  const maxDay = Math.max(0.0001, ...(r?.days.map((d) => d.usd) ?? [0]));
  // Biểu đồ phút của phiên gần nhất (hoặc đang chạy).
  const lastSession = r?.minutes.at(-1)?.session;
  const mins = r?.minutes.filter((m) => m.session === lastSession) ?? [];
  const maxMin = Math.max(0.00001, ...mins.map((m) => m.usd));

  return (
    <div className="usage">
      <div className="usage-toolbar">
        <Segmented
          value={days}
          onChange={setDays}
          ariaLabel={L('Khoảng thời gian', 'Period')}
          options={[
            { value: '7', label: L('7 ngày', '7 days') },
            { value: '30', label: L('30 ngày', '30 days') },
            { value: '90', label: L('90 ngày', '90 days') },
          ]}
        />
        <label className="vnd-rate" title={L('Tỉ giá dùng để quy đổi chi phí ước tính sang VNĐ (nhớ trên máy này)', 'Rate used to convert the estimate to VND (remembered on this computer)')}>
          <span className="muted small">{L('Tỉ giá', 'Rate')} 1 USD =</span>
          <input
            type="number"
            min={1000}
            max={100000}
            step={100}
            value={rate}
            onChange={(e) => setRate(Number(e.target.value))}
            aria-label={L('Tỉ giá VNĐ cho 1 USD', 'VND per 1 USD')}
          />
          <span className="muted small">₫</span>
          {rate !== DEFAULT_VND_RATE && (
            <button type="button" className="link small" onClick={() => setRate(DEFAULT_VND_RATE)}>{L('Mặc định', 'Default')}</button>
          )}
        </label>
        <span className="spacer" />
        <IconButton icon="refresh" label={L('Tải lại', 'Reload')} onClick={() => void load()} />
        <a className="btn ghost" href={`/api/usage.csv?days=${days}`} download>
          <Icon name="download" size={16} /> CSV (Excel)
        </a>
      </div>

      <div className="kpis">
        <div className="kpi accent">
          <span className="kpi-label">{L('Chi phí ước tính (VNĐ)', 'Estimated cost (VND)')}</span>
          <strong className="kpi-value">{vnd(t?.usd ?? 0)}</strong>
          <span className="kpi-sub">{hours > 0 ? `≈ ${vnd((t?.usd ?? 0) / hours)}/${L('giờ', 'hour')}` : '—'}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">{L('Chi phí ước tính (USD)', 'Estimated cost (USD)')}</span>
          <strong className="kpi-value">{formatUsd(t?.usd ?? 0)}</strong>
          <span className="kpi-sub">{hours > 0 ? `≈ ${formatUsd((t?.usd ?? 0) / hours)}/${L('giờ', 'hour')}` : '—'}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">{L('Phiên / thời lượng', 'Sessions / duration')}</span>
          <strong className="kpi-value">{t?.sessions ?? 0}</strong>
          <span className="kpi-sub">{hms(t?.duration_s ?? 0)}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">{L('Token Live ⇡ / ⇣', 'Live tokens ⇡ / ⇣')}</span>
          <strong className="kpi-value">{kfmt(t?.live_in ?? 0)} <span className="muted">/</span> {kfmt(t?.live_out ?? 0)}</strong>
          <span className="kpi-sub">{L('25 token = 1 giây audio', '25 tokens = 1 s of audio')}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">{L('Dịch chữ', 'Text translation')}</span>
          <strong className="kpi-value">{fmtNum(t?.tr_req ?? 0)}</strong>
          <span className="kpi-sub">⇡ {kfmt(t?.tr_in ?? 0)} · ⇣ {kfmt(t?.tr_out ?? 0)} tok</span>
        </div>
        <div className="kpi good">
          <span className="kpi-label">{L('Tiết kiệm nhờ lọc im lặng', 'Saved by silence filter')}</span>
          <strong className="kpi-value">{totalAudio > 0 ? Math.round(((t?.audio_skipped_s ?? 0) / totalAudio) * 100) : 0}%</strong>
          <span className="kpi-sub">{hms(t?.audio_skipped_s ?? 0)} {L('không gửi', 'not sent')} · {fmtNum(t?.passthrough ?? 0)} {L('câu không cần dịch', 'pass-through')}</span>
        </div>
      </div>

      <div className="cols">
        <Panel title={L('Chi phí theo ngày', 'Cost per day')} icon="chart">
          {r && r.days.length > 0 ? (
            <ul className="bars">
              {r.days.map((d) => (
                <li key={d.day}>
                  <span className="bar-label mono">{d.day.slice(5)}</span>
                  <span className="bar-track"><span className="bar-fill" style={{ width: `${(d.usd / maxDay) * 100}%` }} /></span>
                  <span className="bar-value mono" title={formatUsd(d.usd)}>{vnd(d.usd)}</span>
                  <span className="bar-extra muted small">{d.sessions} · {hms(d.duration_s)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">{L('Chưa có phiên nào được ghi (Chạy thử/MOCK không tính).', 'No sessions recorded yet (test runs/MOCK are not counted).')}</p>
          )}
        </Panel>
        <Panel title={L('Tốc độ theo phút — phiên gần nhất', 'Per-minute rate — latest session')} icon="activity">
          {mins.length > 0 ? (
            <>
              <div className="spark" role="img" aria-label={L('Chi phí mỗi phút', 'Cost per minute')}>
                {mins.map((m) => (
                  <span key={m.minute} className="spark-bar" style={{ height: `${Math.max(3, (m.usd / maxMin) * 100)}%` }} title={`#${m.minute} · ${formatUsd(m.usd)} ≈ ${vnd(m.usd)} · ${Math.round(m.audio_sent_s)}s`} />
                ))}
              </div>
              <p className="muted small">
                {mins.length} {L('phút', 'minutes')} · {L('cao nhất', 'peak')} {formatUsd(maxMin)} ({vnd(maxMin)})/{L('phút', 'min')} · {L('trung bình', 'average')} {formatUsd(mins.reduce((a, m) => a + m.usd, 0) / mins.length)} ({vnd(mins.reduce((a, m) => a + m.usd, 0) / mins.length)})/{L('phút', 'min')}
              </p>
            </>
          ) : (
            <p className="muted">{L('Dữ liệu từng phút xuất hiện sau phút đầu tiên của phiên.', 'Per-minute data appears after the first minute of a session.')}</p>
          )}
        </Panel>
        <KeyUsagePanel keys={r?.keys ?? []} legacy={r?.sessions_without_keys ?? 0} total={t?.usd ?? 0} vnd={vnd} />
        <Panel title={L('Các phiên', 'Sessions')} icon="layers" className="span-2">
          <div className="table-wrap">
            <table className="table usage-table">
              <thead>
                <tr>
                  <th>{L('Bắt đầu', 'Started')}</th>
                  <th>{L('Thời lượng', 'Duration')}</th>
                  <th>{L('Chế độ', 'Mode')}</th>
                  <th>{L('Ngôn ngữ', 'Languages')}</th>
                  <th className="num">{L('Audio gửi', 'Audio sent')}</th>
                  <th className="num">Live ⇡/⇣</th>
                  <th className="num">{L('Dịch chữ', 'Text')}</th>
                  <th className="num">{L('Xem/nghe', 'View/listen')}</th>
                  <th className="num">USD</th>
                  <th className="num">VNĐ</th>
                </tr>
              </thead>
              <tbody>
                {r?.sessions.map((s) => (
                  <tr key={s.id} title={`${s.id} · ${s.models.join(' + ')} · ${s.stop_reason}`}>
                    <td className="mono">{new Date(s.started).toLocaleString(ui === 'vi' ? 'vi-VN' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' })}</td>
                    <td className="mono">{hms(s.duration_s)}</td>
                    <td><span className={`mode-pill m-${s.mode}`}>{modeShort(s.mode as Mode)}</span></td>
                    <td>
                      <span className="row-tight">
                        {s.targets.map((tg) => (
                          <span key={tg} title={languageName(tg, ui)} className="row-tight"><Flag lang={tg} size={12} /> <span className="small">{tg}</span></span>
                        ))}
                      </span>
                    </td>
                    <td className="num mono">{hms(s.audio_sent_s)} <span className="muted">/ {hms(s.audio_sent_s + s.audio_skipped_s)}</span></td>
                    <td className="num mono">{kfmt(s.live_in)}/{kfmt(s.live_out)}</td>
                    <td className="num mono">{s.tr_req ? `${s.tr_req} · ${kfmt(s.tr_in + s.tr_out)}` : '—'}</td>
                    <td className="num mono">{s.peak_viewers}/{s.peak_listeners}</td>
                    <td className="num mono"><strong>{formatUsd(s.usd)}</strong></td>
                    <td className="num mono">{vnd(s.usd)}</td>
                  </tr>
                ))}
                {r && r.sessions.length === 0 && (
                  <tr><td colSpan={10} className="muted">{L('Chưa có dữ liệu.', 'No data yet.')}</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            {L(
              'Sổ ghi nằm ở máy này, chỉ chứa số liệu (không có lời nói/bản dịch). Chi phí là ƯỚC TÍNH theo bảng giá paid tier — đối soát với hóa đơn của nhà cung cấp. VNĐ quy đổi theo tỉ giá ở trên, chỉ để tham khảo.',
              'The ledger stays on this computer and holds numbers only (no speech or translations). Cost is an ESTIMATE from paid-tier prices — reconcile with your provider bills. VND uses the rate above, for reference only.',
            )}{' '}
            <code>{r?.file_dir}</code>
          </p>
        </Panel>
      </div>
    </div>
  );
}

/** Thống kê theo API key: token, số câu dịch, audio, chi phí USD/VNĐ và tỉ lệ trong tổng. */
function KeyUsagePanel({ keys, legacy, total, vnd }: { keys: KeyRec[]; legacy: number; total: number; vnd: (usd: number) => string }) {
  const ui = useUiLang();
  const keyTotal = keys.reduce((a, k) => a + k.usd, 0);
  const base = Math.max(keyTotal, 0.000001);
  const rest = Math.max(0, total - keyTotal);
  return (
    <Panel
      title={L('Theo API key', 'By API key')}
      icon="key"
      className="span-2"
      help={L(
        'Mỗi key đã dùng bao nhiêu token và tốn bao nhiêu. Chi phí tính theo thời gian (Soniox, OpenAI realtime, Gemini chép lời) chia đều cho các luồng chạy cùng lúc. Phiên đang chạy được cộng vào khi bấm Dừng.',
        'Tokens and cost per key. Time-based cost (Soniox, OpenAI realtime, Gemini transcription) is split evenly across parallel streams. A running session is added when you press Stop.',
      )}
    >
      {keys.length > 0 ? (
        <div className="table-wrap">
          <table className="table usage-table key-usage">
            <thead>
              <tr>
                <th>Key</th>
                <th className="num">{L('Phiên', 'Sessions')}</th>
                <th className="num">Live ⇡/⇣</th>
                <th className="num">{L('Dịch chữ', 'Text')}</th>
                <th className="num">{L('Tổng token', 'Total tokens')}</th>
                <th className="num">Audio</th>
                <th className="num">USD</th>
                <th className="num">VNĐ</th>
                <th>{L('Tỉ lệ', 'Share')}</th>
                <th>{L('Dùng gần nhất', 'Last used')}</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => {
                const tok = k.live_in + k.live_out + k.tr_in + k.tr_out;
                const pct = (k.usd / base) * 100;
                return (
                  <tr key={`${k.provider}|${k.label}`}>
                    <td>
                      <span className="key-cell">
                        <span className={`prov-badge p-${k.provider}`}>{isProviderId(k.provider) ? PROVIDERS[k.provider].name : k.provider}</span>
                        <strong>{k.label}</strong>
                        {k.masked && <code className="small">{k.masked}</code>}
                      </span>
                    </td>
                    <td className="num mono">{k.sessions}</td>
                    <td className="num mono">{k.live_in || k.live_out ? `${kfmt(k.live_in)}/${kfmt(k.live_out)}` : '—'}</td>
                    <td className="num mono">{k.tr_req ? `${fmtNum(k.tr_req)} · ${kfmt(k.tr_in + k.tr_out)}` : '—'}</td>
                    <td className="num mono"><strong>{tok ? kfmt(tok) : '—'}</strong></td>
                    <td className="num mono">{k.audio_s ? hms(k.audio_s) : '—'}</td>
                    <td className="num mono"><strong>{formatUsd(k.usd)}</strong></td>
                    <td className="num mono">{vnd(k.usd)}</td>
                    <td>
                      <span className="key-share">
                        <span className="bar-track"><span className="bar-fill" style={{ width: `${pct}%` }} /></span>
                        <span className="mono small">{Math.round(pct)}%</span>
                      </span>
                    </td>
                    <td className="mono small">{k.last_used ? new Date(k.last_used).toLocaleString(ui === 'vi' ? 'vi-VN' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">{L('Chưa có số liệu theo key. Số liệu xuất hiện sau phiên dịch đầu tiên kể từ bản này.', 'No per-key data yet. It appears after your first session on this version.')}</p>
      )}
      {legacy > 0 && (
        <p className="muted small">
          {L(
            `${legacy} phiên cũ (trước khi có thống kê theo key) không chia được theo key: ${formatUsd(rest)} ≈ ${vnd(rest)} chỉ có trong tổng.`,
            `${legacy} older sessions (before per-key stats) can't be split by key: ${formatUsd(rest)} ≈ ${vnd(rest)} is in the total only.`,
          )}
        </p>
      )}
    </Panel>
  );
}
