//! Port of engine/tournament.py: series and tournaments (docs/rust_rewrite_plan.md, phase 4). What Tests do
//! differently is in test_series.rs and test_tournament.rs.
//!
//! Everything a series or tournament of limited-overs matches does: the match runner (seeds, venues, a
//! knockout's reserve day and its higher-placed side), the points table with net run rate, round robins in
//! groups, every knockout format, the Plate with promotion and relegation, and the statistics (batting, bowling
//! and fielding tables, records, MVP rankings, player of the series). Phase 4 ported the runner and the formats
//! the golden file plays; phase 5 the rest. Not ported: process pools (`set_jobs`: the same results on one core)
//! and writing results to disk (`save`).
//!
//! Teams and options are JSON values shaped as Python's arguments (`play_series` and `play_tournament`'s keyword
//! arguments).

use crate::control::{Card, Desk, Run};
use crate::data::{Data, Fmt};
use crate::r#match::{Match, MatchSpec};
use crate::py;
use crate::scorebook::{all_out, impact_of};
use crate::test_series::{self, test_stats};
use crate::test_tournament::{self, Tests, test_table};
use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::borrow::Borrow;
use std::collections::HashSet;
use std::sync::Arc;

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
            // a player of no ratings (a career as one player)
            if list(&t["squad"]).iter().any(|x| x["id"] == s) {
                continue;
            }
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

pub(crate) fn name(t: &Value) -> String {
    t["name"].as_str().unwrap_or_default().to_string()
}

pub(crate) fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

pub(crate) fn int(v: &Value) -> i64 {
    v.as_i64().unwrap_or(0)
}

/// The scorecards, whether they are shared or not.
pub(crate) fn values<C: Borrow<Value>>(cards: &[C]) -> impl Iterator<Item = &Value> {
    cards.iter().map(|c| c.borrow())
}

/// A run's scorecards for its result: those that nobody else holds as they are, a copy of the others.
pub(crate) fn given(cards: Vec<Card>) -> Value {
    cards.into_iter().map(Arc::unwrap_or_clone).collect()
}

/// `_wins`: matches won per team, in the order of their first win.
pub fn wins<C: Borrow<Value>>(cards: &[C]) -> IndexMap<String, i64> {
    let mut w = IndexMap::new();
    for c in values(cards) {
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
    pub(crate) data: &'d Data,
    fmt: Fmt,
    pub comp: String,
    pub(crate) year: i64,
    pub seed: i64,
    rain: bool,
    venues: Vec<String>,
    home: IndexMap<String, String>,
    ko_venues: Vec<String>,
    pub(crate) skill: Option<Value>,
    /// a prepared pitch for every match
    pitch: Option<Value>,
    pub(crate) desk: Desk,
    pub cards: Vec<Card>,
    /// what Tests need besides
    pub(crate) tests: Option<Tests>,
}

/// The options a runner takes from `play_series` / `play_tournament`'s arguments.
pub(crate) fn strings(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .unwrap_or_default()
}

pub(crate) fn truthy(v: Option<&Value>) -> bool {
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
    /// The people of `control` answer at `desk`.
    pub fn new(data: &'d Data, fmt: Fmt, args: &Value, desk: Desk) -> Result<Self, String> {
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
            pitch: [args.get("pitch"), args["match_kw"].get("pitch")]
                .into_iter()
                .find(|p| truthy(*p))
                .flatten()
                .cloned(),
            desk,
            cards: Vec::new(),
            tests: (fmt == Fmt::Test).then(|| Tests::new(data, obj(&args["match_kw"]))),
        })
    }

    pub(crate) fn venue_for(&self, home: &str, knockout: bool) -> Option<String> {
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

    /// The card of match `no` if it is already played (`played`), taken as it is.
    pub(crate) fn resumed(&mut self, no: usize) -> Option<Card> {
        let card = self.desk.resumed()?.cards.as_ref()?.get(&(no as i64))?.clone();
        self.cards.push(card.clone());
        Some(card)
    }

    async fn simulate(&self, a: &Value, b: &Value, venue: &Option<String>, seed: i64) -> Result<Value, String> {
        let mut spec = json!({"team_a": a, "team_b": b, "fmt": self.fmt.name(), "comp": self.comp,
                              "year": self.year, "venue": venue, "seed": seed, "rain_on": self.rain});
        if let Some(s) = &self.skill {
            spec["skill"] = s.clone();
        }
        if let Some(p) = &self.pitch {
            spec["pitch"] = p.clone();
        }
        let spec: MatchSpec = serde_json::from_value(spec).map_err(|e| e.to_string())?;
        Ok(Match::at_desk(self.data, &spec, self.desk.clone())?.play_on().await)
    }

    /// `play`: the next match. A knockout needs a winner: a washed-out match goes to a reserve day (another
    /// seed), and if that or a tie no super over settled leaves none, the higher-placed side goes through.
    pub async fn play(
        &mut self,
        a: &Value,
        b: &Value,
        stage: &str,
        knockout: bool,
        higher: Option<&str>,
    ) -> Result<Card, String> {
        if self.tests.is_some() {
            return self.play_test(a, b, stage, knockout, higher).await;
        }
        let no = self.cards.len() + 1;
        if let Some(card) = self.resumed(no) {
            return Ok(card);
        }
        let venue = self.venue_for(&name(a), knockout);
        let seed = match_seed(self.seed, no);
        self.desk
            .set_context(json!({"stage": stage, "match_no": no, "knockout": knockout, "venue": venue}));
        self.desk.match_next(a, b).await;
        let mut card = self.simulate(a, b, &venue, seed).await?;
        let winner = higher.map_or_else(|| name(a), String::from);
        let loser = if winner == name(a) { name(b) } else { name(a) };
        if knockout && card["result"]["type"] == "no_result" {
            card = self.simulate(a, b, &venue, seed + 7919).await?;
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
        let card = Arc::new(card);
        self.cards.push(card.clone());
        self.desk.match_played(&card).await;
        Ok(card)
    }
}

// ------------------------------------------------------------------------------------------------ tables

/// `points_table`: points and net run rate (ICC method), ordered by points, wins, NRR, name.
pub fn points_table<C: Borrow<Value>>(cards: &[C], teams: &[String], win_points: i64) -> Vec<Value> {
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
    for c in values(cards) {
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
        let inns = list(&c["innings"]);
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
    start_series(data, args)?.finish(|_| Default::default())
}

/// The people of a call's `control`.
pub(crate) fn desk_of(args: &Value) -> Result<Desk, String> {
    let c = args.get("control").filter(|c| truthy(Some(c))).cloned();
    let c = c
        .map(serde_json::from_value)
        .transpose()
        .map_err(|e| format!("control: {e}"))?;
    Ok(Desk::new(c.as_ref()))
}

/// A series to play step by step, stopping wherever a person (`control`) is asked.
pub fn start_series<'d>(data: &'d Data, args: &Value) -> Result<Run<'d, Result<Value, String>>, String> {
    let desk = desk_of(args)?;
    let args = args.clone();
    Ok(Run::new(desk.clone(), async move { series(data, &args, desk).await }))
}

/// A tournament to play step by step, stopping wherever a person (`control`) is asked.
pub fn start_tournament<'d>(data: &'d Data, args: &Value) -> Result<Run<'d, Result<Value, String>>, String> {
    let desk = desk_of(args)?;
    let args = args.clone();
    Ok(Run::new(
        desk.clone(),
        async move { tournament(data, &args, desk).await },
    ))
}

async fn series(data: &Data, args: &Value, desk: Desk) -> Result<Value, String> {
    let fmt_name = args.get("fmt").and_then(Value::as_str).unwrap_or("t20");
    let fmt = Fmt::parse(fmt_name).ok_or_else(|| format!("unknown format {fmt_name:?}"))?;
    if fmt == Fmt::Test {
        return test_series::series(data, args, desk).await;
    }
    let a = team_spec(data, fmt, &args["team_a"])?;
    let b = team_spec(data, fmt, &args["team_b"])?;
    let n = args.get("n").and_then(Value::as_i64).unwrap_or(3);
    let best_of = truthy(args.get("best_of"));
    let mut run = Runner::new(data, fmt, args, desk)?;
    let (na, nb) = (name(&a), name(&b));
    for i in 0..n {
        run.play(&a, &b, &format!("Match {}", i + 1), false, None).await?;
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
    let stats = tournament_stats(&run.cards, &w);
    let pos = stats["mvp"]["official"].get(0).cloned().unwrap_or(Value::Null);
    let mut out = obj(
        &json!({"kind": "series", "format": fmt.name(), "competition": run.comp, "year": run.year,
              "seed": run.seed, "teams": [na, nb], "score": score, "result": text, "winner": winner,
              "player_of_series": pos, "fixtures": values(&run.cards).map(summary_card).collect::<Vec<_>>()}),
    );
    out.insert("matches".into(), given(std::mem::take(&mut run.cards)));
    out.insert("best_of".into(), if best_of { Value::from(n) } else { Value::Null });
    out.extend(stats);
    Ok(Value::Object(out))
}

// ------------------------------------------------------------------------------------------------ tournament

/// The knockout formats.
pub const KNOCKOUTS: [&str; 8] = [
    "semis",
    "ipl",
    "final",
    "qf",
    "pre_qf",
    "super_league",
    "super_league_semis",
    "none",
];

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

/// The fewest qualifiers each can be played with.
fn ko_fewest(knockout: &str) -> usize {
    match knockout {
        "pre_qf" => 9,
        "super_league" | "super_league_semis" => 4,
        k => ko_need(k).unwrap_or(0),
    }
}

/// `_check_enough`: before a match is played: do enough teams go through for the knockout?
fn check_enough(lists: &[Vec<String>], knockout: &str, advance: Option<&Value>, extra: usize) -> Result<(), String> {
    if lists.iter().any(|g| g.len() < 2) {
        return Err("a league or group needs at least 2 teams".into());
    }
    let Some(need) = ko_need(knockout) else { return Ok(()) };
    if knockout == "ipl" && lists.len() != 1 {
        return Err("IPL-style playoffs need a single league".into());
    }
    let per = per_group(advance, need, lists.len())?;
    let got = per.iter().zip(lists).map(|(k, g)| *k.min(&g.len())).sum::<usize>() + extra;
    let fewest = ko_fewest(knockout);
    if got < fewest {
        let n: usize = lists.iter().map(Vec::len).sum();
        return Err(format!(
            "{n} teams are too few for this knockout: {got} would go through and it needs {fewest}"
        ));
    }
    Ok(())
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
            Ok(vec![k.unwrap_or_else(|| 1.max(need.div_ceil(n_groups))); n_groups])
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
async fn round_robin(
    run: &mut Runner<'_>,
    by_name: &IndexMap<String, Value>,
    labels: &[String],
    lists: &[Vec<String>],
    rounds: i64,
    stage_of: impl Fn(&str) -> String,
) -> Result<(), String> {
    let mut fixtures = Vec::new();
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
                    fixtures.push((home, away, stage_of(label)));
                }
            }
        }
    }
    if run.desk.resumed().is_some() {
        fixtures = match_days(fixtures);
    }
    for (home, away, stage) in fixtures {
        run.play(&by_name[home], &by_name[away], &stage, false, None).await?;
    }
    Ok(())
}

/// `_match_days`: the league in match days, as somebody who plays in it one match at a time meets it: no side plays
/// again before the others have had their turn.
fn match_days<'a>(fixtures: Vec<(&'a String, &'a String, String)>) -> Vec<(&'a String, &'a String, String)> {
    let (mut left, mut out) = (fixtures, Vec::new());
    while !left.is_empty() {
        let (mut busy, mut rest) = (HashSet::new(), Vec::new());
        for f in left {
            if busy.contains(f.0) || busy.contains(f.1) {
                rest.push(f);
            } else {
                busy.extend([f.0, f.1]);
                out.push(f);
            }
        }
        left = rest;
    }
    out
}

/// `_tables`
fn make_tables(fmt: Fmt, cards: &[Card], labels: &[String], lists: &[Vec<String>], win_points: i64) -> Tables {
    labels
        .iter()
        .zip(lists)
        .map(|(label, names)| {
            let cs: Vec<Card> = cards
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
            let table = if fmt == Fmt::Test {
                test_table(&cs, names)
            } else {
                points_table(&cs, names, win_points)
            };
            (label.clone(), table)
        })
        .collect()
}

/// itertools.permutations(xs), in its order.
fn permutations<T: Clone>(xs: &[T]) -> Vec<Vec<T>> {
    let n = xs.len();
    let mut out = Vec::new();
    let mut idx: Vec<usize> = (0..n).collect();
    let mut cycles: Vec<usize> = (1..=n).rev().collect();
    out.push(idx.iter().map(|&i| xs[i].clone()).collect());
    if n == 0 {
        return out;
    }
    'outer: loop {
        for i in (0..n).rev() {
            cycles[i] -= 1;
            if cycles[i] == 0 {
                let x = idx.remove(i);
                idx.push(x);
                cycles[i] = n - i;
            } else {
                let j = cycles[i];
                idx.swap(i, n - j);
                out.push(idx.iter().map(|&k| xs[k].clone()).collect());
                continue 'outer;
            }
        }
        return out;
    }
}

/// itertools.combinations(0..n, r), in its order.
fn combinations(n: usize, r: usize) -> Vec<Vec<usize>> {
    let mut out = Vec::new();
    if r > n {
        return out;
    }
    let mut idx: Vec<usize> = (0..r).collect();
    out.push(idx.clone());
    loop {
        let Some(i) = (0..r).rev().find(|&i| idx[i] != i + n - r) else {
            return out;
        };
        idx[i] += 1;
        for j in i + 1..r {
            idx[j] = idx[j - 1] + 1;
        }
        out.push(idx.clone());
    }
}

/// `_pairs`: ties from seed positions, the lower seeds moved as little as possible so that no tie is between two
/// sides from the same group.
fn pairs(seeds: &[(String, String)], plan: &[(usize, usize)]) -> Vec<(String, String)> {
    let lows: Vec<usize> = plan.iter().map(|p| p.1).collect();
    let mut best: Option<((usize, usize), Vec<usize>)> = None;
    for perm in permutations(&lows) {
        let clash = plan
            .iter()
            .zip(&perm)
            .filter(|((a, _), b)| seeds[*a].1 == seeds[**b].1)
            .count();
        let moved = perm.iter().zip(&lows).map(|(b, b0)| b.abs_diff(*b0)).sum();
        let cost = (clash, moved);
        if best.as_ref().is_none_or(|(c, _)| cost < *c) {
            best = Some((cost, perm));
        }
    }
    let perm = best.expect("a pairing").1;
    plan.iter()
        .zip(perm)
        .map(|((a, _), b)| (seeds[*a].0.clone(), seeds[b].0.clone()))
        .collect()
}

/// `_split_two`: two Super League groups from ranked qualifiers, snake seeding changed as little as possible so
/// that sides from the same group are kept apart.
fn split_two(seeds: &[(String, String)]) -> (Vec<String>, Vec<String>) {
    let n = seeds.len();
    let snake: Vec<usize> = (0..n).filter(|i| i % 4 == 0 || i % 4 == 3).collect();
    let mut best: Option<((usize, usize), Vec<usize>)> = None;
    for a in combinations(n, n.div_ceil(2)) {
        if !a.contains(&0) {
            continue;
        }
        let b: Vec<usize> = (0..n).filter(|i| !a.contains(i)).collect();
        let mut clash = 0;
        for part in [&a, &b] {
            for x in 0..part.len() {
                for y in x + 1..part.len() {
                    clash += usize::from(seeds[part[x]].1 == seeds[part[y]].1);
                }
            }
        }
        let sym = (0..n).filter(|i| a.contains(i) != snake.contains(i)).count();
        let cost = (clash, sym);
        if best.as_ref().is_none_or(|(c, _)| cost < *c) {
            best = Some((cost, a));
        }
    }
    let sa = best.expect("a split").1;
    (
        sa.iter().map(|&i| seeds[i].0.clone()).collect(),
        (0..n).filter(|i| !sa.contains(i)).map(|i| seeds[i].0.clone()).collect(),
    )
}

/// What a knockout stage decided.
struct KoOut {
    champion: Value,
    runner_up: Value,
    super_league: Map<String, Value>,
}

/// One knockout match: the higher-ranked side goes through if nothing else settles it.
#[allow(clippy::too_many_arguments)]
async fn ko_match(
    run: &mut Runner<'_>,
    by_name: &IndexMap<String, Value>,
    rank: &IndexMap<String, usize>,
    ko: &mut Vec<Value>,
    prefix: &str,
    t1: &str,
    t2: &str,
    stage: &str,
) -> Result<(String, String), String> {
    let stage = if prefix.is_empty() {
        stage.to_string()
    } else {
        let mut cs = stage.chars();
        let first = cs.next().map(|c| c.to_lowercase().to_string()).unwrap_or_default();
        format!("{prefix} {first}{}", cs.as_str())
    };
    let higher = if rank[t2] < rank[t1] { t2 } else { t1 };
    let c = run.play(&by_name[t1], &by_name[t2], &stage, true, Some(higher)).await?;
    let (w, l) = (name_of(&c["result"]["winner"]), name_of(&c["result"]["loser"]));
    ko.push(
        json!({"stage": stage, "match_no": c["match_no"], "teams": [t1, t2], "winner": w,
                   "result": c["result"]["text"]}),
    );
    Ok((w, l))
}

fn rank_of(seeds: &[(String, String)]) -> IndexMap<String, usize> {
    seeds.iter().enumerate().map(|(i, (t, _))| (t.clone(), i)).collect()
}

/// `_knockouts`: the knockout stage after a league stage. extra: qualifiers from elsewhere (the Plate), seeded
/// below everyone from these groups; prefix names the stages ("Plate" -> "Plate final").
#[allow(clippy::too_many_arguments)]
async fn knockouts(
    run: &mut Runner<'_>,
    by_name: &IndexMap<String, Value>,
    tables: &Tables,
    labels: &[String],
    knockout: &str,
    advance: Option<&Value>,
    win_points: i64,
    ko: &mut Vec<Value>,
    extra: &[String],
    prefix: &str,
) -> Result<KoOut, String> {
    let mut out = KoOut {
        champion: Value::Null,
        runner_up: Value::Null,
        super_league: Map::new(),
    };
    if knockout == "none" {
        let top = &tables[&labels[0]];
        out.champion = top[0]["team"].clone();
        out.runner_up = top.get(1).map_or(Value::Null, |r| r["team"].clone());
        return Ok(out);
    }
    let need = ko_need(knockout).ok_or_else(|| format!("unknown knockout {knockout:?}"))?;
    if knockout == "ipl" && labels.len() != 1 {
        return Err("IPL-style playoffs need a single league".into());
    }
    let per = per_group(advance, need, labels.len())?;
    let mut seeds = seeded(tables, labels, &per);
    if ["final", "semis", "ipl"].contains(&knockout) {
        // qualifiers per group; Python fails with an IndexError when there are too few for the bracket
        let got: Vec<usize> = labels.iter().zip(&per).map(|(l, k)| tables[l].len().min(*k)).collect();
        let short = match (knockout, labels.len()) {
            ("semis", n) if n > 2 => got.iter().sum::<usize>() < 4,
            ("final", n) if n > 2 => got.iter().sum::<usize>() < 2,
            ("final", 2) => got[0] < 1 || got[1] < 1,
            ("semis", 2) => got[0] < 2 || got[1] < 2,
            _ => got[0] < need,
        };
        if short {
            return Err(format!(
                "too few qualifiers for the {knockout} knockout: {got:?} from the groups"
            ));
        }
        let rank = rank_of(&seeds);
        let q: IndexMap<&String, Vec<String>> = labels
            .iter()
            .zip(&per)
            .map(|(l, k)| (l, tables[l].iter().take(*k).map(|r| name_of(&r["team"])).collect()))
            .collect();
        macro_rules! km {
            ($a:expr, $b:expr, $st:expr) => {
                ko_match(run, by_name, &rank, ko, prefix, $a, $b, $st).await?
            };
        }
        let first = &q[&labels[0]];
        let (c, r) = match knockout {
            "final" => {
                // one group: its top two; two: their winners; more: the two best group winners
                let (f1, f2) = if labels.len() == 2 {
                    (first[0].clone(), q[&labels[1]][0].clone())
                } else {
                    (seeds[0].0.clone(), seeds[1].0.clone())
                };
                km!(&f1, &f2, "Final")
            }
            "semis" => {
                let ps: Vec<(String, String)> = if labels.len() == 2 {
                    let (a, b) = (first, &q[&labels[1]]);
                    vec![(a[0].clone(), b[1].clone()), (b[0].clone(), a[1].clone())]
                } else {
                    // one league: the table; more groups: their standing in the group, then points and NRR
                    let s = |i: usize| seeds[i].0.clone();
                    vec![(s(0), s(3)), (s(1), s(2))]
                };
                let (w1, _) = km!(&ps[0].0, &ps[0].1, "Semi-final 1");
                let (w2, _) = km!(&ps[1].0, &ps[1].1, "Semi-final 2");
                km!(&w1, &w2, "Final")
            }
            _ => {
                let s = first;
                let (w_q1, l_q1) = km!(&s[0], &s[1], "Qualifier 1");
                let (w_el, _) = km!(&s[2], &s[3], "Eliminator");
                let (w_q2, _) = km!(&l_q1, &w_el, "Qualifier 2");
                km!(&w_q1, &w_q2, "Final")
            }
        };
        (out.champion, out.runner_up) = (c.into(), r.into());
        return Ok(out);
    }
    let plate_seeds: Vec<(String, String)> = extra.iter().map(|t| (t.clone(), "Plate".to_string())).collect();
    if knockout == "qf" || knockout == "pre_qf" {
        if knockout == "qf" {
            let slots = need.saturating_sub(plate_seeds.len());
            if seeds.len() < slots {
                return Err(format!(
                    "qf needs {need} qualifiers, got {}",
                    seeds.len() + plate_seeds.len()
                ));
            }
            seeds.truncate(slots);
            seeds.extend(plate_seeds);
        } else {
            seeds.extend(plate_seeds);
            if !(9..=16).contains(&seeds.len()) {
                return Err(format!("pre_qf needs 9-16 qualifiers, got {}", seeds.len()));
            }
        }
        let mut rank = rank_of(&seeds);
        if knockout == "pre_qf" {
            // the top 16 - q go straight through; the rest play q - 8 preliminary quarter-finals, highest v lowest
            let n_pre = seeds.len() - 8;
            let d = 8 - n_pre;
            let group_of: IndexMap<String, String> = seeds.iter().cloned().collect();
            let plan: Vec<(usize, usize)> = (0..n_pre).map(|i| (i, 2 * n_pre - 1 - i)).collect();
            let prelim = pairs(&seeds[d..], &plan);
            for (i, (a, b)) in prelim.iter().enumerate() {
                let st = format!("Preliminary quarter-final {}", i + 1);
                let (w, _) = ko_match(run, by_name, &rank, ko, prefix, a, b, &st).await?;
                seeds[d + i] = (w.clone(), group_of[&w].clone());
                rank.insert(w, d + i);
            }
            seeds.truncate(8);
        }
        let qf = pairs(&seeds, &[(0, 7), (3, 4), (1, 6), (2, 5)]);
        let mut w = Vec::new();
        for (i, (a, b)) in qf.iter().enumerate() {
            w.push(
                ko_match(
                    run,
                    by_name,
                    &rank,
                    ko,
                    prefix,
                    a,
                    b,
                    &format!("Quarter-final {}", i + 1),
                )
                .await?
                .0,
            );
        }
        let tie = |x: &String, y: &String| {
            if rank[x] <= rank[y] {
                (x.clone(), y.clone())
            } else {
                (y.clone(), x.clone())
            }
        };
        let (a, b) = tie(&w[0], &w[1]);
        let (w1, _) = ko_match(run, by_name, &rank, ko, prefix, &a, &b, "Semi-final 1").await?;
        let (a, b) = tie(&w[2], &w[3]);
        let (w2, _) = ko_match(run, by_name, &rank, ko, prefix, &a, &b, "Semi-final 2").await?;
        let (a, b) = tie(&w1, &w2);
        let (c, r) = ko_match(run, by_name, &rank, ko, prefix, &a, &b, "Final").await?;
        (out.champion, out.runner_up) = (c.into(), r.into());
        return Ok(out);
    }
    // Super League: two round-robin groups of the qualifiers, then the final (or semis and final)
    seeds.extend(plate_seeds);
    let min_q = if knockout == "super_league_semis" { 4 } else { 2 };
    if seeds.len() < min_q {
        return Err(format!("{knockout} needs at least {min_q} qualifiers"));
    }
    let (la, lb) = split_two(&seeds);
    let sl_lists = vec![la, lb];
    let sl_labels = vec!["Super League A".to_string(), "Super League B".to_string()];
    let start = run.cards.len();
    round_robin(run, by_name, &sl_labels, &sl_lists, 1, |l| l.to_string()).await?;
    let sl_tables = make_tables(run.fmt, &run.cards[start..], &sl_labels, &sl_lists, win_points);
    out.super_league = sl_tables
        .iter()
        .map(|(k, v)| (k.clone(), Value::Array(v.clone())))
        .collect();
    let sl_seeds = seeded(&sl_tables, &sl_labels, &[2, 2]);
    let rank = rank_of(&sl_seeds);
    let (a, b) = (&sl_tables[&sl_labels[0]], &sl_tables[&sl_labels[1]]);
    let team = |r: &Value| name_of(&r["team"]);
    let (c, r) = if knockout == "super_league" {
        let (x, y) = (team(&a[0]), team(&b[0]));
        let (f1, f2) = if rank[&x] <= rank[&y] { (x, y) } else { (y, x) };
        ko_match(run, by_name, &rank, ko, prefix, &f1, &f2, "Final").await?
    } else {
        let (w1, _) = ko_match(
            run,
            by_name,
            &rank,
            ko,
            prefix,
            &team(&a[0]),
            &team(&b[1]),
            "Semi-final 1",
        )
        .await?;
        let (w2, _) = ko_match(
            run,
            by_name,
            &rank,
            ko,
            prefix,
            &team(&b[0]),
            &team(&a[1]),
            "Semi-final 2",
        )
        .await?;
        ko_match(run, by_name, &rank, ko, prefix, &w1, &w2, "Final").await?
    };
    (out.champion, out.runner_up) = (c.into(), r.into());
    Ok(out)
}

/// The stage name of a group in the league (or the Plate).
fn group_stage(l: &str, plate: bool) -> String {
    match (plate, l) {
        (false, "League") => "League".into(),
        (false, _) => format!("Group {l}"),
        (true, "Plate") => "Plate".into(),
        (true, _) => format!("Plate group {}", l.chars().last().unwrap_or('?')),
    }
}

fn tables_json(t: &Tables) -> Map<String, Value> {
    t.iter().map(|(k, v)| (k.clone(), Value::Array(v.clone()))).collect()
}

/// `play_tournament`: a league stage (round robin, `rounds` times, optionally in groups), then knockouts; with
/// `plate`, a second division played in the same run.
pub fn play_tournament(data: &Data, args: &Value) -> Result<Value, String> {
    start_tournament(data, args)?.finish(|_| Default::default())
}

async fn tournament(data: &Data, args: &Value, desk: Desk) -> Result<Value, String> {
    let fmt_name = args.get("fmt").and_then(Value::as_str).unwrap_or("t20");
    let fmt = Fmt::parse(fmt_name).ok_or_else(|| format!("unknown format {fmt_name:?}"))?;
    let knockout = args.get("knockout").and_then(Value::as_str).unwrap_or("semis");
    if !KNOCKOUTS.contains(&knockout) {
        return Err(format!("knockout must be one of {KNOCKOUTS:?}"));
    }
    let plate = args.get("plate").filter(|p| truthy(Some(p)));
    let plate_ko = plate
        .and_then(|p| p.get("knockout"))
        .and_then(Value::as_str)
        .unwrap_or("final");
    if plate.is_some() && !["final", "semis", "none"].contains(&plate_ko) {
        return Err("plate knockout must be one of (\"final\", \"semis\", \"none\")".into());
    }
    let mut specs = Vec::new();
    for t in args["teams"].as_array().ok_or("teams: a list")? {
        specs.push(team_spec(data, fmt, t)?);
    }
    let mut plate_specs = Vec::new();
    if let Some(p) = plate {
        for t in p["teams"].as_array().ok_or("plate teams: a list")? {
            plate_specs.push(team_spec(data, fmt, t)?);
        }
    }
    let mut run = Runner::new(data, fmt, args, desk)?;
    if let Some(t) = &run.tests {
        for sp in specs.iter_mut().chain(&mut plate_specs) {
            *sp = t.with_nation(data, sp.take());
        }
    }
    let by_name: IndexMap<String, Value> = specs.iter().chain(&plate_specs).map(|t| (name(t), t.clone())).collect();
    if by_name.len() != specs.len() + plate_specs.len() {
        return Err("team names must be unique".into());
    }
    let names: Vec<String> = specs.iter().map(name).collect();
    let lists = group_lists(&names, args.get("groups"))?;
    let labs = labels(lists.len(), "");
    let advance = args.get("advance").filter(|v| !v.is_null());
    let extra = plate.and_then(|p| p.get("advance")).and_then(Value::as_u64);
    check_enough(&lists, knockout, advance, extra.unwrap_or(0) as usize)?;
    if let Some(p) = plate {
        let p_names: Vec<String> = plate_specs.iter().map(name).collect();
        check_enough(&group_lists(&p_names, p.get("groups"))?, plate_ko, None, 0)?;
    }
    let rounds = args.get("rounds").and_then(Value::as_i64).unwrap_or(1);
    let win_points = if fmt == Fmt::Test {
        test_tournament::WIN_POINTS
    } else {
        args.get("win_points").and_then(Value::as_i64).unwrap_or(2)
    };
    round_robin(&mut run, &by_name, &labs, &lists, rounds, |l| group_stage(l, false)).await?;
    let tabs = make_tables(run.fmt, &run.cards, &labs, &lists, win_points);
    let mut ko = Vec::new();
    let mut plate_out = None;
    let mut plate_q: Vec<String> = Vec::new();
    if let Some(p) = plate {
        let p_names: Vec<String> = plate_specs.iter().map(name).collect();
        let p_lists = group_lists(&p_names, p.get("groups"))?;
        let p_labels = labels(p_lists.len(), "Plate");
        let start = run.cards.len();
        let p_rounds = p.get("rounds").and_then(Value::as_i64).unwrap_or(rounds);
        round_robin(&mut run, &by_name, &p_labels, &p_lists, p_rounds, |l| {
            group_stage(l, true)
        })
        .await?;
        let p_tables = make_tables(run.fmt, &run.cards[start..], &p_labels, &p_lists, win_points);
        let n_up = p.get("advance").and_then(Value::as_u64).unwrap_or(0) as usize;
        if n_up > 0 {
            plate_q = seeded(&p_tables, &p_labels, &vec![n_up; p_labels.len()])
                .into_iter()
                .take(n_up)
                .map(|x| x.0)
                .collect();
        }
        let mut p_ko = Vec::new();
        let res = knockouts(
            &mut run,
            &by_name,
            &p_tables,
            &p_labels,
            plate_ko,
            None,
            win_points,
            &mut p_ko,
            &[],
            "Plate",
        )
        .await?;
        let groups: Map<String, Value> = p_labels.iter().cloned().zip(p_lists.iter().map(|l| json!(l))).collect();
        plate_out = Some(
            json!({"teams": p_names, "groups": groups, "tables": tables_json(&p_tables),
                                "knockouts": p_ko, "winner": res.champion, "runner_up": res.runner_up,
                                "to_elite_knockouts": plate_q}),
        );
        ko.extend(p_ko);
    }
    let res = knockouts(
        &mut run, &by_name, &tabs, &labs, knockout, advance, win_points, &mut ko, &plate_q, "",
    )
    .await?;
    let (stats, line): (_, fn(&Value) -> Value) = if fmt == Fmt::Test {
        (test_stats(&run.cards), test_series::summary_card)
    } else {
        (tournament_stats(&run.cards, &wins(&run.cards)), summary_card)
    };
    let pos = stats["mvp"]["official"].get(0).cloned().unwrap_or(Value::Null);
    let groups: Map<String, Value> = labs.iter().cloned().zip(lists.iter().map(|l| json!(l))).collect();
    let mut out = obj(
        &json!({"kind": "tournament", "format": fmt.name(), "competition": run.comp,
              "year": run.year, "seed": run.seed,
              "settings": {"rounds": rounds, "groups": groups, "knockout": knockout, "win_points": win_points,
                           "advance": advance.cloned().unwrap_or(Value::Null)},
              "teams": names, "tables": tables_json(&tabs), "knockouts": ko, "super_league": res.super_league,
              "winner": res.champion, "runner_up": res.runner_up, "player_of_series": pos,
              "fixtures": values(&run.cards).map(line).collect::<Vec<_>>()}),
    );
    out.insert("matches".into(), given(std::mem::take(&mut run.cards)));
    out.extend(stats);
    if let Some(po) = plate_out {
        // the lowest side of all groups, by points, then NRR, then name
        let key = |r: &Value| (int(&r["points"]), r["nrr"].as_f64().unwrap_or(0.0), s(&r["team"]));
        let mut worst: Option<&Value> = None;
        for r in tabs.values().flatten() {
            if worst.is_none_or(|w| key(r).partial_cmp(&key(w)) == Some(std::cmp::Ordering::Less)) {
                worst = Some(r);
            }
        }
        let winner = po["winner"].clone();
        out.insert("plate".into(), po);
        out.insert("promoted".into(), winner);
        out.insert("relegated".into(), worst.map_or(Value::Null, |w| w["team"].clone()));
    }
    Ok(Value::Object(out))
}

/// `match_count`: how many matches `play_tournament` will play (for progress bars); plate's "teams" may be a
/// number.
pub fn match_count(
    n_teams: usize,
    rounds: i64,
    groups: Option<&Value>,
    knockout: &str,
    advance: Option<&Value>,
    plate: Option<&Value>,
) -> Result<i64, String> {
    let sizes: Vec<usize> = match groups {
        None | Some(Value::Null) => vec![n_teams],
        Some(Value::Number(g)) => {
            let g = g.as_u64().unwrap_or(1) as usize;
            if g <= 1 {
                vec![n_teams]
            } else {
                (0..g).map(|k| (k..n_teams).step_by(g).count()).collect()
            }
        }
        Some(Value::Array(a)) => a.iter().map(|g| g.as_array().map_or(0, Vec::len)).collect(),
        Some(_) => return Err("groups: a number or lists".into()),
    };
    let league = rounds * sizes.iter().map(|&k| (k * k.saturating_sub(1) / 2) as i64).sum::<i64>();
    let plate_adv = plate
        .and_then(|p| p.get("advance"))
        .and_then(Value::as_u64)
        .unwrap_or(0) as usize;
    let mut ko = match knockout {
        "super_league" | "super_league_semis" => {
            let q: usize = per_group(advance, ko_need(knockout).unwrap_or(0), sizes.len())?
                .iter()
                .sum::<usize>()
                + plate_adv;
            let (a, b) = (q.div_ceil(2), q / 2);
            (a * a.saturating_sub(1) / 2 + b * b.saturating_sub(1) / 2) as i64
                + if knockout == "super_league" { 1 } else { 3 }
        }
        "pre_qf" => {
            let q: usize = per_group(advance, 10, sizes.len())?.iter().sum::<usize>() + plate_adv;
            7 + q as i64 - 8
        }
        "semis" => 3,
        "ipl" => 4,
        "final" => 1,
        "qf" => 7,
        _ => 0,
    };
    if let Some(p) = plate {
        let pt = match &p["teams"] {
            Value::Number(n) => n.as_u64().unwrap_or(0) as usize,
            v => v.as_array().map_or(0, Vec::len),
        };
        let pr = p.get("rounds").and_then(Value::as_i64).unwrap_or(rounds);
        let pk = p.get("knockout").and_then(Value::as_str).unwrap_or("final");
        ko += match_count(pt, pr, p.get("groups"), pk, None, None)?;
    }
    Ok(league + ko)
}

// ------------------------------------------------------------------------------------------------ stats

pub(crate) fn obj(v: &Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

pub(crate) fn s(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

/// A number as Python would hold it: a whole number stays an int, a float stays a float (JSON `25` v `25.0`).
#[derive(Clone, Copy)]
enum Num {
    I(i64),
    F(f64),
}

impl Num {
    fn f(self) -> f64 {
        match self {
            Num::I(i) => i as f64,
            Num::F(x) => x,
        }
    }
    fn json(self) -> Value {
        match self {
            Num::I(i) => i.into(),
            Num::F(x) => x.into(),
        }
    }
}

/// `match_players`: everyone who played, per team (the XI plus the player an Impact Player replaced).
pub fn match_players(c: &Value) -> IndexMap<String, Vec<(String, Value)>> {
    let mut out: IndexMap<String, Vec<(String, Value)>> = IndexMap::new();
    for (t, xi) in c["xi"].as_object().into_iter().flatten() {
        out.insert(
            t.clone(),
            xi.as_array()
                .into_iter()
                .flatten()
                .map(|p| (s(&p["id"]), p["name"].clone()))
                .collect(),
        );
    }
    // the player an Impact Player, or in a Test the replacement for a hurt player, came in for
    let impact = c.get("impact_player").and_then(Value::as_object).into_iter().flatten();
    let hurt = c.get("replacements").and_then(Value::as_array).into_iter().flatten();
    let subs = impact
        .map(|(t, ip)| (t.clone(), ip))
        .chain(hurt.map(|r| (s(&r["team"]), r)));
    for (t, ip) in subs {
        let mut ids: Vec<String> = out
            .get(&t)
            .map(|v| v.iter().map(|p| p.0.clone()).collect())
            .unwrap_or_default();
        for (pid, name) in [(&ip["out_id"], &ip["out"]), (&ip["in_id"], &ip["in"])] {
            let Some(pid) = pid.as_str().filter(|x| !x.is_empty()) else {
                continue;
            };
            if !ids.iter().any(|x| x == pid) {
                out.entry(t.clone()).or_default().push((pid.to_string(), name.clone()));
                ids.push(pid.to_string());
            }
        }
    }
    out
}

fn round_opt(num: f64, den: f64, nd: u32) -> Value {
    if den != 0.0 {
        py::round(num / den, nd).into()
    } else {
        Value::Null
    }
}

/// `tournament_stats`: batting, bowling and fielding tables, records and MVP rankings (super overs excluded).
pub fn tournament_stats<C: Borrow<Value>>(cards: &[C], team_wins: &IndexMap<String, i64>) -> Map<String, Value> {
    #[derive(Default)]
    struct Bat {
        inns: i64,
        not_outs: i64,
        runs: i64,
        balls: i64,
        fours: i64,
        sixes: i64,
        fifties: i64,
        hundreds: i64,
        ducks: i64,
        hs: i64,
        hs_not_out: bool,
    }
    #[derive(Default)]
    struct Bowl {
        inns: i64,
        balls: i64,
        maidens: i64,
        runs: i64,
        wickets: i64,
        dots: i64,
        fours: i64,
        sixes: i64,
        four_w: i64,
        five_w: i64,
        best: Option<(i64, i64)>,
    }
    type Key = (String, String);
    let mut bat: IndexMap<Key, Bat> = IndexMap::new();
    let mut bowl: IndexMap<Key, Bowl> = IndexMap::new();
    let mut field: IndexMap<Key, [i64; 3]> = IndexMap::new();
    let mut name_of: IndexMap<String, Value> = IndexMap::new();
    let mut apps: IndexMap<Key, i64> = IndexMap::new();
    for c in values(cards) {
        for (team, xi) in match_players(c) {
            for (pid, name) in xi {
                *apps.entry((pid.clone(), team.clone())).or_insert(0) += 1;
                name_of.insert(pid, name);
            }
        }
        for inn in c["innings"].as_array().into_iter().flatten() {
            let (team, bteam) = (s(&inn["team"]), s(&inn["bowling_team"]));
            for b in inn["batting"].as_array().into_iter().flatten() {
                if !truthy(b.get("batted")) {
                    continue;
                }
                let r = bat.entry((s(&b["id"]), team.clone())).or_default();
                let (runs, out) = (int(&b["runs"]), truthy(b.get("out")));
                r.inns += 1;
                r.not_outs += i64::from(!out);
                r.runs += runs;
                r.balls += int(&b["balls"]);
                r.fours += int(&b["fours"]);
                r.sixes += int(&b["sixes"]);
                r.hundreds += i64::from(runs >= 100);
                r.fifties += i64::from((50..100).contains(&runs));
                r.ducks += i64::from(runs == 0 && out);
                if runs > r.hs || (runs == r.hs && !out) {
                    (r.hs, r.hs_not_out) = (runs, !out);
                }
                let h = b.get("how_out").filter(|h| h.is_object());
                if let Some(h) = h {
                    let fid = h.get("fielder_id").and_then(Value::as_str).filter(|x| !x.is_empty());
                    let kind = h["kind"].as_str().unwrap_or_default();
                    if let Some(fid) = fid.filter(|_| {
                        ["caught_fielder", "caught_keeper", "caught_bowler", "stumped", "run_out"].contains(&kind)
                    }) {
                        let fr = field.entry((fid.to_string(), bteam.clone())).or_default();
                        fr[match kind {
                            "stumped" => 1,
                            "run_out" => 2,
                            _ => 0,
                        }] += 1;
                        name_of.entry(fid.to_string()).or_insert_with(|| h["fielder"].clone());
                    }
                }
            }
            for w in inn["bowling"].as_array().into_iter().flatten() {
                let r = bowl.entry((s(&w["id"]), bteam.clone())).or_default();
                let (wk, runs) = (int(&w["wickets"]), int(&w["runs"]));
                r.inns += 1;
                r.balls += int(&w["balls"]);
                r.maidens += int(&w["maidens"]);
                r.runs += runs;
                r.wickets += wk;
                r.dots += int(&w["dots"]);
                r.fours += int(&w["fours"]);
                r.sixes += int(&w["sixes"]);
                r.five_w += i64::from(wk >= 5);
                r.four_w += i64::from(wk == 4);
                if r.best.is_none_or(|(bw, br)| (wk, -runs) > (bw, -br)) {
                    r.best = Some((wk, runs));
                }
            }
        }
    }
    let name = |pid: &str| name_of.get(pid).cloned().unwrap_or_else(|| pid.into());
    let mut batting: Vec<(i64, i64, Value)> = bat
        .iter()
        .map(|((pid, team), r)| {
            let outs = r.inns - r.not_outs;
            let row = json!({"id": pid, "name": name(pid), "team": team,
                "matches": apps.get(&(pid.clone(), team.clone())).copied().unwrap_or(0),
                "inns": r.inns, "not_outs": r.not_outs, "runs": r.runs, "balls": r.balls, "fours": r.fours,
                "sixes": r.sixes, "fifties": r.fifties, "hundreds": r.hundreds, "ducks": r.ducks,
                "hs": format!("{}{}", r.hs, if r.hs_not_out { "*" } else { "" }),
                "average": round_opt(r.runs as f64, outs as f64, 2),
                "strike_rate": round_opt((100 * r.runs) as f64, r.balls as f64, 2)});
            (r.runs, r.balls, row)
        })
        .collect();
    batting.sort_by_key(|x| (-x.0, x.1));
    let mut bowling: Vec<(i64, i64, Value)> = bowl
        .iter()
        .map(|((pid, team), r)| {
            let row = json!({"id": pid, "name": name(pid), "team": team,
                "matches": apps.get(&(pid.clone(), team.clone())).copied().unwrap_or(0),
                "inns": r.inns, "balls": r.balls, "maidens": r.maidens, "runs": r.runs, "wickets": r.wickets,
                "dots": r.dots, "fours_conceded": r.fours, "sixes_conceded": r.sixes, "four_w": r.four_w,
                "five_w": r.five_w, "overs": overs(r.balls),
                "best": r.best.map_or(Value::Null, |(w, x)| format!("{w}/{x}").into()),
                "average": round_opt(r.runs as f64, r.wickets as f64, 2),
                "economy": round_opt((6 * r.runs) as f64, r.balls as f64, 2),
                "strike_rate": round_opt(r.balls as f64, r.wickets as f64, 1)});
            (r.wickets, r.runs, row)
        })
        .collect();
    bowling.sort_by_key(|x| (-x.0, x.1));
    let mut fielding: Vec<(i64, Value)> = field
        .iter()
        .map(|((pid, team), r)| {
            let d = r[0] + r[1] + r[2];
            (
                d,
                json!({"id": pid, "name": name(pid), "team": team, "catches": r[0], "stumpings": r[1],
                       "run_outs": r[2], "dismissals": d}),
            )
        })
        .collect();
    fielding.sort_by_key(|x| -x.0);
    let batting: Vec<Value> = batting.into_iter().map(|x| x.2).collect();
    let bowling: Vec<Value> = bowling.into_iter().map(|x| x.2).collect();
    let fielding: Vec<Value> = fielding.into_iter().map(|x| x.1).collect();
    let rec = records(cards, 10);
    let m = mvp(cards, &batting, &bowling, &fielding, team_wins);
    let mut out = Map::new();
    out.insert("batting".into(), batting.into());
    out.insert("bowling".into(), bowling.into());
    out.insert("fielding".into(), fielding.into());
    out.insert("records".into(), rec);
    out.insert("mvp".into(), m);
    out
}

/// Python's `sorted(xs, key=...)[:n]`: a stable sort, then the first n.
pub(crate) fn top<K: PartialOrd>(xs: &[Value], n: usize, key: impl Fn(&Value) -> K) -> Value {
    let mut v: Vec<&Value> = xs.iter().collect();
    v.sort_by(|a, b| key(a).partial_cmp(&key(b)).expect("comparable"));
    Value::Array(v.into_iter().take(n).cloned().collect())
}

pub(crate) fn with_tag(tag: &Map<String, Value>, rest: Value) -> Value {
    let mut m = tag.clone();
    m.extend(obj(&rest));
    Value::Object(m)
}

/// `records`: the tournament's records, the top n of each.
pub fn records<C: Borrow<Value>>(cards: &[C], n: usize) -> Value {
    let (mut inns, mut scores, mut figs, mut fifty, mut hundred) = (vec![], vec![], vec![], vec![], vec![]);
    let (mut runs_wins, mut wkt_wins, mut supers) = (vec![], vec![], vec![]);
    for c in values(cards) {
        let mut tag = Map::new();
        tag.insert("match_no".into(), c["match_no"].clone());
        tag.insert("stage".into(), c["stage"].clone());
        for i in c["innings"].as_array().into_iter().flatten() {
            inns.push(with_tag(
                &tag,
                json!({"team": i["team"], "vs": i["bowling_team"], "runs": i["runs"],
                "wickets": i["wickets"], "overs": i["overs"], "all_out": all_out(i)}),
            ));
            for b in i["batting"].as_array().into_iter().flatten() {
                if truthy(b.get("batted")) {
                    scores.push(with_tag(
                        &tag,
                        json!({"name": b["name"], "team": i["team"], "vs": i["bowling_team"],
                        "runs": b["runs"], "balls": b["balls"], "not_out": !truthy(b.get("out")),
                        "fours": b["fours"], "sixes": b["sixes"]}),
                    ));
                }
            }
            for w in i["bowling"].as_array().into_iter().flatten() {
                figs.push(with_tag(
                    &tag,
                    json!({"name": w["name"], "team": i["bowling_team"], "vs": i["team"],
                    "wickets": w["wickets"], "runs": w["runs"], "overs": w["overs"]}),
                ));
            }
        }
        for e in c["events"].as_array().into_iter().flatten() {
            let mark = e.get("mark").and_then(Value::as_i64);
            if e.get("kind").and_then(Value::as_str) == Some("milestone")
                && matches!(mark, Some(50 | 100))
                && e.get("innings").and_then(Value::as_i64).unwrap_or(0) < 100
            {
                let row = with_tag(&tag, json!({"name": e["player"], "balls": e["balls"]}));
                if mark == Some(50) {
                    fifty.push(row)
                } else {
                    hundred.push(row)
                }
            }
        }
        let r = &c["result"];
        match r.get("by").and_then(Value::as_str) {
            Some("runs") => runs_wins.push(with_tag(
                &tag,
                json!({"winner": r["winner"], "loser": r["loser"],
                "margin": r["margin"], "text": r["text"]}),
            )),
            Some("wickets") if r.get("balls_left").is_some() => wkt_wins.push(with_tag(
                &tag,
                json!({"winner": r["winner"], "loser": r["loser"],
                    "margin": r["margin"], "balls_left": r["balls_left"], "text": r["text"]}),
            )),
            Some("super_over") => supers.push(with_tag(
                &tag,
                json!({"winner": r["winner"], "loser": r["loser"],
                "text": r["text"]}),
            )),
            _ => {}
        }
    }
    let g = |v: &Value, k: &str| int(&v[k]);
    let all_out: Vec<Value> = inns.iter().filter(|x| truthy(x.get("all_out"))).cloned().collect();
    json!({
        "highest_totals": top(&inns, n, |x| -g(x, "runs")),
        "lowest_all_out": top(&all_out, n, |x| g(x, "runs")),
        "highest_scores": top(&scores, n, |x| (-g(x, "runs"), g(x, "balls"))),
        "best_bowling": top(&figs, n, |x| (-g(x, "wickets"), g(x, "runs"))),
        "fastest_fifties": top(&fifty, n, |x| g(x, "balls")),
        "fastest_hundreds": top(&hundred, n, |x| g(x, "balls")),
        "biggest_wins_by_runs": top(&runs_wins, n, |x| -g(x, "margin")),
        "biggest_wins_by_wickets": top(&wkt_wins, n, |x| (-g(x, "margin"), -g(x, "balls_left"))),
        "narrowest_wins_by_runs": top(&runs_wins, n, |x| g(x, "margin")),
        "narrowest_chases": top(&wkt_wins, n, |x| (g(x, "balls_left"), g(x, "margin"))),
        "super_overs": supers,
    })
}

/// `turnout`: (player, team) -> the matches he played, how many of those his side won, and his player of the match awards.
pub fn turnout<C: Borrow<Value>>(cards: &[C]) -> IndexMap<(String, String), [i64; 3]> {
    let mut out: IndexMap<(String, String), [i64; 3]> = IndexMap::new();
    for c in values(cards) {
        let (pom, winner) = (&c["player_of_match"], &c["result"]["winner"]);
        for (team, men) in match_players(c) {
            let ids: HashSet<String> = men.into_iter().map(|m| m.0).collect();
            for id in ids {
                let best = pom["id"] == id.as_str() && pom["team"] == team.as_str();
                let r = out.entry((id, team.clone())).or_default();
                r[0] += 1;
                r[1] += i64::from(*winner == team.as_str());
                r[2] += i64::from(best);
            }
        }
    }
    out
}

/// (impact, balanced points, the row)
type Ranked = (f64, f64, Map<String, Value>);

/// `mvp`: the official ranking (win probability added) and the balanced points ranking.
pub fn mvp<C: Borrow<Value>>(
    cards: &[C],
    batting: &[Value],
    bowling: &[Value],
    fielding: &[Value],
    team_wins: &IndexMap<String, i64>,
) -> Value {
    let all: Vec<&Value> = values(cards)
        .flat_map(|c| c["innings"].as_array().into_iter().flatten())
        .collect();
    let runs: i64 = all.iter().map(|i| int(&i["runs"])).sum();
    let balls = match all.iter().map(|i| int(&i["balls"])).sum::<i64>() {
        0 => 1,
        b => b,
    };
    let rate = runs as f64 / balls as f64;
    struct P {
        id: String,
        name: Value,
        team: String,
        runs: i64,
        wickets: i64,
        catches: i64,
        bat: Num,
        bowl: Num,
        field: Num,
        sr: f64,
        econ: f64,
        impact: f64,
    }
    let mut people: IndexMap<(String, String), P> = IndexMap::new();
    fn get<'a>(people: &'a mut IndexMap<(String, String), P>, r: &Value) -> &'a mut P {
        let k = (s(&r["id"]), s(&r["team"]));
        people.entry(k.clone()).or_insert_with(|| P {
            id: k.0,
            name: r["name"].clone(),
            team: k.1,
            runs: 0,
            wickets: 0,
            catches: 0,
            bat: Num::F(0.0),
            bowl: Num::F(0.0),
            field: Num::F(0.0),
            sr: 0.0,
            econ: 0.0,
            impact: 0.0,
        })
    }
    for b in batting {
        let p = get(&mut people, b);
        p.runs = int(&b["runs"]);
        p.bat = Num::I(p.runs);
        p.sr = 0.5 * (p.runs as f64 - int(&b["balls"]) as f64 * rate);
    }
    for w in bowling {
        let p = get(&mut people, w);
        p.wickets = int(&w["wickets"]);
        p.bowl = Num::I(25 * p.wickets);
        p.econ = 0.5 * (int(&w["balls"]) as f64 * rate - int(&w["runs"]) as f64);
    }
    for f in fielding {
        let p = get(&mut people, f);
        p.catches = int(&f["catches"]) + int(&f["stumpings"]);
        p.field = Num::I(5 * p.catches);
    }
    for c in values(cards) {
        for (t, xi) in match_players(c) {
            for (pid, _) in xi {
                let impact = impact_of(c, &pid, &t).unwrap_or(0.0);
                if let Some(p) = people.get_mut(&(pid, t.clone())) {
                    p.impact += impact;
                }
            }
        }
    }
    let went = turnout(cards);
    let rows: Vec<Ranked> = people
        .into_values()
        .map(|p| {
            let win = 25 * team_wins.get(&p.team).copied().unwrap_or(0);
            let sum = p.bat.f() + p.bowl.f() + p.field.f() + win as f64 + p.sr + p.econ;
            let balanced = py::round(sum, 1);
            let impact = py::round(p.impact, 3);
            let [matches, wins, pom] = went.get(&(p.id.clone(), p.team.clone())).copied().unwrap_or_default();
            let m = json!({"id": p.id, "name": p.name, "team": p.team, "runs": p.runs, "wickets": p.wickets,
                "catches": p.catches, "bat_pts": p.bat.json(), "bowl_pts": p.bowl.json(),
                "field_pts": p.field.json(), "sr_bonus": py::round(p.sr, 1), "econ_bonus": py::round(p.econ, 1),
                "impact": impact, "matches": matches, "wins": wins, "pom": pom, "win_pts": win, "balanced": balanced});
            (impact, balanced, obj(&m))
        })
        .collect();
    let ranked = |by: fn(&Ranked) -> f64| {
        let mut v: Vec<&Ranked> = rows.iter().collect();
        v.sort_by(|a, b| (-by(a)).partial_cmp(&-by(b)).expect("a number"));
        v.into_iter()
            .enumerate()
            .map(|(i, r)| {
                let mut m = r.2.clone();
                m.insert("rank".into(), (i + 1).into());
                Value::Object(m)
            })
            .collect::<Vec<_>>()
    };
    let official = ranked(|r| r.0);
    let balanced = ranked(|r| r.1);
    json!({"official": official, "balanced": balanced})
}

// ------------------------------------------------------------------------------------------------ output

/// Python's `format(x, "+.Nf")`.
fn signed(x: f64, nd: usize) -> String {
    let t = format!("{x:.nd$}");
    if t.starts_with('-') { t } else { format!("+{t}") }
}

/// `str.format` of a JSON value as Python prints it (`None` for null).
fn show(v: &Value) -> String {
    match v {
        Value::Null => "None".into(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => (if *b { "True" } else { "False" }).into(),
        other => other.to_string(),
    }
}

/// `summary_text`: tables, knockouts, winner and the leading players of a series or tournament result.
pub fn summary_text(res: &Value, top_n: usize) -> String {
    let mut lines: Vec<String> = Vec::new();
    if res["kind"] == "series" {
        let teams: Vec<String> = res["teams"].as_array().into_iter().flatten().map(show).collect();
        lines.push(format!("{} - {}", teams.join(" v "), show(&res["result"])));
    } else {
        let mut tables: Vec<(String, &Value)> = Vec::new();
        for (label, rows) in res["tables"].as_object().into_iter().flatten() {
            let l = if label == "League" {
                label.clone()
            } else {
                format!("Group {label}")
            };
            tables.push((l, rows));
        }
        for (label, rows) in res.get("super_league").and_then(Value::as_object).into_iter().flatten() {
            tables.push((label.clone(), rows));
        }
        let plate_tables = res
            .get("plate")
            .and_then(|p| p.get("tables"))
            .and_then(Value::as_object);
        for (label, rows) in plate_tables.into_iter().flatten() {
            tables.push((label.clone(), rows));
        }
        for (label, rows) in tables {
            lines.push(format!("\n{label}"));
            lines.push(format!(
                "  {:>2} {:24} {:>3} {:>3} {:>3} {:>3} {:>4} {:>7}",
                "#", "Team", "P", "W", "L", "T", "Pts", "NRR"
            ));
            for r in rows.as_array().into_iter().flatten() {
                lines.push(format!(
                    "  {:>2} {:24} {:>3} {:>3} {:>3} {:>3} {:>4} {:>7}",
                    int(&r["pos"]),
                    show(&r["team"]),
                    int(&r["played"]),
                    int(&r["won"]),
                    int(&r["lost"]),
                    int(&r["tied"]),
                    int(&r["points"]),
                    signed(r["nrr"].as_f64().unwrap_or(0.0), 3)
                ));
            }
        }
        if let Some(ko) = res["knockouts"].as_array().filter(|k| !k.is_empty()) {
            lines.push("\nKnockouts".into());
            for k in ko {
                lines.push(format!("  {:14} {}", show(&k["stage"]), show(&k["result"])));
            }
        }
        lines.push(format!(
            "\nWinner: {}   Runner-up: {}",
            show(&res["winner"]),
            show(&res["runner_up"])
        ));
        if let Some(p) = res.get("plate").filter(|p| truthy(Some(p))) {
            lines.push(format!(
                "Plate winner: {} (promoted)   Relegated: {}",
                show(&p["winner"]),
                show(&res["relegated"])
            ));
        }
    }
    if let Some(pos) = res.get("player_of_series").filter(|p| truthy(Some(p))) {
        lines.push(format!(
            "Player of the series: {} ({}) - {} runs, {} wkts, impact {} wins",
            show(&pos["name"]),
            show(&pos["team"]),
            show(&pos["runs"]),
            show(&pos["wickets"]),
            signed(pos["impact"].as_f64().unwrap_or(0.0), 2)
        ));
    }
    let list = |key: &str, f: &dyn Fn(&Value) -> String| -> String {
        let v: Vec<String> = res[key].as_array().into_iter().flatten().take(top_n).map(f).collect();
        v.join(", ")
    };
    lines.push(format!(
        "\nMost runs:    {}",
        list("batting", &|b| format!("{} {}", show(&b["name"]), show(&b["runs"])))
    ));
    lines.push(format!(
        "Most wickets: {}",
        list("bowling", &|w| format!("{} {}", show(&w["name"]), show(&w["wickets"])))
    ));
    let bal: Vec<String> = res["mvp"]["balanced"]
        .as_array()
        .into_iter()
        .flatten()
        .take(top_n)
        .map(|p| format!("{} {:.0}", show(&p["name"]), p["balanced"].as_f64().unwrap_or(0.0)))
        .collect();
    lines.push(format!("Balanced MVP: {}", bal.join(", ")));
    lines.join("\n")
}

/// `run_config`: a series or tournament from a config file's settings (examples/).
pub fn run_config(data: &Data, cfg: &Value) -> Result<Value, String> {
    let kind = cfg.get("type").and_then(Value::as_str).unwrap_or("tournament");
    let mut args = Map::new();
    for k in ["fmt", "comp", "year", "seed", "venues"] {
        if let Some(v) = cfg.get(k) {
            args.insert(k.into(), v.clone());
        }
    }
    if let Some(f) = cfg.get("format") {
        args.insert("fmt".into(), f.clone());
    }
    if kind == "series" {
        let teams = cfg["teams"]
            .as_array()
            .filter(|t| t.len() == 2)
            .ok_or("a series needs two teams")?;
        args.insert("team_a".into(), teams[0].clone());
        args.insert("team_b".into(), teams[1].clone());
        args.insert("n".into(), cfg.get("matches").cloned().unwrap_or(3.into()));
        return play_series(data, &Value::Object(args));
    }
    for k in [
        "rounds",
        "groups",
        "advance",
        "knockout",
        "home_venues",
        "knockout_venues",
        "win_points",
        "plate",
    ] {
        if let Some(v) = cfg.get(k) {
            args.insert(k.into(), v.clone());
        }
    }
    args.insert("teams".into(), cfg["teams"].clone());
    play_tournament(data, &Value::Object(args))
}
