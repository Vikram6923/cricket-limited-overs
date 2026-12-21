//! Port of engine/tournament.py, limited overs: series and tournaments (docs/rust_rewrite_plan.md, phase 4).
//!
//! Phase 4 ports what the golden file plays: the match runner (seeds, venues, a knockout's reserve day and its
//! higher-placed side), the points table with net run rate, round robins in groups, and the "final", "semis",
//! "ipl" and "none" knockouts. Still in Python only (phase 5): the "qf", "pre_qf" and Super League knockouts, the
//! Plate, and the statistics (`tournament_stats`, `records`, `mvp`, player of the series), so a result here has
//! no stats keys yet.
//!
//! Teams and options are JSON values shaped as Python's arguments (`play_series` and `play_tournament`'s keyword
//! arguments).

use crate::data::{Data, Fmt};
use crate::r#match::{Match, MatchSpec};
use crate::py;
use indexmap::IndexMap;
use serde_json::{Map, Value, json};

// ------------------------------------------------------------------------------------------------ helpers

/// `team_spec`: a copy of a team with every player given by name resolved to an id.
pub fn team_spec(data: &Data, fmt: Fmt, t: &Value) -> Result<Value, String> {
    let mut out = t.clone();
    for key in ["players", "squad", "order"] {
        if let Some(xs) = t.get(key).and_then(Value::as_array).filter(|x| !x.is_empty()) {
            let mut v = Vec::new();
            for x in xs {
                v.push(match x.as_str() {
                    Some(s) => Value::from(data.resolve(fmt, s)?),
                    None => x.clone(),
                });
            }
            out[key] = Value::Array(v);
        }
    }
    for key in ["keeper", "captain"] {
        if let Some(s) = t.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()) {
            out[key] = Value::from(data.resolve(fmt, s)?);
        }
    }
    Ok(out)
}

/// `_seed`: match `no`'s seed in a run with seed `base`.
pub fn match_seed(base: i64, no: usize) -> i64 {
    (py::crc32(&format!("{base}|{no}")) & 0x7FFF_FFFF) as i64
}

fn overs(balls: i64) -> String {
    format!("{}.{}", py::floordiv(balls, 6), py::modulo(balls, 6))
}

fn name(t: &Value) -> String {
    t["name"].as_str().unwrap_or_default().to_string()
}

fn int(v: &Value) -> i64 {
    v.as_i64().unwrap_or(0)
}

/// `_wins`: matches won per team, in the order of their first win.
pub fn wins(cards: &[Value]) -> IndexMap<String, i64> {
    let mut w = IndexMap::new();
    for c in cards {
        if let Some(t) = c["result"]
            .get("winner")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            *w.entry(t.to_string()).or_insert(0) += 1;
        }
    }
    w
}

/// `_summary_card`: a short line per match for listings.
pub fn summary_card(c: &Value) -> Value {
    let scores: Vec<String> = c["innings"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|i| {
            format!(
                "{} {}/{} ({})",
                i["team"].as_str().unwrap_or_default(),
                int(&i["runs"]),
                int(&i["wickets"]),
                i["overs"].as_str().unwrap_or_default()
            )
        })
        .collect();
    let pom = c
        .get("player_of_match")
        .filter(|p| p.is_object())
        .map_or(Value::Null, |p| p["name"].clone());
    json!({"match_no": c["match_no"], "stage": c["stage"], "teams": c["teams"],
           "venue": c.get("venue").cloned().unwrap_or(Value::Null), "scores": scores,
           "result": c["result"]["text"], "player_of_match": pom})
}

// ------------------------------------------------------------------------------------------------ runner

/// `_Runner`: plays matches with consistent numbering, seeds and venues.
pub struct Runner<'d> {
    data: &'d Data,
    fmt: Fmt,
    pub comp: String,
    year: i64,
    pub seed: i64,
    rain: bool,
    venues: Vec<String>,
    home: IndexMap<String, String>,
    ko_venues: Vec<String>,
    skill: Option<Value>,
    pub cards: Vec<Value>,
}

/// The options a runner takes from `play_series` / `play_tournament`'s arguments.
fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .unwrap_or_default()
}

fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64() != Some(0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(a)) => !a.is_empty(),
        Some(Value::Object(o)) => !o.is_empty(),
    }
}

impl<'d> Runner<'d> {
    /// From the call's arguments: fmt, comp, year, seed, venues, home_venues, knockout_venues, rain, skill.
    /// `control` (a person captaining) is phase 6.
    pub fn new(data: &'d Data, fmt: Fmt, args: &Value) -> Result<Self, String> {
        if truthy(args.get("control")) {
            return Err("a person captaining is not ported yet (phase 6)".into());
        }
        let seed = args
            .get("seed")
            .and_then(Value::as_i64)
            .ok_or("a seed is needed (Python draws one at random)")?;
        let home = args
            .get("home_venues")
            .and_then(Value::as_object)
            .map(|m| {
                m.iter()
                    .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_string())))
                    .collect()
            })
            .unwrap_or_default();
        Ok(Runner {
            data,
            fmt,
            comp: args
                .get("comp")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(fmt.intl())
                .to_string(),
            year: args.get("year").and_then(Value::as_i64).unwrap_or(2025),
            seed,
            rain: truthy(args.get("rain")),
            venues: strings(args.get("venues")),
            home,
            ko_venues: strings(args.get("knockout_venues")),
            skill: args.get("skill").filter(|s| truthy(Some(s))).cloned(),
            cards: Vec::new(),
        })
    }

    fn venue_for(&self, home: &str, knockout: bool) -> Option<String> {
        let n = self.cards.len();
        if knockout && !self.ko_venues.is_empty() {
            let k = self.cards.iter().filter(|c| truthy(c.get("knockout"))).count();
            return Some(self.ko_venues[k % self.ko_venues.len()].clone());
        }
        if let Some(v) = self.home.get(home).filter(|_| !knockout) {
            return Some(v.clone());
        }
        if !self.venues.is_empty() {
            return Some(self.venues[n % self.venues.len()].clone());
        }
        None
    }

    fn simulate(&self, a: &Value, b: &Value, venue: &Option<String>, seed: i64) -> Result<Value, String> {
        let mut spec = json!({"team_a": a, "team_b": b, "fmt": self.fmt.name(), "comp": self.comp,
                              "year": self.year, "venue": venue, "seed": seed, "rain_on": self.rain});
        if let Some(s) = &self.skill {
            spec["skill"] = s.clone();
        }
        let spec: MatchSpec = serde_json::from_value(spec).map_err(|e| e.to_string())?;
        Ok(Match::new(self.data, &spec)?.play())
    }

    /// `play`: the next match. A knockout needs a winner: a washed-out match goes to a reserve day (another
    /// seed), and if that or a tie no super over settled leaves none, the higher-placed side goes through.
    pub fn play(
        &mut self,
        a: &Value,
        b: &Value,
        stage: &str,
        knockout: bool,
        higher: Option<&str>,
    ) -> Result<Value, String> {
        let no = self.cards.len() + 1;
        let venue = self.venue_for(&name(a), knockout);
        let seed = match_seed(self.seed, no);
        let mut card = self.simulate(a, b, &venue, seed)?;
        let winner = higher.map_or_else(|| name(a), String::from);
        let loser = if winner == name(a) { name(b) } else { name(a) };
        if knockout && card["result"]["type"] == "no_result" {
            card = self.simulate(a, b, &venue, seed + 7919)?;
            let mut rain = vec![Value::from("Washed out; played on the reserve day.")];
            rain.extend(card["rain"].as_array().cloned().unwrap_or_default());
            card["rain"] = Value::Array(rain);
            if card["result"]["type"] == "no_result" {
                card["result"] = json!({"type": "no_result", "winner": winner, "loser": loser, "by": "no_result",
                    "text": format!("No result (reserve day washed out too) - {winner} go through as the \
                                     higher-placed side")});
            }
        }
        if knockout && !truthy(card["result"].get("winner")) {
            let r = card["result"].as_object().cloned().unwrap_or_default();
            let text = format!(
                "{} - {winner} go through as the higher-placed side",
                r["text"].as_str().unwrap_or("")
            );
            let mut r2 = r;
            r2.insert("winner".into(), winner.clone().into());
            r2.insert("loser".into(), loser.into());
            r2.insert("by".into(), "tie".into());
            r2.insert("text".into(), text.into());
            card["result"] = Value::Object(r2);
        }
        card["match_no"] = no.into();
        card["stage"] = stage.into();
        card["knockout"] = knockout.into();
        self.cards.push(card.clone());
        Ok(card)
    }
}

// ------------------------------------------------------------------------------------------------ tables

/// `points_table`: points and net run rate (ICC method), ordered by points, wins, NRR, name.
pub fn points_table(cards: &[Value], teams: &[String], win_points: i64) -> Vec<Value> {
    #[derive(Default)]
    struct Row {
        played: i64,
        won: i64,
        lost: i64,
        tied: i64,
        no_result: i64,
        points: i64,
        runs_for: i64,
        balls_for: i64,
        runs_against: i64,
        balls_against: i64,
    }
    let mut rows: IndexMap<String, Row> = teams.iter().map(|t| (t.clone(), Row::default())).collect();
    for c in cards {
        let names: Vec<String> = match c.get("teams").and_then(Value::as_array).filter(|a| !a.is_empty()) {
            Some(a) => a.iter().map(|x| x.as_str().unwrap_or_default().to_string()).collect(),
            None => c["innings"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|i| name_of(&i["team"]))
                .collect(),
        };
        if !names.iter().all(|n| rows.contains_key(n)) {
            continue;
        }
        let mut uniq: Vec<&String> = Vec::new();
        for n in &names {
            if !uniq.contains(&n) {
                uniq.push(n);
            }
        }
        let res = &c["result"];
        let nr = res["type"] == "no_result";
        let dls = truthy(res.get("dls"));
        let inns = c["innings"].as_array().cloned().unwrap_or_default();
        if !nr {
            for (k, inn) in inns.iter().enumerate() {
                let mut balls = if int(&inn["wickets"]) >= 10 {
                    int(&inn["max_overs"]) * 6
                } else {
                    int(&inn["balls"])
                };
                let mut runs = int(&inn["runs"]);
                if k == 0 && dls {
                    let i2 = &inns[1];
                    let par = res.get("par");
                    runs = par.map_or_else(|| int(&i2["target"]) - 1, int);
                    balls = if par.is_some() {
                        int(&i2["balls"])
                    } else {
                        int(&i2["max_overs"]) * 6
                    };
                }
                let bat = rows.get_mut(&name_of(&inn["team"])).expect("a team of this table");
                bat.runs_for += runs;
                bat.balls_for += balls;
                let bowl = rows
                    .get_mut(&name_of(&inn["bowling_team"]))
                    .expect("a team of this table");
                bowl.runs_against += runs;
                bowl.balls_against += balls;
            }
        }
        for n in &uniq {
            rows[*n].played += 1;
        }
        if nr {
            for n in &uniq {
                rows[*n].no_result += 1;
                rows[*n].points += py::floordiv(win_points, 2);
            }
        } else if let Some(w) = res.get("winner").and_then(Value::as_str).filter(|s| !s.is_empty()) {
            rows[w].won += 1;
            rows[w].points += win_points;
            rows[&name_of(&res["loser"])].lost += 1;
        } else {
            for n in &uniq {
                rows[*n].tied += 1;
                rows[*n].points += py::floordiv(win_points, 2);
            }
        }
    }
    let mut out: Vec<(String, Row, f64)> = rows
        .into_iter()
        .map(|(t, r)| {
            let f = if r.balls_for != 0 {
                (6 * r.runs_for) as f64 / r.balls_for as f64
            } else {
                0.0
            };
            let a = if r.balls_against != 0 {
                (6 * r.runs_against) as f64 / r.balls_against as f64
            } else {
                0.0
            };
            let nrr = py::round(f - a, 3);
            (t, r, nrr)
        })
        .collect();
    out.sort_by(|x, y| {
        (-x.1.points, -x.1.won)
            .cmp(&(-y.1.points, -y.1.won))
            .then((-x.2).partial_cmp(&-y.2).expect("a number"))
            .then(x.0.cmp(&y.0))
    });
    out.into_iter()
        .enumerate()
        .map(|(i, (t, r, nrr))| {
            json!({"team": t, "played": r.played, "won": r.won, "lost": r.lost, "tied": r.tied,
                   "no_result": r.no_result, "points": r.points, "runs_for": r.runs_for, "balls_for": r.balls_for,
                   "runs_against": r.runs_against, "balls_against": r.balls_against, "nrr": nrr,
                   "for": format!("{}/{}", r.runs_for, overs(r.balls_for)),
                   "against": format!("{}/{}", r.runs_against, overs(r.balls_against)), "pos": i + 1})
        })
        .collect()
}

fn name_of(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

// ------------------------------------------------------------------------------------------------ series

/// `play_series`: a bilateral series of n limited-overs matches (all n, or until decided with best_of).
pub fn play_series(data: &Data, args: &Value) -> Result<Value, String> {
    let fmt_name = args.get("fmt").and_then(Value::as_str).unwrap_or("t20");
    let fmt = Fmt::parse(fmt_name).ok_or_else(|| format!("unknown format {fmt_name:?}"))?;
    if fmt.overs().is_none() {
        return Err("a Test series is phase 7".into());
    }
    let a = team_spec(data, fmt, &args["team_a"])?;
    let b = team_spec(data, fmt, &args["team_b"])?;
    let n = args.get("n").and_then(Value::as_i64).unwrap_or(3);
    let best_of = truthy(args.get("best_of"));
    let mut run = Runner::new(data, fmt, args)?;
    let (na, nb) = (name(&a), name(&b));
    for i in 0..n {
        run.play(&a, &b, &format!("Match {}", i + 1), false, None)?;
        let w = wins(&run.cards);
        let (wa, wb) = (w.get(&na).copied().unwrap_or(0), w.get(&nb).copied().unwrap_or(0));
        if best_of && (wa - wb).abs() > n - i - 1 {
            break;
        }
    }
    let w = wins(&run.cards);
    let (wa, wb) = (w.get(&na).copied().unwrap_or(0), w.get(&nb).copied().unwrap_or(0));
    let mut text = if wa > wb {
        format!("{na} won the series {wa}-{wb}")
    } else if wb > wa {
        format!("{nb} won the series {wb}-{wa}")
    } else {
        format!("Series drawn {wa}-{wb}")
    };
    if n == 1 {
        text = run.cards[0]["result"]["text"].as_str().unwrap_or_default().to_string();
    }
    let winner = if wa > wb {
        Value::from(na.clone())
    } else if wb > wa {
        Value::from(nb.clone())
    } else {
        Value::Null
    };
    let mut score = Map::new();
    score.insert(na.clone(), wa.into());
    score.insert(nb.clone(), wb.into());
    Ok(
        json!({"kind": "series", "format": fmt.name(), "competition": run.comp, "year": run.year, "seed": run.seed,
              "teams": [na, nb], "score": score, "result": text, "winner": winner,
              "fixtures": run.cards.iter().map(summary_card).collect::<Vec<_>>(), "matches": run.cards,
              "best_of": if best_of { Value::from(n) } else { Value::Null }}),
    )
}

// ------------------------------------------------------------------------------------------------ tournament

/// Qualifiers each knockout needs in total.
fn ko_need(knockout: &str) -> Option<usize> {
    Some(match knockout {
        "semis" | "ipl" => 4,
        "final" => 2,
        "qf" | "super_league" | "super_league_semis" => 8,
        "pre_qf" => 10,
        _ => return None,
    })
}

/// `_group_lists`: the league's groups.
fn group_lists(names: &[String], groups: Option<&Value>) -> Result<Vec<Vec<String>>, String> {
    match groups {
        None | Some(Value::Null) => Ok(vec![names.to_vec()]),
        Some(Value::Number(n)) => {
            let g = n.as_u64().ok_or("groups: a whole number")? as usize;
            if g <= 1 {
                return Ok(vec![names.to_vec()]);
            }
            Ok((0..g)
                .map(|k| names.iter().skip(k).step_by(g).cloned().collect())
                .collect())
        }
        Some(Value::Array(a)) => Ok(a.iter().map(|g| strings(Some(g))).collect()),
        Some(_) => Err("groups: a number or lists of team names".into()),
    }
}

/// `_labels`
fn labels(n: usize, prefix: &str) -> Vec<String> {
    if n == 1 {
        return vec![if prefix.is_empty() {
            "League".into()
        } else {
            prefix.into()
        }];
    }
    (0..n)
        .map(|i| format!("{prefix} {}", (b'A' + i as u8) as char).trim().to_string())
        .collect()
}

/// `_per_group`
fn per_group(advance: Option<&Value>, need: usize, n_groups: usize) -> Result<Vec<usize>, String> {
    match advance {
        Some(Value::Array(a)) => {
            if a.len() != n_groups {
                return Err(format!("advance has {} entries for {n_groups} groups", a.len()));
            }
            Ok(a.iter().map(|k| k.as_u64().unwrap_or(0) as usize).collect())
        }
        v => {
            let k = v.and_then(Value::as_u64).filter(|k| *k != 0).map(|k| k as usize);
            Ok(vec![k.unwrap_or_else(|| 1.max(need / n_groups)); n_groups])
        }
    }
}

type Tables = IndexMap<String, Vec<Value>>;

/// `_seeded`: qualifiers as (team, group) ranked across groups.
fn seeded(tables: &Tables, labels: &[String], per: &[usize]) -> Vec<(String, String)> {
    let mut rows: Vec<(&Value, &String)> = Vec::new();
    for (label, k) in labels.iter().zip(per) {
        for r in tables[label].iter().take(*k) {
            rows.push((r, label));
        }
    }
    rows.sort_by(|x, y| {
        let (a, b) = (x.0, y.0);
        int(&a["pos"])
            .cmp(&int(&b["pos"]))
            .then((-int(&a["points"])).cmp(&-int(&b["points"])))
            .then(
                (-a["nrr"].as_f64().unwrap_or(0.0))
                    .partial_cmp(&-b["nrr"].as_f64().unwrap_or(0.0))
                    .expect("a number"),
            )
            .then(a["team"].as_str().cmp(&b["team"].as_str()))
    });
    rows.into_iter()
        .map(|(r, l)| (name_of(&r["team"]), l.clone()))
        .collect()
}

/// `_round_robin`: rounds of single round robins, each side at home in about half its games.
fn round_robin(
    run: &mut Runner,
    by_name: &IndexMap<String, Value>,
    labels: &[String],
    lists: &[Vec<String>],
    rounds: i64,
    stage_of: impl Fn(&str) -> String,
) -> Result<(), String> {
    for rnd in 0..rounds {
        for (label, names) in labels.iter().zip(lists) {
            for i in 0..names.len() {
                for j in i + 1..names.len() {
                    let (x, y) = (&names[i], &names[j]);
                    let (home, away) = if ((i + j) % 2 == 1) == (rnd % 2 == 0) {
                        (x, y)
                    } else {
                        (y, x)
                    };
                    run.play(&by_name[home], &by_name[away], &stage_of(label), false, None)?;
                }
            }
        }
    }
    Ok(())
}

/// `_tables`
fn tables(cards: &[Value], labels: &[String], lists: &[Vec<String>], win_points: i64) -> Tables {
    labels
        .iter()
        .zip(lists)
        .map(|(label, names)| {
            let cs: Vec<Value> = cards
                .iter()
                .filter(|c| {
                    c["teams"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .all(|t| names.iter().any(|n| t == n))
                })
                .cloned()
                .collect();
            (label.clone(), points_table(&cs, names, win_points))
        })
        .collect()
}

/// `_knockouts` for the knockouts ported so far: champion, runner-up, and the matches added to `ko`.
fn knockouts(
    run: &mut Runner,
    by_name: &IndexMap<String, Value>,
    tables: &Tables,
    labels: &[String],
    knockout: &str,
    advance: Option<&Value>,
    ko: &mut Vec<Value>,
) -> Result<(Value, Value), String> {
    if knockout == "none" {
        let top = &tables[&labels[0]];
        let ru = top.get(1).map_or(Value::Null, |r| r["team"].clone());
        return Ok((top[0]["team"].clone(), ru));
    }
    if !["final", "semis", "ipl"].contains(&knockout) {
        return Err(format!("the {knockout:?} knockout is not ported yet (phase 5)"));
    }
    let need = ko_need(knockout).expect("a knockout");
    if knockout == "ipl" && labels.len() != 1 {
        return Err("IPL-style playoffs need a single league".into());
    }
    let per = per_group(advance, need, labels.len())?;
    let seeds = seeded(tables, labels, &per);
    let rank: IndexMap<String, usize> = seeds.iter().enumerate().map(|(i, (t, _))| (t.clone(), i)).collect();
    let q: IndexMap<&String, Vec<String>> = labels
        .iter()
        .zip(&per)
        .map(|(l, k)| (l, tables[l].iter().take(*k).map(|r| name_of(&r["team"])).collect()))
        .collect();
    let mut ko_match = |t1: &str, t2: &str, stage: &str| -> Result<(String, String), String> {
        let higher = if rank[t2] < rank[t1] { t2 } else { t1 };
        let c = run.play(&by_name[t1], &by_name[t2], stage, true, Some(higher))?;
        let (w, l) = (name_of(&c["result"]["winner"]), name_of(&c["result"]["loser"]));
        ko.push(
            json!({"stage": stage, "match_no": c["match_no"], "teams": [t1, t2], "winner": w,
                       "result": c["result"]["text"]}),
        );
        Ok((w, l))
    };
    let first = &q[&labels[0]];
    let (champ, ru) = match knockout {
        "final" => {
            let (f1, f2) = if labels.len() == 1 {
                (first[0].clone(), first[1].clone())
            } else {
                (first[0].clone(), q[&labels[1]][0].clone())
            };
            ko_match(&f1, &f2, "Final")?
        }
        "semis" => {
            let pairs: Vec<(String, String)> = if labels.len() == 1 {
                vec![
                    (first[0].clone(), first[3].clone()),
                    (first[1].clone(), first[2].clone()),
                ]
            } else if labels.len() == 2 {
                let (a, b) = (first, &q[&labels[1]]);
                vec![(a[0].clone(), b[1].clone()), (b[0].clone(), a[1].clone())]
            } else {
                // more groups: the qualifiers ranked by group standing, then points and NRR
                let mut allq: Vec<&Value> = Vec::new();
                for (l, k) in labels.iter().zip(&per) {
                    allq.extend(tables[l].iter().take(*k));
                }
                allq.sort_by(|a, b| {
                    int(&a["pos"])
                        .cmp(&int(&b["pos"]))
                        .then((-int(&a["points"])).cmp(&-int(&b["points"])))
                        .then(
                            (-a["nrr"].as_f64().unwrap_or(0.0))
                                .partial_cmp(&-b["nrr"].as_f64().unwrap_or(0.0))
                                .expect("a number"),
                        )
                });
                let s: Vec<String> = allq.iter().take(4).map(|r| name_of(&r["team"])).collect();
                vec![(s[0].clone(), s[3].clone()), (s[1].clone(), s[2].clone())]
            };
            let (w1, _) = ko_match(&pairs[0].0, &pairs[0].1, "Semi-final 1")?;
            let (w2, _) = ko_match(&pairs[1].0, &pairs[1].1, "Semi-final 2")?;
            ko_match(&w1, &w2, "Final")?
        }
        _ => {
            let s = first;
            let (w_q1, l_q1) = ko_match(&s[0], &s[1], "Qualifier 1")?;
            let (w_el, _) = ko_match(&s[2], &s[3], "Eliminator")?;
            let (w_q2, _) = ko_match(&l_q1, &w_el, "Qualifier 2")?;
            ko_match(&w_q1, &w_q2, "Final")?
        }
    };
    Ok((champ.into(), ru.into()))
}

/// `play_tournament`: a league stage (round robin, `rounds` times, optionally in groups), then knockouts.
pub fn play_tournament(data: &Data, args: &Value) -> Result<Value, String> {
    let fmt_name = args.get("fmt").and_then(Value::as_str).unwrap_or("t20");
    let fmt = Fmt::parse(fmt_name).ok_or_else(|| format!("unknown format {fmt_name:?}"))?;
    if fmt.overs().is_none() {
        return Err("a Test tournament is phase 7".into());
    }
    let knockout = args.get("knockout").and_then(Value::as_str).unwrap_or("semis");
    if truthy(args.get("plate")) {
        return Err("the Plate is not ported yet (phase 5)".into());
    }
    let mut specs = Vec::new();
    for t in args["teams"].as_array().ok_or("teams: a list")? {
        specs.push(team_spec(data, fmt, t)?);
    }
    let by_name: IndexMap<String, Value> = specs.iter().map(|t| (name(t), t.clone())).collect();
    if by_name.len() != specs.len() {
        return Err("team names must be unique".into());
    }
    let names: Vec<String> = specs.iter().map(name).collect();
    let lists = group_lists(&names, args.get("groups"))?;
    let labs = labels(lists.len(), "");
    let rounds = args.get("rounds").and_then(Value::as_i64).unwrap_or(1);
    let win_points = args.get("win_points").and_then(Value::as_i64).unwrap_or(2);
    let advance = args.get("advance").filter(|v| !v.is_null());
    let mut run = Runner::new(data, fmt, args)?;
    round_robin(&mut run, &by_name, &labs, &lists, rounds, |l| {
        if l == "League" {
            "League".into()
        } else {
            format!("Group {l}")
        }
    })?;
    let tabs = tables(&run.cards, &labs, &lists, win_points);
    let mut ko = Vec::new();
    let (champ, ru) = knockouts(&mut run, &by_name, &tabs, &labs, knockout, advance, &mut ko)?;
    let groups: Map<String, Value> = labs.iter().cloned().zip(lists.iter().map(|l| json!(l))).collect();
    let tables_json: Map<String, Value> = tabs.into_iter().map(|(k, v)| (k, Value::Array(v))).collect();
    Ok(
        json!({"kind": "tournament", "format": fmt.name(), "competition": run.comp, "year": run.year,
              "seed": run.seed,
              "settings": {"rounds": rounds, "groups": groups, "knockout": knockout, "win_points": win_points,
                           "advance": advance.cloned().unwrap_or(Value::Null)},
              "teams": names, "tables": tables_json, "knockouts": ko, "super_league": {},
              "winner": champ, "runner_up": ru,
              "fixtures": run.cards.iter().map(summary_card).collect::<Vec<_>>(), "matches": run.cards}),
    )
}
