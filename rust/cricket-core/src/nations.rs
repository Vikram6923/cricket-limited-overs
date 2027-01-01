//! Port of engine/nations.py: the national sides a career as one player meets. They age, retire and are renewed: each
//! nation has a pool of the men who play for it, one record a man for all the formats he plays, from those who have
//! really played for it lately; newcomers are made-up men, each a copy of a real one who began for the nation. (Why the
//! numbers are what they are is in the Python module.)

use crate::aging::{self, Ref, SIDES, typical};
use crate::captain::sort_by_key_f;
use crate::data::{BaselineRates, Data, Fmt, METRICS, Mode, Player, scale_indexes};
use crate::pathway;
use crate::player_career::group_of;
use crate::py;
use crate::pymath::exp;
use crate::pyrand::PyRandom;
use crate::selection;
use crate::test_career;
use crate::test_selection;
use crate::tournament::{int, list, s};
use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};

pub(crate) const NATIONS: [&str; 10] = [
    "India",
    "Australia",
    "England",
    "South Africa",
    "Pakistan",
    "New Zealand",
    "West Indies",
    "Sri Lanka",
    "Bangladesh",
    "Afghanistan",
];
const AFGHANISTAN: &str = "Afghanistan";
/// too few of its Test men are in the data
pub(crate) const NO_TESTS: [&str; 1] = [AFGHANISTAN];
pub(crate) const SQUAD: usize = 15;
/// the pool at the start: men with a match for the nation in this many last years ...
const START: i64 = 2;
/// ... in the last one, unless he is younger than `YOUNG`; from `VETERAN`, `LATELY` matches in it
const YOUNG: i64 = 32;
const VETERAN: i64 = 38;
const LATELY: f64 = 3.0;
const COPY_FROM: i64 = 2012;
const RATE_YEARS: i64 = 5;
const IDLE: i64 = 3;
const OLDEST: i64 = 41;
/// before this age nobody retires
const SAFE: i64 = 30;
/// the most men a nation has at a time
const POOL: i64 = 60;
/// the least a squad, and a pool in each format, has
const PACE_BOWLERS: usize = 3;
const KEEPERS: usize = 2;

/// Matches a year in a squad is worth to a man (`EXPERIENCE`).
pub(crate) fn experience(fmt: Fmt) -> i64 {
    if fmt == Fmt::Test { 7 } else { 11 }
}

/// Does the nation play this format here?
fn plays_format(nation: &str, fmt: Fmt) -> bool {
    fmt != Fmt::Test || !NO_TESTS.contains(&nation)
}

/// A man who has played for a nation: his first year for it in any format, and the formats he is rated in.
#[derive(Debug)]
struct Debut {
    pid: String,
    first: i64,
    fmts: Vec<Fmt>,
}

type Profile = (i64, [Ref; 3]);

/// Python's `lru_cache`s.
#[derive(Default)]
pub(crate) struct NationsCache {
    debuts: [OnceLock<Vec<Debut>>; 10],
    profiles: Mutex<HashMap<(String, i64), Arc<Profile>>>,
}

/// `last_year`: of the data, in any format.
pub(crate) fn last_year(data: &Data) -> i64 {
    let years = Fmt::ALL.iter().filter_map(|f| data.intl(*f).last_year());
    years.max().unwrap_or(0)
}

/// `_debuts`
fn debuts<'d>(data: &'d Data, nation: &str) -> &'d [Debut] {
    let at = NATIONS.iter().position(|n| *n == nation).expect("one of the nations");
    data.careers.sides.debuts[at].get_or_init(|| {
        if nation == AFGHANISTAN {
            let ids = &pathway::squads(data, Fmt::T20)[nation];
            let of = |pid: &String| Debut {
                pid: pid.clone(),
                first: aging::first_year(data, pid).unwrap_or_else(|| last_year(data) - 5),
                fmts: vec![Fmt::T20, Fmt::Odi],
            };
            return ids.iter().map(of).collect();
        }
        let mut first: HashMap<&str, i64> = HashMap::new();
        let mut fmts: HashMap<&str, Vec<Fmt>> = HashMap::new();
        for f in Fmt::ALL {
            let rated = &data.ratings(f).players;
            for (pid, by) in &data.intl(f).by {
                let here = by.iter().filter(|(_, t)| t.get(nation).is_some_and(|n| *n != 0.0));
                if let Some(y) = here.map(|(y, _)| *y).min() {
                    let e = first.entry(pid).or_insert(9999);
                    *e = y.min(*e);
                    if rated.contains_key(pid) {
                        fmts.entry(pid).or_default().push(f);
                    }
                }
            }
        }
        let mut out: Vec<Debut> = fmts
            .into_iter()
            .map(|(pid, fmts)| Debut {
                pid: pid.into(),
                first: first[pid],
                fmts,
            })
            .collect();
        out.sort_by(|a, b| a.pid.cmp(&b.pid));
        out
    })
}

fn log_f(data: &Data, fmt: Fmt, side: usize, metric: usize, age: i64) -> f64 {
    if fmt == Fmt::Test {
        test_career::log_f(data, side, metric, age)
    } else {
        aging::log_f(data, side, metric, age)
    }
}

/// `_profile`: the year of birth, and by format the typical log age factors, of a real man.
fn profile(data: &Data, pid: &str, first: i64) -> Arc<Profile> {
    let key = (pid.to_string(), first);
    let known = &data.careers.sides.profiles;
    if let Some(p) = known.lock().expect("profiles").get(&key) {
        return p.clone();
    }
    let born = test_career::births(data).get(pid).copied();
    let born = born.unwrap_or_else(|| first - test_career::tables(data).debut_age);
    let refs = Fmt::ALL.map(|f| {
        let rows = data.year_rows(f);
        typical([rows.bat.get(pid), rows.bowl.get(pid)], |side, k, y| {
            log_f(data, f, side, k, y - born)
        })
    });
    let out = Arc::new((born, refs));
    known.lock().expect("profiles").insert(key, out.clone());
    out
}

/// `debut_rate`: men who really began for the nation, a year.
fn debut_rate(data: &Data, nation: &str) -> f64 {
    if nation == AFGHANISTAN {
        return 2.0;
    }
    let hi = last_year(data);
    let new = debuts(data, nation)
        .iter()
        .filter(|d| hi - RATE_YEARS < d.first && d.first <= hi);
    new.count() as f64 / RATE_YEARS as f64
}

/// `base`: the rates of internationals of the last year of the data.
pub(crate) fn base(data: &Data, fmt: Fmt) -> Arc<Vec<BaselineRates>> {
    let comp = match fmt {
        Fmt::T20 => "t20i_full",
        Fmt::Odi => "odi",
        Fmt::Test => "test",
    };
    let year = data.intl(fmt).last_year().unwrap_or(0);
    data.baseline(fmt, comp, year).unwrap_or_else(|e| panic!("{e}"))
}

/// `value`: his batting and bowling, in runs a match.
fn value(data: &Data, p: &Player, fmt: Fmt, base: &[BaselineRates]) -> f64 {
    let (bat, bowl) = if fmt == Fmt::Test {
        test_selection::value(p, &base[0], None)
    } else {
        selection::value_parts(data, p, fmt, base)
    };
    bat + bowl
}

/// `pick`: a squad of 15, as places in the list: the XI, then a keeper, a batter, a fast bowler, and the best bowler (fast
/// if it is short of them).
pub(crate) fn pick(data: &Data, men: &[Player], fmt: Fmt) -> Vec<usize> {
    let base = base(data, fmt);
    let mut order: Vec<(f64, usize)> = men
        .iter()
        .enumerate()
        .map(|(i, p)| (value(data, p, fmt, &base), i))
        .collect();
    sort_by_key_f(&mut order, |x| -x.0);
    let order: Vec<usize> = order.into_iter().map(|x| x.1).collect();
    let xi = selection::pick(data, men, fmt, &base, None).filter(|x| !x.is_empty());
    let xi = xi.unwrap_or_else(|| order[..order.len().min(11)].to_vec());
    let mut out: Vec<usize> = order.iter().copied().filter(|i| xi.contains(i)).collect();
    let is = |i: usize, g: &str| group_of(&men[i], fmt) == g;
    let fast = |i: usize| is(i, "bowl") && men[i].bowl_type.as_deref() != Some("spin");
    let short = out.iter().filter(|i| fast(**i)).count() < PACE_BOWLERS;
    let wanted: [&dyn Fn(usize) -> bool; 4] = [&|i| men[i].keeper, &|i| is(i, "bat"), &fast, &|i| {
        if short { fast(i) } else { is(i, "bowl") }
    }];
    for ok in wanted {
        let left: Vec<usize> = order.iter().copied().filter(|i| !out.contains(i)).collect();
        out.extend(left.iter().copied().find(|i| ok(*i)).or(left.first().copied()));
    }
    out.truncate(SQUAD);
    out
}

type FormOf = [[f64; 2]; 2];

/// A man of a nation.
#[derive(Clone, Debug)]
struct Rec {
    src: String,
    first: i64,
    name: String,
    nation: String,
    born: i64,
    fmts: Vec<Fmt>,
    /// format -> side -> runs and wickets
    form: Vec<(Fmt, FormOf)>,
    caps: IndexMap<Fmt, i64>,
    /// the last year a squad wanted him
    last: i64,
}

impl Rec {
    fn to_json(&self) -> Value {
        let form: Map<String, Value> = self
            .form
            .iter()
            .map(|(f, x)| {
                let side = |x: [f64; 2]| json!({"runs": x[0], "wkt": x[1]});
                (f.name().into(), json!({"bat": side(x[0]), "bowl": side(x[1])}))
            })
            .collect();
        let caps: Map<String, Value> = self.caps.iter().map(|(f, n)| (f.name().into(), (*n).into())).collect();
        json!({"src": self.src, "first": self.first, "name": self.name, "nation": self.nation, "born": self.born,
               "fmts": self.fmts.iter().map(|f| f.name()).collect::<Vec<_>>(), "form": form, "caps": caps,
               "last": self.last})
    }

    fn from_json(v: &Value) -> Rec {
        let by = |k: &str| v[k].as_object().into_iter().flatten();
        let of = |x: &Value, side: &str| ["runs", "wkt"].map(|m| x[side][m].as_f64().unwrap_or(0.0));
        Rec {
            src: s(&v["src"]),
            first: int(&v["first"]),
            name: s(&v["name"]),
            nation: s(&v["nation"]),
            born: int(&v["born"]),
            fmts: list(&v["fmts"])
                .iter()
                .filter_map(|f| Fmt::parse(f.as_str()?))
                .collect(),
            form: by("form")
                .filter_map(|(f, x)| Some((Fmt::parse(f)?, SIDES.map(|k| of(x, k)))))
                .collect(),
            caps: by("caps").filter_map(|(f, n)| Some((Fmt::parse(f)?, int(n)))).collect(),
            last: int(&v["last"]),
        }
    }
}

#[derive(Clone, Debug)]
pub struct Nations {
    seed: i64,
    pub(crate) year: i64,
    players: IndexMap<String, Rec>,
    /// "nation|format" -> the squad of this year, once it is asked for
    squads: IndexMap<String, Vec<String>>,
    /// they began as they were in this year of the data (None: its last)
    data: Option<i64>,
}

impl Nations {
    /// The sides as they are in the last year of the data, called `year`, then as many years on as it takes to be at
    /// `now`. from: as they were in that year instead.
    pub(crate) fn new(data: &Data, seed: i64, year: i64, now: Option<i64>, from: Option<i64>) -> Nations {
        let mut n = Nations {
            seed,
            year,
            players: IndexMap::new(),
            squads: IndexMap::new(),
            data: from,
        };
        let hi = from.unwrap_or_else(|| last_year(data));
        for nation in NATIONS {
            let afghan = nation == AFGHANISTAN;
            for d in debuts(data, nation) {
                let born = || profile(data, &d.pid, d.first).0;
                if d.first > hi && (!afghan || year - born() < 18) {
                    continue;
                }
                let plays = |f: &Fmt| afghan || plays(data, &d.pid, nation, *f, hi, year);
                let got: Vec<Fmt> = d.fmts.iter().copied().filter(plays).collect();
                if let Some(f) = got.first() {
                    let known = data.ratings(*f).players.get(&d.pid).map(|r| r.name.clone());
                    let name = known
                        .filter(|x| !x.is_empty())
                        .unwrap_or_else(|| data.player(*f, &d.pid, None, None, None, Mode::Blend).name);
                    n.add(&d.pid, &d.pid, name, nation, d.first, got, born());
                }
            }
        }
        n.draw(data);
        for _ in year..now.unwrap_or(year) {
            n.advance(data);
        }
        n
    }

    fn rng(&self, key: &str) -> PyRandom {
        PyRandom::from_int(i64::from(py::crc32(&format!("{}|nations|{key}", self.seed))))
    }

    #[allow(clippy::too_many_arguments)]
    fn add(&mut self, pid: &str, src: &str, name: String, nation: &str, first: i64, fmts: Vec<Fmt>, born: i64) {
        let r = Rec {
            src: src.into(),
            first,
            name,
            nation: nation.into(),
            born,
            fmts,
            form: Vec::new(),
            caps: IndexMap::new(),
            last: self.year,
        };
        self.players.insert(pid.into(), r);
    }

    /// `_draw`: everybody's form of the year.
    fn draw(&mut self, data: &Data) {
        let sigma = |f: Fmt, side: usize, m: &str| {
            let drift = if f == Fmt::Test {
                &test_career::tables(data).drift
            } else {
                &data.age_tables().drift
            };
            drift[SIDES[side]][m].sigma
        };
        let mut form: Vec<Vec<(Fmt, FormOf)>> = Vec::new();
        for (pid, r) in &self.players {
            let mut rng = self.rng(&format!("form|{}|{pid}", self.year));
            let mut of = |f: Fmt| {
                std::array::from_fn(|side| ["runs", "wkt"].map(|m| py::round(rng.gauss(0.0, sigma(f, side, m)), 4)))
            };
            form.push(r.fmts.iter().map(|f| (*f, of(*f))).collect());
        }
        for (r, f) in self.players.values_mut().zip(form) {
            r.form = f;
        }
        self.squads.clear();
    }

    fn age(&self, r: &Rec) -> i64 {
        self.year - r.born
    }

    /// `pool`: the nation's men, those of a format if one is given.
    pub(crate) fn pool(&self, nation: &str, fmt: Option<Fmt>) -> Vec<String> {
        let of = |r: &Rec| r.nation == nation && fmt.is_none_or(|f| r.fmts.contains(&f));
        let men = self.players.iter().filter(|(_, r)| of(r));
        men.map(|(p, _)| p.clone()).collect()
    }

    /// `player`: the man in a match of the format this year: his rating, moved by his age and (form) his form.
    pub(crate) fn player(&self, data: &Data, pid: &str, fmt: Fmt, form: bool) -> Player {
        let r = &self.players[pid];
        let mut p = data.player(fmt, &r.src, None, None, None, Mode::Blend);
        let refs = profile(data, &r.src, r.first).1[fmt.index()];
        p.id = pid.into();
        p.name = r.name.clone();
        let before = match self.data {
            _ if pid != r.src => 0,
            None => p.caps,
            Some(y) => played(data, pid, fmt, y),
        };
        p.caps = before + r.caps.get(&fmt).copied().unwrap_or(0);
        let his = r.form.iter().find(|x| x.0 == fmt).map_or([[0.0; 2]; 2], |x| x.1);
        let age = self.age(r);
        let ratios: [[Option<f64>; 5]; 2] = std::array::from_fn(|side| {
            std::array::from_fn(|m| {
                let f = match METRICS[m] {
                    _ if !form => 1.0,
                    "runs" => 1.0 + his[side][0],
                    "wkt" => 1.0 + his[side][1],
                    _ => 1.0,
                };
                Some(exp(log_f(data, fmt, side, m, age) - refs[side][m]) * f)
            })
        });
        scale_indexes(&mut p, Some(&ratios[0]), Some(&ratios[1]), &[]);
        p
    }

    /// `squad`: the nation's squad of this year: the same men whenever it is asked for.
    pub(crate) fn squad(&mut self, data: &Data, nation: &str, fmt: Fmt) -> Vec<String> {
        let key = format!("{nation}|{}", fmt.name());
        if let Some(ids) = self.squads.get(&key) {
            return ids.clone();
        }
        let men = self.pool(nation, Some(fmt));
        let mut men: Vec<Player> = men.iter().map(|p| self.player(data, p, fmt, false)).collect();
        if men.len() < 11 || !men.iter().any(|p| p.keeper) {
            // a nation short of men for a format: its men of the others
            let mut more = self.pool(nation, None);
            more.retain(|p| !self.players[p].fmts.contains(&fmt));
            men.extend(more.iter().map(|p| self.player(data, p, fmt, false)));
        }
        let ids: Vec<String> = pick(data, &men, fmt).into_iter().map(|i| men[i].id.clone()).collect();
        self.squads.insert(key, ids.clone());
        ids
    }

    /// `side`: the squad's men, in their form.
    pub(crate) fn side(&mut self, data: &Data, nation: &str, fmt: Fmt) -> Vec<Player> {
        let ids = self.squad(data, nation, fmt);
        ids.iter().map(|p| self.player(data, p, fmt, true)).collect()
    }

    // ---------------------------------------------------------------- a year passes
    pub(crate) fn advance(&mut self, data: &Data) {
        for n in NATIONS {
            for f in Fmt::ALL.into_iter().filter(|f| plays_format(n, *f)) {
                for pid in self.squad(data, n, f) {
                    let year = self.year;
                    let r = self.players.get_mut(&pid).expect("a man of the squad");
                    r.last = year;
                    *r.caps.entry(f).or_insert(0) += experience(f);
                }
            }
        }
        self.year += 1;
        let hz = &test_career::tables(data).retire;
        let goes = |pid: &String, r: &Rec| {
            let a = self.age(r);
            let chance = || hz.get(&a.to_string()).copied().unwrap_or(0.0);
            a >= OLDEST
                || self.year - r.last > IDLE
                || a >= SAFE && self.rng(&format!("retire|{}|{pid}", self.year)).random() < chance()
        };
        let gone: HashSet<String> = self
            .players
            .iter()
            .filter(|(p, r)| goes(p, r))
            .map(|(p, _)| p.clone())
            .collect();
        self.players.retain(|p, _| !gone.contains(p));
        for n in NATIONS {
            self.newcomers(data, n);
        }
        self.draw(data);
    }

    fn newcomers(&mut self, data: &Data, nation: &str) {
        let real = self.data.is_some_and(|y| y != 0) && self.year <= last_year(data) && nation != AFGHANISTAN;
        let all = debuts(data, nation);
        if real {
            // the men who really began this year
            let year = self.year;
            for d in all.iter().filter(|d| d.first == year) {
                if !self.players.contains_key(&d.pid) {
                    let name = data.ratings(d.fmts[0]).players[&d.pid].name.clone();
                    let born = profile(data, &d.pid, d.first).0;
                    self.add(&d.pid, &d.pid, name, nation, d.first, d.fmts.clone(), born);
                }
            }
        }
        let from = if nation == AFGHANISTAN { 0 } else { COPY_FROM };
        let men: Vec<&Debut> = all.iter().filter(|d| d.first >= from).collect();
        let mut rng = self.rng(&format!("new|{}|{nation}", self.year));
        let (rate, here) = (debut_rate(data, nation), self.pool(nation, None));
        let mut names: Vec<String> = here.iter().map(|p| self.players[p].name.clone()).collect();
        names.retain(|n| n.contains(' '));
        names.extend(pathway::nation_names(data, nation));
        let names: Vec<&str> = names.iter().map(String::as_str).collect();
        let mut taken: HashSet<String> = self.players.values().map(|r| r.name.clone()).collect();
        for f in Fmt::ALL {
            taken.extend(data.ratings(f).players.values().map(|r| r.name.clone()));
        }
        let keepers = |f: Fmt| {
            let men = self
                .players
                .values()
                .filter(|r| r.nation == nation && r.fmts.contains(&f));
            men.filter(|r| data.is_keeper(f, &r.src) && self.age(r) < 35).count()
        };
        let mut short = Fmt::ALL.into_iter().filter(|f| plays_format(nation, *f));
        let short = short.find(|f| keepers(*f) < KEEPERS);
        let new = if real {
            0
        } else {
            let whole = rate as i64;
            (POOL - here.len() as i64).min(whole + i64::from(rng.random() < rate - whole as f64))
        };
        for k in 0..new.max(i64::from(short.is_some())) {
            let mut keep = Vec::new();
            if let Some(f) = short.filter(|_| k == 0) {
                keep = men.clone();
                keep.retain(|d| d.fmts.contains(&f) && data.is_keeper(f, &d.pid));
            }
            let d = *rng
                .choice(if keep.is_empty() { &men } else { &keep })
                .expect("a man to copy");
            let born = self.year - (d.first - profile(data, &d.pid, d.first).0).clamp(18, 33);
            let at = NATIONS.iter().position(|n| *n == nation).expect("a nation");
            let pid = format!("n{}-{at}{k:02}", self.year);
            let name = pathway::name(&mut rng, &names, &mut taken);
            self.add(&pid, &d.pid, name, nation, d.first, d.fmts.clone(), born);
        }
    }

    // ---------------------------------------------------------------- storage
    pub(crate) fn to_json(&self) -> Value {
        let players: Map<String, Value> = self.players.iter().map(|(p, r)| (p.clone(), r.to_json())).collect();
        json!({"seed": self.seed, "year": self.year, "players": players, "squads": self.squads, "data": self.data})
    }

    pub(crate) fn from_json(v: &Value) -> Nations {
        let by = |k: &str| v[k].as_object().into_iter().flatten();
        Nations {
            seed: int(&v["seed"]),
            year: int(&v["year"]),
            players: by("players").map(|(p, r)| (p.clone(), Rec::from_json(r))).collect(),
            squads: by("squads")
                .map(|(k, ids)| (k.clone(), list(ids).iter().map(s).collect()))
                .collect(),
            data: v["data"].as_i64(),
        }
    }
}

/// `_plays`: did he play for the nation then? An older man must have gone on doing so from that year.
fn plays(data: &Data, pid: &str, nation: &str, fmt: Fmt, hi: i64, year: i64) -> bool {
    let by: Vec<(i64, f64)> = data
        .intl(fmt)
        .by
        .get(pid)
        .into_iter()
        .flatten()
        .map(|(y, t)| (*y, t.get(nation).copied().unwrap_or(0.0)))
        .collect();
    let age = year - profile(data, pid, hi).0;
    let least = if age >= VETERAN { LATELY } else { 0.1 };
    let since = py::sum(by.iter().filter(|x| x.0 >= hi).map(|x| x.1));
    since >= least && by.iter().any(|(y, n)| *y <= hi && *n != 0.0)
        || age < YOUNG && by.iter().any(|(y, n)| (hi - START + 1..=hi).contains(y) && *n != 0.0)
}

/// `_played`: his matches before the career began.
fn played(data: &Data, pid: &str, fmt: Fmt, until: i64) -> i64 {
    let by = data.intl(fmt).by.get(pid).into_iter().flatten();
    let years = by.filter(|(y, _)| **y <= until);
    py::round_int(py::sum(years.map(|(_, t)| py::sum(t.values().copied()))))
}
