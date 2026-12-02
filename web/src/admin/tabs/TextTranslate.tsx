// Chế độ Tiết kiệm (chỉ chữ): ① danh sách model dịch chữ + bảng hạn mức miễn phí còn lại theo từng key × model;
// ② thuật ngữ — hai bảng riêng cho model chép lời và model dịch, nhập từ CSV / XLSX / TXT.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EMPTY_GLOSSARY,
  MAX_TERMS_PER_REQUEST,
  asrVocabulary,
  glossaryToCsv,
  importText,
  rowsToGlossary,
  termsToText,
  textToTerms,
  dedupeTerms,
  type Glossary,
  type ImportResult,
} from '../../../../src/shared/glossary.ts';
import { DEFAULT_TEXT_ROUTING, openaiDefaultTextModel, textProviderOf, type SlotState, type TextProvider, type TextQuotaStatus, type TextRouting } from '../../../../src/shared/textModels.ts';
import { L, fmtNum } from '../../i18n.tsx';
import { readXlsx } from '../../lib/xlsx.ts';
import { Panel, Segmented, Toggle } from '../controls.tsx';
import { Icon } from '../icons.tsx';
import type { AdminController } from '../useAdminController.ts';

// ---------------- Model dịch chữ & hạn mức ----------------

const PROVIDER_NAME: Record<TextProvider, string> = { google: 'Google', openai: 'OpenAI' };

const STATE_TEXT: Record<SlotState, [string, string]> = {
  ok: ['còn lượt', 'available'],
  busy: ['đủ lượt/phút', 'per-minute full'],
  cooling: ['tạm nghỉ', 'cooling down'],
  exhausted: ['hết hôm nay', 'used up today'],
  off: ['tắt', 'off'],
};

export function TextModelsPanel({ c }: { c: AdminController }) {
  const [routing, setRouting] = useState<TextRouting | null>(null);
  const [saved, setSaved] = useState('');
  const [quota, setQuota] = useState<TextQuotaStatus | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/text-quota');
      if (!r.ok) return;
      const j = (await r.json()) as { routing: TextRouting; quota: TextQuotaStatus };
      setQuota(j.quota);
      setRouting((cur) => cur ?? j.routing);
      setSaved((cur) => cur || JSON.stringify(j.routing));
    } catch {
      /* server tạm mất kết nối */
    }
  }, []);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(t);
  }, [load]);

  if (!routing) return <Panel title={L('AI 2 — model dịch chữ', 'AI 2 — text translation models')} icon="zap"><p className="muted">{L('Đang tải…', 'Loading…')}</p></Panel>;
  const dirty = JSON.stringify(routing) !== saved;
  const patchModel = (i: number, p: Partial<TextRouting['models'][number]>) => setRouting({ ...routing, models: routing.models.map((m, j) => (j === i ? { ...m, ...p } : m)) });
  const move = (i: number, d: -1 | 1) => {
    const ms = [...routing.models];
    const j = i + d;
    if (j < 0 || j >= ms.length) return;
    [ms[i], ms[j]] = [ms[j]!, ms[i]!];
    setRouting({ ...routing, models: ms });
  };
  const save = async () => {
    const r = await fetch('/api/text-routing', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(routing) });
    const j = (await r.json()) as { routing?: TextRouting; quota?: TextQuotaStatus; error?: string };
    if (!r.ok || !j.routing) return c.setError(j.error ?? L('Không lưu được.', 'Could not save.'));
    setSaved(JSON.stringify(j.routing));
    if (j.quota) setQuota(j.quota);
    c.notify(L('Đã lưu danh sách model dịch chữ', 'Text models saved'));
  };

  return (
    <Panel
      title={L('AI 2 — model dịch chữ (tận dụng hạn mức miễn phí)', 'AI 2 — text models (use every free quota)')}
      icon="zap"
      className="text-models"
      actions={
        <>
          <button type="button" className="ghost" onClick={() => setRouting(structuredClone(DEFAULT_TEXT_ROUTING))}>{L('Mặc định', 'Defaults')}</button>
          <button type="button" disabled={!dirty} onClick={() => void save()}>{L('Lưu', 'Save')}</button>
        </>
      }
    >
      <p className="muted small">
        {L(
          'Mỗi câu chọn một ô (API key × model) còn lượt. Google tính hạn mức miễn phí riêng cho TỪNG model của TỪNG project, nên key hết lượt model này vẫn dùng tiếp model khác; key hết lượt chép lời (Live) vẫn dịch chữ bình thường. Hết mọi ô → báo lỗi, không bịa phụ đề. Hạn mức đặt lại lúc nửa đêm giờ Thái Bình Dương (≈ 14–15 giờ Việt Nam).',
          'Each sentence uses a (API key × model) slot with quota left. Google counts free quota per model per project, so a key that ran out on one model keeps using the others, and a key out of Live (transcription) quota still translates text. All slots empty → an error, never invented captions. Quotas reset at midnight Pacific time.',
        )}
      </p>
      <Segmented<TextRouting['order']>
        value={routing.order}
        onChange={(order) => setRouting({ ...routing, order })}
        options={[
          { value: 'key-first', label: L('Hết key 1 mới sang key 2', 'Finish key 1, then key 2') },
          { value: 'model-first', label: L('Hết model 1 (mọi key) mới sang model 2', 'Finish model 1 on all keys first') },
        ]}
      />
      <p className="muted small">
        {routing.order === 'key-first'
          ? L('Dùng lần lượt mọi model của key 1 (theo thứ tự bên dưới), hết mới sang key 2.', 'Uses every model of key 1 (in the order below), then key 2.')
          : L('Giữ một model lâu nhất có thể (chất lượng dịch đồng đều hơn), hết mọi key mới đổi model.', 'Stays on one model as long as possible (more consistent quality).')}
      </p>
      <table className="tm-table">
        <thead>
          <tr>
            <th>{L('Thứ tự', 'Order')}</th>
            <th>{L('Nhà cung cấp', 'Provider')}</th>
            <th>{L('Model', 'Model')}</th>
            <th className="num">{L('Lượt/ngày', 'Req/day')}</th>
            <th className="num">{L('Lượt/phút', 'Req/min')}</th>
            <th className="num">{L('Token/phút', 'Tokens/min')}</th>
            <th>{L('Dùng', 'Use')}</th>
          </tr>
        </thead>
        <tbody>
          {routing.models.map((m, i) => (
            <tr key={i}>
              <td className="tm-order">
                <button type="button" className="ghost small" disabled={i === 0} onClick={() => move(i, -1)} aria-label={L('Lên', 'Up')}>▲</button>
                <button type="button" className="ghost small" disabled={i === routing.models.length - 1} onClick={() => move(i, 1)} aria-label={L('Xuống', 'Down')}>▼</button>
              </td>
              <td>
                <select value={textProviderOf(m)} onChange={(e) => patchModel(i, { provider: e.target.value as TextProvider })} aria-label={L('Nhà cung cấp', 'Provider')}>
                  <option value="google">Google</option>
                  <option value="openai">OpenAI</option>
                </select>
              </td>
              <td><input value={m.id} onChange={(e) => patchModel(i, { id: e.target.value.trim() })} spellCheck={false} /></td>
              <td className="num"><input type="number" min={1} value={m.rpd} onChange={(e) => patchModel(i, { rpd: Math.max(1, Number(e.target.value) | 0) })} /></td>
              <td className="num"><input type="number" min={1} value={m.rpm} onChange={(e) => patchModel(i, { rpm: Math.max(1, Number(e.target.value) | 0) })} /></td>
              <td className="num"><input type="number" min={1000} step={1000} value={m.tpm} onChange={(e) => patchModel(i, { tpm: Math.max(1000, Number(e.target.value) | 0) })} /></td>
              <td>
                <input type="checkbox" checked={m.enabled} onChange={(e) => patchModel(i, { enabled: e.target.checked })} aria-label={L('Dùng model này', 'Use this model')} />
                {routing.models.length > 1 && (
                  <button type="button" className="ghost small" onClick={() => setRouting({ ...routing, models: routing.models.filter((_, j) => j !== i) })} aria-label={L('Xóa', 'Remove')}>✕</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {routing.models.length < 12 && (
        <div className="row-tight">
          <button type="button" className="ghost small" onClick={() => setRouting({ ...routing, models: [...routing.models, { id: '', provider: 'google', rpd: 500, rpm: 15, tpm: 250_000, enabled: true }] })}>
            + {L('Thêm model Google', 'Add Google model')}
          </button>
          <button type="button" className="ghost small" onClick={() => setRouting({ ...routing, models: [...routing.models, openaiDefaultTextModel()] })}>
            + {L('Thêm model OpenAI', 'Add OpenAI model')}
          </button>
        </div>
      )}
      <p className="muted small">{L('OpenAI: trả phí (không có hạn mức miễn phí), cần key OpenAI ở Cài đặt → API key. Để SAU các model Google thì chỉ dùng khi mọi ô miễn phí đã hết hoặc đang nghỉ. Câu lệnh và bảng dịch ép (lọc theo câu) giống hệt Google. gpt-6-luna: ~$0,10 / 1M token vào, $0,50 / 1M token ra (~$0,005 mỗi giờ nói).', 'OpenAI: paid (no free quota), needs an OpenAI key in Settings → API keys. Placed AFTER the Google models it is only used when every free slot is used up or cooling down. Same prompt and per-sentence forced glossary as Google. gpt-6-luna: ~$0.10 / 1M input tokens, $0.50 / 1M output.')}</p>
      <p className="muted small">{L('Lượt/ngày, lượt/phút, token/phút: điền theo trang hạn mức AI Studio (cột RPD, RPM, TPM). flash-lite miễn phí: 500/ngày · 15/phút · 250K token/phút cho MỖI model trong MỖI project. Dự trù số key: tab Hướng dẫn → Dự trù API. Hai key cùng một project DÙNG CHUNG hạn mức — muốn cộng dồn, mỗi key nên thuộc một project riêng.', 'Req/day, req/min, tokens/min: copy RPD, RPM and TPM from your AI Studio rate-limit page. Free flash-lite: 500/day · 15/min · 250K tokens/min for EACH model in EACH project. Key planning: Guide → API planner. Two keys in the same project SHARE quota — use one project per key to add them up.')}</p>

      {quota && (
        <div className="tm-quota">
          <div className="row-tight">
            <b>{L(`Hạn mức hôm nay (${quota.day}, giờ Google)`, `Today’s quota (${quota.day}, Google time)`)}</b>
            <span className="muted small">
              {L(`còn ~${fmtNum(quota.totalLeft)} câu`, `~${fmtNum(quota.totalLeft)} sentences left`)}
              {quota.next ? ` · ${L('câu kế tiếp', 'next')}: ${quota.next.model} · ${quota.next.key}` : ` · ${L('KHÔNG còn ô nào!', 'NO slot left!')}`}
            </span>
          </div>
          {quota.keys.length === 0 ? (
            <p className="muted small">{L('Chưa có API key.', 'No API key yet.')}</p>
          ) : (
            (['google', 'openai'] as const).map((p) => {
              const ks = quota.keys.filter((k) => (k.provider ?? 'google') === p);
              if (!ks.length || !ks[0]!.slots.length) return null;
              return (
            <table key={p} className="tm-table tm-matrix">
              <thead>
                <tr>
                  <th>{PROVIDER_NAME[p]}</th>
                  {ks[0]!.slots.map((s) => <th key={s.model}>{s.model}</th>)}
                </tr>
              </thead>
              <tbody>
                {ks.map((k) => (
                  <tr key={k.label}>
                    <td><code>{k.label}</code></td>
                    {k.slots.map((s) => (
                      <td key={s.model} className={`tm-cell ${s.state}`} title={s.lastError ?? ''}>
                        <div className="tm-bar"><span style={{ width: `${Math.min(100, (s.used / s.rpd) * 100)}%` }} /></div>
                        <span className="mono small">{fmtNum(s.used)}/{fmtNum(s.rpd)}</span> <span className="small">{L(...STATE_TEXT[s.state])}</span>
                        {s.minuteUsed > 0 && <div className="muted small mono">{s.minuteUsed}/{s.rpm} {L('lượt', 'req')} · {fmtNum(s.minuteTokens)}/{fmtNum(s.tpm)} tok {L('phút này', 'this min')}</div>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
              );
            })
          )}
          <p className="muted small">{L('Đếm tại máy này (lưu theo ngày) và tự sửa theo thông báo hết lượt của Google. Dùng cùng key ở nơi khác thì số thật có thể cao hơn.', 'Counted on this computer (saved per day) and corrected by Google’s quota errors. Using the same keys elsewhere makes the real numbers higher.')}</p>
        </div>
      )}
    </Panel>
  );
}

// ---------------- Thuật ngữ ----------------

export function GlossaryPanel({ c, onDirty }: { c: AdminController; onDirty?: (dirty: boolean) => void }) {
  const [g, setG] = useState<Glossary>(EMPTY_GLOSSARY);
  const [asrText, setAsrText] = useState('');
  const [termText, setTermText] = useState('');
  const [saved, setSaved] = useState('');
  const [pending, setPending] = useState<(ImportResult & { file: string }) | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const applyLoaded = (x: Glossary) => {
    setG(x);
    setAsrText(x.asr.join('\n'));
    setTermText(termsToText(x.terms));
  };
  useEffect(() => {
    void fetch('/api/glossary')
      .then((r) => (r.ok ? (r.json() as Promise<Glossary>) : EMPTY_GLOSSARY))
      .then((x) => {
        applyLoaded(x);
        setSaved(snapshot(x.asr.join('\n'), termsToText(x.terms), x.asrFromTerms));
      })
      .catch(() => undefined);
  }, []);

  const parsedTerms = textToTerms(termText);
  const current: Glossary = { asr: asrText.split('\n').map((s) => s.trim()).filter(Boolean), terms: parsedTerms.terms, asrFromTerms: g.asrFromTerms };
  const dirty = snapshot(asrText, termText, g.asrFromTerms) !== saved;
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);
  const hints = asrVocabulary(current).length;

  const save = async () => {
    const r = await fetch('/api/glossary', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(current) });
    const j = (await r.json()) as { ok?: boolean; asr?: number; terms?: number; error?: string };
    if (!r.ok) return c.setError(j.error ?? L('Không lưu được thuật ngữ.', 'Could not save the glossary.'));
    applyLoaded(current);
    setSaved(snapshot(current.asr.join('\n'), termsToText(current.terms), current.asrFromTerms));
    c.setError(null);
    c.notify(L(`Đã lưu: ${j.terms} mục dịch, ${j.asr} gợi ý nhận dạng`, `Saved: ${j.terms} terms, ${j.asr} recognition hints`));
  };

  const onFile = async (f: File) => {
    try {
      const r = /\.xlsx$/i.test(f.name) ? rowsToGlossary(await readXlsx(f)) : importText(await f.text(), f.name);
      if (!r.terms.length && !r.asr.length) return c.setError(L('File không có dòng thuật ngữ nào đọc được.', 'No readable glossary rows in the file.'));
      setPending({ ...r, file: f.name });
    } catch (err) {
      c.setError(`${L('Không đọc được file', 'Cannot read the file')}: ${(err as Error).message}`);
    }
  };
  const merge = (replace: boolean) => {
    if (!pending) return;
    const terms = dedupeTerms([...(replace ? [] : current.terms), ...pending.terms]);
    const asr = [...new Set([...(replace ? [] : current.asr), ...pending.asr])];
    setTermText(termsToText(terms));
    setAsrText(asr.join('\n'));
    setPending(null);
  };
  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob([glossaryToCsv(current)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'openliva-thuat-ngu.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Panel
      title={L('Thuật ngữ chuyên ngành', 'Domain glossary')}
      icon="key"
      className="glossary-panel"
      actions={
        <>
          <button type="button" className="ghost" onClick={() => fileRef.current?.click()}><Icon name="download" size={15} /> {L('Nhập CSV / XLSX / TXT', 'Import CSV / XLSX / TXT')}</button>
          <button type="button" className="ghost" onClick={exportCsv}>{L('Xuất CSV', 'Export CSV')}</button>
          <button type="button" disabled={!dirty || parsedTerms.bad.length > 0} onClick={() => void save()}>{L('Lưu', 'Save')}</button>
        </>
      }
    >
      <input
        ref={fileRef}
        type="file"
        accept=".csv,.tsv,.txt,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void onFile(f);
        }}
      />
      {pending && (
        <div className="gl-import" role="dialog">
          <b>{L(`Đọc được từ “${pending.file}”:`, `Read from “${pending.file}”:`)}</b>
          <span>
            {L(`${pending.terms.length} mục dịch ép (②), ${pending.asr.length} gợi ý nhận dạng (①)`, `${pending.terms.length} translation terms (②), ${pending.asr.length} recognition hints (①)`)}
            {pending.skipped ? L(`, bỏ ${pending.skipped} dòng trống`, `, ${pending.skipped} empty rows skipped`) : ''}
          </span>
          {pending.terms.slice(0, 3).map((t, i) => <code key={i}>{t.src} =&gt; {t.tgt}{t.lang ? ` @${t.lang}` : ''}</code>)}
          <div className="row-tight">
            <button type="button" onClick={() => merge(false)}>{L('Gộp vào bảng hiện có', 'Merge')}</button>
            <button type="button" className="ghost" onClick={() => merge(true)}>{L('Thay toàn bộ', 'Replace all')}</button>
            <button type="button" className="ghost" onClick={() => setPending(null)}>{L('Hủy', 'Cancel')}</button>
          </div>
          <p className="muted small">{L('Nhớ bấm Lưu sau khi xem lại.', 'Remember to press Save after reviewing.')}</p>
        </div>
      )}

      <details className="gl-help">
        <summary>{L('Định dạng file nhập', 'Import file format')}</summary>
        <p className="small">
          {L(
            'CSV/XLSX: cột source (nguồn), target (dịch), lang (tùy chọn: vi, en, ja… — trống = mọi ngôn ngữ đích), type (tùy chọn: asr = chỉ gợi ý nhận dạng). Không có dòng tiêu đề thì cột 1 = nguồn, cột 2 = dịch, cột 3 = ngôn ngữ; dòng chỉ có cột 1 là gợi ý nhận dạng. Dấu phân cách , ; hoặc Tab đều được. TXT: mỗi dòng “nguồn => dịch” (thêm “ @ja” để chỉ áp dụng tiếng Nhật); dòng không có “=>” là gợi ý nhận dạng.',
            'CSV/XLSX: columns source, target, lang (optional: vi, en, ja… — empty = every target), type (optional: asr = recognition hint only). Without a header row: column 1 = source, 2 = target, 3 = language; rows with only column 1 are recognition hints. Comma, semicolon or Tab. TXT: one “source => target” per line (append “ @ja” for Japanese only); lines without “=>” are recognition hints.',
          )}
        </p>
      </details>

      <div className="gl-grid">
        <section className="gl-card">
          <h3>① {L('Gợi ý nhận dạng', 'Recognition hints')} <code>{c.status?.models.asr ?? 'transcribe-live'}</code></h3>
          <dl className="gl-facts">
            <dt>{L('Dùng ở đâu', 'Where')}</dt>
            <dd>{L('Model CHÉP LỜI. Gửi một lần khi mở phiên (customVocabulary).', 'The TRANSCRIPTION model. Sent once when the session opens (customVocabulary).')}</dd>
            <dt>{L('Tác dụng', 'Effect')}</dt>
            <dd>{L('Model nghe ưu tiên các cụm này → chép đúng chính tả tên thuốc, tên riêng, viết tắt (“EuroSCORE II”, không phải “euro score two”). Chép đúng thì dịch mới đúng.', 'The model listens for these → spells drug names, proper nouns and acronyms correctly. Correct transcript → correct translation.')}</dd>
            <dt>{L('Hiệu lực', 'When')}</dt>
            <dd>{L('Từ lần Bắt đầu dịch kế tiếp.', 'From the next Start.')}</dd>
          </dl>
          <textarea className="glossary" value={asrText} onChange={(e) => setAsrText(e.target.value)} spellCheck={false} placeholder={'EuroSCORE II\nNYHA\nTAVI\nNguyễn Văn A'} />
          <Toggle label={L('Tự thêm vế nguồn của bảng ② vào đây', 'Also add the source side of table ②')} checked={g.asrFromTerms} onChange={(asrFromTerms) => setG({ ...g, asrFromTerms })} />
          <p className="muted small">{L(`Sẽ gửi ${hints} cụm cho model chép lời (tối đa 1 000).`, `${hints} phrases will be sent to the transcription model (max 1,000).`)}</p>
        </section>

        <section className="gl-card">
          <h3>② {L('Bảng dịch ép', 'Forced translations')} <code>{c.status?.models.text ?? 'text model'}</code></h3>
          <dl className="gl-facts">
            <dt>{L('Dùng ở đâu', 'Where')}</dt>
            <dd>{L('Model DỊCH CHỮ (mọi model trong danh sách xoay vòng). Chèn vào câu lệnh của TỪNG câu, nhưng chỉ những mục có vế nguồn xuất hiện trong câu đó.', 'The TEXT TRANSLATION model (every model in the rotation). Added to EACH sentence’s instruction — only entries whose source appears in that sentence.')}</dd>
            <dt>{L('Tác dụng', 'Effect')}</dt>
            <dd>{L(`Ép dịch đúng thuật ngữ, thống nhất suốt hội nghị. Bảng 10 000 mục vẫn chỉ tốn vài chục token mỗi câu (tối đa ${MAX_TERMS_PER_REQUEST} mục/câu, cụm dài ưu tiên) → không ăn hạn mức.`, `Forces consistent terminology all event long. Even 10,000 entries cost only a few dozen tokens per sentence (max ${MAX_TERMS_PER_REQUEST}/sentence, longest first) → quota-friendly.`)}</dd>
            <dt>{L('Hiệu lực', 'When')}</dt>
            <dd>{L('Ngay từ câu kế tiếp sau khi Lưu.', 'From the next sentence after saving.')}</dd>
          </dl>
          <textarea
            className="glossary"
            value={termText}
            onChange={(e) => setTermText(e.target.value)}
            spellCheck={false}
            placeholder={'mitral valve repair => sửa van hai lá\natrial fibrillation => rung nhĩ\natrial fibrillation => 心房細動 @ja'}
          />
          <p className={`small ${parsedTerms.bad.length ? 'cost-warn' : 'muted'}`}>
            {fmtNum(parsedTerms.terms.length)} {L('mục', 'entries')}
            {parsedTerms.bad.length > 0 && ` · ${L('dòng thiếu “=>”', 'lines missing “=>”')}: ${parsedTerms.bad.slice(0, 2).join(' | ')}`}
          </p>
        </section>
      </div>

      <div className="scope-row no">
        <span className="scope-badge">✕ VOICE</span>
        <span>
          {L(
            'Không áp dụng: Gemini Live Translate hiện không nhận thuật ngữ hay câu lệnh tùy chỉnh. Hội thảo nhiều thuật ngữ khó (y khoa, pháp lý) nên dùng chế độ Tiết kiệm — phụ đề vẫn hiện trên Overlay, trang khán giả (tab Đọc), OBS như bình thường.',
            'Not applied: Gemini Live Translate accepts no glossary or custom instructions. Jargon-heavy events should use Economy mode — captions still go to the Overlay, the audience page (Read tab) and OBS as usual.',
          )}
        </span>
      </div>
      <p className="muted small">{dirty ? L('Có thay đổi chưa lưu.', 'Unsaved changes.') : L('Đã lưu.', 'Saved.')}</p>
    </Panel>
  );
}

const snapshot = (asr: string, terms: string, auto: boolean) => JSON.stringify([asr.trim(), terms.trim(), auto]);
