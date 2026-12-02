import { describe, expect, it } from 'vitest';
import { TimeStretcher, timeStretch } from '../src/shared/timeStretch.ts';

const SR = 16_000;
function tone(seconds: number, hz = 220): Float32Array {
  const x = new Float32Array(Math.round(SR * seconds));
  for (let i = 0; i < x.length; i++) x[i] = 0.5 * Math.sin((2 * Math.PI * hz * i) / SR);
  return x;
}
function pitchHz(y: Float32Array): number {
  let zc = 0;
  for (let i = 1; i < y.length; i++) if (y[i - 1]! < 0 && y[i]! >= 0) zc++;
  return zc / (y.length / SR);
}

describe('TimeStretcher (WSOLA)', () => {
  it.each([1.1, 1.25, 1.35, 2])('tốc %s×: thời lượng đúng 1/tốc, cao độ giữ nguyên', (r) => {
    const x = tone(5);
    const y = timeStretch(x, r, SR);
    expect(x.length / y.length).toBeCloseTo(r, 1);
    expect(Math.abs(pitchHz(y) - 220)).toBeLessThan(4);
  });

  it('1× trả nguyên vẹn, không giữ lại mẫu nào', () => {
    const ts = new TimeStretcher(SR);
    const x = tone(0.2);
    expect(ts.process(x, 1)).toEqual(x);
    expect(ts.heldSamples).toBe(0);
  });

  it('chạy theo luồng từng khung 20 ms, chuyển tốc giữa chừng: tổng thời lượng đúng, không có bước nhảy biên độ', () => {
    const x = tone(6);
    const ts = new TimeStretcher(SR);
    const out: Float32Array[] = [];
    for (let o = 0; o < x.length; o += 320) out.push(ts.process(x.subarray(o, o + 320), o < x.length / 2 ? 1.3 : 1));
    out.push(ts.drain());
    const y = new Float32Array(out.reduce((a, p) => a + p.length, 0));
    let k = 0;
    for (const p of out) {
      y.set(p, k);
      k += p.length;
    }
    expect(y.length).toBeGreaterThan(x.length / 2 / 1.3 + x.length / 2 - 600);
    expect(y.length).toBeLessThan(x.length / 2 / 1.3 + x.length / 2 + 600);
    let maxJump = 0;
    for (let i = 1; i < y.length; i++) maxJump = Math.max(maxJump, Math.abs(y[i]! - y[i - 1]!));
    // Sóng 220 Hz biên độ 0,5: chênh lệch tự nhiên giữa hai mẫu ≤ 0,5·2π·220/16000 ≈ 0,043.
    expect(maxJump).toBeLessThan(0.08);
  });
});
