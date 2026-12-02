import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  VoiceLagEvent,
  AsrPartialEvent,
  CaptionEvent,
  LogEvent,
  Mode,
  OperatorEvent,
  OverlayStyle,
  RoomState,
  SessionStatusEvent,
  TranslationSettings,
  UsageSnapshot,
  VoiceBuffer,
  AudienceCodec,
  QrCorner,
} from '../../../src/shared/events.ts';
import { PRESETS, defaultStyle } from '../../../src/shared/presets.ts';
import { MAX_TARGETS, languageName } from '../../../src/shared/languages.ts';
import { PROVIDERS, type ProviderFallbackInfo, type ProviderId, type ProviderSettings } from '../../../src/shared/providers.ts';
import { ensureMicPermission, listMicrophones, openSampleStream, startCapture, type CaptureHandle, type SourceKind } from '../audio/capture.ts';
import { setNativeVoice, startNativeVoice, stopNativeVoice } from '../audio/nativeBridge.ts';
import { connectVoice, type PcmPlayer, type VoiceState } from '../audio/pcmPlayer.ts';
import { L, serverError, uiLang } from '../i18n.tsx';
import { useJsonSocket, wsUrl } from '../lib/socket.ts';
import { DEFAULT_HOTKEYS, matchesAccelerator, type HotkeyAction, type HotkeyMap } from '../../../src/shared/hotkeys.ts';

/** Thời gian tạm tắt âm Admin khi nghi vọng; hết thời gian tự bật lại. */
const ECHO_HOLD_MS = 20_000;

// Toàn bộ trạng thái và hành động của trang điều khiển. Các tab chỉ hiển thị và gọi hàm ở đây,
// nên chuyển tab không làm dừng việc thu âm (đặc tả O6: SPA, không unload trang thu).

export interface CustomPreset {
  id: string;
  name: string;
  style: OverlayStyle;
  createdAt: string;
}

export interface StatusResponse {
  room: {
    state: RoomState;
    mode: Mode;
    translation: TranslationSettings;
    startedAt: number | null;
    usage: UsageSnapshot;
    /** Nhà cung cấp đang chạy và dự phòng còn lại. */
    provider?: ProviderId | null;
    fallbacks?: ProviderId[];
    /** Đang chạy nhà cung cấp dự phòng (Admin hiện cảnh báo). */
    providerFallback?: ProviderFallbackInfo | null;
    viewers: number;
    listeners: Record<string, number>;
  };
  keys: { label: string; active: boolean; failures: number; lastError: string | null; coolingDownMs: number }[];
  models: { asr: string; text: string; voice: string; soniox?: string };
  providers?: {
    settings: ProviderSettings;
    keys: Record<ProviderId, number>;
    health?: Record<ProviderId, { usable: number; lastError: string | null }>;
    active: ProviderId | null;
    fallbacks: ProviderId[];
  };
  viewerToken: string;
  style: OverlayStyle;
  customPresets: CustomPreset[];
  lan: { enabled: boolean; controllable?: boolean; error?: string | null; port: number; addresses: string[]; networks?: NetworkInfo[]; address?: string | null };
  audience?: AudienceSettings;
  overlayQr?: { url: string } | null;
  health?: Health;
  appKeys?: number;
  desktop?: { available: boolean; overlayVisible?: boolean; editing?: boolean; displays: { id: number; label: string; primary: boolean }[]; displayId?: number | null; hotkeys?: Record<string, boolean> };
  recording?: { enabled: boolean; sourceAudio: boolean; voiceAudio: boolean; root: string; current: string | null };
  flow?: FlowSettings;
  hotkeys?: HotkeyMap;
  sync?: SyncSettings;
  testMode: { enabled: boolean; warnMinutes: number; stopMinutes: number };
}

export type NetKind = 'wifi' | 'ethernet' | 'tailscale' | 'vpn' | 'virtual' | 'linklocal' | 'other';
export interface NetworkInfo {
  name: string;
  address: string;
  kind: NetKind;
  audienceFriendly: boolean;
}
/** Khớp src-tauri/src/server/store.rs AudienceSettings. */
export interface AudienceSettings {
  address: string | null;
  page: 'listen' | 'watch';
  lang: string | null;
  title: string;
  wifiSsid: string;
  wifiPassword: string;
  wifiSecurity: 'WPA' | 'WEP' | 'nopass';
  overlay: boolean;
  overlayPosition: QrCorner;
  overlaySizePct: number;
  overlayLabel: string;
  codec: AudienceCodec;
}
export const DEFAULT_AUDIENCE: AudienceSettings = {
  address: null,
  page: 'listen',
  lang: null,
  title: '',
  wifiSsid: '',
  wifiPassword: '',
  wifiSecurity: 'WPA',
  overlay: false,
  overlayPosition: 'tr',
  overlaySizePct: 22,
  overlayLabel: 'Quét để nghe dịch',
  codec: 'ulaw16',
};
export interface Health {
  loopLagMs: number;
  rssMb: number;
  uptimeS: number;
  viewers: number;
  listeners: number;
  maxViewers: number;
  maxListeners: number;
  audioOutMbps: number;
  audioDropPct: number;
}

export interface FlowSettings {
  autoStartOnShare: boolean;
  autoStopOnShareEnd: boolean;
  autoShowOverlay: boolean;
}
export const DEFAULT_FLOW: FlowSettings = { autoStartOnShare: true, autoStopOnShareEnd: true, autoShowOverlay: true };
/** Đồng bộ giọng & phụ đề (khớp với server: src-tauri/src/server/store.rs SyncSettings). */
export interface SyncSettings {
  captionDelayMs: number;
  voiceBuffer: VoiceBuffer;
  /** Giọng dịch trễ quá chừng này giây → đồng bộ lại phiên dịch (0 = tắt). */
  resyncLagS: number;
}
export const DEFAULT_SYNC: SyncSettings = { captionDelayMs: 700, voiceBuffer: 'low', resyncLagS: 10 };

export function stateLabel(s: RoomState): string {
  const m: Record<RoomState, [string, string]> = {
    IDLE: ['Chưa chạy', 'Idle'],
    PREPARING: ['Đang chuẩn bị', 'Preparing'],
    READY: ['Sẵn sàng', 'Ready'],
    RUNNING: ['Đang dịch', 'Translating'],
    PAUSED: ['Đã tắt tiếng đầu vào', 'Input muted'],
    STOPPING: ['Đang dừng', 'Stopping'],
    STOPPED: ['Đã dừng', 'Stopped'],
    SOURCE_LOST: ['Mất nguồn âm thanh', 'Audio source lost'],
    GOOGLE_DISCONNECTED: ['Mất kết nối nhà cung cấp, đang nối lại/chuyển dự phòng', 'Provider disconnected, reconnecting/switching'],
    DEGRADED: ['Chạy không ổn định', 'Degraded'],
    FATAL: ['Lỗi', 'Error'],
  };
  return L(...m[s]);
}

export interface LinkItem {
  id: 'overlay' | 'watch' | 'listen' | 'admin';
  label: string;
  hint: string;
  url: string;
}

export interface LangLinks {
  lang: string;
  name: string;
  primary: boolean;
  overlay: string;
  watch: string;
  listen: string;
}

const DEFAULT_TRANSLATION: TranslationSettings = { mode: 'VOICE', targets: ['vi'], sourceLang: 'auto', silenceGate: true, budgetUsd: 50 };

function readPref<T>(key: string, def: T): T {
  try {
    const v = localStorage.getItem(`openliva.${key}`);
    return v === null ? def : (JSON.parse(v) as T);
  } catch {
    return def;
  }
}
function writePref(key: string, v: unknown): void {
  try {
    localStorage.setItem(`openliva.${key}`, JSON.stringify(v));
  } catch {
    /* bỏ qua */
  }
}

export function useAdminController() {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [session, setSession] = useState<SessionStatusEvent | null>(null);
  const [captions, setCaptions] = useState<CaptionEvent[]>([]);
  const [partial, setPartial] = useState('');
  const [usage, setUsage] = useState<UsageSnapshot | null>(null);
  /** Độ trễ dịch đuổi của model theo ngôn ngữ (server gửi mỗi giây ở chế độ VOICE). */
  const [voiceLag, setVoiceLag] = useState<{ lanes: VoiceLagEvent['lanes']; at: number } | null>(null);
  const [logs, setLogs] = useState<LogEvent[]>([]);
  const [style, setStyle] = useState<OverlayStyle>(defaultStyle());
  const [translation, setTranslationState] = useState<TranslationSettings>(DEFAULT_TRANSLATION);
  const [error, setError] = useState<string | null>(null);
  const [livePartial, setLivePartial] = useState<CaptionEvent | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** Lỗi gần nhất trong nhật ký server (cho bảng điều khiển trực tiếp). */
  const [lastError, setLastError] = useState<{ message: string; at: number } | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  }, []);
  const notifyRef = useRef(notify);

  const refreshStatusRef = useRef<() => Promise<unknown>>(async () => undefined);
  const refreshStatus = useCallback(async () => {
    try {
      const r = await fetch('/api/status');
      if (!r.ok) return null;
      const s = (await r.json()) as StatusResponse;
      setStatus(s);
      return s;
    } catch {
      return null;
    }
  }, []);
  refreshStatusRef.current = refreshStatus;

  useEffect(() => {
    void refreshStatus().then((s) => {
      if (!s) return;
      setStyle(s.style);
      const t = s.room.translation;
      // MOCK không còn là "chế độ" lưu lại — chỉ là nút Chạy thử.
      setTranslationState(t.mode === 'MOCK' ? { ...t, mode: 'VOICE' } : t);
    });
    const t = window.setInterval(() => void refreshStatus(), 3000);
    return () => window.clearInterval(t);
  }, [refreshStatus]);

  const lastLocalStyleAt = useRef(0);
  const hotkeyStartRef = useRef<() => void>(() => undefined);
  // Vọng: chỉ là trạng thái TẠM (tự hết sau ECHO_HOLD_MS). Thu đúng MỘT tab thì vọng không thể xảy ra về mặt vật lý → bỏ qua.
  const [echo, setEcho] = useState<{ count: number; kind: 'voice' | 'source'; at: number } | null>(null);
  const captureRef = useRef<CaptureHandle | null>(null);
  const onEvent = useCallback((e: OperatorEvent | { event_type: 'command.error'; message: string; code?: string }) => {
    switch (e.event_type) {
      case 'translation.final':
        setCaptions((c) => [...c.filter((x) => x.utterance_id !== e.utterance_id), e].slice(-80));
        setLivePartial((p) => (p && p.target_lang === e.target_lang ? null : p));
        break;
      case 'translation.partial':
        setLivePartial(e);
        break;
      case 'caption.clear':
        setCaptions([]);
        break;
      case 'asr.partial':
        setPartial((e as AsrPartialEvent).text);
        break;
      case 'asr.final':
        setPartial('');
        break;
      case 'session.status':
        setSession(e);
        break;
      case 'usage.update':
        setUsage(e.usage);
        break;
      case 'voice.lag':
        setVoiceLag({ lanes: e.lanes, at: Date.now() });
        break;
      case 'log':
        setLogs((l) => [...l, e].slice(-400));
        if (e.level === 'error') setLastError({ message: e.message, at: Date.now() });
        break;
      case 'caption.style':
        // Đổi kiểu từ phím tắt / bảng chỉnh nhanh trên màn hình → cập nhật Admin (bỏ qua tiếng vọng của chính lần kéo thả vừa gửi).
        if (Date.now() - lastLocalStyleAt.current > 800) setStyle(e.style);
        break;
      case 'recording.saved':
        notifyRef.current(L('Đã lưu bản ghi phiên (âm thanh + phụ đề SRT)', 'Session recording saved (audio + SRT)'));
        break;
      case 'hotkey':
        if (e.action === 'start') hotkeyStartRef.current();
        break;
      case 'echo.detected': {
        const cap = captureRef.current;
        // Một tab Chrome: chỉ thu tiếng của tab đó → âm Admin phát ra không thể lọt vào. Câu lặp chỉ là video/model nói lại.
        if (cap?.kind === 'tab' && cap.surface === 'browser') break;
        // Lời nguồn lặp lời nguồn (không trùng câu dịch) là tín hiệu yếu → chỉ phản ứng khi lặp dồn dập.
        setEcho((prev) => (e.kind === 'source' && !prev && e.count < 3 ? prev : { count: e.count, kind: e.kind ?? 'voice', at: Date.now() }));
        break;
      }
      case 'command.error':
        setError(serverError({ error: e.message, code: e.code }));
        break;
      case 'provider.active': {
        // Báo ngay (không chờ lượt hỏi trạng thái 3 s): vừa rơi sang nhà cung cấp dự phòng / vừa quay lại.
        const fb = e.fallback;
        if (fb && !fb.manual) {
          notifyRef.current(
            L(
              `⚠ ${PROVIDERS[fb.from].name} lỗi → đã tự chuyển sang ${PROVIDERS[fb.to].name}${fb.toVoiceModel ? ' (model dạng voice, chỉ lấy chữ)' : ''}`,
              `⚠ ${PROVIDERS[fb.from].name} failed → switched to ${PROVIDERS[fb.to].name}${fb.toVoiceModel ? ' (voice model, text only)' : ''}`,
            ),
          );
        }
        void refreshStatusRef.current();
        break;
      }
    }
  }, []);
  const admin = useJsonSocket('/ws/admin', onEvent);

  // ---------------- Nguồn âm thanh ----------------
  const [sourceKind, setSourceKind] = useState<SourceKind>('mic');
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState('');
  const [capture, setCapture] = useState<CaptureHandle | null>(null);
  captureRef.current = capture;
  const [level, setLevel] = useState({ rms: 0, clipping: false, frames: 0 });

  const loadMics = useCallback(async () => {
    try {
      await ensureMicPermission();
      const list = await listMicrophones();
      setMics(list);
      setMicId((cur) => cur || list[0]?.deviceId || '');
    } catch (err) {
      setError(`${L('Không truy cập được micro', 'Cannot access the microphone')}: ${(err as Error).message}`);
    }
  }, []);

  // ---------------- Đồng bộ giọng & phụ đề (lưu trong settings.json trên máy) ----------------
  const sync: SyncSettings = { ...DEFAULT_SYNC, ...status?.sync };
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const syncTimer = useRef<number | undefined>(undefined);
  const updateSync = (patch: Partial<SyncSettings>) => {
    setStatus((st) => (st ? { ...st, sync: { ...DEFAULT_SYNC, ...st.sync, ...patch } } : st));
    // Kéo thanh trượt liên tục → gửi một lần khi dừng tay.
    window.clearTimeout(syncTimer.current);
    syncTimer.current = window.setTimeout(() => {
      void fetch('/api/sync', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }).catch(() => undefined);
    }, 150);
  };

  /** Cài đặt khán giả & QR: lưu xuống server (gõ chữ liên tục → gửi một lần khi dừng tay). */
  const audienceTimer = useRef<number | undefined>(undefined);
  const audiencePatch = useRef<Partial<AudienceSettings>>({});
  const updateAudience = (patch: Partial<AudienceSettings>) => {
    setStatus((st) => (st ? { ...st, audience: { ...DEFAULT_AUDIENCE, ...st.audience, ...patch } } : st));
    audiencePatch.current = { ...audiencePatch.current, ...patch };
    window.clearTimeout(audienceTimer.current);
    audienceTimer.current = window.setTimeout(() => {
      const body = audiencePatch.current;
      audiencePatch.current = {};
      void fetch('/api/audience', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        .then(() => refreshStatus())
        .catch(() => undefined);
    }, 300);
  };

  /** Bật/tắt cổng cho điện thoại khán giả (LAN). Trả về thông báo lỗi nếu có. */
  const setLan = async (enabled: boolean): Promise<string | null> => {
    let err: string | null = null;
    try {
      const r = await fetch('/api/lan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) });
      if (!r.ok) err = ((await r.json()) as { error?: string }).error ?? String(r.status);
    } catch (e) {
      err = (e as Error).message;
    }
    await refreshStatus();
    return err;
  };

  const flow: FlowSettings = { ...DEFAULT_FLOW, ...status?.flow };
  const flowRef = useRef(flow);
  flowRef.current = flow;
  const runningRef = useRef(false);
  /** Đang thay nguồn / mở lại phiên Google (sửa lỗi nhanh): không coi là "dừng". */
  const restartingRef = useRef(false);
  /** Phím tắt toàn hệ thống không được mở hộp chọn tab → hiện nút to "Bấm để chọn tab". */
  const [needsClick, setNeedsClick] = useState(false);
  const updateFlow = async (patch: Partial<FlowSettings>) => {
    setStatus((st) => (st ? { ...st, flow: { ...DEFAULT_FLOW, ...st.flow, ...patch } } : st));
    await fetch('/api/flow', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) }).catch(() => undefined);
  };

  /** Mở nguồn âm thanh. Trả về handle (hoặc null nếu người dùng hủy / lỗi). */
  const startSource = async (): Promise<CaptureHandle | null> => {
    setError(null);
    try {
      const handle = await startCapture({
        kind: sourceKind,
        ...(sourceKind === 'mic' && micId ? { deviceId: micId } : {}),
        // Android, âm thanh điện thoại: app tự hiện phụ đề nổi (trong suốt) đè lên YouTube/app đang dịch.
        ...(sourceKind === 'system' && status ? { overlayUrl: `${location.origin}/overlay/main?token=${encodeURIComponent(status.viewerToken)}&desktop=1` } : {}),
        wsUrl: wsUrl('/ws/source/main'),
        onStats: (s) => setLevel({ rms: s.rms, clipping: s.clipping, frames: s.sentFrames }),
        onLink: (state, attempt) => {
          if (state === 'open') setError(null);
          else
            setError(
              L(
                `Mất kết nối tới server OpenLiva — vẫn giữ nguồn âm thanh, đang nối lại (lần ${attempt})…`,
                `Lost connection to the OpenLiva server — source kept, reconnecting (attempt ${attempt})…`,
              ),
            );
        },
        onEnded: (reason) => {
          setCapture(null);
          setLevel({ rms: 0, clipping: false, frames: 0 });
          if (reason !== 'stopped') setError(reason);
          // Bấm "Dừng chia sẻ" của trình duyệt / rút micro → dừng dịch luôn (chia sẻ và dịch là MỘT việc).
          if (runningRef.current && !restartingRef.current) {
            void fetch('/api/rooms/main/stop', { method: 'POST' }).then(() => refreshStatus());
            notifyRef.current(L('Đã dừng chia sẻ → dừng dịch', 'Sharing ended → translation stopped'));
          }
        },
      });
      setCapture(handle);
      // Áp âm lượng âm gốc đã chọn (chỉ khi trình duyệt đã tắt tiếng tab tại chỗ; micro giữ 0 trừ khi người dùng tăng).
      if (handle.kind === 'tab' && handle.localPlaybackSuppressed) handle.setMonitorVolume(monitorRef.current.originalSolo);
      else if (handle.kind === 'mic') handle.setMonitorVolume(monitorRef.current.micMonitor ? monitorRef.current.original : 0);
      return handle;
    } catch (err) {
      setError((err as Error).message);
      return null;
    }
  };
  const stopSource = () => capture?.stop();
  const vu = useMemo(() => Math.min(100, Math.round(Math.sqrt(level.rms) * 140)), [level.rms]);

  // ---------------- Nghe trong Admin (VOICE) ----------------
  // Hai thanh trượt như bàn trộn: âm gốc (tab tới) và giọng dịch. "Tự giảm âm gốc" hạ âm gốc khi giọng dịch đang nói.
  const [monitor, setMonitorState] = useState(() => ({
    enabled: readPref('monitor.enabled', true),
    lang: null as string | null,
    voice: readPref('monitor.voice', 1),
    original: readPref('monitor.original', 0.35),
    /** Âm gốc khi KHÔNG nghe giọng dịch (tắt lồng tiếng) — nhớ riêng, mặc định 100 % như tab bình thường. */
    originalSolo: readPref('monitor.originalSolo', 1),
    duck: readPref('monitor.duck', true),
    micMonitor: false,
  }));
  const monitorRef = useRef(monitor);
  monitorRef.current = monitor;
  const [monitorConn, setMonitorConn] = useState<VoiceState | null>(null);
  const playerRef = useRef<PcmPlayer | null>(null);
  const [monitorOn, setMonitorOn] = useState(false);

  const setMonitor = (patch: Partial<typeof monitor>) => {
    setMonitorState((m) => {
      const n = { ...m, ...patch };
      writePref('monitor.enabled', n.enabled);
      writePref('monitor.voice', n.voice);
      writePref('monitor.original', n.original);
      writePref('monitor.originalSolo', n.originalSolo);
      writePref('monitor.duck', n.duck);
      return n;
    });
  };

  // ---------------- Phiên dịch ----------------
  const state: RoomState = session?.state ?? status?.room.state ?? 'IDLE';
  const running = ['RUNNING', 'PAUSED', 'PREPARING', 'GOOGLE_DISCONNECTED', 'SOURCE_LOST'].includes(state);
  runningRef.current = running;
  const sessionMode: Mode | null = running ? (session?.mode ?? status?.room.mode ?? null) : null;
  const voiceLang = monitor.lang && translation.targets.includes(monitor.lang) ? monitor.lang : translation.targets[0]!;

  // Chống lặp vọng:
  //  • Chia sẻ cả màn hình/cửa sổ mà trình duyệt không loại trừ được âm Admin → nguy cơ thật, Admin không phát âm thanh.
  //  • Server báo vọng → CHỈ tạm tắt âm Admin ECHO_HOLD_MS rồi TỰ bật lại (không cần bấm gì). Lặp tiếp thì tạm tắt tiếp.
  const echoDetected = echo !== null;
  const echoCount = echo?.count ?? 0;
  const echoGuard = Boolean(capture?.echoRisk) || echoDetected;
  useEffect(() => {
    if (!capture) setEcho(null);
  }, [capture]);
  useEffect(() => {
    if (!echo) return;
    const t = window.setTimeout(() => setEcho(null), ECHO_HOLD_MS);
    return () => window.clearTimeout(t);
  }, [echo]);

  // Android, nguồn "âm thanh điện thoại": giọng dịch phát trong dịch vụ chạy nền của app (trang này bị Android tạm dừng
  // khi bạn sang YouTube) — kèm tự giảm âm YouTube khi có lời. Không phát thêm ở đây (nghe đôi).
  const nativeVoice = capture?.kind === 'system';
  useEffect(() => {
    if (!nativeVoice || !monitorOn || sessionMode !== 'VOICE' || !status) return;
    const tok = encodeURIComponent(status.viewerToken);
    startNativeVoice(wsUrl(`/ws/audio/main/${encodeURIComponent(voiceLang)}?token=${tok}&codec=pcm24`), monitorRef.current.voice, monitorRef.current.duck);
    return () => stopNativeVoice();
  }, [nativeVoice, monitorOn, sessionMode, voiceLang, status?.viewerToken]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (nativeVoice) setNativeVoice({ volume: monitor.voice, duck: monitor.duck });
  }, [nativeVoice, monitor.voice, monitor.duck]);

  // Bật/tắt luồng giọng dịch trong Admin theo phiên VOICE.
  useEffect(() => {
    if (nativeVoice || !monitorOn || echoGuard || sessionMode !== 'VOICE' || !status) return;
    const tok = encodeURIComponent(status.viewerToken);
    const v = connectVoice({
      url: (codec) => wsUrl(`/ws/audio/main/${encodeURIComponent(voiceLang)}?token=${tok}&codec=${codec}`),
      codec: 'pcm24', // máy local: dùng chất lượng gốc
      volume: monitorRef.current.voice,
      latency: syncRef.current.voiceBuffer,
      onState: setMonitorConn,
      noStats: true,
    });
    playerRef.current = v.player;
    return () => {
      v.stop();
      playerRef.current = null;
      setMonitorConn(null);
    };
  }, [nativeVoice, monitorOn, echoGuard, sessionMode, voiceLang, status?.viewerToken]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    playerRef.current?.setVolume(monitor.voice);
  }, [monitor.voice]);
  useEffect(() => {
    playerRef.current?.setLatencyMode(sync.voiceBuffer);
  }, [sync.voiceBuffer]);

  // Hai chế độ nghe: LỒNG TIẾNG (giọng dịch đang bật → âm gốc nhỏ, tự giảm khi có giọng dịch) và ÂM GỐC
  // (tắt giọng dịch → trả âm tab về mức đã nhớ riêng, mặc định 100 %). Mỗi chế độ nhớ mức âm gốc của nó.
  const dubbing = monitorOn && sessionMode === 'VOICE';
  useEffect(() => {
    if (!capture) return;
    const apply = () => {
      const m = monitorRef.current;
      // Chỉ nguy cơ vọng THẬT (chia sẻ cả màn hình không loại trừ được âm Admin) mới tắt âm gốc.
      // Nghi vọng tạm thời chỉ tắt giọng dịch — tiếng tab nguồn vẫn chạy bình thường.
      const allowed = !capture.echoRisk && (capture.kind === 'tab' ? capture.localPlaybackSuppressed : m.micMonitor);
      if (!allowed) return capture.setMonitorVolume(0);
      if (!dubbing) return capture.setMonitorVolume(capture.kind === 'tab' ? m.originalSolo : m.original);
      const ducking = m.duck && playerRef.current?.speaking;
      capture.setMonitorVolume(ducking ? m.original * 0.25 : m.original);
    };
    apply();
    const t = window.setInterval(apply, 120);
    return () => window.clearInterval(t);
  }, [capture, dubbing, monitor.original, monitor.originalSolo, monitor.duck, monitor.micMonitor]);

  const doStart = async (settings: TranslationSettings, test = false): Promise<boolean> => {
    setError(null);
    let ok = false;
    try {
      const r = await fetch(`/api/rooms/main/start${test ? '?test=1' : ''}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(settings),
      });
      ok = r.ok;
      if (!r.ok) setError(serverError((await r.json()) as { error: string; code?: string }));
    } catch (err) {
      setError(`${L('Không gọi được server', 'Cannot reach the server')}: ${(err as Error).message}`);
    }
    void refreshStatus();
    return ok;
  };
  /**
   * BẮT ĐẦU DỊCH = BẮT ĐẦU CHIA SẺ (một việc duy nhất).
   * Nguồn là tab/màn hình → LUÔN mở hộp chọn tab mới (chọn lại tab mỗi lần, không dùng lại tab cũ).
   * Nguồn là micro → mở micro đã chọn. Dịch không bắt đầu được → đóng nguồn luôn, không để chia sẻ "treo".
   */
  const start = async () => {
    if (runningRef.current) return;
    setNeedsClick(false);
    let src = capture;
    if (src && src.kind === 'tab') {
      src.stop();
      src = null;
    }
    if (!src) {
      src = await startSource();
      if (!src) return; // người dùng hủy hộp chọn
    }
    // Bấm Bắt đầu là một thao tác người dùng → trình duyệt cho phép phát âm thanh ngay.
    if (translation.mode === 'VOICE' && monitor.enabled) setMonitorOn(true);
    if (!(await doStart(translation))) src.stop();
  };
  /** Nút chọn nguồn ở mục Nguồn âm thanh: chọn xong là dịch luôn (chia sẻ và dịch là một việc). */
  const pickSource = async () => {
    if (runningRef.current) {
      // Đang dịch mà đổi nguồn: giữ phiên Google, chỉ thay nguồn (server nhận nguồn mới).
      restartingRef.current = true;
      capture?.stop();
      await startSource();
      window.setTimeout(() => (restartingRef.current = false), 1500);
      return;
    }
    await start();
  };
  hotkeyStartRef.current = () => {
    // Phím tắt toàn hệ thống không phải thao tác trên trang → trình duyệt KHÔNG cho mở hộp chọn tab.
    // Micro thì bắt đầu ngay; tab/màn hình → hiện nút to "Bấm để chọn tab", một cú bấm là chạy.
    const act = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive;
    if (sourceKind === 'tab' && act === false) {
      setNeedsClick(true);
      return;
    }
    void start();
  };
  /** Sửa nhanh khi Google trục trặc: đóng và mở lại phiên Google, GIỮ NGUYÊN nguồn đang chia sẻ. */
  const restartSession = async () => {
    if (!runningRef.current || sessionMode === 'MOCK') return;
    restartingRef.current = true;
    try {
      await fetch('/api/rooms/main/stop', { method: 'POST' }).catch(() => undefined);
      const ok = await doStart(translation);
      notify(ok ? L('Đã mở lại phiên Google', 'Google session reopened') : L('Không mở lại được — xem thông báo lỗi', 'Could not reopen — see the error'));
    } finally {
      // Chờ trạng thái mới về rồi mới cho "dừng dịch → dừng chia sẻ" hoạt động lại.
      window.setTimeout(() => (restartingRef.current = false), 3000);
    }
  };
  /**
   * Thử đồng bộ ~25 s: phát đoạn tiếng Anh mẫu (web/public/sync-test.wav) qua Google ở chế độ VOICE,
   * Admin vừa nghe giọng dịch vừa thấy phụ đề → kéo "Phụ đề chờ giọng" cho khớp. Không ghi bản ghi.
   */
  const [syncTest, setSyncTest] = useState<{ until: number } | null>(null);
  const syncTestStop = useRef<(() => void) | null>(null);
  const runSyncTest = async () => {
    if (runningRef.current || syncTest) return;
    capture?.stop(); // chỉ một nguồn được phát vào phòng
    let sample: Awaited<ReturnType<typeof openSampleStream>>;
    try {
      sample = await openSampleStream('/sync-test.wav');
    } catch (err) {
      setError(`${L('Không mở được đoạn mẫu', 'Cannot open the sample')}: ${(err as Error).message}`);
      return;
    }
    let handle: CaptureHandle;
    try {
      handle = await startCapture({ kind: 'mic', stream: sample.stream, wsUrl: wsUrl('/ws/source/main'), onStats: (s) => setLevel({ rms: s.rms, clipping: s.clipping, frames: s.sentFrames }), onEnded: () => undefined });
    } catch (err) {
      sample.close();
      setError((err as Error).message);
      return;
    }
    handle.setMonitorVolume(0);
    setMonitorOn(true); // bấm nút là thao tác người dùng → được phép phát âm thanh
    setSyncTest({ until: Date.now() + sample.durationS * 1000 });
    const finish = () => {
      window.clearTimeout(timer);
      syncTestStop.current = null;
      setSyncTest(null);
      handle.stop();
      sample.close();
      void fetch('/api/rooms/main/stop', { method: 'POST' }).then(() => refreshStatus());
    };
    const timer = window.setTimeout(finish, sample.durationS * 1000);
    syncTestStop.current = finish;
    await doStart({ ...translation, mode: 'VOICE' }, true);
  };
  const stopSyncTest = () => syncTestStop.current?.();

  /** Chạy thử màn chiếu bằng câu mẫu (MOCK): không cần nguồn âm thanh, không gọi Google, không tốn phí. */
  const startTestRun = () => doStart({ ...translation, mode: 'MOCK' });
  const stop = async () => {
    await fetch('/api/rooms/main/stop', { method: 'POST' }).catch(() => undefined);
    void refreshStatus();
  };
  useEffect(() => {
    if (!running) setMonitorOn(false);
  }, [running]);
  // DỪNG DỊCH = DỪNG CHIA SẺ: phiên kết thúc vì bất kỳ lý do gì (nút Dừng, Ctrl+Alt+T, hết trần chi phí, Test Mode,
  // lỗi Google…) → đóng luôn tab/màn hình/micro đang chia sẻ. Trừ lúc đang mở lại phiên để sửa lỗi.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running && !restartingRef.current && !syncTestStop.current) capture?.stop();
    wasRunning.current = running;
  }, [running, capture]);

  const toggleMute = () => admin.send({ type: 'mute', muted: state !== 'PAUSED' });
  const clearCaption = () => {
    admin.send({ type: 'clear-caption' });
    notify(L('Đã xóa phụ đề trên màn chiếu', 'Cleared captions on screen'));
  };
  const sendTestCaption = (text: string) => {
    const t = text.trim();
    if (t) admin.send({ type: 'mock-caption', text: t });
  };

  /** Đổi cấu hình dịch: lưu xuống server ngay (đang chạy thì server chỉ nhận đổi bộ lọc khoảng lặng). */
  const updateTranslation = async (patch: Partial<TranslationSettings>) => {
    const prev = translation;
    const next = { ...translation, ...patch };
    setTranslationState(next);
    try {
      const r = await fetch('/api/translation', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) });
      if (!r.ok) {
        setError(serverError((await r.json()) as { error: string; code?: string }));
        setTranslationState(prev);
      }
    } catch {
      /* server tạm mất: giữ lựa chọn trên giao diện, sẽ gửi kèm khi bấm Bắt đầu */
    }
  };
  const setMode = (mode: Mode) => void updateTranslation({ mode });
  const addTarget = (lang: string) => {
    if (translation.targets.includes(lang) || translation.targets.length >= MAX_TARGETS) return;
    void updateTranslation({ targets: [...translation.targets, lang] });
  };
  const removeTarget = (lang: string) => {
    if (translation.targets.length <= 1) return;
    void updateTranslation({ targets: translation.targets.filter((t) => t !== lang) });
  };
  const makePrimary = (lang: string) => void updateTranslation({ targets: [lang, ...translation.targets.filter((t) => t !== lang)] });

  // ---------------- Overlay style ----------------
  const styleTimer = useRef<number | undefined>(undefined);
  const updateStyle = useCallback(
    (patch: Partial<OverlayStyle> | ((s: OverlayStyle) => Partial<OverlayStyle>)) => {
      lastLocalStyleAt.current = Date.now();
      setStyle((s) => {
        const next = { ...s, ...(typeof patch === 'function' ? patch(s) : patch) };
        window.clearTimeout(styleTimer.current);
        // Gom thay đổi khi kéo thả để không gửi dồn dập lên server.
        styleTimer.current = window.setTimeout(() => admin.send({ type: 'set-style', style: next }), 60);
        return next;
      });
    },
    [admin],
  );
  const customPresets = status?.customPresets ?? [];
  const findPreset = (id: string): OverlayStyle | undefined => PRESETS[id] ?? customPresets.find((p) => p.id === id)?.style;
  const applyPreset = (id: string) => {
    const p = findPreset(id);
    if (p) updateStyle({ ...structuredClone(p), presetId: id });
  };
  const savePreset = async (name: string) => {
    const r = await fetch('/api/presets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, style }) });
    const j = (await r.json()) as { preset?: CustomPreset; error?: string; code?: string };
    if (!r.ok || !j.preset) return setError(serverError(j));
    await refreshStatus();
    updateStyle({ presetId: j.preset.id });
    notify(L(`Đã lưu mẫu “${name}”`, `Saved preset “${name}”`));
  };
  const deletePreset = async (id: string) => {
    const p = customPresets.find((x) => x.id === id);
    if (!p || !confirm(L(`Xóa mẫu “${p.name}”?`, `Delete preset “${p.name}”?`))) return;
    await fetch(`/api/presets/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await refreshStatus();
    notify(L('Đã xóa mẫu', 'Preset deleted'));
  };

  // ---------------- Liên kết ----------------
  // Cùng địa chỉ với trang Admin đang mở: khi dev (5173) Vite phục vụ trang và chuyển WS về server;
  // khi chạy thật (npm start) là 8787.
  const operatorOrigin = location.origin;
  const tok = status ? encodeURIComponent(status.viewerToken) : '';
  const links: LinkItem[] = status
    ? [
        { id: 'overlay', label: 'Overlay', hint: L('OBS Browser Source 1920×1080 (ngôn ngữ chính)', 'OBS Browser Source 1920×1080 (primary language)'), url: `${operatorOrigin}/overlay/main?token=${tok}` },
        { id: 'watch', label: L('Khán giả · mở tab Đọc', 'Audience · Read tab'), hint: L('Trang khán giả (Nghe + Đọc trong một link), mở sẵn tab Đọc phụ đề', 'Audience page (Listen + Read in one link), opens on Read'), url: `${operatorOrigin}/watch/main?token=${tok}` },
        { id: 'listen', label: L('Khán giả · mở tab Nghe', 'Audience · Listen tab'), hint: L('Trang khán giả (Nghe + Đọc trong một link), mở sẵn tab Nghe giọng dịch', 'Audience page (Listen + Read in one link), opens on Listen'), url: `${operatorOrigin}/listen/main?token=${tok}` },
        { id: 'admin', label: 'Admin', hint: L('Trang điều khiển này (chỉ máy này mở được)', 'This control page (this computer only)'), url: `${operatorOrigin}/admin` },
      ]
    : [];
  const langLinks: LangLinks[] = status
    ? translation.targets.map((lang, i) => {
        const q = `token=${tok}&lang=${encodeURIComponent(lang)}`;
        return {
          lang,
          name: languageName(lang, uiLang()),
          primary: i === 0,
          overlay: `${operatorOrigin}/overlay/main?${q}`,
          watch: `${operatorOrigin}/watch/main?${q}`,
          listen: `${operatorOrigin}/listen/main?${q}`,
        };
      })
    : [];
  const copy = async (text: string, what = L('đường dẫn', 'link')) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(L(`Đã chép ${what}`, `Copied ${what}`));
    } catch {
      setError(L('Trình duyệt không cho chép vào clipboard. Hãy chọn và chép thủ công.', 'The browser blocked clipboard access. Select and copy manually.'));
    }
  };
  const rotateToken = async () => {
    if (
      !confirm(
        L(
          'Đổi viewer token? Mọi Overlay/trang xem đang mở (kể cả trong OBS) sẽ mất kết nối và cần dán lại đường dẫn mới.',
          'Rotate the viewer token? Every open Overlay/watch page (including OBS) will disconnect and needs the new link.',
        ),
      )
    )
      return;
    const r = await fetch('/api/viewer-token/rotate', { method: 'POST' });
    if (r.ok) {
      await refreshStatus();
      notify(L('Đã đổi viewer token', 'Viewer token rotated'));
    }
  };

  // ---------------- Phím tắt khi tab Admin đang chọn ----------------
  // (App desktop đăng ký phím tắt toàn hệ thống; khi đó không xử lý lại ở đây để khỏi chạy hai lần.)
  const hotkeys: HotkeyMap = { ...DEFAULT_HOTKEYS, ...status?.hotkeys };
  const hotkeysRef = useRef({ hotkeys, desktop: !!status?.desktop?.available, capturing: false });
  hotkeysRef.current = { hotkeys, desktop: !!status?.desktop?.available, capturing: hotkeysRef.current.capturing };
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const h = hotkeysRef.current;
      if (h.capturing) return;
      const action = (Object.keys(h.hotkeys) as HotkeyAction[]).find((a) => matchesAccelerator(h.hotkeys[a], e));
      if (!action) return;
      if (h.desktop && globalHotkeyOk(action)) return;
      e.preventDefault();
      // Phím bấm là thao tác người dùng → trình duyệt cho mở hộp chọn tab ngay tại đây.
      if (action === 'toggleTranslate' && !runningRef.current) return void startRef.current();
      void fetch(`/api/action/${action}`, { method: 'POST' }).then(() => refreshStatus());
    };
    const globalHotkeyOk = (a: HotkeyAction) => statusRef.current?.desktop?.hotkeys?.[a] === true;
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [refreshStatus]);
  const statusRef = useRef(status);
  statusRef.current = status;
  const setHotkeyCapture = (on: boolean) => {
    hotkeysRef.current.capturing = on;
  };

  const elapsed = useElapsed(running ? (status?.room.startedAt ?? null) : null);
  const primaryCaptions = captions.filter((x) => x.target_lang === translation.targets[0]);

  return {
    status, state, running, sessionMode, elapsed, session,
    captions, partial, livePartial,
    latest: primaryCaptions.at(-1) ?? captions.at(-1),
    usage: usage ?? status?.room.usage ?? null,
    logs, error, setError, toast, notify, refreshStatus, lastError, clearLastError: () => setLastError(null),
    conn: admin.state,
    // nguồn
    sourceKind, setSourceKind, mics, micId, setMicId, loadMics, capture, startSource, pickSource, stopSource, level, vu,
    needsClick, dismissNeedsClick: () => setNeedsClick(false), restartSession,
    audience: { ...DEFAULT_AUDIENCE, ...status?.audience }, updateAudience, setLan,
    flow, updateFlow, hotkeys, setHotkeyCapture,
    sync, updateSync, syncTest, runSyncTest, stopSyncTest, voiceLag,
    // dịch
    translation, mode: translation.mode, setMode, updateTranslation, addTarget, removeTarget, makePrimary,
    start, startTestRun, stop, toggleMute, clearCaption, sendTestCaption,
    // nghe trong admin
    monitor, setMonitor, monitorOn, setMonitorOn, monitorConn, voiceLang, dubbing,
    echoGuard, echoDetected, echoCount, echoKind: echo?.kind ?? null, echoUntil: echo ? echo.at + ECHO_HOLD_MS : 0, clearEcho: () => setEcho(null),
    // overlay
    style, updateStyle, applyPreset, findPreset, customPresets, savePreset, deletePreset,
    // liên kết
    links, langLinks, copy, rotateToken,
  };
}

export type AdminController = ReturnType<typeof useAdminController>;

function useElapsed(since: number | null): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!since) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [since]);
  if (!since) return '';
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
