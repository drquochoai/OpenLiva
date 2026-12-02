// Đổi tốc độ nói mà GIỮ NGUYÊN cao độ (WSOLA — Waveform Similarity Overlap-Add), chạy theo luồng từng khung.
//
// Vì sao không dùng AudioBufferSourceNode.playbackRate: nó tua nhanh như băng cát-xét → giọng cao lên
// (1,12× ≈ +2 nửa cung, 1,3× ≈ +4,5 nửa cung, nghe như "chuột chip"). WSOLA cắt tín hiệu thành các đoạn 40 ms,
// bỏ bớt phần giữa các đoạn và nối lại ở chỗ dạng sóng khớp nhất → nhanh hơn mà cao độ, âm sắc không đổi.
//
// Tham số theo SoundTouch (cấu hình cho tiếng nói): đoạn 40 ms, chồng mép 8 ms, tìm chỗ khớp trong 15 ms.
// Không dùng thư viện SoundTouch (LGPL).
//
// Cách dùng: một TimeStretcher cho một luồng tiếng; gọi process(khung, tốc độ) cho từng khung theo thứ tự.
// tempo ≈ 1 → trả lại nguyên vẹn (sau khi nối mép phần còn giữ), không thêm độ trễ.
// tempo < 1 → nói CHẬM lại, giữ cao độ: dùng khi hàng chờ sắp cạn để kéo dài phần còn lại thay vì im (như WebRTC NetEQ).

export class TimeStretcher {
  private readonly seq: number;
  private readonly ov: number;
  private readonly seek: number;
  /** Mẫu vào chưa xử lý. */
  private buf = new Float32Array(0);
  /** Mép cuối của đoạn vừa phát (dài `ov`), chờ nối chồng với đoạn kế. */
  private mid: Float32Array | null = null;
  private skipFrac = 0;

  constructor(sampleRate: number, opts: { seqMs?: number; overlapMs?: number; seekMs?: number } = {}) {
    this.seq = Math.round(((opts.seqMs ?? 40) / 1000) * sampleRate);
    this.ov = Math.max(8, Math.round(((opts.overlapMs ?? 8) / 1000) * sampleRate));
    this.seek = Math.max(2, Math.round(((opts.seekMs ?? 15) / 1000) * sampleRate));
  }

  /** Số mẫu đang giữ lại bên trong (độ trễ thêm do bộ đổi tốc). */
  get heldSamples(): number {
    return this.buf.length + (this.mid?.length ?? 0);
  }

  process(input: Float32Array, tempo: number): Float32Array {
    if (!(Math.abs(tempo - 1) > 0.001)) return this.drain(input);
    this.buf = concat(this.buf, input);
    const pieces: Float32Array[] = [];
    const { seq, ov, seek } = this;
    const nominal = (seq - ov) * tempo;
    while (this.buf.length >= seek + seq) {
      const off = this.mid ? this.bestOffset(this.buf) : 0;
      const seg = this.buf.subarray(off, off + seq);
      const piece = new Float32Array(seq - ov);
      if (this.mid) {
        crossfade(this.mid, seg, piece);
        piece.set(seg.subarray(ov, seq - ov), ov);
      } else piece.set(seg.subarray(0, seq - ov));
      this.mid = seg.slice(seq - ov, seq);
      pieces.push(piece);
      const step = nominal + this.skipFrac;
      const skip = Math.floor(step);
      this.skipFrac = step - skip;
      this.buf = this.buf.subarray(Math.min(skip, this.buf.length));
    }
    // Giữ buffer gọn (subarray giữ cả mảng gốc).
    this.buf = this.buf.slice();
    return concat(...pieces);
  }

  /** Trả hết phần đang giữ (nối mép êm) + `input` nguyên tốc. Gọi khi chuyển về 1× hoặc gặp khoảng lặng. */
  drain(input: Float32Array = new Float32Array(0)): Float32Array {
    if (!this.mid && this.buf.length === 0) return input;
    const rest = concat(this.buf, input);
    const mid = this.mid;
    this.buf = new Float32Array(0);
    this.mid = null;
    this.skipFrac = 0;
    if (!mid) return rest;
    if (rest.length < this.ov) return concat(mid, rest);
    const off = rest.length >= this.seek + this.ov ? this.bestOffset(rest, mid) : 0;
    const tail = rest.subarray(off);
    const head = new Float32Array(this.ov);
    crossfade(mid, tail, head);
    return concat(head, tail.subarray(this.ov));
  }

  reset(): void {
    this.buf = new Float32Array(0);
    this.mid = null;
    this.skipFrac = 0;
  }

  /** Vị trí trong [0, seek) mà dạng sóng khớp nhất với mép `mid` (tương quan chuẩn hóa). */
  private bestOffset(buf: Float32Array, mid: Float32Array = this.mid!): number {
    const { ov, seek } = this;
    const limit = Math.min(seek, buf.length - ov);
    let best = 0;
    let bestScore = -Infinity;
    const score = (o: number) => {
      let c = 0;
      let e = 1e-9;
      for (let i = 0; i < ov; i += 2) {
        const x = buf[o + i]!;
        c += mid[i]! * x;
        e += x * x;
      }
      return c / Math.sqrt(e);
    };
    // Dò thô bước 2 rồi tinh lại ±1: nhẹ CPU cho điện thoại.
    for (let o = 0; o < limit; o += 2) {
      const s = score(o);
      if (s > bestScore) {
        bestScore = s;
        best = o;
      }
    }
    for (const o of [best - 1, best + 1]) {
      if (o < 0 || o >= limit) continue;
      const s = score(o);
      if (s > bestScore) {
        bestScore = s;
        best = o;
      }
    }
    return best;
  }
}

/** Đổi tốc cả một đoạn (dùng cho script đo và kiểm thử). */
export function timeStretch(samples: Float32Array, tempo: number, sampleRate: number): Float32Array {
  const ts = new TimeStretcher(sampleRate);
  return concat(ts.process(samples, tempo), ts.drain());
}

function crossfade(a: Float32Array, b: Float32Array, out: Float32Array): void {
  const n = out.length;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    out[i] = a[i]! * (1 - t) + b[i]! * t;
  }
}

function concat(...parts: Float32Array[]): Float32Array<ArrayBuffer> {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Float32Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
