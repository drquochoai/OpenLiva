// ĐỒNG BỘ ĐỒNG HỒ máy khách ↔ server (kiểu NTP) để đo thời gian MỘT CHIỀU của gói âm thanh qua mạng.
//
// Máy khách gửi {type:'ping', c: c0}; server trả {type:'pong', c: c0, s} (s = giờ server lúc trả lời);
// máy khách nhận lúc c1:
//   RTT    = c1 − c0
//   offset = s − (c0 + c1)/2          (giờ server − giờ máy khách; sai số ≤ RTT/2)
// Lấy offset của mẫu có RTT NHỎ NHẤT trong 30 mẫu gần nhất (mẫu ít bị xếp hàng nhất → chính xác nhất).
// Đổi giờ máy khách → giờ server: t_server = t_client + offset.

export const CLOCK_PING_MS = 2000;
const KEEP = 30;

export interface ClockSample {
  rtt: number;
  offset: number;
  at: number;
}

export class ClockSync {
  private samples: ClockSample[] = [];

  /** Thêm một lượt ping: c0 = lúc gửi, s = giờ server, c1 = lúc nhận (ms). */
  add(c0: number, s: number, c1: number): ClockSample | null {
    const rtt = c1 - c0;
    if (!(rtt >= 0) || rtt > 30_000 || !Number.isFinite(s)) return null;
    const sample = { rtt, offset: s - (c0 + c1) / 2, at: c1 };
    this.samples.push(sample);
    if (this.samples.length > KEEP) this.samples.shift();
    return sample;
  }

  get ready(): boolean {
    return this.samples.length > 0;
  }

  /** Mẫu tốt nhất (RTT nhỏ nhất). */
  private get best(): ClockSample | null {
    let b: ClockSample | null = null;
    for (const s of this.samples) if (!b || s.rtt < b.rtt) b = s;
    return b;
  }

  /** Giờ server − giờ máy khách (ms). */
  get offset(): number {
    return this.best?.offset ?? 0;
  }

  /** RTT gần nhất (ms). */
  get rtt(): number | null {
    return this.samples.at(-1)?.rtt ?? null;
  }

  /** RTT nhỏ nhất (ms) — sai số của offset ≤ một nửa số này. */
  get minRtt(): number | null {
    return this.best?.rtt ?? null;
  }

  /** Các RTT (ms) trong cửa sổ gần đây. */
  rtts(): number[] {
    return this.samples.map((s) => s.rtt);
  }

  toServer(clientMs: number): number {
    return clientMs + this.offset;
  }
}
