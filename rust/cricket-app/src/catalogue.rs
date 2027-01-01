//! What the pages offer (server/core.py, `api_meta`): competitions, venues, seasons, players.

use crate::{Answer, App, FMTS, Fail, Host, MODES, Query, len, names, refuse};
use cricket_core::boundaries;
use cricket_core::conditions::{SURFACES, venue_host};
use cricket_core::data::{Data, Fmt};
use cricket_core::first_class;
use cricket_core::leagues::{FIRST_CLASS, LEAGUES};
use cricket_core::state_career;
use cricket_core::test_career;
use cricket_core::tournament::match_count;
use indexmap::IndexMap;
use serde::Deserialize;
use serde_json::{Map, Value, json};

/// `KNOCKOUTS`
pub(crate) const KNOCKOUTS: [(&str, &str); 5] = [
    ("semis", "Semi-finals + final"),
    ("qf", "Quarter-finals, semi-finals + final"),
    ("ipl", "IPL playoffs (Q1, Eliminator, Q2, Final)"),
    ("final", "Final (top two)"),
    ("none", "No knockouts (league winner)"),
];

/// engine/draft.py DEFAULT_TEAMS: the names the pages suggest for teams.
const DRAFT_TEAMS: [&str; 16] = [
    "London",
    "Melbourne",
    "Mumbai",
    "Cape Town",
    "Bridgetown",
    "Kolkata",
    "Sydney",
    "Manchester",
    "Auckland",
    "Colombo",
    "Delhi",
    "Dhaka",
    "Kingston",
    "Johannesburg",
    "Abu Dhabi",
    "Perth",
];

/// `COMP_LABELS`, in the menu's order.
fn comp_labels() -> Vec<(&'static str, &'static str)> {
    let mut out = vec![
        ("t20i_full", "T20 internationals (full members)"),
        ("t20i", "T20 internationals (all teams)"),
    ];
    out.extend(LEAGUES.iter().chain(&FIRST_CLASS).map(|l| (l.code, l.long)));
    out.extend([
        ("odi_full", "ODIs (full members)"),
        ("odi", "ODIs (all teams)"),
        ("test_full", "Tests (full members)"),
        ("test", "Tests (all teams)"),
    ]);
    out
}

/// A side of a rating row, as the team builder shows it.
#[derive(Deserialize, Default)]
#[serde(default)]
struct SideRow {
    balls: Value,
    #[serde(rename = "ref")]
    refs: Value,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Span {
    first: Option<String>,
    last: Option<String>,
}

/// A rating row, as the team builder shows it.
#[derive(Deserialize, Default)]
#[serde(default)]
struct Row {
    name: String,
    full_name: Option<String>,
    team: Option<String>,
    bat_role: Option<String>,
    bowl_role: Option<String>,
    bowl_type: Option<String>,
    bowl_kind: Option<String>,
    bat_hand: Option<String>,
    bat: Option<SideRow>,
    bowl: Option<SideRow>,
    career: Option<IndexMap<String, Span>>,
}

#[derive(Deserialize)]
struct Rows {
    players: IndexMap<String, Row>,
}

/// `domestic.match_total`: how many matches a cup's season has.
pub(crate) fn cup_matches(s: &Value) -> Answer<i64> {
    let f = &s["format"];
    let groups: Vec<&Value> = f["groups"].as_object().into_iter().flat_map(|g| g.values()).collect();
    let n = groups.iter().map(|g| len(g)).sum();
    let p = &f["plate"];
    let plate = crate::truthy(Some(p)).then(|| {
        json!({"teams": len(&p["teams"]), "knockout": p.get("knockout").cloned().unwrap_or("final".into()),
               "advance": p.get("advance").cloned().unwrap_or(0.into())})
    });
    let ko = f["knockout"].as_str().unwrap_or("none");
    match_count(n, 1, Some(&json!(groups)), ko, Some(&f["advance"]), plate.as_ref()).map_err(|e| Fail::Http(400, e))
}

impl<H: Host> App<H> {
    /// `competitions`
    fn competitions(&self, fmt: Fmt) -> Value {
        let labels = comp_labels();
        let mut out: Vec<(usize, Value)> = Vec::new();
        for (comp, years) in &self.data.ratings(fmt).baselines {
            if comp.ends_with("_mixed") || comp.ends_with("_assoc") {
                continue;
            }
            let ys = || years.keys().filter_map(|y| y.parse::<i64>().ok());
            let at = labels.iter().position(|l| l.0 == comp);
            let label = at.map_or(comp.as_str(), |i| labels[i].1);
            let row = json!({"id": comp, "label": label, "first": ys().min(), "last": ys().max()});
            out.push((at.unwrap_or(99), row));
        }
        out.sort_by_key(|x| x.0);
        out.into_iter().map(|x| x.1).collect()
    }

    /// `venues`
    fn venues(&self, fmt: Fmt) -> Value {
        let mut rows: Vec<_> = self
            .data
            .venues(fmt)
            .into_iter()
            .flat_map(|v| v.venues.values())
            .filter(|v| v.matches >= 5)
            .collect();
        rows.sort_by_key(|v| -v.matches);
        rows.iter()
            .map(|v| {
                let country = venue_host(self.data, Some(&v.name));
                json!({"name": v.name, "country": country, "matches": v.matches, "runs": v.runs})
            })
            .collect()
    }

    /// `stadiums`: one quick pick for each host, else the format's busiest ground there.
    fn stadiums(&self, fmt: Fmt) -> Value {
        let mut picks = Map::new();
        picks.insert("England".into(), "Lord's".into());
        picks.insert("Australia".into(), "Melbourne Cricket Ground".into());
        for f in [fmt, Fmt::T20, Fmt::Odi, Fmt::Test] {
            for row in self.venues(f).as_array().into_iter().flatten() {
                if let Some(c) = row["country"].as_str() {
                    picks.entry(c).or_insert_with(|| row["name"].clone());
                }
            }
        }
        picks
            .entry("Afghanistan")
            .or_insert("Kabul International Cricket Stadium".into());
        picks.into()
    }

    /// GET /api/meta. "modes": the modes there are without a server (the server sends no such list: it has all).
    pub(crate) fn meta(&mut self, quick: bool) -> Answer<Value> {
        let (mut formats, mut years) = (json!({}), json!({}));
        for f in FMTS {
            formats[f.name()] = json!({"competitions": self.competitions(f), "venues": self.venues(f),
                                       "stadiums": self.stadiums(f)});
            let (lo, hi) = self.years(f)?;
            years[f.name()] = json!([lo, hi]);
        }
        let teams = self.load_teams()?;
        let teams = if quick { teams } else { self.with_estimates(teams) };
        let info: Vec<Value> = LEAGUES
            .iter()
            .map(|l| json!({"id": l.code, "label": l.label, "long": l.long, "badge": l.badge}))
            .collect();
        let surfaces: Map<String, Value> = SURFACES.iter().map(|s| (s.0.into(), s.4.into())).collect();
        let has_results = !self.host.keys("last/summary.json").is_empty();
        let saved = self.saved_runs()?;
        Ok(json!({
            "boundaries": boundaries::all(),
            "formats": formats,
            "surfaces": surfaces,
            "knockouts": KNOCKOUTS.map(|(k, v)| json!({"id": k, "label": v})),
            "draft_teams": DRAFT_TEAMS,
            "league_info": info,
            "leagues": league_list(self.data.league_data()),
            "domestic": cup_list(self.data)?,
            "first_class": first_class_list(self.data)?,
            "years": years,
            "teams": teams,
            "has_results": has_results, "saved": saved,
            "careers": self.careers_list()?,
            "test_career": test_careers(self.data),
            "job": self.job.as_ref().map(|j| j.to_value(self.host.now())),
            "public": false,
            "modes": MODES,
        }))
    }

    /// GET /api/players: everyone with 60 balls faced or bowled in the format, for the team builder. Kept as text.
    pub(crate) fn players(&mut self, fmt: Fmt) -> Answer<String> {
        if let Some(t) = self.players.get(&fmt) {
            return Ok(t.clone());
        }
        let rows: Rows = self
            .data
            .parse(&format!("ratings_{fmt}.json"))
            .map_err(|e| Fail::Http(500, e.to_string()))?;
        let mut out = Vec::new();
        for (id, r) in &rows.players {
            let none = SideRow::default();
            let (b, w) = (r.bat.as_ref().unwrap_or(&none), r.bowl.as_ref().unwrap_or(&none));
            let balls = |s: &SideRow| s.balls.as_f64().unwrap_or(0.0);
            if balls(b) < 60.0 && balls(w) < 60.0 {
                continue;
            }
            let has = |s: &Option<String>| s.clone().filter(|x| !x.is_empty());
            let year = |s: String| s.chars().take(4).collect::<String>();
            let career = || r.career.iter().flat_map(|c| c.values());
            let first = career().filter_map(|c| has(&c.first)).map(year).min();
            let last = career().filter_map(|c| has(&c.last)).map(year).max();
            let spec = r.bowl_role.as_deref().unwrap_or("").starts_with("spec") && balls(w) >= 300.0;
            let role = if self.data.is_keeper(fmt, id) {
                "WK"
            } else if spec && matches!(r.bat_role.as_deref(), Some("top" | "middle")) {
                "All-rounder"
            } else if spec && r.bowl_type.as_deref() == Some("spin") {
                "Spin"
            } else if spec {
                "Pace"
            } else {
                "Batter"
            };
            let count = |s: &SideRow| if s.balls.is_null() { json!(0) } else { s.balls.clone() };
            out.push(
                json!({"id": id, "name": r.name, "full": r.full_name.as_deref().unwrap_or(""),
                "team": r.team.as_deref().unwrap_or(""), "role": role,
                "kind": r.bowl_kind.as_deref().unwrap_or("").replace('_', " "),
                "hand": r.bat_hand.as_deref().unwrap_or(""),
                "bat_balls": count(b), "bat_avg": b.refs["avg"], "bat_sr": b.refs["sr"],
                "bowl_balls": count(w), "econ": w.refs["econ"], "bowl_avg": w.refs["avg"],
                "first": first.unwrap_or_default(), "last": last.unwrap_or_default()}),
            );
        }
        let t = crate::sorted(Value::Array(out)).to_string();
        self.players.insert(fmt, t.clone());
        Ok(t)
    }

    /// GET /api/nations: nations with enough players in a format and years (the Classic modes).
    pub(crate) fn nations(&mut self, q: &Query) -> Answer<Value> {
        let fmt = q.fmt()?;
        let (lo, hi) = self.years(fmt)?;
        let year = |k: &str, default: i64| q.get(k).map_or(Some(default), |y| y.trim().parse().ok());
        let (Some(y1), Some(y2)) = (year("y1", lo), year("y2", hi)) else {
            return refuse("Years must be numbers.");
        };
        let rows = self
            .history(fmt)?
            .nations(y1.max(lo), y2.min(hi), cricket_core::history::MIN_PLAYERS);
        let nations: Vec<Value> = rows.iter().map(|(n, m)| json!({"name": n, "matches": m})).collect();
        Ok(json!({"first": lo, "last": hi, "nations": nations}))
    }
}

fn seasons(c: &Value) -> impl Iterator<Item = &Value> {
    c["seasons"].as_array().into_iter().flatten()
}

fn teams(s: &Value) -> impl Iterator<Item = &Value> {
    s["teams"].as_array().into_iter().flatten()
}

fn league_list(all: &Value) -> Value {
    let leagues = all.as_object().into_iter().flatten();
    leagues
        .map(|(k, lg)| {
            let seasons: Vec<Value> = seasons(lg)
                .map(|s| {
                    let sides: Vec<Value> = teams(s)
                        .map(|t| {
                            json!({"name": t["name"], "franchise": t.get("franchise").unwrap_or(&t["name"]),
                                   "n": len(&t["players"]), "overseas": len(&t["overseas"])})
                        })
                        .collect();
                    json!({"season": s["season"], "year": s["year"], "max_overseas": s["max_overseas"], "teams": sides})
                })
                .collect();
            json!({"id": k, "label": lg["label"], "seasons": seasons})
        })
        .collect()
}

/// Domestic first-class seasons, with their divisions, real outcome and points.
fn first_class_list(data: &Data) -> Answer<Value> {
    let mut out = Vec::new();
    for (k, c) in data.first_class_data().as_object().into_iter().flatten() {
        let mut list = Vec::new();
        for s in seasons(c) {
            let mut one = s.clone();
            one["comp"] = k.as_str().into();
            let err = |e| Fail::Http(500, e);
            let rules = first_class::rules(k, s["year"].as_i64().unwrap_or(0)).map_err(err)?;
            let sides: Vec<Value> = teams(s)
                .map(|t| json!({"name": t["name"], "n": len(&t["players"])}))
                .collect();
            let or0 = |k: &str| s.get(k).cloned().unwrap_or(0.into());
            list.push(
                json!({"season": s["season"], "year": s["year"], "divisions": s["divisions"],
                "games": s["games"], "matches": first_class::match_total(&one).map_err(err)?, "up": or0("up"),
                "down": or0("down"), "real": s["real"], "final": crate::truthy(rules.get("final")), "teams": sides}),
            );
        }
        out.push(json!({"id": k, "label": c["label"], "long": c["long"], "seasons": list}));
    }
    Ok(Value::Array(out))
}

/// The years a Test career can start in, and the nations there were.
fn test_careers(data: &Data) -> Value {
    let years = test_career::start_years(data);
    let nations: Map<String, Value> = years
        .iter()
        .map(|y| (y.to_string(), test_career::nations_in(data, *y).into()))
        .collect();
    json!({"years": years, "nations": nations})
}

fn cup_list(data: &Data) -> Answer<Value> {
    let all = data.cup_data();
    let mut out = Vec::new();
    for (k, c) in all.as_object().into_iter().flatten() {
        let mut list = Vec::new();
        for s in seasons(c) {
            let f = &s["format"];
            let groups: Vec<usize> = f["groups"]
                .as_object()
                .into_iter()
                .flat_map(|g| g.values())
                .map(len)
                .collect();
            let plate = names_in(&f["plate"]["teams"]);
            let sides: Vec<Value> = names(&s["teams"])
                .iter()
                .zip(teams(s))
                .map(|(n, t)| json!({"name": n, "n": len(&t["players"]), "plate": plate.contains(n)}))
                .collect();
            list.push(json!({"season": s["season"], "year": s["year"], "squads": s["squads"],
                "knockout": f["knockout"], "groups": groups, "plate": plate.len(), "matches": cup_matches(s)?,
                "real": s["real"], "note": s["note"], "teams": sides}));
        }
        let careers = if k == state_career::COMP {
            state_career::start_seasons(data)
        } else {
            Vec::new()
        };
        let short = c.get("short").cloned().unwrap_or(k.to_uppercase().into());
        out.push(json!({"id": k, "label": c["label"], "short": short, "seasons": list, "career_seasons": careers}));
    }
    Ok(Value::Array(out))
}

fn names_in(v: &Value) -> Vec<&str> {
    v.as_array().into_iter().flatten().filter_map(Value::as_str).collect()
}
