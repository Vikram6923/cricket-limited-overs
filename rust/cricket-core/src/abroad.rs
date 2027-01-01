//! Port of engine/abroad.py: playing abroad in a career as one player: the franchise leagues of other countries.

use crate::belief::PerMetric;
use crate::data::{BaselineRates, Data, Fmt, Mode, Player};
use crate::home_league::last_season;
use crate::leagues;
use crate::player_career::{PlayerCareer, Who};
use crate::py;
use crate::state_career::ME;
use crate::tournament::{int, list, s, strings};
use serde_json::{Map, Value, json};
use std::sync::Arc;

const FMT: Fmt = Fmt::T20;
/// he may go from this age, and after this many matches for his state and in the IPL
const AGE: i64 = 30;
const MATCHES: i64 = 25;
const ENTRY: f64 = 0.3;
/// The parts of the year with leagues abroad.
pub(crate) const WINDOWS: [(&str, &[&str]); 3] = [
    ("away_summer", &["mlc", "lpl"]),
    ("away_autumn", &["cpl"]),
    ("away_winter", &["sat", "ilt", "bbl", "bpl"]),
];

pub(crate) fn is_window(k: &str) -> bool {
    WINDOWS.iter().any(|w| w.0 == k)
}

/// lakh a season
fn pay(league: &str) -> i64 {
    match league {
        "mlc" | "bbl" => 120,
        "lpl" => 40,
        "cpl" => 80,
        "sat" => 130,
        "ilt" => 150,
        _ => 50,
    }
}

/// When the home league is played: a man cannot be in two places (`BUSY`).
fn busy(league: &str) -> &'static str {
    match league {
        "bbl" | "sat" | "bpl" | "ssm" => "away_winter",
        "ntb" | "lpl" => "away_summer",
        "cpl" => "away_autumn",
        _ => "",
    }
}

fn label(league: &str) -> &'static str {
    leagues::competition(league).map_or("", |l| l.label)
}

fn sides<'d>(data: &'d Data, league: &str) -> &'d [Value] {
    list(&last_season(data, league)["teams"])
}

/// `_name`: a side's name: the franchise's ("St Lucia Kings"), without the season of the data. d: what he has signed for;
/// in a career saved before the names were plain it has the season in it ("St Lucia Kings 2026"), and then all of its
/// league are called so until it is over.
fn name(data: &Data, t: &Value, d: Option<&Value>) -> String {
    let old = d.is_some_and(|d| {
        let is = |x: &Value| d["team"] == x["name"] && x["name"] != x["franchise"];
        sides(data, &s(&d["league"])).iter().any(is)
    });
    let plain = s(&t["franchise"]);
    if old || plain.is_empty() { s(&t["name"]) } else { plain }
}

fn rated(data: &Data, id: &str) -> Player {
    data.player(FMT, id, None, None, None, Mode::Blend)
}

impl PlayerCareer {
    fn known(&self) -> bool {
        self.played(&["state", "ipl"]) >= MATCHES
    }

    /// `windows`: the parts of the year in which he may be in a league abroad. Only India keeps its players at home.
    pub(crate) fn windows(&self) -> Vec<&'static str> {
        let all = WINDOWS.iter().map(|w| w.0);
        if self.foreign() {
            let home = busy(&self.world.club.league);
            return if self.known() {
                all.filter(|w| *w != home).collect()
            } else {
                Vec::new()
            };
        }
        if self.abroad() { all.collect() } else { Vec::new() }
    }

    /// `offers`: the leagues of this part of the year that would sign him, the best paid first.
    fn offers(&self, data: &Data, window: &str) -> Vec<Value> {
        let me = self.my_row(data);
        let mut got = Vec::new();
        for lg in WINDOWS.iter().filter(|w| w.0 == window).flat_map(|w| w.1) {
            let mut vals = Vec::new();
            // each side's weakest overseas man of his kind: (value, side, his id)
            let mut last: Vec<(f64, String, String)> = Vec::new();
            for t in sides(data, lg) {
                let men = strings(t.get("overseas"));
                let men = men.iter().map(|p| Who::Man(Box::new(rated(data, p)))).collect();
                let mut rows = self.rows(data, men, FMT);
                rows.retain(|r| r.group == me.group);
                vals.extend(rows.iter().map(|r| r.value));
                last.extend(rows.pop().map(|r| (r.value, name(data, t, None), r.id)));
            }
            vals.sort_by(f64::total_cmp);
            let bar = vals.get((vals.len() as f64 * ENTRY) as usize);
            if bar.is_none_or(|v| me.value <= *v) {
                continue;
            }
            let worst = py::min_by_key(last, |x| (x.0, x.1.clone()));
            if let Some((_, team, out)) = worst.filter(|x| me.value > x.0) {
                got.push(json!({"league": lg, "team": team, "out": out, "pay": pay(lg)}));
            }
        }
        got.sort_by_key(|o| -int(&o["pay"]));
        got
    }

    pub(crate) fn may_go(&self, data: &Data) -> bool {
        let offered = || WINDOWS.iter().any(|w| !self.offers(data, w.0).is_empty());
        !self.foreign() && !self.abroad() && self.age() >= AGE && self.known() && offered()
    }

    /// `go`: he leaves Indian cricket.
    pub(crate) fn go(&mut self, data: &Data) -> Result<(), String> {
        if !self.may_go(data) {
            return Err("No league abroad would sign you now.".into());
        }
        self.world.club.squads[&self.state].shift_remove(ME);
        self.leave_ipl();
        self.life.leads.clear();
        (self.life.lead_team, self.life.rival) = (None, None);
        (self.trust, self.owe) = (55.0, 0);
        self.mark("abroad", "Leaves Indian cricket to play in the leagues abroad.".into());
        Ok(())
    }

    /// `sign`: a part of the year with leagues in it: does one of them sign him?
    pub(crate) fn sign(&mut self, data: &Data, window: &str) -> bool {
        if !self.windows().contains(&window) || self.busy(window) {
            return false;
        }
        let Some(deal) = self.offers(data, window).into_iter().next() else {
            return false;
        };
        self.life.stuck = -1; // the new year adds one: he had a place
        self.owe = 1;
        self.paid(int(&deal["pay"]) as f64);
        let (team, code) = (s(&deal["team"]), s(&deal["league"]));
        let lg = label(&code);
        self.picked.insert(window.into(), deal);
        self.say(format!("Signs for {team} in the {lg}."), false);
        self.mark(&format!("abroad_{code}"), format!("A first season in the {lg}."));
        true
    }

    /// `deal`: what he has signed for in this part of the year.
    pub(crate) fn deal(&self) -> Option<&Value> {
        self.picked.get(self.key()).filter(|_| is_window(self.key()))
    }

    /// `event`: (total, label)
    pub(crate) fn abroad_event(&self, data: &Data, d: &Value) -> (i64, String) {
        let code = s(&d["league"]);
        let n = sides(data, &code).len() as i64;
        let year = self.year() + i64::from(self.key() == "away_winter");
        (n * (n - 1) + 4, format!("{} {year}", label(&code)))
    }

    /// The side he signed for, in its league.
    pub(crate) fn abroad_side<'d>(&self, data: &'d Data, d: &Value) -> Option<&'d Value> {
        let all = sides(data, &s(&d["league"])).iter();
        all.into_iter().find(|t| d["team"] == name(data, t, Some(d)))
    }

    /// `squad`: the others of his side.
    pub(crate) fn abroad_squad(&self, data: &Data, d: &Value) -> Vec<Player> {
        let t = self.abroad_side(data, d);
        let ids = t.map_or(Vec::new(), |t| strings(t.get("players")));
        ids.iter()
            .filter(|p| d["out"] != p.as_str())
            .map(|p| rated(data, p))
            .collect()
    }

    pub(crate) fn abroad_base(&self, data: &Data, d: &Value) -> Arc<Vec<BaselineRates>> {
        self.baseline(data, FMT, &s(&d["league"]))
    }

    /// `args`: everybody twice, then the play-offs, as in the app's league seasons.
    pub(crate) fn abroad_args(&self, data: &Data, d: &Value, put: &mut dyn FnMut(Player) -> Value) -> Value {
        let league = s(&d["league"]);
        let (mut specs, mut homes) = (Vec::new(), Map::new());
        for t in sides(data, &league) {
            let name = name(data, t, Some(d));
            let mine = d["team"] == name;
            let stays = |p: &String| !mine || d["out"] != p.as_str();
            let ids = strings(t.get("players"));
            let mut squad: Vec<Value> = ids.iter().filter(|p| stays(p)).map(|p| put(rated(data, p))).collect();
            let mut overseas: Vec<String> = strings(t.get("overseas")).into_iter().filter(stays).collect();
            if mine {
                squad.push(put(self.him(data)));
                overseas.push(ME.into());
            }
            specs.push(json!({"name": name, "squad": squad, "overseas": overseas,
                              "max_overseas": t["max_overseas"]}));
            if let Some(v) = t["home_venue"].as_str().filter(|v| !v.is_empty()) {
                homes.insert(name, v.into());
            }
        }
        json!({"teams": specs, "fmt": FMT.name(), "comp": league, "year": self.world.cond_year(data), "rounds": 2,
               "knockout": "ipl", "home_venues": homes})
    }
}

/// How far what is thought of a man is from what he is, by metric.
pub(crate) fn ratio(thought: &PerMetric, real: &PerMetric) -> [Option<f64>; 5] {
    std::array::from_fn(|m| Some(if real[m] != 0.0 { thought[m] / real[m] } else { 1.0 }))
}
