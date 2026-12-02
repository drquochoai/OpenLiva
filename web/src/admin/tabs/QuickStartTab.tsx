import { useEffect, useRef, type ReactNode } from 'react';
import type { Mode, OverlayStyle } from '../../../../src/shared/events.ts';
import { FEATURED_PRESETS, PRESETS, PRESET_META } from '../../../../src/shared/presets.ts';
import { estimateUsdPerHour, formatUsd } from '../../../../src/shared/pricing.ts';
import { CAPABILITIES, PROVIDERS, glossarySupport, pipelineOf, type ProviderId } from '../../../../src/shared/providers.ts';
import { CaptionBlock, CaptionStage } from '../../components/CaptionView.tsx';
import { canCaptureTab } from '../../audio/capture.ts';
import { useNativeCaps } from '../../audio/nativeBridge.ts';
import { L, useUiLang } from '../../i18n.tsx';
import { Segmented } from '../controls.tsx';
import { Icon, type IconName } from '../icons.tsx';
import { MockSlide } from '../studio/StageEditor.tsx';
import { SHORT_SAMPLE, sampleText } from '../studio/sample.ts';
import type { AdminController } from '../useAdminController.ts';
import { FONTS } from './StudioTab.tsx';
import { EchoWarning, NativeOverlayControls, TargetPicker, VuMeter } from './tabs.tsx';

// Trang "Bắt đầu" — viết cho người lần đầu dùng: 3 bước rõ ràng rồi một nút Bắt đầu.
//   ① Kiểu dịch (giọng + chữ / chỉ chữ), ai sẽ dịch (nhà cung cấp + key) và dịch sang tiếng gì
//   ② Lấy âm thanh từ đâu — mọi lựa chọn bày sẵn thành thẻ, bấm một cái là chọn
//   ③ Phụ đề trông thế nào — chọn mẫu, cỡ chữ, số dòng; muốn kỹ hơn thì sang Overlay Studio
// Các tab cũ (Nguồn âm thanh, Dịch, Overlay Studio…) vẫn giữ nguyên cho người cần chỉnh sâu.

const SIZES: [string, number][] = [['S', 36], ['M', 48], ['L', 60], ['XL', 76]];

/** Mở hộp thoại "Bắt đầu dịch" từ bất kỳ đâu (thanh trên cùng, Điều khiển trực tiếp…). AdminShell lắng nghe. */
export const START_DIALOG_EVENT = 'openliva:start-dialog';
export function openStartDialog(): void {
  window.dispatchEvent(new Event(START_DIALOG_EVENT));
}

/**
 * Hộp thoại Bắt đầu dịch = CHÍNH trang "Bắt đầu" (cùng component QuickStartTab, cùng state controller),
 * nên sửa trang Bắt đầu là hộp thoại đổi theo. Bắt đầu chạy (dịch thật hoặc chạy thử) → tự đóng.
 */
export function StartDialog({ c, onClose }: { c: AdminController; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const wasRunning = useRef(c.running);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // Bấm link trong hộp thoại (vd "Dán key", "Overlay Studio") → sang trang đó, đóng hộp thoại.
    const onHash = () => ref.current?.close();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (c.running && !wasRunning.current) ref.current?.close();
    wasRunning.current = c.running;
  }, [c.running]);
  return (
    <dialog
      ref={ref}
      className="start-dialog"
      aria-labelledby="start-dialog-title"
      onClose={onClose}
      // Bấm ra vùng tối bên ngoài khung = đóng.
      onClick={(e) => {
        if (e.target === ref.current) ref.current.close();
      }}
    >
      <div className="start-dialog-inner">
        <header className="start-dialog-head">
          <div>
            <h2 id="start-dialog-title"><Icon name="play" size={18} /> {L('Bắt đầu dịch', 'Start translating')}</h2>
            <p className="muted small">{L('Kiểm tra kiểu dịch, nguồn âm thanh và phụ đề, rồi bấm “Bắt đầu dịch” ở cuối.', 'Check the mode, audio source and captions, then press “Start translating” at the bottom.')}</p>
          </div>
          <button type="button" className="icon-btn" onClick={() => ref.current?.close()} aria-label={L('Đóng', 'Close')} title={L('Đóng (Esc)', 'Close (Esc)')}>
            <Icon name="close" size={18} />
          </button>
        </header>
        <QuickStartTab c={c} />
      </div>
    </dialog>
  );
}

export function QuickStartTab({ c }: { c: AdminController }) {
  return (
    <div className="qs">
      <StepMode c={c} />
      <StepSource c={c} />
      <StepLook c={c} />
      <StepGo c={c} />
    </div>
  );
}

function Step({ n, title, sub, done, children }: { n: number; title: string; sub?: string; done?: boolean; children: ReactNode }) {
  return (
    <section className={`qs-step ${done ? 'done' : ''}`} aria-labelledby={`qs-step-${n}`}>
      <header className="qs-step-head">
        <span className="qs-num" aria-hidden="true">{done ? <Icon name="check" size={18} /> : n}</span>
        <div>
          <h2 id={`qs-step-${n}`}>{L(`Bước ${n}`, `Step ${n}`)} · {title}</h2>
          {sub && <p className="muted">{sub}</p>}
        </div>
      </header>
      {children}
    </section>
  );
}

function BigChoice({ on, icon, title, desc, extra, onClick, disabled }: { on: boolean; icon: IconName; title: string; desc: string; extra?: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className={`qs-choice ${on ? 'on' : ''}`} aria-pressed={on} onClick={onClick} disabled={disabled}>
      <span className="qs-choice-icon"><Icon name={icon} size={26} /></span>
      <span className="qs-choice-text">
        <b>{title}</b>
        <span>{desc}</span>
        {extra}
      </span>
      {on && <span className="qs-check" aria-hidden="true"><Icon name="check" size={16} /></span>}
    </button>
  );
}

// ---------------- Bước 1: kiểu dịch ----------------

type RealMode = Exclude<Mode, 'MOCK'>;

interface ChainRow {
  id: ProviderId;
  keys: number;
  /** Sẽ dùng nhà cung cấp này trước (bật, có key, đứng đầu). */
  first: boolean;
}

/** Chuỗi nhà cung cấp cho một kiểu dịch: chỉ những nhà cung cấp đang bật và làm được kiểu này, theo thứ tự ưu tiên. */
function chainFor(c: AdminController, mode: RealMode): ChainRow[] {
  const info = c.status?.providers;
  const pl = pipelineOf(mode)!;
  if (!info) return [];
  const chain = pl === 'voice' ? info.settings.voiceChain : info.settings.subtitleChain;
  const rows = chain.filter((x) => x.enabled && CAPABILITIES[x.id][pl]).map((x) => ({ id: x.id, keys: info.keys[x.id] ?? 0, first: false }));
  const first = rows.find((r) => r.keys > 0);
  if (first) first.first = true;
  return rows;
}

/** Nhà cung cấp sẽ dùng cho kiểu dịch này (đang chạy thì là nhà cung cấp thật). */
function plannedFor(c: AdminController, mode: RealMode): ProviderId | null {
  if (c.running && c.sessionMode === mode && c.status?.room.provider) return c.status.room.provider;
  return chainFor(c, mode).find((r) => r.first)?.id ?? null;
}

const MODE_INFO: Record<RealMode, { icon: IconName; title: [string, string]; desc: [string, string]; tag: [string, string] }> = {
  VOICE: {
    icon: 'headphones',
    title: ['Giọng dịch + phụ đề', 'Translated voice + captions'],
    desc: ['Khán giả đeo tai nghe nghe giọng đã dịch, màn chiếu có phụ đề.', 'The audience hears a translated voice in headphones; the screen shows captions.'],
    tag: ['Có giọng nói', 'With voice'],
  },
  CAPTION: {
    icon: 'zap',
    title: ['Chỉ chữ', 'Text only'],
    desc: ['Chỉ phụ đề dịch, hiện song song khi diễn giả đang nói. Nên dùng cho màn chiếu.', 'Translated captions only, appearing while the speaker talks. Best for screens.'],
    tag: ['Khuyên dùng', 'Recommended'],
  },
  TEXT: {
    icon: 'translate',
    title: ['AI 1 chép lời + Sau đó AI 2 dịch', 'AI 1 transcribes, then AI 2 translates'],
    desc: ['AI thứ nhất chép lại lời nói, AI thứ hai dịch từng câu. Chậm hơn (~2–3 s) nhưng áp đủ bảng thuật ngữ. Dùng khi hai kiểu kia không chạy được.', 'The first AI writes down the speech, the second translates each sentence. Slower (~2–3 s) but applies the full glossary. Use when the other two cannot run.'],
    tag: ['Dự phòng cuối', 'Last resort'],
  },
};

function StepMode({ c }: { c: AdminController }) {
  const n = c.translation.targets.length;
  const locked = c.running;
  const mode: RealMode = c.mode === 'MOCK' ? 'VOICE' : c.mode;
  const cost = (m: RealMode) => {
    const p = plannedFor(c, m);
    return p ? L(`khoảng ${formatUsd(estimateUsdPerHour(m, n, 0.6, p))}/giờ`, `about ${formatUsd(estimateUsdPerHour(m, n, 0.6, p))}/hour`) : L('chưa có key', 'no key yet');
  };
  const choice = (m: RealMode) => (
    <BigChoice
      on={mode === m}
      icon={MODE_INFO[m].icon}
      title={L(...MODE_INFO[m].title)}
      desc={L(...MODE_INFO[m].desc)}
      extra={
        <span className="qs-choice-meta">
          <span className={`qs-tag t-${m.toLowerCase()}`}>{L(...MODE_INFO[m].tag)}</span>
          <span className="qs-cost">{cost(m)}</span>
        </span>
      }
      onClick={() => c.setMode(m)}
      disabled={locked}
    />
  );
  return (
    <Step n={1} title={L('Chọn kiểu dịch', 'Choose how to translate')} sub={L('Bấm vào một ô. Phần mềm tự chọn nhà cung cấp tốt nhất đang có key, hỏng thì tự chuyển dự phòng.', 'Click one box. The best provider with a key is picked for you, with automatic backup.')} done>
      <div className="qs-grid-3 qs-modes">
        {choice('CAPTION')}
        {choice('VOICE')}
        {choice('TEXT')}
      </div>
      <p className="muted small">
        {L('Muốn chỉ thử giao diện màn chiếu mà không tốn phí? Dùng nút “Chạy thử miễn phí” ở cuối trang.', 'Just want to try the screen for free? Use “Free test run” at the bottom.')}
      </p>
      <ProviderStrip c={c} mode={mode} />
      <div className="qs-langs">
        <TargetPicker c={c} />
      </div>
      {locked && <p className="muted small">{L('Đang dịch: bấm Dừng ở dưới cùng nếu muốn đổi.', 'Translating: press Stop at the bottom to change this.')}</p>}
    </Step>
  );
}

/** "Ai sẽ dịch": các nhà cung cấp theo thứ tự ưu tiên, có key chưa, cái nào dùng trước, có áp bảng thuật ngữ không. */
function ProviderStrip({ c, mode }: { c: AdminController; mode: RealMode }) {
  const rows = chainFor(c, mode);
  const pl = pipelineOf(mode)!;
  const active = c.running && c.sessionMode === mode ? (c.status?.room.provider ?? null) : null;
  const using = active ?? rows.find((r) => r.first)?.id ?? null;
  const fb = c.running ? c.status?.room.providerFallback : null;
  if (!c.status?.providers) return null;
  const glossary = using ? glossarySupport(using, pl) : 'none';
  const health = c.status.providers.health;
  // Lỗi key gần nhất của các nhà cung cấp trong chuỗi (vd Soniox hết tiền) — để operator biết trước khi bấm Bắt đầu.
  const problems = rows
    .map((r) => ({ id: r.id, h: health?.[r.id] }))
    .filter((x) => x.h && x.h.lastError && (x.h.usable === 0 || /balance|insufficient_quota|402|exhausted|billing/i.test(x.h.lastError)));
  const money = (e: string) => /balance|insufficient_quota|402|exhausted|billing/i.test(e);
  return (
    <div className="qs-providers" aria-label={L('Nhà cung cấp sẽ dùng', 'Providers to be used')}>
      <span className="qs-prov-label">{active ? L('Đang dịch bằng', 'Translating with') : L('Sẽ dịch bằng', 'Will translate with')}</span>
      {rows.length === 0 && <span className="muted small">{L('Không có nhà cung cấp nào được bật cho kiểu này.', 'No provider is enabled for this mode.')}</span>}
      {rows.map((r, i) => (
        <span key={r.id} className={`qs-prov ${r.id === using ? 'use' : ''} ${r.keys === 0 ? 'nokey' : ''}`}>
          {i > 0 && <span className="qs-prov-arrow" aria-hidden="true">→</span>}
          <b>{PROVIDERS[r.id].name}</b>
          {r.keys > 0 ? (
            <span className="qs-prov-keys">{L(`${r.keys} key`, `${r.keys} key${r.keys > 1 ? 's' : ''}`)}</span>
          ) : (
            <a href="#/settings/keys" className="qs-prov-keys">{L('chưa có key — thêm', 'no key — add')}</a>
          )}
          {r.id === using && <span className="qs-prov-tag">{active ? L('đang dùng', 'in use') : L('dùng trước', 'first')}</span>}
        </span>
      ))}
      {using && (
        <span className="muted small qs-prov-note">
          {glossary === 'full'
            ? L('Bảng thuật ngữ: áp đầy đủ theo từng câu.', 'Glossary: fully applied per sentence.')
            : glossary === 'session'
              ? L('Bảng thuật ngữ: có áp (tối đa ~10 000 ký tự).', 'Glossary: applied (up to ~10,000 characters).')
              : L('Bảng thuật ngữ: nhà cung cấp này không hỗ trợ.', 'Glossary: not supported by this provider.')}
          {fb && !fb.manual ? ` ${L(`⚠ ${PROVIDERS[fb.from].name} lỗi nên đang chạy dự phòng.`, `⚠ ${PROVIDERS[fb.from].name} failed, running on backup.`)}` : ''}
        </span>
      )}
      {problems.map(({ id, h }) => (
        <span key={id} className="qs-prov-warn small">
          ⚠ {money(h!.lastError!)
            ? L(`${PROVIDERS[id].name}: lần dùng gần nhất báo HẾT TIỀN — nạp tiền, nếu không phần mềm sẽ tự chuyển sang nhà cung cấp kế tiếp.`, `${PROVIDERS[id].name}: last use reported NO BALANCE — add funds, otherwise the next provider takes over.`)
            : L(`${PROVIDERS[id].name}: key đang lỗi (${h!.lastError!.slice(0, 120)}).`, `${PROVIDERS[id].name}: keys failing (${h!.lastError!.slice(0, 120)}).`)}{' '}
          <a href="#/settings/keys">{L('Xem key', 'Check keys')}</a>
        </span>
      ))}
      <a href="#/translate/session" className="small qs-prov-more">{L('Đổi thứ tự / tắt bớt', 'Reorder / turn off')}</a>
    </div>
  );
}

// ---------------- Bước 2: nguồn âm thanh ----------------

function StepSource({ c }: { c: AdminController }) {
  const locked = !!c.capture;
  const nativeCaps = useNativeCaps();
  // Bỏ mục "communications" ảo của Windows cho đỡ rối; "default" giữ lại vì là micro mặc định.
  const mics = c.mics.filter((m) => m.deviceId !== 'communications');
  const pickMic = (id: string) => {
    c.setSourceKind('mic');
    c.setMicId(id);
  };
  const isMic = (id: string) => c.sourceKind === 'mic' && (c.micId === id || (!c.micId && (id === 'default' || id === '')));
  const label = (m: MediaDeviceInfo) => (m.label || L('Micro', 'Microphone')).replace(/^Default - /, L('Mặc định — ', 'Default — '));
  return (
    <Step n={2} title={L('Lấy âm thanh từ đâu?', 'Where does the sound come from?')} sub={L('Bấm vào nguồn bạn dùng. Chưa cần làm gì thêm.', 'Click the source you use. Nothing else needed yet.')} done={!!c.capture}>
      {c.capture ? (
        <div className="qs-active">
          <Icon name="mic" size={18} />
          <span>
            {L('Đang nghe từ', 'Listening to')}: <b>{c.capture.label}</b>
          </span>
          <button type="button" className="ghost small" onClick={c.stopSource}>{L('Đổi nguồn khác', 'Use another source')}</button>
        </div>
      ) : null}
      {c.capture?.kind === 'system' && <NativeOverlayControls />}
      <div className="qs-grid-3">
        {nativeCaps.systemAudio && (
          <BigChoice
            on={c.sourceKind === 'system'}
            icon="play"
            title={L('Âm thanh trên điện thoại', 'Sound playing on this phone')}
            desc={L(
              'YouTube, trang web, app họp… đang phát trên máy này. Bấm Bắt đầu → cho phép chia sẻ → mở app cần dịch; phụ đề hiện nổi bên trên, khán giả nghe giọng dịch qua QR.',
              'YouTube, websites, meeting apps… playing on this phone. Press Start → allow sharing → open the app to translate; captions float on top, the audience hears the translation via QR.',
            )}
            extra={<span className="qs-badge">{L('Android 10+', 'Android 10+')}</span>}
            onClick={() => c.setSourceKind('system')}
            disabled={locked}
          />
        )}
        {canCaptureTab && <BigChoice
          on={c.sourceKind === 'tab'}
          icon="external"
          title={L('Một tab trình duyệt', 'A browser tab')}
          desc={L('YouTube, Google Meet, Zoom trên web… Bấm Bắt đầu rồi chọn đúng tab, tích “Chia sẻ âm thanh”.', 'YouTube, Google Meet, Zoom web… Press Start, pick the tab and tick “Share audio”.')}
          extra={<span className="qs-badge">{L('Khuyên dùng khi xem online', 'Best for online events')}</span>}
          onClick={() => c.setSourceKind('tab')}
          disabled={locked}
        />}
        {mics.length === 0 ? (
          <BigChoice
            on={c.sourceKind === 'mic'}
            icon="mic"
            title={L('Micro hoặc mixer âm thanh', 'Microphone or sound mixer')}
            desc={L('Micro của máy, micro USB, hoặc dây từ bàn mixer hội trường.', 'The built-in mic, a USB mic, or a cable from the hall mixer.')}
            onClick={() => pickMic('')}
            disabled={locked}
          />
        ) : (
          mics.map((m) => (
            <BigChoice
              key={m.deviceId}
              on={isMic(m.deviceId)}
              icon="mic"
              title={label(m)}
              desc={/usb|mixer|interface|scarlett|behringer|yamaha/i.test(m.label) ? L('Thiết bị âm thanh ngoài — hợp với mixer hội trường.', 'External audio device — good for a hall mixer.') : L('Micro', 'Microphone')}
              onClick={() => pickMic(m.deviceId)}
              disabled={locked}
            />
          ))
        )}
      </div>
      {!locked && (
        <button type="button" className="ghost small qs-more" onClick={() => void c.loadMics()}>
          <Icon name="refresh" size={14} /> {mics.length === 0 ? L('Hiện tất cả micro / mixer đang cắm', 'Show all plugged-in mics / mixers') : L('Tải lại danh sách thiết bị', 'Reload devices')}
        </button>
      )}
      <EchoWarning c={c} />
      {c.capture && <VuMeter c={c} />}
    </Step>
  );
}

// ---------------- Bước 3: phụ đề trông thế nào ----------------

function StepLook({ c }: { c: AdminController }) {
  const ui = useUiLang();
  const { style } = c;
  const set = (patch: Partial<OverlayStyle>) => c.updateStyle({ ...patch, presetId: 'custom' });
  const fonts = FONTS();
  const known = fonts.some((f) => f.value === style.fontFamily);
  return (
    <Step n={3} title={L('Phụ đề trông thế nào?', 'How should captions look?')} sub={L('Dùng mặc định là được. Muốn đổi thì bấm một mẫu.', 'The default is fine. Click a style to change it.')} done>
      <div className="qs-look">
        <div className="qs-look-preview">
          <CaptionStage className="stage backdrop-slide-dark">
            {(scale) => (
              <>
                <MockSlide scale={scale} />
                <CaptionBlock text={sampleText(ui, style)} style={style} scale={scale} lang={ui} forceVisible />
              </>
            )}
          </CaptionStage>
        </div>
        <div className="qs-look-controls">
          <div className="field">
            <span className="field-label">{L('Cỡ chữ', 'Text size')}</span>
            <div className="quick-row">
              {SIZES.map(([k, v]) => (
                <button key={k} type="button" className={`chip ${style.fontSizePx === v ? 'on' : ''}`} onClick={() => set({ fontSizePx: v })}>{k}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="field-label">{L('Số dòng chữ', 'Lines of text')}</span>
            <Segmented<OverlayStyle['maxLines']> value={style.maxLines} onChange={(maxLines) => set({ maxLines })} ariaLabel={L('Số dòng', 'Lines')} wide options={[1, 2, 3, 4].map((n) => ({ value: n as OverlayStyle['maxLines'], label: String(n) }))} />
          </div>
          <div className="field">
            <span className="field-label">{L('Phông chữ', 'Font')}</span>
            <select value={known ? style.fontFamily : '__custom'} onChange={(e) => e.target.value !== '__custom' && set({ fontFamily: e.target.value })}>
              {fonts.map((f) => <option key={f.label} value={f.value}>{f.label}</option>)}
              {!known && <option value="__custom">{style.fontFamily}</option>}
            </select>
          </div>
          <a className="btn ghost" href="#/studio">
            <Icon name="layers" size={16} /> {L('Chỉnh chi tiết: kéo thả, màu, nền…', 'More: drag, colours, background…')}
          </a>
        </div>
      </div>
      <div className="qs-presets" role="group" aria-label={L('Mẫu phụ đề', 'Caption styles')}>
        {FEATURED_PRESETS.map((id) => (
          <button key={id} type="button" className={`qs-preset ${style.presetId === id ? 'on' : ''}`} aria-pressed={style.presetId === id} onClick={() => c.applyPreset(id)}>
            <CaptionStage className="preset-thumb backdrop-slide-dark">
              {(scale) => (
                <>
                  <MockSlide scale={scale} />
                  <CaptionBlock text={SHORT_SAMPLE[ui]} style={PRESETS[id]!} scale={scale} forceVisible />
                </>
              )}
            </CaptionStage>
            <span>{PRESET_META[id]!.name[ui]}</span>
          </button>
        ))}
      </div>
    </Step>
  );
}

// ---------------- Nút bắt đầu ----------------

function StepGo({ c }: { c: AdminController }) {
  const mode: RealMode = c.mode === 'MOCK' ? 'VOICE' : c.mode;
  // Có thông tin nhà cung cấp: cần ít nhất một nhà cung cấp làm được kiểu này và có key. Không thì như cũ (key Google).
  const noKey = c.status?.providers ? !plannedFor(c, mode) : !!c.status && c.status.keys.length === 0;
  if (c.running) {
    return (
      <section className="qs-go running">
        <div className="qs-go-text">
          <span className="dot ok pulse" aria-hidden="true" />
          <b>{c.sessionMode === 'MOCK' ? L('Đang chạy thử màn chiếu', 'Test run on screen') : L('Đang dịch', 'Translating')}</b>
          {c.elapsed && <span className="mono muted">{c.elapsed}</span>}
        </div>
        <div className="qs-go-actions">
          <a className="btn ghost" href="#/dashboard/live"><Icon name="zap" size={16} /> {L('Bảng điều khiển trực tiếp', 'Live control board')}</a>
          <button type="button" className="danger primary-xl" onClick={() => void c.stop()}><Icon name="stop" size={18} /> {L('Dừng dịch & chia sẻ', 'Stop translating & sharing')}</button>
        </div>
      </section>
    );
  }
  return (
    <section className="qs-go">
      <div className="qs-go-text">
        <b>{L('Xong! Bấm nút để bắt đầu.', 'Done! Press the button to start.')}</b>
        <span className="muted small">{L('Bắt đầu dịch = bắt đầu chia sẻ. Dừng dịch = dừng chia sẻ (cả khi bấm Ctrl+Alt+T).', 'Start = start sharing. Stop = stop sharing (also with Ctrl+Alt+T).')}</span>
        <span className="muted">
          {c.capture && c.capture.kind === 'mic'
            ? L('Micro đã sẵn sàng, dịch bắt đầu ngay.', 'Mic ready; translation starts at once.')
            : c.sourceKind === 'system'
              ? L('Android sẽ hỏi chia sẻ: chọn “Toàn bộ màn hình” (hoặc đúng app cần dịch) rồi Bắt đầu, sau đó mở YouTube/trang web.', 'Android will ask to share: pick “Entire screen” (or the app to translate), press Start, then open YouTube/the website.')
              : c.sourceKind === 'tab'
              ? L('Trình duyệt sẽ hỏi chọn tab: chọn đúng tab và tích “Chia sẻ âm thanh của thẻ”.', 'The browser will ask for a tab: pick it and tick “Share tab audio”.')
              : L('Trình duyệt có thể hỏi quyền dùng micro: bấm Cho phép.', 'The browser may ask for microphone access: press Allow.')}
        </span>
      </div>
      <div className="qs-go-actions">
        <button type="button" className="ghost" onClick={() => void c.startTestRun()} title={L('Phụ đề mẫu lên màn chiếu, không cần âm thanh, không tốn phí', 'Sample captions on screen, no audio, free')}>
          {L('Chạy thử miễn phí', 'Free test run')}
        </button>
        <button type="button" className="primary-xl" disabled={noKey} onClick={() => void c.start()}>
          <Icon name="play" size={20} /> {L('Bắt đầu dịch', 'Start translating')}
        </button>
      </div>
      {noKey && (
        <p className="qs-warn">
          {L(`Chưa có API key nào dùng được cho kiểu “${L(...MODE_INFO[mode].title)}”. `, `No API key that can run “${L(...MODE_INFO[mode].title)}” yet. `)}
          <a href="#/settings/keys">{L('Dán key ở Cài đặt → API key', 'Add one in Settings → API keys')}</a>
          {L(' (Google AI Studio miễn phí, mất khoảng 1 phút).', ' (Google AI Studio is free, takes about a minute).')}
        </p>
      )}
    </section>
  );
}
