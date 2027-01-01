//! Saved runs (server/saved.py): each a copy of the last run's results under its name.

use crate::{Answer, App, Fail, Host, refuse, repr, text};
use serde_json::{Value, json};

/// `_base_team`: a League Season side is named "<franchise> <season>": the franchise.
fn base_team(name: &str) -> &str {
    match name.rsplit_once(' ') {
        Some((head, last)) if !head.is_empty() && last.chars().any(|c| c.is_ascii_digit()) => head,
        _ => name,
    }
}

fn words(v: &Value, k: &str) -> String {
    let s = v[k].as_str().unwrap_or("");
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

impl<H: Host> App<H> {
    /// `_run_dir`: the last run, a saved one by its id, or a career's season ("career/<id>/<season>").
    pub(crate) fn run_dir(&self, run: Option<&str>) -> Answer<String> {
        let Some(run) = run.filter(|r| !r.is_empty()) else {
            return Ok("last/".into());
        };
        let season = run.strip_prefix("career/").and_then(|r| r.split_once('/'));
        let dir = match season {
            Some((id, s)) if !s.contains('/') => format!("careers/{id}/seasons/{s}/"),
            _ => format!("saved/{run}/"),
        };
        if (run.contains('/') && season.is_none()) || self.host.keys(&format!("{dir}summary.json")).is_empty() {
            return Err(Fail::Http(404, "Not found".into()));
        }
        Ok(dir)
    }

    /// `_run_meta`: what the saved-runs list needs, kept as the run's meta.json.
    fn run_meta(&mut self, id: &str) -> Answer<Value> {
        let key = format!("saved/{id}/meta.json");
        if let Some(m) = self.kept_json(&key)? {
            return Ok(m);
        }
        let s = self
            .kept_json(&format!("saved/{id}/summary.json"))?
            .unwrap_or(Value::Null);
        let dr = &s["draft"];
        let mut squads = json!({});
        for (t, ps) in dr["board"].as_object().into_iter().flatten() {
            let ids = ps.as_array().into_iter().flatten().map(|p| p["id"].clone());
            squads[t] = ids.collect();
        }
        let played = if crate::truthy(dr.get("board")) {
            Value::Null
        } else {
            s.clone()
        };
        for r in ["batting", "bowling"]
            .iter()
            .filter_map(|k| played[k].as_array())
            .flatten()
        {
            let team = base_team(r["team"].as_str().unwrap_or(""));
            if squads[team].is_null() {
                squads[team] = json!([]);
            }
            let ids = squads[team].as_array_mut().expect("just made");
            if !ids.contains(&r["id"]) {
                ids.push(r["id"].clone());
            }
        }
        let won = if s["winner"].is_null() {
            &s["result"]
        } else {
            &s["winner"]
        };
        let meta = json!({"id": id, "name": id, "saved": self.host.local_time(self.host.now()), "mode": s["mode"],
            "fmt": s["format"], "comp": s["competition"], "year": s["year"], "title": s["title"], "winner": won,
            "user": dr["user"], "squads": squads});
        self.host.put(&key, meta.to_string());
        Ok(meta)
    }

    /// `saved_runs`: newest first.
    pub(crate) fn saved_runs(&mut self) -> Answer<Value> {
        let keys = self.host.keys("saved/");
        let ids = keys
            .iter()
            .filter_map(|k| k.strip_prefix("saved/")?.strip_suffix("/summary.json"));
        let mut out = Vec::new();
        for id in ids {
            let mut m = self.run_meta(id)?;
            let squads = m
                .as_object_mut()
                .and_then(|m| m.shift_remove("squads"))
                .unwrap_or(Value::Null);
            let mut teams: Vec<&String> = squads.as_object().into_iter().flat_map(|s| s.keys()).collect();
            teams.sort();
            m["teams"] = json!(teams);
            out.push(m);
        }
        out.sort_by(|a, b| b["saved"].as_str().cmp(&a["saved"].as_str()));
        Ok(out.into())
    }

    /// POST /api/saved: keep the last run under a name.
    pub(crate) fn save_run(&mut self, p: &Value) -> Answer<Value> {
        if self.host.keys("last/summary.json").is_empty() {
            return refuse("No results to save.");
        }
        if let Some(id) = p.get("run_id") {
            let now = self.kept_json("last/summary.json")?.unwrap_or(Value::Null);
            if *id != now["run_id"] {
                let why = "A newer run has taken the place of these results (in another tab?), so they can no longer be \
                           saved. Open Results again to see it.";
                return Err(Fail::Http(409, why.into()));
            }
        }
        let name: String = words(p, "name")
            .chars()
            .filter(|c| c.is_alphanumeric() || " -_.,()'&+".contains(*c))
            .take(80)
            .collect();
        let name = name.trim_matches([' ', '.']);
        if name.is_empty() {
            return refuse("Give the run a name.");
        }
        let dir = format!("saved/{name}/");
        if !self.host.keys(&dir).is_empty() {
            return refuse(format!("There is already a saved run called {}.", repr(name)));
        }
        self.kept("last/summary.json")?; // at hand for the list below, before anything is copied
        self.host.copy("last/", &dir);
        self.run_meta(name)?;
        Ok(json!({"saved": self.saved_runs()?}))
    }

    /// Every side's squad in a saved run, and an auction's squads with what was paid; None: there is no such run.
    pub(crate) fn saved_squads(&mut self, id: &str) -> Answer<Option<(Value, Value)>> {
        if id.contains('/') || self.host.keys(&format!("saved/{id}/summary.json")).is_empty() {
            return Ok(None);
        }
        let meta = self.run_meta(id)?;
        let mut board = Value::Null;
        if meta["mode"] == "auction" {
            let s = self.kept_json(&format!("saved/{id}/summary.json"))?;
            board = s.map_or(Value::Null, |s| s["draft"]["board"].clone());
        }
        Ok(Some((meta["squads"].clone(), board)))
    }

    /// The saved run a request wants to change.
    fn saved_id(&self, d: &Value) -> Answer<String> {
        let Some(id) = text(d, "id").filter(|i| !i.starts_with("career/")) else {
            return refuse("Choose a saved run.");
        };
        self.run_dir(Some(id))?;
        Ok(id.into())
    }

    /// POST /api/saved/rename
    pub(crate) fn saved_rename(&mut self, d: &Value) -> Answer<Value> {
        let id = self.saved_id(d)?;
        let mut m = self.run_meta(&id)?;
        let name: String = words(d, "name").chars().take(80).collect();
        if !name.is_empty() {
            m["name"] = name.into();
        }
        self.host.put(&format!("saved/{id}/meta.json"), m.to_string());
        Ok(json!({"saved": self.saved_runs()?}))
    }

    /// POST /api/saved/delete
    pub(crate) fn saved_delete(&mut self, d: &Value) -> Answer<Value> {
        let id = self.saved_id(d)?;
        self.host.remove(&format!("saved/{id}/"));
        Ok(json!({"saved": self.saved_runs()?}))
    }
}
