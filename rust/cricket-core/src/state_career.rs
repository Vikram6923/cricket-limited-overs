//! Port of engine/state_career.py: one Mushtaq Ali Trophy state (or all of them, watched) season after season, Elite
//! and Plate, with the IPL alongside if wanted (ipl_link.rs).

use crate::aging::{first_year, profile, seasons};
use crate::career::{
    Club, FMT, Players, Rec, Start, check_knowledge, knowledge_name, new_name, players_of, season_leaders, sort_desc,
    taken_names, titles,
};
use crate::data::{Data, Fmt, Player};
use crate::history::IntlYears;
use crate::home_league::Home;
use crate::ipl_link::{self, Year};
use crate::py;
use crate::pyrand::PyRandom;
use crate::selection::value_parts;
use crate::tournament::{int, list, match_count, s, strings, truthy};
use indexmap::{IndexMap, IndexSet};
use serde_json::{Map, Value, json};
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

pub const COMP: &str = "sma";
/// the player of a career as one player (player_career.rs): he never retires, moves or is dropped here
pub const ME: &str = "me";
pub(crate) const SQUAD_MIN: usize = 16;
const SQUAD_MAX: usize = 22;
/// a real season's squad with fewer men gets made-up ones
const SHORT: i64 = 13;
/// made-up newcomers per state a season
const NEWCOMERS: i64 = 3;
/// made-up seasons: players who change state
const MOVES: usize = 12;
/// this age or younger: never dropped
const PROSPECT: i64 = 23;
/// Made-up newcomers copy debutants from seasons Cricsheet covers fully.
const DEBUT_FROM: i64 = 2019;
const MOVE_AGES: std::ops::RangeInclusive<i64> = 24..=33;
/// IPL scouts: a Plate player's MVP points count this much
const PLATE_NOTICE: f64 = 0.6;

/// `_label`: the season that starts in a year.
pub(crate) fn label_of(year: i64) -> String {
    format!("{year}-{:02}", (year + 1) % 100)
}

/// The year a season starts in ("2021-22").
pub(crate) fn year_of(season: &str) -> i64 {
    season.get(..4).and_then(|y| y.parse().ok()).unwrap_or(0)
}

/// `_presets`: the Trophy's seasons in the data, as they stand there.
fn presets(data: &Data) -> &[Value] {
    list(&data.cup_data()[COMP]["seasons"])
}

fn preset<'d>(data: &'d Data, season: &str) -> Option<&'d Value> {
    presets(data).iter().find(|x| x["season"] == season)
}

/// Has the data this season of the Trophy (`_presets`)?
pub fn has_season(data: &Data, season: &str) -> bool {
    preset(data, season).is_some()
}

/// `start_seasons`: seasons a state career can start from: those with a Plate.
pub fn start_seasons(data: &Data) -> Vec<String> {
    presets(data)
        .iter()
        .filter(|x| truthy(x["format"].get("plate")))
        .map(|x| s(&x["season"]))
        .collect()
}

/// `between`: a season the data has no squads for, put together from the real ones before and after it: the men of both
/// played on, and changed state halfway. Of the men of one only, the matches in the data say who was there; the rest go,
/// the oldest first, and come, the oldest first, in equal parts a year.
pub(crate) fn between(data: &Data, season: &str) -> Option<Value> {
    let year = year_of(season);
    let real: Vec<i64> = start_seasons(data).iter().map(|x| year_of(x)).collect();
    if real.contains(&year) || season != label_of(year) {
        return None;
    }
    let a = real.iter().copied().filter(|y| *y < year).max()?;
    let b = real.iter().copied().filter(|y| *y > year).min()?;
    let of = |y: i64| preset(data, &label_of(y));
    let teams = |x: &Value| -> IndexMap<String, String> {
        let men = |t: &Value| {
            strings(t.get("players"))
                .into_iter()
                .map(|p| (p, s(&t["name"])))
                .collect::<Vec<_>>()
        };
        list(&x["teams"]).iter().flat_map(men).collect()
    };
    let (before, after) = (of(a)?, of(b)?);
    let (was, will) = (teams(before), teams(after));
    let part = (year - a) as f64 / (b - a) as f64;
    let mut squads: IndexMap<String, Vec<String>> = list(&before["teams"])
        .iter()
        .map(|t| (s(&t["name"]), Vec::new()))
        .collect();
    for (p, st) in &was {
        if let Some(next) = will.get(p) {
            let st = if part < 0.5 { st } else { next };
            squads.entry(st.clone()).or_default().push(p.clone());
        }
    }
    let rows = data.year_rows(FMT);
    let years = |p: &str| -> Vec<i64> {
        let sides = [rows.bat.get(p), rows.bowl.get(p)];
        sides
            .into_iter()
            .flatten()
            .flat_map(|r| r.iter().map(|(y, _)| *y))
            .collect()
    };
    // the men of a state in one of the two seasons only, by age
    let only = |of: &IndexMap<String, String>, not: &IndexMap<String, String>, st: &String| {
        let men = of.iter().filter(|(p, t)| *t == st && !not.contains_key(*p));
        let mut men: Vec<(i64, String)> = men.map(|(p, _)| (profile(data, p, year).0, p.clone())).collect();
        men.sort();
        men.into_iter().map(|x| x.1).collect::<Vec<_>>()
    };
    for (st, ids) in &mut squads {
        let (mut old, new) = (only(&was, &will, st), only(&will, &was, st));
        old.reverse();
        let stay = py::round_int(old.len() as f64 * (1.0 - part)) as usize;
        let come = py::round_int(new.len() as f64 * part) as usize;
        let on = |p: &&String| years(p).into_iter().max().unwrap_or(0) > year;
        let here = |p: &&String| years(p).into_iter().min().unwrap_or(9999) <= year;
        ids.extend(old[..stay].iter().chain(old[stay..].iter().filter(on)).cloned());
        ids.extend(new[..come].iter().chain(new[come..].iter().filter(here)).cloned());
        ids.sort();
    }
    let mut out = before.clone();
    (out["season"], out["year"], out["squads"]) = (season.into(), year.into(), "between".into());
    out["teams"] = squads
        .iter()
        .map(|(st, ids)| json!({"name": st, "players": ids}))
        .collect();
    Some(out)
}

/// `_debutants`: (player, first T20 year) for every player whose first Trophy season in the data is DEBUT_FROM or later.
pub fn debutants(data: &Data) -> &[(String, i64)] {
    data.careers.state_debuts.get_or_init(|| {
        let mut all: Vec<(String, &Value)> = presets(data).iter().map(|x| (s(&x["season"]), x)).collect();
        all.sort_by(|a, b| a.0.cmp(&b.0));
        let (mut seen, mut out) = (HashSet::new(), Vec::new());
        for (k, x) in all {
            for pid in list(&x["teams"]).iter().flat_map(|t| list(&t["players"])) {
                if seen.insert(pid) && year_of(&k) >= DEBUT_FROM {
                    let id = s(pid);
                    let y = first_year(data, &id).unwrap_or_else(|| year_of(&k));
                    out.push((id, y));
                }
            }
        }
        out
    })
}

fn money(lakh: i64) -> String {
    if lakh >= 100 {
        format!("Rs {:.2} crore", lakh as f64 / 100.0)
    } else {
        format!("Rs {lakh} lakh")
    }
}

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

/// `_deal`: teams in finishing order into groups of the given sizes, snake order (A B C .. C B A ..).
fn deal(order: &[String], labels: &[String], sizes: &[usize]) -> IndexMap<String, Vec<String>> {
    let mut groups: Vec<Vec<String>> = vec![Vec::new(); labels.len()];
    let k = labels.len();
    let mut snake = (0..).flat_map(|r| (0..k).map(move |i| if r % 2 == 0 { i } else { k - 1 - i }));
    let room: usize = sizes.iter().sum();
    for t in order.iter().take(room) {
        let i = snake
            .by_ref()
            .find(|i| groups[*i].len() < sizes[*i])
            .expect("a group with room");
        groups[i].push(t.clone());
    }
    labels.iter().cloned().zip(groups).collect()
}

/// `_order`: finishing order: champions, runners-up, knockout games played, Super League points and NRR, group points
/// and NRR.
fn order(teams: &[String], tabs: &Value, kos: &[&Value], champ: &Value, ru: &Value, extra: &Value) -> Vec<String> {
    let rows = |v: &Value| -> HashMap<String, (f64, f64)> {
        let all = v.as_object().into_iter().flat_map(|o| o.values()).flat_map(list);
        all.map(|r| {
            (
                s(&r["team"]),
                (r["points"].as_f64().unwrap_or(0.0), r["nrr"].as_f64().unwrap_or(0.0)),
            )
        })
        .collect()
    };
    let (row, xr) = (rows(tabs), rows(extra));
    let key = |t: &String| {
        let played = kos.iter().filter(|k| strings(k.get("teams")).contains(t)).count();
        let (r, x) = (
            row.get(t).copied().unwrap_or((0.0, 0.0)),
            xr.get(t).copied().unwrap_or((-1.0, 0.0)),
        );
        (*champ == t.as_str(), *ru == t.as_str(), played, [x.0, x.1, r.0, r.1])
    };
    let mut out = teams.to_vec();
    out.sort_by(|a, b| {
        let (x, y) = (key(b), key(a));
        let first = (x.0, x.1, x.2).cmp(&(y.0, y.1, y.2));
        first
            .then(x.3.partial_cmp(&y.3).unwrap_or(Ordering::Equal))
            .then(b.cmp(a))
    });
    out
}

/// A state career.
pub struct StateCareer {
    pub club: Club,
    pub players: Players,
    pub(crate) format: Value,
    pub(crate) groups: IndexMap<String, Vec<String>>,
    pub(crate) plate: Vec<String>,
    /// the last season's [player, MVP points], for the IPL scouts
    pub(crate) scout: Vec<Value>,
    pub ipl: Option<Club>,
    /// another country's league instead of the states (home_league.rs)
    pub home: Option<Home>,
    /// the other national sides of a player's career that is over, for the next one in this world (nations.rs)
    pub(crate) nations: Option<Value>,
}

/// An IPL season about to be played (`play_ipl`), with what its auction brought.
pub struct IplSeason {
    /// `play_tournament`'s arguments
    pub args: Value,
    news: Vec<String>,
}

type Moved = Vec<(String, String, String)>;

impl StateCareer {
    /// ipl: play the IPL alongside. (`a.league` and `a.mega_every` are not used.)
    pub fn new(data: &Data, a: &Start, ipl: bool) -> Result<StateCareer, String> {
        let realistic = check_knowledge(a.knowledge.as_deref())?;
        let made = preset(data, &a.season)
            .is_none()
            .then(|| between(data, &a.season))
            .flatten();
        let pre = preset(data, &a.season)
            .or(made.as_ref())
            .filter(|x| truthy(x["format"].get("plate")))
            .ok_or_else(|| {
                format!(
                    "A state career starts from a season with a Plate: {}.",
                    start_seasons(data).join(", ")
                )
            })?;
        let (f, pl) = (&pre["format"], &pre["format"]["plate"]);
        let teams = list(&pre["teams"]);
        let mut franchises: Vec<String> = teams.iter().map(|t| s(&t["name"])).collect();
        franchises.sort();
        let user = a.user.clone().filter(|u| !u.is_empty());
        if user.as_ref().is_some_and(|u| !franchises.contains(u)) {
            return Err("Your side must be one of the season's states.".into());
        }
        let whose = user.as_ref().map_or(String::new(), |u| format!(" - {u}"));
        let name = a.name.clone().filter(|n| !n.is_empty());
        let mut club = Club {
            league: COMP.into(),
            league_label: s(&data.cup_data()[COMP]["label"]),
            franchises,
            max_overseas: Some(0),
            mega_every: 1,
            seed: a.seed,
            start_season: a.season.clone(),
            season_label: a.season.clone(),
            year: year_of(&a.season),
            name: name.unwrap_or_else(|| format!("Mushtaq Ali Trophy career from {}{whose}", a.season)),
            phase: "season".into(),
            user,
            realistic,
            ..Club::default()
        };
        let groups: IndexMap<String, Vec<String>> = f["groups"]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(k, v)| (k.clone(), strings(Some(v))))
            .collect();
        let or = |v: &Value, d: Value| if v.is_null() { d } else { v.clone() };
        let format = json!({"labels": groups.keys().collect::<Vec<_>>(),
                            "sizes": groups.values().map(Vec::len).collect::<Vec<_>>(),
                            "advance": f["advance"], "knockout": f["knockout"],
                            "plate_knockout": or(&pl["knockout"], "final".into()),
                            "plate_advance": or(&pl["advance"], 0.into())});
        let mut players = Players::new();
        for t in teams {
            let ids = strings(t.get("players"));
            for pid in &ids {
                club.add_real(data, &mut players, pid, false);
            }
            club.squads
                .insert(s(&t["name"]), ids.into_iter().map(|p| (p, 0)).collect());
        }
        let ipl = match ipl {
            true => Some(ipl_link::start(
                data,
                &mut players,
                club.year + 1,
                club.seed,
                realistic,
            )?),
            false => None,
        };
        club.draw_form(data, &mut players);
        let plate = strings(pl.get("teams"));
        Ok(StateCareer {
            nations: None,
            club,
            players,
            format,
            groups,
            plate,
            scout: Vec::new(),
            ipl,
            home: None,
        })
    }

    /// `add_internationals`: for a start in a year that is over: the men who played for India in it or the year before,
    /// and are in no squad of the data (a Test man is in no T20 side), join their states. Returns who they are.
    pub(crate) fn add_internationals(&mut self, data: &Data) -> Vec<String> {
        let mut near: Vec<&Value> = presets(data).iter().collect();
        near.sort_by_key(|x| (year_of(&s(&x["season"])) - self.club.year).abs());
        let near: Vec<(String, HashSet<String>)> = near
            .iter()
            .flat_map(|x| list(&x["teams"]))
            .map(|t| (s(&t["name"]), strings(t.get("players")).into_iter().collect()))
            .filter(|(st, _): &(String, HashSet<String>)| self.club.squads.contains_key(st))
            .collect();
        let states = |pid: &str| {
            near.iter()
                .filter(|t| t.1.contains(pid))
                .map(|t| t.0.clone())
                .collect::<Vec<_>>()
        };
        // namesakes are one man in two squads of the data: he stays where he was the year before or after
        for pid in self.players.keys() {
            let club = &mut self.club;
            let here: Vec<String> = club
                .franchises
                .iter()
                .filter(|st| club.squads[*st].contains_key(pid))
                .cloned()
                .collect();
            if here.len() < 2 {
                continue;
            }
            let near = states(pid).into_iter().skip(here.len()).find(|st| here.contains(st));
            let stays = near.unwrap_or_else(|| here[0].clone());
            for st in here.iter().filter(|st| **st != stays) {
                club.squads[st].shift_remove(pid);
            }
        }
        let (mut out, year) = (Vec::new(), self.club.year);
        for fmt in [Fmt::Test, Fmt::Odi, FMT] {
            let IntlYears { by, .. } = data.intl(fmt);
            for (pid, by) in by {
                let india = |y: i64| by.get(&y).and_then(|t| t.get("India")).is_some_and(|n| *n != 0.0);
                if !(india(year - 1) || india(year)) || !by.keys().any(|y| *y >= year) {
                    continue;
                }
                if !self.players.contains_key(pid) {
                    let Some(st) = states(pid).into_iter().next() else {
                        continue;
                    };
                    if !data.ratings(FMT).players.contains_key(pid) {
                        continue;
                    }
                    self.club.add_real(data, &mut self.players, pid, false);
                    self.club.squads[&st].insert(pid.clone(), 0);
                    out.push(pid.clone());
                }
                let r = &mut self.players[pid];
                (r.nation, r.keep) = ("India".into(), true);
            }
        }
        let mut rng = self.club.rng(&format!("newcomers|{year}"));
        self.new_men(data, &mut rng, |_, n| SHORT - n);
        self.club.draw_form(data, &mut self.players);
        out
    }

    // ---------------------------------------------------------------- a season
    /// `_ref`: the real season whose conditions and grounds are used: this one, else the newest before it.
    fn reference<'d>(&self, data: &'d Data) -> &'d Value {
        let all = presets(data);
        let here = all
            .iter()
            .filter(|x| x["season"].as_str() <= Some(self.club.season_label.as_str()));
        let newest = here.max_by_key(|x| x["season"].as_str());
        newest
            .or_else(|| all.iter().min_by_key(|x| x["season"].as_str()))
            .expect("Trophy seasons")
    }

    pub(crate) fn cond_year(&self, data: &Data) -> i64 {
        if let Some(h) = &self.home {
            return h.ref_year;
        }
        int(&self.reference(data)["year"])
    }

    fn spec(&self, t: &String, one: &mut dyn FnMut(&Rec) -> Value) -> Value {
        let squad = self.club.squads[t].keys().map(|i| one(&self.players[i]));
        json!({"name": t, "squad": squad.collect::<Vec<_>>()})
    }

    pub(crate) fn elite(&self) -> Vec<String> {
        self.groups.values().flatten().cloned().collect()
    }

    /// The arguments of the season's `play_tournament`, its teams included.
    pub fn play_args(&self, data: &Data) -> Value {
        self.state_args(data, &mut |r| self.club.match_player(data, r))
    }

    /// `play_args`, each man of a squad as `put` puts him (a career as one player).
    pub(crate) fn play_args_of(&self, data: &Data, put: &mut dyn FnMut(Player) -> Value) -> Value {
        match &self.home {
            Some(h) => self.home_args(data, h, put),
            None => self.state_args(data, &mut |r| put(self.club.match_man(data, r))),
        }
    }

    fn state_args(&self, data: &Data, one: &mut dyn FnMut(&Rec) -> Value) -> Value {
        let (f, r) = (&self.format, self.reference(data));
        let or_none = |k: &str| r.get(k).filter(|v| truthy(Some(v))).cloned();
        let mut specs = |ts: &[String]| ts.iter().map(|t| self.spec(t, one)).collect::<Vec<_>>();
        json!({"teams": specs(&self.elite()), "fmt": FMT.name(), "comp": COMP, "year": r["year"], "rounds": 1,
               "groups": self.groups.values().collect::<Vec<_>>(), "advance": f["advance"], "knockout": f["knockout"],
               "win_points": 4, "venues": or_none("venues"), "knockout_venues": or_none("knockout_venues"),
               "plate": {"teams": specs(&self.plate), "knockout": f["plate_knockout"], "advance": f["plate_advance"]},
               "seed": self.club.season_seed()})
    }

    pub fn match_total(&self) -> i64 {
        if self.home.is_some() {
            return self.home_total();
        }
        let f = &self.format;
        let n: i64 = list(&f["sizes"]).iter().map(int).sum();
        let plate = json!({"teams": self.plate.len(), "knockout": f["plate_knockout"], "advance": f["plate_advance"]});
        let groups = json!(self.groups.values().collect::<Vec<_>>());
        let ko = s(&f["knockout"]);
        match_count(n as usize, 1, Some(&groups), &ko, f.get("advance"), Some(&plate)).unwrap_or(0)
    }

    /// The person's place in a season, in words.
    fn position(&self, me: &str, res: &Value, elite: bool) -> String {
        let p = &res["plate"];
        let mut pos = if res["winner"] == me {
            "Champions".to_string()
        } else if res["runner_up"] == me {
            "Runners-up".to_string()
        } else {
            let tabs = if elite { &res["tables"] } else { &p["tables"] };
            let find = |(lab, rows): (&String, &Value)| {
                Some((lab.clone(), list(rows).iter().position(|r| r["team"] == me)? + 1))
            };
            let (lab, n) = tabs
                .as_object()
                .into_iter()
                .flatten()
                .find_map(find)
                .unwrap_or_default();
            let place = if elite {
                format!("Group {lab}")
            } else {
                "the Plate".into()
            };
            let lost = |k: &&Value| strings(k.get("teams")).iter().any(|t| t == me) && k["winner"] != me;
            match list(&res["knockouts"]).iter().rfind(lost) {
                Some(k) => {
                    let stage = s(&k["stage"]);
                    let bare = stage.trim_end_matches(|c: char| c.is_ascii_digit());
                    let bare = bare
                        .strip_suffix(' ')
                        .filter(|b| b.len() + 1 < stage.len())
                        .unwrap_or(&stage);
                    format!("Out in the {bare} ({} in {place})", nth(n))
                }
                None => format!("{} in {place}", nth(n)),
            }
        };
        if res["promoted"] == me {
            pos += ", promoted";
        } else if res["relegated"] == me {
            pos += ", relegated";
        }
        pos
    }

    /// `record`: a played season into the history and statistics; promotion, relegation and next season's groups.
    pub fn record(&mut self, data: &Data, res: &Value, run: Option<&str>) -> Value {
        if let Some(h) = &self.home {
            return self.record_home(data, res, run, h.ref_year);
        }
        let (elite, plate) = (self.elite(), self.plate.clone());
        let is_plate = |k: &&Value| k["stage"].as_str().is_some_and(|x| x.starts_with("Plate"));
        let (pko, ko): (Vec<&Value>, Vec<&Value>) = list(&res["knockouts"]).iter().partition(is_plate);
        let p = &res["plate"];
        let e_order = order(
            &elite,
            &res["tables"],
            &ko,
            &res["winner"],
            &res["runner_up"],
            &res["super_league"],
        );
        let p_order = order(&plate, &p["tables"], &pko, &p["winner"], &p["runner_up"], &Value::Null);
        let (up, down) = (&res["promoted"], &res["relegated"]);
        let me = self.club.user.clone();
        let pos = me.as_ref().map(|me| self.position(me, res, elite.contains(me)));
        let tier = me.as_ref().map(|me| if plate.contains(me) { "Plate" } else { "Elite" });
        let mut h = match json!({"season": self.club.season_label, "year": self.club.year, "champion": res["winner"],
                                 "runner_up": res["runner_up"], "plate_winner": p["winner"], "promoted": up,
                                 "relegated": down, "user_pos": pos, "user_tier": tier, "run": run, "table": e_order})
        {
            Value::Object(h) => h,
            _ => Map::new(),
        };
        season_leaders(&mut h, res);
        self.club.history.push(Value::Object(h.clone()));
        self.club.add_season(&mut self.players, res);
        let year = self.cond_year(data);
        self.club.observe(data, &mut self.players, res, year);
        self.scout_from(res);
        let (up, down) = (s(up), s(down));
        let mut new_elite: Vec<String> = e_order.into_iter().filter(|t| *t != down).collect();
        new_elite.push(up.clone());
        self.plate = std::iter::once(down)
            .chain(p_order.into_iter().filter(|t| *t != up))
            .collect();
        let sizes: Vec<usize> = list(&self.format["sizes"]).iter().map(|n| int(n) as usize).collect();
        self.groups = deal(&new_elite, &strings(self.format.get("labels")), &sizes);
        self.club.phase = "advance".into();
        Value::Object(h)
    }

    pub(crate) fn scout_from(&mut self, res: &Value) {
        let rows = list(&res["mvp"]["balanced"]).iter();
        self.scout = rows.map(|r| json!([r["id"], r["balanced"]])).collect();
    }

    // ---------------------------------------------------------------- between seasons
    /// `advance`: a year passes: ageing, form, retirements; debutants and moves; squads trimmed.
    pub fn advance(&mut self, data: &Data) {
        self.club.year += 1;
        self.club.season_no += 1;
        self.club.season_label = label_of(self.club.year);
        let last = self.club.history.last();
        let mut news = last.map_or(Vec::new(), |h| strings(h["ipl"].get("news")));
        let mut everyone: IndexSet<String> = self.club.active().into_iter().collect();
        everyone.extend(self.ipl.iter().flat_map(Club::active)); // IPL-only players too
        let mut gone = Vec::new();
        for pid in everyone {
            let r = &self.players[&pid];
            if pid != ME && r.retired.is_none() && self.club.retires(data, r) {
                if let Some(t) = self.club.team_of(&pid) {
                    gone.push((pid.clone(), t.clone(), self.club.age(r)));
                }
                self.club.leave(&mut self.players, &pid, "retired");
            }
        }
        news.extend(self.retire_news(&gone));
        news.extend(match preset(data, &self.club.season_label) {
            Some(pre) => self.real_season(data, pre),
            None if self.home.is_some() => self.home_newcomers(data),
            None => self.made_up_season(data),
        });
        self.club.draw_form(data, &mut self.players);
        news.extend(self.trim(data));
        self.club.news = news;
        self.club.phase = "season".into();
    }

    fn career_score(&self, pid: &str) -> i64 {
        self.club.stats.get(pid).map_or(0, |x| x.runs + 20 * x.wkts)
    }

    fn retire_news(&self, gone: &[(String, String, i64)]) -> Vec<String> {
        let me = self.club.user.as_deref();
        let (mine, mut others): (Vec<_>, Vec<_>) = gone.iter().partition(|g| Some(g.1.as_str()) == me);
        let said = |g: &&(String, String, i64)| format!("{} retires at {} ({}).", self.players[&g.0].name, g.2, g.1);
        let mut out: Vec<String> = mine.iter().map(said).collect();
        if !others.is_empty() {
            let n = others.len();
            others.sort_by_key(|g| -self.career_score(&g.0));
            let named: Vec<&str> = others
                .iter()
                .take(4)
                .map(|g| self.players[&g.0].name.as_str())
                .collect();
            let other = if mine.is_empty() { "" } else { "other " };
            let (many, one) = if n > 1 { ("s", "") } else { ("", "s") };
            out.push(format!(
                "{n} {other}player{many} retire{one}, including {}.",
                named.join(", ")
            ));
        }
        out
    }

    fn move_to(&mut self, pid: &str, a: &str, b: &str) {
        self.club.squads[a].shift_remove(pid);
        self.club.squads[b].insert(pid.into(), 0);
    }

    fn move_news(&self, mut moved: Moved) -> Vec<String> {
        let me = self.club.user.as_ref();
        moved.sort_by_key(|(p, a, b)| (Some(a) != me && Some(b) != me, -self.career_score(p)));
        let said = |(p, a, b): &(String, String, String)| format!("{} moves from {a} to {b}.", self.players[p].name);
        let mut out: Vec<String> = moved.iter().take(8).map(said).collect();
        if moved.len() > 8 {
            out.push(format!("{} more players change state.", moved.len() - 8));
        }
        out
    }

    fn new_in(&self, names: &[String]) -> Option<String> {
        let me = self.club.user.as_ref()?;
        (!names.is_empty()).then(|| format!("New in {me}: {}.", names.join(", ")))
    }

    /// `_real_season`: the real season's debutants join their states; players who really changed state move.
    fn real_season(&mut self, data: &Data, pre: &Value) -> Vec<String> {
        let (mut joined, mut moved) = (Vec::new(), Moved::new());
        for t in list(&pre["teams"]) {
            let st = s(&t["name"]);
            if !self.club.squads.contains_key(&st) {
                continue;
            }
            for pid in strings(t.get("players")) {
                let cur = self.club.team_of(&pid).cloned();
                match self.players.get_mut(&pid) {
                    None => self.club.add_real(data, &mut self.players, &pid, false),
                    Some(r) if r.retired.is_some() => {
                        if r.left.as_deref() != Some("dropped") {
                            continue;
                        }
                        (r.retired, r.left) = (None, None);
                    }
                    Some(_) => match cur {
                        Some(cur) if cur != st => {
                            self.move_to(&pid, &cur, &st);
                            moved.push((pid, cur, st.clone()));
                            continue;
                        }
                        Some(_) => continue,
                        None => {} // an IPL-only player who now plays for a state
                    },
                }
                self.club.squads[&st].insert(pid.clone(), 0);
                joined.push((pid, st.clone()));
            }
        }
        let change = if moved.is_empty() {
            ".".into()
        } else {
            format!(", {} change state.", moved.len())
        };
        let (n, label) = (joined.len(), s(&pre["season"]));
        let mut out = vec![format!(
            "The real {label} season: {n} players join or rejoin their state squads{change}"
        )];
        let mine = joined.iter().filter(|(_, st)| Some(st) == self.club.user.as_ref());
        let mut mine: Vec<String> = mine.map(|(p, _)| self.players[p].name.clone()).collect();
        let mut rng = self.club.rng(&format!("newcomers|{}", self.club.year));
        let (extra, made) = self.new_men(data, &mut rng, |_, n| SHORT - n);
        if extra > 0 {
            out.push(format!("{extra} young players fill the squads that are short."));
        }
        mine.extend(made);
        out.extend(self.new_in(&mine));
        out.extend(self.move_news(moved));
        out
    }

    /// `_made_up_season`: made-up players for every state (more where a squad is short); some players change state.
    fn made_up_season(&mut self, data: &Data) -> Vec<String> {
        let mut rng = self.club.rng(&format!("newcomers|{}", self.club.year));
        let (k, mine) = self.new_men(data, &mut rng, |rng, n| {
            let extra = *rng.choice(&[-1, 0, 0, 1]).expect("one of four");
            (NEWCOMERS + extra).max(SQUAD_MIN as i64 - n)
        });
        let mut out = vec![format!("{k} young players make their state debuts.")];
        out.extend(self.new_in(&mine));
        let club = &self.club;
        let can_move = |p: &&String| {
            let r = &self.players[*p];
            MOVE_AGES.contains(&club.age(r)) && !club.capped(r) && *p != ME
        };
        let all = club.franchises.iter().flat_map(|st| club.squads[st].keys());
        let mut cands: Vec<String> = all.filter(can_move).cloned().collect();
        rng.shuffle(&mut cands);
        let mut moved = Moved::new();
        for pid in cands {
            if moved.len() >= MOVES {
                break;
            }
            let club = &self.club;
            let a = club.team_of(&pid).cloned().unwrap_or_default();
            let room = |b: &&String| **b != a && club.squads[*b].len() < SQUAD_MAX;
            let to: Vec<String> = club.franchises.iter().filter(room).cloned().collect();
            if club.squads[&a].len() <= SQUAD_MIN || to.is_empty() {
                continue;
            }
            let b = rng.choice(&to).expect("a state").clone();
            self.move_to(&pid, &a, &b);
            moved.push((pid, a, b));
        }
        out.extend(self.move_news(moved));
        out
    }

    /// `_new_men`: `need` (from the men a squad has) made-up players for every state; how many, and the names of the
    /// user's.
    fn new_men(
        &mut self,
        data: &Data,
        rng: &mut PyRandom,
        need: impl Fn(&mut PyRandom, i64) -> i64,
    ) -> (usize, Vec<String>) {
        let club = &mut self.club;
        let mut names: IndexMap<String, Vec<String>> = IndexMap::new();
        for r in self.players.values() {
            for st in r.teams.values().collect::<IndexSet<_>>() {
                names.entry(st.clone()).or_default().push(r.name.clone());
            }
        }
        for st in &club.franchises {
            let here = club.squads[st].keys().map(|p| self.players[p].name.clone());
            names.entry(st.clone()).or_default().extend(here);
        }
        let mut taken = taken_names(data, FMT, self.players.values().map(|r| &r.name));
        let deb = debutants(data);
        let (mut mine, mut k) = (Vec::new(), 0);
        for st in club.franchises.clone() {
            let n = need(rng, club.squads[&st].len() as i64);
            let full = |v: &'_ Vec<String>| v.iter().filter(|x| x.contains(' ')).cloned().collect::<Vec<_>>();
            let mut pool = full(&names[&st]);
            if pool.is_empty() {
                pool = names.values().flat_map(full).collect();
            }
            let pool: Vec<&str> = pool.iter().map(String::as_str).collect();
            for _ in 0..n {
                let (src, y) = rng.choice(deb).expect("a debutant");
                let pid = format!("sx{}{k:04}", club.year);
                k += 1;
                let mut r = Rec::new(data, &pid, src, *y, false);
                r.name = new_name(rng, &pool, &taken);
                r.nation = "India".into();
                r.born = club.year - (y - r.born);
                (r.cap_year, r.joined, r.made_up) = (None, club.year, true);
                taken.insert(r.name.clone());
                if Some(&st) == club.user.as_ref() {
                    mine.push(r.name.clone());
                }
                self.players.insert(pid.clone(), r);
                club.squads[&st].insert(pid, 0);
            }
        }
        (k, mine)
    }

    /// `_trim`: squads over SQUAD_MAX drop their least valuable players older than PROSPECT.
    fn trim(&mut self, data: &Data) -> Option<String> {
        let base = self.club.base(data, self.cond_year(data));
        let mut held: HashSet<String> = self.ipl.iter().flat_map(|c| c.contracted().into_keys()).collect();
        held.insert(ME.into());
        held.extend(self.home.iter().flat_map(|h| h.away.iter().cloned()));
        let mut mine = Vec::new();
        for st in self.club.franchises.clone() {
            let club = &self.club;
            let extra = club.squads[&st].len().saturating_sub(SQUAD_MAX);
            if extra == 0 {
                continue;
            }
            let old = |p: &&String| {
                let r = &self.players[*p];
                club.age(r) > PROSPECT && !held.contains(*p) && !r.keep
            };
            let value = |p: &String| {
                let (bat, bowl) = value_parts(data, &club.seen_player(data, &self.players[p]), FMT, &base);
                (bat + bowl, p.clone())
            };
            let mut cands: Vec<(f64, String)> = club.squads[&st].keys().filter(old).map(value).collect();
            cands.sort_by(|a, b| a.0.total_cmp(&b.0));
            for (_, pid) in cands.into_iter().take(extra) {
                self.club.leave(&mut self.players, &pid, "dropped");
                if Some(&st) == self.club.user.as_ref() {
                    mine.push(self.players[&pid].name.clone());
                }
            }
        }
        let me = self.club.user.as_ref()?;
        (!mine.is_empty()).then(|| format!("Leaving the {me} squad: {}.", mine.join(", ")))
    }

    // ---------------------------------------------------------------- the IPL alongside
    /// `background_matches`
    pub fn background_matches(&self, data: &Data) -> i64 {
        let n = self.ipl.as_ref().map(|c| c.next_teams(data));
        n.map_or(0, |n| match_count(n, 2, None, "ipl", None, None).unwrap_or(0))
    }

    /// player -> his state this season
    pub(crate) fn states(&self) -> HashMap<String, String> {
        let club = &self.club;
        let of = |st: &String| {
            club.squads[st]
                .keys()
                .map(|p| (p.clone(), st.clone()))
                .collect::<Vec<_>>()
        };
        club.franchises.iter().flat_map(of).collect()
    }

    /// The first half of `play_ipl` (call between record and advance): the IPL's year, newcomers and auction, then the
    /// season to play; None if there is none. `ipl_played` takes its result.
    pub fn ipl_season(&mut self, data: &Data) -> Result<Option<IplSeason>, String> {
        let after_season =
            self.club.phase == "advance" && self.club.history.last().is_some_and(|h| h.get("ipl").is_none());
        if self.ipl.is_none() || !after_season {
            return Ok(None);
        }
        let news = self.ipl_auction(data, &[], None)?;
        let args = self.ipl.as_ref().map(|c| c.play_args(data, &self.players));
        Ok(args.map(|args| IplSeason { args, news }))
    }

    /// `ipl_auction`: the IPL's year passes and its auction is held (nothing before the first season). register: players
    /// who put their names in themselves; watch: whose lot to keep (`Club::watched`). Returns the news.
    pub(crate) fn ipl_auction(
        &mut self,
        data: &Data,
        register: &[String],
        watch: Option<&str>,
    ) -> Result<Vec<String>, String> {
        let Some(mut c) = self.ipl.take() else {
            return Ok(Vec::new());
        };
        let mut news = Vec::new();
        if c.phase == "advance" {
            let state_of = self.states();
            let before = c.contracted();
            let noticed = self.noticed(&state_of);
            let got = c.advance_ipl(data, &mut self.players, &noticed);
            let here: HashSet<String> = c.active().into_iter().collect();
            c.free
                .extend(register.iter().filter(|p| !here.contains(*p)).map(|p| (p.clone(), 0)));
            c.watch_auction(data, &mut self.players, watch)?;
            news = self.auction_news(&c, &got, &before, &state_of);
        }
        self.ipl = Some(c);
        Ok(news)
    }

    /// A player with his state.
    fn who(&self, pid: &str, state_of: &HashMap<String, String>) -> String {
        let name = &self.players[pid].name;
        state_of
            .get(pid)
            .map_or_else(|| name.clone(), |st| format!("{name} ({st})"))
    }

    fn auction_news(
        &self,
        c: &Club,
        got: &Year,
        before: &IndexMap<String, (String, i64)>,
        state_of: &HashMap<String, String>,
    ) -> Vec<String> {
        let me = self.club.user.as_ref();
        let who = |p: &String| self.who(p, state_of);
        let is_mine = |p: &String| me.is_some() && state_of.get(p) == me;
        let mut news = Vec::new();
        if !got.joined.is_empty() {
            let (n, new) = (c.franchises.len(), got.joined.join(" and "));
            news.push(format!("The IPL grows to {n} teams: {new} join."));
        }
        if !got.noticed.is_empty() {
            let (mine, others): (Vec<&String>, Vec<&String>) = got.noticed.iter().partition(|p| is_mine(p));
            let named: Vec<String> = mine.into_iter().chain(others).take(4).map(who).collect();
            news.push(format!(
                "Noticed at the Trophy: {} uncapped players enter the IPL {} auction, including {}.",
                got.noticed.len(),
                c.season_label,
                named.join(", ")
            ));
        }
        let mut buys: Vec<(String, String, i64)> = Vec::new();
        for (p, (t, v)) in c.contracted() {
            let new = before.get(&p).is_none_or(|b| b.0 != t);
            if state_of.contains_key(&p) && !c.capped(&self.players[&p]) && new {
                buys.push((p, t, v));
            }
        }
        buys.sort_by_key(|b| -b.2);
        let (mine, rest): (Vec<_>, Vec<_>) = buys.into_iter().partition(|b| is_mine(&b.0));
        let kind = if got.mega { "mega auction" } else { "auction" };
        for (p, t, v) in mine.iter().take(6) {
            news.push(format!("{} bought by {t} for {} at the IPL {kind}.", who(p), money(*v)));
        }
        if !rest.is_empty() {
            let big = if mine.is_empty() { "Biggest" } else { "Other big" };
            let each = |(p, t, v): &(String, String, i64)| format!("{} to {t}, {}", who(p), money(*v));
            let each: Vec<String> = rest.iter().take(3).map(each).collect();
            news.push(format!("{big} uncapped buys at the IPL {kind}: {}.", each.join("; ")));
        }
        news
    }

    /// The second half of `play_ipl`: the IPL season's result into both careers.
    pub fn ipl_played(&mut self, data: &Data, x: IplSeason, res: &Value, run: Option<&str>) {
        self.record_ipl(data, x.news, res, run);
    }

    pub(crate) fn record_ipl(&mut self, data: &Data, mut news: Vec<String>, res: &Value, run: Option<&str>) {
        let Some(mut c) = self.ipl.take() else { return };
        let state_of = self.states();
        c.local = state_of.keys().cloned().collect();
        let hc = c.record(data, &mut self.players, res, run);
        let rows = || list(&res["batting"]).iter().chain(list(&res["bowling"]));
        let ids: HashMap<String, String> = rows().map(|r| (s(&r["name"]), s(&r["id"]))).collect();
        let (win, ru) = (s(&res["winner"]), s(&res["runner_up"]));
        let mut line = format!("IPL {}: {win} beat {ru} in the final.", c.season_label);
        let (o, w) = (&hc["orange"], &hc["purple"]);
        if truthy(Some(o)) && truthy(Some(w)) {
            let who = |r: &Value| self.who(&ids[&s(&r["name"])], &state_of);
            line += &format!(
                " Most runs: {} {}; most wickets: {} {}.",
                who(o),
                o["runs"],
                who(w),
                w["wkts"]
            );
        }
        news.push(line);
        if let Some(me) = &self.club.user {
            let mut figs: IndexMap<String, (String, i64, i64)> = IndexMap::new();
            for (side, k) in [("batting", "runs"), ("bowling", "wickets")] {
                for r in list(&res[side])
                    .iter()
                    .filter(|r| state_of.get(&s(&r["id"])) == Some(me))
                {
                    let f = figs.entry(s(&r["id"])).or_insert_with(|| (s(&r["team"]), 0, 0));
                    *(if side == "batting" { &mut f.1 } else { &mut f.2 }) += int(&r[k]);
                }
            }
            let mut top: Vec<_> = figs.into_iter().collect();
            top.sort_by_key(|(_, f)| -(f.1 + 20 * f.2));
            let some = |n: i64, what: &str| (n != 0).then(|| format!("{n} {what}{}", if n == 1 { "" } else { "s" }));
            let fig = |(p, (t, r, k)): &(String, (String, i64, i64))| {
                let bits: Vec<String> = [some(*r, "run"), some(*k, "wicket")].into_iter().flatten().collect();
                let did = if bits.is_empty() {
                    "played".into()
                } else {
                    bits.join(", ")
                };
                format!("{} ({t}) {did}", self.players[p].name)
            };
            let top: Vec<String> = top.iter().take(6).map(fig).collect();
            if !top.is_empty() {
                news.push(format!("{me} players in the IPL: {}.", top.join("; ")));
            }
        }
        if let Some(h) = self.club.history.last_mut() {
            h["ipl"] = json!({"season": c.season_label, "champion": res["winner"], "runner_up": res["runner_up"],
                              "orange": o, "purple": w, "mvp": hc["mvp"], "run": run, "news": news});
        }
        self.ipl = Some(c);
    }

    /// `_noticed`: the last season's players in order of merit for the IPL scouts.
    pub(crate) fn noticed(&self, state_of: &HashMap<String, String>) -> Vec<String> {
        let last = self.club.history.last().unwrap_or(&Value::Null);
        // the Plate as it was
        let was_plate =
            |t: &String| last["promoted"] == t.as_str() || (self.plate.contains(t) && last["relegated"] != t.as_str());
        let points = |x: &Value| x[1].as_f64().unwrap_or(0.0);
        let mut pts: IndexMap<String, f64> = self.scout.iter().map(|x| (s(&x[0]), points(x))).collect();
        for (p, v) in &mut pts {
            *v *= if state_of.get(p).is_some_and(was_plate) {
                PLATE_NOTICE
            } else {
                1.0
            };
        }
        let mut out: Vec<(String, f64)> = pts.into_iter().collect();
        sort_desc(&mut out, |x| x.1);
        out.into_iter().map(|x| x.0).collect()
    }

    /// `ipl_label`: the IPL season that follows the current state season.
    pub fn ipl_label(&self, data: &Data) -> Option<String> {
        let c = self.ipl.as_ref()?;
        if c.phase == "season" {
            return Some(c.season_label.clone());
        }
        let ss = seasons(data, &c.league);
        Some(
            ss.get(c.real_i + 1)
                .map_or_else(|| (c.year + 1).to_string(), |x| s(&x["season"])),
        )
    }

    // ---------------------------------------------------------------- views
    fn squad_rows(&self, data: &Data, t: &str, held: &IndexMap<String, (String, i64)>) -> Vec<Value> {
        let mut rows = self.club.squad_rows(data, &self.players, t);
        for r in &mut rows {
            r.as_object_mut().and_then(|o| o.shift_remove("price"));
            r["nation"] = "".into();
            if let Some(c) = &self.ipl {
                let id = s(&r["id"]);
                let (h, x) = (held.get(&id), c.stats.get(&id));
                r["ipl"] = json!(h.map(|h| &h.0));
                r["ipl_price"] = json!(h.map(|h| h.1));
                r["ipl_m"] = x.map_or(0, |x| x.matches).into();
                r["ipl_runs"] = x.map_or(0, |x| x.runs).into();
                r["ipl_wkts"] = x.map_or(0, |x| x.wkts).into();
            }
        }
        rows.sort_by_key(|r| (-int(&r["seasons"]), int(&r["age"])));
        rows
    }

    pub fn state(&self, data: &Data) -> Value {
        let c = &self.club;
        let held = self.ipl.as_ref().map(Club::contracted).unwrap_or_default();
        let rows = |t: &String| (t.clone(), self.squad_rows(data, t, &held).into());
        let squads: Map<String, Value> = c.franchises.iter().map(rows).collect();
        json!({"kind": "state", "name": c.name, "league": c.league, "league_label": c.league_label, "user": c.user,
               "start": c.start_season, "season": c.season_label, "year": c.year, "phase": c.phase,
               "teams": c.franchises, "groups": self.groups, "plate": self.plate, "format": self.format,
               "history": c.history, "titles": titles(&c.history), "news": c.news, "squads": squads,
               "leaders": c.leaders(&self.players, 15), "real": preset(data, &c.season_label).is_some(),
               "pool_size": c.active().len(), "matches": self.match_total(),
               "knowledge": knowledge_name(c.realistic), "ipl": self.ipl_state(data, &held)})
    }

    fn ipl_state(&self, data: &Data, held: &IndexMap<String, (String, i64)>) -> Option<Value> {
        let c = self.ipl.as_ref()?;
        let here = |st: &String| self.club.squads[st].keys().filter(|p| held.contains_key(*p)).count();
        let by_state: IndexMap<&String, usize> = self.club.franchises.iter().map(|st| (st, here(st))).collect();
        Some(
            json!({"next": self.ipl_label(data), "matches": self.background_matches(data), "last": c.history.last(),
                    "titles": titles(&c.history), "contracted": held.len(), "by_state": by_state,
                    "leaders": c.leaders(&self.players, 10)}),
        )
    }

    // ---------------------------------------------------------------- storage
    pub fn to_json(&self) -> Value {
        let mut v = self.club.to_json(Some(&self.players));
        v["kind"] = "state".into();
        v["format"] = self.format.clone();
        v["groups"] = json!(self.groups);
        v["plate"] = json!(self.plate);
        if let Some(h) = &self.home {
            v["kind"] = "home".into();
            h.save(&mut v);
        }
        v["scout"] = json!(self.scout);
        v["ipl"] = json!(self.ipl.as_ref().map(|c| c.to_json(None)));
        v
    }

    pub fn from_json(v: &Value) -> Result<StateCareer, String> {
        let home = (v["kind"] == "home").then(|| Home::of(v));
        let ipl = match v.get("ipl").filter(|x| truthy(Some(x))) {
            Some(x) => Some(Club {
                linked: true,
                all_made_up: home.is_some(),
                ..Club::from_json(x)?
            }),
            None => None,
        };
        Ok(StateCareer {
            nations: None,
            club: Club::from_json(v)?,
            players: players_of(&v["players"]),
            format: v["format"].clone(),
            groups: serde_json::from_value(v["groups"].clone()).map_err(|e| e.to_string())?,
            plate: strings(v.get("plate")),
            scout: list(&v["scout"]).to_vec(),
            ipl,
            home,
        })
    }
}
