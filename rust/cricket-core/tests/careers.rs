//! A career as one player, which scripts/rust_manage.py compares with Python in full: here, that a made player is as
//! Python makes him, and that a career read back from its file goes on the same.

use cricket_core::data::{Data, Source};
use cricket_core::growth::{New, ceiling_words, create, now, overall, overall_of};
use cricket_core::home_league::{HOME, sides};
use cricket_core::player_career::{Cards, PlayerCareer, START_AGE, StartPlayer, WithoutWorld, starts};
use serde_json::{Value, json};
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

fn made(kind: &str) -> New {
    New {
        name: "A B".into(),
        kind: kind.into(),
        strength: Some("hitter".into()),
        points: [("power".to_string(), 7)].into(),
        seed: 12,
        ..New::default()
    }
}

#[test]
fn a_made_player_is_pythons() {
    // engine.growth.create("A B", "leg", seed=12, points={"power": 7}, strength="hitter")
    let m = create(made("leg")).unwrap();
    assert_eq!(m.skills, [15.0, 15.0, 27.0, 15.0, 15.0, 22.0, 33.0, 27.0, 25.0, 50.0]);
    assert_eq!((m.ceiling, overall(&m)), (72.2, 27.2));
    assert_eq!(ceiling_words(&m, 16), "IPL squad player to India player");
    assert_eq!(create(made("bat_ar")).unwrap().skills[2], 42.0);
    let more = New {
        points: [("power".to_string(), 11)].into(),
        ..made("leg")
    };
    assert!(create(more).is_err());
}

#[test]
fn his_level_falls_with_age_as_pythons() {
    // engine.growth.overall(engine.growth.now(m, age))
    let m = create(made("leg")).unwrap();
    for (age, level) in [(28, 27.2), (34, 24.90899755984166), (40, 22.400122819062215)] {
        let got = overall_of(&m, &now(data(), &m, age));
        assert!((got - level).abs() < 1e-9, "at {age}: {got}, not {level}");
    }
    assert_eq!(now(data(), &m, 40)[0], 1.0);
}

/// One step: the matches of a competition, or an answer.
fn on(c: &mut PlayerCareer) {
    let d = data();
    if c.todo(d).unwrap()["kind"] == "comp" {
        c.play_out(d, &mut Cards::new(), None, |_| ()).unwrap();
    } else {
        c.answer(d, &json!({"choice": 0, "focus": "all", "effort": "normal"}))
            .unwrap();
    }
}

fn career() -> PlayerCareer {
    PlayerCareer::new(data(), first(made("opener"))).unwrap()
}

fn first(me: New) -> StartPlayer {
    StartPlayer {
        me: create(me).unwrap(),
        state: "Kerala".into(),
        season: None,
        seed: 5,
        pace: "normal".into(),
        age: START_AGE,
        at_state: false,
        world: None,
        nation: "India".into(),
    }
}

#[test]
fn a_career_goes_on_from_its_file() {
    let mut c = career();
    let mut steps = 0;
    while c.age() == START_AGE && steps < 40 {
        on(&mut c);
        steps += 1;
        if steps % 6 == 0 {
            let text = c.to_json().to_string();
            let mut other = PlayerCareer::from_json(&serde_json::from_str::<Value>(&text).unwrap()).unwrap();
            assert_eq!(other.to_json().to_string(), text);
            // the file is written from the career itself, without a copy of it in between
            assert_eq!(serde_json::to_string(&c).unwrap(), text);
            let mut small = c.to_json();
            small["world"] = Value::Null;
            assert_eq!(serde_json::to_string(&WithoutWorld(&c)).unwrap(), small.to_string());
            let mut here = PlayerCareer::from_json(&c.to_json()).unwrap();
            on(&mut other);
            on(&mut here);
            assert!(other.to_json() == here.to_json(), "after step {steps}");
        }
    }
    assert_eq!(c.age(), START_AGE + 1, "a year went by in {steps} steps");
    let v = c.view(data()).unwrap();
    for comp in ["district", "district_od", "district_long"] {
        assert!(
            v["totals"][comp]["m"].as_i64().is_some_and(|m| m > 0),
            "he played in {comp}"
        );
    }
    let books = v["books"].as_array().unwrap();
    assert_eq!(books.len(), 1, "no T20, List A or first-class figures yet");
    assert_eq!(books[0]["name"], "Local and youth");
}

#[test]
fn a_file_of_version_1_goes_on_where_it_was() {
    // the year had 21 parts: the auction was the ninth
    let mut file = career().to_json();
    (file["version"], file["step"]) = (1.into(), 8.into());
    let c = PlayerCareer::from_json(&file).unwrap();
    let v = c.to_json();
    assert_eq!(c.key(), "auction");
    assert_eq!(v["version"], 4);
    let next_year = v["world"]["year"].as_i64().unwrap() + 1;
    for from in ["formats_from", "tours_from"] {
        assert_eq!(v["flags"][from], next_year, "the new cricket starts next season");
    }
    file["step"] = 40.into();
    assert!(PlayerCareer::from_json(&file).is_err());
}

#[test]
fn files_of_versions_2_and_3_too() {
    // the state's T20s: the eleventh of 27 parts, and, with the days on which squads are named, of 30
    for (version, step, key) in [(2, 10, "state"), (3, 10, "state"), (2, 20, "series"), (3, 23, "series")] {
        let mut file = career().to_json();
        (file["version"], file["step"]) = (version.into(), step.into());
        let v = PlayerCareer::from_json(&file).unwrap();
        assert_eq!(v.key(), key, "version {version}");
        let flags = &v.to_json()["flags"];
        assert!(flags["tours_from"].is_i64() && flags.get("formats_from").is_none());
    }
}

#[test]
fn a_career_can_start_in_a_past_season() {
    let all = starts(data(), "India");
    assert_eq!(all.last().map(String::as_str), Some("2015-16"));
    assert!(all.windows(2).all(|w| w[0] > w[1]), "the newest first");
    let start = |season: &str, nation: &str| {
        let year = season.get(..4).and_then(|y| y.parse().ok()).unwrap_or(2025);
        let state = match nation {
            "India" => "Kerala".to_string(),
            _ => sides(data(), nation, year).first().cloned().unwrap_or_default(),
        };
        let mut a = first(made("opener"));
        (a.season, a.nation, a.state) = (Some(season.into()), nation.into(), state);
        PlayerCareer::new(data(), a)
    };
    for (season, nation) in [("1999-00", "India"), ("1999-00", "England"), ("soon", "India")] {
        let e = start(season, nation).err().expect("refused");
        assert!(e.contains(" can start in: "), "{e}");
    }
    for season in &all[1..] {
        let c = start(season, "India").unwrap();
        assert_eq!(c.year().to_string(), season[..4]);
        // the men who played for India then are there
        let of = |p: &str| c.world.players.values().any(|r| r.name == p);
        assert!(of("Rohit Sharma") || of("RG Sharma"), "{season}");
    }
    for (nation, _) in HOME {
        let all = starts(data(), nation);
        assert_eq!(all[0], "2025-26", "{nation}");
        let first = all.last().unwrap();
        let c = start(first, nation).unwrap();
        assert_eq!(c.year().to_string(), first[..4], "{nation}");
        assert!(c.world.franchises().len() >= 4, "{nation}");
    }
}

#[test]
fn how_hard_a_career_is() {
    let level = |difficulty: &str| {
        let me = New {
            difficulty: difficulty.into(),
            ..made("opener")
        };
        create(me).map(|m| (overall(&m), m.ceiling))
    };
    let [real, easy, star] = ["real", "easy", "star"].map(|k| level(k).unwrap());
    assert!(real.0 < easy.0 && easy.0 < star.0, "{real:?} {easy:?} {star:?}");
    assert!(level("nonsense").is_err());
    let me = New {
        difficulty: "star".into(),
        ..made("opener")
    };
    let mut c = PlayerCareer::new(data(), first(me)).unwrap();
    assert_eq!(c.view(data()).unwrap()["difficulty"], "star");
    assert_eq!(career().view(data()).unwrap()["difficulty"], "real");
}

#[test]
fn a_star_goes_on_tour() {
    let me = New {
        start: Some(90.0),
        ceiling: Some(95.0),
        ..made("bat_ar")
    };
    let mut a = first(me);
    (a.age, a.at_state) = (24, true);
    let mut c = PlayerCareer::new(data(), a).unwrap();
    let (mut tours, mut legs) = (Vec::new(), 0);
    for _ in 0..60 {
        let t = c.todo(data()).unwrap();
        if t["step"] == "end" {
            break;
        }
        if let Some(rows) = t["report"]["legs"].as_array() {
            tours.push(t["step"].clone());
            for r in rows.iter().filter(|r| r["looked"] == true) {
                let squad = r["squad"].as_array().unwrap();
                assert_eq!(squad.len(), 15);
                assert_eq!(squad.iter().filter(|m| m["xi"] == true).count(), 11);
                assert_eq!(squad.iter().any(|m| m["me"] == true), r["in"] == true);
            }
        }
        if c.event.as_ref().is_some_and(|e| e.leg.is_some()) {
            legs += 1;
            let teams = c.event.as_ref().map(|e| e.label.clone()).unwrap();
            assert!(!teams.contains("Pakistan"), "they do not tour each other: {teams}");
        }
        on(&mut c);
    }
    assert!(tours.len() >= 2 && legs >= 3, "{tours:?}, {legs} series");
    let v = c.view(data()).unwrap();
    let caps = |k: &str| v["totals"][k]["m"].as_i64().unwrap_or(0);
    assert!(caps("tests") + caps("odis") + caps("series") >= 8);
    let away = |h: &&Value| h["comp"] == "state" && h["of"].as_i64() < Some(12);
    assert!(v["history"].as_array().unwrap().iter().any(|h| away(&h)));
}
