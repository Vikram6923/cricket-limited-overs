//! Test tournaments and the World Test Championship (engine/test_tournament.py): every league Test at the first
//! side's home, the Championship's points, a drawn knockout to the side that led on first innings.

use crate::control::{Card, Desk, Run};
use crate::data::{Data, Fmt};
use crate::py;
use crate::pyrand::PyRandom;
use crate::test_series::{ORDINALS, home_grounds, match_args, nation_of, simulate, summary_card, test_stats};
use crate::tournament::{
    Runner, desk_of, given, int, list, match_seed, name, obj, s, strings, team_spec, truthy, values, wins,
};
use indexmap::IndexMap;
use serde_json::{Map, Value, json};
use std::borrow::Borrow;
use std::sync::Arc;

const WIN: i64 = 12;
const TIE: i64 = 6;
const DRAW: i64 = 4;
pub const WIN_POINTS: i64 = WIN;
/// Each side plays this many series at home and as many away in a Championship.
const WTC_SERIES: usize = 3;
const WTC_FINAL: &str = "Lord's";

/// `test_table`: the table of a Test league. "nrr" holds the runs-per-wicket ratio.
pub fn test_table<C: Borrow<Value>>(cards: &[C], teams: &[String]) -> Vec<Value> {
    #[derive(Default)]
    struct Row {
        played: i64,
        won: i64,
        lost: i64,
        drawn: i64,
        tied: i64,
        points: i64,
        /// runs and wickets, for and against
        made: (i64, i64),
        gave: (i64, i64),
    }
    let mut rows: IndexMap<String, Row> = teams.iter().map(|t| (t.clone(), Row::default())).collect();
    for c in values(cards) {
        let names: Vec<String> = list(&c["teams"]).iter().map(s).collect();
        if !names.iter().all(|n| rows.contains_key(n)) {
            continue;
        }
        for inn in list(&c["innings"]) {
            let (r, w) = (int(&inn["runs"]), int(&inn["wickets"]));
            let bat = &mut rows[&s(&inn["team"])].made;
            *bat = (bat.0 + r, bat.1 + w);
            let bowl = &mut rows[&s(&inn["bowling_team"])].gave;
            *bowl = (bowl.0 + r, bowl.1 + w);
        }
        for n in &names {
            rows[n].played += 1;
        }
        let res = &c["result"];
        if res["type"] == "win" {
            let w = &mut rows[&s(&res["winner"])];
            w.won += 1;
            w.points += WIN;
            rows[&s(&res["loser"])].lost += 1;
        } else {
            for n in &names {
                let r = &mut rows[n];
                if res["type"] == "tie" {
                    r.tied += 1;
                    r.points += TIE;
                } else {
                    r.drawn += 1;
                    r.points += DRAW;
                }
            }
        }
    }
    let mut out: Vec<(f64, i64, f64, String, Row)> = rows
        .into_iter()
        .map(|(t, r)| {
            let per = |x: (i64, i64)| x.0 as f64 / x.1.max(1) as f64;
            let (f, a) = (per(r.made), per(r.gave));
            let ratio = if a != 0.0 { py::round(f / a, 3) } else { 0.0 };
            let pct = if r.played != 0 {
                py::round((100 * r.points) as f64 / (WIN * r.played) as f64, 1)
            } else {
                0.0
            };
            (pct, r.won, ratio, t, r)
        })
        .collect();
    out.sort_by(|x, y| {
        (y.0.total_cmp(&x.0))
            .then(y.1.cmp(&x.1))
            .then(y.2.total_cmp(&x.2))
            .then(x.3.cmp(&y.3))
    });
    out.into_iter()
        .enumerate()
        .map(|(i, (pct, won, ratio, t, r))| {
            json!({"team": t, "played": r.played, "won": won, "lost": r.lost, "drawn": r.drawn, "tied": r.tied,
                   "no_result": 0, "points": r.points, "runs_for": r.made.0, "wkts_for": r.made.1,
                   "runs_against": r.gave.0, "wkts_against": r.gave.1, "nrr": ratio,
                   "for": format!("{}/{}", r.made.0, r.made.1), "against": format!("{}/{}", r.gave.0, r.gave.1),
                   "pct": pct, "pos": i + 1})
        })
        .collect()
}

/// `first_innings_lead`: the side ahead on first innings, when both were finished.
fn first_innings_lead(card: &Value) -> Option<String> {
    let [a, b, ..] = list(&card["innings"]) else {
        return None;
    };
    if [a, b]
        .iter()
        .any(|i| i["ended"] != "all out" && i["ended"] != "declared")
    {
        return None;
    }
    match int(&a["runs"]).cmp(&int(&b["runs"])) {
        std::cmp::Ordering::Equal => None,
        std::cmp::Ordering::Greater => Some(s(&a["team"])),
        std::cmp::Ordering::Less => Some(s(&b["team"])),
    }
}

/// `settle`: in local and age-group cricket a draw is won on first-innings lead.
fn settle(card: &mut Value) {
    if truthy(card["result"].get("winner")) {
        return;
    }
    let [a, b, ..] = list(&card["innings"]) else {
        return;
    };
    // ahead with the second innings still open is ahead too
    let ahead = || (int(&b["runs"]) > int(&a["runs"])).then(|| s(&b["team"]));
    let Some(lead) = first_innings_lead(card).or_else(ahead) else {
        return;
    };
    let loser = list(&card["teams"]).iter().find(|t| **t != lead.as_str()).cloned();
    let r = &mut card["result"];
    let text = format!("{} - {lead} win on first-innings lead", s(&r["text"]));
    r["winner"] = lead.into();
    r["loser"] = loser.into();
    r["by"] = r["type"].clone();
    r["type"] = "win".into();
    r["text"] = text.into();
}

/// What a runner of Tests keeps besides (`TestRunner`).
pub(crate) struct Tests {
    /// first-class sides: each one's grounds in rotation, and the country they are all in
    pub(crate) own_grounds: Option<(IndexMap<String, Vec<String>>, String)>,
    /// host -> its Test grounds
    grounds: Map<String, Value>,
    /// home Tests so far, by side (its grounds in rotation)
    hosted: IndexMap<String, usize>,
    /// every Test's conditions: days, timeless, day_night
    pub(crate) match_kw: Map<String, Value>,
    /// a drawn league match goes to the side that led on first innings
    first_innings: bool,
}

impl Tests {
    pub(crate) fn new(data: &Data, mut match_kw: Map<String, Value>) -> Self {
        let first_innings = truthy(match_kw.shift_remove("first_innings").as_ref());
        Tests {
            own_grounds: None,
            grounds: home_grounds(data),
            hosted: IndexMap::new(),
            match_kw,
            first_innings,
        }
    }

    /// A side with the country it plays for.
    pub(crate) fn with_nation(&self, data: &Data, mut spec: Value) -> Value {
        if spec.get("nation").is_none() {
            spec["nation"] = nation_of(data, &self.grounds, &spec).into();
        }
        spec
    }
}

impl Runner<'_> {
    /// `ground`: (venue, host): a ground given by hand decides its own country; otherwise a league Test is in the
    /// home side's country, on its grounds in rotation, and a knockout is on neutral ground.
    fn ground(&mut self, home: &Value, knockout: bool) -> (Option<String>, Option<String>) {
        if let Some((own, country)) = self.tests.as_ref().and_then(|t| t.own_grounds.as_ref()) {
            let (pool, country) = (own.get(&name(home)).cloned().unwrap_or_default(), country.clone());
            return (self.next_ground(home, &pool), Some(country));
        }
        let venue = self.venue_for(&name(home), knockout);
        if venue.is_some() || knockout {
            return (venue, None);
        }
        let nation = home["nation"].as_str().unwrap_or_default();
        let t = self.tests.as_ref().expect("a runner of Tests");
        let venue = self.next_ground(home, &strings(t.grounds.get(nation)));
        let host = venue.is_some().then(|| nation.to_string());
        (venue, host)
    }

    /// The home side's next ground of `pool`, in rotation.
    fn next_ground(&mut self, home: &Value, pool: &[String]) -> Option<String> {
        if pool.is_empty() {
            return None;
        }
        let k = self.tests.as_mut()?.hosted.entry(name(home)).or_insert(0);
        *k += 1;
        Some(pool[(*k - 1) % pool.len()].clone())
    }

    /// `TestRunner.play`: the next Test. A knockout needs a winner: a drawn or tied one goes to the side that led on
    /// first innings, otherwise to the higher-placed side.
    pub(crate) async fn play_test(
        &mut self,
        a: &Value,
        b: &Value,
        stage: &str,
        knockout: bool,
        higher: Option<&str>,
    ) -> Result<Card, String> {
        let no = self.cards.len() + 1;
        let (venue, host) = self.ground(a, knockout);
        if let Some(card) = self.resumed(no) {
            return Ok(card);
        }
        self.desk
            .set_context(json!({"stage": stage, "match_no": no, "knockout": knockout, "venue": venue}));
        self.desk.match_next(a, b).await;
        let mut m = self.tests.as_ref().expect("a runner of Tests").match_kw.clone();
        if let Some(h) = host {
            m.insert("host".into(), h.into());
        }
        if let Some(sk) = &self.skill {
            m.insert("skill".into(), sk.clone());
        }
        m.extend(obj(
            &json!({"team_a": a, "team_b": b, "fmt": "test", "comp": self.comp, "year": self.year,
                             "venue": venue, "seed": match_seed(self.seed, no)}),
        ));
        let mut card = simulate(self.data, m, &self.desk).await?;
        if knockout && !truthy(card["result"].get("winner")) {
            let lead = first_innings_lead(&card);
            let why = if lead.is_some() {
                "on first-innings lead"
            } else {
                "as the higher-placed side"
            };
            let w = lead.or(higher.map(String::from)).unwrap_or_else(|| name(a));
            let loser = if w == name(a) { name(b) } else { name(a) };
            let r = &mut card["result"];
            let text = format!("{} - {w} go through {why}", s(&r["text"]));
            r["winner"] = w.into();
            r["loser"] = loser.into();
            r["by"] = r["type"].clone();
            r["text"] = text.into();
        } else if !knockout && self.tests.as_ref().is_some_and(|t| t.first_innings) {
            settle(&mut card);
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

// --------------------------------------------------------------------------------------- World Test Championship

/// `wtc_home_series`: series each side plays at home.
pub fn wtc_home_series(n_teams: usize, home_series: Option<usize>) -> usize {
    match home_series.filter(|k| *k > 0) {
        Some(k) => k.min(n_teams.saturating_sub(1)),
        None => WTC_SERIES.min(n_teams.saturating_sub(1) / 2),
    }
}

/// `wtc_series`: (home, away) for every series of a cycle: the sides stand in a ring in an order drawn from the
/// seed; each is at home to the next k and away to the k before.
fn wtc_series(names: &[String], seed: i64, home_series: Option<usize>) -> Vec<(String, String)> {
    let mut ring = names.to_vec();
    PyRandom::from_int(match_seed(seed, 0)).shuffle(&mut ring);
    let n = ring.len();
    (1..=wtc_home_series(n, home_series))
        .flat_map(|d| (0..n).map(move |i| (i, (i + d) % n)))
        .map(|(i, j)| (ring[i].clone(), ring[j].clone()))
        .collect()
}

/// `wtc_match_count`: how many Tests a Championship has (for progress bars).
pub fn wtc_match_count(n_teams: usize, tests: i64, home_series: Option<usize>) -> i64 {
    (n_teams * wtc_home_series(n_teams, home_series)) as i64 * tests + 1
}

/// A Championship to play step by step, stopping wherever a person (`control`) is asked.
pub fn start_wtc<'d>(data: &'d Data, args: &Value) -> Result<Run<'d, Result<Value, String>>, String> {
    let desk = desk_of(args)?;
    let args = args.clone();
    Ok(Run::new(desk.clone(), async move { wtc(data, &args, desk).await }))
}

/// `play_wtc`: a World Test Championship cycle, then the final of the top two.
pub fn play_wtc(data: &Data, args: &Value) -> Result<Value, String> {
    start_wtc(data, args)?.finish(|_| Default::default())
}

async fn wtc(data: &Data, args: &Value, desk: Desk) -> Result<Value, String> {
    let tests = args["tests"].as_i64().unwrap_or(2);
    if !(1..=ORDINALS.len() as i64).contains(&tests) {
        return Err(format!("A Championship series has 1 to {} Tests.", ORDINALS.len()));
    }
    let home_series = args["home_series"].as_i64();
    if home_series.is_some_and(|k| k < 1) {
        return Err("Each side plays at least one series at home.".into());
    }
    let home_series = home_series.map(|k| k as usize);
    let kw = match_args(
        args,
        &[
            "teams",
            "fmt",
            "comp",
            "year",
            "tests",
            "seed",
            "control",
            "skill",
            "final_venue",
            "home_series",
        ],
    );
    let mut own = args.clone();
    own["match_kw"] = kw.into();
    own["knockout_venues"] = match args.get("final_venue") {
        None => json!([WTC_FINAL]),
        Some(v) if truthy(Some(v)) => json!([v]),
        Some(_) => Value::Null,
    };
    for k in ["venues", "home_venues", "rain"] {
        own[k] = Value::Null;
    }
    let mut run = Runner::new(data, Fmt::Test, &own, desk)?;
    let mut by_name: IndexMap<String, Value> = IndexMap::new();
    let teams = list(&args["teams"]);
    for t in teams {
        let t = team_spec(data, Fmt::Test, t)?;
        by_name.insert(
            name(&t),
            run.tests.as_ref().expect("a runner of Tests").with_nation(data, t),
        );
    }
    if by_name.len() != teams.len() {
        return Err("team names must be unique".into());
    }
    if teams.len() < 3 {
        return Err("A World Test Championship needs at least three sides.".into());
    }
    let names: Vec<String> = by_name.keys().cloned().collect();
    let mut series = Vec::new();
    let mut won: IndexMap<String, i64> = IndexMap::new();
    for (home, away) in wtc_series(&names, run.seed, home_series) {
        let start = run.cards.len();
        for nth in ORDINALS.iter().take(tests as usize) {
            let which = if tests == 1 {
                "only Test".to_string()
            } else {
                format!("{nth} Test")
            };
            run.play(
                &by_name[&home],
                &by_name[&away],
                &format!("{home} v {away}, {which}"),
                false,
                None,
            )
            .await?;
        }
        let w = wins(&run.cards[start..]);
        let of = |t: &str| w.get(t).copied().unwrap_or(0);
        let (wh, wa) = (of(&home), of(&away));
        let winner = match wh.cmp(&wa) {
            std::cmp::Ordering::Greater => Some(&home),
            std::cmp::Ordering::Less => Some(&away),
            std::cmp::Ordering::Equal => None,
        };
        if let Some(t) = winner {
            *won.entry(t.clone()).or_insert(0) += 1;
        }
        let nos: Vec<Value> = run.cards[start..].iter().map(|c| c["match_no"].clone()).collect();
        series.push(
            json!({"home": home, "away": away, "score": [wh, wa], "draws": tests - wh - wa,
                           "winner": winner, "matches": nos}),
        );
    }
    let mut table = test_table(&run.cards, &names);
    for r in &mut table {
        r["series_won"] = won.get(&s(&r["team"])).copied().unwrap_or(0).into();
    }
    let (f1, f2) = (s(&table[0]["team"]), s(&table[1]["team"]));
    let c = run.play(&by_name[&f1], &by_name[&f2], "Final", true, None).await?;
    let res = &c["result"];
    let ko = json!([{"stage": "Final", "match_no": c["match_no"], "teams": [f1, f2], "winner": res["winner"],
                     "result": res["text"]}]);
    let stats = test_stats(&run.cards);
    let mut out = obj(
        &json!({"kind": "tournament", "format": "test", "competition": run.comp, "year": run.year,
        "seed": run.seed,
        "settings": {"rounds": 1, "groups": {"League": names}, "knockout": "final", "win_points": WIN,
                     "advance": null},
        "wtc": {"tests": tests, "home_series": wtc_home_series(names.len(), home_series), "series": series,
                "final_venue": c["venue"]},
        "teams": names, "tables": {"League": table}, "knockouts": ko, "super_league": {},
        "winner": res["winner"], "runner_up": res["loser"], "player_of_series": stats["mvp"]["official"][0],
        "fixtures": values(&run.cards).map(summary_card).collect::<Vec<_>>()}),
    );
    out.insert("matches".into(), given(std::mem::take(&mut run.cards)));
    out.extend(stats);
    Ok(Value::Object(out))
}
