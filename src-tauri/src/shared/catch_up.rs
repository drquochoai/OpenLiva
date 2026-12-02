// Histogram EVS (port phần thống kê của src/shared/catchUp.ts).

pub const EVS_EDGES: [f64; 15] = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 5.0, 6.0, 7.0, 8.0, 10.0, 12.0, 15.0];

pub fn evs_bin(evs_s: f64) -> usize {
    EVS_EDGES.iter().position(|&e| evs_s < e).unwrap_or(EVS_EDGES.len())
}

pub fn empty_hist() -> Vec<f64> {
    vec![0.0; EVS_EDGES.len() + 1]
}

fn bin_range(i: usize) -> (f64, f64) {
    (if i == 0 { 0.0 } else { EVS_EDGES[i - 1] }, if i < EVS_EDGES.len() { EVS_EDGES[i] } else { 20.0 })
}

pub fn hist_percentile_interp(hist: &[f64], p: f64) -> Option<f64> {
    let total: f64 = hist.iter().sum();
    if total <= 0.0 {
        return None;
    }
    let want = p / 100.0 * total;
    let mut acc = 0.0;
    for (i, &h) in hist.iter().enumerate() {
        if h > 0.0 && acc + h >= want {
            let (lo, hi) = bin_range(i);
            return Some(((lo + (want - acc) / h * (hi - lo)) * 100.0).round() / 100.0);
        }
        acc += h;
    }
    Some(bin_range(hist.len().saturating_sub(1)).1)
}

pub fn hist_share_interp(hist: &[f64], x: f64) -> Option<f64> {
    let total: f64 = hist.iter().sum();
    if total <= 0.0 {
        return None;
    }
    let mut acc = 0.0;
    for (i, &h) in hist.iter().enumerate() {
        let (lo, hi) = bin_range(i);
        if x >= hi {
            acc += h;
        } else {
            if x > lo {
                acc += h * (x - lo) / (hi - lo);
            }
            break;
        }
    }
    Some(acc / total)
}
