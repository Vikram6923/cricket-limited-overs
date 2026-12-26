//! A career as one player, which scripts/rust_manage.py compares with Python in full: here, that a made player is as
//! Python makes him, and that a career read back from its file goes on the same.

use cricket_core::data::{Data, Source};
use cricket_core::growth::{New, ceiling_words, create, now, overall, overall_of};
use cricket_core::player_career::{Cards, PlayerCareer, START_AGE, StartPlayer};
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
    let start = StartPlayer {
        me: create(made("opener")).unwrap(),
        state: "Kerala".into(),
        season: None,
        seed: 5,
        pace: "normal".into(),
        age: START_AGE,
        at_state: false,
        world: None,
        nation: "India".into(),
    };
    PlayerCareer::new(data(), start).unwrap()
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
    assert_eq!(v["version"], 2);
    let next_year = v["world"]["year"].as_i64().unwrap() + 1;
    assert_eq!(
        v["flags"]["formats_from"], next_year,
        "the new cricket starts next season"
    );
    file["step"] = 40.into();
    assert!(PlayerCareer::from_json(&file).is_err());
}
