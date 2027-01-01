//! Phase 5 checks (docs/rust_rewrite_plan.md): competitions, historical teams and the text scorecard. Expected
//! values are Python's.

use cricket_core::data::{Data, Fmt, Source};
use cricket_core::history::{IntlYears, team_name};
use cricket_core::render::full_text;
use cricket_core::tournament::{match_count, match_players, play_tournament, records};
use serde_json::{Value, json};
use std::path::PathBuf;

struct Dir(PathBuf);

impl Source for Dir {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        std::fs::read(self.0.join(path)).ok()
    }
}

const DATA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data");

fn data() -> Data {
    Data::new(Dir(PathBuf::from(DATA)))
}

#[test]
fn match_counts_are_pythons() {
    let cases = json!([
        {"n_teams": 12, "groups": 4, "knockout": "qf", "want": 19},
        {"n_teams": 8, "rounds": 3, "groups": 4, "knockout": "semis", "want": 15},
        {"n_teams": 15, "groups": 5, "knockout": "pre_qf", "want": 24},
        {"n_teams": 10, "groups": 5, "knockout": "pre_qf", "plate": {"teams": 3, "knockout": "none", "advance": 1}, "want": 18},
        {"n_teams": 12, "groups": 4, "knockout": "super_league", "want": 25},
        {"n_teams": 9, "groups": [[1, 1, 1, 1, 1], [1, 1, 1, 1]], "advance": [3, 2], "knockout": "super_league_semis", "want": 23},
        {"n_teams": 8, "groups": 4, "knockout": "qf", "advance": [2, 2, 2, 1], "plate": {"teams": 4, "knockout": "final", "advance": 1}, "want": 18},
        {"n_teams": 10, "knockout": "ipl", "rounds": 2, "want": 94},
        {"n_teams": 4, "knockout": "final", "want": 7},
        {"n_teams": 7, "knockout": "none", "groups": 3, "want": 5},
        {"n_teams": 11, "groups": 2, "knockout": "super_league", "plate": {"teams": 5, "groups": 2, "knockout": "semis", "advance": 2}, "want": 53}
    ]);
    for c in cases.as_array().unwrap() {
        let got = match_count(
            c["n_teams"].as_u64().unwrap() as usize,
            c.get("rounds").and_then(Value::as_i64).unwrap_or(1),
            c.get("groups"),
            c["knockout"].as_str().unwrap(),
            c.get("advance"),
            c.get("plate"),
        );
        assert_eq!(got, Ok(c["want"].as_i64().unwrap()), "{c}");
    }
}

/// A Super League of historical sides plays the number of matches `match_count` gives, and its texts render.
#[test]
fn historical_super_league() {
    let data = data();
    let iy = IntlYears::new(&data, Fmt::T20).unwrap();
    let teams: Vec<Value> = ["India", "Pakistan", "Australia", "England", "Sri Lanka", "New Zealand"]
        .iter()
        .map(|n| {
            iy.historical_team(&data, n, 2007, 2010, Some(20), None, "blend")
                .unwrap()
        })
        .collect();
    assert_eq!(teams[0]["name"], "India 2007-10");
    let res = play_tournament(
        &data,
        &json!({"teams": teams, "fmt": "t20", "comp": "t20i_full", "year": 2009, "groups": 2, "advance": 2,
                "knockout": "super_league", "seed": 3}),
    )
    .unwrap();
    let cards = res["matches"].as_array().unwrap();
    assert_eq!(
        cards.len() as i64,
        match_count(6, 1, Some(&json!(2)), "super_league", Some(&json!(2)), None).unwrap()
    );
    assert_eq!(res["super_league"].as_object().unwrap().len(), 2);
    assert_eq!(res["player_of_series"], res["mvp"]["official"][0]);
    for c in cards {
        assert!(full_text(c).unwrap().contains(c["result"]["text"].as_str().unwrap()));
    }
    assert!(
        iy.historical_team(&data, "Nepal", 2005, 2008, Some(20), None, "blend")
            .is_err()
    );
}

#[test]
fn team_names() {
    assert_eq!(team_name("India", 2011, 2011), "India 2011");
    assert_eq!(team_name("India", 2007, 2011), "India 2007-11");
    assert_eq!(team_name("India", 1999, 2003), "India 1999-2003");
}

/// A chase rain stopped ahead of par has no balls left, so it is in neither wickets record.
#[test]
fn records_skip_a_stopped_chase() {
    let card = |no: i64, r: Value| json!({"match_no": no, "stage": "League", "innings": [], "events": [], "result": r});
    let done = json!({"winner": "A", "loser": "B", "by": "wickets", "margin": 6, "balls_left": 9, "text": "x"});
    let stopped = json!({"winner": "C", "loser": "D", "by": "wickets", "margin": 8, "dls": true, "text": "y"});
    let rec = records(&[card(1, done), card(2, stopped)], 10);
    for k in ["biggest_wins_by_wickets", "narrowest_chases"] {
        assert_eq!(rec[k].as_array().unwrap().len(), 1);
        assert_eq!(rec[k][0]["match_no"], 1);
    }
}

/// Kepler Wessels played for two nations: each has its own years of him.
#[test]
fn one_player_two_nations() {
    let iy = IntlYears::new(&data(), Fmt::Odi).unwrap();
    let years = |n: &str, a, b| iy.appearances(n, a, b).get("3bedaff0").copied();
    assert_eq!(years("Australia", 1983, 1985).map(f64::round), Some(54.0));
    assert_eq!(years("South Africa", 1991, 1994).map(f64::round), Some(55.0));
    assert_eq!(years("South Africa", 1983, 1990), None);
    assert_eq!(years("Australia", 1986, 1994), None);
}

/// A Test player hurt and replaced played in the match, as did the man who came in for him.
#[test]
fn everyone_who_played() {
    let p = |id: &str| json!({"id": id, "name": id.to_uppercase()});
    let card = json!({"xi": {"A": [p("a1"), p("a3")], "B": [p("b1")]},
                      "replacements": [{"team": "A", "out_id": "a2", "out": "A2", "in_id": "a3", "in": "A3"}]});
    let who = match_players(&card);
    let ids: Vec<&str> = who["A"].iter().map(|p| p.0.as_str()).collect();
    assert_eq!((ids, who["B"].len()), (vec!["a1", "a3", "a2"], 1));
}

/// Three groups: the best three go through to a final of the two best group winners, or to semi-finals with the best
/// second.
#[test]
fn three_groups() {
    let data = data();
    let iy = IntlYears::new(&data, Fmt::T20).unwrap();
    let sides = [
        "India",
        "Australia",
        "England",
        "Pakistan",
        "South Africa",
        "New Zealand",
    ];
    let teams: Vec<Value> = sides
        .iter()
        .map(|n| {
            iy.historical_team(&data, n, 2010, 2014, Some(15), None, "blend")
                .unwrap()
        })
        .collect();
    for (knockout, matches) in [("final", 1), ("semis", 3)] {
        let args = json!({"teams": teams, "fmt": "t20", "groups": 3, "knockout": knockout, "seed": 1});
        let r = play_tournament(&data, &args).unwrap();
        assert_eq!(r["knockouts"].as_array().unwrap().len(), matches, "{knockout}");
    }
}

/// Too few sides for the bracket is an error, not a panic; a match over days has no report yet.
#[test]
fn refusals() {
    let data = data();
    let iy = IntlYears::new(&data, Fmt::T20).unwrap();
    let t = |n: &str| {
        iy.historical_team(&data, n, 2010, 2014, Some(15), None, "blend")
            .unwrap()
    };
    let args = json!({"teams": [t("India"), t("Australia")], "fmt": "t20", "knockout": "semis", "seed": 1});
    assert!(
        play_tournament(&data, &args)
            .unwrap_err()
            .contains("2 teams are too few for this knockout")
    );
}
