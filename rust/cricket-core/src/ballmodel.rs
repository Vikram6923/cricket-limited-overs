//! The per-delivery outcome model (engine/ballmodel.py), as the computer plays it: no shot, contact or hand-bowled
//! ball yet (those come with the captaincy port, phase 6).
//!
//! The draws are Python's, in Python's order: one `random()` for wide / no-ball / legal, one for the outcome
//! (walking the outcomes in the dict's order), then one for the dismissal kind, the run-out's runs and end, or the
//! bye / leg bye and its runs.

use crate::data::{BaselineRates, Metrics, Player};
use crate::py;
use crate::pyrand::PyRandom;
use crate::situation::{Mult, MultKey};
use crate::tables::{Basics, NoBall};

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
#[derive(Clone, Copy, Debug, Default, PartialEq)]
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
}

impl Outcome {
    fn new(legal: bool, faced: bool) -> Outcome {
        Outcome {
            legal,
            faced,
            ..Default::default()
        }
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
    let u = rng.random();
    let mut acc = 0.0;
    let mut last = None;
    for (k, p) in dist {
        acc += p;
        last = Some(k);
        if u < acc {
            return k;
        }
    }
    last.expect("a distribution with outcomes")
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

    /// `delivery` with no person involved: one ball.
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
    ) -> Outcome {
        let w = base.wide * bowler.wide * sit.get(MultKey::Wide);
        let nb = base.noball * bowler.noball;
        let tot = 1.0 + w + nb;
        let u = rng.random();
        if u < w / tot {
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
        if u < (w + nb) / tot {
            // no-ball: the batter plays it, can't be out except run out; one extra run; next ball is a free hit.
            // Byes and leg byes run off it count as well as the penalty run.
            let probs = self.legal_probs(base, bat, bwl, striker.other_out, sit, FreeHit::NoBall, phase);
            let mut o = self.legal(rng, &probs, phase, bowl_type, self.b.no_ball.get(phase));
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
        self.legal(rng, &probs, phase, bowl_type, None)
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
        probs: &[f64; 8],
        phase: &str,
        bowl_type: &str,
        nb: Option<&NoBall>,
    ) -> Outcome {
        let mix = self.mix(phase, bowl_type);
        let k = pick(rng, (0..8).map(|i| (i, probs[i])));
        match LEGAL_KEYS[k] {
            "W" => {
                let d = pick(rng, mix.iter().map(|(d, m)| (d.as_str(), *m)));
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
                let (p_lb, p_b) = match nb {
                    Some(n) => (n.p_legbye, n.p_bye),
                    None => (bys.p_legbye, bys.p_bye),
                };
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
                    ..Outcome::new(true, true)
                }
            }
        }
    }
}
