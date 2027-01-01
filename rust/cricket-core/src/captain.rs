//! Captaincy (engine/captain.py): batting order, keeper, toss decision, the bowling plan and over-by-over bowler
//! choice. XI selection from a squad comes with phase 3b.
//!
//! Players are numbers (`Pid`) into the match's list of players; Python's `p is q` is `p == q`, and its dicts keyed
//! by player are `IndexMap`s in the same insertion order.

use crate::data::{BaselineRates, Data, Fmt, Player, phases_for};
use crate::py;
use crate::pymath;
use crate::pyrand::PyRandom;
use indexmap::IndexMap;
use std::cmp::Ordering;

/// A player: his place in the match's list of players.
pub type Pid = usize;

/// Overs still allowed, per fielder (`quota_left`).
pub type Quota = IndexMap<Pid, i64>;

fn role_order(role: &str) -> f64 {
    match role {
        "top" => 2.0,
        "middle" => 4.5,
        "lower" => 6.5,
        "tail" => 9.5,
        _ => 6.0,
    }
}

/// Rough runs-equivalent of a wicket, for ranking bowlers (`WICKET_VALUE`).
pub fn wicket_value(fmt: Fmt) -> f64 {
    match fmt {
        Fmt::T20 => 9.0,
        _ => 22.0,
    }
}

fn phase_idx(p: &Player, phase: &str) -> usize {
    p.fmt.phase_index(phase).expect("a phase of the format")
}

/// `slot_position`: where this player usually bats, as a number (1 = opener).
pub fn slot_position(p: &Player) -> f64 {
    let Some(pos) = p.position else {
        return role_order(&p.bat_role);
    };
    let x = 0.5 * pos + 0.5 * p.usual_slot.map_or(pos, |s| s as f64);
    if p.opener_share >= 0.5 {
        py::min2(x, 1.8)
    } else {
        py::max2(x, 2.6)
    }
}

/// `batting_value`: expected runs per dismissal x scoring speed (middle-phase indexes).
pub fn batting_value(p: &Player) -> f64 {
    let b = &p.bat[phase_idx(p, "middle")];
    (b.runs / py::max2(b.wkt, 0.2)) * b.runs
}

/// A stable sort by a float key, ascending (Python's `sorted(..., key=...)`).
pub fn sort_by_key_f<T>(v: &mut [T], mut key: impl FnMut(&T) -> f64) {
    v.sort_by(|a, b| key(a).partial_cmp(&key(b)).unwrap_or(Ordering::Equal));
}

/// `batting_order`: by usual batting position; more than two openers: the two best keep the top slots, the others
/// drop to 4.
pub fn batting_order(pool: &[Player], players: &[Pid]) -> Vec<Pid> {
    let mut openers: Vec<Pid> = players
        .iter()
        .copied()
        .filter(|p| pool[*p].opener_share >= 0.5)
        .collect();
    // sorted(..., key=batting_value, reverse=True): stable, equal items keep their order
    openers.sort_by(|a, b| {
        batting_value(&pool[*b])
            .partial_cmp(&batting_value(&pool[*a]))
            .unwrap_or(Ordering::Equal)
    });
    let demoted: Vec<&str> = openers.iter().skip(2).map(|p| pool[*p].id.as_str()).collect();
    let mut order = players.to_vec();
    sort_by_key_f(&mut order, |p| {
        if demoted.contains(&pool[*p].id.as_str()) {
            4.0
        } else {
            slot_position(&pool[*p])
        }
    });
    climb(pool, order, |p, base| crate::impact::per_ball(p, p.fmt, base, true))
}

/// How much better a batter must be thought to take another's place in the order: runs a ball, in a Test runs a match
/// (`CLEARLY`).
fn clearly(fmt: Fmt) -> f64 {
    match fmt {
        Fmt::T20 => 0.03,
        Fmt::Odi => 0.02,
        Fmt::Test => 2.0,
    }
}

/// `climb`: the order with a man who `climbs` (a career's own player) in the highest place, from No. 3 down, held by
/// somebody he is clearly thought a better batter than.
pub(crate) fn climb(
    pool: &[Player],
    mut order: Vec<Pid>,
    worth: impl Fn(&Player, &[BaselineRates]) -> f64,
) -> Vec<Pid> {
    for p in order.clone() {
        let Some(base) = &pool[p].climbs else { continue };
        let worth = |x: Pid| worth(pool[x].believed(), base);
        let at = order
            .iter()
            .position(|x| pool[*x].id == pool[p].id)
            .expect("in the order");
        let need = worth(p) - clearly(pool[p].fmt);
        if let Some(to) = (2..at).find(|i| worth(order[*i]) < need) {
            order.remove(at);
            order.insert(to, p);
        }
    }
    order
}

/// `choose_keeper`: the flagged keeper who bats most, else the player least useful as a bowler.
pub fn choose_keeper(pool: &[Player], players: &[Pid]) -> Pid {
    let ks = players.iter().copied().filter(|p| pool[*p].keeper);
    if let Some(k) = py::max_by_key(ks, |p| pool[*p].bat_balls) {
        return k;
    }
    py::min_by_key(players.iter().copied(), |p| (pool[*p].bowl_balls, -pool[*p].bat_balls)).expect("players")
}

/// `toss_decision`: "bat" or "bowl", from real captains' rate of bowling first, shifted toward the venue's chasing
/// advantage.
pub fn toss_decision(data: &Data, fmt: Fmt, rng: &mut PyRandom, venue: Option<&str>) -> &'static str {
    let t = data.toss(fmt);
    let mut p = t.map_or(0.6, |t| t.p_bowl);
    let v = t.and_then(|t| crate::conditions::at_venue(&t.venues, venue)).copied();
    if let (Some(v), Some(t)) = (v, t) {
        let z = pymath::log(p / (1.0 - p)) + 8.0 * (v - t.chase_win);
        p = 1.0 / (1.0 + pymath::exp(-z));
    }
    if rng.random() < p { "bowl" } else { "bat" }
}

/// `bowling_cost`: expected runs conceded per ball minus the value of expected wickets per ball.
pub fn bowling_cost(p: &Player, phase: &str, base: &BaselineRates, fmt: Fmt) -> f64 {
    let b = &p.bowl[phase_idx(p, phase)];
    let runs = base.runs * b.runs + base.wide * p.wide + base.noball * p.noball;
    let wkts = base.wkt * b.wkt;
    runs - wicket_value(fmt) * wkts
}

/// `feasible` on `quota_left` with one over taken from `minus` (Python copies the dict and takes it off): can
/// `overs_left` overs still be bowled with no bowler bowling consecutive overs?
pub fn feasible_minus(quota_left: &Quota, minus: Option<Pid>, overs_left: i64, last: Option<Pid>) -> bool {
    if overs_left <= 0 {
        return true;
    }
    let q = |p: Pid, n: i64| if Some(p) == minus { n - 1 } else { n };
    let cap = (overs_left + 1).div_euclid(2);
    let total: i64 = quota_left.iter().map(|(p, n)| q(*p, *n).min(cap)).sum();
    if total < overs_left {
        return false;
    }
    // the next over can't be bowled by `last`
    quota_left.iter().any(|(p, n)| q(*p, *n) > 0 && Some(*p) != last)
}

/// `choose_bowler`: the eligible bowler with the lowest expected cost for the phase, keeping the rest of the
/// innings possible.
#[allow(clippy::too_many_arguments)]
pub fn choose_bowler<'b>(
    pool: &[Player],
    fielders: &[Pid],
    keeper: Option<Pid>,
    quota_left: &Quota,
    overs_left: i64,
    last: Option<Pid>,
    phase: &str,
    fmt: Fmt,
    rng: &mut PyRandom,
    base_of: &dyn Fn(Pid) -> &'b [BaselineRates],
) -> Pid {
    let mut cands: Vec<Pid> = fielders
        .iter()
        .copied()
        .filter(|p| Some(*p) != last && quota_left[p] > 0)
        .collect();
    if cands.is_empty() {
        cands = fielders.iter().copied().filter(|p| Some(*p) != last).collect(); // emergency: quotas exhausted
    }
    let mut scored: Vec<(f64, Pid)> = Vec::with_capacity(cands.len());
    for p in cands {
        let pl = &pool[p];
        let mut c = bowling_cost(pl, phase, &base_of(p)[phase_idx(pl, phase)], fmt);
        if Some(p) == keeper {
            c += 10.0;
        }
        if !pl.rated_bowl {
            c += 0.3; // never-bowled players only in an emergency
        }
        c += rng.random() * 0.02; // tiny noise so identical options don't always go the same way
        scored.push((c, p));
    }
    sort_by_key_f(&mut scored, |t| t.0);
    for (_, p) in &scored {
        if feasible_minus(quota_left, Some(*p), overs_left - 1, Some(*p)) {
            return *p;
        }
    }
    scored[0].1
}

/// `BowlingPlan`: the whole innings' bowling plan (overs per bowler, overs per phase, then spells).
pub struct BowlingPlan {
    pub seq: Vec<Option<Pid>>,
}

const QUALITY: f64 = 2.0;

impl BowlingPlan {
    #[allow(clippy::too_many_arguments)]
    pub fn new<'b>(
        pool: &[Player],
        fielders: &[Pid],
        keeper: Option<Pid>,
        fmt: Fmt,
        max_overs: i64,
        quota: i64,
        rng: &mut PyRandom,
        base_of: &dyn Fn(Pid) -> &'b [BaselineRates],
    ) -> BowlingPlan {
        let phases = phases_for(fmt, max_overs);
        let phs: Vec<&str> = phases.iter().map(|s| s.name).collect();
        let pov: Vec<i64> = phases.iter().map(|s| s.hi - s.lo + 1).collect();
        let mut bowlers: Vec<Pid> = fielders.iter().copied().filter(|p| Some(*p) != keeper).collect();
        if bowlers.is_empty() {
            bowlers = fielders.to_vec();
        }
        let (nb, npn) = (bowlers.len(), phs.len());
        let cost: Vec<Vec<f64>> = bowlers
            .iter()
            .map(|&p| {
                let pl = &pool[p];
                let b0 = base_of(p);
                phs.iter()
                    .map(|ph| bowling_cost(pl, ph, &b0[phase_idx(pl, ph)], fmt) + if pl.rated_bowl { 0.0 } else { 0.3 })
                    .collect()
            })
            .collect();
        let med: Vec<f64> = (0..npn)
            .map(|k| {
                let mut v: Vec<f64> = cost.iter().map(|c| c[k]).collect();
                sort_by_key_f(&mut v, |x| *x);
                v[nb / 2]
            })
            .collect();
        let shift: Vec<f64> = (0..npn)
            .map(|k| {
                1.0 + py::min_by_key(cost.iter().map(|c| c[k]), |x| *x)
                    .expect("bowlers")
                    .abs()
            })
            .collect();
        let relq: Vec<Vec<f64>> = cost
            .iter()
            .map(|c| {
                (0..npn)
                    .map(|k| pymath::pow((c[k] + shift[k]) / (med[k] + shift[k]), -QUALITY))
                    .collect()
            })
            .collect();

        // 1. overs per bowler
        let weight: Vec<f64> = bowlers
            .iter()
            .enumerate()
            .map(|(b, &p)| {
                let pl = &pool[p];
                py::max2(pl.bowl_overs_per_match, if pl.rated_bowl { 0.05 } else { 0.01 })
                    * py::sum((0..npn).map(|k| relq[b][k] * pov[k] as f64))
                    / max_overs as f64
            })
            .collect();
        let total = max_overs;
        let qf = quota as f64;
        let capped = |w: f64, f: f64| if w * f < qf { w * f } else { qf };
        let (mut lo_f, mut hi_f) = (0.0, 1000.0);
        for _ in 0..60 {
            let f = (lo_f + hi_f) / 2.0;
            if py::sum(weight.iter().map(|w| capped(*w, f))) < total as f64 {
                lo_f = f;
            } else {
                hi_f = f;
            }
        }
        let want: Vec<f64> = weight.iter().map(|w| capped(*w, hi_f)).collect();
        let mut n: Vec<i64> = want.iter().map(|x| *x as i64).collect();
        let mut order: Vec<usize> = (0..nb).collect();
        sort_by_key_f(&mut order, |b| -(want[*b] - n[*b] as f64));
        for b in order {
            if n.iter().sum::<i64>() >= total {
                break;
            }
            if n[b] < quota {
                n[b] += 1;
            }
        }
        while n.iter().sum::<i64>() < total {
            // not enough bowling: stretch anyone with quota left
            let open = (0..nb).filter(|b| n[*b] < quota);
            let Some(b) = py::min_by_key(open, |b| py::sum(cost[*b].iter().copied())) else {
                break;
            };
            n[b] += 1;
        }

        // 2. overs per phase (IPF on seed = real usage x quality)
        let mut x: Vec<Vec<f64>> = bowlers
            .iter()
            .enumerate()
            .map(|(b, &p)| {
                let pl = &pool[p];
                phs.iter()
                    .enumerate()
                    .map(|(k, ph)| {
                        let share = if pl.bowl_phase_share.is_empty() {
                            1.0 / 3.0
                        } else {
                            pl.bowl_phase_share[phase_idx(pl, ph)]
                        };
                        (share + 0.02) * relq[b][k]
                    })
                    .collect()
            })
            .collect();
        for _ in 0..30 {
            for b in 0..nb {
                let s = py::sum(x[b].iter().copied());
                let f = if s != 0.0 { n[b] as f64 / s } else { 0.0 };
                for v in x[b].iter_mut() {
                    *v *= f;
                }
            }
            for k in 0..npn {
                let s = py::sum(x.iter().map(|row| row[k]));
                let f = if s != 0.0 { pov[k] as f64 / s } else { 0.0 };
                for row in x.iter_mut() {
                    row[k] *= f;
                }
            }
        }
        let mut alloc: Vec<Vec<i64>> = x.iter().map(|row| row.iter().map(|v| *v as i64).collect()).collect();
        let mut rows: Vec<i64> = alloc.iter().map(|a| a.iter().sum()).collect();
        let mut cols: Vec<i64> = (0..npn).map(|k| alloc.iter().map(|a| a[k]).sum()).collect();
        let cap: Vec<i64> = pov.iter().map(|p| (p + 1).div_euclid(2) + 1).collect();
        let mut cells: Vec<(f64, usize, usize)> = (0..nb)
            .flat_map(|b| (0..npn).map(move |k| (b, k)))
            .map(|(b, k)| (x[b][k] - alloc[b][k] as f64, b, k))
            .collect();
        sort_by_key_f(&mut cells, |t| -t.0);
        for _ in 0..3 {
            for &(_, b, k) in &cells {
                if n[b] - rows[b] > 0 && pov[k] - cols[k] > 0 && alloc[b][k] < cap[k] {
                    alloc[b][k] += 1;
                    rows[b] += 1;
                    cols[k] += 1;
                }
            }
        }
        for k in 0..npn {
            // anything still unfilled: cheapest bowler with quota left
            while cols[k] < pov[k] {
                let spare = (0..nb).filter(|b| rows[*b] < quota);
                let Some(b) = py::min_by_key(spare, |b| cost[*b][k]) else {
                    break;
                };
                alloc[b][k] += 1;
                rows[b] += 1;
                cols[k] += 1;
            }
        }

        // 3. sequence into spells
        let mut seq: Vec<Option<usize>> = Vec::new();
        let mut rem = alloc;
        for k in 0..npn {
            for _ in 0..pov[k] {
                let last: Option<usize> = seq.last().copied().flatten();
                let prev2: Option<usize> = if seq.len() >= 2 { seq[seq.len() - 2] } else { None };
                let mut avail: Vec<usize> = (0..nb).filter(|b| rem[*b][k] > 0 && Some(*b) != last).collect();
                if avail.is_empty() {
                    // jam: borrow an over from a later phase for someone else
                    let later = k + 1..npn;
                    let donors: Vec<usize> = (0..nb)
                        .filter(|b| Some(*b) != last && later.clone().any(|q| rem[*b][q] > 0))
                        .collect();
                    if let Some(l) = last.filter(|l| !donors.is_empty() && rem[*l][k] > 0) {
                        let d = py::max_by_key(donors.iter().copied(), |b| {
                            later.clone().map(|q| rem[*b][q]).sum::<i64>()
                        })
                        .expect("donors");
                        let q = later.clone().find(|q| rem[d][*q] > 0).expect("a later over");
                        rem[d][q] -= 1;
                        rem[d][k] += 1;
                        rem[l][k] -= 1;
                        rem[l][q] += 1;
                        avail = vec![d];
                    }
                }
                if avail.is_empty() {
                    seq.push(None);
                    continue;
                }
                let pick = match prev2 {
                    Some(p2) if avail.contains(&p2) => p2, // continue the spell from this end
                    _ => py::max_by_key(avail.iter().copied(), |b| {
                        (rem[*b][k], -cost[*b][k] + rng.random() * 1e-3)
                    })
                    .expect("available bowlers"),
                };
                rem[pick][k] -= 1;
                seq.push(Some(pick));
            }
        }
        BowlingPlan {
            seq: seq.into_iter().map(|b| b.map(|b| bowlers[b])).collect(),
        }
    }

    /// `bowler_for`: the planned bowler for this over, if he can bowl it.
    pub fn bowler_for(&self, over: i64, last: Option<Pid>, quota_left: &Quota) -> Option<Pid> {
        let p = (*self.seq.get(over as usize)?)?;
        (Some(p) != last && quota_left.get(&p).copied().unwrap_or(0) > 0).then_some(p)
    }

    /// How often `p` comes up in the plan from `over` on (`sum(1 for x in plan.seq[over:] if x is p)`).
    pub fn remaining(&self, over: i64, p: Pid) -> i64 {
        self.seq
            .iter()
            .skip(over.max(0) as usize)
            .filter(|x| **x == Some(p))
            .count() as i64
    }
}

/// `super_over_picks`: three batters with the highest death-overs run rate, and the best death bowler.
pub fn super_over_picks(
    pool: &[Player],
    players: &[Pid],
    base: &BaselineRates,
    fmt: Fmt,
    out_before: &[Pid],
    bowled_last: Option<Pid>,
) -> (Vec<Pid>, Pid) {
    let mut can_bat: Vec<Pid> = players.iter().copied().filter(|p| !out_before.contains(p)).collect();
    if can_bat.len() < 3 {
        can_bat = players.to_vec(); // only after many super overs: nobody left to bar
    }
    sort_by_key_f(&mut can_bat, |p| {
        let pl = &pool[*p];
        let d = &pl.bat[phase_idx(pl, "death")];
        -(d.runs * (1.0 + d.six) / py::max2(d.wkt, 0.3))
    });
    can_bat.truncate(3);
    let bowler = py::min_by_key(players.iter().copied().filter(|p| Some(*p) != bowled_last), |p| {
        let pl = &pool[*p];
        bowling_cost(pl, "death", base, fmt) + if pl.rated_bowl { 0.0 } else { 1.0 }
    })
    .expect("a bowler");
    (can_bat, bowler)
}
