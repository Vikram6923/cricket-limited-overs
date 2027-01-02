//! Records over a set of Tests, read from the scorecards (engine/test_records.py).

use crate::tournament::{int, list, obj, records, s, top, truthy, values, with_tag};
use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::borrow::Borrow;
use std::collections::BTreeMap;

/// The limited-overs records that also mean something in a Test.
const SHARED: [&str; 8] = [
    "highest_totals",
    "lowest_all_out",
    "highest_scores",
    "best_bowling",
    "fastest_fifties",
    "fastest_hundreds",
    "biggest_wins_by_runs",
    "narrowest_wins_by_runs",
];

/// The first n rows.
fn first(xs: Vec<Value>, n: usize) -> Value {
    xs.into_iter().take(n).collect()
}

/// `test_records`
pub fn test_records<C: Borrow<Value>>(cards: &[C], n: usize) -> Value {
    let (mut scores, mut chases, mut hat, mut carried, mut twin) = (vec![], vec![], vec![], vec![], vec![]);
    let mut match_figs: Vec<Value> = vec![];
    let mut pships: BTreeMap<i64, Value> = BTreeMap::new();
    let (mut by_innings, mut by_wickets) = (vec![], vec![]);
    let g = |v: &Value, k: &str| int(&v[k]);
    for c in values(cards) {
        let mut tag = Map::new();
        tag.insert("match_no".into(), c["match_no"].clone());
        tag.insert("stage".into(), c["stage"].clone());
        // by player and side: (wickets, runs, "4/50" for each innings, whom for and against)
        type Figures = (i64, i64, Vec<String>, Value);
        let mut figs: IndexMap<(String, String), Figures> = IndexMap::new();
        let mut tons: IndexMap<(String, String), Vec<Value>> = IndexMap::new();
        for i in list(&c["innings"]) {
            let (team, vs) = (&i["team"], &i["bowling_team"]);
            for b in list(&i["batting"]).iter().filter(|b| truthy(b.get("batted"))) {
                let not_out = !truthy(b.get("out"));
                let row = with_tag(
                    &tag,
                    json!({"name": b["name"], "team": team, "vs": vs, "runs": b["runs"], "balls": b["balls"],
                           "not_out": not_out, "fours": b["fours"], "sixes": b["sixes"]}),
                );
                if g(b, "runs") >= 100 {
                    tons.entry((s(&b["id"]), s(team))).or_default().push(row.clone());
                }
                // carrying the bat: an opener not out when the side is bowled out
                if g(b, "position") <= 2 && not_out && i["ended"] == "all out" {
                    let mut r = row.clone();
                    r["total"] = i["runs"].clone();
                    carried.push(r);
                }
                scores.push(row);
            }
            for w in list(&i["bowling"]) {
                let f = figs.entry((s(&w["id"]), s(vs))).or_insert_with(|| {
                    let who = json!({"name": w["name"], "team": vs, "vs": team});
                    (0, 0, vec![], who)
                });
                f.0 += g(w, "wickets");
                f.1 += g(w, "runs");
                f.2.push(format!("{}/{}", w["wickets"], w["runs"]));
            }
            for p in list(&i["partnerships"]) {
                let best = pships.get(&g(p, "wkt"));
                if best.is_none_or(|b| g(p, "runs") > g(b, "runs")) {
                    let row = json!({"wkt": p["wkt"], "runs": p["runs"], "balls": p["balls"],
                        "batters": p["batters"], "team": team, "vs": vs, "unbroken": truthy(p.get("unbroken"))});
                    pships.insert(g(p, "wkt"), with_tag(&tag, row));
                }
            }
            if i["ended"] == "target" {
                chases.push(with_tag(
                    &tag,
                    json!({"team": team, "vs": vs, "runs": i["runs"], "wickets": i["wickets"],
                           "target": i["target"]}),
                ));
            }
        }
        for (wickets, runs, innings, who) in figs.into_values() {
            let mut row = obj(&with_tag(&tag, who));
            row.insert("wickets".into(), wickets.into());
            row.insert("runs".into(), runs.into());
            row.insert("innings".into(), innings.into());
            match_figs.push(Value::Object(row));
        }
        for rows in tons.values().filter(|r| r.len() >= 2) {
            let each: Vec<String> = rows
                .iter()
                .map(|r| format!("{}{}", r["runs"], if r["not_out"] == true { "*" } else { "" }))
                .collect();
            twin.push(with_tag(
                &tag,
                json!({"name": rows[0]["name"], "team": rows[0]["team"], "vs": rows[0]["vs"], "scores": each}),
            ));
        }
        for e in list(&c["events"]).iter().filter(|e| e["kind"] == "hat_trick") {
            let inn = &c["innings"][(g(e, "innings") - 1).max(0) as usize];
            let text = s(&e["text"]);
            let who = text
                .strip_prefix("Hat-trick for ")
                .unwrap_or(&text)
                .trim_end_matches('!');
            hat.push(with_tag(
                &tag,
                json!({"name": who, "team": inn["bowling_team"], "vs": inn["team"], "over": e["over"]}),
            ));
        }
        let r = &c["result"];
        let to = match r["by"].as_str() {
            Some("innings") => &mut by_innings,
            Some("wickets") => &mut by_wickets,
            _ => continue,
        };
        to.push(with_tag(
            &tag,
            json!({"winner": r["winner"], "loser": r["loser"], "margin": r["margin"], "text": r["text"]}),
        ));
    }
    let mut tons: Vec<Value> = scores.iter().filter(|x| g(x, "runs") >= 100).cloned().collect();
    tons.sort_by_key(|x| (-g(x, "runs"), g(x, "balls")));
    match_figs.sort_by_key(|x| (-g(x, "wickets"), g(x, "runs")));
    let over = |m: i64| tons.iter().filter(|x| g(x, "runs") >= m).count();
    let (doubles, triples) = (over(200), over(300));
    let ten: Vec<Value> = match_figs.iter().filter(|f| g(f, "wickets") >= 10).cloned().collect();
    let mut rec: Map<String, Value> = obj(&records(cards, n));
    rec.retain(|k, _| SHARED.contains(&k.as_str()));
    rec.extend(obj(&json!({
        "hundreds": {"hundreds": tons.len(), "doubles": doubles, "triples": triples, "list": first(tons, n)},
        "longest_innings": top(&scores, n, |x| (-g(x, "balls"), -g(x, "runs"))),
        "carried_bat": top(&carried, n, |x| -g(x, "runs")),
        "hundred_in_each_innings": first(twin, n),
        "best_match_bowling": first(match_figs, n),
        "ten_wicket_matches": first(ten, n),
        "hat_tricks": first(hat, n),
        "best_partnerships": pships.into_values().collect::<Vec<_>>(),
        "highest_successful_chases": top(&chases, n, |x| -g(x, "runs")),
        "biggest_wins_by_an_innings": top(&by_innings, n, |x| -g(x, "margin")),
        "biggest_wins_by_wickets": top(&by_wickets, n, |x| -g(x, "margin")),
        "narrowest_wins_by_wickets": top(&by_wickets, n, |x| g(x, "margin")),
    })));
    Value::Object(rec)
}
