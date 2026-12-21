//! Checks of phase 6: a person captaining, one step at a time (cricket_core::control). The comparison with Python,
//! question by question, is scripts/rust_captain.py.

use cricket_core::control::{Answer, Question, Run, Step, take_seen_card};
use cricket_core::data::{Data, Source};
use cricket_core::judge::season_report;
use cricket_core::r#match::{Match, MatchSpec, start_match};
use cricket_core::tournament::{play_series, start_series};
use serde_json::{Value, json};
use std::path::PathBuf;

struct Dir(PathBuf);

impl Source for Dir {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        std::fs::read(self.0.join(path)).ok()
    }
}

const DATA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data");
const A: &str = "India T20 2024";
const B: &str = "Australia T20 2024";

fn data() -> Data {
    Data::new(Dir(PathBuf::from(DATA)))
}

fn squad(name: &str) -> Value {
    let teams: Value = serde_json::from_slice(&std::fs::read(format!("{DATA}/teams_default.json")).unwrap()).unwrap();
    let t = teams.as_array().unwrap().iter().find(|t| t["name"] == name).unwrap();
    let ids: Vec<Value> = t["players"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["id"].clone())
        .collect();
    json!({"name": name, "squad": ids})
}

fn args(seed: i64, control: Value) -> Value {
    json!({"team_a": squad(A), "team_b": squad(B), "fmt": "t20", "comp": "t20i_full", "year": 2024, "seed": seed,
           "control": control})
}

fn spec(seed: i64, control: Value) -> MatchSpec {
    serde_json::from_value(args(seed, control)).unwrap()
}

/// A person who plays some balls by hand, changes the bowling now and then, and sets the dials.
fn person(n: usize, q: &Question) -> Answer {
    let q = &q.q;
    let choice = match q["kind"].as_str().unwrap() {
        "ball" if q["side"] == "bat" => {
            let id = q["striker"]["id"].as_str().unwrap();
            json!({"bat": {id: 1 + n % 9}, "until": if n.is_multiple_of(3) { "over" } else { "ball" },
                   "shot": if n.is_multiple_of(2) { json!({"intent": "loft", "q": 0.4, "contact": "middle"}) } else { Value::Null }})
        }
        "ball" => json!({"ball": {"kind": "stock", "y": 6.0, "line": 0.1, "speed": 135}}),
        "bowler" if n.is_multiple_of(4) => json!({"bowler": q["options"].as_array().unwrap().last().unwrap()["id"]}),
        _ => Value::Null,
    };
    Answer {
        choice,
        ..Default::default()
    }
}

/// Play to the end: the answers given and the result.
fn play_out<T>(mut run: Run<T>) -> (Vec<Vec<Answer>>, usize, T) {
    let (mut given, mut answers, mut n) = (Vec::new(), Vec::new(), 0);
    loop {
        given.push(answers.clone());
        match run.step(answers).unwrap() {
            Step::Ask(qs) => {
                answers = qs
                    .iter()
                    .map(|q| {
                        person(
                            {
                                n += 1;
                                n
                            },
                            q,
                        )
                    })
                    .collect();
            }
            Step::Played(_) => panic!("not asked for"),
            Step::Done(card) => return (given, n, card),
        }
    }
}

#[test]
fn nobody_deciding_gives_the_computers_match() {
    let data = data();
    let kinds = json!(["toss", "xi", "bowler", "batter", "impact", "result", "ball"]);
    for seed in 1..4 {
        let alone = Match::new(&data, &spec(seed, Value::Null)).unwrap().play();
        let people = json!({A: {"manual": kinds}, B: {"manual": kinds}});
        let run = start_match(&data, &spec(seed, people)).unwrap();
        let mut asked = 0;
        let mut card = run.finish(|_| {
            asked += 1;
            Answer::default()
        });
        assert!(asked > 400, "{asked} questions");
        let log = card.as_object_mut().unwrap().shift_remove("captaincy").unwrap();
        assert!(log[A].as_array().unwrap().iter().all(|e| e["changed"] == false));
        assert_eq!(card, alone, "seed {seed}");
    }
}

/// A match kept for later is its spec and its answers.
#[test]
fn a_kept_match_goes_on_as_it_was() {
    let data = data();
    let people = json!({A: {"manual": ["ball", "bowler", "batter", "result"]}});
    let (given, _, card) = play_out(start_match(&data, &spec(7, people.clone())).unwrap());
    let half = given.len() / 2;
    let mut run = start_match(&data, &spec(7, people)).unwrap();
    for answers in &given[..half] {
        assert!(matches!(run.step(answers.clone()).unwrap(), Step::Ask(_)));
    }
    let mut last = None;
    for answers in &given[half..] {
        last = Some(run.step(answers.clone()).unwrap());
    }
    let Some(Step::Done(again)) = last else {
        panic!("the match should be over")
    };
    assert_eq!(again, card);
    assert!(
        card["captaincy"][A]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["changed"] == true)
    );
}

#[test]
fn both_sides_are_asked_at_once_and_answers_must_fit() {
    let data = data();
    let people = json!({A: {"manual": ["ball"]}, B: {"manual": ["ball"]}});
    let mut run = start_match(&data, &spec(3, people)).unwrap();
    let Step::Ask(qs) = run.step(vec![]).unwrap() else {
        panic!("a question")
    };
    let sides: Vec<&Value> = qs.iter().map(|q| &q.q["side"]).collect();
    assert_eq!(sides, ["bat", "bowl"]);
    assert!(run.step(vec![Answer::default()]).is_err());
    let skip = Answer {
        skip: Some("all".into()),
        ..Default::default()
    };
    let Step::Done(card) = run.step(vec![skip.clone(), skip]).unwrap() else {
        panic!("skipped to the end")
    };
    assert!(run.step(vec![]).is_err());
    let alone = Match::new(&data, &spec(3, Value::Null)).unwrap().play();
    assert_eq!(card["innings"], alone["innings"]);
}

#[test]
fn a_series_with_a_captain_stops_after_each_match_if_asked() {
    let data = data();
    let mut a = args(5, json!({A: {"manual": ["toss", "result"]}}));
    a["n"] = 3.into();
    let mut run = start_series(&data, &a).unwrap();
    run.report_matches(true);
    let (mut played, mut results, mut answers) = (0, 0, vec![]);
    let res = loop {
        match run.step(answers).unwrap() {
            Step::Ask(qs) => {
                if qs[0].q["kind"] == "result" {
                    results += 1;
                    assert_eq!(run.context()["stage"], format!("Match {results}"));
                    assert_eq!(run.last_card().unwrap()["result"]["text"], qs[0].q["result"]);
                }
                answers = vec![Answer::default()];
            }
            Step::Played(card) => {
                played += 1;
                assert_eq!(card["match_no"], played);
                answers = vec![];
            }
            Step::Done(res) => break res.unwrap(),
        }
    };
    assert_eq!((played, results), (3, 3));
    a["control"] = Value::Null;
    let alone = play_series(&data, &a).unwrap();
    assert_eq!(res["table"], alone["table"]);
    let report = season_report(res["matches"].as_array().unwrap(), A);
    assert_eq!(report["matches"], 3);
    assert_eq!(season_report(alone["matches"].as_array().unwrap(), A), Value::Null);
}

/// tests/test_control.py's test_seen_kept_on_a_finished_card.
#[test]
fn balls_seen_after_the_match_go_on_its_card() {
    let data = data();
    let mut card = Match::new(&data, &spec(4, Value::Null)).unwrap().play();
    let inn = card["innings"].as_array().unwrap().last().unwrap().clone();
    let n = inn["deliveries"].as_array().unwrap().len() - 1;
    let bat = &inn["batting"][inn["deliveries"][n][0].as_u64().unwrap() as usize]["id"];
    let rec = json!({"inn": inn["number"], "n": n, "bat": bat, "src": "3d", "spd": 400, "hgt": 0.6, "word": "short"});
    let mut other = rec.clone();
    other["bat"] = "nobody".into();
    assert!(take_seen_card(&mut card, &json!([rec, other])));
    let kept = json!({"src": "3d", "hgt": 0.6, "spd": 175.0, "word": "short"});
    assert_eq!(card["innings"][1]["deliveries"][n][5], kept);
    let mut highlight = rec.clone();
    highlight["src"] = "hl".into();
    assert!(!take_seen_card(&mut card, &json!([highlight])));
    let mut beyond = rec;
    beyond["n"] = (n + 5).into();
    assert!(!take_seen_card(&mut card, &json!([beyond, "junk", null])));
    assert_eq!(card["innings"][1]["deliveries"][n][5], kept);
}
