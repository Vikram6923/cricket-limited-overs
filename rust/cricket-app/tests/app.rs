//! What scripts/rust_app.py cannot compare with the Python server: the modes there are not, the kept files, a run that
//! goes on after the app was closed, and the clock.

use cricket_app::{Counter, Host, Shelf};
use cricket_core::data::{Data, Source};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

struct Dir(PathBuf);

impl Source for Dir {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        std::fs::read(self.0.join(path)).ok()
    }
}

fn data() -> &'static Data {
    static D: OnceLock<Data> = OnceLock::new();
    D.get_or_init(|| Data::new(Dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data"))))
}

/// A browser: the engine's counter and what it was told to keep.
struct Browser {
    app: Counter,
    kept: BTreeMap<String, String>,
    more: bool,
    /// what the outside gives for a random number
    seed: i64,
}

impl Browser {
    fn open(kept: BTreeMap<String, String>) -> Browser {
        let mut b = Browser {
            app: Counter::new(data()),
            kept,
            more: false,
            seed: 77,
        };
        let small = b.kept.iter().filter(|(k, _)| cricket_app::small(k));
        let texts: serde_json::Map<String, Value> = small.map(|(k, t)| (k.clone(), t.clone().into())).collect();
        let keys: Vec<&String> = b.kept.keys().collect();
        let m = json!({"op": "start", "keys": keys, "texts": texts});
        b.send(m);
        b
    }

    fn send(&mut self, mut m: Value) -> Value {
        (m["now"], m["tz"], m["seed"]) = (1_766_360_000.5.into(), 330.into(), self.seed.into());
        let r: Value = serde_json::from_str(&self.app.message(&m.to_string())).unwrap();
        for c in r["changes"].as_array().unwrap() {
            let s = |i: usize| c[i].as_str().unwrap().to_string();
            match c[0].as_str().unwrap() {
                "put" => {
                    self.kept.insert(s(1), s(2));
                }
                "remove" => self.kept.retain(|k, _| !k.starts_with(&s(1))),
                _ => {
                    let from = self.kept.clone().into_iter().filter(|(k, _)| k.starts_with(&s(1)));
                    self.kept.extend(from.map(|(k, t)| (s(2) + &k[s(1).len()..], t)));
                }
            }
        }
        self.more = r["more"] == true;
        r
    }

    fn call(&mut self, url: &str, body: Option<Value>) -> (i64, Value) {
        let method = if body.is_some() { "POST" } else { "GET" };
        let text = body.map(|b| b.to_string()).unwrap_or_default();
        loop {
            let r = self.send(json!({"op": "call", "method": method, "url": url, "body": text}));
            let body = r["body"].as_str().unwrap();
            if r["status"] != 0 {
                return (r["status"].as_i64().unwrap(), serde_json::from_str(body).unwrap());
            }
            let text = self.kept[body].clone();
            self.send(json!({"op": "text", "key": body, "text": text}));
        }
    }

    fn settle(&mut self) -> Value {
        while self.more {
            self.send(json!({"op": "work"}));
        }
        self.call("/api/status", None).1
    }

    /// Answer the open questions as the computer would, n of them at most.
    fn answer(&mut self, n: usize) -> Value {
        let mut st = self.settle();
        for _ in 0..n {
            let id = st["captain"]["pending"]["id"].clone();
            if id.is_null() {
                break;
            }
            assert_eq!(self.call("/api/decide", Some(json!({"id": id}))).0, 200);
            st = self.settle();
        }
        st
    }
}

fn series() -> Value {
    json!({"mode": "series", "fmt": "t20", "comp": "t20i_full", "year": 2024, "team1": "India T20 2024",
           "team2": "Australia T20 2024", "matches": 2, "seed": "4", "captain_i": 0})
}

#[test]
fn what_is_not_here_says_so() {
    let mut b = Browser::open(BTreeMap::new());
    let meta = b.call("/api/meta?quick=1", None).1;
    let modes: Vec<&str> = meta["modes"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert!(modes.contains(&"series") && modes.contains(&"career") && !modes.contains(&"mp"));
    assert!(meta["formats"].get("test").is_some());
    for (url, body) in [
        ("/api/run", json!({"mode": "mp", "fmt": "t20"})),
        ("/api/room/new", json!({})),
    ] {
        let (status, e) = b.call(url, Some(body));
        assert!(
            status == 400 && e["error"].as_str().unwrap().contains("Python server"),
            "{e}"
        );
    }
    assert_eq!(b.call("/api/career/new", Some(json!({}))).0, 400);
    assert_eq!(b.call("/api/players?fmt=t10", None).0, 400);
}

#[test]
fn a_run_goes_on_where_it_was() {
    let mut b = Browser::open(BTreeMap::new());
    assert_eq!(b.call("/api/run", Some(series())).0, 200);
    let st = b.answer(usize::MAX);
    assert_eq!((&st["status"], &st["done"]), (&json!("done"), &json!(2)));
    assert!(!b.kept.contains_key("running.json"));
    let whole = b.call("/api/results", None).1;

    let mut b = Browser::open(BTreeMap::new());
    b.call("/api/run", Some(series()));
    let mut asked = b.answer(30);
    let mut b = Browser::open(b.kept); // closed and opened again, in the second innings or the second match
    let mut again = b.settle();
    for s in [&mut asked, &mut again] {
        s["elapsed"] = Value::Null;
    }
    assert_eq!(asked, again);
    assert_eq!(b.answer(usize::MAX)["status"], "done");
    assert_eq!(whole, b.call("/api/results", None).1);
}

#[test]
fn a_run_of_another_engine_is_dropped() {
    let mut b = Browser::open(BTreeMap::new());
    b.call("/api/run", Some(series()));
    b.answer(3);
    let mut kept = b.kept;
    let mut run: Value = serde_json::from_str(&kept["running.json"]).unwrap();
    run["engine"] = "older".into();
    kept.insert("running.json".into(), run.to_string());
    let mut b = Browser::open(kept);
    assert_eq!(b.settle()["status"], "idle");
    assert!(!b.kept.contains_key("running.json"));
}

#[test]
fn stopping_keeps_the_last_results() {
    let mut b = Browser::open(BTreeMap::new());
    let mut one = series();
    one["matches"] = 1.into();
    b.call("/api/run", Some(one));
    b.answer(usize::MAX);
    let last = b.kept["last/summary.json"].clone();
    b.call("/api/run", Some(series()));
    b.answer(2);
    b.call("/api/stop", Some(json!({})));
    assert_eq!(b.settle()["status"], "stopped");
    assert_eq!(b.kept["last/summary.json"], last);
    assert!(!b.kept.contains_key("running.json"));
}

/// A draft, and a career whose auction and season are left half-way: all go on after the app is opened again.
#[test]
fn drafts_auctions_and_careers_go_on() {
    let mut b = Browser::open(BTreeMap::new());
    let start = json!({"fmt": "t20", "y1": 2012, "y2": 2016, "teams": ["A", "B", "C"], "user": "B"});
    assert_eq!(b.call("/api/draft/start", Some(start)).0, 200);
    let picked = b.call("/api/draft/pick", Some(json!({"auto": true}))).1;
    let mut b = Browser::open(b.kept);
    assert_eq!(b.call("/api/draft", None).1["state"], picked["state"]);
    b.call("/api/draft/pick", Some(json!({"auto": "rest"})));
    let mut b = Browser::open(b.kept);
    assert_eq!(b.call("/api/draft", None).1["state"]["done"], true);

    let new = json!({"league": "mlc", "season": "2023", "user": "MI New York", "seed": 3});
    let (status, c) = b.call("/api/career/new", Some(new));
    assert_eq!(status, 200, "{c}");
    let id = c["id"].as_str().unwrap().to_string();
    assert!(id.starts_with("mlc-2023-20251222-0503"), "{id}");
    let url = format!("/api/career?id={id}");
    let season = json!({"mode": "career", "career": id, "captain": true, "manual": ["toss", "bowler"], "seed": 1});
    assert_eq!(b.call("/api/run", Some(season.clone())).0, 200);
    b.answer(20);
    assert_eq!(b.call("/api/career/delete", Some(json!({"id": id}))).0, 409);
    let mut b = Browser::open(b.kept);
    assert_eq!(b.call("/api/status", None).1["status"], "running");
    assert_eq!(b.answer(usize::MAX)["status"], "done");
    let c = b.call(&url, None).1;
    assert_eq!(
        (&c["state"]["phase"], &c["careers"][0]["played"]),
        (&json!("auction"), &json!(1))
    );
    assert_eq!(b.call(&format!("/api/results?run=career/{id}/2023"), None).0, 200);

    // the auction: some answers, closed, opened again, finished
    assert_eq!(b.call("/api/run", Some(season)).0, 400);
    b.call("/api/career/auction", Some(json!({"id": id})));
    let sofar = b.call("/api/auction/act", Some(json!({"auto": "set"}))).1;
    let mut b = Browser::open(b.kept);
    assert_eq!(b.call("/api/auction", None).1["state"], sofar["state"]);
    assert_eq!(b.call("/api/career/auction_done", Some(json!({"id": id}))).0, 400);
    b.call("/api/auction/act", Some(json!({"auto": "all"})));
    for _ in 0..200 {
        let q = b.call("/api/auction", None).1["state"]["question"].clone();
        if q.is_null() {
            break;
        }
        let ids = if q["suggested"].is_array() {
            q["suggested"].clone()
        } else {
            json!([])
        };
        b.call("/api/auction/act", Some(json!({"answer": {"ids": ids}})));
    }
    let (status, c) = b.call("/api/career/auction_done", Some(json!({"id": id})));
    assert_eq!((status, &c["state"]["phase"]), (200, &json!("season")), "{c}");
    b.call("/api/career/delete", Some(json!({"id": id})));
    assert!(!b.kept.keys().any(|k| k.starts_with("careers/")));
}

/// Stopped in the IPL alongside a state's season: the career is where it was before that season, which can be played again.
#[test]
fn stopping_the_ipl_alongside() {
    let mut b = Browser::open(BTreeMap::new());
    let new = json!({"league": "sma", "season": "2025-26", "user": "Kerala", "seed": 3, "ipl": true});
    let (status, c) = b.call("/api/career/new", Some(new));
    assert_eq!(status, 200, "{c}");
    let id = c["id"].as_str().unwrap().to_string();
    let run = json!({"mode": "career", "career": id, "seed": 1});
    assert_eq!(b.call("/api/run", Some(run.clone())).0, 200);
    while b.more && !b.kept.keys().any(|k| k.contains("/seasons/")) {
        b.send(json!({"op": "work"}));
    }
    b.send(json!({"op": "work"}));
    b.call("/api/stop", Some(json!({})));
    assert_eq!(b.settle()["status"], "stopped");
    let now = b.call(&format!("/api/career?id={id}"), None).1;
    assert_eq!(now["state"], c["state"]);
    assert_eq!(b.call("/api/run", Some(run)).0, 200);
    assert_eq!(b.settle()["status"], "done");
}

/// A career as one player, closed in the middle of a match of his: the match goes on, and what was played is kept.
#[test]
fn a_players_career_goes_on() {
    let mut b = Browser::open(BTreeMap::new());
    let all = b.call("/api/pc", None).1;
    assert_eq!(
        (all["nations"].as_array().unwrap().len(), &all["skip"]),
        (9, &json!(false))
    );
    let form = json!({"name": "Arjun Test", "type": "opener", "hand": "left", "arm": "right", "state": "Kerala",
                      "points": {"power": 10, "rotation": 10}, "seed": 12, "difficulty": "easy"});
    for (field, bad) in [("difficulty", "nonsense"), ("season", "1999-00"), ("nation", "Mars")] {
        let mut form = form.clone();
        form[field] = bad.into();
        assert_eq!(b.call("/api/pc/new", Some(form)).0, 400, "{field}");
    }
    let (status, c) = b.call("/api/pc/new", Some(form));
    assert_eq!(status, 200, "{c}");
    assert_eq!(c["state"]["difficulty"], "easy");
    let id = c["id"].as_str().unwrap().to_string();
    assert!(id.starts_with("player-20251222-050320-"), "{id}");
    assert_eq!(b.call("/api/careers", None).1, json!([])); // it is not one of the league careers
    let url = format!("/api/pc?id={id}");
    let mut state = c["state"].clone();
    for _ in 0..20 {
        if state["todo"]["kind"] == "comp" {
            break;
        }
        let (status, c) = b.call("/api/pc/answer", Some(json!({"id": id, "choice": 0, "focus": "all"})));
        assert_eq!(status, 200, "{c}");
        state = c["state"].clone();
    }
    assert!(state["todo"]["next"]["opp"].is_string(), "{}", state["todo"]);

    let play = |how: &str| Some(json!({"id": id, "how": how}));
    assert_eq!(b.call("/api/pc/play", play("play")).0, 200);
    let mut asked = b.answer(4);
    assert_eq!(asked["captain"]["player"]["name"], "Arjun Test");
    assert_eq!(asked["player_career"], id.as_str());
    assert_eq!(b.call("/api/pc/delete", play("")).0, 409);
    let mut b = Browser::open(b.kept);
    b.call("/api/status", None); // the page's first look reads the career, and then the match goes on
    let mut again = b.settle();
    for s in [&mut asked, &mut again] {
        s["elapsed"] = Value::Null;
    }
    assert_eq!(asked, again);
    assert_eq!(b.answer(usize::MAX)["status"], "done");
    let one = b.call(&url, None).1["state"].clone();
    assert_eq!(one["totals"]["district"]["m"], 1, "{}", one["totals"]);

    // a match watched, stopped before it ends, and then the rest of it all
    b.call("/api/pc/play", play("rest"));
    b.send(json!({"op": "work"}));
    b.call("/api/stop", Some(json!({})));
    assert_eq!(b.settle()["status"], "stopped");
    let mut b = Browser::open(b.kept);
    b.call("/api/pc/play", play("rest"));
    assert_eq!(b.settle()["status"], "done");
    let over = b.call(&url, None).1["state"].clone();
    assert_ne!(over["todo"]["step"], one["todo"]["step"]);
    let card = format!("/api/pc/card?id={id}&comp=district&no=1");
    assert_eq!(b.call(&card, None).0, 200);

    // the best players of the competition that is over are kept, he among them, and come from its cards if they are not
    let awards = format!("/api/pc/awards?id={id}");
    let list = b.call(&awards, None).1;
    assert_eq!(
        (list["awards"].as_array().unwrap().len(), &list["awards"][0]["n"]),
        (1, &json!(1)),
        "{list}"
    );
    let best = b.call(&format!("{awards}&n=1"), None).1;
    assert!(best["batting"].as_array().unwrap().iter().any(|r| r["id"] == "me"));
    assert_eq!(b.call(&format!("{awards}&n=2"), None).0, 404);
    b.kept.retain(|k, _| !k.contains("/awards/"));
    let mut b = Browser::open(b.kept);
    assert_eq!(b.call(&awards, None).1, list);
    assert_eq!(b.call(&format!("{awards}&n=1"), None).1, best);
    let world = b.call(&format!("/api/pc?world={id}"), None).1;
    assert!(world["world_sides"].as_array().unwrap().contains(&json!("Kerala")));
    assert_eq!(b.call("/api/pc/delete", play("")).0, 200);
    assert!(!b.kept.keys().any(|k| k.starts_with("careers/")));
}

/// A player the person made plays a match, which goes on after the app was closed.
#[test]
fn a_player_of_his_own() {
    let mut b = Browser::open(BTreeMap::new());
    let form = json!({"name": "Arjun Test", "type": "opener", "level": 80, "look": {"skin": "#a1b2c3"}});
    assert_eq!(b.call("/api/mine", Some(form.clone())).1["id"], "mine-1");
    let mut run = series();
    (run["player"], run["matches"]) = ("mine-1".into(), 1.into());
    assert_eq!(b.call("/api/run", Some(run)).0, 200);
    b.answer(6);
    b.call("/api/mine/delete", Some(json!({"id": "mine-1"})));
    let mut b = Browser::open(b.kept); // he is in the match, whatever became of him since
    let st = b.answer(usize::MAX);
    assert_eq!(st["status"], "done", "{st}");
    assert!(
        st["title"]
            .as_str()
            .unwrap()
            .ends_with("you are Arjun Test (India T20 2024)")
    );
    let card = b.call("/api/match/1", None).1["card"].to_string();
    assert!(card.contains("Arjun Test"));
    for _ in 0..30 {
        assert_eq!(b.call("/api/mine", Some(form.clone())).0, 200);
    }
    assert_eq!(b.call("/api/mine", Some(form)).0, 400);
}

/// A side bought at an auction keeps its ground and its overseas limit when it is changed, and a replay code that is no
/// number is refused.
#[test]
fn a_changed_franchise_and_a_wrong_code() {
    let mut b = Browser::open(BTreeMap::new());
    let mut teams = b.call("/api/teams", None).1;
    let ids: Vec<Value> = (0..14).map(|i| teams[2]["players"][i]["id"].clone()).collect();
    teams[2]["overseas"] = ids[..4].into();
    (teams[2]["max_overseas"], teams[2]["home_venue"]) = (4.into(), "Eden Gardens".into());
    b.kept.insert("teams.json".into(), teams.to_string());
    let mut b = Browser::open(b.kept);
    let new = json!({"name": "City", "replace": teams[2]["name"],
                     "players": teams[2]["players"].as_array().unwrap()[2..14]});
    let (status, r) = b.call("/api/team", Some(new));
    assert_eq!(status, 200, "{r}");
    let city = r["teams"].as_array().unwrap().last().unwrap();
    assert_eq!(city["overseas"], Value::from(ids[2..4].to_vec()));
    assert_eq!(
        (&city["max_overseas"], &city["home_venue"]),
        (&json!(4), &json!("Eden Gardens"))
    );

    for code in [json!("x"), json!("1.5"), json!(1.5)] {
        let mut run = series();
        run["seed"] = code;
        let (status, r) = b.call("/api/run", Some(run));
        assert_eq!(status, 400);
        assert!(r["error"].as_str().unwrap().starts_with("The replay code"), "{r}");
    }
}

/// A prepared pitch, results that are saved only while they are the last ones, and teams that are kept from the first of
/// one's own.
#[test]
fn the_pitch_the_results_and_the_teams() {
    let mut b = Browser::open(BTreeMap::new());
    let mut run = series();
    (run["captain_i"], run["matches"], run["surface"]) = (Value::Null, 1.into(), "green".into());
    run.as_object_mut().unwrap().remove("captain_i");
    let mut ids = Vec::new();
    for _ in 0..2 {
        assert_eq!(b.call("/api/run", Some(run.clone())).0, 200);
        assert_eq!(b.settle()["status"], "done");
        ids.push(b.call("/api/results", None).1["run_id"].clone());
        b.seed += 1;
    }
    let card = b.call("/api/match/1", None).1["card"].clone();
    assert!(card.to_string().contains("green with help for seamers"));
    assert_ne!(ids[0], ids[1]);
    for (id, status) in [(&ids[0], 409), (&ids[1], 200)] {
        assert_eq!(
            b.call("/api/saved", Some(json!({"name": "One", "run_id": id}))).0,
            status
        );
    }

    assert!(!b.kept.contains_key("teams.json"));
    let teams = b.call("/api/teams", None).1;
    let name = teams[0]["name"].clone();
    assert_eq!(b.call("/api/team/delete", Some(json!({"name": name}))).0, 200);
    let mut b = Browser::open(b.kept);
    assert_ne!(
        b.call("/api/teams", None).1[0]["name"],
        name,
        "a default team that is gone stays gone"
    );
    for body in [json!([]), json!("x")] {
        assert_eq!(b.call("/api/team", Some(body)).0, 400);
    }
}

/// A draft waits for its next pick, then for its league, and for nothing when that is played.
#[test]
fn a_draft_waits() {
    let mut b = Browser::open(BTreeMap::new());
    let new = json!({"fmt": "t20", "y1": 2010, "y2": 2016, "teams": ["A", "B"], "user": "A", "seed": 1});
    assert_eq!(b.call("/api/draft/start", Some(new)).0, 200);
    let mut b = Browser::open(b.kept);
    let w = b.call("/api/status", None).1["waiting"].clone();
    assert_eq!(
        (&w["kind"], &w["done"], &w["team"]),
        (&json!("draft"), &json!(false), &json!("A"))
    );
    b.call("/api/draft/pick", Some(json!({"auto": "rest"})));
    assert_eq!(b.call("/api/status", None).1["waiting"]["done"], true);
    let run = json!({"mode": "draft", "fmt": "t20", "comp": "t20i_full", "year": 2024, "knockout": "none", "seed": 1});
    assert_eq!(b.call("/api/run", Some(run)).0, 200);
    assert_eq!(b.settle()["status"], "done");
    let mut b = Browser::open(b.kept);
    assert_eq!(b.call("/api/status", None).1["waiting"], Value::Null);
}

#[test]
fn local_times() {
    let mut b = Browser::open(BTreeMap::new());
    assert_eq!(
        b.call("/api/status", None).1,
        json!({"status": "idle", "waiting": null})
    );
    let s = Shelf::default(); // UTC
    for (t, want) in [
        (0.0, "1970-01-01 00:00"),
        (951_782_399.0, "2000-02-28 23:59"),
        (951_782_400.0, "2000-02-29 00:00"),
        (1_766_360_000.0, "2025-12-21 23:33"),
        (4_102_444_800.0, "2100-01-01 00:00"),
    ] {
        assert_eq!(s.local_time(t), want);
    }
}
