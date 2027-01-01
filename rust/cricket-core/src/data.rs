// Port of engine/data.py: formats and phases, the ratings files, and turning a rating record into an engine player.
//
// Python caches every file per format (`lru_cache`); here `Data` holds them, each parsed the first time it is asked
// for. Data comes in through a `Source` (bytes by path under `data/`), so the crate reads no files itself: the CLI
// reads a folder, a browser or phone app hands over what it downloaded or bundled.
//
// Exactness: every float is computed in Python's order with Python's rules (`py.rs`): dicts are `IndexMap`s in the
// file's order, `sum` adds left to right, `x or y` treats 0 and "" as missing where Python does. Checked against
// Python's `data.player` for every player: scripts/rust_players.py.

pub use crate::compact::NumOrStr;
use crate::compact::{CareerSum, IntMap, Pairs, PhaseMap};
use crate::py;
use crate::tables::Basics;
use crate::{periods, stand_in};
use indexmap::IndexMap;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::value::RawValue;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::fmt;
use std::sync::{Arc, Mutex, OnceLock};

/// The per-ball metrics a rating has, in Python's order (`data.METRICS`).
pub const METRICS: [&str; 5] = ["runs", "wkt", "dot", "four", "six"];
/// A baseline year with fewer balls than this borrows from neighbouring years.
pub const YEAR_POOL_BALLS: f64 = 6000.0;

// ------------------------------------------------------------------------------------------------ formats, phases

/// A format (`data.FORMATS`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Fmt {
    T20,
    Odi,
    Test,
}

/// Overs `lo..=hi` of an innings (0-based) are phase `name`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PhaseSpan {
    pub lo: i64,
    pub hi: i64,
    pub name: &'static str,
}

const fn span(lo: i64, hi: i64, name: &'static str) -> PhaseSpan {
    PhaseSpan { lo, hi, name }
}

const T20_PHASES: [PhaseSpan; 3] = [span(0, 5, "powerplay"), span(6, 14, "middle"), span(15, 19, "death")];
const ODI_PHASES: [PhaseSpan; 3] = [span(0, 9, "powerplay"), span(10, 39, "middle"), span(40, 49, "death")];
const TEST_PHASES: [PhaseSpan; 1] = [span(0, 1_000_000, "all")];

impl Fmt {
    pub const ALL: [Fmt; 3] = [Fmt::T20, Fmt::Odi, Fmt::Test];

    pub fn name(self) -> &'static str {
        match self {
            Fmt::T20 => "t20",
            Fmt::Odi => "odi",
            Fmt::Test => "test",
        }
    }

    pub fn parse(s: &str) -> Option<Fmt> {
        Fmt::ALL.into_iter().find(|f| f.name() == s)
    }

    pub(crate) fn index(self) -> usize {
        self as usize
    }

    /// Overs an innings (None: no limit, Tests).
    pub fn overs(self) -> Option<i64> {
        match self {
            Fmt::T20 => Some(20),
            Fmt::Odi => Some(50),
            Fmt::Test => None,
        }
    }

    /// A bowler's quota of overs (None: no limit).
    pub fn quota(self) -> Option<i64> {
        match self {
            Fmt::T20 => Some(4),
            Fmt::Odi => Some(10),
            Fmt::Test => None,
        }
    }

    /// The phases of a full innings (`FORMATS[fmt]["phases"]`).
    pub fn phases(self) -> &'static [PhaseSpan] {
        match self {
            Fmt::T20 => &T20_PHASES,
            Fmt::Odi => &ODI_PHASES,
            Fmt::Test => &TEST_PHASES,
        }
    }

    /// The phases ratings and baselines are split by, in order (`phase_names`).
    pub fn phase_names(self) -> &'static [&'static str] {
        match self {
            Fmt::T20 | Fmt::Odi => &["powerplay", "middle", "death"],
            Fmt::Test => &["all"],
        }
    }

    /// The position of a phase in `phase_names`.
    pub fn phase_index(self, name: &str) -> Option<usize> {
        self.phase_names().iter().position(|p| *p == name)
    }

    /// The full-international competition of the format (`FORMATS[fmt]["intl"]`).
    pub fn intl(self) -> &'static str {
        match self {
            Fmt::T20 => "t20i_full",
            Fmt::Odi => "odi_full",
            Fmt::Test => "test_full",
        }
    }

    /// Days of a Test and overs a day.
    pub fn days(self) -> Option<(i64, i64)> {
        (self == Fmt::Test).then_some((5, 90))
    }

    /// Raw per-player career files of the format, under data/raw_stats (`RAW_STATS`).
    pub fn raw_stats(self) -> &'static [&'static str] {
        match self {
            Fmt::Odi => &["players_odi.json"],
            Fmt::T20 => &["players_t20.json", "players_t20_league.json"],
            Fmt::Test => &["players_test.json"],
        }
    }
}

impl fmt::Display for Fmt {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.name())
    }
}

/// Phases of an innings of `max_overs` (`phases_for`): the powerplay scaled in proportion, the last overs death
/// overs as far as the innings allows, the rest middle overs.
pub fn phases_for(fmt: Fmt, max_overs: i64) -> Vec<PhaseSpan> {
    let full = match fmt.overs() {
        Some(full) if max_overs < full => full,
        _ => return fmt.phases().to_vec(),
    };
    let ph = fmt.phases();
    let (p_hi, d_lo, d_hi) = (ph[0].hi, ph[2].lo, ph[2].hi);
    // max(1, int((p_hi + 1) * max_overs / full + 0.5)): int() truncates, as `as` does
    let pp = 1.max((((p_hi + 1) * max_overs) as f64 / full as f64 + 0.5) as i64);
    let death = (d_hi - d_lo + 1).min(max_overs - pp);
    let mut out = vec![span(0, pp - 1, "powerplay")];
    if max_overs - pp - death > 0 {
        out.push(span(pp, max_overs - death - 1, "middle"));
    }
    if death > 0 {
        out.push(span(max_overs - death, max_overs - 1, "death"));
    }
    out
}

/// The phase of an over in an innings of `max_overs` (`phase_at`).
pub fn phase_at(over: i64, fmt: Fmt, max_overs: i64) -> &'static str {
    phases_for(fmt, max_overs)
        .iter()
        .find(|s| s.lo <= over && over <= s.hi)
        .map_or("death", |s| s.name)
}

/// The phase of an over in a full innings (`phase_of`).
pub fn phase_of(over: i64, fmt: Fmt) -> &'static str {
    fmt.phases()
        .iter()
        .find(|s| s.lo <= over && over <= s.hi)
        .map_or("death", |s| s.name)
}

// ------------------------------------------------------------------------------------------------ the files

/// Where data comes from: the bytes of a file by its path under `data/`, with forward slashes
/// ("ratings_t20.json", "engine/basics_t20.json"), or None if there is no such file.
pub trait Source: Send + Sync {
    fn read(&self, path: &str) -> Option<Vec<u8>>;
}

/// Files held in memory, by path.
#[derive(Default)]
pub struct MemSource(pub HashMap<String, Vec<u8>>);

impl Source for MemSource {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        self.0.get(path).cloned()
    }
}

/// A file that is missing or does not parse.
#[derive(Debug, Clone, PartialEq)]
pub struct DataError {
    pub path: String,
    pub message: String,
}

impl fmt::Display for DataError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "data/{}: {}", self.path, self.message)
    }
}

impl std::error::Error for DataError {}

/// The five metric values of a rating (a phase's indexes, a prior, ratios).
#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Metrics {
    pub runs: f64,
    pub wkt: f64,
    pub dot: f64,
    pub four: f64,
    pub six: f64,
}

impl Metrics {
    pub fn get(&self, i: usize) -> f64 {
        [self.runs, self.wkt, self.dot, self.four, self.six][i]
    }

    pub fn set(&mut self, i: usize, v: f64) {
        *[
            &mut self.runs,
            &mut self.wkt,
            &mut self.dot,
            &mut self.four,
            &mut self.six,
        ][i] = v;
    }

    pub fn from_fn(mut f: impl FnMut(usize) -> f64) -> Metrics {
        Metrics {
            runs: f(0),
            wkt: f(1),
            dot: f(2),
            four: f(3),
            six: f(4),
        }
    }

    pub fn by_name(&self, m: &str) -> Option<f64> {
        METRICS.iter().position(|x| *x == m).map(|i| self.get(i))
    }
}

/// metric -> side -> group -> value (`meta.role_means`, `meta.team_levels`).
pub type Levels = IndexMap<String, IndexMap<String, IndexMap<String, f64>>>;

/// `data/ratings_<fmt>.json`.
#[derive(Debug, Deserialize)]
pub struct Ratings {
    pub meta: Meta,
    #[serde(default)]
    pub reference: Option<IndexMap<String, RefPhase>>,
    /// competition -> year -> phase -> rates
    pub baselines: IndexMap<String, IndexMap<String, IndexMap<String, BaselineRow>>>,
    pub players: IndexMap<String, Rec>,
}

#[derive(Debug, Deserialize)]
pub struct Meta {
    pub role_means: Levels,
    pub team_levels: Levels,
    /// metric -> side -> the career fit's tau^2
    pub tau2: IndexMap<String, IndexMap<String, f64>>,
}

/// Per-ball rates of the reference era in a phase, and the phase's share of balls.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RefPhase {
    pub runs: f64,
    pub wkt: f64,
    pub dot: f64,
    pub four: f64,
    pub six: f64,
    pub wide: f64,
    pub noball: f64,
    pub other_out: f64,
    pub share: f64,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BaselineRow {
    pub balls: f64,
    pub runs: f64,
    pub runs_sq: f64,
    pub wkt: f64,
    pub dot: f64,
    pub four: f64,
    pub six: f64,
    pub wide: f64,
    pub noball: f64,
    pub other_out: f64,
}

/// A player's rating record (one of `ratings(fmt)["players"]`, or a stand-in's estimate). Only what the engine reads.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Rec {
    pub name: String,
    #[serde(default)]
    pub team: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub position: Option<f64>,
    #[serde(default)]
    pub bat_role: Option<String>,
    #[serde(default)]
    pub bowl_role: Option<String>,
    #[serde(default)]
    pub bat_hand: Option<String>,
    #[serde(default)]
    pub full_name: Option<String>,
    #[serde(default)]
    pub bowl_type: Option<String>,
    #[serde(default)]
    pub bowl_kind: Option<String>,
    #[serde(default)]
    pub bowl_arm: Option<String>,
    #[serde(default)]
    pub keeper: Option<bool>,
    #[serde(default)]
    pub born: Option<i64>,
    #[serde(default)]
    pub estimated_from: Option<String>,
    /// an estimate's domestic record that also informed it: "first_class", "list_a"
    #[serde(skip)]
    pub estimated_with: Option<&'static str>,
    #[serde(default)]
    pub bat: Option<Side>,
    #[serde(default)]
    pub bowl: Option<Side>,
    #[serde(default)]
    pub pre2002: Option<Box<Pre>>,
    #[serde(default)]
    pub pre: Option<Box<Pre>>,
    /// his career rows, summed as they are read
    #[serde(default)]
    pub career: CareerSum,
    #[serde(default)]
    pub opm: Option<f64>,
    #[serde(default)]
    pub opener_share: Option<f64>,
    #[serde(default)]
    pub totals: Option<Box<Totals>>,
}

/// His Test career totals (rows rated from career totals).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Totals {
    #[serde(default)]
    pub runs: Option<NumOrStr>,
    #[serde(default)]
    pub bat_avg: Option<NumOrStr>,
    #[serde(default)]
    pub wkts: Option<NumOrStr>,
    #[serde(default)]
    pub bowl_avg: Option<NumOrStr>,
    #[serde(default)]
    pub balls: Option<NumOrStr>,
}

/// His batting or bowling rating.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Side {
    #[serde(default)]
    pub balls: Option<i64>,
    #[serde(default)]
    pub confidence: Option<f64>,
    #[serde(default)]
    pub idx: Option<Metrics>,
    #[serde(default)]
    pub other_out_idx: Option<f64>,
    #[serde(default)]
    pub wide_idx: Option<f64>,
    #[serde(default)]
    pub noball_idx: Option<f64>,
    pub phase: PhaseMap<Metrics>,
    #[serde(default)]
    pub phase_balls: Option<PhaseMap<f64>>,
    /// readable reference numbers (avg, sr, econ, ...), shown to people: kept as JSON text until a player is built
    #[serde(default, rename = "ref")]
    pub refs: Option<Box<RawValue>>,
}

/// His rating from career totals before ball-by-ball coverage.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Pre {
    #[serde(default)]
    pub bat: Option<Side>,
    #[serde(default)]
    pub bowl: Option<Side>,
    pub last: i64,
    #[serde(default)]
    pub tests: Option<f64>,
}

/// One player of data/raw_stats/players_*.json: only his batting positions and his years.
#[derive(Debug, Deserialize)]
struct RawPlayer {
    #[serde(default)]
    positions: Option<IntMap<i64>>,
    #[serde(default)]
    by_year: Option<IntMap<RawYear>>,
}

/// One calendar year of a player's raw stats.
#[derive(Debug, Clone, Deserialize)]
pub struct RawYear {
    #[serde(default)]
    pub m: Option<i64>,
    #[serde(default)]
    pub bowl: Option<RawYearBowl>,
    #[serde(default)]
    pub pos: Option<IntMap<i64>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RawYearBowl {
    #[serde(default)]
    pub balls: Option<i64>,
}

/// A batting-position histogram: (slot, innings) in the order Python's dict has them.
pub type Positions = Vec<(i64, i64)>;

/// `h[k] = h.get(k, 0) + v` on a histogram.
fn add_count(h: &mut Positions, k: i64, v: i64) {
    match h.iter_mut().find(|(s, _)| *s == k) {
        Some((_, n)) => *n += v,
        None => h.push((k, v)),
    }
}

fn count_at(h: &Positions, k: i64) -> i64 {
    h.iter().find(|(s, _)| *s == k).map_or(0, |(_, n)| *n)
}

/// Player -> his raw per-year records, one map per raw-stats file he is in.
type RawYears = HashMap<String, Vec<IntMap<RawYear>>>;

/// `data/ratings_<fmt>_years.json`: side -> player -> year -> [balls, A_runs, E_runs, A_wkt, ..., V_runs].
#[derive(Debug, Default, Deserialize)]
pub struct YearRows {
    #[serde(default)]
    pub bat: IndexMap<String, IntMap<Box<[f64]>>>,
    #[serde(default)]
    pub bowl: IndexMap<String, IntMap<Box<[f64]>>>,
}

/// One column of a player's Wikipedia career table (data/raw_stats/styles.json).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct StyleCol {
    #[serde(default)]
    pub matches: Option<NumOrStr>,
    #[serde(default)]
    pub runs: Option<NumOrStr>,
    #[serde(default)]
    pub bat_avg: Option<NumOrStr>,
    #[serde(default)]
    pub balls: Option<NumOrStr>,
    #[serde(default)]
    pub wkts: Option<NumOrStr>,
    #[serde(default)]
    pub bowl_avg: Option<NumOrStr>,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct Styles {
    #[serde(default)]
    pub first_class: Option<StyleCol>,
    #[serde(default)]
    pub list_a: Option<StyleCol>,
}

/// Per-format files, each parsed when first asked for.
#[derive(Default)]
struct PerFmt {
    ratings: OnceLock<Ratings>,
    basics: OnceLock<Basics>,
    keepers: OnceLock<HashSet<String>>,
    raw: OnceLock<RawYears>,
    positions: OnceLock<HashMap<String, Positions>>,
    typical: OnceLock<IndexMap<String, Vec<f64>>>,
    years: OnceLock<YearRows>,
    has_ratings: OnceLock<bool>,
    balls: OnceLock<Option<crate::ballmodel::BallTable>>,
}

/// A cache of results Python keeps with `lru_cache`, by its arguments.
pub(crate) type Memo<K, V> = Mutex<HashMap<K, V>>;

/// The engine's data: the ratings and tables of each format, loaded from a `Source` as they are first needed, and
/// the results Python caches with `lru_cache`.
pub struct Data {
    source: Box<dyn Source>,
    fmts: [PerFmt; 3],
    styles: OnceLock<HashMap<String, Styles>>,
    looks: Mutex<Option<Arc<Value>>>,
    pub(crate) tables: crate::tables::TableCache,
    pub(crate) tests: crate::test_tables::TestTables,
    pub(crate) careers: crate::aging::CareerCache,
    pub(crate) mappings: Memo<(Fmt, Fmt), Arc<stand_in::Mapping>>,
    pub(crate) records: Memo<(Fmt, String), Option<Arc<Rec>>>,
    pub(crate) periods: Memo<(Fmt, i64, i64, Mode), Arc<periods::PeriodRatios>>,
    baselines: Memo<(Fmt, String, i64), Arc<Vec<BaselineRates>>>,
}

impl Data {
    pub fn new(source: impl Source + 'static) -> Data {
        Data {
            source: Box::new(source),
            fmts: Default::default(),
            styles: OnceLock::new(),
            looks: Mutex::default(),
            tables: Default::default(),
            tests: Default::default(),
            careers: Default::default(),
            mappings: Mutex::default(),
            records: Mutex::default(),
            periods: Mutex::default(),
            baselines: Mutex::default(),
        }
    }

    /// The raw bytes of a data file (None if there is none).
    pub fn bytes(&self, path: &str) -> Option<Vec<u8>> {
        self.source.read(path)
    }

    /// Parse a data file; a missing file is an error.
    pub fn parse<T: DeserializeOwned>(&self, path: &str) -> Result<T, DataError> {
        let bytes = self.source.read(path).ok_or_else(|| DataError {
            path: path.into(),
            message: "missing".into(),
        })?;
        serde_json::from_slice(&bytes).map_err(|e| DataError {
            path: path.into(),
            message: e.to_string(),
        })
    }

    /// Parse a data file that may be missing (Python: `path.exists()`).
    pub fn parse_optional<T: DeserializeOwned>(&self, path: &str) -> Result<Option<T>, DataError> {
        match self.source.read(path) {
            None => Ok(None),
            Some(bytes) => serde_json::from_slice(&bytes).map(Some).map_err(|e| DataError {
                path: path.into(),
                message: e.to_string(),
            }),
        }
    }

    pub(crate) fn must<T>(r: Result<T, DataError>) -> T {
        r.unwrap_or_else(|e| panic!("{e}"))
    }

    /// `ratings(fmt)`. Panics if the file is missing or broken (`check` reports that as an error instead).
    pub fn ratings(&self, fmt: Fmt) -> &Ratings {
        self.fmts[fmt.index()]
            .ratings
            .get_or_init(|| Data::must(self.parse(&format!("ratings_{fmt}.json"))))
    }

    /// `ratings(fmt)`, or None if the format's file does not exist.
    pub fn try_ratings(&self, fmt: Fmt) -> Option<&Ratings> {
        let f = &self.fmts[fmt.index()];
        let has = f.ratings.get().is_some()
            || *f
                .has_ratings
                .get_or_init(|| self.source.read(&format!("ratings_{fmt}.json")).is_some());
        has.then(|| self.ratings(fmt))
    }

    /// `delivery_table(fmt)`: the tracking table for balls bowled by hand (None if there is none).
    pub fn ball_table(&self, fmt: Fmt) -> Option<&crate::ballmodel::BallTable> {
        self.fmts[fmt.index()]
            .balls
            .get_or_init(|| self.delivery(fmt).map(crate::ballmodel::BallTable::new))
            .as_ref()
    }

    /// data/looks.json: the looks someone has set, by player id (engine/look.py `_stored`).
    pub fn looks(&self) -> Arc<Value> {
        let mut looks = self.looks.lock().expect("looks");
        let read = || Arc::new(self.parse_optional("looks.json").ok().flatten().unwrap_or(Value::Null));
        looks.get_or_insert_with(read).clone()
    }

    /// The looks from now on, in place of the file's (a player creator's save).
    pub fn set_looks(&self, looks: Value) {
        *self.looks.lock().expect("looks") = Some(Arc::new(looks));
    }

    /// `basics(fmt)`: data/engine/basics_<fmt>.json.
    pub fn basics(&self, fmt: Fmt) -> &Basics {
        self.fmts[fmt.index()]
            .basics
            .get_or_init(|| Data::must(self.parse(&format!("engine/basics_{fmt}.json"))))
    }

    /// Whether he is a wicketkeeper by the basics file's list (`_keepers`).
    pub fn is_keeper(&self, fmt: Fmt, pid: &str) -> bool {
        self.fmts[fmt.index()]
            .keepers
            .get_or_init(|| self.basics(fmt).keepers.iter().cloned().collect())
            .contains(pid)
    }

    /// The players of a format's raw-stats files, file by file.
    fn raw_players(&self, fmt: Fmt) -> impl Iterator<Item = (String, RawPlayer)> {
        fmt.raw_stats().iter().flat_map(|f| {
            let file: Option<Pairs<RawPlayer>> = Data::must(self.parse_optional(&format!("raw_stats/{f}")));
            file.map(|f| f.0).into_iter().flatten()
        })
    }

    /// Batting-position histogram (`_positions(fmt).get(pid)`): every match needs them, so they have a small file of
    /// their own, data/engine/positions_<fmt>.json. Without it: from the raw stats.
    pub fn positions(&self, fmt: Fmt, pid: &str) -> Option<&Positions> {
        let read = || {
            let file: Option<HashMap<String, IntMap<i64>>> =
                Data::must(self.parse_optional(&format!("engine/positions_{fmt}.json")));
            if let Some(all) = file {
                return all.into_iter().map(|(pid, h)| (pid, h.0)).collect();
            }
            let mut out: HashMap<String, Positions> = HashMap::new();
            for (pid, r) in self.raw_players(fmt) {
                let h = out.entry(pid).or_default();
                for (k, v) in r.positions.iter().flat_map(|p| p.iter()) {
                    add_count(h, *k, *v);
                }
            }
            out
        };
        self.fmts[fmt.index()].positions.get_or_init(read).get(pid)
    }

    /// His raw per-year records, one map per raw-stats file he is in (`year_records(fmt).get(pid)`).
    pub fn year_records(&self, fmt: Fmt, pid: &str) -> &[IntMap<RawYear>] {
        let read = || {
            let mut out = RawYears::new();
            for (pid, r) in self.raw_players(fmt) {
                let by_year = r.by_year.unwrap_or(IntMap(Vec::new()));
                out.entry(pid).or_default().push(by_year);
            }
            out
        };
        let all = self.fmts[fmt.index()].raw.get_or_init(read);
        all.get(pid).map_or(&[], |v| v.as_slice())
    }

    /// data/ratings_<fmt>_years.json (empty if there is none): `periods.load_years`.
    pub fn year_rows(&self, fmt: Fmt) -> &YearRows {
        self.fmts[fmt.index()]
            .years
            .get_or_init(|| Data::must(self.parse_optional(&format!("ratings_{fmt}_years.json"))).unwrap_or_default())
    }

    /// data/raw_stats/styles.json (empty if there is none): `stand_in._styles`.
    pub fn styles(&self) -> &HashMap<String, Styles> {
        self.styles
            .get_or_init(|| Data::must(self.parse_optional("raw_stats/styles.json")).unwrap_or_default())
    }

    /// Load everything a format's matches read, reporting the first missing or broken file.
    pub fn check(&self, fmt: Fmt) -> Result<(), DataError> {
        let mut first: Option<DataError> = None;
        let mut try_ = |r: Result<(), DataError>| {
            if let Err(e) = r {
                first.get_or_insert(e);
            }
        };
        try_(self.parse::<Ratings>(&format!("ratings_{fmt}.json")).map(|_| ()));
        try_(self.parse::<Basics>(&format!("engine/basics_{fmt}.json")).map(|_| ()));
        if fmt == Fmt::Test {
            // Tests share only these two; the rest of theirs are test_tables.rs
            try_(
                self.parse_optional::<crate::tables::Venues>("engine/venues_test.json")
                    .map(|_| ()),
            );
            try_(
                self.parse_optional::<crate::tables::Spin>("engine/spin_test.json")
                    .map(|_| ()),
            );
            try_(crate::test_tables::check(self));
        } else {
            try_(crate::tables::check(self, fmt));
        }
        match first {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }

    // -------------------------------------------------------------------------------------- shares and priors

    /// Newcomer / unrated prior: role-group mean x team level, per metric, the same in every phase (`_prior`).
    pub fn prior(&self, fmt: Fmt, side: &str, group: &str, team: &str) -> Metrics {
        let meta = &self.ratings(fmt).meta;
        Metrics::from_fn(|i| {
            let m = METRICS[i];
            let means = &meta.role_means[m][side];
            let g = match means.get(group) {
                Some(&g) => g,
                None if means.is_empty() => 1.0,
                None => py::sum(means.values().copied()) / means.len() as f64,
            };
            let t = meta.team_levels[m][side].get(team).copied().unwrap_or(1.0);
            g * t
        })
    }

    fn prior_phases(&self, fmt: Fmt, side: &str, group: &str, team: &str) -> Vec<Metrics> {
        vec![self.prior(fmt, side, group, team); fmt.phase_names().len()]
    }

    fn typical_shares(&self, fmt: Fmt) -> &IndexMap<String, Vec<f64>> {
        self.fmts[fmt.index()].typical.get_or_init(|| {
            let phases = fmt.phase_names();
            let mut acc: IndexMap<String, Vec<f64>> = IndexMap::new();
            for r in self.ratings(fmt).players.values() {
                let Some(pb) = r
                    .bowl
                    .as_ref()
                    .and_then(|w| w.phase_balls.as_ref())
                    .filter(|pb| !pb.is_empty())
                else {
                    continue;
                };
                let t = nonempty(&r.bowl_type).unwrap_or("unknown");
                let a = acc.entry(t.to_string()).or_insert_with(|| vec![0.0; phases.len()]);
                for (i, ph) in phases.iter().enumerate() {
                    a[i] += pb.get(ph).copied().unwrap_or(0.0);
                }
            }
            acc.into_iter()
                .map(|(t, a)| {
                    let tot = py::sum(a.iter().copied());
                    let tot = if tot != 0.0 { tot } else { 1.0 };
                    (t, a.iter().map(|x| x / tot).collect())
                })
                .collect()
        })
    }

    /// Typical share of a bowler's balls in each phase, by bowling type (`typical_phase_share`).
    pub fn typical_phase_share(&self, fmt: Fmt, bowl_type: Option<&str>) -> Vec<f64> {
        let t = self.typical_shares(fmt);
        let key = bowl_type.filter(|s| !s.is_empty()).unwrap_or("unknown");
        t.get(key)
            .or_else(|| t.get("unknown"))
            .cloned()
            .unwrap_or_else(|| vec![1.0 / fmt.phase_names().len() as f64; fmt.phase_names().len()])
    }

    // -------------------------------------------------------------------------------------- players

    /// `data.player(fmt, pid, name, team, years, years_mode)`: an engine player from the ratings; one with no
    /// record in `fmt` is estimated from another format he played (stand_in.rs), an unknown id gets the role/team
    /// prior. `years` = (first, last): rated on those years (periods.rs) with his batting slots of then.
    pub fn player(
        &self,
        fmt: Fmt,
        pid: &str,
        name: Option<&str>,
        team: Option<&str>,
        years: Option<(i64, i64)>,
        mode: Mode,
    ) -> Player {
        let name = name.filter(|s| !s.is_empty());
        let team = team.filter(|s| !s.is_empty());
        let estimate;
        let rec: &Rec = match self.ratings(fmt).players.get(pid) {
            Some(r) => r,
            None => {
                estimate = stand_in::record(self, fmt, pid);
                match estimate.as_deref() {
                    Some(r) => r,
                    None => return self.unknown_player(fmt, pid, name, team),
                }
            }
        };
        let phases = fmt.phase_names();
        let mut p = Player::new(fmt, pid, name.unwrap_or(&rec.name));
        p.team = team.or(nonempty(&rec.team)).unwrap_or("unknown").to_string();
        p.position = rec.position;
        p.bat_role = nonempty(&rec.bat_role).unwrap_or("middle").to_string();
        p.bowl_role = nonempty(&rec.bowl_role).unwrap_or("part_unk").to_string();
        p.bat_hand = rec.bat_hand.clone();
        p.bowl_type = rec.bowl_type.clone();
        p.bowl_kind = rec.bowl_kind.clone();
        p.bowl_arm = rec.bowl_arm.clone();
        p.keeper = self.is_keeper(fmt, pid) || rec.keeper.unwrap_or(false);
        p.estimated_from = rec.estimated_from.clone();

        let (mut b, mut w) = (rec.bat.as_ref(), rec.bowl.as_ref());
        let pre = rec.pre2002.as_ref().or(rec.pre.as_ref());
        let early = matches!((pre, years), (Some(pre), Some((_, y2))) if y2 <= pre.last);
        if early {
            let pre = pre.expect("early implies pre");
            (b, w) = (pre.bat.as_ref(), pre.bowl.as_ref());
        }
        if let Some(b) = b {
            p.bat = phases.iter().map(|ph| phase_metrics(b, ph, pid)).collect();
            p.other_out = truthy(b.other_out_idx).unwrap_or(1.0);
            p.bat_balls = b.balls.unwrap_or(0);
            p.bat_conf = b.confidence.unwrap_or(0.0);
            let (pb, tot) = phase_balls(b);
            let reference = self.ratings(fmt).reference.as_ref();
            p.bat_phase_share = phases
                .iter()
                .map(|ph| {
                    let typ = reference
                        .and_then(|r| r.get(*ph))
                        .map_or(1.0 / phases.len() as f64, |r| r.share);
                    (pb.and_then(|pb| pb.get(ph)).copied().unwrap_or(0.0) + 60.0 * typ) / (tot + 60.0)
                })
                .collect();
            p.refs.bat = Some(raw_value(&b.refs));
        } else {
            p.rated_bat = false;
            if nonempty(&rec.bat_role).is_none()
                && w.is_some()
                && nonempty(&rec.bowl_role).unwrap_or("").starts_with("spec")
            {
                p.bat_role = "tail".into();
            }
            p.bat = self.prior_phases(fmt, "bat", &p.bat_role, &p.team);
        }
        if let Some(w) = w {
            p.bowl = phases.iter().map(|ph| phase_metrics(w, ph, pid)).collect();
            p.wide = truthy(w.wide_idx).unwrap_or(1.0);
            p.noball = truthy(w.noball_idx).unwrap_or(1.0);
            p.bowl_balls = w.balls.unwrap_or(0);
            p.bowl_conf = w.confidence.unwrap_or(0.0);
            p.refs.bowl = Some(raw_value(&w.refs));
            let (pb, tot) = phase_balls(w);
            let typ = self.typical_phase_share(fmt, p.bowl_type.as_deref());
            let k = 60.0;
            p.bowl_phase_share = phases
                .iter()
                .enumerate()
                .map(|(i, ph)| (pb.and_then(|pb| pb.get(ph)).copied().unwrap_or(0.0) + k * typ[i]) / (tot + k))
                .collect();
            let mut inns = rec.career.caps as f64;
            if early && let Some(tests) = pre.and_then(|pre| truthy(pre.tests)) {
                inns = tests;
            }
            p.bowl_overs_per_match = if inns != 0.0 {
                (p.bowl_balls as f64 / 6.0) / inns
            } else {
                truthy(rec.opm).unwrap_or(0.0)
            };
        } else {
            p.rated_bowl = false;
            p.bowl = self.prior_phases(fmt, "bowl", &p.bowl_role, &p.team);
        }
        if p.bowl_phase_share.is_empty() {
            p.bowl_phase_share = self.typical_phase_share(fmt, p.bowl_type.as_deref());
        }
        p.caps = rec.career.caps;
        let mut hist: Option<Positions> = self.positions(fmt, pid).filter(|h| !h.is_empty()).cloned();
        if hist.is_none()
            && let Some(src) = p.estimated_from.as_deref().and_then(Fmt::parse)
        {
            hist = self.positions(src, pid).filter(|h| !h.is_empty()).cloned();
        }
        if let Some((y1, y2)) = years {
            let source = rec.source.as_deref();
            if !early && !matches!(source, Some("wikipedia_pre2002" | "career_totals" | "estimated")) {
                self.apply_period(&mut p, fmt, y1, y2, mode);
            }
            let ph = self.period_positions(fmt, pid, y1, y2);
            if !ph.is_empty() {
                hist = Some(ph);
            }
            let (caps, opm) = self.period_usage(fmt, pid, y1, y2);
            if caps != 0 {
                p.caps = caps;
                p.sel_opm = opm;
            }
        }
        if let Some(hist) = hist {
            let tot: i64 = hist.iter().map(|(_, n)| n).sum();
            p.opener_share = (count_at(&hist, 1) + count_at(&hist, 2)) as f64 / tot as f64;
            p.usual_slot = py::max_by_key(hist.iter(), |(_, v)| *v).map(|(k, _)| *k);
        } else if let Some(s) = rec.opener_share {
            p.opener_share = s;
        }
        p
    }

    fn unknown_player(&self, fmt: Fmt, pid: &str, name: Option<&str>, team: Option<&str>) -> Player {
        let mut p = Player::new(fmt, pid, name.unwrap_or(pid));
        p.team = team.unwrap_or("unknown").to_string();
        p.rated_bat = false;
        p.rated_bowl = false;
        p.bat = self.prior_phases(fmt, "bat", "middle", &p.team);
        p.bowl = self.prior_phases(fmt, "bowl", "part_unk", &p.team);
        p.keeper = self.is_keeper(fmt, pid);
        p
    }

    /// Scale his phase indexes by period / career index (`_apply_period`).
    fn apply_period(&self, p: &mut Player, fmt: Fmt, y1: i64, y2: i64, mode: Mode) {
        let ratios = periods::period_ratios(self, fmt, y1, y2, mode);
        let get = |m: &IndexMap<String, periods::Ratio>| m.get(&p.id).map(|r| r.m.map(Some));
        let (bat, bowl) = (get(&ratios.bat), get(&ratios.bowl));
        let tag = Value::Array(vec![y1.into(), y2.into(), mode.name().into()]);
        scale_indexes(p, bat.as_ref(), bowl.as_ref(), &[("period", tag)]);
    }

    /// (matches up to the end of the period, overs bowled per match within it or None) (`period_usage`).
    pub fn period_usage(&self, fmt: Fmt, pid: &str, y1: i64, y2: i64) -> (i64, Option<f64>) {
        let (mut caps, mut m, mut balls) = (0i64, 0i64, 0i64);
        for by_year in self.year_records(fmt, pid) {
            for (y, rec) in by_year.iter() {
                let y = *y;
                if y <= y2 {
                    caps += rec.m.unwrap_or(0);
                }
                if y1 <= y && y <= y2 {
                    m += rec.m.unwrap_or(0);
                    balls += rec.bowl.as_ref().and_then(|b| b.balls).unwrap_or(0);
                }
            }
        }
        (caps, (m != 0).then(|| balls as f64 / 6.0 / m as f64))
    }

    /// Batting-position histogram over the given years (`period_positions`).
    pub fn period_positions(&self, fmt: Fmt, pid: &str, y1: i64, y2: i64) -> Positions {
        let mut h = Positions::new();
        for by_year in self.year_records(fmt, pid) {
            for (y, rec) in by_year.iter() {
                if y1 <= *y && *y <= y2 {
                    for (k, v) in rec.pos.iter().flat_map(|p| p.iter()) {
                        add_count(&mut h, *k, *v);
                    }
                }
            }
        }
        h
    }

    // -------------------------------------------------------------------------------------- baselines, lookups

    /// Per-phase per-ball rates for a competition and year (`baseline`): thin years pooled with neighbouring
    /// years, years outside the competition's coverage use the nearest covered year. Err for an unknown
    /// competition (Python: KeyError).
    pub fn baseline(&self, fmt: Fmt, comp: &str, year: i64) -> Result<Arc<Vec<BaselineRates>>, String> {
        let key = (fmt, comp.to_string(), year);
        if let Some(b) = self.baselines.lock().unwrap().get(&key) {
            return Ok(b.clone());
        }
        let base = &self.ratings(fmt).baselines;
        let Some(by_year) = base.get(comp) else {
            return Err(format!(
                "no baselines for competition {comp:?}; have {:?}",
                self.competitions(fmt)
            ));
        };
        let mut years: Vec<i64> = by_year.keys().map(|y| parse_int(y)).collect();
        years.sort();
        let y0 = *py::min_by_key(years.iter(), |y| (**y - year).abs()).expect("a competition has years");
        let mut out = Vec::new();
        for ph in fmt.phase_names() {
            let mut acc = BaselineRates::default();
            for width in 0..6 {
                let rows: Vec<&BaselineRow> = years
                    .iter()
                    .filter(|y| (**y - y0).abs() <= width)
                    .filter_map(|y| by_year[&y.to_string()].get(*ph))
                    .collect();
                let n = py::sum(rows.iter().map(|r| r.balls));
                if n >= YEAR_POOL_BALLS || width == 5 {
                    let avg = |f: fn(&BaselineRow) -> f64| {
                        if n != 0.0 {
                            py::sum(rows.iter().map(|r| f(r) * r.balls)) / n
                        } else {
                            0.0
                        }
                    };
                    acc = BaselineRates {
                        runs: avg(|r| r.runs),
                        runs_sq: avg(|r| r.runs_sq),
                        wkt: avg(|r| r.wkt),
                        dot: avg(|r| r.dot),
                        four: avg(|r| r.four),
                        six: avg(|r| r.six),
                        wide: avg(|r| r.wide),
                        noball: avg(|r| r.noball),
                        other_out: avg(|r| r.other_out),
                    };
                    break;
                }
            }
            out.push(acc);
        }
        let out = Arc::new(out);
        self.baselines.lock().unwrap().insert(key, out.clone());
        Ok(out)
    }

    /// The competitions a format has baselines for, sorted (`competitions`).
    pub fn competitions(&self, fmt: Fmt) -> Vec<String> {
        let mut c: Vec<String> = self.ratings(fmt).baselines.keys().cloned().collect();
        c.sort();
        c
    }

    /// (id, name, team) of rated players whose name, or full name where it is known, contains `text`, case ignored, most
    /// balls first (`search`).
    pub fn search(&self, fmt: Fmt, text: &str, limit: usize) -> Vec<(String, String, String)> {
        let t = text.to_lowercase();
        let has = |name: &str| name.to_lowercase().contains(&t);
        let players = &self.ratings(fmt).players;
        let mut hits: Vec<(&String, &Rec)> = players
            .iter()
            .filter(|(_, r)| has(&r.name) || has(r.full_name.as_deref().unwrap_or("")))
            .collect();
        let balls = |r: &Rec| {
            r.bat.as_ref().and_then(|s| s.balls).unwrap_or(0) + r.bowl.as_ref().and_then(|s| s.balls).unwrap_or(0)
        };
        hits.sort_by_key(|(_, r)| -balls(r));
        hits.into_iter()
            .take(limit)
            .map(|(pid, r)| (pid.clone(), r.name.clone(), r.team.clone().unwrap_or_default()))
            .collect()
    }

    /// Cricsheet id of a player given by id or exact name (`resolve`); Err with suggestions if nothing matches.
    pub fn resolve(&self, fmt: Fmt, name_or_id: &str) -> Result<String, String> {
        if self.ratings(fmt).players.contains_key(name_or_id) || stand_in::source(self, fmt, name_or_id).is_some() {
            return Ok(name_or_id.to_string());
        }
        let lower = name_or_id.to_lowercase();
        if let Some(h) = self
            .search(fmt, name_or_id, 50)
            .into_iter()
            .find(|h| h.1.to_lowercase() == lower)
        {
            return Ok(h.0);
        }
        let last = name_or_id.split_whitespace().last().unwrap_or("");
        let close: Vec<String> = self.search(fmt, last, 5).into_iter().map(|h| h.1).collect();
        let mut msg = format!("no {fmt} player named {name_or_id:?}");
        if !close.is_empty() {
            msg += &format!("; did you mean {close:?}?");
        }
        Err(msg)
    }
}

/// Per-ball rates of a phase (`baseline` values).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct BaselineRates {
    pub runs: f64,
    pub runs_sq: f64,
    pub wkt: f64,
    pub dot: f64,
    pub four: f64,
    pub six: f64,
    pub wide: f64,
    pub noball: f64,
    pub other_out: f64,
}

/// How year-range ratings are made (periods.py `MODES`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Default)]
pub enum Mode {
    /// shrunk toward his career rating (the default)
    #[default]
    Blend,
    /// those years alone
    Only,
}

impl Mode {
    pub fn name(self) -> &'static str {
        match self {
            Mode::Blend => "blend",
            Mode::Only => "only",
        }
    }

    pub fn parse(s: &str) -> Option<Mode> {
        match s {
            "blend" => Some(Mode::Blend),
            "only" => Some(Mode::Only),
            _ => None,
        }
    }
}

// ------------------------------------------------------------------------------------------------ the player

/// The readable reference numbers of each side (`Player.ref`): None = no key; Some(Null) = the key with None.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Refs {
    pub bat: Option<Value>,
    pub bowl: Option<Value>,
}

/// An engine player (`data.Player`). Phase indexes are per phase in `fmt.phase_names()` order.
#[derive(Debug, Clone, PartialEq)]
pub struct Player {
    pub fmt: Fmt,
    pub id: String,
    pub name: String,
    pub team: String,
    pub position: Option<f64>,
    pub bat_role: String,
    pub bowl_role: String,
    pub bat_hand: Option<String>,
    pub bowl_type: Option<String>,
    pub bowl_kind: Option<String>,
    pub bowl_arm: Option<String>,
    pub keeper: bool,
    pub rated_bat: bool,
    pub rated_bowl: bool,
    pub bat: Vec<Metrics>,
    pub bowl: Vec<Metrics>,
    pub other_out: f64,
    pub wide: f64,
    pub noball: f64,
    pub bat_balls: i64,
    pub bowl_balls: i64,
    /// how this bowler was really used: share of his balls per phase
    pub bowl_phase_share: Vec<f64>,
    /// share of his balls faced per phase (empty: not rated as a batter)
    pub bat_phase_share: Vec<f64>,
    /// share of his innings batting at 1 or 2
    pub opener_share: f64,
    /// most common batting position
    pub usual_slot: Option<i64>,
    pub bowl_overs_per_match: f64,
    /// matches played (to the end of the period, if any)
    pub caps: i64,
    pub bat_conf: f64,
    /// counts toward a league's overseas limit
    pub overseas: bool,
    pub bowl_conf: f64,
    /// overs per match in the period (for XI selection)
    pub sel_opm: Option<f64>,
    pub refs: Refs,
    /// side -> metric -> factor on the rates a captain is shown (belief)
    pub shown: IndexMap<String, IndexMap<String, f64>>,
    /// a created player's look, kept with him (look.rs)
    pub own_look: Option<Value>,
    /// the man his selectors believe him to be (player_career.rs)
    pub seen_as: Option<Box<Player>>,
    /// left out as batter and bowler, he may still be picked on his batting alone (`batter_only`)
    pub or_bat: bool,
    /// bats higher than usual when better than those there, judged on these rates (`captain::climb`)
    pub climbs: Option<Arc<Vec<BaselineRates>>>,
    /// how often a Test captain turns to him, against others of his kind and overs (growth.rs)
    pub bowl_pull: f64,
    /// of a squad, but injured or away: not in its XI (match.rs)
    pub unavailable: bool,
    /// what his made look is drawn from, with his nation: "7341@India"
    pub face: Option<String>,
    /// no record in this format: rated from this one (stand_in.rs)
    pub estimated_from: Option<String>,
}

impl Player {
    /// Him as his selectors see him (`p.seen_as or p`).
    pub fn believed(&self) -> &Player {
        self.seen_as.as_deref().unwrap_or(self)
    }

    /// `batter_only`: an all-rounder as a captain sees him who wants him for his batting: what he bowls counts neither for
    /// nor against him.
    pub(crate) fn batter_only(&self) -> Player {
        Player {
            bowl_overs_per_match: 0.0,
            sel_opm: Some(0.0),
            bowl_role: "part_unk".into(),
            rated_bowl: false,
            or_bat: false,
            ..self.clone()
        }
    }

    /// The dataclass defaults.
    pub fn new(fmt: Fmt, id: &str, name: &str) -> Player {
        Player {
            fmt,
            id: id.into(),
            name: name.into(),
            team: String::new(),
            position: None,
            bat_role: "middle".into(),
            bowl_role: "part_unk".into(),
            bat_hand: None,
            bowl_type: None,
            bowl_kind: None,
            bowl_arm: None,
            keeper: false,
            rated_bat: true,
            rated_bowl: true,
            bat: Vec::new(),
            bowl: Vec::new(),
            other_out: 1.0,
            wide: 1.0,
            noball: 1.0,
            bat_balls: 0,
            bowl_balls: 0,
            bowl_phase_share: Vec::new(),
            bat_phase_share: Vec::new(),
            opener_share: 0.0,
            usual_slot: None,
            bowl_overs_per_match: 0.0,
            caps: 0,
            bat_conf: 0.0,
            overseas: false,
            bowl_conf: 0.0,
            sel_opm: None,
            refs: Refs::default(),
            shown: IndexMap::new(),
            own_look: None,
            seen_as: None,
            or_bat: false,
            climbs: None,
            bowl_pull: 1.0,
            unavailable: false,
            face: None,
            estimated_from: None,
        }
    }

    /// The player as Python's `dataclasses.asdict` gives it (same keys, order and number types), for comparing
    /// with Python and for the browser.
    pub fn to_value(&self) -> Value {
        let phases = self.fmt.phase_names();
        let idx = |v: &[Metrics]| -> Value {
            let mut o = Map::new();
            for (ph, m) in phases.iter().zip(v) {
                let mut d = Map::new();
                for (i, name) in METRICS.iter().enumerate() {
                    d.insert((*name).into(), m.get(i).into());
                }
                o.insert((*ph).into(), Value::Object(d));
            }
            Value::Object(o)
        };
        let shares = |v: &[f64]| -> Value {
            Value::Object(
                phases
                    .iter()
                    .zip(v)
                    .map(|(ph, x)| ((*ph).to_string(), Value::from(*x)))
                    .collect(),
            )
        };
        let mut refs = Map::new();
        if let Some(b) = &self.refs.bat {
            refs.insert("bat".into(), b.clone());
        }
        if let Some(b) = &self.refs.bowl {
            refs.insert("bowl".into(), b.clone());
        }
        let shown: Map<String, Value> = self
            .shown
            .iter()
            .map(|(k, v)| {
                (
                    k.clone(),
                    Value::Object(v.iter().map(|(m, x)| (m.clone(), Value::from(*x))).collect()),
                )
            })
            .collect();
        let fields: Vec<(&str, Value)> = vec![
            ("id", self.id.clone().into()),
            ("name", self.name.clone().into()),
            ("team", self.team.clone().into()),
            ("position", self.position.into()),
            ("bat_role", self.bat_role.clone().into()),
            ("bowl_role", self.bowl_role.clone().into()),
            ("bat_hand", self.bat_hand.clone().into()),
            ("bowl_type", self.bowl_type.clone().into()),
            ("bowl_kind", self.bowl_kind.clone().into()),
            ("bowl_arm", self.bowl_arm.clone().into()),
            ("keeper", self.keeper.into()),
            ("rated_bat", self.rated_bat.into()),
            ("rated_bowl", self.rated_bowl.into()),
            ("bat", idx(&self.bat)),
            ("bowl", idx(&self.bowl)),
            ("other_out", self.other_out.into()),
            ("wide", self.wide.into()),
            ("noball", self.noball.into()),
            ("bat_balls", self.bat_balls.into()),
            ("bowl_balls", self.bowl_balls.into()),
            ("bowl_phase_share", shares(&self.bowl_phase_share)),
            ("bat_phase_share", shares(&self.bat_phase_share)),
            ("opener_share", self.opener_share.into()),
            ("usual_slot", self.usual_slot.into()),
            ("bowl_overs_per_match", self.bowl_overs_per_match.into()),
            ("caps", self.caps.into()),
            ("bat_conf", self.bat_conf.into()),
            ("overseas", self.overseas.into()),
            ("bowl_conf", self.bowl_conf.into()),
            ("sel_opm", self.sel_opm.into()),
            ("ref", Value::Object(refs)),
            ("shown", Value::Object(shown)),
            ("own_look", self.own_look.clone().into()),
            ("seen_as", self.seen_as.as_ref().map(|p| p.to_value()).into()),
            ("or_bat", self.or_bat.into()),
            // (Python has the rates as well: a career's own player is never written out)
            ("climbs", self.climbs.as_ref().map(|_| self.fmt.name()).into()),
            ("bowl_pull", self.bowl_pull.into()),
            ("unavailable", self.unavailable.into()),
            ("face", self.face.clone().into()),
            ("estimated_from", self.estimated_from.clone().into()),
        ];
        Value::Object(fields.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
    }
}

/// Ratios to scale a side's indexes by: one per metric in `METRICS` order (None: unchanged).
pub type MetricRatios = [Option<f64>; 5];

/// Multiply his phase indexes by each side's ratios (`scale_indexes`); the readable `ref` numbers follow
/// approximately, and `tag` is added to each scaled side's ref.
pub fn scale_indexes(p: &mut Player, bat: Option<&MetricRatios>, bowl: Option<&MetricRatios>, tag: &[(&str, Value)]) {
    for (is_bat, rated, r) in [(true, p.rated_bat, bat), (false, p.rated_bowl, bowl)] {
        let Some(r) = r.filter(|_| rated) else { continue };
        let idx = if is_bat { &mut p.bat } else { &mut p.bowl };
        for m in idx.iter_mut() {
            for (i, ratio) in r.iter().enumerate() {
                m.set(i, m.get(i) * ratio.unwrap_or(1.0));
            }
        }
        let slot = if is_bat { &mut p.refs.bat } else { &mut p.refs.bowl };
        let mut refs = match slot.as_ref() {
            Some(Value::Object(o)) if !o.is_empty() => o.clone(),
            _ => Map::new(),
        };
        let ru = r[0].unwrap_or(1.0);
        let wk = truthy(Some(r[1].unwrap_or(1.0))).unwrap_or(1.0);
        let (factors, digits): (Vec<(&str, f64)>, u32) = if is_bat {
            (vec![("avg", ru / wk), ("sr", ru)], 1)
        } else {
            (vec![("avg", ru / wk), ("econ", ru), ("sr", 1.0 / wk)], 2)
        };
        for (k, f) in factors {
            if let Some(v) = refs.get(k).and_then(Value::as_f64) {
                refs.insert(k.into(), py::round(v * f, digits).into());
            }
        }
        for (k, v) in tag {
            refs.insert((*k).into(), v.clone());
        }
        *slot = Some(Value::Object(refs));
    }
}

// ------------------------------------------------------------------------------------------------ helpers

/// Python's `s or None` on an optional string: None and "" are missing.
pub(crate) fn nonempty(s: &Option<String>) -> Option<&str> {
    s.as_deref().filter(|s| !s.is_empty())
}

/// Python's `x or default` on an optional number: None and 0 are missing.
pub(crate) fn truthy(x: Option<f64>) -> Option<f64> {
    x.filter(|v| *v != 0.0)
}

/// `int(s)` of a key such as "2021" or "3".
pub(crate) fn parse_int(s: &str) -> i64 {
    s.trim().parse().unwrap_or_else(|_| panic!("not an int: {s:?}"))
}

/// `side.get("ref")`, parsed (None: JSON null).
fn raw_value(r: &Option<Box<RawValue>>) -> Value {
    r.as_ref().map_or(Value::Null, |r| {
        serde_json::from_str(r.get()).expect("ref was parsed once already")
    })
}

fn phase_metrics(side: &Side, ph: &str, pid: &str) -> Metrics {
    *side
        .phase
        .get(ph)
        .unwrap_or_else(|| panic!("player {pid}: no phase {ph:?} in his rating"))
}

/// `pb = side.get("phase_balls") or {}` and `sum(pb.values())`.
fn phase_balls(side: &Side) -> (Option<&PhaseMap<f64>>, f64) {
    let pb = side.phase_balls.as_ref();
    (pb, pb.map_or(0.0, |pb| py::sum(pb.values())))
}
