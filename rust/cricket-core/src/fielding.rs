//! Catches for a man who plays as one player (engine/fielding.py, which says why there are chances the engine did not
//! count, and what is assumed): the ball comes to him and he has to hold it. The extra chances and what a drop costs
//! are drawn from a stream of their own.

use crate::ballmodel::{Outcome, winning_delivery};
use crate::captain::Pid;
use crate::data::Player;
use crate::r#match::Team;
use crate::py;
use crate::pyrand::PyRandom;
use crate::scorebook::{Scorebook, how_out};
use crate::tables::Keyed;
use serde_json::{Value, json};

/// the share of chances held that neither helps nor harms his side
const HOLD: f64 = 0.8;
/// the share of balls an extra chance can come on
const PLAIN: f64 = 0.75;
/// what the batters run when it goes down, and how likely
const DROP_RUNS: [i64; 3] = [0, 1, 2];
const DROP_WEIGHTS: [f64; 3] = [0.4, 0.5, 0.1];

/// A ball rolled but not yet booked, and the man in the field.
pub(crate) struct Field<'a> {
    pub pool: &'a [Player],
    /// the fielding side
    pub team: &'a Team,
    pub book: &'a Scorebook,
    pub bowler: Pid,
    /// his id
    pub me: &'a str,
    /// the match's key and stream
    pub key: &'a str,
    pub rng: &'a PyRandom,
    /// the kinds of dismissal here, and the wickets a ball of an ordinary man
    pub mix: &'a Keyed<f64>,
    pub wkt: f64,
    pub free_hit: bool,
}

/// Can he be asked for a catch at all: he is in the field, and not bowling?
pub(crate) fn fields(pool: &[Player], team: &Team, bowler: Pid, me: &str) -> bool {
    pool[bowler].id != me && team.players.iter().any(|p| pool[*p].id == me)
}

impl Field<'_> {
    fn keeps(&self) -> bool {
        self.team.keeper.is_some_and(|k| self.pool[k].id == self.me)
    }

    /// `extra_chance`: the probability that a ball the engine gave as not out was a chance to him. wkt: the batter's
    /// and the bowler's wicket index in this phase, multiplied.
    fn extra_chance(&self, wkt: (f64, f64)) -> f64 {
        let of = |k: &str| self.mix.get(k).copied().unwrap_or(0.0);
        let share = if self.keeps() {
            of("caught_keeper")
        } else {
            of("caught_fielder") / (self.team.players.len() as i64 - 2).max(1) as f64
        };
        self.wkt * wkt.0 * wkt.1 * share * (1.0 / HOLD - 1.0) / PLAIN
    }

    /// `field`, up to the question: a chance came to him, with the stream its answer goes on from.
    pub fn chance(&self, o: &Outcome, wkt: (f64, f64)) -> Option<(PyRandom, Value)> {
        let mut rng = PyRandom::from_str_seed(&format!(
            "{}|{}|{}|catch",
            self.key,
            self.book.number,
            self.book.deliveries.len()
        ));
        if o.wicket == "caught_fielder" || o.wicket == "caught_keeper" {
            // the man the booking will draw
            let how = how_out(self.pool, self.team, &mut self.rng.clone(), o.wicket, self.bowler);
            if how.fielder_id.as_deref() != Some(self.me) {
                return None;
            }
        } else if !o.wicket.is_empty()
            || !o.extra.is_empty()
            || !o.faced
            || o.bat_runs > 2
            || self.free_hit
            || rng.random() >= self.extra_chance(wkt)
        {
            return None;
        }
        let st = &self.book.cards[self.book.striker];
        let q = json!({"keeper": self.keeps(),
                       "batter": {"name": self.pool[st.p].name, "runs": st.runs, "balls": st.balls},
                       "bowler": {"name": self.pool[self.bowler].name},
                       "flight": py::round(rng.uniform(1.3, 2.4), 2), "default": null});
        Some((rng, q))
    }
}

/// `field`, from the answer on: the ball's outcome after his hands. needed: the runs the batting side still wants.
#[allow(clippy::too_many_arguments)]
pub(crate) fn hands(
    pool: &[Player],
    team: &Team,
    book: &mut Scorebook,
    bowler: Pid,
    me: &str,
    (mut rng, ans): (PyRandom, Value),
    o: Outcome,
    needed: Option<i64>,
) -> Outcome {
    let Some(held) = ans.get("held").and_then(Value::as_bool) else {
        return o;
    };
    let man = team.players.iter().copied().find(|p| pool[*p].id == me).expect("him");
    let plain = Outcome::new(true, true);
    if held {
        if !o.wicket.is_empty() {
            return o;
        }
        book.caught_by = Some(man);
        let keeps = team.keeper == Some(man);
        return Outcome {
            wicket: if keeps { "caught_keeper" } else { "caught_fielder" },
            ..plain
        };
    }
    let st = &book.cards[book.striker];
    let text = format!(
        "{} drops {} on {} (b {})",
        pool[man].name, pool[st.p].name, st.runs, pool[bowler].name
    );
    book.dropped = Some((text, man));
    if o.wicket.is_empty() {
        return o;
    }
    let n = DROP_RUNS[rng.choices_weighted(&DROP_WEIGHTS, 1).expect("weights")[0]];
    let o = Outcome {
        bat_runs: n,
        ran: n,
        ..plain
    };
    needed.map_or(o, |n| winning_delivery(o, n))
}

/// `tell`: after the ball is booked: a dropped catch goes in the match's events.
pub(crate) fn tell(pool: &[Player], book: &mut Scorebook) {
    if let Some((text, p)) = book.dropped.take() {
        book.event(text, "dropped", &[("player_id", pool[p].id.clone().into())]);
    }
}
