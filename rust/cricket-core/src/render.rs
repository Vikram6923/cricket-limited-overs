//! Port of engine/render.py: the text scorecard and the match report from a card (docs/rust_rewrite_plan.md,
//! phase 5). The report draws its wording from its own random stream, seeded by the card's seed.
//! A match played over days has its own report (test_report.rs).

use crate::pyrand::PyRandom;
use crate::scorebook::all_out;
use serde_json::{Map, Value};

/// A value as an f-string prints it.
fn show(v: &Value) -> String {
    match v {
        Value::Null => "None".into(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => (if *b { "True" } else { "False" }).into(),
        other => other.to_string(),
    }
}

/// `d.get(k)` when it is truthy.
fn get<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    v.get(k).filter(|x| match x {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64() != Some(0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    })
}

fn is(v: &Value, k: &str) -> bool {
    get(v, k).is_some()
}

fn int(v: &Value) -> i64 {
    v.as_i64().unwrap_or(0)
}

fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

fn entries(v: Option<&Value>) -> impl Iterator<Item = (&String, &Value)> {
    v.and_then(Value::as_object).into_iter().flatten()
}

fn pick(rng: &mut PyRandom, xs: &[&'static str]) -> &'static str {
    rng.choice(xs).expect("a list of words")
}

/// `_when`: when the Impact Player came in.
fn when(ip: &Value) -> String {
    let w = ip.get("when").map_or_else(|| "at the innings break".to_string(), show);
    if w == "innings break" {
        return "at the innings break".into();
    }
    match ip.get("innings") {
        Some(i) => {
            let n = if int(i) == 1 { "first" } else { "second" };
            format!("{w} of the {n} innings ({})", show(&ip["score"]))
        }
        None => w,
    }
}

/// `_marks`: Impact Player markers by player id (came in, went out).
fn marks(card: &Value) -> Map<String, Value> {
    let mut m = Map::new();
    for (_, ip) in entries(card.get("impact_player")) {
        m.insert(show(&ip["in_id"]), "↑".into());
        m.insert(show(&ip["out_id"]), "↓".into());
    }
    m
}

fn mark_of<'a>(marks: &'a Map<String, Value>, p: &Value) -> &'a str {
    p.get("id")
        .and_then(Value::as_str)
        .and_then(|i| marks.get(i))
        .and_then(Value::as_str)
        .unwrap_or("")
}

fn pitch(card: &Value, default: &str) -> String {
    card.get("conditions")
        .and_then(|c| c.get("report"))
        .map_or_else(|| default.to_string(), show)
}

fn header(card: &Value) -> Vec<String> {
    let t = &card["teams"];
    let venue = get(card, "venue")
        .map(|v| format!(" at {}", show(v)))
        .unwrap_or_default();
    let mut out = vec![format!(
        "{} v {}{venue} - {}, {} {} (seed {})",
        show(&t[0]),
        show(&t[1]),
        show(&card["format"]).to_uppercase(),
        show(&card["competition"]),
        show(&card["year"]),
        show(&card["seed"])
    )];
    let mk = marks(card);
    for (team, xi) in entries(card.get("xi")) {
        let names: Vec<String> = list(xi)
            .iter()
            .enumerate()
            .map(|(i, p)| format!("{} {}{}", i + 1, show(&p["name"]), mark_of(&mk, p)))
            .collect();
        out.push(format!("{team}: {}", names.join(", ")));
    }
    let toss = &card["toss"];
    out.push(format!(
        "Toss: {}, chose to {}. Pitch: {}.",
        show(&toss["winner"]),
        show(&toss["decision"]),
        pitch(card, "n/a")
    ));
    for (team, ip) in entries(card.get("impact_player")) {
        out.push(format!(
            "Impact Player ({team}): {} (↑ in) replaced {} (↓ out) {} (to {}).",
            show(&ip["in"]),
            show(&ip["out"]),
            when(ip),
            if ip["for"] == "bowl" { "bowl" } else { "bat" }
        ));
    }
    out.extend(
        card.get("rain")
            .map_or(&[][..], list)
            .iter()
            .map(|r| format!("Weather: {}", show(r))),
    );
    out
}

/// `_days`: close of play, day by day, for a match played over days.
fn days(card: &Value) -> Vec<String> {
    let Some(ds) = get(card, "days") else { return Vec::new() };
    let mut out = vec![String::new(), "Close of play".to_string()];
    for d in list(ds) {
        let lost = get(d, "lost")
            .map(|l| format!(", {} lost", show(l)))
            .unwrap_or_default();
        out.push(format!(
            "  Day {}: {} ({} overs, {} runs, {} wicket{} in the day{lost})",
            show(&d["day"]),
            show(&d["close"]),
            show(&d["overs"]),
            show(&d["runs"]),
            show(&d["wickets"]),
            if int(&d["wickets"]) == 1 { "" } else { "s" }
        ));
    }
    out
}

/// `innings_log`: the ball-by-ball log of one innings.
pub fn innings_log(card: &Value, inn: &Value) -> Vec<String> {
    list(&card["events"])
        .iter()
        .filter(|e| e.get("innings") == Some(&inn["number"]) && e["kind"] != "turning_point")
        .map(|e| {
            format!(
                "  {:>5} ov  {} {:<8} {}",
                show(&e["over"]),
                show(&inn["team"]),
                show(&e["score"]),
                show(&e["text"])
            )
        })
        .collect()
}

fn innings_card(inn: &Value, marks: &Map<String, Value>) -> Vec<String> {
    let mut head = get(inn, "label").map_or_else(|| show(&inn["team"]), show);
    if let Some(t) = get(inn, "target") {
        head += &format!("  (target {})", show(t));
    }
    if int(&inn["number"]) > 100 {
        head = format!("Super over: {}", show(&inn["team"]));
    }
    let mut out = vec![String::new(), head];
    for b in list(&inn["batting"]).iter().filter(|b| is(b, "batted")) {
        let mark = format!(
            "{}{}{}",
            if is(b, "captain") { "*" } else { "" },
            if is(b, "keeper") { "†" } else { "" },
            mark_of(marks, b)
        );
        let name = format!("{} {mark}", show(&b["name"])).trim().to_string();
        let (runs, balls) = (int(&b["runs"]), int(&b["balls"]));
        let sr = if balls != 0 {
            format!("{:.1}", (100 * runs) as f64 / balls as f64)
        } else {
            "-".into()
        };
        out.push(format!(
            "  {name:24} {:38} {runs:>4}{:1} ({balls:>3})  {:>2}x4 {:>2}x6  SR {sr}",
            show(&b["dismissal"]),
            if is(b, "out") { "" } else { "*" },
            int(&b["fours"]),
            int(&b["sixes"])
        ));
    }
    let ex = &inn["extras"];
    let total: i64 = entries(Some(ex)).map(|(_, v)| int(v)).sum();
    out.push(format!(
        "  {:24} (b {}, lb {}, w {}, nb {}){total:>23}",
        "Extras",
        show(&ex["b"]),
        show(&ex["lb"]),
        show(&ex["w"]),
        show(&ex["nb"])
    ));
    let (runs, balls, wkts) = (int(&inn["runs"]), int(&inn["balls"]), int(&inn["wickets"]));
    let rr = if balls != 0 {
        (6 * runs) as f64 / balls as f64
    } else {
        0.0
    };
    let wk = if all_out(inn) {
        "all out".to_string()
    } else {
        format!("{wkts} wkts{}", if is(inn, "declared") { " dec" } else { "" })
    };
    out.push(format!(
        "  {:24} ({wk}, {} ov, RR {rr:.2}){runs:>27}",
        "TOTAL",
        show(&inn["overs"])
    ));
    let dnb: Vec<String> = list(&inn["batting"])
        .iter()
        .filter(|b| !is(b, "batted"))
        .map(|b| format!("{}{}", show(&b["name"]), mark_of(marks, b)))
        .collect();
    if !dnb.is_empty() {
        out.push(format!("  Did not bat: {}", dnb.join(", ")));
    }
    let fow: Vec<String> = list(&inn["fall_of_wickets"])
        .iter()
        .map(|f| {
            format!(
                "{}-{} ({}, {} ov)",
                show(&f["wkt"]),
                show(&f["runs"]),
                show(&f["batter"]),
                show(&f["over"])
            )
        })
        .collect();
    if !fow.is_empty() {
        out.push(format!("  Fall of wickets: {}", fow.join(", ")));
    }
    out.push(format!(
        "  {:24} {:>5} {:>3} {:>4} {:>3} {:>6}  {:>3} {:>3} {:>3}  extras",
        "Bowling", "O", "M", "R", "W", "Econ", "0s", "4s", "6s"
    ));
    for w in list(&inn["bowling"]) {
        let econ = w["economy"]
            .as_f64()
            .map_or_else(|| "-".to_string(), |e| format!("{e:.2}"));
        let extras: Vec<String> = [("wides", "w"), ("noballs", "nb")]
            .iter()
            .filter_map(|(k, tag)| get(w, k).map(|n| format!("{}{tag}", show(n))))
            .collect();
        out.push(format!(
            "  {:24} {:>5} {:>3} {:>4} {:>3} {econ:>6}  {:>3} {:>3} {:>3}  {}",
            format!("{}{}", show(&w["name"]), mark_of(marks, w)),
            show(&w["overs"]),
            int(&w["maidens"]),
            int(&w["runs"]),
            int(&w["wickets"]),
            int(&w["dots"]),
            int(&w["fours"]),
            int(&w["sixes"]),
            extras.join(", ")
        ));
    }
    out
}

/// `pom_figures`: "60 off 45, 2-23" for the player of the match (super overs excluded).
pub fn pom_figures(card: &Value) -> String {
    let id = card
        .get("player_of_match")
        .and_then(|p| p.get("id"))
        .unwrap_or(&Value::Null);
    let mut bits = Vec::new();
    for inn in list(&card["innings"]) {
        for b in list(&inn["batting"])
            .iter()
            .filter(|b| &b["id"] == id && is(b, "batted"))
        {
            bits.push(format!("{} off {}", bat_score(b), show(&b["balls"])));
        }
        for w in list(&inn["bowling"]).iter().filter(|w| &w["id"] == id) {
            bits.push(format!("{}-{}", show(&w["wickets"]), show(&w["runs"])));
        }
    }
    bits.join(", ")
}

fn footer(card: &Value) -> Vec<String> {
    let mut out = vec![String::new(), format!("Result: {}", show(&card["result"]["text"]))];
    if let Some(p) = get(card, "player_of_match") {
        let figs = pom_figures(card);
        let tail = if figs.is_empty() { figs } else { format!(" - {figs}") };
        out.push(format!(
            "Player of the match: {} ({}){tail}",
            show(&p["name"]),
            show(&p["team"])
        ));
    }
    if let Some(tp) = get(card, "turning_point") {
        out.push(show(&tp["text"]));
    }
    out
}

fn bat_score(b: &Value) -> String {
    format!("{}{}", show(&b["runs"]), if is(b, "out") { "" } else { "*" })
}

fn score(inn: &Value) -> String {
    if int(&inn["wickets"]) >= 10 {
        show(&inn["runs"])
    } else {
        format!("{}/{}", show(&inn["runs"]), show(&inn["wickets"]))
    }
}

fn bat_line(b: &Value, rng: &mut PyRandom) -> String {
    let (runs, balls) = (int(&b["runs"]), int(&b["balls"]));
    let sr = if balls != 0 {
        (100 * runs) as f64 / balls as f64
    } else {
        0.0
    };
    let mut adj: Vec<&'static str> = Vec::new();
    if runs >= 100 {
        adj.extend(["superb", "brilliant", "match-winning", "magnificent"]);
    }
    if sr >= 180.0 {
        adj.extend(["blistering", "explosive", "brutal"]);
    } else if sr >= 140.0 {
        adj.extend(["brisk", "aggressive", "fluent"]);
    } else if sr < 90.0 && balls >= 30 {
        adj.extend(["patient", "watchful", "gritty"]);
    }
    let mut verbs = vec!["made", "scored", "struck"];
    if sr >= 150.0 {
        verbs.extend(["smashed", "blasted"]);
    }
    let (name, sc) = (show(&b["name"]), bat_score(b));
    if !adj.is_empty() && rng.random() < 0.8 {
        let v = pick(rng, &verbs);
        let a = pick(rng, &adj);
        return format!("{name} {v} a {a} {sc} off {balls} balls");
    }
    format!("{name} {} {sc} ({balls})", pick(rng, &verbs))
}

fn bowl_line(w: &Value, rng: &mut PyRandom) -> String {
    let (wk, runs, name) = (int(&w["wickets"]), int(&w["runs"]), show(&w["name"]));
    let mut adv: Vec<&'static str> = Vec::new();
    if wk >= 3 {
        adv.extend(["well", "effectively", "smartly", "superbly"]);
    }
    if wk >= 5 {
        adv.extend(["beautifully", "wonderfully", "magnificently"]);
    }
    if w["economy"].as_f64().is_some_and(|e| int(&w["balls"]) >= 18 && e < 5.0) {
        adv.extend(["tightly", "with great control"]);
    }
    if adv.is_empty() || rng.random() < 0.3 {
        return format!("{name} took {wk}-{runs}");
    }
    let verb = pick(rng, &["bowled", "bowled", "worked", "ran in"]);
    let how = pick(rng, &["taking", "finishing with", "with figures of", "for"]);
    format!("{name} {verb} {}, {how} {wk}-{runs}", pick(rng, &adv))
}

fn bat_report(b: &Value, rng: &mut PyRandom) -> String {
    let (name, sc, out) = (show(&b["name"]), bat_score(b), is(b, "out"));
    if !out && int(&b["runs"]) % 100 > 90 && rng.random() < 1.0 / 3.0 {
        return format!("{name} was stranded on {sc}");
    }
    if out && rng.random() < 0.25 {
        let kind = b
            .get("how_out")
            .and_then(|h| h.get("kind"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let how = match kind {
            "bowled" => "bowled",
            "lbw" => "LBW",
            "stumped" => "stumped",
            "run_out" => "run out",
            k if k.starts_with("caught") => "caught",
            _ => "out",
        };
        return format!("{name} was {how} for {sc}");
    }
    bat_line(b, rng)
}

fn plural(n: i64) -> &'static str {
    if n == 1 { "" } else { "s" }
}

/// `match_report`: the narrative report.
pub fn match_report(card: &Value) -> Result<String, String> {
    if is(card, "days") {
        return Ok(crate::test_report::report(card));
    }
    let mut rng = PyRandom::from_int(card.get("seed").map_or(0, int));
    let inns = list(&card["innings"]);
    let i1 = inns.first().ok_or("a card without innings")?;
    let Some(i2) = inns.get(1) else {
        // washed out before the chase
        return Ok(format!(
            "{} made {}/{} in {} overs before rain ended the match. No result.",
            show(&i1["team"]),
            show(&i1["runs"]),
            show(&i1["wickets"]),
            show(&i1["overs"])
        ));
    };
    let mut s: Vec<String> = Vec::new();
    if let Some(v) = get(card, "venue") {
        s.push(format!("At {}.", show(v)));
    }
    let winner = &card["toss"]["winner"];
    let capt = inns
        .iter()
        .filter(|i| &i["team"] == winner)
        .flat_map(|i| list(&i["batting"]))
        .find(|b| is(b, "captain"))
        .map(|b| show(&b["name"]))
        .filter(|n| !n.is_empty());
    let who = capt.map_or_else(|| show(winner), |c| format!("{c} of {}", show(winner)));
    let choice = if card["toss"]["decision"] == "bat" {
        "batted first"
    } else {
        "chose to field"
    };
    s.push(format!("{who} won the toss and {choice}."));
    let verb = pick(
        &mut rng,
        &[
            "appeared to be",
            "looked to be",
            "seemed",
            "was",
            "was described as being",
        ],
    );
    s.push(format!("The pitch {verb} {}.", pitch(card, "a fair pitch")));
    for (k, (inn, lead)) in [(i1, "In the first innings,"), (i2, "In reply,")]
        .into_iter()
        .enumerate()
    {
        let low = if card["format"] == "t20" { 100 } else { 150 };
        let lead = if int(&inn["wickets"]) >= 10 && int(&inn["runs"]) < low {
            "Shockingly,"
        } else {
            lead
        };
        let made = pick(&mut rng, &["scored", "made", "finished with", "totalled"]);
        s.push(format!(
            "{lead} {} {made} {} in {} overs.",
            show(&inn["team"]),
            score(inn),
            show(&inn["overs"])
        ));
        let bats = list(&inn["batting"]);
        let best = bats.iter().map(|b| int(&b["runs"])).max().unwrap_or(0);
        let mut stars: Vec<&Value> = bats
            .iter()
            .filter(|b| is(b, "batted") && (int(&b["runs"]) >= 50 || int(&b["runs"]) == best))
            .collect();
        stars.sort_by_key(|b| -int(&b["runs"]));
        if !stars.is_empty() {
            let lines: Vec<String> = stars.iter().take(3).map(|b| bat_report(b, &mut rng)).collect();
            s.push(format!("{}.", lines.join(", ")));
        }
        let mut bw: Vec<&Value> = list(&inn["bowling"])
            .iter()
            .filter(|w| int(&w["wickets"]) >= 3)
            .collect();
        bw.sort_by_key(|w| (-int(&w["wickets"]), int(&w["runs"])));
        if !bw.is_empty() {
            let lines: Vec<String> = bw.iter().take(2).map(|w| bowl_line(w, &mut rng)).collect();
            s.push(format!("For {}, {}.", show(&inn["bowling_team"]), lines.join(" and ")));
        }
        if k == 0 {
            let level = int(&i1["runs"]) + 1;
            let target = i2["target"].as_i64().filter(|t| *t != 0).unwrap_or(level);
            let dls = if target == level { "" } else { " (DLS method)" };
            s.push(format!("That set a target of {target}{dls}."));
            for (team, ip) in entries(card.get("impact_player")) {
                let what = if ip["for"] == "bowl" {
                    "bowling"
                } else if i2["team"] == team.as_str() {
                    "chase"
                } else {
                    "batting"
                };
                s.push(format!(
                    "{team} brought in {} as their Impact Player in place of {} {} to strengthen their {what}.",
                    show(&ip["in"]),
                    show(&ip["out"]),
                    when(ip)
                ));
            }
        }
    }
    if let Some(tp) = get(card, "turning_point") {
        let (w, r) = (int(&tp["wickets"]), int(&tp["runs"]));
        let what = if w != 0 {
            format!("{w} wicket{} for {r}", plural(w))
        } else {
            format!("{r} run{}", plural(r))
        };
        s.push(format!(
            "The turning point came in over {} of the {} innings, bowled by {} ({what}), which swung the match {:.0}% \
             towards {}.",
            show(&tp["over"]),
            show(&tp["which"]),
            show(&tp["bowler"]),
            tp["swing"].as_f64().unwrap_or(0.0) * 100.0,
            show(&tp["towards"])
        ));
    }
    s.extend(
        list(&card["events"])
            .iter()
            .filter(|e| e["kind"] == "hat_trick")
            .map(|e| show(&e["text"])),
    );
    let r = &card["result"];
    if r.get("by").is_some_and(|b| b == "super_over") {
        s.push(format!(
            "The scores finished level at {}, and {} won the super over.",
            show(&i1["runs"]),
            show(&r["winner"])
        ));
    } else if let Some(win) = get(r, "winner") {
        let (w, l) = if &i1["team"] == win { (i1, i2) } else { (i2, i1) };
        let text = show(&r["text"]);
        match text.split_once(" won by ") {
            Some((_, margin)) => s.push(format!(
                "In the end, {} ({}) beat {} ({}) by {margin}.",
                show(&w["team"]),
                score(w),
                show(&l["team"]),
                score(l)
            )),
            // a knockout nobody won on the field ("... go through as the higher-placed side")
            None => s.push(format!("{text}.")),
        }
    }
    if let Some(p) = get(card, "player_of_match") {
        let figs = pom_figures(card);
        let tail = if figs.is_empty() {
            ".".to_string()
        } else {
            format!(" ({figs}).")
        };
        s.push(format!(
            "The player of the match was {} of {}{tail}",
            show(&p["name"]),
            show(&p["team"])
        ));
    }
    Ok(s.join(" "))
}

fn all_innings(card: &Value) -> impl Iterator<Item = &Value> {
    list(&card["innings"])
        .iter()
        .chain(card.get("super_overs").map_or(&[][..], list))
}

/// `scorecard_text`: the scorecard as text.
pub fn scorecard_text(card: &Value) -> String {
    let mut out = header(card);
    let mk = marks(card);
    for inn in all_innings(card) {
        out.extend(innings_card(inn, &mk));
    }
    out.extend(days(card));
    out.extend(footer(card));
    out.join("\n")
}

/// `full_text`: each innings' ball-by-ball log and scorecard, then the result and the match report.
pub fn full_text(card: &Value) -> Result<String, String> {
    let mut out = header(card);
    let mk = marks(card);
    for inn in all_innings(card) {
        let label = if int(&inn["number"]) > 100 {
            "Super over log"
        } else {
            "Innings log"
        };
        out.push(String::new());
        out.push(format!("{label}: {}", show(&inn["team"])));
        out.extend(innings_log(card, inn));
        out.extend(innings_card(inn, &mk));
    }
    out.extend(days(card));
    out.extend(footer(card));
    Ok(format!("{}\n\nMatch Report: {}\n", out.join("\n"), match_report(card)?))
}
