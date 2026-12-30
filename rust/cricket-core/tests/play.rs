//! Checks of phases 3a-4 (docs/rust_rewrite_plan.md): golden matches, a series among them, end as
//! tests/golden/limited_overs.json records them. The full ball-by-ball
//! comparison with Python is scripts/trace_diff.py; every ported golden case is tests/test_golden_rust.py.

use cricket_core::data::{Data, Source};
use cricket_core::r#match::{Match, MatchSpec};
use serde_json::{Value, json};
use std::path::PathBuf;

struct Dir(PathBuf);

impl Source for Dir {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        std::fs::read(self.0.join(path)).ok()
    }
}

const DATA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data");

/// The first eleven of a preset team, as tests/test_golden.py's `_xi` makes them.
fn xi(name: &str) -> Value {
    let teams: Value = serde_json::from_slice(&std::fs::read(format!("{DATA}/teams_default.json")).unwrap()).unwrap();
    let t = teams.as_array().unwrap().iter().find(|t| t["name"] == name).unwrap();
    let players: Vec<Value> = t["players"].as_array().unwrap()[..11].to_vec();
    json!({"name": name, "players": players})
}

/// The golden file's result line: "result | runs/wkts, runs/wkts".
fn line(card: &Value) -> String {
    let scores: Vec<String> = card["innings"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| format!("{}/{}", i["runs"], i["wickets"]))
        .collect();
    format!("{} | {}", card["result"]["text"].as_str().unwrap(), scores.join(", "))
}

/// The result lines of a case of tests/golden/limited_overs.json, which Python wrote.
fn golden(case: &str) -> Vec<String> {
    let file = std::fs::read(format!("{DATA}/../tests/golden/limited_overs.json")).unwrap();
    let all: Value = serde_json::from_slice(&file).unwrap();
    serde_json::from_value(all[case]["results"].clone()).unwrap()
}

#[test]
fn t20i_xi_seeds_1_and_2_match_golden() {
    let data = Data::new(Dir(PathBuf::from(DATA)));
    for (seed, want) in [1, 2].into_iter().zip(golden("t20i_xi")) {
        let spec: MatchSpec = serde_json::from_value(json!({
            "team_a": xi("India T20 2024"), "team_b": xi("Australia T20 2024"),
            "fmt": "t20", "comp": "t20i_full", "year": 2024, "seed": seed,
        }))
        .unwrap();
        let card = Match::new(&data, &spec).unwrap().play();
        assert_eq!(line(&card), want, "seed {seed}");
    }
}

#[test]
fn squads_rain_and_weaker_captains_match_golden() {
    let data = Data::new(Dir(PathBuf::from(DATA)));
    let sq = |n: &str| {
        let teams: Value =
            serde_json::from_slice(&std::fs::read(format!("{DATA}/teams_default.json")).unwrap()).unwrap();
        let t = teams.as_array().unwrap().iter().find(|t| t["name"] == n).unwrap();
        let ids: Vec<Value> = t["players"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["id"].clone())
            .collect();
        json!({"name": n, "squad": ids})
    };
    let cases = [
        (
            json!({"team_a": sq("India T20 2024"), "team_b": sq("Australia T20 2024"), "fmt": "t20",
                   "comp": "t20i_full", "year": 2024, "venue": "Wankhede Stadium, Mumbai", "seed": 100}),
            ("t20i_squads_venue", 0),
        ),
        (
            json!({"team_a": sq("India T20 2024"), "team_b": sq("England T20 2024"), "fmt": "t20",
                   "comp": "t20i_full", "year": 2024, "venue": "Kensington Oval, Bridgetown, Barbados",
                   "rain_on": true, "seed": 201}),
            ("t20i_rain", 1),
        ),
        (
            json!({"team_a": sq("India T20 2024"), "team_b": sq("Australia T20 2024"), "fmt": "t20",
                   "comp": "t20i_full", "year": 2024, "seed": 600,
                   "skill": {"India T20 2024": "easy", "Australia T20 2024": "average"}}),
            ("weaker_captains", 0),
        ),
    ];
    for (spec, (case, i)) in cases {
        let spec: MatchSpec = serde_json::from_value(spec).unwrap();
        let card = Match::new(&data, &spec).unwrap().play();
        assert_eq!(line(&card), golden(case)[i], "seed {}", spec.seed);
    }
}

#[test]
fn golden_series_and_its_table() {
    let data = Data::new(Dir(PathBuf::from(DATA)));
    let sq = |n: &str| {
        let teams: Value =
            serde_json::from_slice(&std::fs::read(format!("{DATA}/teams_default.json")).unwrap()).unwrap();
        let t = teams.as_array().unwrap().iter().find(|t| t["name"] == n).unwrap();
        let ids: Vec<Value> = t["players"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["id"].clone())
            .collect();
        json!({"name": n, "squad": ids})
    };
    let args = json!({"team_a": sq("India ODI 2023"), "team_b": sq("Australia ODI 2023"), "n": 3, "fmt": "odi",
                      "comp": "odi_full", "year": 2023, "seed": 800});
    let res = cricket_core::tournament::play_series(&data, &args).unwrap();
    let lines: Vec<String> = res["matches"].as_array().unwrap().iter().map(line).collect();
    assert_eq!(lines, golden("series"));
    assert_eq!(res["result"], "India ODI 2023 won the series 2-1");
    let names = ["India ODI 2023".to_string(), "Australia ODI 2023".to_string()];
    let table = cricket_core::tournament::points_table(res["matches"].as_array().unwrap(), &names, 2);
    assert_eq!(table[0]["team"], "India ODI 2023");
    assert_eq!(table[0]["points"], 4);
    assert_eq!(table[1]["lost"], 2);
}
