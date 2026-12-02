// Bộ lọc khoảng lặng: không gửi khoảng lặng DÀI lên nhà cung cấp
// (Gemini tính 25 token/giây kể cả im lặng). Có tiếng lại → gửi kèm `pre_roll_ms` audio ngay trước đó.

use std::collections::VecDeque;

use bytes::Bytes;

#[derive(Clone, Copy)]
pub struct SilenceGateOptions {
    pub threshold_dbfs: f64,
    pub hangover_ms: f64,
    pub pre_roll_ms: f64,
    pub bytes_per_ms: f64,
}

impl Default for SilenceGateOptions {
    fn default() -> Self {
        SilenceGateOptions { threshold_dbfs: -48.0, hangover_ms: 2000.0, pre_roll_ms: 400.0, bytes_per_ms: 32.0 }
    }
}

pub struct SilenceGate {
    opts: SilenceGateOptions,
    open: bool,
    since_voice_ms: f64,
    pre_roll: VecDeque<Bytes>,
    pre_roll_ms: f64,
    sent_ms: f64,
    skipped_ms: f64,
}

pub struct GateOut {
    pub frames: Vec<Bytes>,
    /// Vừa chuyển sang đóng (báo audioStreamEnd cho nhà cung cấp).
    pub closed: bool,
}

impl SilenceGate {
    pub fn new(opts: SilenceGateOptions) -> Self {
        SilenceGate { opts, open: true, since_voice_ms: 0.0, pre_roll: VecDeque::new(), pre_roll_ms: 0.0, sent_ms: 0.0, skipped_ms: 0.0 }
    }

    pub fn process(&mut self, frame: Bytes) -> GateOut {
        let ms = frame.len() as f64 / self.opts.bytes_per_ms;
        let voiced = frame_dbfs(&frame) >= self.opts.threshold_dbfs;
        if voiced {
            self.since_voice_ms = 0.0;
            if !self.open {
                self.open = true;
                let mut out: Vec<Bytes> = self.pre_roll.drain(..).collect();
                out.push(frame);
                self.skipped_ms -= self.pre_roll_ms;
                self.sent_ms += self.pre_roll_ms + ms;
                self.pre_roll_ms = 0.0;
                return GateOut { frames: out, closed: false };
            }
            self.sent_ms += ms;
            return GateOut { frames: vec![frame], closed: false };
        }
        self.since_voice_ms += ms;
        if self.open && self.since_voice_ms <= self.opts.hangover_ms {
            self.sent_ms += ms;
            return GateOut { frames: vec![frame], closed: false };
        }
        let mut closed = false;
        if self.open {
            self.open = false;
            closed = true;
        }
        self.skipped_ms += ms;
        self.pre_roll.push_back(frame);
        self.pre_roll_ms += ms;
        while self.pre_roll.len() > 1 && self.pre_roll_ms - self.pre_roll[0].len() as f64 / self.opts.bytes_per_ms >= self.opts.pre_roll_ms {
            let f = self.pre_roll.pop_front().unwrap();
            self.pre_roll_ms -= f.len() as f64 / self.opts.bytes_per_ms;
        }
        GateOut { frames: vec![], closed }
    }

    /// (sentMs, skippedMs, open)
    pub fn stats(&self) -> (f64, f64, bool) {
        (self.sent_ms.round(), self.skipped_ms.round(), self.open)
    }
}

/// RMS của khung PCM16LE theo dBFS (im lặng tuyệt đối → -∞).
pub fn frame_dbfs(frame: &[u8]) -> f64 {
    let n = frame.len() / 2;
    if n == 0 {
        return f64::NEG_INFINITY;
    }
    let mut sum = 0.0;
    for c in frame.chunks_exact(2) {
        let v = i16::from_le_bytes([c[0], c[1]]) as f64 / 32768.0;
        sum += v * v;
    }
    let rms = (sum / n as f64).sqrt();
    if rms > 0.0 {
        20.0 * rms.log10()
    } else {
        f64::NEG_INFINITY
    }
}
