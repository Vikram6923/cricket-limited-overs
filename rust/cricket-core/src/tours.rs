//! Port of engine/tours.py: a nation's international year, in a career as one player: four tours a season, at home and
//! away, each with Tests, one-day matches and T20s, and the days they take, counted from 1 June. A man on a tour misses
//! the matches of his state played on those days. (Where the numbers come from is in the Python module.)

use crate::data::Fmt;
use crate::nations::{NATIONS, NO_TESTS};
use crate::py;
use serde_json::{Value, json};

pub(crate) const TOURS: [&str; 4] = ["tour1", "tour2", "tour3", "tour4"];
/// the days of each, and of the two in the winter of a World Cup, which comes after them (`CUP_WINTER`)
const DAYS: [(f64, f64); 4] = [(10.0, 75.0), (100.0, 160.0), (166.0, 226.0), (230.0, 287.0)];
const CUP_DAYS: [(f64, f64); 4] = [DAYS[0], DAYS[1], (164.0, 208.0), (212.0, 247.0)];
/// The formats of a tour in the order they are played.
pub(crate) const ORDER: [[Fmt; 3]; 4] = [
    [Fmt::Test, Fmt::Odi, Fmt::T20],
    [Fmt::T20, Fmt::Odi, Fmt::Test],
    [Fmt::Odi, Fmt::T20, Fmt::Test],
    [Fmt::Test, Fmt::Odi, Fmt::T20],
];
/// The countries whose season it is.
const HOSTS: [&[&str]; 4] = [
    &["England", "West Indies", "Sri Lanka"],
    &["India", "Pakistan", "Bangladesh", "England", "Sri Lanka", "Afghanistan"],
    &["Australia", "South Africa", "New Zealand"],
    &[
        "India",
        "Australia",
        "South Africa",
        "New Zealand",
        "Pakistan",
        "Bangladesh",
        "West Indies",
        "Afghanistan",
    ],
];

/// Tests, one-day matches and T20s a year, the World Cups included (`WORK`).
fn work(nation: &str) -> [f64; 3] {
    match nation {
        "India" => [10.3, 20.7, 19.7],
        "England" => [13.0, 18.1, 12.1],
        "Australia" => [11.2, 17.3, 12.1],
        "South Africa" => [8.9, 17.0, 12.0],
        "New Zealand" => [8.1, 19.2, 14.7],
        "Pakistan" => [7.3, 17.0, 17.1],
        "Sri Lanka" => [8.9, 18.8, 13.2],
        "West Indies" => [8.2, 17.0, 14.7],
        "Bangladesh" => [6.3, 13.9, 13.9],
        _ => [0.0, 14.0, 13.0],
    }
}

/// of the one-day matches and T20s a year at World Cups
const CUPS: f64 = 2.5;
const BIG: [&str; 3] = ["India", "Australia", "England"];
/// days between two series
const BETWEEN: f64 = 5.0;

/// India and Pakistan meet only at World Cups (`APART`).
fn apart(a: &str, b: &str) -> bool {
    matches!((a, b), ("India", "Pakistan") | ("Pakistan", "India"))
}

/// The days a match takes (`DAYS_EACH`).
fn days_each(fmt: Fmt) -> f64 {
    match fmt {
        Fmt::Test => 8.0,
        Fmt::Odi => 3.0,
        Fmt::T20 => 2.5,
    }
}

/// `DOMESTIC`: the days of a country's T20 competition, its one-day one and its first-class one (which may have two
/// parts). None: the league stops the internationals.
pub(crate) fn domestic(nation: &str, comp: &str) -> Option<&'static [(f64, f64)]> {
    Some(match (nation, comp) {
        ("India", "state") => &[(177.0, 200.0)],
        ("India", "oneday") => &[(206.0, 231.0)],
        ("India", "ranji") => &[(136.0, 171.0), (235.0, 272.0)],
        ("England", "state") => &[(35.0, 75.0)],
        ("England", "oneday") => &[(62.0, 90.0)],
        ("England", "ranji") => &[(0.0, 38.0), (92.0, 118.0)],
        ("Australia", "state") => &[(195.0, 236.0)],
        ("Australia", "oneday") => &[(110.0, 170.0)],
        ("Australia", "ranji") => &[(125.0, 180.0), (240.0, 290.0)],
        ("New Zealand", "state") => &[(207.0, 245.0)],
        ("New Zealand", "oneday") => &[(170.0, 225.0)],
        ("New Zealand", "ranji") => &[(140.0, 185.0), (255.0, 300.0)],
        ("South Africa", "oneday") => &[(115.0, 150.0)],
        ("South Africa", "ranji") => &[(150.0, 200.0), (260.0, 300.0)],
        ("Pakistan", "oneday") => &[(160.0, 190.0)],
        ("Pakistan", "ranji") => &[(125.0, 185.0)],
        ("Bangladesh", "state") => &[(205.0, 235.0)],
        ("Bangladesh", "oneday") => &[(270.0, 300.0)],
        ("Bangladesh", "ranji") => &[(135.0, 185.0)],
        ("Sri Lanka", "state") => &[(30.0, 60.0)],
        ("Sri Lanka", "oneday") => &[(160.0, 190.0)],
        ("Sri Lanka", "ranji") => &[(235.0, 285.0)],
        ("West Indies", "state") => &[(75.0, 111.0)],
        ("West Indies", "oneday") => &[(140.0, 165.0)],
        ("West Indies", "ranji") => &[(225.0, 290.0)],
        _ => return None,
    })
}

/// The days of the leagues abroad (`ABROAD`).
pub(crate) fn abroad(window: &str) -> (f64, f64) {
    match window {
        "away_summer" => (15.0, 45.0),
        "away_autumn" => (75.0, 111.0),
        _ => (200.0, 245.0),
    }
}

/// `cup`: the World Cup at the end of a season's winter. The T20 one of 2020 was held a year late.
pub(crate) fn cup(year: i64) -> Option<Fmt> {
    let y = year + 1;
    if y.rem_euclid(4) == 3 {
        Some(Fmt::Odi)
    } else if y.rem_euclid(2) == 0 || y == 2021 {
        Some(Fmt::T20)
    } else {
        None
    }
}

/// `_opponents`: by tour: the opponent, and is it at home; everybody at most once a year.
fn opponents(nation: &str, year: i64, turn: i64) -> [(&'static str, bool); 4] {
    let mut out: [Option<(&str, bool)>; 4] = [None; 4];
    let mut used = vec![nation];
    // the tours first: only a host can be toured
    for (i, hosts) in HOSTS.iter().enumerate() {
        if hosts.contains(&nation) {
            continue;
        }
        let row: Vec<&'static str> = hosts
            .iter()
            .copied()
            .filter(|n| !used.contains(n) && !apart(n, nation))
            .collect();
        let n = row[(year + turn + i as i64).rem_euclid(row.len() as i64) as usize];
        out[i] = Some((n, false));
        used.push(n);
    }
    let others: Vec<&'static str> = NATIONS
        .iter()
        .copied()
        .filter(|n| *n != nation && !apart(n, nation))
        .collect();
    let len = others.len() as i64;
    let mut at = 2 * year + turn;
    out.map(|x| {
        x.unwrap_or_else(|| {
            let next = (0..len).map(|j| others[(at + j).rem_euclid(len) as usize]);
            let n = { next }.find(|n| !used.contains(n)).expect("nine others, four tours");
            at += 1;
            used.push(n);
            (n, true)
        })
    })
}

/// `_sizes`: matches a tour, from the usual length of its series to as many a year as the nation plays.
fn sizes(mut got: [Option<i64>; 4], want: f64, least: i64, most: i64) -> [Option<i64>; 4] {
    let sum = |g: &[Option<i64>; 4]| g.iter().flatten().sum::<i64>() as f64;
    let each = |g: &[Option<i64>; 4]| {
        g.iter()
            .enumerate()
            .filter_map(|(t, n)| Some((n.as_ref().copied()?, t)))
            .collect::<Vec<_>>()
    };
    while let Some((n, t)) = each(&got).into_iter().max().filter(|_| sum(&got) > want + 1.0) {
        if n > least {
            got[t] = Some(n - 1);
        } else if sum(&got) - least as f64 >= want - 1.0 {
            got[t] = None;
        } else {
            break;
        }
    }
    while let Some((n, t)) = each(&got).into_iter().min().filter(|_| sum(&got) < want - 0.5) {
        if n >= most {
            break;
        }
        got[t] = Some(n + 1);
    }
    got
}

/// `plan`: the season's tours: {"opp", "home", "legs": [{"fmt", "n", "from", "to"}]} each, the legs in the order they
/// are played.
pub(crate) fn plan(nation: &str, year: i64, turn: i64) -> [Value; 4] {
    let (with, wc) = (opponents(nation, year, turn), cup(year));
    let [want_test, mut want_odi, mut want_t20] = work(nation);
    // more of the format of the next World Cup, fewer of the other
    for (fmt, want) in [(Fmt::Odi, &mut want_odi), (Fmt::T20, &mut want_t20)] {
        let k = match wc {
            None => 1.0,
            Some(f) if f == fmt => 1.15,
            Some(_) => 0.85,
        };
        *want = (*want - CUPS) * k;
    }
    let no_tests = |n: &str| NO_TESTS.contains(&n);
    let mut tests: [Option<i64>; 4] = std::array::from_fn(|i| {
        let opp = with[i].0;
        if no_tests(opp) || no_tests(nation) {
            None
        } else if BIG.contains(&opp) && BIG.contains(&nation) {
            Some(5)
        } else {
            Some(if (year + i as i64).rem_euclid(2) != 0 { 3 } else { 2 })
        }
    });
    if wc.is_some() && tests[3].is_some() {
        tests[3] = Some(2); // a short one: the World Cup is next
    }
    let n = |fmt: Fmt| match fmt {
        Fmt::Test => sizes(tests, want_test, 2, 5),
        Fmt::Odi => sizes([Some(3); 4], want_odi, 3, 5),
        Fmt::T20 => sizes([Some(3); 4], want_t20, 3, 5),
    };
    std::array::from_fn(|t| {
        let (a, b) = if wc.is_some() { CUP_DAYS[t] } else { DAYS[t] };
        let legs: Vec<(Fmt, i64)> = ORDER[t].iter().filter_map(|f| Some((*f, n(*f)[t]?))).collect();
        let need = py::sum(legs.iter().map(|(f, k)| days_each(*f) * *k as f64)) + BETWEEN * (legs.len() as f64 - 1.0);
        let scale = py::min2(1.0, (b - a) / py::max2(1.0, need));
        let mut at = a;
        let mut rows = Vec::new();
        for (f, k) in legs {
            let end = at + days_each(f) * k as f64 * scale;
            rows.push(json!({"fmt": f.name(), "n": k, "from": py::round(at, 1), "to": py::round(end, 1)}));
            at = end + BETWEEN * scale;
        }
        json!({"opp": with[t].0, "home": with[t].1, "legs": rows})
    })
}

/// Can his country keep him from this competition: is it one of cricket at home (`DOMESTIC["India"]`)?
pub(crate) fn is_domestic(comp: &str) -> bool {
    matches!(comp, "state" | "oneday" | "ranji")
}

/// `day_of`: the day on which this part (0 to 1) of a domestic competition has been played; None if it stops the
/// internationals.
pub(crate) fn day_of(nation: &str, comp: &str, part: f64) -> Option<f64> {
    let spans = domestic(nation, comp)?;
    let mut left = part * spans.iter().map(|(a, b)| b - a).sum::<f64>();
    for (a, b) in spans {
        if left <= b - a {
            return Some(a + left);
        }
        left -= b - a;
    }
    spans.last().map(|x| x.1)
}
