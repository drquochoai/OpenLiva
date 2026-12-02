// CHÍNH SÁCH ĐUỔI TRỄ của trình phát giọng dịch — theo chuẩn khoảng trễ tai–miệng (EVS) của phiên dịch cabin.
//
// Căn cứ (nghiên cứu EVS của phiên dịch viên hội nghị; AIIC/ISO không quy định một con số giây):
//   • EVS trung bình 2–3 s, thường gặp 1–5 s; quá ~4–5 s trí nhớ ngắn hạn quá tải, bắt đầu sót ý.
//   • Người nói quá nhanh: phiên dịch viên NÉN nội dung (bỏ lặp, từ đệm), không nói nhanh theo.
//   • Dịch máy (IWSLT Simultaneous): mức độ trễ thấp ≤ 2 s, cao ≤ 4 s.
// → Bậc EVS của OpenLiva:  ≤ 3 s TỐT · 3–5 s CHẤP NHẬN · 5–8 s KÉM · > 8 s QUÁ TRỄ.
//
// Công cụ đuổi (từ nhẹ tới mạnh), CHỈ áp lên phần hàng chờ Q vượt mức đệm mục tiêu (phần trễ nằm trong model
// thì trình phát không rút được — server xử lý, xem Room.checkCatchUp):
//   1. Rút khoảng lặng giữa câu (giữ lại tối thiểu một nhịp nghỉ để câu không dính nhau).
//   2. Nói nhanh hơn, GIỮ CAO ĐỘ (WSOLA, src/shared/timeStretch.ts). Trần tốc độ tăng theo bậc EVS:
//      1,10× (khó nhận ra) → 1,20× → 1,30× → 1,35× (vẫn nghe rõ; trên ~1,4× người nghe khó theo kịp).
//      Tốc độ cần để rút phần dư E trong khoảng D giây lời nói: r = 1 / (1 − E/D)  (mỗi giây phát ở tốc r
//      rút được 1 − 1/r giây). D = 4 s.
//   3. Dư quá xa → BỎ phần cũ tại một KHOẢNG LẶNG (không cắt giữa từ), có fade; phụ đề vẫn còn đủ chữ.

export type EvsBand = 'good' | 'ok' | 'poor' | 'bad';

export const EVS_BANDS = { good: 3, ok: 5, poor: 8 } as const;

export function evsBand(evsS: number): EvsBand {
  return evsS <= EVS_BANDS.good ? 'good' : evsS <= EVS_BANDS.ok ? 'ok' : evsS <= EVS_BANDS.poor ? 'poor' : 'bad';
}

/** Trần tốc độ nói theo bậc EVS. */
export const MAX_TEMPO: Record<EvsBand, number> = { good: 1.1, ok: 1.2, poor: 1.3, bad: 1.35 };
/** Phần hàng chờ dư (giây) quá mức này thì bỏ phần cũ tại khoảng lặng kế tiếp. */
export const SKIP_EXCESS_S: Record<EvsBand, number> = { good: 3, ok: 3, poor: 2, bad: 1.2 };
/** Khoảng nghỉ giữ lại tối thiểu khi rút khoảng lặng (giây). */
export const KEEP_PAUSE_S: Record<EvsBand, number> = { good: 0.25, ok: 0.2, poor: 0.15, bad: 0.12 };
/** Muốn rút hết phần dư trong chừng này giây lời nói. */
export const DRAIN_S = 4;
/** Thay đổi tốc độ tối đa mỗi khung (đổi từ từ, tai không nhận ra bước nhảy). */
export const TEMPO_SLEW = 0.04;

export interface CatchUpInput {
  /** EVS ước tính tại tai người nghe (giây) = trễ model + hàng chờ + trễ loa. */
  evsS: number;
  /** Hàng chờ của trình phát (giây). */
  queueS: number;
  /** Mức đệm mục tiêu (giây). */
  targetS: number;
}

export interface CatchUpPlan {
  band: EvsBand;
  /** Tốc độ nói mong muốn cho khung có lời. */
  tempo: number;
  /** Được rút khoảng lặng tối đa bao nhiêu giây (0 = không rút). */
  trimS: number;
  keepPauseS: number;
  /** Cần bỏ phần cũ tại khoảng lặng kế tiếp. */
  skip: boolean;
}

export function planCatchUp({ evsS, queueS, targetS }: CatchUpInput): CatchUpPlan {
  const band = evsBand(evsS);
  const excess = queueS - targetS;
  let tempo = 1;
  if (excess > 0.08) {
    const needed = 1 / (1 - Math.min(0.5, excess / DRAIN_S));
    tempo = Math.min(MAX_TEMPO[band], needed);
    if (tempo < 1.03) tempo = 1;
  }
  return {
    band,
    tempo,
    trimS: excess > 0.06 ? excess : 0,
    keepPauseS: KEEP_PAUSE_S[band],
    skip: excess > SKIP_EXCESS_S[band],
  };
}

/** Đổi tốc từ từ về phía mục tiêu. */
export function slewTempo(current: number, target: number): number {
  if (Math.abs(target - current) <= TEMPO_SLEW) return target;
  return current + Math.sign(target - current) * TEMPO_SLEW;
}

// ---------------- Điều phối phát (đệm tự giãn + đuổi có trễ chuyển trạng thái) ----------------
//
// ĐO 2026-11-13 (playerSim.ts (script bản cũ) trên dữ liệu thật): Gemini gửi khung 250 ms đúng nhịp thời gian thực, nhưng khi
// nguồn nói nhanh (video 2×) model hay KHỰNG: khoảng cách giữa hai khung p90 0,48 s, p99 0,74 s, có lúc 1 s.
// Đệm cố định 0,3 s → hết đệm ~6 lần/70 s, mỗi lần chèn ≥ 0,3 s im = "giật". Tăng tốc ngay khi dư 0,08 s còn tệ hơn:
// nó ăn mất phần đệm chống khựng, đổi tốc 166 lần/70 s ("tốc độ không đều") mà không bớt lần giật nào.
// Cách sửa (giống bộ đệm chống rung của WebRTC):
//   1. Mức đệm TỰ GIÃN theo độ lệch nhịp thực tế: target = max(mức chọn, (max − min độ lệch nhịp, 15 s gần nhất) + 0,15 s) + boost,
//      boost +0,25 s mỗi lần hết đệm (giảm dần 0,02 s mỗi giây), trần 1,5 s. Hết khựng thì tự co lại từ từ.
//   2. Chỉ nói nhanh khi dư THẬT (> 0,6 s trên mức đệm — dữ liệu tới dồn: OpenAI, mạng nối lại), dừng khi còn dư < 0,15 s.
//      Dư nhỏ hơn chỉ rút ở khoảng lặng.

const JITTER_WINDOW_S = 15;
const JITTER_MARGIN_S = 0.15;
const MAX_TARGET_S = 1.5;
const UNDERRUN_BOOST_S = 0.25;
const BOOST_DECAY_PER_S = 0.02;
const CATCH_START_S = 0.6;
const CATCH_STOP_S = 0.15;

/** Chậm lại khi hàng chờ sắp cạn (tỉ lệ so với mức đệm) — xem PlayoutPolicy.plan. */
export interface SlowOptions {
  /** Tốc độ khi chậm lại (1 = tắt). */
  tempo: number;
  /** Bắt đầu chậm khi hàng chờ < below × mức đệm. */
  below: number;
  /** Thôi chậm khi hàng chờ > recover × mức đệm. */
  recover: number;
}
export const DEFAULT_SLOW: SlowOptions = { tempo: 0.9, below: 0.5, recover: 0.9 };

export class PlayoutPolicy {
  private base: number;
  private slowing = false;
  private readonly slow: SlowOptions;
  private devs: { t: number; v: number; seg: number }[] = [];
  private seg = 0;
  private recv = 0;
  private anchor = 0;
  private boost = 0;
  private lastNow = 0;
  private catching = false;
  private jitterS = 0;
  private lastSilentAt = -1e9;
  tempo = 1;

  constructor(baseTargetS: number, slow: Partial<SlowOptions> = {}) {
    this.base = baseTargetS;
    this.slow = { ...DEFAULT_SLOW, ...slow };
  }

  /** Đang nói chậm lại để chờ giọng tới (hàng chờ sắp cạn). */
  get slowingDown(): boolean {
    return this.slowing;
  }

  setBase(s: number): void {
    this.base = s;
  }

  /** Mức đệm hiện dùng (giây). */
  get target(): number {
    return Math.min(MAX_TARGET_S, Math.max(this.base, this.jitterS + JITTER_MARGIN_S) + this.boost);
  }

  /** Biên độ lệch nhịp gần đây (giây). */
  get jitter(): number {
    return this.jitterS;
  }

  /**
   * Một khung `durS` giây vừa tới lúc `now` (giây).
   * Độ lệch nhịp của khung i: dev_i = now_i − (mốc + tổng giây đã nhận trước nó). Phát đều không giật cần đệm
   * ≥ max(dev) − min(dev) trong cửa sổ gần đây (model lúc gửi trước nhịp, lúc khựng — phần gửi trước CHÍNH LÀ đệm cho lần khựng sau).
   * Luồng gửi cả khung im lặng (Gemini) thì mọi khoảng hở là khựng thật; luồng chỉ gửi lúc có lời (OpenAI) thì khoảng hở
   * thường là chỗ nghỉ giữa câu → hở > 0,6 s mở đoạn mới, biên độ tính trong từng đoạn. Im hẳn > 3 s → bắt nhịp lại.
   */
  onArrival(now: number, durS: number, silent = false): void {
    if (silent) this.lastSilentAt = now;
    const continuous = now - this.lastSilentAt < 10;
    if (this.lastNow) this.boost = Math.max(0, this.boost - BOOST_DECAY_PER_S * (now - this.lastNow));
    if (!this.lastNow || now - this.lastNow > 3) {
      this.devs = [];
      this.recv = 0;
      this.anchor = now;
    }
    let dev = now - this.anchor - this.recv;
    const prev = this.devs.at(-1);
    // Luồng chỉ gửi lúc có lời: hở > 0,6 s là chỗ nghỉ giữa câu → đoạn mới (lúc nghỉ trình phát tự xếp lại đệm, không ai nghe thấy).
    if (!continuous && prev && dev - prev.v > 0.6) {
      this.seg++;
      this.anchor = now - this.recv;
      dev = 0;
    }
    this.lastNow = now;
    this.devs.push({ t: now, v: dev, seg: this.seg });
    this.recv += durS;
    while (this.devs.length && this.devs[0]!.t < now - JITTER_WINDOW_S) this.devs.shift();
    // Biên độ lệch nhịp lớn nhất trong từng đoạn.
    const span = new Map<number, [number, number]>();
    for (const d of this.devs) {
      const r = span.get(d.seg);
      if (!r) span.set(d.seg, [d.v, d.v]);
      else {
        if (d.v < r[0]) r[0] = d.v;
        if (d.v > r[1]) r[1] = d.v;
      }
    }
    let spread = 0;
    for (const [lo, hi] of span.values()) spread = Math.max(spread, hi - lo);
    this.jitterS = spread;
  }

  /** Hết đệm (giật): giãn đệm ngay. */
  onUnderrun(): void {
    this.boost = Math.min(0.8, this.boost + UNDERRUN_BOOST_S);
  }

  /** Bắt nhịp lại từ đầu (dừng/nghe lại, đồng bộ lại). */
  resetClock(): void {
    this.lastNow = 0;
  }

  plan(evsS: number, queueS: number): CatchUpPlan {
    const target = this.target;
    const band = evsBand(evsS);
    const excess = queueS - target;
    if (!this.catching && excess > CATCH_START_S) this.catching = true;
    else if (this.catching && excess < CATCH_STOP_S) this.catching = false;
    // Hàng chờ sắp cạn (model khựng, mạng chậm) → nói chậm lại một chút để phần còn lại kéo dài tới khi giọng mới tới,
    // thay vì phát hết rồi im (giật). Có trễ chuyển trạng thái để không đổi tốc liên tục.
    const S = this.slow;
    if (this.catching || S.tempo >= 1) this.slowing = false;
    else if (!this.slowing && queueS < target * S.below) this.slowing = true;
    else if (this.slowing && queueS > target * S.recover) this.slowing = false;
    const want = this.catching ? Math.min(MAX_TEMPO[band], 1 / (1 - Math.min(0.5, excess / DRAIN_S))) : this.slowing ? S.tempo : 1;
    this.tempo = slewTempo(this.tempo, want > 1 && want < 1.03 ? 1 : want);
    return {
      band,
      tempo: this.tempo,
      trimS: excess > 0.1 ? excess : 0,
      keepPauseS: KEEP_PAUSE_S[band],
      skip: excess > SKIP_EXCESS_S[band],
    };
  }
}

// ---------------- Thống kê EVS (histogram theo thời gian) ----------------

/** Biên các ô histogram EVS (giây): ô i chứa [EDGES[i-1], EDGES[i]). Ô cuối: ≥ 15 s. */
export const EVS_EDGES = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 10, 12, 15] as const;

export function evsBin(evsS: number): number {
  for (let i = 0; i < EVS_EDGES.length; i++) if (evsS < EVS_EDGES[i]!) return i;
  return EVS_EDGES.length;
}

export function emptyHist(): number[] {
  return new Array(EVS_EDGES.length + 1).fill(0);
}

/** Phân vị từ histogram theo thời gian (giây), lấy biên trên của ô (ước lượng thận trọng). */
export function histPercentile(hist: number[], p: number): number | null {
  const total = hist.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i]!;
    if (acc >= (p / 100) * total) return i < EVS_EDGES.length ? EVS_EDGES[i]! : 15;
  }
  return 15;
}

/** Ô i của histogram: [lo, hi) giây (ô cuối ≥ 15 s, coi như tới 20 s). */
function binRange(i: number): [number, number] {
  return [i === 0 ? 0 : EVS_EDGES[i - 1]!, i < EVS_EDGES.length ? EVS_EDGES[i]! : 20];
}

/** Phân vị từ histogram, NỘI SUY tuyến tính trong ô (chính xác hơn lấy biên trên). */
export function histPercentileInterp(hist: number[], p: number): number | null {
  const total = hist.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  const want = (p / 100) * total;
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    const h = hist[i]!;
    if (h > 0 && acc + h >= want) {
      const [lo, hi] = binRange(i);
      return Math.round((lo + ((want - acc) / h) * (hi - lo)) * 100) / 100;
    }
    acc += h;
  }
  return binRange(hist.length - 1)[1];
}

/** Tỉ lệ thời gian EVS ≤ `x` giây bất kỳ (nội suy trong ô). */
export function histShareInterp(hist: number[], x: number): number | null {
  const total = hist.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    const [lo, hi] = binRange(i);
    if (x >= hi) acc += hist[i]!;
    else {
      if (x > lo) acc += (hist[i]! * (x - lo)) / (hi - lo);
      break;
    }
  }
  return acc / total;
}

/** Tỉ lệ thời gian EVS ≤ `limitS` (limit phải là một biên ô). */
export function histShareBelow(hist: number[], limitS: number): number | null {
  const total = hist.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  const idx = EVS_EDGES.indexOf(limitS as (typeof EVS_EDGES)[number]);
  if (idx < 0) return null;
  let acc = 0;
  for (let i = 0; i <= idx; i++) acc += hist[i]!;
  return acc / total;
}
