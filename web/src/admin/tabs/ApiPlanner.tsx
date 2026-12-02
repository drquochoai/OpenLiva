// Dự trù số API key (gói miễn phí) theo số hội trường × số giờ × số ngôn ngữ.
// Số liệu dùng (2026-11-08):
//  - flash-lite 3.5 và 3.1 (dịch chữ, chế độ Tiết kiệm): mỗi model mỗi project 500 lượt/ngày · 15 lượt/phút · 250K token/phút.
//  - Tốc độ nói đo trên bản ghi thật: 476 câu/34 phút (14/phút), 395 câu/37 phút (11/phút).
//  - Live Translate (VOICE) và Transcribe Live: không giới hạn lượt; 20K token/phút mỗi project; một phiên ~1,5K token/phút.
//  - Hạn mức đặt lại lúc 0h giờ Thái Bình Dương = 15h (mùa đông) / 14h (mùa hè bên Mỹ) giờ Việt Nam.

import { useState, type ChangeEvent } from 'react';
import { L } from '../../i18n.tsx';
import { OPENAI_PRICING_DATE, PRICING_SOURCE_DATE, SONIOX_PRICING_DATE, costRows, formatUsd, type CostRow } from '../../../../src/shared/pricing.ts';

const ROW_TEXT: Record<string, [string, string, string, string]> = {
  'google-live': ['Google AI Studio — Live Translate', 'VOICE · Chỉ chữ', 'Google AI Studio — Live Translate', 'VOICE · Text only'],
  'google-text': ['Google — Transcribe Live + flash-lite', 'Thuật ngữ', 'Google — Transcribe Live + flash-lite', 'Glossary'],
  'soniox-translate': ['Soniox — dịch thẳng giọng nói → chữ', 'Chỉ chữ', 'Soniox — direct speech → text translation', 'Text only'],
  'soniox-text': ['Soniox chép lời + dịch chữ (OpenAI gpt-6-luna)', 'Thuật ngữ', 'Soniox transcription + text translation (OpenAI gpt-6-luna)', 'Glossary'],
  'openai-translate': ['OpenAI gpt-realtime-translate', 'VOICE · Chỉ chữ', 'OpenAI gpt-realtime-translate', 'VOICE · Text only'],
  'openai-text': ['OpenAI gpt-6-luna (bước dịch chữ)', 'Thuật ngữ — chỉ phần dịch', 'OpenAI gpt-6-luna (text step)', 'Glossary — translation step only'],
};

const GLOSSARY_TEXT: Record<CostRow['glossary'], [string, string]> = {
  full: ['đầy đủ, lọc theo từng câu', 'full, filtered per sentence'],
  session: ['~10 000 ký tự / phiên', '~10,000 chars / session'],
  none: ['không', 'no'],
};

function CostCompare({ p }: { p: Plan }) {
  const [ratio, setRatio] = useState(60);
  const rows = costRows(ratio / 100);
  const hallHours = p.halls * p.hours * p.days;
  const perHour = (r: CostRow) => r.sharedPerHour + r.perTargetHour * p.langs;
  return (
    <section className="g-card">
      <h3>{L('So sánh chi phí theo nhà cung cấp (giá trả phí)', 'Cost by provider (paid pricing)')}</h3>
      <p className="muted small">
        {L(
          `Theo cấu hình phía trên: ${p.halls} hội trường × ${p.hours} giờ × ${p.days} ngày = ${hallHours} giờ-hội trường, ${p.langs} ngôn ngữ đích.`,
          `From the plan above: ${p.halls} halls × ${p.hours} h × ${p.days} days = ${hallHours} hall-hours, ${p.langs} target language(s).`,
        )}
      </p>
      <label className="g-field">
        <span>{L('Diễn giả nói bao nhiêu % thời gian (bộ lọc khoảng lặng chỉ gửi lúc có tiếng)', 'Share of time with speech (the silence gate only sends speech)')}</span>
        <input type="number" min={10} max={100} step={5} value={ratio} onChange={(e) => setRatio(Math.min(100, Math.max(10, Number(e.target.value) || 60)))} />
      </label>
      <div className="table-scroll">
        <table className="g-table">
          <thead>
            <tr>
              <th>{L('Phương án', 'Option')}</th>
              <th>{L('Chế độ', 'Mode')}</th>
              <th>{L('Giọng dịch', 'Voice')}</th>
              <th>{L('Bảng thuật ngữ', 'Glossary')}</th>
              <th className="num">{L('USD / giờ / hội trường', 'USD / hour / hall')}</th>
              <th className="num">{L('Cả hội nghị', 'Whole event')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const t = ROW_TEXT[r.id]!;
              const h = perHour(r);
              return (
                <tr key={r.id}>
                  <td>
                    {L(t[0], t[2])}
                    {r.free && <div className="muted small">{L('Có gói miễn phí (giới hạn lượt) — trong hạn mức thì $0', 'Free tier available (rate-limited) — $0 within quota')}</div>}
                    {r.wallClock && <div className="muted small">{L('Tính cả lúc im lặng', 'Billed while silent too')}</div>}
                  </td>
                  <td>{L(t[1], t[3])}</td>
                  <td>{r.voice ? L('có', 'yes') : L('không', 'no')}</td>
                  <td>{L(...GLOSSARY_TEXT[r.glossary])}</td>
                  <td className="num">{formatUsd(h)}</td>
                  <td className="num"><b>{formatUsd(h * hallHours)}</b></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="g-list">
        <li>{L('VOICE / Chỉ chữ: mỗi ngôn ngữ đích là một phiên riêng, tiền nhân theo số ngôn ngữ. Thuật ngữ: chép lời một lần cho mọi ngôn ngữ, chỉ phần dịch chữ nhân theo ngôn ngữ.', 'VOICE / Text only: one session per target language, cost scales with languages. Glossary: one transcription shared by all languages, only the text step scales.')}</li>
        <li>{L('Chỉ chữ bằng Google hoặc OpenAI vẫn bị tính như có giọng (model vẫn tạo giọng, máy mình bỏ đi).', 'Text only via Google or OpenAI cost the same as voice (the model still generates audio, we drop it).')}</li>
        <li>{L(`Giá đọc: Google ${PRICING_SOURCE_DATE}, Soniox ${SONIOX_PRICING_DATE}, OpenAI ${OPENAI_PRICING_DATE}. Chỉ là ước tính — luôn đối soát hóa đơn của nhà cung cấp.`, `Prices read: Google ${PRICING_SOURCE_DATE}, Soniox ${SONIOX_PRICING_DATE}, OpenAI ${OPENAI_PRICING_DATE}. Estimates only — check the provider invoices.`)}</li>
      </ul>
    </section>
  );
}

const RPD = 500;
const RPM = 15;
const LIVE_TPM = 20_000;
const LIVE_SESSION_TPM = 1_600;

interface Plan {
  halls: number;
  hours: number;
  days: number;
  start: number;
  langs: number;
  spm: number;
  models: number;
  margin: number;
}

const DEFAULT_PLAN: Plan = { halls: 3, hours: 8, days: 2, start: 8, langs: 1, spm: 14, models: 2, margin: 15 };

function loadPlan(): Plan {
  try {
    const v = JSON.parse(localStorage.getItem('openliva.apiPlan') ?? 'null') as Partial<Plan> | null;
    return { ...DEFAULT_PLAN, ...(v ?? {}) };
  } catch {
    return DEFAULT_PLAN;
  }
}

/** Giờ Việt Nam lúc Google đặt lại hạn mức (0h ở Los Angeles). */
export function quotaResetHourVN(at = new Date()): number {
  const tz = at.toLocaleString('en-US', { timeZone: 'America/Los_Angeles', timeZoneName: 'short' });
  return /PDT/.test(tz) ? 14 : 15;
}

export interface PlanResult {
  perMinute: number;
  /** Số giờ nhiều nhất rơi vào cùng một "ngày hạn mức" của Google. */
  windowHours: number;
  reqPerWindow: number;
  keysByDay: number;
  keysByMinute: number;
  keysPerHall: number;
  totalKeys: number;
  totalRequests: number;
  voiceKeys: number;
}

export function computePlan(p: Plan, resetHour: number): PlanResult {
  const end = p.start + p.hours;
  const before = Math.max(0, Math.min(end, resetHour) - p.start);
  const after = Math.max(0, end - Math.max(p.start, resetHour));
  // Chiều hôm nay + sáng hôm sau chung một ngày hạn mức (đặt lại giữa buổi chiều theo giờ VN).
  const windowHours = p.days > 1 ? Math.max(before, after + before) : Math.max(before, after);
  const perMinute = p.spm * p.langs * (1 + p.margin / 100);
  const reqPerWindow = Math.ceil(perMinute * 60 * windowHours);
  const keysByDay = Math.ceil(reqPerWindow / (RPD * p.models));
  const keysByMinute = Math.ceil(perMinute / (RPM * p.models));
  const keysPerHall = Math.max(keysByDay, keysByMinute) + 1; // +1 dự phòng (key lỗi, bị chặn)
  const sessionsPerKey = Math.max(1, Math.floor(LIVE_TPM / (LIVE_SESSION_TPM * 1.25)));
  return {
    perMinute,
    windowHours,
    reqPerWindow,
    keysByDay,
    keysByMinute,
    keysPerHall,
    totalKeys: keysPerHall * p.halls,
    totalRequests: Math.ceil(perMinute * 60 * p.hours * p.days * p.halls),
    voiceKeys: Math.ceil((p.halls * p.langs) / sessionsPerKey) + 1,
  };
}

export function ApiPlanner() {
  const [p, setP] = useState<Plan>(loadPlan);
  const reset = quotaResetHourVN();
  const r = computePlan(p, reset);
  const set = (k: keyof Plan) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const v = Number(e.target.value);
    const next = { ...p, [k]: Number.isFinite(v) ? v : 0 };
    setP(next);
    try {
      localStorage.setItem('openliva.apiPlan', JSON.stringify(next));
    } catch {
      /* trình duyệt chặn lưu — vẫn tính được */
    }
  };
  const num = (k: keyof Plan, label: string, min: number, max: number, step = 1, hint?: string) => (
    <label className="g-field">
      <span>{label}</span>
      <input type="number" min={min} max={max} step={step} value={p[k]} onChange={set(k)} />
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
  return (
    <div className="g-grid g-one">
      <section className="g-card">
        <h3>{L('Dự trù API key cho AI 2 dịch chữ (flash-lite, gói miễn phí)', 'API key planner for AI 2 text translation (flash-lite, free tier)')}</h3>
        <div className="g-form">
          {num('halls', L('Số hội trường chạy song song', 'Parallel halls'), 1, 50)}
          {num('hours', L('Số giờ dịch mỗi hội trường / ngày', 'Translated hours per hall / day'), 1, 16, 0.5)}
          {num('days', L('Số ngày hội nghị', 'Conference days'), 1, 10)}
          {num('start', L('Giờ bắt đầu (giờ VN)', 'Start hour (Vietnam time)'), 0, 23)}
          {num('langs', L('Số ngôn ngữ đích', 'Target languages'), 1, 4, 1, L('Mỗi ngôn ngữ = một lượt dịch mỗi câu', 'Each language = one request per sentence'))}
          {num('spm', L('Số câu mỗi phút', 'Sentences per minute'), 4, 30, 1, L('Đo thực tế: 11–14', 'Measured: 11–14'))}
          <label className="g-field">
            <span>{L('Model flash-lite bật', 'flash-lite models enabled')}</span>
            <select value={p.models} onChange={set('models')}>
              <option value={1}>1 (3.5)</option>
              <option value={2}>2 (3.5 + 3.1)</option>
            </select>
          </label>
          {num('margin', L('Dư phòng (%)', 'Safety margin (%)'), 0, 100, 5, L('Gửi song song khi chậm, câu ngắn', 'Hedged requests, short clauses'))}
        </div>

        <div className="g-result">
          <div className="g-big">
            <b>{r.totalKeys}</b>
            <span>{L('API key cần có (mỗi key một Google Cloud project riêng)', 'API keys needed (each from its own Google Cloud project)')}</span>
          </div>
          <div className="g-big">
            <b>{r.keysPerHall}</b>
            <span>{L('key cho mỗi laptop hội trường (đã gồm 1 key dự phòng)', 'keys per hall laptop (incl. 1 spare)')}</span>
          </div>
          <div className="g-big">
            <b>{r.totalRequests.toLocaleString()}</b>
            <span>{L('lượt dịch cả hội nghị', 'translation requests, whole event')}</span>
          </div>
        </div>

        <table className="g-table">
          <tbody>
            <tr><td>{L('Lượt dịch mỗi phút / hội trường', 'Requests per minute / hall')}</td><td>{r.perMinute.toFixed(1)} {L(`(trần mỗi key: ${RPM * p.models})`, `(per-key limit: ${RPM * p.models})`)}</td></tr>
            <tr><td>{L('Số giờ rơi vào cùng một ngày hạn mức', 'Hours within one quota day')}</td><td>{r.windowHours} h</td></tr>
            <tr><td>{L('Lượt dịch / ngày hạn mức / hội trường', 'Requests / quota day / hall')}</td><td>{r.reqPerWindow.toLocaleString()} {L(`(mỗi key: ${RPD * p.models})`, `(per key: ${RPD * p.models})`)}</td></tr>
            <tr><td>{L('Key cần theo lượt/ngày', 'Keys needed by requests/day')}</td><td>{r.keysByDay}</td></tr>
            <tr><td>{L('Key cần theo lượt/phút', 'Keys needed by requests/minute')}</td><td>{r.keysByMinute}</td></tr>
          </tbody>
        </table>

        <ul className="g-list">
          <li>
            {L(
              `Google đặt lại hạn mức lúc ${reset}h giờ Việt Nam (0h giờ Thái Bình Dương). Buổi chiều hôm nay và buổi sáng hôm sau dùng CHUNG một ngày hạn mức — bảng đã tính điều này.`,
              `Google resets quota at ${reset}:00 Vietnam time (midnight Pacific). This afternoon and tomorrow morning share ONE quota day — the planner accounts for it.`,
            )}
          </li>
          <li>{L('Hai key cùng một project dùng CHUNG hạn mức. Tạo mỗi key trong một project riêng (aistudio.google.com → Get API key → Create in new project). Số project trên một tài khoản Google có giới hạn — cần nhiều key thì dùng thêm tài khoản.', 'Two keys in one project SHARE quota. Create each key in its own project (aistudio.google.com → Get API key → Create in new project). Each Google account can only hold a limited number of projects — use more accounts for more keys.')}</li>
          <li>{L('Mỗi laptop hội trường dùng bộ key RIÊNG: các máy không biết lượt dùng của nhau, dùng chung key dễ cùng lúc hết lượt.', 'Give each hall laptop its OWN keys: laptops do not see each other’s usage, and shared keys run out together.')}</li>
          <li>{L('Chép lời (Transcribe Live) không giới hạn lượt; một hội trường dùng ~1,5K/20K token mỗi phút của một project — các key trên dư sức.', 'Transcription (Transcribe Live) has no request cap; one hall uses ~1.5K of a project’s 20K tokens/minute — the keys above are plenty.')}</li>
        </ul>
      </section>

      <CostCompare p={p} />

      <section className="g-card">
        <h3>{L('So sánh: VOICE / Chỉ chữ (Live Translate) — nhanh hơn, cũng miễn phí', 'Compare: VOICE / Text only (Live Translate) — faster, also free')}</h3>
        <p>
          {L(
            `Live Translate không giới hạn lượt/ngày; mỗi project 20K token/phút, một phiên (một ngôn ngữ một hội trường) ~1,6K → với cấu hình trên chỉ cần khoảng ${r.voiceKeys} key cho cả hội nghị.`,
            `Live Translate has no daily cap; each project has 20K tokens/minute and one session (one language in one hall) uses ~1.6K → this event needs only about ${r.voiceKeys} keys in total.`,
          )}
        </p>
        <table className="g-table">
          <thead>
            <tr><th>{L('Đo cùng một bài nói (2026-11-08)', 'Same talk, measured 2026-11-08')}</th><th>{L('VOICE / Chỉ chữ', 'VOICE / Text only')}</th><th>{L('Thuật ngữ', 'Glossary')}</th></tr>
          </thead>
          <tbody>
            <tr><td>{L('Chữ dịch đầu tiên xuất hiện', 'First translated words')}</td><td>{L('3,3 s sau khi bắt đầu nói', '3.3 s after speech starts')}</td><td>{L('sau khi dứt câu', 'after the sentence ends')}</td></tr>
            <tr><td>{L('Câu dịch xong so với lúc dứt câu', 'Sentence complete vs. end of speech')}</td><td>{L('~1 s', '~1 s')}</td><td>{L('~2–3 s (chốt câu ~1 s + dịch ~1 s)', '~2–3 s (cut ~1 s + translate ~1 s)')}</td></tr>
            <tr><td>{L('Hiển thị', 'Display')}</td><td>{L('chạy dần từng cụm từ, như phiên dịch song song', 'streams phrase by phrase, like a simultaneous interpreter')}</td><td>{L('nguyên câu / nguyên vế (câu dài cắt ở dấu phẩy)', 'whole sentence / clause (long ones cut at commas)')}</td></tr>
            <tr><td>{L('Bảng thuật ngữ bắt buộc', 'Forced glossary')}</td><td>{L('không', 'no')}</td><td>{L('có', 'yes')}</td></tr>
            <tr><td>{L('Giọng dịch cho người nghe', 'Translated voice')}</td><td>{L('VOICE: có · Chỉ chữ: không', 'VOICE: yes · Text only: no')}</td><td>{L('không', 'no')}</td></tr>
          </tbody>
        </table>
        <p className="muted small">
          {L(
            'Gợi ý: chỉ cần phụ đề → Chỉ chữ (Soniox dịch thẳng, có bảng thuật ngữ); cần giọng → Giọng dịch + phụ đề. “AI 1 chép lời + Sau đó AI 2 dịch” chỉ là dự phòng cuối: chậm hơn và hay cắt câu sai.',
            'Suggestion: captions only → Text only (Soniox direct, with glossary); voice needed → Translated voice. “AI 1 transcribes, then AI 2 translates” is only a last resort: slower, with wrong sentence cuts.',
          )}
        </p>
      </section>
    </div>
  );
}
