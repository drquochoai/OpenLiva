// Chọn nhà cung cấp cho phiên dịch: hai chuỗi riêng theo loại đầu ra.
//  • PHỤ ĐỀ (Chỉ chữ, AI 1 chép lời + AI 2 dịch): giọng nói vào → chữ dịch ra. Mặc định Google → Soniox.
//  • GIỌNG (VOICE): giọng nói vào → giọng dịch ra. Hiện chỉ Google.
// Đầu chuỗi dùng trước; hỏng hẳn (mọi key lỗi/hết hạn mức) → tự chuyển nhà cung cấp kế tiếp, phiên không dừng.
// Đang chạy: operator bấm chuyển tay được (vd Google trễ bất thường).

import { useEffect, useState } from 'react';
import { CAPABILITIES, GOOGLE_VOICE_MODELS, PROVIDERS, glossarySupport, pipelineOf, type ChainItem, type ProviderId, type ProviderSettings } from '../../../../src/shared/providers.ts';
import { L, serverError, useUiLang } from '../../i18n.tsx';
import { FieldLabel, Panel, Toggle } from '../controls.tsx';
import { Icon } from '../icons.tsx';
import type { AdminController } from '../useAdminController.ts';

const GLOSSARY_TEXT = {
  full: ['Thuật ngữ: đầy đủ (lọc theo từng câu)', 'Glossary: full (filtered per sentence)'],
  session: ['Thuật ngữ: gửi khi mở phiên (~10 000 ký tự)', 'Glossary: sent at session start (~10,000 chars)'],
  none: ['Không nhận thuật ngữ', 'No glossary'],
} as const;

async function putProviders(p: ProviderSettings): Promise<void> {
  const r = await fetch('/api/providers', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p) });
  if (!r.ok) throw new Error(serverError((await r.json().catch(() => ({}))) as { error?: string }));
}

export function ProvidersPanel({ c }: { c: AdminController }) {
  useUiLang();
  const info = c.status?.providers;
  const [draft, setDraft] = useState<ProviderSettings | null>(null);
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (info && !busy) {
      setDraft(info.settings);
      setModel((m) => m || info.settings.soniox.model);
    }
  }, [JSON.stringify(info?.settings)]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!info || !draft) return null;
  const mode = c.running && c.sessionMode && c.sessionMode !== 'MOCK' ? c.sessionMode : c.translation.mode === 'MOCK' ? 'VOICE' : c.translation.mode;
  const pl = pipelineOf(mode) ?? 'voice';
  const voice = pl === 'voice';
  const chainKey = voice ? 'voiceChain' : 'subtitleChain';
  const chain = draft[chainKey];
  const active = info.active;

  const save = async (next: ProviderSettings) => {
    setDraft(next);
    setBusy('save');
    setErr(null);
    try {
      await putProviders(next);
      await c.refreshStatus();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(null);
  };
  const setChain = (items: ChainItem[]) => void save({ ...draft, [chainKey]: items });
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= chain.length) return;
    const items = [...chain];
    [items[i], items[j]] = [items[j]!, items[i]!];
    setChain(items);
  };
  const switchTo = async (p: ProviderId) => {
    setBusy(`switch-${p}`);
    setErr(null);
    try {
      const r = await fetch('/api/rooms/main/provider', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ provider: p }) });
      if (!r.ok) throw new Error(serverError((await r.json().catch(() => ({}))) as { error?: string; code?: string }));
      await c.refreshStatus();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(null);
  };

  const googleModel = draft.google?.voiceModel ?? GOOGLE_VOICE_MODELS[0]!.id;
  const googleOptions = GOOGLE_VOICE_MODELS.some((m) => m.id === googleModel) ? GOOGLE_VOICE_MODELS : [...GOOGLE_VOICE_MODELS, { id: googleModel, label: googleModel, note: ['tự đặt', 'custom'] as [string, string] }];
  const usable = (p: ProviderId) => CAPABILITIES[p][pl] && (info.keys[p] ?? 0) > 0;
  const order = chain.filter((x) => x.enabled && usable(x.id)).map((x) => x.id);

  return (
    <Panel
      title={voice ? L('Nhà cung cấp — giọng dịch', 'Providers — voice') : L('Nhà cung cấp — phụ đề', 'Providers — subtitles')}
      icon="layers"
      help={
        voice
          ? L('Kiểu Giọng dịch cần nhà cung cấp trả GIỌNG dịch: Google Live Translate, dự phòng OpenAI. Soniox chỉ trả chữ nên không có ở đây.', 'Voice mode needs a provider that returns translated VOICE: Google Live Translate, backed up by OpenAI. Soniox returns text only, so it is not listed.')
          : L('Giọng nói vào → chữ dịch ra. Dùng nhà cung cấp trên cùng; hỏng hẳn (mọi key lỗi, hết hạn mức/số dư) thì tự chuyển xuống dưới, phiên không dừng.', 'Speech in → translated text out. The top provider is used; if it fails completely (all keys rejected, quota/balance out) the next one takes over without stopping the session.')
      }
    >
      <p className="set-note">{L('Số 1 được dùng trước. Dùng ↑ ↓ để đổi thứ tự, ô vuông bên phải để bật/tắt.', 'Number 1 goes first. Use ↑ ↓ to reorder and the box on the right to turn one on/off.')}</p>
      <ol className="provider-chain">
        {chain.map((item, i) => {
          const p = item.id;
          const can = CAPABILITIES[p][pl];
          const keys = info.keys[p] ?? 0;
          const g = glossarySupport(p, pl);
          const pos = order.indexOf(p);
          return (
            <li key={p} className={`provider-row ${active === p ? 'active' : ''} ${!can || !item.enabled ? 'off' : ''}`}>
              <span className="provider-rank">{pos >= 0 ? pos + 1 : '–'}</span>
              <div className="provider-main">
                <strong>{PROVIDERS[p].name}</strong>
                {active === p && <span className="pill tiny">{L('đang dùng', 'in use')}</span>}
                <div className="muted small">
                  {!can ? (
                    L('Không làm được chế độ này', 'Cannot do this mode')
                  ) : (
                    <>
                      {keys > 0 ? L(`${keys} key`, `${keys} key${keys > 1 ? 's' : ''}`) : <a href="#/settings/keys" className="danger-text">{L('chưa có key', 'no key yet')}</a>}
                      {' · '}
                      <span className={g === 'none' ? 'danger-text' : g === 'full' ? 'ok-text' : ''}>{L(GLOSSARY_TEXT[g][0], GLOSSARY_TEXT[g][1])}</span>
                      {p === 'soniox' && <> · <code>{draft.soniox.model}</code></>}
                      {p === 'google' && <> · <code>{googleModel}</code></>}
                    </>
                  )}
                </div>
              </div>
              <div className="provider-actions">
                {c.running && can && keys > 0 && active && active !== p && (
                  <button type="button" className="ghost small" disabled={!!busy} onClick={() => void switchTo(p)} title={L('Chuyển ngay sang nhà cung cấp này (phụ đề có thể ngắt 1–3 s)', 'Switch to this provider now (captions may pause 1–3 s)')}>
                    {busy === `switch-${p}` ? '…' : L('Chuyển sang', 'Switch')}
                  </button>
                )}
                <button type="button" className="ghost" disabled={i === 0 || !!busy} onClick={() => move(i, -1)} aria-label={L('Lên', 'Up')} title={L('Ưu tiên hơn', 'Higher priority')}>↑</button>
                <button type="button" className="ghost" disabled={i === chain.length - 1 || !!busy} onClick={() => move(i, 1)} aria-label={L('Xuống', 'Down')} title={L('Ưu tiên thấp hơn', 'Lower priority')}>↓</button>
                <label className="provider-enable" title={L('Bật/tắt nhà cung cấp này', 'Enable/disable this provider')}>
                  <input type="checkbox" checked={item.enabled} disabled={!can || !!busy} onChange={(e) => setChain(chain.map((x) => (x.id === p ? { ...x, enabled: e.target.checked } : x)))} />
                </label>
              </div>
            </li>
          );
        })}
      </ol>
      {order.length === 0 && <p className="hint danger-text">{L('Chưa có nhà cung cấp nào dùng được cho chế độ này: bật một dòng và thêm key ở Cài đặt → API key.', 'No usable provider for this mode: enable one row and add a key in Settings → API key.')}</p>}
      <Toggle
        label={L('Tự chuyển dự phòng khi hỏng', 'Auto-switch to backup on failure')}
        help={L('Nhà cung cấp đang dùng hỏng hẳn (mọi key lỗi, hết tiền, hết hạn mức) → tự chuyển sang dòng kế tiếp, phụ đề có thể ngắt 1–3 giây. Nên bật.', 'If the current provider fails completely (all keys rejected, out of balance or quota) the next row takes over; captions may pause 1–3 s. Keep it on.')}
        checked={draft.autoFailover}
        onChange={(v) => void save({ ...draft, autoFailover: v })}
      />
      {(voice || mode === 'CAPTION') && (
        <div className="field">
          <FieldLabel
            help={L(
              'Model Google dùng cho Giọng dịch và Chỉ chữ (dịch thẳng). Gemini 4 bắt đầu nói nhanh hơn (Google đo ~1,8 s so với ~3,2 s), cùng cách cấu hình nên đổi qua lại thoải mái. Đổi khi đang dịch: áp dụng từ lần bấm Bắt đầu kế tiếp.',
              'Google model for Voice and Text only (direct translation). Gemini 4 starts speaking sooner (Google measured ~1.8 s vs ~3.2 s); same setup, so switch back and forth freely. Changing it mid-session takes effect at the next Start.',
            )}
          >
            {L('Model Google Live Translate', 'Google Live Translate model')}
          </FieldLabel>
          <select value={googleModel} aria-label={L('Model Google Live Translate', 'Google Live Translate model')} disabled={!!busy} onChange={(e) => void save({ ...draft, google: { voiceModel: e.target.value } })}>
            {googleOptions.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} — {L(m.note[0], m.note[1])}
              </option>
            ))}
          </select>
          {c.running && active === 'google' && <span className="muted small">{L('Đang dịch: model mới áp dụng từ lần Bắt đầu kế tiếp.', 'Running: the new model applies from the next Start.')}</span>}
        </div>
      )}
      {!voice && (
        <div className="field">
          <FieldLabel
            help={
              mode === 'CAPTION'
                ? L(
                    'Chỉ chữ + Soniox: dịch thẳng giọng nói (mỗi ngôn ngữ đích một stream, ~$0,18/giờ mỗi stream, tính cả lúc im lặng). Bảng thuật ngữ gửi một lần khi mở phiên, tối đa ~10 000 ký tự — bảng lớn hơn bị cắt; cần áp đủ thì dùng kiểu “AI 1 chép lời + Sau đó AI 2 dịch”.',
                    'Text only + Soniox: direct speech translation (one stream per target language, ~$0.18/hour each, billed while silent too). The glossary is sent once at session start, up to ~10,000 characters — larger tables are cut; use “AI 1 transcribes, then AI 2 translates” to apply all of it.',
                  )
                : L(
                    'AI 1 = Soniox chỉ chép lời (~$0,12/giờ) có gợi ý nhận dạng từ bảng thuật ngữ; AI 2 = model chữ (Google miễn phí xoay vòng, hết thì OpenAI nếu có key) dịch từng câu và ép đủ bảng thuật ngữ.',
                    'AI 1 = Soniox only transcribes (~$0.12/hour) with recognition hints from the glossary; AI 2 = the text models (free Google slots first, then OpenAI if a key is set) translate each sentence with the full glossary.',
                  )
            }
          >
            {L('Model Soniox (real-time)', 'Soniox model (real-time)')}
          </FieldLabel>
          <div className="row-tight">
            <input type="text" value={model} maxLength={60} spellCheck={false} onChange={(e) => setModel(e.target.value.trim())} aria-label={L('Model Soniox', 'Soniox model')} />
            <button type="button" className="ghost" disabled={!model || model === draft.soniox.model || !!busy} onClick={() => void save({ ...draft, soniox: { model } })}>
              <Icon name="save" size={15} /> {L('Lưu', 'Save')}
            </button>
          </div>
        </div>
      )}
      {err && <p className="key-msg bad" role="alert">{err}</p>}
    </Panel>
  );
}
