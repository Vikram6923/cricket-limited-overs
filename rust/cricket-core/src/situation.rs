//! Situational multipliers for the ball model, par scores and win probability (engine/situation.py).
//!
//! Python passes the multipliers as a dict whose missing keys read as 1.0; `Mult` keeps which keys are present,
//! because the depth trend multiplies only the keys a dict already has.

use crate::data::{Data, Fmt, Player};
use crate::py;
use crate::pymath;
use crate::tables::{Depth, Situation as Tables};

/// The keys a multiplier dict can have.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MultKey {
    Runs,
    Wkt,
    Dot,
    Four,
    Six,
    RunOut,
    Wide,
}

const KEYS: [&str; 7] = ["runs", "wkt", "dot", "four", "six", "run_out", "wide"];

impl MultKey {
    pub fn parse(s: &str) -> Option<MultKey> {
        use MultKey::*;
        let all = [Runs, Wkt, Dot, Four, Six, RunOut, Wide];
        KEYS.iter().position(|k| *k == s).map(|i| all[i])
    }
}

/// A multiplier dict (metric -> factor; a missing metric is 1.0).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Mult {
    v: [f64; 7],
    has: [bool; 7],
}

impl Mult {
    pub fn get(&self, k: MultKey) -> f64 {
        let i = k as usize;
        if self.has[i] { self.v[i] } else { 1.0 }
    }

    pub fn has(&self, k: MultKey) -> bool {
        self.has[k as usize]
    }

    pub fn set(&mut self, k: MultKey, v: f64) {
        self.v[k as usize] = v;
        self.has[k as usize] = true;
    }

    /// Python's truthiness of the dict.
    pub fn is_empty(&self) -> bool {
        !self.has.iter().any(|h| *h)
    }

    /// The keys present, with their values.
    pub fn iter(&self) -> impl Iterator<Item = (MultKey, f64)> + '_ {
        use MultKey::*;
        [Runs, Wkt, Dot, Four, Six, RunOut, Wide]
            .into_iter()
            .filter(|k| self.has(*k))
            .map(|k| (k, self.get(k)))
    }
}

/// `bat_quality`: a player's batting average index (runs / dismissals, middle overs) as fit_depth.py measures it.
pub fn bat_quality(p: &Player, tail: f64) -> f64 {
    if !p.rated_bat {
        return tail;
    }
    match p.fmt.phase_index("middle").map(|i| &p.bat[i]) {
        Some(b) if b.wkt != 0.0 => py::min2(3.0, b.runs / b.wkt),
        _ => tail,
    }
}

const PACE: [&str; 4] = ["fast", "fast_medium", "medium_fast", "medium"];

/// `Situation`.
pub struct Situation<'d> {
    pub fmt: Fmt,
    t: &'d Tables,
    depth: Option<&'d Depth>,
    metrics: Vec<MultKey>,
    n: i64,
    overs: i64,
    /// expected first-innings total for an average side in this competition and year
    pub scale: f64,
}

impl<'d> Situation<'d> {
    pub fn new(data: &'d Data, fmt: Fmt, comp: &str, year: i64) -> Situation<'d> {
        let t = data.situation(fmt).expect("the situation table of the format");
        let overs = fmt.overs().expect("a limited-overs format");
        Situation {
            fmt,
            t,
            depth: data.depth(fmt),
            metrics: t
                .metrics
                .iter()
                .map(|m| MultKey::parse(m).expect("a known metric"))
                .collect(),
            n: overs * 6,
            overs,
            scale: Self::scale_of(t, comp, year, fmt),
        }
    }

    /// `_scale`: par at the start (the nearest year of the competition, else of its family, else the format's).
    fn scale_of(t: &Tables, comp: &str, year: i64, fmt: Fmt) -> f64 {
        let lookup = |c: &str| -> Option<f64> {
            let ys = t.scale.iter().filter_map(|(k, v)| {
                let mut it = k.split('|');
                (it.next() == Some(c)).then(|| (it.next().and_then(|y| y.parse::<i64>().ok()).expect("a year"), *v))
            });
            py::min_by_key(ys, |(y, _)| (y - year).abs()).map(|(_, v)| v)
        };
        let intl = fmt.intl();
        for c in [comp, &comp.replace("_full", ""), intl, &intl.replace("_full", "")] {
            if let Some(v) = lookup(c).filter(|v| *v != 0.0) {
                return v;
            }
        }
        if fmt == Fmt::T20 { 170.0 } else { 270.0 }
    }

    pub fn depth_table(&self) -> Option<&'d Depth> {
        self.depth
    }

    /// `par_frac`: the share of an average innings' runs still to come.
    pub fn par_frac(&self, legal: i64, wk: i64) -> f64 {
        let par = &self.t.par;
        let o = py::floordiv(legal, 6).min(self.overs - 1) as usize;
        let w = wk.min(9) as usize;
        let a = par[o][w];
        let b = if (o as i64) + 1 < self.overs {
            par[o + 1][w]
        } else {
            0.0
        };
        a + (b - a) * (py::modulo(legal, 6) as f64 / 6.0)
    }

    pub fn par_runs(&self, legal: i64, wk: i64) -> f64 {
        self.par_frac(legal, wk) * self.scale
    }

    /// Runs needed / par runs to come; k scales par in a shortened innings.
    pub fn pressure(&self, legal: i64, wk: i64, need: i64, k: f64) -> f64 {
        let p = self.par_runs(legal, wk) * k;
        if p > 1.0 { need as f64 / p } else { 9.0 }
    }

    /// `multipliers`.
    #[allow(clippy::too_many_arguments)]
    pub fn multipliers(
        &self,
        innings: i64,
        legal: i64,
        wk: i64,
        runs: i64,
        target: Option<i64>,
        faced: i64,
        k: f64,
    ) -> Mult {
        let t = self.t;
        let bl = |e: &[f64], x: f64| py::bisect_left(e, x, 0, e.len());
        let s = bl(&t.settle_edges, faced as f64);
        let b = bl(&t.balls_left_edges, (self.n - legal) as f64);
        let w = bl(&t.wkt_edges, wk as f64);
        let st: &[f64] = match target {
            Some(target) if innings != 1 => {
                let p = bl(&t.press_edges, self.pressure(legal, wk, target - runs, k));
                &t.state2[b][w][p]
            }
            _ => &t.state1[b][w],
        };
        let se = &t.settle[s];
        let mut m = Mult::default();
        for (j, key) in self.metrics.iter().enumerate() {
            m.set(*key, se[j] * st[j]);
        }
        m
    }

    /// `with_depth`: x the batting-depth trend (depth = the batting average indexes of the players yet to bat).
    pub fn with_depth(&self, mult: &Mult, innings: i64, wk: i64, depth: f64) -> Mult {
        let Some(d) = self.depth else {
            return *mult;
        };
        let wg: Vec<f64> = d.wgroups.iter().map(|g| *g as f64).collect();
        let g = py::bisect_left(&wg, wk as f64, 0, wg.len());
        let x = py::round(depth - d.mean_depth[&wk.min(9).to_string()], 1);
        let tr = d.trend.get(&innings.to_string()).and_then(|t| t.get(&g.to_string()));
        let Some(tr) = tr.filter(|t| !t.is_empty()) else {
            return *mult;
        };
        let cap = d.cap;
        let mut out = *mult;
        for (key, v) in mult.iter() {
            let f = KEYS
                .get(key as usize)
                .and_then(|name| tr.get(*name))
                .map_or(1.0, |t| pymath::exp(py::min2(cap, py::max2(-cap, t.a + t.b * x))));
            out.set(key, v * f);
        }
        out
    }

    /// `with_matchup`: x batting-hand / bowling-kind matchup.
    pub fn with_matchup(&self, mult: &Mult, hand: Option<&str>, kind: Option<&str>) -> Mult {
        let (Some(hand), Some(kind)) = (hand.filter(|s| !s.is_empty()), kind.filter(|s| !s.is_empty())) else {
            return *mult;
        };
        let k = if PACE.contains(&kind) { "pace" } else { kind };
        let Some(mu) = self.t.matchup.get(hand).and_then(|h| h.get(k)) else {
            return *mult;
        };
        let mut out = *mult;
        for (i, name) in crate::data::METRICS.iter().enumerate() {
            let key = MultKey::parse(name).expect("a metric");
            let f = mu.get(i);
            out.set(key, if mult.has(key) { mult.get(key) * f } else { f });
        }
        out
    }

    /// `win_prob_chase`: chance the chasing side wins from here.
    pub fn win_prob_chase(&self, legal: i64, wk: i64, need: i64, k: f64) -> f64 {
        if need <= 0 {
            return 1.0;
        }
        if wk >= 10 || legal >= self.n {
            return 0.0;
        }
        let m = &self.t.win_model;
        let p = py::max2(self.pressure(legal, wk, need, k), 1e-3);
        let res = py::max2(self.par_frac(legal, wk) * k, 0.01);
        let z = m.a + m.k0 * pymath::log(p) / pymath::pow(res, m.g);
        1.0 / (1.0 + pymath::exp(py::min2(py::max2(z, -30.0), 30.0)))
    }

    /// `win_prob_first`: chance the side batting first wins, from its projected total.
    pub fn win_prob_first(&self, legal: i64, wk: i64, runs: i64, k: f64, start: i64) -> f64 {
        let projected = runs as f64 + self.par_runs(legal, wk) * k;
        1.0 - self.win_prob_chase(start, 0, py::round_int(projected) + 1, k)
    }
}
