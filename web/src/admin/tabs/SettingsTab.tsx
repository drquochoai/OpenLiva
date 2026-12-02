// Cài đặt cho người không biết code: dán API key (có thử ngay), mở Wi-Fi cho khán giả + mã QR,
// overlay nổi trên màn hình máy tính (app desktop), giấy phép.

import { useEffect, useState, type FormEvent } from 'react';
import { extractApiKeys } from '../../../../src/shared/apiKey.ts';
import { L, serverError, useUiLang } from '../../i18n.tsx';
import { Icon } from '../icons.tsx';
import { Panel, Segmented, SubTabs, Toggle, useSubTab } from '../controls.tsx';
import { APP_VERSION, REPO_URL } from '../../lib/project.ts';
import { PROVIDERS, type ProviderId } from '../../../../src/shared/providers.ts';
import type { AdminController } from '../useAdminController.ts';
import { HOTKEY_ACTIONS, acceleratorFromEvent, normalizeAccelerator, prettyAccelerator, type HotkeyAction, type HotkeyMap } from '../../../../src/shared/hotkeys.ts';

interface KeyRow {
  id: string;
  label: string;
  masked: string;
  source: 'app' | 'env';
  addedAt: string | null;
  active: boolean;
  failures: number;
  lastError: string | null;
}
type TestResult = { ok: true; ms: number; keyValid?: boolean; models?: string[] } | { ok: false; kind: string; message: string; keyValid?: boolean };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init?.body ? { ...init, headers: { 'content-type': 'application/json' } } : init);
  const j = (await r.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (!r.ok) throw new Error(serverError({ error: j.error ?? r.statusText, ...(j.code ? { code: j.code } : {}) }));
  return j;
}

function testText(t: TestResult, provider: ProviderId = 'google'): string {
  if (provider !== 'google') {
    const name = PROVIDERS[provider].name;
    if (t.ok) return L(`Key hoạt động (${name} trả lời sau ${t.ms} ms)${t.models?.length ? ` · model: ${t.models.join(', ')}` : ''}.`, `Key works (${name} answered in ${t.ms} ms)${t.models?.length ? ` · models: ${t.models.join(', ')}` : ''}.`);
    if (t.kind === 'balance') return L(`${name}: key HỢP LỆ và đã lưu, nhưng tài khoản CHƯA CÓ TIỀN (hết số dư) — chưa dùng được. Nạp tiền ở trang ${name} rồi bấm Thử lại.`, `${name}: the key is VALID and saved, but the account has NO BALANCE — not usable yet. Add funds on the ${name} site, then test again.`);
    if (t.keyValid) return L(`${name}: key hợp lệ, đã lưu, nhưng đang bị giới hạn (${t.message?.slice(0, 160)}).`, `${name}: key is valid and saved, but currently rate-limited (${t.message?.slice(0, 160)}).`);
    if (t.kind === 'network') return L(`Chưa thử được: không kết nối được ${name} (kiểm tra Internet). Key vẫn được lưu.`, `Could not test: cannot reach ${name} (check Internet). Key saved anyway.`);
    if (t.kind === 'key') return L(`${name} từ chối key này (sai, bị thu hồi hoặc hết số dư).`, `${name} rejected this key (wrong, revoked or out of balance).`);
    return t.message;
  }
  if (t.ok) return L(`Key hoạt động (Google trả lời sau ${t.ms} ms).`, `Key works (Google answered in ${t.ms} ms).`);
  if (t.keyValid) return L(`Google xác nhận key HỢP LỆ và đã lưu, nhưng chưa mở được phiên giọng dịch (${t.message?.slice(0, 160)}). Thường do model chưa mở cho project này hoặc hết hạn mức tạm thời.`, `Google confirms the key is VALID and it was saved, but the voice session did not open (${t.message?.slice(0, 160)}). Usually the model is not enabled for this project or quota is temporarily out.`);
  if (t.kind === 'network') return L('Chưa thử được: không kết nối được Google (kiểm tra Internet). Key vẫn được lưu.', 'Could not test: cannot reach Google (check Internet). Key saved anyway.');
  if (t.kind === 'key') return L('Google từ chối key này (sai, bị khóa, hết hạn mức hoặc chưa bật thanh toán).', 'Google rejected this key (wrong, disabled, out of quota or billing not enabled).');
  if (t.kind === 'model') return L('Key đúng nhưng model VOICE không dùng được với key này.', 'Key is valid but the VOICE model is not available for it.');
  return t.message;
}

type BulkRow = { masked: string; result: 'added' | 'duplicate' | 'rejected' | 'added-untested' | 'full'; message?: string };

function bulkText(r: BulkRow): string {
  switch (r.result) {
    case 'added':
      return L('đã thêm, chạy tốt', 'added, works');
    case 'added-untested':
      return L('đã thêm, chưa thử được (mạng)', 'added, not tested (network)');
    case 'duplicate':
      return L('đã có, bỏ qua', 'already there, skipped');
    case 'full':
      return r.message ?? L('đầy danh sách', 'list full');
    default:
      return `${L('Google từ chối', 'rejected by Google')}: ${r.message ?? ''}`;
  }
}

/** Hướng dẫn tạo nhiều project → nhiều key (gấp gọn, mở khi cần). */
function MultiProjectGuide() {
  useUiLang();
  return (
    <details className="guide">
      <summary>
        <Icon name="layers" size={15} /> {L('Cách có hàng chục key: mỗi Google project một key (bấm để xem)', 'Getting dozens of keys: one key per Google project (click to read)')}
      </summary>
      <div className="guide-body">
        <p>
          <strong>{L('Vì sao phải khác project?', 'Why separate projects?')}</strong>{' '}
          {L(
            'Google tính hạn mức (số yêu cầu, số phiên Live cùng lúc, token mỗi phút) và hóa đơn theo PROJECT, không theo key. Mười key trong CÙNG một project vẫn chung một hạn mức: project hết hạn mức thì cả mười key cùng lỗi. Key ở các project khác nhau mới thật sự dự phòng cho nhau.',
            'Google counts quota (requests, concurrent Live sessions, tokens per minute) and billing per PROJECT, not per key. Ten keys in the SAME project share one quota: when the project runs out, all ten fail together. Only keys in different projects truly back each other up.',
          )}
        </p>
        <ol className="steps">
          <li>
            {L('Mở', 'Open')}{' '}
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey <Icon name="external" size={13} /></a>{' '}
            {L('và đăng nhập tài khoản Google.', 'and sign in with Google.')}
          </li>
          <li>
            {L('Bấm', 'Click')} <strong>Create API key</strong>.{' '}
            {L('Trong hộp chọn project, chọn', 'In the project picker choose')} <strong>Create API key in new project</strong>{' '}
            {L('(hoặc tạo project trước ở', '(or create the project first at')}{' '}
            <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">console.cloud.google.com/projectcreate <Icon name="external" size={13} /></a>
            {L(', đặt tên dễ nhớ như “openliva-hoi-truong-1”, rồi quay lại AI Studio chọn project đó).', ', name it e.g. “openliva-hall-1”, then pick it in AI Studio).')}
          </li>
          <li>
            {L('Bật thanh toán cho project vừa tạo:', 'Enable billing on the new project:')}{' '}
            <a href="https://console.cloud.google.com/billing/linkedaccount" target="_blank" rel="noreferrer">console.cloud.google.com/billing <Icon name="external" size={13} /></a>{' '}
            {L('→ chọn project → “Link a billing account” (dùng chung một tài khoản thanh toán cho mọi project cũng được).', '→ select the project → “Link a billing account” (one billing account for all projects is fine).')}
          </li>
          <li>{L('Chép key (dạng AIza… hoặc dạng mới AQ.…) vào một file ghi chú, mỗi key một dòng. Lặp lại bước 2–4 cho project tiếp theo.', 'Copy the key (AIza… or the new AQ.… format) into a note, one per line. Repeat steps 2–4 for the next project.')}</li>
          <li>{L('Dán CẢ danh sách vào ô bên dưới một lần → OpenLiva tự tách từng key, thử từng key và bỏ key trùng.', 'Paste the WHOLE list below at once → OpenLiva splits, tests each key and skips duplicates.')}</li>
          <li>{L('Đặt tên từng key theo tên project (bấm vào tên trong bảng) để biết key nào thuộc project nào khi có lỗi.', 'Name each key after its project (click the name in the table) so you know which project fails.')}</li>
        </ol>
        <p className="muted small">
          {L(
            'Lưu ý: một tài khoản Google thường chỉ tạo được khoảng 10–25 project (xin thêm trong Google Cloud nếu cần). Dùng nhiều project để DỰ PHÒNG là hợp lý; tạo thật nhiều project chỉ để lách hạn mức có thể trái điều khoản của Google. Cần hạn mức lớn thì nâng tier thanh toán hoặc xin tăng hạn mức cho project.',
            'Note: one Google account can usually create about 10–25 projects (request more in Google Cloud if needed). Using several projects for REDUNDANCY is reasonable; creating many just to dodge quotas may break Google’s terms. For bigger quotas, move to a higher billing tier or request a quota increase.',
          )}
        </p>
      </div>
    </details>
  );
}

/** Chọn nhà cung cấp để quản lý key: mỗi nhà cung cấp một danh sách key, xoay vòng riêng. */
function ProviderKeys({ c }: { c: AdminController }) {
  useUiLang();
  const [provider, setProvider] = useState<ProviderId>(() => {
    const v = lsGet('ol.keys.provider');
    return v === 'soniox' || v === 'openai' ? v : 'google';
  });
  const counts = c.status?.providers?.keys;
  const pick = (p: ProviderId) => {
    setProvider(p);
    lsSet('ol.keys.provider', p);
  };
  return (
    <>
      <div className="span-2">
        <Segmented<ProviderId>
          value={provider}
          onChange={pick}
          ariaLabel={L('Nhà cung cấp', 'Provider')}
          options={(['google', 'soniox', 'openai'] as const).map((p) => ({ value: p, label: `${PROVIDERS[p].name}${counts ? ` (${counts[p] ?? 0})` : ''}` }))}
        />
      </div>
      <KeysPanel key={provider} c={c} provider={provider} />
    </>
  );
}

const lsGet = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* bỏ qua */
  }
};

function SonioxKeySteps() {
  useUiLang();
  return (
    <ol className="steps">
      <li>
        {L('Mở', 'Open')}{' '}
        <a href="https://console.soniox.com" target="_blank" rel="noreferrer">console.soniox.com <Icon name="external" size={13} /></a>{' '}
        {L('→ đăng nhập → API Keys → “Create API key”. Tài khoản mới thường có credit dùng thử.', '→ sign in → API Keys → “Create API key”. New accounts usually get trial credit.')}
      </li>
      <li>{L('Dán một key hoặc nhiều key (mỗi tài khoản/dự án một key, mỗi dòng một key) → Lưu. OpenLiva hỏi danh sách model để thử key (miễn phí).', 'Paste one or several keys (one per account/project, one per line) → Save. OpenLiva lists models to test each key (free).')}</li>
      <li>{L('Soniox chỉ trả CHỮ (không có giọng dịch): dùng cho Chỉ chữ và Thuật ngữ, làm dự phòng khi Google lỗi — chỉnh thứ tự ở Dịch → Phiên dịch → Nhà cung cấp.', 'Soniox returns TEXT only (no voice): used for Text only and Glossary mode, as a backup when Google fails — set the order in Translate → Session → Providers.')}</li>
    </ol>
  );
}

function OpenAIKeySteps() {
  useUiLang();
  return (
    <ol className="steps">
      <li>
        {L('Mở', 'Open')}{' '}
        <a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer">platform.openai.com/api-keys <Icon name="external" size={13} /></a>{' '}
        {L('→ “Create new secret key”. Nạp tiền (Billing) trước: OpenAI không có hạn mức miễn phí cho API.', '→ “Create new secret key”. Add credit (Billing) first: the OpenAI API has no free quota.')}
      </li>
      <li>{L('Dán một hoặc nhiều key (mỗi dòng một key) → Lưu. OpenLiva liệt kê model để thử key (miễn phí, không tốn token).', 'Paste one or several keys (one per line) → Save. OpenLiva lists models to test each key (free, no tokens).')}</li>
      <li>{L('Một key OpenAI dùng cho HAI việc: ① gpt-realtime-translate — dịch giọng nói → GIỌNG + CHỮ dịch ($0,034/phút mỗi ngôn ngữ), dự phòng cho VOICE và Chỉ chữ khi Google lỗi (không nhận bảng thuật ngữ); ② gpt-6-luna — bước DỊCH CHỮ của chế độ Thuật ngữ, có bảng dịch ép theo từng câu (chỉ chạy khi mọi ô Google miễn phí đã hết).', 'One OpenAI key serves TWO jobs: ① gpt-realtime-translate — speech → translated VOICE + TEXT ($0.034/min per language), backup for VOICE and Text only when Google fails (no glossary); ② gpt-6-luna — the TEXT step of Glossary mode, with the per-sentence forced glossary (only after every free Google slot is used).')}</li>
    </ol>
  );
}

function KeysPanel({ c, provider = 'google' }: { c: AdminController; provider?: ProviderId }) {
  useUiLang();
  const q = `provider=${provider}`;
  const pname = PROVIDERS[provider].name;
  const [rows, setRows] = useState<KeyRow[]>([]);
  const [codec, setCodec] = useState('');
  const [value, setValue] = useState('');
  const [prefix, setPrefix] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [bulk, setBulk] = useState<BulkRow[] | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult>>({});
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);

  const load = async () => {
    const j = await api<{ keys: KeyRow[]; codec: string }>(`/api/keys?${q}`);
    setRows(j.keys);
    setCodec(j.codec);
  };
  useEffect(() => {
    void load();
  }, []);

  const keys = extractApiKeys(value);
  const found = keys.length;

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy('add');
    setMsg(null);
    setBulk(null);
    try {
      if (found > 1) {
        const j = await api<{ keys: KeyRow[]; rows: BulkRow[] }>('/api/keys/bulk', { method: 'POST', body: JSON.stringify({ text: value, provider, ...(prefix.trim() ? { labelPrefix: prefix.trim() } : {}) }) });
        setRows(j.keys);
        setBulk(j.rows);
        const ok = j.rows.filter((r) => r.result === 'added' || r.result === 'added-untested').length;
        setMsg({ ok: ok > 0, text: L(`Đã thêm ${ok}/${j.rows.length} key.`, `Added ${ok}/${j.rows.length} keys.`) });
      } else {
        const j = await api<{ keys: KeyRow[]; test: TestResult | null }>('/api/keys', { method: 'POST', body: JSON.stringify({ value: keys[0] ?? value.trim(), provider, ...(prefix.trim() ? { label: prefix.trim() } : {}) }) });
        setRows(j.keys);
        setMsg({ ok: !j.test || j.test.ok || !!j.test.keyValid, text: j.test ? testText(j.test, provider) : L('Đã lưu key.', 'Key saved.') });
      }
      setValue('');
      void c.refreshStatus();
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
    setBusy(null);
  };
  const test = async (id: string) => {
    setBusy(id);
    try {
      const j = await api<{ test: TestResult }>(`/api/keys/${encodeURIComponent(id)}/test`, { method: 'POST' });
      setTests((t) => ({ ...t, [id]: j.test }));
      setMsg({ ok: j.test.ok, text: testText(j.test, provider) });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
    setBusy(null);
  };
  const testAll = async () => {
    setBusy('all');
    setMsg(null);
    try {
      const j = await api<{ results: Record<string, TestResult> }>(`/api/keys/test-all?${q}`, { method: 'POST' });
      setTests(j.results);
      const vals = Object.values(j.results);
      const ok = vals.filter((t) => t.ok).length;
      setMsg({ ok: ok === vals.length, text: L(`${ok}/${vals.length} key hoạt động.`, `${ok}/${vals.length} keys work.`) });
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
    setBusy(null);
  };
  const rename = async () => {
    if (!editing) return;
    try {
      const j = await api<{ keys: KeyRow[] }>(`/api/keys/${encodeURIComponent(editing.id)}`, { method: 'PATCH', body: JSON.stringify({ label: editing.label }) });
      setRows(j.keys);
      setEditing(null);
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    }
  };
  const remove = async (id: string) => {
    if (!confirm(L('Xóa key này khỏi OpenLiva?', 'Remove this key from OpenLiva?'))) return;
    const j = await api<{ keys: KeyRow[] }>(`/api/keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
    setRows(j.keys);
    void c.refreshStatus();
  };
  const first = async (id: string) => {
    const j = await api<{ keys: KeyRow[] }>(`/api/keys/${encodeURIComponent(id)}/first`, { method: 'POST' });
    setRows(j.keys);
  };

  return (
    <Panel
      title={L(`${pname} API key (${rows.length})`, `${pname} API keys (${rows.length})`)}
      icon="key"
      className="span-2"
      actions={rows.length > 1 ? <button type="button" className="ghost small" disabled={busy === 'all'} onClick={() => void testAll()}>{busy === 'all' ? L('Đang thử…', 'Testing…') : L('Thử tất cả', 'Test all')}</button> : undefined}
    >
      {provider === 'soniox' && <SonioxKeySteps />}
      {provider === 'openai' && <OpenAIKeySteps />}
      {provider === 'google' && <><ol className="steps">
        <li>
          {L('Mở', 'Open')}{' '}
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">aistudio.google.com/apikey <Icon name="external" size={13} /></a>{' '}
          {L('→ đăng nhập Google → “Create API key”.', '→ sign in with Google → “Create API key”.')}
        </li>
        <li>{L('Bật thanh toán (Billing) cho project đó nếu dùng cho hội nghị: free tier giới hạn và Google có thể dùng dữ liệu để cải thiện model.', 'Enable Billing on that project for real events: the free tier is limited and Google may use the data to improve models.')}</li>
        <li>{L('Dán một key, hoặc dán CẢ danh sách nhiều key (mỗi dòng một key) → Lưu. OpenLiva thử từng key ngay (không tốn phí).', 'Paste one key, or a WHOLE list (one per line) → Save. OpenLiva tests each key right away (free).')}</li>
      </ol>
      <MultiProjectGuide /></>}
      <form className="key-form key-form-multi" onSubmit={(e) => void add(e)}>
        <textarea
          rows={found > 1 ? Math.min(8, found + 1) : 2}
          autoComplete="off"
          spellCheck={false}
          placeholder={provider === 'google' ? L('AIza… hoặc AQ.…  (dán một hoặc nhiều key, mỗi dòng một key)', 'AIza… or AQ.…  (paste one or many keys, one per line)') : L(`Key ${pname} (dán một hoặc nhiều key, mỗi dòng một key)`, `${pname} key (paste one or many, one per line)`)}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={L('Dán API key', 'Paste API key')}
          className={value ? 'masked-text' : ''}
        />
        <div className="row-tight">
          <input
            type="text"
            maxLength={30}
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            placeholder={found > 1 ? L('Tên chung, vd: Project (→ Project 1, 2…)', 'Name prefix, e.g. Project (→ Project 1, 2…)') : L('Tên key (tùy chọn), vd: tên project', 'Key name (optional), e.g. project name')}
            aria-label={L('Tên key', 'Key name')}
          />
          <button type="submit" disabled={busy === 'add' || !value.trim()}>
            <Icon name="save" size={15} /> {busy === 'add' ? L('Đang thử…', 'Testing…') : found > 1 ? L(`Lưu và thử ${found} key`, `Save & test ${found} keys`) : L('Lưu và thử', 'Save & test')}
          </button>
        </div>
      </form>
      {msg && <p className={`key-msg ${msg.ok ? 'ok' : 'bad'}`} role="status">{msg.text}</p>}
      {bulk && (
        <ul className="bulk-result">
          {bulk.map((r, i) => (
            <li key={i} className={r.result === 'rejected' || r.result === 'full' ? 'bad' : r.result === 'duplicate' ? 'muted' : 'ok'}>
              <span className="mono">{r.masked}</span> — {bulkText(r)}
            </li>
          ))}
        </ul>
      )}
      {rows.length > 0 ? (
        <div className="key-table-wrap">
          <table className="key-table">
            <tbody>
              {rows.map((k, i) => {
                const t = tests[k.id];
                return (
                  <tr key={k.id}>
                    <td className="muted small">{i + 1}</td>
                    <td>
                      {editing?.id === k.id ? (
                        <form className="row-tight" onSubmit={(e) => { e.preventDefault(); void rename(); }}>
                          <input autoFocus value={editing.label} maxLength={40} onChange={(e) => setEditing({ id: k.id, label: e.target.value })} onBlur={() => void rename()} onKeyDown={(e) => e.key === 'Escape' && setEditing(null)} />
                        </form>
                      ) : k.source === 'app' ? (
                        <button type="button" className="link key-name" onClick={() => setEditing({ id: k.id, label: k.label })} title={L('Bấm để đặt tên (vd. tên project)', 'Click to rename (e.g. project name)')}>
                          <strong>{k.label}</strong>
                        </button>
                      ) : (
                        <strong>{k.label}</strong>
                      )}
                      {k.active && <span className="pill tiny">{L('đang dùng', 'in use')}</span>}
                      {k.source === 'env' && <span className="muted small"> (.env)</span>}
                    </td>
                    <td className="mono">{k.masked}</td>
                    <td className="small">
                      {t ? <span className={t.ok ? 'ok-text' : 'danger-text'} title={t.ok ? undefined : testText(t, provider)}>{t.ok ? `✓ ${t.ms} ms` : `✗ ${t.kind}`}</span> : k.failures ? <span className="muted">{L(`${k.failures} lỗi`, `${k.failures} errors`)}</span> : ''}
                    </td>
                    <td className="key-actions">
                      <button type="button" className="ghost" disabled={busy === k.id} onClick={() => void test(k.id)}>{busy === k.id ? '…' : L('Thử', 'Test')}</button>
                      {k.source === 'app' && i > 0 && <button type="button" className="ghost" onClick={() => void first(k.id)}>{L('Dùng trước', 'Use first')}</button>}
                      {k.source === 'app' && <button type="button" className="ghost danger-text" onClick={() => void remove(k.id)} aria-label={L('Xóa', 'Remove')}><Icon name="trash" size={15} /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">{L('Chưa có key nào.', 'No keys yet.')}</p>
      )}
      <p className="hint">
        {L(
          `Tối đa 100 key. Đang dùng key trên cùng; key lỗi/hết hạn mức thì tự chuyển sang key kế tiếp (nghỉ 30 s rồi mới thử lại key lỗi). Key lưu trên máy này (${codec}), chỉ gửi tới ${pname}.`,
          `Up to 100 keys. The top key is used; a failing/out-of-quota key switches to the next automatically (a failed key rests 30 s). Keys are stored on this computer (${codec}) and sent only to ${pname}.`,
        )}
      </p>
    </Panel>
  );
}

function FlowPanel({ c }: { c: AdminController }) {
  useUiLang();
  return (
    <Panel title={L('Quy trình nhanh', 'Quick flow')} icon="play">
      <p className="flow-rule"><Icon name="check" size={16} /> {L('Bắt đầu dịch = bắt đầu chia sẻ: mỗi lần bấm đều được chọn lại tab/màn hình.', 'Start translating = start sharing: you pick the tab/screen each time.')}</p>
      <p className="flow-rule"><Icon name="check" size={16} /> {L('Dừng dịch (nút Dừng, phím tắt, hết trần chi phí…) = dừng chia sẻ luôn. Bấm “Dừng chia sẻ” của trình duyệt = dừng dịch.', 'Stopping (button, hotkey, cost cap…) = sharing stops too. The browser’s “Stop sharing” = translation stops.')}</p>
      {c.status?.desktop?.available && (
        <Toggle label={L('Bắt đầu dịch thì tự hiện phụ đề nổi trên màn hình', 'Show desktop captions automatically when translation starts')} checked={c.flow.autoShowOverlay} onChange={(v) => void c.updateFlow({ autoShowOverlay: v })} />
      )}
      <p className="hint">
        {L(
          'Cài chế độ, ngôn ngữ, trần chi phí TRƯỚC. Lúc hội nghị chỉ cần một bước: bấm “Bắt đầu dịch” (hoặc phím tắt) → chọn tab → phụ đề chạy. Phím tắt toàn hệ thống không mở được hộp chọn tab: Admin sẽ hiện nút to “Chọn tab & dịch”, bấm một cái là xong.',
          'Set mode, languages and cost cap BEFOREHAND. At the event it is one step: press “Start translating” (or the hotkey) → pick the tab → captions run. A global hotkey cannot open the tab picker: Admin shows a big “Pick tab & translate” button, one click and done.',
        )}
      </p>
    </Panel>
  );
}

function HotkeysPanel({ c }: { c: AdminController }) {
  const ui = useUiLang();
  const [hk, setHk] = useState<HotkeyMap>(c.hotkeys);
  const [rec, setRec] = useState<HotkeyAction | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, boolean>>(c.status?.desktop?.hotkeys ?? {});
  const desktop = !!c.status?.desktop?.available;
  useEffect(() => {
    if (!rec) setHk(c.hotkeys);
  }, [JSON.stringify(c.hotkeys)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setResults(c.status?.desktop?.hotkeys ?? {});
  }, [JSON.stringify(c.status?.desktop?.hotkeys)]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (next: HotkeyMap) => {
    setErr(null);
    try {
      const j = await api<{ hotkeys: HotkeyMap; results: Record<string, boolean> }>('/api/hotkeys', { method: 'PUT', body: JSON.stringify(next) });
      setHk(j.hotkeys);
      setResults(j.results);
      await c.refreshStatus();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  // Đang chờ bấm tổ hợp phím mới.
  useEffect(() => {
    if (!rec) return;
    c.setHotkeyCapture(true);
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return setRec(null);
      if (e.key === 'Backspace' || e.key === 'Delete') {
        void save({ ...hk, [rec]: '' });
        return setRec(null);
      }
      const acc = acceleratorFromEvent(e);
      if (!acc) return; // còn đang giữ Ctrl/Alt hoặc thiếu Ctrl/Alt
      const clash = (Object.keys(hk) as HotkeyAction[]).find((a) => a !== rec && hk[a] && normalizeAccelerator(hk[a]) === acc);
      const next = { ...hk, [rec]: acc, ...(clash ? { [clash]: '' } : {}) };
      void save(next);
      setRec(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      c.setHotkeyCapture(false);
    };
  }, [rec]); // eslint-disable-line react-hooks/exhaustive-deps

  const reset = async () => {
    const j = await api<{ hotkeys: HotkeyMap; results: Record<string, boolean> }>('/api/hotkeys/reset', { method: 'POST' });
    setHk(j.hotkeys);
    setResults(j.results);
    await c.refreshStatus();
  };

  return (
    <Panel
      title={L('Phím tắt', 'Hotkeys')}
      icon="key"
      className="span-2"
      actions={<button type="button" className="ghost small" onClick={() => void reset()}><Icon name="reset" size={14} /> {L('Mặc định', 'Defaults')}</button>}
    >
      <p className="muted small">
        {desktop
          ? L('App desktop: phím tắt chạy ở MỌI NƠI — đang trình chiếu PowerPoint, đang xem YouTube… vẫn bấm được.', 'Desktop app: hotkeys work EVERYWHERE — while presenting PowerPoint, watching YouTube…')
          : L('Trong trình duyệt: phím tắt chỉ chạy khi tab Admin đang được chọn. Dùng app OpenLiva cho Windows để có phím tắt toàn hệ thống.', 'In the browser: hotkeys only work while the Admin tab is focused. Use the OpenLiva Windows app for system-wide hotkeys.')}
      </p>
      <table className="hotkey-table">
        <tbody>
          {HOTKEY_ACTIONS.map((a) => {
            const acc = hk[a.id];
            const failed = desktop && acc && results[a.id] === false;
            const desktopOnly = (a.id === 'toggleOverlay' || a.id === 'editOverlay' || a.id === 'openAdmin') && !desktop;
            return (
              <tr key={a.id} className={desktopOnly ? 'dim' : ''}>
                <td>{a[ui]}{desktopOnly && <span className="muted small"> ({L('app desktop', 'desktop app')})</span>}</td>
                <td>
                  <button type="button" className={`kbd-btn ${rec === a.id ? 'rec' : ''}`} onClick={() => setRec(rec === a.id ? null : a.id)} title={L('Bấm rồi nhấn tổ hợp phím mới (Esc: hủy, Backspace: bỏ phím)', 'Click, then press the new combo (Esc: cancel, Backspace: clear)')}>
                    {rec === a.id ? L('Nhấn tổ hợp phím…', 'Press keys…') : acc ? prettyAccelerator(acc).split(' + ').map((p, i) => <kbd key={i}>{p}</kbd>) : <span className="muted">{L('không dùng', 'none')}</span>}
                  </button>
                  {failed && <span className="danger-text small"> {L('app khác đang giữ phím này — chọn phím khác', 'another app holds this combo — pick another')}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {err && <p className="key-msg bad">{err}</p>}
      <p className="hint">
        {L(
          'Bắt đầu dịch bằng phím tắt: lần đầu trình duyệt bắt bạn chọn tab/màn hình bằng chuột (quy định bảo mật). Sau đó dừng/bắt đầu lại bằng phím tắt là chạy liền. Nguồn là micro/mixer thì phím tắt chạy ngay từ đầu.',
          'Starting by hotkey: the first time the browser makes you pick the tab/screen with the mouse (security rule). After that, stop/start by hotkey is instant. With a mic/mixer source the hotkey works from the start.',
        )}
      </p>
    </Panel>
  );
}

function DesktopOverlayPanel({ c }: { c: AdminController }) {
  useUiLang();
  const d = c.status?.desktop;
  const set = async (body: { visible?: boolean; displayId?: number; edit?: boolean }) => {
    await api('/api/desktop/overlay', { method: 'POST', body: JSON.stringify(body) }).catch((e: Error) => c.setError(e.message));
    await c.refreshStatus();
  };
  return (
    <Panel title={L('Phụ đề nổi trên màn hình máy tính', 'Captions floating over the desktop')} icon="layers">
      {d?.available ? (
        <>
          <Toggle label={L('Hiện phụ đề trên toàn màn hình (trên PowerPoint, mọi cửa sổ)', 'Show captions over the whole screen (over PowerPoint, every window)')} checked={!!d.overlayVisible} onChange={(v) => void set({ visible: v })} />
          {d.displays.length > 1 && (
            <label className="field">
              <span className="field-label">{L('Màn hình', 'Display')}</span>
              <select value={d.displayId ?? ''} onChange={(e) => void set({ displayId: Number(e.target.value) })}>
                {d.displays.map((x) => (
                  <option key={x.id} value={x.id}>{x.label}{x.primary ? ` (${L('chính', 'primary')})` : ''}</option>
                ))}
              </select>
            </label>
          )}
          <div className="row-tight">
            <button type="button" onClick={() => void set({ edit: !d.editing })}>
              <Icon name="layers" size={15} /> {d.editing ? L('Xong chỉnh (khóa lại)', 'Done (lock)') : L('Chỉnh nhanh ngay trên màn hình', 'Quick edit on screen')}
            </button>
            {c.hotkeys.editOverlay && <span className="muted small">{L('Phím tắt', 'Hotkey')}: {prettyAccelerator(c.hotkeys.editOverlay)}</span>}
          </div>
          <p className="hint">{L('Lớp phụ đề trong suốt, luôn nằm trên cùng, chuột bấm xuyên qua. Bấm “Chỉnh nhanh” (hoặc phím tắt): kéo hộp phụ đề tới chỗ muốn, kéo mép để đổi độ rộng, bảng nổi cho đổi cỡ chữ, mẫu, nền… Xong bấm Esc. Chọn màn hình máy chiếu khi trình chiếu PowerPoint.', 'Transparent, always on top, clicks pass through. Press “Quick edit” (or the hotkey): drag the caption box anywhere, drag edges to resize, a floating panel changes size, preset, background… Press Esc when done. Pick the projector display when presenting PowerPoint.')}</p>
        </>
      ) : (
        <p className="hint">
          {L(
            'Trình duyệt không vẽ được lên màn hình bên ngoài tab. Dùng app OpenLiva cho Windows (bản cài đặt) để có phụ đề nổi trên mọi cửa sổ, hoặc dùng đường dẫn Overlay trong OBS (Khán giả & đường dẫn → Đường dẫn OBS).',
            'A browser cannot draw outside its tab. Use the OpenLiva Windows app (installer) for captions floating over every window, or the Overlay link in OBS (Audience & links → OBS links).',
          )}
        </p>
      )}
    </Panel>
  );
}

function LicensePanel() {
  useUiLang();
  return (
    <Panel title={L('Giấy phép', 'License')} icon="check">
      <p>
        <strong>OpenLiva {APP_VERSION}</strong> — {L('phần mềm mã nguồn mở, giấy phép GNU AGPL-3.0 trở lên, không kèm bảo hành.', 'open-source software under GNU AGPL-3.0 or later, without warranty.')}
      </p>
      <p>
        {L('Ai cũng được dùng, sửa và chia sẻ. Nếu bạn sửa rồi phát hành hoặc cho người khác dùng qua mạng, bạn phải công khai mã nguồn đã sửa.', 'Anyone may use, modify and share it. If you distribute a modified version or let others use it over a network, you must publish its source.')}
      </p>
      <a href={REPO_URL} target="_blank" rel="noreferrer">{L('Xem mã nguồn', 'Source code')}</a>
    </Panel>
  );
}

const SETTINGS_SUBS = ['keys', 'flow', 'desktop', 'hotkeys', 'license'] as const;
type SettingsSub = (typeof SETTINGS_SUBS)[number];

export function SettingsTab({ c }: { c: AdminController }) {
  useUiLang();
  const [sub, setSub] = useSubTab<SettingsSub>('settings', SETTINGS_SUBS);
  const noKey = !!c.status && c.status.keys.length === 0;
  return (
    <>
      <SubTabs<SettingsSub>
        ariaLabel={L('Mục Cài đặt', 'Settings sections')}
        value={sub}
        onChange={setSub}
        tabs={[
          { id: 'keys', label: 'API key', icon: 'key', badge: noKey ? 'bad' : null },
          { id: 'flow', label: L('Bắt đầu & dừng', 'Start & stop'), icon: 'play' },
          { id: 'desktop', label: L('Phụ đề nổi', 'Desktop captions'), icon: 'layers' },
          { id: 'hotkeys', label: L('Phím tắt', 'Hotkeys'), icon: 'grid' },
          { id: 'license', label: L('Giấy phép', 'License'), icon: 'check' },
        ]}
      />
      <div className="cols">
        {sub === 'keys' && <ProviderKeys c={c} />}
        {sub === 'flow' && <FlowPanel c={c} />}
        {sub === 'desktop' && <DesktopOverlayPanel c={c} />}
        {sub === 'hotkeys' && <HotkeysPanel c={c} />}
        {sub === 'license' && <LicensePanel />}
      </div>
      {sub === 'keys' && <p className="muted small">{L('Khán giả dùng điện thoại & mã QR đã chuyển sang mục “Khán giả & đường dẫn”.', 'Audience phones & QR moved to “Audience & links”.')} <a href="#/audience/qr">{L('Mở', 'Open')}</a></p>}
    </>
  );
}
