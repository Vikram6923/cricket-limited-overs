//! IPL Impact Player rule (engine/impact.py), used rationally: one substitute per side, chosen by value in runs.
//!
//! Decision points: the XI after the toss (`choose_xi`), a batter in at the fall of a wicket (`batting_swap`), a
//! bowler in at the end of an over when bowling first (`bowling_swap`), and the innings break
//! (`best_break_swap`). Python keeps several values between calls on the team object; they are pure functions of
//! the team's players and bench, and are kept here in `Cache` the same way.

use crate::captain::{Pid, wicket_value};
use crate::data::{BaselineRates, Fmt, Player};
use crate::r#match::Team;
use crate::py;
use crate::selection::player_capacity;
use crate::tables::Impact as Table;
use std::cmp::Ordering;
use std::collections::HashMap;

/// runs per over below average for overs the side can't cover with real bowlers
const UNFILLED: f64 = -3.0;
/// substitutes named at the toss
pub const N_SUBS: usize = 5;
/// scenarios used to value an XI
const N_SCEN: usize = 80;

/// (gain, out, in)
pub type Swap = (f64, Pid, Pid);
/// (gain, out, in, index in the order still to come, "bat" | "bowl")
pub type BatSwap = (f64, Pid, Pid, usize, &'static str);
/// an XI to value, with the swap that made it (out, in)
type Cand = (Vec<Pid>, Option<(Pid, Pid)>);
/// (gain, out, in, "bowl" | "bat")
pub type BowlSwap = (f64, Pid, Pid, &'static str);

/// Values Python keeps on the team between calls (`_impact_values`, `_break_cache`, `_att_delta`, `_bat_delta`).
#[derive(Clone, Debug, Default)]
pub struct Cache {
    bat: HashMap<Pid, f64>,
    bowl: HashMap<Pid, f64>,
    brk: HashMap<(bool, Vec<Pid>), Option<Swap>>,
    att_key: Option<Vec<Pid>>,
    att: HashMap<(Pid, Pid), f64>,
    bat_key: Option<Vec<Pid>>,
    bat_delta: HashMap<(Pid, Pid), f64>,
}

/// What the rule's values are computed from: the match's players, format and phase baselines.
pub struct Cx<'a> {
    pub pool: &'a [Player],
    pub fmt: Fmt,
    pub base: &'a [BaselineRates],
    pub table: Option<&'a Table>,
}

fn by_desc<T>(v: &mut [T], key: impl Fn(&T) -> f64) {
    v.sort_by(|a, b| (-key(a)).partial_cmp(&-key(b)).unwrap_or(Ordering::Equal));
}

fn key_of(team: &Team) -> Vec<Pid> {
    team.players.iter().chain(team.bench.iter()).copied().collect()
}

/// `per_ball`: runs value per ball faced (bat) or bowled (bowl) relative to average, over his usual phases.
pub(crate) fn per_ball(p: &Player, fmt: Fmt, base: &[BaselineRates], bat: bool) -> f64 {
    let dv = wicket_value(fmt);
    let shares = if bat { &p.bat_phase_share } else { &p.bowl_phase_share };
    let mut v = 0.0;
    for i in 0..fmt.phase_names().len() {
        let s = if shares.is_empty() { 1.0 / 3.0 } else { shares[i] };
        let b0 = &base[i];
        if bat {
            let ix = &p.bat[i];
            v += s * (b0.runs * (ix.runs - 1.0) - b0.wkt * (ix.wkt - 1.0) * dv);
        } else {
            let ix = &p.bowl[i];
            v += s * (b0.runs * (1.0 - ix.runs) + b0.wkt * (ix.wkt - 1.0) * dv);
        }
    }
    v
}

impl Cx<'_> {
    fn overs(&self) -> i64 {
        self.fmt.overs().expect("limited overs")
    }

    fn per_ball(&self, p: Pid, bat: bool) -> f64 {
        per_ball(&self.pool[p], self.fmt, self.base, bat)
    }

    pub fn vbat(&self, c: &mut Cache, p: Pid) -> f64 {
        *c.bat.entry(p).or_insert_with(|| self.per_ball(p, true))
    }

    pub fn vbowl(&self, c: &mut Cache, p: Pid) -> f64 {
        *c.bowl.entry(p).or_insert_with(|| 6.0 * self.per_ball(p, false))
    }

    fn cap(&self, p: Pid) -> f64 {
        player_capacity(&self.pool[p], self.fmt)
    }

    fn overseas(&self, p: Pid) -> bool {
        self.pool[p].overseas
    }

    /// `attack_value`: runs value of the best `overs` the side can bowl.
    pub fn attack_value(&self, c: &mut Cache, players: &[Pid], keeper: Option<Pid>, overs: Option<f64>) -> f64 {
        let mut rows: Vec<(f64, f64)> = players
            .iter()
            .filter(|p| Some(**p) != keeper)
            .map(|p| (self.vbowl(c, *p), self.cap(*p)))
            .collect();
        by_desc(&mut rows, |r| r.0);
        let mut left = overs.unwrap_or(self.overs() as f64);
        let mut v = 0.0;
        for (rate, cp) in rows {
            let take = py::min2(cp, left);
            if take > 0.0 {
                v += take * rate;
                left -= take;
            }
        }
        v + left * UNFILLED
    }

    /// `batting_value`: the side's batters, best first, each given the balls of a batting position.
    pub fn batting_value(&self, c: &mut Cache, players: &[Pid], sb: &[f64]) -> f64 {
        let mut vs: Vec<f64> = players.iter().map(|p| self.vbat(c, *p)).collect();
        vs.sort_by(|a, b| b.partial_cmp(a).unwrap_or(Ordering::Equal));
        py::sum(vs.iter().enumerate().map(|(k, v)| v * sb[k.min(sb.len() - 1)]))
    }

    /// `sub_allowed`: may `inn` be the Impact Player? One from overseas only while the side is short of its limit, whoever
    /// goes out. (`allowed` is for choosing the XI, where one overseas player may take another's place.)
    pub fn sub_allowed(&self, players: &[Pid], max_os: Option<i64>, inn: Pid) -> bool {
        max_os.is_none_or(|m| !self.overseas(inn) || (players.iter().filter(|p| self.overseas(**p)).count() as i64) < m)
    }

    pub fn allowed(&self, players: &[Pid], max_os: Option<i64>, out: Pid, inn: Pid) -> bool {
        let Some(m) = max_os else {
            return true;
        };
        if !self.overseas(inn) {
            return true;
        }
        let n = players.iter().filter(|p| self.overseas(**p)).count() as i64;
        n - i64::from(self.overseas(out)) < m
    }

    /// `balls_next`: expected balls for the next n batters after the w-th wicket with balls_left left.
    pub fn balls_next(&self, w: i64, balls_left: i64, n: usize) -> Vec<f64> {
        let ol = -py::floordiv(-balls_left, 6);
        let (mut s, mut cnt) = ([0.0f64; 11], 0i64);
        if let Some(t) = self.table {
            for spread in 0..20 {
                s = [0.0; 11];
                cnt = 0;
                for o in (ol - spread)..=(ol + spread) {
                    if let Some(c) = t.balls_next.get(&format!("{w},{o}")) {
                        for (j, x) in c.sum.iter().enumerate() {
                            s[j] += x;
                        }
                        cnt += c.n;
                    }
                }
                if cnt >= 30 {
                    break;
                }
            }
        }
        (0..n)
            .map(|j| if cnt != 0 && j < 11 { s[j] / cnt as f64 } else { 0.0 })
            .collect()
    }

    /// `continuations`: how real innings went on after their w-th wicket fell near ball `at`.
    fn continuations(&self, w: i64, at: i64) -> Vec<Vec<(i64, i64)>> {
        let window = 9;
        let Some(t) = self.table else {
            return Vec::new();
        };
        let w = w as usize;
        t.scenarios
            .iter()
            .filter(|wk| wk.len() >= w && (wk[w - 1] - at).abs() <= window)
            .map(|wk| (w..wk.len()).map(|k| (k as i64 + 1, at + wk[k] - wk[w - 1])).collect())
            .collect()
    }

    // ---------------------------------------------------------------------------------- innings break

    /// `best_break_swap`: (gain, out, in) for the biggest team-value gain in `need` ("bowl" or "bat"), or None.
    pub fn best_break_swap(&self, team: &mut Team, need_bowl: bool, sb: &[f64]) -> Option<Swap> {
        let key = (need_bowl, key_of(team));
        if let Some(v) = team.cache.brk.get(&key) {
            return *v;
        }
        let keeper = team.keeper;
        let c = &mut team.cache;
        let value = |c: &mut Cache, ps: &[Pid]| {
            if need_bowl {
                self.attack_value(c, ps, keeper, None)
            } else {
                self.batting_value(c, ps, sb)
            }
        };
        let now = value(c, &team.players);
        let mut best: Option<Swap> = None;
        let mut best_key: Option<(f64, f64)> = None;
        for &out in &team.players {
            if Some(out) == keeper {
                continue;
            }
            let rest: Vec<Pid> = team.players.iter().copied().filter(|p| *p != out).collect();
            let spare = if need_bowl { self.cap(out) } else { self.vbat(c, out) };
            for &inn in &team.bench {
                if !self.sub_allowed(&team.players, team.max_overseas, inn) {
                    continue;
                }
                let mut ps = rest.clone();
                ps.push(inn);
                let gain = value(c, &ps) - now;
                let k2 = (py::round(gain, 2), -spare);
                let better = match best_key {
                    None => true,
                    Some(b) => k2.0 > b.0 || (k2.0 == b.0 && k2.1 > b.1),
                };
                if gain > 1e-6 && better {
                    best = Some((gain, out, inn));
                    best_key = Some(k2);
                }
            }
        }
        team.cache.brk.insert(key, best);
        best
    }

    // ---------------------------------------------------------------------------------- XI after the toss

    /// `name_subs`: the substitutes named at the toss, the best bench batters and bowlers alternately, of those who may come
    /// in; the others only to fill the list.
    fn name_subs(&self, team: &mut Team) -> Vec<Pid> {
        let may = |p: &Pid| self.sub_allowed(&team.players, team.max_overseas, *p);
        let may: Vec<Pid> = team.bench.iter().copied().filter(may).collect();
        let c = &mut team.cache;
        let mut all = team.bench.clone();
        let bv: HashMap<Pid, f64> = all.iter().map(|p| (*p, self.vbat(c, *p))).collect();
        by_desc(&mut all, |p| bv[p]);
        let bats: Vec<Pid> = all.iter().copied().filter(|p| may.contains(p)).collect();
        let mut bowls: Vec<Pid> = may.iter().copied().filter(|p| self.cap(*p) >= 2.0).collect();
        let wv: HashMap<Pid, f64> = bowls.iter().map(|p| (*p, self.vbowl(c, *p))).collect();
        by_desc(&mut bowls, |p| wv[p]);
        let mut seq: Vec<Pid> = Vec::new();
        for (a, b) in bats.iter().zip(&bowls) {
            seq.push(*a);
            seq.push(*b);
        }
        seq.extend(bats.iter().chain(&all));
        let mut subs: Vec<Pid> = Vec::new();
        for p in seq {
            if !subs.contains(&p) {
                subs.push(p);
            }
            if subs.len() == N_SUBS {
                break;
            }
        }
        subs
    }

    /// `_first_innings_option`: expected gain from the substitute when batting first, over real wicket timelines.
    fn first_innings_option(&self, xi: &[Pid], team: &mut Team, brk: f64, scen: &[Vec<i64>]) -> f64 {
        let keeper = team.keeper;
        let c = &mut team.cache;
        let att = self.attack_value(c, xi, keeper, None);
        let mut lineup = xi.to_vec();
        let bv: HashMap<Pid, f64> = lineup.iter().map(|p| (*p, self.vbat(c, *p))).collect();
        by_desc(&mut lineup, |p| bv[p]);
        let lv: Vec<f64> = lineup.iter().map(|p| bv[p]).collect();
        let pos: HashMap<Pid, usize> = lineup.iter().enumerate().map(|(k, p)| (*p, k)).collect();
        let mut by_inn: Vec<(f64, Vec<(usize, f64)>)> = Vec::new();
        for &inn in &team.bench {
            let mut rows: Vec<(usize, f64)> = Vec::new();
            for &d in xi {
                if Some(d) != keeper && self.sub_allowed(xi, team.max_overseas, inn) {
                    let mut rest: Vec<Pid> = xi.iter().copied().filter(|p| *p != d).collect();
                    rest.push(inn);
                    rows.push((pos[&d], self.attack_value(c, &rest, keeper, None) - att));
                }
            }
            if !rows.is_empty() {
                by_desc(&mut rows, |r| r.1);
                by_inn.push((self.vbat(c, inn), rows));
            }
        }
        let balls_total = self.overs() * 6;
        let mut total = 0.0;
        for wk in scen {
            let mut g = brk;
            for (k, &at) in wk.iter().enumerate() {
                let w = k as i64 + 1;
                let left = balls_total - at;
                if w >= 10 || left <= 0 {
                    break;
                }
                let rem: &[f64] = lv.get(w as usize + 1..).unwrap_or(&[]);
                let balls = self.balls_next(w, left, rem.len());
                let now = py::sum(rem.iter().zip(&balls).map(|(v, b)| v * b));
                let mut best: Option<f64> = None;
                for (vi, rows) in &by_inn {
                    let Some(da) = rows.iter().find(|(kk, _)| (*kk as i64) < w).map(|r| r.1) else {
                        continue;
                    };
                    let i = rem.iter().position(|v| v < vi).unwrap_or(rem.len());
                    let seq = rem[..i].iter().chain(std::iter::once(vi)).chain(&rem[i..]);
                    let gain = py::sum(seq.zip(&balls).map(|(v, b)| v * b)) - now + da;
                    best = Some(match best {
                        Some(b) if b >= gain => b,
                        _ => gain,
                    });
                }
                if let Some(b) = best
                    && b > brk
                {
                    g = b;
                    break;
                }
            }
            total += g;
        }
        total / scen.len().max(1) as f64
    }

    /// `choose_xi`: after the toss, the XI (the selected one, or one swap with the bench) and the substitutes.
    pub fn choose_xi(&self, team: &mut Team, batting_first: bool, sb: &[f64]) {
        let bench_all = team.bench.clone();
        let scen: Vec<Vec<i64>> = match self.table {
            Some(t) => {
                let step = (t.scenarios.len() / N_SCEN).max(1);
                t.scenarios.iter().step_by(step).take(N_SCEN).cloned().collect()
            }
            None => Vec::new(),
        };
        let xi0 = team.players.clone();
        let keeper = team.keeper;
        let mut bat_in = bench_all.clone();
        {
            let c = &mut team.cache;
            let bv: HashMap<Pid, f64> = bat_in.iter().map(|p| (*p, self.vbat(c, *p))).collect();
            by_desc(&mut bat_in, |p| bv[p]);
        }
        bat_in.truncate(1);
        let mut bowl_in: Vec<Pid> = bench_all.iter().copied().filter(|p| self.cap(*p) >= 2.0).collect();
        {
            let c = &mut team.cache;
            let wv: HashMap<Pid, f64> = bowl_in.iter().map(|p| (*p, self.vbowl(c, *p))).collect();
            by_desc(&mut bowl_in, |p| wv[p]);
        }
        bowl_in.truncate(1);
        let mut cands: Vec<Cand> = vec![(xi0.clone(), None)];
        for inn in bat_in.into_iter().chain(bowl_in) {
            let mut best: Option<(f64, Vec<Pid>, Pid)> = None;
            for &out in &xi0 {
                if Some(out) == keeper || !self.allowed(&xi0, team.max_overseas, out, inn) {
                    continue;
                }
                let xi: Vec<Pid> = xi0.iter().map(|p| if *p == out { inn } else { *p }).collect();
                let c = &mut team.cache;
                let v = self.attack_value(c, &xi, keeper, None) + self.batting_value(c, &xi, sb);
                if best.as_ref().is_none_or(|b| v > b.0) {
                    best = Some((v, xi, out));
                }
            }
            if let Some((_, xi, out)) = best {
                cands.push((xi, Some((out, inn))));
            }
        }
        let setup = |team: &mut Team, xi: &[Pid]| {
            team.players = xi.to_vec();
            team.bench = bench_all.iter().copied().filter(|p| !xi.contains(p)).collect();
            team.bench = self.name_subs(team);
        };
        let mut vs = Vec::new();
        for (xi, _) in &cands {
            setup(team, xi);
            let c = &mut team.cache;
            let v = self.attack_value(c, xi, keeper, None) + self.batting_value(c, xi, sb);
            let brk = self.best_break_swap(team, batting_first, sb).map_or(0.0, |b| b.0);
            vs.push(
                v + if batting_first {
                    self.first_innings_option(xi, team, brk, &scen)
                } else {
                    brk
                },
            );
        }
        let mut k = 0;
        for i in 1..cands.len() {
            if py::round(vs[i], 6) > py::round(vs[k], 6) {
                k = i;
            }
        }
        let (xi, swap) = cands[k].clone();
        setup(team, &xi);
        if let Some((out, inn)) = swap {
            team.order = if team.fixed_order {
                team.order.iter().map(|p| if *p == out { inn } else { *p }).collect()
            } else {
                crate::captain::batting_order(self.pool, &xi)
            };
        }
    }

    // ---------------------------------------------------------------------------------- in play

    /// `_best_now`: the best substitution at the fall of the w-th wicket, or None.
    #[allow(clippy::too_many_arguments)]
    fn best_now(
        &self,
        team: &mut Team,
        gone: &[Pid],
        rem: &[Pid],
        w: i64,
        balls_left: i64,
        att_now: f64,
        outs: Option<&[Pid]>,
    ) -> Option<BatSwap> {
        let balls = self.balls_next(w, balls_left, rem.len());
        let rv: Vec<f64> = rem.iter().map(|p| self.vbat(&mut team.cache, *p)).collect();
        let now_bat = py::sum(rv.iter().zip(&balls).map(|(v, b)| v * b));
        let key = key_of(team);
        if team.cache.att_key.as_ref() != Some(&key) {
            team.cache.att = HashMap::new();
            team.cache.att_key = Some(key);
        }
        let (keeper, max_os) = (team.keeper, team.max_overseas);
        let n_os = if max_os.is_some() {
            team.players.iter().filter(|p| self.overseas(**p)).count() as i64
        } else {
            0
        };
        let ins: Vec<(Pid, f64)> = team
            .bench
            .clone()
            .into_iter()
            .map(|p| (p, self.vbat(&mut team.cache, p)))
            .collect();
        let mut same: HashMap<usize, (usize, f64)> = HashMap::new();
        let mut best: Option<BatSwap> = None;
        let all: Vec<Pid> = gone.iter().chain(rem).copied().collect();
        let outs = outs.unwrap_or(&all);
        for &out in outs {
            if Some(out) == keeper {
                continue;
            }
            let j = rem.iter().position(|p| *p == out);
            let r0: Vec<f64> = match j {
                None => rv.clone(),
                Some(j) => rv[..j].iter().chain(&rv[j + 1..]).copied().collect(),
            };
            for (n, &(inn, vi)) in ins.iter().enumerate() {
                if max_os.is_some_and(|m| self.overseas(inn) && n_os >= m) {
                    continue;
                }
                let hit = if j.is_none() { same.get(&n).copied() } else { None };
                let (i, bat) = match hit {
                    Some(h) => h,
                    None => {
                        let i = r0.iter().position(|v| *v < vi).unwrap_or(r0.len());
                        let seq = r0[..i].iter().chain(std::iter::once(&vi)).chain(&r0[i..]);
                        let bat = py::sum(seq.zip(&balls).map(|(v, b)| v * b)) - now_bat;
                        if j.is_none() {
                            same.insert(n, (i, bat));
                        }
                        (i, bat)
                    }
                };
                let att = match team.cache.att.get(&(out, inn)) {
                    Some(a) => *a,
                    None => {
                        let mut ps: Vec<Pid> = team.players.iter().copied().filter(|p| *p != out).collect();
                        ps.push(inn);
                        let a = self.attack_value(&mut team.cache, &ps, keeper, None) - att_now;
                        team.cache.att.insert((out, inn), a);
                        a
                    }
                };
                let gain = bat + att;
                if best.is_none_or(|b| gain > b.0) {
                    best = Some((gain, out, inn, i, if bat >= att { "bat" } else { "bowl" }));
                }
            }
        }
        best
    }

    /// `wait_value`: what keeping the substitute is worth after the w-th wicket at ball `at` of the first innings.
    #[allow(clippy::too_many_arguments)]
    fn wait_value(&self, team: &mut Team, gone: &[Pid], rem: &[Pid], w: i64, at: i64, brk: f64) -> f64 {
        let keeper = team.keeper;
        let players = team.players.clone();
        let att_now = self.attack_value(&mut team.cache, &players, keeper, None);
        let total = self.overs() * 6;
        let conts = self.continuations(w, at);
        if conts.is_empty() {
            return brk;
        }
        let mut v = 0.0;
        for later in &conts {
            let mut g = brk;
            for &(w2, at2) in later {
                if w2 >= 10 || at2 >= total {
                    break;
                }
                let k = ((w2 - w) as usize).min(rem.len());
                let gone2: Vec<Pid> = gone.iter().chain(&rem[..k]).copied().collect();
                let outs: Vec<Pid> = gone2.iter().copied().filter(|p| Some(*p) != keeper).collect();
                let b = self.best_now(team, &gone2, &rem[k..], w2, total - at2, att_now, Some(&outs));
                if let Some(b) = b
                    && b.0 > brk
                {
                    g = b.0;
                    break;
                }
            }
            v += g;
        }
        v / conts.len() as f64
    }

    /// `batting_swap`: at the fall of the w-th wicket, ball `at`: the swap to make now, or None. brk: the bowling
    /// gain still available at the break in the first innings, None in the chase.
    #[allow(clippy::too_many_arguments)]
    pub fn batting_swap(
        &self,
        team: &mut Team,
        rem: &[Pid],
        gone: &[Pid],
        w: i64,
        at: i64,
        brk: Option<f64>,
    ) -> Option<BatSwap> {
        let keeper = team.keeper;
        let players = team.players.clone();
        let att_now = self.attack_value(&mut team.cache, &players, keeper, None);
        let best = self.best_now(team, gone, rem, w, self.overs() * 6 - at, att_now, None)?;
        if best.0 <= 1e-6 {
            return None;
        }
        if let Some(brk) = brk
            && best.0 <= self.wait_value(team, gone, rem, w, at, brk)
        {
            return None;
        }
        Some(best)
    }

    /// `bowling_swap`: bowling first, at the end of an over: the swap to make now, or None. keep = the batting
    /// gain available for the chase at the break.
    pub fn bowling_swap(
        &self,
        team: &mut Team,
        quota_left: &IndexMapQuota,
        overs_left: i64,
        sb: &[f64],
        keep: f64,
    ) -> Option<BowlSwap> {
        let quota = self.fmt.quota().expect("limited overs");
        let cap = |p: Pid| {
            let ql = quota_left.get(&p).copied().unwrap_or(quota) as f64;
            py::max2(0.0, py::min2(ql, self.cap(p) - (quota as f64 - ql)))
        };
        let keeper = team.keeper;
        let mut rows: Vec<(f64, f64, Pid)> = Vec::new();
        for p in team.players.clone() {
            if Some(p) != keeper {
                rows.push((self.vbowl(&mut team.cache, p), cap(p), p));
            }
        }
        by_desc(&mut rows, |r| r.0);
        let att_now = fill(&rows, overs_left as f64);
        let key = key_of(team);
        if team.cache.bat_key.as_ref() != Some(&key) {
            let players = team.players.clone();
            let bat_now = self.batting_value(&mut team.cache, &players, sb);
            let mut d = HashMap::new();
            for &out in &players {
                for &inn in &team.bench.clone() {
                    let mut ps: Vec<Pid> = players.iter().copied().filter(|p| *p != out).collect();
                    ps.push(inn);
                    d.insert((out, inn), self.batting_value(&mut team.cache, &ps, sb) - bat_now);
                }
            }
            team.cache.bat_delta = d;
            team.cache.bat_key = Some(key);
        }
        let mut best: Option<BowlSwap> = None;
        for out in team.players.clone() {
            if Some(out) == keeper {
                continue;
            }
            let rest: Vec<(f64, f64, Pid)> = rows.iter().copied().filter(|r| r.2 != out).collect();
            for inn in team.bench.clone() {
                if !self.sub_allowed(&team.players, team.max_overseas, inn) {
                    continue;
                }
                let r_in = (self.vbowl(&mut team.cache, inn), cap(inn), inn);
                let k = rest.iter().position(|r| r.0 < r_in.0).unwrap_or(rest.len());
                let mut seq = rest[..k].to_vec();
                seq.push(r_in);
                seq.extend_from_slice(&rest[k..]);
                let att = fill(&seq, overs_left as f64) - att_now;
                let bd = team.cache.bat_delta[&(out, inn)];
                let gain = att + bd;
                if gain > py::max2(keep, 1e-6) && best.is_none_or(|b| gain > b.0) {
                    best = Some((gain, out, inn, if att >= bd { "bowl" } else { "bat" }));
                }
            }
        }
        best
    }
}

type IndexMapQuota = crate::captain::Quota;

/// `_fill`: attack_value on rows (rate, overs available, player) already sorted best first.
fn fill(rows: &[(f64, f64, Pid)], mut left: f64) -> f64 {
    let mut v = 0.0;
    for &(rate, c, _) in rows {
        let take = py::min2(c, left);
        if take > 0.0 {
            v += take * rate;
            left -= take;
        }
    }
    v + left * UNFILLED
}
