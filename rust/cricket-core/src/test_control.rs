//! A person captains a side in a Test (engine/test_control.py): what they are asked and when, what they see, the bars
//! and the pace, and the report of their calls. control.rs has the desk where the answers come in. Nothing here draws
//! from the match's random streams.

use crate::ballmodel::HandBall;
use crate::captain::Pid;
use crate::conditions;
use crate::control::{Desk, Question};
use crate::data::{Data, Fmt};
use crate::decisions::{id_of, text_or};
use crate::r#match::truthy;
use crate::one_player;
use crate::py;
use crate::rain;
use crate::ready::Scene;
use crate::scorebook::{BatInns, seen_items};
use crate::situation::{Mult, MultKey, NORMAL_BARS, Shot, py_int};
use crate::stand_in::estimate_info;
use crate::test_balls::{BallPace, put};
use crate::test_captain::{self, Group, NEW_BALL_OVERS};
use crate::test_match::{CHANGE_OVERS, LOG_PHASE, TestInnings, TestMatch};
use crate::test_one_player::ManPace;
use crate::test_series::innings_scores;
use crate::test_situation::tail_role;
use indexmap::IndexMap;
use serde_json::{Map, Value, json};

/// "the last hour": every over of it is a key moment
const KEY_LAST_OVERS: i64 = 15;
/// a chase this close to its target: every over is a key moment
const KEY_CLOSE_RUNS: i64 = 30;
/// overs before the computer's "declare now" is put to the person again
const DECLARE_REASK: i64 = 5;
/// the start of a session is a declaration point once real captains would declare here at least this often an over
const DECLARE_POINT: f64 = 0.005;
/// overs before "take the new ball?" is asked again after "not yet"
const NEW_BALL_REASK: i64 = 10;
/// balls replayed on the field before a question
const SINCE_MAX: usize = 12;
/// a person's bowlers: a spell no longer than all but this share of real spells of that kind of bowler
const SPELL_TAIL: f64 = 0.02;
const UNTIL: [&str; 6] = ["over", "key", "wicket", "session", "day", "innings"];

/// How far to play before the next pause (`pace`), from when the bars were last asked.
#[derive(Clone, Debug)]
pub(crate) struct Pace {
    until: String,
    inn: i64,
    day: i64,
    session: i64,
    wkts: i64,
}

/// What a Test keeps for the sides people captain (`Desk`); `sides` says which they are.
pub(crate) struct TestCaptaincy {
    pub sides: [bool; 2],
    /// the one man a person plays as (None: the side's captain), and how far he plays on
    pub man: [Option<String>; 2],
    pub man_pace: [Option<ManPace>; 2],
    /// the person's calls, for the report
    log: [Vec<Value>; 2],
    /// player id -> bars
    bars: [IndexMap<String, i64>; 2],
    /// bat with the tail as real sides do
    farm: [bool; 2],
    pub pace: [Option<Pace>; 2],
    /// (innings, balls already shown)
    seen: [Option<(i64, usize)>; 2],
    /// innings number -> no "declare?" / "new ball?" before this over
    declare_after: IndexMap<i64, i64>,
    new_ball_after: IndexMap<i64, i64>,
    // ball by ball (test_balls.rs)
    /// the innings the side is playing ball by ball
    pub by_ball: [Option<i64>; 2],
    /// how far to play before the next ball asked
    pub ball_pace: [Option<BallPace>; 2],
    /// the shot played at the coming ball, the ball bowled by hand
    pub shots: [Option<Shot>; 2],
    pub balls: [Option<(Value, HandBall)>; 2],
    /// its first ball was asked with the bowler
    pub asked_first: [bool; 2],
    pub looks: IndexMap<Pid, Value>,
    /// the longest spell a person may ask of each kind of bowler: pace, spin, part
    caps: [i64; 3],
}

impl TestCaptaincy {
    pub fn new(data: &Data, desk: &Desk, teams: [&str; 2]) -> TestCaptaincy {
        TestCaptaincy {
            sides: teams.map(|t| desk.controls(t)),
            man: teams.map(|t| desk.man(t)),
            man_pace: Default::default(),
            log: Default::default(),
            bars: Default::default(),
            farm: [true, true],
            pace: Default::default(),
            seen: Default::default(),
            declare_after: IndexMap::new(),
            new_ball_after: IndexMap::new(),
            by_ball: Default::default(),
            ball_pace: Default::default(),
            shots: Default::default(),
            balls: Default::default(),
            asked_first: Default::default(),
            looks: IndexMap::new(),
            caps: spell_caps(data),
        }
    }

    pub fn any(&self) -> bool {
        self.sides[0] || self.sides[1]
    }
}

/// `spell_caps`.
fn spell_caps(data: &Data) -> [i64; 3] {
    let t = &data.test_captain().spell;
    [Group::Pace, Group::Spin, Group::Part].map(|g| {
        let normal = &t.groups.of(g).go_on.normal;
        let (mut s, mut k) = (1.0, 0);
        while s >= SPELL_TAIL && k < 60 {
            k += 1;
            s *= normal[py::bisect_right(&t.len_edges, k as f64, 0, t.len_edges.len())];
        }
        k
    })
}

/// `[win, draw]` for the person's side from the batting side's (win, draw).
fn mine(p: (f64, f64), batting: bool) -> [f64; 2] {
    let (pw, pd) = p;
    let w = if batting { pw } else { py::max2(1.0 - pw - pd, 0.0) };
    [py::round(w, 3), py::round(pd, 3)]
}

/// The person's chances one way and the other: (as the decision, the alternative).
type Advice = Option<([f64; 2], [f64; 2])>;

fn figures_overs(balls: i64) -> String {
    format!("{}.{}", py::floordiv(balls, 6), py::modulo(balls, 6))
}

impl TestInnings<'_> {
    /// `flush`: log the delivery for the field replay, when it has been booked or when the next batter is about to be
    /// asked for.
    pub(crate) fn flush(&mut self, m: &TestMatch) {
        let Some(u) = self.unlogged.take() else { return };
        let scene = Scene {
            striker: u.striker,
            non_striker: u.non_striker,
            legal_before: u.legal_before,
            ..self.scene(m, u.bowler)
        };
        let rec = scene.booked(&u, &self.last_sym, m.bars_of(self.bat, self.cards[u.striker].p));
        self.ball_log.push(rec);
    }

    /// The coming ball.
    pub(crate) fn scene<'a>(&'a self, m: &'a TestMatch, bowler: Pid) -> Scene<'a> {
        Scene {
            pool: &m.pool,
            teams: &m.teams,
            book: self,
            striker: self.striker,
            non_striker: self.non_striker,
            bowler,
            ph: LOG_PHASE,
            free_hit: false,
            legal_before: self.legal,
            n: self.ball_log.len(),
            plan: m.bars_of(self.bowl, bowler),
        }
    }

    /// Runs and overs so far in one line's words: `when`.
    pub(crate) fn when(&self, m: &TestMatch) -> String {
        format!(
            "day {}, {} {} ({} ov)",
            m.clock.day,
            m.teams[self.bat].name,
            self.score_str(),
            self.over_str()
        )
    }
}

impl<'d> TestMatch<'d> {
    // -------------------------------------------------------------------------------------- asking

    pub(crate) fn manual(&self, team: usize, kind: &str, inn: Option<i64>) -> bool {
        self.cap.sides[team] && self.desk.manual(&self.teams[team].name, kind, &self.key, inn)
    }

    /// `ask`: the person's answer (null: the computer's call, also when the decision is not theirs).
    pub(crate) async fn ask(
        &mut self,
        team: usize,
        kind: &str,
        payload: Value,
        inn: Option<&mut TestInnings<'d>>,
        skip_inn: bool,
    ) -> Value {
        let number = inn.as_ref().filter(|_| skip_inn).map(|i| i.number);
        if !self.manual(team, kind, number) {
            return Value::Null;
        }
        let state = match inn.as_deref() {
            Some(i) => self.live(i),
            None => self.pre_state(team),
        };
        let mut q = self.question(team, kind, number, state, payload);
        if let Some(i) = inn.as_deref() {
            q.q["since"] = self.since(team, i).into();
        }
        let ans = self.desk.ask(vec![q]).await.pop().unwrap_or(Value::Null);
        self.shown(inn, &ans);
        ans
    }

    /// What the person was shown of the balls before, sent with an answer (`take_seen`).
    pub(crate) fn shown(&mut self, inn: Option<&mut TestInnings<'d>>, ans: &Value) {
        let items = seen_items(ans.get("seen"));
        if !items.is_empty() {
            for i in self.innings.iter_mut().chain(inn) {
                i.take_seen(&self.pool, &items);
            }
        }
    }

    fn question(&self, team: usize, kind: &str, number: Option<i64>, state: Value, payload: Value) -> Question {
        let name = self.teams[team].name.clone();
        let mut q = json!({"kind": kind, "team": name, "match_key": self.key, "innings": number, "state": state});
        if let (Value::Object(q), Value::Object(p)) = (&mut q, payload) {
            q.extend(p);
        }
        Question { team: name, q }
    }

    /// `note`: one of the person's calls for the report.
    pub(crate) fn note(&mut self, team: usize, kind: &str, when: &str, you: &str, computer: &str, delta: Option<f64>) {
        self.cap.log[team].push(json!({"kind": kind, "when": when, "you": you, "computer": computer,
                                       "changed": you != computer, "delta": delta.map(|d| py::round(d, 2))}));
    }

    /// `card["captaincy"]`; None: no person captains a side (one man's calls are not valued).
    pub(crate) fn captaincy_log(&mut self) -> Option<Value> {
        let log: Map<String, Value> = [0, 1]
            .into_iter()
            .filter(|t| self.cap.sides[*t] && self.cap.man[*t].is_none())
            .map(|t| (self.teams[t].name.clone(), std::mem::take(&mut self.cap.log[t]).into()))
            .collect();
        (!log.is_empty()).then(|| log.into())
    }

    // -------------------------------------------------------------------------------------- what the person sees

    fn pre_state(&self, team: usize) -> Value {
        json!({"match": format!("{} v {}", self.teams[0].name, self.teams[1].name), "venue": self.venue,
               "pitch": self.conditions["report"], "format": "test", "overs": null, "days": self.clock.days,
               "timeless": self.timeless, "day_night": self.day_night, "day_overs": self.clock.day_overs, "rain": [],
               "host": self.host, "opponent": self.teams[1 - team].name,
               "ground": conditions::live_ground(self.data, &self.conditions)})
    }

    /// `interval`: the stoppage immediately before this ball, also across an innings change; None: none. The clock can
    /// cross several session boundaries in one stoppage: the cause goes before the lunch, tea or stumps it led to. Only
    /// what has happened is read, so this cannot give away tomorrow's weather.
    fn interval(&self, inn: &TestInnings) -> Option<Value> {
        let rank = |e: &Value| match e["kind"].as_str().unwrap_or("") {
            "weather" => 5,
            "retired_hurt" => 4,
            "injury" | "replacement" => 3,
            "break" => 2,
            "new_ball" => 1,
            _ => 0,
        };
        let mut best: Option<(&Value, usize)> = None; // the event, and the batting side then
        let before = (inn.legal == 0 && inn.number > 1).then(|| &self.innings[inn.number as usize - 2]);
        for source in [Some(inn), before].into_iter().flatten() {
            let at = source.ball_str();
            for e in source.events.iter().rev().take_while(|e| e["over"] == at.as_str()) {
                if rank(e) > best.map_or(0, |b| rank(b.0)) {
                    best = Some((e, source.bat));
                }
            }
        }
        let (e, team) = best?;
        let day = e["day"].as_i64().unwrap_or(0);
        let text = |v: &Value| v.as_str().unwrap_or("").to_string();
        let (mut kind, mut detail) = (text(&e["kind"]), text(&e["text"]));
        if kind == "weather" {
            let why = self.weather[&day].why;
            let rain = why.contains("rain");
            if rain && day == self.clock.day {
                return None; // already shown by the live rain sequence
            }
            kind = if rain { "washout" } else { "light" }.into();
            let n = e["overs"].as_i64().unwrap_or(0);
            let (first, rest) = why.split_at(1);
            let s = if n == 1 { "" } else { "s" };
            detail = format!("{}{rest} · {n} over{s} lost", first.to_uppercase());
        } else if kind == "break" {
            kind = text(&e["interval"]);
            detail = format!("{} {}", self.teams[team].name, text(&e["score"]));
        }
        Some(json!({"kind": kind, "day": day, "detail": detail}))
    }

    /// `Desk.chances`: [the batting side wins, a draw, the bowling side wins], or null without the table.
    pub(crate) fn three_chances(&self, inn: &TestInnings, left: i64) -> Value {
        let Some(w) = self.wdl else { return Value::Null };
        let (pw, pd) = w.probs(inn.number, inn.wkts, inn.x(), left as f64);
        json!([
            py::round(pw, 3),
            py::round(pd, 3),
            py::round(py::max2(1.0 - pw - pd, 0.0), 3)
        ])
    }

    pub(crate) fn live(&self, inn: &TestInnings) -> Value {
        let c = &self.clock;
        let on = c.day <= c.days;
        let left = c.left();
        let age = inn.overs.len() as i64 - inn.ball_start;
        let need = inn.target.map(|t| t - inn.runs);
        let batters: Vec<Value> = inn
            .cards
            .iter()
            .enumerate()
            .map(|(k, x)| {
                json!({"name": self.pool[x.p].name, "runs": x.runs, "balls": x.balls, "fours": x.fours,
                       "sixes": x.sixes, "out": x.out, "how": x.how.as_ref().map(|h| &h.text), "batted": x.batted,
                       "on_strike": k == inn.striker && !x.out,
                       "at_crease": (k == inn.striker || k == inn.non_striker) && !x.out})
            })
            .collect();
        let bowlers: Vec<Value> = inn
            .figs
            .values()
            .map(|f| inn.bowler_line(&self.pool, f, None))
            .collect();
        let tail = |v: &'_ [Value], n: usize| v[v.len().saturating_sub(n)..].to_vec();
        let recent: Vec<Value> = tail(&inn.overs, 4)
            .iter()
            .map(|o| json!({"over": o["over"], "bowler": o["bowler"], "balls": o["balls"], "runs": o["runs"]}))
            .collect();
        let text = |v: &Value| v.as_str().unwrap_or("").to_string();
        let events: Vec<String> = tail(&inn.events, 6)
            .iter()
            .map(|e| format!("{} {}", text(&e["over"]), text(&e["text"])))
            .collect();
        let previous: Vec<String> = self
            .innings
            .iter()
            .map(|i| {
                let score = if i.wkts >= 10 {
                    i.runs.to_string()
                } else {
                    i.score_str()
                };
                let d = if i.declared { "d" } else { "" };
                format!("{} {score}{d} ({} ov)", self.teams[i.bat].name, i.over_str())
            })
            .collect();
        let days: Vec<String> = self
            .day_log
            .iter()
            .map(|d| format!("Day {}: {}", d["day"], text(&d["close"])))
            .collect();
        let more = json!({
            "innings": inn.number, "label": inn.label, "batting": self.teams[inn.bat].name,
            "bowling": self.teams[inn.bowl].name, 
            "pitch_balls": inn.legal + self.innings.iter().map(|i| i.legal).sum::<i64>(),
            "shower_at": self.shower_at.filter(|s| s.0 == c.day).map(|s| s.1), "runs": inn.runs, "wkts": inn.wkts, "overs_done": inn.over_str(),
            "max_overs": null, "target": inn.target, "need": need, "balls_left": null, "win_prob": null,
            "crr": (inn.legal != 0).then(|| py::round((6 * inn.runs) as f64 / inn.legal as f64, 2)),
            "rrr": need.filter(|_| left > 0).map(|n| py::round(n as f64 / left as f64, 2)),
            "day": c.day.min(c.days), "session": if on { c.session() } else { 3 },
            "left_today": if on { c.left_today() } else { 0 }, "left": left,
            "lead": inn.lead(), "margin": inn.margin_text(), "wdl": self.three_chances(inn, left),
            "ball_age": age, "new_ball_in": (NEW_BALL_OVERS - age).max(0), "mode": inn.mode,
            "previous": previous, "batters": batters, "bowlers": bowlers,
            "partnership": inn.partnership(&self.pool), "over_runs": inn.over_runs(),
            "over_balls": crate::scorebook::over_balls(&inn.ball_log), "recent": recent, "events": events, "day_log": days});
        let mut st = self.pre_state(inn.bat);
        if let Some(i) = self.interval(inn) {
            st["interval"] = i;
        }
        if let Some(w) = self.weather.get(&c.day).filter(|w| !w.done) {
            let build = rain::cloud_build((w.start - c.used) * 6 - py::modulo(inn.legal, 6));
            if build != 0.0 {
                let k = if w.why.contains("rain") {
                    "cloud_build"
                } else {
                    "fading_light"
                };
                st[k] = build.into();
            }
        }
        if let (Value::Object(st), Value::Object(more)) = (&mut st, more) {
            st.extend(more);
        }
        st
    }

    /// `rates`: (runs, wickets) a ball expected of this bowler now, against an average batter.
    fn rates(&self, p: Pid, inn: &TestInnings) -> (f64, f64) {
        let base = self.base_of(p, inn.bat);
        let x = &self.pool[p];
        let mult = if self.use_situation {
            self.sit.multipliers(
                self.sit.cell(inn.number.min(3), inn.wkts, inn.lead()),
                30,
                &text_or(&x.bowl_type, "unknown"),
                self.overs_bowled,
                inn.overs.len() as i64 - inn.ball_start,
            )
        } else {
            Mult::default()
        };
        let b = &x.bowl[0];
        (
            base.runs * b.runs * mult.get(MultKey::Runs) + base.wide * x.wide + base.noball * x.noball,
            base.wkt * b.wkt * mult.get(MultKey::Wkt),
        )
    }

    /// `pinfo`: a player as a captain sees him; with an innings, what a bowler of the fielding side is expected to do.
    fn pinfo(&self, p: Pid, inn: Option<&TestInnings>) -> Map<String, Value> {
        let x = &self.pool[p];
        let get = |r: &Option<Value>, k: &str| r.as_ref().and_then(|v| v.get(k)).cloned().unwrap_or(Value::Null);
        let bowl = |k: &str| {
            if x.rated_bowl {
                get(&x.refs.bowl, k)
            } else {
                Value::Null
            }
        };
        let role = if x.keeper {
            "WK"
        } else if x.bowl_role.starts_with("spec") {
            if x.bat_role == "top" || x.bat_role == "middle" {
                "All-rounder"
            } else if x.bowl_type.as_deref() == Some("spin") {
                "Spin"
            } else {
                "Pace"
            }
        } else {
            "Batter"
        };
        let d = json!({"id": x.id, "name": x.name, "role": role, "hand": x.bat_hand, "overseas": x.overseas,
            "kind": self.kind_of(p), "slot": x.usual_slot, "bat_avg": get(&x.refs.bat, "avg"),
            "bat_sr": get(&x.refs.bat, "sr"), "bowl_econ": bowl("econ"), "bowl_avg": bowl("avg"),
            "bowl_sr": bowl("sr"), "overs_per_match": py::round(x.bowl_overs_per_match, 1)});
        let Value::Object(mut d) = d else {
            unreachable!("an object")
        };
        for (k, v) in estimate_info(self.data, Fmt::Test, x) {
            d.insert(k.into(), v);
        }
        if let Some(inn) = inn.filter(|i| self.teams[i.bowl].players.contains(&p)) {
            let (r, w) = self.rates(p, inn);
            d.insert("phase_econ".into(), py::round(6.0 * r, 2).into());
            d.insert("exp_avg".into(), json!((w > 0.0).then(|| py::round(r / w, 1))));
        }
        d
    }

    /// "left arm orthodox", or just "spin".
    fn kind_of(&self, p: Pid) -> String {
        let x = &self.pool[p];
        text_or(&x.bowl_kind, &text_or(&x.bowl_type, "")).replace('_', " ")
    }

    /// `since`: the balls the person has not been shown (at most SINCE_MAX): this innings', led by the end of the one
    /// before when it finished after the last question. One man's: those of all of them worth showing him.
    fn since(&mut self, team: usize, inn: &TestInnings) -> Vec<Value> {
        let log = &inn.ball_log;
        let rest = |log: &[Value], k: usize| log[k.min(log.len())..].to_vec();
        let mut out = match self.cap.seen[team] {
            Some((n, k)) if n == inn.number => rest(log, k),
            seen => {
                let prev = seen.and_then(|(n, k)| Some((self.innings.iter().find(|i| i.number == n)?, k)));
                let mut out = prev.map_or_else(Vec::new, |(p, k)| rest(&p.ball_log, k));
                out.extend(log.iter().cloned());
                out
            }
        };
        self.cap.seen[team] = Some((inn.number, log.len()));
        match &self.cap.man[team] {
            None => out.split_off(out.len().saturating_sub(SINCE_MAX)),
            Some(me) => one_player::shown(out.split_off(out.len().saturating_sub(400)), me),
        }
    }

    // -------------------------------------------------------------------------------------- bars and pace

    fn bars_of(&self, team: usize, p: Pid) -> i64 {
        self.cap.bars[team]
            .get(&self.pool[p].id)
            .copied()
            .unwrap_or(NORMAL_BARS)
    }

    /// `bars_for`: (bars of the striker, plan bars of the bowler) for the coming ball.
    pub(crate) fn bars_for(&self, inn: &TestInnings, bowler: Pid) -> (i64, i64) {
        let of = |team: usize, p: Pid| {
            if self.manual(team, "ball", Some(inn.number)) {
                self.bars_of(team, p)
            } else {
                NORMAL_BARS
            }
        };
        (of(inn.bat, inn.cards[inn.striker].p), of(inn.bowl, bowler))
    }

    /// `farms`: does the batting side bat with the tail as real sides do?
    pub(crate) fn farms(&self, inn: &TestInnings) -> bool {
        self.cap.farm[inn.bat] || !self.manual(inn.bat, "ball", Some(inn.number))
    }

    /// `tail_stand`: for the bars question: the stand with the tail now at the crease, or null.
    fn tail_stand(&self, inn: &TestInnings) -> Value {
        let Some(t) = self.sit.tail.filter(|_| self.use_tail && inn.wkts >= self.tail_wkts) else {
            return Value::Null;
        };
        let (a, b) = (&inn.cards[inn.striker], &inn.cards[inn.non_striker]);
        let role = |x: &BatInns, y: &BatInns| tail_role(Some(t), x.pos, y.pos, inn.wkts);
        if role(a, b).is_none() && role(b, a).is_none() {
            return Value::Null;
        }
        let senior = [a, b].into_iter().find(|x| x.pos < t.tail_from);
        let share = t.real_strike_share.get(inn.wkts.to_string().as_str());
        json!({"on": self.cap.farm[inn.bat], "senior": senior.map(|s| &self.pool[s.p].name),
               "real_share": senior.and(share)})
    }

    pub(crate) fn key_moment(&self, inn: &TestInnings) -> bool {
        let c = &self.clock;
        let n = inn.overs.len() as i64;
        let Some(last) = inn.overs.last().filter(|_| c.left() > KEY_LAST_OVERS) else {
            return true;
        };
        if last["wkts"] != 0 || last["day"] != c.day || last["session"] != c.session() {
            return true;
        }
        if n - inn.ball_start >= NEW_BALL_OVERS || n == inn.ball_start {
            return true;
        }
        inn.target.is_some_and(|t| t - inn.runs <= KEY_CLOSE_RUNS)
    }

    /// `pause`: is the coming over one the person stops at?
    fn pause(&self, team: usize, inn: &TestInnings) -> bool {
        let Some(pc) = self.cap.pace[team]
            .as_ref()
            .filter(|p| p.inn == inn.number && p.until != "over")
        else {
            return true;
        };
        let c = &self.clock;
        match pc.until.as_str() {
            "innings" => false,
            "wicket" => inn.wkts != pc.wkts,
            "session" => (c.day, c.session()) != (pc.day, pc.session),
            "day" => c.day != pc.day,
            _ => self.key_moment(inn),
        }
    }

    /// `fast`: playing on to the end of the session, the day or the innings: the computer makes the small calls.
    fn fast(&self, team: usize, inn: &TestInnings) -> bool {
        let on = self.cap.pace[team]
            .as_ref()
            .is_some_and(|p| p.inn == inn.number && ["session", "day", "innings"].contains(&p.until.as_str()));
        on && self.manual(team, "ball", Some(inn.number)) && !self.pause(team, inn)
    }

    /// `set_bars`
    pub(crate) fn set_bars(&mut self, team: usize, ans: &Value) {
        for side in ["bat", "bowl"] {
            for (pid, v) in ans.get(side).and_then(Value::as_object).into_iter().flatten() {
                if let Some(v) = py_int(Some(v)) {
                    self.cap.bars[team].insert(pid.clone(), v.clamp(1, 9));
                }
            }
        }
        if let Some(farm) = ans.get("farm").and_then(Value::as_bool) {
            self.cap.farm[team] = farm;
        }
    }

    /// Python's `play_on`: the bars question's answer: play on over by over, or go down to the balls.
    fn pace_from(&mut self, team: usize, inn: &TestInnings, ans: &Value) {
        match id_of(ans, "until") {
            Some("balls") => self.set_ball_pace(team, inn, Some("balls")),
            until => self.set_pace(team, inn, until),
        }
    }

    /// `set_pace`
    pub(crate) fn set_pace(&mut self, team: usize, inn: &TestInnings, until: Option<&str>) {
        let until = until.filter(|u| UNTIL.contains(u)).unwrap_or("over");
        self.cap.pace[team] = Some(Pace {
            until: until.into(),
            inn: inn.number,
            day: self.clock.day,
            session: self.clock.session(),
            wkts: inn.wkts,
        });
    }

    fn batter_info(&self, inn: &TestInnings, k: usize) -> Value {
        let c = &inn.cards[k];
        let p = &self.pool[c.p];
        json!({"id": p.id, "name": p.name, "runs": c.runs, "balls": c.balls, "fours": c.fours, "sixes": c.sixes,
               "hand": text_or(&p.bat_hand, "right"), "settled": py::round(self.sit.settled(c.balls), 2),
               "bars": self.cap.sides[inn.bat].then(|| self.bars_of(inn.bat, c.p)),
               "sr": py::round(100.0 * self.base.runs * p.bat[0].runs, 1)})
    }

    pub(crate) fn bars_question(&self, team: usize, inn: &mut TestInnings, bowler: Option<Pid>) -> Value {
        let batting = team == inn.bat;
        let advice = (batting && inn.number < 4)
            .then(|| self.declare_advice(inn, self.clock.left()))
            .flatten();
        let mut q = json!({"side": if batting { "bat" } else { "bowl" }, "phase": "middle",
            "over": inn.overs.len() + 1, "ball": 1, "this_over": [], "free_hit": false, "projected": null,
            "default": null, "unit": "over", "key": self.key_moment(inn),
            "striker": self.batter_info(inn, inn.striker), "non_striker": self.batter_info(inn, inn.non_striker),
            "tail": if batting { self.tail_stand(inn) } else { Value::Null },
            "can_declare": batting && inn.number < 4 && self.declare_on,
            "advice": advice_value(&advice),
            "can_change": !batting && self.manual(team, "bowler", Some(inn.number)),
            "can_play": self.can_play_balls(team, inn)});
        q["bowler"] = match bowler {
            Some(b) => {
                let f = inn.fig(b).clone(); // (his figures begin here, as in Python)
                let (r, _) = self.rates(b, inn);
                let p = &self.pool[b];
                json!({"id": p.id, "name": p.name, "kind": self.kind_of(b),
                       "figures": format!("{}-{}-{}-{}", figures_overs(f.balls), f.maidens, f.runs, f.wkts),
                       "bars": (!batting).then(|| self.bars_of(team, b)), "econ": py::round(6.0 * r, 2)})
            }
            None => {
                // the batting side is asked before the bowler is named
                let last = inn.overs.len().checked_sub(2).map(|i| inn.overs[i]["bowler"].clone());
                json!({"id": "", "name": last.unwrap_or_else(|| "".into()), "kind": "", "figures": "", "bars": null,
                       "econ": null})
            }
        };
        q
    }

    // -------------------------------------------------------------------------------------- before the match

    /// `toss`.
    pub(crate) async fn ask_toss(&mut self, winner: usize, default: String) -> String {
        let q = json!({"options": ["bat", "bowl"], "default": default,
                       "text": format!("{} won the toss.", self.teams[winner].name)});
        let ans = self.ask(winner, "toss", q, None, true).await;
        let theirs = ans.as_str().filter(|a| ["bat", "bowl"].contains(a)).map(String::from);
        let chosen = theirs.unwrap_or_else(|| default.clone());
        if self.manual(winner, "toss", None) {
            self.note(winner, "toss", "toss", &chosen, &default, None);
        }
        chosen
    }

    /// `xis`: each person's XI, batting order and keeper, asked at the same moment.
    pub(crate) async fn ask_xis(&mut self, first: usize, second: usize, toss: &str) {
        let mut asked = Vec::new();
        let mut open = Vec::new();
        for team in [first, second] {
            if !self.manual(team, "xi", None) {
                continue;
            }
            let t = &self.teams[team];
            let ids = |ps: &[Pid]| -> Vec<String> { ps.iter().map(|p| self.pool[*p].id.clone()).collect() };
            let options: Vec<Value> = self
                .squad(team)
                .into_iter()
                .map(|p| self.pinfo(p, None).into())
                .collect();
            let q = json!({"options": options,
                "default": {"xi": ids(&t.order), "keeper": t.keeper.map(|k| &self.pool[k].id), "subs": []},
                "max_overseas": t.max_overseas, "n_subs": 0, "batting_first": team == first, "toss": toss});
            open.push(self.question(team, "xi", None, self.pre_state(team), q));
            asked.push(team);
        }
        if open.is_empty() {
            return;
        }
        let answers = self.desk.ask(open).await;
        for (t, a) in asked.into_iter().zip(answers) {
            self.apply_xi(t, &a);
        }
    }

    fn squad(&self, team: usize) -> Vec<Pid> {
        let t = &self.teams[team];
        if t.squad.is_empty() {
            t.players.iter().chain(&t.bench).copied().collect()
        } else {
            t.squad.clone()
        }
    }

    /// `_xi`: a person's XI answer (null or invalid: the computer's).
    fn apply_xi(&mut self, team: usize, ans: &Value) {
        const THEIRS: &str = "the computer's XI";
        let squad = self.squad(team);
        let by = |id: Option<&str>| {
            let id = id?;
            squad.iter().rev().copied().find(|p| self.pool[*p].id == id)
        };
        let xi: Vec<Pid> = ans
            .get("xi")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|i| by(i.as_str()))
            .collect();
        let keeper = by(id_of(ans, "keeper")).filter(|k| xi.contains(k));
        let t = &self.teams[team];
        let overseas = xi.iter().filter(|p| self.pool[**p].overseas).count() as i64;
        let mut uniq = xi.clone();
        uniq.sort_unstable();
        uniq.dedup();
        let bad = xi.len() != t.players.len()
            || uniq.len() != xi.len()
            || keeper.is_none()
            || t.max_overseas.is_some_and(|m| overseas > m);
        if bad {
            self.note(team, "xi", "after the toss", THEIRS, THEIRS, None);
            return;
        }
        let same = xi == t.order && keeper == t.keeper;
        let you = if same { THEIRS } else { "your XI" };
        self.note(team, "xi", "after the toss", you, THEIRS, None);
        let pool = &self.pool;
        let t = &mut self.teams[team];
        t.bench = squad.into_iter().filter(|p| !xi.contains(p)).collect();
        t.players = xi.clone();
        t.keeper = keeper;
        if !xi.contains(&t.captain) {
            t.captain =
                py::max_by_key(xi.iter().copied(), |p| pool[*p].bat_balls + pool[*p].bowl_balls).expect("players");
        }
        t.order = xi;
    }

    // -------------------------------------------------------------------------------------- follow-on and declarations

    /// `_delta`: runs gained by the person's call over the computer's (chances x the table's runs per win).
    pub(crate) fn delta(&self, advice: &Advice, you: bool, computer: bool) -> Option<f64> {
        let (yes, no) = advice.as_ref()?;
        let value = |b: bool| {
            let wd = if b { yes } else { no };
            wd[0] + wd[1] / 2.0
        };
        Some((value(you) - value(computer)) * self.wdl?.runs_per_win)
    }

    /// `follow_on`, about the second innings (the last played).
    pub(crate) async fn ask_follow_on(&mut self, team: usize, lead: i64, default: bool, p: f64) -> bool {
        if !self.manual(team, "follow_on", None) {
            return default;
        }
        let left = (self.clock.left() - CHANGE_OVERS).max(0) as f64;
        let adv: Advice = self.wdl.map(|w| {
            (
                mine(w.probs(3, 0, -lead, left), false),
                mine(w.probs(3, 0, lead, left), true),
            )
        });
        let advice = adv.map_or(Value::Null, |(e, b)| json!({"enforce": e, "bat": b}));
        let mut i2 = self.innings.pop().expect("the second innings");
        let q = json!({"default": default, "lead": lead, "real": py::round(p, 2), "advice": advice,
                       "opponent_score": format!("{} {}", self.teams[i2.bat].name, i2.runs)});
        let ans = self.ask(team, "follow_on", q, Some(&mut i2), false).await;
        self.innings.push(i2);
        let you = if ans.is_null() { default } else { truthy(&ans) };
        let say = |e: bool| if e { "enforce" } else { "bat again" };
        let delta = self.delta(&adv, you, default);
        self.note(
            team,
            "follow_on",
            &format!("lead {lead}"),
            say(you),
            say(default),
            delta,
        );
        you
    }

    /// `declare_advice`: the person's chances after declaring now and as things stand (left: overs left in the match).
    pub(crate) fn declare_advice(&self, inn: &TestInnings, left: i64) -> Advice {
        let w = self.wdl?;
        let lead = inn.lead();
        let after = (left - CHANGE_OVERS).max(0) as f64;
        // the next innings: the other side's lead / runs to get
        let x = if inn.number == 3 { -lead - 1 } else { -lead };
        Some((
            mine(w.probs(inn.number + 1, 0, x, after), false),
            mine(w.probs(inn.number, inn.wkts, inn.x(), left as f64), true),
        ))
    }

    /// `declare`: the declaration call for a side a person captains. computer: the computer's captain would declare now.
    pub(crate) async fn ask_declare(
        &mut self,
        inn: &mut TestInnings<'d>,
        computer: bool,
        left: i64,
        session_start: bool,
    ) -> bool {
        let team = inn.bat;
        if !self.manual(team, "declare", Some(inn.number)) {
            return computer;
        }
        let n = inn.overs.len() as i64;
        let wait = self.cap.declare_after.get(&inn.number).copied().unwrap_or(0);
        if !session_start && (!computer || n < wait) {
            return false;
        }
        let adv = self.declare_advice(inn, left);
        let moment = if session_start {
            "start of the session"
        } else {
            "end of the over"
        };
        let q = json!({"default": computer, "lead": inn.lead(), "advice": advice_value(&adv), "moment": moment});
        let ans = self.ask(team, "declare", q, Some(inn), true).await;
        let you = if ans.is_null() { computer } else { truthy(&ans) };
        if computer && !ans.is_null() && !you {
            // the person said no: not asked again for a while
            self.cap.declare_after.insert(inn.number, n + DECLARE_REASK);
        }
        let say = |d: bool| if d { "declare" } else { "bat on" };
        let delta = self.delta(&adv, you, computer);
        let when = inn.when(self);
        self.note(team, "declare", &when, say(you), say(computer), delta);
        you
    }

    // -------------------------------------------------------------------------------------- before an over

    /// `over_start`: the batting side's pauses before an over: the declaration at the start of a session, then the bars.
    /// True: the person declares now.
    pub(crate) async fn over_start(&mut self, inn: &mut TestInnings<'d>) -> bool {
        let team = inn.bat;
        if !self.cap.sides[team] {
            return false;
        }
        let left = self.clock.left();
        let can = inn.number < 4 && self.declare_on;
        let new_session = inn
            .overs
            .last()
            .is_some_and(|o| o["day"] != self.clock.day || o["session"] != self.clock.session());
        if can && new_session {
            let (lead, nineties) = (inn.lead(), inn.nineties());
            let p = test_captain::declare_prob(self.data, inn.number, inn.runs, lead, inn.wkts, left, nineties);
            if p >= DECLARE_POINT && self.ask_declare(inn, false, left, true).await {
                return true;
            }
        }
        if self.cap.man[team].is_some()
            || !self.manual(team, "ball", Some(inn.number))
            || !self.pause(team, inn)
            || self.ball_mode(team, inn)
        {
            return false; // (ball by ball, or one man: the ball itself asks)
        }
        let q = self.bars_question(team, inn, None);
        let ans = self.ask(team, "ball", q, Some(inn), true).await;
        self.set_bars(team, &ans);
        self.pace_from(team, inn, &ans);
        if can && ans.get("declare").is_some_and(truthy) {
            let adv = self.declare_advice(inn, left);
            let delta = self.delta(&adv, true, false);
            let when = inn.when(self);
            self.note(team, "declare", &when, "declare", "bat on", delta);
            return true;
        }
        false
    }

    /// `new_ball`: the new ball is available: take it? default: what the computer captain would do now.
    pub(crate) async fn ask_new_ball(&mut self, inn: &mut TestInnings<'d>, n: i64, default: bool) -> bool {
        let team = inn.bowl;
        if !self.manual(team, "new_ball", Some(inn.number)) || self.fast(team, inn) {
            return default;
        }
        if n < self.cap.new_ball_after.get(&inn.number).copied().unwrap_or(0) {
            return false;
        }
        let bowlers: Vec<Value> = inn
            .bowling
            .cands
            .iter()
            .map(|p| self.pinfo(*p, Some(inn)).into())
            .collect();
        let q = json!({"default": default, "age": n - inn.ball_start, "bowlers": bowlers});
        let ans = self.ask(team, "new_ball", q, Some(inn), true).await;
        let take = if ans.is_null() { default } else { truthy(&ans) };
        if !ans.is_null() && !take {
            // a person's "not yet" holds for a while
            self.cap.new_ball_after.insert(inn.number, n + NEW_BALL_REASK);
        }
        let say = |t: bool| if t { "take it" } else { "not yet" };
        let when = inn.when(self);
        self.note(team, "new_ball", &when, say(take), say(default), None);
        take
    }

    /// `can_bowl`: the bowlers a person may choose for the next over.
    fn can_bowl(&self, inn: &TestInnings) -> Vec<Pid> {
        let bw = &inn.bowling;
        let mut free: Vec<Pid> = bw.cands.iter().copied().filter(|p| Some(*p) != bw.prev).collect();
        if free.is_empty() {
            free = bw.cands.clone();
        }
        let ok: Vec<Pid> = free
            .iter()
            .copied()
            .filter(|p| {
                let cap = self.cap.caps[bw.group(*p) as usize];
                let from = inn.overs.len().saturating_sub((3 * cap - 1) as usize);
                self.bowled_today(inn, from, *p) < cap
            })
            .collect();
        if ok.is_empty() { free } else { ok }
    }

    /// How many of the overs from index `from` on he bowled today.
    fn bowled_today(&self, inn: &TestInnings, from: usize, p: Pid) -> i64 {
        inn.overs[from..]
            .iter()
            .filter(|o| o["day"] == self.clock.day && o["bowler"] == self.pool[p].name)
            .count() as i64
    }

    /// `over_cost`: expected cost of an over from p: runs conceded less the runs his wickets are worth.
    fn over_cost(&self, p: Pid, inn: &TestInnings) -> f64 {
        let par = self.base.runs / py::max2(self.base.wkt + self.base.other_out, 1e-6);
        let (r, w) = self.rates(p, inn);
        6.0 * (r - par * w)
    }

    /// `bowler`: who bowls over n for a side a person captains; then the plan bars for him.
    pub(crate) async fn over_bowler(&mut self, inn: &mut TestInnings<'d>, n: i64, default: Pid, due: bool) -> Pid {
        let team = inn.bowl;
        if !self.cap.sides[team] {
            return default;
        }
        let number = Some(inn.number);
        let mut pick = default;
        // the last over from this end
        let on = (n >= 2).then(|| &inn.overs[n as usize - 2]);
        let change = on.is_none_or(|o| o["bowler"] != self.pool[default].name.as_str() || o["day"] != self.clock.day);
        if self.manual(team, "bowler", number) && (change || due || self.key_moment(inn)) && !self.fast(team, inn) {
            pick = self.ask_bowler(inn, n, default, default).await;
        }
        if self.cap.man[team].is_some() {
            return pick; // his balls ask for themselves
        }
        if self.ball_mode(team, inn) {
            for again in [true, false] {
                if !self.ball_pause(team, inn) {
                    break;
                }
                self.cap.asked_first[team] = true; // its first ball is asked here, not again by `ball_turn`
                let ans = self.ask_ball(team, inn, pick, &[]).await;
                let change = ans.get("change").is_some_and(truthy);
                if !(again && change && self.manual(team, "bowler", number)) {
                    break;
                }
                self.cap.ball_pace[team] = None; // the new bowler's first ball is asked too
                pick = self.ask_bowler(inn, n, pick, default).await;
            }
        } else if self.manual(team, "ball", number) && self.pause(team, inn) {
            for again in [true, false] {
                let q = self.bars_question(team, inn, Some(pick));
                let ans = self.ask(team, "ball", q, Some(inn), true).await;
                self.set_bars(team, &ans);
                self.pace_from(team, inn, &ans);
                let change = ans.get("change").is_some_and(truthy);
                if !(again && change && self.manual(team, "bowler", number)) {
                    break;
                }
                pick = self.ask_bowler(inn, n, pick, default).await;
            }
        }
        pick
    }

    /// `ask_bowler`: default: who bowls it if the person says nothing; computer: the computer's choice.
    async fn ask_bowler(&mut self, inn: &mut TestInnings<'d>, n: i64, default: Pid, computer: Pid) -> Pid {
        let team = inn.bowl;
        let mut opts = self.can_bowl(inn);
        if !opts.contains(&default) {
            opts.insert(0, default);
        }
        if opts.len() < 2 {
            return default;
        }
        let options: Vec<Value> = opts
            .iter()
            .map(|p| {
                let mut d = self.pinfo(*p, Some(inn));
                let rested = inn.bowling.last.get(p).filter(|l| **l >= 0).map(|l| n - l - 1);
                d.insert("quota_left".into(), Value::Null);
                d.insert("overs_today".into(), self.bowled_today(inn, 0, *p).into());
                d.insert("rested".into(), json!(rested));
                d.into()
            })
            .collect();
        let q = json!({"options": options, "default": self.pool[default].id, "over": n + 1, "impact": null,
                       "ball_age": n - inn.ball_start});
        let ans = self.ask(team, "bowler", q, Some(inn), true).await;
        let pick = opts
            .iter()
            .copied()
            .find(|p| Some(self.pool[*p].id.as_str()) == id_of(&ans, "bowler"))
            .unwrap_or(default);
        let delta = if pick == computer {
            0.0
        } else {
            self.over_cost(computer, inn) - self.over_cost(pick, inn)
        };
        let when = format!("day {}, over {}", self.clock.day, n + 1);
        let (you, theirs) = (self.pool[pick].name.clone(), self.pool[computer].name.clone());
        self.note(team, "bowler", &when, &you, &theirs, Some(delta));
        pick
    }

    // -------------------------------------------------------------------------------------- the fall of a wicket

    /// `batter`: the card of the batter a person sends in. nightwatch: the card the nightwatchman rule would send.
    pub(crate) async fn ask_batter(
        &mut self,
        inn: &mut TestInnings<'d>,
        nightwatch: Option<usize>,
        left_today: i64,
    ) -> usize {
        let team = inn.bat;
        let next = inn.next_in;
        let computer = nightwatch.unwrap_or(next);
        if inn.cards.len() - next < 2 || self.fast(team, inn) {
            return computer;
        }
        inn.flush(self); // the ball that took the wicket, before the question
        let when = format!("day {}, wicket {} ({} ov)", self.clock.day, inn.wkts, inn.ball_str());
        let number = Some(inn.number);
        if self.manual(team, "batter", number) {
            let options: Vec<Value> = inn.cards[next..].iter().map(|c| self.pinfo(c.p, None).into()).collect();
            let id = |k: usize| &self.pool[inn.cards[k].p].id;
            let q = json!({"options": options, "default": id(computer), "impact": null,
                           "nightwatchman": nightwatch.map(id), "left_today": left_today});
            let ans = self.ask(team, "batter", q, Some(inn), true).await;
            let k = (next..inn.cards.len())
                .find(|k| Some(self.pool[inn.cards[*k].p].id.as_str()) == id_of(&ans, "batter"))
                .unwrap_or(computer);
            let name = |k: usize| self.pool[inn.cards[k].p].name.clone();
            let (you, theirs) = (name(k), name(computer));
            self.note(team, "batter", &when, &you, &theirs, None);
            return k;
        }
        if let Some(nw) = nightwatch
            && self.manual(team, "nightwatchman", number)
        {
            let q = json!({"default": true, "player": self.pinfo(inn.cards[nw].p, None),
                           "next": self.pinfo(inn.cards[next].p, None), "left_today": left_today});
            let ans = self.ask(team, "nightwatchman", q, Some(inn), true).await;
            let use_him = ans.is_null() || truthy(&ans);
            let you = if use_him { "nightwatchman" } else { "the next batter" };
            self.note(team, "nightwatchman", &when, you, "nightwatchman", None);
            return if use_him { nw } else { next };
        }
        computer
    }

    // -------------------------------------------------------------------------------------- the end

    /// `result`: a pause after the match, for both people at once.
    pub(crate) async fn ask_result(&mut self, card: &Value) {
        self.desk.set_last_card(card);
        let Some(last) = self.innings.pop() else { return };
        let r = &card["result"];
        let mut open = Vec::new();
        for t in [0, 1] {
            if !self.manual(t, "result", None) {
                continue;
            }
            let mut more = json!({"since": self.since(t, &last), "result": r["text"], "winner": r["winner"],
                                  "pom": card["player_of_match"], "scores": innings_scores(card)});
            put(&mut more, self.his_result(t, card));
            open.push(self.question(t, "result", Some(last.number), self.live(&last), more));
        }
        if !open.is_empty() {
            self.desk.ask(open).await;
        }
        for t in [0, 1] {
            // with no such pause, the last ball is still shown (webui/run.js)
            if self.cap.sides[t] {
                let balls = self.since(t, &last);
                self.desk.set_last_balls(&self.teams[t].name, balls);
            }
        }
        self.innings.push(last);
    }
}

/// The advice on a declaration as a question carries it.
fn advice_value(a: &Advice) -> Value {
    a.map_or(Value::Null, |(d, b)| json!({"declare": d, "bat_on": b}))
}
