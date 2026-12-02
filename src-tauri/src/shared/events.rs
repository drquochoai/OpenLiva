// Hợp đồng sự kiện server ↔ web (port src/shared/events.ts).
// Sự kiện gửi đi là JSON tự do (serde_json::Value); ở đây chỉ có các kiểu cần cho logic.

use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u32 = 1;
pub const STAGE_WIDTH: f64 = 1920.0;
pub const STAGE_HEIGHT: f64 = 1080.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Mode {
    Text,
    Voice,
    Caption,
    Mock,
}

impl Mode {
    pub fn as_str(self) -> &'static str {
        match self {
            Mode::Text => "TEXT",
            Mode::Voice => "VOICE",
            Mode::Caption => "CAPTION",
            Mode::Mock => "MOCK",
        }
    }
    pub fn parse(s: &str) -> Option<Mode> {
        match s {
            "TEXT" => Some(Mode::Text),
            "VOICE" => Some(Mode::Voice),
            "CAPTION" => Some(Mode::Caption),
            "MOCK" => Some(Mode::Mock),
            _ => None,
        }
    }
    /// VOICE và CAPTION dùng model dịch thẳng giọng nói.
    pub fn is_live_translate(self) -> bool {
        matches!(self, Mode::Voice | Mode::Caption)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TranslationSettings {
    pub mode: Mode,
    pub targets: Vec<String>,
    pub source_lang: String,
    pub silence_gate: bool,
    pub budget_usd: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RoomState {
    Idle,
    Preparing,
    Ready,
    Running,
    Paused,
    Stopping,
    Stopped,
    SourceLost,
    GoogleDisconnected,
    Degraded,
    Fatal,
}

impl RoomState {
    pub fn as_str(self) -> &'static str {
        match self {
            RoomState::Idle => "IDLE",
            RoomState::Preparing => "PREPARING",
            RoomState::Ready => "READY",
            RoomState::Running => "RUNNING",
            RoomState::Paused => "PAUSED",
            RoomState::Stopping => "STOPPING",
            RoomState::Stopped => "STOPPED",
            RoomState::SourceLost => "SOURCE_LOST",
            RoomState::GoogleDisconnected => "GOOGLE_DISCONNECTED",
            RoomState::Degraded => "DEGRADED",
            RoomState::Fatal => "FATAL",
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct UsageSnapshot {
    pub audio_seconds_sent: f64,
    pub audio_seconds_skipped: f64,
    pub live_input_tokens: f64,
    pub live_output_tokens: f64,
    pub translate_requests: f64,
    pub translate_input_tokens: f64,
    pub translate_output_tokens: f64,
    pub passthrough_segments: f64,
    pub estimated_usd: f64,
    pub note: String,
}
