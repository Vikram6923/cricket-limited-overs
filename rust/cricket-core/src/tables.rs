// The fitted tables in data/engine/*.json that limited-overs matches read, as typed structs.
//
// Fixed field names become struct fields. Dicts keyed by data (phases, bowling types, runs, venues) stay `IndexMap`s
// in the file's order, because Python iterates them in that order (a weighted pick over {1: p1, 2: p2, ...} draws
// against the cumulative sum in key order). Every struct denies unknown fields, so a key added to a table on `main`
// stops the load until the port reads it, instead of being dropped without a word. Fields the engine does not read
// (fit diagnostics) are typed too, so the whole file is accounted for.
//
// A table Python treats as optional (`p.exists()`) is an `Option` here; the code that reads it supplies Python's
// fallback (phase 3 on).

use crate::compact::PhaseMap;
use crate::data::{Data, DataError, Fmt, Metrics};
use indexmap::IndexMap;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use std::sync::OnceLock;

/// A dict keyed by data (a phase, a bowling type, a venue, a number written as text), in the file's order.
pub type Keyed<T> = IndexMap<String, T>;

// ------------------------------------------------------------------------------------------------ basics

/// data/engine/basics_<fmt>.json: extras, run splits, dismissal kinds, keepers (scripts/build_basics.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Basics {
    pub format: String,
    pub matches: i64,
    pub since: i64,
    /// phase -> runs of a scoring shot that is not a boundary -> share
    pub run_split: Keyed<Keyed<f64>>,
    /// runs of a wide -> share
    pub wide_runs: Keyed<f64>,
    pub byes: Keyed<Byes>,
    /// phase -> bowling type -> dismissal kind -> share
    pub dismissal: Keyed<Keyed<Keyed<f64>>>,
    /// phase -> bowling type -> dismissals counted
    pub dismissal_n: Keyed<Keyed<f64>>,
    pub run_out: RunOut,
    pub free_hit: Keyed<FreeHit>,
    pub no_ball: Keyed<NoBall>,
    #[serde(default)]
    pub keepers: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Byes {
    pub p_bye: f64,
    pub p_legbye: f64,
    pub bye_runs: Keyed<f64>,
    pub legbye_runs: Keyed<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunOut {
    pub non_striker_share: f64,
    pub runs_completed: Keyed<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FreeHit {
    pub balls: f64,
    pub runs: f64,
    pub four: f64,
    pub six: f64,
    pub dot: f64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NoBall {
    pub balls: f64,
    pub runs: f64,
    pub four: f64,
    pub six: f64,
    pub dot: f64,
    pub p_bye: f64,
    pub p_legbye: f64,
}

// ------------------------------------------------------------------------------------------------ situation

/// data/engine/situation_<fmt>.json: multipliers by match state, par scores, the chase model (engine/situation.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Situation {
    pub format: String,
    pub since: i64,
    pub metrics: Vec<String>,
    /// [wickets][balls-left group][required-rate group]
    pub chase_win: Vec<Vec<Vec<f64>>>,
    pub win_model: WinModel,
    /// batting hand -> bowling kind -> metric multipliers
    pub matchup: Keyed<Keyed<Metrics>>,
    /// "hand|kind" -> balls
    pub matchup_balls: Keyed<i64>,
    pub settle_edges: Vec<f64>,
    pub wkt_edges: Vec<f64>,
    pub press_edges: Vec<f64>,
    pub balls_left_edges: Vec<f64>,
    pub settle: Vec<Vec<f64>>,
    pub state1: Vec<Vec<Vec<f64>>>,
    pub state2: Vec<Vec<Vec<Vec<f64>>>>,
    pub par: Vec<Vec<f64>>,
    /// "competition|year" -> scale
    pub scale: Keyed<f64>,
    /// fit diagnostics: metric -> check -> value
    pub check: Keyed<Keyed<f64>>,
    pub balls: i64,
}

/// data/engine/super_over.json: multipliers for a ball of a super over (engine/fit/fit_super_over.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SuperOver {
    pub super_overs: i64,
    /// runs needed a ball
    pub need_edges: Vec<f64>,
    /// metric -> factor for the side batting first
    pub first: Keyed<f64>,
    /// the same for the chasing side, by need group
    pub chase: Vec<Keyed<f64>>,
    pub balls: SuperOverBalls,
    /// metric -> further factor in an ODI
    pub odi_scale: Keyed<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SuperOverBalls {
    pub first: i64,
    pub chase: Vec<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WinModel {
    pub a: f64,
    pub k0: f64,
    pub g: f64,
    pub samples: f64,
}

/// data/engine/depth_<fmt>.json: batting still to come (scripts/fit_depth.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Depth {
    pub metrics: Vec<String>,
    pub wgroups: Vec<i64>,
    pub excess_edges: Vec<f64>,
    pub tail: f64,
    pub cap: f64,
    pub mean_depth: Keyed<f64>,
    /// group -> group -> metric -> line
    pub trend: Keyed<Keyed<Keyed<Trend>>>,
    /// group -> group -> bucket -> rates
    pub table: Keyed<Keyed<Keyed<DepthCell>>>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Trend {
    pub a: f64,
    pub b: f64,
    pub se: f64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DepthCell {
    pub runs: f64,
    pub wkt: f64,
    pub dot: f64,
    pub four: f64,
    pub six: f64,
    pub balls: f64,
}

/// data/engine/aggression_<fmt>.json: how batters trade risk for runs (scripts/fit_aggression.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Aggression {
    pub metrics: Vec<String>,
    pub bars: i64,
    pub wicket_value: f64,
    pub bowl_edge: f64,
    pub contain_edge: f64,
    pub bowl_share: f64,
    pub min_balls: i64,
    pub phases: PhaseMap<AggPhase>,
}

#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AggPhase {
    pub slope: AggMetrics,
    pub cross: AggMetrics,
    pub envelope: [f64; 3],
    pub step: f64,
    pub reliability: f64,
    pub spread: Spread,
    pub cells: i64,
    pub balls: i64,
}

#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AggMetrics {
    pub wkt: f64,
    pub dot: f64,
    pub four: f64,
    pub six: f64,
    pub run_out: f64,
}

#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Spread {
    pub p5: f64,
    pub p95: f64,
}

// ------------------------------------------------------------------------------------------------ conditions

/// data/engine/venues_<fmt>.json: venue factors and the pitch of the day (engine/conditions.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Venues {
    pub format: String,
    pub matches: i64,
    pub reps: i64,
    pub method: String,
    pub venue_sd: RunsWkt,
    pub pitch: Pitch,
    pub pitch_by_comp: Keyed<Pitch>,
    /// venue key -> factor
    pub venues: Keyed<Venue>,
    /// a fit diagnostic (Tests)
    pub mean_residual: Option<RunsWkt>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunsWkt {
    pub runs: f64,
    pub wkt: f64,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pitch {
    pub sd_runs: f64,
    pub sd_wkt: f64,
    pub corr: f64,
    pub matches: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Venue {
    pub name: String,
    pub matches: i64,
    pub runs: f64,
    pub wkt: f64,
}

/// data/engine/spin_<fmt>.json: how much a venue helps spin (engine/conditions.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Spin {
    pub venues: Keyed<SpinVenue>,
    pub spin_share: f64,
    pub day: SpinDay,
    pub between_venue_sd: RunsWkt,
    pub overall: RunsWkt,
    pub matches: i64,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SpinVenue {
    pub runs: f64,
    pub wkt: f64,
    pub n: i64,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SpinDay {
    pub sd_runs: f64,
    pub sd_wkt: f64,
}

/// data/engine/toss_<fmt>.json: real captains' toss choices (engine/captain.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Toss {
    pub format: String,
    pub since: i64,
    pub p_bowl: f64,
    pub chase_win: f64,
    /// venue key -> share choosing to bowl
    pub venues: Keyed<f64>,
}

/// data/engine/reactive_<fmt>.json: how bowling changes react to the over just bowled (engine/captain.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reactive {
    pub per_usual_over: f64,
    pub per_run: f64,
    pub per_wicket: f64,
    pub se: Vec<f64>,
    pub samples: i64,
    pub gain: f64,
}

/// data/engine/selection_<fmt>.json: the learned XI-selection model (engine/selection.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    pub format: String,
    pub features: Vec<String>,
    pub beta: Vec<f64>,
    /// bowlers in the XI -> share
    pub composition: Keyed<f64>,
    pub balls_by_slot: Vec<f64>,
    pub experience_weight_used: f64,
    pub window_days: i64,
    pub first_year: i64,
    pub pools: i64,
    pub validation: SelectionValidation,
    pub venue_spin: Keyed<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SelectionValidation {
    pub train_until: i64,
    pub test: Keyed<f64>,
    pub beta_train: Vec<f64>,
}

// ------------------------------------------------------------------------------------------------ rain, Impact

/// data/engine/rain_<fmt>.json: where it rains and how interruptions go (engine/rain.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Rain {
    pub venue_country: Keyed<String>,
    pub league_home: Keyed<String>,
    pub countries: Keyed<RainCountry>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RainCountry {
    pub n: i64,
    pub p: f64,
    /// interruptions seen there: o2, start, stop1, stop2, cut1 (shares of an innings), as the file has them
    pub profiles: Vec<Keyed<f64>>,
}

/// data/engine/dls_<fmt>.json: the resource table for rain-reduced targets (engine/rain.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Dls {
    pub b: f64,
    #[serde(rename = "Z0")]
    pub z0: f64,
    #[serde(rename = "F")]
    pub f: Vec<f64>,
    pub overs: i64,
    /// overs -> share
    pub engine_shares: Keyed<f64>,
}

/// data/engine/impact_t20.json: real innings after the n-th wicket, for Impact Player swaps (engine/impact.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Impact {
    /// "wickets,overs left" -> balls faced by the next batters
    pub balls_next: Keyed<BallsNext>,
    pub scenarios: Vec<Vec<i64>>,
    pub source: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BallsNext {
    pub sum: Vec<f64>,
    pub n: i64,
}

// ------------------------------------------------------------------------------------------------ delivery

/// data/engine/delivery_<fmt>.json: where balls pitch, by outcome (scripts/build_hawkeye.py; engine/ballmodel.py).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Delivery {
    pub src: String,
    pub lens: Vec<String>,
    pub lines: Vec<f64>,
    pub line_names: Vec<String>,
    /// pace / spin -> length cuts
    pub cuts: Keyed<Vec<f64>>,
    #[serde(rename = "ref")]
    pub reference: Keyed<f64>,
    pub outcomes: Vec<String>,
    pub a: i64,
    /// pace / spin -> outcome -> balls
    pub n: Keyed<Keyed<i64>>,
    /// pace / spin -> phase or "all" -> outcome -> 25 cells
    pub cells: Keyed<Keyed<Keyed<Vec<f64>>>>,
    /// pace / spin -> phase or "all" -> 25 cells
    pub marg: Keyed<Keyed<Vec<f64>>>,
    pub wide_edges: Vec<f64>,
    pub wide: Keyed<DeliveryWide>,
    pub spread: Keyed<DeliverySpread>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeliveryWide {
    pub wide: Vec<f64>,
    pub legal: Vec<f64>,
    pub rate: f64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct DeliverySpread {
    pub bowlers: i64,
    pub len: f64,
    pub line: f64,
    pub len_good: f64,
    pub line_good: f64,
    pub len_median: f64,
}

// ------------------------------------------------------------------------------------------------ the cache

/// One table of each format, parsed when first asked for (None: the file does not exist).
struct Slot<T>([OnceLock<Option<T>>; 3]);

impl<T> Default for Slot<T> {
    fn default() -> Self {
        Slot(Default::default())
    }
}

impl<T: DeserializeOwned> Slot<T> {
    fn get(&self, data: &Data, fmt: Fmt, name: &str) -> Option<&T> {
        self.0[fmt.index()]
            .get_or_init(|| Data::must(data.parse_optional(&format!("engine/{name}_{fmt}.json"))))
            .as_ref()
    }
}

/// The tables already parsed.
#[derive(Default)]
pub struct TableCache {
    /// `conditions.venue_hosts`
    pub(crate) hosts: std::sync::OnceLock<indexmap::IndexMap<String, String>>,
    situation: Slot<Situation>,
    depth: Slot<Depth>,
    aggression: Slot<Aggression>,
    venues: Slot<Venues>,
    spin: Slot<Spin>,
    toss: Slot<Toss>,
    reactive: Slot<Reactive>,
    selection: Slot<Selection>,
    rain: Slot<Rain>,
    dls: Slot<Dls>,
    impact: Slot<Impact>,
    delivery: Slot<Delivery>,
    super_over: OnceLock<SuperOver>,
}

impl Data {
    /// data/engine/super_over.json, for T20s and ODIs alike
    pub fn super_over(&self) -> &SuperOver {
        self.tables
            .super_over
            .get_or_init(|| Data::must(self.parse("engine/super_over.json")))
    }
}

macro_rules! accessors {
    ($($(#[$doc:meta])* $name:ident: $ty:ty;)*) => {
        impl Data {
            $(
                $(#[$doc])*
                pub fn $name(&self, fmt: Fmt) -> Option<&$ty> {
                    self.tables.$name.get(self, fmt, stringify!($name))
                }
            )*
        }

        /// Parse every table of a format (those that exist), reporting the first that does not parse.
        pub fn check(data: &Data, fmt: Fmt) -> Result<(), DataError> {
            $( data.parse_optional::<$ty>(&format!("engine/{}_{fmt}.json", stringify!($name)))?; )*
            Ok(())
        }

        /// Parse every table of a format into the cache (panics on a broken file, like the accessors).
        pub fn load_all(data: &Data, fmt: Fmt) {
            $( data.$name(fmt); )*
        }
    };
}

accessors! {
    /// data/engine/situation_<fmt>.json (Python: required)
    situation: Situation;
    /// data/engine/depth_<fmt>.json
    depth: Depth;
    /// data/engine/aggression_<fmt>.json
    aggression: Aggression;
    /// data/engine/venues_<fmt>.json
    venues: Venues;
    /// data/engine/spin_<fmt>.json
    spin: Spin;
    /// data/engine/toss_<fmt>.json
    toss: Toss;
    /// data/engine/reactive_<fmt>.json
    reactive: Reactive;
    /// data/engine/selection_<fmt>.json
    selection: Selection;
    /// data/engine/rain_<fmt>.json
    rain: Rain;
    /// data/engine/dls_<fmt>.json
    dls: Dls;
    /// data/engine/impact_<fmt>.json (T20 only)
    impact: Impact;
    /// data/engine/delivery_<fmt>.json
    delivery: Delivery;
}
