//! Situational multipliers for the ball model, par scores and win probability (engine/situation.py).
//!
//! Python passes the multipliers as a dict whose missing keys read as 1.0; `Mult` keeps which keys are present,
//! because the depth trend multiplies only the keys a dict already has.

use crate::ballmodel::{CONTACTS, FEET, HandBall, q_step, step_q};
use crate::data::{Data, Fmt, Player};
use crate::py;
use crate::pymath;
use crate::tables::{Aggression, Depth, Situation as Tables, SuperOver};
use serde_json::{Map, Value, json};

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

/// The middle of the 9-bar dials: the engine's own intent.
pub const NORMAL_BARS: i64 = 5;

/// `SHOT_BARS`: the bars a shot's intent sets.
pub fn shot_bars(intent: &str) -> Option<i64> {
    match intent {
        "leave" => Some(1),
        "block" => Some(2),
        "ground" => Some(5),
        "loft" => Some(8),
        _ => None,
    }
}

const GUESSES: [&str; 4] = ["yorker", "full", "good", "short"];
const BALL_KINDS: [&str; 18] = [
    "stock", "outswing", "inswing", "offcut", "legcut", "slower", "bouncer", "yorker", "offbreak", "legbreak", "arm",
    "googly", "top", "flipper", "doosra", "carrom", "flat", "flight",
];

/// Python's `float(v)` of a value from an answer (None where it raises).
pub fn py_float(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64(),
        Value::Bool(b) => Some(f64::from(u8::from(*b))),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// Python's `int(v)` of a value from an answer (None where it raises).
pub fn py_int(v: Option<&Value>) -> Option<i64> {
    match v? {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|x| x as i64)),
        Value::Bool(b) => Some(i64::from(*b)),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// What the engine makes of a shot: the parts of it that change the ball.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Stroke<'a> {
    pub intent: &'a str,
    /// how well it was timed and aimed, -1 to 1
    pub q: f64,
    pub contact: Option<&'a str>,
    pub feet: Option<&'a str>,
    pub lbw: Option<bool>,
    pub wide: Option<bool>,
}

impl Stroke<'_> {
    pub fn bars(&self) -> i64 {
        shot_bars(self.intent).expect("a checked intent")
    }

    /// `shot_q`: the quality that moves the odds by `with_shot`'s slopes: a block off the middle, or any shot with no
    /// contact said (a ground shot or a big hit off the middle: ballmodel.rs, `timed`).
    pub fn quality(&self) -> f64 {
        match self.contact {
            None => self.q,
            Some("middle") if self.intent == "block" => step_q(q_step(self.q)),
            _ => 0.0,
        }
    }
}

/// A shot the person played, checked (`shot_of`): the record as Python keeps it, read through its fields.
#[derive(Clone, Debug, PartialEq)]
pub struct Shot(pub Value);

impl Shot {
    /// A shot from an answer; None if absent or malformed.
    pub fn from_answer(a: Option<&Value>) -> Option<Shot> {
        let a = a?.as_object()?;
        let intent = a.get("intent")?.as_str().filter(|i| shot_bars(i).is_some())?;
        let q = match a.get("q") {
            None => 0.0,
            v => py_float(v)?,
        };
        if !q.is_finite() {
            return None;
        }
        let mut out = Map::new();
        out.insert("intent".into(), intent.into());
        out.insert("q".into(), py::round(py::min2(1.0, py::max2(-1.0, q)), 3).into());
        let text = |k: &str, of: &[&str]| a.get(k).and_then(Value::as_str).filter(|v| of.contains(v));
        let contact = text("contact", &CONTACTS).filter(|c| intent != "leave" || *c == "pad_out");
        if let Some(c) = contact {
            out.insert("contact".into(), c.into());
        }
        if a.get("lbw") == Some(&Value::Bool(false)) && contact != Some("pad_out") {
            out.insert("lbw".into(), false.into());
        }
        if contact.is_some()
            && let Some(f) = text("feet", &FEET)
        {
            out.insert("feet".into(), f.into());
        }
        if let Some(Value::Bool(w)) = a.get("wide") {
            out.insert("wide".into(), (*w).into());
        }
        if let Some(g) = text("guess", &GUESSES) {
            out.insert("guess".into(), g.into());
        }
        if let Some(ang) = py_float(a.get("angle")).filter(|x| x.is_finite()) {
            out.insert(
                "angle".into(),
                py::round(py::modulo_f(ang + 180.0, 360.0) - 180.0, 1).into(),
            );
        }
        Some(Shot(Value::Object(out)))
    }

    pub fn text(&self, k: &str) -> Option<&str> {
        self.0.get(k).and_then(Value::as_str)
    }

    /// Where it went, degrees (0 = straight, + = off side), if the 3D view said.
    pub(crate) fn angle(&self) -> Option<f64> {
        self.0.get("angle").and_then(Value::as_f64)
    }

    pub fn stroke(&self) -> Stroke<'_> {
        let flag = |k: &str| self.0.get(k).and_then(Value::as_bool);
        Stroke {
            intent: self.text("intent").expect("a checked intent"),
            q: self.0["q"].as_f64().unwrap_or(0.0),
            contact: self.text("contact"),
            feet: self.text("feet"),
            lbw: flag("lbw"),
            wide: flag("wide"),
        }
    }
}

/// `_num`: a number from an answer held to its range (None if it is not one).
fn held(v: Option<&Value>, lo: f64, hi: f64, nd: u32) -> Option<f64> {
    let x = py_float(v).filter(|x| x.is_finite())?;
    Some(py::round(py::min2(hi, py::max2(lo, x)), nd))
}

/// `ball_of`: a ball the person bowled, from an answer, checked and clamped: the record as Python keeps it, and what
/// the engine needs of it.
pub fn ball_of(a: Option<&Value>) -> Option<(Value, HandBall)> {
    let a = a?.as_object()?;
    let kind = a.get("kind")?.as_str().filter(|k| BALL_KINDS.contains(k))?;
    let y = held(a.get("y"), -3.0, 25.0, 3)?;
    let line = held(a.get("line"), -2.0, 2.0, 3)?;
    let speed = held(a.get("speed"), 40.0, 170.0, 1)?;
    let yes = |k: &str| a.get(k) == Some(&Value::Bool(true));
    let (nb, spin) = (yes("nb"), yes("spin"));
    // the speed's limits are ints in Python, and a clamped speed is the limit itself
    let shown = match py_float(a.get("speed")) {
        Some(x) if x > 40.0 && x < 170.0 => json!(speed),
        _ => json!(speed as i64),
    };
    let q = held(a.get("q"), -1.0, 1.0, 3).filter(|q| *q != 0.0).unwrap_or(0.0);
    let mut out = json!({"kind": kind, "y": y, "line": line, "speed": shown, "q": q, "nb": nb, "spin": spin});
    if let Some(aim) = a.get("aim").and_then(Value::as_object)
        && let (Some(ay), Some(al)) = (held(aim.get("y"), -3.0, 25.0, 3), held(aim.get("line"), -2.0, 2.0, 3))
    {
        out["aim"] = json!({"y": ay, "line": al});
    }
    Some((
        out,
        HandBall {
            y,
            line,
            speed,
            nb,
            spin,
        },
    ))
}

const PACE: [&str; 4] = ["fast", "fast_medium", "medium_fast", "medium"];

/// `Situation`.
pub struct Situation<'d> {
    pub fmt: Fmt,
    t: &'d Tables,
    depth: Option<&'d Depth>,
    aggression: Option<&'d Aggression>,
    in_super_over: &'d SuperOver,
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
            aggression: data.aggression(fmt),
            in_super_over: data.super_over(),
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

    /// `super_over`: for a ball of a super over. The tables of `multipliers` know full innings, where six balls from the
    /// start is no hurry at all.
    pub fn super_over(&self, legal: i64, runs: i64, target: Option<i64>) -> Mult {
        let t = self.in_super_over;
        let row = match target {
            None => &t.first,
            Some(target) => {
                let need = (target - runs) as f64 / (6 - legal).max(1) as f64;
                &t.chase[py::bisect_left(&t.need_edges, need, 0, t.need_edges.len())]
            }
        };
        let mut m = Mult::default();
        for (k, v) in row {
            let scale = if self.fmt == Fmt::Odi {
                t.odi_scale.get(k).copied()
            } else {
                None
            };
            m.set(MultKey::parse(k).expect("a known metric"), v * scale.unwrap_or(1.0));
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

    /// `with_aggression`: x the aggression dials, 1-9 bars, 5 = as real sides play this situation.
    pub fn with_aggression(&self, mult: &Mult, phase: &str, bat_bars: i64, bowl_bars: i64) -> Mult {
        if bat_bars == NORMAL_BARS && bowl_bars == NORMAL_BARS {
            return *mult;
        }
        let Some(a) = self.aggression else {
            return *mult;
        };
        let r = a.phases.get(phase).expect("a phase of the format");
        let (sl, step) = (&r.slope, r.step);
        let db = step * (bat_bars - NORMAL_BARS) as f64;
        let dw = step * a.bowl_share * (bowl_bars - NORMAL_BARS) as f64;
        // wickets per unit of runs: attack below par, contain above
        let c = sl.wkt
            * if dw > 0.0 {
                1.0 - a.bowl_edge
            } else {
                1.0 + a.contain_edge
            };
        let lr = db + dw;
        let f = [
            (MultKey::Runs, pymath::exp(lr)),
            (MultKey::Wkt, pymath::exp(sl.wkt * db + c * dw)),
            (MultKey::Dot, pymath::exp(sl.dot * lr)),
            (MultKey::Four, pymath::exp(sl.four * lr)),
            (MultKey::Six, pymath::exp(sl.six * lr)),
            // the bowler's plan doesn't run batters out
            (MultKey::RunOut, pymath::exp(sl.run_out * db)),
        ];
        let mut out = *mult;
        for (k, x) in f {
            out.set(k, mult.get(k) * x);
        }
        out
    }

    /// `with_shot`: x how well a played shot was timed and aimed, q in [-1, 1].
    pub fn with_shot(mult: &Mult, q: f64) -> Mult {
        let mut out = *mult;
        if q != 0.0 {
            for (k, b) in [
                (MultKey::Wkt, -0.9),
                (MultKey::Four, 0.6),
                (MultKey::Six, 0.6),
                (MultKey::Runs, 0.3),
                (MultKey::Dot, -0.35),
            ] {
                out.set(k, out.get(k) * pymath::exp(b * q));
            }
        }
        out
    }

    /// `settled`: how settled a batter is, 0-1.
    pub fn settled(&self, balls: i64) -> f64 {
        let t = self.t;
        let j = self.metrics.iter().position(|m| *m == MultKey::Runs).expect("runs");
        let r: Vec<f64> = t.settle.iter().map(|row| row[j]).collect();
        let best = |v: &[f64]| v.iter().copied().fold(f64::NEG_INFINITY, py::max2);
        let x = best(&r[..=py::bisect_left(&t.settle_edges, balls as f64, 0, t.settle_edges.len())]);
        let (lo, hi) = (r[0], best(&r));
        if hi <= lo {
            1.0
        } else {
            py::min2(1.0, py::max2(0.0, (x - lo) / (hi - lo)))
        }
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
