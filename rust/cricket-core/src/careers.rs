//! A career of any kind, as the pages keep them (server/core.py's `load_career`): a league's, a state's with or without
//! the IPL alongside, or the Test nations'.

use crate::auction::Auction;
use crate::career::{Career, Start, Stats};
use crate::data::{Data, Fmt};
use crate::state_career::{IplSeason, StateCareer};
use crate::test_career::{TestCareer, TestStart};
use serde_json::Value;

pub enum AnyCareer {
    League(Box<Career>),
    State(Box<StateCareer>),
    Test(Box<TestCareer>),
}

/// Calls the same method on whichever it is.
macro_rules! each {
    ($self:ident, $c:ident => $e:expr) => {
        match $self {
            AnyCareer::League($c) => $e,
            AnyCareer::State($c) => $e,
            AnyCareer::Test($c) => $e,
        }
    };
}

impl AnyCareer {
    /// A league's career ("sma": a state career, with the IPL alongside if `ipl`).
    pub fn start(data: &Data, a: &Start, ipl: bool) -> Result<AnyCareer, String> {
        if a.league == crate::state_career::COMP {
            return Ok(AnyCareer::State(Box::new(StateCareer::new(data, a, ipl, true)?)));
        }
        Ok(AnyCareer::League(Box::new(Career::new(data, a)?)))
    }

    pub fn start_test(data: &Data, a: &TestStart) -> Result<AnyCareer, String> {
        Ok(AnyCareer::Test(Box::new(TestCareer::new(data, a)?)))
    }

    pub fn from_json(v: &Value) -> Result<AnyCareer, String> {
        Ok(match v["kind"].as_str() {
            Some("state") => AnyCareer::State(Box::new(StateCareer::from_json(v)?)),
            Some("test") => AnyCareer::Test(Box::new(TestCareer::from_json(v)?)),
            _ => AnyCareer::League(Box::new(Career::from_json(v)?)),
        })
    }

    pub fn to_json(&self) -> Value {
        each!(self, c => c.to_json())
    }

    pub fn state(&self, data: &Data) -> Value {
        each!(self, c => c.state(data))
    }

    /// The players' numbers in the seasons before this one.
    pub fn stats(&self) -> &Stats {
        match self {
            AnyCareer::League(c) => &c.club.stats,
            AnyCareer::State(c) => &c.club.stats,
            AnyCareer::Test(c) => &c.stats,
        }
    }

    /// The arguments of the season's `play_tournament`, its teams included.
    pub fn play_args(&self, data: &Data) -> Value {
        match self {
            AnyCareer::League(c) => c.club.play_args(data, &c.players),
            AnyCareer::State(c) => c.play_args(data),
            AnyCareer::Test(c) => c.play_args(data),
        }
    }

    pub fn match_total(&self) -> i64 {
        match self {
            AnyCareer::League(c) => c.club.match_total(),
            AnyCareer::State(c) => c.match_total(),
            AnyCareer::Test(c) => c.match_total(),
        }
    }

    /// Matches of the league played alongside.
    pub fn background_matches(&self, data: &Data) -> i64 {
        if let AnyCareer::State(c) = self {
            c.background_matches(data)
        } else {
            0
        }
    }

    /// A played season into the history and the statistics.
    pub fn record(&mut self, data: &Data, res: &Value, run: Option<&str>) -> Value {
        match self {
            AnyCareer::League(c) => c.club.record(data, &mut c.players, res, run),
            AnyCareer::State(c) => c.record(data, res, run),
            AnyCareer::Test(c) => c.record(res, run),
        }
    }

    /// The IPL season to play alongside before a year passes, if there is one.
    pub fn ipl_season(&mut self, data: &Data) -> Result<Option<IplSeason>, String> {
        if let AnyCareer::State(c) = self {
            c.ipl_season(data)
        } else {
            Ok(None)
        }
    }

    pub fn ipl_played(&mut self, data: &Data, x: IplSeason, res: &Value, run: Option<&str>) {
        if let AnyCareer::State(c) = self {
            c.ipl_played(data, x, res, run);
        }
    }

    pub fn advance(&mut self, data: &Data) {
        match self {
            AnyCareer::League(c) => c.club.advance(data, &mut c.players),
            AnyCareer::State(c) => c.advance(data),
            AnyCareer::Test(c) => c.advance(data),
        }
    }

    pub fn auction(&self, data: &Data) -> Result<Auction, String> {
        match self {
            AnyCareer::League(c) => c.club.auction(data, &c.players),
            _ => Err("No auction is due.".into()),
        }
    }

    pub fn apply_auction(&mut self, data: &Data, a: &Auction) {
        if let AnyCareer::League(c) = self {
            c.club.apply_auction(data, &mut c.players, a);
        }
    }

    pub fn auto_auction(&mut self, data: &Data) -> Result<(), String> {
        match self {
            AnyCareer::League(c) => c.club.auto_auction(data, &mut c.players),
            _ => Err("No auction is due.".into()),
        }
    }

    pub fn fmt(&self) -> Fmt {
        if let AnyCareer::Test(_) = self {
            Fmt::Test
        } else {
            crate::career::FMT
        }
    }

    /// The season that is on, or next.
    pub fn season_label(&self) -> String {
        match self {
            AnyCareer::League(c) => c.club.season_label.clone(),
            AnyCareer::State(c) => c.club.season_label.clone(),
            AnyCareer::Test(c) => c.season_label(),
        }
    }

    /// The season of the IPL played alongside.
    pub fn ipl_label(&self, data: &Data) -> Option<String> {
        if let AnyCareer::State(c) = self {
            c.ipl_label(data)
        } else {
            None
        }
    }

    pub fn phase(&self) -> &str {
        match self {
            AnyCareer::League(c) => &c.club.phase,
            AnyCareer::State(c) => &c.club.phase,
            AnyCareer::Test(c) => &c.phase,
        }
    }

    pub fn user(&self) -> Option<&str> {
        match self {
            AnyCareer::League(c) => c.club.user.as_deref(),
            AnyCareer::State(c) => c.club.user.as_deref(),
            AnyCareer::Test(c) => c.user.as_deref(),
        }
    }

    pub fn name(&self) -> &str {
        match self {
            AnyCareer::League(c) => &c.club.name,
            AnyCareer::State(c) => &c.club.name,
            AnyCareer::Test(c) => &c.name,
        }
    }

    pub fn rename(&mut self, name: String) {
        match self {
            AnyCareer::League(c) => c.club.name = name,
            AnyCareer::State(c) => c.club.name = name,
            AnyCareer::Test(c) => c.name = name,
        }
    }
}
