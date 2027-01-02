//! Port of engine/belief.py: what the teams believe a player is worth, as against how good he is. An auction or a
//! squad decision before a season knows his record before it, the league's usual newcomer and a small scouting hint,
//! never what he has yet to do. In a career the teams go on to learn from what happens in it.

use crate::aging::{self, Ref, SIDES, log_f, profile};
use crate::data::{BaselineRates, Data, Fmt, METRICS, Mode, Player, scale_indexes};
use crate::periods::noise;
use crate::py;
use crate::pymath::{exp, pow, sqrt};
use crate::pyrand::PyRandom;
use crate::tournament::{int, list, truthy};
use indexmap::IndexMap;
use serde::{Serialize, Serializer};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Arc;

const FMT: Fmt = Fmt::T20;
/// share of the gap between prior and real rating a team sees for a player it has no record of
const SCOUT: f64 = 0.025;
/// pseudo-players: a role's debutant average is shrunk toward all debutants' average
const PRIOR_K: f64 = 20.0;
/// fewer unknown newcomers than this in a league: use every league's
const MIN_DEBUTANTS: usize = 30;
/// balls a season of cricket outside the league, at least (about a domestic T20 season)
const MIN_OUTSIDE: i64 = 120;

/// One value per metric, in `METRICS` order.
pub(crate) type PerMetric = [f64; 5];
/// A record: [balls, A_runs, E_runs, A_wkt, E_wkt, ..., V_runs], as in ratings_t20_years.json.
pub type Row = Vec<f64>;
/// Batting and bowling records.
pub type Obs = [Option<Row>; 2];

/// The league's usual newcomer: per side, the average of all and of each role group.
#[derive(Debug)]
pub(crate) struct Prior {
    all: PerMetric,
    groups: HashMap<String, PerMetric>,
}

/// `_group`: his role group on a side.
fn group(data: &Data, pid: &str, side: usize) -> String {
    let rec = data.ratings(FMT).players.get(pid);
    let role = rec.and_then(|r| {
        if side == 0 {
            r.bat_role.as_ref()
        } else {
            r.bowl_role.as_ref()
        }
    });
    let default = ["middle", "part_unk"][side];
    role.filter(|r| !r.is_empty())
        .map_or_else(|| default.into(), String::clone)
}

/// His career indexes on a side.
fn career_idx(data: &Data, pid: &str, side: usize) -> Option<PerMetric> {
    let rec = data.ratings(FMT).players.get(pid)?;
    let idx = if side == 0 { rec.bat.as_ref() } else { rec.bowl.as_ref() }?
        .idx
        .as_ref()?;
    Some(std::array::from_fn(|i| idx.get(i)))
}

/// `_arrivals`: (player, debut year) of a competition's real newcomers.
fn arrivals(data: &Data, league: &str) -> Vec<(String, i64)> {
    if league == "sma" {
        return crate::state_career::debutants(data).to_vec();
    }
    let all = aging::debutants(data, league);
    all.iter().map(|(p, y, _)| (p.clone(), *y)).collect()
}

/// `debut_prior`: the average career index of the league's newcomers who had no T20 record before they arrived.
fn debut_prior(data: &Data, league: &str) -> Arc<[Prior; 2]> {
    if let Some(p) = data.careers.priors.lock().expect("priors").get(league) {
        return p.clone();
    }
    let unknown_in = |lg: &str| -> Vec<String> {
        arrivals(data, lg)
            .into_iter()
            .filter(|(pid, y)| aging::first_year(data, pid).is_none_or(|f| f >= *y))
            .map(|(pid, _)| pid)
            .collect()
    };
    let mut unknown = unknown_in(league);
    if unknown.len() < MIN_DEBUTANTS {
        let leagues = data.league_data();
        unknown = leagues
            .as_object()
            .into_iter()
            .flat_map(|l| l.keys())
            .flat_map(|lg| unknown_in(lg))
            .collect();
        unknown.sort();
        unknown.dedup();
    }
    let prior = |side: usize| {
        let mut by: IndexMap<String, Vec<PerMetric>> = IndexMap::new();
        for pid in &unknown {
            if let Some(idx) = career_idx(data, pid, side) {
                by.entry(group(data, pid, side)).or_default().push(idx);
            }
        }
        let every: Vec<PerMetric> = by.values().flatten().copied().collect();
        let all: PerMetric = std::array::from_fn(|m| {
            if every.is_empty() {
                1.0
            } else {
                py::sum(every.iter().map(|i| i[m])) / every.len() as f64
            }
        });
        let groups = by
            .into_iter()
            .map(|(g, v)| {
                let shrunk =
                    |m: usize| (py::sum(v.iter().map(|i| i[m])) + PRIOR_K * all[m]) / (v.len() as f64 + PRIOR_K);
                (g, std::array::from_fn(shrunk))
            })
            .collect();
        Prior { all, groups }
    };
    let out = Arc::new([prior(0), prior(1)]);
    data.careers
        .priors
        .lock()
        .expect("priors")
        .insert(league.into(), out.clone());
    out
}

/// `accumulate` without the rounding: a row with its actual counts x k (per metric), its variance x k_runs^2.
fn scaled(row: &[f64], k: &PerMetric) -> Row {
    let mut out = row.to_vec();
    for (j, k) in k.iter().enumerate() {
        out[1 + 2 * j] *= k;
    }
    let last = out.len() - 1;
    out[last] = row[last] * k[0] * k[0];
    out
}

/// `_add`
pub fn add(acc: Option<Row>, row: &[f64]) -> Row {
    match acc {
        None => row.to_vec(),
        Some(a) => a.iter().zip(row).map(|(a, b)| a + b).collect(),
    }
}

/// What the teams think of one side of his game.
#[derive(Clone, Copy, Debug)]
pub struct Seen {
    /// belief / career index, by metric
    ratio: PerMetric,
    /// balls of record seen
    balls: f64,
}

/// What decides a belief besides the player (`ratios`' arguments).
pub struct View<'a> {
    pub cutoff: i64,
    pub born: i64,
    pub refs: &'a Ref,
    pub league: &'a str,
    /// years added to his record (made-up players copying him)
    pub shift: i64,
    /// his real record counts only before this year
    pub real_until: Option<i64>,
    /// observations since
    pub obs: Option<&'a Obs>,
}

/// `ratios`: real player `pid`'s rating as the teams see it before season `cutoff`.
pub fn ratios(data: &Data, pid: &str, v: &View) -> [Option<Seen>; 2] {
    let cutoff = v.real_until.map_or(v.cutoff, |r| v.cutoff.min(r));
    let tau2 = &data.ratings(FMT).meta.tau2;
    let rows = data.year_rows(FMT);
    let priors = debut_prior(data, v.league);
    std::array::from_fn(|side| {
        let career = career_idx(data, pid, side)?;
        let pri = &priors[side];
        let prior = pri.groups.get(&group(data, pid, side)).unwrap_or(&pri.all);
        let mut acc: Option<Row> = None;
        let by_year = if side == 0 { &rows.bat } else { &rows.bowl };
        for (y, row) in by_year.get(pid).into_iter().flat_map(|r| r.iter()) {
            let yr = y + v.shift;
            if yr >= cutoff {
                continue;
            }
            let k = std::array::from_fn(|m| exp(v.refs[side][m] - log_f(data, side, m, yr - v.born)));
            acc = Some(add(acc, &scaled(row, &k)));
        }
        if let Some(seen) = v.obs.and_then(|o| o[side].as_ref()) {
            acc = Some(add(acc, seen));
        }
        let ratio = std::array::from_fn(|j| {
            let (p, truth) = (prior[j], career[j]);
            let e = acc.as_ref().map_or(0.0, |a| a[2 + 2 * j]);
            let (mut s, mut b) = (0.0, p);
            if let Some(acc) = acc.as_ref().filter(|_| e > 0.0) {
                let t2 = tau2[METRICS[j]][SIDES[side]];
                s = t2 / (t2 + noise(j, acc, p));
                b = p + s * (acc[1 + 2 * j] / e - p);
            }
            b += SCOUT * (1.0 - s) * (truth - b);
            if truth != 0.0 { b / truth } else { 1.0 }
        });
        Some(Seen {
            ratio,
            balls: acc.map_or(0.0, |a| a[0]),
        })
    })
}

/// `apply`: scale a player (rated on his whole career) to the teams' belief; his ref gets "seen_balls".
pub fn apply(mut p: Player, rat: &[Option<Seen>; 2]) -> Player {
    let of = |s: &Option<Seen>| s.map(|s| s.ratio.map(Some));
    scale_indexes(&mut p, of(&rat[0]).as_ref(), of(&rat[1]).as_ref(), &[]);
    for (slot, r) in [&mut p.refs.bat, &mut p.refs.bowl].into_iter().zip(rat) {
        if let (Some(Value::Object(o)), Some(r)) = (slot, r) {
            o.insert("seen_balls".into(), r.balls.into());
        }
    }
    p
}

/// `auction.seen_balls`: side -> balls of record behind the belief, null if he is not judged that way.
pub fn seen_balls(p: &Player) -> Value {
    let mut out = json!({});
    for (side, rated, r) in [("bat", p.rated_bat, &p.refs.bat), ("bowl", p.rated_bowl, &p.refs.bowl)] {
        if let Some(r) = r.as_ref().filter(|r| rated && truthy(Some(r))) {
            out[side] = r["seen_balls"].clone();
        }
    }
    let all = out
        .as_object()
        .is_some_and(|o| !o.is_empty() && o.values().all(|v| !v.is_null()));
    if all { out } else { Value::Null }
}

/// `show`: make what a captain is shown about match player p what the teams believe (seen); the match uses p's indexes.
pub fn show(p: &mut Player, seen: &Player) {
    p.refs = seen.refs.clone();
    p.shown = IndexMap::new();
    for (i, (side, rated)) in [("bat", p.rated_bat), ("bowl", p.rated_bowl)].into_iter().enumerate() {
        if rated {
            let (real, b) = (level(p, i), level(seen, i));
            let f = |m: usize| if real[m] != 0.0 { b[m] / real[m] } else { 1.0 };
            let f = METRICS.iter().enumerate().map(|(m, n)| (n.to_string(), f(m))).collect();
            p.shown.insert(side.into(), f);
        }
    }
}

/// `seen_player`: a real player as the teams see him before `season` (League Season auctions).
pub fn seen_player(data: &Data, pid: &str, season: i64, league: &str) -> Player {
    let (born, refs) = profile(data, pid, season);
    let view = View {
        cutoff: season,
        born,
        refs: &refs,
        league,
        shift: 0,
        real_until: None,
        obs: None,
    };
    apply(
        data.player(FMT, pid, None, None, None, Mode::Blend),
        &ratios(data, pid, &view),
    )
}

// ------------------------------------------------------------------------------------------------ career seasons

fn shares(p: &Player, side: usize) -> Vec<f64> {
    let (sh, idx) = if side == 0 {
        (&p.bat_phase_share, &p.bat)
    } else {
        (&p.bowl_phase_share, &p.bowl)
    };
    // (a Test has one phase)
    let n = idx.len();
    if sh.is_empty() {
        vec![1.0 / n as f64; n]
    } else {
        sh.clone()
    }
}

/// `level`: his index averaged over his usual phases, by metric.
pub(crate) fn level(p: &Player, side: usize) -> PerMetric {
    let (sh, idx) = (shares(p, side), if side == 0 { &p.bat } else { &p.bowl });
    std::array::from_fn(|m| py::sum(sh.iter().zip(idx).map(|(s, i)| s * i.get(m))))
}

/// `_rates`: (baseline rate per ball over his usual phases by metric, variance of runs per ball).
fn rates(p: &Player, side: usize, base: &[BaselineRates]) -> (PerMetric, f64) {
    let sh = shares(p, side);
    let of = |b: &BaselineRates, m: usize| [b.runs, b.wkt, b.dot, b.four, b.six][m];
    let rate = std::array::from_fn(|m| py::sum(sh.iter().zip(base).map(|(s, b)| s * of(b, m))));
    let var = py::sum(sh.iter().zip(base).map(|(s, b)| s * (b.runs_sq - pow(b.runs, 2.0))));
    (rate, var)
}

fn row(n: f64, a: &PerMetric, e: &PerMetric, v: f64) -> Row {
    let pairs = a.iter().zip(e).flat_map(|(a, e)| [*a, *e]);
    std::iter::once(n).chain(pairs).chain([v]).collect()
}

/// `league_obs`: player -> his records of a played season, from its match cards. truth: the players who played (their
/// usual phases, and their levels as the opposition's); base: the season's baseline rates.
pub fn league_obs(cards: &[Value], truth: &IndexMap<String, Player>, base: &[BaselineRates]) -> IndexMap<String, Obs> {
    let levels: HashMap<&str, [PerMetric; 2]> = truth
        .iter()
        .map(|(pid, p)| (pid.as_str(), [level(p, 0), level(p, 1)]))
        .collect();
    let id = |r: &Value| r["id"].as_str().unwrap_or("").to_string();
    // the opposition's level: the average of the bowlers he faced, or of the batters who faced him, by balls
    let opposition = |rows: &[&Value], side: usize| -> PerMetric {
        let rows: Vec<(&PerMetric, f64)> = rows
            .iter()
            .filter(|r| int(&r["balls"]) > 0)
            .filter_map(|r| Some((&levels.get(id(r).as_str())?[side], int(&r["balls"]) as f64)))
            .collect();
        let n: f64 = rows.iter().map(|r| r.1).sum();
        std::array::from_fn(|m| {
            if n != 0.0 {
                py::sum(rows.iter().map(|(l, b)| l[m] * b)) / n
            } else {
                1.0
            }
        })
    };
    let mut out: IndexMap<String, Obs> = IndexMap::new();
    for inn in cards.iter().flat_map(|c| list(&c["innings"])) {
        let batted: Vec<&Value> = list(&inn["batting"])
            .iter()
            .filter(|b| truthy(b.get("batted")))
            .collect();
        let bowled: Vec<&Value> = list(&inn["bowling"]).iter().collect();
        let opp = [opposition(&bowled, 1), opposition(&batted, 0)];
        for (side, rows) in [batted, bowled].iter().enumerate() {
            for r in rows {
                let n = int(&r["balls"]);
                let Some(p) = truth.get(&id(r)).filter(|_| n > 0) else {
                    continue;
                };
                let (runs, wkt) = if side == 0 {
                    let gone = truthy(r.get("out")) && r["how_out"]["kind"] != "run_out";
                    (int(&r["runs"]), i64::from(gone))
                } else {
                    // runs off the bat: wides and no-balls have their own indexes
                    (
                        (int(&r["runs"]) - int(&r["wides"]) - int(&r["noballs"])).max(0),
                        int(&r["wickets"]),
                    )
                };
                let a = [runs, wkt, int(&r["dots"]), int(&r["fours"]), int(&r["sixes"])].map(|x| x as f64);
                let n = n as f64;
                let (rate, var) = rates(p, side, base);
                let e = std::array::from_fn(|m| n * rate[m] * opp[side][m]);
                let d = &mut out.entry(id(r)).or_default()[side];
                *d = Some(add(d.take(), &row(n, &a, &e, n * var * opp[side][0])));
            }
        }
    }
    // the league's actual counts add up to its players' true levels
    for side in 0..2 {
        for j in 0..METRICS.len() {
            let of = |d: &Obs, i: usize| d[side].as_ref().map(|r| r[i]);
            let act = py::sum(out.values().filter_map(|d| of(d, 1 + 2 * j)));
            let want = py::sum(
                out.iter()
                    .filter_map(|(pid, d)| Some(of(d, 2 + 2 * j)? * levels[pid.as_str()][side][j])),
            );
            if act > 0.0 && want > 0.0 {
                let k = act / want;
                for r in out.values_mut().filter_map(|d| d[side].as_mut()) {
                    r[2 + 2 * j] *= k;
                }
            }
        }
    }
    out
}

/// `outside_balls`: balls a season of his T20 cricket outside `league`, by side: his real balls in every other
/// competition over the years he played, at least MIN_OUTSIDE; 0 for a side he is not rated on.
pub fn outside_balls(data: &Data, pid: &str, league: &str) -> [i64; 2] {
    std::array::from_fn(|side| {
        if career_idx(data, pid, side).is_none() {
            return 0;
        }
        let rows = data.year_rows(FMT);
        let by_year = if side == 0 { &rows.bat } else { &rows.bowl };
        let years = by_year.get(pid).map_or(0, |r| r.iter().count()).max(1);
        let comps = data.careers.comps(data);
        let mine = comps.get(SIDES[side]).and_then(|c| c.get(pid));
        let other: f64 = mine
            .into_iter()
            .flatten()
            .filter(|(c, _)| *c != league)
            .map(|(_, r)| r[0])
            .sum();
        MIN_OUTSIDE.max(py::round_int(other / years as f64))
    })
}

/// `outside_obs`: made-up records of so many balls of cricket outside the league, drawn from his level this season:
/// actual = expected x level + sampling noise.
pub fn outside_obs(p: &Player, balls: [i64; 2], base: &[BaselineRates], rng: &mut PyRandom) -> Obs {
    std::array::from_fn(|side| {
        if balls[side] <= 0 || !(if side == 0 { p.rated_bat } else { p.rated_bowl }) {
            return None;
        }
        let n = balls[side] as f64;
        let t = level(p, side);
        let (rate, var) = rates(p, side, base);
        let e: PerMetric = std::array::from_fn(|m| n * rate[m]);
        let v = n * var * t[0];
        let a = std::array::from_fn(|m| {
            let mean = e[m] * t[m];
            let sd = if m == 0 {
                sqrt(v)
            } else {
                sqrt(py::max2(mean * (1.0 - mean / n), 0.05 * mean))
            };
            py::max2(0.0, rng.gauss(mean, sd))
        });
        Some(row(n, &a, &e, v))
    })
}

/// `accumulate`: add a season's row to his observations, age-adjusted by k (per metric). Rounded for storage.
pub fn accumulate(acc: Option<Row>, row: &[f64], k: &PerMetric) -> Row {
    add(acc, &scaled(row, k)).into_iter().map(|x| py::round(x, 3)).collect()
}

/// Everyone's observations as saved: {"bat": row, "bowl": row}.
pub fn obs_of(v: &Value) -> Obs {
    let row = |side: &str| -> Option<Row> {
        let r: Row = list(&v[side]).iter().filter_map(Value::as_f64).collect();
        (!r.is_empty()).then_some(r)
    };
    [row("bat"), row("bowl")]
}

/// `obs_of`, back.
/// `obs_value`, as it is written in a saved career.
pub(crate) struct ObsOut<'a>(pub &'a Obs);

impl Serialize for ObsOut<'_> {
    fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        to.collect_map(SIDES.iter().zip(self.0).filter_map(|(k, r)| Some((k, r.as_ref()?))))
    }
}
