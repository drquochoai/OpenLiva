// IMA ADPCM 4 bit cho giọng dịch tới khán giả: 16 kHz → 8 KB/s (64 kbit/s), bằng NỬA μ-law 16 kHz,
// vẫn giữ băng rộng 16 kHz (rõ hơn hẳn điện thoại 8 kHz). Dùng khi hội trường đông (hàng trăm–nghìn điện thoại).
//
// Khung tự giải mã được (mất khung không làm hỏng khung sau):
//   [0..1] int16 LE  giá trị dự đoán đầu khung
//   [2]    uint8     chỉ số bước (0..88)
//   [3]    1 nếu số mẫu lẻ (nửa cuối của byte cuối bỏ qua), ngược lại 0
//   [4..]  mỗi byte 2 mẫu 4 bit, nửa thấp trước
// Bộ mã hóa giữ trạng thái giữa các khung (chất lượng liên tục), header ghi trạng thái nên bên nhận không cần đoán.

const STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371,
  408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132,
  7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const INDEX_ADJ = [-1, -1, -1, -1, 2, 4, 6, 8];
export const ADPCM_HEADER = 4;

const clamp16 = (v: number) => (v > 32767 ? 32767 : v < -32768 ? -32768 : v);
const clampIdx = (v: number) => (v < 0 ? 0 : v > 88 ? 88 : v);

export class AdpcmEncoder {
  private pred = 0;
  private index = 0;

  encode(samples: Int16Array): Uint8Array {
    const out = new Uint8Array(ADPCM_HEADER + Math.ceil(samples.length / 2));
    const dv = new DataView(out.buffer);
    dv.setInt16(0, this.pred, true);
    out[2] = this.index;
    out[3] = samples.length & 1;
    let pred = this.pred;
    let index = this.index;
    for (let i = 0; i < samples.length; i++) {
      const step = STEPS[index]!;
      let diff = samples[i]! - pred;
      let code = 0;
      if (diff < 0) {
        code = 8;
        diff = -diff;
      }
      // Lượng tử hóa đúng như bộ giải mã sẽ tái tạo (tránh trôi giữa hai bên).
      let delta = step >> 3;
      if (diff >= step) {
        code |= 4;
        diff -= step;
        delta += step;
      }
      if (diff >= step >> 1) {
        code |= 2;
        diff -= step >> 1;
        delta += step >> 1;
      }
      if (diff >= step >> 2) {
        code |= 1;
        delta += step >> 2;
      }
      pred = clamp16(code & 8 ? pred - delta : pred + delta);
      index = clampIdx(index + INDEX_ADJ[code & 7]!);
      const at = ADPCM_HEADER + (i >> 1);
      out[at] = i & 1 ? out[at]! | (code << 4) : code;
    }
    this.pred = pred;
    this.index = index;
    return out;
  }
}

/** Giải mã một khung → mẫu float -1..1 (trình duyệt) hoặc int16 (kiểm thử). */
export function adpcmDecode(frame: Uint8Array): Int16Array {
  if (frame.length < ADPCM_HEADER) return new Int16Array(0);
  const dv = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  let pred = dv.getInt16(0, true);
  let index = clampIdx(frame[2]!);
  const n = (frame.length - ADPCM_HEADER) * 2 - (frame[3]! & 1);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const b = frame[ADPCM_HEADER + (i >> 1)]!;
    const code = i & 1 ? b >> 4 : b & 0x0f;
    const step = STEPS[index]!;
    let delta = step >> 3;
    if (code & 4) delta += step;
    if (code & 2) delta += step >> 1;
    if (code & 1) delta += step >> 2;
    pred = clamp16(code & 8 ? pred - delta : pred + delta);
    index = clampIdx(index + INDEX_ADJ[code & 7]!);
    out[i] = pred;
  }
  return out;
}
