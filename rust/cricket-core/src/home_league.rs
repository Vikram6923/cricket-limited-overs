//! Port of engine/home_league.py: the world of a career as one player for a man who is not Indian: his country's own
//! T20 league where the state career has the states, with the IPL alongside, in which he is an overseas player. It is a
//! `StateCareer` with `home` set. It starts from the league's last season in the data, or an earlier one; while there are
//! later real seasons their new men come and those who changed sides move. A side that was sold or renamed takes its new
//! name, a new one joins, and none is closed.

use crate::aging::{debutants, seasons};
use crate::career::{Club, FMT, Players, Rec, season_leaders, sort_desc, taken_names};
use crate::data::{Data, Fmt, Player};
use crate::local_sides::place;
use crate::pyrand::PyRandom;
use crate::state_career::{SHORT, SQUAD_MIN, StateCareer, internationals, label_of, year_of};
use crate::tournament::{int, list, match_count, s, strings};
use crate::{first_class, ipl_link, leagues, pathway, py};
use indexmap::IndexMap;
use serde::ser::SerializeMap;
use serde_json::{Map, Value, json};
use std::collections::{BTreeSet, HashMap, HashSet};

/// nation -> its league
pub const HOME: [(&str, &str); 8] = [
    ("Australia", "bbl"),
    ("Bangladesh", "bpl"),
    ("England", "ntb"),
    ("New Zealand", "ssm"),
    ("Pakistan", "psl"),
    ("South Africa", "sat"),
    ("Sri Lanka", "lpl"),
    ("West Indies", "cpl"),
];
/// its players are not in the IPL
pub const NO_IPL: &str = "Pakistan";
/// a league this big plays in two groups, once each, then quarter-finals
const GROUPS_FROM: usize = 11;

/// a league does not grow past this in a career: in life sides are closed too
const MOST: usize = 8;
/// the first season to start in, where the league is that old
const FIRST: i64 = 2015;
/// `long_sides`: a man's real side is from a season at most this far away, and a side has at most so many men over its
/// share
const SHIELD: i64 = 3;
const SPARE: usize = 2;

/// The side of a country's one-day and first-class cricket for which the men of a T20 side play, where it has another
/// name than the place (`PLAYS_FOR`): (nation, T20 side or its place, side).
const PLAYS_FOR: [(&str, &str, &str); 35] = [
    ("Australia", "Adelaide Strikers", "South Australia"),
    ("Australia", "Brisbane Heat", "Queensland"),
    ("Australia", "Hobart Hurricanes", "Tasmania"),
    ("Australia", "Melbourne Renegades", "Victoria"),
    ("Australia", "Melbourne Stars", "Victoria"),
    ("Australia", "Perth Scorchers", "Western Australia"),
    ("Australia", "Sydney Sixers", "New South Wales"),
    ("Australia", "Sydney Thunder", "New South Wales"),
    ("Bangladesh", "Barishal", "Barishal Division"),
    ("Bangladesh", "Chattogram", "Chattogram Division"),
    ("Bangladesh", "Cumilla", "Chattogram Division"),
    ("Bangladesh", "Dhaka", "Dhaka Division"),
    ("Bangladesh", "Khulna", "Khulna Division"),
    ("Bangladesh", "Noakhali", "Khulna Division"),
    ("Bangladesh", "Rajshahi", "Rajshahi Division"),
    ("Bangladesh", "Rangpur", "Rangpur Division"),
    ("Bangladesh", "Sylhet", "Sylhet Division"),
    ("Pakistan", "Hyderabad Kingsmen", "Hyderabad"),
    ("Pakistan", "Islamabad United", "Islamabad"),
    ("Pakistan", "Karachi Kings", "Karachi Blues"),
    ("Pakistan", "Lahore Qalandars", "Lahore Whites"),
    ("Pakistan", "Multan Sultans", "Multan"),
    ("Pakistan", "Peshawar Zalmi", "Peshawar"),
    ("Pakistan", "Quetta Gladiators", "Quetta"),
    ("Pakistan", "Rawalpindiz", "Rawalpindi"),
    ("South Africa", "Durban's Super Giants", "Dolphins"),
    ("South Africa", "Joburg Super Kings", "Lions"),
    ("South Africa", "MI Cape Town", "Western Province"),
    ("South Africa", "Paarl Royals", "Boland"),
    ("South Africa", "Pretoria Capitals", "Titans"),
    ("South Africa", "Sunrisers Eastern Cape", "Warriors"),
    ("West Indies", "Antigua", "Leeward Islands"),
    ("West Indies", "St Kitts", "Leeward Islands"),
    ("West Indies", "St Lucia", "Windward Islands"),
    ("West Indies", "Trinidad", "Trinidad and Tobago"),
];

/// A country's one-day and first-class competitions (`LONGER`).
pub(crate) struct Longer {
    nation: &'static str,
    pub one_day: &'static str,
    pub first_class: &'static str,
    /// how the first-class one is decided
    pub end: &'static str,
    /// whose scoring the data has
    pub scoring: &'static str,
}

const LONGER: [Longer; 8] = [
    Longer {
        nation: "Australia",
        one_day: "One-Day Cup",
        first_class: "Sheffield Shield",
        end: "final",
        scoring: "ssh",
    },
    Longer {
        nation: "Bangladesh",
        one_day: "One-Day Cup",
        first_class: "National Cricket League",
        end: "none",
        scoring: "test",
    },
    Longer {
        nation: "England",
        one_day: "One-Day Cup",
        first_class: "County Championship",
        end: "none",
        scoring: "cch",
    },
    Longer {
        nation: "New Zealand",
        one_day: "Ford Trophy",
        first_class: "Plunket Shield",
        end: "none",
        scoring: "pks",
    },
    Longer {
        nation: "Pakistan",
        one_day: "One-Day Cup",
        first_class: "Quaid-e-Azam Trophy",
        end: "final",
        scoring: "test",
    },
    Longer {
        nation: "South Africa",
        one_day: "One-Day Cup",
        first_class: "4-Day Series",
        end: "final",
        scoring: "test",
    },
    Longer {
        nation: "Sri Lanka",
        one_day: "One-Day Cup",
        first_class: "Four-Day League",
        end: "final",
        scoring: "test",
    },
    Longer {
        nation: "West Indies",
        one_day: "Super50 Cup",
        first_class: "West Indies Championship",
        end: "none",
        scoring: "test",
    },
];
/// the least a side has for them: made-up men fill it
pub(crate) const LONG_SQUAD: usize = 14;

/// `LONGER[nation]`; none for India.
pub(crate) fn longer(nation: &str) -> Option<&'static Longer> {
    LONGER.iter().find(|x| x.nation == nation)
}

/// The one-day and first-class side of a T20 side's men.
pub(crate) fn plays_for<'a>(nation: &str, side: &'a str) -> &'a str {
    let side = place(side);
    let x = PLAYS_FOR.iter().find(|x| x.0 == nation && x.1 == side);
    x.map_or(side, |x| x.2)
}

/// `long_sides`: man -> his one-day and first-class side, where two T20 sides share one (Sydney's two are New South
/// Wales). A man plays for the side he really did (Australia: the Sheffield Shield's squads, the season nearest to this
/// one, within SHIELD years), or the one he had (was). Of the others, so many move from a side with too many men to the
/// smallest that none has more than SPARE over its share. men: man -> his T20 side; only those of the game's own sides.
pub(crate) fn long_sides(
    data: &Data,
    nation: &str,
    year: i64,
    men: &IndexMap<String, String>,
    was: &IndexMap<String, String>,
    rng: &mut PyRandom,
) -> IndexMap<String, String> {
    let home = |p: &String| plays_for(nation, &men[p]);
    let names: BTreeSet<&str> = men.keys().map(home).collect();
    if names.len() == men.values().collect::<HashSet<_>>().len() {
        return IndexMap::new();
    }
    let real = match longer(nation).filter(|_| nation == "Australia") {
        Some(x) => shield(data, x.scoring),
        None => HashMap::new(),
    };
    let mut ids: Vec<&String> = men.keys().collect();
    ids.sort();
    let (mut out, mut loose) = (IndexMap::<&String, &str>::new(), Vec::new());
    for p in ids {
        let played = real.get(p).into_iter().flatten();
        let near = py::min_by_key(played, |x| ((x.0 - year).abs(), x.0));
        let near = near.filter(|x| (x.0 - year).abs() <= SHIELD).map(|x| x.1.as_str());
        let had = || was.get(p).map(String::as_str);
        let one_of = |s: &&str| names.contains(s);
        let side = near.filter(one_of).or_else(|| had().filter(one_of)).unwrap_or_else(|| {
            loose.push(p);
            home(p)
        });
        out.insert(p, side);
    }
    let count = |n: &str| out.values().filter(|s| **s == n).count();
    let mut size: HashMap<&str, usize> = names.iter().map(|n| (*n, count(n))).collect();
    let most = out.len().div_ceil(names.len()) + SPARE;
    rng.shuffle(&mut loose);
    for p in loose {
        let to = names.iter().copied().min_by_key(|n| (size[n], *n)).expect("a side");
        let from = out[p];
        if size[from] > most && size[to] < most {
            *size.get_mut(from).expect("his side") -= 1;
            *size.get_mut(to).expect("a side") += 1;
            out.insert(p, to);
        }
    }
    out.into_iter().map(|(p, s)| (p.clone(), s.to_string())).collect()
}

/// `_shield`: man -> [(year, side)] in a first-class competition of the data.
fn shield(data: &Data, comp: &str) -> HashMap<String, Vec<(i64, String)>> {
    let mut out: HashMap<String, Vec<(i64, String)>> = HashMap::new();
    for x in list(&data.first_class_data()[comp]["seasons"]) {
        for t in list(&x["teams"]) {
            for p in strings(t.get("players")) {
                out.entry(p).or_default().push((int(&x["year"]), s(&t["name"])));
            }
        }
    }
    out
}

/// `league_season`: the league's season of a career's year, or the last one before it (year 2025: the Big Bash of
/// 2025-26, the Caribbean league of 2026).
fn league_season<'d>(data: &'d Data, league: &str, year: i64) -> Option<&'d Value> {
    seasons(data, league).into_iter().rfind(|x| began(x) <= year)
}

/// `_began`: the career's year a season belongs to: 2025 for "2025-26" and for "2026".
fn began(x: &Value) -> i64 {
    let name = s(&x["season"]);
    year_of(&name) - i64::from(!name.contains('-'))
}

/// `first_year`
pub fn first_year(data: &Data, nation: &str) -> i64 {
    let first = league_of(nation).and_then(|l| seasons(data, l).first().map(|x| began(x)));
    first.map_or(FIRST, |y| y.max(FIRST))
}

/// His division of the County Championship and its sides, as in the last season of the data no later than the career's.
pub(crate) fn division(data: &Data, side: &str, all_sides: Vec<String>, year: i64) -> (String, Vec<String>) {
    let all = list(&data.first_class_data()["cch"]["seasons"]).iter();
    let now = all
        .filter(|x| int(&x["year"]) <= year + 1)
        .map(|x| s(&x["season"]))
        .max();
    let season = first_class::season(data, "cch", now.as_deref()).unwrap_or_default();
    for (name, names) in season["divisions"].as_object().into_iter().flatten() {
        let mut names = strings(Some(names));
        if names.iter().any(|n| n == side) {
            names.retain(|n| all_sides.contains(n));
            return (name.clone(), names);
        }
    }
    (String::new(), all_sides)
}

pub fn league_of(nation: &str) -> Option<&'static str> {
    HOME.iter().find(|h| h.0 == nation).map(|h| h.1)
}

/// The level of the middle local man of each league (`STANDARD`).
pub(crate) fn standard(league: &str) -> f64 {
    match league {
        "bbl" | "psl" => 62.0,
        "bpl" => 55.0,
        "ntb" => 57.0,
        "ssm" => 54.0,
        "sat" => 64.0,
        "lpl" => 60.0,
        _ => 58.0,
    }
}

/// `league_data()[league]["seasons"][0]`: its last season in the data.
pub(crate) fn last_season<'d>(data: &'d Data, league: &str) -> &'d Value {
    &data.league_data()[league]["seasons"][0]
}

/// `sides`: those of a country's league in a career's year.
pub fn sides(data: &Data, nation: &str, year: i64) -> Vec<String> {
    let season = league_of(nation).and_then(|l| league_season(data, l, year));
    let teams = season.map_or(&[] as &[Value], |x| list(&x["teams"]));
    let mut out: Vec<String> = teams.iter().map(|t| s(&t["franchise"])).collect();
    out.sort();
    out
}

/// What a home league has besides a state career's things.
#[derive(Clone, Debug)]
pub struct Home {
    pub nation: String,
    /// its overseas men
    pub away: Vec<String>,
    /// side -> how many overseas men it keeps
    want: IndexMap<String, i64>,
    pub ref_year: i64,
    /// the last real season's new names, old -> new, and its new sides
    pub(crate) renamed: IndexMap<String, String>,
    new_sides: Vec<String>,
}

impl Home {
    pub(crate) fn save<M: SerializeMap>(&self, m: &mut M) -> Result<(), M::Error> {
        entries!(m, "nation": self.nation, "away": self.away, "want": self.want, "ref_year": self.ref_year);
        Ok(())
    }

    pub(crate) fn of(v: &Value) -> Home {
        let want = v["want"].as_object().into_iter().flatten();
        Home {
            nation: s(&v["nation"]),
            away: strings(v.get("away")),
            want: want.map(|(t, n)| (t.clone(), int(n))).collect(),
            ref_year: int(&v["ref_year"]),
            renamed: IndexMap::new(),
            new_sides: Vec::new(),
        }
    }
}

/// `_man`: a man of the data's squads, and whether he is one of the overseas men.
fn add_man(data: &Data, club: &Club, players: &mut Players, home: &mut Home, pid: &str, away: bool) {
    club.add_real(data, players, pid, true); // overseas as the IPL sees him
    let r = &mut players[pid];
    // (the data has no Afghan among the overseas men)
    if away || r.nation == "Afghanistan" {
        if !home.away.iter().any(|p| p == pid) {
            home.away.push(pid.into());
        }
    } else if r.nation.is_empty() || r.nation.starts_with("league:") {
        r.nation = home.nation.clone(); // never capped: he is what his league takes him for
    }
}

impl StateCareer {
    /// `HomeLeague(nation, ...)`, from a year on
    pub fn home(data: &Data, nation: &str, seed: i64, name: Option<&str>, year: i64) -> Result<StateCareer, String> {
        let league = league_of(nation).ok_or("Unknown country.")?;
        let x = league_season(data, league, year).ok_or("There was no league then.")?;
        let label = leagues::competition(league).map_or(league, |l| l.label);
        let teams = list(&x["teams"]);
        let mut club = Club {
            league: league.into(),
            league_label: label.into(),
            franchises: sides(data, nation, year),
            homes: teams
                .iter()
                .map(|t| (s(&t["franchise"]), t["home_venue"].as_str().map(String::from)))
                .collect(),
            max_overseas: x["max_overseas"].as_i64(),
            mega_every: 1,
            seed,
            start_season: label_of(year),
            season_label: label_of(year),
            year,
            name: name
                .filter(|n| !n.is_empty())
                .map_or_else(|| format!("{label} career"), String::from),
            phase: "season".into(),
            realistic: true,
            ..Club::default()
        };
        let mut home = Home {
            nation: nation.into(),
            away: Vec::new(),
            want: IndexMap::new(),
            ref_year: int(&x["year"]),
            renamed: IndexMap::new(),
            new_sides: Vec::new(),
        };
        let mut players = Players::new();
        for t in teams {
            let (mut ids, overseas) = (strings(t.get("players")), strings(t.get("overseas")));
            ids.retain(|p| !players.contains_key(p)); // a man on loan is in two sides: the first keeps him
            for pid in &ids {
                add_man(data, &club, &mut players, &mut home, pid, overseas.contains(pid));
            }
            let side = s(&t["franchise"]);
            let want = ids.iter().filter(|p| home.away.contains(p)).count();
            home.want.insert(side.clone(), want as i64);
            club.squads.insert(side, ids.into_iter().map(|p| (p, 0)).collect());
        }
        let ipl = Club {
            all_made_up: true,
            ..ipl_link::start(data, &mut players, year + 1, seed, true)?
        };
        club.draw_form(data, &mut players);
        let groups = [("League".to_string(), club.franchises.clone())].into_iter().collect();
        Ok(StateCareer {
            nations: None,
            club,
            players,
            format: json!({}),
            groups,
            plate: Vec::new(),
            scout: Vec::new(),
            ipl: Some(ipl),
            home: Some(home),
        })
    }

    /// `_format`: rounds, groups, knockout
    fn home_format(&self) -> (i64, Option<i64>, &'static str) {
        if self.club.franchises.len() >= GROUPS_FROM {
            (1, Some(2), "qf")
        } else {
            (2, None, "ipl")
        }
    }

    /// The arguments of the season's `play_tournament`, each man of a squad as `put` puts him.
    pub(crate) fn home_args(&self, data: &Data, h: &Home, put: &mut dyn FnMut(Player) -> Value) -> Value {
        let club = &self.club;
        let away: HashSet<&String> = h.away.iter().collect();
        let mut spec = |t: &String| {
            let ids: Vec<&String> = club.squads[t].keys().collect();
            let squad: Vec<Value> = ids
                .iter()
                .map(|i| {
                    let mut p = club.match_man(data, &self.players[*i]);
                    p.overseas = away.contains(i);
                    put(p)
                })
                .collect();
            let overseas: Vec<&&String> = ids.iter().filter(|i| away.contains(*i)).collect();
            json!({"name": t, "squad": squad, "overseas": overseas, "max_overseas": club.max_overseas})
        };
        let teams: Vec<Value> = self.groups.values().flatten().map(&mut spec).collect();
        let (rounds, groups, ko) = self.home_format();
        let venues: Map<String, Value> = club
            .homes
            .iter()
            .filter_map(|(t, v)| Some((t.clone(), v.as_deref().filter(|v| !v.is_empty())?.into())))
            .collect();
        json!({"teams": teams, "fmt": FMT.name(), "comp": club.league, "year": h.ref_year, "rounds": rounds,
               "groups": groups, "knockout": ko, "home_venues": venues, "seed": club.season_seed()})
    }

    pub(crate) fn home_total(&self) -> i64 {
        let (rounds, groups, ko) = self.home_format();
        let groups = groups.map(Value::from);
        match_count(self.club.franchises.len(), rounds, groups.as_ref(), ko, None, None).unwrap_or(0)
    }

    pub(crate) fn record_home(&mut self, data: &Data, res: &Value, run: Option<&str>, year: i64) -> Value {
        let mut rows: Vec<&Value> = res["tables"]
            .as_object()
            .into_iter()
            .flat_map(|o| o.values())
            .flat_map(list)
            .collect();
        let num = |r: &Value, k: &str| r[k].as_f64().unwrap_or(0.0);
        sort_desc(&mut rows, |r| num(r, "nrr"));
        sort_desc(&mut rows, |r| num(r, "points"));
        let table: Vec<&Value> = rows.iter().map(|r| &r["team"]).collect();
        let mut h = match json!({"season": self.club.season_label, "year": self.club.year, "champion": res["winner"],
                                 "runner_up": res["runner_up"], "user_pos": null, "run": run, "table": table})
        {
            Value::Object(h) => h,
            _ => Map::new(),
        };
        season_leaders(&mut h, res);
        self.club.history.push(Value::Object(h.clone()));
        self.club.add_season(&mut self.players, res);
        self.club.observe(data, &mut self.players, res, year);
        self.scout_from(res);
        self.club.phase = "advance".into();
        Value::Object(h)
    }

    /// `add_internationals`: for a start in a year that is over: the men who played for the country in it or the year
    /// before and are in no side of its league (a Test man may be in none) join the side they were in nearest to it, or
    /// the smallest.
    pub(crate) fn add_home_internationals(&mut self, data: &Data) -> Vec<String> {
        let Some(h) = &self.home else { return Vec::new() };
        let (nation, year) = (h.nation.clone(), self.club.year);
        let mut near = seasons(data, &self.club.league);
        near.sort_by_key(|x| (began(x) - year).abs());
        let mut out = Vec::new();
        for fmt in [Fmt::Test, Fmt::Odi, FMT] {
            for pid in internationals(data, fmt, &nation, year) {
                let club = &mut self.club;
                if club.team_of(pid).is_none() {
                    if !data.ratings(FMT).players.contains_key(pid) {
                        continue;
                    }
                    let his = near.iter().flat_map(|x| list(&x["teams"]));
                    let his = his.filter(|t| strings(t.get("players")).contains(pid));
                    let of = |t: &Value| {
                        let at = s(&t["franchise"]);
                        club.franchises.iter().rfind(|f| place(f) == place(&at)).cloned()
                    };
                    let was = his.into_iter().find_map(of);
                    let least = || py::min_by_key(club.franchises.iter(), |t| club.squads[*t].len()).cloned();
                    let side = was.or_else(least).expect("a side");
                    club.add_real(data, &mut self.players, pid, true);
                    club.squads[&side].insert(pid.clone(), 0);
                    out.push(pid.clone());
                }
                let r = &mut self.players[pid];
                (r.nation, r.keep) = (nation.clone(), true);
            }
        }
        self.club.draw_form(data, &mut self.players);
        out
    }

    /// The year's newcomers and moves: the real season's, or made-up ones.
    pub(crate) fn home_newcomers(&mut self, data: &Data) -> Vec<String> {
        // (`_preset`) this year's real season, unless it is last year's again: over, or not held
        let real = league_season(data, &self.club.league, self.club.year).filter(|x| began(x) == self.club.year);
        let Some(mut h) = self.home.take() else {
            return Vec::new();
        };
        let news = match real {
            Some(x) => self.home_real_season(data, &mut h, x),
            None => self.home_made_up_season(data, &mut h),
        };
        self.home = Some(h);
        news
    }

    /// `_follow`: the sides as in a real season: new names, and new sides while there is room. Returns the season's sides
    /// by ours.
    fn home_follow<'v>(&mut self, h: &mut Home, x: &'v Value) -> IndexMap<String, &'v Value> {
        let club = &mut self.club;
        let teams = list(&x["teams"]);
        let names: HashSet<String> = teams.iter().map(|t| s(&t["franchise"])).collect();
        let mut out = IndexMap::new();
        h.new_sides.clear();
        for t in teams {
            let f = s(&t["franchise"]);
            if !club.squads.contains_key(&f) {
                let was = |x: &&String| !names.contains(*x) && place(x) == place(&f);
                match club.franchises.iter().find(was).cloned() {
                    None if club.franchises.len() >= MOST && names.len() <= MOST => continue,
                    None => {
                        club.squads.insert(f.clone(), IndexMap::new());
                        h.want.insert(f.clone(), 0);
                        h.new_sides.push(f.clone());
                    }
                    Some(old) => {
                        let (q, n) = (club.squads.shift_remove(&old), h.want.shift_remove(&old));
                        club.squads.insert(f.clone(), q.unwrap_or_default());
                        h.want.insert(f.clone(), n.unwrap_or(0));
                        club.homes.shift_remove(&old);
                        h.renamed.insert(old, f.clone());
                    }
                }
            }
            match t["home_venue"].as_str().filter(|v| !v.is_empty()) {
                Some(v) => drop(club.homes.insert(f.clone(), Some(v.into()))),
                None => drop(club.homes.entry(f.clone()).or_insert(None)),
            }
            club.franchises = club.squads.keys().cloned().collect();
            club.franchises.sort();
            out.insert(f, t);
        }
        self.groups = [("League".to_string(), club.franchises.clone())].into_iter().collect();
        club.max_overseas = x["max_overseas"].as_i64();
        h.ref_year = int(&x["year"]);
        out
    }

    /// `_real_season`: the new men of the real season join, and those who changed sides move. Its overseas men are the
    /// real ones.
    fn home_real_season(&mut self, data: &Data, h: &mut Home, x: &Value) -> Vec<String> {
        h.renamed.clear();
        let teams = self.home_follow(h, x);
        let (mut joined, mut moved, mut placed) = (0, 0, HashSet::new());
        for (st, t) in &teams {
            // not signed again; he may still be in the IPL
            let here: HashSet<String> = strings(t.get("players")).into_iter().collect();
            self.club.squads[st].retain(|p, _| !h.away.contains(p) || here.contains(p));
        }
        for (st, t) in &teams {
            let overseas = strings(t.get("overseas"));
            for pid in strings(t.get("players")) {
                if !placed.insert(pid.clone()) {
                    continue; // on loan: one side is enough
                }
                if let Some(r) = self.players.get_mut(&pid)
                    && r.retired.is_some()
                    && r.left.as_deref() == Some("dropped")
                {
                    (r.retired, r.left) = (None, None);
                }
                add_man(data, &self.club, &mut self.players, h, &pid, overseas.contains(&pid));
                let cur = self.club.team_of(&pid).cloned();
                if self.players[&pid].retired.is_none() && cur.as_ref() != Some(st) {
                    match cur {
                        Some(cur) => {
                            self.club.squads[&cur].shift_remove(&pid);
                            moved += 1;
                        }
                        None => joined += 1,
                    }
                    self.club.squads[st].insert(pid, 0);
                }
            }
            let n = self.club.squads[st].keys().filter(|p| h.away.contains(*p)).count();
            h.want.insert(st.clone(), n as i64);
        }
        h.away.retain(|p| self.club.team_of(p).is_some());
        let made = self.fill(data, h, |club, _, t| (0, SHORT - club.squads[t].len() as i64));
        let label = &self.club.league_label;
        let mut out = vec![format!(
            "The real {label} of {}: {joined} players join, {moved} change sides.",
            s(&x["season"])
        )];
        out.extend(h.renamed.iter().map(|(a, b)| format!("{a} are now the {b}.")));
        if !h.new_sides.is_empty() {
            out.push(format!("New in the {label}: {}.", h.new_sides.join(", ")));
        }
        if made > 0 {
            out.push(format!("{made} young players fill the sides that are short."));
        }
        out
    }

    /// `_made_up_season`: every newcomer is made up; overseas men who retired are replaced.
    fn home_made_up_season(&mut self, data: &Data, h: &mut Home) -> Vec<String> {
        h.away.retain(|p| self.players[p].retired.is_none());
        let away: HashSet<String> = h.away.iter().cloned().collect();
        let rate = self.club.debut_rate(data, Some(false)) as f64 / self.club.franchises.len() as f64;
        let each = py::round_int(rate).max(1);
        let k = self.fill(data, h, |club, h, t| {
            let q = &club.squads[t];
            let short = h.want[t] - q.keys().filter(|p| away.contains(*p)).count() as i64;
            (short, each.max(SQUAD_MIN as i64 - q.len() as i64 - short.max(0)))
        });
        vec![format!("{k} new players join the {}.", self.club.league_label)]
    }

    /// `_fill`: `need` -> how many (overseas, local) made-up men a side gets; how many there were in all.
    fn fill(&mut self, data: &Data, h: &mut Home, need: impl Fn(&Club, &Home, &str) -> (i64, i64)) -> usize {
        let club = &mut self.club;
        let mut rng = club.rng(&format!("newcomers|{}", club.year));
        let mut taken = taken_names(data, FMT, self.players.values().map(|r| &r.name));
        let all = debutants(data, &club.league);
        let deb = |os: bool| all.iter().filter(|d| d.2 == os).cloned().collect::<Vec<_>>();
        let (local, foreign) = (deb(false), deb(true));
        let mut k = 0;
        for t in club.franchises.clone() {
            let (away, home) = need(club, h, &t);
            for (os, n, deb) in [(true, away, &foreign), (false, home, &local)] {
                for _ in 0..if deb.is_empty() { 0 } else { n } {
                    let (src, y, _) = rng.choice(deb).expect("a debutant");
                    let mut r = Rec::new(data, &format!("hx{}{k:04}", club.year), src, *y, true);
                    k += 1;
                    let from = data.ratings(FMT).players.get(src).and_then(|p| p.team.clone());
                    r.nation = match from.unwrap_or_default() {
                        _ if !os => h.nation.clone(),
                        n if n.starts_with("league:") => String::new(),
                        n => n,
                    };
                    let mut names = pathway::nation_names(data, &r.nation);
                    if names.is_empty() {
                        names = pathway::nation_names(data, &h.nation);
                    }
                    let names: Vec<&str> = names.iter().map(String::as_str).collect();
                    r.name = pathway::name(&mut rng, &names, &mut taken);
                    r.born = club.year - (y - r.born);
                    (r.cap_year, r.joined, r.made_up) = (None, club.year, true);
                    club.squads[&t].insert(r.id.clone(), 0);
                    if os {
                        h.away.push(r.id.clone());
                    }
                    self.players.insert(r.id.clone(), r);
                }
            }
        }
        k
    }
}
