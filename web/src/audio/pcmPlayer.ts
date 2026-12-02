// Phát giọng dịch nhận qua WebSocket: nối đuôi các khung bằng AudioBufferSourceNode.
// Dùng chung cho trang /listen và khung "Nghe trong Admin".
//
// Codec (xem src-tauri/src/server/audio/codec.rs):
//   ulaw16 — μ-law 8 bit, 16 kHz (16 KB/s) — mặc định, nhẹ cho Wi-Fi đông người
//   adpcm16 — IMA ADPCM 4 bit, 16 kHz (8 KB/s) — hội trường đông người (src/shared/adpcm.ts)
//   pcm24  — PCM16LE 24 kHz nguyên bản (48 KB/s)
//
// ĐỘ TRỄ SO VỚI DIỄN GIẢ (EVS, như phiên dịch cabin):
//   EVS_tai = L_model (server đo, gửi xuống mỗi 0,5 s — src-tauri/src/server/audio/lag_tracker.rs) + nhịp gộp của server/2
//           + mạng xuống (RTT/2, ping mỗi 2 s — src/shared/clockSync.ts) + Q (hàng chờ ở đây) + trễ loa.
// ĐUỔI TRỄ (src/shared/catchUp.ts): giữ hàng chờ quanh mức mục tiêu (0,3 / 0,5 / 0,8 s):
//   0. Mức đệm TỰ GIÃN theo độ lệch nhịp thực tế của luồng (PlayoutPolicy): model khựng nhiều (nguồn 2×) → đệm dày hơn,
//      hết khựng → co lại. Đệm cố định 0,3 s làm giật ~6 lần/70 s ở nguồn 2× (playerSim.ts (script bản cũ)).
//   1. Rút khoảng lặng giữa câu (giữ lại một nhịp nghỉ) — chỉ phần vượt mức đệm.
//   2. Nói nhanh hơn, GIỮ CAO ĐỘ (WSOLA), CHỈ khi dư thật (> 0,6 s trên mức đệm, dừng khi < 0,15 s), trần 1,10–1,35×.
//      Ngược lại, hàng chờ < 50% mức đệm (model khựng, Wi-Fi chậm) → nói CHẬM 0,9× để phần còn lại kéo dài tới khi giọng
//      mới tới, thay vì im rồi giật (mô phỏng trên dữ liệu thật: giật 2 → 0–1 lần, hàng chờ gần như không đổi).
//   3. Dư quá xa → bỏ phần cũ tại KHOẢNG LẶNG kế tiếp trong hàng chờ, có fade (không cắt giữa từ).
// Thống kê EVS (histogram theo thời gian) được gửi về server mỗi 10 s để lưu cùng phiên.

import { adpcmDecode } from '../../../src/shared/adpcm.ts';
import { TimeStretcher } from '../../../src/shared/timeStretch.ts';
import { PlayoutPolicy, emptyHist, evsBand, evsBin, type EvsBand } from '../../../src/shared/catchUp.ts';
import { CLOCK_PING_MS, ClockSync } from '../../../src/shared/clockSync.ts';

export type AudioCodec = 'ulaw16' | 'adpcm16' | 'pcm24';
/** Mức đệm: nhanh (Wi-Fi tốt) · cân bằng · chắc (Wi-Fi yếu, ít ngắt quãng hơn). */
export type LatencyMode = 'low' | 'balanced' | 'stable';

const RATE: Record<AudioCodec, number> = { ulaw16: 16_000, adpcm16: 16_000, pcm24: 24_000 };
export const TARGET_S: Record<LatencyMode, number> = { low: 0.3, balanced: 0.5, stable: 0.8 };
/** Khung có mức âm dưới ngưỡng này coi là im lặng (Google gửi -120 dBFS khi không có lời). */
const SILENCE_RMS = 0.004; // ≈ -48 dBFS
/** Chờ khoảng lặng để bỏ phần cũ tối đa chừng này; quá thì bỏ ngay tại ranh giới khung (có fade). */
const SKIP_WAIT_MS = 1500;
const FADE_S = 0.03;
/** Số liệu trễ của server cũ hơn chừng này thì bỏ qua (mất kết nối, server cũ không gửi). */
const SERVER_LAG_TTL_MS = 3000;

const ULAW = (() => {
  const t = new Float32Array(256);
  for (let u = 0; u < 256; u++) {
    const x = ~u & 0xff;
    const sign = x & 0x80;
    const exponent = (x >> 4) & 0x07;
    const mantissa = x & 0x0f;
    const s = (((mantissa << 3) + 0x84) << exponent) - 0x84;
    t[u] = (sign ? -s : s) / 32768;
  }
  return t;
})();

interface Scheduled {
  src: AudioBufferSourceNode;
  gain: GainNode;
  start: number;
  end: number;
  silent: boolean;
}

/** Số liệu tích lũy gửi về server (mỗi lần gửi xong thì xóa). */
export interface PlayerStats {
  /** Giây lời đã phát chậm lại (tránh giật). */
  slow_s: number;
  /** Hàng chờ trung bình lúc có lời (giây), lớn nhất. */
  q_avg_s: number;
  q_max_s: number;
  /** Khoảng cách giữa hai gói tới, p95 (ms). */
  gap_p95_ms: number | null;
  /** Histogram EVS theo thời gian có lời (giây mỗi ô, biên ở EVS_EDGES). */
  hist: number[];
  played_s: number;
  /** Giây được rút nhờ nói nhanh. */
  saved_s: number;
  trimmed_s: number;
  skipped_s: number;
  skips: number;
  underruns: number;
  max_evs_s: number;
}

function emptyStats(): PlayerStats {
  return { hist: emptyHist(), played_s: 0, saved_s: 0, trimmed_s: 0, skipped_s: 0, skips: 0, underruns: 0, max_evs_s: 0, slow_s: 0, q_avg_s: 0, q_max_s: 0, gap_p95_ms: null };
}

export class PcmPlayer {
  private readonly ctx: AudioContext;
  private readonly gain: GainNode;
  private nextAt = 0;
  private readonly rate: number;
  private readonly policy: PlayoutPolicy;
  private readonly scheduled: Scheduled[] = [];
  private readonly stretch: TimeStretcher;
  private tempoNow = 1;
  private silenceRunS = 0;
  private skipArmedAt = 0;
  private serverLag = 0;
  private serverLagAt = 0;
  private serverKind: 'drain' | 'est' | 'idle' = 'idle';
  private fadeInNext = false;
  private stats = emptyStats();
  private qSum = 0;
  private gaps: number[] = [];
  private lastArrival = 0;
  private downlinkS = 0;
  private batchS = 0;
  private lastEvs = 0;
  skips = 0;
  chunks = 0;
  underruns = 0;
  /** Giây im lặng đã bỏ để đuổi kịp. */
  droppedSilenceS = 0;
  /** Giây đã rút được nhờ nói nhanh hơn. */
  savedS = 0;
  /** Giây giọng cũ đã bỏ để bắt kịp. */
  skippedS = 0;

  constructor(
    private readonly codec: AudioCodec = 'ulaw16',
    volume = 1,
    mode: LatencyMode = 'low',
  ) {
    this.rate = RATE[codec];
    this.policy = new PlayoutPolicy(TARGET_S[mode]);
    this.stretch = new TimeStretcher(this.rate);
    // iPhone (Safari 16.4+): coi đây là phát media → vẫn có tiếng khi gạt công tắc im lặng.
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = 'playback';
    } catch {
      /* trình duyệt không hỗ trợ */
    }
    this.ctx = new AudioContext({ sampleRate: this.rate, latencyHint: 'interactive' });
    this.gain = this.ctx.createGain();
    this.gain.gain.value = volume;
    this.gain.connect(this.ctx.destination);
    void this.ctx.resume();
  }

  setVolume(v: number): void {
    this.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
  }

  setLatencyMode(mode: LatencyMode): void {
    this.policy.setBase(TARGET_S[mode]);
  }

  /** Mức đệm đang dùng (tự giãn theo độ khựng của luồng). */
  get bufferTargetS(): number {
    return this.policy.target;
  }

  /** Mạng xuống (RTT/2, giây) và nhịp gộp gói của server (giây) — cộng vào EVS. */
  setNetwork(downlinkS: number, batchS = this.batchS): void {
    this.downlinkS = Math.max(0, Math.min(5, downlinkS));
    this.batchS = Math.max(0, Math.min(1, batchS));
  }

  /** Phần trễ trên đường server → loa ngoài hàng chờ: nhịp gộp/2 + mạng xuống. */
  get networkS(): number {
    return this.batchS / 2 + this.downlinkS;
  }

  get hardwareMs(): number {
    return Math.round(this.hwLatency * 1000);
  }

  get jitterS(): number {
    return this.policy.jitter;
  }

  get slowing(): boolean {
    return this.tempoNow < 1;
  }

  /** Server báo độ trễ của model (giây, theo lúc giọng tới server). */
  setServerLag(lagS: number, kind: 'drain' | 'est' | 'idle'): void {
    this.serverLag = Math.max(0, lagS);
    this.serverKind = kind;
    this.serverLagAt = performance.now();
  }

  /** Đang có giọng dịch phát ra (dùng để tự giảm âm gốc). */
  get speaking(): boolean {
    return this.nextAt > this.ctx.currentTime + 0.05;
  }

  private get hwLatency(): number {
    return (this.ctx.baseLatency || 0) + ((this.ctx as AudioContext & { outputLatency?: number }).outputLatency || 0);
  }

  /** Hàng chờ của trình phát (giây giọng đã nhận mà chưa phát) + trễ phần cứng. */
  get latencyS(): number {
    return Math.max(0, this.nextAt - this.ctx.currentTime) + this.hwLatency;
  }

  /** Trễ của model theo server (0 nếu không có số liệu mới). */
  get modelLagS(): number {
    return performance.now() - this.serverLagAt < SERVER_LAG_TTL_MS ? this.serverLag : 0;
  }

  /** EVS tại tai người nghe (giây). */
  get evsS(): number {
    return this.modelLagS + this.networkS + this.latencyS;
  }

  get hasServerLag(): boolean {
    return performance.now() - this.serverLagAt < SERVER_LAG_TTL_MS && this.serverKind !== 'idle';
  }

  get band(): EvsBand {
    return evsBand(this.lastEvs);
  }

  get tempo(): number {
    return this.tempoNow;
  }

  /** Lấy số liệu tích lũy từ lần gọi trước (để gửi về server). */
  takeStats(): PlayerStats {
    const s = this.stats;
    s.q_avg_s = s.played_s > 0 ? Math.round((this.qSum / s.played_s) * 1000) / 1000 : 0;
    s.q_max_s = Math.round(s.q_max_s * 1000) / 1000;
    if (this.gaps.length) {
      const g = [...this.gaps].sort((a, b) => a - b);
      s.gap_p95_ms = Math.round(g[Math.min(g.length - 1, Math.ceil(0.95 * g.length) - 1)]!);
    }
    this.stats = emptyStats();
    this.qSum = 0;
    this.gaps = [];
    return s;
  }

  /** Trả về true nếu vừa bỏ phần giọng cũ để bắt kịp. */
  push(data: ArrayBuffer): boolean {
    let samples = this.decode(data);
    if (samples.length === 0) return false;
    this.chunks++;
    const arrival = performance.now();
    if (this.lastArrival && this.gaps.length < 2000) this.gaps.push(arrival - this.lastArrival);
    this.lastArrival = arrival;
    const now = this.ctx.currentTime;
    const inDur = samples.length / this.rate;
    this.prune(now);
    const silent = rms(samples) < SILENCE_RMS;
    this.policy.onArrival(now, inDur, silent);
    let queued = this.nextAt - now;

    // Hết hàng chờ (mới vào, hoặc luồng khựng): xếp lại ở mức đệm (đã tự giãn) để có chỗ chống giật.
    // Giữ nguyên phần bộ đổi tốc đang giữ (bỏ đi là mất ~50 ms tiếng → nghe "cụt").
    if (queued < 0.02) {
      if (this.chunks > 1 && this.lastWasSpeech) {
        this.noteUnderrun();
        this.policy.onUnderrun();
      }
      this.nextAt = now + this.policy.target;
      queued = this.policy.target;
      this.fadeInNext = true;
    }

    const evs = this.modelLagS + this.networkS + queued + this.hwLatency;
    this.lastEvs = evs;
    const plan = this.policy.plan(evs, queued);
    const target = this.policy.target;
    let skipped = false;

    // 3) Dư quá xa → bỏ phần cũ tại khoảng lặng (ưu tiên khoảng lặng đã có trong hàng chờ, rồi tới khung im lặng này).
    if (plan.skip) {
      this.skipArmedAt ||= performance.now();
      if (this.skipQueued(now, silent || performance.now() - this.skipArmedAt > SKIP_WAIT_MS)) {
        skipped = true;
        this.skipArmedAt = 0;
        queued = Math.max(0, this.nextAt - now);
      }
    } else this.skipArmedAt = 0;

    if (!silent) {
      this.stats.max_evs_s = Math.max(this.stats.max_evs_s, evs);
      this.stats.hist[evsBin(evs)]! += inDur;
      this.stats.played_s += inDur;
      this.qSum += queued * inDur;
      this.stats.q_max_s = Math.max(this.stats.q_max_s, queued);
    }

    if (silent) {
      // Khoảng lặng: trả nốt phần bộ đổi tốc đang giữ, rồi rút bớt im lặng nếu đang dư (giữ một nhịp nghỉ).
      const held = this.stretch.drain();
      if (held.length) this.schedule(held, false);
      this.tempoNow = 1;
      const excess = Math.max(0, this.nextAt - now) - target;
      const keep = Math.max(0, plan.keepPauseS - this.silenceRunS);
      this.silenceRunS += inDur;
      if (plan.trimS > 0 && excess > 0.1) {
        const drop = Math.max(0, Math.min(inDur - keep, excess));
        if (drop > 0) {
          this.droppedSilenceS += drop;
          this.stats.trimmed_s += drop;
          if (drop >= inDur - 0.005) {
            this.lastWasSpeech = false;
            return skipped;
          }
          samples = samples.subarray(0, Math.round((inDur - drop) * this.rate)) as Float32Array<ArrayBuffer>;
        }
      }
      this.schedule(samples, true);
      this.lastWasSpeech = false;
      return skipped;
    }

    // 2) Có lời: nói nhanh hơn (giữ cao độ) khi đang dư; đổi tốc từ từ.
    this.silenceRunS = 0;
    this.tempoNow = plan.tempo;
    const out = this.stretch.process(samples, this.tempoNow);
    const outDur = out.length / this.rate;
    if (this.tempoNow > 1) {
      const saved = Math.max(0, inDur - outDur);
      this.savedS += saved;
      this.stats.saved_s += saved;
    } else if (this.tempoNow < 1) this.stats.slow_s += inDur;
    if (out.length) this.schedule(out, false);
    this.lastWasSpeech = true;
    return skipped;
  }

  private lastWasSpeech = false;

  private noteUnderrun(): void {
    this.underruns++;
    this.stats.underruns++;
  }

  private schedule(samples: Float32Array, silent: boolean): void {
    const buf = this.ctx.createBuffer(1, samples.length, this.rate);
    buf.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    src.connect(g).connect(this.gain);
    const start = Math.max(this.nextAt, this.ctx.currentTime);
    if (this.fadeInNext && !silent) {
      g.gain.setValueAtTime(0, start);
      g.gain.linearRampToValueAtTime(1, start + Math.min(FADE_S, buf.duration));
      this.fadeInNext = false;
    }
    src.start(start);
    const entry: Scheduled = { src, gain: g, start, end: start + buf.duration, silent };
    this.scheduled.push(entry);
    src.onended = () => {
      const i = this.scheduled.indexOf(entry);
      if (i >= 0) this.scheduled.splice(i, 1);
    };
    this.nextAt = entry.end;
  }

  /** Bỏ các khung đã xong khỏi danh sách (onended có thể đến muộn). */
  private prune(now: number): void {
    while (this.scheduled.length && this.scheduled[0]!.end <= now) this.scheduled.shift();
  }

  /**
   * Bỏ phần giọng cũ trong hàng chờ. Cắt tại khung im lặng đầu tiên chưa phát (sạch, không cắt giữa từ);
   * không có thì chỉ cắt khi `force`, tại cuối khung đang phát, có fade-out.
   * Trả true nếu đã cắt.
   */
  private skipQueued(now: number, force: boolean): boolean {
    const upcoming = this.scheduled.filter((s) => s.start > now + 0.02);
    // Khung im lặng sớm nhất còn chưa phát nhưng đã cách đủ xa để giữ lại nhịp hiện tại (≥ 0,15 s).
    let cutAt = upcoming.find((s) => s.silent && s.start > now + 0.15)?.start;
    if (cutAt === undefined) {
      if (!force) return false;
      const playing = this.scheduled.find((s) => s.start <= now && s.end > now);
      cutAt = playing ? playing.end : now + 0.02;
      if (playing && !playing.silent) {
        // Nhỏ dần ở cuối khung đang phát để không "bụp".
        const fadeFrom = Math.max(now, playing.end - FADE_S);
        playing.gain.gain.setValueAtTime(1, fadeFrom);
        playing.gain.gain.linearRampToValueAtTime(0, playing.end);
      }
    }
    let removed = 0;
    for (const s of [...this.scheduled]) {
      if (s.start < cutAt - 1e-6) continue;
      removed += s.end - s.start;
      try {
        s.src.stop();
      } catch {
        /* đã dừng */
      }
      this.scheduled.splice(this.scheduled.indexOf(s), 1);
    }
    if (removed <= 0) return false;
    this.stretch.reset();
    this.tempoNow = 1;
    this.nextAt = Math.max(cutAt, now + 0.02);
    this.fadeInNext = true;
    this.skips++;
    this.skippedS += removed;
    this.stats.skips++;
    this.stats.skipped_s += removed;
    return true;
  }

  /** Dừng mọi khung đã xếp lịch. */
  private flush(): void {
    for (const s of this.scheduled) {
      try {
        s.src.stop();
      } catch {
        /* đã dừng */
      }
    }
    this.scheduled.length = 0;
  }

  private decode(data: ArrayBuffer): Float32Array<ArrayBuffer> {
    if (this.codec === 'adpcm16') {
      const s = adpcmDecode(new Uint8Array(data));
      const out = new Float32Array(s.length);
      for (let i = 0; i < s.length; i++) out[i] = s[i]! / 32768;
      return out;
    }
    if (this.codec === 'ulaw16') {
      const u = new Uint8Array(data);
      const out = new Float32Array(u.length);
      for (let i = 0; i < u.length; i++) out[i] = ULAW[u[i]!]!;
      return out;
    }
    const n = Math.floor(data.byteLength / 2);
    const view = new DataView(data);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 32768;
    return out;
  }

  close(): void {
    this.flush();
    void this.ctx.close();
  }
}

function rms(s: Float32Array): number {
  let e = 0;
  // Lấy mẫu thưa cho nhanh (khung 1 s = 16–24 nghìn mẫu).
  const step = s.length > 4000 ? 4 : 1;
  let n = 0;
  for (let i = 0; i < s.length; i += step) {
    e += s[i]! * s[i]!;
    n++;
  }
  return Math.sqrt(e / Math.max(1, n));
}

export interface VoiceState {
  conn: 'connecting' | 'open' | 'closed' | 'full' | 'denied';
  chunks: number;
  skips: number;
  /** Hàng chờ trình phát hiện tại (giây). */
  latency: number;
  /** Độ trễ so với diễn giả tại tai người nghe (giây); null = server chưa báo (đang nghỉ hoặc server cũ). */
  evs: number | null;
  band: EvsBand;
  /** Tốc độ nói đang dùng để đuổi (1 = bình thường). */
  tempo: number;
}

/** Mã ngẫu nhiên của trình duyệt này (phân biệt từng điện thoại trong thống kê; không định danh người). */
let memId: string | undefined;
function listenerId(): string {
  const make = () => Math.random().toString(36).slice(2, 10);
  try {
    let id = localStorage.getItem('openliva.listenerId');
    if (!id) {
      id = make();
      localStorage.setItem('openliva.listenerId', id);
    }
    return id;
  } catch {
    return (memId ??= make());
  }
}

function deviceKind(): 'mobile' | 'desktop' {
  try {
    return matchMedia('(pointer: coarse)').matches || /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'mobile' : 'desktop';
  } catch {
    return 'desktop';
  }
}

function median(a: number[]): number | null {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)]!;
}

/** Gửi thống kê về server mỗi chừng này. */
const STATS_EVERY_MS = 10_000;

/**
 * Kết nối WS giọng dịch của một ngôn ngữ và phát ra loa, tự nối lại khi rớt mạng.
 * Trả về hàm dừng.
 */
export function connectVoice(opts: {
  url: (codec: AudioCodec) => string;
  codec?: AudioCodec;
  volume?: number;
  latency?: LatencyMode;
  onState?: (s: VoiceState) => void;
  /** Không gửi thống kê về server (khung nghe thử trong Admin — không tính là khán giả). */
  noStats?: boolean;
}): { player: PcmPlayer; stop: () => void } {
  const codec = opts.codec ?? 'ulaw16';
  const player = new PcmPlayer(codec, opts.volume ?? 1, opts.latency ?? 'low');
  let ws: WebSocket | null = null;
  let stopped = false;
  let retry: number | undefined;
  let attempt = 0;
  const report = (conn: VoiceState['conn']) =>
    opts.onState?.({
      conn,
      chunks: player.chunks,
      skips: player.skips,
      latency: player.latencyS,
      evs: player.hasServerLag ? player.evsS : null,
      band: player.band,
      tempo: player.tempo,
    });
  // Đo RTT tới server (ping mỗi 2 s): mạng xuống ≈ RTT/2 (trung vị gần đây) — cộng vào EVS và gửi về thống kê.
  const clock = new ClockSync();
  let rttWindow: number[] = [];
  const ping = () => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping', c: Date.now() }));
  };
  const pingTimer = window.setInterval(ping, CLOCK_PING_MS);
  const sendStats = () => {
    if (opts.noStats || !ws || ws.readyState !== WebSocket.OPEN) return;
    const s = player.takeStats();
    const rtts = rttWindow;
    rttWindow = [];
    if (s.played_s <= 0 && s.skips === 0 && s.underruns === 0) return;
    try {
      ws.send(
        JSON.stringify({
          type: 'stats',
          ...s,
          id: listenerId(),
          dev: deviceKind(),
          codec,
          target_s: Math.round(player.bufferTargetS * 1000) / 1000,
          jitter_s: Math.round(player.jitterS * 1000) / 1000,
          rtt_ms: median(rtts),
          rtt_max_ms: rtts.length ? Math.max(...rtts) : null,
          hw_ms: player.hardwareMs,
          evs_net: true,
        }),
      );
    } catch {
      /* đang đóng */
    }
  };
  const statsTimer = window.setInterval(sendStats, STATS_EVERY_MS);
  const connect = () => {
    report('connecting');
    ws = new WebSocket(opts.url(codec));
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      attempt = 0;
      report('open');
      ping();
    };
    let lastReport = 0;
    ws.onmessage = (ev) => {
      if (typeof ev.data === 'string') {
        try {
          const m = JSON.parse(ev.data) as { type?: string; lag_s?: number; kind?: 'drain' | 'est' | 'idle'; batch_ms?: number; c?: number; s?: number };
          if (m.type === 'lag' && typeof m.lag_s === 'number') {
            player.setServerLag(m.lag_s, m.kind ?? 'est');
            if (typeof m.batch_ms === 'number') player.setNetwork((median(clock.rtts()) ?? 0) / 2000, m.batch_ms / 1000);
          } else if (m.type === 'pong' && typeof m.c === 'number' && typeof m.s === 'number') {
            const smp = clock.add(m.c, m.s, Date.now());
            if (smp) {
              rttWindow.push(smp.rtt);
              player.setNetwork((median(clock.rtts()) ?? 0) / 2000);
            }
          }
        } catch {
          /* bỏ qua */
        }
        return;
      }
      if (!(ev.data instanceof ArrayBuffer)) return;
      player.push(ev.data);
      const now = performance.now();
      if (now - lastReport > 500) {
        lastReport = now;
        report('open');
      }
    };
    ws.onclose = (ev) => {
      if (ev.code === 4401) return report('denied');
      if (ev.code === 4429) report('full');
      else report('closed');
      if (stopped) return;
      attempt++;
      retry = window.setTimeout(connect, Math.min(8000, 500 * 2 ** Math.min(attempt, 4)) * (0.5 + Math.random()));
    };
  };
  connect();
  return {
    player,
    stop: () => {
      sendStats();
      stopped = true;
      window.clearTimeout(retry);
      window.clearInterval(statsTimer);
      window.clearInterval(pingTimer);
      ws?.close();
      player.close();
    },
  };
}
