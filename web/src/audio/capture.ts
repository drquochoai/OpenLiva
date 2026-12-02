// M01/M02/M03 — chọn nguồn, thu âm trong trình duyệt và gửi PCM16 mono 16 kHz lên server qua WebSocket.

import { L } from '../i18n.tsx';
import { CLOCK_PING_MS, ClockSync } from '../../../src/shared/clockSync.ts';

/** system = âm thanh đang phát trên điện thoại (chỉ app Android, xem nativeBridge.ts). */
export type SourceKind = 'mic' | 'tab' | 'system';

export interface CaptureStats {
  rms: number;
  clipping: boolean;
  track: 'live' | 'ended' | 'muted' | 'none';
  sentFrames: number;
}

export interface CaptureHandle {
  label: string;
  kind: SourceKind;
  stop(): void;
  /**
   * Âm lượng nghe lại âm GỐC trên máy Admin (0–1). Với nguồn tab, trình duyệt đã tắt tiếng của chính tab đó
   * (suppressLocalAudioPlayback), nên đây là nút chỉnh âm tab tới. Với micro mặc định 0 (tránh hú/vọng).
   */
  setMonitorVolume(v: number): void;
  /** Tab có thật sự bị tắt tiếng tại chỗ không (Chrome/Edge hỗ trợ; trình duyệt khác thì không). */
  localPlaybackSuppressed: boolean;
  /** Loại bề mặt đã chia sẻ: 'browser' (một tab), 'window' (cửa sổ), 'monitor' (cả màn hình); micro: null. */
  surface: 'browser' | 'window' | 'monitor' | null;
  /**
   * NGUY CƠ LẶP VỌNG: chia sẻ cả màn hình/cửa sổ thì hệ điều hành thu MỌI âm thanh máy phát ra — kể cả âm thanh
   * do chính trang Admin phát (âm gốc, giọng dịch) → bị dịch lại → lặp mãi. Tai nghe không giúp được (thu từ bên trong).
   * true khi trình duyệt KHÔNG loại trừ được âm thanh của chính trang Admin.
   */
  echoRisk: boolean;
}

/**
 * Thu âm thanh tab/màn hình cần getDisplayMedia: có trên Chrome/Edge máy tính, KHÔNG có trong WebView của app
 * Android/iOS. Hỏi tính năng chứ không hỏi hệ điều hành — trình duyệt nào hỗ trợ thì tự hiện lựa chọn.
 */
export const canCaptureTab = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

export async function listMicrophones(): Promise<MediaDeviceInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'audioinput');
}

/** Xin quyền micro một lần để trình duyệt trả về tên thiết bị. */
export async function ensureMicPermission(): Promise<void> {
  const s = await navigator.mediaDevices.getUserMedia({ audio: true });
  s.getTracks().forEach((t) => t.stop());
}

async function openStream(kind: SourceKind, deviceId?: string): Promise<MediaStream> {
  if (kind === 'mic') {
    return navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        channelCount: 1,
        // Tắt xử lý của trình duyệt: hội trường/mixer cần tín hiệu gốc.
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  }
  // Tab YouTube/Meet/Zoom web: người dùng phải chọn tab và bật "Chia sẻ âm thanh của thẻ".
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    // suppressLocalAudioPlayback: tab nguồn không tự phát ra loa nữa; Admin tự phát lại với âm lượng chỉnh được.
    // restrictOwnAudio: khi chia sẻ cả màn hình/cửa sổ, Chrome bỏ âm thanh do CHÍNH trang Admin phát ra (chống lặp vọng).
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: true, restrictOwnAudio: true } as MediaTrackConstraints,
    // Gợi ý Chrome mở sẵn mục "Thẻ Chrome" (an toàn nhất: chỉ thu âm thanh của đúng một tab).
    ...({ preferCurrentTab: false, selfBrowserSurface: 'exclude', systemAudio: 'include', surfaceSwitching: 'include' } as object),
  } as DisplayMediaStreamOptions);
  if (stream.getAudioTracks().length === 0) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error(
      L(
        'Nguồn đã chọn KHÔNG có âm thanh. Hãy chọn một thẻ (tab) trình duyệt và bật "Chia sẻ âm thanh của thẻ". Cửa sổ ứng dụng (ví dụ Zoom desktop) thường không có âm thanh — dùng loopback ảo.',
        'The selected source has NO audio. Pick a browser tab and enable "Share tab audio". App windows (e.g. Zoom desktop) usually carry no audio — use a virtual loopback device.',
      ),
    );
  }
  return stream;
}

/**
 * Đoạn mẫu thử đồng bộ: phát file âm thanh vào một luồng (KHÔNG ra loa) để dùng như nguồn thu.
 * Thêm `tailS` giây im lặng để Google nói nốt câu cuối. Trả về luồng và tổng thời lượng.
 */
export async function openSampleStream(url: string, tailS = 6): Promise<{ stream: MediaStream; durationS: number; close: () => void }> {
  const ctx = new AudioContext();
  const buf = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
  const dest = ctx.createMediaStreamDestination();
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(dest);
  src.start();
  return {
    stream: dest.stream,
    durationS: buf.duration + tailS,
    close: () => {
      dest.stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}

export async function startCapture(opts: {
  /** Trang phụ đề nổi (chỉ nguồn system trên Android). */
  overlayUrl?: string;
  kind: SourceKind;
  deviceId?: string;
  wsUrl: string;
  onStats: (s: CaptureStats) => void;
  onEnded: (reason: string) => void;
  /** Kết nối tới server rớt/có lại (server khởi động lại, laptop ngủ dậy…): micro/tab vẫn giữ, tự nối lại. */
  onLink?: (state: 'open' | 'reconnecting', attempt: number) => void;
  /** Luồng có sẵn (đoạn mẫu thử đồng bộ) thay cho micro/tab. */
  stream?: MediaStream;
}): Promise<CaptureHandle> {
  if (opts.kind === 'system' && !opts.stream) {
    const { startNativeCapture } = await import('./nativeBridge.ts');
    return startNativeCapture({ wsUrl: opts.wsUrl, ...(opts.overlayUrl ? { overlayUrl: opts.overlayUrl } : {}), onStats: opts.onStats, onEnded: opts.onEnded, ...(opts.onLink ? { onLink: opts.onLink } : {}) });
  }
  const stream = opts.stream ?? (await openStream(opts.kind === 'system' ? 'mic' : opts.kind, opts.deviceId));
  const audioTrack = stream.getAudioTracks()[0]!;
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  await ctx.audioWorklet.addModule('/pcm-worklet.js');
  const src = ctx.createMediaStreamSource(new MediaStream([audioTrack]));
  const node = new AudioWorkletNode(ctx, 'pcm-capture', { numberOfInputs: 1, numberOfOutputs: 0 });
  src.connect(node);
  // Nghe lại âm gốc tại máy Admin (mặc định: tab 100% — như khi chưa chia sẻ; micro 0% — tránh hú).
  // Trình duyệt không hỗ trợ tắt tiếng tab tại chỗ thì tab vẫn tự kêu → không phát thêm (tránh nghe đôi).
  const aset = audioTrack.getSettings() as { suppressLocalAudioPlayback?: boolean; restrictOwnAudio?: boolean };
  const suppressed = opts.kind === 'tab' && aset.suppressLocalAudioPlayback === true;
  const surface = opts.kind === 'tab' ? (((stream.getVideoTracks()[0]?.getSettings() as { displaySurface?: string } | undefined)?.displaySurface ?? 'monitor') as 'browser' | 'window' | 'monitor') : null;
  // Một tab: chỉ thu âm của tab đó → âm Admin phát ra không lọt vào. Màn hình/cửa sổ: an toàn chỉ khi Chrome xác nhận restrictOwnAudio.
  const echoRisk = surface !== null && surface !== 'browser' && aset.restrictOwnAudio !== true;
  const monitor = ctx.createGain();
  monitor.gain.value = suppressed ? 1 : 0;
  src.connect(monitor).connect(ctx.destination);

  // Đồng bộ đồng hồ với server (kiểu NTP) để server đo được thời gian gói đi qua mạng lên (docs/LATENCY.md).
  const clock = new ClockSync();
  const inputMs = Math.round((ctx.baseLatency || 0) * 1000);
  const onWsMessage = (ev: MessageEvent) => {
    if (typeof ev.data !== 'string') return;
    try {
      const m = JSON.parse(ev.data) as { type?: string; c?: number; s?: number };
      if (m.type === 'pong' && typeof m.c === 'number' && typeof m.s === 'number') clock.add(m.c, m.s, Date.now());
    } catch {
      /* bỏ qua */
    }
  };
  const ping = () => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping', c: Date.now() }));
  };
  let ws = new WebSocket(opts.wsUrl);
  ws.binaryType = 'arraybuffer';
  ws.addEventListener('message', onWsMessage);
  ws.addEventListener('open', ping, { once: true });
  const pingTimer = window.setInterval(ping, CLOCK_PING_MS);
  let sentFrames = 0;
  let lastStateSent = 0;
  let stopped = false;
  let attempt = 0;
  let retryTimer: number | undefined;

  const stats = (): CaptureStats => ({
    rms: 0,
    clipping: false,
    track: audioTrack.readyState === 'ended' ? 'ended' : audioTrack.muted ? 'muted' : 'live',
    sentFrames,
  });

  // Khung 40 ms = 25 lần/s: gom mức âm, báo giao diện tối đa ~10 lần/s (đồng hồ VU không cần nhanh hơn).
  let statRms = 0;
  let statClip = false;
  let lastStatAt = 0;
  node.port.onmessage = (ev: MessageEvent<{ pcm: ArrayBuffer; rms: number; clipping: boolean }>) => {
    const { pcm } = ev.data;
    statRms = Math.max(statRms, ev.data.rms);
    statClip ||= ev.data.clipping;
    const rms = statRms;
    const clipping = statClip;
    if (ws.readyState === WebSocket.OPEN) {
      // Áp lực ngược: bỏ khung nếu mạng nội bộ nghẽn bất thường thay vì dồn bộ nhớ.
      let sentAt = 0;
      if (ws.bufferedAmount < 256_000) {
        ws.send(pcm);
        sentFrames++;
        sentAt = Date.now();
      }
      const now = performance.now();
      if (now - lastStateSent > 250) {
        lastStateSent = now;
        // ct = lúc gửi khung vừa rồi, đổi sang giờ server → server tính mạng lên = lúc nhận − ct.
        const clk = sentAt && clock.ready ? { ct: Math.round(clock.toServer(sentAt)), rtt: clock.rtt, in_ms: inputMs } : {};
        ws.send(JSON.stringify({ type: 'source.state', rms, clipping, track: stats().track, ...clk }));
      }
    }
    const t = performance.now();
    if (t - lastStatAt >= 100) {
      lastStatAt = t;
      opts.onStats({ ...stats(), rms, clipping });
      statRms = 0;
      statClip = false;
    }
  };

  const stop = (reason = 'stopped') => {
    if (stopped) return;
    stopped = true;
    try {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'source.state', rms: 0, clipping: false, track: 'ended' }));
    } catch {
      /* bỏ qua */
    }
    window.clearTimeout(retryTimer);
    window.clearInterval(pingTimer);
    ws.close();
    node.disconnect();
    src.disconnect();
    void ctx.close();
    stream.getTracks().forEach((t) => t.stop());
    opts.onEnded(reason);
  };

  audioTrack.addEventListener('ended', () =>
    stop(L('Nguồn âm thanh đã kết thúc (tab/micro bị đóng hoặc ngừng chia sẻ).', 'The audio source ended (tab/mic closed or sharing stopped).')),
  );
  // Rớt kết nối giữa chừng: GIỮ micro/tab, tự nối lại (lùi dần tới 5 s, không giới hạn số lần) — không bắt
  // operator chọn lại tab giữa hội nghị. Chỉ dừng hẳn khi đã có nguồn khác (4409).
  const onClose = (e: CloseEvent) => {
    if (stopped) return;
    if (e.code === 4409) return stop(L('Đã có một nguồn khác đang phát.', 'Another source is already streaming.'));
    attempt++;
    opts.onLink?.('reconnecting', attempt);
    retryTimer = window.setTimeout(() => {
      if (stopped) return;
      ws = new WebSocket(opts.wsUrl);
      ws.binaryType = 'arraybuffer';
      ws.addEventListener('message', onWsMessage);
      ws.addEventListener('open', () => {
        attempt = 0;
        ping();
        opts.onLink?.('open', 0);
      });
      ws.addEventListener('close', onClose);
    }, Math.min(5000, 300 * 2 ** Math.min(attempt, 5)));
  };

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', () => reject(new Error(L('Không kết nối được WebSocket nguồn audio', 'Could not connect the audio source WebSocket'))), { once: true });
  }).catch((err: unknown) => {
    stop('error');
    throw err;
  });
  ws.addEventListener('close', onClose);

  return {
    label: audioTrack.label || (opts.kind === 'mic' ? 'Micro' : 'Tab'),
    kind: opts.kind,
    stop: () => stop(),
    setMonitorVolume: (v) => monitor.gain.setTargetAtTime(Math.max(0, Math.min(1.5, v)), ctx.currentTime, 0.05),
    localPlaybackSuppressed: suppressed,
    surface,
    echoRisk,
  };
}
