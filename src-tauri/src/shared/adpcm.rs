// IMA ADPCM 4 bit cho giọng dịch tới khán giả (port src/shared/adpcm.ts).
// Khung: [0..1] int16 LE dự đoán đầu khung · [2] chỉ số bước · [3] 1 nếu số mẫu lẻ · [4..] 2 mẫu/byte, nửa thấp trước.

const STEPS: [i32; 89] = [
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411,
    1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const INDEX_ADJ: [i32; 8] = [-1, -1, -1, -1, 2, 4, 6, 8];
pub const ADPCM_HEADER: usize = 4;

#[derive(Default, Clone)]
pub struct AdpcmEncoder {
    pred: i32,
    index: i32,
}

impl AdpcmEncoder {
    pub fn encode(&mut self, samples: &[i16]) -> Vec<u8> {
        let mut out = vec![0u8; ADPCM_HEADER + samples.len().div_ceil(2)];
        out[0..2].copy_from_slice(&(self.pred as i16).to_le_bytes());
        out[2] = self.index as u8;
        out[3] = (samples.len() & 1) as u8;
        let mut pred = self.pred;
        let mut index = self.index;
        for (i, &s) in samples.iter().enumerate() {
            let step = STEPS[index as usize];
            let mut diff = s as i32 - pred;
            let mut code = 0;
            if diff < 0 {
                code = 8;
                diff = -diff;
            }
            let mut delta = step >> 3;
            if diff >= step {
                code |= 4;
                diff -= step;
                delta += step;
            }
            if diff >= step >> 1 {
                code |= 2;
                diff -= step >> 1;
                delta += step >> 1;
            }
            if diff >= step >> 2 {
                code |= 1;
                delta += step >> 2;
            }
            pred = (if code & 8 != 0 { pred - delta } else { pred + delta }).clamp(-32768, 32767);
            index = (index + INDEX_ADJ[(code & 7) as usize]).clamp(0, 88);
            let at = ADPCM_HEADER + (i >> 1);
            out[at] = if i & 1 == 1 { out[at] | ((code as u8) << 4) } else { code as u8 };
        }
        self.pred = pred;
        self.index = index;
        out
    }
}
