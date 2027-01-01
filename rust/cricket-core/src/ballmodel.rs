//! The per-delivery outcome model (engine/ballmodel.py), with what a person playing by hand can say about a ball: where
//! it met the bat and where the batter's feet were (`given`), and where a ball they bowled went (`bowled`).
//!
//! The draws are Python's, in Python's order: one `random()` for wide / no-ball / legal, one for the outcome
//! (walking the outcomes in the dict's order), then one for the dismissal kind, the run-out's runs and end, or the
//! bye / leg bye and its runs.

use crate::data::{BaselineRates, Metrics, Player};
use crate::py;
use crate::pymath;
use crate::pyrand::PyRandom;
use crate::situation::{Mult, MultKey, Stroke};
use crate::tables::{Basics, Delivery, DeliveryWide, Keyed, NoBall};

/// The dismissal kinds of the dismissal mix (`DISMISSALS`), plus the run out.
pub const DISMISSALS: [&str; 7] = [
    "bowled",
    "lbw",
    "caught_fielder",
    "caught_keeper",
    "caught_bowler",
    "stumped",
    "hit_wicket",
];

/// A dismissal kind as a static string ("" for none).
pub fn kind_static(k: &str) -> &'static str {
    DISMISSALS
        .iter()
        .copied()
        .find(|d| *d == k)
        .unwrap_or_else(|| panic!("unknown dismissal kind {k:?} in basics"))
}

/// One ball (`Outcome`).
#[derive(Clone, Copy, Debug)]
pub struct Outcome {
    /// counts as one of the six balls of the over
    pub legal: bool,
    /// counts as a ball faced by the striker (everything except wides)
    pub faced: bool,
    pub bat_runs: i64,
    /// "" | "w" | "nb" | "b" | "lb"
    pub extra: &'static str,
    /// runs credited as extras (a no-ball's penalty run, wides, byes, leg byes)
    pub extra_runs: i64,
    /// "" | one of DISMISSALS | "run_out"
    pub wicket: &'static str,
    pub non_striker_out: bool,
    /// runs physically run (decides the change of strike)
    pub ran: i64,
    /// on a no-ball only: byes / leg byes run as well (included in extra_runs)
    pub byes: i64,
    /// "b" | "lb" for those
    pub bye_kind: &'static str,
    /// where the draw fell within the share of this score, 0-1: how far the hit went (boundaries.rs)
    pub fraction: f64,
    /// where a ball bowled by hand was hit, degrees
    pub direction: Option<f64>,
}

impl Default for Outcome {
    fn default() -> Outcome {
        Outcome {
            legal: false,
            faced: false,
            bat_runs: 0,
            extra: "",
            extra_runs: 0,
            wicket: "",
            non_striker_out: false,
            ran: 0,
            byes: 0,
            bye_kind: "",
            fraction: 0.5,
            direction: None,
        }
    }
}

/// The same ball in the book: not where it went.
impl PartialEq for Outcome {
    fn eq(&self, o: &Outcome) -> bool {
        let key = |o: &Outcome| {
            (
                (o.legal, o.faced, o.bat_runs, o.extra, o.extra_runs),
                (o.wicket, o.non_striker_out, o.ran, o.byes, o.bye_kind),
            )
        };
        key(self) == key(o)
    }
}

impl Outcome {
    pub(crate) fn new(legal: bool, faced: bool) -> Outcome {
        Outcome {
            legal,
            faced,
            ..Default::default()
        }
    }

    /// The outcome as the trace writes it (scripts/trace_match.py `outcome`).
    pub fn to_value(self) -> serde_json::Value {
        serde_json::json!([
            self.legal,
            self.faced,
            self.bat_runs,
            self.extra,
            self.extra_runs,
            self.wicket,
            self.non_striker_out,
            self.ran,
            self.byes,
            self.bye_kind
        ])
    }
}

/// `winning_delivery`: end play at the winning penalty or completed run, before scoring.
pub fn winning_delivery(o: Outcome, needed: i64) -> Outcome {
    if o.bat_runs + o.extra_runs < needed {
        return o;
    }
    let penalty = i64::from(o.extra == "w" || o.extra == "nb");
    if penalty == needed {
        return Outcome {
            extra: o.extra,
            extra_runs: 1,
            ..Outcome::new(false, o.faced)
        };
    }
    if o.ran == 0 {
        return o; // boundary allowance stands in full
    }
    let runs = needed - penalty;
    if o.bat_runs != 0 {
        return Outcome {
            bat_runs: runs,
            extra: o.extra,
            extra_runs: penalty,
            ran: runs,
            ..Outcome::new(o.legal, o.faced)
        };
    }
    Outcome {
        extra: o.extra,
        extra_runs: needed,
        ran: runs,
        byes: if o.byes != 0 { runs } else { 0 },
        bye_kind: o.bye_kind,
        ..Outcome::new(o.legal, o.faced)
    }
}

/// `_pick`: walk the outcomes in order, the first whose cumulative probability passes one `random()`.
pub fn pick<K: Copy>(rng: &mut PyRandom, dist: impl IntoIterator<Item = (K, f64)>) -> K {
    sample(rng, dist).0
}

/// `_sample`: `pick`, with where the draw fell within the outcome's share.
fn sample<K: Copy>(rng: &mut PyRandom, dist: impl IntoIterator<Item = (K, f64)>) -> (K, f64) {
    let u = rng.random();
    let mut acc = 0.0;
    let mut last = None;
    for (k, p) in dist {
        acc += p;
        last = Some(k);
        if u < acc {
            return (k, 1.0 - (acc - u) / p);
        }
    }
    (last.expect("a distribution with outcomes"), 1.0)
}

// ------------------------------------------------------------------------------------------------ a ball played by hand

/// A missed ball that ball tracking would give out lbw, as a share of the dots (`PAD_OUT`).
const PAD_OUT: f64 = 0.036;
/// Where a played ball met the bat (`CONTACTS`).
pub const CONTACTS: [&str; 4] = ["middle", "edge", "miss", "pad_out"];
/// Where the batter's feet were (`FEET`).
pub const FEET: [&str; 4] = ["in", "out", "leg", "off"];

/// `CONTACT_GIVEN`: P(contact | outcome).
fn contact_given(outcome: &str, contact: &str) -> f64 {
    match (outcome, contact) {
        ("0", "middle") => 0.59,
        ("0", "edge") => 0.11,
        ("0", "miss") => 0.30 - PAD_OUT,
        ("0", "pad_out") => PAD_OUT,
        ("1" | "2", "middle") => 0.86,
        ("1" | "2", "edge") => 0.14,
        ("3" | "4", "middle") => 0.88,
        ("3" | "4", "edge") => 0.12,
        ("6", "middle") => 0.98,
        ("6", "edge") => 0.02,
        ("RO", "middle") => 0.9,
        ("RO", "edge") => 0.1,
        _ => 0.0,
    }
}

/// `CONTACT_KIND`: P(contact | dismissal).
fn contact_kind(kind: &str, contact: &str) -> f64 {
    match (kind, contact) {
        ("bowled", "middle") => 0.05,
        ("bowled", "edge") => 0.35,
        ("bowled", "miss") => 0.6,
        ("lbw", "pad_out") => 1.0,
        ("caught_fielder", "middle") => 0.7,
        ("caught_fielder", "edge") => 0.3,
        ("caught_keeper", "middle") => 0.08,
        ("caught_keeper", "edge") => 0.92,
        ("caught_bowler", "middle") => 0.65,
        ("caught_bowler", "edge") => 0.35,
        ("stumped", "miss") => 1.0,
        ("hit_wicket", "middle") => 1.0,
        _ => 0.0,
    }
}

/// `FEET_KIND`: how the batter's feet change a kind of dismissal.
fn feet_kind(feet: Option<&str>, kind: &str) -> f64 {
    match (feet, kind) {
        (Some("in"), "stumped") => 0.2,
        (Some("out"), "stumped") => 4.0,
        (Some("leg" | "off"), "stumped") => 0.4,
        (Some("leg"), "bowled") => 1.5,
        _ => 1.0,
    }
}

// How well a ball off the middle was timed (a shot's quality q) and whether it was hit along the ground or in the air:
// each outcome's odds, given the middle, are multiplied by e^(TIMED + slope x how far q is from TIMED_MID) and made to
// add up to 1 again (engine/ballmodel.py says why, and why these sizes). In the order of LEGAL_KEYS.

/// The timing's effect on one kind of shot: `TIMED`, `TIMED_UP` and `TIMED_DOWN`.
struct Timing {
    typical: [f64; 8],
    up: [f64; 8],
    down: [f64; 8],
}

//                     W      RO   6     4     0      1     2     3
const GROUND: Timing = Timing {
    typical: [-0.6, 0.0, 0.0, 0.38, -0.15, 0.0, 0.0, 0.0],
    up: [-0.5, 0.0, 0.0, 0.55, -0.9, -0.5, 0.0, 0.0],
    down: [0.4, 0.0, -0.6, -0.6, 0.35, 0.0, 0.0, 0.0],
};
const LOFT: Timing = Timing {
    typical: [-0.18, 0.0, 0.15, 0.05, -0.3, -0.1, 0.0, 0.0],
    up: [-0.7, 0.0, 0.8, 0.2, -1.6, -1.8, -0.5, -0.5],
    down: [0.3, 0.0, -0.7, -0.5, 0.3, 0.1, 0.0, 0.0],
};
const TIMED_MID: f64 = 0.5;
const TIMED_UNIT: f64 = 0.25;
const TIMED_POWER: f64 = 1.5;
const TIMED_MOST: (f64, f64) = (1.3, 2.5);
/// The share of the engine's sixes that stay when the ball was hit along the ground or blocked; the rest are fours.
const AIR_SHARE: f64 = 0.05;
/// A shot's quality counts in steps of 1/20, so every step can be worked out beforehand.
pub const Q_STEPS: i64 = 20;

/// `q_step`: the step of a shot's quality, 0 (q = -1) to 2 x Q_STEPS (q = 1).
pub fn q_step(q: f64) -> i64 {
    let n = Q_STEPS as f64;
    (q * n + n + 0.5).floor() as i64
}

/// `step_q`
pub fn step_q(i: i64) -> f64 {
    (i - Q_STEPS) as f64 / Q_STEPS as f64
}

/// `timed`: the odds of a ball that met the bat, given the shot and its timing.
fn timed(mut probs: [f64; 8], intent: Option<&str>, q: f64, contact: &str) -> [f64; 8] {
    let (six, four) = (probs[2], probs[3]);
    if matches!(intent, Some("ground" | "block")) && six != 0.0 {
        probs[2] = six * AIR_SHARE;
        probs[3] = four + six * (1.0 - AIR_SHARE);
    }
    let timing = match intent {
        Some("ground") if contact == "middle" => GROUND,
        Some("loft") if contact == "middle" => LOFT,
        _ => return probs,
    };
    let x = (step_q(q_step(q)) - TIMED_MID) / TIMED_UNIT;
    let (slope, x) = if x > 0.0 {
        (timing.up, py::min2(pymath::pow(x, TIMED_POWER), TIMED_MOST.0))
    } else {
        (timing.down, py::min2(-x, TIMED_MOST.1))
    };
    let mut out = [0.0; 8];
    for i in 0..8 {
        out[i] = probs[i] * pymath::exp(timing.typical[i] + slope[i] * x);
    }
    let s = py::sum(out);
    if s > 0.0 { out.map(|p| p / s) } else { probs }
}

const REPEAT_TOL: f64 = 2.0;
const REPEAT_N: usize = 12;
const REPEAT_K: f64 = 4.0;
const SETUP_G: f64 = 0.12;
const SETUP_RUN: usize = 2;
const SETUP_MC: usize = 20000;
const BEATEN: [&str; 3] = ["bowled", "lbw", "caught_keeper"];
const GUESS_G: f64 = 0.15;

/// `GUESS_LENS`: the lengths a guess covers.
fn guess_lens(guess: &str) -> Option<&'static [usize]> {
    match guess {
        "yorker" => Some(&[0, 1]),
        "full" => Some(&[2]),
        "good" => Some(&[3]),
        "short" => Some(&[4]),
        _ => None,
    }
}

/// `BALL_OUT`: the tracking table's name for an outcome.
fn ball_out(outcome: &str) -> Option<&'static str> {
    Some(match outcome {
        "0" => "0",
        "1" => "1",
        "2" | "3" => "23",
        "4" => "4",
        "6" => "6",
        _ => return None,
    })
}

/// `BALL_KIND`: the tracking table's name for a dismissal.
fn ball_kind(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "bowled" => "bowled",
        "lbw" => "lbw",
        "caught_fielder" | "caught_keeper" | "caught_bowler" => "caught",
        "stumped" => "stumped",
        _ => return None,
    })
}

/// A ball the person bowled, checked (`situation.ball_of`): what the engine needs of it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HandBall {
    /// where it pitched, metres in front of the batter's stumps
    pub y: f64,
    /// where it passed the stumps, + to the off side
    pub line: f64,
    /// km/h
    pub speed: f64,
    /// he overstepped
    pub nb: bool,
    pub spin: bool,
}

/// One kind of bowling and phase of the tracking table.
struct Cells {
    /// outcome -> the cells' shares
    lik: Keyed<Vec<f64>>,
    /// the cells' shares over all balls
    marg: Vec<f64>,
    /// `setup_z`: the set-up factor's mean over real overs
    setup_z: f64,
}

/// `delivery_table`: the tracking table for bowled balls, each share list made to add up to 1 again.
pub struct BallTable {
    lines: Vec<f64>,
    nl: usize,
    cuts: Keyed<Vec<f64>>,
    reference: Keyed<f64>,
    cells: Keyed<Keyed<Cells>>,
    wide: Keyed<DeliveryWide>,
    wide_edges: Vec<f64>,
}

impl BallTable {
    pub fn new(d: &Delivery) -> BallTable {
        let norm = |v: &Vec<f64>| -> Vec<f64> {
            let s = py::sum(v.iter().copied());
            if s > 0.0 {
                v.iter().map(|x| x / s).collect()
            } else {
                v.clone()
            }
        };
        let nl = d.line_names.len();
        let cells = d
            .cells
            .iter()
            .map(|(kind, phases)| {
                let by_phase = phases
                    .iter()
                    .map(|(ph, outs)| {
                        let marg = norm(&d.marg[kind][ph]);
                        let setup_z = setup_z(&marg, nl);
                        let lik = outs.iter().map(|(o, v)| (o.clone(), norm(v))).collect();
                        (ph.clone(), Cells { lik, marg, setup_z })
                    })
                    .collect();
                (kind.clone(), by_phase)
            })
            .collect();
        BallTable {
            lines: d.lines.clone(),
            nl,
            cuts: d.cuts.clone(),
            reference: d.reference.clone(),
            cells,
            wide: d.wide.clone(),
            wide_edges: d.wide_edges.clone(),
        }
    }

    /// `ball_cell`: the cell (length x line) a bowled ball falls in.
    fn cell(&self, kind: &str, b: &HandBall) -> usize {
        let li = if b.y < 0.25 {
            0
        } else {
            let sp = py::min2(py::max2(b.speed / 3.6, 15.0), 46.0);
            let x = b.y * self.reference[kind] / sp;
            1 + self.cuts[kind].iter().take(3).filter(|c| x >= **c).count()
        };
        li * self.nl + self.lines.iter().filter(|e| b.line >= **e).count()
    }

    /// `bowled_ball`: a bowled ball made ready for `delivery`. seen: the lengths of the batter's last hand-bowled
    /// balls; before: the cells bowled to him earlier in this over; guess: the length he said he expects.
    pub fn ready(
        &self,
        ball: &HandBall,
        bowl_type: Option<&str>,
        phase: &str,
        seen: &[usize],
        before: &[usize],
        guess: Option<&str>,
    ) -> BowledBall<'_> {
        let kind = match bowl_type {
            Some("pace") => "pace",
            Some("spin") => "spin",
            _ if ball.spin => "spin",
            _ => "pace",
        };
        let c = self.cells[kind].get(phase).unwrap_or_else(|| &self.cells[kind]["all"]);
        let cell = self.cell(kind, ball);
        let nl = self.nl;
        let li = cell / nl;
        let share_of = |i: usize| py::sum(c.marg[i * nl..(i + 1) * nl].iter().copied());
        let share = share_of(li);
        let last = &seen[seen.len().saturating_sub(REPEAT_N)..];
        let same = last.iter().filter(|x| **x == li).count() as f64;
        let rate = (same + REPEAT_K * share) / (last.len() as f64 + REPEAT_K);
        let s = if rate > 0.0 {
            py::min2(1.0, REPEAT_TOL * share / rate)
        } else {
            1.0
        };
        let mut g = setup_raw(before, cell, nl) / c.setup_z;
        if let Some(lens) = guess.and_then(guess_lens) {
            let p = py::min2(py::sum(lens.iter().map(|i| share_of(*i))), 0.95);
            g *= if lens.contains(&li) {
                1.0 - GUESS_G
            } else {
                1.0 + GUESS_G * p / (1.0 - p)
            };
        }
        BowledBall {
            cell,
            len: li,
            s: py::round(s, 4),
            g: py::round(g, 4),
            line: ball.line,
            nb: ball.nb,
            lik: &c.lik,
            marg: &c.marg,
            wide: &self.wide[kind],
            wide_edges: &self.wide_edges,
        }
    }
}

/// `setup_raw`: the set-up factor before normalising: before, the cells bowled to this batter earlier in this over
/// (oldest first); cell, this ball's.
fn setup_raw(before: &[usize], cell: usize, nl: usize) -> f64 {
    if before.len() < SETUP_RUN {
        return 1.0;
    }
    let (li, lj) = (cell / nl, cell % nl);
    let run_l = before[before.len() - 1] / nl;
    let (mut r, mut lines) = (0usize, 0usize);
    for c in before.iter().rev() {
        if c / nl != run_l {
            break;
        }
        r += 1;
        lines += c % nl;
    }
    if r < SETUP_RUN {
        return 1.0;
    }
    if li != run_l || (lj as f64 - lines as f64 / r as f64).abs() >= 2.0 {
        1.0 + SETUP_G * (r - 1).min(2) as f64 / 2.0
    } else {
        1.0
    }
}

/// `setup_z`: the set-up factor's mean over real overs, six balls drawn from the data's cells (a fixed seed).
fn setup_z(marg: &[f64], nl: usize) -> f64 {
    let mut rng = PyRandom::from_int(10);
    let (mut tot, mut n) = (0.0, 0.0);
    for _ in 0..SETUP_MC / 5 {
        let over = rng.choices_weighted(marg, 6).expect("cells with weights");
        for i in 1..6 {
            tot += setup_raw(&over[..i], over[i], nl);
            n += 1.0;
        }
    }
    tot / n
}

/// A bowled ball ready to be rolled (`bowled_ball`'s dict).
pub struct BowledBall<'t> {
    pub cell: usize,
    pub len: usize,
    s: f64,
    g: f64,
    line: f64,
    nb: bool,
    lik: &'t Keyed<Vec<f64>>,
    marg: &'t [f64],
    wide: &'t DeliveryWide,
    wide_edges: &'t [f64],
}

impl BowledBall<'_> {
    /// `wide_given`: the chance a ball that passed the stumps where this one did is called wide.
    fn wide_given(&self, pw: f64) -> f64 {
        let (lo, step) = (self.wide_edges[0], self.wide_edges[2]);
        let i = (((self.line - lo) / step) as i64)
            .max(0)
            .min(self.wide.wide.len() as i64 - 1) as usize;
        let (a, b) = (pw * self.wide.wide[i], (1.0 - pw) * self.wide.legal[i]);
        if a + b > 0.0 { a / (a + b) } else { pw }
    }
}

/// What a person playing by hand said about a ball (`delivery`'s optional arguments).
#[derive(Default)]
pub struct Hand<'a> {
    /// the shot played (`SHOT_BARS`) and how well it was timed, with a contact
    pub intent: Option<&'a str>,
    pub q: f64,
    /// where a played ball met the bat (CONTACTS)
    pub contact: Option<&'a str>,
    /// whether the ball faced in 3D was a wide
    pub wide: Option<bool>,
    /// Some(false): ball tracking would not give it out
    pub lbw: Option<bool>,
    /// where the batter's feet were (FEET)
    pub feet: Option<&'a str>,
    /// a ball bowled by hand
    pub ball: Option<BowledBall<'a>>,
}

impl<'a> Hand<'a> {
    /// The shot played and the ball bowled by hand; None if there was neither.
    pub fn of(stroke: Option<&Stroke<'a>>, ball: Option<BowledBall<'a>>) -> Option<Hand<'a>> {
        let Some(s) = stroke else {
            return ball.map(|b| Hand {
                ball: Some(b),
                ..Default::default()
            });
        };
        Some(Hand {
            intent: Some(s.intent),
            q: s.q,
            contact: s.contact,
            wide: s.wide,
            lbw: s.lbw,
            feet: s.feet,
            ball,
        })
    }
}

type Mix<'a> = Vec<(&'a str, f64)>;

/// The outcomes and dismissal kinds each multiplied by its likelihood and made to add up to 1 again.
fn bayes<'a>(probs: [f64; 8], mix: Mix<'a>, lik: [f64; 8], kind_lik: &[f64]) -> ([f64; 8], Mix<'a>) {
    let mut joint = [0.0; 8];
    for i in 0..8 {
        joint[i] = probs[i] * lik[i];
    }
    let pc = py::sum(joint.iter().copied());
    let kinds: Mix = mix.iter().zip(kind_lik).map(|((d, m), l)| (*d, m * l)).collect();
    let sk = py::sum(kinds.iter().map(|k| k.1));
    (
        if pc > 0.0 { joint.map(|v| v / pc) } else { probs },
        if sk > 0.0 {
            kinds.into_iter().map(|(d, v)| (d, v / sk)).collect()
        } else {
            mix
        },
    )
}

/// The mix's total, 1 for an empty one (`sum(mix.values()) or 1.0`).
fn mix_total(mix: &Mix) -> f64 {
    let t = py::sum(mix.iter().map(|m| m.1));
    if t != 0.0 { t } else { 1.0 }
}

/// `bowled`: the ball's outcomes and the dismissal kinds given its cell.
fn bowled<'a>(probs: [f64; 8], mix: Mix<'a>, bb: &BowledBall) -> ([f64; 8], Mix<'a>) {
    let (c, m, s) = (bb.cell, bb.marg[bb.cell], bb.s);
    if m <= 0.0 {
        return (probs, mix); // a cell no real ball fell in: nothing to go on
    }
    let mut kind_lik: Vec<f64> = mix
        .iter()
        .map(|(d, _)| ball_kind(d).map_or(1.0, |k| bb.lik[k][c] / m))
        .collect();
    let tot = mix_total(&mix);
    if bb.g != 1.0 {
        for (l, (d, _)) in kind_lik.iter_mut().zip(&mix) {
            *l *= if BEATEN.contains(d) { bb.g } else { 1.0 };
        }
    }
    let mut lik = [1.0; 8];
    for (i, k) in LEGAL_KEYS.iter().enumerate() {
        let f = if *k == "W" {
            py::sum(mix.iter().zip(&kind_lik).map(|((_, v), l)| v * l)) / tot
        } else if let Some(o) = ball_out(k) {
            bb.lik[o][c] / m
        } else {
            continue;
        };
        let helps = if *k == "W" || *k == "0" { f > 1.0 } else { f < 1.0 };
        lik[i] = if helps { pymath::pow(f, s) } else { f };
        if *k == "0" {
            lik[i] *= bb.g;
        }
    }
    if s < 1.0 {
        for l in &mut kind_lik {
            *l = pymath::pow(*l, s);
        }
    }
    bayes(probs, mix, lik, &kind_lik)
}

/// `given`: the ball's outcomes and the dismissal kinds given where it met the bat, and the batter's feet.
fn given<'a>(probs: [f64; 8], mix: Mix<'a>, contact: &str, feet: Option<&str>) -> ([f64; 8], Mix<'a>) {
    let tot = mix_total(&mix);
    let kind_lik: Vec<f64> = mix
        .iter()
        .map(|(d, _)| contact_kind(d, contact) * feet_kind(feet, d))
        .collect();
    let mut lik = [0.0; 8];
    for (i, k) in LEGAL_KEYS.iter().enumerate() {
        lik[i] = if *k == "W" {
            py::sum(mix.iter().zip(&kind_lik).map(|((_, m), l)| m * l)) / tot
        } else {
            contact_given(k, contact)
        };
    }
    bayes(probs, mix, lik, &kind_lik)
}

/// The outcomes of a legal ball, in Python's dict order.
pub const LEGAL_KEYS: [&str; 8] = ["W", "RO", "6", "4", "0", "1", "2", "3"];

/// Free hit state of a ball (`free_hit` in `legal_probs`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FreeHit {
    No,
    /// the ball after a no-ball
    Yes,
    /// the no-ball itself
    NoBall,
}

/// `BallModel`.
pub struct BallModel<'d> {
    b: &'d Basics,
    wide_runs: Vec<(i64, f64)>,
    ro_ns: f64,
    ro_runs: Vec<(i64, f64)>,
}

/// `left`: the odds of a ball left alone (engine/ballmodel.py): a dot, byes or the stumps. q = -1: the 3D view's ball
/// goes on to hit them; lbw Some(false): it was tracked and misses; otherwise the engine's own chance of bowled or lbw.
fn left<'a>(probs: [f64; 8], mut mix: Mix<'a>, q: f64, lbw: Option<bool>) -> ([f64; 8], Mix<'a>) {
    let tot = mix_total(&mix);
    for (d, m) in &mut mix {
        if *d != "bowled" && *d != "lbw" {
            *m = 0.0;
        }
    }
    let s = py::sum(mix.iter().map(|m| m.1));
    let at = |k: &str| LEGAL_KEYS.iter().position(|x| *x == k).expect("a key");
    let mut w = 0.0;
    if q <= -1.0 {
        w = if probs[at("W")] > 0.0 { 1.0 } else { 0.0 };
        mix = vec![("bowled", 1.0)];
    } else if lbw != Some(false) && s > 0.0 {
        w = probs[at("W")] * s / tot;
        for (_, m) in &mut mix {
            *m /= s;
        }
    }
    let mut out = [0.0; 8];
    out[at("W")] = w;
    out[at("0")] = 1.0 - w;
    (out, mix)
}

fn int_keyed(m: &crate::tables::Keyed<f64>) -> Vec<(i64, f64)> {
    m.iter().map(|(k, v)| (k.parse().expect("an int key"), *v)).collect()
}

impl<'d> BallModel<'d> {
    pub fn new(basics: &'d Basics) -> BallModel<'d> {
        BallModel {
            b: basics,
            wide_runs: int_keyed(&basics.wide_runs),
            ro_ns: basics.run_out.non_striker_share,
            ro_runs: int_keyed(&basics.run_out.runs_completed),
        }
    }

    /// `legal_probs`: probabilities of a legal ball's outcomes W, RO, 6, 4, 0, 1, 2, 3.
    #[allow(clippy::too_many_arguments)]
    pub fn legal_probs(
        &self,
        base: &BaselineRates,
        bat: &Metrics,
        bowl: &Metrics,
        other_out: f64,
        sit: &Mult,
        free_hit: FreeHit,
        phase: &str,
    ) -> [f64; 8] {
        let g = |k: MultKey| sit.get(k);
        let mut rw = base.wkt * bat.wkt * bowl.wkt * g(MultKey::Wkt);
        let rro = base.other_out * other_out * g(MultKey::RunOut);
        let mut r4 = base.four * bat.four * bowl.four * g(MultKey::Four);
        let mut r6 = base.six * bat.six * bowl.six * g(MultKey::Six);
        let mut rdot = base.dot * bat.dot * bowl.dot * g(MultKey::Dot);
        let mut rruns = base.runs * bat.runs * bowl.runs * g(MultKey::Runs);
        if free_hit != FreeHit::No {
            // (runs, four, six, dot) of a no-ball / a free hit, or Python's defaults when the table has no phase
            let (fr, f4, f6, fd) = if free_hit == FreeHit::NoBall {
                self.b
                    .no_ball
                    .get(phase)
                    .map_or((1.0, 1.0, 1.0, 1.0), |n| (n.runs, n.four, n.six, n.dot))
            } else {
                self.b
                    .free_hit
                    .get(phase)
                    .map_or((1.5, 1.4, 2.5, 0.7), |n| (n.runs, n.four, n.six, n.dot))
            };
            rw = 0.0;
            r4 *= f4;
            r6 *= f6;
            rdot *= fd;
            rruns *= fr;
        }
        let p_w = py::min2(rw, 0.45);
        let p_ro = py::min2(rro, 0.05);
        let mut p4 = py::min2(r4, 0.45);
        let mut p6 = py::min2(r6, 0.35);
        if p4 + p6 > 0.7 {
            let s = 0.7 / (p4 + p6);
            p4 *= s;
            p6 *= s;
        }
        let mut p_dot = py::max2(rdot - p_w - p_ro, 0.01);
        let rest = 1.0 - p_w - p_ro - p4 - p6;
        p_dot = py::min2(p_dot, rest - 0.01);
        let mut p123 = rest - p_dot;
        let need = rruns - 4.0 * p4 - 6.0 * p6;
        let mut mu = if p123 > 0.0 { need / p123 } else { 1.0 };
        if !(1.0..=2.0).contains(&mu) {
            // can't honour both the dot rate and the runs rate: honour runs, move the difference into dots
            mu = py::min2(py::max2(mu, 1.0), 2.0);
            p123 = py::min2(py::max2(need / mu, 0.01), rest - 0.01);
            p_dot = rest - p123;
        }
        let split = &self.b.run_split[phase];
        let s3 = split.get("3").copied().unwrap_or(0.01);
        let p2_share = py::min2(py::max2(mu - 1.0 - 2.0 * s3, 0.0), 1.0 - s3);
        let p1_share = 1.0 - p2_share - s3;
        [p_w, p_ro, p6, p4, p_dot, p123 * p1_share, p123 * p2_share, p123 * s3]
    }

    /// `p_wide`: the chance this ball is a wide, as `delivery` draws it (sent to the 3D view with each ball).
    pub fn p_wide(&self, base: &BaselineRates, bowler: &Player) -> f64 {
        let w = base.wide * bowler.wide;
        w / (1.0 + w + base.noball * bowler.noball)
    }

    /// `delivery`: one ball. hand: what a person playing by hand said about it (the same random numbers are drawn).
    #[allow(clippy::too_many_arguments)]
    pub fn delivery(
        &self,
        rng: &mut PyRandom,
        base: &BaselineRates,
        striker: &Player,
        bowler: &Player,
        phase: &str,
        bowl_type: &str,
        sit: &Mult,
        free_hit: bool,
        hand: Option<&Hand>,
    ) -> Outcome {
        let mut w = base.wide * bowler.wide * sit.get(MultKey::Wide);
        let nb = base.noball * bowler.noball;
        let mut tot = 1.0 + w + nb;
        let u = rng.random();
        let mut wide = hand.and_then(|h| h.wide);
        let ball = hand.and_then(|h| h.ball.as_ref());
        let no_ball = ball.map(|b| b.nb);
        if let Some(b) = ball {
            // bowled by hand: the wide by where it went, the no-ball by his foot (which takes precedence)
            wide = Some(!b.nb && u < b.wide_given(w / (1.0 + w)));
        }
        if wide == Some(false) && no_ball.is_none() {
            // decided in 3D: not a wide; a no-ball keeps its own rate
            w = 0.0;
            tot = 1.0 + nb;
        }
        if wide.unwrap_or(u < w / tot) {
            let runs = pick(rng, self.wide_runs.iter().copied());
            return Outcome {
                extra: "w",
                extra_runs: runs,
                ran: py::modulo((runs - 1).max(0), 4),
                ..Outcome::new(false, false)
            };
        }
        let i = striker.fmt.phase_index(phase).expect("a phase of the format");
        let (bat, bwl) = (&striker.bat[i], &bowler.bowl[i]);
        if no_ball.unwrap_or(u < (w + nb) / tot) {
            // no-ball: the batter plays it, can't be out except run out; one extra run; next ball is a free hit.
            // Byes and leg byes run off it count as well as the penalty run.
            let probs = self.legal_probs(base, bat, bwl, striker.other_out, sit, FreeHit::NoBall, phase);
            let mut o = self.legal(rng, probs, phase, bowl_type, self.b.no_ball.get(phase), hand);
            o.legal = false;
            if !o.extra.is_empty() {
                o.byes = o.extra_runs;
                o.bye_kind = o.extra;
            }
            o.extra = "nb";
            o.extra_runs = 1 + o.byes;
            return o;
        }
        let fh = if free_hit { FreeHit::Yes } else { FreeHit::No };
        let probs = self.legal_probs(base, bat, bwl, striker.other_out, sit, fh, phase);
        self.legal(rng, probs, phase, bowl_type, None, hand)
    }

    /// `mix`: the dismissal kinds' shares for the phase and type of bowler.
    pub fn mix(&self, phase: &str, bowl_type: &str) -> &'d crate::tables::Keyed<f64> {
        let d = &self.b.dismissal[phase];
        d.get(bowl_type)
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| &d["unknown"])
    }

    /// `_legal`.
    fn legal(
        &self,
        rng: &mut PyRandom,
        mut probs: [f64; 8],
        phase: &str,
        bowl_type: &str,
        nb: Option<&NoBall>,
        hand: Option<&Hand>,
    ) -> Outcome {
        let table = self.mix(phase, bowl_type);
        let contact = hand.and_then(|h| h.contact);
        let mut own: Option<Mix> = None;
        if let Some(h) = hand {
            let mut mix: Mix = table.iter().map(|(d, m)| (d.as_str(), *m)).collect();
            if h.lbw == Some(false) {
                for (_, m) in mix.iter_mut().filter(|x| x.0 == "lbw") {
                    *m = 0.0;
                }
            }
            if let Some(b) = &h.ball {
                // where it was bowled first, then (two people) where it met the bat
                (probs, mix) = bowled(probs, mix, b);
            }
            if let Some(c) = contact {
                (probs, mix) = given(probs, mix, c, h.feet);
                probs = timed(probs, h.intent, h.q, c);
            } else if h.intent == Some("leave") {
                (probs, mix) = left(probs, mix, h.q, h.lbw);
            }
            own = Some(mix);
        }
        let (k, fraction) = sample(rng, (0..8).map(|i| (i, probs[i])));
        match LEGAL_KEYS[k] {
            "W" => {
                let d = match own {
                    Some(mix) => pick(rng, mix),
                    None => pick(rng, table.iter().map(|(d, m)| (d.as_str(), *m))),
                };
                Outcome {
                    wicket: kind_static(d),
                    ..Outcome::new(true, true)
                }
            }
            "RO" => {
                let runs = pick(rng, self.ro_runs.iter().copied());
                Outcome {
                    bat_runs: runs,
                    wicket: "run_out",
                    non_striker_out: rng.random() < self.ro_ns,
                    ran: runs,
                    ..Outcome::new(true, true)
                }
            }
            "0" => {
                let bys = &self.b.byes[phase];
                let (mut p_lb, mut p_b) = match nb {
                    Some(n) => (n.p_legbye, n.p_bye),
                    None => (bys.p_legbye, bys.p_bye),
                };
                let miss_share = contact_given("0", "miss") + contact_given("0", "pad_out");
                if hand.and_then(|h| h.intent) == Some("leave") {
                    // no shot offered: no leg byes (Law 23.2); one that hits the pad is no bye
                    (p_lb, p_b) = (0.0, if contact.is_some() { 0.0 } else { p_b / miss_share });
                } else if let Some(c) = contact {
                    // byes and leg byes go past the bat: all of them on a missed ball (one that hit the pad is a leg
                    // bye, never a bye)
                    (p_lb, p_b) = match c {
                        "miss" => (p_lb / miss_share, p_b / miss_share),
                        "pad_out" => (p_lb / miss_share, 0.0),
                        _ => (0.0, 0.0),
                    };
                }
                let v = rng.random();
                let runs_of = |rng: &mut PyRandom, m: &crate::tables::Keyed<f64>| -> i64 {
                    let k = pick(rng, m.iter().map(|(k, p)| (k.as_str(), *p)));
                    k.parse().expect("an int key")
                };
                if v < p_lb {
                    let runs = runs_of(rng, &bys.legbye_runs);
                    return Outcome {
                        extra: "lb",
                        extra_runs: runs,
                        ran: if runs != 4 { runs } else { 0 },
                        ..Outcome::new(true, true)
                    };
                }
                if v < p_lb + p_b {
                    let runs = runs_of(rng, &bys.bye_runs);
                    return Outcome {
                        extra: "b",
                        extra_runs: runs,
                        ran: if runs != 4 { runs } else { 0 },
                        ..Outcome::new(true, true)
                    };
                }
                Outcome::new(true, true)
            }
            r => {
                let r: i64 = r.parse().expect("runs");
                Outcome {
                    bat_runs: r,
                    ran: if r < 4 { r } else { 0 },
                    fraction,
                    ..Outcome::new(true, true)
                }
            }
        }
    }
}
