//! How players age, and who really arrived in a league when: the data half of engine/career.py, which auctions
//! (belief.rs) use too.

use crate::belief::Prior;
use crate::compact::IntMap;
use crate::data::{Data, Fmt, METRICS};
use crate::history::IntlYears;
use crate::py;
use crate::pymath::log;
use crate::tournament::{int, list, s};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize, Serializer};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};

const FMT: Fmt = Fmt::T20;
/// older than this at a first T20 game: distrust the date of birth
const LATE_DEBUT: i64 = 34;
pub const SIDES: [&str; 2] = ["bat", "bowl"];

/// The typical log age factor per side and metric.
pub type Ref = [[f64; 5]; 2];

/// data/engine/career_t20.json (`tables`).
#[derive(Debug, Deserialize)]
pub struct AgeTables {
    pub ages: [i64; 2],
    /// side -> metric -> age -> level
    curve: HashMap<String, HashMap<String, HashMap<String, f64>>>,
    /// side -> metric -> the spread of season form
    pub drift: HashMap<String, HashMap<String, Drift>>,
    /// age -> chance of retiring
    pub retire: HashMap<String, f64>,
    pub debut_age: i64,
}

#[derive(Debug, Deserialize)]
pub struct Drift {
    pub sigma: f64,
}

/// (player, debut year, overseas)
pub type Debut = (String, i64, bool);
/// side -> player -> competition -> record row
type Comps = HashMap<String, HashMap<String, HashMap<String, Vec<f64>>>>;
/// nation -> its squad
type Squads = IndexMap<String, Vec<String>>;

/// What auctions and careers keep of the data (Python's `lru_cache`s).
#[derive(Default)]
pub(crate) struct CareerCache {
    leagues: OnceLock<Value>,
    cups: OnceLock<Value>,
    first_class: OnceLock<Value>,
    first_cap: OnceLock<HashMap<String, i64>>,
    tables: OnceLock<AgeTables>,
    births: OnceLock<HashMap<String, i64>>,
    debuts: Mutex<HashMap<String, Arc<Vec<Debut>>>>,
    pub(crate) state_debuts: OnceLock<Vec<(String, i64)>>,
    pub(crate) priors: Mutex<HashMap<String, Arc<[Prior; 2]>>>,
    comps: OnceLock<Comps>,
    intl: [OnceLock<IntlYears>; 3],
    /// by format: nation -> its squad of today (pathway.rs)
    pub(crate) nations: [OnceLock<Arc<Squads>>; 3],
    pub(crate) tests: crate::test_career::TestCareerCache,
    pub(crate) sides: crate::nations::NationsCache,
}

impl CareerCache {
    /// data/ratings_t20_comps.json
    pub(crate) fn comps(&self, data: &Data) -> &Comps {
        self.comps.get_or_init(|| {
            // its "cols" is a list, not a side
            let all: Option<HashMap<String, Value>> = Data::must(data.parse_optional("ratings_t20_comps.json"));
            let side = |v: Value| serde_json::from_value(v).unwrap_or_default();
            let all = all.into_iter().flatten().filter(|(k, _)| SIDES.contains(&k.as_str()));
            all.map(|(k, v)| (k, side(v))).collect()
        })
    }
}

#[derive(Deserialize)]
struct Years {
    #[serde(default)]
    by_year: Option<HashMap<String, serde::de::IgnoredAny>>,
}

impl Data {
    /// `_intl_years(fmt)`, read once.
    pub fn intl(&self, fmt: Fmt) -> &IntlYears {
        let read = || IntlYears::new(self, fmt).unwrap_or_else(|e| panic!("{e}"));
        self.careers.intl[fmt as usize].get_or_init(read)
    }

    /// `league_data()`: data/league_seasons.json.
    pub fn league_data(&self) -> &Value {
        self.careers
            .leagues
            .get_or_init(|| Data::must(self.parse("league_seasons.json")))
    }

    /// `domestic.competitions()`: data/domestic_seasons.json.
    pub fn cup_data(&self) -> &Value {
        let read = || Data::must(self.parse_optional("domestic_seasons.json")).unwrap_or(Value::Null);
        self.careers.cups.get_or_init(read)
    }

    /// `first_class.competitions()`: data/first_class_seasons.json.
    pub fn first_class_data(&self) -> &Value {
        let read = || Data::must(self.parse_optional("first_class_seasons.json")).unwrap_or(Value::Null);
        self.careers.first_class.get_or_init(read)
    }

    /// `first_cap()`: player -> first year of international cricket (T20I or ODI; Afghanistan from Wikipedia).
    pub fn first_cap(&self, pid: &str) -> Option<i64> {
        let read = || {
            let mut out: HashMap<String, i64> = HashMap::new();
            for f in ["players_t20.json", "players_odi.json"] {
                let file: Option<HashMap<String, Years>> = Data::must(self.parse_optional(&format!("raw_stats/{f}")));
                for (pid, r) in file.into_iter().flatten() {
                    let first = r
                        .by_year
                        .iter()
                        .flat_map(|y| y.keys())
                        .filter_map(|y| y.parse::<i64>().ok())
                        .min();
                    if let Some(y) = first {
                        let e = out.entry(pid).or_insert(9999);
                        *e = y.min(*e);
                    }
                }
            }
            let afghans: Option<Vec<Value>> = Data::must(self.parse_optional("raw_stats/afghanistan_players.json"));
            for r in afghans.into_iter().flatten() {
                if let Some(id) = r["cricsheet_id"].as_str().filter(|i| !i.is_empty()) {
                    out.entry(id.into()).or_insert(0);
                }
            }
            out
        };
        self.careers.first_cap.get_or_init(read).get(pid).copied()
    }

    pub fn age_tables(&self) -> &AgeTables {
        self.careers
            .tables
            .get_or_init(|| Data::must(self.parse("engine/career_t20.json")))
    }

    /// `_births()`: player -> birth year.
    pub(crate) fn births(&self) -> &HashMap<String, i64> {
        #[derive(Deserialize)]
        struct Style {
            #[serde(default)]
            dob: Option<String>,
        }
        let read = || {
            let st: HashMap<String, Style> = Data::must(self.parse("raw_stats/styles.json"));
            let year = |d: &str| d.get(..4).unwrap_or(d).parse().ok();
            st.into_iter()
                .filter_map(|(pid, r)| Some((pid, year(&r.dob?)?)))
                .collect()
        };
        self.careers.births.get_or_init(read)
    }
}

/// `log_f`: log of the fitted age curve.
pub fn log_f(data: &Data, side: usize, metric: usize, age: i64) -> f64 {
    let t = data.age_tables();
    let age = t.ages[1].min(t.ages[0].max(age));
    log(t.curve[SIDES[side]][METRICS[metric]][&age.to_string()])
}

/// The first year of his T20 record in the data.
pub fn first_year(data: &Data, pid: &str) -> Option<i64> {
    let rows = data.year_rows(FMT);
    let ys = [&rows.bat, &rows.bowl]
        .into_iter()
        .filter_map(|r| r.get(pid))
        .flat_map(|r| r.iter());
    ys.map(|(y, _)| *y).min()
}

/// `profile`: (birth year, typical log age factors) of a real player.
pub fn profile(data: &Data, pid: &str, fallback_year: i64) -> (i64, Ref) {
    let rows = data.year_rows(FMT);
    let sides = [rows.bat.get(pid), rows.bowl.get(pid)];
    let years: BTreeSet<i64> = sides
        .into_iter()
        .flatten()
        .flat_map(|r| r.iter().map(|(y, _)| *y))
        .collect();
    let first = years.first().copied();
    // a T20 debut past 34: usually a namesake's date of birth on Wikipedia
    let born = data
        .births()
        .get(pid)
        .copied()
        .filter(|b| first.is_none_or(|f| f - b <= LATE_DEBUT));
    let born = born.unwrap_or_else(|| first.unwrap_or(fallback_year) - data.age_tables().debut_age);
    (born, typical(sides, |side, k, y| log_f(data, side, k, y - born)))
}

/// A player's typical log age factors: `level(side, metric, year)` averaged over his years by their evidence.
pub(crate) fn typical(sides: [Option<&IntMap<Box<[f64]>>>; 2], level: impl Fn(usize, usize, i64) -> f64) -> Ref {
    std::array::from_fn(|side| {
        std::array::from_fn(|k| {
            let w: Vec<(f64, f64)> = sides[side]
                .into_iter()
                .flat_map(|r| r.iter())
                .filter(|(_, r)| r[2 + 2 * k] > 0.0)
                .map(|(y, r)| (r[2 + 2 * k], level(side, k, *y)))
                .collect();
            let tot = py::sum(w.iter().map(|x| x.0));
            if tot != 0.0 {
                py::round(py::sum(w.iter().map(|(e, v)| e * v)) / tot, 5)
            } else {
                0.0
            }
        })
    })
}

/// `_seasons`: a league's real seasons, oldest first.
pub fn seasons<'d>(data: &'d Data, league: &str) -> Vec<&'d Value> {
    list(&data.league_data()[league]["seasons"]).iter().rev().collect()
}

/// `_debutants`: every real debut in the league after its first season.
pub fn debutants(data: &Data, league: &str) -> Arc<Vec<Debut>> {
    if let Some(d) = data.careers.debuts.lock().expect("debuts").get(league) {
        return d.clone();
    }
    let (mut seen, mut out) = (HashSet::new(), Vec::new());
    for (i, season) in seasons(data, league).into_iter().enumerate() {
        for t in list(&season["teams"]) {
            for pid in list(&t["players"]) {
                if seen.insert(pid) && i > 0 {
                    out.push((s(pid), int(&season["year"]), list(&t["overseas"]).contains(pid)));
                }
            }
        }
    }
    let out = Arc::new(out);
    data.careers
        .debuts
        .lock()
        .expect("debuts")
        .insert(league.into(), out.clone());
    out
}

/// Everyone in a set of seasons, for the newcomers of the next.
pub fn everyone(seasons: &[&Value]) -> HashSet<String> {
    let teams = seasons.iter().flat_map(|x| list(&x["teams"]));
    teams.flat_map(|t| list(&t["players"])).map(s).collect()
}

/// A `Ref` as Python keeps it, side -> metric -> value, for a saved career.
pub(crate) struct RefOut<'a>(pub &'a Ref);

impl Serialize for RefOut<'_> {
    fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        struct Side<'a>(&'a [f64; 5]);
        impl Serialize for Side<'_> {
            fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
                to.collect_map(METRICS.iter().zip(self.0))
            }
        }
        to.collect_map(SIDES.iter().zip(self.0.iter().map(Side)))
    }
}

/// A `Ref` read back.
pub fn ref_of(v: &Value) -> Ref {
    std::array::from_fn(|i| std::array::from_fn(|m| v[SIDES[i]][METRICS[m]].as_f64().unwrap_or(0.0)))
}
