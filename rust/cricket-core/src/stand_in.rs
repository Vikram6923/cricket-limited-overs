// Port of engine/stand_in.py: estimated ratings for a player with no record in a format, from his record in another
// (an IPL side's T20-only players in an ODI). See the Python module's doc for the method: per side and metric a line
// y = a + b x fitted over the players rated in both formats, sharpened by his domestic record where that predicts
// better, plus a correction for his home country.
//
// Every sum, division and comparison is made in the Python code's order, so the estimates are the same floats.
// Not ported yet: `estimate_info` and `domestic_line` (text for a captain's player card, phase 6).

use crate::compact::{PhaseMap, num};
use crate::data::{Data, Fmt, Metrics, Rec, RefPhase, Side, StyleCol, nonempty};
use crate::leagues;
use crate::py;
use crate::pymath::{exp, log, pow};
use indexmap::IndexMap;
use serde_json::{Map, Value};
use std::sync::Arc;

const FIT_BALLS: i64 = 300;
const EXTRA_SHRINK: f64 = 0.5;
const PHASE_HINT_BALLS: f64 = 60.0;
const DOM_MIN_BAT: f64 = 10.0;
const DOM_MIN_BOWL: f64 = 15.0;
const DOM_MIN_BALLS: f64 = 600.0;
const DOM_SHRINK: f64 = 20.0;
const DOM_MIN_FIT: usize = 40;
const COUNTRY_SHRINK: f64 = 20.0;
const COUNTRY_MIN: usize = 8;
const DOM_MIN_MATCHES: f64 = 10.0;
const DOM_BAD: f64 = 1.0;
const DOM_CLAMP: f64 = 0.5;
const CV_FOLDS: usize = 10;
const SIDES: [&str; 2] = ["bat", "bowl"];

/// Formats tried, in order, for a player with no record in this one (`SOURCES`).
fn sources(fmt: Fmt) -> &'static [Fmt] {
    match fmt {
        Fmt::Odi => &[Fmt::T20, Fmt::Test],
        Fmt::Test => &[Fmt::Odi, Fmt::T20],
        Fmt::T20 => &[Fmt::Odi, Fmt::Test],
    }
}

/// The domestic record that informs a format's estimate (`DOMESTIC`).
fn domestic_col(fmt: Fmt) -> Option<&'static str> {
    match fmt {
        Fmt::Test => Some("first_class"),
        Fmt::Odi => Some("list_a"),
        Fmt::T20 => None,
    }
}

/// The sign a domestic measure's weight must have, per metric it informs (`DOM_X`; the same for both sides).
const DOM_X: [(usize, f64); 2] = [(0, 1.0), (1, -1.0)];

fn side_of<'a>(rec: &'a Rec, side: &str) -> Option<&'a Side> {
    if side == "bat" {
        rec.bat.as_ref()
    } else {
        rec.bowl.as_ref()
    }
}

fn balls(rec: &Rec, side: &str) -> i64 {
    side_of(rec, side).and_then(|s| s.balls).unwrap_or(0)
}

fn role<'a>(rec: &'a Rec, side: &str) -> &'a str {
    if side == "bat" {
        nonempty(&rec.bat_role).unwrap_or("middle")
    } else {
        nonempty(&rec.bowl_role).unwrap_or("part_unk")
    }
}

fn role_mean(data: &Data, fmt: Fmt, m: usize, side: &str, role: &str) -> f64 {
    let means = &data.ratings(fmt).meta.role_means[crate::data::METRICS[m]][side];
    match means.get(role).copied().filter(|v| *v != 0.0) {
        Some(v) => v,
        None => py::sum(means.values().copied()) / means.len() as f64,
    }
}

fn x_of(data: &Data, fmt: Fmt, rec: &Rec, side: &str, m: usize) -> f64 {
    let idx = side_of(rec, side).and_then(|s| s.idx).expect("a rated side has idx");
    log(py::max2(idx.get(m), 1e-3) / role_mean(data, fmt, m, side, role(rec, side)))
}

/// Matches in his career rows (`_matches`): summed when the file is read.
fn matches(rec: &Rec) -> f64 {
    rec.career.matches
}

fn opm(rec: &Rec) -> f64 {
    let n = matches(rec);
    if n != 0.0 {
        balls(rec, "bowl") as f64 / 6.0 / n
    } else {
        0.0
    }
}

/// His home country: his national side, or the home of the league he mostly plays in (`_country`).
fn country(rec: &Rec) -> Option<String> {
    let team = rec.team.as_deref().unwrap_or("");
    if let Some(rest) = team.strip_prefix("league:") {
        let code = rest.split(':').next().unwrap_or("");
        return leagues::competition(code).map(|lg| lg.home.to_string());
    }
    (!team.is_empty()).then(|| team.to_string())
}

/// His domestic record that informs a format, less his record in it (`domestic`).
#[derive(Debug, Clone, Default)]
pub struct Domestic {
    /// Wikipedia has the column for him (Python: a non-empty dict)
    pub present: bool,
    pub opm: Option<f64>,
    /// side -> (runs, wkt) -> (log measure, weight)
    pub bat: Option<[(f64, f64); 2]>,
    pub bowl: Option<[(f64, f64); 2]>,
}

impl Domestic {
    fn side(&self, side: &str) -> Option<&[(f64, f64); 2]> {
        if side == "bat" {
            self.bat.as_ref()
        } else {
            self.bowl.as_ref()
        }
    }
}

/// `"%g" % x` for the averages shown: up to 6 significant digits, no trailing zeros.
fn fmt_g(x: f64) -> String {
    let e = format!("{x:.5e}");
    let exp: i32 = e.split_once('e').and_then(|(_, e)| e.parse().ok()).unwrap_or(0);
    let s = format!("{x:.*}", (5 - exp).max(0) as usize);
    if s.contains('.') {
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    } else {
        s
    }
}

/// `domestic_line`: his domestic record that informs a format, as the captain sees it.
fn domestic_line(data: &Data, fmt: Fmt, pid: &str) -> Option<String> {
    let first_class = domestic_col(fmt)? == "first_class";
    let st = data.styles().get(pid)?;
    let col = if first_class {
        st.first_class.as_ref()
    } else {
        st.list_a.as_ref()
    }?;
    let nz = |x: Option<f64>| x.filter(|v| *v != 0.0);
    let (m, avg) = (
        nz(num(col.matches.as_ref(), false)),
        nz(num(col.bat_avg.as_ref(), true)),
    );
    let (wk, bav) = (nz(num(col.wkts.as_ref(), false)), nz(num(col.bowl_avg.as_ref(), true)));
    let mut bits = Vec::new();
    if let Some(a) = avg {
        bits.push(format!("avg {}", fmt_g(a)));
    }
    if let (Some(w), Some(b)) = (wk, bav) {
        bits.push(format!("{} wkts at {}", w as i64, fmt_g(b)));
    }
    if bits.is_empty() {
        return None; // matches alone say nothing
    }
    if let Some(m) = m {
        bits.insert(0, format!("{} m", m as i64));
    }
    let label = if first_class { "First-class" } else { "List A" };
    Some(format!("{label}: {}", bits.join(", ")))
}

/// `estimate_info`: for a captain's player card: the format his figures are estimated from (null: his own record), and
/// the domestic record that informed them.
pub fn estimate_info(data: &Data, fmt: Fmt, p: &crate::data::Player) -> Vec<(&'static str, Value)> {
    let label = match p.estimated_from.as_deref().filter(|s| !s.is_empty()) {
        None => return vec![("est", Value::Null)],
        Some("t20") => "T20",
        Some("odi") => "ODI",
        Some("test") => "Test",
        Some(x) => x,
    };
    vec![
        ("est", label.into()),
        ("dom", domestic_line(data, fmt, &p.id).map_or(Value::Null, Value::from)),
    ]
}

pub fn domestic(data: &Data, fmt: Fmt, pid: &str, rec: Option<&Rec>) -> Domestic {
    let Some(colname) = domestic_col(fmt) else {
        return Domestic::default();
    };
    let col: Option<&StyleCol> = data.styles().get(pid).and_then(|s| match colname {
        "first_class" => s.first_class.as_ref(),
        _ => s.list_a.as_ref(),
    });
    let Some(col) = col else { return Domestic::default() };
    let (m, runs, avg) = (
        num(col.matches.as_ref(), false),
        num(col.runs.as_ref(), false),
        num(col.bat_avg.as_ref(), true),
    );
    let (balls, wk, bav) = (
        num(col.balls.as_ref(), false),
        num(col.wkts.as_ref(), false),
        num(col.bowl_avg.as_ref(), true),
    );
    let t = rec.and_then(|r| r.totals.as_deref());
    let tn =
        |f: fn(&crate::data::Totals) -> &Option<crate::compact::NumOrStr>| num(t.and_then(|t| f(t).as_ref()), false);
    let (t_runs, t_avg, t_wk, t_bav, t_balls) = (
        tn(|t| &t.runs),
        tn(|t| &t.bat_avg),
        tn(|t| &t.wkts),
        tn(|t| &t.bowl_avg),
        tn(|t| &t.balls),
    );
    let nz = |x: Option<f64>| x.filter(|v| *v != 0.0);
    let mut out = Domestic {
        present: true,
        ..Default::default()
    };
    out.opm = match (nz(balls), nz(m)) {
        (Some(b), Some(m)) if m >= DOM_MIN_MATCHES => Some(b / 6.0 / m),
        _ => None,
    };
    if let (Some(mut runs), Some(avg)) = (nz(runs), nz(avg)) {
        let mut outs = runs / avg;
        if let (Some(tr), Some(ta)) = (nz(t_runs), nz(t_avg)) {
            (runs, outs) = (runs - tr, outs - tr / ta);
        }
        if outs >= DOM_MIN_BAT && runs > 0.0 {
            let x = log(runs / outs);
            out.bat = Some([(x, outs), (x, outs)]);
        }
    }
    if let (Some(mut balls), Some(mut wk), Some(bav)) = (nz(balls), nz(wk), nz(bav)) {
        let mut rc = wk * bav;
        if let (Some(tw), Some(tb)) = (nz(t_wk), nz(t_bav)) {
            (wk, rc) = (wk - tw, rc - tw * tb);
        }
        if let Some(tb) = nz(t_balls) {
            balls -= tb;
        }
        if wk >= DOM_MIN_BOWL && balls >= DOM_MIN_BALLS && rc > 0.0 {
            out.bowl = Some([(log(6.0 * rc / balls), wk), (log(balls / wk), wk)]);
        }
    }
    out
}

/// Least squares y = a + b1 x1 + ... over rows (x1, ..., y): coefficients [a, b1, ...] and r^2 (`_ols`).
fn ols(rows: &[Vec<f64>]) -> (Vec<f64>, f64) {
    let k = rows[0].len();
    let a_rows: Vec<Vec<f64>> = rows
        .iter()
        .map(|r| std::iter::once(1.0).chain(r[..k - 1].iter().copied()).collect())
        .collect();
    let y: Vec<f64> = rows.iter().map(|r| r[k - 1]).collect();
    let mut m: Vec<Vec<f64>> = (0..k)
        .map(|i| (0..k).map(|j| py::sum(a_rows.iter().map(|a| a[i] * a[j]))).collect())
        .collect();
    let mut v: Vec<f64> = (0..k)
        .map(|i| py::sum(a_rows.iter().zip(&y).map(|(a, yy)| a[i] * yy)))
        .collect();
    for c in 0..k {
        let piv = py::max_by_key(c..k, |r| m[*r][c].abs()).expect("non-empty");
        m.swap(c, piv);
        v.swap(c, piv);
        if m[c][c].abs() < 1e-12 {
            let mut beta = vec![py::sum(y.iter().copied()) / y.len() as f64];
            beta.extend(std::iter::repeat_n(0.0, k - 1));
            return (beta, 0.0);
        }
        for r in 0..k {
            if r != c {
                let f = m[r][c] / m[c][c];
                let mc = m[c].clone();
                m[r] = m[r].iter().zip(&mc).map(|(a, b)| a - f * b).collect();
                v[r] -= f * v[c];
            }
        }
    }
    let beta: Vec<f64> = (0..k).map(|i| v[i] / m[i][i]).collect();
    let my = py::sum(y.iter().copied()) / y.len() as f64;
    let sst = py::sum(y.iter().map(|yy| pow(yy - my, 2.0)));
    let sse = py::sum(
        a_rows
            .iter()
            .zip(&y)
            .map(|(row, yy)| pow(yy - py::sum(beta.iter().zip(row).map(|(b, a)| b * a)), 2.0)),
    );
    (beta, if sst != 0.0 { 1.0 - sse / sst } else { 0.0 })
}

/// His domestic measure against his role group's, clamped and shrunk; None if so far off it must be wrong
/// (`_dom_x`).
fn dom_x(dom: &Domestic, side: &str, m: usize, role: &str, means: &IndexMap<String, f64>) -> Option<f64> {
    let (x, n) = dom.side(side).expect("checked by the caller")[m];
    let mu = match means.get(role) {
        Some(mu) => *mu,
        None => py::sum(means.values().copied()) / means.len() as f64,
    };
    if (x - mu).abs() > DOM_BAD {
        return None;
    }
    Some(py::max2(-DOM_CLAMP, py::min2(DOM_CLAMP, x - mu)) * n / (n + DOM_SHRINK))
}

/// {country: its fitted players' mean leftover, shrunk} (`_country_fix`).
fn country_fix(rows: impl IntoIterator<Item = (Option<String>, f64)>) -> IndexMap<String, f64> {
    let mut left: IndexMap<Option<String>, Vec<f64>> = IndexMap::new();
    for (k, e) in rows {
        left.entry(k).or_default().push(e);
    }
    left.into_iter()
        .filter_map(|(k, v)| match k {
            Some(k) if !k.is_empty() && v.len() >= COUNTRY_MIN => {
                Some((k, py::sum(v.iter().copied()) / (v.len() as f64 + COUNTRY_SHRINK)))
            }
            _ => None,
        })
        .collect()
}

fn fix_of(fix: &IndexMap<String, f64>, c: &Option<String>) -> f64 {
    c.as_ref().and_then(|c| fix.get(c)).copied().unwrap_or(0.0)
}

/// One fitted player: (id, x, y, country).
type Fitted = (String, f64, f64, Option<String>);

/// Whether the domestic line predicts the players it covers better than the plain line, out of sample
/// (`_beats_plain`).
fn beats_plain(full: &[Fitted], dom: &IndexMap<String, f64>, sign: f64) -> bool {
    let (mut err_plain, mut err_dom) = (0.0, 0.0);
    for k in 0..CV_FOLDS {
        let train: Vec<&Fitted> = full
            .iter()
            .enumerate()
            .filter(|(i, _)| i % CV_FOLDS != k)
            .map(|(_, r)| r)
            .collect();
        let (b1v, _) = ols(&train.iter().map(|(_, x, y, _)| vec![*x, *y]).collect::<Vec<_>>());
        let (a1, b1) = (b1v[0], b1v[1]);
        let fix1 = country_fix(train.iter().map(|(_, x, y, c)| (c.clone(), y - a1 - b1 * x)));
        let dt: Vec<(f64, f64, f64, &Option<String>)> = train
            .iter()
            .filter_map(|(p, x, y, c)| dom.get(p).map(|d| (*x, *d, *y, c)))
            .collect();
        let (bv, _) = ols(&dt.iter().map(|(x, d, y, _)| vec![*x, *d, *y]).collect::<Vec<_>>());
        let (a, b, cd) = (bv[0], bv[1], bv[2]);
        if cd * sign <= 0.0 {
            return false;
        }
        let fix = country_fix(dt.iter().map(|(x, d, y, c)| ((*c).clone(), y - a - b * x - cd * d)));
        for (p, x, y, c) in full.iter().skip(k).step_by(CV_FOLDS) {
            if let Some(d) = dom.get(p) {
                err_plain += pow(y - a1 - b1 * x - fix_of(&fix1, c), 2.0);
                err_dom += pow(y - a - b * x - cd * d - fix_of(&fix, c), 2.0);
            }
        }
    }
    err_dom < err_plain
}

/// A fitted line: (a, b, r2, y_lo, y_hi), or with a domestic term (a, b, c, r2, y_lo, y_hi).
#[derive(Debug, Clone, Copy, Default)]
pub struct Line {
    pub a: f64,
    pub b: f64,
    pub c: f64,
    pub r2: f64,
    pub lo: f64,
    pub hi: f64,
}

/// The second line y = a + b x + c d (`_domestic_fit`).
#[derive(Debug, Default)]
pub struct DomFit {
    /// side -> metric -> line (only those kept)
    pub lines: [IndexMap<usize, Line>; 2],
    pub means: [IndexMap<usize, IndexMap<String, f64>>; 2],
    pub country: [IndexMap<usize, IndexMap<String, f64>>; 2],
    pub opm: Option<f64>,
}

/// The fitted lines from one format to another (`mapping`).
#[derive(Debug, Default)]
pub struct Mapping {
    /// side -> metric -> line
    pub lines: [[Line; 5]; 2],
    pub country: [[IndexMap<String, f64>; 5]; 2],
    pub opm: f64,
    pub dom: Option<DomFit>,
}

fn domestic_fit(data: &Data, src: Fmt, tgt: Fmt, both: &[&String]) -> DomFit {
    let (s_pl, t_pl) = (&data.ratings(src).players, &data.ratings(tgt).players);
    let mut out = DomFit::default();
    let doms: IndexMap<&String, Domestic> = both
        .iter()
        .map(|p| (*p, domestic(data, tgt, p, Some(&t_pl[*p]))))
        .collect();
    for (si, side) in SIDES.iter().enumerate() {
        let fitted: Vec<(&String, &Rec, &Rec)> = both
            .iter()
            .map(|p| (*p, &s_pl[*p], &t_pl[*p]))
            .filter(|(_, s, t)| {
                side_of(s, side).is_some()
                    && side_of(t, side).is_some()
                    && balls(s, side) >= FIT_BALLS
                    && balls(t, side) >= FIT_BALLS
            })
            .collect();
        let pairs: Vec<&(&String, &Rec, &Rec)> =
            fitted.iter().filter(|(p, _, _)| doms[p].side(side).is_some()).collect();
        if pairs.len() < DOM_MIN_FIT {
            continue;
        }
        for (m, sign) in DOM_X {
            let mut by_role: IndexMap<&str, Vec<f64>> = IndexMap::new();
            for (p, s, _) in &pairs {
                by_role
                    .entry(role(s, side))
                    .or_default()
                    .push(doms[p].side(side).unwrap()[m].0);
            }
            let means: IndexMap<String, f64> = by_role
                .iter()
                .map(|(r, v)| (r.to_string(), py::sum(v.iter().copied()) / v.len() as f64))
                .collect();
            let (mut rows, mut kept, mut ds) = (Vec::new(), Vec::new(), IndexMap::new());
            for (p, s, t) in &pairs {
                if let Some(d) = dom_x(&doms[p], side, m, role(s, side), &means) {
                    rows.push(vec![x_of(data, src, s, side, m), d, x_of(data, tgt, t, side, m)]);
                    kept.push(*t);
                    ds.insert((*p).clone(), d);
                }
            }
            let (beta, r2) = ols(&rows);
            let (a, b, c) = (beta[0], beta[1], beta[2]);
            let full: Vec<Fitted> = fitted
                .iter()
                .map(|(p, s, t)| {
                    (
                        (*p).clone(),
                        x_of(data, src, s, side, m),
                        x_of(data, tgt, t, side, m),
                        country(t),
                    )
                })
                .collect();
            if c * sign <= 0.0 || !beats_plain(&full, &ds, sign) {
                continue;
            }
            let ys = || rows.iter().map(|r| r[2]);
            let lo = py::min_by_key(ys(), |v| *v).unwrap();
            let hi = py::max_by_key(ys(), |v| *v).unwrap();
            out.lines[si].insert(m, Line { a, b, c, r2, lo, hi });
            out.means[si].insert(m, means);
            out.country[si].insert(
                m,
                country_fix(
                    kept.iter()
                        .zip(&rows)
                        .map(|(t, r)| (country(t), r[2] - (a + b * r[0] + c * r[1]))),
                ),
            );
        }
    }
    let bowlers: Vec<(f64, f64)> = both
        .iter()
        .filter_map(|p| {
            let t = &t_pl[*p];
            let d = doms[p].opm.filter(|v| *v != 0.0)?;
            let o = opm(t);
            (o != 0.0 && balls(t, "bowl") >= FIT_BALLS).then_some((d, o))
        })
        .collect();
    let sd = py::sum(bowlers.iter().map(|b| b.0));
    let st = py::sum(bowlers.iter().map(|b| b.1));
    out.opm = (sd != 0.0 && bowlers.len() >= 20).then(|| st / sd);
    out
}

/// The lines from `src` to `tgt`, fitted on the players rated in both by ball-by-ball records (`mapping`).
pub fn mapping(data: &Data, src: Fmt, tgt: Fmt) -> Arc<Mapping> {
    if let Some(m) = data.mappings.lock().unwrap().get(&(src, tgt)) {
        return m.clone();
    }
    let (s_pl, t_pl) = (&data.ratings(src).players, &data.ratings(tgt).players);
    let both: Vec<&String> = s_pl
        .iter()
        .filter(|(p, s)| {
            t_pl.get(*p)
                .is_some_and(|t| s.source.as_deref() == Some("ball_by_ball") && t.source == s.source)
        })
        .map(|(p, _)| p)
        .collect();
    let mut out = Mapping::default();
    for (si, side) in SIDES.iter().enumerate() {
        let pairs: Vec<(&Rec, &Rec)> = both
            .iter()
            .map(|p| (&s_pl[*p], &t_pl[*p]))
            .filter(|(s, t)| {
                side_of(s, side).is_some()
                    && side_of(t, side).is_some()
                    && balls(s, side) >= FIT_BALLS
                    && balls(t, side) >= FIT_BALLS
            })
            .collect();
        for m in 0..5 {
            let xs: Vec<f64> = pairs.iter().map(|(s, _)| x_of(data, src, s, side, m)).collect();
            let ys: Vec<f64> = pairs.iter().map(|(_, t)| x_of(data, tgt, t, side, m)).collect();
            let n = xs.len() as f64;
            if xs.len() < 20 {
                continue; // (0, 0, 0, 0, 0) and no country corrections: the defaults
            }
            let mx = py::sum(xs.iter().copied()) / n;
            let my = py::sum(ys.iter().copied()) / n;
            let sxx = py::sum(xs.iter().map(|x| pow(x - mx, 2.0)));
            let syy = py::sum(ys.iter().map(|y| pow(y - my, 2.0)));
            let sxy = py::sum(xs.iter().zip(&ys).map(|(x, y)| (x - mx) * (y - my)));
            let b = if sxx != 0.0 { sxy / sxx } else { 0.0 };
            let r2 = if sxx != 0.0 && syy != 0.0 {
                sxy * sxy / (sxx * syy)
            } else {
                0.0
            };
            let lo = py::min_by_key(ys.iter().copied(), |v| *v).unwrap();
            let hi = py::max_by_key(ys.iter().copied(), |v| *v).unwrap();
            out.lines[si][m] = Line {
                a: my - b * mx,
                b,
                c: 0.0,
                r2,
                lo,
                hi,
            };
            out.country[si][m] = country_fix(
                pairs
                    .iter()
                    .zip(xs.iter().zip(&ys))
                    .map(|((_, t), (x, y))| (country(t), y - (my - b * mx) - b * x)),
            );
        }
    }
    let bowlers: Vec<(&Rec, &Rec)> = both
        .iter()
        .map(|p| (&s_pl[*p], &t_pl[*p]))
        .filter(|(s, t)| {
            balls(s, "bowl") >= FIT_BALLS && balls(t, "bowl") >= FIT_BALLS && opm(s) != 0.0 && opm(t) != 0.0
        })
        .collect();
    let so = py::sum(bowlers.iter().map(|(s, _)| opm(s)));
    let to = py::sum(bowlers.iter().map(|(_, t)| opm(t)));
    out.opm = if so != 0.0 { to / so } else { 1.0 };
    out.dom = domestic_col(tgt).map(|_| domestic_fit(data, src, tgt, &both));
    let out = Arc::new(out);
    data.mappings.lock().unwrap().insert((src, tgt), out.clone());
    out
}

/// The format an estimate for him in `fmt` would come from (None: rated in fmt, or in no format) (`source`).
pub fn source(data: &Data, fmt: Fmt, pid: &str) -> Option<Fmt> {
    if data.ratings(fmt).players.contains_key(pid) {
        return None;
    }
    let rated: Vec<Fmt> = sources(fmt)
        .iter()
        .copied()
        .filter(|s| data.ratings(*s).players.contains_key(pid))
        .collect();
    let bbb = rated.iter().copied().find(|s| {
        data.ratings(*s).players[pid]
            .source
            .as_deref()
            .unwrap_or("")
            .contains("ball_by_ball")
    });
    bbb.or(rated.first().copied())
}

fn estimate_side(data: &Data, src: Fmt, tgt: Fmt, rec: &Rec, side: &str, fit: &Mapping, dom: &Domestic) -> Side {
    let si = if side == "bat" { 0 } else { 1 };
    let r = side_of(rec, side).expect("checked by the caller");
    let role = role(rec, side);
    let dfit = fit.dom.as_ref();
    let home = country(rec);
    let mut idx = Metrics::default();
    let mut r2s = Vec::new();
    for m in 0..5 {
        let x = x_of(data, src, rec, side, m);
        let dline = dfit.and_then(|f| f.lines[si].get(&m).map(|l| (f, l)));
        let d = match dline {
            Some((f, _)) if dom.side(side).is_some() => dom_x(dom, side, m, role, &f.means[si][&m]),
            _ => None,
        };
        let (mut y, r2, lo, hi);
        if let (Some(d), Some((f, l))) = (d, dline) {
            y = l.a + l.b * x + l.c * d + fix_of(&f.country[si][&m], &home);
            (r2, lo, hi) = (l.r2, l.lo, l.hi);
        } else {
            let l = &fit.lines[si][m];
            y = l.a + l.b * x + fix_of(&fit.country[si][m], &home);
            (r2, lo, hi) = (l.r2, l.lo, l.hi);
        }
        y = py::min2(py::max2(y, lo), hi);
        idx.set(m, py::round(role_mean(data, tgt, m, side, role) * exp(y), 4));
        if m < 2 {
            r2s.push(r2);
        }
    }
    let (phases, src_phases) = (tgt.phase_names(), src.phase_names());
    let pb = r.phase_balls.as_ref();
    let tot = pb.map_or(0.0, |pb| py::sum(pb.values()));
    let phase_balls: PhaseMap<f64> = if tot != 0.0 && phases == src_phases {
        phases
            .iter()
            .map(|ph| {
                (
                    *ph,
                    PHASE_HINT_BALLS * pb.and_then(|pb| pb.get(ph)).copied().unwrap_or(0.0) / tot,
                )
            })
            .collect()
    } else {
        PhaseMap::new()
    };
    let conf = r.confidence.filter(|c| *c != 0.0).unwrap_or(0.0);
    let shrink = |v: Option<f64>| {
        let v = v.filter(|v| *v != 0.0).unwrap_or(1.0);
        py::round(exp(EXTRA_SHRINK * log(py::max2(v, 1e-3))), 4)
    };
    let mut out = Side {
        balls: Some(0),
        confidence: Some(py::round(conf * py::sum(r2s.iter().copied()) / r2s.len() as f64, 3)),
        idx: Some(idx),
        phase: phases.iter().map(|ph| (*ph, idx)).collect(),
        phase_balls: Some(phase_balls),
        ..Default::default()
    };
    if side == "bat" {
        out.other_out_idx = Some(shrink(r.other_out_idx));
    } else {
        out.wide_idx = Some(shrink(r.wide_idx));
        out.noball_idx = Some(shrink(r.noball_idx));
    }
    out.refs = Some(serde_json::value::to_raw_value(&readable(data, tgt, side, &out)).expect("plain numbers"));
    out
}

/// What his indexes come to in the format's reference era: avg and sr, or econ, avg and sr (`readable`).
pub fn readable(data: &Data, fmt: Fmt, side: &str, r: &Side) -> Value {
    let empty = IndexMap::new();
    let reference: &IndexMap<String, RefPhase> = data.ratings(fmt).reference.as_ref().unwrap_or(&empty);
    let phases: Vec<&str> = fmt
        .phase_names()
        .iter()
        .copied()
        .filter(|ph| reference.contains_key(*ph))
        .collect();
    if phases.is_empty() {
        return Value::Object(Map::new());
    }
    let pb = r.phase_balls.as_ref();
    let tot = pb.map_or(0.0, |pb| py::sum(pb.values()));
    let k = PHASE_HINT_BALLS;
    let sh: Vec<f64> = phases
        .iter()
        .map(|ph| (pb.and_then(|pb| pb.get(ph)).copied().unwrap_or(0.0) + k * reference[*ph].share) / (tot + k))
        .collect();
    let ix = |ph: &str| *r.phase.get(ph).expect("an estimate has every phase");
    let mut rpb = py::sum(
        phases
            .iter()
            .zip(&sh)
            .map(|(ph, s)| s * reference[*ph].runs * ix(ph).runs),
    );
    let opt = |v: Option<f64>| v.map_or(Value::Null, Value::from);
    let mut o = Map::new();
    if side == "bat" {
        let oo = r.other_out_idx.unwrap_or(1.0);
        let opb = py::sum(phases.iter().zip(&sh).map(|(ph, s)| {
            let rf = &reference[*ph];
            s * (rf.wkt * ix(ph).wkt + rf.other_out * oo)
        }));
        o.insert("avg".into(), opt((opb != 0.0).then(|| py::round(rpb / opb, 1))));
        o.insert("sr".into(), py::round(100.0 * rpb, 1).into());
        return Value::Object(o);
    }
    let (wi, nb) = (r.wide_idx.unwrap_or(1.0), r.noball_idx.unwrap_or(1.0));
    rpb += py::sum(phases.iter().zip(&sh).map(|(ph, s)| {
        let rf = &reference[*ph];
        s * (rf.wide * wi + rf.noball * nb)
    }));
    let wpb = py::sum(
        phases
            .iter()
            .zip(&sh)
            .map(|(ph, s)| s * reference[*ph].wkt * ix(ph).wkt),
    );
    o.insert("econ".into(), py::round(6.0 * rpb, 2).into());
    o.insert("avg".into(), opt((wpb != 0.0).then(|| py::round(rpb / wpb, 1))));
    o.insert("sr".into(), opt((wpb != 0.0).then(|| py::round(1.0 / wpb, 1))));
    Value::Object(o)
}

/// His estimated ratings record for `fmt`, or None (rated in fmt, or in no format to estimate from) (`record`).
pub fn record(data: &Data, fmt: Fmt, pid: &str) -> Option<Arc<Rec>> {
    let key = (fmt, pid.to_string());
    if let Some(r) = data.records.lock().unwrap().get(&key) {
        return r.clone();
    }
    let out = make_record(data, fmt, pid).map(Arc::new);
    data.records.lock().unwrap().insert(key, out.clone());
    out
}

fn make_record(data: &Data, fmt: Fmt, pid: &str) -> Option<Rec> {
    let src = source(data, fmt, pid)?;
    let rec = &data.ratings(src).players[pid];
    let fit = mapping(data, src, fmt);
    let dom = if fit.dom.is_some() {
        domestic(data, fmt, pid, None)
    } else {
        Domestic::default()
    };
    let opm = if rec.bowl.is_none() {
        0.0
    } else {
        match (
            dom.opm.filter(|v| *v != 0.0),
            fit.dom.as_ref().and_then(|d| d.opm).filter(|v| *v != 0.0),
        ) {
            (Some(d), Some(f)) => d * f,
            _ => opm(rec) * fit.opm,
        }
    };
    let used = fit.dom.as_ref().is_some_and(|d| {
        (dom.bat.is_some() && rec.bat.is_some() && !d.lines[0].is_empty())
            || (dom.bowl.is_some() && rec.bowl.is_some() && !d.lines[1].is_empty())
    });
    Some(Rec {
        name: rec.name.clone(),
        team: rec.team.clone(),
        bat_hand: rec.bat_hand.clone(),
        bowl_type: rec.bowl_type.clone(),
        bowl_kind: rec.bowl_kind.clone(),
        bowl_arm: rec.bowl_arm.clone(),
        bat_role: rec.bat_role.clone(),
        bowl_role: rec.bowl_role.clone(),
        position: rec.position,
        source: Some("estimated".into()),
        estimated_from: Some(src.name().into()),
        estimated_with: used.then(|| domestic_col(fmt)).flatten(),
        career: Default::default(),
        keeper: Some(rec.keeper.unwrap_or(false) || data.is_keeper(src, pid)),
        bat: rec
            .bat
            .as_ref()
            .map(|_| estimate_side(data, src, fmt, rec, "bat", &fit, &dom)),
        bowl: rec
            .bowl
            .as_ref()
            .map(|_| estimate_side(data, src, fmt, rec, "bowl", &fit, &dom)),
        opm: Some(py::round(opm, 2)),
        ..Default::default()
    })
}
