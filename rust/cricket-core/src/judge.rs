//! Captaincy decisions valued in runs (engine/judge.py), for weaker computer captains: a "loose" captain sometimes
//! picks another option, the better ones more often (softmax over these values); and the captaincy report, a person's
//! decisions valued.

use crate::captain::{Pid, Quota, bowling_cost, wicket_value};
use crate::data::{BaselineRates, Fmt, Player, phase_at};
use crate::impact::{Cache, Cx};
use crate::py;
use crate::pymath;
use crate::pyrand::PyRandom;
use indexmap::IndexMap;
use serde_json::{Value, json};
use std::collections::HashMap;

/// (chance of a loose decision, softmax temperature in runs) of a level, or None for an expert (or unknown) one.
pub fn level(name: &str) -> Option<(f64, f64)> {
    match name {
        "average" => Some((0.15, 3.0)),
        "easy" => Some((0.6, 10.0)),
        _ => None,
    }
}

/// runs per over charged for overs no one can bowl (quotas exhausted)
const SHORT: f64 = 12.0;

/// `_transport`: minimum total cost of filling `demand[j]` overs of phase j from bowlers with `caps[i]` overs each
/// (successive shortest paths with Bellman-Ford).
fn transport(costs: &[Vec<f64>], caps: &[i64], demand: &[i64]) -> f64 {
    let (n, k) = (caps.len(), demand.len());
    let (nn, s, t) = (n + k + 2, 0usize, n + k + 1);
    let mut cap: HashMap<(usize, usize), i64> = HashMap::new();
    let mut cost: HashMap<(usize, usize), f64> = HashMap::new();
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); nn];
    let mut edge = |u: usize, v: usize, c: i64, w: f64| {
        adj[u].push(v);
        adj[v].push(u);
        cap.insert((u, v), c);
        cost.insert((u, v), w);
        cap.entry((v, u)).or_insert(0);
        cost.insert((v, u), -w);
    };
    for (i, (&c, row)) in caps.iter().zip(costs).enumerate() {
        edge(s, 1 + i, c, 0.0);
        for (j, &w) in row.iter().enumerate().take(k) {
            edge(1 + i, n + 1 + j, c, w);
        }
    }
    for (j, &d) in demand.iter().enumerate() {
        edge(n + 1 + j, t, d, 0.0);
    }
    let mut total = 0.0;
    let mut need: i64 = demand.iter().sum();
    while need > 0 {
        let mut dist = vec![f64::INFINITY; nn];
        let mut prev: Vec<usize> = vec![usize::MAX; nn];
        dist[s] = 0.0;
        for _ in 0..nn - 1 {
            let mut moved = false;
            for u in 0..nn {
                if dist[u] == f64::INFINITY {
                    continue;
                }
                for &v in &adj[u] {
                    let c = cost[&(u, v)];
                    if cap[&(u, v)] > 0 && dist[u] + c < dist[v] - 1e-12 {
                        dist[v] = dist[u] + c;
                        prev[v] = u;
                        moved = true;
                    }
                }
            }
            if !moved {
                break;
            }
        }
        if dist[t] == f64::INFINITY {
            break;
        }
        let (mut f, mut v) = (need, t);
        while v != s {
            f = f.min(cap[&(prev[v], v)]);
            v = prev[v];
        }
        v = t;
        while v != s {
            let u = prev[v];
            *cap.get_mut(&(u, v)).expect("an edge") -= f;
            *cap.get_mut(&(v, u)).expect("an edge") += f;
            v = u;
        }
        total += f as f64 * dist[t];
        need -= f;
    }
    total + need as f64 * SHORT
}

/// `bowler_values`: value (higher = better for the fielding side) of each option for this over.
#[allow(clippy::too_many_arguments)]
pub fn bowler_values<'b>(
    pool: &[Player],
    fmt: Fmt,
    base_of: &dyn Fn(Pid) -> &'b [BaselineRates],
    players: &[Pid],
    keeper: Option<Pid>,
    over: i64,
    max_overs: i64,
    opts: &[Pid],
    quota_left: &Quota,
) -> Vec<(Pid, f64)> {
    let phases: Vec<&str> = ((over + 1)..max_overs).map(|o| phase_at(o, fmt, max_overs)).collect();
    let mut order: Vec<&str> = phases.clone();
    order.sort();
    order.dedup();
    let demand: Vec<i64> = order
        .iter()
        .map(|ph| phases.iter().filter(|x| *x == ph).count() as i64)
        .collect();
    let bowlers: Vec<Pid> = players.iter().copied().filter(|p| Some(*p) != keeper).collect();
    let cost = |p: Pid, ph: &str| {
        let i = fmt.phase_index(ph).expect("a phase");
        6.0 * bowling_cost(&pool[p], ph, &base_of(p)[i], fmt)
    };
    let ph_now = phase_at(over, fmt, max_overs);
    let costs: Vec<Vec<f64>> = bowlers
        .iter()
        .map(|b| order.iter().map(|ph| cost(*b, ph)).collect())
        .collect();
    opts.iter()
        .map(|&p| {
            let caps: Vec<i64> = bowlers
                .iter()
                .map(|b| (quota_left.get(b).copied().unwrap_or(0) - i64::from(*b == p)).max(0))
                .collect();
            let rest = if demand.is_empty() {
                0.0
            } else {
                transport(&costs, &caps, &demand)
            };
            (p, -(cost(p, ph_now) + rest))
        })
        .collect()
}

/// `_bat_ball`
fn bat_ball(p: &Player, fmt: Fmt, base: &[BaselineRates], ph: &str) -> f64 {
    let i = fmt.phase_index(ph).expect("a phase");
    let (b0, ix) = (&base[i], &p.bat[i]);
    b0.runs * (ix.runs - 1.0) - b0.wkt * (ix.wkt - 1.0) * wicket_value(fmt)
}

/// `order_value`: runs value of sending in `rem` in this order from here.
#[allow(clippy::too_many_arguments)]
fn order_value(cx: &Cx, max_overs: i64, legal: i64, wkts: i64, rem: &[Pid]) -> f64 {
    let total = max_overs * 6;
    let left = total - legal;
    let balls = cx.balls_next(wkts.min(9), left, rem.len());
    let (mut at, mut v) = (legal as f64, 0.0);
    for (p, b) in rem.iter().zip(&balls) {
        let mid = py::min2((total - 1) as f64, at + b / 2.0);
        let over = py::floordiv_f(mid, 6.0) as i64;
        v += b * bat_ball(&cx.pool[*p], cx.fmt, cx.base, phase_at(over, cx.fmt, max_overs));
        at += b;
    }
    v
}

/// `batter_values`: value of sending in each candidate next (the others follow in their current order).
pub fn batter_values(cx: &Cx, max_overs: i64, legal: i64, wkts: i64, rem: &[Pid], cands: &[Pid]) -> Vec<(Pid, f64)> {
    cands
        .iter()
        .map(|&p| {
            let mut order = vec![p];
            order.extend(rem.iter().copied().filter(|q| *q != p));
            (p, order_value(cx, max_overs, legal, wkts, &order))
        })
        .collect()
}

/// `xi_value`: batting in the given order (balls by slot) + the best overs the side can bowl.
pub fn xi_value(cx: &Cx, order: &[Pid], keeper: Option<Pid>, sb: &[f64]) -> f64 {
    let mut c = Cache::default();
    let bat = py::sum(
        order
            .iter()
            .enumerate()
            .map(|(k, p)| cx.vbat(&mut c, *p) * sb[k.min(sb.len() - 1)])
            .collect::<Vec<_>>(),
    );
    bat + cx.attack_value(&mut c, order, keeper, None)
}

/// `pick`: softmax choice; temp = runs that make an option e times less likely.
pub fn pick<K: Copy>(values: &[(K, f64)], temp: f64, rng: &mut PyRandom) -> Option<K> {
    if values.is_empty() {
        return None;
    }
    let best = values.iter().map(|v| v.1).fold(f64::NEG_INFINITY, py::max2);
    let w: Vec<f64> = values
        .iter()
        .map(|(_, v)| pymath::exp((v - best) / py::max2(temp, 1e-6)))
        .collect();
    let r = rng.random() * py::sum(w.iter().copied());
    let mut acc = 0.0;
    for ((k, _), x) in values.iter().zip(&w) {
        acc += x;
        if r <= acc {
            return Some(*k);
        }
    }
    values.last().map(|v| v.0)
}

/// `season_report`: the captaincy entries of `team` summed over its matches: per decision kind, the number of calls,
/// how many differed from the computer's and the runs they were worth, with the runs per win to read it as wins. Null
/// if the side was not captained.
pub fn season_report(cards: &[Value], team: &str) -> Value {
    let mut kinds: IndexMap<&str, (i64, i64, f64, i64)> = IndexMap::new();
    let (mut matches, mut per, mut total) = (0, Vec::new(), 0.0);
    for c in cards {
        let Some(log) = c["captaincy"][team].as_array() else {
            continue;
        };
        matches += 1;
        per.push(c["runs_per_win"].as_f64().unwrap_or(0.0));
        for d in log {
            let k = kinds.entry(d["kind"].as_str().unwrap_or("")).or_default();
            k.0 += 1;
            k.1 += i64::from(d["changed"] == true);
            if let Some(x) = d["delta"].as_f64() {
                k.2 += x;
                k.3 += 1;
                total += x;
            }
        }
    }
    if matches == 0 {
        return Value::Null;
    }
    let kinds: serde_json::Map<String, Value> = kinds
        .into_iter()
        .map(|(k, (calls, changed, runs, valued))| {
            let v = json!({"calls": calls, "changed": changed, "runs": py::round(runs, 1), "valued": valued});
            (k.to_string(), v)
        })
        .collect();
    let per_win = py::sum(per.iter().copied()) / per.len() as f64;
    json!({"team": team, "matches": matches, "kinds": kinds, "runs": py::round(total, 1),
           "runs_per_win": py::round(per_win, 1),
           "wins": (per_win != 0.0).then(|| py::round(total / per_win, 2))})
}
