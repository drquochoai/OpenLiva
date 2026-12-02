import { useEffect, useState, type ReactNode } from 'react';
import { prettyAccelerator } from '../../../../src/shared/hotkeys.ts';
import { isLiveTranslate, type Mode } from '../../../../src/shared/events.ts';
import { MAX_TARGETS, languageName } from '../../../../src/shared/languages.ts';
import { PRICING_SOURCE_DATE, estimateUsdPerHour, formatUsd } from '../../../../src/shared/pricing.ts';
import { CaptionBlock, CaptionStage } from '../../components/CaptionView.tsx';
import { Flag, LanguageSelect } from '../../components/LanguageSelect.tsx';
import { canCaptureTab } from '../../audio/capture.ts';
import { openOverlayPermission, setNativeOverlay, useNativeCaps } from '../../audio/nativeBridge.ts';
import { L, fmtNum, useUiLang } from '../../i18n.tsx';
import { FieldLabel, Help, IconButton, Panel, Segmented, SubTabs, Toggle, useSubTab } from '../controls.tsx';
import { modeLabel } from '../modeLabels.ts';
import { MockSlide } from '../studio/StageEditor.tsx';
import { Icon } from '../icons.tsx';
import type { Incident } from '../live/incidents.ts';
import { LiveConsole } from './LiveTab.tsx';
import { SyncPanel, SyncQuick } from './SyncPanel.tsx';
import { GlossaryPanel, TextModelsPanel } from './TextTranslate.tsx';
import { ProvidersPanel } from './ProvidersPanel.tsx';
import { CAPABILITIES, PROVIDERS, pipelineOf, type ProviderId } from '../../../../src/shared/providers.ts';
import { stateLabel, type AdminController } from '../useAdminController.ts';

const TRANSLATE_SUBS = ['session', 'source', 'sync', 'glossary'] as const;
type TranslateSub = (typeof TRANSLATE_SUBS)[number];
const DASH_SUBS = ['live', 'screen', 'listen'] as const;
type DashSub = (typeof DASH_SUBS)[number];

// ---------------- Thành phần dùng lại ----------------

export function VuMeter({ c }: { c: AdminController }) {
  return (
    <div className="vu-wrap">
      <div className="vu" role="meter" aria-label={L('Mức âm thanh', 'Audio level')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.vu}>
        <div className={`vu-bar ${c.level.clipping ? 'clip' : ''}`} style={{ width: `${c.vu}%` }} />
      </div>
      <span className="muted small">
        {c.capture
          ? c.level.clipping
            ? L('Quá to (clipping) — giảm gain', 'Too loud (clipping) — lower the gain')
            : c.vu < 3
              ? L('Rất nhỏ hoặc im lặng', 'Very quiet or silent')
              : L('Đang nhận âm thanh', 'Receiving audio')
          : L('Chưa thu', 'Not capturing')}
      </span>
    </div>
  );
}

/** Android, nguồn "âm thanh điện thoại": bật/tắt phụ đề nổi đè lên YouTube/app khác, xin quyền nếu thiếu. */
export function NativeOverlayControls() {
  const caps = useNativeCaps();
  const voice = caps.voicePlaying && (
    <div className="qs-active">
      <Icon name="headphones" size={18} />
      <span>{L('Giọng dịch phát ngay trên điện thoại này, tự giảm âm YouTube/app khác khi có lời (chỉnh ở mục Nghe).', 'The translated voice plays on this phone and lowers YouTube/other apps while speaking (adjust under Listen).')}</span>
    </div>
  );
  if (!caps.overlayPermission || caps.overlayNeedsPermission) {
    return (
      <>
      {voice}
      <div className="qs-active">
        <Icon name="layers" size={18} />
        <span>{L('Muốn thấy phụ đề nổi trên YouTube/app khác: cho phép OpenLiva “Hiển thị trên ứng dụng khác”, rồi quay lại.', 'To see floating captions over YouTube/other apps: allow OpenLiva to “Display over other apps”, then come back.')}</span>
        <button type="button" className="small" onClick={openOverlayPermission}>{L('Mở cài đặt', 'Open settings')}</button>
      </div>
      </>
    );
  }
  return (
    <>
    {voice}
    <div className="qs-active">
      <Icon name="layers" size={18} />
      <span>{caps.overlayVisible ? L('Phụ đề nổi đang hiện trên màn hình.', 'Floating captions are on screen.') : L('Phụ đề nổi đang tắt.', 'Floating captions are off.')}</span>
      <button type="button" className="ghost small" onClick={() => setNativeOverlay(!caps.overlayVisible)}>
        {caps.overlayVisible ? L('Ẩn phụ đề nổi', 'Hide captions') : L('Hiện phụ đề nổi', 'Show captions')}
      </button>
    </div>
    </>
  );
}

function SourceControls({ c, compact }: { c: AdminController; compact?: boolean }) {
  const nativeCaps = useNativeCaps();
  return (
    <>
      <div className="field">
        <span className="field-label">{L('Loại nguồn', 'Source type')}</span>
        <Segmented
          value={c.sourceKind}
          onChange={c.setSourceKind}
          disabled={!!c.capture}
          ariaLabel={L('Loại nguồn', 'Source type')}
          wide
          options={[
            { value: 'mic', icon: 'mic', label: L('Micro / Mixer USB', 'Mic / USB mixer') },
            ...(canCaptureTab ? [{ value: 'tab' as const, icon: 'external' as const, label: L('Tab trình duyệt', 'Browser tab') }] : []),
            ...(nativeCaps.systemAudio ? [{ value: 'system' as const, icon: 'play' as const, label: L('Âm thanh điện thoại', 'Phone audio') }] : []),
          ]}
        />
      </div>
      {c.sourceKind === 'mic' ? (
        <div className="field">
          <span className="field-label">{L('Thiết bị', 'Device')}</span>
          <div className="row-tight">
            <select value={c.micId} onChange={(e) => c.setMicId(e.target.value)} disabled={!!c.capture} onFocus={() => c.mics.length === 0 && void c.loadMics()}>
              {c.mics.length === 0 && <option value="">{L('Bấm để tải danh sách micro…', 'Click to load microphones…')}</option>}
              {c.mics.map((m) => (
                <option key={m.deviceId} value={m.deviceId}>{m.label || 'Micro'}</option>
              ))}
            </select>
            <IconButton icon="refresh" label={L('Tải lại danh sách micro', 'Reload microphones')} onClick={() => void c.loadMics()} disabled={!!c.capture} />
          </div>
        </div>
      ) : c.sourceKind === 'system' ? (
        <>
          {!compact && (
            <p className="hint">
              {L(
                'Thu âm thanh đang phát trên điện thoại (YouTube, trình duyệt, app họp…). Android hỏi chia sẻ: chọn “Toàn bộ màn hình” hoặc đúng app cần dịch. Âm thanh do chính OpenLiva phát (giọng dịch) không bị thu lại. Vài app chặn thu (phim có bản quyền) — khi đó nghe im lặng.',
                'Captures sound playing on this phone (YouTube, browser, meeting apps…). Android asks to share: pick “Entire screen” or the app to translate. OpenLiva’s own audio (the translated voice) is not captured. Some apps block capture (DRM movies) — then it stays silent.',
              )}
            </p>
          )}
          {c.capture?.kind === 'system' && <NativeOverlayControls />}
        </>
      ) : (
        !compact && (
          <p className="hint">
            {L(
              'Chọn thẻ YouTube / Google Meet / Zoom web và bật “Chia sẻ âm thanh của thẻ”. Tiếng của thẻ đó sẽ chỉ phát qua Admin (chỉnh được ở mục Nghe trong Admin). Zoom desktop cần thiết bị loopback ảo (VB-CABLE…) rồi chọn ở mục Micro.',
              'Pick a YouTube / Google Meet / Zoom web tab and enable “Share tab audio”. That tab is then heard only through Admin (adjustable under Listen in Admin). Zoom desktop needs a virtual loopback device (VB-CABLE…) selected as a microphone.',
            )}
          </p>
        )
      )}
      <EchoWarning c={c} />
      <div className="row-tight">
        {c.capture ? (
          <button type="button" className="danger" onClick={c.stopSource}><Icon name="stop" size={16} /> {L('Dừng thu', 'Stop capture')}</button>
        ) : (
          <button type="button" onClick={() => void c.pickSource()} title={c.flow.autoStartOnShare ? L('Chọn nguồn xong là dịch ngay theo cấu hình đã cài', 'Translation starts as soon as you pick the source') : undefined}>
            <Icon name="mic" size={16} /> {c.flow.autoStartOnShare && !c.running ? L('Chọn nguồn & dịch ngay', 'Pick source & translate') : L('Bắt đầu thu', 'Start capture')}
          </button>
        )}
        <span className="muted small ellipsis">{c.capture ? `${L('Đang thu', 'Capturing')}: ${c.capture.label}` : ''}</span>
      </div>
      <VuMeter c={c} />
    </>
  );
}

/** Cảnh báo lặp vọng: chia sẻ cả màn hình/cửa sổ (nguy cơ thật), hoặc server nghi vọng (tạm thời, tự hết). */
export function EchoWarning({ c }: { c: AdminController }) {
  useUiLang();
  if (!c.echoGuard) return null;
  const surface = c.capture?.surface;
  if (c.echoDetected && !c.capture?.echoRisk) {
    return (
      <div className="echo-warning soft" role="status">
        <strong>{L('Nghi có tiếng vọng — tạm tắt âm Admin 20 giây, sẽ tự bật lại', 'Possible echo — Admin audio paused for 20 s, resumes automatically')}</strong>
        <p>
          {c.echoKind === 'voice'
            ? L(
                'Lời nguồn vừa trùng một câu DỊCH đã phát → giọng dịch có thể đang lọt ngược vào nguồn (loa phòng dội vào micro, hoặc chia sẻ cả màn hình). Câu lặp đã bị bỏ. Phụ đề và người nghe không bị ảnh hưởng.',
                'The source just matched a translated sentence → the translated voice may be leaking back into the source (room speakers into the mic, or a full-screen share). The repeat was dropped. Captions and listeners are not affected.',
              )
            : L(
                'Nhiều câu nguồn bị lặp liên tục. Câu lặp đã bị bỏ; phụ đề và người nghe không bị ảnh hưởng.',
                'Several source sentences repeated in a row. Repeats were dropped; captions and listeners are not affected.',
              )}
        </p>
        <button type="button" className="ghost" onClick={c.clearEcho}>{L('Bật lại ngay', 'Resume now')}</button>
      </div>
    );
  }
  return (
    <div className="echo-warning" role="alert">
      <strong>{surface === 'monitor' ? L('Đang chia sẻ CẢ MÀN HÌNH', 'Sharing the ENTIRE SCREEN') : L('Đang chia sẻ CẢ CỬA SỔ', 'Sharing a WHOLE WINDOW')}</strong>
      <p>
        {L(
          'Mọi âm thanh máy tính phát ra đều bị thu lại và dịch lần nữa → câu bị lặp mãi (tai nghe không giúp được). Vì vậy Admin không phát âm thanh trong lúc này. Cách đúng: Dừng → Bắt đầu dịch → chọn mục "Thẻ Chrome" → chọn đúng tab YouTube/Meet → bật "Chia sẻ âm thanh của thẻ".',
          'Everything the computer plays is captured and translated again → sentences loop forever (headphones do not help). Admin stays silent meanwhile. Fix: Stop → Start → choose the "Chrome Tab" section → pick the YouTube/Meet tab → enable "Share tab audio".',
        )}
      </p>
    </div>
  );
}

export const modeHint = (m: Mode) =>
  m === 'VOICE'
    ? L(
        'Dịch thẳng giọng nói → giọng dịch + chữ dịch: Google Live Translate, dự phòng OpenAI gpt-realtime-translate. Tự nhận ngôn ngữ nguồn; mỗi ngôn ngữ đích một phiên riêng. Không ép bảng thuật ngữ (cả hai đều chưa hỗ trợ).',
        'Speech straight to translated voice + text: Google Live Translate, backed up by OpenAI gpt-realtime-translate. Auto-detects the source; one session per target language. No forced glossary (neither supports it).',
      )
    : m === 'CAPTION'
      ? L(
          'Chỉ chữ — DỊCH THẲNG giọng nói ra chữ, chạy song song với lời diễn giả. Ưu tiên Soniox (nhận bảng thuật ngữ, ~$0,18/giờ mỗi ngôn ngữ), rồi Google Live Translate, rồi OpenAI gpt-realtime-translate (hai bên sau không ép thuật ngữ). Đây là lựa chọn nên dùng cho màn chiếu.',
          'Text only — speech translated STRAIGHT into text while the speaker talks. Soniox first (takes the glossary, ~$0.18/hour per language), then Google Live Translate, then OpenAI gpt-realtime-translate (the last two do not enforce terms). The recommended choice for screens.',
        )
      : L(
          'DỰ PHÒNG CUỐI — AI 1 (Google/Soniox) chép lời, sau đó AI 2 (model chữ) dịch từng câu. Hai lần gọi API, bị giới hạn lượt/phút, hay cắt câu sai và trễ hơn (~2–3 s sau khi dứt câu); chỉ dùng khi các cách dịch thẳng không chạy được. Ép bảng thuật ngữ theo từng câu.',
          'LAST RESORT — AI 1 (Google/Soniox) transcribes, then AI 2 (a text model) translates each sentence. Two API calls, per-minute limits, sentences often cut wrong and later (~2–3 s after they end); use only when direct translation cannot run. Enforces the glossary per sentence.',
        );

export function TargetPicker({ c }: { c: AdminController }) {
  const ui = useUiLang();
  const { targets } = c.translation;
  const locked = c.running;
  return (
    <div className="field">
      <span className="field-label">
        {L('Ngôn ngữ đích', 'Target languages')} <span className="muted">({targets.length}/{MAX_TARGETS})</span>
      </span>
      <div className="target-list" aria-label={L('Ngôn ngữ đích đã chọn', 'Selected target languages')}>
        {targets.map((t, i) => (
          <span key={t} className={`target-chip ${i === 0 ? 'primary' : ''}`}>
            <Flag lang={t} size={14} />
            {languageName(t, ui)}
            {i === 0 ? (
              <span className="tag" title={L('Ngôn ngữ chính: Overlay hiện ngôn ngữ này nếu không chọn ?lang', 'Primary: the Overlay shows it unless ?lang is set')}>
                {L('chính', 'primary')}
              </span>
            ) : (
              <button type="button" className="ghost" disabled={locked} onClick={() => c.makePrimary(t)} title={L('Đặt làm ngôn ngữ chính', 'Make primary')}>★</button>
            )}
            {targets.length > 1 && (
              <button type="button" className="ghost" disabled={locked} onClick={() => c.removeTarget(t)} aria-label={`${L('Bỏ', 'Remove')} ${languageName(t, ui)}`} title={L('Bỏ ngôn ngữ này', 'Remove this language')}>✕</button>
            )}
          </span>
        ))}
      </div>
      {targets.length < MAX_TARGETS && (
        <LanguageSelect
          value={null}
          clearOnSelect
          exclude={targets}
          disabled={locked}
          onChange={c.addTarget}
          ariaLabel={L('Thêm ngôn ngữ đích', 'Add a target language')}
          placeholder={L('+ Thêm ngôn ngữ đích — gõ để tìm (vd: nhật, japanese, 日本)', '+ Add a target language — type to search (e.g. japanese, 日本)')}
        />
      )}
      {locked && <p className="muted small">{L('Đang dịch: dừng phiên để đổi ngôn ngữ.', 'Translating: stop the session to change languages.')}</p>}
    </div>
  );
}

/** Nhà cung cấp sẽ chạy: đang chạy → nhà cung cấp đó; chưa chạy → dòng đầu chuỗi bật, làm được chế độ và có key. */
function plannedProvider(c: AdminController): ProviderId {
  const info = c.status?.providers;
  if (info?.active) return info.active;
  const pl = pipelineOf(c.translation.mode);
  if (!info || !pl) return 'google';
  const chain = pl === 'voice' ? info.settings.voiceChain : info.settings.subtitleChain;
  return chain.find((x) => x.enabled && CAPABILITIES[x.id][pl] && (info.keys[x.id] ?? 0) > 0)?.id ?? 'google';
}

function CostEstimate({ c }: { c: AdminController }) {
  const { mode, targets, silenceGate } = c.translation;
  if (mode === 'MOCK') return null;
  const skipSame = isLiveTranslate(mode) && c.translation.sourceLang !== 'auto' && targets.includes(c.translation.sourceLang) ? 1 : 0;
  const n = Math.max(1, targets.length - skipSame);
  const provider = plannedProvider(c);
  const full = estimateUsdPerHour(mode, n, 1, provider);
  const gated = estimateUsdPerHour(mode, n, 0.6, provider);
  return (
    <div
      className="cost-box"
      title={L(`Ước tính theo bảng giá paid tier Google ngày ${PRICING_SOURCE_DATE}. Free tier không tính phí nhưng giới hạn lượt.`, `Estimated from Google paid-tier pricing as of ${PRICING_SOURCE_DATE}. Free tier is not billed but rate-limited.`)}
    >
      <span className="muted">{L('Ước tính chi phí (paid tier)', 'Cost estimate (paid tier)')} · {PROVIDERS[provider].name}</span>
      <strong>
        ~{formatUsd(silenceGate ? gated : full)}/{L('giờ', 'hour')}
        {silenceGate && <span className="muted small"> ({L('nếu diễn giả nói 60% thời gian; không lọc', 'if speech fills 60% of the time; unfiltered')}: {formatUsd(full)})</span>}
      </strong>
      {isLiveTranslate(mode) && n > 1 && <span className="muted small">{L('Live Translate tính tiền riêng cho từng ngôn ngữ đích.', 'Live Translate bills each target language separately.')}</span>}
    </div>
  );
}

function hotkeyHint(c: AdminController, a: 'toggleTranslate'): string {
  const k = c.hotkeys[a];
  return k ? `${L('Phím tắt', 'Hotkey')}: ${prettyAccelerator(k)}` : '';
}

/** Nhóm cài đặt có số thứ tự + tiêu đề, để người dùng biết làm theo thứ tự nào. */
function SettingGroup({ n, title, help, children, accent }: { n: number; title: string; help?: ReactNode; children: ReactNode; accent?: boolean }) {
  return (
    <section className={`set-group ${accent ? 'accent' : ''}`}>
      <h3 className="set-group-title">
        <span className="set-num" aria-hidden="true">{n}</span>
        {title}
        {help && <Help text={help} wide />}
      </h3>
      <div className="set-group-body">{children}</div>
    </section>
  );
}

const MODE_SHORT_HINT: Record<Exclude<Mode, 'MOCK'>, [string, string]> = {
  VOICE: ['Khán giả nghe giọng đã dịch qua tai nghe, màn chiếu có phụ đề.', 'The audience hears a translated voice; the screen shows captions.'],
  CAPTION: ['Nên dùng cho màn chiếu: phụ đề hiện gần như cùng lúc với lời nói, rẻ nhất.', 'Recommended for screens: captions appear almost as the speaker talks, cheapest.'],
  TEXT: ['Dự phòng cuối: chậm hơn ~2–3 giây nhưng áp đủ bảng thuật ngữ.', 'Last resort: ~2–3 s slower but applies the full glossary.'],
};

function SessionControls({ c }: { c: AdminController }) {
  const mode = c.translation.mode === 'MOCK' ? 'VOICE' : c.translation.mode;
  return (
    <div className="set-groups">
      <SettingGroup n={1} title={L('Kiểu dịch', 'How to translate')} accent help={modeHint(mode)}>
        <Segmented<Mode>
          value={mode}
          onChange={c.setMode}
          disabled={c.running}
          ariaLabel={L('Kiểu dịch', 'Mode')}
          wide
          options={(['VOICE', 'CAPTION', 'TEXT'] as const).map((m) => ({ value: m, label: modeLabel(m), title: modeHint(m) }))}
        />
        <p className="set-note">{L(...MODE_SHORT_HINT[mode])}</p>
      </SettingGroup>

      <SettingGroup
        n={2}
        title={L('Ngôn ngữ', 'Languages')}
        accent
        help={L(
          'Ngôn ngữ đích: khán giả đọc/nghe tiếng gì (tối đa 4). Ngôn ngữ đầu tiên là ngôn ngữ CHÍNH, hiện trên màn chiếu. Ngôn ngữ diễn giả: để “Tự nhận” nếu không chắc.',
          'Target languages: what the audience reads/hears (up to 4). The first one is PRIMARY and shown on the screen. Speaker language: leave on “Auto-detect” if unsure.',
        )}
      >
        <TargetPicker c={c} />
        <div className="field">
          <FieldLabel
            help={L(
              'Chọn đúng ngôn ngữ giúp nhận dạng chính xác hơn. Trùng với một ngôn ngữ đích thì ngôn ngữ đó hiện nguyên văn, không tốn phí.',
              'Choosing it helps accuracy. If it matches a target, that target shows the original words for free.',
            )}
          >
            {L('Ngôn ngữ diễn giả', 'Speaker language')}
          </FieldLabel>
          <LanguageSelect
            value={c.translation.sourceLang}
            allowAuto
            disabled={c.running}
            onChange={(sourceLang) => void c.updateTranslation({ sourceLang })}
            ariaLabel={L('Ngôn ngữ diễn giả', 'Speaker language')}
          />
          {isLiveTranslate(mode) && c.translation.sourceLang !== 'auto' && c.translation.targets.includes(c.translation.sourceLang) && (
            <p className="set-note">
              {L(
                `${languageName(c.translation.sourceLang, 'vi')} trùng ngôn ngữ diễn giả: phụ đề hiện nguyên văn, không có giọng, không tốn phí.`,
                `${languageName(c.translation.sourceLang, 'en')} matches the speaker: captions show the original words, no voice, no cost.`,
              )}
            </p>
          )}
        </div>
      </SettingGroup>

      <SettingGroup
        n={3}
        title={L('Chi phí', 'Cost')}
        help={L('Ước tính theo bảng giá trả phí. Gói miễn phí của Google không tính tiền nhưng giới hạn số lượt.', 'Estimated from paid prices. The Google free tier is not billed but rate-limited.')}
      >
        <CostEstimate c={c} />
        <Toggle
          label={L('Không gửi khoảng lặng dài', 'Skip long silences')}
          checked={c.translation.silenceGate}
          onChange={(v) => void c.updateTranslation({ silenceGate: v })}
          help={L('Khi không ai nói thì không gửi âm thanh lên AI, tiết kiệm token. Nên bật.', 'Sends no audio while nobody speaks, saving tokens. Keep it on.')}
        />
        <BudgetField c={c} />
      </SettingGroup>

      <SettingGroup n={4} title={L('Chạy', 'Run')}>
        <div className="row-tight">
          {c.running ? (
            <>
              <button type="button" className="danger" onClick={() => void c.stop()}><Icon name="stop" size={16} /> {L('Dừng và ngắt kết nối', 'Stop & disconnect')}</button>
              <button type="button" className="ghost" onClick={c.toggleMute}>
                <Icon name={c.state === 'PAUSED' ? 'mic' : 'micOff'} size={16} /> {c.state === 'PAUSED' ? L('Bật lại đầu vào', 'Unmute input') : L('Tắt tiếng đầu vào', 'Mute input')}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="primary-xl" onClick={() => void c.start()} title={hotkeyHint(c, 'toggleTranslate')}>
                <Icon name="play" size={16} /> {L('Bắt đầu dịch', 'Start translating')}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => void c.startTestRun()}
                title={L('Phát câu mẫu lên Overlay/Trang xem để căn chỉnh màn chiếu. Không cần micro, không gọi AI, không tốn phí.', 'Plays sample sentences on the Overlay/Watch pages to set up the screen. No mic, no AI calls, free.')}
              >
                <Icon name="layers" size={16} /> {L('Chạy thử màn chiếu', 'Test run screen')}
              </button>
              <Help
                text={L(
                  'Bắt đầu dịch = bắt đầu chia sẻ âm thanh (mỗi lần đều được chọn lại tab). Dừng = ngừng chia sẻ và ngừng tính phí. “Chạy thử” chỉ phát câu mẫu, miễn phí.',
                  'Start = start sharing audio (you pick the tab each time). Stop = sharing and billing stop. “Test run” only plays sample sentences, free.',
                )}
              />
            </>
          )}
        </div>
        {c.sessionMode === 'MOCK' && (
          <p className="hint">{L('Đang chạy thử: phụ đề mẫu, không gọi AI, không tốn phí. Bấm Dừng khi đã căn chỉnh xong.', 'Test run: sample captions, no AI calls, free. Press Stop when the screen is set up.')}</p>
        )}
        {c.status?.testMode.enabled && (
          <p className="set-note">
            {L(`Test Mode: cảnh báo ở phút ${c.status.testMode.warnMinutes}, tự dừng ở phút ${c.status.testMode.stopMinutes}.`, `Test Mode: warns at minute ${c.status.testMode.warnMinutes}, stops at minute ${c.status.testMode.stopMinutes}.`)}
          </p>
        )}
      </SettingGroup>
    </div>
  );
}

function CaptionLog({ c, limit = 50 }: { c: AdminController; limit?: number }) {
  return (
    <>
      <p className="partial"><span className="muted small">{L('Đang nghe', 'Hearing')}:</span> {c.partial || <span className="muted">…</span>}</p>
      {c.livePartial && (
        <p className="partial"><span className="muted small">{L('Đang dịch', 'Translating')} ({c.livePartial.target_lang}):</span> {c.livePartial.translated_text}</p>
      )}
      <ol className="caption-log">
        {c.captions.slice(-limit).reverse().map((cap) => (
          <li key={cap.utterance_id}>
            {cap.source_text && <div className="src" lang={cap.source_lang}>{cap.source_text}</div>}
            <div className="dst" lang={cap.target_lang}>
              {c.translation.targets.length > 1 && <Flag lang={cap.target_lang} size={12} />} {cap.translated_text}
            </div>
          </li>
        ))}
        {c.captions.length === 0 && <li className="muted">{L('Chưa có câu nào.', 'No sentences yet.')}</li>}
      </ol>
    </>
  );
}

/** Nghe giọng dịch ngay trong Admin + chỉnh âm gốc (tab tới) như bàn trộn nhỏ. */
/** Trần chi phí mỗi phiên: đổi được cả khi đang chạy. */
function BudgetField({ c }: { c: AdminController }) {
  useUiLang();
  const cap = c.translation.budgetUsd;
  const spent = c.running ? (c.usage?.estimated_usd ?? 0) : 0;
  const pct = cap > 0 ? Math.min(100, (spent / cap) * 100) : 0;
  return (
    <div className="field budget-field">
      <FieldLabel htmlFor="budget-usd" help={L('Phòng khi quên tắt: tới 80 % trần thì cảnh báo, chạm trần thì tự dừng dịch. Đổi được cả khi đang chạy.', 'In case you forget to stop: warns at 80 % of the cap and stops at the cap. Can be changed while running.')}>
        {L('Trần chi phí mỗi phiên (USD)', 'Cost cap per session (USD)')}
      </FieldLabel>
      <div className="row-tight">
        <input
          id="budget-usd"
          type="number"
          min={0}
          max={100000}
          step={5}
          value={cap}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v >= 0) void c.updateTranslation({ budgetUsd: v });
          }}
          style={{ width: 110 }}
        />
        <span className="muted small">
          {cap > 0
            ? L('Tới 80 % cảnh báo, chạm trần tự dừng. 0 = không giới hạn.', 'Warns at 80 %, stops at the cap. 0 = no limit.')
            : L('Không giới hạn — cẩn thận khi quên tắt.', 'No limit — careful if you forget to stop.')}
        </span>
      </div>
      {c.running && cap > 0 && (
        <div className={`budget-bar ${pct >= 80 ? 'warn' : ''}`} title={`${formatUsd(spent)} / ${formatUsd(cap)}`}>
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

export function MonitorPanel({ c }: { c: AdminController }) {
  const ui = useUiLang();
  const m = c.monitor;
  const voiceActive = c.sessionMode === 'VOICE';
  const tabSuppressed = c.capture?.kind === 'tab' && c.capture.localPlaybackSuppressed;
  const conn = c.monitorConn;
  return (
    <Panel
      title={L('Nghe trong Admin', 'Listen in Admin')}
      icon="headphones"
      className="monitor-panel"
      actions={
        voiceActive ? (
          c.monitorOn ? (
            <button type="button" className="ghost" onClick={() => c.setMonitorOn(false)}><Icon name="stop" size={14} /> {L('Tắt nghe', 'Stop')}</button>
          ) : (
            <button type="button" onClick={() => c.setMonitorOn(true)}><Icon name="headphones" size={14} /> {L('Nghe', 'Listen')}</button>
          )
        ) : null
      }
    >
      <EchoWarning c={c} />
      {voiceActive && (
        <div className="seg listen-mode" role="radiogroup" aria-label={L('Chế độ nghe', 'Listening mode')}>
          <button type="button" role="radio" aria-checked={c.monitorOn} className={c.monitorOn ? 'on' : ''} onClick={() => c.setMonitorOn(true)}>
            <Icon name="headphones" size={14} /> {L('Lồng tiếng', 'Dubbed')}
          </button>
          <button type="button" role="radio" aria-checked={!c.monitorOn} className={!c.monitorOn ? 'on' : ''} onClick={() => c.setMonitorOn(false)}>
            <Icon name="mic" size={14} /> {L('Chỉ âm gốc', 'Original only')}
          </button>
        </div>
      )}
      <div className="mixer">
        <div className="mixer-ch">
          <span className="mixer-label" title={c.dubbing ? L('Mức âm gốc khi đang lồng tiếng', 'Original level while dubbing') : L('Mức âm gốc khi tắt lồng tiếng — được nhớ riêng', 'Original level with dubbing off — remembered separately')}>
            {L('Âm gốc', 'Original')}
          </span>
          {(() => {
            const key = c.dubbing || c.capture?.kind !== 'tab' ? 'original' : 'originalSolo';
            const v = m[key];
            return (
              <>
                <input
                  type="range"
                  className="hslider"
                  min={0}
                  max={1}
                  step={0.01}
                  value={v}
                  onChange={(e) => c.setMonitor({ [key]: Number(e.target.value) })}
                  aria-label={L('Âm lượng âm gốc', 'Original volume')}
                  style={{ ['--pct' as string]: `${v * 100}%` }}
                />
                <span className="mono small">{Math.round(v * 100)}%</span>
              </>
            );
          })()}
        </div>
        <div className="mixer-ch">
          <span className="mixer-label">{L('Giọng dịch', 'Translation')}</span>
          <input
            type="range"
            className="hslider accent"
            min={0}
            max={1.5}
            step={0.01}
            value={m.voice}
            onChange={(e) => c.setMonitor({ voice: Number(e.target.value) })}
            aria-label={L('Âm lượng giọng dịch', 'Translation volume')}
            style={{ ['--pct' as string]: `${(m.voice / 1.5) * 100}%` }}
          />
          <span className="mono small">{Math.round(m.voice * 100)}%</span>
        </div>
        <div className="mixer-side">
          {c.translation.targets.length > 1 && (
            <div className="field">
              <span className="field-label">{L('Ngôn ngữ nghe', 'Language')}</span>
              <select value={c.voiceLang} onChange={(e) => c.setMonitor({ lang: e.target.value })}>
                {c.translation.targets.map((t) => <option key={t} value={t}>{languageName(t, ui)}</option>)}
              </select>
            </div>
          )}
          <Toggle label={L('Tự giảm âm gốc khi có giọng dịch', 'Duck original while translation speaks')} checked={m.duck} onChange={(duck) => c.setMonitor({ duck })} />
          <Toggle label={L('Tự nghe khi bấm Bắt đầu (VOICE)', 'Auto-listen on Start (VOICE)')} checked={m.enabled} onChange={(enabled) => c.setMonitor({ enabled })} />
          {c.capture?.kind === 'mic' && (
            <Toggle label={L('Nghe lại micro (cần tai nghe)', 'Monitor microphone (headphones!)')} checked={m.micMonitor} onChange={(micMonitor) => c.setMonitor({ micMonitor })} />
          )}
        </div>
      </div>
      {voiceActive && <SyncQuick c={c} />}
      <p className="muted small">
        {!voiceActive
          ? L('Giọng dịch chỉ có khi phiên chạy ở chế độ VOICE.', 'Translated voice is only available in VOICE sessions.')
          : !c.monitorOn
            ? L('Bấm Nghe để phát giọng dịch tại máy này.', 'Press Listen to play the translation on this computer.')
            : conn?.conn === 'open'
              ? conn.chunks > 0
                ? L(`Đang phát ${languageName(c.voiceLang, 'vi')}.`, `Playing ${languageName(c.voiceLang, 'en')}.`)
                : L('Đã kết nối, chờ diễn giả nói…', 'Connected, waiting for speech…')
              : L('Đang kết nối…', 'Connecting…')}{' '}
        {c.capture?.kind === 'tab' &&
          (tabSuppressed
            ? L('Tiếng tab nguồn đã được chuyển về đây: kéo “Âm gốc” để chỉnh.', 'The source tab sound now plays here: use “Original” to adjust it.')
            : L('Trình duyệt này không tắt được tiếng tab tại chỗ — hãy chỉnh âm lượng ngay trên tab nguồn.', 'This browser cannot mute the tab locally — adjust volume on the source tab itself.'))}
      </p>
    </Panel>
  );
}

/** Tóm tắt phiên (chỉ đọc) + nút chạy/dừng. Cài đặt nằm ở Bắt đầu và Dịch, không lặp lại ở đây. */
function SessionSummary({ c }: { c: AdminController }) {
  const ui = useUiLang();
  const mode = c.running && c.sessionMode ? c.sessionMode : c.translation.mode;
  return (
    <>
      <dl className="kv">
        <dt>{L('Kiểu dịch', 'Mode')}</dt>
        <dd><b>{modeLabel(mode)}</b></dd>
        <dt>{L('Dịch sang', 'Into')}</dt>
        <dd>{c.translation.targets.map((t) => languageName(t, ui)).join(', ')}</dd>
        <dt>{L('Nhà cung cấp', 'Provider')}</dt>
        <dd>{PROVIDERS[plannedProvider(c)].name}</dd>
        <dt>{L('Nguồn âm thanh', 'Audio source')}</dt>
        <dd>{c.capture ? c.capture.label : c.sourceKind === 'tab' ? L('Tab trình duyệt (chọn khi bắt đầu)', 'Browser tab (picked on start)') : c.sourceKind === 'system' ? L('Âm thanh điện thoại (chọn khi bắt đầu)', 'Phone audio (picked on start)') : L('Micro / mixer', 'Mic / mixer')}</dd>
      </dl>
      <VuMeter c={c} />
      <div className="row-tight">
        {c.running ? (
          <button type="button" className="danger" onClick={() => void c.stop()}><Icon name="stop" size={16} /> {L('Dừng dịch', 'Stop')}</button>
        ) : (
          <>
            <button type="button" className="primary-xl" onClick={() => void c.start()}><Icon name="play" size={16} /> {L('Bắt đầu dịch', 'Start translating')}</button>
            <button type="button" className="ghost" onClick={() => void c.startTestRun()}><Icon name="layers" size={16} /> {L('Chạy thử màn chiếu', 'Test run screen')}</button>
          </>
        )}
      </div>
    </>
  );
}

// ---------------- Tab: Tổng quan ----------------

export function DashboardTab({ c, go, incidents, snooze }: { c: AdminController; go: (tab: string) => void; incidents: Incident[]; snooze: (id: string) => void }) {
  const [sub, setSub] = useSubTab<DashSub>('dashboard', DASH_SUBS);
  const voice = c.translation.mode === 'VOICE' || c.sessionMode === 'VOICE';
  const bad = incidents.some((i) => i.level === 'bad');
  return (
    <>
    <SubTabs<DashSub>
      ariaLabel={L('Mục Tổng quan', 'Dashboard sections')}
      value={sub}
      onChange={setSub}
      tabs={[
        { id: 'live', label: L('Điều khiển trực tiếp', 'Live control'), icon: 'zap', badge: incidents.length ? (bad ? 'bad' : 'warn') : c.running ? 'ok' : null },
        { id: 'screen', label: L('Phiên & màn chiếu', 'Session & screen'), icon: 'layers' },
        ...(voice ? [{ id: 'listen' as const, label: L('Nghe giọng dịch', 'Listen'), icon: 'headphones' as const }] : []),
      ]}
    />
    {sub === 'live' && <LiveConsole c={c} incidents={incidents} snooze={snooze} />}
    {sub === 'listen' && <div className="cols"><MonitorPanel c={c} /></div>}
    {sub === 'screen' && (
    <div className="dash">
      <Panel title={L('Phiên hiện tại', 'Current session')} icon="translate" className="dash-session" actions={<a className="link" href="#/start">{L('Đổi cài đặt', 'Change')}</a>}>
        <SessionSummary c={c} />
      </Panel>
      <Panel
        title={L('Màn chiếu (xem trước)', 'Screen (preview)')}
        icon="layers"
        className="dash-preview"
        actions={
          <button type="button" className="link" onClick={() => go('studio')}>{L('Chỉnh kiểu chữ', 'Edit style')}</button>
        }
      >
        <CaptionStage className="stage backdrop-slide-dark">
          {(scale) => (
            <>
              <MockSlide scale={scale} />
              <CaptionBlock text={c.latest?.translated_text ?? ''} utteranceId={c.latest?.utterance_id} style={c.style} scale={scale} lang={c.latest?.target_lang ?? 'vi'} />
            </>
          )}
        </CaptionStage>
        <p className="muted small">
          {c.latest
            ? L('Câu dịch mới nhất của ngôn ngữ chính, đúng kiểu chữ đang chiếu.', 'Latest primary-language caption, in the live style.')
            : L('Chưa có phụ đề. Bấm “Chạy thử màn chiếu” để xem thử, không tốn phí.', 'No captions yet. Press “Test run screen” to preview for free.')}
        </p>
      </Panel>
      <Panel title={L('Phụ đề trực tiếp', 'Live captions')} icon="activity" className="dash-log">
        <CaptionLog c={c} limit={20} />
      </Panel>
    </div>
    )}
    </>
  );
}

// ---------------- Dịch → Nguồn âm thanh ----------------

function SourcePanels({ c }: { c: AdminController }) {
  return (
    <div className="cols">
      <Panel title={L('Nguồn âm thanh', 'Audio source')} icon="mic">
        <SourceControls c={c} />
      </Panel>
      <Panel title={L('Gợi ý tại hội trường', 'Venue tips')} icon="activity">
        <ul className="tips">
          <li>{L('Nên dùng: ngõ AUX/REC của mixer → sound card USB → laptop. Tiếng sạch, không lẫn loa.', 'Best: mixer AUX/REC out → USB sound card → laptop. Clean signal, no room echo.')}</li>
          <li>{L('Micro laptop thu cả tiếng vang từ loa PA nên dịch kém. Chỉ dùng để thử.', 'A laptop mic picks up PA echo and hurts accuracy. Use it for testing only.')}</li>
          <li>{L('Thanh mức âm nên dao động ở khoảng giữa; chạm đỏ liên tục thì giảm gain ở mixer.', 'Keep the level meter around the middle; lower the mixer gain if it keeps hitting red.')}</li>
          <li>{L('Diễn giả tại chỗ và người nói qua Zoom: nhờ kỹ thuật phối thành một đường ra.', 'On-site and Zoom speakers: ask the tech team to mix them into one output.')}</li>
          <li>{L('Chỉ một nguồn được phát vào phòng; tab Admin thứ hai sẽ bị từ chối.', 'Only one source can stream; a second Admin tab is refused.')}</li>
        </ul>
      </Panel>
      {c.translation.mode === 'VOICE' && <MonitorPanel c={c} />}
    </div>
  );
}

// ---------------- Tab: Dịch ----------------

export function TranslateTab({ c }: { c: AdminController }) {
  const [glossaryDirty, setGlossaryDirty] = useState(false);
  const [sub, setSub] = useSubTab('translate', TRANSLATE_SUBS);

  return (
    <>
    <SubTabs<TranslateSub>
      ariaLabel={L('Mục Dịch', 'Translation sections')}
      value={sub}
      onChange={setSub}
      tabs={[
        { id: 'session', label: L('Kiểu dịch & ngôn ngữ', 'Mode & languages'), icon: 'translate', badge: c.running ? 'ok' : null },
        { id: 'source', label: L('Nguồn âm thanh', 'Audio source'), icon: 'mic', badge: c.capture ? 'ok' : null },
        { id: 'sync', label: L('Đồng bộ giọng – chữ', 'Voice–caption sync'), icon: 'headphones' },
        { id: 'glossary', label: L('Thuật ngữ', 'Glossary'), icon: 'key', badge: glossaryDirty ? 'warn' : null },
      ]}
    />
    {sub === 'source' && <SourcePanels c={c} />}
    {sub === 'sync' && (
      <div className="cols">
        <SyncPanel c={c} />
      </div>
    )}
    <div className="cols">
      {sub === 'session' && <Panel title={L('Phiên dịch', 'Session')} icon="translate">
        <SessionControls c={c} />
        <dl className="kv set-models">
          <dt>{L('Nhà cung cấp', 'Provider')} <Help text={L('Tự chọn theo thứ tự ở khung “Nhà cung cấp” bên cạnh: dòng trên cùng bật và có key được dùng trước.', 'Picked from the order in the “Providers” box: the top enabled row with a key goes first.')} /></dt>
          <dd>{PROVIDERS[plannedProvider(c)].name}{c.status?.providers?.active ? '' : L(' (dự kiến)', ' (planned)')}</dd>
          {c.translation.mode !== 'TEXT' ? (
            <><dt>{L('Model dịch giọng', 'Voice translation model')}</dt><dd><code>{plannedProvider(c) === 'soniox' ? c.status?.models.soniox : c.status?.models.voice}</code></dd></>
          ) : (
            <>
              <dt>{L('Model chép lời', 'Transcription model')}</dt><dd><code>{plannedProvider(c) === 'soniox' ? c.status?.models.soniox : c.status?.models.asr}</code></dd>
              <dt>{L('Model dịch chữ', 'Text translation model')}</dt><dd><code>{c.status?.models.text}</code></dd>
            </>
          )}
        </dl>
      </Panel>}
      {sub === 'session' && <ProvidersPanel c={c} />}
      {sub === 'glossary' && <GlossaryPanel c={c} onDirty={setGlossaryDirty} />}
      {sub === 'session' && (c.translation.mode === 'TEXT' || c.sessionMode === 'TEXT') && <TextModelsPanel c={c} />}
    </div>
    </>
  );
}

// ---------------- Phương án B: máy diễn giả là máy chiếu ----------------

/**
 * Máy Admin dịch (MỘT lần gọi API) và phát chữ qua mạng LAN; máy diễn giả (nối máy chiếu) chỉ hiển thị.
 * Hai cách trên máy diễn giả: (1) trình duyệt Chrome/Edge mở link /pin → cửa sổ phụ đề luôn nổi, không cài gì;
 * (2) app desktop OpenLiva → "Nhận phụ đề từ máy Admin khác" → phụ đề trong suốt phủ lên slide, bấm xuyên qua.
 */
function PresenterScreenPanel({ c }: { c: AdminController }) {
  const lan = c.status?.lan;
  const tok = c.status ? encodeURIComponent(c.status.viewerToken) : '';
  const base = lan?.enabled && lan.address ? `http://${lan.address}:${lan.port}` : null;
  const pin = base ? `${base}/pin/main?token=${tok}` : null;
  const overlay = base ? `${base}/overlay/main?token=${tok}` : null;
  return (
    <Panel title={L('Máy trình chiếu của diễn giả (phương án B)', 'Presenter’s projector laptop (option B)')} icon="layers">
      <p className="muted small">
        {L(
          'Dùng khi máy chiếu nối vào laptop của DIỄN GIẢ chứ không phải máy Admin. Máy Admin vẫn dịch một lần duy nhất; máy diễn giả chỉ nhận chữ qua mạng LAN (vài trăm byte mỗi câu), không gọi API, không cần key. Hai máy phải cùng mạng.',
          'Use when the projector is connected to the PRESENTER’s laptop, not the Admin computer. Admin still translates once; the presenter laptop only receives text over the LAN (a few hundred bytes per sentence) — no API calls, no key. Both must be on the same network.',
        )}
      </p>
      {!base ? (
        <p className="hint">
          {L('Cần bật “Cho điện thoại trong cùng mạng vào xem/nghe” trước.', 'Turn on “Let phones on the same network watch/listen” first.')}{' '}
          <a href="#/audience/qr">{L('Mở Khán giả & QR', 'Open Audience & QR')}</a>
        </p>
      ) : (
        <div className="link-list">
          <div className="link-card">
            <div className="link-meta">
              <strong>{L('Cách 1 — Trình duyệt (không cài gì)', 'Way 1 — Browser (no install)')}</strong>
              <span className="muted small">{L('Mở bằng Chrome/Edge trên máy diễn giả → “Mở phụ đề nổi”: cửa sổ phụ đề luôn nằm trên PowerPoint toàn màn hình. Có nền (tối/sáng/xanh).', 'Open in Chrome/Edge on the presenter laptop → “Open floating captions”: a caption window that stays above full-screen PowerPoint. Has a background (dark/light/green).')}</span>
            </div>
            <code className="link-url" title={pin!}>{pin}</code>
            <div className="link-actions">
              <button type="button" className="ghost" onClick={() => void c.copy(pin!, L('link phụ đề nổi', 'floating-caption link'))}><Icon name="copy" size={16} /> {L('Chép', 'Copy')}</button>
            </div>
          </div>
          <div className="link-card">
            <div className="link-meta">
              <strong>{L('Cách 2 — App desktop OpenLiva (trong suốt)', 'Way 2 — OpenLiva desktop app (transparent)')}</strong>
              <span className="muted small">{L('Cài app trên máy diễn giả → chép link này → biểu tượng khay → “Nhận phụ đề từ máy Admin khác”. Phụ đề trong suốt phủ thẳng lên slide, chuột bấm xuyên qua. Kiểu chữ chỉnh ở Overlay Studio trên máy Admin.', 'Install the app on the presenter laptop → copy this link → tray icon → “Receive captions from another Admin”. Transparent captions right on the slides, click-through. Style them in Overlay Studio on the Admin computer.')}</span>
            </div>
            <code className="link-url" title={overlay!}>{overlay}</code>
            <div className="link-actions">
              <button type="button" className="ghost" onClick={() => void c.copy(overlay!, L('link Overlay cho máy diễn giả', 'presenter Overlay link'))}><Icon name="copy" size={16} /> {L('Chép', 'Copy')}</button>
            </div>
          </div>
        </div>
      )}
      <p className="hint">
        {L(
          'An toàn nhất cho hội nghị: màn hình phụ đề RIÊNG (TV/LED cạnh sân khấu) chạy Overlay từ máy Admin — không đụng vào máy diễn giả, diễn giả đổi laptop giữa chừng cũng không mất phụ đề.',
          'Safest for conferences: a SEPARATE caption screen (TV/LED beside the stage) running the Overlay from the Admin computer — nothing touches the presenter laptop, and swapping laptops mid-session never loses captions.',
        )}
      </p>
    </Panel>
  );
}

// ---------------- Đường dẫn (thẻ con của Khán giả) ----------------

/** Đường dẫn OBS / trang xem / trang nghe, theo ngôn ngữ, máy diễn giả và token — nằm trong "Khán giả & đường dẫn". */
export function LinksContent({ c }: { c: AdminController }) {
  return (
    <div className="stack">
        <Panel title={L('Đường dẫn trên máy này', 'Links on this computer')} icon="link" help={L('Overlay dán vào OBS (Browser Source 1920×1080) hoặc mở toàn màn hình trên máy chiếu. Trang xem / Nghe dành cho người xem trên máy tính. Điện thoại khán giả dùng mã QR.', 'Paste the Overlay into OBS (Browser Source 1920×1080) or open it full-screen on the projector. Watch / Listen are for viewers on a computer. Audience phones use the QR code.')}>
          <div className="link-list">
            {c.links.map((l) => (
              <div key={l.id} className="link-card">
                <div className="link-meta">
                  <strong>{l.label}</strong>
                  <span className="muted small">{l.hint}</span>
                </div>
                <code className="link-url" title={l.url}>{l.url}</code>
                <div className="link-actions">
                  <button type="button" className="ghost" onClick={() => void c.copy(l.url, l.label)}><Icon name="copy" size={16} /> {L('Chép', 'Copy')}</button>
                  <a className="btn ghost" href={l.url} target="_blank" rel="noreferrer"><Icon name="external" size={16} /> {L('Mở', 'Open')}</a>
                </div>
              </div>
            ))}
          </div>
          <p className="hint">
            {L(
              'Overlay: dán vào OBS (Browser Source 1920×1080). Không đưa trang Admin lên máy chiếu. Điện thoại khán giả dùng mã QR ở thẻ “Mã QR”.',
              'Overlay: paste into OBS (Browser Source 1920×1080). Never project the Admin page. Audience phones use the QR in the “QR code” tab.',
            )}{' '}
            <a href="#/audience/qr">{L('Mở thẻ Mã QR', 'Open the QR tab')}</a>
          </p>
        </Panel>
      <PresenterScreenPanel c={c} />
      {c.langLinks.length > 1 && (
        <Panel title={L('Theo từng ngôn ngữ đích', 'Per target language')} icon="translate">
          {c.langLinks.map((l) => (
            <div key={l.lang} className="lang-links-row">
              <strong className="row-tight"><Flag lang={l.lang} size={14} /> {l.name} {l.primary && <span className="muted small">({L('chính', 'primary')})</span>}</strong>
              <div className="row-tight">
                {([['Overlay', l.overlay], [L('Trang xem', 'Watch'), l.watch], [L('Nghe', 'Listen'), l.listen]] as const).map(([label, url]) => (
                  <span key={label} className="link-chip">
                    <span className="chip-label">{label}</span>
                    <button type="button" className="chip-btn" onClick={() => void c.copy(url, `${label} ${l.name}`)} aria-label={`${L('Chép', 'Copy')} ${label} ${l.name}`} title={L('Chép', 'Copy')}><Icon name="copy" size={15} /></button>
                    <a className="chip-btn" href={url} target="_blank" rel="noreferrer" aria-label={`${L('Mở', 'Open')} ${label} ${l.name}`} title={L('Mở', 'Open')}><Icon name="external" size={15} /></a>
                  </span>
                ))}
              </div>
            </div>
          ))}
          <p className="hint">
            {L(
              'Mỗi ngôn ngữ cần một Overlay riêng trong OBS (đường dẫn có &lang=…). Trang xem và trang Nghe có ô chọn ngôn ngữ cho khán giả. Trang Nghe chỉ có tiếng ở chế độ giọng + chữ.',
              'Each language needs its own Overlay in OBS (link with &lang=…). Watch and Listen pages let viewers pick a language. Listen only has sound in voice mode.',
            )}
          </p>
        </Panel>
      )}
        <Panel title={L('Mã bảo vệ đường dẫn (viewer token)', 'Link protection (viewer token)')} icon="key">
          <p>
            {L(
              'Token nằm trong mọi đường dẫn Overlay, Trang xem, Nghe và trong mã QR. Lỡ lộ đường dẫn thì đổi token: mọi màn hình đang mở cần dán lại đường dẫn mới và phải IN LẠI mã QR.',
              'The token is in every Overlay, Watch and Listen link and in the QR. If a link leaks, rotate it: every open screen needs the new link and the QR must be REPRINTED.',
            )}
          </p>
          <button type="button" className="ghost" onClick={() => void c.rotateToken()}><Icon name="refresh" size={16} /> {L('Đổi viewer token', 'Rotate viewer token')}</button>
        </Panel>
    </div>
  );
}


// ---------------- Tab: Chẩn đoán ----------------

export function DiagnosticsTab({ c }: { c: AdminController }) {
  const [level, setLevel] = useState<'all' | 'warn' | 'rate'>('all');
  const u = c.usage;
  const logs = c.logs.filter((l) => level === 'all' || (level === 'rate' ? l.level === 'rate' : l.level === 'warn' || l.level === 'error'));
  return (
    <div className="cols">
      <Panel title={L('API key (xoay vòng khi lỗi)', 'API keys (rotate on failure)')} icon="key">
        <table className="table">
          <thead>
            <tr><th /><th>Key</th><th>{L('Lỗi', 'Errors')}</th><th>{L('Trạng thái', 'Status')}</th></tr>
          </thead>
          <tbody>
            {c.status?.keys.map((k) => (
              <tr key={k.label}>
                <td>{k.active ? <span className="dot ok" title={L('Đang dùng', 'In use')} /> : null}</td>
                <td>{k.label}</td>
                <td>{k.failures}</td>
                <td className="muted small">{k.lastError ?? (k.coolingDownMs ? L('đang nghỉ', 'cooling down') : L('ổn', 'ok'))}</td>
              </tr>
            ))}
            {c.status?.keys.length === 0 && <tr><td colSpan={4} className="muted">{L('Chưa có key trong .env', 'No keys in .env')}</td></tr>}
          </tbody>
        </table>
      </Panel>
      <Panel title={L('Mức dùng phiên này', 'This session')} icon="activity">
        {u ? (
          <dl className="kv">
            <dt>{L('Audio gửi / bỏ qua (im lặng)', 'Audio sent / skipped (silence)')}</dt><dd>{u.audio_seconds_sent} s / {u.audio_seconds_skipped} s</dd>
            <dt>{L('Token Live vào / ra', 'Live tokens in / out')}</dt><dd>{fmtNum(u.live_input_tokens)} / {fmtNum(u.live_output_tokens)}</dd>
            <dt>{L('Lượt dịch chữ', 'Text translations')}</dt><dd>{u.translate_requests}</dd>
            <dt>{L('Token dịch chữ vào / ra', 'Text tokens in / out')}</dt><dd>{fmtNum(u.translate_input_tokens)} / {fmtNum(u.translate_output_tokens)}</dd>
            <dt>{L('Câu không cần dịch', 'Sentences passed through')}</dt><dd>{u.passthrough_segments}</dd>
            <dt>{L('Chi phí ước tính', 'Estimated cost')}</dt><dd><strong>{formatUsd(u.estimated_usd)}</strong></dd>
          </dl>
        ) : <p className="muted">—</p>}
        <p className="muted small">
          {L(
            'Token: số Google trả về. Chi phí: ước tính theo bảng giá paid tier; free tier không tính phí. Xem lịch sử ở thẻ Chi phí & thống kê.',
            'Tokens: as reported by Google. Cost: estimated from paid-tier prices; free tier is not billed. History is in the Cost & usage tab.',
          )}
        </p>
      </Panel>
      <Panel
        title={L('Nhật ký', 'Log')}
        icon="activity"
        className="span-2"
        actions={
          <>
            <Segmented
              value={level}
              onChange={setLevel}
              ariaLabel={L('Lọc nhật ký', 'Filter log')}
              options={[
                { value: 'all', label: L('Tất cả', 'All') },
                { value: 'rate', label: L('Chi phí', 'Cost') },
                { value: 'warn', label: L('Cảnh báo, lỗi', 'Warnings') },
              ]}
            />
            <IconButton icon="copy" label={L('Chép nhật ký', 'Copy log')} onClick={() => void c.copy(logs.map((l) => `${l.level.toUpperCase()} ${l.message}`).join('\n'), L('nhật ký', 'log'))} />
          </>
        }
      >
        <pre className="log">
          {logs.length === 0
            ? '—'
            : logs.map((l, i) => (
                <div key={i} className={`log-line log-${l.level}`}>
                  <span className={`log-badge b-${l.level}`}>{l.level.toUpperCase()}</span>
                  <span className="log-scope">{/^\[([^\]]+)\]/.exec(l.message)?.[1] ?? ''}</span>
                  <span className="log-msg">{l.message.replace(/^\[[^\]]+\]\s*/, '')}</span>
                </div>
              ))}
        </pre>
      </Panel>
      <p className="muted small span-2">{L('Trạng thái phòng', 'Room state')}: {stateLabel(c.state)}.</p>
    </div>
  );
}
