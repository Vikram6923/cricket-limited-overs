//! Umpire reviews in the 3D view, for one person against the computer (engine/drs.py, which says what is assumed): between
//! the roll of a ball and its booking. The umpire's mistakes are drawn from a stream of their own, so a review never rolls
//! a ball again.

use crate::ballmodel::HandBall;
use crate::ballmodel::Outcome;
use crate::data::Fmt;
use crate::pyrand::PyRandom;
use crate::scorebook::Scorebook;
use crate::situation::Shot;
use serde_json::{Value, json};

/// `remaining`: the reviews a side has left in this innings.
pub(crate) fn remaining(book: &Scorebook, fmt: Fmt, team: usize) -> i64 {
    book.reviews[team].unwrap_or(if fmt == Fmt::Test { 3 } else { 2 })
}

/// `enable`: the shot or ball of this answer may be reviewed. Said in its record, as in Python: `appeal` takes it out.
pub(crate) fn enable(action: Option<&mut Value>, answer: &Value) {
    let Some(action) = action.filter(|_| answer.get("drs") == Some(&Value::Bool(true))) else {
        return;
    };
    action["_reviewable"] = true.into();
    if let Some(pad) = answer
        .get("pad")
        .and_then(Value::as_str)
        .filter(|p| ["marginal", "missing"].contains(p))
    {
        action["_pad"] = pad.into();
    }
}

/// A ball rolled but not yet booked, and what the match knows of it.
pub(crate) struct Roll<'a> {
    pub book: &'a Scorebook,
    pub fmt: Fmt,
    /// the match's key
    pub key: &'a str,
    /// the balls of the innings logged so far
    pub logged: usize,
    /// the sides people play for
    pub sides: [bool; 2],
    pub free_hit: bool,
    pub super_over: bool,
}

/// An appeal the person may take to the third umpire.
pub(crate) struct Appeal {
    pub team: usize,
    kind: &'static str,
    batting: bool,
    pad: Option<String>,
    left: i64,
    /// a faint sound as the ball passes the bat (of an edge, or of the pad), drawn from a stream of its own
    tick: Option<bool>,
}

impl Roll<'_> {
    /// `resolve`, up to the question: is there an appeal on this ball that he may review?
    pub fn appeal(
        &self,
        shot: Option<&mut Shot>,
        bowled: Option<&mut (Value, HandBall)>,
        o: &Outcome,
    ) -> Option<Appeal> {
        let batting = shot.is_some();
        let line = bowled.as_ref().map_or(0.0, |b| b.1.line.abs());
        let no_ball = !batting && bowled.as_ref().is_some_and(|b| b.1.nb);
        let action = shot.map(|s| &mut s.0).or(bowled.map(|b| &mut b.0))?;
        let fields = action.as_object_mut()?;
        fields.shift_remove("_reviewable")?;
        let pad = fields.shift_remove("_pad").and_then(|p| p.as_str().map(str::to_string));
        let team = if batting { self.book.bat } else { self.book.bowl };
        if self.sides[1 - team]
            || !self.sides[team]
            || self.super_over
            || self.free_hit
            || !o.legal
            || !o.extra.is_empty()
            || o.bat_runs != 0
            || !["", "lbw", "caught_keeper"].contains(&o.wicket)
            || no_ball
        {
            return None;
        }
        let left = remaining(self.book, self.fmt, team);
        if left == 0 {
            return None;
        }
        // never an appeal on just any dot ball (a drive, say)
        let seed = format!("{}|{}|{}|drs", self.key, self.book.number, self.logged);
        let chance = PyRandom::from_str_seed(&seed).random();
        let kind = if !o.wicket.is_empty() {
            if !batting && chance >= 0.14 {
                return None;
            }
            o.wicket
        } else if batting {
            if pad.as_deref() == Some("missing") && chance < 0.08 {
                "lbw"
            } else if pad.is_none() && fields.get("contact").is_some_and(|c| c == "miss") && chance < 0.025 {
                "caught_keeper"
            } else {
                return None;
            }
        } else if chance >= 0.065 || line > 0.55 {
            return None;
        } else if line < 0.16 {
            "lbw"
        } else {
            "caught_keeper"
        };
        let tick = (kind == "caught_keeper").then(|| {
            let seed = format!("{}|{}|{}|sound", self.key, self.book.number, self.logged);
            PyRandom::from_str_seed(&seed).random() < if o.wicket.is_empty() { 0.18 } else { 0.82 }
        });
        Some(Appeal {
            tick,
            team,
            kind,
            batting,
            pad,
            left,
        })
    }
}

impl Appeal {
    /// The question to him: `state` is the live score.
    pub fn question(&self, r: &Roll, team: &str, batter: &str, state: Value) -> Value {
        let mut q = json!({"kind": "drs", "team": team, "match_key": r.key, "innings": r.book.number,
               "delivery_n": r.logged, "state": state, "side": if self.batting { "bat" } else { "bowl" },
               "appeal": self.kind, "given": self.batting, "remaining": self.left, "batter": batter});
        if let Some(tick) = self.tick {
            q["tick"] = tick.into();
        }
        q
    }

    /// `resolve`, from the answer on: the ball as it stands after the review, if he asked for one. No yes or no (the rest
    /// was skipped, or left to the computer): the ball as it was rolled.
    pub fn ruling(
        self,
        ans: &Value,
        book: &mut Scorebook,
        shot: Option<&mut Shot>,
        bowled: Option<&mut (Value, HandBall)>,
        o: Outcome,
    ) -> Outcome {
        let Some(review) = ans.get("review").and_then(Value::as_bool) else {
            return o;
        };
        // what he challenges is always the decision against him
        let given = self.batting;
        let (mut out, mut pad) = (!o.wicket.is_empty(), self.pad.as_deref());
        if !self.batting && self.kind == "lbw" && review {
            // where the computer's batter was hit is known only once the ball is bowled
            pad = ans.get("pad").and_then(Value::as_str);
            if let Some(p @ ("missing" | "hitting" | "no_pad")) = pad {
                out = p == "hitting";
            }
        }
        let marginal = self.kind == "lbw" && pad == Some("marginal");
        let last = if review && !marginal { out } else { given };
        let mut left = self.left;
        if review && last == given && !marginal {
            left -= 1;
            book.reviews[self.team] = Some(left);
        }
        if let Some(action) = shot.map(|s| &mut s.0).or(bowled.map(|b| &mut b.0)) {
            action["drs"] = json!({"appeal": self.kind, "given": given, "reviewed": review, "out": last,
                                   "umpires_call": review && marginal, "remaining": left});
        }
        if last != o.wicket.is_empty() {
            return o;
        }
        Outcome {
            wicket: if last { self.kind } else { "" },
            ..Outcome::new(true, true)
        }
    }
}
