// Cầu nối tới app Android (window.OpenLivaNative — chỉ có khi trang Admin chạy TRONG app OpenLiva Android).
// Dùng cho nguồn "Âm thanh điện thoại": app tự thu âm thanh đang phát (YouTube, trình duyệt…) và gửi thẳng vào
// /ws/source — trang này chỉ ra lệnh và hiện mức âm. Phụ đề nổi đè lên app khác cũng do app lo.
// Xem src-tauri/gen/android/app/src/main/java/vn/openliva/app/NativeBridge.kt.

import { useSyncExternalStore } from 'react';
import { L } from '../i18n.tsx';
import type { CaptureHandle, CaptureStats } from './capture.ts';

interface NativeMsg {
  type: string;
  [k: string]: unknown;
}

interface NativeObject {
  postMessage(data: string): void;
  onmessage: ((ev: MessageEvent<string>) => void) | null;
}

const native: NativeObject | undefined = typeof window !== 'undefined' ? (window as unknown as { OpenLivaNative?: NativeObject }).OpenLivaNative : undefined;

export const hasNative = !!native;

export interface NativeCaps {
  /** Android 10+: thu được âm thanh của app khác. */
  systemAudio: boolean;
  /** Đã cho phép "Hiển thị trên ứng dụng khác" (phụ đề nổi). */
  overlayPermission: boolean;
  running: boolean;
  overlayVisible: boolean;
  /** Lần bật phụ đề nổi gần nhất bị chặn vì thiếu quyền. */
  overlayNeedsPermission: boolean;
  /** Giọng dịch đang phát ngay trên điện thoại này (dịch vụ chạy nền). */
  voicePlaying: boolean;
}

const listeners = new Set<(m: NativeMsg) => void>();
let caps: NativeCaps = { systemAudio: false, overlayPermission: false, running: false, overlayVisible: false, overlayNeedsPermission: false, voicePlaying: false };
const capsSubs = new Set<() => void>();
const setCaps = (patch: Partial<NativeCaps>) => {
  caps = { ...caps, ...patch };
  capsSubs.forEach((f) => f());
};

if (native) {
  native.onmessage = (ev) => {
    let m: NativeMsg;
    try {
      m = JSON.parse(ev.data) as NativeMsg;
    } catch {
      return;
    }
    if (m.type === 'caps') {
      setCaps({
        systemAudio: m.systemAudio === true,
        overlayPermission: m.overlayPermission === true,
        running: m.running === true,
        overlayVisible: m.overlayVisible === true,
        ...(m.overlayPermission === true ? { overlayNeedsPermission: false } : {}),
      });
    } else if (m.type === 'overlay') {
      setCaps({ overlayVisible: m.visible === true, ...(m.needPermission === true ? { overlayNeedsPermission: true } : {}) });
    } else if (m.type === 'capture.started') {
      setCaps({ running: true });
    } else if (m.type === 'voice') {
      setCaps({ voicePlaying: m.playing === true });
    } else if (m.type === 'capture.ended') {
      setCaps({ running: false, overlayVisible: false, voicePlaying: false });
    }
    listeners.forEach((l) => l(m));
  };
  sendNative('caps');
}

export function sendNative(cmd: string, extra: Record<string, unknown> = {}): void {
  native?.postMessage(JSON.stringify({ cmd, ...extra }));
}

function onNative(fn: (m: NativeMsg) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Khả năng của app Android (cập nhật khi app báo lại, ví dụ vừa cấp quyền trong Cài đặt). */
export function useNativeCaps(): NativeCaps {
  return useSyncExternalStore(
    (f) => {
      capsSubs.add(f);
      return () => capsSubs.delete(f);
    },
    () => caps,
  );
}

export function getNativeCaps(): NativeCaps {
  return caps;
}

/**
 * Giọng dịch phát trong dịch vụ chạy nền của app (vẫn nghe khi đang ở YouTube); duck = tự giảm âm app khác khi có lời.
 * Gọi lại với url khác để đổi ngôn ngữ.
 */
export const startNativeVoice = (url: string, volume: number, duck: boolean) => sendNative('voice.start', { url, volume, duck });
export const setNativeVoice = (patch: { volume?: number; duck?: boolean }) => sendNative('voice.set', patch);
export const stopNativeVoice = () => sendNative('voice.stop');

export const setNativeOverlay = (visible: boolean) => sendNative(visible ? 'overlay.show' : 'overlay.hide');
export const openOverlayPermission = () => sendNative('overlay.permission');

/**
 * Thu âm thanh điện thoại. Android hiện hộp thoại "chia sẻ"; người dùng từ chối → Promise bị từ chối kèm lý do.
 * Handle giống micro/tab: stop() kết thúc và gọi onEnded('stopped').
 */
export function startNativeCapture(opts: {
  wsUrl: string;
  /** Trang phụ đề nổi; có thì app tự hiện phụ đề đè lên app khác khi bắt đầu (nếu đã có quyền). */
  overlayUrl?: string;
  onStats: (s: CaptureStats) => void;
  onEnded: (reason: string) => void;
  onLink?: (state: 'open' | 'reconnecting', attempt: number) => void;
}): Promise<CaptureHandle> {
  if (!native) return Promise.reject(new Error(L('Chỉ có trong app OpenLiva trên Android.', 'Only available in the OpenLiva Android app.')));
  return new Promise<CaptureHandle>((resolve, reject) => {
    let started = false;
    let ended = false;
    const handle: CaptureHandle = {
      label: L('Âm thanh điện thoại (YouTube, web…)', 'Phone audio (YouTube, web…)'),
      kind: 'system',
      stop: () => sendNative('capture.stop'),
      // Âm gốc do chính YouTube/app nguồn phát ra loa — OpenLiva không phát lại.
      setMonitorVolume: () => undefined,
      localPlaybackSuppressed: false,
      surface: null,
      // App loại trừ âm thanh do chính OpenLiva phát (giọng dịch) khỏi bản thu → không lặp vọng.
      echoRisk: false,
    };
    const off = onNative((m) => {
      switch (m.type) {
        case 'capture.started':
          started = true;
          resolve(handle);
          break;
        case 'capture.level':
          opts.onStats({ rms: Number(m.rms) || 0, clipping: m.clipping === true, track: 'live', sentFrames: Number(m.frames) || 0 });
          break;
        case 'capture.link':
          opts.onLink?.(m.state === 'open' ? 'open' : 'reconnecting', Number(m.attempt) || 0);
          break;
        case 'capture.ended': {
          if (ended) return;
          ended = true;
          off();
          const reason = typeof m.reason === 'string' ? m.reason : 'stopped';
          if (started) opts.onEnded(reason);
          else reject(new Error(reason === 'stopped' ? L('Đã hủy.', 'Cancelled.') : reason));
          break;
        }
      }
    });
    sendNative('capture.start', { ws: opts.wsUrl, overlay: opts.overlayUrl ?? null });
  });
}
