//! Port of engine/pathway.py: the cricket below the state side, and the national sides, for a career as one player.

use crate::captain::sort_by_key_f;
use crate::career::new_name;
use crate::data::{Data, Fmt, Mode, Player};
use crate::growth::{self, Man, New, Stretch, TYPES};
use crate::local_sides;
use crate::py;
use crate::pyrand::PyRandom;
use crate::selection;
use crate::tournament::{list, s};
use indexmap::IndexMap;
use serde_json::Value;
use std::collections::HashSet;
use std::sync::Arc;

/// a side of 13: enough of every kind for any XI
const SIDE: [&str; 13] = [
    "opener", "opener", "middle", "middle", "finisher", "keeper", "bat_ar", "bowl_ar", "fast", "swing", "off", "leg",
    "left_arm",
];
/// level: mean and spread
const DISTRICT: (f64, f64) = (27.0, 6.5);
pub const U19_STATE: (f64, f64) = (37.0, 6.0);
pub const U23_STATE: (f64, f64) = (43.0, 6.0);
pub const U19_NATION: (f64, f64) = (50.0, 5.5);
pub const U19_NATIONS: [(&str, f64); 10] = [
    ("India", 2.0),
    ("Australia", 1.0),
    ("England", 0.0),
    ("Pakistan", 0.0),
    ("South Africa", -1.0),
    ("Bangladesh", -2.0),
    ("New Zealand", -3.0),
    ("Sri Lanka", -3.0),
    ("West Indies", -3.0),
    ("Afghanistan", -3.0),
];
const LIMITED: [&str; 8] = [
    "India",
    "Australia",
    "England",
    "South Africa",
    "Pakistan",
    "New Zealand",
    "West Indies",
    "Afghanistan",
];
const TESTS: [&str; 9] = [
    "India",
    "Australia",
    "England",
    "South Africa",
    "Pakistan",
    "New Zealand",
    "West Indies",
    "Sri Lanka",
    "Bangladesh",
];
/// a one-day player of a nation: ODIs in its last three years of data
const ODI_YEARS: i64 = 3;

/// nation -> the ids of its squad
type Squads = IndexMap<String, Vec<String>>;

fn sides(fmt: Fmt) -> &'static [&'static str] {
    if fmt == Fmt::Test { &TESTS } else { &LIMITED }
}

/// `opponents`: the national sides this nation plays: seven for a T20 or one-day World Cup, eight in Tests.
pub fn opponents(nation: &str, fmt: Fmt) -> Vec<&'static str> {
    let n = if fmt == Fmt::Test { 8 } else { 7 };
    sides(fmt).iter().copied().filter(|x| *x != nation).take(n).collect()
}

/// `t20_squads`, `odi_squads`, `test_squads`: a nation's squad of today, kept after the first call. They do not age.
pub fn squads(data: &Data, fmt: Fmt) -> Arc<Squads> {
    let slot = &data.careers.nations[fmt as usize];
    slot.get_or_init(|| Arc::new(find_squads(data, fmt))).clone()
}

fn find_squads(data: &Data, fmt: Fmt) -> Squads {
    let ids = |t: &Value| list(&t["players"]).iter().map(|p| s(&p["id"])).collect::<Vec<_>>();
    let ready: Value = data.parse("teams_default.json").unwrap_or_else(|e| panic!("{e}"));
    match fmt {
        Fmt::T20 => list(&ready)
            .iter()
            .filter_map(|t| Some((t["name"].as_str()?.strip_suffix(" T20 2024")?.to_string(), ids(t))))
            .collect(),
        Fmt::Test => {
            let of = |n: &str| {
                let name = format!("{n} Test 2025");
                let t = list(&ready).iter().rfind(|t| t["name"] == name.as_str());
                ids(t.unwrap_or(&Value::Null))
            };
            TESTS.iter().map(|n| (n.to_string(), of(n))).collect()
        }
        Fmt::Odi => {
            let (rows, rec) = (data.year_rows(fmt), &data.ratings(fmt).players);
            let years = |t: &IndexMap<String, crate::compact::IntMap<Box<[f64]>>>, p: &str| {
                t.get(p)
                    .map_or_else(Vec::new, |r| r.iter().map(|(y, _)| *y).collect::<Vec<i64>>())
            };
            let every = rows.bat.values().chain(rows.bowl.values());
            let last = every.flat_map(|r| r.iter().map(|(y, _)| *y)).max().unwrap_or(0);
            let base = data.baseline(fmt, "odi", last).unwrap_or_else(|e| panic!("{e}"));
            let player = |p: &String| data.player(fmt, p, None, None, None, Mode::Blend);
            let mut out = Squads::new();
            for n in LIMITED {
                let recent = |p: &str| {
                    [&rows.bat, &rows.bowl]
                        .iter()
                        .any(|t| years(t, p).iter().any(|y| *y > last - ODI_YEARS))
                };
                let mut ids: Vec<String> = rec
                    .iter()
                    .filter(|(p, r)| r.team.as_deref() == Some(n) && recent(p))
                    .map(|(p, _)| p.clone())
                    .collect();
                if ids.len() < 15 {
                    ids = squads(data, Fmt::T20)[n].clone(); // Afghanistan: no ball-by-ball ODIs in the data
                }
                let mut men: Vec<(f64, Player)> = ids
                    .iter()
                    .map(|p| {
                        let p = player(p);
                        let (bat, bowl) = selection::value_parts(data, &p, fmt, &base);
                        (bat + bowl, p)
                    })
                    .collect();
                sort_by_key_f(&mut men, |m| -m.0);
                let mut men: Vec<Player> = men.into_iter().map(|x| x.1).take(30).collect();
                if !men.iter().any(|p| p.keeper) {
                    men.extend(ids.iter().map(player).find(|p| p.keeper));
                }
                let mut xi: Vec<String> = selection::pick(data, &men, fmt, &base, None)
                    .unwrap_or_else(|| (0..men.len().min(11)).collect())
                    .into_iter()
                    .map(|i| men[i].id.clone())
                    .collect();
                let more: Vec<String> = men.iter().map(|p| p.id.clone()).filter(|i| !xi.contains(i)).collect();
                let room = 15usize.saturating_sub(xi.len());
                xi.extend(more.into_iter().take(room));
                out.insert(n.into(), xi);
            }
            out
        }
    }
}

/// `nation_names`: the full names of a nation's rated players, sorted.
pub fn nation_names(data: &Data, nation: &str) -> Vec<String> {
    let rows = data.ratings(Fmt::T20).players.values();
    let of = rows.filter(|r| r.team.as_deref() == Some(nation) && r.name.contains(' '));
    let mut out: Vec<String> = of.map(|r| r.name.clone()).collect();
    out.sort();
    out
}

/// `name`: a first name of one man of the pool and the last name of another, not a name already in use.
pub fn name(rng: &mut PyRandom, pool: &[&str], taken: &mut HashSet<String>) -> String {
    let n = new_name(rng, pool, taken);
    taken.insert(n.clone());
    n
}

/// Who a made-up man is, besides what is drawn for him (`man`'s arguments).
pub struct Who<'a> {
    pub kind: &'a str,
    pub level: f64,
    pub age: i64,
    pub year: i64,
    pub pid: String,
    pub nation: &'a str,
    pub ceiling: Option<f64>,
}

/// `man`: a made-up player: his created record, with his id and year of birth.
pub fn man(rng: &mut PyRandom, pool: &[&str], taken: &mut HashSet<String>, w: Who) -> Man {
    let name = name(rng, pool, taken);
    let mut hand = |p: f64| if rng.random() < p { "left" } else { "right" }.to_string();
    let (hand, arm) = (hand(0.28), hand(0.22));
    let face = rng.randrange(1_000_000).expect("a range");
    let kinds: Vec<&str> = growth::PACE_KINDS.iter().chain(&growth::SPIN[..2]).copied().collect();
    let bowl_kind = rng.choice(&kinds).expect("a kind").to_string();
    let made = growth::create(New {
        name,
        kind: w.kind.into(),
        hand,
        arm,
        start: Some(py::max2(12.0, w.level)),
        ceiling: Some(w.ceiling.unwrap_or(w.level + 1.0)),
        nation: w.nation.into(),
        face,
        bowl_kind: Some(bowl_kind),
        ..New::default()
    });
    made.expect("a made-up man of a known kind")
        .named(w.pid, w.year - w.age)
}

/// `side`: a side of 13 of the Under-19 cricket.
pub fn side(
    rng: &mut PyRandom,
    pool: &[&str],
    standard: (f64, f64),
    year: i64,
    pid: &str,
    ages: (i64, i64),
    nation: &str,
) -> Vec<Man> {
    let mut taken = HashSet::new();
    let one = |(i, kind): (usize, &&str)| {
        let level = py::min2(rng.gauss(standard.0, standard.1), standard.0 + 14.0);
        let age = rng.randint(ages.0, ages.1).expect("ages");
        let pid = format!("{pid}{i:02}");
        let who = Who {
            kind,
            level,
            age,
            year,
            pid,
            nation,
            ceiling: None,
        };
        man(rng, pool, &mut taken, who)
    };
    SIDE.iter().enumerate().map(one).collect()
}

/// `players`
pub fn players(data: &Data, men: &[&Man], year: i64, fmt: Fmt) -> Vec<Player> {
    men.iter()
        .map(|r| growth::engine_player(data, r, fmt, Some(year - r.born), None, &r.id, None))
        .collect()
}

// ------------------------------------------------------------------------------------------------ district cricket

/// a district man stops at this age, or leaves for the state side at this level
const LEAVE_AT: i64 = 33;
const TOO_GOOD: f64 = 46.0;

pub type Clubs = IndexMap<String, Vec<Man>>;

/// `district`: the local sides below a state or league side, as a career finds them.
pub fn district(rng: &mut PyRandom, pool: &[&str], year: i64, nation: &str, side: &str) -> Clubs {
    let (mut out, mut taken) = (Clubs::new(), HashSet::new());
    for (c, club) in local_sides::clubs(nation, side).into_iter().enumerate() {
        let mut men = Vec::new();
        for (i, kind) in SIDE.iter().enumerate() {
            let level = py::min2(rng.gauss(DISTRICT.0, DISTRICT.1), TOO_GOOD - 2.0);
            let age = rng.randint(17, 30).expect("ages");
            let who = Who {
                kind,
                level,
                age,
                year,
                pid: format!("d{c}-{year}-{i:02}"),
                nation,
                ceiling: None,
            };
            men.push(man(rng, pool, &mut taken, who));
        }
        out.insert(club.to_string(), men);
    }
    out
}

/// `district_year`: a year passes in the district: the men grow, the old and the best leave, boys of 16 and 17 come in.
/// keep: the id of a man who stays whatever happens. Returns the men who left for better cricket.
pub fn district_year(
    clubs: &mut Clubs,
    rng: &mut PyRandom,
    pool: &[&str],
    year: i64,
    keep: Option<&str>,
    nation: &str,
) -> Vec<Man> {
    let mut gone = Vec::new();
    let mut taken: HashSet<String> = clubs.values().flatten().map(|m| m.name.clone()).collect();
    for (c, men) in clubs.values_mut().enumerate() {
        for (i, m) in men.iter_mut().enumerate() {
            let age = year - m.born;
            growth::grow(m, age - 1, Stretch::YEAR);
            let lvl = growth::overall(m);
            if keep == Some(m.id.as_str()) || (age < LEAVE_AT && lvl < TOO_GOOD && rng.random() > 0.06) {
                continue;
            }
            if lvl >= TOO_GOOD {
                gone.push(m.clone());
            }
            let start = rng.gauss(growth::START - 1.0, 4.0);
            let age = rng.randint(16, 17).expect("ages");
            let ceiling = py::max2(start + 1.0, rng.gauss(36.0, 8.0));
            let who = Who {
                kind: m.kind.id,
                level: start,
                age,
                year,
                pid: format!("d{c}-{year}-{i:02}"),
                nation,
                ceiling: Some(ceiling),
            };
            *m = man(rng, pool, &mut taken, who);
        }
    }
    gone
}

/// What the kinds of player are called and look like, for the page that makes one.
pub fn kinds() -> impl Iterator<Item = &'static growth::Type> {
    TYPES.iter()
}
