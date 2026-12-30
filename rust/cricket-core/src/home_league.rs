//! Port of engine/home_league.py: the world of a career as one player for a man who is not Indian: his country's own
//! T20 league where the state career has the states, with the IPL alongside, in which he is an overseas player. It is a
//! `StateCareer` with `home` set.

use crate::aging::debutants;
use crate::career::{Club, FMT, Players, Rec, season_leaders, sort_desc, taken_names};
use crate::data::{Data, Player};
use crate::state_career::{SQUAD_MIN, StateCareer, label_of};
use crate::tournament::{int, list, match_count, s, strings};
use crate::{first_class, ipl_link, leagues, pathway, py};
use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::HashSet;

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

/// The side of a country's one-day and first-class cricket for which the men of a T20 side play, where it is another
/// (`PLAYS_FOR`): (nation, T20 side, side).
const PLAYS_FOR: [(&str, &str, &str); 42] = [
    ("Australia", "Adelaide Strikers", "South Australia"),
    ("Australia", "Brisbane Heat", "Queensland"),
    ("Australia", "Hobart Hurricanes", "Tasmania"),
    ("Australia", "Melbourne Renegades", "Victoria"),
    ("Australia", "Melbourne Stars", "Victoria"),
    ("Australia", "Perth Scorchers", "Western Australia"),
    ("Australia", "Sydney Sixers", "New South Wales"),
    ("Australia", "Sydney Thunder", "New South Wales"),
    ("Bangladesh", "Chattogram Royals", "Chattogram Division"),
    ("Bangladesh", "Dhaka Capitals", "Dhaka Division"),
    ("Bangladesh", "Noakhali Express", "Khulna Division"),
    ("Bangladesh", "Rajshahi Warriors", "Rajshahi Division"),
    ("Bangladesh", "Rangpur Riders", "Rangpur Division"),
    ("Bangladesh", "Sylhet Titans", "Sylhet Division"),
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
    ("Sri Lanka", "Colombo Kaps", "Colombo"),
    ("Sri Lanka", "Dambulla Sixers", "Dambulla"),
    ("Sri Lanka", "Galle Gallants", "Galle"),
    ("Sri Lanka", "Jaffna Kings", "Jaffna"),
    ("Sri Lanka", "Kandy Royals", "Kandy"),
    ("West Indies", "Antigua and Barbuda Falcons", "Leeward Islands"),
    ("West Indies", "Barbados Tridents", "Barbados"),
    ("West Indies", "Barbados Royals", "Barbados"),
    ("West Indies", "Guyana Amazon Warriors", "Guyana"),
    ("West Indies", "Jamaica Kingsmen", "Jamaica"),
    ("West Indies", "Jamaica Tallawahs", "Jamaica"),
    ("West Indies", "St Kitts and Nevis Patriots", "Leeward Islands"),
    ("West Indies", "St Lucia Kings", "Windward Islands"),
    ("West Indies", "Trinbago Knight Riders", "Trinidad and Tobago"),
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
    let x = PLAYS_FOR.iter().find(|x| x.0 == nation && x.1 == side);
    x.map_or(side, |x| x.2)
}

/// His division of the County Championship and its sides, as in the data's last season.
pub(crate) fn division(data: &Data, side: &str, all_sides: Vec<String>) -> (String, Vec<String>) {
    let season = first_class::season(data, "cch", None).unwrap_or_default();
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

pub fn sides(data: &Data, league: &str) -> Vec<String> {
    let teams = list(&last_season(data, league)["teams"]);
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
}

impl Home {
    pub(crate) fn save(&self, v: &mut Value) {
        v["nation"] = self.nation.as_str().into();
        v["away"] = json!(self.away);
        v["want"] = json!(self.want);
        v["ref_year"] = self.ref_year.into();
    }

    pub(crate) fn of(v: &Value) -> Home {
        let want = v["want"].as_object().into_iter().flatten();
        Home {
            nation: s(&v["nation"]),
            away: strings(v.get("away")),
            want: want.map(|(t, n)| (t.clone(), int(n))).collect(),
            ref_year: int(&v["ref_year"]),
        }
    }
}

impl StateCareer {
    /// `HomeLeague(nation, ...)`
    pub fn home(data: &Data, nation: &str, seed: i64, name: Option<&str>) -> Result<StateCareer, String> {
        let league = league_of(nation).ok_or("Unknown country.")?;
        let x = last_season(data, league);
        let label = leagues::competition(league).map_or(league, |l| l.label);
        let teams = list(&x["teams"]);
        let year = 2025;
        let mut club = Club {
            league: league.into(),
            league_label: label.into(),
            franchises: sides(data, league),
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
        };
        let mut players = Players::new();
        for t in teams {
            let (ids, overseas) = (strings(t.get("players")), strings(t.get("overseas")));
            for pid in &ids {
                club.add_real(data, &mut players, pid, true); // overseas as the IPL sees him
                let r = &mut players[pid];
                // (the data has no Afghan among the overseas men)
                if overseas.contains(pid) || r.nation == "Afghanistan" {
                    home.away.push(pid.clone());
                } else if r.nation.is_empty() || r.nation.starts_with("league:") {
                    r.nation = nation.into(); // never capped: he is what his league takes him for
                }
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

    /// `_made_up_season`: every newcomer is made up; overseas men who retired are replaced.
    pub(crate) fn home_newcomers(&mut self, data: &Data) -> Vec<String> {
        let Some(mut h) = self.home.take() else {
            return Vec::new();
        };
        let club = &mut self.club;
        let mut rng = club.rng(&format!("newcomers|{}", club.year));
        let mut taken = taken_names(data, FMT, self.players.values().map(|r| &r.name));
        h.away.retain(|p| self.players[p].retired.is_none());
        let away: HashSet<String> = h.away.iter().cloned().collect();
        let all = debutants(data, &club.league);
        let deb = |os: bool| all.iter().filter(|d| d.2 == os).cloned().collect::<Vec<_>>();
        let (local, foreign) = (deb(false), deb(true));
        let rate = club.debut_rate(data, Some(false)) as f64 / club.franchises.len() as f64;
        let each = py::round_int(rate).max(1);
        let mut k = 0;
        for t in club.franchises.clone() {
            let q = &club.squads[&t];
            let short = h.want[&t] - q.keys().filter(|p| away.contains(*p)).count() as i64;
            let locals = each.max(SQUAD_MIN as i64 - q.len() as i64 - short.max(0));
            for (os, n, deb) in [(true, short, &foreign), (false, locals, &local)] {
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
        self.home = Some(h);
        vec![format!("{k} new players join the {}.", self.club.league_label)]
    }
}
