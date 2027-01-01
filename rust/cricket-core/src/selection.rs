//! Picking the XI from a squad (engine/selection.py and `captain.select_xi` / `rule_xi`).
//!
//! The XI is the best valid XI under the learned utilities (data/engine/selection_<fmt>.json); with a random stream
//! every player's indexes are first redrawn from their rating uncertainty, so close calls rotate. Without a fitted
//! model, or if no XI meets the rules, the hand rule picks it.

use crate::captain::{Pid, batting_value, bowling_cost, slot_position, wicket_value};
use crate::conditions::venue_key;
use crate::data::{BaselineRates, Data, Fmt, Player};
use crate::py;
use crate::pymath;
use crate::pyrand::PyRandom;
use crate::tables::Selection;
use std::cmp::Ordering;

pub const XI: usize = 11;
const FEATURES: [&str; 7] = [
    "value",
    "top_keeper",
    "other_keeper",
    "spinner",
    "spin_x_venue",
    "bowl_x_runs",
    "experience",
];
/// the user's decision: keep experience, at half its fitted weight
const EXPERIENCE_WEIGHT: f64 = 0.5;

pub(crate) fn quota(fmt: Fmt) -> f64 {
    fmt.quota().expect("a limited-overs format") as f64
}

fn mid(p: &Player) -> usize {
    p.fmt.phase_index("middle").expect("a middle phase")
}

/// `_share`: share of a full quota he usually bowls (0..1).
fn share(p: &Player, fmt: Fmt) -> f64 {
    let opm = p.sel_opm.unwrap_or(p.bowl_overs_per_match);
    py::max2(0.0, py::min2(1.0, opm / quota(fmt)))
}

/// `captain.player_capacity`: overs a player can be expected to bowl.
pub fn player_capacity(p: &Player, fmt: Fmt) -> f64 {
    let q = quota(fmt);
    let full = if p.bowl_overs_per_match >= q * 0.5 { q } else { 0.0 };
    py::min2(q, py::max2(p.bowl_overs_per_match * 1.25, full))
}

/// `posterior_sd`: spread of the true log indexes, in the order (bat runs, bat wkt, bowl runs, bowl wkt).
fn posterior_sd(data: &Data, p: &Player, fmt: Fmt) -> [f64; 4] {
    let t2 = &data.ratings(fmt).meta.tau2;
    let m = mid(p);
    let mut out = [0.0; 4];
    let mut k = 0;
    for (side, conf, idx) in [("bat", p.bat_conf, &p.bat[m]), ("bowl", p.bowl_conf, &p.bowl[m])] {
        for (metric, v) in [("runs", idx.runs), ("wkt", idx.wkt)] {
            let t = t2[metric][side];
            out[k] = pymath::sqrt(py::max2(1.0 - conf, 0.0) * t) / py::max2(v, 0.3);
            k += 1;
        }
    }
    out
}

fn bowler_mask(pool: &[Player], squad: &[Pid], fmt: Fmt) -> Vec<bool> {
    squad.iter().map(|p| share(&pool[*p], fmt) >= 0.5).collect()
}

/// `_slot_balls`: balls faced per match at his usual batting position (interpolated).
fn slot_balls(p: &Player, sb: &[f64]) -> f64 {
    let x = py::min2(py::max2(slot_position(p), 1.0), 11.0) - 1.0;
    let lo = x as usize;
    let hi = (lo + 1).min(10);
    sb[lo] + (sb[hi] - sb[lo]) * (x - lo as f64)
}

/// `runs_value`: expected runs value per match relative to an average player; z shifts the log indexes.
fn runs_value(p: &Player, fmt: Fmt, base: &[BaselineRates], sb: &[f64], z: &[f64; 4]) -> f64 {
    let dv = wicket_value(fmt);
    let (fr, fw) = (pymath::exp(z[0]), pymath::exp(z[1]));
    let (gr, gw) = (pymath::exp(z[2]), pymath::exp(z[3]));
    let (mut bat, mut bowl) = (0.0, 0.0);
    for i in 0..fmt.phase_names().len() {
        let (b0, bi, wi) = (&base[i], &p.bat[i], &p.bowl[i]);
        let bs = if p.bat_phase_share.is_empty() {
            1.0 / 3.0
        } else {
            p.bat_phase_share[i]
        };
        let ws = if p.bowl_phase_share.is_empty() {
            1.0 / 3.0
        } else {
            p.bowl_phase_share[i]
        };
        bat += bs * (b0.runs * (bi.runs * fr - 1.0) - b0.wkt * (bi.wkt * fw - 1.0) * dv);
        bowl += ws * (b0.runs * (1.0 - wi.runs * gr) + b0.wkt * (wi.wkt * gw - 1.0) * dv);
    }
    slot_balls(p, sb) * bat + share(p, fmt) * quota(fmt) * 6.0 * bowl
}

/// `value_parts`: (batting, bowling) runs value per match, relative to an average player.
pub fn value_parts(data: &Data, p: &Player, fmt: Fmt, base: &[BaselineRates]) -> (f64, f64) {
    let sb = data
        .selection(fmt)
        .map(|m| m.balls_by_slot.clone())
        .filter(|v| !v.is_empty());
    let sb = sb.unwrap_or_else(|| vec![20.0; 11]);
    let zero = [0.0; 4];
    let total = runs_value(p, fmt, base, &sb, &zero);
    let no_bowling = Player {
        bowl_overs_per_match: 0.0,
        sel_opm: Some(0.0),
        ..p.clone()
    };
    let bat = runs_value(&no_bowling, fmt, base, &sb, &zero);
    (bat, total - bat)
}

/// `is_bowler`: he counts as a bowling option when an XI is picked.
pub fn is_bowler(p: &Player, fmt: Fmt) -> bool {
    share(p, fmt) >= 0.5
}

/// `features`: one row per squad player, in the order of FEATURES.
#[allow(clippy::too_many_arguments)]
fn features(
    pool: &[Player],
    squad: &[Pid],
    fmt: Fmt,
    base: &[BaselineRates],
    venue_spin: f64,
    runs_factor: f64,
    noise: Option<&[[f64; 4]]>,
    sb: &[f64],
) -> Vec<[f64; 7]> {
    let b = bowler_mask(pool, squad, fmt);
    let zero = [0.0; 4];
    let bv: Vec<f64> = squad
        .iter()
        .enumerate()
        .map(|(i, p)| runs_value(&pool[*p], fmt, base, sb, noise.map_or(&zero, |n| &n[i])))
        .collect();
    let bat_only: Vec<f64> = squad
        .iter()
        .map(|p| {
            let p = &pool[*p];
            let m = &p.bat[mid(p)];
            slot_balls(p, sb) * m.runs / py::max2(m.wkt, 0.05)
        })
        .collect();
    let mut keepers: Vec<usize> = (0..squad.len()).filter(|i| pool[squad[*i]].keeper).collect();
    keepers.sort_by(|a, b| (-bat_only[*a]).partial_cmp(&-bat_only[*b]).unwrap_or(Ordering::Equal));
    let logs: Vec<f64> = squad.iter().map(|p| pymath::log1p(pool[*p].caps as f64)).collect();
    let mu = if logs.is_empty() {
        0.0
    } else {
        py::sum(logs.iter().copied()) / logs.len() as f64
    };
    let log_runs = pymath::log(py::max2(runs_factor, 0.5));
    squad
        .iter()
        .enumerate()
        .map(|(i, pid)| {
            let p = &pool[*pid];
            let spin = if b[i] && p.bowl_type.as_deref() == Some("spin") {
                1.0
            } else {
                0.0
            };
            let top = !keepers.is_empty() && i == keepers[0];
            [
                bv[i],
                if top { 1.0 } else { 0.0 },
                if p.keeper && !keepers.is_empty() && i != keepers[0] {
                    1.0
                } else {
                    0.0
                },
                spin,
                spin * venue_spin,
                share(p, fmt) * log_runs,
                logs[i] - mu,
            ]
        })
        .collect()
}

fn utilities(rows: &[[f64; 7]], beta: &[f64]) -> Vec<f64> {
    rows.iter()
        .map(|r| py::sum(beta.iter().zip(r.iter()).map(|(b, x)| b * x)))
        .collect()
}

/// indexes sorted by -u, stable
fn by_utility(u: &[f64]) -> Vec<usize> {
    let mut order: Vec<usize> = (0..u.len()).collect();
    order.sort_by(|a, b| (-u[*a]).partial_cmp(&-u[*b]).unwrap_or(Ordering::Equal));
    order
}

fn sorted_desc(mut v: Vec<f64>) -> Vec<f64> {
    v.sort_by(|a, b| b.partial_cmp(a).unwrap_or(Ordering::Equal));
    v
}

/// `Rules`: a keeper (if the squad has one), enough bowling for the overs, the overseas limit.
struct Rules {
    os: Vec<bool>,
    max_os: usize,
    cap: Vec<f64>,
    kp: Vec<bool>,
    has_keeper: bool,
    need: f64,
}

impl Rules {
    fn new(pool: &[Player], squad: &[Pid], fmt: Fmt, max_overseas: Option<i64>) -> Rules {
        let os: Vec<bool> = squad.iter().map(|p| pool[*p].overseas).collect();
        let cap: Vec<f64> = squad.iter().map(|p| player_capacity(&pool[*p], fmt)).collect();
        let kp: Vec<bool> = squad.iter().map(|p| pool[*p].keeper).collect();
        let has_keeper = kp.iter().any(|k| *k);
        let best = sorted_desc(cap.iter().zip(&kp).filter(|(_, k)| !**k).map(|(c, _)| *c).collect());
        let take = XI - usize::from(has_keeper);
        let s = py::sum(best.iter().take(take).copied());
        let overs = fmt.overs().expect("limited overs") as f64;
        Rules {
            os,
            max_os: max_overseas.map_or(XI, |m| m.max(0) as usize),
            cap,
            kp,
            has_keeper,
            need: py::min2(overs, s) - 1e-9,
        }
    }

    fn ok(&self, s: &[usize]) -> bool {
        (!self.has_keeper || s.iter().any(|i| self.kp[*i]))
            && py::sum(s.iter().filter(|i| !self.kp[**i]).map(|i| self.cap[*i])) >= self.need
            && s.iter().filter(|i| self.os[**i]).count() <= self.max_os
    }

    /// `best_balanced`: for each number of bowlers j, the best j bowlers and the best 11 - j others.
    fn best_balanced(&self, u: &[f64], bowler: &[bool], comp: &crate::tables::Keyed<f64>) -> Vec<usize> {
        let order = by_utility(u);
        let nbw = order.iter().filter(|i| bowler[**i]).count();
        let mut best: Option<Vec<usize>> = None;
        let mut best_v = -1e18;
        for j in 0..=XI {
            let Some(cj) = comp.get(&j.to_string()) else {
                continue;
            };
            if j > nbw || XI - j > u.len() - nbw {
                continue;
            }
            let (mut s, mut nb, mut no, mut os_) = (Vec::new(), 0, 0, 0);
            if self.has_keeper {
                let k = order.iter().copied().find(|i| self.kp[*i] && !bowler[*i]);
                let Some(k) = k else {
                    continue;
                };
                if XI - j == 0 {
                    continue;
                }
                s = vec![k];
                no = 1;
                os_ = usize::from(self.os[k]);
            }
            for &i in &order {
                if s.contains(&i) {
                    continue;
                }
                if self.os[i] && os_ >= self.max_os {
                    continue;
                }
                if bowler[i] && nb < j {
                    nb += 1;
                } else if !bowler[i] && no < XI - j {
                    no += 1;
                } else {
                    continue;
                }
                s.push(i);
                os_ += usize::from(self.os[i]);
            }
            if s.len() < XI || !self.ok(&s) {
                continue;
            }
            let v = py::sum(s.iter().map(|i| u[*i])) + cj;
            if v > best_v {
                best = Some(s);
                best_v = v;
            }
        }
        best.unwrap_or_else(|| self.best(u))
    }

    /// `best`: the highest-utility valid XI, built greedily.
    fn best(&self, u: &[f64]) -> Vec<usize> {
        let order = by_utility(u);
        let mut s: Vec<usize> = Vec::new();
        if self.has_keeper {
            s.push(*order.iter().find(|i| self.kp[**i]).expect("a keeper"));
        }
        for &i in &order {
            if s.len() == XI {
                break;
            }
            if s.contains(&i) || (self.os[i] && s.iter().filter(|k| self.os[**k]).count() >= self.max_os) {
                continue;
            }
            let rest = sorted_desc(
                order
                    .iter()
                    .filter(|j| !s.contains(j) && **j != i && !self.kp[**j])
                    .map(|j| self.cap[*j])
                    .collect(),
            );
            let have = py::sum(s.iter().filter(|j| !self.kp[**j]).map(|j| self.cap[*j]))
                + if self.kp[i] { 0.0 } else { self.cap[i] };
            let take = XI - s.len() - 1;
            if have + py::sum(rest.iter().take(take).copied()) >= self.need {
                s.push(i);
            }
        }
        s
    }
}

/// `model`: the fitted selection model, if it has today's features.
fn model(data: &Data, fmt: Fmt) -> Option<&Selection> {
    data.selection(fmt)
        .filter(|m| m.features.iter().map(String::as_str).eq(FEATURES))
}

fn venue_spin(m: &Selection, venue: Option<&str>) -> f64 {
    match venue {
        Some(v) if !v.is_empty() => m.venue_spin.get(&venue_key(Some(v))).copied().unwrap_or(0.0),
        _ => 0.0,
    }
}

/// `on_batting`: the XI `first` of pick(pool) (places in the squad), or, when a man with or_bat is not in it, the one picked
/// with him as a batter who does not bowl, if he is in that.
pub(crate) fn on_batting(pool: &[Player], squad: &[Pid], pick: impl Fn(&[Player]) -> Vec<usize>) -> Vec<usize> {
    let first = pick(pool);
    let Some(i) = (0..squad.len()).find(|i| pool[squad[*i]].or_bat && !first.contains(i)) else {
        return first;
    };
    let mut men = pool.to_vec();
    men[squad[i]] = pool[squad[i]].batter_only();
    let other = pick(&men);
    if other.contains(&i) { other } else { first }
}

/// `selection.choose`: the best valid XI under the learned utilities; None without a model.
#[allow(clippy::too_many_arguments)]
fn choose(
    data: &Data,
    pool: &[Player],
    squad: &[Pid],
    fmt: Fmt,
    base: &[BaselineRates],
    rng: Option<&mut PyRandom>,
    venue: Option<&str>,
    runs_factor: f64,
    max_overseas: Option<i64>,
) -> Option<Vec<Pid>> {
    let m = model(data, fmt)?;
    if squad.len() <= XI {
        return Some(squad.to_vec());
    }
    let believed;
    let pool = if squad.iter().any(|p| pool[*p].seen_as.is_some()) {
        // picked on what is thought of them
        believed = pool.iter().map(|p| p.believed().clone()).collect::<Vec<Player>>();
        &believed
    } else {
        pool
    };
    let noise: Option<Vec<[f64; 4]>> = rng.map(|rng| {
        squad
            .iter()
            .map(|p| posterior_sd(data, &pool[*p], fmt).map(|sd| rng.gauss(0.0, sd)))
            .collect()
    });
    let beta: Vec<f64> = FEATURES
        .iter()
        .zip(&m.beta)
        .map(|(f, b)| b * if *f == "experience" { EXPERIENCE_WEIGHT } else { 1.0 })
        .collect();
    let s = on_batting(pool, squad, |men| {
        let (spin, sb) = (venue_spin(m, venue), &m.balls_by_slot);
        let rows = features(men, squad, fmt, base, spin, runs_factor, noise.as_deref(), sb);
        Rules::new(men, squad, fmt, max_overseas).best_balanced(
            &utilities(&rows, &beta),
            &bowler_mask(men, squad, fmt),
            &m.composition,
        )
    });
    (s.len() == XI).then(|| s.into_iter().map(|i| squad[i]).collect())
}

/// `captain.select_xi`: the XI from a squad (learned model, else the hand rule).
#[allow(clippy::too_many_arguments)]
pub fn select_xi(
    data: &Data,
    pool: &[Player],
    squad: &[Pid],
    fmt: Fmt,
    base: &[BaselineRates],
    rng: Option<&mut PyRandom>,
    venue: Option<&str>,
    runs_factor: f64,
    max_overseas: Option<i64>,
) -> Vec<Pid> {
    if squad.len() <= XI {
        return squad.to_vec();
    }
    if let Some(xi) = choose(data, pool, squad, fmt, base, rng, venue, runs_factor, max_overseas) {
        return xi;
    }
    rule_xi(pool, squad, fmt, base)
}

/// The XI selectors would name from these men (`PlayerCareer.pick`), as their places in the list.
/// most: no more overseas men than this.
pub(crate) fn pick(
    data: &Data,
    men: &[Player],
    fmt: Fmt,
    base: &[BaselineRates],
    most: Option<i64>,
) -> Option<Vec<usize>> {
    let all: Vec<Pid> = (0..men.len()).collect();
    if fmt == Fmt::Test {
        return crate::test_selection::choose(data, men, &all, &base[0], None, None, None);
    }
    choose(data, men, &all, fmt, base, None, None, 1.0, most)
}

/// `captain.rule_xi`: a keeper, at least five genuine bowling options covering the overs, the best batters.
pub fn rule_xi(pool: &[Player], squad: &[Pid], fmt: Fmt, base: &[BaselineRates]) -> Vec<Pid> {
    if squad.len() <= XI {
        return squad.to_vec();
    }
    let overs = fmt.overs().expect("limited overs") as f64;
    let q = quota(fmt);
    let spec_opm = q * 0.5;
    let phases = fmt.phase_names();
    let bowl_val = |p: Pid| -> f64 {
        let p = &pool[p];
        -py::sum(
            phases
                .iter()
                .enumerate()
                .map(|(i, ph)| bowling_cost(p, ph, &base[i], fmt)),
        ) + if p.rated_bowl { 0.0 } else { -1.0 }
    };
    let bv = |p: Pid| batting_value(&pool[p]);
    let same = |a: Pid, b: Pid| pool[a].id == pool[b].id;
    let in_ = |v: &[Pid], p: Pid| v.iter().any(|x| same(*x, p));
    let opm = |p: Pid| pool[p].bowl_overs_per_match;
    let keepers: Vec<Pid> = {
        let k: Vec<Pid> = squad.iter().copied().filter(|p| pool[*p].keeper).collect();
        if k.is_empty() { squad.to_vec() } else { k }
    };
    let mut xi = vec![py::max_by_key(keepers.iter().copied(), |p| bv(*p)).expect("a player")];
    let mut rest: Vec<Pid> = squad.iter().copied().filter(|p| !in_(&xi, *p)).collect();
    let mut bowlers: Vec<Pid> = rest.iter().copied().filter(|p| opm(*p) >= spec_opm).collect();
    bowlers.sort_by(|a, b| bowl_val(*b).partial_cmp(&bowl_val(*a)).unwrap_or(Ordering::Equal));
    xi.extend(bowlers.iter().take(4));
    rest.retain(|p| !in_(&xi, *p));
    if !rest.is_empty() {
        let top = py::max_by_key(squad.iter().copied(), |p| bv(*p))
            .map(bv)
            .expect("players");
        let fifth = py::max_by_key(rest.iter().copied(), |p| {
            (if opm(*p) >= spec_opm { 2.0 } else { 0.0 }) + bowl_val(*p) * 0.5 + bv(*p) / top
        })
        .expect("players");
        xi.push(fifth);
        let at = rest.iter().position(|p| same(*p, fifth)).expect("in the pool");
        rest.remove(at);
    }
    rest.sort_by(|a, b| bv(*b).partial_cmp(&bv(*a)).unwrap_or(Ordering::Equal));
    let mut rest = std::collections::VecDeque::from(rest);
    while xi.len() < XI {
        let Some(p) = rest.pop_front() else {
            break;
        };
        xi.push(p);
    }
    let capacity = |team: &[Pid]| {
        py::sum(team.iter().filter(|p| **p != team[0]).map(|p| {
            let full = if opm(*p) >= spec_opm { q } else { 0.0 };
            py::min2(q, py::max2(opm(*p) * 1.25, full))
        }))
    };
    let mut spare: Vec<Pid> = squad.iter().copied().filter(|p| !in_(&xi, *p)).collect();
    spare.sort_by(|a, b| bowl_val(*b).partial_cmp(&bowl_val(*a)).unwrap_or(Ordering::Equal));
    let mut spare = std::collections::VecDeque::from(spare);
    while capacity(&xi) < overs && !spare.is_empty() {
        let weakest = py::min_by_key(xi[1..].iter().copied().filter(|p| opm(*p) < spec_opm), |p| bv(*p));
        let Some(w) = weakest else {
            break;
        };
        let at = xi.iter().position(|p| same(*p, w)).expect("in the XI");
        xi[at] = spare.pop_front().expect("a spare");
    }
    xi
}
