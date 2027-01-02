//! A run (server/runs.py): a series, tournament, league or cup season, from what the set-up page asks for to its
//! results. A career's season goes on into its career, with the IPL alongside if it has one.
//!
//! The server plays a run on a thread; here `App::work` takes it one step on, a match or a question at a time. What
//! it is and the answers given so far are kept ("running.json", "running_answers.json"), so a run the host was closed on goes on where it
//! was (`App::resume`): the same answers give the same matches.

use crate::careers::safe;
use crate::catalogue::{KNOCKOUTS, cup_matches};
use crate::mine::engine_player;
use crate::playercareers::Stretch;
use crate::{Answer as Reply, App, Fail, Host, int, int_or, len, names, refuse, text, truthy};
use cricket_core::careers::AnyCareer;
use cricket_core::conditions::{prepared_pitch, venue_key};
use cricket_core::control::{Answer, Card, KINDS, Question, Resumed, Run, Step, take_seen_card};
use cricket_core::data::{Data, Fmt};
use cricket_core::first_class;
use cricket_core::history::{SQUAD_SIZE, team_name};
use cricket_core::judge::season_report;
use cricket_core::leagues::LEAGUES;
use cricket_core::player_career::{PlayerCareer, Went};
use cricket_core::render::{full_text, match_report};
use cricket_core::season_book::SeasonBook;
use cricket_core::state_career::IplSeason;
use cricket_core::test_report::day_strip;
use cricket_core::test_series::{home_grounds, nation_of};
use cricket_core::test_tournament::{start_wtc, wtc_match_count};
use cricket_core::tournament::{match_count, start_series, start_tournament};
use cricket_core::{py, synced_with};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, VecDeque};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;

/// Matches in a series at most.
const SERIES_MAX: i64 = 10;
/// Tests in a series, or in each series of a Championship, at most.
const TESTS_MAX: i64 = 6;
/// Matches in one run at most.
const MATCHES_MAX: i64 = 2000;
pub(crate) const RUNNING: &str = "running.json";
/// The answers given in it so far.
pub(crate) const ANSWERS: &str = "running_answers.json";
/// The "call" of a kept run that is a stretch of a career as one player.
pub(crate) const LIFE: &str = "player";

/// The engine a kept run belongs to: another one may not play it the same.
pub(crate) fn engine() -> String {
    format!("{} {}", cricket_core::VERSION, synced_with())
}

type Play = Run<'static, Result<Value, String>>;

/// What is being played: a run, or a stretch of a career as one player.
pub(crate) enum Game {
    Run(Play),
    Life(Box<Stretch>),
}

/// What came of a step of either.
enum Came {
    Ask(Vec<Question>),
    /// a match is over: its card, and whether the career's side played in it
    Played(Card, bool),
    On,
    Done(Result<Value, String>),
    /// the career's stretch is over
    There,
}

impl Game {
    fn run(&self) -> &Play {
        match self {
            Game::Run(r) => r,
            Game::Life(x) => x.playing.run(),
        }
    }

    fn step(&mut self, data: &'static Data, answers: Vec<Answer>) -> Result<Came, String> {
        Ok(match self {
            Game::Run(r) => match r.step(answers)? {
                Step::Ask(q) => Came::Ask(q),
                Step::Played(card) => Came::Played(card, false),
                Step::Next(_) => Came::On,
                Step::Done(res) => Came::Done(res),
            },
            Game::Life(x) => match x.career.step(data, &mut x.playing, answers)? {
                Went::Ask(q) => Came::Ask(q),
                Went::Played(card, his) => Came::Played(card, his),
                Went::Paused | Went::Over => Came::There,
            },
        })
    }
}

/// The run that is on, or the last one.
pub struct Job {
    title: String,
    total: i64,
    done: i64,
    status: &'static str,
    error: Option<String>,
    detail: Option<String>,
    started: f64,
    finished: Option<f64>,
    /// the side the person captains, which decisions are theirs, and a skip under way
    captain: Option<String>,
    manual: Vec<String>,
    skip: Option<String>,
    pending: Option<Value>,
    asked: i64,
    last_card: Option<Card>,
    /// the balls of the last match that no question brought the captain
    last_balls: Vec<Value>,
    /// the players' numbers so far, for the live screen of a captained run of more than one match
    book: Option<SeasonBook>,
    /// what the person watched of finished matches' balls: (match key, balls), for the results
    seen: Vec<(String, Value)>,
    play: Option<Game>,
    /// the one man of the side the person plays as leads it now
    leads: bool,
    answer: Option<Answer>,
    replay: VecDeque<Value>,
    /// what it takes to play it again: {"engine", "call", "args", "mode", "title", "total", ..}
    record: Value,
    answers: Vec<Value>,
    /// a career's season: the career it goes into
    career: Option<AnyCareer>,
    /// the season is over and the IPL alongside it is on
    ipl: Option<IplSeason>,
}

impl Job {
    fn new(record: Value, answers: Vec<Value>, career: Option<AnyCareer>, now: f64) -> Job {
        let many = record["captain"].is_string() && record["total"].as_i64() > Some(1) && record["call"] != LIFE;
        Job {
            title: record["title"].as_str().unwrap_or("").into(),
            total: record["total"].as_i64().unwrap_or(0),
            done: record["done"].as_i64().unwrap_or(0),
            status: "running",
            error: None,
            detail: None,
            started: now,
            finished: None,
            captain: record["captain"].as_str().map(String::from),
            manual: Vec::new(),
            skip: None,
            pending: None,
            asked: 0,
            last_card: None,
            last_balls: Vec::new(),
            book: many.then(|| SeasonBook::new(record["mode"].as_str().unwrap_or(""))),
            seen: Vec::new(),
            play: None,
            leads: false,
            answer: None,
            replay: answers.clone().into(),
            record,
            answers,
            career,
            ipl: None,
        }
    }

    /// A stretch of a career as one player.
    pub(crate) fn living(record: Value, answers: Vec<Value>, game: Game, now: f64) -> Job {
        let mut job = Job::new(record, answers, None, now);
        job.play = Some(game);
        job.note_captain();
        job
    }

    /// The stretch being played, taken out.
    pub(crate) fn stretch(&mut self) -> Option<Box<Stretch>> {
        match self.play.take() {
            Some(Game::Life(x)) => Some(x),
            _ => None,
        }
    }

    pub(crate) fn go_on_with(&mut self, x: Box<Stretch>) {
        self.play = Some(Game::Life(x));
    }

    /// The stretch is over, and this is the career now.
    pub(crate) fn over(&mut self, c: &PlayerCareer, now: f64) {
        self.leads = c.leads_now();
        self.end("done", now);
    }

    pub(crate) fn trouble(&mut self, e: String, now: f64) {
        self.fail(friendly(&e), e, now);
    }

    pub(crate) fn running(&self) -> bool {
        self.status == "running"
    }

    /// The career whose season it is.
    pub(crate) fn career_id(&self) -> Option<&str> {
        self.record["career"].as_str()
    }

    /// `Job.to_dict`
    pub(crate) fn to_value(&self, now: f64) -> Value {
        let elapsed = py::round(self.finished.unwrap_or(now) - self.started, 1);
        let mut d = json!({"status": self.status, "title": self.title, "done": self.done, "total": self.total,
                           "elapsed": elapsed, "error": self.error, "detail": self.detail});
        if self.record["call"] == LIFE {
            d["player_career"] = self.record["career"].clone();
        }
        if let Some(t) = &self.captain {
            d["captain"] = json!({"team": t, "manual": self.manual, "pending": self.pending, "skip": self.skip});
            if self.record["player"].is_object() {
                d["captain"]["player"] = self.record["player"].clone();
                d["captain"]["player"]["leads"] = self.leads.into();
            }
            if self.status == "done" {
                d["captain"]["last"] = self.last_balls.clone().into();
            }
        }
        d
    }

    fn end(&mut self, status: &'static str, now: f64) {
        self.status = status;
        self.finished = Some(now);
        self.pending = None;
        self.play = None;
    }

    fn fail(&mut self, error: String, detail: String, now: f64) {
        self.end("error", now);
        (self.error, self.detail) = (Some(error), Some(detail));
    }

    fn note_captain(&mut self) {
        let (Some(t), Some(game)) = (&self.captain, &self.play) else {
            return;
        };
        if let Game::Life(x) = game {
            self.leads = x.career.leads_now();
            if x.ahead {
                return; // on to another competition, in which nobody is asked
            }
        }
        let play = game.run();
        if let Some((manual, skip)) = play.captain(t) {
            (self.manual, self.skip) = (manual, skip);
        }
        if self.ipl.is_none() {
            self.last_balls = play.last_balls(t);
        }
    }
}

/// `friendly_error` for a problem with what was asked.
fn friendly(e: &str) -> String {
    let text = e.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut c = text.chars();
    let Some(first) = c.next() else { return inside() };
    let dot = if text.ends_with(['.', '?', '!']) { "" } else { "." };
    format!("{}{}{dot}", first.to_uppercase(), c.as_str())
}

fn inside() -> String {
    "Something went wrong inside the simulator, so this could not be finished. Nothing you saved is affected. Try \
     again; if it happens again, the technical details below say where."
        .into()
}

/// `league_format_error`: why this many teams cannot play this league stage and knockout.
fn league_format(n: usize, rounds: i64, groups: i64, ko: &str) -> Reply<()> {
    if !KNOCKOUTS.iter().any(|k| k.0 == ko) {
        return refuse("Unknown knockout format.");
    }
    if !(1..=4).contains(&rounds) {
        return refuse("A league is played once, twice, three or four times round.");
    }
    if ![1, 2, 4].contains(&groups) {
        return refuse("A league stage has one, two or four groups.");
    }
    let need = match ko {
        "semis" | "ipl" => 4,
        "final" => 2,
        "qf" => 8,
        _ => 1,
    };
    if groups > 1 && ko == "ipl" {
        return refuse("IPL playoffs need a single league (1 group).");
    }
    if groups == 4 && ko != "semis" && ko != "qf" {
        return refuse("Four groups need semi-finals or quarter-finals.");
    }
    let least = groups * (need / groups).max(2);
    if groups > 1 && (n as i64) < least {
        let g = if groups == 2 { "Two" } else { "Four" };
        return refuse(format!("{g} groups need at least {least} teams."));
    }
    if (n as i64) < need {
        return refuse(format!("This knockout format needs at least {need} teams."));
    }
    Ok(())
}

/// The run has at most `MATCHES_MAX` matches.
fn not_too_many(total: i64) -> Reply<()> {
    if total <= MATCHES_MAX {
        return Ok(());
    }
    let commas = |n: i64| {
        let s = n.to_string();
        let groups: Vec<&[u8]> = s.as_bytes().rchunks(3).rev().collect();
        String::from_utf8_lossy(&groups.join(&b',')).into_owned()
    };
    refuse(format!(
        "That would be {} matches; one run can have {}. Choose fewer teams or rounds.",
        commas(total),
        commas(MATCHES_MAX)
    ))
}

/// `test_options` and `test_length_words`: the playing conditions a run of Tests asks for ("length", "day_night"), as
/// the engine's arguments and in words for the run's title.
fn test_options(p: &Value) -> Reply<(Map<String, Value>, String)> {
    let (mut kw, mut words) = (Map::new(), String::new());
    let number = || int(p.get("length")).filter(|n| *n != 0).map(|n| n.to_string());
    let length = text(p, "length").map(String::from).or_else(number);
    match length.as_deref().unwrap_or("5") {
        "5" => {}
        "timeless" => {
            kw.insert("timeless".into(), true.into());
            words += ", timeless Tests";
        }
        n @ ("3" | "4" | "6") => {
            let (days, name) = match n {
                "3" => (3, "three"),
                "4" => (4, "four"),
                _ => (6, "six"),
            };
            kw.insert("days".into(), days.into());
            words += &format!(", {name}-day Tests");
        }
        _ => return refuse("A Test lasts three, four, five or six days, or is timeless."),
    }
    if truthy(p.get("day_night")) {
        kw.insert("day_night".into(), true.into());
        words += ", day-night";
    }
    Ok((kw, words))
}

/// A season of a league or cup by name (the newest without one), with its label.
pub(crate) fn season(all: &Value, id: &str, name: Option<&str>) -> Option<Value> {
    let c = all.get(id)?;
    let list = c["seasons"].as_array()?;
    let mut s = match name {
        Some(n) => list.iter().find(|s| s["season"] == n)?,
        None => list.first()?,
    }
    .clone();
    s["label"] = c["label"].clone();
    s["comp"] = id.into();
    Some(s)
}

/// The name a team entry plays under.
pub(crate) fn label(e: &Value) -> String {
    if e.is_object() {
        let y = |k| int(e.get(k)).unwrap_or(0);
        return team_name(e["nation"].as_str().unwrap_or(""), y("y1"), y("y2"));
    }
    e.as_str().unwrap_or("").into()
}

/// `domestic.tournament_args`
fn cup_args(s: &Value) -> Value {
    let f = &s["format"];
    let spec = |n: &Value| {
        let teams = s["teams"].as_array().into_iter().flatten();
        let squad = teams.clone().find(|t| t["name"] == *n).map(|t| &t["players"]);
        json!({"name": n, "squad": squad})
    };
    let groups: Vec<&Value> = f["groups"].as_object().into_iter().flat_map(|g| g.values()).collect();
    let elite: Vec<Value> = groups.iter().filter_map(|g| g.as_array()).flatten().map(spec).collect();
    let or = |v: &Value, k: &str, d: Value| v.get(k).cloned().unwrap_or(d);
    let mut args = json!({"teams": elite, "fmt": "t20", "comp": s["comp"], "year": s["year"], "rounds": 1,
        "groups": groups, "advance": f["advance"], "knockout": f["knockout"],
        "win_points": or(f, "win_points", 4.into()), "venues": s["venues"], "knockout_venues": s["knockout_venues"]});
    let p = &f["plate"];
    if truthy(Some(p)) {
        let teams: Vec<Value> = p["teams"].as_array().into_iter().flatten().map(spec).collect();
        args["plate"] = json!({"teams": teams, "knockout": or(p, "knockout", "final".into()),
                               "advance": or(p, "advance", 0.into())});
    }
    args
}

/// The key a page knows a match by.
fn match_key(card: &Value) -> String {
    let teams: Vec<&str> = card["teams"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    format!("{}|{}", card["seed"], teams.join("|"))
}

/// `_match_payload`
fn payload(card: &Value) -> Reply<Value> {
    let err = |e| Fail::Http(500, e);
    // Tests: lunch, tea and stumps of every day
    let strip = truthy(card.get("days")).then(|| day_strip(card));
    Ok(
        json!({"card": card, "text": full_text(card).map_err(err)?, "report": match_report(card).map_err(err)?,
              "strip": strip}),
    )
}

/// `_augment`: links the pages need: match numbers for each player's fifties, hundreds, five-fors, top score and best
/// figures; player-of-the-match counts; fielding merged into the batting rows.
fn augment(res: &mut Value) {
    type Key = (String, String);
    let key = |r: &Value, team: &Value| -> Key {
        (
            r["id"].as_str().unwrap_or("").into(),
            team.as_str().unwrap_or("").into(),
        )
    };
    let n = |v: &Value| v.as_i64().unwrap_or(0);
    let (mut fifties, mut hundreds, mut fives) = (HashMap::new(), HashMap::new(), HashMap::new());
    let (mut hs, mut best): (HashMap<Key, Value>, HashMap<Key, Value>) = Default::default();
    let mut pom: HashMap<Key, i64> = HashMap::new();
    let mut winners = Vec::new();
    for c in res["matches"].as_array().into_iter().flatten() {
        winners.push((c["match_no"].clone(), c["result"]["winner"].clone()));
        let man = &c["player_of_match"];
        if text(man, "id").is_some() {
            *pom.entry(key(man, &man["team"])).or_default() += 1;
        }
        for inn in c["innings"].as_array().into_iter().flatten() {
            for b in inn["batting"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|b| truthy(b.get("batted")))
            {
                let k = key(b, &inn["team"]);
                let (runs, not_out) = (n(&b["runs"]), !truthy(b.get("out")));
                let x = json!({"n": c["match_no"], "runs": b["runs"], "balls": b["balls"], "no": not_out,
                               "opp": inn["bowling_team"]});
                if runs >= 50 {
                    let list = if runs >= 100 { &mut hundreds } else { &mut fifties };
                    list.entry(k.clone()).or_insert_with(Vec::new).push(x.clone());
                }
                if hs
                    .get(&k)
                    .is_none_or(|h| (runs, not_out) > (n(&h["runs"]), h["no"] == true))
                {
                    hs.insert(k, x);
                }
            }
            for w in inn["bowling"].as_array().into_iter().flatten() {
                let k = key(w, &inn["bowling_team"]);
                let (wkts, runs) = (n(&w["wickets"]), n(&w["runs"]));
                let x = json!({"n": c["match_no"], "wkts": wkts, "runs": runs, "overs": w["overs"],
                               "opp": inn["team"]});
                if wkts >= 5 {
                    fives.entry(k.clone()).or_insert_with(Vec::new).push(x.clone());
                }
                if best
                    .get(&k)
                    .is_none_or(|b| (wkts, -runs) > (n(&b["wkts"]), -n(&b["runs"])))
                {
                    best.insert(k, x);
                }
            }
        }
    }
    let field: HashMap<Key, (Value, Value)> = res["fielding"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| {
            let or0 = |k: &str| f.get(k).cloned().unwrap_or(0.into());
            (key(f, &f["team"]), (or0("catches"), or0("stumpings")))
        })
        .collect();
    let at = |m: &HashMap<Key, Value>, k: &Key| m.get(k).map_or(Value::Null, |x| x["n"].clone());
    for r in res["batting"].as_array_mut().into_iter().flatten() {
        let k = key(r, &r["team"]);
        r["fifty_list"] = fifties.remove(&k).unwrap_or_default().into();
        r["hundred_list"] = hundreds.remove(&k).unwrap_or_default().into();
        r["hs_match"] = at(&hs, &k);
        r["pom"] = pom.get(&k).copied().unwrap_or(0).into();
        let (c, s) = field.get(&k).cloned().unwrap_or((0.into(), 0.into()));
        (r["catches"], r["stumpings"]) = (c, s);
    }
    for r in res["bowling"].as_array_mut().into_iter().flatten() {
        let k = key(r, &r["team"]);
        r["five_list"] = fives.remove(&k).unwrap_or_default().into();
        r["best_match"] = at(&best, &k);
    }
    for f in res["fixtures"].as_array_mut().into_iter().flatten() {
        let w = winners.iter().find(|w| w.0 == f["match_no"]);
        f["winner"] = w.map_or(Value::Null, |w| w.1.clone());
    }
}

/// `with_mine`: the player the person made, in the squad of his side.
fn with_mine(args: &mut Value, side: &str, id: &str) {
    let put = |t: &mut Value| {
        if t["name"] != side {
            return;
        }
        let players = t.as_object_mut().and_then(|t| t.shift_remove("players"));
        let squad = t["squad"].take();
        let ids = if truthy(Some(&squad)) { Some(squad) } else { players };
        let mut squad = ids.and_then(|x| x.as_array().cloned()).unwrap_or_default();
        squad.push(json!({"nth": 0, "id": id}));
        t["squad"] = squad.into();
    };
    for k in ["team_a", "team_b"] {
        args.get_mut(k).into_iter().for_each(put);
    }
    let teams = args.get_mut("teams").and_then(Value::as_array_mut);
    teams.into_iter().flatten().for_each(put);
}

impl<H: Host> App<H> {
    pub(crate) fn busy(&self) -> bool {
        self.job.as_ref().is_some_and(|j| j.status == "running")
    }

    /// POST /api/run
    pub(crate) fn run(&mut self, p: &Value) -> Reply<Value> {
        if self.busy() {
            return Err(Fail::Http(409, "A simulation is already running.".into()));
        }
        let mode = p["mode"].as_str().unwrap_or("");
        let id = text(p, "career").unwrap_or("");
        let mut career = if mode == "career" { self.load_career(id)? } else { None };
        if mode == "career" && career.is_none() {
            return refuse("Unknown career.");
        }
        let fmt = match (mode, p["fmt"].as_str()) {
            ("career", _) => career.as_ref().map(AnyCareer::fmt),
            ("firstclass", _) => Some(Fmt::Test),
            ("domestic", _) | ("league", None) => Some(Fmt::T20),
            ("wtc", _) => Some(Fmt::Test),
            (_, f) => f.and_then(Fmt::parse),
        };
        let Some(fmt) = fmt else {
            return refuse("Choose T20, ODI or Test.");
        };
        let seed = self.seed_of(p)?;
        let test = fmt == Fmt::Test;
        let (mut test_kw, test_words) = if test { test_options(p)? } else { Default::default() };
        if let Some(pitch) = text(p, "surface").and_then(prepared_pitch) {
            test_kw.insert("pitch".into(), pitch);
        }
        let captained = |s: &Value| match text(p, "captain") {
            Some(c) if !names(&s["teams"]).contains(&c) => refuse("Choose a team from this season to captain."),
            c => Ok(c.map(String::from)),
        };
        // what every mode shares; each adds its own
        let mut args = json!({"fmt": fmt.name(), "comp": p["comp"], "year": int_or(p, "year", 2025)?, "seed": seed,
                              "rain": truthy(p.get("rain")), "venues": p["venues"]});
        let (mut extra, mut sides, mut cap) = (json!({}), Vec::new(), None);
        let (call, mut title, total);
        match mode {
            "series" => {
                let entries = [p["team1"].clone(), p["team2"].clone()];
                if entries.iter().any(|e| !truthy(Some(e))) {
                    return refuse("Choose two teams.");
                }
                self.check_entries(&entries, fmt)?;
                sides = entries.iter().map(label).collect();
                let n = int_or(p, "matches", 1)?;
                let host = text(p, "host").unwrap_or("home");
                if test && !(1..=TESTS_MAX).contains(&n) {
                    return refuse(format!("A Test series has 1 to {TESTS_MAX} matches."));
                }
                if test && !["home", "away", "neutral"].contains(&host) {
                    return refuse("The series is played at home, away or on neutral grounds.");
                }
                if !(1..=SERIES_MAX).contains(&n) {
                    return refuse(format!("A series has 1 to {SERIES_MAX} matches."));
                }
                (call, total) = ("series", n);
                title = format!("{} v {}", sides[0], sides[1]);
                if n > 1 {
                    title += &format!(" - {n}-{} series", if test { "Test" } else { "match" });
                }
                title += &test_words;
                let mut specs = self.specs(p, &entries, fmt)?;
                (args["team_b"], args["team_a"]) = (specs.remove(1), specs.remove(0));
                args["n"] = n.into();
                if test {
                    // the host: the first side's country, the second's, or nobody's
                    args["host"] = match host {
                        "away" => nation_of(self.data, &home_grounds(self.data), &args["team_b"])
                            .unwrap_or("neutral".into())
                            .into(),
                        "neutral" => "neutral".into(),
                        _ => Value::Null,
                    };
                }
                for (k, v) in test_kw {
                    args[k] = v;
                }
            }
            "league" => {
                let id = text(p, "league").unwrap_or("");
                let Some(s) = season(self.data.league_data(), id, text(p, "season")) else {
                    return refuse("Unknown league or season.");
                };
                let teams = s["teams"].as_array().cloned().unwrap_or_default();
                (call, total) = ("tournament", self.count(teams.len(), 2, None, "ipl")?);
                let kind = match fmt {
                    Fmt::T20 => "",
                    Fmt::Odi => " in ODIs",
                    Fmt::Test => " in Tests",
                };
                title = format!(
                    "{} {}{kind} - {} teams, double round robin + playoffs{test_words}",
                    s["label"].as_str().unwrap_or(""),
                    s["season"].as_str().unwrap_or(""),
                    teams.len()
                );
                cap = captained(&s)?;
                let mut homes = Map::new();
                let mut specs = Vec::new();
                for t in &teams {
                    specs.push(
                        json!({"name": t["name"], "squad": t["players"], "overseas": t["overseas"],
                                      "max_overseas": t["max_overseas"]}),
                    );
                    if let (Some(n), Some(h)) = (text(t, "name"), text(t, "home_venue")) {
                        homes.insert(n.into(), h.into());
                    }
                }
                if test {
                    // every side is of the league's country: one whose own ground is a Test ground plays its home
                    // Tests there, the others go round the country's Test grounds; no home edge
                    let known = self.data.venues(fmt);
                    homes.retain(|_, h| known.is_some_and(|v| v.venues.contains_key(&venue_key(h.as_str()))));
                    let home = LEAGUES.iter().find(|l| l.code == id).map(|l| l.home);
                    for s in &mut specs {
                        s["nation"] = home.into();
                    }
                    test_kw.insert("use_home".into(), false.into());
                }
                args["match_kw"] = test_kw.into();
                // an ODI or Test season: the same squads and fixtures, in that format's international conditions
                args["comp"] = if fmt == Fmt::T20 { id.into() } else { Value::Null };
                args["year"] = s["year"].clone();
                args["teams"] = specs.into();
                args["home_venues"] = homes.into();
                args["rounds"] = 2.into();
                args["knockout"] = "ipl".into();
            }
            "domestic" => {
                let id = text(p, "cup").unwrap_or("sma");
                let Some(s) = season(self.data.cup_data(), id, text(p, "season")) else {
                    return refuse("Unknown season.");
                };
                (call, total) = ("tournament", cup_matches(&s)?);
                let (l, y) = (s["label"].as_str().unwrap_or(""), s["season"].as_str().unwrap_or(""));
                title = format!("{l} {y} - {} teams", len(&s["teams"]));
                cap = captained(&s)?;
                let (seed, rain) = (args["seed"].take(), args["rain"].take());
                args = cup_args(&s);
                (args["seed"], args["rain"]) = (seed, rain);
                extra["domestic"] = json!({"cup": id, "label": s["label"], "season": s["season"],
                                           "squads": s["squads"], "real": s["real"]});
            }
            "firstclass" => {
                let Some(s) = first_class::season(self.data, text(p, "cup").unwrap_or("cch"), text(p, "season")) else {
                    return refuse("Unknown competition or season.");
                };
                (call, total) = (
                    "firstclass",
                    first_class::match_total(&s).map_err(|e| Fail::Http(500, e))?,
                );
                let (l, y) = (s["label"].as_str().unwrap_or(""), s["season"].as_str().unwrap_or(""));
                title = format!("{l} {y} - {} sides, four-day matches", len(&s["teams"]));
                cap = captained(&s)?;
                args = json!({"season": s, "seed": seed});
            }
            "draft" => {
                let Some(d) = self.the_draft()?.map(|h| &h.it).filter(|d| d.done()) else {
                    return refuse("Finish the draft first.");
                };
                if d.fmt != fmt {
                    return refuse(format!("The squads were drafted for {}.", d.fmt.name().to_uppercase()));
                }
                let (specs, teams, years) = (d.team_specs(), d.teams.clone(), [d.y1, d.y2]);
                extra["draft"] = json!({"teams": d.teams, "user": d.user, "board": d.state()["board"], "years": years});
                let (rounds, groups) = (int_or(p, "rounds", 1)?, int_or(p, "groups", 1)?);
                let ko = text(p, "knockout").unwrap_or("semis");
                league_format(teams.len(), rounds, groups, ko)?;
                let g = (groups > 1).then_some(groups);
                (call, total) = ("tournament", self.count(teams.len(), rounds, g, ko)?);
                not_too_many(total)?;
                title = format!(
                    "Fantasy draft league - {} teams, players from {}-{}{test_words}",
                    teams.len(),
                    years[0],
                    years[1]
                );
                sides = teams;
                args["teams"] = specs.into();
                args["rounds"] = rounds.into();
                args["groups"] = g.into();
                args["knockout"] = ko.into();
                args["match_kw"] = test_kw.into();
            }
            "auction" => {
                let Some(a) = self.the_auction()?.map(|h| &h.it).filter(|a| a.done()) else {
                    return refuse("Finish the auction first.");
                };
                let (n, specs) = (a.teams.len(), a.team_specs());
                let (user, sm) = (a.user.clone(), a.summary());
                title = format!("Auction league - {}, {n} teams{test_words}", a.label);
                extra["draft"] = json!({"teams": sm["teams"], "user": sm["user"], "board": sm["board"], "auction": true,
                                        "purse": sm["purse"]});
                let (mut rounds, mut ko) = (2, "ipl");
                if let Some(comp) = &a.comp {
                    // a real season: its conditions, home grounds and IPL playoffs
                    let homes = a.homes.iter().filter(|(_, h)| truthy(Some(h)));
                    let homes: Map<String, Value> = homes.map(|(t, h)| (t.clone(), h.clone())).collect();
                    let rain = args["rain"].take();
                    args = json!({"fmt": "t20", "comp": comp, "year": a.year, "home_venues": homes, "seed": seed,
                                  "rain": rain});
                } else {
                    if a.fmt != fmt {
                        return refuse(format!("The squads were bought for {}.", a.fmt.name().to_uppercase()));
                    }
                    (rounds, ko) = (int_or(p, "rounds", 1)?, text(p, "knockout").unwrap_or("semis"));
                    league_format(n, rounds, 1, ko)?;
                    args["match_kw"] = test_kw.into();
                }
                (call, total) = ("tournament", self.count(n, rounds, None, ko)?);
                not_too_many(total)?;
                args["teams"] = specs.into();
                args["rounds"] = rounds.into();
                args["knockout"] = ko.into();
                cap = text(p, "captain").map(String::from);
                if cap.is_some() && cap != user {
                    return refuse("You can captain the team you bought for.");
                }
            }
            "career" => {
                let c = career.as_ref().expect("read above");
                if c.phase() != "season" {
                    return refuse("Hold the auction before the season.");
                }
                let alongside = c.background_matches(self.data);
                (call, total) = ("tournament", c.match_total() + alongside);
                let ipl = if alongside > 0 { " and the IPL" } else { "" };
                title = format!("{} - season {}{ipl}", c.name(), c.season_label());
                cap = c.user().filter(|_| truthy(p.get("captain"))).map(String::from);
                extra["career"] = json!({"id": id, "name": c.name(), "season": c.season_label()});
                let rain = args["rain"].take();
                args = c.play_args(self.data);
                args["rain"] = rain;
            }
            "tournament" => {
                let entries = p["teams"].as_array().cloned().unwrap_or_default();
                if entries.len() < 2 {
                    return refuse("Pick at least two teams.");
                }
                self.check_entries(&entries, fmt)?;
                let (rounds, groups) = (int_or(p, "rounds", 1)?, int_or(p, "groups", 1)?);
                let ko = text(p, "knockout").unwrap_or("semis");
                league_format(entries.len(), rounds, groups, ko)?;
                let g = (groups > 1).then_some(groups);
                (call, total) = ("tournament", self.count(entries.len(), rounds, g, ko)?);
                not_too_many(total)?;
                title = format!("Tournament - {} teams{test_words}", entries.len());
                sides = entries.iter().map(label).collect();
                let specs = self.specs(p, &entries, fmt)?;
                let mut homes = Map::new();
                // a Test side's home Tests go round its country's grounds, not to one
                for (e, s) in entries.iter().zip(&specs).filter(|_| !test) {
                    if let (Some(n), Some(h)) = (text(s, "name"), self.home_ground(e, fmt)?) {
                        homes.insert(n.into(), h.into());
                    }
                }
                args["teams"] = specs.into();
                args["home_venues"] = homes.into();
                args["rounds"] = rounds.into();
                args["groups"] = g.into();
                args["knockout"] = ko.into();
                args["match_kw"] = test_kw.into();
            }
            "wtc" => {
                let entries = p["teams"].as_array().cloned().unwrap_or_default();
                let n = entries.len();
                if n < 3 {
                    return refuse("The World Test Championship needs at least three teams.");
                }
                self.check_entries(&entries, fmt)?;
                let tests = int_or(p, "tests", 2)?;
                if !(1..=TESTS_MAX).contains(&tests) {
                    return refuse(format!("A Championship series has 1 to {TESTS_MAX} Tests."));
                }
                // series at home: "" the usual cycle, a number, or "all"
                let home_series = match text(p, "home_series").map(str::trim) {
                    Some("all") => Some(n - 1),
                    Some("") => None,
                    s => {
                        let k = int(p.get("home_series")).filter(|k| *k != 0 || s.is_some());
                        if k.or(s.map(|_| 0)).is_some_and(|k| !(1..n as i64).contains(&k)) {
                            return refuse(format!("With {n} teams each plays 1 to {} series at home.", n - 1));
                        }
                        k.map(|k| k as usize)
                    }
                };
                (call, total) = ("wtc", wtc_match_count(n, tests, home_series));
                not_too_many(total)?;
                title = format!("World Test Championship - {n} teams, {tests}-Test series{test_words}");
                sides = entries.iter().map(label).collect();
                let specs = self.specs(p, &entries, fmt)?;
                args = json!({"teams": specs, "comp": args["comp"], "year": args["year"], "tests": tests,
                              "seed": args["seed"], "home_series": home_series});
                for (k, v) in test_kw {
                    args[k] = v;
                }
            }
            "" => return refuse("Unknown mode."),
            _ => return refuse("This mode needs the Python server for now (python web_ui.py)."),
        }
        if !sides.is_empty() && p.get("captain_i").is_some_and(|c| *c != "") {
            let i = int(p.get("captain_i")).and_then(|i| usize::try_from(i).ok());
            let Some(t) = i.and_then(|i| sides.get(i)) else {
                return refuse("Choose a team from this run to captain.");
            };
            cap = Some(t.clone());
        }
        let opponents = text(p, "opponents").unwrap_or("expert");
        let one = match &cap {
            Some(c) => self.one_man(p, c, test)?,
            None => None,
        };
        let (mut player, mut mine) = (Value::Null, Value::Null);
        if let Some(c) = &cap {
            let manual: Vec<&str> = match p["manual"].as_array() {
                Some(m) => KINDS.into_iter().filter(|k| m.iter().any(|x| x == k)).collect(),
                None => KINDS.into_iter().filter(|k| !["ball", "catch"].contains(k)).collect(),
            };
            // ready: the 3D view shows a shot's result without waiting
            args["control"] = json!({c: {"manual": manual, "ready": true}});
            if let Some((id, name, made)) = one {
                // the person is one man of the side, not its captain
                title += &format!(" - you are {name} ({c})");
                let more: &[&str] = if total > 1 { &["result"] } else { &[] };
                let kinds: Vec<&str> = ["ball", "catch"].iter().chain(more).copied().collect();
                args["control"] = json!({c: {"player": id, "manual": kinds, "ready": true}});
                if made.is_object() {
                    with_mine(&mut args, c, &id);
                    mine = json!({"id": id, "fmt": fmt.name(), "rec": made["rec"], "look": made["look"]});
                }
                player = json!({"id": id, "name": name});
            } else {
                title += &format!(" - you captain {c}");
            }
            // every other side captained at the chosen level (engine/judge.py AllBut)
            if ["average", "easy"].contains(&opponents) {
                let all = [
                    &args["teams"],
                    &args["plate"]["teams"],
                    &args["season"]["teams"],
                    &json!([args["team_a"], args["team_b"]]),
                ]
                .into_iter()
                .flat_map(names)
                .filter(|t| t != c)
                .map(|t| (t.to_string(), opponents.into()))
                .collect::<Map<String, Value>>();
                args["skill"] = all.into();
            }
        }
        let record = json!({"engine": engine(), "call": call, "args": args, "mode": mode, "title": title,
            "total": total, "captain": cap, "opponents": opponents, "extra": extra,
            "player": player, "mine": mine,
            "career": career.is_some().then(|| safe(id))});
        self.host.put(RUNNING, record.to_string());
        self.host.remove(ANSWERS);
        self.begin(record, Vec::new(), career.take());
        Ok(json!({"ok": true}))
    }

    fn count(&self, n: usize, rounds: i64, groups: Option<i64>, ko: &str) -> Reply<i64> {
        let g = groups.map(Value::from);
        match_count(n, rounds, g.as_ref(), ko, None, None).map_err(|e| Fail::Http(400, e))
    }

    /// The entries as the engine takes them. "squad_size" (Classic): the most-capped so many of the period, "" for
    /// everyone.
    fn specs(&mut self, p: &Value, entries: &[Value], fmt: Fmt) -> Reply<Vec<Value>> {
        let size = match p.get("squad_size") {
            None => Some(SQUAD_SIZE),
            Some(_) => match int_or(p, "squad_size", 0)? {
                0 => None,
                n => Some(n.max(0) as usize),
            },
        };
        let years = text(p, "years_mode")
            .filter(|y| ["blend", "only"].contains(y))
            .unwrap_or("blend");
        entries.iter().map(|e| self.team_spec(e, fmt, size, years)).collect()
    }

    fn begin(&mut self, record: Value, answers: Vec<Value>, career: Option<AnyCareer>) {
        let now = self.host.now();
        let start = match record["call"].as_str() {
            Some("series") => start_series,
            Some("wtc") => start_wtc,
            Some("firstclass") => first_class::start_first_class,
            _ => start_tournament,
        };
        let mine = &record["mine"];
        let play = start(self.data, &record["args"]).and_then(|mut play| {
            play.report_matches(true);
            if let Some((id, fmt)) = text(mine, "id").zip(text(mine, "fmt").and_then(Fmt::parse)) {
                let men = vec![engine_player(self.data, mine, fmt, id)?];
                play.resume(Resumed {
                    men,
                    ..Resumed::default()
                });
            }
            Ok(play)
        });
        let mut job = Job::new(record, answers, career, now);
        match play {
            Ok(play) => {
                job.play = Some(Game::Run(play));
                job.note_captain();
            }
            Err(e) => {
                job.fail(friendly(&e), e, now);
                self.forget();
            }
        }
        self.job = Some(job);
    }

    /// Read the looks kept, and go on with the run the host was closed on, if there is one and this engine plays it the
    /// same. The host calls it once, at the start.
    pub fn resume(&mut self) {
        self.load_looks();
        self.resuming = true;
        self.go_on().ok(); // a text it needs first: with the first call
    }

    /// Go on with the run the host was closed on.
    pub(crate) fn go_on(&mut self) -> Reply<()> {
        if let Some(record) = self.kept_json(RUNNING)?.filter(|r| r["call"] == LIFE) {
            let answers = self.kept_json(ANSWERS)?;
            let answers = answers.and_then(|a| a.as_array().cloned()).unwrap_or_default();
            if record["engine"] != engine() || !self.live(record, answers)? {
                self.forget();
            }
        } else if let Some(record) = self.kept_json(RUNNING)? {
            let answers = self
                .kept_json(ANSWERS)?
                .and_then(|a| a.as_array().cloned())
                .unwrap_or_default();
            let career = match record["career"].as_str() {
                Some(id) => self.load_career(id)?,
                None => None,
            };
            if record["engine"] == engine() && career.is_some() == record["career"].is_string() {
                self.begin(record, answers, career);
            } else {
                self.forget();
            }
        }
        self.resuming = false;
        Ok(())
    }

    /// No run is on any more.
    pub(crate) fn forget(&mut self) {
        self.host.remove(RUNNING);
        self.host.remove(ANSWERS);
    }

    /// Take the run one step on: to the next question, the end of a match, or its end. False: nothing to do until
    /// something is asked of the app.
    pub fn work(&mut self) -> bool {
        let Some(job) = self
            .job
            .as_mut()
            .filter(|j| j.status == "running" && j.pending.is_none())
        else {
            return false;
        };
        let Some(play) = job.play.as_mut() else { return false };
        let answers: Vec<Answer> = job.answer.take().into_iter().collect();
        let data = self.data;
        let step = catch_unwind(AssertUnwindSafe(|| play.step(data, answers)));
        match step {
            Ok(Ok(Came::Ask(questions))) => {
                job.asked += 1;
                let mut q = questions.into_iter().next().map_or(Value::Null, |q| q.q);
                if q["kind"] == "result" {
                    job.last_card = play.run().last_card();
                }
                if let Some(a) = job.replay.pop_front() {
                    job.answer = Some(serde_json::from_value(a).unwrap_or_default());
                } else {
                    q["id"] = job.asked.into();
                    let career = job.career.as_ref().map(AnyCareer::stats);
                    if let Some(x) = job.book.as_ref().and_then(|b| b.numbers(&q, career)) {
                        q["so_far"] = x;
                    }
                    q["context"] = play.run().context();
                    (q["seconds"], q["deadline"]) = (Value::Null, Value::Null);
                    job.pending = Some(q);
                }
                job.note_captain();
            }
            Ok(Ok(Came::Played(card, his))) => {
                if let Game::Life(x) = play {
                    x.keep(&mut self.host, self.data, &mut job.record, &card, his);
                    if !x.ahead {
                        job.done = x.playing.cards.len() as i64;
                    }
                    if his {
                        job.answers.clear();
                    }
                } else {
                    job.done += 1;
                }
                if job.captain.is_some() && job.ipl.is_none() {
                    if let Some(b) = job.book.as_mut() {
                        b.add(&card);
                    }
                    job.last_card = Some(card);
                }
                job.note_captain();
            }
            Ok(Ok(Came::On)) => (),
            Ok(Ok(Came::There)) => self.there(),
            Ok(Ok(Came::Done(Ok(res)))) => self.finish(res),
            Ok(Ok(Came::Done(Err(e))) | Err(e)) => {
                job.fail(friendly(&e), e, self.host.now());
                self.forget();
            }
            Err(panic) => {
                let what = panic.downcast_ref::<String>().cloned();
                let what = what.or_else(|| panic.downcast_ref::<&str>().map(|s| s.to_string()));
                job.fail(inside(), what.unwrap_or_default(), self.host.now());
                self.forget();
            }
        }
        self.working()
    }

    /// Is there anything for `work` to do?
    pub fn working(&self) -> bool {
        self.job
            .as_ref()
            .is_some_and(|j| j.status == "running" && j.pending.is_none())
    }

    /// The results of a finished run.
    fn finish(&mut self, res: Value) {
        let Some(mut job) = self.job.take() else { return };
        let went = match job.ipl.take() {
            Some(x) => self.finish_ipl(&mut job, x, res),
            None => self.finish_run(&mut job, res),
        };
        if let Err(e) = went {
            job.fail(friendly(&e), e, self.host.now());
        }
        if job.status != "running" {
            self.forget();
        }
        self.job = Some(job);
    }

    /// Kept as the last run, for the pages, and a career's season in its career.
    fn finish_run(&mut self, job: &mut Job, mut res: Value) -> Result<(), String> {
        for (k, v) in job.record["extra"].as_object().into_iter().flatten() {
            res[k] = v.clone();
        }
        res["title"] = job.title.clone().into();
        res["mode"] = job.record["mode"].clone();
        // so that "Save this run" saves this one
        let ms = (self.host.now() * 1000.0) as i64;
        res["run_id"] = format!("{:012x}", (ms << 8 ^ self.host.new_seed()) & 0xffff_ffff_ffff).into();
        let mut cards = res["matches"].as_array().cloned().unwrap_or_default();
        for (key, seen) in &job.seen {
            for c in cards.iter_mut().filter(|c| match_key(c) == *key) {
                take_seen_card(c, seen);
            }
        }
        if let Some(t) = &job.captain {
            let mut r = season_report(&cards, t);
            if truthy(Some(&r)) {
                r["opponents"] = job.record["opponents"].clone();
            }
            res["captaincy"] = r;
        }
        res["matches"] = cards.into();
        augment(&mut res);
        let (Some(mut c), Some(id)) = (job.career.take(), job.career_id().map(String::from)) else {
            self.keep("last/", res);
            self.squads_played(job.record["mode"].as_str().unwrap_or(""));
            job.end("done", self.host.now());
            return Ok(());
        };
        let label = safe(&c.season_label());
        c.record(self.data, &res, Some(&format!("career/{id}/{label}")));
        self.keep("last/", res);
        let dir = format!("careers/{id}/seasons/{label}/");
        self.host.remove(&dir);
        self.host.copy("last/", &dir);
        // the IPL alongside a state career: its auction and season, unwatched
        if let Some(x) = c.ipl_season(self.data)? {
            let mut args = x.args.clone();
            args["rain"] = job.record["args"]["rain"].clone();
            let mut play = start_tournament(self.data, &args)?;
            play.report_matches(true);
            (job.play, job.ipl, job.career) = (Some(Game::Run(play)), Some(x), Some(c));
            return Ok(());
        }
        self.next_season(job, c, &id);
        Ok(())
    }

    fn finish_ipl(&mut self, job: &mut Job, x: IplSeason, mut res: Value) -> Result<(), String> {
        let (Some(mut c), Some(id)) = (job.career.take(), job.career_id().map(String::from)) else {
            return Ok(());
        };
        let label = c.ipl_label(self.data).unwrap_or_default();
        let folder = safe(&format!("IPL-{label}"));
        c.ipl_played(self.data, x, &res, Some(&format!("career/{id}/{folder}")));
        res["title"] = format!("{} - IPL {label}", c.name()).into();
        res["mode"] = "career".into();
        res["career"] = json!({"id": id, "name": c.name(), "season": format!("IPL {label}")});
        augment(&mut res);
        self.keep(&format!("careers/{id}/seasons/{folder}/"), res);
        self.next_season(job, c, &id);
        Ok(())
    }

    /// A year passes in the career whose season is over.
    fn next_season(&mut self, job: &mut Job, mut c: AnyCareer, id: &str) {
        c.advance(self.data);
        self.save_career(id, &c);
        job.end("done", self.host.now());
    }

    /// Results under a folder: summary.json and a card a match.
    fn keep(&mut self, dir: &str, mut res: Value) {
        let cards = res.as_object_mut().and_then(|r| r.shift_remove("matches"));
        self.host.remove(dir);
        for c in cards.as_ref().and_then(Value::as_array).into_iter().flatten() {
            let key = format!("{dir}matches/{:03}.json", c["match_no"].as_i64().unwrap_or(0));
            self.host.put(&key, c.to_string());
        }
        self.host.put(&format!("{dir}summary.json"), res.to_string());
    }

    /// GET /api/status: the run, and the auction or draft that waits.
    pub(crate) fn status(&mut self) -> Reply<Value> {
        let job = self.job.as_ref().map(|j| j.to_value(self.host.now()));
        let mut d = job.unwrap_or_else(|| json!({"status": "idle"}));
        d["waiting"] = self.waiting()?;
        Ok(d)
    }

    /// POST /api/stop
    pub(crate) fn stop(&mut self) -> Value {
        // in the IPL alongside a career's season too: that season is then still to be played
        if let Some(job) = self.job.as_mut().filter(|j| j.status == "running") {
            job.end("stopped", self.host.now());
            self.forget();
        }
        json!({"ok": true})
    }

    /// POST /api/decide: the captain's answer to the open question: {id, choice (null = the computer's), auto:
    /// {kind: bool}, skip: "innings" | "match" | "all"}.
    pub(crate) fn decide(&mut self, p: &Value) -> Reply<Value> {
        let job = self
            .job
            .as_mut()
            .filter(|j| j.status == "running" && j.captain.is_some());
        let Some(job) = job else {
            return Err(Fail::Http(409, "No match is waiting for a decision.".into()));
        };
        let id = int(p.get("id")).unwrap_or(0);
        if job.pending.as_ref().is_none_or(|q| q["id"] != id) {
            return Err(Fail::Http(409, "That decision has already been made.".into()));
        }
        let auto = p["auto"].as_object().into_iter().flatten();
        let auto: Map<String, Value> = auto.map(|(k, v)| (k.clone(), truthy(Some(v)).into())).collect();
        let a = json!({"choice": p["choice"], "auto": auto, "skip": text(p, "skip")});
        job.answers.push(a.clone());
        self.host.put(ANSWERS, json!(job.answers).to_string());
        job.answer = serde_json::from_value(a).ok();
        job.pending = None;
        self.work(); // so the next status already knows what was handed over
        Ok(json!({"ok": true}))
    }

    /// GET /api/captain/card: the full card of the match just finished, while its result waits.
    pub(crate) fn captain_card(&self) -> Reply<Value> {
        match self.job.as_ref().and_then(|j| j.last_card.as_ref()) {
            Some(card) => payload(card),
            None => Err(Fail::Http(404, "No finished match to show yet.".into())),
        }
    }

    /// POST /api/seen: what the person watched of a match's last balls ({key, seen}), kept on its scorecard.
    pub(crate) fn seen(&mut self, p: &Value) -> Reply<Value> {
        let (Some(key), Some(_)) = (text(p, "key"), p["seen"].as_array()) else {
            return refuse("Nothing to keep.");
        };
        // the saved results first: fetching them may take a second try
        let mut found = None;
        for k in self.host.keys("last/matches/").into_iter().rev() {
            if let Some(card) = self.kept_json(&k)?.filter(|c| match_key(c) == key) {
                found = Some((k, card));
                break;
            }
        }
        let mut kept = 0;
        if let Some((k, mut card)) = found
            && take_seen_card(&mut card, &p["seen"])
        {
            self.host.put(&k, card.to_string());
            kept += 1;
        }
        if let Some(job) = self.job.as_mut()
            && let Some(card) = job.last_card.as_mut().filter(|c| match_key(c) == key)
            && take_seen_card(Arc::make_mut(card), &p["seen"])
        {
            job.seen.push((key.into(), p["seen"].clone()));
            kept += 1;
        }
        Ok(json!({"ok": true, "kept": kept}))
    }

    /// GET /api/match/<n>
    pub(crate) fn match_card(&self, n: i64, run: Option<&str>) -> Reply<Value> {
        let key = format!("{}matches/{n:03}.json", self.run_dir(run)?);
        match self.kept_json(&key)? {
            Some(card) => payload(&card),
            None => Err(Fail::Http(404, "Not found".into())),
        }
    }

    /// GET /api/results
    pub(crate) fn results(&self, run: Option<&str>) -> Reply<String> {
        match self.kept(&format!("{}summary.json", self.run_dir(run)?))? {
            Some(t) => Ok(t),
            None => Err(Fail::Http(404, "No results yet - run a simulation first.".into())),
        }
    }
}
