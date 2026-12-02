// Phân tích độ trễ theo 7 chặng + kết luận theo chuẩn cabin.

use serde_json::{json, Value};

use crate::shared::catch_up::{hist_percentile_interp, hist_share_interp};
use crate::util::num_str;

pub const CRITERIA_TEXT: [&str; 7] = [
    "Căn cứ: EVS của phiên dịch viên hội nghị trung bình 2–3 s, quá 4–5 s trí nhớ ngắn hạn quá tải và bắt đầu sót ý; IWSLT Simultaneous Translation: chế độ trễ thấp ≤ 2 s, trễ cao ≤ 4 s (trung bình). Vì vậy xét TRUNG VỊ EVS theo thời gian có lời, kèm p95 để bắt các đoạn quá tải.",
    "XUẤT SẮC: trung vị ≤ 2 s và p95 ≤ 4 s.",
    "ĐẠT CHUẨN CABIN: trung vị ≤ 3 s và p95 ≤ 5 s.",
    "CHẤP NHẬN: trung vị ≤ 4 s và p95 ≤ 8 s.",
    "KHÔNG ĐẠT: còn lại. CHƯA ĐỦ DỮ LIỆU: dưới 20 s có lời được đo.",
    "LIỀN MẠCH: ≤ 1 lần hết đệm (giật) mỗi 10 phút lời nói; 1–3 lần: thỉnh thoảng giật; > 3: giật nhiều.",
    "Không có tiêu chuẩn ISO quy định số giây EVS; ISO 2603/4043/20108/20109 quy định cabin, thiết bị và chất lượng truyền âm.",
];

#[derive(Clone, Copy, Debug, Default)]
pub struct Dist {
    pub p50: Option<f64>,
    pub p90: Option<f64>,
    pub p95: Option<f64>,
    pub p99: Option<f64>,
    pub max: Option<f64>,
}

impl Dist {
    pub fn to_json(&self) -> Value {
        json!({ "p50": self.p50, "p90": self.p90, "p95": self.p95, "max": self.max })
    }
    pub fn to_json99(&self) -> Value {
        json!({ "p50": self.p50, "p90": self.p90, "p95": self.p95, "p99": self.p99, "max": self.max })
    }
}

pub struct LaneFacts<'a> {
    pub model_hist: &'a [f64],
    pub model_samples: &'a [f64],
    pub model_measured_s: f64,
    pub model: Dist,
    pub drain: Dist,
    pub drain_n: usize,
    pub onset: Dist,
    pub onset_n: usize,
    pub ratio_k: f64,
    pub rx_gap_ms: Dist,
    pub rx_stalls_per_min: Option<f64>,
    pub rx_rate: Option<f64>,
    pub resyncs: u32,
    pub listener_hist: &'a [f64],
    pub played_s: f64,
    pub underruns: f64,
    pub skips: f64,
    pub buffer_avg_s: Option<f64>,
    pub buffer_max_s: Option<f64>,
    pub downlink_ms: Dist,
    pub hw_ms: Option<f64>,
    pub batch_ms: f64,
    pub hub_dropped: f64,
    pub slowed_s: f64,
    pub saved_s: f64,
}

pub struct SourceFacts {
    pub frame_ms: f64,
    pub input_ms: Option<f64>,
    pub uplink_ms: Dist,
    pub source_speech_s: f64,
    pub duration_s: f64,
}

// capture, uplink, model, hub, downlink, buffer, speaker
const BUDGET: [f64; 7] = [0.06, 0.15, 2.5, 0.06, 0.15, 0.5, 0.06];
const ASSUMED: [f64; 7] = [0.0, 0.02, 0.0, 0.0, 0.02, 0.35, 0.02];
const STAGES: [&str; 7] = ["capture", "uplink", "model", "hub", "downlink", "buffer", "speaker"];

pub fn r2(v: Option<f64>) -> Option<f64> {
    v.filter(|x| x.is_finite()).map(|x| (x * 100.0).round() / 100.0)
}
fn ms(v: Option<f64>) -> Option<f64> {
    v.map(|x| x / 1000.0)
}
fn status(p50: Option<f64>, budget: f64) -> &'static str {
    match p50 {
        None => "không có số liệu",
        Some(p) if p <= budget => "ok",
        Some(p) if p <= budget * 1.5 => "cao",
        _ => "vượt",
    }
}
fn quantile(sorted: &[f64], p: f64) -> f64 {
    let n = sorted.len();
    let i = ((p / 100.0 * n as f64).ceil() as i64 - 1).clamp(0, n as i64 - 1) as usize;
    sorted[i]
}
fn opt(v: Option<f64>) -> String {
    v.map(num_str).unwrap_or_else(|| "—".into())
}

struct Row {
    order: u32,
    stage: &'static str,
    what: String,
    p50: Option<f64>,
    p95: Option<f64>,
    budget: Option<f64>,
    share: Option<f64>,
    status: &'static str,
    basis: &'static str,
}

impl Row {
    fn to_json(&self) -> Value {
        json!({ "order": self.order, "stage": self.stage, "what": self.what, "p50_s": self.p50, "p95_s": self.p95, "budget_s": self.budget, "share": self.share, "status": self.status, "basis": self.basis })
    }
}

/// Trả (stages, verdict, findings) dạng JSON đúng như bản JS.
pub fn analyze_lane(lane: &LaneFacts, src: &SourceFacts) -> (Value, Value, Value) {
    let listener_ok = lane.played_s >= 20.0;
    let inp = src.input_ms.unwrap_or(0.0) / 1000.0;
    let cap50 = src.frame_ms / 2.0 / 1000.0 + inp;
    let cap95 = src.frame_ms / 1000.0 + inp;
    let p50s = [Some(cap50), ms(src.uplink_ms.p50), lane.model.p50, Some(lane.batch_ms / 2000.0), ms(lane.downlink_ms.p50), lane.buffer_avg_s, ms(lane.hw_ms)];
    let p95s = [Some(cap95), ms(src.uplink_ms.p95), lane.model.p95, Some(lane.batch_ms / 1000.0), ms(lane.downlink_ms.p95), lane.buffer_max_s, None];
    let whats = [
        format!("Thu âm: gom khung {} ms{}", num_str(src.frame_ms), src.input_ms.map(|i| format!(" + trễ vào trình duyệt {} ms", i.round())).unwrap_or_default()),
        "Mạng lên: máy nguồn → server (đồng hồ đồng bộ kiểu NTP)".into(),
        "Model: server → nhà cung cấp → giọng dịch về server (L_model)".into(),
        format!("Server gộp gói cho hội trường đông ({} ms)", num_str(lane.batch_ms)),
        "Mạng xuống: server → điện thoại người nghe (RTT/2)".into(),
        "Hàng chờ trình phát (chống giật, tự giãn)".into(),
        "Loa: trễ phần cứng của thiết bị nghe".into(),
    ];
    let bases = ["ước tính", "đo", "đo", "cấu hình", "đo", "đo", "đo"];
    let mut parts: Vec<Row> = (0..7)
        .map(|i| Row {
            order: i as u32 + 1,
            stage: STAGES[i],
            what: whats[i].clone(),
            p50: if i == 2 { lane.model.p50 } else { r2(p50s[i]) },
            p95: if i == 2 { lane.model.p95 } else { r2(p95s[i]) },
            budget: Some(BUDGET[i]),
            share: None,
            status: status(p50s[i], BUDGET[i]),
            basis: bases[i],
        })
        .collect();
    let sum: f64 = parts.iter().map(|p| p.p50.unwrap_or(0.0)).sum();
    for p in parts.iter_mut() {
        p.share = if sum > 0.0 { p.p50.and_then(|v| r2(Some(v / sum))) } else { None };
    }
    let non_model: f64 = parts.iter().enumerate().filter(|(i, _)| *i != 2).map(|(i, p)| p.p50.unwrap_or(ASSUMED[i])).sum();

    let (share3, share5, p50, p95, measured);
    if listener_ok {
        share3 = hist_share_interp(lane.listener_hist, 3.0);
        share5 = hist_share_interp(lane.listener_hist, 5.0);
        p50 = hist_percentile_interp(lane.listener_hist, 50.0);
        p95 = hist_percentile_interp(lane.listener_hist, 95.0);
        measured = lane.played_s;
    } else if !lane.model_samples.is_empty() {
        let mut sorted = lane.model_samples.to_vec();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let n = sorted.len() as f64;
        let le3 = sorted.iter().filter(|v| **v + non_model <= 3.0).count() as f64;
        let le5 = sorted.iter().filter(|v| **v + non_model <= 5.0).count() as f64;
        share3 = Some(le3 / n);
        share5 = Some(le5 / n);
        p50 = r2(Some(quantile(&sorted, 50.0) + non_model));
        p95 = r2(Some(quantile(&sorted, 95.0) + non_model));
        measured = lane.model_measured_s;
    } else {
        share3 = hist_share_interp(lane.model_hist, 3.0 - non_model);
        share5 = hist_share_interp(lane.model_hist, 5.0 - non_model);
        p50 = hist_percentile_interp(lane.model_hist, 50.0).and_then(|m| r2(Some(m + non_model)));
        p95 = hist_percentile_interp(lane.model_hist, 95.0).and_then(|m| r2(Some(m + non_model)));
        measured = lane.model_measured_s;
    }
    let p95v = p95.unwrap_or(99.0);
    let level = match p50 {
        _ if measured < 20.0 => "CHƯA ĐỦ DỮ LIỆU",
        None => "CHƯA ĐỦ DỮ LIỆU",
        Some(p) if p <= 2.0 && p95v <= 4.0 => "XUẤT SẮC",
        Some(p) if p <= 3.0 && p95v <= 5.0 => "ĐẠT CHUẨN CABIN",
        Some(p) if p <= 4.0 && p95v <= 8.0 => "CHẤP NHẬN",
        _ => "KHÔNG ĐẠT",
    };
    let passed = level == "XUẤT SẮC" || level == "ĐẠT CHUẨN CABIN";
    let per10 = (lane.played_s >= 20.0).then(|| lane.underruns / lane.played_s * 600.0);
    let continuity = match per10 {
        None => "chưa có người nghe",
        Some(v) if v <= 1.0 => "liền mạch",
        Some(v) if v <= 3.0 => "thỉnh thoảng giật",
        _ => "giật nhiều",
    };

    let mut over: Vec<&Row> = parts.iter().filter(|p| matches!((p.p50, p.budget), (Some(v), Some(b)) if b > 0.0 && v > b)).collect();
    over.sort_by(|a, b| {
        let ra = a.p50.unwrap() / a.budget.unwrap();
        let rb = b.p50.unwrap() / b.budget.unwrap();
        rb.partial_cmp(&ra).unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut by_size: Vec<&Row> = parts.iter().collect();
    by_size.sort_by(|a, b| b.p50.unwrap_or(0.0).partial_cmp(&a.p50.unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));
    let biggest = by_size[0];
    let largest = format!("{} ({} s = {}% EVS)", biggest.stage, opt(biggest.p50), biggest.share.map(|s| num_str((s * 100.0).round())).unwrap_or_else(|| "—".into()));
    let bottleneck = match over.first() {
        Some(o) => format!("{} ({} s, ngân sách {} s)", o.stage, opt(o.p50), opt(o.budget)),
        None => format!("không chặng nào vượt ngân sách; lớn nhất: {largest}"),
    };

    let info = [
        Row {
            order: 8,
            stage: "total",
            what: if listener_ok { "EVS tại tai người nghe (đo, gộp mọi điện thoại)".into() } else { "EVS ước tính = tổng các chặng".into() },
            p50,
            p95,
            budget: Some(3.0),
            share: Some(1.0),
            status: if p50.is_none() { "không có số liệu" } else if passed { "ok" } else if level == "CHẤP NHẬN" { "cao" } else { "vượt" },
            basis: if listener_ok { "đo" } else { "ước tính" },
        },
        Row { order: 9, stage: "model_head", what: format!("Trễ đầu câu: diễn giả mở lời → giọng dịch mở lời ({} lần)", lane.onset_n), p50: lane.onset.p50, p95: lane.onset.p95, budget: None, share: None, status: "thông tin", basis: "đo" },
        Row { order: 10, stage: "model_tail", what: format!("Trễ cuối câu: diễn giả ngừng → giọng dịch nói xong ({} mốc chính xác)", lane.drain_n), p50: lane.drain.p50, p95: lane.drain.p95, budget: None, share: None, status: "thông tin", basis: "đo" },
        Row { order: 11, stage: "rx_jitter", what: "Khoảng cách giữa hai gói giọng dịch từ nhà cung cấp (p50 / p99)".into(), p50: r2(ms(lane.rx_gap_ms.p50)), p95: r2(ms(lane.rx_gap_ms.p99)), budget: None, share: None, status: "thông tin", basis: "đo" },
    ];

    let mut findings: Vec<Value> = vec![];
    let mut add = |sev: &str, stage: &str, finding: String, action: &str| findings.push(json!({ "severity": sev, "stage": stage, "finding": finding, "action": action }));
    if level == "CHƯA ĐỦ DỮ LIỆU" {
        add("thấp", "total", format!("Mới đo được {} s có lời.", measured.round()), "Cần phiên dài hơn (≥ 1 phút có lời) để kết luận.");
    }
    if !listener_ok {
        add("thấp", "total", "Chưa có số đo tại tai người nghe (không có điện thoại nào nghe ≥ 20 s).".into(), "Mở trang người nghe trên ít nhất một điện thoại thật trong buổi để đo đủ 7 chặng.");
    }
    if let Some(m) = lane.model.p50 {
        if m > 3.0 {
            add("cao", "model", format!("Model trễ p50 {} s (> 3 s).", num_str(m)), "Thử nhà cung cấp khác cho ngôn ngữ này; kiểm tra nguồn có phát nhanh (video > 1,25×) không; đường mạng server → nhà cung cấp.");
        } else if m > BUDGET[2] {
            add("vừa", "model", format!("Model trễ p50 {} s (ngân sách {} s).", num_str(m), num_str(BUDGET[2])), "Đây là phần của nhà cung cấp; so sánh nhà cung cấp khác trong Cài đặt.");
        }
    }
    if let Some(o) = lane.onset.p50.filter(|v| *v > 2.5) {
        add("vừa", "model_head", format!("Model chờ lâu mới mở lời: đầu câu p50 {} s.", num_str(o)), "Model nghe đủ cụm nghĩa mới dịch; không chỉnh được phía OpenLiva. Phụ đề hiện ngay (độ trễ phụ đề = 0) để người nghe theo kịp.");
    }
    if lane.ratio_k < 0.75 && src.source_speech_s > 30.0 {
        add("thấp", "model", format!("Giọng dịch ngắn hơn lời gốc nhiều (k = {}).", num_str(lane.ratio_k)), "Model đang nén nội dung (thường do nguồn nói nhanh). Đối chiếu phụ đề nếu cần đủ ý.");
    }
    if lane.resyncs > 0 {
        add("vừa", "model", format!("Đã đồng bộ lại {} lần vì model trễ quá ngưỡng.", lane.resyncs), "Mỗi lần bỏ một đoạn giọng (phụ đề vẫn đủ). Nhiều lần: nguồn quá nhanh hoặc nhà cung cấp quá tải.");
    }
    if let Some(s) = lane.rx_stalls_per_min.filter(|v| *v > 1.0) {
        add("vừa", "rx_jitter", format!("Luồng giọng từ nhà cung cấp khựng {:.1} lần/phút (gói cách nhau ≥ 0,6 s; p99 {} ms).", s, opt(lane.rx_gap_ms.p99)), "Đệm trình phát tự giãn để chống giật. Nếu kéo dài: kiểm tra mạng server → nhà cung cấp, giảm tốc độ nguồn.");
    }
    if let Some(u) = ms(src.uplink_ms.p95).filter(|v| *v > 0.15) {
        add(if u > 0.4 { "cao" } else { "vừa" }, "uplink", format!("Mạng lên chậm: p95 {} ms.", (u * 1000.0).round()), "Dùng dây LAN cho máy phát nguồn hoặc chạy server ngay trên máy đó; tránh Wi-Fi đông người.");
    }
    if let Some(d) = ms(lane.downlink_ms.p95).filter(|v| *v > 0.15) {
        add(if d > 0.4 { "cao" } else { "vừa" }, "downlink", format!("Mạng xuống tới người nghe chậm: p95 {} ms.", (d * 1000.0).round()), "Wi-Fi hội trường quá tải hoặc yếu: thêm điểm phát, tách mạng khách/mạng dịch, dùng 5 GHz.");
    }
    if lane.hub_dropped > 0.0 {
        add("vừa", "hub", format!("Server đã bỏ {} gói vì người nghe nhận không kịp.", num_str(lane.hub_dropped)), "Mạng tới một số người nghe nghẽn; xem cột rtt trong bảng listeners.");
    }
    if let Some(b) = lane.buffer_avg_s.filter(|v| *v > BUDGET[5]) {
        add("vừa", "buffer", format!("Hàng chờ trình phát trung bình {} s (> {} s).", num_str(b), num_str(BUDGET[5])), "Đệm giãn vì luồng khựng (xem rx_jitter, downlink). Người nghe chọn mức đệm \"Nhanh\" nếu Wi-Fi tốt.");
    }
    if let Some(p) = per10.filter(|v| *v > 1.0) {
        add(if p > 3.0 { "cao" } else { "vừa" }, "buffer", format!("Giật {} lần ({:.1} lần/10 phút lời nói).", num_str(lane.underruns), p), "Nguyên nhân thường là luồng model khựng hoặc Wi-Fi người nghe; trình phát đã tự đọc chậm 0,9× khi sắp cạn và giãn đệm.");
    }
    if let Some(h) = ms(lane.hw_ms).filter(|v| *v > 0.1) {
        add("thấp", "speaker", format!("Loa/tai nghe trễ {} ms.", (h * 1000.0).round()), "Tai nghe Bluetooth thêm 100–300 ms: khuyên người nghe dùng tai nghe có dây hoặc loa điện thoại.");
    }
    if !findings.iter().any(|f| f["severity"] == "cao" || f["severity"] == "vừa") {
        findings.push(json!({ "severity": "ok", "stage": "total", "finding": format!("Mọi chặng trong ngân sách; chặng lớn nhất: {largest}."), "action": "Giữ cấu hình hiện tại." }));
    }
    let _ = (lane.rx_rate, lane.skips, lane.slowed_s, lane.saved_s, src.duration_s);

    let stages: Vec<Value> = parts.iter().chain(info.iter()).map(|r| r.to_json()).collect();
    let verdict = json!({
        "level": level,
        "basis": if listener_ok { "tai người nghe (đo)" } else { "model + ước tính các chặng còn lại" },
        "share_le3": r2(share3),
        "share_le5": r2(share5),
        "p50_s": p50,
        "p95_s": p95,
        "continuity": continuity,
        "underruns_per_10min": r2(per10),
        "bottleneck": bottleneck,
    });
    (json!(stages), verdict, json!(findings))
}
