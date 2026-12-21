//! Phase 3a check (docs/rust_rewrite_plan.md): the first two `t20i_xi` golden matches, played from the preset XIs
//! in data/teams_default.json, end as tests/golden/limited_overs.json records them. The full ball-by-ball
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

#[test]
fn t20i_xi_seeds_1_and_2_match_golden() {
    let data = Data::new(Dir(PathBuf::from(DATA)));
    let want = [
        "Match tied; India T20 2024 won the super over (Australia T20 2024 6/0, India T20 2024 7/0) | 197/7, 197/9",
        "India T20 2024 won by 7 wickets (24 balls left) | 186/7, 187/3",
    ];
    for (seed, want) in [1, 2].into_iter().zip(want) {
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
fn unported_options_are_refused() {
    let data = Data::new(Dir(PathBuf::from(DATA)));
    let base = json!({"team_a": xi("India T20 2024"), "team_b": xi("Australia T20 2024"), "fmt": "t20",
                      "comp": "t20i_full", "year": 2024, "seed": 1});
    for (k, v) in [
        ("rain_on", json!(true)),
        ("impact_player", json!(true)),
        ("skill", json!({"a": "easy"})),
    ] {
        let mut s = base.clone();
        s[k] = v;
        let spec: MatchSpec = serde_json::from_value(s).unwrap();
        assert!(
            Match::new(&data, &spec).is_err(),
            "{k} should be refused until it is ported"
        );
    }
}
