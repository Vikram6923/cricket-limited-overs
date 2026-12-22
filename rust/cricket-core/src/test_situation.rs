//! Situational multipliers for a Test (engine/test_situation.py): settling in, pitch wear, ball age, the state of the
//! innings and of the last innings, batting hand v bowling kind, batting with the tail, and a person's bars.

use crate::data::{Data, Player};
use crate::py;
use crate::pymath;
use crate::situation::{Mult, MultKey, NORMAL_BARS};
use crate::tables::Keyed;
use crate::test_tables::{self as tt, Bars, Rates, Tail};

/// The order of a list of five rates.
const KEYS: [MultKey; 5] = [MultKey::Runs, MultKey::Wkt, MultKey::Dot, MultKey::Four, MultKey::Six];

const PACE_KINDS: [&str; 4] = ["fast", "fast_medium", "medium_fast", "medium"];

fn bucket(edges: &[f64], x: f64) -> usize {
    py::bisect_right(edges, x, 0, edges.len())
}

/// `matchup_kind`: a bowler's name in the matchup table: pace by arm, spin by its kind. Python looks them up by id, so
/// a career's made-up bowler has none.
fn matchup_kind(p: &Player) -> Option<&str> {
    if p.made_up {
        return None;
    }
    let kind = p.bowl_kind.as_deref().filter(|k| !k.is_empty())?;
    if PACE_KINDS.contains(&kind) {
        return Some(if p.bowl_arm.as_deref() == Some("left") {
            "left_pace"
        } else {
            "pace"
        });
    }
    Some(kind)
}

/// `tail_role`: the striker's part in a stand with the tail (senior, shielded, last), by the batters' positions.
pub fn tail_role(t: Option<&Tail>, striker: i64, partner: i64, wkts: i64) -> Option<&'static str> {
    let t = t.filter(|t| wkts >= t.wickets[0])?;
    if striker >= t.tail_from {
        Some(if partner >= t.tail_from { "last" } else { "shielded" })
    } else {
        (partner >= t.tail_from).then_some("senior")
    }
}

/// The state of an innings for the tables (`cell`): innings, wickets bucket, bucket of the lead or of the rate needed.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cell {
    innings: i64,
    w: usize,
    x: usize,
}

/// `TestSituation`.
pub struct TestSituation<'d> {
    pub t: &'d tt::Situation,
    matchups: Option<&'d Keyed<Keyed<crate::data::Metrics>>>,
    pub tail: Option<&'d Tail>,
    bars: Option<&'d Bars>,
}

impl<'d> TestSituation<'d> {
    pub fn new(data: &'d Data) -> TestSituation<'d> {
        TestSituation {
            t: data.test_situation(),
            matchups: data.test_matchups().map(|m| &m.matchup),
            tail: data.test_tail(),
            bars: data.test_bars(),
        }
    }

    /// `cell` for innings 1-3.
    pub fn cell(&self, innings: i64, wkts: i64, lead: i64) -> Cell {
        Cell {
            innings,
            w: bucket(&self.t.wkt_edges, wkts as f64),
            x: bucket(&self.t.lead_edges, lead as f64),
        }
    }

    /// `cell` for the last innings: `need` runs with `left` overs left in the match.
    pub fn last_cell(&self, wkts: i64, need: i64, left: i64) -> Cell {
        Cell {
            innings: 4,
            w: bucket(&self.t.wkt_edges, wkts as f64),
            x: bucket(&self.t.rr_edges, need as f64 / left.max(1) as f64),
        }
    }

    /// `mode`: how real sides bat in this last-innings state.
    pub fn mode(&self, wkts: i64, need: i64, left: i64) -> &'static str {
        let c = self.last_cell(wkts, need, left);
        let runs = self.t.fourth[c.w][c.x][0];
        if runs < 0.9 {
            "save"
        } else if runs > 1.08 {
            "chase"
        } else {
            "steady"
        }
    }

    /// `multipliers`: for one ball. faced: balls the striker has faced; match_overs: overs bowled in the match (wear);
    /// ball_age: overs since the ball was new.
    pub fn multipliers(&self, c: Cell, faced: i64, bowl_type: &str, match_overs: i64, ball_age: i64) -> Mult {
        let t = self.t;
        let settle = &t.settle[bucket(&t.settle_edges, faced as f64)];
        let state = if c.innings >= 4 {
            &t.fourth[c.w][c.x]
        } else {
            &t.state[c.innings.to_string().as_str()][c.w][c.x]
        };
        let worn = |wear: &'d [Rates], age: &'d [Rates]| {
            (
                &wear[bucket(&t.wear_edges, match_overs as f64)],
                &age[bucket(&t.age_edges, ball_age as f64)],
            )
        };
        let by_type = match bowl_type {
            "pace" => Some(worn(&t.wear.pace, &t.age.pace)),
            "spin" => Some(worn(&t.wear.spin, &t.age.spin)),
            _ => None,
        };
        let mut m = Mult::default();
        for (j, k) in KEYS.into_iter().enumerate() {
            let ty = by_type.map_or(1.0, |(w, a)| w[j] * a[j]);
            m.set(k, settle[j] * state[j] * ty);
        }
        m
    }

    /// `with_matchup`: x batting hand v bowling kind (unchanged when either is not known).
    pub fn with_matchup(&self, mult: Mult, hand: Option<&str>, bowler: &Player) -> Mult {
        let (Some(hand), Some(kind)) = (hand.filter(|h| !h.is_empty()), matchup_kind(bowler)) else {
            return mult;
        };
        let Some(mu) = self.matchups.and_then(|m| m.get(hand)).and_then(|m| m.get(kind)) else {
            return mult;
        };
        let mut out = mult;
        for (k, v) in KEYS.into_iter().zip([mu.runs, mu.wkt, mu.dot, mu.four, mu.six]) {
            if mult.has(k) {
                out.set(k, mult.get(k) * v);
            }
        }
        out
    }

    /// `with_tail`: x how real sides bat with the tail. legal: legal balls already bowled in the over.
    pub fn with_tail(&self, mult: Mult, role: Option<&str>, wkts: i64, legal: i64) -> Mult {
        let (Some(role), Some(t)) = (role, self.tail) else {
            return mult;
        };
        let Some(rows) = t.cells.get(role).and_then(|c| c.get(wkts.to_string().as_str())) else {
            return mult;
        };
        let row = &rows[bucket(&t.ball_edges, legal as f64)];
        let mut out = mult;
        for (k, v) in KEYS.into_iter().zip(row) {
            out.set(k, mult.get(k) * v);
        }
        out
    }

    /// `with_bars`: x a person's bars (batting approach, bowling plan; 5 and 5 change nothing).
    pub fn with_bars(&self, mult: Mult, bat_bars: i64, bowl_bars: i64) -> Mult {
        if bat_bars == NORMAL_BARS && bowl_bars == NORMAL_BARS {
            return mult;
        }
        let Some(a) = self.bars else { return mult };
        let db = a.step * (bat_bars - NORMAL_BARS) as f64;
        let dw = a.step * a.bowl_share * (bowl_bars - NORMAL_BARS) as f64;
        let edge = if dw > 0.0 {
            1.0 - a.bowl_edge
        } else {
            1.0 + a.contain_edge
        };
        let c = a.slope.wkt * edge;
        let lr = db + dw;
        let mut out = mult;
        let mut by = |k: MultKey, f: f64| out.set(k, mult.get(k) * f);
        by(MultKey::Runs, pymath::exp(lr));
        by(MultKey::Wkt, pymath::exp(a.slope.wkt * db + c * dw));
        by(MultKey::Dot, pymath::exp(a.slope.dot * lr));
        by(MultKey::Four, pymath::exp(a.slope.four * lr));
        by(MultKey::Six, pymath::exp(a.slope.six * lr));
        out
    }

    /// `settled`: how settled a batter is, 0-1.
    pub fn settled(&self, balls: i64) -> f64 {
        let r: Vec<f64> = self.t.settle.iter().map(|row| row[0]).collect();
        let max = |v: &[f64]| v.iter().copied().reduce(py::max2).expect("a settling table");
        let x = max(&r[..=bucket(&self.t.settle_edges, balls as f64)]);
        let (lo, hi) = (r[0], max(&r));
        if hi <= lo {
            1.0
        } else {
            py::min2(1.0, py::max2(0.0, (x - lo) / (hi - lo)))
        }
    }
}
