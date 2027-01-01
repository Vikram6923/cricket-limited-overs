//! Port of engine/history.py: historical teams, a nation over a year range ("India 2007-11"), as the Classic modes
//! pick them (docs/rust_rewrite_plan.md, phase 5).
//!
//! The squad is the most-capped players for the nation in those years (international matches from Cricsheet; ODIs
//! before 2002 and Tests before Cricsheet from career totals spread evenly over a career), 20 by default, with at
//! least one keeper. `IntlYears` holds what Python's `_intl_years` caches: build it once per format and keep it.

use crate::data::{Data, Fmt};
use crate::py;
use indexmap::IndexMap;
use serde::Deserialize;
use serde_json::{Value, json};

/// Full members of the ICC (scripts/build_ratings.py has the same list).
pub const FULL_MEMBERS: [&str; 12] = [
    "Afghanistan",
    "Australia",
    "Bangladesh",
    "England",
    "India",
    "Ireland",
    "New Zealand",
    "Pakistan",
    "South Africa",
    "Sri Lanka",
    "West Indies",
    "Zimbabwe",
];
/// The default squad: the 20 most-capped players of the period.
pub const SQUAD_SIZE: usize = 20;
/// A nation needs this many players in the period to be offered.
pub const MIN_PLAYERS: usize = 15;

#[derive(Deserialize)]
struct Year {
    #[serde(default)]
    teams: Option<IndexMap<String, f64>>,
}

#[derive(Deserialize)]
struct Raw {
    #[serde(default)]
    by_year: Option<IndexMap<String, Year>>,
}

#[derive(Deserialize)]
struct Pre2002 {
    #[serde(flatten)]
    all: Pre2002Part,
    /// two nations: each with its own years (Kepler Wessels)
    #[serde(default)]
    nations: Option<Vec<Pre2002Part>>,
}

#[derive(Deserialize)]
struct Pre2002Part {
    nation: String,
    first: i64,
    last: i64,
    #[serde(default)]
    matches: Option<f64>,
}

#[derive(Deserialize)]
struct Span {
    #[serde(default)]
    first: Option<i64>,
    #[serde(default)]
    last: Option<i64>,
    #[serde(default)]
    tests: Option<f64>,
}

#[derive(Deserialize)]
struct TestCareer {
    nation: String,
    #[serde(flatten)]
    span: Span,
    #[serde(default)]
    pre: Option<Span>,
}

/// year -> team -> matches
pub(crate) type IntlBy = IndexMap<i64, IndexMap<String, f64>>;

/// `_intl_years(fmt)`: player -> year -> team -> matches, international matches only (in Python's dict order).
pub struct IntlYears {
    fmt: Fmt,
    pub(crate) by: IndexMap<String, IntlBy>,
}

fn years(first: i64, last: i64) -> Vec<i64> {
    (first..=last).collect()
}

impl IntlYears {
    pub fn new(data: &Data, fmt: Fmt) -> Result<Self, String> {
        let file = format!("raw_stats/{}", fmt.raw_stats()[0]);
        let raw: IndexMap<String, Raw> = data.parse(&file).map_err(|e| e.to_string())?;
        let mut by: IndexMap<String, IntlBy> = IndexMap::new();
        for (pid, r) in raw {
            let mut ys = IndexMap::new();
            for (y, rec) in r.by_year.into_iter().flatten() {
                let y: i64 = y.parse().map_err(|_| format!("{file}: year {y:?}"))?;
                ys.insert(y, rec.teams.unwrap_or_default());
            }
            by.insert(pid, ys);
        }
        if fmt == Fmt::Odi {
            // before Cricsheet: Wikipedia career totals, matches spread evenly over the years
            let pre: Option<IndexMap<String, Pre2002>> = data
                .parse_optional("raw_stats/pre2002_players.json")
                .map_err(|e| e.to_string())?;
            for (pid, q) in pre.into_iter().flatten() {
                let covered: Vec<i64> = by.get(&pid).map_or(Vec::new(), |b| b.keys().copied().collect());
                let parts = q.nations.filter(|n| !n.is_empty()).unwrap_or_else(|| vec![q.all]);
                for part in parts {
                    let ys = years(part.first, part.last);
                    let m = part.matches.unwrap_or(0.0);
                    if m == 0.0 || ys.is_empty() {
                        continue;
                    }
                    let b = by.entry(pid.clone()).or_default();
                    for y in ys.iter().filter(|y| !covered.contains(y)) {
                        let share = m / ys.len() as f64;
                        b.entry(*y).or_default().insert(part.nation.clone(), share);
                    }
                }
            }
        }
        if fmt == Fmt::Test {
            // before and outside Cricsheet (1877 on): career totals, Tests spread evenly over the years
            let pre: Option<IndexMap<String, TestCareer>> = data
                .parse_optional("raw_stats/test_careers.json")
                .map_err(|e| e.to_string())?;
            for (pid, q) in pre.into_iter().flatten() {
                let part = if by.contains_key(&pid) {
                    q.pre.as_ref()
                } else {
                    Some(&q.span)
                };
                let Some(part) = part.filter(|p| p.tests.is_some_and(|t| t != 0.0)) else {
                    continue;
                };
                let ys = years(part.first.unwrap_or(0), part.last.unwrap_or(-1));
                let b = by.entry(pid).or_default();
                let mut free: Vec<i64> = ys.iter().copied().filter(|y| !b.contains_key(y)).collect();
                if free.is_empty() {
                    free = ys;
                }
                let share = part.tests.unwrap_or(0.0) / free.len() as f64;
                for y in free {
                    let t = b.entry(y).or_default();
                    *t.entry(q.nation.clone()).or_insert(0.0) += share;
                }
            }
        }
        Ok(IntlYears { fmt, by })
    }

    /// `first_year`
    pub fn first_year(&self) -> Option<i64> {
        self.by.values().flat_map(|b| b.keys()).min().copied()
    }

    /// `last_year`
    pub fn last_year(&self) -> Option<i64> {
        self.by.values().flat_map(|b| b.keys()).max().copied()
    }

    /// `appearances`: player -> matches for the nation in [y1, y2].
    pub fn appearances(&self, nation: &str, y1: i64, y2: i64) -> IndexMap<&str, f64> {
        let mut out = IndexMap::new();
        for (pid, b) in &self.by {
            let n: f64 = py::sum(
                b.iter()
                    .filter(|(y, _)| (y1..=y2).contains(*y))
                    .map(|(_, t)| t.get(nation).copied().unwrap_or(0.0)),
            );
            if n != 0.0 {
                out.insert(pid.as_str(), n);
            }
        }
        out
    }

    /// `nations`: nations with at least `min_players` players in the period, most matches first (name, about how
    /// many matches).
    pub fn nations(&self, y1: i64, y2: i64, min_players: usize) -> Vec<(String, i64)> {
        // nation -> appearances, players
        let mut total: IndexMap<&str, (f64, usize)> = IndexMap::new();
        for b in self.by.values() {
            let mut his: IndexMap<&str, f64> = IndexMap::new(); // as `appearances` counts them
            for (_, teams) in b.iter().filter(|(y, _)| (y1..=y2).contains(*y)) {
                for (t, n) in teams {
                    total.entry(t).or_default().0 += n;
                    *his.entry(t).or_insert(0.0) += n;
                }
            }
            for (t, _) in his.iter().filter(|(_, n)| **n != 0.0) {
                total[t].1 += 1;
            }
        }
        let mut rows: Vec<(String, i64)> = total
            .iter()
            .filter(|(_, (_, players))| *players >= min_players)
            .map(|(t, (n, _))| (t.to_string(), py::round_int(n / 11.0)))
            .collect();
        rows.sort_by(|a, b| (-a.1, &a.0).cmp(&(-b.1, &b.0)));
        rows
    }

    /// `squad`: the nation's players in the period, most-capped first (the first `size`, keeping a keeper).
    pub fn squad(&self, data: &Data, nation: &str, y1: i64, y2: i64, size: Option<usize>) -> Vec<String> {
        let apps = self.appearances(nation, y1, y2);
        let mut ranked: Vec<(&str, f64)> = apps.into_iter().collect();
        ranked.sort_by(|a, b| (-a.1).partial_cmp(&-b.1).expect("a number").then(a.0.cmp(b.0)));
        let ranked: Vec<String> = ranked.into_iter().map(|(p, _)| p.to_string()).collect();
        let Some(size) = size else { return ranked };
        let mut out: Vec<String> = ranked.iter().take(size).cloned().collect();
        let keeper = |p: &&String| data.is_keeper(self.fmt, p);
        if !out.iter().any(|p| keeper(&p))
            && let Some(last) = out.last_mut()
            && let Some(k) = ranked.iter().skip(size).find(keeper)
        {
            *last = k.clone();
        }
        out
    }

    /// `historical_team`: the team spec (name, squad, years, years_mode, nation).
    #[allow(clippy::too_many_arguments)]
    pub fn historical_team(
        &self,
        data: &Data,
        nation: &str,
        y1: i64,
        y2: i64,
        size: Option<usize>,
        name: Option<&str>,
        years_mode: &str,
    ) -> Result<Value, String> {
        let ids = self.squad(data, nation, y1, y2, size);
        if ids.len() < 11 {
            let f = match self.fmt {
                Fmt::T20 => "T20".to_string(),
                Fmt::Odi => "ODI".to_string(),
                Fmt::Test => "Test".to_string(),
            };
            return Err(format!(
                "Only {} players played for {nation} in {f}s in {y1}-{y2}.",
                ids.len()
            ));
        }
        let name = name
            .filter(|n| !n.is_empty())
            .map_or_else(|| team_name(nation, y1, y2), String::from);
        Ok(json!({"name": name, "squad": ids, "years": [y1, y2], "years_mode": years_mode, "nation": nation}))
    }
}

/// `team_name`: "India 2011", "India 2007-11", "India 1999-2003".
pub fn team_name(nation: &str, y1: i64, y2: i64) -> String {
    if y1 == y2 {
        return format!("{nation} {y1}");
    }
    let (a, b) = (y1.to_string(), y2.to_string());
    let tail = if a.get(..2) == b.get(..2) {
        b.get(b.len().saturating_sub(2)..).unwrap_or(&b).to_string()
    } else {
        b
    };
    format!("{nation} {y1}-{tail}")
}
