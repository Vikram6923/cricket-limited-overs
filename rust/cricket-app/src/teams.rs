//! A person's teams (server/core.py): saved ones, historical ones, and whether they can play a format.

use crate::{Answer, App, FMTS, Fail, Host, int, names, refuse, repr, text};
use cricket_core::data::Fmt;
use cricket_core::history::{MIN_PLAYERS, team_name};
use cricket_core::stand_in;
use indexmap::IndexMap;
use serde_json::{Value, json};
use std::collections::BTreeSet;

/// The format of a nation's preset side ("India Test 2025") and the nation (`PRESET`).
fn preset(name: &str) -> Option<(&str, Fmt)> {
    let (head, year) = name.rsplit_once(' ')?;
    let (nation, fmt) = head.rsplit_once(' ')?;
    let fmt = match fmt {
        "T20" => Fmt::T20,
        "ODI" => Fmt::Odi,
        "Test" => Fmt::Test,
        _ => return None,
    };
    (year.len() == 4 && year.bytes().all(|b| b.is_ascii_digit())).then_some((nation, fmt))
}

pub(crate) fn fmt_name(fmt: Fmt) -> &'static str {
    match fmt {
        Fmt::T20 => "T20",
        Fmt::Odi => "ODI",
        Fmt::Test => "Test",
    }
}

/// The longest name a team can be given.
const TEAM_NAME_MAX: usize = 60;
const TEAMS: &str = "teams.json";
/// The default teams that have been offered.
const SEEN: &str = "teams_seen.json";

fn set_of(v: &Value) -> BTreeSet<String> {
    let list = v.as_array().into_iter().flatten();
    list.filter_map(|x| x.as_str().map(String::from)).collect()
}

fn find<'t>(teams: &'t Value, name: &str) -> Option<&'t Value> {
    teams.as_array()?.iter().find(|t| t["name"] == name)
}

impl<H: Host> App<H> {
    /// `load_teams`: the saved teams, or the default ones until he has one of his own. Defaults added to the program
    /// later are offered once.
    pub(crate) fn load_teams(&mut self) -> Answer<Value> {
        let defaults = self.file("teams_default.json");
        let (kept, seen) = (self.kept_json(TEAMS)?, self.kept_json(SEEN)?);
        let Some(mut teams) = kept.filter(Value::is_array) else {
            return Ok(defaults);
        };
        let first = seen.is_none();
        let have: BTreeSet<String> = names(&teams).into_iter().map(String::from).collect();
        let mut seen = seen.map_or_else(|| have.clone(), |s| set_of(&s));
        let list = teams.as_array_mut().expect("a list of teams");
        let new: Vec<Value> = defaults
            .as_array()
            .into_iter()
            .flatten()
            .filter(|t| {
                t["name"]
                    .as_str()
                    .is_some_and(|n| !seen.contains(n) && !have.contains(n))
            })
            .cloned()
            .collect();
        let added = !new.is_empty();
        if added {
            // after the last nation's side, before franchises and own teams
            let last = list
                .iter()
                .rposition(|t| t["name"].as_str().is_some_and(|n| preset(n).is_some()));
            let at = last.map_or(list.len(), |i| i + 1);
            list.splice(at..at, new);
        }
        if added {
            self.host.put(TEAMS, teams.to_string());
        }
        let known = seen.len();
        seen.extend(names(&defaults).into_iter().map(String::from));
        if first || seen.len() > known {
            self.host.put(SEEN, json!(seen).to_string());
        }
        Ok(teams)
    }

    /// `save_teams`
    fn save_teams(&mut self, teams: &Value) {
        if self.host.keys(TEAMS).is_empty() && self.host.keys(SEEN).is_empty() {
            // the first of his own: the default teams have all been offered
            let all: BTreeSet<String> = names(&self.file("teams_default.json"))
                .into_iter()
                .map(String::from)
                .collect();
            self.host.put(SEEN, json!(all).to_string());
        }
        self.host.put(TEAMS, teams.to_string());
    }

    /// `with_estimates`: on each player with no record in a format, "est": the format his ratings there come from,
    /// and "est_with": the domestic record that also informed them.
    pub(crate) fn with_estimates(&self, mut teams: Value) -> Value {
        for p in teams
            .as_array_mut()
            .into_iter()
            .flatten()
            .filter_map(|t| t["players"].as_array_mut())
            .flatten()
        {
            let Some(id) = p["id"].as_str().map(String::from) else {
                continue;
            };
            let (mut est, mut with) = (json!({}), json!({}));
            for f in FMTS {
                if let Some(s) = stand_in::source(self.data, f, &id) {
                    est[f.name()] = s.name().into();
                    if let Some(w) = stand_in::record(self.data, f, &id).and_then(|r| r.estimated_with) {
                        with[f.name()] = w.into();
                    }
                }
            }
            for (k, v) in [("est", est), ("est_with", with)] {
                if v != json!({}) {
                    p[k] = v;
                }
            }
        }
        teams
    }

    /// POST /api/team
    pub(crate) fn team_save(&mut self, d: &Value) -> Answer<Value> {
        let name = text(d, "name").unwrap_or("");
        let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
        let ps = d["players"].as_array().cloned().unwrap_or_default();
        if name.is_empty() {
            return refuse("Give the team a name.");
        }
        if name.chars().count() > TEAM_NAME_MAX && d["replace"] != name.as_str() {
            return refuse(format!("Give the team a name of at most {TEAM_NAME_MAX} characters."));
        }
        if !(11..=15).contains(&ps.len()) {
            return refuse("A team needs 11 to 15 players.");
        }
        let ids: BTreeSet<&str> = ps.iter().filter_map(|p| p["id"].as_str()).collect();
        if ids.len() != ps.len() {
            return refuse("A player is in the team twice.");
        }
        let mut teams = self.load_teams()?;
        let list = teams.as_array_mut().expect("a list of teams");
        let cut = |v: &Value| -> String {
            let all = v.as_str().map_or_else(|| v.to_string(), String::from);
            all.chars().take(80).collect()
        };
        let players: Vec<Value> = ps
            .iter()
            .map(|p| json!({"id": cut(&p["id"]), "name": cut(&p["name"])}))
            .collect();
        let mut team = json!({"name": name, "players": players});
        if let Some(original) = text(d, "replace") {
            let Some(old) = list.iter().find(|t| t["name"] == original) else {
                let gone = "The original team no longer exists. Reload your teams.";
                return Err(Fail::Http(409, gone.into()));
            };
            // a franchise side keeps its home ground and overseas limit (its new players count as home players)
            for k in ["overseas", "max_overseas", "home_venue"] {
                if let Some(v) = old.get(k) {
                    team[k] = v.clone();
                }
            }
            if let Some(ids) = team.get_mut("overseas").and_then(Value::as_array_mut) {
                ids.retain(|i| ps.iter().any(|p| p["id"] == *i));
            }
            list.retain(|t| t["name"] != original);
        }
        if list.iter().any(|t| t["name"] == name) {
            return refuse(format!("There is already a team called {}.", repr(&name)));
        }
        list.push(team);
        self.save_teams(&teams);
        Ok(json!({"teams": teams}))
    }

    /// POST /api/team/delete
    pub(crate) fn team_delete(&mut self, d: &Value) -> Answer<Value> {
        let mut teams = self.load_teams()?;
        let list = teams.as_array_mut().expect("a list of teams");
        list.retain(|t| t["name"] != d["name"]);
        self.save_teams(&teams);
        Ok(json!({"teams": teams}))
    }

    fn home_grounds(&mut self, fmt: Fmt) -> &Value {
        if self.grounds.is_none() {
            self.grounds = Some(self.file("home_grounds.json"));
        }
        &self.grounds.as_ref().expect("read")[fmt.name()]
    }

    /// `home_ground`: a tournament side's own ground: a franchise's, else its nation's (most of its players', at
    /// least 6); None for mixed sides.
    pub(crate) fn home_ground(&mut self, entry: &Value, fmt: Fmt) -> Answer<Option<String>> {
        let nation = if entry.is_object() {
            entry["nation"].as_str().map(String::from)
        } else {
            let teams = self.load_teams()?;
            let Some(t) = entry.as_str().and_then(|n| find(&teams, n)) else {
                return Ok(None);
            };
            if let Some(v) = text(t, "home_venue") {
                return Ok(Some(v.into()));
            }
            let rows = &self.data.ratings(fmt).players;
            let mut count: IndexMap<&str, i64> = IndexMap::new();
            for p in t["players"].as_array().into_iter().flatten() {
                let team = p["id"].as_str().and_then(|id| rows.get(id)?.team.as_deref());
                if let Some(n) = team {
                    *count.entry(n).or_default() += 1;
                }
            }
            // the first of the most common, as Counter.most_common
            let top = count.iter().rev().max_by_key(|(_, n)| **n);
            top.filter(|(_, n)| **n >= 6).map(|(t, _)| t.to_string())
        };
        Ok(nation.and_then(|n| self.home_grounds(fmt)[&n].as_str().map(String::from)))
    }

    /// `team_spec`: a saved team by name, or a historical one ({"nation", "y1", "y2"}), as the engine takes it.
    pub(crate) fn team_spec(
        &mut self,
        entry: &Value,
        fmt: Fmt,
        size: Option<usize>,
        years_mode: &str,
    ) -> Answer<Value> {
        if entry.is_object() {
            let (y1, y2) = (int(entry.get("y1")).unwrap_or(0), int(entry.get("y2")).unwrap_or(0));
            let nation = entry["nation"].as_str().unwrap_or("").to_string();
            let data = self.data;
            return self
                .history(fmt)?
                .historical_team(data, &nation, y1, y2, size, None, years_mode)
                .map_err(|e| Fail::Http(400, e));
        }
        let teams = self.load_teams()?;
        let Some(t) = entry.as_str().and_then(|n| find(&teams, n)) else {
            return refuse(format!("No saved team called {}.", repr(entry.as_str().unwrap_or(""))));
        };
        let ids: Vec<&Value> = t["players"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|p| &p["id"])
            .collect();
        let key = if ids.len() > 11 { "squad" } else { "players" };
        let mut spec = json!({"name": t["name"], key: ids});
        for k in ["overseas", "max_overseas"] {
            if !t[k].is_null() {
                spec[k] = t[k].clone();
            }
        }
        Ok(spec)
    }

    /// `wrong_format`: why a saved team cannot play this format, or None.
    fn wrong_format(&self, team: &Value, fmt: Fmt, teams: &Value) -> Option<String> {
        let rows = &self.data.ratings(fmt).players;
        let name = team["name"].as_str().unwrap_or("");
        let players = team["players"].as_array()?;
        let other = preset(name).is_some_and(|(_, f)| f != fmt);
        let out: Vec<&str> = players
            .iter()
            .filter(|p| {
                let id = p["id"].as_str().unwrap_or("");
                !rows.contains_key(id) && (other || stand_in::source(self.data, fmt, id).is_none())
            })
            .map(|p| p["name"].as_str().unwrap_or(""))
            .collect();
        if out.is_empty() {
            return None;
        }
        let f = fmt_name(fmt);
        let a = if fmt == Fmt::Odi { "an" } else { "a" };
        let mut who = out[..out.len().min(3)].join(", ");
        if out.len() > 3 {
            who += &format!(" and {} more", out.len() - 3);
        }
        let (n, all) = (out.len(), players.len());
        if !other {
            return Some(format!(
                "{name} cannot play {a} {f} match: {n} of its {all} players have no record in any format ({who}). \
                 Rebuild it in Team builder."
            ));
        }
        let nation = preset(name).map_or(name, |p| p.0);
        let alt = names(teams).into_iter().find(|t| preset(t) == Some((nation, fmt)));
        let fix = alt.map_or_else(|| format!("Choose {a} {f} side"), |t| format!("Choose {t} instead"));
        Some(format!(
            "{name} cannot play {a} {f} match: {n} of its {all} players have no {f} record ({who}). {fix}, or build \
             one in Team builder."
        ))
    }

    /// `check_entries`: Err if these sides cannot play a run together.
    pub(crate) fn check_entries(&mut self, entries: &[Value], fmt: Fmt) -> Answer<()> {
        let (lo, hi) = self.years(fmt)?;
        let mut seen: Vec<String> = Vec::new();
        for e in entries {
            let key = if e.is_object() {
                let (Some(y1), Some(y2)) = (int(e.get("y1")), int(e.get("y2"))) else {
                    return refuse("Years must be numbers.");
                };
                if y1 > y2 {
                    return refuse(format!("Start year {y1} is after end year {y2}."));
                }
                let f = fmt_name(fmt);
                if y1 < lo || y2 > hi {
                    return refuse(format!("{f} data covers {lo}-{hi}."));
                }
                let nation = e["nation"].as_str().unwrap_or("None");
                if !self
                    .history(fmt)?
                    .nations(y1, y2, MIN_PLAYERS)
                    .iter()
                    .any(|n| n.0 == nation)
                {
                    return refuse(format!("{nation} has too few {f} players in {y1}-{y2}."));
                }
                team_name(nation, y1, y2)
            } else {
                let teams = self.load_teams()?;
                let name = e.as_str().unwrap_or("");
                let Some(t) = find(&teams, name) else {
                    return refuse(format!("No saved team called {}.", repr(name)));
                };
                if let Some(why) = self.wrong_format(t, fmt, &teams) {
                    return refuse(why);
                }
                name.to_string()
            };
            if seen.contains(&key) {
                return refuse(format!("{key} is picked twice."));
            }
            seen.push(key);
        }
        Ok(())
    }

    /// The first and last year of a format's internationals.
    pub(crate) fn years(&mut self, fmt: Fmt) -> Answer<(i64, i64)> {
        let h = self.history(fmt)?;
        Ok((h.first_year().unwrap_or(0), h.last_year().unwrap_or(0)))
    }
}
