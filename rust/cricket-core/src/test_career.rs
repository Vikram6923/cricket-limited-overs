//! Port of engine/test_career.py: the Test nations, season after season, from a real year onward: every nation meets
//! every other, the top two play a final; players age and retire, real and then made-up debutants arrive.

use crate::aging::{Ref, SIDES, ref_of, ref_value};
use crate::career::{
    Form, Stats, add_stats, form_of, form_value, leaders, most, new_name, ordinal, taken_names, titles,
};
use crate::data::{BaselineRates, Data, Fmt, METRICS, Player};
use crate::history::FULL_MEMBERS;
use crate::made::Made;
use crate::py;
use crate::pymath::{exp, log};
use crate::pyrand::PyRandom;
use crate::test_captain::{Group, batting_value, group};
use crate::test_selection;
use crate::tournament::{int, list, match_count, match_players, s, strings};
use indexmap::{IndexMap, IndexSet};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, OnceLock};

const FMT: Fmt = Fmt::Test;
const COMP: &str = "test_full";
/// from here most Tests have ball-by-ball records, so ratings have their years
const FIRST_YEAR: i64 = 2005;
const SQUAD: usize = 18;
const IDLE_YEARS: i64 = 3;
const OLDEST: i64 = 44;
const NEWCOMER_YEARS: i64 = 5;
const MIN_NATIONS: usize = 3;
/// a nation's players at the start: those who played for it in this many years before
const START_WINDOW: i64 = 2;

/// data/engine/career_test.json (`tables`).
#[derive(Debug, Deserialize)]
pub(crate) struct Tables {
    ages: [i64; 2],
    curve: HashMap<String, HashMap<String, HashMap<String, f64>>>,
    pub(crate) drift: HashMap<String, HashMap<String, crate::aging::Drift>>,
    pub(crate) retire: HashMap<String, f64>,
    pub(crate) debut_age: i64,
    #[serde(default = "established")]
    established: i64,
    #[serde(default = "regular")]
    regular: i64,
}

fn established() -> i64 {
    20
}

fn regular() -> i64 {
    3
}

/// What Test careers keep of the data (Python's `lru_cache`s).
#[derive(Default)]
pub(crate) struct TestCareerCache {
    tables: OnceLock<Tables>,
    births: OnceLock<HashMap<String, i64>>,
    /// nation -> (player, year of his first Test for it)
    debuts: OnceLock<HashMap<String, Vec<(String, i64)>>>,
}

pub(crate) fn tables(data: &Data) -> &Tables {
    data.careers
        .tests
        .tables
        .get_or_init(|| Data::must(data.parse("engine/career_test.json")))
}

pub(crate) fn births(data: &Data) -> &HashMap<String, i64> {
    data.careers.tests.births.get_or_init(|| {
        let mut born = data.births().clone();
        for (pid, r) in &data.ratings(FMT).players {
            if let Some(y) = r.born {
                born.entry(pid.clone()).or_insert(y);
            }
        }
        born
    })
}

pub(crate) fn log_f(data: &Data, side: usize, metric: usize, age: i64) -> f64 {
    let t = tables(data);
    let age = t.ages[1].min(t.ages[0].max(age));
    log(t.curve[SIDES[side]][METRICS[metric]][&age.to_string()])
}

/// `profile`: (year of birth, his typical log age factor per side and metric) of a real player.
fn profile(data: &Data, pid: &str, fallback_year: i64) -> (i64, Ref) {
    let rows = data.year_rows(FMT);
    let sides = [rows.bat.get(pid), rows.bowl.get(pid)];
    let first = sides
        .into_iter()
        .flatten()
        .flat_map(|r| r.iter().map(|(y, _)| *y))
        .min();
    let born = births(data).get(pid).copied();
    let born = born.unwrap_or_else(|| first.unwrap_or(fallback_year) - tables(data).debut_age);
    (
        born,
        crate::aging::typical(sides, |side, m, y| log_f(data, side, m, y - born)),
    )
}

/// `_debuts`: for players with a rating.
fn debuts<'d>(data: &'d Data, nation: &str) -> &'d [(String, i64)] {
    let all = data.careers.tests.debuts.get_or_init(|| {
        let mut out: HashMap<String, Vec<(String, i64)>> = HashMap::new();
        let rated = &data.ratings(FMT).players;
        for (pid, by) in data.intl(FMT).by.iter().filter(|(pid, _)| rated.contains_key(*pid)) {
            let mut first: IndexMap<&String, i64> = IndexMap::new();
            for (y, t) in by.iter().flat_map(|(y, teams)| teams.keys().map(move |t| (*y, t))) {
                let e = first.entry(t).or_insert(9999);
                *e = y.min(*e);
            }
            for (t, y) in first {
                out.entry(t.clone()).or_default().push((pid.clone(), y));
            }
        }
        out
    });
    all.get(nation).map_or(&[], Vec::as_slice)
}

pub fn last_real_year(data: &Data) -> i64 {
    data.intl(FMT).last_year().unwrap_or(FIRST_YEAR)
}

pub fn start_years(data: &Data) -> Vec<i64> {
    (FIRST_YEAR..=last_real_year(data)).collect()
}

/// `nations_in`: full-member nations with enough players around a year to field a squad, most Tests first.
pub fn nations_in(data: &Data, year: i64) -> Vec<String> {
    let all = data
        .intl(FMT)
        .nations(year - START_WINDOW, year, crate::history::MIN_PLAYERS);
    all.into_iter()
        .map(|x| x.0)
        .filter(|n| FULL_MEMBERS.contains(&n.as_str()))
        .collect()
}

/// A player's record.
#[derive(Clone, Debug)]
struct Rec {
    id: String,
    src: String,
    name: String,
    nation: String,
    born: i64,
    refs: Ref,
    joined: i64,
    made_up: bool,
    form: Option<Form>,
    retired: Option<i64>,
    caps: i64,
    /// the last season he was in a squad
    last: i64,
    /// Tests in the last season (None: before any)
    played: Option<i64>,
    left: Option<String>,
}

impl Rec {
    fn to_json(&self) -> Value {
        let mut v = json!({"id": self.id, "src": self.src, "name": self.name, "nation": self.nation, "born": self.born,
                           "ref": ref_value(&self.refs), "joined": self.joined, "made_up": self.made_up,
                           "form": form_value(&self.form), "retired": self.retired, "caps": self.caps,
                           "last": self.last});
        if let Some(n) = self.played {
            v["played"] = n.into();
        }
        if let Some(l) = &self.left {
            v["left"] = l.as_str().into();
        }
        v
    }

    fn from_json(v: &Value) -> Rec {
        Rec {
            id: s(&v["id"]),
            src: s(&v["src"]),
            name: s(&v["name"]),
            nation: s(&v["nation"]),
            born: int(&v["born"]),
            refs: ref_of(&v["ref"]),
            joined: int(&v["joined"]),
            made_up: v["made_up"] == true,
            form: form_of(&v["form"]),
            retired: v["retired"].as_i64(),
            caps: int(&v["caps"]),
            last: int(&v["last"]),
            played: v["played"].as_i64(),
            left: v["left"].as_str().map(String::from),
        }
    }
}

/// How a Test career starts.
#[derive(Clone, Debug, Default)]
pub struct TestStart {
    pub year: i64,
    /// empty: every nation playing Tests then
    pub nations: Vec<String>,
    pub user: Option<String>,
    pub rounds: i64,
    pub seed: i64,
    pub name: Option<String>,
}

pub struct TestCareer {
    pub nations: Vec<String>,
    pub user: Option<String>,
    pub seed: i64,
    pub start_season: String,
    pub year: i64,
    season_no: i64,
    pub name: String,
    players: IndexMap<String, Rec>,
    pools: IndexMap<String, Vec<String>>,
    squads: IndexMap<String, Vec<String>>,
    pub history: Vec<Value>,
    pub stats: Stats,
    news: Vec<String>,
    pub phase: String,
    rounds: i64,
}

impl TestCareer {
    pub fn new(data: &Data, a: &TestStart) -> Result<TestCareer, String> {
        let year = a.year;
        if !start_years(data).contains(&year) {
            return Err(format!(
                "A Test career starts in {FIRST_YEAR} to {}.",
                last_real_year(data)
            ));
        }
        let mut nations = nations_in(data, year);
        nations.retain(|n| a.nations.is_empty() || a.nations.contains(n));
        if nations.len() < MIN_NATIONS {
            return Err(format!(
                "A Test career needs at least {MIN_NATIONS} nations that were playing Tests in {year}."
            ));
        }
        let user = a.user.clone().filter(|u| !u.is_empty());
        if user.as_ref().is_some_and(|u| !nations.contains(u)) {
            return Err("Your nation must be one of the career's nations.".into());
        }
        if ![1, 2].contains(&a.rounds) {
            return Err("Nations meet once, or home and away.".into());
        }
        let whose = user.as_ref().map_or(String::new(), |u| format!(" - {u}"));
        let name = a.name.clone().filter(|n| !n.is_empty());
        let mut c = TestCareer {
            pools: nations.iter().map(|n| (n.clone(), Vec::new())).collect(),
            user,
            seed: a.seed,
            start_season: year.to_string(),
            year,
            season_no: 0,
            name: name.unwrap_or_else(|| format!("Test career from {year}{whose}")),
            players: IndexMap::new(),
            squads: IndexMap::new(),
            history: Vec::new(),
            stats: Stats::new(),
            news: Vec::new(),
            phase: "season".into(),
            rounds: a.rounds,
            nations,
        };
        for n in c.nations.clone() {
            let apps = data.intl(FMT).appearances(&n, year - START_WINDOW, year - 1);
            let new = debuts(data, &n).iter().filter(|d| d.1 == year).map(|d| d.0.as_str());
            for pid in apps.into_keys().chain(new).collect::<BTreeSet<_>>() {
                if data.ratings(FMT).players.contains_key(pid) {
                    c.add_real(data, pid, &n);
                }
            }
        }
        c.new_season(data);
        Ok(c)
    }

    // ---------------------------------------------------------------- players
    fn rng(&self, key: &str) -> PyRandom {
        PyRandom::from_int(i64::from(py::crc32(&format!("{}|{key}", self.seed))))
    }

    fn add_real(&mut self, data: &Data, pid: &str, nation: &str) {
        if self.players.contains_key(pid) {
            return;
        }
        let (born, refs) = profile(data, pid, self.year);
        let name = data.ratings(FMT).players[pid].name.clone();
        let by = data.intl(FMT).by.get(pid);
        let of = |t: &str| {
            let before = by.into_iter().flatten().filter(|(y, _)| (0..self.year).contains(*y));
            py::sum(before.map(|(_, teams)| teams.get(t).copied().unwrap_or(0.0)))
        };
        // Python adds up over a set of nations, in no fixed order: whole numbers but for career totals spread over years
        let caps = py::round_int(py::sum(FULL_MEMBERS.iter().map(|t| of(t))));
        self.players.insert(
            pid.into(),
            Rec {
                id: pid.into(),
                src: pid.into(),
                name: if name.is_empty() { pid.into() } else { name },
                nation: nation.into(),
                born,
                refs,
                joined: self.year,
                made_up: false,
                form: None,
                retired: None,
                caps,
                last: self.year,
                played: None,
                left: None,
            },
        );
        self.pools[nation].push(pid.into());
    }

    /// `engine_player`, as part of a team's JSON: career rating x age x form.
    fn made(&self, data: &Data, r: &Rec, form: bool) -> Made {
        let a = self.year - r.born;
        let in_form = |side: usize, m: usize| match r.form {
            Some(f) if form => 1.0 + f[side].get(m).copied().unwrap_or(0.0),
            _ => 1.0,
        };
        let factor = |side: usize, m: usize| exp(log_f(data, side, m, a) - r.refs[side][m]) * in_form(side, m);
        Made {
            id: r.id.clone(),
            src: r.src.clone(),
            name: r.name.clone(),
            team: Some(r.nation.clone()),
            caps: Some(r.caps),
            overseas: false,
            factors: std::array::from_fn(|side| std::array::from_fn(|m| factor(side, m))),
            seen: None,
        }
    }

    fn active(&self) -> Vec<String> {
        self.nations
            .iter()
            .flat_map(|n| self.pools[n].iter().cloned())
            .collect()
    }

    // ---------------------------------------------------------------- seasons
    fn cond_year(&self, data: &Data) -> i64 {
        self.year.min(last_real_year(data))
    }

    fn base(&self, data: &Data) -> Arc<Vec<BaselineRates>> {
        data.baseline(FMT, COMP, self.cond_year(data))
            .unwrap_or_else(|e| panic!("{e}"))
    }

    /// `_pick_squad`: the selectors' XI as the ratings stand, then a keeper, two fast bowlers, a spinner and the best of
    /// the rest.
    fn pick_squad(&self, data: &Data, nation: &str) -> Vec<String> {
        let ids = &self.pools[nation];
        if ids.len() <= SQUAD {
            return ids.clone();
        }
        let ps: Vec<Player> = ids
            .iter()
            .map(|i| self.made(data, &self.players[i], false).player(data, FMT))
            .collect();
        let (u, mut pick) = test_selection::squad_ranking(data, &ps, &self.base(data)[0]);
        let mut order: Vec<usize> = (0..ps.len()).collect();
        crate::captain::sort_by_key_f(&mut order, |i| -u[*i]);
        let mut add = |n: Option<usize>, want: &dyn Fn(&Player) -> bool| {
            let n = n.unwrap_or(SQUAD.saturating_sub(pick.len()));
            let more = order.iter().copied().filter(|i| !pick.contains(i) && want(&ps[*i]));
            let more: Vec<usize> = more.take(n).collect();
            pick.extend(more);
        };
        add(Some(1), &|p| p.keeper);
        add(Some(2), &|p| group(p) == Group::Pace && !p.keeper);
        add(Some(1), &|p| group(p) == Group::Spin && !p.keeper);
        add(None, &|_| true);
        pick.into_iter().map(|i| ids[i].clone()).collect()
    }

    fn new_season(&mut self, data: &Data) {
        let drift = &tables(data).drift;
        for pid in self.active() {
            let mut rng = self.rng(&format!("form|{}|{pid}", self.year));
            let one = |side: &str, m: &str, rng: &mut PyRandom| py::round(rng.gauss(0.0, drift[side][m].sigma), 4);
            self.players[&pid].form = Some(SIDES.map(|side| ["runs", "wkt"].map(|m| one(side, m, &mut rng))));
        }
        self.squads = self
            .nations
            .iter()
            .map(|n| (n.clone(), self.pick_squad(data, n)))
            .collect();
    }

    /// The arguments of the season's `play_tournament`, its teams included.
    pub fn play_args(&self, data: &Data) -> Value {
        let spec = |n: &String| {
            let squad = self.squads[n].iter().map(|i| self.made(data, &self.players[i], true));
            json!({"name": n, "nation": n, "squad": squad.collect::<Vec<_>>()})
        };
        json!({"teams": self.nations.iter().map(spec).collect::<Vec<_>>(), "fmt": FMT.name(), "comp": COMP,
               "year": self.cond_year(data), "rounds": self.rounds, "knockout": "final",
               "seed": py::crc32(&format!("{}|season|{}", self.seed, self.year))})
    }

    pub fn match_total(&self) -> i64 {
        match_count(self.nations.len(), self.rounds, None, "final", None, None).unwrap_or(0)
    }

    pub fn season_label(&self) -> String {
        self.year.to_string()
    }

    /// `record`: a played season into the history, the caps and the career statistics.
    pub fn record(&mut self, res: &Value, run: Option<&str>) -> Value {
        let table: Vec<String> = list(&res["tables"]["League"]).iter().map(|r| s(&r["team"])).collect();
        let pos = self.user.as_ref().map(|me| {
            if res["winner"] == me.as_str() {
                "Champions".to_string()
            } else if res["runner_up"] == me.as_str() {
                "Runners-up".into()
            } else {
                format!(
                    "{} in the table",
                    ordinal(table.iter().position(|t| t == me).map_or(0, |i| i + 1))
                )
            }
        });
        let runs =
            most(&res["batting"], "runs").map(|r| json!({"name": r["name"], "team": r["team"], "runs": r["runs"]}));
        let wkts = most(&res["bowling"], "wickets")
            .map(|r| json!({"name": r["name"], "team": r["team"], "wkts": r["wickets"]}));
        let mvp = list(&res["mvp"]["official"])
            .first()
            .map(|m| json!({"name": m["name"], "team": m["team"]}));
        let h = json!({"season": self.season_label(), "year": self.year, "champion": res["winner"],
                       "runner_up": res["runner_up"], "table": table, "user_pos": pos, "run": run, "orange": runs,
                       "purple": wkts, "mvp": mvp, "captaincy": res["captaincy"]["runs"]});
        self.history.push(h.clone());
        for pid in self.active() {
            self.players[&pid].played = Some(0);
        }
        for (id, _) in list(&res["matches"])
            .iter()
            .flat_map(|c| match_players(c).into_values().flatten())
        {
            if let Some(r) = self.players.get_mut(&id) {
                r.caps += 1;
                r.played = Some(r.played.unwrap_or(0) + 1);
            }
        }
        add_stats(&mut self.stats, res);
        for (n, squad) in &self.squads {
            for pid in squad {
                if let Some(x) = self.stats.get_mut(pid) {
                    x.seasons += 1;
                    x.titles += i64::from(res["winner"] == n.as_str());
                }
                self.players[pid].last = self.year;
            }
        }
        self.phase = "advance".into();
        h
    }

    // ---------------------------------------------------------------- between seasons
    /// `advance`: retirements, players who have dropped out, newcomers, ageing and form, new squads.
    pub fn advance(&mut self, data: &Data) {
        self.year += 1;
        self.season_no += 1;
        let (mut news, t) = (Vec::new(), tables(data));
        for n in self.nations.clone() {
            for pid in self.pools[&n].clone() {
                let r = &self.players[&pid];
                let a = self.year - r.born;
                let settled = r.caps >= t.established && r.played.unwrap_or(0) >= t.regular;
                let chance = t.retire.get(&a.to_string()).copied().unwrap_or(0.0);
                let ends = || self.rng(&format!("retire|{}|{pid}", self.year)).random() < chance;
                if a >= OLDEST || (settled && ends()) {
                    news.push(format!("{} ({n}) retires at {a} after {} Tests.", r.name, r.caps));
                    self.leave(&pid, "retired");
                } else if self.year - r.last > IDLE_YEARS {
                    self.leave(&pid, "not picked");
                }
            }
        }
        let real = self.year <= last_real_year(data);
        for n in self.nations.clone() {
            let names: Vec<String> = if real {
                let new = debuts(data, &n)
                    .iter()
                    .filter(|d| d.1 == self.year && !self.players.contains_key(&d.0));
                let new: Vec<&String> = new.map(|d| &d.0).collect();
                for pid in &new {
                    self.add_real(data, pid, &n);
                }
                new.into_iter().map(|pid| self.players[pid].name.clone()).collect()
            } else {
                self.make_up(data, &n)
            };
            if !names.is_empty() && self.user.as_ref().is_none_or(|u| *u == n) {
                let more = if names.len() > 6 {
                    format!(" and {} more", names.len() - 6)
                } else {
                    String::new()
                };
                news.push(format!(
                    "New for {n}: {}{more}.",
                    names[..names.len().min(6)].join(", ")
                ));
            }
        }
        if !real && self.user.is_none() {
            news.truncate(40);
        }
        let me = self.user.clone().unwrap_or_default();
        news.sort_by_key(|x| !x.contains(&me)); // your nation's news first
        self.news = news;
        self.new_season(data);
        self.phase = "season".into();
    }

    fn leave(&mut self, pid: &str, why: &str) {
        let r = &mut self.players[pid];
        (r.retired, r.left) = (Some(self.year), Some(why.into()));
        self.pools[&r.nation].retain(|p| p != pid);
    }

    /// `_made_up`: a nation's made-up debutants of the year, as many as it really blooded a year; their names.
    fn make_up(&mut self, data: &Data, nation: &str) -> Vec<String> {
        let all = debuts(data, nation);
        let deb: Vec<&(String, i64)> = all.iter().filter(|d| d.1 >= FIRST_YEAR - NEWCOMER_YEARS).collect();
        if deb.is_empty() {
            return Vec::new();
        }
        let mut rng = self.rng(&format!("newcomers|{}|{nation}", self.year));
        let hi = last_real_year(data);
        let recent = all.iter().filter(|d| hi - NEWCOMER_YEARS < d.1 && d.1 <= hi).count();
        let rate = recent as f64 / NEWCOMER_YEARS as f64;
        let n = rate as usize + usize::from(rng.random() < rate - rate.trunc());
        let full = |r: &&Rec| r.nation == nation && r.name.contains(' ');
        let pool: Vec<String> = self.players.values().filter(full).map(|r| r.name.clone()).collect();
        let pool: Vec<&str> = pool.iter().map(String::as_str).collect();
        let mut taken = taken_names(data, FMT, self.players.values().map(|r| &r.name));
        let mut out = Vec::new();
        for k in 0..n {
            let (src, y) = *rng.choice(&deb).expect("a debutant");
            let (born, refs) = profile(data, src, *y);
            let name = if pool.is_empty() {
                format!("Player {k}")
            } else {
                new_name(&mut rng, &pool, &taken)
            };
            let pid = format!("tx{}{:03}{k:02}", self.year, py::crc32(nation) % 1000);
            self.players.insert(
                pid.clone(),
                Rec {
                    id: pid.clone(),
                    src: src.clone(),
                    name: name.clone(),
                    nation: nation.into(),
                    born: self.year - (y - born),
                    refs,
                    joined: self.year,
                    made_up: true,
                    form: None,
                    retired: None,
                    caps: 0,
                    last: self.year,
                    played: None,
                    left: None,
                },
            );
            self.pools[nation].push(pid);
            taken.insert(name.clone());
            out.push(name);
        }
        out
    }

    // ---------------------------------------------------------------- views
    fn squad_rows(&self, data: &Data, nation: &str) -> Vec<Value> {
        let squad: IndexSet<&String> = self.squads.get(nation).into_iter().flatten().collect();
        let row = |pid: &String| {
            let r = &self.players[pid];
            let p = self.made(data, r, false).player(data, FMT);
            let get = |x: &Option<Value>, rated: bool, k: &str| match x {
                Some(x) if rated => x[k].clone(),
                _ => Value::Null,
            };
            let role = match group(&p) {
                _ if p.keeper => "WK",
                Group::Pace => "Pace",
                Group::Spin => "Spin",
                _ => "Batter",
            };
            json!({"id": pid, "name": r.name, "age": self.year - r.born, "nation": nation, "role": role,
                   "made_up": r.made_up, "in_squad": squad.contains(pid), "caps": r.caps,
                   "bat_avg": get(&p.refs.bat, p.rated_bat, "avg"), "bat_sr": get(&p.refs.bat, p.rated_bat, "sr"),
                   "econ": get(&p.refs.bowl, p.rated_bowl, "econ"), "bowl_avg": get(&p.refs.bowl, p.rated_bowl, "avg"),
                   "seasons": self.stats.get(pid).map_or(0, |x| x.seasons), "overseas": false, "price": 0,
                   "value": py::round(batting_value(&p), 3)})
        };
        let mut rows: Vec<Value> = self.pools[nation].iter().map(row).collect();
        rows.sort_by_key(|r| (r["in_squad"] != true, -int(&r["caps"])));
        rows
    }

    pub fn state(&self, data: &Data) -> Value {
        let active = |pid: &str| self.players.get(pid).is_some_and(|r| r.retired.is_none());
        let squads: Map<String, Value> = self
            .nations
            .iter()
            .map(|n| (n.clone(), self.squad_rows(data, n).into()))
            .collect();
        json!({"kind": "test", "name": self.name, "league": COMP, "league_label": "Test cricket", "user": self.user,
               "start": self.start_season, "season": self.season_label(), "year": self.year, "phase": self.phase,
               "teams": self.nations, "history": self.history, "titles": titles(&self.history), "news": self.news,
               "squads": squads, "leaders": leaders(&self.stats, active, 15), "real": self.year <= last_real_year(data),
               "pool_size": self.active().len(), "matches": self.match_total(), "rounds": self.rounds,
               "knowledge": "hindsight"})
    }

    // ---------------------------------------------------------------- storage
    pub fn to_json(&self) -> Value {
        let players: Map<String, Value> = self.players.iter().map(|(k, r)| (k.clone(), r.to_json())).collect();
        json!({"kind": "test", "league": COMP, "league_label": "Test cricket", "franchises": self.nations,
               "user": self.user, "seed": self.seed, "start_season": self.start_season, "year": self.year,
               "season_no": self.season_no, "season_label": self.season_label(), "name": self.name, "players": players,
               "pools": self.pools, "squads": self.squads, "history": self.history, "stats": self.stats,
               "news": self.news, "phase": self.phase, "rounds": self.rounds})
    }

    pub fn from_json(v: &Value) -> Result<TestCareer, String> {
        let lists = |k: &str| {
            v[k].as_object()
                .into_iter()
                .flatten()
                .map(|(n, x)| (n.clone(), strings(Some(x))))
                .collect()
        };
        Ok(TestCareer {
            nations: strings(v.get("franchises")),
            user: v["user"].as_str().map(String::from),
            seed: int(&v["seed"]),
            start_season: s(&v["start_season"]),
            year: int(&v["year"]),
            season_no: int(&v["season_no"]),
            name: s(&v["name"]),
            players: v["players"]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(k, r)| (k.clone(), Rec::from_json(r)))
                .collect(),
            pools: lists("pools"),
            squads: lists("squads"),
            history: list(&v["history"]).to_vec(),
            stats: serde_json::from_value(v["stats"].clone()).map_err(|e| e.to_string())?,
            news: strings(v.get("news")),
            phase: s(&v["phase"]),
            rounds: int(&v["rounds"]),
        })
    }
}
