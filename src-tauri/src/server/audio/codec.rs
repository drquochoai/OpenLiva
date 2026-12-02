// Mã hóa giọng dịch cho người nghe.
//   pcm24  : PCM16LE 24 kHz nguyên bản = 48 KB/s
//   ulaw16 : G.711 μ-law, hạ mẫu 16 kHz = 16 KB/s (mặc định)
//   adpcm16: IMA ADPCM 4 bit 16 kHz     =  8 KB/s (hội trường đông)

use crate::shared::adpcm::AdpcmEncoder;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum AudioCodec {
    Pcm24,
    Ulaw16,
    Adpcm16,
}

pub const AUDIO_CODECS: [AudioCodec; 3] = [AudioCodec::Ulaw16, AudioCodec::Adpcm16, AudioCodec::Pcm24];

impl AudioCodec {
    pub fn parse(s: &str) -> Option<AudioCodec> {
        match s {
            "pcm24" => Some(AudioCodec::Pcm24),
            "ulaw16" => Some(AudioCodec::Ulaw16),
            "adpcm16" => Some(AudioCodec::Adpcm16),
            _ => None,
        }
    }
    pub fn bytes_per_sec(self) -> f64 {
        match self {
            AudioCodec::Pcm24 => 48_000.0,
            AudioCodec::Ulaw16 => 16_000.0,
            AudioCodec::Adpcm16 => 8_000.0,
        }
    }
}

pub fn encode(codec: AudioCodec, pcm24: &[u8], adpcm: &mut AdpcmEncoder) -> Vec<u8> {
    match codec {
        AudioCodec::Pcm24 => pcm24.to_vec(),
        AudioCodec::Adpcm16 => adpcm.encode(&downsample24to16(pcm24)),
        AudioCodec::Ulaw16 => downsample24to16(pcm24).iter().map(|&s| ulaw_encode_sample(s as i32)).collect(),
    }
}

pub fn read_i16le(b: &[u8]) -> Vec<i16> {
    b.chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect()
}

/// 24 kHz → 16 kHz (3:2) có lọc thông thấp 3 điểm.
pub fn downsample24to16(pcm: &[u8]) -> Vec<i16> {
    let src = read_i16le(pcm);
    let n = src.len() as i64;
    if n == 0 {
        return vec![];
    }
    let out_len = (n * 2 / 3) as usize;
    let at = |i: i64| src[i.clamp(0, n - 1) as usize] as f64;
    let smooth = |i: i64| (at(i - 1) + 2.0 * at(i) + at(i + 1)) / 4.0;
    (0..out_len)
        .map(|j| {
            let pos = j as f64 * 1.5;
            let i = pos.floor() as i64;
            let f = pos - i as f64;
            crate::util::js_round(smooth(i) * (1.0 - f) + smooth(i + 1) * f) as i16
        })
        .collect()
}

const BIAS: i32 = 0x84;
const CLIP: i32 = 32635;

pub fn ulaw_encode_sample(sample: i32) -> u8 {
    let mut s = sample.clamp(-32768, 32767);
    let sign = if s < 0 { 0x80 } else { 0 };
    if sign != 0 {
        s = -s;
    }
    if s > CLIP {
        s = CLIP;
    }
    s += BIAS;
    let mut exponent = 7;
    let mut mask = 0x4000;
    while (s & mask) == 0 && exponent > 0 {
        exponent -= 1;
        mask >>= 1;
    }
    let mantissa = (s >> (exponent + 3)) & 0x0f;
    (!(sign | (exponent << 4) | mantissa) & 0xff) as u8
}
