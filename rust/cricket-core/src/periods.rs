// Port of engine/periods.py: ratings for a year range ("India 2007-2011") from the per-year sufficient statistics
// in data/ratings_<fmt>_years.json, shrunk toward the career rating ("blend") or on those years alone ("only").
// See the Python module's doc for the method. League ratings (`league_ratios`) are off in Python
// (`LEAGUE_TAU_SCALE` is None), so they are not ported.

use crate::compact::IntMap;
use crate::data::{Data, Fmt, METRICS, Metrics, Mode, nonempty};
use crate::py;
use crate::pymath::pow;
use indexmap::IndexMap;
use std::sync::Arc;

/// Players with this many balls estimate tau^2 (`MIN_BALLS_TAU`).
const MIN_BALLS_TAU: f64 = 120.0;

/// Multiples of the moment estimate of tau^2, by format and side (`TAU_SCALE`).
fn tau_scale(fmt: Fmt, side: &str) -> f64 {
    match (fmt, side) {
        (Fmt::Odi, _) => 0.1,
        (_, "bat") => 0.2,
        _ => 0.05,
    }
}

/// Sampling variance of A/E for metric k in an aggregated row (`_noise`).
pub(crate) fn noise(k: usize, row: &[f64], prior: f64) -> f64 {
    let (e, n) = (row[2 + 2 * k], row[0]);
    if e <= 0.0 || n <= 0.0 {
        return 1.0;
    }
    if k == 0 {
        return row[row.len() - 1] / (e * e);
    }
    prior * py::max2(1.0 - e / n, 0.05) / e
}

/// Precision-weighted moment estimate of tau^2 from (squared deviation, noise variance) pairs (`fit_tau2`).
pub fn fit_tau2(pairs: &[(f64, f64)]) -> f64 {
    let mut tau2 = 0.02;
    for _ in 0..50 {
        if pairs.is_empty() {
            break;
        }
        let (mut sw, mut swd) = (0.0, 0.0);
        for &(d2, v) in pairs {
            let w = 1.0 / pow(tau2 + v, 2.0);
            sw += w;
            swd += w * (d2 - v);
        }
        let new = py::max2(swd / sw, 1e-4);
        if (new - tau2).abs() < 1e-6 {
            return new;
        }
        tau2 = new;
    }
    tau2
}

/// `[a + b for a, b in zip(acc, row)]`, or a copy of `row` for the first.
fn add_row(acc: &mut Option<Vec<f64>>, row: &[f64]) {
    match acc {
        None => *acc = Some(row.to_vec()),
        Some(a) => {
            a.truncate(row.len());
            for (x, y) in a.iter_mut().zip(row) {
                *x += y;
            }
        }
    }
}

/// A player's period indexes and balls.
pub type PeriodIndexes = IndexMap<String, (Metrics, f64)>;

/// Ratings on the rows where `is_in(year)` holds, shrunk toward the career index (`split_indexes`): (pid ->
/// (period indexes, balls in the period), metric -> tau^2).
pub fn split_indexes(
    rows: &IndexMap<String, IntMap<Box<[f64]>>>,
    career: &IndexMap<&String, Metrics>,
    is_in: impl Fn(i64) -> bool,
    tau_scale: f64,
) -> (PeriodIndexes, [f64; 5]) {
    let (mut ids, mut inside, mut outside) = (Vec::new(), Vec::new(), Vec::new());
    for (pid, by_year) in rows {
        if !career.contains_key(pid) {
            continue;
        }
        let (mut acc_in, mut acc_out) = (None, None);
        for (yr, row) in by_year.iter() {
            add_row(if is_in(*yr) { &mut acc_in } else { &mut acc_out }, row);
        }
        if let Some(a) = acc_in.filter(|a: &Vec<f64>| !a.is_empty() && a[0] > 0.0) {
            ids.push(pid);
            inside.push(a);
            outside.push(acc_out.filter(|a: &Vec<f64>| !a.is_empty()));
        }
    }
    let mut out: Vec<Metrics> = vec![Metrics::default(); ids.len()];
    let mut tau = [0.0; 5];
    for k in 0..METRICS.len() {
        let prior: Vec<f64> = ids.iter().map(|pid| career[pid].get(k)).collect();
        let mut pairs = Vec::new();
        for ((a_in, a_out), &p) in inside.iter().zip(&outside).zip(&prior) {
            let Some(a_out) = a_out else { continue };
            if a_in[0] < MIN_BALLS_TAU || a_out[0] < MIN_BALLS_TAU {
                continue;
            }
            let (e_in, e_out) = (a_in[2 + 2 * k], a_out[2 + 2 * k]);
            if e_in <= 0.0 || e_out <= 0.0 {
                continue;
            }
            let d = a_in[1 + 2 * k] / e_in - a_out[1 + 2 * k] / e_out;
            pairs.push((d * d, noise(k, a_in, p) + noise(k, a_out, p)));
        }
        tau[k] = fit_tau2(&pairs) * tau_scale;
        for (i, (a_in, &p)) in inside.iter().zip(&prior).enumerate() {
            let e = a_in[2 + 2 * k];
            if e <= 0.0 {
                out[i].set(k, p);
                continue;
            }
            let v = noise(k, a_in, p);
            out[i].set(k, p + tau[k] / (tau[k] + v) * (a_in[1 + 2 * k] / e - p));
        }
    }
    let res = ids
        .iter()
        .zip(out)
        .zip(&inside)
        .map(|((pid, m), a)| ((*pid).clone(), (m, a[0])))
        .collect();
    (res, tau)
}

/// Mode "only": rate on the period's balls alone, around the role/team prior (`only_indexes`).
pub fn only_indexes(
    rows: &IndexMap<String, IntMap<Box<[f64]>>>,
    prior: &IndexMap<&String, Metrics>,
    tau2: &[f64; 5],
    y1: i64,
    y2: i64,
) -> PeriodIndexes {
    let mut out = PeriodIndexes::new();
    for (pid, by_year) in rows {
        let Some(pr) = prior.get(pid) else { continue };
        let mut acc = None;
        for (y, row) in by_year.iter() {
            if y1 <= *y && *y <= y2 {
                add_row(&mut acc, row);
            }
        }
        let Some(acc) = acc.filter(|a| !a.is_empty() && a[0] > 0.0) else {
            continue;
        };
        let d = Metrics::from_fn(|k| {
            let (p, e) = (pr.get(k), acc[2 + 2 * k]);
            if e <= 0.0 {
                return p;
            }
            let v = noise(k, &acc, p);
            p + tau2[k] / (tau2[k] + v) * (acc[1 + 2 * k] / e - p)
        });
        out.insert(pid.clone(), (d, acc[0]));
    }
    out
}

/// A player's period / career index per metric, and his balls in the period.
#[derive(Debug, Clone, Copy)]
pub struct Ratio {
    pub m: [f64; 5],
    pub balls: f64,
}

/// side -> pid -> ratio (`period_ratios`).
#[derive(Debug, Default)]
pub struct PeriodRatios {
    pub bat: IndexMap<String, Ratio>,
    pub bowl: IndexMap<String, Ratio>,
}

/// Ratios of period to career index for every player with balls in the years (`period_ratios`, cached).
pub fn period_ratios(data: &Data, fmt: Fmt, y1: i64, y2: i64, mode: Mode) -> Arc<PeriodRatios> {
    let key = (fmt, y1, y2, mode);
    if let Some(r) = data.periods.lock().unwrap().get(&key) {
        return r.clone();
    }
    let r = data.ratings(fmt);
    let years = data.year_rows(fmt);
    let mut out = PeriodRatios::default();
    for side in ["bat", "bowl"] {
        let career: IndexMap<&String, Metrics> = r
            .players
            .iter()
            .filter_map(|(pid, p)| {
                let s = if side == "bat" { p.bat.as_ref() } else { p.bowl.as_ref() };
                s.and_then(|s| s.idx).map(|idx| (pid, idx))
            })
            .collect();
        let rows = if side == "bat" { &years.bat } else { &years.bowl };
        let idx = match mode {
            Mode::Only => {
                // the prior is the same in every phase
                let prior: IndexMap<&String, Metrics> = career
                    .keys()
                    .map(|pid| {
                        let rec = &r.players[*pid];
                        let (role, default) = if side == "bat" {
                            (&rec.bat_role, "middle")
                        } else {
                            (&rec.bowl_role, "part_unk")
                        };
                        let team = nonempty(&rec.team).unwrap_or("");
                        (*pid, data.prior(fmt, side, nonempty(role).unwrap_or(default), team))
                    })
                    .collect();
                let tau2: [f64; 5] = std::array::from_fn(|k| r.meta.tau2[METRICS[k]][side]);
                only_indexes(rows, &prior, &tau2, y1, y2)
            }
            Mode::Blend => split_indexes(rows, &career, |y| y1 <= y && y <= y2, tau_scale(fmt, side)).0,
        };
        let ratios: IndexMap<String, Ratio> = idx
            .into_iter()
            .map(|(pid, (d, balls))| {
                let c = career[&pid];
                let m = std::array::from_fn(|k| if c.get(k) != 0.0 { d.get(k) / c.get(k) } else { 1.0 });
                (pid, Ratio { m, balls })
            })
            .collect();
        if side == "bat" {
            out.bat = ratios;
        } else {
            out.bowl = ratios;
        }
    }
    let out = Arc::new(out);
    let mut cache = data.periods.lock().unwrap();
    if cache.len() >= 64 {
        cache.clear(); // Python keeps the 64 most recent (lru_cache(maxsize=64)); results are the same either way
    }
    cache.insert(key, out.clone());
    out
}
