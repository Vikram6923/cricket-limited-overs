//! Test series (engine/test_series.py): a host, its grounds in rotation, every match played, the series result and
//! the Test statistics.

use crate::control::{Card, Desk};
use crate::data::{Data, Fmt};
use crate::py;
use crate::scorebook::{all_out, impact_of, of_team};
use crate::test_match::{TestMatch, TestSpec};
use crate::test_records::test_records;
use crate::tournament::{
    given, int, list, match_players, match_seed, name, obj, s, strings, team_spec, tournament_stats, truthy, turnout,
    values, wins,
};
use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::borrow::Borrow;
use std::collections::HashSet;
use std::sync::Arc;

pub const ORDINALS: [&str; 6] = ["1st", "2nd", "3rd", "4th", "5th", "6th"];
/// A saved side is a nation's when at least this many of its players are.
const MIN_NATION: usize = 6;

/// `home_grounds`: host -> its Test grounds, most used lately first.
pub fn home_grounds(data: &Data) -> Map<String, Value> {
    let all: Option<Value> = data.parse_optional("home_grounds.json").ok().flatten();
    all.map(|v| obj(&v["test_grounds"])).unwrap_or_default()
}

/// `nation_of`: the country a side plays for: its "nation" (a historical side), its name when that is a Test nation,
/// or the nation most of its players have played Tests for.
pub fn nation_of(data: &Data, grounds: &Map<String, Value>, spec: &Value) -> Option<String> {
    if let Some(n) = spec["nation"].as_str().filter(|n| !n.is_empty()) {
        return Some(n.to_string());
    }
    if grounds.contains_key(&name(spec)) {
        return Some(name(spec));
    }
    let rows = &data.ratings(Fmt::Test).players;
    let ids = ["squad", "players"]
        .iter()
        .map(|k| list(&spec[*k]))
        .find(|x| !x.is_empty());
    let mut count: IndexMap<&str, usize> = IndexMap::new();
    for x in ids.unwrap_or_default() {
        let id = x.as_str().or_else(|| x["id"].as_str()).unwrap_or_default();
        if let Some(t) = rows.get(id).and_then(|r| r.team.as_deref()).filter(|t| !t.is_empty()) {
            *count.entry(t).or_insert(0) += 1;
        }
    }
    py::max_by_key(count, |x| x.1)
        .filter(|x| x.1 >= MIN_NATION)
        .map(|x| x.0.to_string())
}

/// `innings_scores`: one line per side: "India 220 & 310/5d".
pub fn innings_scores(card: &Value) -> Vec<String> {
    let empty = Vec::new();
    let teams = card["teams"].as_array().unwrap_or(&empty);
    let inns = card["innings"].as_array().unwrap_or(&empty);
    let mut out = Vec::new();
    for t in teams {
        let parts: Vec<String> = inns
            .iter()
            .filter(|i| i["team"] == *t)
            .map(|i| {
                let mut s = i["runs"].to_string();
                if !all_out(i) {
                    s = format!("{s}/{}", i["wickets"]);
                }
                let d = if i["declared"] == true { "d" } else { "" };
                let fo = if i["follow_on"] == true { " (f/o)" } else { "" };
                format!("{s}{d}{fo}")
            })
            .collect();
        if !parts.is_empty() {
            out.push(format!("{} {}", t.as_str().unwrap_or(""), parts.join(" & ")));
        }
    }
    out
}

/// `summary_card`: a short line per Test for listings.
pub fn summary_card(c: &Value) -> Value {
    json!({"match_no": c["match_no"], "stage": c["stage"], "teams": c["teams"], "venue": c["venue"],
           "scores": innings_scores(c), "result": c["result"]["text"], "days": list(&c["days"]).len(),
           "player_of_match": c["player_of_match"]["name"]})
}

/// A bowler in a side, and best (wickets, runs, match number) with the ten-wicket matches.
type MatchFigures = IndexMap<(String, String), ((i64, i64, Value), i64)>;

/// `match_figures`: a bowler's figures over both innings of a match.
fn match_figures<C: Borrow<Value>>(cards: &[C]) -> MatchFigures {
    let mut out = MatchFigures::new();
    for c in values(cards) {
        let mut tot: IndexMap<(String, String), (i64, i64)> = IndexMap::new();
        for inn in list(&c["innings"]) {
            for w in list(&inn["bowling"]) {
                let t = tot.entry((s(&w["id"]), s(&inn["bowling_team"]))).or_default();
                t.0 += int(&w["wickets"]);
                t.1 += int(&w["runs"]);
            }
        }
        for (k, (wk, rn)) in tot {
            let now = (wk, rn, c["match_no"].clone());
            let r = out.entry(k).or_insert_with(|| (now.clone(), 0));
            r.1 += i64::from(wk >= 10);
            if (wk, -rn) > (r.0.0, -r.0.1) {
                r.0 = now;
            }
        }
    }
    out
}

/// `points`: the Test ranking by points: each match's balanced points summed, with each player's impact over the
/// series beside it.
fn points<C: Borrow<Value>>(cards: &[C]) -> Vec<Value> {
    #[derive(Default)]
    struct P {
        name: Value,
        runs: i64,
        wickets: i64,
        /// batting, bowling, fielding, winning
        pts: [f64; 4],
        impact: f64,
        impact_pts: f64,
    }
    let mut people: IndexMap<(String, String), P> = IndexMap::new();
    for c in values(cards) {
        // with anyone hurt and replaced (one man can be in both teams)
        let mut men: IndexMap<(String, String), Value> = IndexMap::new();
        for (t, xi) in match_players(c) {
            for (id, name) in xi {
                men.insert((id, t.clone()), name);
            }
        }
        for ((pid, t), name) in &men {
            let Some(v) = of_team(c, "points", pid, t) else {
                continue;
            };
            let p = people.entry((pid.clone(), t.clone())).or_insert_with(|| P {
                name: name.clone(),
                ..P::default()
            });
            for (k, x) in p.pts.iter_mut().enumerate() {
                *x += v[k].as_f64().unwrap_or(0.0);
            }
        }
        for man in men.keys() {
            if let Some(v) = impact_of(c, &man.0, &man.1)
                && let Some(p) = people.get_mut(man)
            {
                p.impact += v;
                p.impact_pts += v * c["runs_per_win"].as_f64().unwrap_or(0.0);
            }
        }
        for inn in list(&c["innings"]) {
            for b in list(&inn["batting"]) {
                if let Some(p) = people.get_mut(&(s(&b["id"]), s(&inn["team"]))) {
                    p.runs += int(&b["runs"]);
                }
            }
            for w in list(&inn["bowling"]) {
                if let Some(p) = people.get_mut(&(s(&w["id"]), s(&inn["bowling_team"]))) {
                    p.wickets += int(&w["wickets"]);
                }
            }
        }
    }
    let went = turnout(cards);
    let mut rows: Vec<(f64, String, Value)> = people
        .into_iter()
        .map(|((id, team), p)| {
            let catches = py::round_int(p.pts[2] / 5.0);
            let [bat, bowl, field, win] = p.pts.map(|x| py::round(x, 1));
            let balanced = py::round(bat + bowl + field + win, 1);
            let impact_pts = py::round(p.impact_pts, 1);
            let [matches, wins, pom] = went.get(&(id.clone(), team.clone())).copied().unwrap_or_default();
            let row = json!({"id": id, "name": p.name, "team": team, "runs": p.runs, "wickets": p.wickets,
                "catches": catches, "bat_pts": bat, "bowl_pts": bowl, "field_pts": field, "win_pts": win,
                "sr_bonus": 0.0, "econ_bonus": 0.0, "impact": py::round(p.impact, 3), "impact_pts": impact_pts,
                "matches": matches, "wins": wins, "pom": pom,
                "balanced": balanced, "score": py::round(balanced + impact_pts, 1)});
            (balanced, s(&row["name"]), row)
        })
        .collect();
    rows.sort_by(|a, b| (-a.0).partial_cmp(&-b.0).expect("a number").then_with(|| a.1.cmp(&b.1)));
    ranked(rows.into_iter().map(|r| r.2).collect())
}

/// The rows with their "rank", from 1.
fn ranked(mut rows: Vec<Value>) -> Vec<Value> {
    for (i, r) in rows.iter_mut().enumerate() {
        r["rank"] = (i + 1).into();
    }
    rows
}

/// `test_stats`: the limited-overs tables with the Test columns, records and rankings.
pub fn test_stats<C: Borrow<Value>>(cards: &[C]) -> Map<String, Value> {
    let mut st = tournament_stats(cards, &wins(cards));
    let figs = match_figures(cards);
    for r in st["bowling"].as_array_mut().into_iter().flatten() {
        let f = figs.get(&(s(&r["id"]), s(&r["team"])));
        r["ten_w"] = f.map_or(0, |f| f.1).into();
        r["best_match_figures"] = f.map_or(Value::Null, |f| format!("{}/{}", f.0.0, f.0.1).into());
        r["best_match_no"] = f.map_or(Value::Null, |f| f.0.2.clone());
    }
    let rank = points(cards);
    let valued = values(cards).all(|c| c.get("impact").is_some());
    let mvp = if valued {
        let mut by_score = rank.clone();
        by_score.sort_by(|a, b| {
            let f = |x: &Value| -x["score"].as_f64().unwrap_or(0.0);
            f(a).partial_cmp(&f(b)).expect("a number")
        });
        json!({"official": ranked(by_score), "balanced": rank, "kind": "test"})
    } else {
        json!({"official": rank, "balanced": rank, "kind": "test_points"})
    };
    st.insert("mvp".into(), mvp);
    st.insert("records".into(), test_records(cards, 10));
    st
}

/// The arguments of `play_test_series` / `play_wtc` themselves; the others go to every Test.
pub(crate) fn match_args(args: &Value, own: &[&str]) -> Map<String, Value> {
    let own: HashSet<&str> = own.iter().copied().collect();
    obj(args)
        .into_iter()
        .filter(|(k, _)| !own.contains(k.as_str()))
        .collect()
}

/// One Test of a run, from `simulate_match`'s arguments.
pub(crate) async fn simulate(data: &Data, args: Map<String, Value>, desk: &Desk) -> Result<Value, String> {
    let spec: TestSpec = serde_json::from_value(Value::Object(args)).map_err(|e| e.to_string())?;
    Ok(TestMatch::at_desk(data, &spec, desk.clone())?.play_on().await)
}

/// `play_test_series`: a series of n Tests; all are played, unless best_of.
pub(crate) async fn series(data: &Data, args: &Value, desk: Desk) -> Result<Value, String> {
    let n = args.get("n").and_then(Value::as_i64).unwrap_or(3);
    if !(1..=ORDINALS.len() as i64).contains(&n) {
        return Err(format!("A Test series has 1 to {} matches.", ORDINALS.len()));
    }
    let mut a = team_spec(data, Fmt::Test, &args["team_a"])?;
    let mut b = team_spec(data, Fmt::Test, &args["team_b"])?;
    let (na, nb) = (name(&a), name(&b));
    if na == nb {
        return Err("The two sides need different names.".into());
    }
    let homes = home_grounds(data);
    for sp in [&mut a, &mut b] {
        if sp.get("nation").is_none() {
            sp["nation"] = nation_of(data, &homes, sp).into();
        }
    }
    let host = match args["host"].as_str().filter(|h| !h.is_empty()) {
        Some("neutral") => None,
        Some(h) => Some(h.to_string()),
        None => a["nation"]
            .as_str()
            .filter(|x| homes.contains_key(*x))
            .map(String::from),
    };
    let seed = args["seed"]
        .as_i64()
        .ok_or("a seed is needed (Python draws one at random)")?;
    let year = args["year"].as_i64().unwrap_or(2025);
    let venues = strings(args.get("venues"));
    let pool = if venues.is_empty() {
        strings(host.as_ref().and_then(|h| homes.get(h)))
    } else {
        venues.clone()
    };
    let best_of = truthy(args.get("best_of"));
    let kw = match_args(
        args,
        &[
            "team_a", "team_b", "n", "fmt", "comp", "year", "venues", "seed", "host", "control", "skill", "best_of",
            "rain",
        ],
    );
    let mut cards: Vec<Card> = Vec::new();
    let won = |cards: &[Card]| {
        let w = wins(cards);
        let of = |t: &str| w.get(t).copied().unwrap_or(0);
        (of(&na), of(&nb))
    };
    for i in 0..n {
        let k = i as usize;
        let venue = if pool.is_empty() {
            Value::Null
        } else {
            pool[k % pool.len()].clone().into()
        };
        let stage = if n == 1 {
            "Only Test".to_string()
        } else {
            format!("{} Test", ORDINALS[k])
        };
        let mut m = kw.clone();
        if let Some(s) = args.get("skill").filter(|s| truthy(Some(s))) {
            m.insert("skill".into(), s.clone());
        }
        if let Some(h) = host.as_ref().filter(|_| venues.is_empty()) {
            m.insert("host".into(), h.clone().into());
        }
        desk.set_context(json!({"stage": stage, "match_no": i + 1, "knockout": false, "venue": venue}));
        m.extend(obj(
            &json!({"team_a": a, "team_b": b, "fmt": "test", "comp": args["comp"], "year": year,
                             "venue": venue, "seed": match_seed(seed, k + 1)}),
        ));
        if let Some(card) = desk.resumed().and_then(|r| r.cards.as_ref()?.get(&(i + 1)).cloned()) {
            cards.push(card);
        } else {
            desk.match_next(&a, &b).await;
            let mut card = simulate(data, m, &desk).await?;
            card["match_no"] = (i + 1).into();
            card["knockout"] = false.into();
            card["stage"] = stage.into();
            let card = Arc::new(card);
            cards.push(card.clone());
            desk.match_played(&card).await;
        }
        let (wa, wb) = won(&cards);
        if best_of && (wa - wb).abs() > n - i - 1 {
            break;
        }
    }
    let (wa, wb) = won(&cards);
    let text = if n == 1 {
        s(&cards[0]["result"]["text"])
    } else if wa == wb {
        format!("Series drawn {wa}-{wb}")
    } else if wa > wb {
        format!("{na} won the series {wa}-{wb}")
    } else {
        format!("{nb} won the series {wb}-{wa}")
    };
    let winner = match wa.cmp(&wb) {
        std::cmp::Ordering::Greater => Some(&na),
        std::cmp::Ordering::Less => Some(&nb),
        std::cmp::Ordering::Equal => None,
    };
    let stats = test_stats(&cards);
    let score: Map<String, Value> = [(na.clone(), wa.into()), (nb.clone(), wb.into())].into_iter().collect();
    let mut out = obj(
        &json!({"kind": "series", "format": "test", "competition": cards[0]["competition"],
        "year": year, "seed": seed, "teams": [na, nb], "score": score, "draws": cards.len() as i64 - wa - wb,
        "host": host, "home": cards[0]["conditions"]["home"], "result": text, "winner": winner,
        "player_of_series": stats["mvp"]["official"][0],
        "fixtures": values(&cards).map(summary_card).collect::<Vec<_>>()}),
    );
    out.insert("matches".into(), given(cards));
    out.insert("best_of".into(), if best_of { n.into() } else { Value::Null });
    out.insert("tests".into(), n.into());
    out.extend(stats);
    Ok(Value::Object(out))
}
