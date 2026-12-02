import { Fragment, useCallback, useEffect, useState } from 'react';
import { languageName } from '../../../../src/shared/languages.ts';
import { L, useUiLang } from '../../i18n.tsx';
import { Panel, Segmented, Toggle } from '../controls.tsx';
import { Icon } from '../icons.tsx';

// ĐỘ TRỄ DỊCH ĐUỔI theo phiên: kết luận đạt chuẩn, ngân sách theo chặng, chẩn đoán — và XUẤT một file (Markdown/TSV/CSV)
// gồm toàn bộ số liệu chi tiết của các phiên đã chọn để người hoặc AI phân tích (server: src-tauri/src/server/latency_export.rs).

type Fmt = 'md' | 'tsv' | 'csv';

interface Dist {
  p50: number | null;
  p90: number | null;
  p95: number | null;
  max: number | null;
}
interface Stage {
  order: number;
  stage: string;
  what: string;
  p50_s: number | null;
  p95_s: number | null;
  budget_s: number | null;
  share: number | null;
  status: string;
  basis: string;
}
interface Finding {
  severity: 'cao' | 'vừa' | 'thấp' | 'ok';
  stage: string;
  finding: string;
  action: string;
}
interface Lane {
  lang: string;
  provider: string;
  model_lag_s: Dist & { share_le3: number | null; measured_s: number };
  listener: { reports: number; played_s: number; underruns: number; evs_s: Dist };
  verdict?: { level: string; basis: string; share_le3: number | null; p50_s: number | null; p95_s: number | null; continuity: string; underruns_per_10min: number | null; bottleneck: string };
  stages?: Stage[];
  findings?: Finding[];
}
interface Session {
  session_id: string;
  started_at: string;
  ended_at: string | null;
  duration_s: number;
  mode: string;
  lanes: Lane[];
  source?: { uplink_ms: Dist; frames: number };
  packets_file?: string | null;
}

const VERDICT_CLASS: Record<string, string> = {
  'XUẤT SẮC': 'good',
  'ĐẠT CHUẨN CABIN': 'good',
  'CHẤP NHẬN': 'ok',
  'KHÔNG ĐẠT': 'bad',
  'CHƯA ĐỦ DỮ LIỆU': 'idle',
};
const VERDICT_EN: Record<string, string> = {
  'XUẤT SẮC': 'Excellent',
  'ĐẠT CHUẨN CABIN': 'Meets booth norm',
  'CHẤP NHẬN': 'Acceptable',
  'KHÔNG ĐẠT': 'Fails',
  'CHƯA ĐỦ DỮ LIỆU': 'Not enough data',
};

const sec = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(v < 10 ? 2 : 1)} s`);
const msText = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v)} ms`);
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);

async function download(ids: string[], fmt: Fmt, packets: boolean): Promise<void> {
  const r = await fetch(`/api/latency/export?ids=${encodeURIComponent(ids.join(','))}&format=${fmt}&packets=${packets ? 1 : 0}`);
  if (!r.ok) {
    const j = (await r.json().catch(() => null)) as { error?: string } | null;
    throw new Error(j?.error ?? `HTTP ${r.status}`);
  }
  const blob = await r.blob();
  const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? `openliva-latency.${fmt}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function LatencyTab() {
  const ui = useUiLang();
  const [list, setList] = useState<{ current: string | null; sessions: Session[] } | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [fmt, setFmt] = useState<Fmt>('md');
  const [packets, setPackets] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    fetch('/api/latency/sessions?n=100')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j) setList(j as { current: string | null; sessions: Session[] });
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 20_000);
    return () => window.clearInterval(t);
  }, [load]);

  const sessions = list?.sessions ?? [];
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allOn = sessions.length > 0 && sessions.every((s) => sel.has(s.session_id));
  const doExport = async () => {
    setBusy(true);
    setErr('');
    try {
      await download([...sel], fmt, packets);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cols">
      <Panel
        title={L('Độ trễ dịch đuổi theo phiên', 'Interpreting delay per session')}
        icon="activity"
        className="span-2"
        help={L(
          'Mỗi phiên giọng dịch được đo theo 7 chặng: thu âm → mạng lên → model → server gộp gói → mạng xuống → hàng chờ trình phát → loa. Kết luận theo chuẩn phiên dịch cabin: trung vị ≤ 3 s và p95 ≤ 5 s (xuất sắc: ≤ 2 s / ≤ 4 s; chấp nhận: ≤ 4 s / ≤ 8 s). Bấm một dòng để xem từng chặng và việc nên làm.',
          'Every voice session is measured across 7 stages: capture → uplink → model → server batching → downlink → player buffer → speaker. Verdict uses the booth-interpreting norm: median ≤ 3 s and p95 ≤ 5 s (excellent ≤ 2 / ≤ 4 s; acceptable ≤ 4 / ≤ 8 s). Click a row for stages and advice.',
        )}
      >
        <div className="lat-toolbar">
          <button type="button" className="btn ghost small" onClick={() => setSel(allOn ? new Set() : new Set(sessions.map((s) => s.session_id)))} disabled={!sessions.length}>
            {allOn ? L('Bỏ chọn', 'Clear') : L('Chọn tất cả', 'Select all')}
          </button>
          <Segmented<Fmt>
            ariaLabel={L('Định dạng', 'Format')}
            value={fmt}
            onChange={setFmt}
            options={[
              { value: 'md', label: 'Markdown', title: L('Dễ đọc cho người và AI (khuyên dùng)', 'Readable for people and AI (recommended)') },
              { value: 'tsv', label: 'TSV', title: L('Bảng tách tab — dán thẳng vào Excel/pandas', 'Tab-separated — paste into Excel/pandas') },
              { value: 'csv', label: 'CSV', title: L('Bảng tách dấu phẩy (Excel)', 'Comma-separated (Excel)') },
            ]}
          />
          <Toggle
            label={L('Kèm từng gói âm thanh', 'Include every audio packet')}
            checked={packets}
            onChange={setPackets}
            help={L('Mỗi gói nguồn (25 gói/s), mỗi lần đo mạng lên, mỗi gói giọng dịch: thời điểm, kích thước, độ dài, mức âm, khoảng hở. File lớn (~4 MB mỗi giờ mỗi ngôn ngữ).', 'Every source packet (25/s), uplink measurement and voice packet: time, size, duration, level, gap. Large (~4 MB per hour per language).')}
          />
          <button type="button" className="btn primary" disabled={!sel.size || busy} onClick={() => void doExport()}>
            <Icon name="download" size={16} /> {busy ? L('Đang xuất…', 'Exporting…') : L(`Xuất ${sel.size} phiên`, `Export ${sel.size} session${sel.size === 1 ? '' : 's'}`)}
          </button>
        </div>
        {err && <p className="error small">{err}</p>}
        {sessions.length === 0 ? (
          <p className="muted">{L('Chưa có phiên giọng dịch nào được đo. Thống kê bắt đầu ghi khi chạy kiểu "Giọng dịch + phụ đề".', 'No measured voice session yet. Stats are recorded in "Voice + captions" mode.')}</p>
        ) : (
          <div className="table-wrap">
            <table className="table lat-table">
              <thead>
                <tr>
                  <th aria-label={L('Chọn', 'Select')} />
                  <th>{L('Bắt đầu', 'Started')}</th>
                  <th>{L('Ngôn ngữ', 'Language')}</th>
                  <th>{L('Kết luận', 'Verdict')}</th>
                  <th title={L('EVS dùng để kết luận (tai người nghe nếu có, không thì model + ước tính)', 'EVS used for the verdict')}>EVS p50 / p95</th>
                  <th>≤ 3 s</th>
                  <th>{L('Model p50', 'Model p50')}</th>
                  <th>{L('Mạng lên p95', 'Uplink p95')}</th>
                  <th>{L('Giật /10′', 'Gaps /10′')}</th>
                  <th>{L('Điểm nghẽn', 'Bottleneck')}</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => {
                  const live = s.session_id === list?.current;
                  const lanes = s.lanes.length ? s.lanes : [null];
                  return (
                    <Fragment key={s.session_id}>
                      {lanes.map((l, i) => {
                        const v = l?.verdict;
                        return (
                          <tr key={`${s.session_id}-${l?.lang ?? i}`} className={`lat-row ${open === s.session_id ? 'open' : ''}`} onClick={() => setOpen(open === s.session_id ? null : s.session_id)}>
                            <td onClick={(e) => e.stopPropagation()}>
                              {i === 0 && <input type="checkbox" checked={sel.has(s.session_id)} onChange={() => toggle(s.session_id)} aria-label={L('Chọn phiên', 'Select session')} />}
                            </td>
                            <td>
                              {i === 0 && (
                                <>
                                  {live ? <b>{L('Đang chạy', 'Live')}</b> : new Date(s.started_at).toLocaleString(ui === 'vi' ? 'vi-VN' : 'en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                  <small className="muted"> · {Math.max(1, Math.round(s.duration_s / 60))}′</small>
                                </>
                              )}
                            </td>
                            <td>{l ? `${languageName(l.lang, ui)}${l.provider ? ` · ${l.provider}` : ''}` : '—'}</td>
                            <td>{v ? <span className={`lat-verdict ${VERDICT_CLASS[v.level] ?? 'idle'}`}>{ui === 'vi' ? v.level : (VERDICT_EN[v.level] ?? v.level)}</span> : <span className="muted small">{L('phiên cũ', 'old format')}</span>}</td>
                            <td>{v ? `${sec(v.p50_s)} / ${sec(v.p95_s)}` : '—'}</td>
                            <td>{pct(v?.share_le3 ?? l?.model_lag_s.share_le3)}</td>
                            <td>{sec(l?.model_lag_s.p50)}</td>
                            <td>{i === 0 ? msText(s.source?.uplink_ms.p95) : ''}</td>
                            <td>{v?.underruns_per_10min ?? '—'}</td>
                            <td className="lat-bottleneck">{v?.bottleneck ?? '—'}</td>
                          </tr>
                        );
                      })}
                      {open === s.session_id &&
                        s.lanes.map((l) => (
                          <tr key={`${s.session_id}-${l.lang}-detail`} className="lat-detail">
                            <td colSpan={10}>
                              <LaneDetail lane={l} />
                            </td>
                          </tr>
                        ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          {L(
            'Lưu tại data/latency: tóm tắt (latency-*.jsonl), chi tiết mỗi phiên (sessions/), từng gói (packets/). File xuất có sẵn phần "cách đọc" và từ điển cột để dán thẳng cho AI phân tích.',
            'Stored in data/latency: summaries (latency-*.jsonl), per-session detail (sessions/), packets (packets/). Exports include a reading guide and column dictionary, ready to paste into an AI.',
          )}
        </p>
      </Panel>
    </div>
  );
}

function LaneDetail({ lane }: { lane: Lane }) {
  const ui = useUiLang();
  const stages = lane.stages ?? [];
  const parts = stages.filter((s) => s.order <= 7);
  const info = stages.filter((s) => s.order > 7);
  return (
    <div className="lat-lane">
      <h4>
        {languageName(lane.lang, ui)} · {lane.verdict?.basis ?? ''} · {lane.verdict?.continuity ?? ''}
      </h4>
      {parts.length > 0 && (
        <div className="lat-stack" role="img" aria-label={L('Phần của từng chặng trong độ trễ', 'Share of each stage in the delay')}>
          {parts
            .filter((p) => (p.share ?? 0) > 0)
            .map((p) => (
              <span key={p.stage} className={`lat-seg st-${p.stage} ${p.status === 'vượt' ? 'over' : ''}`} style={{ flexGrow: p.share ?? 0 }} title={`${p.stage}: ${sec(p.p50_s)}`}>
                {(p.share ?? 0) >= 0.08 ? `${p.stage} ${sec(p.p50_s)}` : ''}
              </span>
            ))}
        </div>
      )}
      {stages.length > 0 && (
        <table className="table lat-stages">
          <thead>
            <tr>
              <th>{L('Chặng', 'Stage')}</th>
              <th>{L('Mô tả', 'What')}</th>
              <th>p50</th>
              <th>p95</th>
              <th>{L('Ngân sách', 'Budget')}</th>
              <th>{L('Phần EVS', 'Share')}</th>
              <th>{L('Trạng thái', 'Status')}</th>
            </tr>
          </thead>
          <tbody>
            {[...parts, ...info].map((s) => (
              <tr key={s.stage} className={s.order > 7 ? 'lat-info' : ''}>
                <td>
                  <code>{s.stage}</code>
                </td>
                <td>
                  {s.what} <small className="muted">({s.basis})</small>
                </td>
                <td>{sec(s.p50_s)}</td>
                <td>{sec(s.p95_s)}</td>
                <td>{sec(s.budget_s)}</td>
                <td>{s.order <= 7 ? pct(s.share) : ''}</td>
                <td>
                  <span className={`lat-status st-${s.status === 'ok' ? 'ok' : s.status === 'cao' ? 'warn' : s.status === 'vượt' ? 'bad' : 'na'}`}>{s.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {lane.findings && lane.findings.length > 0 && (
        <ul className="lat-findings">
          {lane.findings.map((f, i) => (
            <li key={i} className={`sev-${f.severity === 'cao' ? 'bad' : f.severity === 'vừa' ? 'warn' : f.severity === 'ok' ? 'ok' : 'na'}`}>
              <b>{f.finding}</b> {f.action}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
