//! Players the person made (engine/growth.py), and playing as one man of a side (server/runs.py `/api/mine...` and
//! `/api/side`). They are kept under "my_players.json": {id: {"rec": the created record, "look": his look or null}}.

use crate::runs::{label, season};
use crate::{Answer, App, Fail, Host, int, refuse, text, truthy};
use cricket_core::data::{Fmt, Mode, Player};
use cricket_core::growth::{self, Man, New};
use cricket_core::history::SQUAD_SIZE;
use cricket_core::{home_league, look, py};
use serde_json::{Map, Value, json};

const MINE: &str = "my_players.json";
const MINE_MAX: usize = 30;

/// `clean_name`
fn clean_name(v: &Value) -> Answer<String> {
    let name = v["name"].as_str().unwrap_or("");
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let ok = |c: char| c.is_alphabetic() || " .'-".contains(c);
    if !(2..=30).contains(&name.chars().count()) || !name.chars().all(ok) {
        return refuse("Give him a name of 2 to 30 letters.");
    }
    Ok(name)
}

/// `created_record`: the record of the player the form describes. more: what the form does not say (his seed, level ..).
pub(crate) fn created_record(p: &Value, more: New) -> Answer<Man> {
    let or = |k: &str, d: &str| text(p, k).unwrap_or(d).to_string();
    let mut points = indexmap::IndexMap::new();
    for (k, v) in p["points"].as_object().into_iter().flatten() {
        if truthy(Some(v)) {
            let Some(n) = int(Some(v)) else {
                return refuse("Points are whole numbers.");
            };
            points.insert(k.clone(), n);
        }
    }
    let nation = if more.nation.is_empty() {
        let asked = text(p, "nation").filter(|n| home_league::league_of(n).is_some());
        asked.unwrap_or("India").into()
    } else {
        more.nation
    };
    growth::create(New {
        name: clean_name(p)?,
        kind: or("type", ""),
        hand: or("hand", "right"),
        arm: or("arm", "right"),
        strength: text(p, "strength").map(String::from),
        points,
        bowl_kind: text(p, "bowl_kind").map(String::from),
        face: int(p.get("face")).unwrap_or(0).clamp(0, 1_000_000_000),
        nation,
        ..more
    })
    .or_else(refuse)
}

/// What `created_record` fills in, but for the nation.
pub(crate) fn new() -> New {
    New {
        nation: String::new(),
        ..New::default()
    }
}

/// `look_of`: the look sent with the form, or null.
pub(crate) fn look_of(p: &Value) -> Answer<Value> {
    if !truthy(p.get("look")) {
        return Ok(Value::Null);
    }
    let own = look::clean(&p["look"]).or_else(refuse)?;
    Ok(if own.is_empty() { Value::Null } else { own.into() })
}

/// The engine's player of a player he made ({"rec", "look"}).
pub(crate) fn engine_player(data: &cricket_core::data::Data, x: &Value, fmt: Fmt, id: &str) -> Result<Player, String> {
    let rec = Man::from_value(&x["rec"])?;
    let own = Some(&x["look"]).filter(|l| !l.is_null());
    Ok(growth::engine_player(data, &rec, fmt, None, None, id, own))
}

impl<H: Host> App<H> {
    /// `my_players`
    pub(crate) fn my_players(&self) -> Answer<Map<String, Value>> {
        let v = self.kept_json(MINE)?;
        Ok(v.and_then(|v| v.as_object().cloned()).unwrap_or_default())
    }

    fn save_mine(&mut self, all: Map<String, Value>) {
        self.host.put(MINE, Value::Object(all).to_string());
    }

    /// `player_names()[id]`: his name in the first format that rates him, or his id.
    pub(crate) fn player_name(&self, id: &str) -> String {
        let row = [Fmt::T20, Fmt::Odi, Fmt::Test]
            .into_iter()
            .find_map(|f| self.data.ratings(f).players.get(id));
        row.map_or(id, |r| &r.name).into()
    }

    /// GET /api/mine/options: what a player can be made of.
    pub(crate) fn mine_options(&self) -> Answer<Value> {
        let mut types = Vec::new();
        for t in &growth::TYPES {
            let kinds: Vec<&str> = match t.id {
                "bat_ar" | "bowl_ar" => growth::SPIN.into_iter().chain(growth::PACE_KINDS).collect(),
                "fast" => growth::PACE_KINDS.to_vec(),
                _ => Vec::new(),
            };
            let made = New {
                name: "A B".into(),
                kind: t.id.into(),
                ..New::default()
            };
            let skills = growth::create(made).or_else(refuse)?.skills;
            let start: Map<String, Value> = growth::SKILLS
                .iter()
                .zip(skills)
                .map(|(k, v)| (k.to_string(), py::round_int(v).into()))
                .collect();
            let sides = ["bat", "bowl"].into_iter().zip(t.main);
            let main: Map<String, Value> = sides.filter_map(|(k, w)| Some((k.into(), w?.into()))).collect();
            let shape: Map<String, Value> = t.shape.iter().map(|(k, v)| (k.to_string(), (*v).into())).collect();
            types.push(
                json!({"id": t.id, "label": t.label, "bowls": t.bowls != 0.0, "bats": t.main[0].is_some(),
                              "shape": shape, "main": main, "kinds": kinds, "start": start}),
            );
        }
        let strengths = growth::STRENGTHS.map(|(k, a, b)| json!({"id": k, "label": a, "skill": b}));
        let skills = growth::SKILLS.iter().zip(growth::LABELS);
        let skills: Vec<Value> = skills.map(|(k, l)| json!({"id": k, "label": l})).collect();
        Ok(
            json!({"types": types, "strengths": strengths, "skills": skills, "points": growth::POINTS,
                 "most": growth::MOST, "levels": [[27, "a local side"], [50, "a state side"], [70, "an IPL side"],
                                                  [88, "the best in the world"]]}),
        )
    }

    /// GET /api/mine
    pub(crate) fn mine(&self) -> Answer<Value> {
        let mut out = Vec::new();
        for (k, x) in &self.my_players()? {
            let rec = Man::from_value(&x["rec"]).map_err(|e| Fail::Http(500, e))?;
            out.push(json!({"id": k, "name": rec.name, "type": rec.kind.label,
                            "level": py::round_int(growth::overall(&rec)), "rec": x["rec"], "look": x["look"]}));
        }
        Ok(json!({"players": out}))
    }

    /// POST /api/mine: make a player, or change one ({id}). level: how good he is overall.
    pub(crate) fn mine_save(&mut self, p: &Value) -> Answer<Value> {
        let level = match p.get("level").filter(|v| truthy(Some(v))) {
            None => Some(60.0),
            Some(Value::String(s)) => s.trim().parse().ok(),
            Some(v) => v.as_f64(),
        };
        let Some(level) = level.map(|x: f64| growth::clamp(x, 20.0, 90.0)) else {
            return refuse("His level is a number.");
        };
        let more = New {
            start: Some(level),
            ceiling: Some(95.0),
            ..new()
        };
        let mut rec = created_record(p, more)?.to_value();
        let look = look_of(p)?;
        let points = p.get("points").filter(|v| truthy(Some(v))).cloned();
        rec["form"] = json!({"level": level, "points": points.unwrap_or_else(|| json!({}))});
        let mut all = self.my_players()?;
        let asked = text(p, "id").filter(|i| all.contains_key(*i)).map(String::from);
        let id = match asked {
            Some(id) => id,
            None if all.len() >= MINE_MAX => {
                return refuse(format!("You can keep {MINE_MAX} players: delete one first."));
            }
            None => {
                let no = |k: &String| k.split('-').nth(1)?.parse::<i64>().ok();
                format!("mine-{}", all.keys().filter_map(no).max().unwrap_or(0) + 1)
            }
        };
        all.insert(id.clone(), json!({"rec": rec, "look": look}));
        self.save_mine(all);
        Ok(json!({"ok": true, "id": id}))
    }

    /// POST /api/mine/delete
    pub(crate) fn mine_delete(&mut self, p: &Value) -> Answer<Value> {
        let mut all = self.my_players()?;
        if all.shift_remove(text(p, "id").unwrap_or("")).is_none() {
            return Err(Fail::Http(404, "That player is not there any more.".into()));
        }
        self.save_mine(all);
        Ok(json!({"ok": true}))
    }

    /// POST /api/mine/look: the look the form's player would have, and what may be set.
    pub(crate) fn mine_look(&self, p: &Value) -> Answer<Value> {
        let mut form = p.clone();
        if !truthy(p.get("name")) {
            form["name"] = "New Player".into();
        }
        let x = json!({"rec": created_record(&form, new())?.to_value(), "look": look_of(p)?});
        let m = engine_player(self.data, &x, Fmt::T20, "new").or_else(refuse)?;
        Ok(
            json!({"id": m.id, "name": m.name, "team": text(p, "team").unwrap_or("India"),
                 "made": look::made(self.data, &m), "own": m.own_look, "look": look::look(self.data, &m),
                 "options": look::options(), "editable": true}),
        )
    }

    /// `side_players`: the players of the side `name` of the run p describes, batters first, as the format rates them.
    pub(crate) fn side_players(&mut self, p: &Value, name: &str) -> Answer<Vec<Value>> {
        let Some(fmt) = Fmt::parse(text(p, "fmt").unwrap_or("t20")) else {
            return refuse("Choose T20, ODI or Test.");
        };
        let mode = text(p, "mode").unwrap_or("");
        let ids: Vec<String> = if mode == "league" || mode == "domestic" {
            let (all, id) = if mode == "league" {
                (self.data.league_data(), text(p, "league").unwrap_or(""))
            } else {
                (self.data.cup_data(), text(p, "cup").unwrap_or("sma"))
            };
            let s = season(all, id, text(p, "season")).unwrap_or(Value::Null);
            let teams = s["teams"].as_array().into_iter().flatten();
            let players = teams.clone().find(|t| t["name"] == name).map(|t| t["players"].clone());
            ids_of(&players.unwrap_or(Value::Null))
        } else {
            let more = p["teams"].as_array().into_iter().flatten();
            let entry = [&p["team1"], &p["team2"]]
                .into_iter()
                .chain(more)
                .find(|e| truthy(Some(e)) && label(e) == name);
            let Some(entry) = entry.cloned() else {
                return Ok(Vec::new());
            };
            let size = match p.get("squad_size").filter(|v| truthy(Some(v))) {
                Some(v) if *v == "all" => None,
                Some(v) => match int(Some(v)) {
                    Some(n) => Some(n.max(0) as usize),
                    None => return refuse("squad_size must be a number."),
                },
                None => Some(SQUAD_SIZE),
            };
            let years = text(p, "years_mode").and_then(Mode::parse).unwrap_or_default().name();
            let t = self.team_spec(&entry, fmt, size, years)?;
            let squad = if truthy(t.get("squad")) {
                &t["squad"]
            } else {
                &t["players"]
            };
            ids_of(squad)
        };
        let rows: Value = serde_json::from_str(&self.players(fmt)?).unwrap_or(Value::Null);
        let role = |id: &str| {
            let mut rows = rows.as_array().into_iter().flatten();
            rows.find(|r| r["id"] == id)
                .map_or("", |r| r["role"].as_str().unwrap_or(""))
        };
        let order = ["Batter", "WK", "All-rounder", "Spin", "Pace"];
        let mut out: Vec<Value> = ids
            .iter()
            .map(|i| json!({"id": i, "name": self.player_name(i), "role": role(i)}))
            .collect();
        out.sort_by_key(|r| order.iter().position(|o| r["role"] == *o).unwrap_or(9));
        if out.is_empty() || mode == "domestic" {
            return Ok(out);
        }
        let mine = self.my_players()?;
        let mine = mine
            .iter()
            .map(|(k, x)| json!({"id": k, "name": x["rec"]["name"], "role": "your player"}));
        Ok(mine.chain(out).collect())
    }

    /// POST /api/side
    pub(crate) fn side(&mut self, p: &Value) -> Answer<Value> {
        let side = text(p, "side").unwrap_or("").to_string();
        Ok(json!({"players": self.side_players(p, &side)?}))
    }

    /// The one man a run's person plays as ("player" of what the page asks for): his id, his name, and himself if the
    /// person made him.
    pub(crate) fn one_man(&mut self, p: &Value, side: &str, test: bool) -> Answer<Option<(String, String, Value)>> {
        let Some(id) = text(p, "player").map(str::trim).filter(|i| !i.is_empty()) else {
            return Ok(None);
        };
        let mode = text(p, "mode").unwrap_or("");
        let modes: &[&str] = if test {
            &["series", "tournament"]
        } else {
            &["series", "tournament", "league", "domestic"]
        };
        if !modes.contains(&mode) {
            return refuse("You cannot play as one player in this mode.");
        }
        if id.starts_with("mine-") {
            let Some(x) = self.my_players()?.get(id).cloned() else {
                return refuse("That player of yours is not there any more.");
            };
            if mode == "domestic" {
                return refuse("Your own player can play in a match, a series, a tournament or a league season.");
            }
            return Ok(Some((id.into(), x["rec"]["name"].as_str().unwrap_or("").into(), x)));
        }
        if !self.side_players(p, side)?.iter().any(|x| x["id"] == id) {
            return refuse(format!("Choose a player of {side}."));
        }
        Ok(Some((id.into(), self.player_name(id), Value::Null)))
    }
}

/// The ids in a squad's list, of ids or of players.
fn ids_of(v: &Value) -> Vec<String> {
    let id = |x: &Value| x.as_str().or(x["id"].as_str()).map(String::from);
    v.as_array().into_iter().flatten().filter_map(id).collect()
}
