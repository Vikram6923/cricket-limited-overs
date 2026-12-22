//! Checks of phase 7 (docs/rust_rewrite_plan.md): golden Tests end as tests/golden/tests.json records them, and what a
//! Test series, a Championship and the reports are made of. The full ball-by-ball comparison with Python is
//! scripts/rust_tests.py; every golden case is tests/test_golden_rust.py.

use cricket_core::data::{Data, Source};
use cricket_core::test_match::{TestMatch, TestSpec};
use cricket_core::test_report::{day_strip, report};
use cricket_core::test_tournament::{play_wtc, test_table};
use cricket_core::tournament::play_series;
use serde_json::{Value, json};
use std::path::PathBuf;

struct Dir(PathBuf);

impl Source for Dir {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        std::fs::read(self.0.join(path)).ok()
    }
}

const DATA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data");

fn read(path: &str) -> Value {
    serde_json::from_slice(&std::fs::read(format!("{DATA}/{path}")).unwrap()).unwrap()
}

/// A nation's Test squad, as tests/test_golden_tests.py names it.
fn squad(nation: &str) -> Value {
    let teams = read("teams_default.json");
    let t = teams
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == format!("{nation} Test 2025"));
    let ids: Vec<&Value> = t.unwrap()["players"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| &p["id"])
        .collect();
    json!({"name": nation, "squad": ids})
}

fn spec(a: &str, b: &str, seed: i64, more: Value) -> TestSpec {
    let mut s = json!({"team_a": squad(a), "team_b": squad(b), "fmt": "test", "comp": "test_full", "year": 2025,
                       "seed": seed});
    for (k, v) in more.as_object().unwrap() {
        s[k] = v.clone();
    }
    serde_json::from_value(s).unwrap()
}

/// The golden file's result line.
fn line(card: &Value) -> String {
    let inns = card["innings"].as_array().unwrap().iter();
    let scores: Vec<String> = inns.map(|i| format!("{}/{}", i["runs"], i["wickets"])).collect();
    format!("{} | {}", card["result"]["text"].as_str().unwrap(), scores.join(", "))
}

#[test]
fn golden_tests_and_their_reports() {
    let data = Data::new(Dir(PathBuf::from(DATA)));
    let golden = read("../tests/golden/tests.json");
    let cases = [
        (
            "squads_home",
            spec("India", "England", 11, json!({"venue": "Eden Gardens, Kolkata"})),
        ),
        ("host", spec("Sri Lanka", "Pakistan", 21, json!({"host": "Sri Lanka"}))),
        (
            "follow_on",
            spec("Australia", "Bangladesh", 31, json!({"follow_on": true})),
        ),
        (
            "day_night",
            spec(
                "Australia",
                "England",
                41,
                json!({"venue": "Adelaide Oval", "day_night": true}),
            ),
        ),
        ("injuries", spec("England", "Pakistan", 81, json!({"host": "England"}))),
        (
            "short",
            spec("India", "Sri Lanka", 91, json!({"days": 3, "day_overs": 80})),
        ),
    ];
    for (case, spec) in cases {
        let card = TestMatch::new(&data, &spec).unwrap().play();
        assert_eq!(line(&card), golden[case]["results"][0], "{case}");
        let strip = day_strip(&card);
        let days = card["days"].as_array().unwrap().len();
        assert!(strip.last().unwrap()["label"].as_str().unwrap().ends_with("close"));
        assert_eq!(strip.last().unwrap()["day"], days);
        let text = report(&card);
        assert!(text.contains("won the toss") && text.contains("Day 1:"), "{text}");
    }
}

#[test]
fn a_series_and_a_championship() {
    let data = Data::new(Dir(PathBuf::from(DATA)));
    let args = json!({"team_a": squad("India"), "team_b": squad("England"), "fmt": "test", "n": 2, "seed": 5,
                      "days": 3});
    let res = play_series(&data, &args).unwrap();
    assert_eq!(
        (&res["host"], &res["home"], &res["tests"]),
        (&json!("India"), &json!("India"), &json!(2))
    );
    let won: i64 = res["score"]
        .as_object()
        .unwrap()
        .values()
        .map(|v| v.as_i64().unwrap())
        .sum();
    assert_eq!(won + res["draws"].as_i64().unwrap(), 2);
    assert_eq!(res["matches"][1]["stage"], "2nd Test");
    assert_eq!(res["player_of_series"], res["mvp"]["official"][0]);

    let teams: Vec<Value> = ["India", "England", "Australia"].into_iter().map(squad).collect();
    let args = json!({"teams": teams, "tests": 1, "seed": 7, "days": 2});
    let res = play_wtc(&data, &args).unwrap();
    // three series, each side at home once, and the final
    assert_eq!(res["matches"].as_array().unwrap().len(), 4);
    assert_eq!(
        (&res["matches"][3]["knockout"], &res["wtc"]["final_venue"]),
        (&json!(true), &json!("Lord's"))
    );
    assert!(res["winner"].is_string() && res["winner"] != res["runner_up"]);
    let table = res["tables"]["League"].as_array().unwrap();
    assert!(table.iter().all(|r| r["played"] == 2));
    let e = play_series(
        &data,
        &json!({"team_a": squad("India"), "team_b": squad("England"), "fmt": "test", "n": 7,
                                       "seed": 5}),
    );
    assert_eq!(e.unwrap_err(), "A Test series has 1 to 6 matches.");
}

#[test]
fn a_table_by_share_of_points() {
    let names = ["A", "B", "C"].map(String::from);
    let inn = |t: &str, v: &str, runs: i64| json!({"team": t, "bowling_team": v, "runs": runs, "wickets": 10});
    let card = |a: &str, b: &str, result: Value| json!({"teams": [a, b], "innings": [inn(a, b, 300), inn(b, a, 200)], "result": result});
    let cards = [
        card("A", "B", json!({"type": "win", "winner": "A", "loser": "B"})),
        card("A", "C", json!({"type": "draw"})),
        card("C", "B", json!({"type": "tie"})),
        card("X", "B", json!({"type": "draw"})),
    ];
    let t = test_table(&cards, &names);
    let row = |i: usize| {
        (
            t[i]["team"].as_str().unwrap(),
            t[i]["points"].as_i64().unwrap(),
            t[i]["pct"].as_f64(),
        )
    };
    assert_eq!(row(0), ("A", 16, Some(66.7)));
    assert_eq!(row(1), ("C", 10, Some(41.7)));
    assert_eq!(row(2), ("B", 6, Some(25.0)));
    assert_eq!((&t[0]["nrr"], &t[1]["nrr"]), (&json!(1.5), &json!(1.0)));
}
