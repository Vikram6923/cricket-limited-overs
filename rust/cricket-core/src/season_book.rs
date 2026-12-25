//! What a player has done so far in the run being played (a series, a league season, a tournament) and, in a career, in
//! the seasons before it (engine/season_book.py): a line or two with each ball's question, for the live screen. It is
//! fed after every match, decides nothing and draws no random numbers.

use crate::career::Stats;
use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::collections::HashSet;

const KEYS: [&str; 10] = [
    "matches", "inns", "runs", "outs", "hs", "fifties", "hundreds", "wkts", "conceded", "five_w",
];

#[derive(Clone, Copy, Default)]
struct Row([i64; 10]);

const MATCHES: usize = 0;
const RUNS: usize = 2;
const WKTS: usize = 7;

pub struct SeasonBook {
    label: &'static str,
    rows: IndexMap<String, Row>,
}

impl SeasonBook {
    pub fn new(mode: &str) -> SeasonBook {
        SeasonBook {
            label: match mode {
                "series" => "This series",
                "tournament" => "This tournament",
                "wtc" => "This championship",
                _ => "This season",
            },
            rows: IndexMap::new(),
        }
    }

    /// `add`: a finished match.
    pub fn add(&mut self, card: &Value) {
        let mut seen: HashSet<&str> = HashSet::new();
        let n = |v: &Value| v.as_i64().unwrap_or(0);
        for inn in card["innings"].as_array().into_iter().flatten() {
            for (side, bat) in [("batting", true), ("bowling", false)] {
                for x in inn[side].as_array().into_iter().flatten() {
                    let id = x["id"].as_str().unwrap_or("");
                    let Row(r) = self.rows.entry(id.into()).or_default();
                    r[MATCHES] += i64::from(seen.insert(id));
                    if !bat {
                        let (w, runs) = (n(&x["wickets"]), n(&x["runs"]));
                        r[WKTS] += w;
                        r[8] += runs;
                        r[9] += i64::from(w >= 5);
                    } else if x["batted"] == true {
                        let runs = n(&x["runs"]);
                        r[1] += 1;
                        r[RUNS] += runs;
                        r[3] += i64::from(x["out"] == true);
                        r[4] = r[4].max(runs);
                        r[5] += i64::from((50..100).contains(&runs));
                        r[6] += i64::from(runs >= 100);
                    }
                }
            }
        }
    }

    /// `line`: his numbers before this match (career: the seasons before this one); null when he has none.
    pub fn line(&self, pid: &str, career: Option<&Stats>) -> Value {
        let row = self.rows.get(pid);
        let mut out = Map::new();
        if let Some(Row(r)) = row {
            out.extend(KEYS.iter().zip(r).map(|(k, v)| (k.to_string(), json!(v))));
            out.insert("label".into(), self.label.into());
        }
        if let Some(c) = career.and_then(|c| c.get(pid)).filter(|c| c.matches != 0) {
            let r = row.copied().unwrap_or_default().0;
            out.insert(
                "career".into(),
                json!({"matches": c.matches + r[MATCHES], "runs": c.runs + r[RUNS], "wkts": c.wkts + r[WKTS]}),
            );
        }
        if out.is_empty() { Value::Null } else { out.into() }
    }

    /// `Controller.numbers`: {"striker", "bowler"} for a ball's question; None when there is nothing to say.
    pub fn numbers(&self, q: &Value, career: Option<&Stats>) -> Option<Value> {
        if q["kind"] != "ball" {
            return None;
        }
        let of = |k: &str| self.line(q[k]["id"].as_str().unwrap_or(""), career);
        let (striker, bowler) = (of("striker"), of("bowler"));
        (!striker.is_null() || !bowler.is_null()).then(|| json!({"striker": striker, "bowler": bowler}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// tests/test_season_book.py: two innings of one match, then the career's numbers on top.
    #[test]
    fn numbers_add_up_over_matches_and_seasons() {
        let bat = |runs: i64, out: bool| json!({"id": "a", "batted": true, "runs": runs, "out": out});
        let card = json!({"innings": [
            {"batting": [bat(104, true), {"id": "b", "batted": false, "runs": 0}], "bowling": [{"id": "c", "wickets": 5, "runs": 40}]},
            {"batting": [bat(50, false)], "bowling": [{"id": "c", "wickets": 1, "runs": 9}]}]});
        let mut book = SeasonBook::new("wtc");
        book.add(&card);
        let want = json!({"matches": 1, "inns": 2, "runs": 154, "outs": 1, "hs": 104, "fifties": 1, "hundreds": 1, "wkts": 0,
                          "conceded": 0, "five_w": 0, "label": "This championship"});
        assert_eq!(book.line("a", None), want);
        assert_eq!(
            (&book.line("c", None)["wkts"], &book.line("c", None)["five_w"]),
            (&json!(6), &json!(1))
        );
        assert_eq!(book.line("b", None)["matches"], 1);
        assert_eq!(book.line("nobody", None), Value::Null);
        let q = json!({"kind": "ball", "striker": {"id": "nobody"}, "bowler": {"id": ""}});
        assert_eq!(book.numbers(&q, None), None);
        let past = crate::career::Stat {
            matches: 10,
            runs: 300,
            ..Default::default()
        };
        let career: Stats = [("a".to_string(), past)].into_iter().collect();
        assert_eq!(
            book.line("a", Some(&career))["career"],
            json!({"matches": 11, "runs": 454, "wkts": 0})
        );
    }
}
