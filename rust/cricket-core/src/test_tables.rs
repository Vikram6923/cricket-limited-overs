//! The fitted tables Tests read (data/engine/test_*.json, wdl_test.json, aggression_test.json, selection_test.json), as
//! typed structs, by the rules of tables.rs: unknown fields are refused, dicts keyed by data keep the file's order, and
//! a table Python treats as optional is an `Option`.
//!
//! The lists of five are the metrics runs, wkt, dot, four, six in that order (`Data::test_situation` checks it).

use crate::data::{Data, DataError, Metrics};
use crate::tables::Keyed;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::sync::OnceLock;

/// The order of a list of five rates.
const METRICS: [&str; 5] = ["runs", "wkt", "dot", "four", "six"];

pub type Rates = [f64; 5];

// ------------------------------------------------------------------------------------------------ captains

/// data/engine/test_captain.json: declarations, the follow-on, spells and bowling changes (engine/test_captain.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Captain {
    pub format: String,
    pub matches: i64,
    pub toss: Toss,
    /// innings -> when a captain declares
    pub declare: Keyed<Declare>,
    pub follow_on: FollowOn,
    pub spell: Spell,
    pub choice: Choice,
    /// fit diagnostics
    pub fatigue_probe: Value,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Toss {
    pub p_bat: f64,
    pub n: i64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Declare {
    pub features: Vec<String>,
    pub coef: Vec<f64>,
    pub floor: i64,
    pub floor_on: String,
    pub over_ends: i64,
    pub declared: i64,
    pub median_at_declaration: f64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FollowOn {
    pub features: Vec<String>,
    pub coef: Vec<f64>,
    pub lead: i64,
    pub chances: i64,
    pub enforced: i64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Spell {
    pub len_edges: Vec<f64>,
    pub groups: ByGroup<SpellGroup>,
}

/// A value for each kind of bowler.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ByGroup<T> {
    pub pace: T,
    pub spin: T,
    pub part: T,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SpellGroup {
    #[serde(rename = "continue")]
    pub go_on: NormalDue<f64>,
    pub decisions: NormalDue<i64>,
    pub rate: f64,
    pub features: Vec<String>,
    pub coef: Vec<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NormalDue<T> {
    pub normal: Vec<T>,
    pub due: Vec<T>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    pub rest_edges: Vec<f64>,
    pub opm_edges: Vec<f64>,
    pub opm_floor: f64,
    pub decisions: i64,
    pub mean_log_likelihood: f64,
    pub age: ByGroup<Vec<f64>>,
    pub wear: ByGroup<Vec<f64>>,
    pub rest: ByGroup<Vec<f64>>,
    pub opm: Vec<f64>,
    /// fit diagnostics
    pub chosen: Value,
}

/// data/engine/test_newball.json: when captains take the new ball.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewBall {
    pub available: i64,
    pub edges: Vec<f64>,
    pub innings: i64,
    /// spinners in the last two overs -> chance by overs waited
    pub take: Keyed<Vec<f64>>,
    pub n: Keyed<Vec<i64>>,
}

// ------------------------------------------------------------------------------------------------ conditions

/// data/engine/test_conditions.json: whose ground, weather, the home edge (engine/test_conditions.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Conditions {
    pub matches: i64,
    /// venue key -> country
    pub hosts: Keyed<String>,
    pub weather: Option<Weather>,
    #[serde(default)]
    pub home: Home,
}

#[derive(Debug, Deserialize)]
pub struct Weather {
    pub step: i64,
    pub matches: i64,
    pub dry: Vec<f64>,
    pub wet: Vec<f64>,
    pub wet_share: f64,
    pub mean_dry: f64,
    pub mean_wet: f64,
    #[serde(default)]
    pub wet_share_by_host: Keyed<f64>,
    /// fit diagnostics
    #[serde(flatten)]
    pub rest: Keyed<Value>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Home {
    pub runs: f64,
    pub wkt: f64,
}

/// data/engine/test_era.json: factors on the baseline of the early decades.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Era {
    pub until: i64,
    pub tests: i64,
    pub decades: Keyed<Decade>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Decade {
    pub runs: f64,
    pub wkt: f64,
    pub day_overs: Option<i64>,
    /// fit diagnostics
    pub steps: Value,
}

/// data/engine/test_daynight.json: the pink ball.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DayNight {
    pub since: i64,
    pub matches: i64,
    pub missing: Vec<Value>,
    pub hosts: Vec<String>,
    pub pace: PinkBall,
    pub spin: PinkBall,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PinkBall {
    pub runs: f64,
    pub wkt: f64,
    pub balls: i64,
    pub wickets: i64,
    pub runs_se: f64,
    pub wkt_se: f64,
}

/// data/engine/test_injuries.json: how often a player is hurt and what follows.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Injuries {
    pub balls: i64,
    pub retired: i64,
    pub back_innings: i64,
    pub back_match: i64,
    pub absent: i64,
    pub lost_since: i64,
    pub replaced_since: i64,
    pub subs_from: i64,
    pub retire: Retire,
    pub field: FieldHurt,
    pub replaced: f64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Retire {
    pub per_ball: f64,
    pub returns: f64,
    pub plays_on: f64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FieldHurt {
    pub per_ball: f64,
}

// ------------------------------------------------------------------------------------------------ situation

/// data/engine/test_situation.json: multipliers by match state (engine/test_situation.py).
#[derive(Debug, Deserialize)]
pub struct Situation {
    pub format: String,
    pub matches: i64,
    pub metrics: Vec<String>,
    pub balls: i64,
    pub shrink_balls: i64,
    pub settle_edges: Vec<f64>,
    pub wear_edges: Vec<f64>,
    pub age_edges: Vec<f64>,
    pub wkt_edges: Vec<f64>,
    pub lead_edges: Vec<f64>,
    pub rr_edges: Vec<f64>,
    pub settle: Vec<Rates>,
    pub wear: ByType<Vec<Rates>>,
    pub age: ByType<Vec<Rates>>,
    /// innings 1-3 -> wickets down -> lead
    pub state: Keyed<Vec<Vec<Rates>>>,
    /// the last innings: wickets down -> runs needed an over
    pub fourth: Vec<Vec<Rates>>,
    /// balls behind each cell
    #[serde(flatten)]
    pub counts: Keyed<Value>,
}

/// A value for pace and for spin.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ByType<T> {
    pub pace: T,
    pub spin: T,
}

/// data/engine/test_matchups.json: batting hand v bowling kind.
#[derive(Debug, Deserialize)]
pub struct Matchups {
    pub format: String,
    pub metrics: Vec<String>,
    pub shrink_balls: i64,
    pub matchup: Keyed<Keyed<Metrics>>,
    /// fit diagnostics
    #[serde(flatten)]
    pub rest: Keyed<Value>,
}

/// data/engine/test_tail.json: batting with the tail, by ball of the over.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Tail {
    pub format: String,
    pub metrics: Vec<String>,
    pub tail_from: i64,
    pub wickets: Vec<i64>,
    pub ball_edges: Vec<f64>,
    pub shrink_balls: i64,
    /// role -> wickets down -> ball group
    pub cells: Keyed<Keyed<Vec<Rates>>>,
    pub balls: Keyed<i64>,
    /// wickets down -> share of the strike the senior batter really takes
    pub real_strike_share: Keyed<f64>,
}

/// data/engine/aggression_test.json: a person's bars.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Bars {
    pub format: String,
    pub source: String,
    pub cells: i64,
    pub balls: i64,
    pub min_balls: i64,
    pub bars: i64,
    pub metrics: Vec<String>,
    pub slope: Slope,
    pub p5: f64,
    pub p95: f64,
    pub step: f64,
    pub bowl_share: f64,
    pub bowl_edge: f64,
    pub contain_edge: f64,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Slope {
    pub wkt: f64,
    pub dot: f64,
    pub four: f64,
    pub six: f64,
}

// ------------------------------------------------------------------------------------------------ selection, chances

/// data/engine/selection_test.json: how selectors pick an XI (engine/test_selection.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    pub format: String,
    pub features: Vec<String>,
    pub beta: Vec<f64>,
    /// specialist bowlers in the XI -> worth
    pub composition: Keyed<f64>,
    pub experience_weight_used: f64,
    pub window_days: i64,
    pub pools: i64,
    pub host_spin: Keyed<f64>,
    /// [fast bowlers, spinners]
    #[serde(default)]
    pub mixes: Vec<[usize; 2]>,
    /// fit diagnostics
    pub validation: Value,
}

/// data/engine/wdl_test.json: win and draw chances by the state of the match (engine/test_wdl.py).
#[derive(Debug, Deserialize)]
pub struct Wdl {
    pub x0: i64,
    pub x_step: i64,
    pub nx: usize,
    pub l_step: i64,
    pub nl: usize,
    /// innings -> wickets down -> flat list over (overs left, x), in thousandths
    pub win: Keyed<Vec<Vec<u16>>>,
    pub draw: Keyed<Vec<Vec<u16>>>,
    pub runs_per_win: f64,
    pub tests: Option<i64>,
    /// fit diagnostics
    #[serde(flatten)]
    pub rest: Keyed<Value>,
}

// ------------------------------------------------------------------------------------------------ the cache

/// A table parsed when first asked for (None: the file does not exist).
type Slot<T> = OnceLock<Option<T>>;

/// The Test tables already parsed.
#[derive(Default)]
pub struct TestTables {
    captain: Slot<Captain>,
    new_ball: Slot<NewBall>,
    conditions: Slot<Conditions>,
    era: Slot<Era>,
    day_night: Slot<DayNight>,
    injuries: Slot<Injuries>,
    situation: Slot<Situation>,
    matchups: Slot<Matchups>,
    tail: Slot<Tail>,
    bars: Slot<Bars>,
    selection: Slot<Selection>,
    pub(crate) wdl: OnceLock<Option<crate::test_wdl::Wdl>>,
    pub(crate) bowler_batting: OnceLock<f64>,
}

fn load<'d, T: DeserializeOwned>(data: &'d Data, slot: &'d Slot<T>, file: &str) -> Option<&'d T> {
    slot.get_or_init(|| Data::must(data.parse_optional(&format!("engine/{file}.json"))))
        .as_ref()
}

fn in_order(metrics: &[String], file: &str) {
    assert_eq!(metrics, METRICS, "data/engine/{file}.json: the metrics' order");
}

impl Data {
    /// data/engine/test_captain.json (Python: required)
    pub fn test_captain(&self) -> &Captain {
        load(self, &self.tests.captain, "test_captain").expect("data/engine/test_captain.json")
    }

    /// data/engine/test_newball.json
    pub fn test_new_ball(&self) -> Option<&NewBall> {
        load(self, &self.tests.new_ball, "test_newball")
    }

    /// data/engine/test_conditions.json
    pub fn test_conditions(&self) -> Option<&Conditions> {
        load(self, &self.tests.conditions, "test_conditions")
    }

    /// data/engine/test_era.json
    pub fn test_era(&self) -> Option<&Era> {
        load(self, &self.tests.era, "test_era")
    }

    /// data/engine/test_daynight.json
    pub fn test_day_night(&self) -> Option<&DayNight> {
        load(self, &self.tests.day_night, "test_daynight")
    }

    /// data/engine/test_injuries.json
    pub fn test_injuries(&self) -> Option<&Injuries> {
        load(self, &self.tests.injuries, "test_injuries")
    }

    /// data/engine/test_situation.json (Python: required)
    pub fn test_situation(&self) -> &Situation {
        let t = load(self, &self.tests.situation, "test_situation").expect("data/engine/test_situation.json");
        in_order(&t.metrics, "test_situation");
        t
    }

    /// data/engine/test_matchups.json
    pub fn test_matchups(&self) -> Option<&Matchups> {
        load(self, &self.tests.matchups, "test_matchups")
    }

    /// data/engine/test_tail.json
    pub fn test_tail(&self) -> Option<&Tail> {
        let t = load(self, &self.tests.tail, "test_tail")?;
        in_order(&t.metrics, "test_tail");
        Some(t)
    }

    /// data/engine/aggression_test.json
    pub fn test_bars(&self) -> Option<&Bars> {
        load(self, &self.tests.bars, "aggression_test")
    }

    /// data/engine/selection_test.json
    pub fn test_selection(&self) -> Option<&Selection> {
        load(self, &self.tests.selection, "selection_test")
    }
}

/// Parse every table Tests read, reporting the first that does not parse.
pub fn check(data: &Data) -> Result<(), DataError> {
    fn one<T: DeserializeOwned>(data: &Data, file: &str) -> Result<(), DataError> {
        data.parse_optional::<T>(&format!("engine/{file}.json")).map(|_| ())
    }
    one::<Captain>(data, "test_captain")?;
    one::<NewBall>(data, "test_newball")?;
    one::<Conditions>(data, "test_conditions")?;
    one::<Era>(data, "test_era")?;
    one::<DayNight>(data, "test_daynight")?;
    one::<Injuries>(data, "test_injuries")?;
    one::<Situation>(data, "test_situation")?;
    one::<Matchups>(data, "test_matchups")?;
    one::<Tail>(data, "test_tail")?;
    one::<Bars>(data, "aggression_test")?;
    one::<Selection>(data, "selection_test")?;
    one::<Wdl>(data, "wdl_test")
}
