// Đo độ trễ giọng dịch so với lời nguồn.
// Nguồn và giọng ra được chia khung 20 ms; khung "có tiếng" cộng dồn thành tiến độ (giây lời nói).
// Trễ = khi diễn giả dừng, giọng dịch còn nói thêm bao lâu (drain); giữa câu thì khớp tiến độ hai bên (fit).

use std::collections::VecDeque;

const FRAME_MS: f64 = 20.0;
const OUT_SPEECH_DB: f64 = -45.0;
const HISTORY_FRAMES: usize = 15_000;
const OUT_ONSET_GAP_MS: f64 = 300.0;
const ONSET_MAX_MS: f64 = 15_000.0;

#[derive(Clone, Copy, Debug)]
pub struct LagTuning {
    pub min_pause_ms: f64,
    pub out_gap_ms: f64,
    pub early_wait_ms: f64,
    pub fit_window_ms: f64,
    pub fit_max_lag_ms: f64,
    pub fit_min_speech_s: f64,
    pub fit_smoothness: f64,
}

impl Default for LagTuning {
    fn default() -> Self {
        LagTuning { min_pause_ms: 450.0, out_gap_ms: 800.0, early_wait_ms: 3000.0, fit_window_ms: 20_000.0, fit_max_lag_ms: 15_000.0, fit_min_speech_s: 3.0, fit_smoothness: 0.01 }
    }
}

/// Giữ nguyên cách bản JS lấy mẫu (bước 2 mẫu) để số đo khớp với dữ liệu cũ.
fn frame_db(pcm: &[u8], from: usize, to: usize) -> f64 {
    let mut e = 0.0;
    let mut n = 0usize;
    let mut i = from;
    while i < to {
        let p = i * 2;
        if p + 1 >= pcm.len() {
            break;
        }
        let v = i16::from_le_bytes([pcm[p], pcm[p + 1]]) as f64 / 32768.0;
        e += v * v;
        n += 1;
        i += 2;
    }
    10.0 * (e / n.max(1) as f64 + 1e-12).log10()
}

#[derive(Default)]
pub struct ProgressHistory {
    pub total: f64,
    pub last: f64,
    times: VecDeque<f64>,
    progress: VecDeque<f64>,
}

impl ProgressHistory {
    pub fn add(&mut self, at: f64) {
        self.total += FRAME_MS / 1000.0;
        self.last = at;
        self.times.push_back(at);
        self.progress.push_back(self.total);
        if self.times.len() > HISTORY_FRAMES + 2000 {
            self.times.drain(..2000);
            self.progress.drain(..2000);
        }
    }

    pub fn at(&self, t: f64) -> f64 {
        let tm = &self.times;
        if tm.is_empty() {
            return 0.0;
        }
        if t < tm[0] {
            return self.progress[0] - FRAME_MS / 1000.0;
        }
        if t >= tm[tm.len() - 1] {
            return self.total;
        }
        // phần tử cuối cùng <= t
        let idx = tm.partition_point(|&x| x <= t);
        self.progress[idx - 1]
    }

    pub fn first_after(&self, t: f64) -> Option<f64> {
        let tm = &self.times;
        if tm.is_empty() || tm[tm.len() - 1] <= t {
            return None;
        }
        let idx = tm.partition_point(|&x| x <= t);
        Some(tm[idx] - FRAME_MS)
    }
}

pub struct SourceActivity {
    pub hist: ProgressHistory,
    floor_db: f64,
    threshold_dbfs: f64,
    sample_rate: f64,
}

impl SourceActivity {
    pub fn new(threshold_dbfs: f64, sample_rate: f64) -> Self {
        SourceActivity { hist: ProgressHistory::default(), floor_db: -70.0, threshold_dbfs, sample_rate }
    }
    pub fn speech_s(&self) -> f64 {
        self.hist.total
    }
    pub fn last_speech_at(&self) -> f64 {
        self.hist.last
    }
    pub fn push(&mut self, pcm: &[u8], now: f64) {
        let per = (self.sample_rate * FRAME_MS / 1000.0).round() as usize;
        let frames = (pcm.len() / 2) / per;
        for f in 0..frames {
            let db = frame_db(pcm, f * per, (f + 1) * per);
            if db < self.floor_db {
                self.floor_db = db;
            } else {
                self.floor_db = (-30f64).min(self.floor_db + 0.01);
            }
            if db > self.threshold_dbfs.max(self.floor_db + 10.0) {
                self.hist.add(now - (frames - f - 1) as f64 * FRAME_MS);
            }
        }
    }
    pub fn silent_for_ms(&self, now: f64) -> f64 {
        if self.hist.last > 0.0 {
            now - self.hist.last
        } else {
            f64::INFINITY
        }
    }
}

#[derive(Clone, Debug)]
pub struct DrainRecord {
    pub at: f64,
    pub lag_s: Option<f64>,
    pub pause_s: f64,
    pub src_s: f64,
    pub out_s: f64,
    pub est_s: f64,
}

#[derive(Clone, Debug)]
pub struct OnsetRecord {
    pub src_at: f64,
    pub out_at: f64,
    pub lag_s: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LagKind {
    Drain,
    Est,
    Idle,
}

impl LagKind {
    pub fn as_str(self) -> &'static str {
        match self {
            LagKind::Drain => "drain",
            LagKind::Est => "est",
            LagKind::Idle => "idle",
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct LagReading {
    pub lag_s: f64,
    pub kind: LagKind,
    pub k: f64,
    pub drains: u32,
}

#[derive(Clone, Copy, Debug)]
pub struct FitResult {
    pub lag_s: f64,
    pub k: f64,
    pub sharpness: f64,
}

#[derive(Clone, Copy)]
struct Pause {
    ts: f64,
    s: f64,
}

/// Một làn (một ngôn ngữ đích). `src` được truyền vào mỗi lần gọi vì nhiều làn dùng chung một nguồn.
pub struct LaneLagTracker {
    pub out: ProgressHistory,
    last_out_frame_at: f64,
    anchor_at: f64,
    pause: Option<Pause>,
    drained_at: f64,
    last_drain_lag: Option<f64>,
    k: f64,
    fit: Option<FitResult>,
    fit_at: f64,
    smoothed: f64,
    last_tick: f64,
    last_kind: LagKind,
    last_raw: f64,
    anchor_s: f64,
    anchor_o: f64,
    fit_from: f64,
    drain_end_at: f64,
    pub drain_count: u32,
    pub onset_count: u32,
    src_seen: f64,
    out_seen: f64,
    pending_onset: f64,
    tuning: LagTuning,
    sample_rate: f64,
    pub drains: Vec<DrainRecord>,
    pub onsets: Vec<OnsetRecord>,
}

impl LaneLagTracker {
    pub fn new(src: &SourceActivity, tuning: LagTuning, sample_rate: f64, now: f64) -> Self {
        LaneLagTracker {
            out: ProgressHistory::default(),
            last_out_frame_at: 0.0,
            anchor_at: now,
            pause: None,
            drained_at: 0.0,
            last_drain_lag: None,
            k: 1.0,
            fit: None,
            fit_at: 0.0,
            smoothed: 0.0,
            last_tick: 0.0,
            last_kind: LagKind::Idle,
            last_raw: 0.0,
            anchor_s: src.speech_s(),
            anchor_o: 0.0,
            fit_from: now,
            drain_end_at: 0.0,
            drain_count: 0,
            onset_count: 0,
            src_seen: 0.0,
            out_seen: 0.0,
            pending_onset: 0.0,
            tuning,
            sample_rate,
            drains: vec![],
            onsets: vec![],
        }
    }

    pub fn out_speech_s(&self) -> f64 {
        self.out.total
    }
    pub fn last_out_speech_at(&self) -> f64 {
        self.out.last
    }
    pub fn ratio(&self) -> f64 {
        self.k
    }
    pub fn last_fit(&self) -> Option<FitResult> {
        self.fit
    }

    /// Lấy (và xoá) các bản ghi drain/onset mới để Room ghi thống kê.
    pub fn take_records(&mut self) -> (Vec<DrainRecord>, Vec<OnsetRecord>) {
        (std::mem::take(&mut self.drains), std::mem::take(&mut self.onsets))
    }

    pub fn push_output(&mut self, pcm: &[u8], now: f64) {
        let per = (self.sample_rate * FRAME_MS / 1000.0).round() as usize;
        let frames = (pcm.len() / 2) / per;
        for f in 0..frames {
            let at = self.last_out_frame_at.max(now - (frames - f - 1) as f64 * FRAME_MS);
            self.last_out_frame_at = at;
            if frame_db(pcm, f * per, (f + 1) * per) > OUT_SPEECH_DB {
                self.out.add(at);
            }
        }
    }

    pub fn rebase(&mut self, src: &SourceActivity, now: f64) {
        self.anchor_at = now;
        self.anchor_s = src.speech_s();
        self.anchor_o = self.out.total;
        self.fit_from = now;
        self.fit = None;
        self.pause = None;
        self.smoothed = 0.0;
        self.last_kind = LagKind::Idle;
        self.pending_onset = 0.0;
        self.src_seen = src.last_speech_at();
        self.out_seen = self.out.last;
    }

    fn check_onsets(&mut self, src: &SourceActivity, now: f64) {
        let s = &src.hist;
        if s.last > self.src_seen {
            let start = s.first_after(self.src_seen);
            let after_pause = self.src_seen == 0.0 || start.map(|st| st - self.src_seen >= self.tuning.min_pause_ms).unwrap_or(false);
            if let Some(st) = start {
                if after_pause && self.pending_onset == 0.0 && st >= self.fit_from && self.out.at(st) - self.out.at(st - OUT_ONSET_GAP_MS) <= 0.0 {
                    self.pending_onset = st;
                }
            }
            self.src_seen = s.last;
        }
        if self.out.last > self.out_seen {
            let ostart = self.out.first_after(self.out_seen);
            if let Some(os) = ostart {
                if self.pending_onset != 0.0 && os > self.pending_onset {
                    if self.out_seen == 0.0 || os - self.out_seen >= OUT_ONSET_GAP_MS {
                        let lag_s = (os - self.pending_onset) / 1000.0;
                        if lag_s * 1000.0 <= ONSET_MAX_MS {
                            self.onset_count += 1;
                            self.onsets.push(OnsetRecord { src_at: self.pending_onset, out_at: os, lag_s });
                        }
                    }
                    self.pending_onset = 0.0;
                }
            }
            self.out_seen = self.out.last;
        }
        if self.pending_onset != 0.0 && now - self.pending_onset > ONSET_MAX_MS {
            self.pending_onset = 0.0;
        }
    }

    pub fn tick(&mut self, src: &SourceActivity, now: f64) -> LagReading {
        let t = self.tuning;
        let dt = if self.last_tick > 0.0 { (now - self.last_tick).min(2000.0) } else { 0.0 };
        self.last_tick = now;
        self.check_onsets(src, now);

        if let Some(p) = self.pause {
            if src.last_speech_at() > p.ts {
                self.pause = None;
            }
        }
        if self.drained_at != 0.0 && src.last_speech_at() > self.drained_at {
            self.drained_at = 0.0;
        }
        if self.pause.is_none() && self.drained_at == 0.0 && src.last_speech_at() > self.anchor_at && src.silent_for_ms(now) >= t.min_pause_ms {
            self.pause = Some(Pause { ts: src.last_speech_at(), s: src.speech_s() });
        }
        if let Some(p) = self.pause {
            let spoke_after = self.out.last > p.ts;
            let ready = if spoke_after { now - self.out.last >= t.out_gap_ms } else { now - p.ts >= t.early_wait_ms };
            if ready {
                self.drain(p, spoke_after, now);
                return LagReading { lag_s: self.smoothed, kind: LagKind::Drain, k: self.k, drains: self.drain_count };
            }
        }
        if self.drained_at != 0.0 {
            self.smoothed = 0.0;
            self.last_kind = LagKind::Idle;
            return LagReading { lag_s: 0.0, kind: LagKind::Idle, k: self.k, drains: self.drain_count };
        }
        let raw = self.estimate(src, now);
        self.last_raw = raw;
        let tau = if raw > self.smoothed { 1000.0 } else { 1500.0 };
        self.smoothed = if self.last_kind == LagKind::Idle { raw } else { self.smoothed + (raw - self.smoothed) * (1.0 - (-dt / tau).exp()) };
        self.last_kind = LagKind::Est;
        LagReading { lag_s: self.smoothed, kind: LagKind::Est, k: self.k, drains: self.drain_count }
    }

    pub fn estimate(&mut self, src: &SourceActivity, now: f64) -> f64 {
        if src.last_speech_at() == 0.0 || src.last_speech_at() <= self.anchor_at {
            return 0.0;
        }
        if now - self.fit_at >= 1000.0 {
            self.fit_at = now;
            if let Some(f) = self.fit_progress(src, now) {
                self.fit = Some(f);
                self.k = f.k;
            }
        }
        let mut lb: f64 = 0.0;
        let out_speaking = now - self.out.last < 300.0;
        if out_speaking && src.silent_for_ms(now) >= 300.0 && self.out.last > src.last_speech_at() {
            lb = (now - src.last_speech_at()) / 1000.0;
        }
        let edge = self.anchor_at.max(self.drain_end_at);
        if let Some(resumed) = src.hist.first_after(edge) {
            if self.out.last <= edge {
                lb = lb.max((now - resumed) / 1000.0);
            }
        }
        let fit_lag = match self.fit {
            Some(f) if now - self.fit_at < 3000.0 => f.lag_s,
            _ => self.last_drain_lag.unwrap_or(0.0),
        };
        lb.max(fit_lag)
    }

    pub fn fit_progress(&self, src: &SourceActivity, now: f64) -> Option<FitResult> {
        let t = self.tuning;
        let w = t.fit_window_ms.min(now - self.fit_from);
        if w < 8000.0 {
            return None;
        }
        const STEP: f64 = 200.0;
        const LSTEP: f64 = 100.0;
        let t0 = now - w;
        let n = (w / STEP).floor() as usize + 1;
        let o0 = self.out.at(t0);
        let y: Vec<f64> = (0..n).map(|i| self.out.at(t0 + i as f64 * STEP) - o0).collect();
        if y[n - 1] < t.fit_min_speech_s {
            return None;
        }
        let m = ((w + t.fit_max_lag_ms) / LSTEP).floor() as usize + 1;
        let g0 = t0 - t.fit_max_lag_ms;
        let sg: Vec<f64> = (0..m).map(|j| src.hist.at(g0 + j as f64 * LSTEP)).collect();
        let syy: f64 = y.iter().map(|v| v * v).sum();
        let prev = self.fit.map(|f| f.lag_s);
        let lag_steps = (t.fit_max_lag_ms / LSTEP).floor() as usize;
        let ratio = (STEP / LSTEP) as usize;
        let mut best: Option<(f64, f64, f64)> = None;
        let mut errs: Vec<f64> = vec![];
        for s in 0..=lag_steps {
            let l = s as f64 * LSTEP;
            if t0 - l < self.fit_from - t.fit_max_lag_ms {
                continue;
            }
            let off = lag_steps - s;
            let base = sg[off];
            let (mut sxx, mut sxy) = (0.0, 0.0);
            for (i, yi) in y.iter().enumerate() {
                let x = sg.get(off + i * ratio).copied().unwrap_or(f64::NAN) - base;
                sxx += x * x;
                sxy += x * yi;
            }
            if !(sxx > 0.0) {
                continue;
            }
            let xs = sg.get(off + (n - 1) * ratio).copied().unwrap_or(f64::NAN) - base;
            if !(xs >= t.fit_min_speech_s) {
                continue;
            }
            let k = sxy / sxx;
            if !(0.4..=2.5).contains(&k) {
                continue;
            }
            let mut e = (syy - (sxy * sxy) / sxx) / syy;
            errs.push(e);
            if let Some(p) = prev {
                e += t.fit_smoothness * (l / 1000.0 - p).powi(2);
            }
            if best.map(|b| e < b.2).unwrap_or(true) {
                best = Some((l, k, e));
            }
        }
        let (l, k, e) = best?;
        if errs.len() < 5 {
            return None;
        }
        let mut sorted = errs.clone();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let median = sorted[sorted.len() >> 1];
        Some(FitResult { lag_s: l / 1000.0, k, sharpness: if median > 0.0 { e / median } else { 1.0 } })
    }

    fn drain(&mut self, p: Pause, spoke_after: bool, now: f64) {
        let lag_s = if spoke_after { Some(((self.out.last - p.ts) / 1000.0).max(0.0)) } else { None };
        let ds = p.s - self.anchor_s;
        let d_o = self.out.total - self.anchor_o;
        self.anchor_s = p.s;
        self.anchor_o = self.out.total;
        self.pause = None;
        self.drained_at = now;
        self.drain_end_at = if spoke_after { self.out.last } else { now };
        self.drain_count += 1;
        if let Some(l) = lag_s {
            self.smoothed = l;
            self.last_drain_lag = Some(l);
        }
        self.drains.push(DrainRecord { at: self.drain_end_at, lag_s, pause_s: (now - p.ts) / 1000.0, src_s: ds, out_s: d_o, est_s: self.last_raw });
    }
}
