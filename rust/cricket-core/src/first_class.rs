//! Domestic first-class seasons (engine/first_class.py): the County Championship, the Sheffield Shield and the Plunket
//! Shield, with their divisions, points, bonus points, fixtures and the Shield final. A season is data/
//! first_class_seasons.json's record with its competition's code ("comp") and label.

use crate::control::{Desk, Run};
use crate::data::{Data, Fmt};
use crate::leagues::FIRST_CLASS;
use crate::py;
use crate::test_series::{summary_card, test_stats};
use crate::tournament::{Runner, desk_of, given, int, list, name, obj, s, strings, team_spec, truthy, values};
use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::sync::Arc;

/// The minimum day's overs in all three competitions.
const DAY_OVERS: i64 = 96;

/// `rules`: the points and match length of a competition in a season's year. bat: run thresholds worth one batting
/// point each, or {"per_run", "over"}; bowl: wicket thresholds worth one bowling point each, or {"per_wkt"}; overs: the
/// first-innings overs the bonus points count.
pub fn rules(comp: &str, year: i64) -> Result<Value, String> {
    Ok(match comp {
        "cch" => json!({"win": 16, "draw": if year <= 2019 || year == 2023 { 5 } else { 8 }, "tie": 8, "overs": 110,
            "bat": if year <= 2022 { [200, 250, 300, 350, 400] } else { [250, 300, 350, 400, 450] },
            "bowl": [3, 6, 9], "days": 4, "final": null}),
        "ssh" => json!({"win": 6, "draw": 1, "tie": 3, "overs": 100, "bat": {"per_run": 0.01, "over": 200},
            "bowl": {"per_wkt": 0.1}, "days": 4,
            "final": {"days": 5, "draw": if year >= 2018 { "bonus" } else { "placed" }}}),
        "pks" => json!({"win": 12, "draw": 0, "tie": 6, "overs": 110, "bat": [200, 250, 300, 350],
            "bowl": [3, 5, 7, 9], "days": 4, "final": null}),
        _ => return Err(format!("not a first-class competition: {}", py::repr(comp))),
    })
}

// ------------------------------------------------------------------------------------------------ points

/// `_at`: (runs, wickets) of an innings at the end of `overs` overs, or at its end if that came first.
fn at(inn: &Value, overs: i64) -> (i64, i64) {
    let mut now = (0, 0);
    for o in list(&inn["overs_log"]) {
        if int(&o["over"]) > overs {
            return now;
        }
        now = (int(&o["total"]), int(&o["wickets"]));
    }
    (int(&inn["runs"]), int(&inn["wickets"]))
}

/// `bonus_points`: side -> [batting points, bowling points] from the two first innings (r: `rules`).
fn bonus_points(card: &Value, r: &Value) -> IndexMap<String, [f64; 2]> {
    let mut out: IndexMap<String, [f64; 2]> = list(&card["teams"]).iter().map(|t| (s(t), [0.0; 2])).collect();
    let mut seen: Vec<&Value> = Vec::new();
    let reached = |marks: &Value, x: i64| list(marks).iter().filter(|m| x >= int(m)).count() as f64;
    for inn in list(&card["innings"]) {
        if seen.contains(&&inn["team"]) {
            continue;
        }
        seen.push(&inn["team"]);
        let (runs, wkts) = at(inn, int(&r["overs"]));
        let bat = match r["bat"]["per_run"].as_f64() {
            Some(p) => (runs - int(&r["bat"]["over"])).max(0) as f64 * p,
            None => reached(&r["bat"], runs),
        };
        let bowl = match r["bowl"]["per_wkt"].as_f64() {
            Some(p) => wkts as f64 * p,
            None => reached(&r["bowl"], wkts),
        };
        out[&s(&inn["team"])][0] += py::round(bat, 2);
        out[&s(&inn["bowling_team"])][1] += py::round(bowl, 2);
    }
    out
}

/// `fc_table`: a division's table; "nrr" holds the runs-per-wicket ratio.
pub fn fc_table(cards: &[&Value], teams: &[String], r: &Value) -> Vec<Value> {
    #[derive(Default)]
    struct Row {
        played: i64,
        won: i64,
        lost: i64,
        drawn: i64,
        tied: i64,
        /// batting, bowling, all
        points: [f64; 3],
        /// runs and wickets, for and against
        made: (i64, i64),
        gave: (i64, i64),
    }
    let mut rows: IndexMap<String, Row> = teams.iter().map(|t| (t.clone(), Row::default())).collect();
    for c in cards {
        let names = strings(c.get("teams"));
        if !names.iter().all(|n| rows.contains_key(n)) {
            continue;
        }
        for inn in list(&c["innings"]) {
            let (runs, w) = (int(&inn["runs"]), int(&inn["wickets"]));
            let bat = &mut rows[&s(&inn["team"])].made;
            *bat = (bat.0 + runs, bat.1 + w);
            let bowl = &mut rows[&s(&inn["bowling_team"])].gave;
            *bowl = (bowl.0 + runs, bowl.1 + w);
        }
        for (t, [bat, bowl]) in bonus_points(c, r) {
            let p = &mut rows[&t].points;
            p[0] += bat;
            p[1] += bowl;
            p[2] += bat + bowl;
        }
        for n in &names {
            rows[n].played += 1;
        }
        let res = &c["result"];
        if res["type"] == "win" {
            let w = &mut rows[&s(&res["winner"])];
            w.won += 1;
            w.points[2] += int(&r["win"]) as f64;
            rows[&s(&res["loser"])].lost += 1;
        } else {
            for n in &names {
                let x = &mut rows[n];
                let k = if res["type"] == "tie" {
                    x.tied += 1;
                    "tie"
                } else {
                    x.drawn += 1;
                    "draw"
                };
                x.points[2] += int(&r[k]) as f64;
            }
        }
    }
    let mut out: Vec<(f64, f64, String, Row)> = rows
        .into_iter()
        .map(|(t, r)| {
            let per = |x: (i64, i64)| x.0 as f64 / x.1.max(1) as f64;
            let (f, a) = (per(r.made), per(r.gave));
            let ratio = if a != 0.0 { py::round(f / a, 3) } else { 0.0 };
            (py::round(r.points[2], 2), ratio, t, r)
        })
        .collect();
    out.sort_by(|x, y| {
        (y.0.total_cmp(&x.0))
            .then(y.3.won.cmp(&x.3.won))
            .then(y.1.total_cmp(&x.1))
            .then(x.2.cmp(&y.2))
    });
    out.into_iter()
        .enumerate()
        .map(|(i, (points, ratio, t, r))| {
            json!({"team": t, "played": r.played, "won": r.won, "lost": r.lost, "drawn": r.drawn, "tied": r.tied,
                   "no_result": 0, "bat_pts": py::round(r.points[0], 2), "bowl_pts": py::round(r.points[1], 2),
                   "points": points, "runs_for": r.made.0, "wkts_for": r.made.1, "runs_against": r.gave.0,
                   "wkts_against": r.gave.1, "nrr": ratio, "for": format!("{}/{}", r.made.0, r.made.1),
                   "against": format!("{}/{}", r.gave.0, r.gave.1), "pos": i + 1})
        })
        .collect()
}

// ------------------------------------------------------------------------------------------------ fixtures

type Pair = (String, String);

/// `round_robin`: rounds of (home, away) in which every side plays `games` matches: everyone once (the circle method),
/// then return matches with home and away swapped, round by round, until each side has its games.
fn round_robin(names: &[String], games: i64) -> Vec<Vec<Pair>> {
    let mut sides: Vec<Option<&String>> = names.iter().map(Some).collect();
    if sides.len() % 2 == 1 {
        sides.push(None);
    }
    let n = sides.len();
    let mut rounds: Vec<Vec<Pair>> = Vec::new();
    for r in 0..n.saturating_sub(1) {
        let mut pairs = Vec::new();
        for i in 0..n / 2 {
            if let (Some(a), Some(b)) = (sides[i], sides[n - 1 - i]) {
                let (h, w) = if (r + i) % 2 == 0 { (a, b) } else { (b, a) };
                pairs.push((h.clone(), w.clone()));
            }
        }
        rounds.push(pairs);
        sides[1..].rotate_right(1);
    }
    let mut played: IndexMap<String, i64> = names.iter().map(|t| (t.clone(), 0)).collect();
    for (a, b) in rounds.iter().flatten() {
        played[a] += 1;
        played[b] += 1;
    }
    for r in rounds.clone() {
        if played.values().all(|k| *k >= games) {
            break;
        }
        let back: Vec<Pair> = r
            .into_iter()
            .filter(|(a, b)| played[a] < games && played[b] < games)
            .map(|(a, b)| (b, a))
            .collect();
        for (a, b) in &back {
            played[a] += 1;
            played[b] += 1;
        }
        if !back.is_empty() {
            rounds.push(back);
        }
    }
    rounds
}

/// `fixtures`: (home, away) of a division in the order played: the season's real fixtures where the data has them all,
/// otherwise a round robin of its real number of games a side.
fn fixtures(season: &Value, division: &str) -> Vec<Pair> {
    let real = list(&season["fixtures"][division]);
    if !real.is_empty() {
        return real.iter().map(|f| (s(&f[0]), s(&f[1]))).collect();
    }
    let names = strings(season["divisions"].get(division));
    round_robin(&names, int(&season["games"][division])).concat()
}

fn divisions(season: &Value) -> Vec<String> {
    season["divisions"]
        .as_object()
        .map(|d| d.keys().cloned().collect())
        .unwrap_or_default()
}

/// `season`: one season of a competition (the newest without a name), with the competition's code and label.
pub fn season(data: &Data, comp: &str, name: Option<&str>) -> Option<Value> {
    let c = &data.first_class_data()[comp];
    let all = list(&c["seasons"]);
    let mut out = match name.filter(|n| !n.is_empty()) {
        Some(n) => all.iter().find(|x| x["season"] == n)?.clone(),
        None => all.first()?.clone(),
    };
    out["comp"] = comp.into();
    out["label"] = c["label"].clone();
    Some(out)
}

/// `match_total`: how many matches a season plays (for progress bars).
pub fn match_total(season: &Value) -> Result<i64, String> {
    let n: usize = divisions(season).iter().map(|d| fixtures(season, d).len()).sum();
    let r = rules(&s(&season["comp"]), int(&season["year"]))?;
    Ok(n as i64 + i64::from(truthy(r.get("final"))))
}

// ------------------------------------------------------------------------------------------------ playing

/// `f"{x:g}"`
pub(crate) fn general(x: f64) -> String {
    let six: f64 = format!("{x:.5e}").parse().expect("a number");
    six.to_string()
}

/// A first-class season to play step by step, stopping wherever a person (`control`) is asked. args: "season" (its
/// record), "seed", "control", "skill"; the others go to every match.
pub fn start_first_class<'d>(data: &'d Data, args: &Value) -> Result<Run<'d, Result<Value, String>>, String> {
    let desk = desk_of(args)?;
    let args = args.clone();
    Ok(Run::new(desk.clone(), async move { play(data, &args, desk).await }))
}

/// `play_first_class`
pub fn play_first_class(data: &Data, args: &Value) -> Result<Value, String> {
    start_first_class(data, args)?.finish(|_| Default::default())
}

async fn play(data: &Data, args: &Value, desk: Desk) -> Result<Value, String> {
    let season = &args["season"];
    let (comp, year) = (s(&season["comp"]), int(&season["year"]));
    let r = rules(&comp, year)?;
    let league = FIRST_CLASS
        .iter()
        .find(|l| l.code == comp)
        .ok_or("no such competition")?;
    let mut kw = obj(&json!({"days": r["days"], "day_overs": DAY_OVERS}));
    kw.extend(crate::test_series::match_args(
        args,
        &["season", "seed", "control", "skill"],
    ));
    let own = json!({"comp": comp, "year": year, "seed": args["seed"], "skill": args["skill"], "match_kw": kw});
    let mut run = Runner::new(data, Fmt::Test, &own, desk)?;
    let mut by_name: IndexMap<String, Value> = IndexMap::new();
    let mut grounds: IndexMap<String, Vec<String>> = IndexMap::new();
    for t in list(&season["teams"]) {
        // no home edge: both sides are the host country's
        let spec = json!({"name": t["name"], "squad": t["players"], "nation": t["name"]});
        by_name.insert(name(t), team_spec(data, Fmt::Test, &spec)?);
        grounds.insert(name(t), strings(t.get("grounds")));
    }
    run.tests.as_mut().expect("a runner of Tests").own_grounds = Some((grounds, league.home.to_string()));
    let divs = divisions(season);
    let lists: Vec<Vec<Pair>> = divs.iter().map(|d| fixtures(season, d)).collect();
    // the divisions play side by side, a round of each in turn, as a real season's calendar does
    for i in 0..lists.iter().map(Vec::len).max().unwrap_or(0) {
        for (d, l) in divs.iter().zip(&lists) {
            if let Some((h, a)) = l.get(i) {
                run.play(&by_name[h], &by_name[a], d, false, None).await?;
            }
        }
    }
    let mut tables: Vec<Vec<Value>> = Vec::new();
    for d in &divs {
        let cards: Vec<&Value> = values(&run.cards).filter(|c| c["stage"] == d.as_str()).collect();
        tables.push(fc_table(&cards, &strings(season["divisions"].get(d)), &r));
    }
    let side = |k: usize, i: usize| tables[k].get(i).map_or(Value::Null, |x| x["team"].clone());
    let (mut winner, mut runner_up) = (side(0, 0), side(0, 1));
    let mut knockouts = Vec::new();
    if truthy(r.get("final")) {
        let (f1, f2) = (s(&winner), s(&runner_up));
        let t = run.tests.as_mut().expect("a runner of Tests");
        t.match_kw.insert("days".into(), r["final"]["days"].clone());
        run.play(&by_name[&f1], &by_name[&f2], "Final", false, None).await?;
        let c = Arc::make_mut(run.cards.last_mut().expect("the final"));
        if !truthy(c["result"].get("winner")) {
            let (mut w, mut why) = (&f1, "as the side on top of the table".to_string());
            if r["final"]["draw"] == "bonus" {
                let bonus = bonus_points(c, &r);
                let of = |t: &String| bonus[t][0] + bonus[t][1];
                if of(&f1) != of(&f2) {
                    w = if of(&f1) > of(&f2) { &f1 } else { &f2 };
                    let l = if w == &f1 { &f2 } else { &f1 };
                    why = format!(
                        "on first-innings bonus points ({} to {})",
                        general(of(w)),
                        general(of(l))
                    );
                }
            }
            let res = &mut c["result"];
            let text = format!("{} - {w} win the Shield {why}", s(&res["text"]));
            res["winner"] = w.clone().into();
            res["loser"] = if w == &f1 { &f2 } else { &f1 }.clone().into();
            res["by"] = res["type"].clone();
            res["text"] = text.into();
        }
        c["knockout"] = true.into();
        (winner, runner_up) = (c["result"]["winner"].clone(), c["result"]["loser"].clone());
        knockouts.push(
            json!({"stage": "Final", "match_no": c["match_no"], "teams": [f1, f2], "winner": winner,
                              "result": c["result"]["text"]}),
        );
    }
    let (mut promoted, mut relegated) = (Vec::new(), Vec::new());
    if tables.len() > 1 {
        let (up, down) = (int(&season["up"]) as usize, int(&season["down"]) as usize);
        let names = |t: &[Value]| t.iter().map(|x| x["team"].clone()).collect::<Vec<_>>();
        relegated = names(&tables[0][tables[0].len().saturating_sub(down)..]);
        promoted = names(&tables[1][..up.min(tables[1].len())]);
    }
    let stats = test_stats(&run.cards);
    let label = if truthy(season.get("label")) {
        s(&season["label"])
    } else {
        league.label.into()
    };
    let groups = season["divisions"].clone();
    let teams: Vec<String> = divs.iter().flat_map(|d| strings(season["divisions"].get(d))).collect();
    let by_division: Map<String, Value> = divs.iter().cloned().zip(tables.into_iter().map(Value::Array)).collect();
    let real = if truthy(season.get("real")) {
        season["real"].clone()
    } else {
        json!({})
    };
    let knockout = if truthy(r.get("final")) { "final" } else { "none" };
    let mut out = obj(
        &json!({"kind": "tournament", "format": "test", "competition": comp, "year": year,
        "seed": run.seed, "season": season["season"], "label": label,
        "settings": {"rounds": 2, "groups": groups, "knockout": knockout, "win_points": r["win"], "advance": null},
        "first_class": {"cup": comp, "season": season["season"], "rules": r, "divisions": divs,
                        "promoted": promoted, "relegated": relegated, "real": real},
        "teams": teams, "tables": by_division, "knockouts": knockouts, "super_league": {},
        "winner": winner, "runner_up": runner_up, "player_of_series": stats["mvp"]["official"][0],
        "fixtures": values(&run.cards).map(summary_card).collect::<Vec<_>>()}),
    );
    out.insert("matches".into(), given(std::mem::take(&mut run.cards)));
    out.extend(stats);
    Ok(Value::Object(out))
}
