// Xuất dữ liệu độ trễ ra Markdown / TSV / CSV kèm từ điển cột.
// Bảng được khai báo bằng đường dẫn JSON: "s.x" = tóm tắt phiên, "l.x" = làn, "x.x" = phần tử con.

use std::fs;
use std::path::Path;

use serde_json::{json, Value};

use crate::server::latency_analysis::CRITERIA_TEXT;
use crate::util::{iso, now_ms, num_str};

const STAGES_TEXT: [&str; 6] = [
    "EVS (ear–voice span) = khoảng từ lúc diễn giả nói một ý tới lúc người nghe nghe bản dịch của ý đó. Đơn vị giây (s) hoặc mili giây (ms) theo tên cột.",
    "Chuỗi 7 chặng (EVS tại tai = tổng): ① capture (máy nguồn gom khung 40 ms) → ② uplink (máy nguồn → server) → ③ model (server → nhà cung cấp AI → giọng dịch về server) → ④ hub (server gộp gói khi đông người nghe) → ⑤ downlink (server → điện thoại, RTT/2) → ⑥ buffer (hàng chờ chống giật trên điện thoại) → ⑦ speaker (trễ phần cứng loa).",
    "Trễ model đo hai cách: chính xác ở mỗi chỗ diễn giả ngừng (drain: lúc giọng dịch nói xong − lúc diễn giả ngừng; onset: lúc giọng dịch mở lời − lúc diễn giả mở lời), và liên tục bằng khớp đường tiến độ nói O(t) ≈ k·S(t − L) trong cửa sổ 20 s (sai số p50 ~0,26 s).",
    "Không thể lấy \"giờ gửi gói − giờ nhận gói\" làm độ trễ dịch: gói giọng trả về không phải bản dịch của gói vừa gửi (model gom nhiều gói thành một ý rồi mới nói). Bảng packets dùng để xem nhịp gửi/nhận, khoảng hở, khựng; độ trễ dịch nằm ở cột value_ms của gói rx và ở timeline/drains/onsets.",
    "Đồng hồ: mọi thời điểm là giờ server, tính từ đầu phiên (t_s / t_ms). Máy nguồn và điện thoại đồng bộ đồng hồ với server kiểu NTP (lấy mẫu RTT nhỏ nhất), sai số ≤ RTT/2.",
    "Trình phát: chỉ nói nhanh (1,10–1,35×, giữ cao độ) khi hàng chờ dư > 0,6 s; nói chậm 0,9× khi hàng chờ < 50% mức đệm (tránh im/giật); rút khoảng lặng; quá xa thì bỏ đoạn tại chỗ ngắt câu.",
];

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ExportFormat {
    Md,
    Tsv,
    Csv,
}

impl ExportFormat {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "md" => Some(ExportFormat::Md),
            "tsv" => Some(ExportFormat::Tsv),
            "csv" => Some(ExportFormat::Csv),
            _ => None,
        }
    }
    fn ext(self) -> &'static str {
        match self {
            ExportFormat::Md => "md",
            ExportFormat::Tsv => "tsv",
            ExportFormat::Csv => "csv",
        }
    }
}

struct Table {
    name: &'static str,
    title: &'static str,
    desc: &'static str,
    columns: Vec<(&'static str, &'static str)>,
    rows: Vec<Vec<Value>>,
}

fn g<'a>(v: &'a Value, path: &str) -> &'a Value {
    let mut cur = v;
    for k in path.split('.') {
        cur = &cur[k];
    }
    cur
}

fn r2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// (tên cột, mô tả, đường dẫn) → cột + hàm lấy ô.
type Spec = (&'static str, &'static str, &'static str);

fn pick(spec: &[Spec], ctx: &[(&str, &Value)]) -> Vec<Value> {
    spec.iter()
        .map(|(_, _, p)| {
            let (root, rest) = p.split_once('.').unwrap_or((p, ""));
            let base = ctx.iter().find(|(n, _)| *n == root).map(|(_, v)| *v).unwrap_or(&Value::Null);
            if rest.is_empty() { base.clone() } else { g(base, rest).clone() }
        })
        .collect()
}

fn cols(spec: &[Spec]) -> Vec<(&'static str, &'static str)> {
    spec.iter().map(|(n, d, _)| (*n, *d)).collect()
}

const SESSIONS: &[Spec] = &[
    ("session_id", "Mã phiên", "s.session_id"),
    ("started_at", "Bắt đầu (ISO, UTC)", "s.started_at"),
    ("ended_at", "Kết thúc (trống = đang chạy hoặc server tắt đột ngột)", "s.ended_at"),
    ("duration_s", "Thời lượng phiên (s)", "s.duration_s"),
    ("mode", "Kiểu dịch (VOICE = giọng dịch + phụ đề)", "s.mode"),
    ("source_speech_s", "Tổng giây diễn giả có nói (đã bỏ khoảng lặng)", "s.source_speech_s"),
    ("capture_frame_ms", "Độ dài khung âm máy nguồn gửi lên (ms)", "s.source.frame_ms"),
    ("capture_input_ms", "Trễ vào của trình duyệt máy nguồn (ms, AudioContext.baseLatency)", "s.source.input_ms"),
    ("uplink_p50_ms", "Mạng lên máy nguồn → server, trung vị (ms)", "s.source.uplink_ms.p50"),
    ("uplink_p95_ms", "Mạng lên, phân vị 95 (ms)", "s.source.uplink_ms.p95"),
    ("uplink_max_ms", "Mạng lên, lớn nhất (ms)", "s.source.uplink_ms.max"),
    ("uplink_samples", "Số lần đo mạng lên (~4 lần/s)", "s.source.uplink_samples"),
    ("source_rtt_p50_ms", "RTT ping máy nguồn ↔ server, trung vị (ms)", "s.source.rtt_ms.p50"),
    ("source_frames", "Số gói âm nguồn server đã nhận", "s.source.frames"),
    ("packets_file", "File từng gói (data/latency/packets)", "s.packets_file"),
];

const LANES: &[Spec] = &[
    ("session_id", "Mã phiên", "s.session_id"),
    ("lane", "Ngôn ngữ đích", "l.lang"),
    ("provider", "Nhà cung cấp (gemini/openai/soniox; nhiều = đã chuyển dự phòng)", "l.provider"),
    ("verdict", "Kết luận theo tiêu chí (ĐẠT CHUẨN CABIN / CHẤP NHẬN / KHÔNG ĐẠT / CHƯA ĐỦ DỮ LIỆU)", "l.verdict.level"),
    ("verdict_basis", "Căn cứ kết luận: đo tại tai người nghe, hoặc trễ model + ước tính phần còn lại", "l.verdict.basis"),
    ("evs_p50_s", "EVS dùng để kết luận, trung vị (s)", "l.verdict.p50_s"),
    ("evs_p95_s", "EVS dùng để kết luận, p95 (s)", "l.verdict.p95_s"),
    ("evs_share_le3", "Tỉ lệ thời gian EVS ≤ 3 s", "l.verdict.share_le3"),
    ("evs_share_le5", "Tỉ lệ thời gian EVS ≤ 5 s", "l.verdict.share_le5"),
    ("continuity", "Độ liền mạch (theo số lần giật / 10 phút lời nói)", "l.verdict.continuity"),
    ("underruns_per_10min", "Số lần hết đệm (giật) mỗi 10 phút lời nói", "l.verdict.underruns_per_10min"),
    ("bottleneck", "Điểm nghẽn chính (chặng vượt ngân sách nhiều nhất)", "l.verdict.bottleneck"),
    ("model_p50_s", "Trễ model, trung vị (s) — chặng ③", "l.model_lag_s.p50"),
    ("model_p90_s", "Trễ model p90 (s)", "l.model_lag_s.p90"),
    ("model_p95_s", "Trễ model p95 (s)", "l.model_lag_s.p95"),
    ("model_max_s", "Trễ model lớn nhất (s)", "l.model_lag_s.max"),
    ("model_share_le3", "Tỉ lệ thời gian trễ model ≤ 3 s", "l.model_lag_s.share_le3"),
    ("model_measured_s", "Số giây có lời đã đo trễ model", "l.model_lag_s.measured_s"),
    ("drain_n", "Số mốc chính xác cuối câu", "l.drains"),
    ("drain_p50_s", "Trễ cuối câu (diễn giả ngừng → giọng dịch nói xong), trung vị (s)", "l.drain_lag_s.p50"),
    ("drain_p90_s", "Trễ cuối câu p90 (s)", "l.drain_lag_s.p90"),
    ("drain_max_s", "Trễ cuối câu lớn nhất (s)", "l.drain_lag_s.max"),
    ("onset_n", "Số lần đo trễ đầu câu", "l.onset_lag_s.n"),
    ("onset_p50_s", "Trễ đầu câu (diễn giả mở lời → giọng dịch mở lời), trung vị (s)", "l.onset_lag_s.p50"),
    ("onset_p90_s", "Trễ đầu câu p90 (s)", "l.onset_lag_s.p90"),
    ("ratio_k", "Giây giọng dịch / giây lời nguồn (< 1: model nén nội dung)", "l.ratio_k"),
    ("rx_packets", "Số gói giọng dịch nhận từ nhà cung cấp", "l.rx.packets"),
    ("rx_audio_s", "Tổng giây giọng nhận (kể cả im)", "l.rx.audio_s"),
    ("rx_speech_s", "Tổng giây giọng có lời", "l.rx.speech_s"),
    ("rx_rate", "Giây giọng nhận / giây đồng hồ (≈ 1: đúng thời gian thực)", "l.rx.rate"),
    ("rx_gap_p50_ms", "Khoảng cách giữa hai gói giọng, trung vị (ms)", "l.rx.gap_ms.p50"),
    ("rx_gap_p99_ms", "Khoảng cách giữa hai gói, p99 (ms)", "l.rx.gap_ms.p99"),
    ("rx_gap_max_ms", "Khoảng cách lớn nhất (ms)", "l.rx.gap_ms.max"),
    ("rx_stalls", "Số lần nhà cung cấp khựng (gói kế tới ≥ 600 ms khi đang có lời)", "l.rx.stalls"),
    ("rx_stalls_per_min", "Khựng mỗi phút", "l.rx.stalls_per_min"),
    ("resyncs", "Số lần đồng bộ lại (mở lại phiên dịch, bỏ phần còn nợ)", "l.resyncs"),
    ("hub_batch_ms", "Nhịp gộp gói của server (ms; 0 khi < 500 người nghe)", "l.hub.batch_ms"),
    ("hub_dropped", "Gói server bỏ vì người nghe nhận không kịp (cộng dồn cả phòng)", "l.hub.dropped"),
    ("listener_devices", "Số điện thoại người nghe đã báo số liệu", "l.listener.devices"),
    ("listener_reports", "Số báo cáo 10 s", "l.listener.reports"),
    ("played_s", "Tổng giây lời đã phát (cộng mọi điện thoại)", "l.listener.played_s"),
    ("ear_evs_p50_s", "EVS đo tại tai người nghe, trung vị (s)", "l.listener.evs_s.p50"),
    ("ear_evs_p90_s", "EVS tại tai p90 (s)", "l.listener.evs_s.p90"),
    ("ear_evs_max_s", "EVS tại tai lớn nhất (s)", "l.listener.evs_s.max"),
    ("downlink_p50_ms", "Mạng xuống server → điện thoại (RTT/2), trung vị (ms)", "l.listener.downlink_ms.p50"),
    ("downlink_p95_ms", "Mạng xuống p95 (ms)", "l.listener.downlink_ms.p95"),
    ("buffer_avg_s", "Hàng chờ trình phát trung bình lúc có lời (s)", "l.listener.buffer_avg_s"),
    ("buffer_max_s", "Hàng chờ lớn nhất (s)", "l.listener.buffer_max_s"),
    ("jitter_avg_s", "Độ lệch nhịp đến của gói trên điện thoại, trung bình (s)", "l.listener.jitter_avg_s"),
    ("speaker_ms", "Trễ phần cứng loa, trung bình (ms)", "l.listener.hw_ms"),
    ("saved_by_speed_s", "Giây rút được nhờ nói nhanh", "l.listener.saved_by_speed_s"),
    ("slowed_s", "Giây lời đã phát chậm 0,9× để tránh giật", "l.listener.slowed_s"),
    ("trimmed_silence_s", "Giây khoảng lặng đã rút", "l.listener.trimmed_silence_s"),
    ("skipped_s", "Giây giọng cũ đã bỏ để bắt kịp", "l.listener.skipped_s"),
    ("skips", "Số lần bỏ đoạn", "l.listener.skips"),
    ("underruns", "Số lần hết đệm (giật)", "l.listener.underruns"),
];

const STAGES: &[Spec] = &[
    ("session_id", "Mã phiên", "s.session_id"),
    ("lane", "Ngôn ngữ đích", "l.lang"),
    ("order", "Thứ tự trong chuỗi", "x.order"),
    ("stage", "Mã chặng", "x.stage"),
    ("what", "Mô tả", "x.what"),
    ("p50_s", "Trung vị (s)", "x.p50_s"),
    ("p95_s", "p95 (s; speaker: trống)", "x.p95_s"),
    ("budget_s", "Ngân sách (s) để tổng EVS ≤ 3 s", "x.budget_s"),
    ("share", "Phần của EVS theo p50 (0–1)", "x.share"),
    ("status", "ok ≤ ngân sách · cao ≤ 1,5× · vượt > 1,5×", "x.status"),
    ("basis", "đo / ước tính / cấu hình", "x.basis"),
];

const DIAGNOSIS: &[Spec] = &[
    ("session_id", "Mã phiên", "s.session_id"),
    ("lane", "Ngôn ngữ đích", "l.lang"),
    ("severity", "Mức", "x.severity"),
    ("stage", "Chặng liên quan", "x.stage"),
    ("finding", "Phát hiện", "x.finding"),
    ("action", "Việc nên làm", "x.action"),
];

const ONSETS: &[Spec] = &[
    ("session_id", "Mã phiên", "s.session_id"),
    ("lane", "Ngôn ngữ đích", "l.lang"),
    ("t_s", "Lúc diễn giả mở lời (s từ đầu phiên)", "x.t"),
    ("lag_s", "Trễ đầu câu (s)", "x.lag_s"),
];

const EVENTS: &[Spec] = &[
    ("session_id", "Mã phiên", "s.session_id"),
    ("lane", "Ngôn ngữ đích (- = cả phòng)", "x.lane"),
    ("t_s", "Thời điểm (s từ đầu phiên)", "x.t"),
    ("kind", "Loại", "x.kind"),
    ("detail", "Chi tiết", "x.detail"),
];

const LISTENERS: &[Spec] = &[
    ("session_id", "Mã phiên", "s.session_id"),
    ("lane", "Ngôn ngữ đang nghe", "l.lang"),
    ("t_s", "Lúc server nhận báo cáo (s từ đầu phiên)", "x.t"),
    ("listener", "Mã điện thoại (ngẫu nhiên)", "x.id"),
    ("dev", "mobile / desktop", "x.dev"),
    ("codec", "Mã hóa âm (ulaw16 / adpcm16 / pcm24)", "x.codec"),
    ("played_s", "Giây lời đã phát trong 10 s", "x.played_s"),
    ("evs_p50_s", "EVS tại tai, trung vị (s; biên trên ô histogram)", "x.evs_p50_s"),
    ("evs_max_s", "EVS lớn nhất (s)", "x.evs_max_s"),
    ("buffer_avg_s", "Hàng chờ trung bình lúc có lời (s)", "x.q_avg_s"),
    ("buffer_max_s", "Hàng chờ lớn nhất (s)", "x.q_max_s"),
    ("target_s", "Mức đệm mục tiêu (s, tự giãn theo độ khựng)", "x.target_s"),
    ("jitter_s", "Biên độ lệch nhịp đến của gói (s)", "x.jitter_s"),
    ("rtt_ms", "RTT ping tới server, trung vị (ms)", "x.rtt_ms"),
    ("rtt_max_ms", "RTT lớn nhất (ms)", "x.rtt_max_ms"),
    ("speaker_ms", "Trễ phần cứng loa (ms)", "x.hw_ms"),
    ("gap_p95_ms", "Khoảng cách giữa hai gói tới điện thoại, p95 (ms)", "x.gap_p95_ms"),
    ("underruns", "Số lần hết đệm (giật)", "x.underruns"),
    ("skips", "Số lần bỏ đoạn", "x.skips"),
    ("saved_s", "Giây rút nhờ nói nhanh", "x.saved_s"),
    ("slowed_s", "Giây phát chậm 0,9×", "x.slow_s"),
    ("trimmed_s", "Giây khoảng lặng đã rút", "x.trimmed_s"),
    ("skipped_s", "Giây đã bỏ", "x.skipped_s"),
    ("evs_includes_network", "EVS đã gồm mạng xuống + nhịp gộp (true ở trình phát mới)", "x.evs_net"),
];

fn lanes_of(d: &Value) -> &[Value] {
    d["summary"]["lanes"].as_array().map(|v| v.as_slice()).unwrap_or(&[])
}
fn arr(v: &Value) -> &[Value] {
    v.as_array().map(|v| v.as_slice()).unwrap_or(&[])
}

/// Bảng có một dòng cho mỗi phần tử con (`sub`) của mỗi làn tóm tắt.
fn per_summary_lane(ds: &[Value], spec: &[Spec], sub: &str) -> Vec<Vec<Value>> {
    let mut rows = vec![];
    for d in ds {
        let s = &d["summary"];
        for l in lanes_of(d) {
            for x in arr(&l[sub]) {
                rows.push(pick(spec, &[("s", s), ("l", l), ("x", x)]));
            }
        }
    }
    rows
}

/// Bảng có một dòng cho mỗi phần tử con của mỗi làn chi tiết (lanes ở gốc file).
fn per_detail_lane(ds: &[Value], spec: &[Spec], sub: &str) -> Vec<Vec<Value>> {
    let mut rows = vec![];
    for d in ds {
        let s = &d["summary"];
        for l in arr(&d["lanes"]) {
            for x in arr(&l[sub]) {
                rows.push(pick(spec, &[("s", s), ("l", l), ("x", x)]));
            }
        }
    }
    rows
}

fn stages_table(ds: &[Value]) -> Table {
    Table { name: "stages", title: "Ngân sách độ trễ theo chặng", desc: "Mỗi chặng của chuỗi; dòng total = EVS. Dòng model_head / model_tail / rx_jitter là thông tin thêm (không cộng vào tổng).", columns: cols(STAGES), rows: per_summary_lane(ds, STAGES, "stages") }
}

fn tables(dir: &Path, ds: &[Value], packets: bool) -> Vec<Table> {
    let mut t = vec![
        Table { name: "sessions", title: "Phiên", desc: "Một dòng mỗi phiên.", columns: cols(SESSIONS), rows: ds.iter().map(|d| pick(SESSIONS, &[("s", &d["summary"])])).collect() },
        Table {
            name: "lanes",
            title: "Tóm tắt theo ngôn ngữ đích",
            desc: "Một dòng mỗi phiên × ngôn ngữ đích. Tỉ lệ (share) là 0–1 theo THỜI GIAN có lời.",
            columns: cols(LANES),
            rows: ds.iter().flat_map(|d| lanes_of(d).iter().map(move |l| pick(LANES, &[("s", &d["summary"]), ("l", l)]))).collect(),
        },
        stages_table(ds),
        Table { name: "diagnosis", title: "Chẩn đoán và việc nên làm", desc: "Phát hiện tự động theo ngân sách chặng; severity: cao / vừa / thấp / ok.", columns: cols(DIAGNOSIS), rows: per_summary_lane(ds, DIAGNOSIS, "findings") },
    ];
    // drains: có cột tính thêm (sai số ước lượng).
    let mut drains = vec![];
    for d in ds {
        for l in arr(&d["lanes"]) {
            for x in arr(&l["drains"]) {
                let est = x["est_s"].as_f64();
                let lag = x["lag_s"].as_f64();
                let err = match (est, lag) {
                    (Some(e), Some(l)) if e > 0.0 => json!(r2(e - l)),
                    _ => Value::Null,
                };
                drains.push(vec![d["summary"]["session_id"].clone(), l["lang"].clone(), x["t"].clone(), x["lag_s"].clone(), x["pause_s"].clone(), x["src_s"].clone(), x["out_s"].clone(), x["est_s"].clone(), err]);
            }
        }
    }
    t.push(Table {
        name: "drains",
        title: "Mốc chính xác cuối câu",
        desc: "Mỗi lần diễn giả ngừng ≥ 0,45 s và giọng dịch nói xong phần của mình.",
        columns: vec![
            ("session_id", "Mã phiên"),
            ("lane", "Ngôn ngữ đích"),
            ("t_s", "Lúc chốt mốc (s từ đầu phiên)"),
            ("lag_s", "Trễ = giọng dịch ngừng − diễn giả ngừng (s)"),
            ("pause_s", "Diễn giả đã im bao lâu tới lúc chốt (s)"),
            ("src_s", "Giây có lời của diễn giả từ mốc trước"),
            ("out_s", "Giây có lời của giọng dịch từ mốc trước"),
            ("est_before_s", "Ước lượng liên tục ngay trước mốc (s)"),
            ("est_error_s", "Sai số ước lượng = est_before − lag (s)"),
        ],
        rows: drains,
    });
    t.push(Table { name: "onsets", title: "Trễ đầu câu", desc: "Diễn giả mở lời sau khoảng ngừng (giọng dịch đang im) → giọng dịch mở lời.", columns: cols(ONSETS), rows: per_detail_lane(ds, ONSETS, "onsets") });
    t.push(Table {
        name: "events",
        title: "Sự kiện",
        desc: "stall = nhà cung cấp khựng; resync = đồng bộ lại; rotate/reconnect = xoay phiên/nối lại kết nối nhà cung cấp; provider = đổi nhà cung cấp.",
        columns: cols(EVENTS),
        rows: ds.iter().flat_map(|d| arr(&d["events"]).iter().map(move |x| pick(EVENTS, &[("s", &d["summary"]), ("x", x)]))).collect(),
    });
    t.push(Table { name: "listeners", title: "Báo cáo từng điện thoại người nghe (mỗi 10 s)", desc: "Mỗi dòng = 10 s của một điện thoại. listener = mã ngẫu nhiên của trình duyệt (không định danh người).", columns: cols(LISTENERS), rows: per_detail_lane(ds, LISTENERS, "listeners") });
    let mut tl = vec![];
    for d in ds {
        for l in arr(&d["lanes"]) {
            for r in arr(&l["timeline"]) {
                let r = arr(r);
                let kind = match r.get(2).and_then(|v| v.as_f64()) {
                    Some(k) if k == 0.0 => "idle",
                    Some(k) if k == 1.0 => "est",
                    _ => "drain",
                };
                let mut row = vec![d["summary"]["session_id"].clone(), l["lang"].clone(), r.first().cloned().unwrap_or(Value::Null), r.get(1).cloned().unwrap_or(Value::Null), json!(kind)];
                if r.len() > 3 {
                    row.extend(r[3..].iter().cloned());
                } else {
                    row.extend(std::iter::repeat_n(Value::Null, 8));
                }
                tl.push(row);
            }
        }
    }
    t.push(Table {
        name: "timeline",
        title: "Dòng thời gian mỗi giây",
        desc: "Một dòng mỗi giây × ngôn ngữ. Dùng để vẽ trễ theo thời gian, tìm lúc trễ tăng và nguyên nhân (nguồn nói dồn, nhà cung cấp khựng, mạng lên chậm).",
        columns: vec![
            ("session_id", "Mã phiên"),
            ("lane", "Ngôn ngữ đích"),
            ("t_s", "Giây từ đầu phiên"),
            ("model_lag_s", "Trễ model (s, đã làm mượt; 0 khi cả hai đang im)"),
            ("lag_kind", "idle = cả hai im · est = ước lượng liên tục · drain = mốc chính xác"),
            ("src_speech_ms", "Số ms diễn giả có nói trong giây này"),
            ("rx_audio_ms", "Số ms giọng dịch nhận được trong giây này (≈ 1000 với luồng liên tục)"),
            ("rx_speech_ms", "Số ms giọng dịch có lời"),
            ("rx_max_gap_ms", "Khoảng hở lớn nhất giữa hai gói giọng trong giây này (ms)"),
            ("uplink_ms", "Mạng lên đo gần nhất (ms)"),
            ("listeners", "Số người nghe ngôn ngữ này"),
            ("hub_batch_ms", "Nhịp gộp gói của server (ms)"),
            ("out_chars", "Số chữ bản dịch tới trong giây này"),
        ],
        rows: tl,
    });
    if packets {
        let mut rows = vec![];
        for d in ds {
            let s = &d["summary"];
            let Some(f) = s["packets_file"].as_str() else { continue };
            let Ok(txt) = fs::read_to_string(dir.join("packets").join(f)) else { continue };
            for line in txt.split('\n').skip(1).filter(|l| !l.is_empty()) {
                let mut row = vec![s["session_id"].clone()];
                row.extend(line.split('\t').map(|c| json!(c)));
                rows.push(row);
            }
        }
        t.push(Table {
            name: "packets",
            title: "Từng gói âm thanh",
            desc: "src = gói âm nguồn tới server (khung 40 ms) · up = một lần đo mạng lên (value_ms = ms từ lúc máy nguồn gửi tới lúc server nhận) · rx = gói giọng dịch tới từ nhà cung cấp (value_ms = trễ model lúc đó).",
            columns: vec![
                ("session_id", "Mã phiên"),
                ("t_ms", "Lúc server nhận (ms từ đầu phiên)"),
                ("dir", "src / up / rx"),
                ("lane", "Ngôn ngữ (rx) hoặc -"),
                ("bytes", "Kích thước gói (byte; PCM16: nguồn 32 byte/ms, giọng dịch 48 byte/ms)"),
                ("audio_ms", "Độ dài âm thanh của gói (ms)"),
                ("dbfs", "Mức âm (dBFS; ≤ −45 coi là im; Gemini gửi −120 khi im)"),
                ("gap_ms", "Cách gói trước cùng loại bao lâu (ms)"),
                ("value_ms", "up: mạng lên (ms) · rx: trễ model hiện tại (ms)"),
            ],
            rows,
        });
    }
    t
}

pub fn load_detail(dir: &Path, id: &str) -> Option<Value> {
    let sdir = dir.join("sessions");
    let stem: String = id.chars().take(8).collect();
    let mut files: Vec<String> = fs::read_dir(&sdir).ok()?.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|x| x.ends_with(&format!("_{stem}.json"))).collect();
    files.sort();
    let f = files.pop()?;
    let d: Value = serde_json::from_str(&fs::read_to_string(sdir.join(f)).ok()?).ok()?;
    d["summary"]["session_id"].as_str().filter(|s| s.starts_with(&stem))?;
    Some(d)
}

pub fn list_sessions(dir: Option<&Path>, n: usize) -> Vec<Value> {
    let Some(dir) = dir else { return vec![] };
    let sdir = dir.join("sessions");
    let mut files: Vec<String> = fs::read_dir(&sdir).map(|rd| rd.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|x| x.ends_with(".json")).collect()).unwrap_or_default();
    files.sort();
    files.reverse();
    let mut out = vec![];
    for f in files {
        if let Some(v) = fs::read_to_string(sdir.join(&f)).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
            out.push(v["summary"].clone());
        }
        if out.len() >= n {
            break;
        }
    }
    out.sort_by(|a, b| b["started_at"].as_str().unwrap_or("").cmp(a["started_at"].as_str().unwrap_or("")));
    out
}

fn cell_text(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::Bool(b) => if *b { "true".into() } else { "false".into() },
        Value::Number(n) => n.as_f64().filter(|f| f.is_finite()).map(num_str).unwrap_or_default(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn tsv_cell(v: &Value) -> String {
    static RE: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| regex::Regex::new(r"[\t\r\n]+").unwrap());
    RE.replace_all(&cell_text(v), " ").into_owned()
}

fn csv_cell(v: &Value) -> String {
    let s = cell_text(v);
    if s.contains(['"', ',', '\r', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

fn md_cell(v: &Value) -> String {
    static RE: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| regex::Regex::new(r"[\r\n]+").unwrap());
    let s = cell_text(v);
    if s.is_empty() {
        "—".into()
    } else {
        RE.replace_all(&s.replace('|', "\\|"), " ").into_owned()
    }
}

fn delimited(t: &Table, fmt: ExportFormat) -> String {
    let (cell, sep): (fn(&Value) -> String, &str) = if fmt == ExportFormat::Tsv { (tsv_cell, "\t") } else { (csv_cell, ",") };
    let mut lines = vec![t.columns.iter().map(|c| cell(&json!(c.0))).collect::<Vec<_>>().join(sep)];
    for r in &t.rows {
        lines.push(r.iter().map(cell).collect::<Vec<_>>().join(sep));
    }
    lines.join("\n")
}

fn md_table(columns: &[&str], rows: &[Vec<Value>]) -> String {
    let head = format!("| {} |\n|{}|", columns.join(" | "), columns.iter().map(|_| "---").collect::<Vec<_>>().join("|"));
    let mut out = vec![head];
    for r in rows {
        out.push(format!("| {} |", r.iter().map(md_cell).collect::<Vec<_>>().join(" | ")));
    }
    out.join("\n")
}

const MD_TABLE_MAX_ROWS: usize = 150;

pub struct ExportResult {
    pub filename: String,
    pub content_type: &'static str,
    pub body: String,
    pub sessions: usize,
}

fn opt_s(v: &Value) -> String {
    let t = cell_text(v);
    if t.is_empty() { "—".into() } else { t }
}

pub fn export_latency(dir: &Path, ids: &[String], fmt: ExportFormat, packets: bool) -> ExportResult {
    let mut ds: Vec<Value> = ids.iter().filter_map(|id| load_detail(dir, id)).collect();
    ds.sort_by(|a, b| a["summary"]["started_at"].as_str().unwrap_or("").cmp(b["summary"]["started_at"].as_str().unwrap_or("")));
    let tables = tables(dir, &ds, packets);
    let now = iso(now_ms());
    let stamp: String = now.chars().take(16).map(|c| if c == ':' || c == 'T' { '-' } else { c }).collect();
    let filename = format!("openliva-latency_{stamp}_{}-phien.{}", ds.len(), fmt.ext());
    let title = format!("OpenLiva — dữ liệu độ trễ dịch đuổi (EVS) · {} phiên · xuất {now}", ds.len());
    let when = |s: &Value| s["started_at"].as_str().unwrap_or("").chars().take(16).collect::<String>().replacen('T', " ", 1);
    let short = |s: &Value| s["session_id"].as_str().unwrap_or("").chars().take(8).collect::<String>();

    if fmt == ExportFormat::Md {
        let mut out: Vec<String> = vec![format!("# {title}"), String::new(), "## Cách đọc (cho người và AI)".into(), String::new()];
        out.extend(STAGES_TEXT.iter().map(|x| format!("- {x}")));
        out.extend([String::new(), "**Tiêu chí:**".into(), String::new()]);
        out.extend(CRITERIA_TEXT.iter().map(|x| format!("- {x}")));
        out.extend([String::new(), "## Kết luận nhanh".into(), String::new()]);
        let mut quick = vec![];
        for d in &ds {
            let s = &d["summary"];
            for l in lanes_of(d) {
                let v = &l["verdict"];
                let has = v.is_object();
                let m = &l["model_lag_s"];
                quick.push(vec![
                    json!(format!("{} · {} · {}′", when(s), short(s), num_str((s["duration_s"].as_f64().unwrap_or(0.0) / 60.0).round()))),
                    l["lang"].clone(),
                    if has { v["level"].clone() } else { json!("(phiên cũ, chưa có phân tích)") },
                    json!(if has { format!("{} / {}", opt_s(&v["p50_s"]), opt_s(&v["p95_s"])) } else { format!("{} / {} (model)", opt_s(&m["p50"]), opt_s(&m["p95"])) }),
                    if has && !v["share_le3"].is_null() { v["share_le3"].clone() } else { m["share_le3"].clone() },
                    v["continuity"].clone(),
                    v["bottleneck"].clone(),
                ]);
            }
        }
        out.push(md_table(&["phiên", "ngôn ngữ", "kết luận", "EVS p50 / p95 (s)", "≤ 3 s", "liền mạch", "điểm nghẽn"], &quick));
        out.push(String::new());
        for d in &ds {
            let s = &d["summary"];
            for l in lanes_of(d) {
                let stages = arr(&l["stages"]);
                let findings = arr(&l["findings"]);
                if stages.is_empty() && findings.is_empty() {
                    continue;
                }
                out.push(format!("### {} · {} → {} ({})", when(s), short(s), l["lang"].as_str().unwrap_or(""), l["provider"].as_str().unwrap_or("")));
                out.push(String::new());
                if !stages.is_empty() {
                    let names: Vec<&str> = STAGES[2..].iter().map(|c| c.0).collect();
                    let rows: Vec<Vec<Value>> = stages.iter().map(|x| pick(&STAGES[2..], &[("s", s), ("l", l), ("x", x)])).collect();
                    out.push(md_table(&names, &rows));
                    out.push(String::new());
                }
                for f in findings {
                    out.push(format!("- **[{}] {}:** {} → {}", cell_text(&f["severity"]), cell_text(&f["stage"]), cell_text(&f["finding"]), cell_text(&f["action"])));
                }
                out.push(String::new());
            }
        }
        out.extend(["## Dữ liệu".into(), String::new(), "Mỗi bảng có từ điển cột. Bảng dài được để dạng TSV trong khối code (dán thẳng vào pandas/Excel được).".into(), String::new()]);
        for t in &tables {
            out.extend([format!("### Bảng `{}` — {} ({} dòng)", t.name, t.title, t.rows.len()), String::new(), t.desc.into(), String::new()]);
            out.extend(t.columns.iter().map(|(n, d)| format!("- `{n}`: {d}")));
            out.push(String::new());
            if t.rows.is_empty() {
                out.extend(["_(không có dòng nào)_".into(), String::new()]);
            } else if t.rows.len() <= MD_TABLE_MAX_ROWS && t.name != "timeline" && t.name != "packets" {
                let names: Vec<&str> = t.columns.iter().map(|c| c.0).collect();
                out.extend([md_table(&names, &t.rows), String::new()]);
            } else {
                out.extend(["```tsv".into(), delimited(t, ExportFormat::Tsv), "```".into(), String::new()]);
            }
        }
        return ExportResult { filename, content_type: "text/markdown; charset=utf-8", body: out.join("\n"), sessions: ds.len() };
    }

    let c = |s: &str| format!("# {s}");
    let mut out: Vec<String> = vec![c(&title), c(""), c("CÁCH ĐỌC:")];
    out.extend(STAGES_TEXT.iter().map(|x| c(&format!("- {x}"))));
    out.push(c("TIÊU CHÍ:"));
    out.extend(CRITERIA_TEXT.iter().map(|x| c(&format!("- {x}"))));
    out.push(c(""));
    out.push(c(&format!(
        "ĐỊNH DẠNG: các bảng nối tiếp nhau; mỗi bảng bắt đầu bằng dòng \"## table: <tên>\", kế đến dòng tên cột ({}), rồi dữ liệu. Ô trống = không có số liệu.",
        if fmt == ExportFormat::Tsv { "tab" } else { "dấu phẩy" }
    )));
    out.push(c(""));
    for t in &tables {
        out.push(c(&format!("BẢNG {} — {}: {}", t.name, t.title, t.desc)));
        for (n, d) in &t.columns {
            out.push(c(&format!("  {n}: {d}")));
        }
    }
    for t in &tables {
        out.extend([String::new(), format!("## table: {}", t.name), delimited(t, fmt)]);
    }
    ExportResult {
        filename,
        content_type: if fmt == ExportFormat::Tsv { "text/tab-separated-values; charset=utf-8" } else { "text/csv; charset=utf-8" },
        body: format!("{}{}\n", if fmt == ExportFormat::Csv { "\u{feff}" } else { "" }, out.join("\n")),
        sessions: ds.len(),
    }
}
