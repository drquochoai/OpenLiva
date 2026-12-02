// Giá tham khảo để ƯỚC TÍNH chi phí (port src/shared/pricing.ts). Đối soát với hóa đơn thật.

use super::events::Mode;
use super::providers::ProviderId;

/// USD / 1 triệu token.
pub const LIVE_IN_AUDIO: f64 = 3.5;
pub const LIVE_OUT_AUDIO: f64 = 21.0;
pub const TRANSCRIBE_IN_AUDIO: f64 = 3.5;
pub const TRANSCRIBE_OUT_TEXT: f64 = 21.0;
pub const TEXT_INPUT: f64 = 0.3;
pub const TEXT_OUTPUT: f64 = 2.5;
pub const OPENAI_TEXT_INPUT: f64 = 0.1;
pub const OPENAI_TEXT_OUTPUT: f64 = 0.5;

pub const AUDIO_TOKENS_PER_SECOND: f64 = 25.0;

pub const VOICE_PER_TARGET_MIN: f64 = 0.0053 + 0.0315;
pub const TRANSCRIBE_PER_MIN: f64 = 0.005 + 0.004;
pub const TEXT_PER_TARGET_MIN: f64 = 12.0 * ((170.0 * 0.3 + 40.0 * 2.5) / 1e6);

pub const SONIOX_TRANSCRIBE_HOUR: f64 = 0.12;
pub const SONIOX_TRANSLATE_HOUR: f64 = 0.18;

pub const OPENAI_REALTIME_TRANSLATE_MIN: f64 = 0.034;
pub const OPENAI_LIVE_TRANSCRIBE_MIN: f64 = 0.017;

pub const OPENAI_TEXT_PER_TARGET_MIN: f64 = 12.0 * ((170.0 * OPENAI_TEXT_INPUT + 40.0 * OPENAI_TEXT_OUTPUT) / 1e6);

pub fn estimate_usd_per_hour(mode: Mode, targets: usize, speech_ratio: f64, provider: ProviderId) -> f64 {
    let t = targets as f64;
    if mode == Mode::Mock {
        return 0.0;
    }
    if provider == ProviderId::Openai && matches!(mode, Mode::Voice | Mode::Caption) {
        return OPENAI_REALTIME_TRANSLATE_MIN * t * 60.0 * speech_ratio;
    }
    if provider == ProviderId::Soniox {
        if mode == Mode::Caption {
            return SONIOX_TRANSLATE_HOUR * t;
        }
        if mode == Mode::Text {
            return SONIOX_TRANSCRIBE_HOUR + TEXT_PER_TARGET_MIN * t * 60.0 * speech_ratio;
        }
    }
    let per_min = if matches!(mode, Mode::Voice | Mode::Caption) { VOICE_PER_TARGET_MIN * t } else { TRANSCRIBE_PER_MIN + TEXT_PER_TARGET_MIN * t };
    per_min * 60.0 * speech_ratio
}

pub fn format_usd(v: f64) -> String {
    if v < 0.01 {
        format!("${:.4}", v)
    } else {
        format!("${:.2}", v)
    }
}
