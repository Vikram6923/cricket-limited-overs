//! Playing as one man of a side, not its captain (engine/one_player.py): whose ball the coming one is, what his captain
//! wants of him, and his key moments. The computer captains the side and plays every ball that is not his. Nothing here
//! draws random numbers. control.rs keeps what he was told (`Man`); decisions.rs asks him.

use crate::captain::Pid;
use crate::data::{Fmt, Player};
use crate::r#match::{Innings, Match};
use crate::py;
use crate::scorebook::Scorebook;
use serde_json::{Map, Value, json};

/// runs from a fifty or a hundred that make a key moment
const CLOSE: i64 = 6;

/// His first balls, in or with the ball: always a key moment (`START`).
fn start(f: Fmt) -> i64 {
    if f == Fmt::Odi { 12 } else { 6 }
}

/// The innings' last overs (`LAST`).
fn last(f: Fmt) -> i64 {
    if f == Fmt::Odi { 5 } else { 3 }
}

/// What the captain wants of him now: one sentence, and the approach (bars) it means.
pub(crate) struct Plan {
    pub id: &'static str,
    pub text: String,
    pub bars: (i64, i64),
}

pub(crate) fn plan(id: &'static str, text: impl Into<String>, bars: (i64, i64)) -> Plan {
    Plan {
        id,
        text: text.into(),
        bars,
    }
}

/// `bat_plan`: for the batter on strike.
fn bat_plan(m: &Match, inn: &Innings) -> Plan {
    let (total, done, w) = (inn.max_overs * 6, inn.legal, inn.wkts);
    let left = total - done;
    let part = done as f64 / total.max(1) as f64;
    let (build, drive) = ((2, 5), (6, 9));
    if let Some(t) = inn.target {
        let need = t - inn.runs;
        let rate = (6 * need) as f64 / left.max(1) as f64;
        let par = par(m, inn);
        if need <= 12 || rate <= 0.6 * par {
            return plan(
                "home",
                format!("{need} needed from {left} balls. Just be there at the end."),
                build,
            );
        }
        if rate > 1.25 * par {
            return plan(
                "chase",
                format!("{rate:.1} an over needed. We have to take risks."),
                drive,
            );
        }
        if w >= 3 && part < 0.4 {
            return plan(
                "rebuild",
                format!("{w} down already and {need} to get. Build a stand first."),
                build,
            );
        }
        return plan(
            "tick",
            format!("{need} needed from {left} balls. Keep up with the rate, no more."),
            (4, 6),
        );
    }
    if left as f64 <= total as f64 * 0.2 {
        return plan("finish", format!("{left} balls left. Go for your shots."), drive);
    }
    if w >= 3 && part < 0.4 || w >= 6 {
        let till = py::round_int(inn.max_overs as f64 * if part < 0.4 { 0.6 } else { 0.85 }).max(1);
        return plan(
            "rebuild",
            format!("{w} down. Bat through to over {till}, then go."),
            build,
        );
    }
    if part < 0.3 {
        return plan("start", "The field is up. Use it, but pick the ball.", (4, 7));
    }
    plan(
        "tick",
        "Keep it moving: ones and twos, and put the bad ball away.",
        (4, 6),
    )
}

/// Runs an over still to come in an ordinary innings from here.
fn par(m: &Match, inn: &Innings) -> f64 {
    let left = (inn.max_overs * 6 - inn.legal).max(1) as f64;
    6.0 * m.sit.par_runs(inn.legal + inn.offset(m), inn.wkts) * inn.par_k(m) / left
}

/// `bowl_plan`: for the man with the ball.
fn bowl_plan(m: &Match, inn: &Innings) -> Plan {
    let (total, done) = (inn.max_overs * 6, inn.legal);
    let left = total - done;
    let part = done as f64 / total.max(1) as f64;
    let (tight, attack) = ((2, 5), (6, 9));
    if let Some(t) = inn.target {
        let need = t - inn.runs;
        let rate = (6 * need) as f64 / left.max(1) as f64;
        let par = par(m, inn);
        if rate > 1.2 * par {
            return plan("tight", format!("They need {rate:.1} an over. Nothing easy."), tight);
        }
        if rate < 0.8 * par {
            return plan("wicket", format!("Only {need} to get. We need wickets."), attack);
        }
    }
    if left as f64 <= total as f64 * 0.2 {
        return plan(
            "tight",
            format!("{left} balls left. Keep them off the boundary."),
            tight,
        );
    }
    if inn.pship.runs >= 45 {
        return plan(
            "wicket",
            format!("They have put on {}. Break this stand.", inn.pship.runs),
            attack,
        );
    }
    if part < 0.3 {
        return plan("new", "New ball. Make them play, look for the edge.", (5, 7));
    }
    plan("tight", "Keep it tight and let the pressure build.", (3, 5))
}

/// Is the coming ball his: on strike (Some(true)) or bowling it (Some(false))? me: his id; team: his side.
pub(crate) fn whose(pool: &[Player], book: &Scorebook, team: usize, bowler: Pid, me: &str) -> Option<bool> {
    let batting = team == book.bat;
    let p = if batting { book.cards[book.striker].p } else { bowler };
    (pool[p].id == me).then_some(batting)
}

/// What he is told with a ball, and how he stands (`his_ball`): kept by the desk for a career's captain to judge.
pub(crate) fn told(book: &Scorebook, key: &str, batting: bool, bowler: Pid, log: usize, p: &Plan) -> Value {
    let c = &book.cards[book.striker];
    let f = book.figs.get(&bowler);
    let (balls, runs, wkts) = if batting {
        (c.balls, c.runs, book.wkts)
    } else {
        f.map_or((0, 0, 0), |f| (f.balls, f.runs, f.wkts))
    };
    json!({"match": key, "innings": book.number, "side": if batting { "bat" } else { "bowl" }, "id": p.id,
           "text": p.text, "bars": [p.bars.0, p.bars.1], "n": log, "balls": balls, "runs": runs, "wkts": wkts})
}

/// `his_ball`: what he is told before the coming ball, if it is his.
pub(crate) fn his_ball(m: &Match, inn: &Innings, team: usize, bowler: Pid, me: &str) -> Option<Value> {
    let batting = whose(&m.pool, inn, team, bowler, me)?;
    let p = if batting { bat_plan(m, inn) } else { bowl_plan(m, inn) };
    Some(told(inn, &m.key, batting, bowler, inn.ball_log.len(), &p))
}

/// Balls, wickets and a run of wickets of the man bowling, for his key moments.
pub(crate) fn spell_of(pool: &[Player], book: &Scorebook, me: &str) -> (Option<(i64, i64)>, bool) {
    let f = book.figs.values().find(|f| pool[f.p].id == me);
    let streak = book.streak.iter().any(|(p, s)| pool[*p].id == me && *s >= 2);
    (f.map(|f| (f.balls, f.wkts)), streak)
}

/// `key_moment`: his key moments; big: only the ones that decide something.
pub(crate) fn key_moment(m: &Match, inn: &Innings, team: usize, me: &str, big: bool) -> bool {
    if inn.super_over {
        return true;
    }
    let n = py::floordiv(start(m.fmt), if big { 2 } else { 1 }).max(1);
    let last = (last(m.fmt) - i64::from(big)).max(1);
    let mut ending = inn.legal >= 6 * (inn.max_overs - last);
    if ending && big && inn.target.is_some() {
        // a chase already won or lost decides nothing
        let w = m.wp_batting(inn);
        ending = 0.05 < w && w < 0.95;
    }
    if ending {
        return true;
    }
    if inn.bat == team {
        let c = &inn.cards[inn.striker];
        let near = if big { 4 } else { CLOSE };
        return c.balls < n
            || [50, 100, 150, 200].iter().any(|k| k - near <= c.runs && c.runs < *k)
            || (!big && inn.after_wicket());
    }
    let (f, streak) = spell_of(&m.pool, inn, me);
    f.is_none_or(|(balls, wkts)| balls < n || wkts == 4) || streak || (!big && inn.cards[inn.striker].balls < 6)
}

/// `extra`: what his question carries besides the ball. now: what he was told (`his_ball`).
pub(crate) fn extra(me: &str, now: &Value) -> Value {
    json!({"id": me, "first": now["balls"] == 0,
           "plan": {"id": now["id"], "text": now["text"], "bars": now["bars"]}})
}

/// `shown`: of the balls since his last question, those worth showing him: his own last few, and the end of the rest.
pub(crate) fn shown(balls: Vec<Value>, me: &str) -> Vec<Value> {
    let his: Vec<usize> = (0..balls.len()).filter(|i| balls[*i]["batter_id"] == me).collect();
    let his = &his[his.len().saturating_sub(3)..];
    let end = balls.len().saturating_sub(12);
    let keep = balls.into_iter().enumerate();
    keep.filter(|(i, _)| *i >= end || his.contains(i))
        .map(|x| x.1)
        .collect()
}

/// `with_him`: the XI answer that has him in it: for the man of his own role lowest in the order, or the last man who
/// is not the keeper. Null (the computer's XI) when he is in it already or is not in the squad at all.
pub(crate) fn with_him(q: &Value, me: &str) -> Value {
    let s = |v: &Value| v.as_str().unwrap_or("").to_string();
    let options = q["options"].as_array().map_or(&[][..], Vec::as_slice);
    let by = |id: &str| options.iter().rev().find(|p| p["id"] == id);
    let d = &q["default"];
    let ids = |k: &str| -> Vec<String> { d[k].as_array().into_iter().flatten().map(s).collect() };
    let xi = ids("xi");
    let Some(mine) = by(me).filter(|_| !xi.iter().any(|i| i == me)) else {
        return Value::Null;
    };
    let foreign = |i: &str| by(i).is_some_and(|p| p["overseas"] == true);
    let role = |i: &str| by(i).map_or(Value::Null, |p| p["role"].clone());
    let keeper = s(&d["keeper"]);
    let full = mine["overseas"] == true
        && q["max_overseas"]
            .as_i64()
            .is_some_and(|m| xi.iter().filter(|i| foreign(i)).count() as i64 >= m);
    let can: Vec<&String> = xi
        .iter()
        .filter(|i| (**i != keeper || mine["role"] == "WK") && (!full || foreign(i)))
        .collect();
    let same = can.iter().rev().find(|i| role(i) == mine["role"]);
    let Some(out) = same.or(can.last()).map(|i| (*i).clone()) else {
        return Value::Null;
    };
    let swap = |v: &[String], from: &str, to: &str| -> Vec<String> {
        v.iter()
            .map(|i| if i == from { to.to_string() } else { i.clone() })
            .collect()
    };
    let kept = if out == keeper { me.to_string() } else { keeper };
    json!({"xi": swap(&xi, &out, me), "keeper": kept, "subs": swap(&ids("subs"), me, &out)})
}

/// `his_match`: what one man did in a finished match: `{"bat": [...], "bowl": [...], "catches"}`; super overs are not
/// counted.
pub fn his_match(card: &Value, pid: &str) -> Value {
    let (mut bat, mut bowl, mut catches) = (Vec::new(), Vec::new(), 0);
    let rows = |v: &Value| v.as_array().cloned().unwrap_or_default();
    let take = |no: usize, from: &Value, keys: &[&str]| -> Value {
        let mut o = Map::new();
        o.insert("innings".into(), no.into());
        for k in keys {
            o.insert((*k).into(), from[*k].clone());
        }
        o.into()
    };
    for (i, inn) in rows(&card["innings"]).iter().enumerate() {
        for b in rows(&inn["batting"]) {
            let h = &b["how_out"];
            if h["fielder_id"] == pid && h["kind"] != "run_out" && h["kind"] != "stumped" {
                catches += 1;
            }
            if b["id"] == pid && b["batted"] == true {
                bat.push(take(
                    i + 1,
                    &b,
                    &["runs", "balls", "fours", "sixes", "out", "dismissal"],
                ));
            }
        }
        for w in rows(&inn["bowling"]) {
            if w["id"] == pid {
                bowl.push(take(i + 1, &w, &["overs", "balls", "runs", "wickets", "maidens"]));
            }
        }
    }
    json!({"bat": bat, "bowl": bowl, "catches": catches})
}
