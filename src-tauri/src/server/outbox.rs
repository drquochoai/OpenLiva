// Hàng gửi của một kết nối WebSocket: kênh không chặn + bộ đếm byte đang chờ (thay `socket.bufferedAmount` của Node).
// Bên phát gọi send_*; task ghi socket lấy tin ra và trừ bộ đếm sau khi gửi xong.

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;

use bytes::Bytes;
use tokio::sync::mpsc;

pub enum OutMsg {
    Text(String),
    Binary(Bytes),
    Close(u16, String),
}

impl OutMsg {
    pub fn len(&self) -> usize {
        match self {
            OutMsg::Text(s) => s.len(),
            OutMsg::Binary(b) => b.len(),
            OutMsg::Close(..) => 0,
        }
    }
}

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Clone)]
pub struct Outbox {
    pub id: u64,
    tx: mpsc::UnboundedSender<OutMsg>,
    buffered: Arc<AtomicUsize>,
    closed: Arc<AtomicBool>,
}

impl Outbox {
    pub fn new() -> (Outbox, mpsc::UnboundedReceiver<OutMsg>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (Outbox { id: NEXT_ID.fetch_add(1, Ordering::Relaxed), tx, buffered: Arc::new(AtomicUsize::new(0)), closed: Arc::new(AtomicBool::new(false)) }, rx)
    }

    pub fn buffered(&self) -> usize {
        self.buffered.load(Ordering::Relaxed)
    }

    fn push(&self, m: OutMsg) {
        if self.closed.load(Ordering::Relaxed) {
            return;
        }
        self.buffered.fetch_add(m.len(), Ordering::Relaxed);
        if self.tx.send(m).is_err() {
            self.closed.store(true, Ordering::Relaxed);
        }
    }

    pub fn send_text(&self, s: impl Into<String>) {
        self.push(OutMsg::Text(s.into()));
    }

    pub fn send_binary(&self, b: Bytes) {
        self.push(OutMsg::Binary(b));
    }

    pub fn close(&self, code: u16, reason: &str) {
        self.push(OutMsg::Close(code, reason.to_string()));
    }

    /// Task ghi socket gọi sau khi đã gửi xong một tin.
    pub fn sent(&self, n: usize) {
        self.buffered.fetch_sub(n.min(self.buffered()), Ordering::Relaxed);
    }

    pub fn mark_closed(&self) {
        self.closed.store(true, Ordering::Relaxed);
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Relaxed) || self.tx.is_closed()
    }
}
