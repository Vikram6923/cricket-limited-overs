//! Careers (server/careers.py, server/core.py): a league's, a state's, the Test nations'. Each is kept as
//! "careers/<id>/career.json", with its line in the list as meta.json and its seasons' results under "seasons/".

use crate::{Answer, App, Fail, Host, int, refuse, text, truthy};
use cricket_core::career::Start;
use cricket_core::careers::AnyCareer;
use cricket_core::test_career::TestStart;
use serde_json::{Value, json};

const SEASON_ON: &str = "A season of this career is being played. Let it finish, or stop it, first.";

/// `_safe`: a name as part of a key.
pub(crate) fn safe(name: &str) -> String {
    let one = |c: char| {
        if c.is_alphanumeric() || "-_".contains(c) {
            c
        } else {
            '-'
        }
    };
    let s: String = name.chars().map(one).take(60).collect();
    if s.is_empty() { "x".into() } else { s }
}

/// A career's folder.
pub(crate) fn folder(id: &str) -> String {
    format!("careers/{}/", safe(id))
}

pub(crate) fn unknown<T>() -> Answer<T> {
    Err(Fail::Http(404, "Unknown career.".into()))
}

/// A name of the person's, tidied.
fn name_of(d: &Value) -> Option<String> {
    let name = text(d, "name")?.split_whitespace().collect::<Vec<_>>().join(" ");
    Some(name.chars().take(80).collect()).filter(|n: &String| !n.is_empty())
}

impl<H: Host> App<H> {
    pub(crate) fn load_career(&self, id: &str) -> Answer<Option<AnyCareer>> {
        let Some(v) = self.kept_json(&format!("{}career.json", folder(id)))? else {
            return Ok(None);
        };
        AnyCareer::from_json(&v).map(Some).map_err(|e| Fail::Http(500, e))
    }

    pub(crate) fn save_career(&mut self, id: &str, c: &AnyCareer) {
        let (dir, v) = (folder(id), c.to_json());
        let history = v["history"].as_array().map_or(&[][..], Vec::as_slice);
        let titles = c.user().map(|u| history.iter().filter(|h| h["champion"] == u).count());
        let kind = v.get("kind").cloned().unwrap_or("franchise".into());
        let row = json!({"id": safe(id), "name": v["name"], "league": v["league_label"], "user": v["user"],
                         "kind": kind, "ipl": truthy(v.get("ipl")), "season": v["season_label"],
                         "played": history.len(), "phase": v["phase"], "titles": titles, "updated": self.host.now()});
        self.host.put(&format!("{dir}career.json"), v.to_string());
        self.host.put(&format!("{dir}meta.json"), row.to_string());
    }

    /// GET /api/careers: the one played last first.
    pub(crate) fn careers_list(&self) -> Answer<Value> {
        let mut out = Vec::new();
        for k in self.host.keys("careers/") {
            if k.ends_with("/meta.json") && k.matches('/').count() == 2 {
                out.extend(self.kept_json(&k)?);
            }
        }
        out.sort_by(|a, b| {
            b["updated"]
                .as_f64()
                .unwrap_or(0.0)
                .total_cmp(&a["updated"].as_f64().unwrap_or(0.0))
        });
        Ok(out.into())
    }

    fn career_reply(&self, id: &str, c: &AnyCareer) -> Answer<Value> {
        Ok(json!({"id": id, "state": c.state(self.data), "careers": self.careers_list()?}))
    }

    /// GET /api/career
    pub(crate) fn career(&self, id: Option<&str>) -> Answer<Value> {
        let id = id.unwrap_or("");
        match self.load_career(id)? {
            Some(c) => self.career_reply(id, &c),
            None => unknown(),
        }
    }

    /// POST /api/career/new
    pub(crate) fn career_new(&mut self, d: &Value) -> Answer<Value> {
        self.not_busy()?;
        let seed = self.seed_of(d)?;
        let (user, name) = (text(d, "user").map(String::from), name_of(d));
        let made = if d["league"] == "test" {
            let Some(year) = int(d.get("season")) else {
                return refuse("Choose the year the career starts in.");
            };
            let nations = d["nations"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|n| n.as_str().map(String::from));
            let rounds = int(d.get("rounds")).filter(|n| *n != 0).unwrap_or(2);
            let a = TestStart {
                year,
                nations: nations.collect(),
                user,
                rounds,
                seed,
                name,
            };
            AnyCareer::start_test(self.data, &a)
        } else {
            let a = Start {
                league: text(d, "league").unwrap_or("").into(),
                season: text(d, "season").unwrap_or("").into(),
                user,
                mega_every: int(d.get("mega_every")).filter(|n| *n != 0).unwrap_or(3),
                seed,
                name,
                knowledge: text(d, "knowledge").map(String::from),
            };
            AnyCareer::start(self.data, &a, truthy(d.get("ipl")))
        };
        let c = made.or_else(refuse)?;
        let now = self.host.now();
        let time: String = self.host.local_time(now).chars().filter(char::is_ascii_digit).collect();
        let (day, minute) = time.split_at(time.len().min(8));
        let v = c.to_json();
        let of = |k: &str| v[k].as_str().unwrap_or("").to_string();
        let sec = now.rem_euclid(60.0) as i64;
        let id = safe(&format!(
            "{}-{}-{day}-{minute}{sec:02}",
            of("league"),
            of("start_season")
        ));
        self.save_career(&id, &c);
        self.career_reply(&id, &c)
    }

    /// Is a season of this career being played?
    pub(crate) fn season_on(&self, id: &str) -> Answer<()> {
        if self.busy() && self.job.as_ref().and_then(|j| j.career_id()) == Some(&safe(id)) {
            return Err(Fail::Http(409, SEASON_ON.into()));
        }
        Ok(())
    }

    /// POST /api/career/rename
    pub(crate) fn career_rename(&mut self, d: &Value) -> Answer<Value> {
        let id = text(d, "id").unwrap_or("");
        self.season_on(id)?;
        let Some(mut c) = self.load_career(id)? else {
            return unknown();
        };
        if let Some(n) = name_of(d) {
            c.rename(n);
        }
        self.save_career(id, &c);
        self.career_reply(id, &c)
    }

    /// POST /api/career/delete
    pub(crate) fn career_delete(&mut self, d: &Value) -> Answer<Value> {
        let id = text(d, "id").unwrap_or("");
        self.season_on(id)?;
        self.host.remove(&folder(id));
        Ok(json!({"careers": self.careers_list()?}))
    }

    /// POST /api/career/auction: the career's auction in the auction room ("auto": the computer decides everything).
    pub(crate) fn career_auction_open(&mut self, d: &Value) -> Answer<Value> {
        self.not_busy()?;
        let id = text(d, "id").unwrap_or("");
        let Some(mut c) = self.load_career(id)? else {
            return unknown();
        };
        if c.phase() != "auction" {
            return refuse("No auction is due.");
        }
        if truthy(d.get("auto")) || c.user().is_none() {
            c.auto_auction(self.data).or_else(refuse)?;
            self.save_career(id, &c);
            return self.career_reply(id, &c);
        }
        self.career_auction_room(id, &c.season_label())
    }

    /// POST /api/career/auction_done
    pub(crate) fn career_auction_done(&mut self, d: &Value) -> Answer<Value> {
        let (id, data) = (text(d, "id").unwrap_or(""), self.data);
        if self.career_auction(id)?.is_none() {
            return refuse("Finish the auction first.");
        }
        let Some(mut c) = self.load_career(id)? else {
            return unknown();
        };
        let (due, now) = (c.phase() == "auction", c.season_label());
        match self.career_auction(id)? {
            Some((_, season)) if *season != now => return refuse("Finish the auction first."), // an earlier season's
            Some(_) if !due => return refuse("This auction is already saved."),
            Some((a, _)) => c.apply_auction(data, a),
            None => unreachable!("held a moment ago"),
        }
        self.save_career(id, &c);
        self.career_reply(id, &c)
    }
}
