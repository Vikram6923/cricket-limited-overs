//! The scorecard of one innings (engine/scorebook.py): batting cards, bowling figures, how a batter was out. The
//! bookkeeping of a delivery (`apply`, `wicket`, `bring_in`) lives with the innings in match.rs, which owns the
//! match's random stream and players.

use crate::captain::Pid;
use crate::data::Player;

/// `BatInns`: one batter's innings.
#[derive(Clone, Debug, PartialEq)]
pub struct BatInns {
    pub p: Pid,
    pub pos: i64,
    pub runs: i64,
    pub balls: i64,
    pub fours: i64,
    pub sixes: i64,
    pub dots: i64,
    pub out: bool,
    pub how: Option<How>,
    pub batted: bool,
}

impl BatInns {
    pub fn new(p: Pid, pos: i64) -> BatInns {
        BatInns {
            p,
            pos,
            runs: 0,
            balls: 0,
            fours: 0,
            sixes: 0,
            dots: 0,
            out: false,
            how: None,
            batted: false,
        }
    }
}

/// How a batter was out (`how`).
#[derive(Clone, Debug, PartialEq)]
pub struct How {
    pub kind: &'static str,
    pub bowler: Option<String>,
    pub bowler_id: Option<String>,
    pub fielder: Option<String>,
    pub fielder_id: Option<String>,
    pub text: String,
}

/// `BowlFig`: a bowler's figures.
#[derive(Clone, Debug, PartialEq)]
pub struct BowlFig {
    pub p: Pid,
    /// what his ratings predicted for the balls he bowled (reactive changes)
    pub exp_runs: f64,
    pub exp_wkts: f64,
    pub balls: i64,
    pub runs: i64,
    pub wkts: i64,
    pub maidens: i64,
    pub wides: i64,
    pub noballs: i64,
    pub dots: i64,
    pub fours: i64,
    pub sixes: i64,
}

impl BowlFig {
    pub fn new(p: Pid) -> BowlFig {
        BowlFig {
            p,
            exp_runs: 0.0,
            exp_wkts: 0.0,
            balls: 0,
            runs: 0,
            wkts: 0,
            maidens: 0,
            wides: 0,
            noballs: 0,
            dots: 0,
            fours: 0,
            sixes: 0,
        }
    }
}

/// `dismissal_text`.
pub fn dismissal_text(kind: &str, bowler: &Player, fielder: Option<&Player>) -> String {
    let f = || fielder.map_or("", |f| f.name.as_str());
    match kind {
        "bowled" => format!("b {}", bowler.name),
        "lbw" => format!("lbw b {}", bowler.name),
        "caught_bowler" => format!("c & b {}", bowler.name),
        "caught_keeper" => format!("c †{} b {}", f(), bowler.name),
        "caught_fielder" => format!("c {} b {}", f(), bowler.name),
        "stumped" => format!("st †{} b {}", f(), bowler.name),
        "hit_wicket" => format!("hit wicket b {}", bowler.name),
        "run_out" => match fielder {
            Some(f) => format!("run out ({})", f.name),
            None => "run out".to_string(),
        },
        k => k.to_string(),
    }
}

/// A partnership (`pship`): its batters are cards of the innings.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Partnership {
    pub runs: i64,
    pub balls: i64,
    pub a: usize,
    pub b: usize,
    pub a_runs: i64,
    pub b_runs: i64,
}
