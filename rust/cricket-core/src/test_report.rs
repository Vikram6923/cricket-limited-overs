//! The written report of a Test, day by day, and the day-by-day strip the match centre shows (engine/test_report.py).

use crate::tournament::{int, list, s, truthy};
use serde_json::{Value, json};
use std::collections::BTreeMap;

const BREAK_NAMES: [&str; 3] = ["lunch", "tea", "stumps"];
/// What the report names: fifties and four-wicket hauls.
const BIG_SCORE: i64 = 50;
const BIG_HAUL: i64 = 4;
/// A day's lost overs are mentioned from here up.
const RAIN_NOTED: i64 = 15;

fn score(i: &Value) -> String {
    if int(&i["wickets"]) >= 10 {
        i["runs"].to_string()
    } else {
        format!("{}/{}", i["runs"], i["wickets"])
    }
}

fn stars(inn: &Value) -> String {
    let mut bats: Vec<&Value> = list(&inn["batting"])
        .iter()
        .filter(|b| truthy(b.get("batted")) && int(&b["runs"]) >= BIG_SCORE)
        .collect();
    bats.sort_by_key(|b| -int(&b["runs"]));
    let mut bowl: Vec<&Value> = list(&inn["bowling"])
        .iter()
        .filter(|w| int(&w["wickets"]) >= BIG_HAUL)
        .collect();
    bowl.sort_by_key(|w| (-int(&w["wickets"]), int(&w["runs"])));
    let bats = bats.iter().take(2).map(|b| {
        let star = if truthy(b.get("out")) { "" } else { "*" };
        format!("{} {}{star}", s(&b["name"]), b["runs"])
    });
    let bowl = bowl
        .iter()
        .take(2)
        .map(|w| format!("{} {}/{}", s(&w["name"]), w["wickets"], w["runs"]));
    let parts: Vec<String> = bats.chain(bowl).collect();
    if parts.is_empty() {
        String::new()
    } else {
        format!(" ({})", parts.join(", "))
    }
}

/// `position`: how the batting side of innings number `upto` (from 1) stands with its score at `runs`: "lead by 120",
/// "trail by 135", "need 88 more", "scores level".
pub fn position(card: &Value, upto: usize, runs: i64) -> String {
    let inns = list(&card["innings"]);
    let inn = &inns[upto - 1];
    if truthy(inn.get("target")) {
        let need = int(&inn["target"]) - runs;
        return if need > 0 {
            format!("need {need} more")
        } else {
            "target reached".into()
        };
    }
    if upto == 1 {
        return String::new();
    }
    let d = inns[..upto - 1].iter().fold(runs, |d, i| {
        let r = int(&i["runs"]);
        if i["team"] == inn["team"] { d + r } else { d - r }
    });
    match d {
        1.. => format!("lead by {d}"),
        0 => "scores level".into(),
        _ => format!("trail by {}", -d),
    }
}

/// `day_strip`: one row per interval reached, read from each innings' overs log (the score after the last over of the
/// session).
pub fn day_strip(card: &Value) -> Vec<Value> {
    let inns = list(&card["innings"]);
    // (day, session) -> (innings from 1, the over's place in its log)
    let mut last: BTreeMap<(i64, i64), (usize, usize)> = BTreeMap::new();
    for (n, inn) in inns.iter().enumerate() {
        for (k, o) in list(&inn["overs_log"]).iter().enumerate() {
            if truthy(o.get("day")) {
                let ses = if truthy(o.get("session")) {
                    int(&o["session"])
                } else {
                    3
                };
                last.insert((int(&o["day"]), ses), (n + 1, k));
            }
        }
    }
    let final_day = list(&card["days"]).iter().map(|d| int(&d["day"])).max().unwrap_or(0);
    last.into_iter()
        .map(|((day, ses), (n, k))| {
            let inn = &inns[n - 1];
            let log = list(&inn["overs_log"]);
            let o = &log[k];
            let over = k + 1 == log.len() && n == inns.len() && day == final_day;
            let at = if over {
                "close"
            } else {
                BREAK_NAMES[(ses.clamp(1, 3) - 1) as usize]
            };
            let (total, wickets) = (int(&o["total"]), int(&o["wickets"]));
            let sc = if wickets < 10 {
                format!("{total}/{wickets}")
            } else {
                total.to_string()
            };
            let pos = if over {
                s(&card["result"]["text"])
            } else {
                position(card, n, total)
            };
            json!({"day": day, "session": ses, "label": format!("Day {day}, {at}"), "team": inn["team"],
                   "innings": n, "score": sc, "position": pos})
        })
        .collect()
}

/// `_innings_line`
fn innings_line(card: &Value, n: usize, inn: &Value) -> String {
    let how = inn["ended"].as_str().unwrap_or_default();
    let team = s(&inn["team"]);
    let (runs, wickets) = (int(&inn["runs"]), int(&inn["wickets"]));
    let mut t = match how {
        "declared" => format!("{team} declared at {}", score(inn)),
        "target" => format!(
            "{team} reached their target of {} for the loss of {wickets} wicket{}",
            inn["target"],
            if wickets == 1 { "" } else { "s" }
        ),
        "all out" => {
            let what = if runs >= 150 { "bowled out" } else { "skittled" };
            let lead = if truthy(inn.get("follow_on")) {
                "following on, "
            } else {
                ""
            };
            format!("{lead}{team} were {what} for {runs}")
        }
        _ => return String::new(),
    };
    t += &stars(inn);
    let pos = position(card, n, runs);
    if n < 4 && how != "target" && !pos.is_empty() && !truthy(inn.get("target")) {
        if pos == "scores level" {
            t += ", the scores level";
        } else {
            let what = if pos.starts_with("lead") { "lead" } else { "deficit" };
            t += &format!(", a {what} of {}", pos.rsplit(' ').next().unwrap_or_default());
        }
    }
    let mut cs = t.chars();
    let first = cs.next().map(|c| c.to_uppercase().to_string()).unwrap_or_default();
    format!("{first}{}.", cs.as_str())
}

/// `report`
pub fn report(card: &Value) -> String {
    let mut out: Vec<String> = Vec::new();
    if truthy(card.get("venue")) {
        out.push(format!("At {}.", s(&card["venue"])));
    }
    let toss = &card["toss"];
    out.push(format!(
        "{} won the toss and chose to {}.",
        s(&toss["winner"]),
        s(&toss["decision"])
    ));
    if truthy(card["conditions"].get("report")) {
        out.push(format!("The pitch was {}.", s(&card["conditions"]["report"])));
    }
    let inns = list(&card["innings"]);
    let days = list(&card["days"]);
    let lost_total: i64 = days.iter().map(|d| int(&d["lost"])).sum();
    for (k, d) in days.iter().enumerate() {
        let played = truthy(d.get("overs"));
        let mut bits: Vec<String> = Vec::new();
        if !played {
            bits.push("No play was possible.".into());
        }
        for (n, inn) in inns.iter().enumerate() {
            if list(&inn["overs_log"]).last().is_some_and(|o| o["day"] == d["day"]) {
                bits.push(innings_line(card, n + 1, inn));
            }
        }
        let follow = list(&card["events"])
            .iter()
            .rfind(|e| e["day"] == d["day"] && e["text"].as_str().is_some_and(|t| t.contains("the follow-on")));
        if let Some(e) = follow {
            bits.push(format!("{}.", s(&e["text"]).trim_end_matches('.')));
        }
        if played && int(&d["lost"]) >= RAIN_NOTED {
            bits.push(format!("{} overs were lost.", d["lost"]));
        }
        let close = s(&d["close"]);
        if k + 1 != days.len() && played && !close.contains("/10") {
            bits.push(format!("At stumps {close}."));
        }
        bits.retain(|b| !b.is_empty());
        if !bits.is_empty() {
            out.push(format!("Day {}: {}", d["day"], bits.join(" ")));
        }
    }
    if let Some(tp) = card.get("turning_point").filter(|t| truthy(Some(t))) {
        let when =
            ["before lunch", "between lunch and tea", "after tea"][(int(&tp["session"]).clamp(1, 3) - 1) as usize];
        out.push(format!(
            "The match turned {when} on day {}, when {} went from {} to {}: it swung {:.0}% towards {}.",
            tp["day"],
            s(&tp["team"]),
            s(&tp["from"]),
            s(&tp["to"]),
            tp["swing"].as_f64().unwrap_or(0.0) * 100.0,
            s(&tp["towards"])
        ));
    }
    let r = &card["result"];
    if r["type"] == "draw" {
        out.push(if lost_total >= 90 {
            format!("Match drawn, spoiled by the weather ({lost_total} overs lost).")
        } else {
            "Match drawn.".into()
        });
    } else {
        out.push(format!("{}.", s(&r["text"])));
    }
    let pom = &card["player_of_match"];
    if truthy(pom.get("name")) {
        out.push(format!(
            "The player of the match was {} of {}.",
            s(&pom["name"]),
            s(&pom["team"])
        ));
    }
    out.join(" ")
}
