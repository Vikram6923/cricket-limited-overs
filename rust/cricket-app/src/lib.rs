//! The simulator's pages without a server: `App::handle` answers the `/api/...` calls the pages make (server/core.py,
//! server/runs.py, server/saved.py, server/draft.py, server/auction.py, server/careers.py and server/player_career.py),
//! and `App::work` plays the run that is on, one match or one question at a time, so the host decides when.
//!
//! What touches the outside (the clock, a random seed, the files a person keeps) is the `Host`'s. Not here: two players
//! on two devices, which need a server between them. Their calls answer with an error a person can read, and
//! `/api/meta` lists the modes there are ("modes"), so the pages offer no others.

mod careers;
mod catalogue;
mod looks;
mod mine;
mod playercareers;
mod runs;
mod saved;
mod shelf;
mod squads;
mod teams;

use cricket_core::auction::Auction;
use cricket_core::data::{Data, Fmt};
use cricket_core::draft::Draft;
use cricket_core::history::IntlYears;
use cricket_core::player_career::Cards;
pub(crate) use cricket_core::py::repr;
use serde_json::{Value, json};
use std::collections::HashMap;

pub use runs::Job;
pub use shelf::{Counter, Shelf, small};

/// What is kept under a key.
pub enum Kept {
    Nothing,
    Text(String),
    /// there is something, but the host has to fetch it first: the call is answered "need" and made again
    Later,
}

/// The outside world. Keys look like the server's files: "teams.json", "last/summary.json",
/// "saved/My run/matches/001.json".
pub trait Host {
    /// seconds since 1970
    fn now(&self) -> f64;
    /// a time as "2026-12-22 07:30", the person's own clock
    fn local_time(&self, t: f64) -> String;
    /// a seed for a run that has none, 0 to 2^30 - 1
    fn new_seed(&mut self) -> i64;
    fn get(&self, key: &str) -> Kept;
    fn put(&mut self, key: &str, text: String);
    /// every key that starts with `prefix`, sorted
    fn keys(&self, prefix: &str) -> Vec<String>;
    /// remove every key that starts with `prefix`
    fn remove(&mut self, prefix: &str);
    /// copy every key that starts with `from` to the same key with `to` in its place
    fn copy(&mut self, from: &str, to: &str);
}

/// An answer: an HTTP status and a JSON text. Status 0: fetch the kept text named in `body`, then ask again.
#[derive(Debug, Clone, PartialEq)]
pub struct Response {
    pub status: u16,
    pub body: String,
}

/// Why a call has no answer.
pub(crate) enum Fail {
    Http(u16, String),
    Need(String),
}

pub(crate) type Answer<T> = Result<T, Fail>;

/// An error the person sees (status 400).
pub(crate) fn refuse<T>(text: impl Into<String>) -> Answer<T> {
    Err(Fail::Http(400, text.into()))
}

/// The formats there are here.
pub(crate) const FMTS: [Fmt; 3] = [Fmt::T20, Fmt::Odi, Fmt::Test];

/// The pages' run modes that work here (webui/home.js MODES).
const MODES: [&str; 13] = [
    "series",
    "tournament",
    "wtc",
    "league",
    "domestic",
    "firstclass",
    "draft",
    "auction",
    "career",
    "classic",
    "classic_t",
    "builder",
    "saved",
];

/// `UNREADABLE`
pub(crate) const UNREADABLE: &str = "Something in that request could not be read.";

/// The player creator's calls: this and a player's id.
const LOOK: &str = "/api/look/";

pub struct App<H: Host> {
    pub(crate) data: &'static Data,
    pub host: H,
    pub(crate) job: Option<Job>,
    history: HashMap<Fmt, IntlYears>,
    pub(crate) draft: Option<squads::Held<Draft>>,
    pub(crate) auction: Option<squads::Held<Auction>>,
    /// the run the host was closed on waits for a kept text before it can go on
    resuming: bool,
    grounds: Option<Value>,
    players: HashMap<Fmt, String>,
    /// the cards of the competition a career as one player is in, by their folder: reading a hundred takes a while
    cards: Option<(String, Cards)>,
}

impl<H: Host> App<H> {
    /// data: the engine's data, kept for as long as the app runs (`Box::leak`).
    pub fn new(data: &'static Data, host: H) -> App<H> {
        App {
            data,
            host,
            job: None,
            history: HashMap::new(),
            draft: None,
            auction: None,
            resuming: false,
            grounds: None,
            players: HashMap::new(),
            cards: None,
        }
    }

    /// Answer one call: `url` is the path with its query, `body` the JSON a POST carries.
    pub fn handle(&mut self, method: &str, url: &str, body: &str) -> Response {
        let (path, query) = url.split_once('?').unwrap_or((url, ""));
        let query = Query::new(query);
        let empty = body.is_empty();
        let body: Value = serde_json::from_str(body).unwrap_or(Value::Null);
        // half a character, which cannot be kept, is no JSON to serde
        let answer = if method == "POST" && !empty && !body.is_object() {
            refuse(UNREADABLE)
        } else {
            self.route(method, path, &query, &body)
        };
        match answer {
            Ok(body) => Response { status: 200, body },
            Err(Fail::Http(status, text)) => Response {
                status,
                body: json!({"error": text}).to_string(),
            },
            Err(Fail::Need(key)) => Response { status: 0, body: key },
        }
    }

    fn route(&mut self, method: &str, path: &str, q: &Query, b: &Value) -> Answer<String> {
        if self.resuming {
            self.go_on()?;
        }
        let v = match (method, path) {
            ("GET", "/api/meta") => self.meta(q.get("quick") == Some("1"))?,
            ("GET", "/api/players") => return self.players(q.fmt()?),
            ("GET", "/api/nations") => self.nations(q)?,
            ("GET", "/api/teams") => {
                let teams = self.load_teams()?;
                if q.get("estimates") == Some("1") {
                    self.with_estimates(teams)
                } else {
                    teams
                }
            }
            ("POST", "/api/team") => self.team_save(b)?,
            ("POST", "/api/team/delete") => self.team_delete(b)?,
            ("POST", "/api/run") => self.run(b)?,
            ("GET", "/api/status") => self.status()?,
            ("POST", "/api/stop") => self.stop(),
            ("POST", "/api/decide") => self.decide(b)?,
            ("POST", "/api/seen") => self.seen(b)?,
            ("GET", "/api/saved") => self.saved_runs()?,
            ("POST", "/api/saved") => self.save_run(b)?,
            ("POST", "/api/saved/rename") => self.saved_rename(b)?,
            ("POST", "/api/saved/delete") => self.saved_delete(b)?,
            ("GET", "/api/draft") => self.draft_all()?,
            ("POST", "/api/draft/start") => self.draft_start(b)?,
            ("POST", "/api/draft/pick") => self.draft_pick(b)?,
            ("GET", "/api/auction") => self.auction_all()?,
            ("GET", "/api/auction/last") => self.auction_last()?,
            ("POST", "/api/auction/start") => self.auction_start(b)?,
            ("POST", "/api/auction/act") => self.auction_act(b)?,
            ("POST", "/api/auction/wish") => self.auction_wish(b)?,
            ("GET", "/api/careers") => self.careers_list()?,
            ("GET", "/api/career") => self.career(q.get("id"))?,
            ("POST", "/api/career/new") => self.career_new(b)?,
            ("POST", "/api/career/rename") => self.career_rename(b)?,
            ("POST", "/api/career/delete") => self.career_delete(b)?,
            ("POST", "/api/career/auction") => self.career_auction_open(b)?,
            ("POST", "/api/career/auction_done") => self.career_auction_done(b)?,
            ("GET", "/api/mine/options") => self.mine_options()?,
            ("GET", "/api/mine") => self.mine()?,
            ("POST", "/api/mine") => self.mine_save(b)?,
            ("POST", "/api/mine/delete") => self.mine_delete(b)?,
            ("POST", "/api/mine/look") => self.mine_look(b)?,
            ("POST", "/api/side") => self.side(b)?,
            ("GET", "/api/pc") => match q.get("id").filter(|i| !i.is_empty()) {
                Some(id) => self.pc(id)?,
                None => self.pc_all(q)?,
            },
            ("GET", "/api/pc/awards") => self.pc_awards(q)?,
            ("GET", "/api/pc/card") => self.pc_card(q)?,
            ("POST", "/api/pc/new") => self.pc_new(b)?,
            ("POST", "/api/pc/answer") => self.pc_answer(b)?,
            ("POST", "/api/pc/staff") => self.pc_staff(b)?,
            ("POST", "/api/pc/play") => self.pc_play(b)?,
            ("POST", "/api/pc/look") => self.pc_look(b)?,
            ("POST", "/api/pc/delete") => self.pc_delete(b)?,
            // as it was saved: the tables' order matters
            ("GET", "/api/results") => return self.results(q.get("run")),
            ("GET", "/api/captain/card") => self.captain_card()?,
            ("GET", p) if p.starts_with(LOOK) => self.look(&p[LOOK.len()..], q)?,
            ("POST", p) if p.starts_with(LOOK) => self.look_save(&p[LOOK.len()..], b)?,
            ("GET", p) if p.starts_with("/api/match/") => {
                let n = p["/api/match/".len()..]
                    .parse()
                    .map_err(|_| Fail::Http(404, "Not found".into()))?;
                self.match_card(n, q.get("run"))?
            }
            _ => {
                return refuse("This part of the game needs the Python server for now (python web_ui.py).");
            }
        };
        Ok(sorted(v).to_string())
    }

    /// A data file outside the engine's own, parsed.
    pub(crate) fn file(&self, path: &str) -> Value {
        self.data
            .bytes(path)
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or(Value::Null)
    }

    pub(crate) fn history(&mut self, fmt: Fmt) -> Answer<&IntlYears> {
        if !self.history.contains_key(&fmt) {
            let y = IntlYears::new(self.data, fmt).map_err(|e| Fail::Http(500, e))?;
            self.history.insert(fmt, y);
        }
        Ok(&self.history[&fmt])
    }

    /// The text kept under `key`.
    pub(crate) fn kept(&self, key: &str) -> Answer<Option<String>> {
        match self.host.get(key) {
            Kept::Nothing => Ok(None),
            Kept::Text(t) => Ok(Some(t)),
            Kept::Later => Err(Fail::Need(key.into())),
        }
    }

    /// The JSON kept under `key`.
    pub(crate) fn kept_json(&self, key: &str) -> Answer<Option<Value>> {
        Ok(self.kept(key)?.and_then(|t| serde_json::from_str(&t).ok()))
    }
}

/// Every object's keys in order, as Flask's `jsonify` sends them (the pages were written against that).
fn sorted(mut v: Value) -> Value {
    v.sort_all_objects();
    v
}

/// A URL's query.
pub(crate) struct Query(Vec<(String, String)>);

impl Query {
    fn new(s: &str) -> Query {
        let pairs = s.split('&').filter(|p| !p.is_empty()).map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            (unescape(k), unescape(v))
        });
        Query(pairs.collect())
    }

    pub(crate) fn get(&self, key: &str) -> Option<&str> {
        self.0.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }

    /// `fmt`, T20 if not given.
    pub(crate) fn fmt(&self) -> Answer<Fmt> {
        let f = Fmt::parse(self.get("fmt").unwrap_or("t20"));
        match f.filter(|f| FMTS.contains(f)) {
            Some(f) => Ok(f),
            None => refuse("Choose T20, ODI or Test."),
        }
    }
}

/// `%C3%A9` and `+` in a query.
fn unescape(s: &str) -> String {
    let b = s.as_bytes();
    let (mut out, mut i) = (Vec::new(), 0);
    while i < b.len() {
        let hex = (b[i] == b'%')
            .then(|| b.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(x) => {
                out.push(x);
                i += 3;
            }
            None => {
                out.push(if b[i] == b'+' { b' ' } else { b[i] });
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ------------------------------------------------------------------------------------------------ Python's ways

/// Python's truth of a value.
pub(crate) fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64() != Some(0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(a)) => !a.is_empty(),
        Some(Value::Object(o)) => !o.is_empty(),
    }
}

/// A non-empty text (`p.get(k) or None`).
pub(crate) fn text<'v>(v: &'v Value, k: &str) -> Option<&'v str> {
    v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty())
}

/// `int(v)`.
pub(crate) fn int(v: Option<&Value>) -> Option<i64> {
    match v? {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|x| x as i64)),
        Value::String(s) => s.trim().parse().ok(),
        Value::Bool(b) => Some(i64::from(*b)),
        _ => None,
    }
}

/// `int(p.get(k) or default)`.
pub(crate) fn int_or(p: &Value, k: &str, default: i64) -> Answer<i64> {
    if !truthy(p.get(k)) {
        return Ok(default);
    }
    match int(p.get(k)) {
        Some(n) => Ok(n),
        None => refuse(format!("{k} must be a number.")),
    }
}

/// Names in a list of {"name": ..}.
pub(crate) fn names(v: &Value) -> Vec<&str> {
    let list = v.as_array().into_iter().flatten();
    list.filter_map(|t| t["name"].as_str()).collect()
}

pub(crate) fn len(v: &Value) -> usize {
    v.as_array().map_or(0, Vec::len)
}
