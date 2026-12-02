// Bản ghi phiên: âm thanh gốc, giọng dịch (WAV) và phụ đề SRT, lưu trên máy để nghe lại / ghép vào video.

import { useCallback, useEffect, useState } from 'react';
import { L, serverError, useUiLang } from '../../i18n.tsx';
import { languageName } from '../../../../src/shared/languages.ts';
import { Icon } from '../icons.tsx';
import { Panel, Toggle } from '../controls.tsx';
import type { AdminController } from '../useAdminController.ts';

interface RecFile {
  name: string;
  bytes: number;
  kind: 'audio' | 'subtitle' | 'text' | 'meta' | 'other';
}
interface RecItem {
  id: string;
  day: string;
  name: string;
  started: string | null;
  ended: string | null;
  duration_s: number | null;
  mode: string | null;
  targets: string[];
  recording: boolean;
  bytes: number;
  files: RecFile[];
}

const mb = (b: number) => (b <= 0 ? "0 KB" : b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const dur = (s: number | null) => (s === null ? '' : `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)} h ` : ''}${Math.floor((s % 3600) / 60)} ph ${s % 60} s`);

function fileLabel(f: RecFile, ui: 'vi' | 'en'): string {
  const lang = (code: string) => languageName(code, ui);
  if (f.name === 'goc.wav') return L('Âm thanh gốc hội nghị', 'Original conference audio');
  let m = /^giong-(.+)\.wav$/.exec(f.name);
  if (m) return L(`Giọng dịch ${lang(m[1]!)}`, `Translated voice ${lang(m[1]!)}`);
  if (f.name === 'loi-goc.srt') return L('Phụ đề lời gốc (SRT)', 'Original-speech subtitles (SRT)');
  if (f.name === 'loi-goc.txt') return L('Lời gốc (văn bản)', 'Original speech (text)');
  m = /^(.+)\.srt$/.exec(f.name);
  if (m) return L(`Phụ đề ${lang(m[1]!)} (SRT)`, `${lang(m[1]!)} subtitles (SRT)`);
  m = /^(.+)\.txt$/.exec(f.name);
  if (m) return L(`Bản dịch ${lang(m[1]!)} (văn bản)`, `${lang(m[1]!)} transcript (text)`);
  if (f.name === 'session.json') return L('Thông tin phiên', 'Session info');
  return f.name;
}

function RecordingCard({ r, desktop, onDelete, onOpen }: { r: RecItem; desktop: boolean; onDelete: () => void; onOpen: () => void }) {
  const ui = useUiLang();
  const [offset, setOffset] = useState('0');
  const [play, setPlay] = useState<string | null>(null);
  const base = `/api/recordings/${encodeURIComponent(r.day)}/${encodeURIComponent(r.name)}/`;
  const off = Number(offset.replace(',', '.')) || 0;
  const start = r.started ? new Date(r.started) : null;
  const end = r.ended ? new Date(r.ended) : null;
  const hm = (d: Date) => d.toLocaleTimeString(ui === 'vi' ? 'vi-VN' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  const subs = r.files.filter((f) => f.kind === 'subtitle');
  return (
    <article className={`rec-card ${r.recording ? 'live' : ''}`}>
      <header className="rec-head">
        <div>
          <strong>
            {start ? `${start.toLocaleDateString(ui === 'vi' ? 'vi-VN' : 'en-GB')} · ${hm(start)}${end ? ` → ${hm(end)}` : ''}` : r.name}
          </strong>
          <span className="muted small">
            {' '}
            · {r.recording ? L('đang ghi…', 'recording…') : dur(r.duration_s)} · {r.mode ?? ''} → {r.targets.join(', ')} · {mb(r.bytes)}
          </span>
        </div>
        <div className="row-tight">
          {desktop && (
            <button type="button" className="ghost small" onClick={onOpen}>
              <Icon name="external" size={14} /> {L('Mở thư mục', 'Open folder')}
            </button>
          )}
          {!r.recording && (
            <button type="button" className="ghost small danger-text" onClick={onDelete} aria-label={L('Xóa bản ghi', 'Delete recording')}>
              <Icon name="trash" size={14} />
            </button>
          )}
        </div>
      </header>
      <ul className="rec-files">
        {r.files
          .filter((f) => f.kind !== 'meta')
          .map((f) => (
            <li key={f.name}>
              <span className={`rec-kind k-${f.kind}`}>{f.kind === 'audio' ? 'WAV' : f.kind === 'subtitle' ? 'SRT' : 'TXT'}</span>
              <span className="rec-name">{fileLabel(f, ui)}</span>
              <span className="muted small">{mb(f.bytes)}</span>
              {f.kind === 'audio' && !r.recording && (
                <button type="button" className="ghost small" onClick={() => setPlay(play === f.name ? null : f.name)}>
                  <Icon name={play === f.name ? 'stop' : 'play'} size={13} /> {play === f.name ? L('Đóng', 'Close') : L('Nghe', 'Play')}
                </button>
              )}
              <a className="btn ghost small" href={`${base}${encodeURIComponent(f.name)}${f.kind === 'subtitle' && off ? `?offset=${off}` : ''}`}>
                <Icon name="download" size={13} /> {L('Tải', 'Download')}
              </a>
              {play === f.name && <audio className="rec-audio" controls autoPlay src={`${base}${encodeURIComponent(f.name)}?inline=1`} />}
            </li>
          ))}
      </ul>
      {subs.length > 0 && !r.recording && (
        <div className="rec-offset">
          <label>
            {L('Lệch giờ phụ đề khi tải SRT (giây)', 'Subtitle offset for SRT download (seconds)')}{' '}
            <input type="number" step="0.1" value={offset} onChange={(e) => setOffset(e.target.value)} />
          </label>
          <span className="muted small">
            {L(
              'Video quay bắt đầu TRƯỚC phiên dịch 12 s → nhập 12. Quay SAU 5 s → nhập -5.',
              'Video started 12 s BEFORE the session → enter 12. Started 5 s AFTER → enter -5.',
            )}
          </span>
        </div>
      )}
    </article>
  );
}

const PAGE_SIZE = 10;

interface RecPage {
  root: string;
  items: RecItem[];
  total: number;
  page: number;
  pages: number;
}

export function RecordingsTab({ c }: { c: AdminController }) {
  useUiLang();
  const [data, setData] = useState<RecPage | null>(null);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [q, setQ] = useState(''); // giá trị đã "lắng" sau khi ngừng gõ
  const [err, setErr] = useState<string | null>(null);
  const rec = c.status?.recording;
  const desktop = !!c.status?.desktop?.available;
  const items = data?.items ?? [];
  const root = data?.root ?? '';

  // Chỉ tải MỘT trang (tối đa 10 phiên): server không phải đọc chi tiết mọi thư mục bản ghi.
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/recordings?page=${page}&limit=${PAGE_SIZE}&q=${encodeURIComponent(q)}`);
      let j = (await r.json()) as RecPage;
      if (typeof j.pages !== 'number') {
        // Server bản cũ (chưa có ?page/?q) trả toàn bộ: tự lọc + cắt trang ở đây để giao diện vẫn đúng.
        const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
        const all = j.items.filter((it) => terms.every((t) => it.id.toLowerCase().includes(t)));
        const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
        const pg = Math.min(pages, page);
        j = { root: j.root, items: all.slice((pg - 1) * PAGE_SIZE, pg * PAGE_SIZE), total: all.length, page: pg, pages };
      }
      setData(j);
      if (j.page !== page) setPage(j.page); // trang vượt quá (vd vừa xóa phiên cuối) → server trả trang cuối
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [page, q]);
  useEffect(() => {
    const t = window.setTimeout(() => {
      setQ(query.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [query]);
  useEffect(() => {
    void load();
    // Đang dịch: làm mới để thấy phiên đang ghi; không thì thưa hơn.
    const t = window.setInterval(() => void load(), c.running ? 5000 : 30000);
    return () => window.clearInterval(t);
  }, [load, c.running]);

  const setRec = async (patch: Partial<{ enabled: boolean; sourceAudio: boolean; voiceAudio: boolean }>) => {
    await fetch('/api/recording-settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
    await c.refreshStatus();
  };
  const del = async (r: RecItem) => {
    if (!confirm(L(`Xóa vĩnh viễn bản ghi ${r.name}? (âm thanh + phụ đề)`, `Permanently delete recording ${r.name}? (audio + subtitles)`))) return;
    const res = await fetch(`/api/recordings/${encodeURIComponent(r.day)}/${encodeURIComponent(r.name)}`, { method: 'DELETE' });
    if (!res.ok) setErr(serverError((await res.json()) as { error: string; code?: string }));
    void load();
  };
  const open = async (r?: RecItem) => {
    const res = await fetch('/api/recordings/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(r ? { day: r.day, name: r.name } : {}) });
    if (!res.ok) setErr(serverError((await res.json()) as { error: string; code?: string }));
  };

  return (
    <div className="cols">
      <Panel title={L('Ghi phiên', 'Session recording')} icon="save">
        <Toggle label={L('Ghi mỗi phiên dịch vào máy này', 'Record every session on this computer')} checked={!!rec?.enabled} onChange={(v) => void setRec({ enabled: v })} />
        {rec?.enabled && (
          <>
            <Toggle label={L('Âm thanh gốc của hội nghị (goc.wav, ~115 MB/giờ)', 'Original conference audio (goc.wav, ~115 MB/hour)')} checked={rec.sourceAudio} onChange={(v) => void setRec({ sourceAudio: v })} />
            <Toggle label={L('Giọng dịch VOICE (giong-<ngôn ngữ>.wav, ~170 MB/giờ mỗi ngôn ngữ)', 'VOICE translated audio (giong-<lang>.wav, ~170 MB/hour per language)')} checked={rec.voiceAudio} onChange={(v) => void setRec({ voiceAudio: v })} />
            <p className="muted small">{L('Phụ đề SRT và bản chữ luôn được ghi khi bật ghi phiên.', 'SRT subtitles and transcripts are always written while recording is on.')}</p>
          </>
        )}
        {rec?.current && <p className="key-msg ok"><span className="dot ok pulse" /> {L('Đang ghi', 'Recording')}: <code>{rec.current}</code></p>}
        <p className="small">
          {L('Thư mục', 'Folder')}: <code>{root || rec?.root}</code>
          {desktop && (
            <button type="button" className="link" onClick={() => void open()}> {L('Mở', 'Open')}</button>
          )}
        </p>
        <p className="hint">
          {L(
            'Mọi thứ lưu trên máy, KHÔNG tải lên mây. Mỗi lần Bắt đầu → Dừng là một thư mục riêng, tên ghi ngày và giờ từ–đến (ví dụ 2026-11-07 / 14h03-15h10_67ph_VOICE-vi). Mất nguồn hay rớt mạng giữa chừng thì chỗ đó là im lặng, nên âm thanh và phụ đề luôn khớp giờ.',
            'Everything stays on this computer, NOT uploaded. Every Start → Stop is its own folder named by date and from–to time (e.g. 2026-11-07 / 14h03-15h10_67ph_VOICE-vi). Source loss or network drops become silence, so audio and subtitles stay in sync.',
          )}
        </p>
      </Panel>

      <Panel title={L('Ghép phụ đề vào video đã quay', 'Add subtitles to your recorded video')} icon="layers">
        <ol className="steps">
          <li>{L('Tải file SRT của ngôn ngữ cần (nhập độ lệch nếu video quay sớm/muộn hơn phiên dịch).', 'Download the SRT for the language (enter an offset if the video started earlier/later than the session).')}</li>
          <li>{L('Premiere / DaVinci / CapCut: kéo file .srt vào timeline, chỉnh kiểu chữ.', 'Premiere / DaVinci / CapCut: drag the .srt onto the timeline and style it.')}</li>
          <li>
            {L('Hoặc ép cứng bằng ffmpeg:', 'Or burn in with ffmpeg:')} <code className="mono">ffmpeg -i video.mp4 -vf subtitles=vi.srt -c:a copy video-vi.mp4</code>
          </li>
          <li>{L('Thay tiếng: dùng giong-vi.wav làm rãnh âm thanh thứ hai (cùng mốc 00:00 với phụ đề).', 'Dubbing: use giong-vi.wav as a second audio track (same 00:00 as the subtitles).')}</li>
        </ol>
        <p className="muted small">{L('Mốc 00:00:00 của WAV và SRT là lúc bấm Bắt đầu dịch. Phụ đề hiện chậm hơn lời nói khoảng 1–2 giây (thời gian dịch).', '00:00:00 of the WAV and SRT is when translation started. Subtitles trail speech by about 1–2 s (translation time).')}</p>
      </Panel>

      <Panel
        title={L(`Các phiên đã ghi (${data?.total ?? 0})`, `Recorded sessions (${data?.total ?? 0})`)}
        icon="headphones"
        className="span-2"
        actions={<button type="button" className="ghost small" onClick={() => void load()}><Icon name="refresh" size={14} /> {L('Tải lại', 'Reload')}</button>}
      >
        <div className="rec-toolbar">
          <label className="rec-search">
            <Icon name="search" size={15} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={L('Tìm theo ngày, giờ, kiểu, ngôn ngữ — vd: 2026-11-07, 14h, VOICE, vi', 'Search date, time, mode, language — e.g. 2026-11-07, 14h, VOICE, vi')}
              aria-label={L('Tìm bản ghi', 'Search recordings')}
            />
          </label>
          {data && data.total > 0 && (
            <span className="muted small">
              {L(
                `${(data.page - 1) * PAGE_SIZE + 1}–${(data.page - 1) * PAGE_SIZE + items.length} / ${data.total}`,
                `${(data.page - 1) * PAGE_SIZE + 1}–${(data.page - 1) * PAGE_SIZE + items.length} of ${data.total}`,
              )}
            </span>
          )}
        </div>
        {err && <p className="key-msg bad">{err}</p>}
        {!data ? (
          <p className="muted">{L('Đang tải…', 'Loading…')}</p>
        ) : items.length === 0 ? (
          <p className="muted">
            {q
              ? L(`Không có bản ghi khớp “${q}”.`, `No recordings match “${q}”.`)
              : L('Chưa có bản ghi. Bấm Bắt đầu dịch — khi Dừng, phiên sẽ xuất hiện ở đây.', 'No recordings yet. Start translating — when you stop, the session appears here.')}
          </p>
        ) : (
          <div className="rec-list">
            {items.map((r) => (
              <RecordingCard key={r.id} r={r} desktop={desktop} onDelete={() => void del(r)} onOpen={() => void open(r)} />
            ))}
          </div>
        )}
        {data && data.pages > 1 && <Pager page={data.page} pages={data.pages} onPage={setPage} />}
      </Panel>
    </div>
  );
}

/** Phân trang gọn: ‹ 1 … 4 5 6 … 12 › */
function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  const nums: (number | '…')[] = [];
  for (let i = 1; i <= pages; i++) {
    if (i === 1 || i === pages || Math.abs(i - page) <= 1) nums.push(i);
    else if (nums[nums.length - 1] !== '…') nums.push('…');
  }
  return (
    <nav className="pager" aria-label={L('Phân trang', 'Pagination')}>
      <button type="button" className="ghost small" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={L('Trang trước', 'Previous page')}>‹</button>
      {nums.map((n, i) =>
        n === '…' ? (
          <span key={`gap-${i}`} className="muted pager-gap">…</span>
        ) : (
          <button key={n} type="button" className={`ghost small ${n === page ? 'on' : ''}`} aria-current={n === page ? 'page' : undefined} onClick={() => onPage(n)}>
            {n}
          </button>
        ),
      )}
      <button type="button" className="ghost small" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={L('Trang sau', 'Next page')}>›</button>
    </nav>
  );
}
