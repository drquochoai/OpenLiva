// Bộ điều khiển chung cho một luồng giọng nói trực tiếp (Gemini Live / Soniox / OpenAI realtime).
// Thay phần lặp lại của GeminiLiveStream, SonioxStream, OpenAIRealtimeTranslateStream (bản JS):
//  - mở phiên bằng key hiện tại (KeyPool.run, chỉ xoay key với lỗi key/khác);
//  - xoay phiên định kỳ / goAway: phiên cũ nhận nốt rồi đóng; đồng bộ lại (resync): đóng ngay, bỏ phần còn nợ;
//  - rớt mạng: giữ 5 s audio gần nhất, nối lại có lùi dần (500 ms·2^n, trần 8 s), quá 5 phút mới bỏ cuộc;
//  - lỗi key/khác: tối đa `max_reconnects` lần liên tiếp; lỗi model: dừng ngay;
//  - Google đóng phiên vì im lâu (idle): mở lại khi có audio mới, không tính là lỗi.
// Chạy như một task (actor): Room gửi lệnh qua `SpeechStream`, nhận `StreamEvent` qua kênh.

use std::collections::VecDeque;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use tokio::sync::{mpsc, oneshot};
use tokio::time::Instant;

use crate::server::errors::{describe, Failure, Res};
use crate::server::key_pool::{KeyEntry, KeyPool};
use crate::server::logger::Logger;
use crate::util::{now_ms, trunc};

const LOG: Logger = Logger::new("live");

pub type BoxFut<T> = Pin<Box<dyn Future<Output = T> + Send>>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Network,
    Key,
    Model,
    Idle,
    Rotate,
    Other,
}

/// Sự kiện gửi lên Room.
#[derive(Clone, Debug)]
pub enum StreamEvent {
    Partial(String, Option<String>),
    Final(String, Option<String>),
    Output(String, Option<String>),
    OutputPartial(String),
    Audio(Bytes),
    TurnComplete,
    Rotated(String),
    Usage(f64, f64),
    Key(String),
    /// connecting | connected | reconnecting | failed | closed
    Status(&'static str, Option<String>),
    Endpoint,
}

/// Sự kiện của MỘT kết nối gửi về driver.
pub enum ConnEv {
    Partial(String, Option<String>),
    Final(String, Option<String>),
    Output(String, Option<String>),
    OutputPartial(String),
    Audio(Bytes),
    TurnComplete,
    Usage(f64, f64),
    Endpoint,
    GoAway(String),
    /// Phiên đang xả đã gửi xong (Soniox finished / OpenAI session.closed).
    Finished,
    /// Ngắt bất thường (sau khi đã sẵn sàng).
    Closed(Failure),
}

pub struct ConnEvent {
    pub id: u64,
    pub ev: ConnEv,
}

pub enum ConnCmd {
    Audio(Bytes),
    EndAudio,
    /// Bắt đầu xả: gửi tín hiệu hết audio của nhà cung cấp, thôi chốt chữ tạm.
    Drain,
    Close,
}

pub struct ConnHandle {
    pub id: u64,
    pub key: KeyEntry,
    pub tx: mpsc::UnboundedSender<ConnCmd>,
}

impl ConnHandle {
    fn send(&self, c: ConnCmd) {
        let _ = self.tx.send(c);
    }
}

/// Phần riêng của từng nhà cung cấp.
pub trait Provider: Send + Sync + 'static {
    fn tag(&self) -> String;
    /// "Google" | "Soniox" | "OpenAI" — trong thông báo lỗi.
    fn vendor(&self) -> &'static str;
    fn classify(&self, e: &Failure) -> Kind;
    /// Mở một kết nối; trả về khi đã sẵn sàng nhận audio.
    fn open(&self, id: u64, key: KeyEntry, events: mpsc::UnboundedSender<ConnEvent>) -> BoxFut<Res<ConnHandle>>;
    fn rotate_after_ms(&self) -> u64;
    /// Giữ phiên cũ bao lâu khi xoay.
    fn drain_ms(&self) -> u64;
    /// Xoay định kỳ lỗi → thử lại sau (Gemini 30 s); None = thôi.
    fn rotate_retry_ms(&self) -> Option<u64> {
        None
    }
    /// endAudio bằng cách gửi khoảng lặng (OpenAI); None = gửi lệnh EndAudio cho kết nối.
    fn end_audio_silence(&self) -> Option<Bytes> {
        None
    }
    /// Từ "phiên" / "stream" trong nhật ký.
    fn unit(&self) -> &'static str {
        "phiên"
    }
}

pub struct DriverOptions {
    pub max_reconnects: u32,
    pub max_outage_ms: i64,
    pub reconnect_buffer_ms: usize,
    pub backoff_base_ms: u64,
    pub backoff_max_ms: u64,
}

impl Default for DriverOptions {
    fn default() -> Self {
        DriverOptions { max_reconnects: 5, max_outage_ms: 300_000, reconnect_buffer_ms: 5000, backoff_base_ms: 500, backoff_max_ms: 8000 }
    }
}

enum Cmd {
    Start(oneshot::Sender<Res<()>>),
    Pcm(Bytes),
    EndAudio,
    Resync(oneshot::Sender<Res<()>>),
    Stop,
}

enum Internal {
    Opened { reason: String, result: Res<ConnHandle>, reply: Option<oneshot::Sender<Res<()>>> },
}

/// Tay cầm Room giữ để điều khiển luồng.
#[derive(Clone)]
pub struct SpeechStream {
    tx: mpsc::UnboundedSender<Cmd>,
    outage_since: Arc<AtomicI64>,
    /// Mili giây audio đã gửi lên nhà cung cấp.
    sent_ms: Arc<AtomicU64>,
    pub tag: String,
    pub can_resync: bool,
}

impl SpeechStream {
    pub async fn start(&self) -> Res<()> {
        let (tx, rx) = oneshot::channel();
        let _ = self.tx.send(Cmd::Start(tx));
        rx.await.unwrap_or_else(|_| Err(Failure::msg("luồng đã dừng")))
    }
    pub fn send_pcm(&self, pcm: Bytes) {
        let _ = self.tx.send(Cmd::Pcm(pcm));
    }
    pub fn end_audio(&self) {
        let _ = self.tx.send(Cmd::EndAudio);
    }
    pub async fn resync(&self) -> Res<()> {
        let (tx, rx) = oneshot::channel();
        let _ = self.tx.send(Cmd::Resync(tx));
        rx.await.unwrap_or(Ok(()))
    }
    pub fn stop(&self) {
        let _ = self.tx.send(Cmd::Stop);
    }
    pub fn outage_ms(&self) -> i64 {
        let s = self.outage_since.load(Ordering::Relaxed);
        if s > 0 {
            now_ms() - s
        } else {
            0
        }
    }
    pub fn audio_seconds(&self) -> f64 {
        self.sent_ms.load(Ordering::Relaxed) as f64 / 1000.0
    }
}

type Emit = Arc<dyn Fn(StreamEvent) + Send + Sync>;

struct Driver {
    provider: Arc<dyn Provider>,
    pool: Arc<KeyPool>,
    opts: DriverOptions,
    emit: Emit,
    ev_tx: mpsc::UnboundedSender<ConnEvent>,
    int_tx: mpsc::UnboundedSender<Internal>,
    next_id: Arc<AtomicU64>,
    active: Option<ConnHandle>,
    draining: Vec<(ConnHandle, Instant)>,
    discarded: Vec<u64>,
    stopped: bool,
    reconnects: u32,
    opening: bool,
    pending_replies: Vec<oneshot::Sender<Res<()>>>,
    ever_connected: bool,
    idle: bool,
    outage_since: Arc<AtomicI64>,
    sent_ms: Arc<AtomicU64>,
    reconnect_at: Option<Instant>,
    rotate_at: Option<Instant>,
    backlog: VecDeque<Bytes>,
    backlog_bytes: usize,
    tag: String,
}

/// Tạo luồng và chạy task điều khiển. `emit` nhận mọi sự kiện (Room chuyển vào kênh của mình).
pub fn spawn(provider: Arc<dyn Provider>, pool: Arc<KeyPool>, opts: DriverOptions, can_resync: bool, emit: Emit) -> SpeechStream {
    let (tx, rx) = mpsc::unbounded_channel();
    let (ev_tx, ev_rx) = mpsc::unbounded_channel();
    let (int_tx, int_rx) = mpsc::unbounded_channel();
    let outage_since = Arc::new(AtomicI64::new(0));
    let sent_ms = Arc::new(AtomicU64::new(0));
    let tag = provider.tag();
    let d = Driver {
        provider,
        pool,
        opts,
        emit,
        ev_tx,
        int_tx,
        next_id: Arc::new(AtomicU64::new(1)),
        active: None,
        draining: vec![],
        discarded: vec![],
        stopped: false,
        reconnects: 0,
        opening: false,
        pending_replies: vec![],
        ever_connected: false,
        idle: false,
        outage_since: outage_since.clone(),
        sent_ms: sent_ms.clone(),
        reconnect_at: None,
        rotate_at: None,
        backlog: VecDeque::new(),
        backlog_bytes: 0,
        tag: tag.clone(),
    };
    tokio::spawn(d.run(rx, ev_rx, int_rx));
    SpeechStream { tx, outage_since, sent_ms, tag, can_resync }
}

impl Driver {
    async fn run(mut self, mut rx: mpsc::UnboundedReceiver<Cmd>, mut ev_rx: mpsc::UnboundedReceiver<ConnEvent>, mut int_rx: mpsc::UnboundedReceiver<Internal>) {
        loop {
            let deadline = self.next_deadline();
            tokio::select! {
                c = rx.recv() => match c {
                    None => { self.stop(); break; }
                    Some(Cmd::Stop) => { self.stop(); break; }
                    Some(c) => self.on_cmd(c),
                },
                Some(e) = ev_rx.recv() => self.on_conn_event(e),
                Some(i) = int_rx.recv() => self.on_internal(i),
                _ = sleep_until(deadline) => self.on_timer(),
            }
        }
    }

    fn next_deadline(&self) -> Option<Instant> {
        let mut d: Option<Instant> = None;
        let mut take = |x: Option<Instant>| {
            if let Some(x) = x {
                d = Some(d.map_or(x, |y| y.min(x)));
            }
        };
        take(self.reconnect_at);
        take(self.rotate_at);
        for (_, t) in &self.draining {
            take(Some(*t));
        }
        d
    }

    fn on_cmd(&mut self, c: Cmd) {
        match c {
            Cmd::Start(reply) => {
                self.stopped = false;
                self.open_new("start", Some(reply));
            }
            Cmd::Pcm(p) => self.send_pcm(p),
            Cmd::EndAudio => {
                if let Some(s) = self.provider.end_audio_silence() {
                    self.send_pcm(s);
                } else if let Some(a) = &self.active {
                    a.send(ConnCmd::EndAudio);
                }
            }
            Cmd::Resync(reply) => {
                if self.stopped || self.active.is_none() {
                    let _ = reply.send(Ok(()));
                } else {
                    self.open_new("resync", Some(reply));
                }
            }
            Cmd::Stop => {}
        }
    }

    fn send_pcm(&mut self, pcm: Bytes) {
        if self.active.is_none() && self.idle && !self.stopped {
            self.idle = false;
            LOG.info(format!("{}: có audio trở lại → mở lại phiên (phiên trước bị Google đóng vì im lâu)", self.tag));
            self.open_new("idle-resume", None);
        }
        match &self.active {
            Some(a) => {
                self.sent_ms.fetch_add((pcm.len() / 32) as u64, Ordering::Relaxed);
                a.send(ConnCmd::Audio(pcm));
            }
            None => {
                if self.ever_connected && !self.stopped {
                    self.buffer_pcm(pcm);
                }
            }
        }
    }

    fn buffer_pcm(&mut self, pcm: Bytes) {
        let cap = self.opts.reconnect_buffer_ms * 32;
        if cap == 0 {
            return;
        }
        self.backlog_bytes += pcm.len();
        self.backlog.push_back(pcm);
        while self.backlog_bytes > cap {
            match self.backlog.pop_front() {
                Some(b) => self.backlog_bytes -= b.len(),
                None => break,
            }
        }
    }

    fn flush_backlog(&mut self) {
        if self.backlog.is_empty() {
            return;
        }
        let ms = (self.backlog_bytes as f64 / 32.0).round();
        let chunks: Vec<Bytes> = self.backlog.drain(..).collect();
        self.backlog_bytes = 0;
        for c in chunks {
            self.send_pcm(c);
        }
        LOG.info(format!("{}: gửi bù {:.1} s audio đã giữ trong lúc mất kết nối", self.tag, ms / 1000.0));
    }

    fn open_new(&mut self, reason: &str, reply: Option<oneshot::Sender<Res<()>>>) {
        if self.opening {
            if let Some(r) = reply {
                self.pending_replies.push(r);
            }
            return;
        }
        self.opening = true;
        if reason == "idle-resume" {
        } else if self.active.is_none() && self.ever_connected {
            (self.emit)(StreamEvent::Status("reconnecting", Some(reason.into())));
        } else {
            (self.emit)(StreamEvent::Status("connecting", Some(reason.into())));
        }
        let provider = self.provider.clone();
        let pool = self.pool.clone();
        let ev_tx = self.ev_tx.clone();
        let int_tx = self.int_tx.clone();
        let next_id = self.next_id.clone();
        let reason = reason.to_string();
        tokio::spawn(async move {
            let p2 = provider.clone();
            let result = pool
                .run(
                    |key| {
                        let id = next_id.fetch_add(1, Ordering::Relaxed);
                        provider.open(id, key, ev_tx.clone())
                    },
                    |e| matches!(p2.classify(e), Kind::Key | Kind::Other),
                )
                .await;
            let _ = int_tx.send(Internal::Opened { reason, result, reply });
        });
    }

    fn on_internal(&mut self, i: Internal) {
        let Internal::Opened { reason, result, reply } = i;
        self.opening = false;
        let mut replies: Vec<oneshot::Sender<Res<()>>> = self.pending_replies.drain(..).collect();
        if let Some(r) = reply {
            replies.push(r);
        }
        match result {
            Err(e) => {
                for r in replies {
                    let _ = r.send(Err(e.clone()));
                }
                match reason.as_str() {
                    "start" | "resync" => {}
                    "goAway" => LOG.warn(format!("{}: xoay phiên khi goAway lỗi: {}", self.tag, describe(&e))),
                    "rotate-timer" => {
                        LOG.warn(format!("{}: xoay phiên định kỳ lỗi, giữ phiên cũ: {}", self.tag, describe(&e)));
                        if let Some(ms) = self.provider.rotate_retry_ms() {
                            if !self.stopped && self.active.is_some() {
                                self.rotate_at = Some(Instant::now() + Duration::from_millis(ms));
                            }
                        }
                    }
                    _ => self.schedule_reconnect(e),
                }
            }
            Ok(conn) => {
                if self.stopped {
                    LOG.info(format!("Đóng {} {} #{} (stopped-while-opening)", self.provider.unit(), self.tag, conn.id));
                    conn.send(ConnCmd::Close);
                    for r in replies {
                        let _ = r.send(Ok(()));
                    }
                    return;
                }
                let previous = self.active.take();
                let (id, label) = (conn.id, conn.key.label.clone());
                self.active = Some(conn);
                self.reconnects = 0;
                self.ever_connected = true;
                let since = self.outage_since.swap(0, Ordering::Relaxed);
                if since > 0 {
                    LOG.info(format!("{}: đã nối lại sau {:.1} s gián đoạn", self.tag, (now_ms() - since) as f64 / 1000.0));
                }
                if let Some(prev) = previous {
                    if reason == "resync" {
                        self.discarded.push(prev.id);
                        LOG.info(format!("Đóng {} {} #{} (resync)", self.provider.unit(), self.tag, prev.id));
                        prev.send(ConnCmd::Close);
                    } else {
                        prev.send(ConnCmd::Drain);
                        let at = Instant::now() + Duration::from_millis(self.provider.drain_ms());
                        self.draining.push((prev, at));
                    }
                    (self.emit)(StreamEvent::Rotated(reason.clone()));
                }
                self.schedule_rotate();
                (self.emit)(StreamEvent::Status("connected", Some(format!("{label} · {} #{id}", if self.provider.unit() == "stream" { "stream" } else { "phiên" }))));
                (self.emit)(StreamEvent::Key(label));
                self.flush_backlog();
                for r in replies {
                    let _ = r.send(Ok(()));
                }
            }
        }
    }

    fn is_active(&self, id: u64) -> bool {
        self.active.as_ref().map(|a| a.id == id).unwrap_or(false)
    }

    fn is_draining(&self, id: u64) -> bool {
        self.draining.iter().any(|(c, _)| c.id == id)
    }

    fn on_conn_event(&mut self, e: ConnEvent) {
        let id = e.id;
        if self.discarded.contains(&id) {
            return;
        }
        let active = self.is_active(id);
        let live = active || self.is_draining(id);
        match e.ev {
            ConnEv::Closed(err) => {
                if self.stopped {
                    return;
                }
                if !active {
                    self.draining.retain(|(c, _)| c.id != id);
                    return;
                }
                let conn = self.active.take().unwrap();
                let kind = self.provider.classify(&err);
                match kind {
                    Kind::Idle => {
                        LOG.info(format!("{} #{} ({}): Google đóng phiên vì lâu không có audio — sẽ mở lại khi có tiếng.", self.tag, id, conn.key.label));
                        self.idle = true;
                        self.rotate_at = None;
                    }
                    Kind::Rotate => {
                        LOG.info(format!("{}: stream #{} chạm giới hạn thời lượng của {} → mở stream mới.", self.tag, id, self.provider.vendor()));
                        self.open_new("limit", None);
                    }
                    _ => {
                        LOG.warn(format!("{} {} #{} ({}) ngắt bất thường [{}]: {}", cap(self.provider.unit()), self.tag, id, conn.key.label, kind_name(kind), err.message));
                        if matches!(kind, Kind::Key | Kind::Other) {
                            let _ = self.pool.report_failure(&conn.key.label, &err);
                        }
                        self.schedule_reconnect(err);
                    }
                }
            }
            ConnEv::Finished => {
                if let Some(i) = self.draining.iter().position(|(c, _)| c.id == id) {
                    let (c, _) = self.draining.remove(i);
                    LOG.info(format!("Đóng {} {} #{} (finished)", self.provider.unit(), self.tag, c.id));
                    c.send(ConnCmd::Close);
                }
            }
            ConnEv::GoAway(left) => {
                if active && !self.stopped {
                    LOG.info(format!("Nhận goAway trên phiên {} #{} (còn {}) → xoay phiên", self.tag, id, left));
                    self.open_new("goAway", None);
                }
            }
            ConnEv::Partial(t, l) => {
                if active {
                    (self.emit)(StreamEvent::Partial(t, l));
                }
            }
            ev => {
                if !live {
                    return;
                }
                (self.emit)(match ev {
                    ConnEv::Final(t, l) => StreamEvent::Final(t, l),
                    ConnEv::Output(t, l) => StreamEvent::Output(t, l),
                    ConnEv::OutputPartial(t) => StreamEvent::OutputPartial(t),
                    ConnEv::Audio(b) => StreamEvent::Audio(b),
                    ConnEv::TurnComplete => StreamEvent::TurnComplete,
                    ConnEv::Usage(i, o) => StreamEvent::Usage(i, o),
                    ConnEv::Endpoint => StreamEvent::Endpoint,
                    _ => return,
                });
            }
        }
    }

    fn schedule_reconnect(&mut self, err: Failure) {
        if self.stopped {
            return;
        }
        if self.outage_since.load(Ordering::Relaxed) == 0 {
            self.outage_since.store(now_ms(), Ordering::Relaxed);
        }
        let kind = self.provider.classify(&err);
        self.reconnects += 1;
        let outage = now_ms() - self.outage_since.load(Ordering::Relaxed);
        let vendor = self.provider.vendor();
        if kind == Kind::Model {
            return self.on_fatal(&err);
        }
        if kind != Kind::Network && self.reconnects > self.opts.max_reconnects {
            let v = if vendor == "Google" { String::new() } else { format!("{vendor} ") };
            let tail = if vendor == "Google" { "nhưng không thành công" } else { "không thành công" };
            return self.on_fatal(&Failure::msg(format!("Đã thử kết nối lại {v}{} lần {tail}. Lỗi cuối: {}", self.opts.max_reconnects, describe(&err))));
        }
        if outage > self.opts.max_outage_ms {
            return self.on_fatal(&Failure::msg(format!("Mất kết nối {vendor} quá {} s. Lỗi cuối: {}", (self.opts.max_outage_ms as f64 / 1000.0).round(), describe(&err))));
        }
        let delay = (self.opts.backoff_base_ms * 2u64.pow((self.reconnects - 1).min(6))).min(self.opts.backoff_max_ms);
        let what = match kind {
            Kind::Network => "mất mạng".to_string(),
            Kind::Key => "lỗi key".to_string(),
            _ => format!("lỗi {vendor}"),
        };
        (self.emit)(StreamEvent::Status("reconnecting", Some(format!("{what} · thử lại sau {:.1} s · {}", delay as f64 / 1000.0, trunc(&describe(&err), 120)))));
        self.reconnect_at = Some(Instant::now() + Duration::from_millis(delay));
    }

    fn on_fatal(&mut self, err: &Failure) {
        LOG.error(format!("{} dừng: {}", self.tag, describe(err)));
        (self.emit)(StreamEvent::Status("failed", Some(describe(err))));
    }

    fn schedule_rotate(&mut self) {
        let ms = self.provider.rotate_after_ms();
        self.rotate_at = if ms > 0 { Some(Instant::now() + Duration::from_millis(ms)) } else { None };
    }

    fn on_timer(&mut self) {
        let now = Instant::now();
        if self.reconnect_at.map(|t| now >= t).unwrap_or(false) {
            self.reconnect_at = None;
            if !self.stopped {
                self.open_new("reconnect", None);
            }
        }
        if self.rotate_at.map(|t| now >= t).unwrap_or(false) {
            self.rotate_at = None;
            if !self.stopped {
                self.open_new("rotate-timer", None);
            }
        }
        let (due, keep): (Vec<_>, Vec<_>) = self.draining.drain(..).partition(|(_, t)| now >= *t);
        self.draining = keep;
        for (c, _) in due {
            LOG.info(format!("Đóng {} {} #{} (rotated)", self.provider.unit(), self.tag, c.id));
            c.send(ConnCmd::Close);
        }
    }

    fn stop(&mut self) {
        self.stopped = true;
        self.idle = false;
        self.rotate_at = None;
        self.reconnect_at = None;
        self.backlog.clear();
        self.backlog_bytes = 0;
        if let Some(a) = self.active.take() {
            LOG.info(format!("Đóng {} {} #{} (stop)", self.provider.unit(), self.tag, a.id));
            a.send(ConnCmd::Close);
        }
        for (c, _) in self.draining.drain(..) {
            LOG.info(format!("Đóng {} {} #{} (stop)", self.provider.unit(), self.tag, c.id));
            c.send(ConnCmd::Close);
        }
        (self.emit)(StreamEvent::Status("closed", None));
    }
}

async fn sleep_until(d: Option<Instant>) {
    match d {
        Some(t) => tokio::time::sleep_until(t).await,
        None => std::future::pending::<()>().await,
    }
}

pub fn kind_name(k: Kind) -> &'static str {
    match k {
        Kind::Network => "network",
        Kind::Key => "key",
        Kind::Model => "model",
        Kind::Idle => "idle",
        Kind::Rotate => "rotate",
        Kind::Other => "other",
    }
}

fn cap(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// Phân loại lỗi theo nội dung thông điệp (regex dùng chung của bản JS cho lỗi mạng).
pub fn is_network_message(m: &str) -> bool {
    static RE: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| {
        regex::Regex::new(r"enotfound|eai_again|econnreset|econnrefused|econnaborted|etimedout|enetunreach|enetdown|ehostunreach|socket hang up|fetch failed|network|offline|\b1006\b|abnormal|opening handshake has timed out").unwrap()
    });
    RE.is_match(m)
}
