//! Port of engine/player_career.py: a career as one player: made at 16, from district cricket to the state side, the
//! IPL and India, inside the world of a state career with its IPL (the same players, squads, auctions and seasons,
//! computer-run), with him as one record more (id "me").
//!
//! Python plays a competition through one long call; here `play` gives a `Playing` that is stepped like a match
//! (control.rs). It is played in stretches: from the kept cards to the end of his next match, then from the cards again,
//! so every stretch begins from the career as it is then.

use crate::abroad::{is_window, ratio};
use crate::belief;
use crate::captain::{sort_by_key_f, wicket_value};
use crate::control::{Answer, Card, Question, Resumed, Run, Step};
use crate::currency::{self, cash};
use crate::data::{BaselineRates, Data, Fmt, Mode, Player, scale_indexes};
use crate::growth::{self, Man, Stretch, overall, overall_of};
use crate::home_league::{self, NO_IPL, league_of};
use crate::ipl_link::RENAMES;
use crate::life::Life;
use crate::local_sides;
use crate::nations::{self, NATIONS, Nations};
use crate::one_player::his_match;
use crate::pathway::{self, Clubs, U19_NATIONS};
use crate::pyrand::PyRandom;
use crate::state_career::{ME, StateCareer, label_of, presets, start_seasons, year_of};
use crate::test_series::home_grounds;
use crate::test_tournament::test_table;
use crate::tournament::{int, list, points_table, s, start_series, start_tournament, strings, truthy};
use crate::{py, selection, test_selection, tours};
use indexmap::{IndexMap, IndexSet};
use serde::de::DeserializeOwned;
use serde::ser::SerializeMap;
use serde::{Deserialize, Serialize, Serializer};
use serde_json::{Map, Value, json};
use std::cell::{Cell, RefCell};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::Arc;

const VERSION: i64 = 4;
/// The parts of a year. A tour: the day its squads are named, then the series he may be in, each before the cricket at
/// home, or the leagues abroad, that it may keep him from.
pub const STEPS: [&str; 46] = [
    "summer",
    "tour1",
    "tour1_test",
    "tour1_odi",
    "tour1_t20",
    "away_summer",
    "district",
    "district_od",
    "trials",
    "tour2",
    "tour2_t20",
    "tour2_odi",
    "tour2_test",
    "away_autumn",
    "u19",
    "u19_od",
    "u23_od",
    "camp",
    "tour3",
    "tour3_odi",
    "tour3_t20",
    "tour3_test",
    "state",
    "auction",
    "tour4",
    "tour4_test",
    "tour4_odi",
    "tour4_t20",
    "oneday",
    "ranji",
    "u19_long",
    "u23_long",
    "u19wc",
    "pick_odi",
    "odis",
    "odiwc",
    "pick_test",
    "tests",
    "pick_t20",
    "series",
    "worldcup",
    "away_winter",
    "spring",
    "district_long",
    "ipl",
    "end",
];
/// The year in careers saved as version 3: with one series a format,
const STEPS_3: [&str; 30] = [
    "summer",
    "away_summer",
    "district",
    "district_od",
    "trials",
    "away_autumn",
    "u19",
    "u19_od",
    "u23_od",
    "camp",
    "state",
    "auction",
    "oneday",
    "ranji",
    "u19_long",
    "u23_long",
    "u19wc",
    "pick_odi",
    "odis",
    "odiwc",
    "pick_test",
    "tests",
    "pick_t20",
    "series",
    "worldcup",
    "away_winter",
    "spring",
    "district_long",
    "ipl",
    "end",
];
/// and as version 2: without the days on which the squads for them are named.
const STEPS_2: [&str; 27] = [
    "summer",
    "away_summer",
    "district",
    "district_od",
    "trials",
    "away_autumn",
    "u19",
    "u19_od",
    "u23_od",
    "camp",
    "state",
    "auction",
    "oneday",
    "ranji",
    "u19_long",
    "u23_long",
    "u19wc",
    "odis",
    "odiwc",
    "tests",
    "series",
    "worldcup",
    "away_winter",
    "spring",
    "district_long",
    "ipl",
    "end",
];
/// The year in careers saved as version 1.
const STEPS_1: [&str; 21] = [
    "summer",
    "away_summer",
    "district",
    "trials",
    "away_autumn",
    "u19",
    "camp",
    "state",
    "auction",
    "oneday",
    "ranji",
    "u19wc",
    "odis",
    "odiwc",
    "tests",
    "series",
    "worldcup",
    "away_winter",
    "spring",
    "ipl",
    "end",
];
const LOCAL: [&str; 3] = ["district", "district_od", "district_long"];
const YOUTH: [&str; 5] = ["u19", "u19_od", "u19_long", "u23_od", "u23_long"];
/// The competitions, and what they are called for an Indian.
const COMPS: [(&str, &str); 19] = [
    ("district", "District League"),
    ("district_od", ""),
    ("district_long", ""),
    ("u19", "State Under-19 T20 Cup"),
    ("u19_od", "Vinoo Mankad Trophy (Under-19)"),
    ("u19_long", "Cooch Behar Trophy (Under-19)"),
    ("u23_od", "State Under-23 One-Day Trophy"),
    ("u23_long", "C. K. Nayudu Trophy (Under-23)"),
    ("state", "Mushtaq Ali Trophy"),
    ("oneday", "Vijay Hazare Trophy"),
    ("ranji", "Ranji Trophy"),
    ("u19wc", "Under-19 World Cup"),
    ("odis", "ODI series"),
    ("odiwc", "ODI World Cup"),
    ("tests", "Test series"),
    ("series", "T20 series"),
    ("worldcup", "T20 World Cup"),
    ("ipl", "IPL"),
    ("abroad", "Leagues abroad"),
];
/// `labels`: the order in which the page is given their names.
const LABELS: [&str; 19] = [
    "district",
    "u19",
    "u19_od",
    "u19_long",
    "u23_od",
    "u23_long",
    "state",
    "u19wc",
    "oneday",
    "ranji",
    "odis",
    "odiwc",
    "tests",
    "series",
    "worldcup",
    "ipl",
    "abroad",
    "district_od",
    "district_long",
];
const FOR_INDIA: [&str; 5] = ["odis", "odiwc", "tests", "series", "worldcup"];
const TRAIN: [&str; 3] = ["summer", "camp", "spring"];
/// How a career's figures are added up (`BOOKS`).
const BOOKS: [(&str, &[&str]); 4] = [
    ("T20", &["state", "ipl", "abroad", "series", "worldcup"]),
    ("List A", &["oneday", "odis", "odiwc"]),
    ("First-class", &["ranji", "tests"]),
    (
        "Local and youth",
        &[
            "district",
            "district_od",
            "district_long",
            "u19",
            "u19_od",
            "u19_long",
            "u23_od",
            "u23_long",
            "u19wc",
        ],
    ),
];

/// The format of a competition (`FORMAT`).
pub fn format_of(comp: &str) -> Fmt {
    match comp {
        "district_od" | "u19_od" | "u23_od" | "oneday" | "odis" | "odiwc" => Fmt::Odi,
        "district_long" | "u19_long" | "u23_long" | "ranji" | "tests" => Fmt::Test,
        _ => Fmt::T20,
    }
}

/// The formats, in the order in which the selectors go through them.
const FORMATS: [Fmt; 3] = [Fmt::T20, Fmt::Odi, Fmt::Test];
/// the newest season of a country's league a career can start in
const LAST_START: i64 = 2025;

/// The days on which a squad for his country is named, and what it is for (`PICKS`); with tours only those of the World
/// Cups are kept (`CUP_OF`).
fn pick_for(k: &str, touring: bool) -> Option<&'static str> {
    Some(match (k, touring) {
        ("pick_odi", false) => "odis",
        ("pick_odi", true) => "odiwc",
        ("pick_test", _) => "tests",
        ("pick_t20", false) => "series",
        ("pick_t20", true) => "worldcup",
        _ => return None,
    })
}

/// A series of a tour (`LEGS`): the tour, and the format.
fn leg_of(k: &str) -> Option<(&str, Fmt)> {
    let (t, fmt) = k.split_once('_')?;
    let fmt = FORMATS.into_iter().find(|f| f.name() == fmt)?;
    tours::TOURS.contains(&t).then_some((t, fmt))
}

/// The competition of a step (`comp`): a series of a tour is "tests", "odis" or "series".
fn comp_of(k: &str) -> &str {
    match leg_of(k) {
        Some((_, Fmt::Odi)) => "odis",
        Some((_, Fmt::Test)) => "tests",
        Some((_, Fmt::T20)) => "series",
        None => k,
    }
}

/// `starts`: the seasons a career can start in, the newest first: for an Indian every season there are squads for, abroad
/// every one of his country's league.
pub fn starts(data: &Data, nation: &str) -> Vec<String> {
    if nation != "India" {
        let first = home_league::first_year(data, nation);
        return (first..=LAST_START).rev().map(label_of).collect();
    }
    let last = start_seasons(data).into_iter().max().unwrap_or_default();
    let mut past: Vec<String> = presets(data)
        .iter()
        .map(|x| s(&x["season"]))
        .filter(|x| *x != last)
        .collect();
    past.sort();
    past.dedup();
    std::iter::once(last).chain(past.into_iter().rev()).collect()
}

fn india_words(fmt: Fmt) -> &'static str {
    match fmt {
        Fmt::T20 => "T20",
        Fmt::Odi => "ODI",
        Fmt::Test => "Test",
    }
}

pub(crate) fn format_words(fmt: Fmt) -> &'static str {
    match fmt {
        Fmt::T20 => "T20",
        Fmt::Odi => "one-day",
        Fmt::Test => "four-day",
    }
}

fn local(k: &str) -> bool {
    LOCAL.contains(&k)
}

fn youth(k: &str) -> bool {
    YOUTH.contains(&k)
}

/// How many sides the local and youth one-day and longer competitions have (`SIDES_IN`).
fn sides_in(k: &str) -> Option<usize> {
    match k {
        "district_od" => Some(6),
        "district_long" => Some(5),
        "u19_od" => Some(10),
        "u19_long" | "u23_od" | "u23_long" => Some(8),
        _ => None,
    }
}

/// One-day and longer cricket below India (`AT_HOME`).
fn at_home(k: &str) -> bool {
    sides_in(k).is_some() || k == "oneday" || k == "ranji"
}

/// Days of a match (`DAYS`).
fn days(k: &str) -> i64 {
    if k == "district_long" { 2 } else { 4 }
}

/// What a match counts for in what he learns, how high he may go and his injuries.
pub(crate) fn share(k: &str) -> f64 {
    if sides_in(k).is_some() { SHARE } else { 1.0 }
}

/// Matches of a round robin.
fn round(n: i64) -> i64 {
    n * (n - 1) / 2
}

/// Matches of two groups, once each.
fn two_groups(n: i64) -> i64 {
    round((n + 1) / 2) + round(n / 2)
}

/// Matches in a series, before there were tours (`SERIES`).
fn series_of(k: &str) -> Option<i64> {
    match k {
        "odis" | "tests" => Some(3),
        "series" => Some(5),
        _ => None,
    }
}

/// about what a side plays at a World Cup, for a man who is injured when its squad is named
const CUP_MATCHES: i64 = 7;

/// The level of cricket (`STANDARD`).
fn standard(k: &str) -> f64 {
    match k {
        "district" | "district_od" | "district_long" => 27.0,
        "u19" | "u19_od" | "u19_long" => 37.0,
        "u23_od" | "u23_long" => pathway::U23_STATE.0,
        "state" | "oneday" | "ranji" => 48.0,
        "u19wc" => 50.0,
        "odiwc" | "worldcup" => 77.0,
        "ipl" => 69.0,
        "abroad" => 67.0,
        _ => 76.0,
    }
}

/// Which captaincy goes with a competition (`SIDE_OF`).
fn side_of(k: &str) -> Option<&'static str> {
    match k {
        "state" | "oneday" | "ranji" => Some("state"),
        "ipl" => Some("ipl"),
        "tests" | "odis" | "odiwc" | "series" | "worldcup" => Some("india"),
        _ => None,
    }
}

/// STATE_ENTRY in a country whose league has a few sides, each full of good men
const HOME_ENTRY: f64 = 0.25;
/// Of a bowler, against the side's bowlers as they are in the format: at home elsewhere (`BOWL_HOME`), and in an Indian
/// state (`BOWL_STATE`).
fn bowl_entry(fmt: Fmt, foreign: bool) -> f64 {
    match (fmt, foreign) {
        (Fmt::Test, _) => 0.65,
        (_, true) => 0.0,
        (_, false) => 0.5,
    }
}
/// and to keep his place, where the weakest is too low a bar (`BOWL_STAY`)
fn bowl_stay(fmt: Fmt) -> f64 {
    if fmt == Fmt::Test { 0.4 } else { 0.0 }
}
pub const START_AGE: i64 = 16;
/// he may retire from this age; nobody plays on after this one
const STOP_AGE: i64 = 26;
const LAST_AGE: i64 = 41;
/// the friend goes to the state side at this level
const FRIEND_UP: f64 = 41.0;
const U19_AGE: i64 = 19;
const U23_AGE: i64 = 22;
/// what a match of the local and youth one-day and longer cricket teaches him, against a T20
const SHARE: f64 = 0.2;
/// the first innings of a two-day match
const FIRST_OVERS: i64 = 80;
/// or a state debut
const IPL_AGE: i64 = 19;
/// how many of each kind the national selectors have on their list (`LISTED`)
fn listed(group: &str) -> usize {
    match group {
        "wk" => 6,
        "bat" => 14,
        "ar" => 10,
        _ => 16,
    }
}
/// what a series of a tour counts for in how high he may go: there are many a year
const TOUR_CEILING: f64 = 1.0 / 3.0;
/// what sitting out a series leaves of the risk of an injury
const REST_RISK: f64 = 0.9;
/// of a career's rating, for a match for his country
const INDIA_POINTS: f64 = 0.12;
/// the oldest man India picks; the fast bowlers a squad has at least
const INDIA_AGE: i64 = 37;
const PACE_BOWLERS: usize = 3;
/// to get into a squad he must be thought better than this share of its men of his kind
const STATE_ENTRY: f64 = 0.5;
/// men of a foreign league who enter the IPL auction each year
const HOME_NAMES: usize = 4;
const SHORTLIST: f64 = 0.35;
const NOTICED: usize = 60;
/// states a year that would take a man from outside who has no place at home, and what he must be better than
const LOOKING: usize = 2;
/// states a year that would ask for a man who sits on the bench of his own
const ASKING: usize = 8;
/// the most a new captain trusts him
const NEW_TRUST: f64 = 55.0;
/// a season on the bench: at most this share of so many matches, for a man of this age
const BENCH: f64 = 0.2;
const BENCH_MIN: i64 = 8;
const BENCH_AGE: i64 = 18;
/// the last year of the data (`matches_of`)
const DATA_END: i64 = 2026;
const MOVE_ENTRY: f64 = 0.9;
/// the one-day trophy: groups, and states in each
const ONE_DAY: (i64, i64) = (2, 8);
/// abroad, a one-day cup of more sides than this has two groups
const ONE_LEAGUE: i64 = 9;
/// the Ranji Trophy: the states of his group
const RANJI: i64 = 8;
/// a match over days is worth this much of its runs, against a T20
const LONG_MARK: f64 = 0.3;
/// he must be thought one of the best six of the squad to lead it; below this trust he loses it
const LEAD_BEST: usize = 6;
const LEAD_LOST: f64 = 38.0;
/// matches in a row a man given his chance gets
const CHANCE: i64 = 3;
/// his last matches; the most they are worth, in runs a match
const FORM_N: usize = 8;
const FORM_MAX: f64 = 1.5;
/// his results by format: the matches looked at, levels for a run a match, the most
const RECORD_N: usize = 60;
const RECORD: f64 = 0.8;
const RECORD_MAX: f64 = 5.0;
/// what full trust is worth, in runs a match
const TRUST_MAX: f64 = 0.6;
const U19_TEAMS: usize = 12;
const U19_GROUPS: i64 = 2;
/// with this many sides an Under-19 or Under-23 competition has two groups
const YOUTH_GROUPS: i64 = 8;
/// a state's squad is full
const FULL: usize = 22;

fn pace_of(id: &str) -> Option<f64> {
    match id {
        "fast" => Some(1.35),
        "normal" => Some(1.0),
        "slow" => Some(0.75),
        _ => None,
    }
}

/// What "do as the captain asks" means by format: runs a ball for an attack, too slow for one, tight bowling, loose
/// bowling, and the balls a careful innings has to last (`PLAN_RATES`).
fn plan_rates(fmt: Fmt) -> (f64, f64, f64, f64, i64) {
    match fmt {
        Fmt::T20 => (1.3, 0.9, 1.3, 1.8, 12),
        Fmt::Odi => (1.1, 0.75, 0.9, 1.2, 20),
        Fmt::Test => (0.7, 0.45, 0.45, 0.7, 40),
    }
}

/// To lead a side: from this age, matches, trust (`LEAD`).
fn lead_rule(side: &str) -> (i64, i64, f64) {
    match side {
        "state" => (21, 18, 68.0),
        "ipl" => (24, 35, 72.0),
        _ => (25, 60, 75.0),
    }
}

fn role_words(group: &str) -> &'static str {
    match group {
        "wk" => "keepers",
        "bat" => "batters",
        "ar" => "all-rounders",
        _ => "bowlers",
    }
}

/// `group_of`: what he is picked as.
pub(crate) fn group_of(p: &Player, fmt: Fmt) -> &'static str {
    let overs = p.bowl_overs_per_match
        / match fmt {
            Fmt::T20 => 1.0,
            Fmt::Odi => 2.2,
            Fmt::Test => 4.5,
        };
    if p.keeper {
        "wk"
    } else if overs >= 3.0 && p.bat_role != "middle" {
        "bowl"
    } else if overs >= 1.5 {
        "ar"
    } else {
        "bat"
    }
}

/// `pathway_nth`
fn nth(n: usize) -> String {
    let end = match (n % 100, n % 10) {
        (10..=13, _) => "th",
        (_, 1) => "st",
        (_, 2) => "nd",
        (_, 3) => "rd",
        _ => "th",
    };
    format!("{n}{end}")
}

/// A man to be judged: one of the world's, by id, or somebody who is in none of its squads.
pub(crate) enum Who {
    Id(String),
    Man(Box<Player>),
}

/// A man as the selectors see him.
#[derive(Clone)]
pub(crate) struct Row {
    pub id: String,
    pub name: String,
    pub group: &'static str,
    /// runs a match
    pub value: f64,
    /// what his batting and his bowling are worth of it
    parts: (f64, f64),
    /// in his country's squad: is he in its best XI, and what an all-rounder is the cover for
    xi: bool,
    cover: Option<&'static str>,
    p: Player,
}

/// A man in a queue.
struct Stood {
    id: String,
    name: String,
    value: f64,
}

/// A queue a man stands in (`ways`): the men, the best first, with him among them at `at`.
struct Way {
    group: &'static str,
    men: Vec<Stood>,
    at: usize,
    value: f64,
    /// he has a place already, and stays while he is about as good
    stays: bool,
    /// by how much he is better than the man he has to be better than (`_margin`), and that man
    margin: f64,
    bar: Option<usize>,
}

impl Way {
    fn new(group: &'static str, him: &Row, value: f64, others: Vec<Stood>) -> Way {
        let me = Stood {
            id: him.id.clone(),
            name: him.name.clone(),
            value,
        };
        let mut men: Vec<Stood> = std::iter::once(me).chain(others).collect();
        sort_by_key_f(&mut men, |r| -r.value);
        let at = men.iter().position(|r| r.id == him.id).expect("he is among them");
        Way {
            group,
            men,
            at,
            value,
            stays: false,
            margin: 0.0,
            bar: None,
        }
    }

    /// `_margin`. stay: better than more of them than that, to keep a place.
    fn weigh(&mut self, already: bool, entry: f64, stay: f64) {
        self.stays = already;
        // the others, the weakest first
        let others: Vec<usize> = (0..self.men.len()).rev().filter(|i| *i != self.at).collect();
        if others.is_empty() {
            (self.margin, self.bar) = (self.value + 7.0, None);
            return;
        }
        let bar = others[(others.len() as f64 * if already { stay } else { entry }) as usize];
        self.margin = self.value - self.men[bar].value + if already { 0.3 } else { 0.0 };
        self.bar = Some(bar);
    }

    fn good(&self) -> bool {
        if self.stays {
            self.margin >= -1e-9
        } else {
            self.margin > 0.0
        }
    }

    /// `_queue`: who is just ahead of him, and, when he is not picked, the man he had to be better than and by how much he
    /// missed.
    fn queue(&self, ok: bool) -> Value {
        let ahead: Vec<Value> = self.men[self.at.saturating_sub(2)..self.at]
            .iter()
            .rev()
            .map(|r| json!({"name": r.name, "gap": py::round(r.value - self.value, 1)}))
            .collect();
        let mut out = json!({"ahead": ahead});
        if let Some(bar) = self.bar.filter(|_| !ok).map(|i| &self.men[i]) {
            out["bar"] = json!({"name": bar.name, "gap": py::round(py::max2(0.0, bar.value - self.value), 1)});
        }
        out
    }
}

/// `ways`: the queues a man stands in: that of his kind, and for an all-rounder also the batters', on his batting alone,
/// and the bowlers', on his bowling alone, as if he bowled as much as they do.
fn ways<'a>(rows: impl IntoIterator<Item = &'a Row>, mine: &Row) -> Vec<Way> {
    let rows: Vec<&Row> = rows.into_iter().filter(|r| r.id != mine.id).collect();
    let of = |g: &str| rows.iter().copied().filter(|r| r.group == g).collect::<Vec<&Row>>();
    let stood = |r: &Row, value: f64| Stood {
        id: r.id.clone(),
        name: r.name.clone(),
        value,
    };
    let its = of(mine.group).into_iter().map(|r| stood(r, r.value)).collect();
    let mut out = vec![Way::new(mine.group, mine, mine.value, its)];
    if mine.group != "ar" {
        return out;
    }
    let batters = of("bat");
    if !batters.is_empty() {
        let its = batters.into_iter().map(|r| stood(r, py::round(r.parts.0, 2))).collect();
        out.push(Way::new("bat", mine, py::round(mine.parts.0, 2), its));
    }
    let bowlers = of("bowl");
    if !bowlers.is_empty() {
        let overs = median(bowlers.iter().map(|r| r.p.bowl_overs_per_match).collect());
        let me = mine.parts.1 * (overs / py::max2(mine.p.bowl_overs_per_match, 0.1));
        let its = bowlers.into_iter().map(|r| stood(r, py::round(r.parts.1, 2))).collect();
        out.push(Way::new("bowl", mine, py::round(me, 2), its));
    }
    out
}

/// `statistics.median`
fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(f64::total_cmp);
    let n = v.len();
    if n % 2 == 1 {
        v[n / 2]
    } else {
        (v[n / 2 - 1] + v[n / 2]) / 2.0
    }
}

/// What a squad asks of him (`best_way`): to get in he must be better than this share of its men of his kind, and to stay
/// than this one.
#[derive(Clone, Copy)]
struct Bar {
    entry: f64,
    stay: f64,
}
const ORDINARY: Bar = Bar {
    entry: STATE_ENTRY,
    stay: 0.0,
};

/// `best_way`: the queue in which he is nearest to a place, or furthest past it, and whether he is worth one: better than
/// the squad's weakest men of the kind (to stay: about as good; that is for the queue of his kind, and the one he was
/// picked from, held).
fn best_way(rows: &[Row], mine: &Row, already: bool, ask: Bar, held: Option<&str>) -> (Way, bool) {
    let mut all = ways(rows, mine);
    for w in &mut all {
        let his = w.group == mine.group || Some(w.group) == held;
        w.weigh(already && his, ask.entry, ask.stay);
    }
    let way = py::max_by_key(all, |w| (w.good(), w.margin)).expect("his own kind");
    let ok = way.good();
    (way, ok)
}

/// The queue he is highest in.
fn first_of(all: &[Way]) -> &Way {
    all.iter().min_by_key(|w| w.at).expect("his own kind")
}

/// `_places`: his place in the queue that counts, and in the others.
fn places(all: &[Way], main: &Way) -> Value {
    let others: Vec<Value> = all
        .iter()
        .filter(|w| w.group != main.group)
        .map(|w| json!({"group": role_words(w.group), "rank": w.at + 1, "of": w.men.len()}))
        .collect();
    json!({"kind": main.group, "group": role_words(main.group), "rank": main.at + 1, "of": main.men.len(), "ways": others})
}

/// `{**a, **b}`
fn joined_up(mut a: Value, b: Value) -> Value {
    if let Value::Object(b) = b {
        for (k, v) in b {
            a[k] = v;
        }
    }
    a
}

/// `shortlist`: the best of each kind (never only the best forty: they could all be batters), and he.
fn shortlist(all: &[Row]) -> Vec<&Row> {
    let mut most: HashMap<&str, usize> = HashMap::new();
    let mut rows = Vec::new();
    for r in all {
        let left = most.entry(r.group).or_insert_with(|| listed(r.group));
        if *left > 0 || r.id == ME {
            *left = left.saturating_sub(1);
            rows.push(r);
        }
    }
    rows
}

fn him_in(rows: &[Row]) -> &Row {
    rows.iter().find(|r| r.id == ME).expect("he is among them")
}

/// `_and`
fn and(words: &[String]) -> String {
    match words {
        [] => String::new(),
        [one] => one.clone(),
        [some @ .., last] => format!("{} and {last}", some.join(", ")),
    }
}

/// As whom a man is looked at (`in_format`).
#[derive(Clone, Copy, PartialEq)]
enum By {
    /// as good as he is
    Truth,
    /// as his selectors think
    Selectors,
    /// for the XI of his next match, which he misses while injured or away
    Captain,
}

/// What his country's squad is named for (`name_squad`): n matches from a step of the year on, which starts in `ahead`
/// matches' time. quiet: a man who was not in the last one and is not in this is no news.
struct Naming<'a> {
    what: &'a str,
    n: i64,
    step: &'a str,
    ahead: i64,
    quiet: bool,
}

/// What he did in a match he played in.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Did {
    /// runs, balls, out, fours, sixes
    bat: Vec<[i64; 5]>,
    /// wickets, runs, balls
    bowl: Vec<[i64; 3]>,
    ct: i64,
    pom: bool,
    /// in runs against an ordinary man's match
    mark: f64,
    trust: f64,
}

/// A match of his side.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Played {
    s: String,
    c: String,
    no: i64,
    stage: String,
    team: String,
    opp: String,
    won: bool,
    text: String,
    #[serde(rename = "in")]
    was_in: bool,
    /// the series of a tour (`LEGS`)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    leg: Option<String>,
    /// a league abroad
    #[serde(default, skip_serializing_if = "Option::is_none")]
    league: Option<String>,
    /// he was with this country
    #[serde(default, skip_serializing_if = "Option::is_none")]
    away: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    hurt: Option<String>,
    #[serde(flatten)]
    did: Option<Did>,
}

/// His figures in a competition.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Total {
    pub m: i64,
    won: i64,
    pom: i64,
    inns: i64,
    no: i64,
    pub runs: i64,
    balls: i64,
    fours: i64,
    sixes: i64,
    pub f50: i64,
    pub f100: i64,
    hs: i64,
    hs_no: bool,
    /// (balls)
    overs: i64,
    conc: i64,
    pub w: i64,
    best: (i64, i64),
    w4: i64,
    w5: i64,
    ct: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct News {
    season: String,
    age: i64,
    text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    big: bool,
}

/// The competition being played (`event`).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Open {
    pub comp: String,
    pub played: i64,
    /// the matches of his side that are counted
    seen: Vec<i64>,
    pub team: Option<String>,
    pub label: String,
    seed: u32,
    mine: Vec<Played>,
    pub next: Value,
    table: Value,
    /// the series of a tour (`LEGS`)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub leg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    teams: Option<Vec<String>>,
    pub total: i64,
    /// a league abroad
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub league: Option<String>,
    /// who is with his country on which days of a competition at home (`internationals`)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    gone: Option<Vec<Value>>,
}

impl Open {
    /// `key_of`: what tells a competition, or a leg of a tour, from the others of its year.
    pub fn key(&self) -> String {
        let league = self.league.as_deref().unwrap_or_default();
        format!("{league}{}", self.leg.as_ref().unwrap_or(&self.comp))
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Best {
    bat: Vec<Played>,
    bowl: Vec<Played>,
}

/// The men of a made-up side.
type Men = Arc<Vec<Man>>;
/// What the sides at hand were made for.
type SidesOf = (i64, usize, String);

/// The cards of a competition so far, by match number.
pub type Cards = IndexMap<i64, Card>;

/// The side that would play him, and the formats it would play him in.
type Taker = Option<(String, Vec<Fmt>)>;

/// A state: its name, how good its squad is thought to be, and whether he would get a place in it.
type Side = (String, f64, bool);

pub struct PlayerCareer {
    pub seed: i64,
    pace: String,
    pub state: String,
    pub(crate) club: String,
    step: usize,
    pub event: Option<Open>,
    pub(crate) trust: f64,
    /// his last matches, in runs against an ordinary man's
    pub(crate) form: Vec<f64>,
    /// matches he is sure of
    pub(crate) owe: i64,
    log: Vec<Played>,
    pub(crate) totals: IndexMap<String, Total>,
    news: Vec<News>,
    report: Value,
    pub(crate) work: f64,
    pub(crate) clubs: Clubs,
    u19: bool,
    pub(crate) picked: Map<String, Value>,
    history: Vec<Value>,
    pub(crate) flags: Map<String, Value>,
    pub over: Value,
    pub name: String,
    pub nation: String,
    pub(crate) life: Life,
    best: Best,
    pub world: StateCareer,
    /// the year's Under-19 sides
    u19_sides: RefCell<(i64, HashMap<String, Men>)>,
    /// (year, step, state) -> the states as places to go
    sides: RefCell<Option<(SidesOf, Vec<Side>)>>,
    /// (year, step, state) -> the side that would play him (`taker`)
    asking: RefCell<Option<(SidesOf, Taker)>>,
    /// judged with a newcomer's trust (`would_play`)
    as_new: Cell<bool>,
    /// the other national sides, once they are asked for
    nations: RefCell<Option<Nations>>,
    /// is his country playing on the day of the match at home?
    away: bool,
}

/// How a career as one player starts.
pub struct StartPlayer {
    pub me: Man,
    pub state: String,
    pub season: Option<String>,
    pub seed: i64,
    pub pace: String,
    pub age: i64,
    /// a later career may start with the state side
    pub at_state: bool,
    pub world: Option<StateCareer>,
    pub nation: String,
}

impl PlayerCareer {
    pub fn new(data: &Data, a: StartPlayer) -> Result<PlayerCareer, String> {
        pace_of(&a.pace).ok_or("Unknown pace.")?;
        if a.nation != "India" && league_of(&a.nation).is_none() {
            return Err("Unknown country.".into());
        }
        let (began, given) = (starts(data, &a.nation), a.world.is_some());
        let season = a.season.filter(|x| !x.is_empty());
        if season.as_ref().is_some_and(|x| given || !began.contains(x)) {
            return Err(format!("A career for {} can start in: {}.", a.nation, began.join(", ")));
        }
        let season = season.unwrap_or_else(|| began[0].clone());
        let name = a.me.name.clone();
        let mut world = match a.world {
            Some(w) => w,
            None if a.nation == "India" => {
                let start = crate::career::Start {
                    league: String::new(),
                    season: season.clone(),
                    user: None,
                    mega_every: 1,
                    seed: a.seed,
                    name: Some(name.clone()),
                    knowledge: None,
                };
                StateCareer::new(data, &start, true, false)?
            }
            None => StateCareer::home(data, &a.nation, a.seed, Some(&name), year_of(&season))?,
        };
        if !world.club.franchises.contains(&a.state) {
            return Err("Choose a side.".into());
        }
        if season != began[0] && !given {
            if a.nation == "India" {
                world.add_internationals(data);
            } else {
                world.add_home_internationals(data);
            }
        }
        // a world goes on: its national sides too
        let nations = world.nations.take().map(|n| Nations::from_json(&n));
        let year = world.club.year;
        let foreign = a.nation != "India";
        let mut rec = crate::career::Rec::new(data, ME, ME, year, foreign);
        (rec.name, rec.nation, rec.born) = (name.clone(), a.nation.clone(), year - a.age);
        (rec.refs, rec.cap_year) = (Default::default(), None);
        let mut me = a.me;
        me.nation = a.nation.clone();
        (rec.made, rec.look) = (Some(Box::new(me)), Some(Value::Null));
        world.players.insert(ME.into(), rec);
        world.club.draw_form(data, &mut world.players);
        let mut c = PlayerCareer {
            seed: a.seed,
            pace: a.pace,
            state: a.state,
            club: String::new(),
            step: 0,
            event: None,
            trust: 50.0,
            form: Vec::new(),
            owe: 0,
            log: Vec::new(),
            totals: IndexMap::new(),
            news: Vec::new(),
            report: Value::Null,
            work: 0.0,
            clubs: Clubs::new(),
            u19: false,
            picked: Map::new(),
            history: Vec::new(),
            flags: Map::new(),
            over: Value::Null,
            name,
            nation: a.nation,
            life: Life::default(),
            best: Best::default(),
            world,
            u19_sides: RefCell::default(),
            sides: RefCell::default(),
            asking: RefCell::default(),
            as_new: Cell::default(),
            nations: RefCell::new(nations),
            away: false,
        };
        c.new_club(data, "district", "club");
        let place = if c.club == c.state {
            String::new()
        } else {
            format!(" in {}", c.state)
        };
        c.say(format!("{}, {}, joins {}{place}.", c.name, a.age, c.club), false);
        c.life_start(data);
        c.long_sides(data);
        if a.at_state {
            c.world.club.squads[&c.state].insert(ME.into(), 0);
            c.owe = CHANCE;
            c.first_squad();
        }
        Ok(c)
    }

    /// The local sides below his state, and his among them.
    fn new_club(&mut self, data: &Data, clubs: &str, club: &str) {
        let names = self.names(data, &self.state);
        self.clubs = pathway::district(
            &mut self.rng(clubs),
            &refs(&names),
            self.year(),
            &self.nation,
            &self.state,
        );
        let all: Vec<String> = self.clubs.keys().cloned().collect();
        self.club = self.rng(club).choice(&all).expect("a club").clone();
    }

    fn first_squad(&mut self) {
        let text = format!("Picked in the {} squad for the first time.", self.state);
        self.mark("state_squad", text);
    }

    // ---------------------------------------------------------------- his level
    /// `level`: the level he plays at, his age counted (at another age: with what he has learned so far).
    fn level(&self, data: &Data, age: i64) -> f64 {
        overall_of(self.me(), &growth::now(data, self.me(), age))
    }

    /// `_aged`: what age has taken off his level, in all and since last year; null while it takes nothing.
    fn aged(&self, data: &Data) -> Value {
        let (age, at) = (self.age(), |a| self.level(data, a));
        let (year, all) = (at(age - 1) - at(age), overall(self.me()) - at(age));
        if age <= growth::PEAK || !(all >= 0.5 || year >= 0.5) {
            return Value::Null;
        }
        let year = if year > 0.0 {
            py::round(year, 1).into()
        } else {
            json!(0)
        };
        json!({"year": year, "all": py::round(all, 1)})
    }

    fn best_level(&mut self, data: &Data) {
        let was = self.flags.get("peak").and_then(Value::as_f64).unwrap_or(0.0);
        let best = py::max2(self.level(data, self.age()), was);
        self.flags.insert("peak".into(), py::round(best, 1).into());
    }

    // ---------------------------------------------------------------- small things
    pub fn rec(&self) -> &crate::career::Rec {
        &self.world.players[ME]
    }

    fn rec_mut(&mut self) -> &mut crate::career::Rec {
        &mut self.world.players[ME]
    }

    pub fn me(&self) -> &Man {
        self.rec().made.as_deref().expect("a created player")
    }

    pub(crate) fn me_mut(&mut self) -> &mut Man {
        self.rec_mut().made.as_deref_mut().expect("a created player")
    }

    /// The look drawn for him, and his face (null: as it is).
    pub fn set_look(&mut self, look: Value, face: Option<String>) {
        self.rec_mut().look = Some(look);
        if let Some(f) = face {
            self.me_mut().face = f;
        }
    }

    pub fn age(&self) -> i64 {
        self.world.club.age(self.rec())
    }

    pub fn year(&self) -> i64 {
        self.world.club.year
    }

    pub(crate) fn ipl(&self) -> &crate::career::Club {
        self.world.ipl.as_ref().expect("the IPL alongside")
    }

    /// `_rng(*key)`: key: its parts with "|" between them.
    pub(crate) fn rng(&self, key: &str) -> PyRandom {
        PyRandom::from_int(i64::from(py::crc32(&format!("{}|pc|{key}", self.seed))))
    }

    fn names(&self, data: &Data, st: &str) -> Vec<String> {
        if self.foreign() {
            return pathway::nation_names(data, &self.nation);
        }
        let ps = &self.world.players;
        let full = |n: &&String| n.contains(' ');
        let squad = self.world.club.squads[st].keys().filter(|p| *p != ME);
        let mut out: Vec<String> = squad.map(|p| &ps[p].name).filter(full).cloned().collect();
        if out.len() < 6 {
            let indian = ps.values().filter(|r| r.nation == "India" || r.nation.is_empty());
            out = indian.map(|r| &r.name).filter(full).cloned().collect();
        }
        out.sort();
        out
    }

    pub(crate) fn baseline(&self, data: &Data, fmt: Fmt, comp: &str) -> Arc<Vec<BaselineRates>> {
        data.baseline(fmt, comp, self.world.cond_year(data))
            .unwrap_or_else(|e| panic!("{e}"))
    }

    fn base(&self, data: &Data, fmt: Fmt) -> Arc<Vec<BaselineRates>> {
        let comp = match fmt {
            Fmt::T20 => self.world.club.league.as_str(),
            _ => fmt.name(),
        };
        self.baseline(data, fmt, comp)
    }

    /// Not Indian: his country's league is what the states are to an Indian (home_league.rs).
    pub(crate) fn foreign(&self) -> bool {
        self.nation != "India"
    }

    /// The competition's name in his country, and in his part of it (`labels`).
    pub(crate) fn label(&self, k: &str) -> String {
        let league = local_sides::league(&self.nation, &self.state);
        let place = league.rsplit_once(' ').map_or(league, |x| x.0); // "District League": the District One-Day Cup
        let text = match (k, home_league::longer(&self.nation)) {
            ("district", _) => league,
            ("district_od", _) => return format!("{place} One-Day Cup"),
            ("district_long", _) => return format!("{place} Two-Day League"),
            ("state", Some(_)) => self.world.club.league_label.as_str(),
            ("oneday", Some(x)) => x.one_day,
            ("ranji", Some(x)) => x.first_class,
            ("u19", Some(_)) => "Under-19 T20 Cup",
            ("u19_od", Some(_)) => "Under-19 One-Day Cup",
            ("u19_long", Some(_)) => "Under-19 Four-Day Cup",
            ("u23_od", Some(_)) => "Under-23 One-Day Cup",
            ("u23_long", Some(_)) => "Under-23 Four-Day Cup",
            _ => COMPS.iter().find(|c| c.0 == k).map_or(k, |c| c.1),
        };
        text.into()
    }

    /// `locals`: the men of a state side he competes with: all but its overseas men, where there are any.
    pub(crate) fn locals(&self, side: &str) -> Vec<String> {
        let away: HashSet<&String> = self.world.home.iter().flat_map(|h| &h.away).collect();
        let squad = self.world.club.squads[side].keys();
        squad.filter(|p| !away.contains(p)).cloned().collect()
    }

    fn standard(&self, k: &str) -> f64 {
        if self.foreign() && ["state", "oneday", "ranji"].contains(&k) {
            home_league::standard(&self.world.club.league)
        } else {
            standard(k)
        }
    }

    pub(crate) fn say(&mut self, text: String, big: bool) {
        let (season, age) = (self.world.club.season_label.clone(), self.age());
        self.news.push(News { season, age, text, big });
        keep_last(&mut self.news, 400);
    }

    /// `mark`: a first in his career: said once.
    pub(crate) fn mark(&mut self, flag: &str, text: String) {
        if !self.flags.contains_key(flag) {
            let v = json!({"season": self.world.club.season_label, "age": self.age()});
            self.flags.insert(flag.into(), v);
            self.say(text, true);
        }
    }

    /// `nations`: his country's, as in "India's squad".
    fn whose(&self) -> String {
        format!("{}{}", self.nation, if self.nation.ends_with('s') { "'" } else { "'s" })
    }

    /// His IPL side.
    pub fn team(&self) -> Option<String> {
        self.world.ipl.as_ref()?.team_of(ME).cloned()
    }

    /// Has he left Indian cricket for the leagues abroad (abroad.rs)?
    pub(crate) fn abroad(&self) -> bool {
        self.flags.contains_key("abroad")
    }

    /// Is he in the state's T20 squad?
    pub(crate) fn in_state(&self) -> bool {
        self.world.club.squads[&self.state].contains_key(ME)
    }

    /// `place`: the side he was picked for in a format at the last trials: "state", "u23", "u19" or none. Until there are
    /// any, the squad he is in counts for them all.
    fn place(&self, fmt: Fmt) -> Option<&str> {
        if self.abroad() {
            return None;
        }
        let state = self.in_state().then_some("state");
        if fmt == Fmt::T20 {
            return state.or(self.u19.then_some("u19"));
        }
        match self.flags.get("place").and_then(|p| p.get(fmt.name())) {
            Some(p) => p.as_str(),
            None => state,
        }
    }

    /// `any_state`: is he a state player in any format?
    pub(crate) fn any_state(&self) -> bool {
        [Fmt::T20, Fmt::Odi, Fmt::Test]
            .iter()
            .any(|f| self.place(*f) == Some("state"))
    }

    /// `home`: his side in a format: his state, or, abroad, the side his franchise's men play longer cricket for.
    fn home(&self, fmt: Fmt) -> &str {
        if self.foreign() && fmt != Fmt::T20 {
            home_league::plays_for(&self.nation, &self.state)
        } else {
            &self.state
        }
    }

    /// `men_of`: the men a side has for a format, without him.
    fn men_of(&self, side: &str, fmt: Fmt) -> Vec<String> {
        let c = &self.world.club;
        let mut ids: Vec<String> = if fmt == Fmt::T20 || !self.foreign() {
            c.squads[side].keys().cloned().collect()
        } else {
            let own = self.flags.get("sides");
            let its = |p: &String, s: &str| {
                let own = own.and_then(|o| o.get(p)).and_then(Value::as_str);
                own.unwrap_or_else(|| home_league::plays_for(&self.nation, s)) == side
            };
            let of = |s: &String| self.locals(s).into_iter().filter(|p| its(p, s)).collect::<Vec<_>>();
            c.franchises.iter().flat_map(of).collect()
        };
        ids.retain(|p| p != ME);
        ids
    }

    /// `_long_sides`: who plays one-day and longer cricket for whom, this year.
    fn long_sides(&mut self, data: &Data) {
        if !self.foreign() {
            return;
        }
        let mut men = IndexMap::new();
        for s in &self.world.club.franchises {
            men.extend(self.locals(s).into_iter().filter(|p| p != ME).map(|p| (p, s.clone())));
        }
        let was = self.flags.get("sides").and_then(Value::as_object);
        let was = was.into_iter().flatten().map(|(p, x)| (p.clone(), s(x))).collect();
        let mut rng = self.rng(&format!("sides|{}", self.year()));
        let got = home_league::long_sides(data, &self.nation, self.year(), &men, &was, &mut rng);
        self.flags.insert("sides".into(), json!(got));
    }

    /// `squad_of`: a side's men for a format, with or without him.
    fn squad_of(&self, side: &str, fmt: Fmt) -> Vec<String> {
        let mut ids = self.men_of(side, fmt);
        if side == self.home(fmt) && self.place(fmt) == Some("state") {
            ids.push(ME.into());
        }
        ids
    }

    /// `_state_side`: a county's or province's men for one-day or four-day cricket. Made-up men fill a short squad.
    fn longer_side(&self, data: &Data, side: &str, fmt: Fmt) -> Vec<Player> {
        let ids = self.squad_of(side, fmt);
        let mut men: Vec<Player> = ids.iter().map(|p| self.format_man(data, p, fmt)).collect();
        let short = home_league::LONG_SQUAD.saturating_sub(men.len());
        let keeper = men.iter().any(|p| p.keeper);
        if short > 0 || !keeper {
            let year = self.year();
            let std = (self.standard("state") - 4.0, 4.0);
            let names = self.names(data, side);
            let mut rng = self.rng(&format!("longer|{year}|{side}"));
            let pid = format!("l{year}-{side}-");
            let more = pathway::side(&mut rng, &refs(&names), std, year, &pid, (20, 30), &self.nation);
            let mut more = pathway::players(data, &more.iter().collect::<Vec<_>>(), year, fmt);
            more.sort_by_key(|p| !(p.keeper && !keeper)); // the keeper first, when there is none
            more.truncate(short.max(1));
            men.extend(more);
        }
        men
    }

    /// Whether he has been in the state squad (a later career may start there).
    pub fn reached_state(&self) -> bool {
        self.flags.contains_key("state_squad")
    }

    /// Matches in these competitions.
    pub(crate) fn played(&self, comps: &[&str]) -> i64 {
        comps.iter().filter_map(|k| self.totals.get(*k)).map(|t| t.m).sum()
    }

    pub(crate) fn leave_ipl(&mut self) {
        if let Some(c) = &mut self.world.ipl {
            for q in c.squads.values_mut() {
                q.shift_remove(ME);
            }
            c.free.shift_remove(ME);
        }
    }

    // ---------------------------------------------------------------- what they think of him
    /// `value`: runs a match, as selectors count.
    fn value(&self, data: &Data, p: &Player, fmt: Fmt, base: &[BaselineRates]) -> f64 {
        let (bat, bowl) = self.parts(data, p, fmt, base);
        bat + bowl
    }

    /// `parts`: what his batting and his bowling are worth of it.
    fn parts(&self, data: &Data, p: &Player, fmt: Fmt, base: &[BaselineRates]) -> (f64, f64) {
        if fmt == Fmt::Test {
            test_selection::value(p, &base[0], None)
        } else {
            selection::value_parts(data, p, fmt, base)
        }
    }

    /// `all_round`: is he a batter who bowls? He may be picked on his batting alone, as he may be in a squad (`ways`).
    fn all_round(&self) -> bool {
        self.me().kind.main.iter().all(Option::is_some)
    }

    /// `_like_me`: a man with these skills in a format, used as he would be (`in_format`).
    fn like_me(&self, data: &Data, m: &Man, fmt: Fmt) -> Player {
        let p = growth::engine_player(data, m, fmt, None, None, ME, None);
        if fmt == Fmt::Test {
            growth::red_ball(p, m.kind.id)
        } else {
            p
        }
    }

    /// `in_format`: a man of the world in a one-day match or a Test, as good as he is or as others think.
    fn in_format(&self, data: &Data, pid: &str, fmt: Fmt, by: By) -> Player {
        let (c, r) = (&self.world.club, &self.world.players[pid]);
        let mut p = c.in_format(data, r, fmt);
        if by != By::Truth {
            let real = c.engine_player(data, r);
            let thought = match by {
                _ if pid != ME => c.seen_player(data, r),
                By::Captain => self.for_match(data),
                _ => self.judged(data),
            };
            let k = |side| ratio(&belief::level(&thought, side), &belief::level(&real, side));
            scale_indexes(&mut p, Some(&k(0)), Some(&k(1)), &[]);
            p.caps = if pid == ME {
                thought.caps
            } else {
                self.matches_of(data, pid, Fmt::T20)
            };
            (p.bat_conf, p.bowl_conf) = (thought.bat_conf, thought.bowl_conf);
            p.or_bat = pid == ME && self.all_round();
        }
        if pid == ME && fmt == Fmt::Test {
            p = growth::red_ball(p, self.me().kind.id);
        }
        p
    }

    /// `form_runs`: what his last matches are worth to him.
    fn form_runs(&self) -> f64 {
        let f = &self.form[self.form.len().saturating_sub(FORM_N)..];
        if f.is_empty() {
            return 0.0;
        }
        growth::clamp(0.25 * py::sum(f.iter().copied()) / FORM_N as f64, -FORM_MAX, FORM_MAX)
    }

    fn nudge(&self) -> f64 {
        let trust = if self.as_new.get() {
            py::min2(self.trust, NEW_TRUST)
        } else {
            self.trust
        };
        self.form_runs() + TRUST_MAX * (trust - 50.0) / 50.0
    }

    fn seen(&self, data: &Data) -> Player {
        self.world.club.seen_player(data, self.rec())
    }

    /// `judged`: him as his selectors see him today: their belief, his form and their trust.
    fn judged(&self, data: &Data) -> Player {
        let (mut p, d) = (self.seen(data), self.nudge());
        for (side, balls, sign) in [(0, 23.0, 1.0), (1, 28.0, -1.0)] {
            if let Some(w) = self.me().kind.main[side] {
                let k = 1.0 + sign * d * w / balls;
                let idx = if side == 0 { &mut p.bat } else { &mut p.bowl };
                idx.iter_mut().for_each(|m| m.runs *= k);
            }
        }
        (p.bat_conf, p.bowl_conf) = (0.8, 0.8);
        let worth = |k: &str| if local(k) || youth(k) { 0.3 } else { 1.0 };
        let played = py::sum(COMPS.iter().map(|(k, _)| self.played(&[k]) as f64 * worth(k)));
        p.caps = py::round_int(growth::SCHOOL as f64 + played);
        p
    }

    /// `owed`: is he sure of his place?
    fn owed(&self) -> bool {
        let home = || self.event.as_ref().is_some_and(|e| local(&e.comp));
        self.life.injury.is_none() && !self.away && (self.owe > 0 || self.due() || self.leads_now() || home())
    }

    /// `_due`: every man of a touring squad gets a match of a one-day or T20 series: the last one, if he has had none.
    fn due(&self) -> bool {
        self.event.as_ref().is_some_and(|e| {
            let last = e.mine.len() as i64 == e.total - 1;
            e.leg.is_some() && e.comp != "tests" && last && !e.mine.iter().any(|r| r.was_in)
        })
    }

    // ---------------------------------------------------------------- captaincy
    /// `leads_now`: is he the captain in the competition being played?
    pub fn leads_now(&self) -> bool {
        !self.away && self.leads_side_of_event()
    }

    fn leads_side_of_event(&self) -> bool {
        self.event.as_ref().is_some_and(|e| self.leads(side_of(&e.comp)))
    }

    fn leads(&self, side: Option<&str>) -> bool {
        side.is_some_and(|s| self.life.leads.iter().any(|x| x == s))
    }

    /// `may_lead`: would this side make him its captain: enough matches, trust, and a certain place in the XI.
    pub(crate) fn may_lead(&self, data: &Data, side: &str) -> bool {
        let (age, matches, trust) = lead_rule(side);
        let comps: Vec<&str> = COMPS.iter().map(|c| c.0).filter(|k| side_of(k) == Some(side)).collect();
        if self.leads(Some(side)) || self.age() < age || self.trust < trust || self.played(&comps) < matches {
            return false;
        }
        let best = |ids: &[String], fmt: Fmt| {
            let men = || ids.iter().cloned().map(Who::Id).collect();
            ids.iter().any(|i| i == ME) && self.rows(data, men(), fmt).iter().take(LEAD_BEST).any(|r| r.id == ME)
        };
        if side == "india" {
            // in any format whose squad he was last picked for
            return FORMATS
                .iter()
                .any(|f| best(&strings(self.picked.get(&squad_key(*f))), *f));
        }
        let ids: Vec<String> = match side {
            "state" if self.in_state() => self.world.club.squads[&self.state].keys().cloned().collect(),
            "ipl" => {
                let of = |t: String| self.ipl().squads[&t].keys().cloned().collect();
                self.team().map_or_else(Vec::new, of)
            }
            _ => Vec::new(),
        };
        best(&ids, Fmt::T20)
    }

    /// `leads_side`: is he the captain of the side he plays for in this part of the year?
    pub(crate) fn leads_side(&self) -> bool {
        self.leads(side_of(comp_of(self.key())))
    }

    pub(crate) fn side_name(&self, side: &str) -> String {
        match side {
            "state" => self.state.clone(),
            "ipl" => self.team().unwrap_or_else(|| "his IPL side".into()),
            _ => self.nation.clone(),
        }
    }

    /// `lose_lead`
    fn lose_lead(&mut self, side: &str, why: &str) {
        self.life.leads.retain(|x| x != side);
        self.say(format!("No longer captain of {}: {why}.", self.side_name(side)), true);
    }

    /// `_leads_check`: before a season: does he keep the captaincies he has?
    pub(crate) fn leads_check(&mut self) {
        for side in self.life.leads.clone() {
            let (led, team) = (self.life.lead_team.as_deref(), self.team());
            let now = RENAMES.iter().find(|x| Some(x.0) == led).map(|x| x.1);
            if side == "ipl" && team.is_some() && now == team.as_deref() {
                self.life.lead_team = team.clone(); // the same side under its new name
            }
            let gone = side == "state" && !self.in_state() || side == "ipl" && self.life.lead_team != team;
            if gone {
                self.life.leads.retain(|x| *x != side);
            } else if self.trust < LEAD_LOST {
                self.lose_lead(&side, "the results were not good enough");
            }
        }
    }

    /// `for_match`: what the captain has for his next match: him as judged, or, while he is injured or away with his
    /// country, nobody worth a place.
    fn for_match(&self, data: &Data) -> Player {
        let mut p = self.judged(data);
        if self.life.injury.is_some() || self.away {
            for m in &mut p.bat {
                (m.runs, m.wkt) = (m.runs * 0.2, m.wkt * 6.0);
            }
            for m in &mut p.bowl {
                (m.runs, m.wkt) = (m.runs * 4.0, m.wkt * 0.2);
            }
        }
        p
    }

    /// `rows`: men of a squad as the selectors see them, the best first. fmt other than T20: ids only.
    pub(crate) fn rows(&self, data: &Data, men: Vec<Who>, fmt: Fmt) -> Vec<Row> {
        let base = self.base(data, fmt);
        let row = |x: Who| {
            let p = match x {
                Who::Id(i) if fmt != Fmt::T20 => self.in_format(data, &i, fmt, By::Selectors),
                Who::Id(i) if i == ME => Player {
                    or_bat: self.all_round(),
                    ..self.judged(data)
                },
                Who::Id(i) => Player {
                    caps: self.matches_of(data, &i, Fmt::T20),
                    ..self.world.club.seen_player(data, &self.world.players[&i])
                },
                Who::Man(p) => *p,
            };
            let parts = self.parts(data, &p, fmt, &base);
            Row {
                id: p.id.clone(),
                name: p.name.clone(),
                group: group_of(&p, fmt),
                value: py::round(parts.0 + parts.1, 2),
                parts,
                xi: false,
                cover: None,
                p,
            }
        };
        let mut out: Vec<Row> = men.into_iter().map(row).collect();
        sort_by_key_f(&mut out, |r| -r.value);
        out
    }

    pub(crate) fn my_row(&self, data: &Data) -> Row {
        self.rows_of(data, &[ME.into()]).remove(0)
    }

    /// `card`: the selection card: his place among the men of his kind in the side he plays for or hopes for next, in the
    /// format of this part of the year.
    fn card(&self, data: &Data) -> Value {
        let k = self.key();
        let fmt = if local(k) || youth(k) || at_home(k) {
            format_of(k)
        } else {
            Fmt::T20
        };
        let (side, squad) = self.next_side(data, fmt);
        if squad.is_empty() {
            return Value::Null;
        }
        let hopes = fmt != Fmt::T20 && side == self.home(fmt) && self.place(fmt) != Some("state");
        let comp = match fmt {
            Fmt::T20 => "state",
            Fmt::Odi => "oneday",
            Fmt::Test => "ranji",
        };
        // with their country on the day of his next match
        let mut away: Vec<String> = Vec::new();
        let next = self.event.as_ref().filter(|e| e.comp == comp && truthy(Some(&e.next)));
        if let Some(e) = next.filter(|_| !hopes && side == self.home(fmt)) {
            let gone = self.men_away(int(&e.next["match_no"]));
            let id = |x: &Who| match x {
                Who::Id(i) if gone.contains(i) => Some(i.clone()),
                _ => None,
            };
            away = squad.iter().filter_map(id).collect();
            if squad.len() - away.len() < 11 {
                away.clear();
            }
        }
        let mut rows = if hopes {
            self.trial_rows(data, fmt)
        } else {
            let here = |x: &Who| !matches!(x, Who::Id(i) if away.contains(i));
            self.rows(data, squad.into_iter().filter(here).collect(), fmt)
        };
        let other = hopes && !self.is_bowler(data); // `trial_rows`: in T20 terms
        if fmt != Fmt::T20 && !other && !self.signed() {
            // as the captain will pick them
            for r in &mut rows {
                if self.world.players.contains_key(&r.id) {
                    r.p.caps = self.experience(data, &r.id, fmt);
                }
            }
        }
        let mut men: Vec<Player> = rows.iter().map(|r| r.p.clone()).collect();
        let by = if other { Fmt::T20 } else { fmt };
        let most = (fmt == Fmt::T20).then(|| self.limit(data, &side, &mut men)).flatten();
        let xi = selection::pick(data, &men, by, &self.base(data, by), most).unwrap_or_default();
        let ids: HashSet<&String> = xi.iter().map(|i| &rows[*i].id).collect();
        let all = ways(&rows, him_in(&rows));
        let main = first_of(&all);
        let mut out = joined_up(json!({"side": side, "fmt": format_words(fmt)}), places(&all, main));
        out["picked"] = main.men.iter().filter(|r| ids.contains(&r.id)).count().into();
        out["in"] = ids.iter().any(|i| *i == ME).into();
        out["squad"] = self.in_side(&side, fmt).into();
        let mut out = joined_up(out, main.queue(true));
        (out["help"], out["seen"]) = (self.helps(data, fmt), self.seen_balls(data));
        let mut names: Vec<&String> = away.iter().map(|i| &self.world.players[i].name).collect();
        names.sort();
        out["away"] = json!(names);
        out
    }

    fn seen_balls(&self, data: &Data) -> Value {
        let p = self.seen(data);
        let main = self.me().kind.main;
        let mut out = Map::new();
        for (i, (side, r)) in [("bat", &p.refs.bat), ("bowl", &p.refs.bowl)].into_iter().enumerate() {
            if main[i].is_some() {
                let n = r.as_ref().and_then(|r| r["seen_balls"].as_f64()).unwrap_or(0.0);
                out.insert(side.into(), py::round_int(n).into());
            }
        }
        out.into()
    }

    fn signed(&self) -> bool {
        self.deal().is_some_and(|d| truthy(Some(d)))
    }

    fn in_side(&self, side: &str, fmt: Fmt) -> bool {
        let place = self.place(fmt);
        self.signed()
            || self.team().is_some_and(|t| t == side)
            || side == self.club
            || (side == self.home(fmt) && place == Some("state"))
            || (side == format!("{} Under-19", self.state) && place == Some("u19"))
            || (side == format!("{} Under-23", self.state) && place == Some("u23"))
    }

    fn next_side(&self, data: &Data, fmt: Fmt) -> (String, Vec<Who>) {
        let him = || Who::Id(ME.into());
        let men = |ps: Vec<Player>| ps.into_iter().map(|p| Who::Man(Box::new(p))).chain([him()]).collect();
        let deal = self.deal().filter(|d| truthy(Some(d)));
        if let Some(d) = deal {
            return (s(&d["team"]), men(self.abroad_squad(data, d)));
        }
        if self.abroad() {
            return (String::new(), Vec::new());
        }
        let ids = |q: Vec<String>| q.into_iter().map(Who::Id).collect();
        if fmt != Fmt::T20 {
            let (place, age) = (self.place(fmt), self.age());
            if place == Some("state") || place == Some("u23") || age > U23_AGE {
                let side = self.home(fmt);
                let mut squad = self.squad_of(side, fmt);
                if place != Some("state") {
                    squad.push(ME.into());
                }
                return (side.into(), ids(squad));
            }
            let young = if age > U19_AGE || place == Some("u19") {
                "u23"
            } else {
                "u19"
            };
            let side = format!("{} Under-{}", self.state, &young[1..]);
            return (side, men(self.youth_players(data, &self.state, young, fmt)));
        }
        if let Some(t) = self.team() {
            let squad = self.ipl().squads[&t].keys().cloned().collect();
            return (t, ids(squad));
        }
        if self.in_state() || self.age() > U19_AGE || self.u19 {
            let mut squad: IndexSet<String> = self.world.club.squads[&self.state].keys().cloned().collect();
            squad.insert(ME.into());
            return (self.state.clone(), ids(squad.into_iter().collect()));
        }
        let side = format!("{} Under-19", self.state);
        (side, men(self.youth_players(data, &self.state, "u19", fmt)))
    }

    /// `_helps`: the skill whose five points more would be worth most to his selectors.
    fn helps(&self, data: &Data, fmt: Fmt) -> Value {
        let (me, base) = (self.me(), self.base(data, fmt));
        let worth = |m: &Man| self.value(data, &self.like_me(data, m, fmt), fmt, &base);
        let now = worth(me);
        let bowls = me.kind.bowls != 0.0;
        let keys = growth::KEYS[0].clone().chain(growth::KEYS[1].clone().filter(|_| bowls));
        let gains = keys.map(|k| (worth(&me.five_more(k)) - now, k));
        let (d, k) = py::max_by_key(gains, |x| x.0).expect("a skill");
        json!({"skill": growth::LABELS[k], "runs": py::round(d, 1)})
    }

    // ---------------------------------------------------------------- the year
    pub fn key(&self) -> &'static str {
        STEPS[self.step]
    }

    /// `part`: the number of this part of the year for the seeded draws: a part that is only there to read does not change
    /// them.
    pub(crate) fn part(&self) -> i64 {
        let k = self.key();
        match STEPS_2.iter().position(|x| *x == k) {
            Some(i) => i as i64,
            None if leg_of(k).is_some() => 100 + self.step as i64,
            None => -1,
        }
    }

    /// `applies`: is there anything to do or see at this step?
    fn applies(&mut self, data: &Data, k: &'static str) -> bool {
        let (wc, touring) = ((self.year() + 1) % 2 == 0, self.touring());
        if tours::TOURS.contains(&k) {
            return touring && !self.abroad() && self.shown(data, k);
        }
        if leg_of(k).is_some() {
            return touring && !self.abroad() && self.leg(k).is_some();
        }
        if touring && (series_of(k).is_some() || k == "pick_test") {
            return false;
        }
        if is_window(k) {
            return self.windows().contains(&k) && self.select(data, k);
        }
        let pick = pick_for(k, touring);
        let home = local(k) || youth(k) || k == "trials" || k == "u19wc" || pick.is_some();
        if self.abroad() && (home || FOR_INDIA.contains(&k)) {
            return false;
        }
        if let Some(first) = pick {
            // shown to a man who is on the selectors' list; to others it is a line of news
            let fmt = format_of(first);
            if touring && tours::cup(self.year()) != Some(fmt) || !self.looked_at(fmt) {
                return false;
            }
            return self.select(data, first) || self.india_now(data, fmt)["listed"] == true;
        }
        match k {
            "auction" | "ipl" => self.nation != NO_IPL,
            _ if local(k) => {
                let plays = self.team().is_none() && !truthy(self.flags.get("no_district")) && !self.capped();
                let from = self.flags.get("formats_from").map_or(0, int);
                // the longer formats: until his state wants him in them
                plays && (k == "district" || self.place(format_of(k)) != Some("state") && self.year() >= from)
            }
            _ if youth(k) => {
                self.place(format_of(k)) == Some(&k[..3]) && (k == "u19" || self.flags.contains_key("place"))
            }
            "u19wc" => wc && self.age() <= U19_AGE && self.select(data, k),
            "worldcup" => wc && self.select(data, k),
            "oneday" | "ranji" => self.place(format_of(k)) == Some("state") && !self.all_away(k),
            "series" | "odis" | "tests" => self.select(data, k),
            "odiwc" => (self.year() + 1) % 4 == 3 && self.select(data, k),
            _ if TRAIN.contains(&k) => self.age() < 38,
            _ => true,
        }
    }

    /// `_select`: the national selectors' answer for a competition, given once.
    fn select(&mut self, data: &Data, k: &str) -> bool {
        let done = self.picked.entry("done").or_insert_with(|| json!({}));
        if let Some(v) = done.get(k) {
            return *v == true;
        }
        let ok = self.call_up(data, k);
        self.picked["done"][k] = ok.into();
        ok
    }

    /// `todo`: what comes next: {"step", "kind": "train" | "info" | "comp" | "event" | "over", ...}.
    pub fn todo(&mut self, data: &Data) -> Result<Value, String> {
        if truthy(Some(&self.over)) {
            return Ok(json!({"kind": "over"}));
        }
        while !self.applies(data, self.key()) {
            self.next_step(data);
        }
        let k = self.key();
        let at = Some((self.year(), k.to_string()));
        let pick = pick_for(k, false);
        if pick.is_none() && self.life.at != at {
            // a new part of the year: he heals, and something may come up
            self.life.at = at;
            self.new_step(data, k);
        }
        if let Some(v) = self.decision(data) {
            let mut out = json!({"step": k, "kind": "event"});
            for (x, y) in v.as_object().into_iter().flatten() {
                out[x] = y.clone();
            }
            return Ok(out);
        }
        if COMPS.iter().any(|c| c.0 == k) || is_window(k) || leg_of(k).is_some() {
            if self.event.is_none() {
                self.open(data, k);
            }
            let e = self.event.as_ref().expect("opened");
            return Ok(
                json!({"step": k, "kind": "comp", "comp": e.comp, "label": e.label, "team": e.team, "played": e.played,
                         "total": e.total, "leads": self.leads_now()}),
            );
        }
        if TRAIN.contains(&k) {
            let mut out = json!({"step": k, "kind": "train"});
            if k == "summer" {
                out["goals"] = json!(self.own_goals());
                out["coach_goal"] = json!(self.coach_goal());
            }
            return Ok(out);
        }
        if k == "auction" && self.team().is_none() && !self.eligible() {
            // nothing for him to see or decide
            self.auction(data)?;
            let season = self.ipl().season_label.clone();
            let text = if self.abroad() {
                format!("The {season} IPL auction goes on without him.")
            } else {
                format!(
                    "The {season} IPL auction is held. He can put his name in from the age of {IPL_AGE}, or once he has \
                     played for {}.",
                    self.state
                )
            };
            self.say(text, false);
            self.next_step(data);
            return self.todo(data);
        }
        if self.report.is_null() {
            self.report = match k {
                "trials" => self.trials(data),
                "auction" => self.auction(data)?,
                _ if tours::TOURS.contains(&k) => self.tour_named(data, k),
                _ => match pick {
                    Some(first) => self.naming(data, format_of(first), pick_for(k, self.touring()).unwrap_or(k)),
                    None => self.end(data),
                },
            };
        }
        Ok(json!({"step": k, "kind": "info", "report": self.report}))
    }

    fn next_step(&mut self, data: &Data) {
        self.event = None;
        self.report = Value::Null;
        let key = self.key();
        let unfit = self.picked.get_mut("unfit").and_then(Value::as_object_mut);
        if let Some(x) = unfit.and_then(|u| u.shift_remove(key)) {
            self.heal(int(&x[0]) + 2); // the series he was not picked for: he rests while it is played
        }
        self.step += 1;
        if self.step == STEPS.len() {
            self.step = 0;
            self.new_year(data);
        }
    }

    /// `answer`: the person's answer to a step that is not a competition; returns what it did.
    pub fn answer(&mut self, data: &Data, a: &Value) -> Result<Value, String> {
        let t = self.todo(data)?;
        let text = |k: &str, d: &str| a[k].as_str().filter(|x| !x.is_empty()).unwrap_or(d).to_string();
        let yes = |k: &str| truthy(a.get(k));
        let mut out = json!({});
        match t["kind"].as_str() {
            Some("event") => return Ok(json!({"said": self.decide(data, a["choice"].as_i64())?})),
            Some("train") => {
                if t["step"] == "summer" {
                    self.set_goals(a["goal"].as_i64());
                }
                out = self.train(data, &text("focus", "all"), &text("effort", "normal"))?;
            }
            Some("info") => {
                let end = t["step"] == "end";
                if end && (self.must_stop() || (yes("retire") && self.may_stop())) {
                    self.retire();
                    return Ok(out);
                }
                if end && yes("abroad") {
                    self.go(data)?;
                }
                if tours::TOURS.contains(&self.key()) {
                    self.rest(self.key(), &strings(a.get("rest")));
                }
            }
            _ => return Err("There are matches to play first.".into()),
        }
        self.next_step(data);
        self.todo(data)?;
        Ok(out)
    }

    fn train(&mut self, data: &Data, focus: &str, effort: &str) -> Result<Value, String> {
        let known = growth::FOCUS.iter().any(|f| f.0 == focus) && growth::EFFORT.iter().any(|e| e.0 == effort);
        if !known {
            return Err("Unknown training.".into());
        }
        let age = self.age();
        let before = self.level(data, age);
        self.best_level(data);
        let stretch = Stretch {
            share: 1.0 / TRAIN.len() as f64,
            played: 0.75 + py::min2(0.5, self.work),
            focus,
            effort,
            pace: pace_of(&self.pace).unwrap_or(1.0) * self.growth_factor(),
        };
        let d = growth::grow(self.me_mut(), age, stretch);
        let tired = match effort {
            "easy" => 0.85,
            "hard" => 1.2,
            _ => 1.0,
        };
        self.life.risk = py::round(self.life.risk * tired, 3);
        self.work = 0.0;
        self.best_level(data);
        Ok(json!({"grew": d, "level": [py::round(before, 1), py::round(self.level(data, age), 1)]}))
    }

    // ---------------------------------------------------------------- the steps between the matches
    /// `_trials`: October: the state picks its squads, one for each format, and its Under-19 and Under-23 sides.
    fn trials(&mut self, data: &Data) -> Value {
        let was = self.in_state();
        let new = self
            .flags
            .shift_remove("signed")
            .is_some_and(|x| x == self.state.as_str());
        let mut ids: IndexSet<String> = self.locals(&self.state).into_iter().collect();
        ids.insert(ME.into());
        let rows = self.rows_of(data, &ids.into_iter().collect::<Vec<_>>());
        let mine = him_in(&rows);
        let (way, ok) = self.picks(&rows, was, Fmt::T20);
        let ok = was && new || ok;
        if ok && !was {
            let q = &mut self.world.club.squads[&self.state];
            q.insert(ME.into(), 0);
            if q.len() > FULL {
                let held = self.ipl().contracted();
                let out = rows.iter().rev().find(|r| r.id != ME && !held.contains_key(&r.id));
                if let Some(r) = out {
                    self.world.club.leave(&mut self.world.players, &r.id, "dropped");
                }
            }
            self.owe = CHANCE;
            self.first_squad();
        } else if was && !ok {
            self.world.club.squads[&self.state].shift_remove(ME);
            self.say(format!("Left out of the {} squad.", self.state), true);
        }
        self.u19 = !ok && self.age() <= U19_AGE && self.gets_in(data, &self.state, "u19", Fmt::T20);
        if self.u19 {
            let text = format!("Picked for {} Under-19.", self.state);
            self.mark("u19", text);
        }
        let spot = places(&ways(&rows, mine), &way);
        let (rank, of, group) = (way.at + 1, way.men.len(), role_words(way.group));
        let first = json!({"fmt": format_words(Fmt::T20), "place": self.place(Fmt::T20), "side": self.state});
        let mut all = vec![joined_up(joined_up(first, spot), way.queue(ok))];
        for fmt in [Fmt::Odi, Fmt::Test] {
            all.push(self.trial(data, fmt, new));
        }
        let state = &self.state;
        let mut got: IndexMap<String, Vec<String>> = IndexMap::new();
        for p in &all {
            let side = match p["place"].as_str() {
                None => continue,
                Some("state") => format!("the {} squad", s(&p["side"])),
                Some(young) => format!("the {state} Under-{} side", &young[1..]),
            };
            got.entry(side).or_default().push(s(&p["fmt"]));
        }
        let said: Vec<String> = got
            .iter()
            .map(|(side, fmts)| format!("{side} for {} cricket", fmts.join(" and ")))
            .collect();
        let mut text = if !said.is_empty() {
            format!("You are in {}.", said.join(", and in "))
        } else if of == 1 {
            format!("No place this year. They looked at no other {group}, but do not think you good enough yet.")
        } else {
            format!(
                "No place this year. You are {} of the {of} {group} they looked at.",
                nth(rank)
            )
        };
        if new && was {
            text += " You have just joined, so your place is safe this year.";
        }
        json!({"title": format!("{state} trials"), "places": all, "in": ok, "was": was, "u19": self.u19, "rank": rank,
               "of": of, "group": group, "text": text})
    }

    /// His state's answer for a format, and the queue it is about, which is kept (`flags["queue"]`).
    fn picks(&mut self, rows: &[Row], was: bool, fmt: Fmt) -> (Way, bool) {
        let mine = him_in(rows);
        // `_entry`: what the squad asks of him
        let foreign = self.foreign();
        let ask = match mine.group {
            "bowl" => Bar {
                entry: bowl_entry(fmt, foreign),
                stay: bowl_stay(fmt),
            },
            _ if foreign => Bar {
                entry: HOME_ENTRY,
                stay: 0.0,
            },
            _ => ORDINARY,
        };
        let queue = self.flags.entry("queue").or_insert_with(|| json!({}));
        let (way, ok) = best_way(rows, mine, was, ask, queue[fmt.name()].as_str());
        queue[fmt.name()] = json!(ok.then_some(way.group));
        (way, ok)
    }

    /// `level_in`: the level of an ordinary man of his type who would be worth as much as he is thought to be in this
    /// format, and what his results in it, against his results in all cricket, add or take.
    /// side: with the bat, 0, or the ball, 1, alone.
    fn level_in(&self, data: &Data, fmt: Fmt, side: Option<usize>) -> f64 {
        let base = self.base(data, fmt);
        let worth = |p: &Player| {
            let (bat, bowl) = self.parts(data, p, fmt, &base);
            match side {
                None => bat + bowl,
                Some(0) => bat,
                Some(_) => bowl,
            }
        };
        let want = worth(&self.in_format(data, ME, fmt, By::Selectors));
        let man = self.ordinary();
        let (mut lo, mut hi) = (1.0, 99.0);
        for _ in 0..12 {
            let mid = (lo + hi) / 2.0;
            if worth(&self.like_me(data, &man(mid), fmt)) < want {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        let marks: Vec<(bool, f64)> = last(&self.log, RECORD_N)
            .iter()
            .filter_map(|r| Some((format_of(&r.c) == fmt, r.did.as_ref()?.mark)))
            .collect();
        let mine: Vec<f64> = marks.iter().filter(|m| m.0).map(|m| m.1).collect();
        let (n, all, level) = (mine.len() as f64, marks.len(), (lo + hi) / 2.0);
        if mine.is_empty() || mine.len() == all {
            return level;
        }
        let d = py::sum(mine) / n - py::sum(marks.iter().map(|m| m.1)) / all as f64;
        level + growth::clamp(RECORD * d * n / (n + 5.0), -RECORD_MAX, RECORD_MAX)
    }

    /// `_ordinary`: an ordinary man of his type, at a level.
    fn ordinary(&self) -> impl Fn(f64) -> Man {
        let me = self.me();
        let man = growth::create(growth::New {
            name: "A B".into(),
            kind: me.kind.id.into(),
            seed: 1,
            start: Some(50.0),
            ceiling: Some(51.0),
            bowl_kind: me.bowl_kind.clone(),
            ..growth::New::default()
        });
        let man = man.expect("a man of his type");
        let level = overall(&man);
        move |l| man.moved(l - level)
    }

    /// `trial_rows`: the state's men and him, for its side in a format. Few of them have a record in it, so the bar is the
    /// T20 side's for all of them: he counts as the T20 player of the level he has in this format. But a bowler is set
    /// against the side's bowlers as they are in the format itself, with a bar of its own (`bowl_entry`).
    fn trial_rows(&self, data: &Data, fmt: Fmt) -> Vec<Row> {
        let mut ids = if self.foreign() {
            self.men_of(self.home(fmt), fmt)
        } else {
            self.locals(&self.state)
        };
        ids.retain(|p| p != ME);
        ids.push(ME.into());
        if self.is_bowler(data) {
            let mut rows = self.rows(data, ids.into_iter().map(Who::Id).collect(), fmt);
            let mine = rows.iter_mut().find(|r| r.id == ME).expect("he is among them");
            mine.group = "bowl";
            return rows;
        }
        let mut rows = self.rows_of(data, &ids);
        let base = self.base(data, Fmt::T20);
        let as_good = |side: Option<usize>| {
            let man = self.ordinary()(self.level_in(data, fmt, side));
            let p = growth::engine_player(data, &man, Fmt::T20, None, None, ME, None);
            self.parts(data, &p, Fmt::T20, &base)
        };
        let all = as_good(None);
        let mine = rows.iter_mut().find(|r| r.id == ME).expect("he is among them");
        mine.value = py::round(all.0 + all.1, 2);
        if mine.group == "ar" {
            mine.parts = (as_good(Some(0)).0, as_good(Some(1)).1);
        }
        sort_by_key_f(&mut rows, |r| -r.value);
        rows
    }

    /// `is_bowler`: do the selectors see a bowler in him, not an all-rounder?
    fn is_bowler(&self, data: &Data) -> bool {
        self.my_row(data).group == "bowl"
    }

    /// `_trial`: the trials of the one-day or the four-day side: the state's, then those of his age. A man can be wanted in
    /// one format and not in another.
    fn trial(&mut self, data: &Data, fmt: Fmt, new: bool) -> Value {
        let was = self.place(fmt) == Some("state");
        let rows = self.trial_rows(data, fmt);
        let (home, words) = (self.home(fmt).to_string(), format_words(fmt));
        let mut place = None;
        let (way, ok) = self.picks(&rows, was, fmt);
        if new && was || ok {
            place = Some("state");
            if !was {
                self.owe = CHANCE;
                let text = format!("Picked in {home}'s {words} squad for the first time.");
                self.mark(&format!("state_{}", fmt.name()), text);
            }
        } else {
            for (side, age) in [("u19", U19_AGE), ("u23", U23_AGE)] {
                if self.age() <= age && self.gets_in(data, &self.state, side, fmt) {
                    place = Some(side);
                    self.mark(side, format!("Picked for {} Under-{}.", self.state, &side[1..]));
                    break;
                }
            }
            if was {
                self.say(format!("Left out of {home}'s {words} squad."), true);
            }
        }
        let kept = self.flags.entry("place").or_insert_with(|| json!({}));
        kept[fmt.name()] = json!(place);
        let out = json!({"fmt": words, "place": place, "side": home});
        let spot = places(&ways(&rows, him_in(&rows)), &way);
        joined_up(joined_up(out, spot), way.queue(place == Some("state")))
    }

    /// Is he good enough for this Under-19 (or "u23": Under-23) side?
    fn gets_in(&self, data: &Data, side: &str, level: &str, fmt: Fmt) -> bool {
        let men = self.youth_players(data, side, level, fmt).into_iter();
        let men = men.map(|p| Who::Man(Box::new(p))).chain([Who::Id(ME.into())]);
        let rows = self.rows(data, men.collect(), fmt);
        best_way(&rows, him_in(&rows), false, ORDINARY, None).1
    }

    pub(crate) fn eligible(&self) -> bool {
        !self.abroad() && (self.age() >= IPL_AGE || self.played(&["state"]) > 0)
    }

    /// `shortlisted`: is his name read out: he is in the IPL already, did well at the Trophy, or is thought to be better
    /// than SHORTLIST of the Indians (for a foreigner: the overseas men) of his kind in the IPL.
    fn shortlisted(&self, data: &Data, noticed: &[String]) -> bool {
        if !self.eligible() {
            return false;
        }
        if self.team().is_some() || (!self.foreign() && noticed.iter().take(NOTICED).any(|p| p == ME)) {
            return true;
        }
        let me = self.my_row(data);
        let c = self.ipl();
        let all = c.franchises.iter().flat_map(|t| c.squads[t].keys());
        let ids: Vec<String> = all
            .filter(|p| self.world.players[*p].overseas == self.foreign())
            .cloned()
            .collect();
        let rows = self.rows_of(data, &ids);
        let mut all = ways(&rows, &me);
        all.retain(|w| w.men.len() > 1);
        all.iter_mut().any(|w| {
            w.weigh(false, SHORTLIST, 0.0);
            w.margin > 0.0
        })
    }

    /// `_auction`: December: the IPL's auction, with his name in it once he is old enough.
    fn auction(&mut self, data: &Data) -> Result<Value, String> {
        let before = self.team();
        let title = format!("IPL {}", self.ipl().season_label);
        if self.ipl().phase != "advance" {
            self.flags.entry("ipl_news").or_insert_with(|| json!([]));
            let text = "The squads for this IPL are already full. The next auction is in a year.";
            return Ok(json!({"title": title, "text": text, "lot": null}));
        }
        let noticed = self.world.noticed(&self.world.states());
        let mut put = Vec::new();
        let named = self.shortlisted(data, &noticed);
        if named {
            put.push(ME.to_string());
        }
        if self.foreign() {
            // the league's best of the year put their names in too
            let mine = |p: &&String| *p != ME && self.world.players[*p].nation == self.nation;
            put.extend(noticed.iter().take(HOME_NAMES).filter(mine).cloned());
        }
        let price = |c: &PlayerCareer, t: &Option<String>| Some(c.ipl().squads[t.as_ref()?][ME]);
        let was_price = price(self, &before);
        let news = self.world.ipl_auction(data, &put, Some(ME))?;
        self.flags.insert("ipl_news".into(), json!(news));
        let now = self.team();
        let lot = json!(self.ipl().watched);
        let paid = price(self, &now);
        if let Some(p) = paid {
            self.paid(p as f64);
        }
        let mut out = json!({"title": format!("IPL {} auction", self.ipl().season_label), "lot": lot, "team": now,
                             "price": paid, "before": before, "was_price": was_price,
                             "kind": self.ipl().auction_kind, "news": news});
        let sum = paid.map(|p| cash(p as f64, &self.nation)).unwrap_or_default();
        let text = match (&now, &before) {
            (Some(now), _) if truthy(lot.get("leader")) => {
                self.mark("ipl", format!("Bought by {now} for {sum} at the IPL auction."));
                if let Some(b) = before.as_ref().filter(|b| *b != now) {
                    self.say(format!("{b} let you go; {now} paid {sum}."), true);
                }
                format!("Sold to {now} for {sum}.")
            }
            (Some(now), _) => format!("{now} keep you at {sum}."),
            _ if self.abroad() => "The auction goes on without you: you have left Indian cricket.".into(),
            _ if !named && self.eligible() => {
                "You put your name in, but no team asked for it to be read out. They want \
                                               to see more of you first."
                    .into()
            }
            _ if !named => format!(
                "You can put your name in from the age of {IPL_AGE}, or once you have played for {}.",
                self.state
            ),
            (None, Some(b)) => {
                self.say(format!("Released by {b} and unsold."), true);
                format!("{b} let you go, and nobody bid for you.")
            }
            _ if truthy(Some(&lot)) => "Nobody bid for you this time.".into(),
            _ => "Your name was not called.".into(),
        };
        out["text"] = text.into();
        if now.is_some() && now != before {
            self.owe = 0;
        }
        Ok(out)
    }

    // ---------------------------------------------------------------- his country's tours
    /// `touring`: has the year its tours? Not the one in which a career saved before there were any was loaded.
    pub(crate) fn touring(&self) -> bool {
        self.year() >= self.flags.get("tours_from").map_or(0, int)
    }

    /// `capped`: was he in his country's squad in any format when they were last named?
    fn capped(&self) -> bool {
        let was = self.flags.get("capped").and_then(Value::as_object);
        self.touring() && was.is_some_and(|w| w.values().any(|v| *v == true))
    }

    /// `sides`: the men of another country for a format, as they are this year.
    fn national_side(&self, data: &Data, nation: &str, fmt: Fmt) -> Vec<Player> {
        let mut kept = self.nations.borrow_mut();
        let sides = kept.get_or_insert_with(|| {
            // as they really are when the world starts; a career saved before this: aged since then
            let season = &self.world.club.start_season;
            let began = year_of(season);
            let past = starts(data, "India")[1..].contains(season).then_some(began);
            Nations::new(data, self.seed, began.min(self.year()), None, past)
        });
        while sides.year < self.year() {
            sides.advance(data);
        }
        sides.side(data, nation, fmt)
    }

    /// `plan`: the tours of this year.
    fn plan(&self) -> [Value; 4] {
        let turn = self.rng("turn").randrange(60).expect("a number");
        tours::plan(&self.nation, self.year(), turn)
    }

    /// `tour`: a tour of this year, its squads named the first time it is asked for: {"opp", "home", "legs"}, each leg with
    /// "in", and "rest" if he sits it out.
    fn tour(&mut self, data: &Data, t: &str) -> Value {
        let got = self.picked.entry("tours").or_insert_with(|| json!({}));
        if let Some(d) = got.get(t) {
            return d.clone();
        }
        let i = tours::TOURS.iter().position(|x| *x == t).expect("a tour");
        let mut d = self.plan()[i].take();
        let mut ahead = 0; // matches before a series of the tour: he heals while they are played
        let what = format!("to play {}", s(&d["opp"]));
        for leg in d["legs"].as_array_mut().into_iter().flatten() {
            let fmt = FORMATS.into_iter().find(|f| leg["fmt"] == f.name()).expect("a format");
            let looked = self.looked_at(fmt);
            let was = self.was_capped(fmt);
            let (n, step) = (int(&leg["n"]), format!("{t}_{}", fmt.name()));
            let named = Naming {
                what: &what,
                n,
                step: &step,
                ahead,
                quiet: t != "tour1",
            };
            let picked = looked && self.name_squad(data, fmt, named);
            leg["looked"] = looked.into();
            leg["in"] = picked.into();
            if looked {
                let men = strings(self.picked.get(&squad_key(fmt))).into_iter();
                leg["men"] = men.filter(|i| i != ME).collect();
            }
            ahead += n;
            leg["dropped"] = (was && looked && !picked).into();
            if looked {
                // why, as it is today: something may happen before he reads it
                let all = self.naming(data, fmt, &step);
                let keys = ["why", "squad", "ahead", "help"];
                let why: Map<String, Value> = keys.map(|k| (k.to_string(), all[k].clone())).into_iter().collect();
                let xi = list(&why["squad"]).iter().any(|m| m["me"] == true && m["xi"] == true);
                (leg["why"], leg["xi"]) = (why.into(), xi.into());
            }
        }
        self.picked["tours"][t] = d.clone();
        d
    }

    fn was_capped(&self, fmt: Fmt) -> bool {
        self.flags
            .get("capped")
            .is_some_and(|c| c.get(fmt.name()) == Some(&Value::Bool(true)))
    }

    /// `leg`: the series of a step, if he plays in it.
    fn leg(&self, k: &str) -> Option<&Value> {
        let (t, fmt) = leg_of(k)?;
        let legs = list(self.picked.get("tours")?.get(t)?.get("legs")?).iter();
        let plays = |x: &&Value| x["in"] == true && !truthy(x.get("rest")) && !truthy(x.get("home"));
        { legs }.find(|x| x["fmt"] == fmt.name() && plays(x))
    }

    /// `_shown`: is the naming of a tour's squads something for him to see: he is picked or dropped, or, once a year, is
    /// near it?
    fn shown(&mut self, data: &Data, t: &str) -> bool {
        if !FORMATS.iter().any(|f| self.looked_at(*f)) {
            return false;
        }
        let d = self.tour(data, t);
        let legs = list(&d["legs"]);
        let near = |x: &Value| {
            let fmt = FORMATS.into_iter().find(|f| x["fmt"] == f.name());
            x["looked"] == true && fmt.is_some_and(|f| self.india_now(data, f)["listed"] == true)
        };
        legs.iter().any(|x| x["in"] == true || x["dropped"] == true) || (t == "tour1" && legs.iter().any(near))
    }

    /// `_tour_named`: the day the squads of a tour are named.
    fn tour_named(&mut self, data: &Data, t: &str) -> Value {
        let d = self.tour(data, t);
        let (mut rows, mut got) = (Vec::new(), Vec::new());
        for leg in list(&d["legs"]) {
            let fmt = FORMATS.into_iter().find(|f| leg["fmt"] == f.name()).expect("a format");
            let (words, n) = (india_words(fmt), int(&leg["n"]));
            let row = json!({"id": leg["fmt"], "fmt": words, "n": n, "in": leg["in"], "xi": leg["xi"] == true,
                             "looked": leg["looked"]});
            rows.push(joined_up(row, leg.get("why").cloned().unwrap_or_default()));
            if leg["in"] == true {
                got.push(format!("{n} {words}{}", if n > 1 { "s" } else { "" }));
            }
        }
        let title = if d["home"] == true {
            format!("{} in {}", s(&d["opp"]), self.nation)
        } else {
            format!("{} in {}", self.nation, s(&d["opp"]))
        };
        let text = if got.is_empty() {
            "You are not in any of the squads.".to_string()
        } else {
            let side = if self.foreign() { "side" } else { "state" };
            format!(
                "You are picked for {}. While you are away your {side} plays without you.",
                and(&got)
            )
        };
        json!({"title": title, "legs": rows, "in": !got.is_empty(), "text": text})
    }

    /// `_rest`: he sits out series he was picked for: no matches in those days, here or at home. A man who is only cover
    /// goes back to play at home instead.
    fn rest(&mut self, t: &str, fmts: &[String]) {
        let mut d = self.picked["tours"][t].take();
        let opp = s(&d["opp"]);
        for leg in d["legs"].as_array_mut().into_iter().flatten() {
            let Some(fmt) = FORMATS.into_iter().find(|f| leg["fmt"] == f.name()) else {
                continue;
            };
            if leg["in"] != true || !fmts.iter().any(|f| f == fmt.name()) {
                continue;
            }
            let words = india_words(fmt);
            if leg["xi"] == true {
                leg["rest"] = true.into();
                self.life.risk = py::round(self.life.risk * REST_RISK, 3);
                self.trust = py::max2(0.0, self.trust - 1.0);
                self.heal(int(&leg["n"]) + 2);
                self.say(format!("Rests from the {words}s against {opp}."), false);
            } else {
                leg["home"] = true.into();
                self.say(
                    format!("Let go from the {words} squad against {opp}, to play at home."),
                    false,
                );
            }
        }
        self.picked["tours"][t] = d;
    }

    /// `_day_away`: is he with his country on this day: during a series he was picked for, or between two of them on one
    /// tour?
    fn day_away(&self, day: Option<f64>) -> bool {
        let Some(day) = day else { return false };
        let tours = self.picked.get("tours").and_then(Value::as_object);
        for d in tours.into_iter().flat_map(|t| t.values()) {
            let mut end = None; // of the series before, if he is in it
            for x in list(&d["legs"]) {
                let at = |k: &str| x[k].as_f64().unwrap_or(0.0);
                let there = x["in"] == true && !truthy(x.get("home"));
                if there && end.unwrap_or(at("from")) <= day && day <= at("to") {
                    return true;
                }
                end = there.then(|| at("to"));
            }
        }
        false
    }

    /// `is_away`: is he with his country, or resting from it, on the day of this match of a competition at home?
    fn is_away(&self, no: i64) -> bool {
        let Some(e) = self.event.as_ref().filter(|e| tours::is_domestic(&e.comp)) else {
            return false;
        };
        let part = (no as f64 - 0.5) / e.total.max(1) as f64;
        self.touring() && self.day_away(tours::day_of(&self.nation, &e.comp, part))
    }

    /// `_all_away`: does his country keep him from the whole of a competition at home?
    fn all_away(&mut self, k: &str) -> bool {
        let away = |i: i64| self.day_away(tours::day_of(&self.nation, k, (i as f64 + 0.5) / 30.0));
        if !self.touring() || !(0..30).all(away) {
            return false;
        }
        let said = self.picked.entry("missed").or_insert_with(|| json!([]));
        if !list(said).iter().any(|x| x == k) {
            said.as_array_mut().expect("a list").push(k.into());
            let text = format!(
                "{} play the {} without him: he is with {}.",
                self.home(format_of(k)),
                self.label(k),
                self.nation
            );
            self.say(text, false);
        }
        true
    }

    /// `_internationals`: who is with his country while a competition at home is played, he apart: [from day, to day, ids]
    /// for each series, and for the days between two of a tour the men in both. The squads of tours not named yet are
    /// what they would be today.
    fn internationals(&self, data: &Data, k: &str) -> Vec<Value> {
        let spans = tours::domestic(&self.nation, k).filter(|_| self.touring());
        let Some([first, .., last] | [first @ last]) = spans else {
            return Vec::new();
        };
        let (named, mut best, mut out) = (self.picked.get("tours"), HashMap::new(), Vec::new());
        for (t, d) in tours::TOURS.iter().zip(self.plan()) {
            let d = named.and_then(|n| n.get(*t)).unwrap_or(&d);
            let mut before: Option<(&Value, Vec<String>)> = None;
            for x in list(&d["legs"]) {
                let at = |k: &str| x[k].as_f64().unwrap_or(0.0);
                if at("to") < first.0 || at("from") > last.1 {
                    before = None;
                    continue;
                }
                let today = || -> Vec<String> {
                    let fmt = FORMATS.into_iter().find(|f| x["fmt"] == f.name()).expect("a format");
                    let squad = self.india(data, fmt, &shortlist(&self.all_indians(data, fmt)));
                    squad.into_iter().map(|r| r.id).filter(|i| i != ME).collect()
                };
                let ids: Vec<String> = match x.get("men") {
                    Some(men) => strings(Some(men)),
                    None => best.entry(s(&x["fmt"])).or_insert_with(today).clone(),
                };
                if let Some((end, was)) = before {
                    let both: Vec<&String> = ids.iter().filter(|i| was.contains(i)).collect();
                    out.push(json!([end, x["from"], both]));
                }
                out.push(json!([x["from"], x["to"], ids]));
                before = Some((&x["to"], ids));
            }
        }
        out
    }

    /// `men_away`: the men of all sides, he apart, who miss this match of a competition at home for their country.
    fn men_away(&self, no: i64) -> HashSet<String> {
        let gone = |e: &&Open| e.gone.as_ref().is_some_and(|g| !g.is_empty());
        let Some(e) = self.event.as_ref().filter(gone) else {
            return HashSet::new();
        };
        let part = (no as f64 - 0.5) / e.total.max(1) as f64;
        let Some(day) = tours::day_of(&self.nation, &e.comp, part) else {
            return HashSet::new();
        };
        let at = |x: &Value| x.as_f64().unwrap_or(0.0);
        let rows = e.gone.iter().flatten().filter(|x| at(&x[0]) <= day && day <= at(&x[1]));
        rows.flat_map(|x| strings(Some(&x[2]))).collect()
    }

    /// `_send_away`: keeps them out of the two sides of a match. A side left with fewer than eleven keeps the least of
    /// them.
    fn send_away(&self, data: &Data, p: &mut Playing, m: &Value) {
        let gone = |e: &Open| e.gone.as_ref().is_some_and(|g| !g.is_empty());
        if !self.event.as_ref().is_some_and(gone) {
            return;
        }
        let no = int(&m["match_no"]);
        let (names, desk) = (strings(m.get("teams")), p.run.desk().clone());
        let Some(all) = desk.players() else { return };
        // (a run that begins again comes to the same match with the same men)
        if p.gone.as_ref().is_none_or(|g| g.0 != no) {
            let (gone, fmt) = (self.men_away(no), self.event_format());
            let (base, unfit) = (self.base(data, fmt), self.life.injury.is_some() || self.away);
            let mut kept = BTreeSet::new();
            for (_, squad) in p.sides.iter().filter(|x| names.contains(&x.0)) {
                let id = |i: &usize| all.men[*i].id.as_str();
                let mut out: Vec<usize> = squad.iter().copied().filter(|i| gone.contains(id(i))).collect();
                let him = unfit && squad.iter().any(|i| id(i) == ME);
                let left = squad.len() - out.len() - usize::from(him);
                if left < 11 {
                    sort_by_key_f(&mut out, |i| self.value(data, all.men[*i].believed(), fmt, &base));
                    out.drain(..out.len().min(11 - left));
                }
                kept.extend(out);
            }
            p.gone = Some((no, kept));
        }
        desk.send_away(p.gone.iter().flat_map(|g| &g.1).copied().collect());
    }

    /// `busy`: is he with his country for a good part of the days of the leagues abroad?
    pub(crate) fn busy(&self, window: &str) -> bool {
        let (a, b) = tours::abroad(window);
        let there = |i: &i32| self.day_away(Some(a + (b - a) * (f64::from(*i) + 0.5) / 20.0));
        self.touring() && (0..20).filter(there).count() >= 8
    }

    // ---------------------------------------------------------------- India
    /// `looked_at`: do the national selectors look at him in a format: from the IPL, from his state's T20 side, and where he
    /// plays for his state.
    fn looked_at(&self, fmt: Fmt) -> bool {
        !self.abroad() && (self.team().is_some() || self.in_state() || self.place(fmt) == Some("state"))
    }

    /// `all_indians`: everybody the national selectors (India's, or his country's) could pick, the best first: the men in the
    /// IPL, or capped, and he where he is looked at.
    fn all_indians(&self, data: &Data, fmt: Fmt) -> Vec<Row> {
        let (w, c) = (&self.world, self.ipl());
        let mut ids: HashSet<&String> = c.franchises.iter().flat_map(|t| c.squads[t].keys()).collect();
        if self.foreign() {
            ids.extend(w.club.franchises.iter().flat_map(|t| w.club.squads[t].keys()));
        }
        ids.extend(w.players.iter().filter(|x| w.club.capped(x.1)).map(|x| x.0));
        let fits = |p: &&String| {
            let r = &w.players[*p];
            r.retired.is_none()
                && r.nation == self.nation
                && r.overseas == self.foreign()
                && w.club.age(r) <= INDIA_AGE
                && !(*p == ME && self.abroad())
        };
        let mut ids: Vec<String> = ids.into_iter().filter(fits).cloned().collect();
        if self.looked_at(fmt) && !ids.iter().any(|i| i == ME) {
            ids.push(ME.into());
        }
        ids.sort();
        self.rows(data, ids.into_iter().map(Who::Id).collect(), fmt)
    }

    /// `india`: India's squad of 15, from the best of each kind (`shortlist`): the best XI, then cover: a keeper, a batter
    /// and two bowlers. An all-rounder may be the cover for a batter or a bowler, on that alone (`ways`).
    fn india(&self, data: &Data, fmt: Fmt, rows: &[&Row]) -> Vec<Row> {
        let men: Vec<Player> = rows.iter().map(|r| r.p.clone()).collect();
        let xi = selection::pick(data, &men, fmt, &self.base(data, fmt), None);
        let xi = xi.unwrap_or_else(|| (0..rows.len().min(11)).collect());
        let best = rows.iter().enumerate().filter(|(i, _)| xi.contains(i));
        let mut squad: Vec<Row> = best
            .map(|(_, r)| Row {
                xi: true,
                ..(*r).clone()
            })
            .collect();
        let pace = |r: &Row| r.p.bowl_type.as_deref() != Some("spin");
        // the squad always has its fast bowlers
        let short = squad.iter().filter(|r| r.group == "bowl" && pace(r)).count() < PACE_BOWLERS;
        for (g, fast) in [("wk", false), ("bat", false), ("bowl", true), ("bowl", short)] {
            let ok = |r: &Row| !fast || pace(r);
            let left: Vec<&Row> = rows
                .iter()
                .copied()
                .filter(|r| !squad.iter().any(|x| x.id == r.id))
                .collect();
            let mut fit: Vec<Row> = left
                .iter()
                .filter(|r| r.group == g && ok(r))
                .map(|r| (*r).clone())
                .collect();
            let mut best = match fit.first() {
                Some(r) => r.clone(),
                None => left[0].clone(),
            };
            if g != "wk" {
                // is an all-rounder better at it than the best of them?
                for r in left.iter().copied().filter(|r| r.group == "ar" && ok(r)) {
                    let all = ways(&fit, r);
                    if let Some(way) = all.iter().find(|w| w.group == g && w.at == 0) {
                        let parts = if g == "bowl" {
                            (0.0, way.value)
                        } else {
                            (way.value, 0.0)
                        };
                        best = Row {
                            group: g,
                            value: way.value,
                            parts,
                            cover: Some(g),
                            ..r.clone()
                        };
                        fit.push(best.clone());
                    }
                }
            }
            if best.cover.is_some() {
                best.group = "ar";
            }
            squad.push(best);
        }
        squad
    }

    /// `india_queue`, with everybody they could pick and the squad they pick today.
    fn india_now(&self, data: &Data, fmt: Fmt) -> Value {
        let rows = self.all_indians(data, fmt);
        self.india_queue(&rows, &self.india(data, fmt, &shortlist(&rows)))
    }

    /// `india_queue`: how near he is to his country's squad in a format: his place among the men of his kind, who is just
    /// ahead, and why he is in it or not.
    fn india_queue(&self, rows: &[Row], squad: &[Row]) -> Value {
        let all = ways(rows, him_in(rows));
        let got = squad.iter().find(|r| r.id == ME);
        let cover = got.and_then(|r| r.cover);
        let main = cover
            .and_then(|g| all.iter().find(|w| w.group == g))
            .unwrap_or_else(|| first_of(&all));
        let (word, rank) = (role_words(main.group), main.at + 1);
        let mut balance = false; // is he left out though rated no lower than a man of his kind who is in?
        let men: Vec<&Stood> = main.men.iter().filter(|r| squad.iter().any(|x| x.id == r.id)).collect();
        let mut why = format!(
            "You are {} of the {} {word} they can pick from. ",
            nth(rank),
            main.men.len()
        );
        why += &match (got, py::min_by_key(&men, |r| r.value)) {
            (Some(r), _) => {
                let there = match (r.xi, cover) {
                    (true, _) => "in their best XI",
                    (_, Some("bat")) => "there as cover for a batter",
                    (_, Some(_)) => "there as cover for a bowler",
                    _ => "there as cover",
                };
                format!("The squad has {} of them, and you are {there}.", men.len())
            }
            (None, None) if main.group == "ar" => "None of them made the best XI, and there were better batters and \
                                                   bowlers for the cover."
                .into(),
            (None, None) => format!("The squad has no {word}."),
            (None, Some(last)) => {
                let gap = py::round(last.value - main.value, 1);
                balance = gap <= 0.0;
                let how = if gap > 0.0 {
                    format!("You are {gap:?} runs a match behind the last of them, {}.", last.name)
                } else {
                    format!(
                        "You are rated no lower than {}, but they wanted another balance of the side.",
                        last.name
                    )
                };
                format!("The squad has {}. {how}", men.len())
            }
        };
        let mut out = places(&all, main);
        (out["in"], out["balance"]) = (got.is_some().into(), balance.into());
        out["xi"] = got.is_some_and(|r| r.xi).into();
        (out["n"], out["why"]) = (men.len().into(), why.into());
        out["listed"] = all.iter().any(|w| w.at < listed(w.group)).into();
        joined_up(out, main.queue(true))
    }

    /// `india_card`: the card of his place for his country, one row a format, from the day he first plays for his state.
    fn india_card(&self, data: &Data) -> Value {
        if !FORMATS.iter().any(|f| self.looked_at(*f)) {
            return Value::Null;
        }
        let was = self.flags.get("india_was");
        let row = |fmt: Fmt| {
            let looked = self.looked_at(fmt);
            let mut row = json!({"fmt": india_words(fmt), "looked": looked});
            if looked {
                row = joined_up(row, self.india_now(data, fmt));
                row["help"] = self.helps(data, fmt)["skill"].clone();
                // this winter's squad, once it is named
                let named = self.picked.get(&squad_key(fmt));
                row["named"] = json!(named.map(|x| list(x).iter().any(|i| i == ME)));
                // (a number: an older save)
                let (kind, rank) = match was.and_then(|w| w.get(fmt.name())) {
                    Some(Value::Array(x)) => (s(&x[0]), x[1].as_i64()),
                    x => (
                        group_of(&self.seen(data), Fmt::T20).to_string(),
                        x.and_then(Value::as_i64),
                    ),
                };
                let up = rank.filter(|_| row["kind"] == kind.as_str());
                row["up"] = json!(up.map(|n| n - int(&row["rank"])));
            }
            row
        };
        json!({"nation": self.nation, "rows": FORMATS.map(row)})
    }

    /// `_unfit`: would his injury keep him out of most of a series of n matches that starts in `ahead` matches' time?
    fn unfit(&self, n: i64, ahead: i64) -> bool {
        self.life.injury.as_ref().is_some_and(|j| 2 * (j.left - ahead) > n)
    }

    /// Why he was not picked for a step of the year he would have been picked for: what he had (`picked["unfit"]`).
    fn hurt_for(&self, step: &str) -> Option<String> {
        Some(s(&self.picked.get("unfit")?.get(step)?[1]))
    }

    /// `_best_squad`: his country's squad for a step of the year with n matches. If he would be in it but for an injury it
    /// is picked without him, and that is kept (`picked["unfit"]`) for the news, for the day it is named and for his
    /// rest (`next_step`).
    fn best_squad(&mut self, data: &Data, fmt: Fmt, rows: &[Row], n: i64, ahead: i64, step: &str) -> Vec<Row> {
        let mut men = shortlist(rows);
        let squad = self.india(data, fmt, &men);
        if !squad.iter().any(|r| r.id == ME) || !self.unfit(n, ahead) {
            return squad;
        }
        let what = self.life.injury.as_ref().map(|j| &j.what);
        let kept = json!([n, what]);
        self.picked.entry("unfit").or_insert_with(|| json!({}))[step] = kept;
        men.retain(|r| r.id != ME);
        self.india(data, fmt, &men)
    }

    /// `_naming`: the day the squad is named: who is in it, and why he is or is not.
    fn naming(&self, data: &Data, fmt: Fmt, step: &str) -> Value {
        let hurt = self.hurt_for(step);
        // the same men as call_up took: nothing has happened since
        let rows = self.all_indians(data, fmt);
        let mut men = shortlist(&rows);
        men.retain(|r| hurt.is_none() || r.id != ME);
        let squad = self.india(data, fmt, &men);
        let mut q = self.india_queue(&rows, &squad);
        if let Some(what) = &hurt {
            q["why"] =
                format!("You are injured ({what}) and would miss most of the matches. Fit, you would have been in it.")
                    .into();
        }
        let picked = q["in"] == true;
        let start = if picked {
            "You are in it. "
        } else {
            "You are not in it. "
        };
        let men: Vec<Value> = squad
            .iter()
            .map(|r| json!({"name": r.name, "group": r.group, "xi": r.xi, "me": r.id == ME}))
            .collect();
        let help = if picked || hurt.is_some() {
            Value::Null
        } else {
            self.helps(data, fmt)["skill"].clone()
        };
        json!({"title": format!("{} {} squad", self.whose(), india_words(fmt)), "in": picked,
               "text": format!("{start}{}", s(&q["why"])), "why": q["why"], "squad": men, "ahead": q["ahead"],
               "help": help})
    }

    /// `_not_in`: the news that he is not in his country's squad, and why.
    fn not_in(&self, fmt: Fmt, q: &Value, start: &str) -> String {
        let why = match int(&q["n"]) {
            _ if q["balance"] == true => "but they wanted another balance of the side".to_string(),
            0 => "and it has none".into(),
            n => format!("and it has {n}"),
        };
        let (rank, of, group) = (nth(int(&q["rank"]) as usize), int(&q["of"]), s(&q["group"]));
        format!(
            "{start} {} {} squad: {rank} of {of} {group}, {why}.",
            self.whose(),
            india_words(fmt)
        )
    }

    fn call_up(&mut self, data: &Data, k: &str) -> bool {
        if is_window(k) {
            return self.sign(data, k);
        }
        if k == "u19wc" {
            let ok = self.gets_in(data, &self.nation, "u19", Fmt::T20);
            if ok {
                let text = format!("Picked for {} Under-19 at the World Cup.", self.nation);
                self.mark("u19wc", text);
            }
            return ok;
        }
        let fmt = format_of(k);
        if self.touring() {
            let named = Naming {
                what: "for the World Cup",
                n: CUP_MATCHES,
                step: k,
                ahead: 0,
                quiet: false,
            };
            return self.name_squad(data, fmt, named);
        }
        let key = squad_key(fmt);
        if !self.picked.contains_key(&key) {
            let rows = self.all_indians(data, fmt);
            let squad = self.best_squad(data, fmt, &rows, series_of(k).unwrap_or(CUP_MATCHES), 0, k);
            let ids: Vec<&String> = squad.iter().map(|r| &r.id).collect();
            self.picked.insert(key.clone(), json!(ids));
            if let Some(what) = self.hurt_for(k) {
                let text = format!("Not fit for {} {} squad: {what}.", self.whose(), india_words(fmt));
                self.say(text, false);
            } else if squad.iter().any(|r| r.id == ME) {
                self.mark("india", format!("Picked for {}.", self.nation));
            } else if self.looked_at(fmt) {
                let text = self.not_in(fmt, &self.india_queue(&rows, &squad), "Not in");
                self.say(text, false);
            }
        }
        list(&self.picked[&key]).iter().any(|i| i == ME)
    }

    /// `_name_squad`: his country's squad in a format is picked anew. Is he in it?
    fn name_squad(&mut self, data: &Data, fmt: Fmt, for_: Naming) -> bool {
        let rows = self.all_indians(data, fmt);
        let squad = self.best_squad(data, fmt, &rows, for_.n, for_.ahead, for_.step);
        let hurt = self.hurt_for(for_.step);
        let ids: Vec<&String> = squad.iter().map(|r| &r.id).collect();
        self.picked.insert(squad_key(fmt), json!(ids));
        self.flags.entry("capped").or_insert_with(|| json!({}));
        let (was, now) = (self.was_capped(fmt), squad.iter().any(|r| r.id == ME));
        let side = format!("{} {} squad {}", self.whose(), india_words(fmt), for_.what);
        if now {
            self.mark("india", format!("Picked for {}.", self.nation));
            if !was {
                self.say(format!("In {side}."), false);
            }
        } else if let Some(what) = hurt {
            self.say(format!("Not fit for {side}: {what}."), false);
        } else if self.looked_at(fmt) && (was || !for_.quiet) {
            let start = if was { "Dropped from" } else { "Not in" };
            let text = self.not_in(fmt, &self.india_queue(&rows, &squad), start);
            self.say(text, false);
        }
        self.flags["capped"][fmt.name()] = now.into();
        now
    }

    // ---------------------------------------------------------------- the sides
    /// `_u19_men`: an Under-19 side of this season (a state, or a nation): made from the seed, the same whenever asked.
    fn u19_men(&self, data: &Data, side: &str) -> Arc<Vec<Man>> {
        let year = self.year();
        if self.u19_sides.borrow().0 != year {
            *self.u19_sides.borrow_mut() = (year, HashMap::new());
        }
        if let Some(men) = self.u19_sides.borrow().1.get(side) {
            return men.clone();
        }
        let mut rng = self.rng(&format!("u19|{year}|{side}"));
        let (pool, (mean, spread), nation) = match U19_NATIONS.iter().find(|n| n.0 == side) {
            Some((_, k)) => {
                let pool = if side == self.nation {
                    self.names(data, &self.state)
                } else {
                    pathway::nation_names(data, side)
                };
                (pool, (pathway::U19_NATION.0 + k, pathway::U19_NATION.1), side)
            }
            None => {
                let plate = self.world.plate.iter().any(|t| t == side);
                let less = if plate { 4.0 } else { 0.0 };
                let std = (pathway::U19_STATE.0 - less, pathway::U19_STATE.1);
                (self.names(data, side), std, self.nation.as_str())
            }
        };
        let pid = format!("u{year}-{side}-");
        let men = pathway::side(&mut rng, &refs(&pool), (mean, spread), year, &pid, (16, 19), nation);
        let men = Arc::new(men);
        self.u19_sides.borrow_mut().1.insert(side.into(), men.clone());
        men
    }

    /// `_youth_men`: a state's Under-19 or Under-23 side of this season ("u19": or a nation's).
    fn youth_players(&self, data: &Data, side: &str, level: &str, fmt: Fmt) -> Vec<Player> {
        let year = self.year();
        let men = if level == "u19" {
            self.u19_men(data, side)
        } else {
            let less = if self.world.plate.iter().any(|t| t == side) {
                4.0
            } else {
                0.0
            };
            let std = (pathway::U23_STATE.0 - less, pathway::U23_STATE.1);
            let (names, pid) = (self.names(data, side), format!("v{year}-{side}-"));
            let mut rng = self.rng(&format!("u23|{year}|{side}"));
            Arc::new(pathway::side(
                &mut rng,
                &refs(&names),
                std,
                year,
                &pid,
                (19, 22),
                &self.nation,
            ))
        };
        pathway::players(data, &men.iter().collect::<Vec<_>>(), year, fmt)
    }

    /// `_me`: he himself for a match, picked on what is thought of him.
    pub(crate) fn him(&self, data: &Data) -> Player {
        let mut p = self.world.club.engine_player(data, self.rec());
        self.think(data, &mut p);
        p
    }

    /// `_mark`: what his captain has to go by when he picks him.
    fn think(&self, data: &Data, p: &mut Player) {
        let comp = self.event.as_ref().map_or("", |e| e.comp.as_str());
        if self.me().kind.id != "finisher" {
            p.climbs = Some(self.event_base(data)); // a finisher is there for the end of the innings
        }
        let mut thought = match format_of(comp) {
            Fmt::T20 => self.for_match(data),
            fmt => {
                let mut p = self.in_format(data, ME, fmt, By::Captain);
                if at_home(comp) {
                    p.caps = self.experience(data, ME, fmt);
                }
                p
            }
        };
        let overseas = comp == "abroad" || (self.foreign() && comp == "ipl");
        (p.overseas, thought.overseas) = (overseas, overseas);
        thought.or_bat = self.all_round();
        p.unavailable = self.life.injury.is_some() || self.away;
        p.seen_as = Some(Box::new(thought));
    }

    /// `experience`: what a selector of domestic one-day or longer cricket counts as a man's experience: his internationals
    /// in the format, and no less than a beginner has.
    fn experience(&self, data: &Data, pid: &str, fmt: Fmt) -> i64 {
        let r = &self.world.players[pid];
        let n = if pid == ME {
            let comps: Vec<&str> = FOR_INDIA.into_iter().filter(|k| format_of(k) == fmt).collect();
            self.played(&comps)
        } else if r.made.is_some() || r.made_up {
            0
        } else {
            self.matches_of(data, pid, fmt)
        };
        n.max(growth::SCHOOL)
    }

    /// `matches_of`: the matches a man of the world has played by now in a format (T20: internationals and leagues), as a
    /// selector counts his experience: a man's record in the data is his whole career. After the data, and for a man who
    /// never was in it, a squad's share of matches a year (in one-day matches and Tests: while his country picks him).
    fn matches_of(&self, data: &Data, pid: &str, fmt: Fmt) -> i64 {
        let (r, y) = (&self.world.players[pid], self.year());
        let season = |years: i64| nations::experience(fmt) * years.max(0);
        if r.made.is_some() || r.made_up {
            return growth::SCHOOL + if fmt == Fmt::T20 { season(y - r.joined) } else { 0 };
        }
        let rows = data.year_records(fmt, &r.src);
        if rows.is_empty() {
            // his record is a career's total (Afghanistan's men, in internationals)
            return data.player(fmt, &r.src, None, None, None, Mode::Blend).caps;
        }
        let last = rows.iter().flat_map(|x| x.iter()).map(|x| x.0).max().unwrap_or(0);
        let goes_on = fmt == Fmt::T20 || last >= DATA_END - 1;
        data.period_usage(fmt, &r.src, 0, y).0 + if goes_on { season(y - DATA_END) } else { 0 }
    }

    /// `_limit`: the most overseas men a T20 side may play, each of these men marked as one or not.
    fn limit(&self, data: &Data, side: &str, men: &mut [Player]) -> Option<i64> {
        let deal = self.deal().filter(|d| truthy(Some(d)) && d["team"] == side);
        let (out, most): (HashSet<String>, _) = if let Some(d) = deal {
            let t = self.abroad_side(data, d)?;
            let out = strings(t.get("overseas")).into_iter().chain([ME.to_string()]);
            (out.collect(), t["max_overseas"].as_i64())
        } else if self.team().is_some_and(|t| t == side) {
            let ids = men.iter().map(|p| &p.id).filter(|i| self.world.players[*i].overseas);
            (ids.cloned().collect(), self.ipl().max_overseas)
        } else if self.foreign() && self.world.club.franchises.iter().any(|f| f == side) {
            let away = self.world.home.iter().flat_map(|h| &h.away);
            (away.cloned().collect(), self.world.club.max_overseas)
        } else {
            return None;
        };
        for p in men {
            p.overseas = out.contains(&p.id);
        }
        most
    }

    /// `_format_man`: he or another man of the world, for a one-day match or a Test.
    fn format_man(&self, data: &Data, pid: &str, fmt: Fmt) -> Player {
        let mut p = self.in_format(data, pid, fmt, By::Truth);
        if pid == ME {
            self.think(data, &mut p);
        } else {
            let mut thought = self.in_format(data, pid, fmt, By::Selectors);
            if self.event.as_ref().is_some_and(|e| at_home(&e.comp)) {
                thought.caps = self.experience(data, pid, fmt);
            }
            p.seen_as = Some(Box::new(thought));
        }
        p
    }

    /// `_open`: a competition begins.
    fn open(&mut self, data: &Data, k: &str) {
        let all_away = k == "state" && self.in_state() && self.all_away(k);
        let (year, state, nation) = (self.year(), &self.state, &self.nation);
        let mut rng = self.rng(&format!("draw|{year}|{k}"));
        let label = |x: &str| format!("{} {}", self.label(x), self.world.club.season_label);
        let mut e = Open {
            comp: k.into(),
            seed: py::crc32(&format!("{}|{k}|{year}", self.seed)),
            label: label(k),
            ..Open::default()
        };
        let world_cup = |rng: &mut PyRandom, others: Vec<&str>| {
            let mut teams: Vec<String> = std::iter::once(nation.as_str())
                .chain(others)
                .map(String::from)
                .collect();
            rng.shuffle(&mut teams);
            Some(teams)
        };
        match k {
            "district" => (e.team, e.total) = (Some(self.club.clone()), 29),
            "u19" => {
                let mut teams = self.world.club.franchises.clone();
                teams.retain(|t| t != state);
                rng.shuffle(&mut teams);
                teams.truncate(U19_TEAMS - 1);
                teams.insert(0, state.clone());
                rng.shuffle(&mut teams);
                let n = teams.len() as i64;
                e.total = 3 + if n % 2 == 0 {
                    n * (n - 2) / 4
                } else {
                    (n - 1) * (n - 1) / 4
                };
                (e.team, e.teams) = (Some(format!("{state} Under-19")), Some(teams));
            }
            _ if sides_in(k).is_some() => {
                let home = if local(k) { &self.club } else { state };
                let mut teams: Vec<String> = if local(k) {
                    self.clubs.keys().cloned().collect()
                } else {
                    self.world.club.franchises.clone()
                };
                teams.retain(|t| t != home);
                rng.shuffle(&mut teams);
                teams.truncate(sides_in(k).unwrap_or(0) - 1);
                teams.insert(0, home.clone());
                rng.shuffle(&mut teams);
                let n = teams.len() as i64;
                e.total = if local(k) {
                    round(n) + 1
                } else {
                    3 + if n >= YOUTH_GROUPS { two_groups(n) } else { round(n) }
                };
                e.team = Some(if local(k) {
                    home.clone()
                } else {
                    format!("{home} Under-{}", &k[1..3])
                });
                e.teams = Some(teams);
            }
            "u19wc" => {
                let others: Vec<&str> = U19_NATIONS.iter().map(|n| n.0).filter(|n| n != nation).collect();
                let some = rng.sample(others.len(), 7).into_iter().map(|i| others[i]).collect();
                e.teams = world_cup(&mut rng, some);
                (e.team, e.total) = (Some(format!("{nation} Under-19")), 15);
                e.label = format!("Under-19 World Cup {}", year + 1);
            }
            "state" => {
                let plays = self.in_state() && !all_away;
                (e.team, e.total) = (plays.then(|| state.clone()), self.world.match_total());
            }
            "oneday" => {
                let (groups, each) = ONE_DAY;
                let teams = self.best_states(data, k, groups * each);
                let n = teams.len() as i64;
                e.total = match (self.foreign(), n > ONE_LEAGUE) {
                    (false, _) => groups * round(each) + 7,
                    (true, true) => two_groups(n) + 3,
                    (true, false) => round(n) + 3,
                };
                (e.team, e.teams) = (Some(self.home(Fmt::Odi).into()), Some(teams));
            }
            "ranji" => {
                let teams = self.best_states(data, k, RANJI);
                let more = home_league::longer(nation).map_or(3, |x| i64::from(x.end == "final"));
                e.total = round(teams.len() as i64) + more;
                e.team = Some(self.home(Fmt::Test).into());
                if nation == "England" {
                    let div = home_league::division(data, self.home(Fmt::Test), teams.clone(), year).0;
                    e.label = format!("{} {div} {}", self.label(k), self.world.club.season_label);
                }
                e.teams = Some(teams);
            }
            "ipl" => {
                (e.team, e.total) = (self.team(), self.world.background_matches(data));
                e.label = format!("IPL {}", self.ipl().season_label);
            }
            "worldcup" | "odiwc" => {
                let touring = self.touring();
                let teams = if touring {
                    let mut teams = NATIONS.map(String::from).to_vec();
                    rng.shuffle(&mut teams);
                    teams
                } else {
                    world_cup(&mut rng, pathway::opponents(nation, Fmt::T20)).expect("a list")
                };
                // with ten sides the one-day cup is a league, as the real one was; the other has two groups
                let n = teams.len() as i64;
                e.total = 3 + if k == "odiwc" && touring {
                    round(n)
                } else {
                    n * (n / 2 - 1) / 2
                };
                (e.team, e.teams) = (Some(nation.clone()), Some(teams));
                let name = COMPS.iter().find(|c| c.0 == k).map_or("", |c| c.1);
                e.label = format!("{name} {}", year + 1);
            }
            _ if is_window(k) => {
                let d = self.picked[k].clone();
                (e.total, e.label) = self.abroad_event(data, &d);
                e.comp = "abroad".into();
                (e.team, e.league) = (Some(s(&d["team"])), Some(s(&d["league"])));
            }
            _ if leg_of(k).is_some() => {
                let (t, fmt) = leg_of(k).expect("seen above");
                let (d, leg) = (&self.picked["tours"][t], self.leg(k).expect("he plays in it"));
                let mut teams = vec![nation.clone(), s(&d["opp"])];
                if d["home"] != true {
                    teams.reverse();
                }
                let when = match t {
                    "tour3" => self.world.club.season_label.clone(),
                    "tour4" => (year + 1).to_string(),
                    _ => year.to_string(),
                };
                e.label = format!("{} in {}, {}s, {when}", teams[1], teams[0], india_words(fmt));
                (e.comp, e.leg) = (comp_of(k).into(), Some(k.into()));
                (e.team, e.teams, e.total) = (Some(nation.clone()), Some(teams), int(&leg["n"]));
            }
            _ => {
                let sides = pathway::opponents(nation, format_of(k));
                let n = sides.len() as i64;
                let from = self.rng("tour").randrange(n).expect("a side");
                let i = (year + if k == "odis" { 3 } else { 0 } + from) % n;
                let mut teams = vec![nation.clone(), sides[i as usize].to_string()];
                if k == "tests" && year % 2 == 0 {
                    teams.reverse(); // home and away in turn
                }
                let what = match k {
                    "odis" => "ODIs, ",
                    "tests" => "Tests, ",
                    _ => "",
                };
                e.label = format!("{} v {}, {what}{}", teams[0], teams[1], year + 1);
                (e.team, e.total) = (Some(nation.clone()), series_of(k).unwrap_or(1));
                e.teams = Some(teams);
            }
        }
        if tours::is_domestic(k) {
            e.gone = Some(self.internationals(data, k));
        }
        self.event = Some(e);
    }

    /// `_one_day_teams`: the states of the one-day trophy or his Ranji group: his, and the best others; abroad, all the
    /// sides of the country (an English man's: of his division).
    fn best_states(&self, data: &Data, k: &str, n: i64) -> Vec<String> {
        let w = &self.world;
        if self.foreign() {
            let its = |t: &String| home_league::plays_for(&self.nation, t).to_string();
            let mut teams: Vec<String> = w.club.franchises.iter().map(its).collect();
            teams.sort();
            teams.dedup();
            if k == "ranji" && self.nation == "England" {
                teams = home_league::division(data, self.home(Fmt::Test), teams, self.year()).1;
            }
            self.rng(&format!("{k}|{}", self.year())).shuffle(&mut teams);
            return teams;
        }
        let mut order: Vec<String> = w.elite().into_iter().chain(w.plate.iter().cloned()).collect();
        order.retain(|t| *t != self.state);
        self.rng(&format!("{k}|{}", self.year())).shuffle(&mut order);
        order.sort_by_key(|t| w.plate.contains(t));
        order.truncate(n as usize - 1);
        order.insert(0, self.state.clone());
        self.rng(&format!("{k} groups|{}", self.year())).shuffle(&mut order);
        order
    }

    /// `_args`: the arguments of the competition's `play_tournament` or `play_series`, and the men its squads name.
    fn args(&self, data: &Data) -> (Value, Vec<Player>) {
        let e = self.event.as_ref().expect("a competition");
        let men = RefCell::new(Vec::new());
        let put = |p: Player| {
            let mut m = men.borrow_mut();
            m.push(p);
            json!({"nth": m.len() - 1, "id": m[m.len() - 1].id})
        };
        let w = &self.world;
        let (k, fmt) = (e.comp.as_str(), format_of(&e.comp));
        let year = w.cond_year(data);
        let intl = |mut more: Value| {
            let comp = if fmt == Fmt::T20 { "t20i_full" } else { fmt.name() };
            (more["fmt"], more["comp"], more["year"]) = (fmt.name().into(), comp.into(), year.into());
            more
        };
        let dom = |mut more: Value| {
            (more["fmt"], more["comp"]) = (fmt.name().into(), w.club.league.as_str().into());
            (more["year"], more["win_points"]) = (year.into(), 4.into());
            more
        };
        let teams = || e.teams.iter().flatten();
        let state_side = |t: &String| {
            let ids = self.squad_of(t, fmt);
            let squad = ids.iter().map(|p| put(self.format_man(data, p, fmt)));
            json!({"name": t, "squad": squad.collect::<Vec<_>>()})
        };
        let longer_side = |t: &String| {
            let squad: Vec<Value> = self.longer_side(data, t, fmt).into_iter().map(put).collect();
            json!({"name": t, "nation": self.nation, "squad": squad})
        };
        let made_side = |label: &str, ps: Vec<Player>, mine: bool| {
            let mut squad: Vec<Value> = ps.into_iter().map(put).collect();
            if mine {
                squad.push(put(match fmt {
                    Fmt::T20 => self.him(data),
                    _ => self.format_man(data, ME, fmt),
                }));
            }
            json!({"name": label, "nation": self.nation, "squad": squad})
        };
        // the local sides; he has the place of a man of his kind in his
        let out = self.my_place();
        let club_side = |club: &String| {
            let mine = *club == self.club;
            let men: Vec<&Man> = self.clubs[club].iter().filter(|m| !(mine && m.id == out)).collect();
            made_side(club, pathway::players(data, &men, self.year(), fmt), mine)
        };
        // longer matches between sides of one country: on its Test grounds, with nobody at home
        let at_grounds = |mut v: Value| {
            let mut grounds = home_grounds(data).get(&self.nation).map(names_in).unwrap_or_default();
            self.rng(&format!("grounds|{}", self.year())).shuffle(&mut grounds);
            if !grounds.is_empty() {
                v["venues"] = json!(grounds);
            }
            v
        };
        let mut args = match k {
            "oneday" if self.foreign() => {
                let specs: Vec<Value> = teams().map(longer_side).collect();
                let groups = (specs.len() as i64 > ONE_LEAGUE).then_some(2);
                intl(json!({"teams": specs, "groups": groups, "knockout": "semis", "win_points": 4}))
            }
            "ranji" if self.foreign() => {
                let x = home_league::longer(&self.nation).expect("a country with a league");
                let mut v = intl(
                    json!({"teams": teams().map(longer_side).collect::<Vec<_>>(), "knockout": x.end,
                                        "match_kw": {"days": days(k)}}),
                );
                v["comp"] = x.scoring.into();
                at_grounds(v)
            }
            _ if sides_in(k).is_some() => {
                let specs: Vec<Value> = if local(k) {
                    teams().map(club_side).collect()
                } else {
                    let side = |t: &String| {
                        let ps = self.youth_players(data, t, &k[..3], fmt);
                        made_side(&format!("{t} Under-{}", &k[1..3]), ps, *t == self.state)
                    };
                    teams().map(side).collect()
                };
                let two = youth(k) && specs.len() as i64 >= YOUTH_GROUPS;
                let mut v = intl(json!({"teams": specs, "knockout": if local(k) { "final" } else { "semis" }}));
                if two {
                    v["groups"] = 2.into();
                }
                if fmt == Fmt::Test {
                    v["match_kw"] = json!({"days": days(k), "first_innings": true});
                    if days(k) == 2 {
                        v["match_kw"]["first_overs"] = FIRST_OVERS.into();
                        v["match_kw"]["last_hour"] = false.into();
                    }
                    at_grounds(v)
                } else {
                    v["win_points"] = 4.into();
                    v
                }
            }
            "oneday" => intl(
                json!({"teams": teams().map(state_side).collect::<Vec<_>>(), "groups": ONE_DAY.0,
                                    "knockout": "qf", "win_points": 4}),
            ),
            "ranji" => {
                // on India's Test grounds, with nobody at home
                let side = |t: &String| {
                    let mut v = state_side(t);
                    v["nation"] = t.as_str().into();
                    v
                };
                at_grounds(intl(
                    json!({"teams": teams().map(side).collect::<Vec<_>>(), "knockout": "semis",
                            "match_kw": {"days": days(k)}}),
                ))
            }
            "abroad" => {
                let d = self.deal().expect("he has signed").clone();
                self.abroad_args(data, &d, &mut |p| put(p))
            }
            "district" => {
                dom(json!({"teams": self.clubs.keys().map(club_side).collect::<Vec<_>>(), "knockout": "final"}))
            }
            "u19" | "u19wc" => {
                let home = if k == "u19" { &self.state } else { &self.nation };
                let side = |t: &String| {
                    let ps = self.youth_players(data, t, "u19", fmt);
                    made_side(&format!("{t} Under-19"), ps, t == home)
                };
                let v = json!({"teams": teams().map(side).collect::<Vec<_>>(), "groups": U19_GROUPS,
                               "knockout": "semis"});
                if k == "u19" { dom(v) } else { intl(v) }
            }
            "state" | "ipl" => {
                let mut one = |mut p: Player| {
                    if p.id == ME {
                        self.think(data, &mut p);
                    } else {
                        p.caps = self.matches_of(data, &p.id, Fmt::T20);
                    }
                    put(p)
                };
                if k == "state" {
                    w.play_args_of(data, &mut one)
                } else {
                    let c = self.ipl();
                    c.play_args_of(data, &w.players, &mut |r| one(c.match_man(data, r)))
                }
            }
            _ => {
                let mut specs: Vec<Value> = teams()
                    .map(|n| {
                        let squad: Vec<Value> = if n == &self.nation {
                            let ids = strings(self.picked.get(&squad_key(fmt)));
                            let man = |p: &String| match fmt {
                                Fmt::T20 if p == ME => self.him(data),
                                Fmt::T20 => Player {
                                    caps: self.matches_of(data, p, fmt),
                                    ..w.club.match_man(data, &w.players[p])
                                },
                                _ => self.format_man(data, p, fmt),
                            };
                            ids.iter().map(|p| put(man(p))).collect()
                        } else if self.touring() {
                            self.national_side(data, n, fmt).into_iter().map(put).collect()
                        } else {
                            let ids = &pathway::squads(data, fmt)[n];
                            let man = |p: &String| data.player(fmt, p, None, None, None, Mode::Blend);
                            ids.iter().map(|p| put(man(p))).collect()
                        };
                        json!({"name": n, "squad": squad})
                    })
                    .collect();
                match series_of(k) {
                    Some(_) => {
                        // one-day matches and T20s go round the host's Test grounds; a Test series finds its own
                        let host = teams().next().filter(|_| e.leg.is_some() && fmt != Fmt::Test);
                        let its = host.and_then(|n| home_grounds(data).get(n).map(names_in));
                        let mut grounds = its.unwrap_or_default();
                        self.rng(&format!("grounds|{}|{k}", self.year())).shuffle(&mut grounds);
                        let b = specs.swap_remove(1);
                        let mut v = json!({"team_a": specs.swap_remove(0), "team_b": b, "n": e.total});
                        if !grounds.is_empty() {
                            v["venues"] = json!(grounds);
                        }
                        intl(v)
                    }
                    None => {
                        let groups = (k != "odiwc" || !self.touring()).then_some(2);
                        intl(json!({"teams": specs, "groups": groups, "knockout": "semis"}))
                    }
                }
            }
        };
        if !["state", "ipl"].contains(&k) {
            args["seed"] = e.seed.into();
        }
        (args, men.into_inner())
    }

    /// `_my_place`: the man of his club he takes the place of: the weakest of his own kind.
    fn my_place(&self) -> String {
        let g = |t: &growth::Type| {
            if t.keeper {
                "wk"
            } else if t.bowls >= 3.4 {
                "bowl"
            } else if t.bowls != 0.0 {
                "ar"
            } else {
                "bat"
            }
        };
        let (men, mine) = (&self.clubs[&self.club], g(self.me().kind));
        let mut same: Vec<&Man> = men.iter().filter(|m| g(m.kind) == mine).collect();
        if same.is_empty() {
            same = men.iter().collect();
        }
        let friend = self.flags.get("friend").and_then(|f| f["id"].as_str());
        let others: Vec<&Man> = same.iter().copied().filter(|m| Some(m.id.as_str()) != friend).collect();
        let from = if others.is_empty() { same } else { others };
        py::min_by_key(from, |m| overall(m)).expect("a club has men").id.clone()
    }

    // ---------------------------------------------------------------- playing
    /// `play`: play the open competition on, past `matches` more matches of his side (None: all of them), up to the
    /// start of the next one. cards: the matches played so far; control: the person's part in his side's matches
    /// (`ControlSpec`; none: nobody plays his balls). Step the result with `step`.
    pub fn play<'d>(
        &mut self,
        data: &'d Data,
        mut cards: Cards,
        control: Option<Value>,
        matches: Option<i64>,
    ) -> Result<Playing<'d>, String> {
        self.away = false;
        if self.todo(data)?["kind"] != "comp" {
            return Err("There is no match to play now.".into());
        }
        // a card kept without its career (the program stopped between the two)
        let mut nos: Vec<i64> = cards.keys().copied().collect();
        nos.sort_unstable();
        for no in nos {
            let e = self.event.as_ref().expect("a competition");
            if e.team.as_ref().is_some_and(|t| plays(&cards[&no], t)) && !e.seen.contains(&no) {
                keep_told(Arc::make_mut(&mut cards[&no]), Vec::new());
                self.after(data, &cards[&no]);
            }
        }
        let (run, sides) = self.start_run(data, &cards, &control)?;
        Ok(Playing {
            run,
            sides,
            gone: None,
            cards,
            control,
            left: matches,
            his: false,
        })
    }

    fn start_run<'d>(
        &self,
        data: &'d Data,
        cards: &Cards,
        control: &Option<Value>,
    ) -> Result<(Played1<'d>, Squads), String> {
        let (mut args, men) = self.args(data);
        let teams = [args.get("teams"), args.get("plate").and_then(|p| p.get("teams"))];
        let squad = |t: &Value| list(&t["squad"]).iter().map(|x| int(&x["nth"]) as usize).collect();
        let sides = teams
            .into_iter()
            .flatten()
            .flat_map(list)
            .map(|t| (s(&t["name"]), squad(t)));
        let sides = sides.collect();
        let e = self.event.as_ref().expect("a competition");
        let (leads, captain) = (self.leads_now(), self.leads_side_of_event());
        if let Some(team) = &e.team {
            let mut man = control.clone().unwrap_or_else(|| json!({"manual": []}));
            man["player"] = ME.into();
            args["control"] = json!({team.as_str(): man});
            if captain {
                let lead = |sp: &mut Value| {
                    if sp["name"] == team.as_str() {
                        sp["captain"] = ME.into();
                    }
                };
                args["teams"].as_array_mut().into_iter().flatten().for_each(lead);
                for k in ["team_a", "team_b"] {
                    args.get_mut(k).into_iter().for_each(lead);
                }
            }
        }
        let mut run = if args.get("team_a").is_some() {
            start_series(data, &args)?
        } else {
            start_tournament(data, &args)?
        };
        run.report_matches(true);
        if let Some(team) = &e.team {
            run.desk().set_man(team, self.owed(), leads);
        }
        run.resume(Resumed {
            cards: Some(cards.clone()),
            men,
            ..Resumed::default()
        });
        Ok((run, sides))
    }

    /// Play on until a person is asked, a match is over, or the stretch or the competition is. answers: to the
    /// questions of the step before.
    pub fn step<'d>(&mut self, data: &'d Data, p: &mut Playing<'d>, answers: Vec<Answer>) -> Result<Went, String> {
        let went = self.go_on(data, p, answers);
        if went.is_err() {
            self.away = false;
        }
        went
    }

    fn go_on<'d>(&mut self, data: &'d Data, p: &mut Playing<'d>, answers: Vec<Answer>) -> Result<Went, String> {
        let mut answers = answers;
        loop {
            let step = p.run.step(std::mem::take(&mut answers))?;
            let e = self.event.as_mut().ok_or("There is no match to play now.")?;
            match step {
                Step::Ask(q) => return Ok(Went::Ask(q)),
                Step::Played(mut card) => {
                    let team = e.team.clone();
                    let his = team.as_ref().is_some_and(|t| plays(&card, t));
                    if let Some(t) = team.filter(|_| his) {
                        keep_told(Arc::make_mut(&mut card), p.run.desk().take_told(&t));
                    }
                    p.cards.insert(int(&card["match_no"]), card.clone());
                    e.played = p.cards.len() as i64;
                    if his {
                        self.after(data, &card);
                        p.his = true;
                        let last = self.event.as_ref().and_then(|e| e.mine.last());
                        if last.is_none_or(|r| r.away.is_none()) {
                            p.left = p.left.map(|n| n - 1);
                        }
                    }
                    return Ok(Went::Played(card, his));
                }
                Step::Next(mut m) => {
                    let team = e.team.clone();
                    self.send_away(data, p, &m);
                    let Some(t) = team.filter(|t| plays(&m, t)) else {
                        continue;
                    };
                    let away = self.is_away(int(&m["match_no"]));
                    if away != self.away {
                        self.away = away;
                        p.his = true;
                    }
                    if !away {
                        m["opp"] = opponent(&m, &t).into();
                        if let Some(e) = &mut self.event {
                            e.next = m;
                        }
                    }
                    // while he is away the side plays on without him: nothing to stop for
                    if !away && p.left.is_some_and(|n| n <= 0) {
                        let table = self.table(&p.cards);
                        if let Some(e) = &mut self.event {
                            e.table = table;
                        }
                        self.away = false;
                        return Ok(Went::Paused);
                    }
                    if std::mem::take(&mut p.his) {
                        // the captain has seen him play since: on from here with him as he is now
                        (p.run, p.sides) = self.start_run(data, &p.cards, &p.control)?;
                    }
                }
                Step::Done(res) => {
                    self.away = false;
                    self.finish(data, &res?)?;
                    return Ok(Went::Over);
                }
            }
        }
    }

    /// `play`, with nobody asked: true when the competition is over. on_match: each card as it is played.
    pub fn play_out(
        &mut self,
        data: &Data,
        cards: &mut Cards,
        matches: Option<i64>,
        mut on_match: impl FnMut(&Value),
    ) -> Result<bool, String> {
        let mut p = self.play(data, std::mem::take(cards), None, matches)?;
        let over = loop {
            match self.step(data, &mut p, Vec::new())? {
                Went::Ask(_) => return Err("nobody is there to answer".into()),
                Went::Played(card, _) => on_match(&card),
                Went::Paused => break false,
                Went::Over => break true,
            }
        };
        *cards = p.cards;
        Ok(over)
    }

    /// `_table`: the table of his group so far.
    fn table(&self, cards: &Cards) -> Value {
        let e = self.event.as_ref().expect("a competition");
        let Some(team) = e.team.as_ref().filter(|_| series_of(&e.comp).is_none()) else {
            return Value::Null;
        };
        let league: Vec<&Card> = cards.values().filter(|c| !truthy(c.get("knockout"))).collect();
        let stage = league
            .iter()
            .find(|c| plays(c, team))
            .map_or(&Value::Null, |c| &c["stage"]);
        let rows: Vec<Card> = league
            .iter()
            .filter(|c| c["stage"] == *stage)
            .map(|c| (*c).clone())
            .collect();
        let mut names: Vec<String> = rows.iter().flat_map(|c| strings(c.get("teams"))).collect();
        names.sort();
        names.dedup();
        let table = if format_of(&e.comp) == Fmt::Test {
            test_table(&rows, &names)
        } else {
            let k = e.comp.as_str();
            let four = local(k) || youth(k) || k == "state" || k == "oneday";
            points_table(&rows, &names, if four { 4 } else { 2 })
        };
        let short = |r: &Value| {
            let keys = ["team", "played", "won", "lost", "drawn", "points", "nrr"].into_iter();
            keys.filter_map(|k| Some((k.to_string(), r.get(k)?.clone())))
                .collect::<Map<_, _>>()
        };
        json!(table.iter().map(short).collect::<Vec<_>>())
    }

    /// `_event_base`: the scoring of the cricket being played.
    fn event_base(&self, data: &Data) -> Arc<Vec<BaselineRates>> {
        if let Some(x) = home_league::longer(&self.nation)
            && self.event.as_ref().is_some_and(|e| e.comp == "ranji")
        {
            return self.baseline(data, Fmt::Test, x.scoring);
        }
        match self.deal() {
            Some(d) => self.abroad_base(data, d),
            None => self.base(data, self.event_format()),
        }
    }

    fn event_format(&self) -> Fmt {
        self.event.as_ref().map_or(Fmt::T20, |e| format_of(&e.comp))
    }

    /// `_mark_of`: his match in runs against an ordinary man's at this level of cricket.
    fn mark_of(&self, data: &Data, m: &Value) -> f64 {
        let fmt = self.event_format();
        let long = fmt == Fmt::Test;
        let b = &self.event_base(data)[fmt.phase_index("middle").unwrap_or(0)];
        let dv = if long { b.runs / b.wkt } else { wicket_value(fmt) };
        let num = |x: &Value, k: &str| int(&x[k]) as f64;
        let mut v = 0.0;
        for x in list(&m["bat"]) {
            let out = if truthy(x.get("out")) { 1.0 } else { 0.0 };
            v += num(x, "runs") - b.runs * num(x, "balls") - dv * (out - b.wkt * num(x, "balls"));
        }
        for x in list(&m["bowl"]) {
            v += b.runs * num(x, "balls") - num(x, "runs") + dv * (num(x, "wickets") - b.wkt * num(x, "balls"));
        }
        py::round(growth::clamp(v * if long { LONG_MARK } else { 1.0 }, -25.0, 40.0), 1)
    }

    /// `_after`: a match of his side is over. The card has what his captain asked of him in it (`keep_told`).
    fn after(&mut self, data: &Data, card: &Value) {
        let (no, told) = (int(&card["match_no"]), list(&card["told"]));
        let with_nation = self.is_away(no);
        let e = self.event.as_mut().expect("a competition");
        e.seen.push(no);
        let (k, team) = (e.comp.clone(), e.team.clone().unwrap_or_default());
        let won = card["result"]["winner"] == team.as_str();
        let drawn = !truthy(card["result"].get("winner"));
        let (leg, league) = (e.leg.clone(), e.league.clone());
        let sides = |v: &Value| {
            v.as_object()
                .into_iter()
                .flat_map(|o| o.values())
                .cloned()
                .collect::<Vec<_>>()
        };
        let started = sides(&card["xi"])
            .iter()
            .any(|xi| list(xi).iter().any(|p| p["id"] == ME));
        let subs = sides(&card["impact_player"]);
        let came = subs.iter().any(|v| v["in_id"] == ME || v["out_id"] == ME);
        let mut row = Played {
            s: self.world.club.season_label.clone(),
            c: k.clone(),
            no,
            stage: s(&card["stage"]),
            opp: opponent(card, &team),
            team,
            won,
            text: s(&card["result"]["text"]),
            was_in: started || came,
            leg,
            league,
            away: None,
            hurt: None,
            did: None,
        };
        if !row.was_in && with_nation {
            row.away = Some(self.nation.clone());
            self.add_mine(row);
            return;
        }
        if !row.was_in {
            row.hurt = self.life.injury.as_ref().map(|j| j.what.clone());
            if row.hurt.is_some() {
                self.heal(1);
            }
            self.add_mine(row);
            return;
        }
        let m = his_match(card, ME);
        let rows = |k: &str, keys: &[&str]| -> Vec<Vec<i64>> {
            let one = |x: &Value, k: &str| {
                let v = &x[k];
                v.as_i64().unwrap_or_else(|| i64::from(truthy(Some(v))))
            };
            list(&m[k])
                .iter()
                .map(|x| keys.iter().map(|k| one(x, k)).collect())
                .collect()
        };
        let mark = self.mark_of(data, &m);
        let mut did = Did {
            bat: rows("bat", &["runs", "balls", "out", "fours", "sixes"])
                .into_iter()
                .filter_map(|r| r.try_into().ok())
                .collect(),
            bowl: rows("bowl", &["wickets", "runs", "balls"])
                .into_iter()
                .filter_map(|r| r.try_into().ok())
                .collect(),
            ct: int(&m["catches"]),
            pom: card["player_of_match"]["id"] == ME,
            mark,
            trust: 0.0,
        };
        self.count(&row, &did);
        if self.owe != 0 && !local(&k) {
            self.owe -= 1;
        }
        self.form.push(mark);
        keep_last(&mut self.form, FORM_N);
        // a captain is judged on results; a draw is neither
        let ways = match (self.leads_now(), won) {
            (true, true) => 1.0,
            (true, false) => {
                if drawn {
                    0.0
                } else {
                    -1.2
                }
            }
            _ => self.followed(told, &m) as f64,
        };
        let good = if mark > 8.0 {
            1.0
        } else if mark < -8.0 {
            -0.5
        } else {
            0.0
        };
        let gain = ways * 1.5 + if won { 0.5 } else { 0.0 } + good;
        did.trust = py::round(growth::clamp(gain, -4.0, 5.0), 1);
        let trust = self.trust + did.trust - (self.trust - 50.0) * 0.02;
        self.trust = py::round(growth::clamp(trust, 0.0, 100.0), 1);
        let step_up = 1.0 + (self.standard(&k) - overall(self.me())) / 30.0;
        self.work += 0.045 * growth::clamp(step_up, 0.4, 1.6) * share(&k);
        self.after_match(&k, row.leg.as_deref(), no);
        row.did = Some(did);
        self.log.push(row.clone());
        keep_last(&mut self.log, 600);
        if !local(&k) {
            let bat = |r: &Played| {
                let did = r.did.as_ref();
                (did.and_then(|d| d.bat.iter().map(|b| b[0]).max()).unwrap_or(0), 0)
            };
            let bowl = |r: &Played| {
                let did = r.did.as_ref();
                did.and_then(|d| d.bowl.iter().map(|b| (b[0], -b[1])).max())
                    .unwrap_or((0, 0))
            };
            let did = row.did.as_ref().expect("set above");
            if !did.bat.is_empty() {
                keep_best(&mut self.best.bat, &row, bat);
            }
            if !did.bowl.is_empty() {
                keep_best(&mut self.best.bowl, &row, bowl);
            }
        }
        self.add_mine(row);
    }

    fn add_mine(&mut self, row: Played) {
        if let Some(e) = &mut self.event {
            e.mine.push(row);
        }
    }

    /// `_followed`: did he do what his captain asked, whatever came of it? A count over what he was told.
    fn followed(&self, told: &[Value], m: &Value) -> i64 {
        let mut out = 0;
        let (quick, slow, tight, loose, last_n) = plan_rates(self.event_format());
        for (i, t) in told.iter().enumerate() {
            let same = |x: &&Value| x["side"] == t["side"] && x["innings"] == t["innings"];
            let end = told[i + 1..].iter().find(same);
            let bat = t["side"] == "bat";
            let mine = list(&m[if bat { "bat" } else { "bowl" }]).iter();
            let Some(last) = mine.rev().find(|x| x["innings"] == t["innings"]) else {
                continue;
            };
            let at = |k: &str| int(&end.unwrap_or(last)[k]);
            let (n, r) = (at("balls") - int(&t["balls"]), at("runs") - int(&t["runs"]));
            if n < 4 {
                continue;
            }
            let (rate, careful) = (r as f64 / n as f64, int(&t["bars"][1]) <= 5);
            out += match (bat, careful) {
                (true, true) => {
                    let gone = end.is_none() && truthy(last.get("out"));
                    if !gone || n >= last_n { 1 } else { -1 }
                }
                (true, false) => i64::from(rate >= quick) - i64::from(rate < slow),
                (false, true) => i64::from(rate <= tight) - i64::from(rate > loose),
                (false, false) => {
                    let w = end.map_or_else(|| int(&last["wickets"]), |e| int(&e["wkts"]));
                    i64::from(w - int(&t["wkts"]) > 0)
                }
            };
        }
        out.clamp(-2, 3)
    }

    /// `_count`: a match into his figures: by competition, and by competition and season.
    fn count(&mut self, row: &Played, did: &Did) {
        for key in [row.c.clone(), format!("{}|{}", row.c, row.s)] {
            let t = self.totals.entry(key).or_default();
            t.m += 1;
            t.won += i64::from(row.won);
            t.pom += i64::from(did.pom);
            t.ct += did.ct;
            for [r, b, out, f, x] in did.bat.iter().copied() {
                let no = out == 0;
                t.inns += 1;
                t.no += i64::from(no);
                (t.runs, t.balls) = (t.runs + r, t.balls + b);
                (t.fours, t.sixes) = (t.fours + f, t.sixes + x);
                t.f100 += i64::from(r >= 100);
                t.f50 += i64::from((50..100).contains(&r));
                if (r, no) > (t.hs, t.hs_no) {
                    (t.hs, t.hs_no) = (r, no);
                }
            }
            for [w, r, b] in did.bowl.iter().copied() {
                (t.overs, t.conc, t.w) = (t.overs + b, t.conc + r, t.w + w);
                *(if w >= 5 { &mut t.w5 } else { &mut t.w4 }) += i64::from(w >= 4);
                if t.best == (0, 0) || (w, -r) > (t.best.0, -t.best.1) {
                    t.best = (w, r);
                }
            }
        }
        let k = row.c.as_str();
        let (place, vs) = (self.label(k), format!("against {}", row.opp));
        let first = match k {
            "state" => {
                let debut = if self.foreign() { "Debut" } else { "State debut" };
                format!("{debut} for {}, {vs}.", self.state)
            }
            "ipl" => format!("IPL debut for {}, {vs}.", row.team),
            "series" => format!("{} debut, {vs}.", self.nation),
            "worldcup" => format!("World Cup debut, {vs}."),
            "oneday" => format!("One-day debut for {}, {vs}.", row.team),
            "odis" => format!("ODI debut, {vs}."),
            "abroad" => format!("A first match abroad, for {}, {vs}.", row.team),
            "ranji" => format!("{place} debut for {}, {vs}.", row.team),
            "tests" => format!("Test debut, {vs}."),
            "odiwc" => format!("ODI World Cup debut, {vs}."),
            _ => String::new(),
        };
        if !first.is_empty() {
            self.mark(&format!("debut_{k}"), first);
            let year = self.year();
            if FOR_INDIA.contains(&k) {
                self.rec_mut().cap_year.get_or_insert(year);
            }
        }
        for [r, ..] in did.bat.iter().copied() {
            let hundred = format!("100_{k}");
            if r >= 100 {
                self.mark(&hundred, format!("A first hundred in the {place}: {r} {vs}."));
            } else if r >= 50 && !self.flags.contains_key(&hundred) {
                // after a hundred it is no news
                self.mark(&format!("50_{k}"), format!("A first fifty in the {place}: {r} {vs}."));
            }
        }
        for [w, r, _] in did.bowl.iter().copied() {
            if w >= 4 {
                self.mark(&format!("4w_{k}"), format!("{w} for {r} {vs} in the {place}."));
            }
        }
    }

    /// `_finish`: the competition is over: the world's books, what was seen of him, and a line for his.
    fn finish(&mut self, data: &Data, res: &Value) -> Result<(), String> {
        let e = self.event.clone().expect("a competition");
        let k = e.comp.as_str();
        if k == "state" {
            self.world.record(data, res, None);
        } else if k == "ipl" {
            let news = strings(self.flags.shift_remove("ipl_news").as_ref());
            self.world.record_ipl(data, news, res, None);
        } else if !e.mine.is_empty() {
            self.observed(data, res);
        }
        let champ = &res["winner"];
        let marks: Vec<f64> = e.mine.iter().filter_map(|r| r.did.as_ref()).map(|d| d.mark).collect();
        let series = series_of(k).is_some();
        let result = if series { res["result"].clone() } else { Value::Null };
        let mut line = json!({"season": self.world.club.season_label, "comp": k, "label": e.label, "team": e.team,
                              "champion": champ, "m": marks.len(),
                              "of": e.mine.iter().filter(|r| r.away.is_none()).count(), "key": e.key(), "result": result});
        if let Some(t) = e
            .team
            .as_ref()
            .filter(|t| *champ == t.as_str() && !marks.is_empty() && !series)
        {
            self.say(format!("Champions: {t} win the {}.", e.label), true);
            line["won"] = true.into();
        }
        if e.team.is_none() && truthy(Some(champ)) {
            self.say(format!("{} win the {}.", s(champ), e.label), false);
        }
        if !marks.is_empty() {
            let n = marks.len();
            let avg = py::sum(marks) / n as f64;
            let par = self.mark_scale(data, k) + 2.0;
            if n >= 4 && avg > par {
                // he plays above himself: there is more in him than was thought
                let less = if e.leg.is_some() { TOUR_CEILING } else { 1.0 };
                let c = self.me().ceiling + py::min2(1.2, 0.12 * (avg - par)) * share(k) * less;
                self.me_mut().set_ceiling(c, 0.0, 97.0, 2);
            }
        }
        if side_of(k) == Some("state") && self.place(format_of(k)) == Some("state") {
            // fit, at home, and left out
            let out = |r: &&Played| !(r.was_in || r.hurt.is_some() || r.away.is_some());
            line["bench"] = e.mine.iter().filter(out).count().into();
        }
        self.history.push(line);
        self.next_step(data);
        self.todo(data).map(drop)
    }

    /// `_life`
    fn life_view(&self) -> Value {
        let (l, w) = (&self.life, &self.world);
        let captain = if self.leads(Some("state")) {
            "You"
        } else {
            l.captain.as_str()
        };
        let mut people = vec![
            json!({"who": "Coach", "name": l.coach}),
            json!({"who": "Captain", "name": captain}),
        ];
        for (x, who) in [(&l.friend, "Friend"), (&l.rival, "Rival")] {
            let Some(x) = x else { continue };
            let place = match w.players.get(&x.id) {
                Some(r) if r.retired.is_some() => "retired".to_string(),
                Some(_) => {
                    let side = self.ipl().team_of(&x.id).or_else(|| w.club.team_of(&x.id));
                    side.cloned().unwrap_or_default()
                }
                None => self.club.clone(),
            };
            people.push(json!({"who": who, "name": x.name, "where": place}));
        }
        let goal = |g| {
            let (v, ok) = self.progress(g);
            let mut x = json!(g);
            (x["value"], x["ok"]) = (v.into(), ok.into());
            x
        };
        let staff = |(k, a, n, t): &(&str, &str, i64, &str)| {
            let on = l.pays(k);
            json!({"id": k, "label": a, "price": n, "what": t, "on": on, "can": on || l.money >= *n as f64})
        };
        json!({"money": l.money, "earned": l.earned, "injury": l.injury,
               "goals": l.goals.iter().map(goal).collect::<Vec<_>>(), "people": people,
               "leads": l.leads.iter().map(|x| self.side_name(x)).collect::<Vec<_>>(), "said": l.said,
               "staff": crate::life::STAFF.iter().map(staff).collect::<Vec<_>>()})
    }

    /// `_mark_scale`: what a man of his level makes of a match at this level: runs, against an ordinary man of it.
    fn mark_scale(&self, data: &Data, k: &str) -> f64 {
        let fmt = format_of(k);
        let p = match fmt {
            Fmt::T20 => self.world.club.engine_player(data, self.rec()),
            _ => self.in_format(data, ME, fmt, By::Truth),
        };
        let base = self.base(data, fmt);
        let him = self.value(data, &p, fmt, &base);
        let ordinary = self.me().moved(self.standard(k) - overall(self.me()));
        let ordinary = self.like_me(data, &ordinary, fmt);
        (him - self.value(data, &ordinary, fmt, &base)) * if fmt == Fmt::Test { LONG_MARK } else { 1.0 }
    }

    /// `_observed`: what was seen of him in made-up or international cricket.
    fn observed(&mut self, data: &Data, res: &Value) {
        let truth = self.args(data).1.into_iter().map(|p| (p.id.clone(), p)).collect();
        let mut got = belief::league_obs(list(&res["matches"]), &truth, &self.event_base(data));
        if let Some(o) = got.swap_remove(ME) {
            self.add_seen(o);
        }
    }

    fn add_seen(&mut self, got: belief::Obs) {
        let obs = self.rec_mut().obs.get_or_insert_default();
        for (o, row) in obs.iter_mut().zip(got) {
            if let Some(row) = row {
                *o = Some(belief::add(o.take(), &row));
            }
        }
    }

    // ---------------------------------------------------------------- a year ends
    /// `_end`: the season in review.
    fn end(&mut self, data: &Data) -> Value {
        let season = self.world.club.season_label.clone();
        let goals = self.settle();
        let tail = format!("|{season}");
        let rows: Map<String, Value> = self
            .totals
            .iter()
            .filter_map(|(k, v)| Some((k.strip_suffix(&tail)?.to_string(), json!(v))))
            .collect();
        let must = self.must_stop();
        let text = if must {
            "Nobody has a place for you any more. It is time to stop."
        } else {
            "The season is over."
        };
        let comps: Vec<&Value> = self.history.iter().filter(|h| h["season"] == season.as_str()).collect();
        json!({"title": format!("The {season} season"), "age": self.age(), "totals": rows,
               "level": py::round(self.level(data, self.age()), 1), "aged": self.aged(data),
               "ceiling": growth::ceiling_words(self.me(), self.age()),
               "comps": comps, "goals": goals, "money": self.life.money, "may_stop": self.may_stop(),
               "may_go": self.may_go(data), "must_stop": must, "text": text})
    }

    fn new_year(&mut self, data: &Data) {
        let named = |f: &Fmt| strings(self.picked.get(&squad_key(*f))).iter().any(|i| i == ME);
        if self.leads(Some("india")) && self.touring() && self.life.injury.is_none() && !FORMATS.iter().any(named) {
            self.lose_lead("india", "he is not in any of its squads");
        }
        let (year, season) = (self.year(), self.world.club.season_label.clone());
        for (pid, r) in self.world.players.iter_mut().filter(|(_, r)| r.retired.is_none()) {
            // he, and the men who came up from his district
            let Some(m) = &mut r.made else { continue };
            r.obs = Some(growth::fade(r.obs.as_ref()));
            if pid != ME {
                growth::grow(m, year - r.born, Stretch::YEAR);
            }
        }
        self.world.advance(data);
        if let Some(new) = self.world.home.as_ref().and_then(|h| h.renamed.get(&self.state)) {
            self.state = new.clone();
        }
        let year = self.year();
        let names = self.names(data, &self.state);
        let pool = refs(&names);
        let friend = self.life.friend.as_ref().map(|f| f.id.clone());
        let mut rng = self.rng(&format!("clubs|{year}"));
        let nation = self.nation.clone();
        let mut left = pathway::district_year(&mut self.clubs, &mut rng, &pool, year, friend.as_deref(), &nation);
        let mut rng = self.rng(&format!("friend|{year}"));
        let club = &mut self.clubs[&self.club];
        let i = club.iter().position(|m| Some(&m.id) == friend.as_ref());
        if let Some(i) = i.filter(|i| overall(&club[*i]) >= FRIEND_UP) {
            // he goes up too, when he is good enough
            let up = club.remove(i);
            let who = pathway::Who {
                kind: up.kind.id,
                level: 28.0,
                age: 17,
                year,
                pid: format!("df-{year}"),
                nation: &nation,
                ceiling: None,
            };
            club.push(pathway::man(&mut rng, &pool, &mut HashSet::new(), who));
            left.insert(0, up);
        }
        self.joined(data, left);
        self.picked = Map::new();
        self.u19 = false;
        self.work = py::min2(self.work, 0.2);
        self.long_sides(data);
        self.life_new_year(data, season);
        // to say if he has moved up
        let mut was = Map::new();
        for f in FORMATS.into_iter().filter(|f| self.looked_at(*f)) {
            let q = self.india_now(data, f);
            was.insert(f.name().into(), json!([q["kind"], q["rank"]]));
        }
        self.flags.insert("india_was".into(), was.into());
    }

    pub(crate) fn friend_state(&self) -> String {
        let f = self.life.friend.as_ref();
        let of = f.and_then(|f| self.world.club.team_of(&f.id));
        of.unwrap_or(&self.state).clone()
    }

    // ---------------------------------------------------------------- another state
    /// `_states`: the states, how good each squad is thought to be, and whether he would get a place in it.
    fn sides(&self, data: &Data) -> Vec<Side> {
        let key = (self.year(), self.step, self.state.clone());
        if let Some((k, v)) = &*self.sides.borrow()
            && *k == key
        {
            return v.clone();
        }
        let side = |t: &String| {
            let ids: Vec<String> = self.locals(t).into_iter().filter(|p| p != ME).collect();
            let mut rows = self.rows_of(data, &ids);
            let top: Vec<f64> = rows.iter().take(13).map(|r| r.value).collect();
            let n = top.len().max(1) as f64;
            rows.push(self.my_row(data));
            let ask = Bar {
                entry: MOVE_ENTRY,
                stay: 0.0,
            };
            let fits = best_way(&rows, him_in(&rows), false, ask, None).1;
            (t.clone(), py::sum(top) / n, fits)
        };
        let all: Vec<Side> = self.world.club.franchises.iter().map(side).collect();
        *self.sides.borrow_mut() = Some((key, all.clone()));
        all
    }

    /// The states but his, with how much better they are thought to be than his, that would have him.
    fn would_have_him(&self, data: &Data) -> (f64, Vec<(f64, String)>) {
        let all = self.sides(data);
        let mine = all.iter().find(|x| x.0 == self.state).map_or(0.0, |x| x.1);
        let others = all.into_iter().filter(|x| x.2 && x.0 != self.state);
        (mine, others.map(|x| (x.1, x.0)).collect())
    }

    /// `weaker`: the best of the weaker states that would have him, of the few that look for a man this year.
    pub(crate) fn weaker(&self, data: &Data) -> Option<String> {
        let (mine, got) = self.would_have_him(data);
        let mut all = self.world.club.franchises.clone();
        all.sort();
        let look = self.rng(&format!("looking|{}", self.year())).sample(all.len(), LOOKING);
        let look: Vec<&String> = look.into_iter().map(|i| &all[i]).collect();
        let got = got.into_iter().filter(|x| x.0 < mine && look.contains(&&x.1));
        py::max_by_key(got, |x| x.clone()).map(|x| x.1)
    }

    pub(crate) fn stronger(&self, data: &Data) -> Option<String> {
        let (mine, got) = self.would_have_him(data);
        let got = got.into_iter().filter(|x| x.0 > mine + 0.8);
        py::min_by_key(got, |x| x.clone()).map(|x| x.1)
    }

    /// `benched`: what he played for his state in the season that is over, and the matches he could have played.
    pub(crate) fn benched(&self) -> (i64, i64) {
        let last = self.life.last.as_deref();
        let its = |h: &&Value| {
            last.is_some_and(|x| h["season"] == x) && h["comp"].as_str().and_then(side_of) == Some("state")
        };
        let rows = self.history.iter().filter(its);
        let one = |h: &Value| {
            let m = int(&h["m"]);
            (m, h.get("bench").map_or_else(|| int(&h["of"]) - m, int))
        };
        let (m, out) = rows.map(one).fold((0, 0), |a, b| (a.0 + b.0, a.1 + b.1));
        (m, m + out)
    }

    /// `on_bench`: did he spend that season on the bench of his state, in whose squad he still is?
    pub(crate) fn on_bench(&self) -> bool {
        let (m, n) = self.benched();
        let sat = n >= BENCH_MIN && m as f64 <= BENCH * n as f64;
        sat && !self.abroad() && self.age() >= BENCH_AGE && self.any_state() && !self.leads(Some("state"))
    }

    /// `_would_play`: the formats in which he would be in this side's best XI, with everybody there and a newcomer's
    /// trust.
    fn would_play(&self, data: &Data, franchise: &str) -> Vec<Fmt> {
        let plays = |fmt: &Fmt| {
            let fmt = *fmt;
            let longer = self.foreign() && fmt != Fmt::T20;
            let side = if longer {
                home_league::plays_for(&self.nation, franchise)
            } else {
                franchise
            };
            let ids = self.men_of(side, fmt).into_iter().chain([ME.to_string()]);
            let rows = self.rows(data, ids.map(Who::Id).collect(), fmt);
            let mut men: Vec<Player> = rows.into_iter().map(|r| r.p).collect();
            let most = if fmt == Fmt::T20 {
                self.limit(data, franchise, &mut men)
            } else {
                men.iter_mut().for_each(|p| p.caps = self.experience(data, &p.id, fmt));
                None
            };
            let xi = selection::pick(data, &men, fmt, &self.base(data, fmt), most).unwrap_or_default();
            xi.iter().any(|i| men[*i].id == ME)
        };
        self.as_new.set(true);
        let out = FORMATS.into_iter().filter(plays).collect();
        self.as_new.set(false);
        out
    }

    /// `taker`: the side that would play him in most formats, and in more than his own does; of those, the strongest. In a
    /// country of many sides only some have room for a man from outside.
    pub(crate) fn taker(&self, data: &Data) -> Taker {
        let key = (self.year(), self.step, self.state.clone());
        if let Some((k, v)) = &*self.asking.borrow()
            && *k == key
        {
            return v.clone();
        }
        let here = self.would_play(data, &self.state).len();
        let mut others = self.world.club.franchises.clone();
        others.retain(|x| *x != self.state);
        others.sort();
        let mut rng = self.rng(&format!("asking|{}", self.year()));
        let ask = rng.sample(others.len(), ASKING.min(others.len()));
        let ask: HashSet<&String> = ask.into_iter().map(|i| &others[i]).collect();
        let mut best: Option<(f64, String, Vec<Fmt>)> = None;
        for (side, v, _) in self.sides(data).into_iter().filter(|x| ask.contains(&x.0)) {
            let got = self.would_play(data, &side);
            let better = |b: &(f64, String, Vec<Fmt>)| (got.len(), v) > (b.2.len(), b.0);
            if got.len() > here && best.as_ref().is_none_or(better) {
                best = Some((v, side, got));
            }
        }
        let best = best.map(|b| (b.1, b.2));
        *self.asking.borrow_mut() = Some((key, best.clone()));
        best
    }

    /// `move`: he goes to another state. signed: they want him in their squad, whatever he is now.
    pub(crate) fn move_to(&mut self, data: &Data, to: &str, signed: bool) {
        self.flags.shift_remove("place"); // the new side has its own trials
        let was = std::mem::replace(&mut self.state, to.into());
        let inn = self.world.club.squads[&was].shift_remove(ME).is_some();
        if inn || signed || self.sides(data).iter().any(|x| x.0 == to && x.2) {
            self.world.club.squads[to].insert(ME.into(), 0);
            self.owe = CHANCE;
            // they asked for him: he keeps his place at his first trials there
            self.flags.insert("signed".into(), to.into());
            self.life.leads.retain(|x| x != "state");
            self.first_squad();
        }
        let year = self.year();
        self.new_club(data, &format!("district|{to}|{year}"), &format!("club|{to}|{year}"));
        for (i, m) in self.clubs.values_mut().flatten().enumerate() {
            m.id = format!("dm{year}-{i:03}");
        }
        (self.life.rival, self.life.stuck) = (None, 0);
        let mut rng = self.rng(&format!("captain|{to}"));
        self.life.captain = self.made_up(data, &mut rng, &crate::life::CAPTAINS);
        self.pick_people(data);
        self.trust = py::min2(self.trust, NEW_TRUST);
        self.say(format!("Moves from {was} to {to}."), true);
    }

    /// `scouted`: selectors watch him: a record of this many balls at what he really is.
    pub(crate) fn scouted(&mut self, data: &Data, balls: i64) {
        let n = self.me().kind.main.map(|w| if w.is_some() { balls } else { 0 });
        let p = self.world.club.engine_player(data, self.rec());
        let mut rng = self.rng(&format!("scout|{}|{}", self.year(), self.part()));
        let got = belief::outside_obs(&p, n, &self.base(data, Fmt::T20), &mut rng);
        self.add_seen(got);
    }

    // ---------------------------------------------------------------- the end
    fn may_stop(&self) -> bool {
        self.age() >= STOP_AGE
    }

    /// `must_stop`: nobody picks him any more, or he is simply too old.
    fn must_stop(&self) -> bool {
        let unwanted = || self.life.stuck >= 2 && !self.any_state() && self.team().is_none();
        self.age() >= LAST_AGE || (self.age() >= 33 && unwanted())
    }

    fn retire(&mut self) {
        let (age, year) = (self.age(), self.year());
        self.say(format!("{} retires at {age}.", self.name), true);
        let rec = self.record();
        for q in self.world.club.squads.values_mut() {
            q.shift_remove(ME);
        }
        self.leave_ipl();
        let r = self.rec_mut();
        (r.retired, r.left) = (Some(year), Some("retired".into()));
        self.over = json!({"age": age, "season": self.world.club.season_label});
        for (k, v) in rec.as_object().into_iter().flatten() {
            self.over[k] = v.clone();
        }
    }

    /// `next_world`: this world a year on, for another player to start in. He stays in its books under another id.
    pub fn next_world(&self, data: &Data) -> Result<StateCareer, String> {
        if !truthy(Some(&self.over)) {
            return Err("His career is not over yet.".into());
        }
        let n = 1 + self.world.players.keys().filter(|p| p.starts_with("was-me-")).count();
        let text = serde_json::to_string(&self.world).map_err(|e| e.to_string())?;
        let text = text.replace(&format!("\"{ME}\""), &format!("\"was-me-{n}\""));
        let v: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        let mut w = StateCareer::from_json(&v)?;
        w.nations = self.nations.borrow().as_ref().map(Nations::to_json);
        w.advance(data);
        Ok(w)
    }

    /// `record`: the career in one page: its best, its place in the books, and a rating of it.
    fn record(&self) -> Value {
        let totals: Map<String, Value> = COMPS
            .iter()
            .filter_map(|(k, _)| Some((k.to_string(), json!(self.totals.get(*k)?))))
            .collect();
        let mut ranks = Map::new();
        for (name, stats) in [
            (self.label("state"), &self.world.club.stats),
            ("IPL".into(), &self.ipl().stats),
        ] {
            let Some(mine) = stats.get(ME) else { continue };
            for (what, of) in [
                ("runs", (|x| x.runs) as fn(&crate::career::Stat) -> i64),
                ("wickets", |x| x.wkts),
            ] {
                let n = of(mine);
                if n != 0 {
                    let better = stats.values().filter(|x| of(x) > n).count();
                    ranks.insert(format!("{name} {what}"), json!([1 + better, n]));
                }
            }
        }
        let m = |ks: &[&str]| self.played(ks) as f64;
        let cups = self.history.iter().filter(|h| truthy(h.get("won"))).count();
        let peak = self.flags.get("peak");
        let top = peak.and_then(Value::as_f64).unwrap_or(30.0);
        let pts = [
            ("state", py::min2(12.0, 0.15 * m(&["state", "oneday"]))),
            ("ipl", py::min2(28.0, 0.2 * m(&["ipl"]) + 0.08 * m(&["abroad"]))),
            ("india", py::min2(30.0, INDIA_POINTS * m(&FOR_INDIA))),
            ("best", py::max2(0.0, py::min2(20.0, (top - 45.0) * 0.45))),
            ("cups", py::min2(10.0, 2.0 * cups as f64)),
        ];
        let n = py::round_int(py::sum(pts.iter().map(|x| x.1)));
        let words = match n {
            85.. => "One of the greats".to_string(),
            65.. => "A star of his time".into(),
            45.. => "A fine career".into(),
            _ => self.called(),
        };
        let points: Map<String, Value> = pts
            .iter()
            .map(|(k, v)| (k.to_string(), py::round(*v, 1).into()))
            .collect();
        let firsts: Vec<Value> = self
            .news
            .iter()
            .filter(|x| x.big)
            .map(|x| json!({"season": x.season, "age": x.age, "text": x.text}))
            .collect();
        json!({"rating": n, "words": words, "points": points, "ranks": ranks, "cups": cups, "best_bat": self.best.bat,
               "best_bowl": self.best.bowl, "firsts": firsts, "peak": peak, "earned": self.life.earned,
               "totals": totals})
    }

    /// `_called`: an ordinary career in a few words: the best cricket he played.
    fn called(&self) -> String {
        let m = |ks: &[&str]| self.played(ks);
        let home = m(&["state", "oneday", "ranji"]);
        if m(&FOR_INDIA) > 0 {
            format!("He played for {}", self.nation)
        } else if m(&["ipl"]) > 0 {
            "An IPL cricketer".into()
        } else if home >= 60 {
            let side = if self.foreign() { "league" } else { "state" };
            format!("A good {side} cricketer")
        } else if home > 0 && self.foreign() {
            format!("He played for {}", self.state)
        } else if home > 0 {
            "He played for his state".into()
        } else if m(&["abroad"]) > 0 {
            "He played in the leagues abroad".into()
        } else {
            let district = self.label("district") == "District League";
            format!(
                "A {} cricketer, and proud of it",
                if district { "district" } else { "local" }
            )
        }
    }

    /// `_joined`: district men good enough for better cricket go to the state's squad, as anybody would.
    fn joined(&mut self, data: &Data, men: Vec<Man>) {
        let year = self.year();
        for m in men.into_iter().take(2) {
            if self.world.club.squads[&self.state].len() >= FULL {
                break;
            }
            let id = m.id.clone();
            let r = crate::career::Rec {
                id: id.clone(),
                src: id.clone(),
                name: m.name.clone(),
                born: m.born,
                joined: year,
                made_up: true,
                form: None,
                teams: IndexMap::new(),
                obs: Some(Default::default()),
                cap_year: None,
                retired: None,
                ipl: None,
                look: None,
                made: Some(Box::new(m.named(String::new(), 0))),
                ..self.rec().clone()
            };
            self.world.players.insert(id.clone(), r);
            self.world.club.squads[&self.state].insert(id, 0);
        }
        self.world.club.draw_form(data, &mut self.world.players);
    }

    // ---------------------------------------------------------------- what the page shows
    pub fn view(&mut self, data: &Data) -> Result<Value, String> {
        let mut t = self.todo(data)?;
        if let Some(e) = &self.event {
            (t["next"], t["table"], t["mine"]) = (e.next.clone(), e.table.clone(), json!(e.mine));
        }
        let (me, c) = (self.me(), &self.world.club);
        let bowls = me.kind.bowls != 0.0;
        let worth = growth::now(data, me, self.age());
        let skill =
            |k: usize| json!({"id": growth::SKILLS[k], "label": growth::LABELS[k], "v": py::round(worth[k], 1)});
        let skills: Vec<Value> = (0..growth::SKILLS.len())
            .filter(|k| bowls || !growth::KEYS[1].contains(k))
            .map(skill)
            .collect();
        let totals = |by_season: bool| -> Map<String, Value> {
            let of = self.totals.iter().filter(|(k, _)| k.contains('|') == by_season);
            of.map(|(k, v)| (k.clone(), json!(v))).collect()
        };
        let labels: Map<String, Value> = LABELS.iter().map(|k| (k.to_string(), self.label(k).into())).collect();
        let focus: Vec<Value> = growth::FOCUS
            .iter()
            .filter(|f| bowls || !["bowling", "death", "new_ball"].contains(&f.0))
            // from 30 batting and bowling follow the age curves: only fitness can be worked on
            .filter(|f| growth::pace_at(self.age().max(START_AGE)) > 0.0 || ["all", "fitness"].contains(&f.0))
            .map(|f| json!({"id": f.0, "label": f.1}))
            .collect();
        let over = truthy(Some(&self.over));
        let card = if over { Value::Null } else { self.card(data) };
        let india = if over { Value::Null } else { self.india_card(data) };
        let first = json!({"name": self.name, "age": self.age(), "season": c.season_label, "state": self.state,
                "club": self.club, "team": self.team(), "in_state": self.in_state(), "type": me.kind.label,
                "type_id": me.kind.id, "hand": me.hand, "level": py::round(overall_of(me, &worth), 1),
                "aged": self.aged(data), "ceiling": growth::ceiling_words(me, self.age()), "skills": skills, "todo": t,
                "card": card, "india": india, "trust": py::round_int(self.trust)});
        let log: Vec<&Played> = self
            .log
            .iter()
            .rev()
            .filter(|r| year_of(&r.s) >= self.year() - 1)
            .collect();
        let last = json!({"form": last(&self.log, FORM_N), "form_runs": py::round(self.form_runs(), 1),
                "news": last(&self.news, 40).iter().rev().collect::<Vec<_>>(), "totals": totals(false),
                "seasons": totals(true), "log": log,
                "history": self.history.iter().rev().collect::<Vec<_>>(), "books": self.books(),
                "life": self.life_view(), "comps": labels, "nation": self.nation,
                "currency": currency::spec(&self.nation), "pace": self.pace,
                "difficulty": me.difficulty.as_deref().unwrap_or("real"), "over": self.over, "abroad": self.abroad(),
                "steps": self.steps(),
                "training": {"focus": focus, "effort": [{"id": "easy", "label": "Take it easy"},
                             {"id": "normal", "label": "Normal"}, {"id": "hard", "label": "Work hard"}]},
                "look": {"rec": self.rec().look, "face": me.face}});
        Ok(joined_up(first, last))
    }

    /// `books`: his figures added up as the record books do: T20, List A, first-class, and what is below them.
    fn books(&self) -> Vec<Value> {
        let mut out = Vec::new();
        for (name, comps) in BOOKS {
            let comps: Vec<&&str> = comps.iter().filter(|k| self.totals.contains_key(**k)).collect();
            let rows: Vec<&Total> = comps.iter().map(|k| &self.totals[**k]).collect();
            if rows.is_empty() {
                continue;
            }
            let mut v = json!({"name": name, "comps": comps});
            let rows_v: Vec<Value> = rows.iter().map(|r| json!(r)).collect();
            for f in rows_v[0].as_object().into_iter().flatten().map(|x| x.0) {
                if !["hs", "hs_no", "best"].contains(&f.as_str()) {
                    v[f] = rows_v.iter().map(|r| int(&r[f])).sum::<i64>().into();
                }
            }
            let hs = rows.iter().map(|r| (r.hs, r.hs_no)).max().unwrap_or_default();
            let bowled = rows.iter().filter(|r| r.overs != 0).map(|r| r.best);
            (v["hs"], v["hs_no"]) = (hs.0.into(), hs.1.into());
            v["best"] = json!(bowled.max_by_key(|b| (b.0, -b.1)).unwrap_or_default());
            out.push(v);
        }
        out
    }

    /// `steps`: the parts of a year that can come up for him.
    fn steps(&self) -> Vec<&'static str> {
        let ways = self.windows();
        let (age, team) = (self.age(), self.team().is_some());
        let touring = self.touring();
        let looked = FORMATS.iter().any(|f| self.looked_at(*f));
        let never = |k: &str| match k {
            "auction" | "ipl" => self.nation == NO_IPL,
            _ if tours::TOURS.contains(&k) => !touring || !looked,
            _ if leg_of(k).is_some() => !touring || self.leg(k).is_none(),
            _ if series_of(k).is_some() => touring,
            _ if pick_for(k, false).is_some() => {
                // (the format is the same with tours and without)
                let fmt = pick_for(k, false).map(format_of).expect("seen above");
                !self.looked_at(fmt) || touring && tours::cup(self.year()) != Some(fmt)
            }
            "u19wc" => age > U19_AGE,
            _ if youth(k) => age > if k.starts_with("u19") { U19_AGE } else { U23_AGE },
            _ => team && local(k),
        };
        let can = |k: &&&'static str| {
            if is_window(k) {
                ways.contains(*k)
            } else if self.abroad() {
                TRAIN.contains(*k) || **k == "end"
            } else {
                !never(k)
            }
        };
        STEPS.iter().filter(can).copied().collect()
    }

    // ---------------------------------------------------------------- storage
    /// The few words of the list of careers.
    pub fn history(&self) -> &[Value] {
        &self.history
    }

    /// The numbers of his own matches in a competition (`Open::key`) of this year.
    pub fn his_matches(&self, year: i64, key: &str) -> Vec<i64> {
        let of = |r: &&Played| {
            let comp = r.leg.as_deref().unwrap_or(&r.c);
            let rest = key.strip_suffix(comp);
            year_of(&r.s) == year && rest.is_some_and(|k| k.ends_with(r.league.as_deref().unwrap_or("")))
        };
        self.log.iter().filter(of).map(|r| r.no).collect()
    }

    pub fn head(&self, data: &Data) -> Value {
        json!({"name": self.name, "age": self.age(), "season": self.world.club.season_label, "state": self.state,
               "team": self.team(), "over": truthy(Some(&self.over)), "level": py::round_int(self.level(data, self.age())),
               "type": self.me().kind.label, "reached_state": self.reached_state()})
    }

    pub fn to_json(&self) -> Value {
        json!(self)
    }

    /// The saved career with its world (the sides and every player of it, by far the most of it), or without.
    fn save<S: Serializer>(&self, to: S, world: bool) -> Result<S::Ok, S::Error> {
        let clubs: IndexMap<&str, Vec<Value>> = self
            .clubs
            .iter()
            .map(|(k, men)| (k.as_str(), men.iter().map(Man::to_value).collect()))
            .collect();
        let mut m = to.serialize_map(None)?;
        entries!(m, "kind": "player", "version": VERSION, "seed": self.seed, "pace": self.pace, "state": self.state,
            "club": self.club, "step": self.step, "event": self.event, "trust": self.trust, "form": self.form,
            "owe": self.owe, "log": self.log, "totals": self.totals, "news": self.news, "report": self.report,
            "work": self.work, "clubs": clubs, "u19": self.u19, "picked": self.picked, "history": self.history,
            "flags": self.flags, "over": self.over, "name": self.name, "nation": self.nation, "life": self.life,
            "best": self.best, "world": world.then_some(&self.world), "nations": *self.nations.borrow());
        m.end()
    }

    pub fn from_json(v: &Value) -> Result<PlayerCareer, String> {
        fn read<T: DeserializeOwned>(v: &Value, k: &str) -> Result<T, String> {
            T::deserialize(&v[k]).map_err(|e| format!("the saved career's {k:?}: {e}"))
        }
        let mut clubs = Clubs::new();
        for (k, men) in v["clubs"].as_object().into_iter().flatten() {
            let men: Result<Vec<Man>, String> = list(men).iter().map(Man::from_value).collect();
            clubs.insert(k.clone(), men?);
        }
        let mut step: usize = read(v, "step")?;
        let mut flags: Map<String, Value> = read(v, "flags")?;
        let world = StateCareer::from_json(&v["world"])?;
        let version = int(&v["version"]);
        let old: Option<&[&str]> = match version {
            ..2 => Some(&STEPS_1),
            2 => Some(&STEPS_2),
            3 => Some(&STEPS_3),
            _ => None,
        };
        if let Some(old) = old {
            // the year had fewer parts (the longer formats, the days on which squads are named, the tours): he goes on
            // where he was, the new cricket starts next season
            let k = old.get(step).ok_or("the saved career's \"step\" is not one")?;
            step = STEPS.iter().position(|x| x == k).expect("all are still there");
            let next: Value = (world.club.year + i64::from(*k != "summer")).into();
            if version < 2 {
                flags.insert("formats_from".into(), next.clone());
            }
            flags.insert("tours_from".into(), next);
        }
        if step >= STEPS.len() {
            return Err("the saved career's \"step\" is not one".into());
        }
        Ok(PlayerCareer {
            seed: read(v, "seed")?,
            pace: read(v, "pace")?,
            state: read(v, "state")?,
            club: read(v, "club")?,
            step,
            event: read(v, "event")?,
            trust: read(v, "trust")?,
            form: read(v, "form")?,
            owe: read(v, "owe")?,
            log: read(v, "log")?,
            totals: read(v, "totals")?,
            news: read(v, "news")?,
            report: v["report"].clone(),
            work: read(v, "work")?,
            clubs,
            u19: read(v, "u19")?,
            picked: read(v, "picked")?,
            history: read(v, "history")?,
            flags,
            over: v["over"].clone(),
            name: read(v, "name")?,
            nation: read(v, "nation")?,
            life: read(v, "life")?,
            best: read(v, "best")?,
            world,
            u19_sides: RefCell::default(),
            sides: RefCell::default(),
            asking: RefCell::default(),
            as_new: Cell::default(),
            nations: RefCell::new(v.get("nations").filter(|n| n.is_object()).map(Nations::from_json)),
            away: false,
        })
    }
}

/// The saved career.
impl Serialize for PlayerCareer {
    fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        self.save(to, true)
    }
}

/// The saved career with null for its world.
pub struct WithoutWorld<'a>(pub &'a PlayerCareer);

impl Serialize for WithoutWorld<'_> {
    fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        self.0.save(to, false)
    }
}

type Played1<'d> = Run<'d, Result<Value, String>>;
/// The sides of a competition, and where their men stand among the run's (`Resumed::men`).
type Squads = Vec<(String, Vec<usize>)>;

/// A stretch of a competition being played (`PlayerCareer::step`).
pub struct Playing<'d> {
    run: Played1<'d>,
    sides: Squads,
    /// a match, and the men who miss it for their country
    gone: Option<(i64, BTreeSet<usize>)>,
    pub cards: Cards,
    control: Option<Value>,
    left: Option<i64>,
    /// a match of his was played since the run began
    his: bool,
}

impl<'d> Playing<'d> {
    /// The run of the match being played (context, captain, last balls).
    pub fn run(&self) -> &Run<'d, Result<Value, String>> {
        &self.run
    }
}

/// What came of a step.
pub enum Went {
    Ask(Vec<Question>),
    /// a match is over: its card, and whether his side played in it
    Played(Card, bool),
    /// the stretch is over, the competition is not
    Paused,
    Over,
}

/// Kept on the card: a match counted again after a stop is judged on what he was told then.
fn keep_told(card: &mut Value, told: Vec<Value>) {
    if card.get("told").is_none() {
        card["told"] = told.into();
    }
}

/// Where the winter's squad of the format is kept in `picked`.
fn squad_key(fmt: Fmt) -> String {
    match fmt {
        Fmt::T20 => "india".into(),
        _ => format!("india_{}", fmt.name()),
    }
}

fn refs(names: &[String]) -> Vec<&str> {
    names.iter().map(String::as_str).collect()
}

/// `list(x)`: the items of a list, or the keys of an object.
fn names_in(v: &Value) -> Vec<String> {
    match v {
        Value::Object(o) => o.keys().cloned().collect(),
        _ => strings(Some(v)),
    }
}

fn plays(card: &Value, team: &str) -> bool {
    list(&card["teams"]).iter().any(|t| t == team)
}

fn opponent(card: &Value, team: &str) -> String {
    let other = list(&card["teams"]).iter().find(|t| *t != team);
    other.map(s).unwrap_or_default()
}

fn last<T>(xs: &[T], n: usize) -> &[T] {
    &xs[xs.len().saturating_sub(n)..]
}

fn keep_last<T>(xs: &mut Vec<T>, n: usize) {
    xs.drain(..xs.len().saturating_sub(n));
}

/// His five best: `sorted([*best, row], key=..., reverse=True)[:5]`.
fn keep_best(best: &mut Vec<Played>, row: &Played, key: impl Fn(&Played) -> (i64, i64)) {
    best.push(row.clone());
    best.sort_by_key(|r| std::cmp::Reverse(key(r)));
    best.truncate(5);
}
