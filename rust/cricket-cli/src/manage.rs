//! `manage`: drafts, auctions and careers with what was done in them given beforehand (scripts/rust_manage.py compares).

use cricket_core::auction::{Auction, season_pool, years_pool};
use cricket_core::career::Start;
use cricket_core::careers::AnyCareer;
use cricket_core::data::{Data, Fmt, Mode};
use cricket_core::draft::{Draft, SQUAD, Setup};
use cricket_core::test_career::TestStart;
use cricket_core::tournament::play_tournament;
use indexmap::IndexMap;
use serde_json::{Value, json};
use std::io::Write;

/// Writes an answer line.
pub type Out<'a> = &'a mut dyn FnMut(Value) -> Result<(), String>;

fn names(v: &Value) -> Vec<String> {
    v.as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x.as_str().map(String::from))
        .collect()
}

fn text(v: &Value) -> Option<String> {
    v.as_str().map(String::from)
}

fn fmt_of(v: &Value) -> Result<Fmt, String> {
    v.as_str()
        .and_then(Fmt::parse)
        .ok_or_else(|| format!("unknown format {v}"))
}

fn mode_of(v: &Value) -> Mode {
    v.as_str().and_then(Mode::parse).unwrap_or_default()
}

/// {"fmt", "y1", "y2", "teams", "user", "users", "source", "seed", "squad", "years_mode", "picks": [[id, team]]}: the
/// state after every pick, then the pool, the log and the teams.
fn draft(data: &Data, a: &Value, out: Out) -> Result<(), String> {
    let setup = Setup {
        fmt: fmt_of(&a["fmt"])?,
        years: (a["y1"].as_i64().unwrap_or(0), a["y2"].as_i64().unwrap_or(0)),
        teams: names(&a["teams"]),
        user: text(&a["user"]),
        users: names(&a["users"]),
        source: text(&a["source"]).unwrap_or_else(|| "full".into()),
        seed: a["seed"].as_i64().unwrap_or(0),
        squad: a["squad"].as_u64().map_or(SQUAD, |n| n as usize),
        mode: mode_of(&a["years_mode"]),
    };
    let mut d = match Draft::new(data, setup) {
        Ok(d) => d,
        Err(e) => return out(json!({"error": e})),
    };
    d.run_cpu();
    out(d.state())?;
    for p in a["picks"].as_array().into_iter().flatten() {
        let err = d.pick(p[0].as_str().unwrap_or(""), p[1].as_str()).err();
        d.run_cpu();
        out(json!({"error": err, "state": d.state()}))?;
    }
    let pool: Vec<Value> = d.pool.iter().map(|p| p.row()).collect();
    out(json!({"pool": pool, "log": d.log, "specs": d.team_specs()}))
}

fn kept_of(v: &Value) -> Option<IndexMap<String, IndexMap<String, Option<i64>>>> {
    serde_json::from_value(v.clone()).ok().flatten()
}

/// {"pool": {"league", "season", "hindsight"} or {"fmt", "y1", "y2", "teams", "source", "home", "years_mode"}, "users",
/// "prev" (null: the pool's), "kept", "seed", "ops"}: the lots, the state after every step, then the teams and summary.
fn auction(data: &Data, a: &Value, out: Out) -> Result<(), String> {
    let p = &a["pool"];
    let mut pool = if let Some(league) = p["league"].as_str() {
        season_pool(data, league, p["season"].as_str().unwrap_or(""), p["hindsight"] == true).ok_or("no such season")?
    } else {
        let source = p["source"].as_str().unwrap_or("full");
        let (y1, y2) = (p["y1"].as_i64().unwrap_or(0), p["y2"].as_i64().unwrap_or(0));
        let mode = mode_of(&p["years_mode"]);
        years_pool(
            data,
            fmt_of(&p["fmt"])?,
            y1,
            y2,
            &names(&p["teams"]),
            source,
            p["home"].as_str(),
            mode,
        )?
    };
    pool.kept = kept_of(&a["kept"]);
    let prev = serde_json::from_value(a["prev"].clone()).map_err(|e| e.to_string())?;
    let made = Auction::new(data, pool, &names(&a["users"]), prev, a["seed"].as_i64().unwrap_or(0));
    let mut x = match made {
        Ok(x) => x.start(),
        Err(e) => return out(json!({"error": e})),
    };
    let rows = |x: &Auction| x.lots.values().map(|l| l.row()).collect::<Vec<_>>();
    let views = |x: &mut Auction| -> Vec<Value> {
        let users = x.users.clone();
        if users.len() < 2 {
            vec![x.state(None)]
        } else {
            users.iter().map(|u| x.state(Some(u))).collect()
        }
    };
    let first = views(&mut x);
    out(json!({"lots": rows(&x), "state": first, "to_you": x.to_you()}))?;
    for op in a["ops"].as_array().into_iter().flatten() {
        let err = x.step(op).err();
        let now = views(&mut x);
        out(json!({"error": err, "state": now, "to_you": x.to_you()}))?;
    }
    out(json!({"lots": rows(&x), "specs": x.team_specs(), "summary": x.summary()}))
}

/// A new career as the pages ask for one.
fn career_of(data: &Data, n: &Value) -> Result<AnyCareer, String> {
    let (user, name) = (text(&n["user"]), text(&n["name"]));
    let seed = n["seed"].as_i64().unwrap_or(0);
    if n["league"] == "test" {
        let (year, rounds) = (n["season"].as_i64().unwrap_or(0), n["rounds"].as_i64().unwrap_or(2));
        return AnyCareer::start_test(
            data,
            &TestStart {
                year,
                nations: names(&n["nations"]),
                user,
                rounds,
                seed,
                name,
            },
        );
    }
    let a = Start {
        league: text(&n["league"]).unwrap_or_default(),
        season: text(&n["season"]).unwrap_or_default(),
        user,
        mega_every: n["mega_every"].as_i64().unwrap_or(3),
        seed,
        name,
        knowledge: text(&n["knowledge"]),
    };
    AnyCareer::start(data, &a, n["ipl"] == true)
}

/// A season's result without its cards.
fn short(mut res: Value) -> Value {
    res.as_object_mut().and_then(|o| o.shift_remove("matches"));
    res
}

/// {"new": a career's settings, "ops": [{"play", "cards": the matches too?}, {"ipl"}, {"advance"}, {"auction": "auto" or [moves]}, {"reload"}]}: the
/// saved career and its page after every step.
fn career(data: &Data, a: &Value, out: Out) -> Result<(), String> {
    let mut c = match career_of(data, &a["new"]) {
        Ok(c) => c,
        Err(e) => return out(json!({"error": e})),
    };
    out(
        json!({"saved": c.to_json(), "state": c.state(data), "matches": [c.match_total(), c.background_matches(data)]}),
    )?;
    for op in a["ops"].as_array().into_iter().flatten() {
        let mut res = Value::Null;
        if op["play"] == true {
            res = play_tournament(data, &c.play_args(data))?;
            c.record(data, &res, Some("a run"));
        } else if op["ipl"] == true {
            if let Some(x) = c.ipl_season(data)? {
                res = play_tournament(data, &x.args)?;
                c.ipl_played(data, x, &res, Some("another run"));
            }
        } else if op["advance"] == true {
            c.advance(data);
        } else if op["auction"] == "auto" {
            c.auto_auction(data)?;
        } else if let Some(moves) = op["auction"].as_array() {
            let mut x = c.auction(data)?;
            for m in moves {
                x.step(m).err();
            }
            res = x.summary();
            c.apply_auction(data, &x);
        } else {
            c = AnyCareer::from_json(&c.to_json())?;
        }
        let res = if op["cards"] == true { res } else { short(res) };
        out(json!({"result": res, "saved": c.to_json(), "state": c.state(data),
                   "matches": [c.match_total(), c.background_matches(data)]}))?;
    }
    Ok(())
}

/// One JSON line in, {"kind": "draft", "auction" or "career", ..}; its answer lines, then an empty one.
pub fn run(data: &Data, line: &str, w: &mut impl Write) -> Result<(), String> {
    let a: Value = serde_json::from_str(line).map_err(|e| e.to_string())?;
    let mut out = |v: Value| writeln!(w, "{v}").map_err(|e| e.to_string());
    match a["kind"].as_str() {
        Some("draft") => draft(data, &a, &mut out)?,
        Some("auction") => auction(data, &a, &mut out)?,
        Some("career") => career(data, &a, &mut out)?,
        k => return Err(format!("unknown kind {k:?}")),
    }
    writeln!(w).map_err(|e| e.to_string())
}
