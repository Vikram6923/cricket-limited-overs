//! A person's decisions in a limited-overs match: the captaincy half of engine/match.py (`manual` to `batter_turn`,
//! `ball_turn`, the ball log and the live scorecard a captain sees). control.rs has the desk where the answers come in.

use crate::ballmodel::{Hand, HandBall, Outcome};
use crate::captain::{self, Pid, Quota};
use crate::conditions;
use crate::control::{Desk, Question};
use crate::data::{BaselineRates, phase_at};
use crate::drs;
use crate::fielding::{self, Field};
use crate::impact::N_SUBS;
use crate::judge;
use crate::look::look;
use crate::r#match::{Innings, Match, apply_impact, base_for, replace};
use crate::one_player;
use crate::py;
use crate::pymath;
use crate::rain;
use crate::ready::Scene;
use crate::scorebook::{BatInns, Scorebook, seen_items};
use crate::situation::{NORMAL_BARS, Shot, ball_of, py_float, py_int};
use crate::stand_in::estimate_info;
use indexmap::IndexMap;
use serde_json::{Map, Value, json};

/// Key moments: the overs a person plays at the start and the end of each innings, and the balls after a wicket.
const KEY_FIRST_OVERS: i64 = 1;
const KEY_LAST_OVERS: i64 = 3;
const KEY_AFTER_WICKET: i64 = 6;

/// How far to play before the next ball-by-ball pause.
#[derive(Clone, Debug)]
pub(crate) struct Pace {
    until: String,
    inn: i64,
    over: i64,
    wkts: i64,
}

/// What a match keeps for the sides people captain or play for; `sides` says which they are.
#[derive(Default)]
pub(crate) struct Captaincy {
    pub sides: [bool; 2],
    /// the one man a person plays as; None: the side's captain
    pub man: [Option<String>; 2],
    /// the person's calls, valued (`captain_log`)
    pub log: [Vec<Value>; 2],
    /// player id -> aggression bars
    bars: [IndexMap<String, i64>; 2],
    pace: [Option<Pace>; 2],
    /// the shot / the ball a person played or bowled at the coming ball (one ball only)
    pub shots: [Option<Shot>; 2],
    pub balls: [Option<(Value, HandBall)>; 2],
    /// (innings, balls of its log) already shown to the person
    shown: [Option<(i64, usize)>; 2],
    looks: IndexMap<Pid, Value>,
}

impl Captaincy {
    pub fn new(desk: &Desk, teams: [&str; 2]) -> Captaincy {
        Captaincy {
            sides: teams.map(|t| desk.controls(t)),
            man: teams.map(|t| desk.man(t)),
            ..Default::default()
        }
    }

    /// Is a person this side's captain, whose calls are valued?
    pub fn captains(&self, team: usize) -> bool {
        self.sides[team] && self.man[team].is_none()
    }

    pub fn any(&self) -> bool {
        self.sides[0] || self.sides[1]
    }
}

/// A question for one side: its team, kind and what the kind needs.
pub(crate) type Item = (usize, &'static str, Value);

pub(crate) fn text_or(v: &Option<String>, or: &str) -> String {
    v.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| or.into())
}

pub(crate) fn spaced(v: &Option<String>) -> String {
    v.as_deref().unwrap_or("").replace('_', " ")
}

pub(crate) fn id_of<'v>(v: &'v Value, k: &str) -> Option<&'v str> {
    v.get(k).and_then(Value::as_str)
}

impl Innings {
    /// `flush_log`: log the ball just bowled, once: after it is applied, or when the next batter is about to be asked
    /// for.
    pub(crate) fn flush_log(&mut self, m: &Match) {
        let Some(u) = self.unlogged.take() else { return };
        let scene = Scene {
            striker: u.striker,
            non_striker: u.non_striker,
            free_hit: u.free_hit,
            legal_before: u.legal_before,
            ..self.scene(m, u.bowler, u.ph)
        };
        let bars = m.bars_of(self.bat, self.cards[u.striker].p, self.number);
        let rec = scene.booked(&u, &self.last_sym, bars);
        self.ball_log.push(rec);
    }

    /// The coming ball.
    fn scene<'a>(&'a self, m: &'a Match, bowler: Pid, ph: &'a str) -> Scene<'a> {
        Scene {
            pool: &m.pool,
            teams: &m.teams,
            book: self,
            striker: self.striker,
            non_striker: self.non_striker,
            bowler,
            ph,
            free_hit: self.free_hit,
            legal_before: self.legal,
            n: self.ball_log.len(),
            plan: m.bars_of(self.bowl, bowler, self.number),
        }
    }

    /// `ready_balls`: the coming ball for every shot, for the 3D view.
    fn ready_balls(&self, m: &Match, bowler: Pid, ph: &'static str, base: &BaselineRates) -> Value {
        let sit = self.situation(m, bowler);
        let (scene, venue) = (self.scene(m, bowler, ph), m.venue.as_deref());
        scene.ready_balls(&m.rng, venue, |rng, shot| {
            let sit = self.dialled(m, bowler, ph, &sit, Some(shot), false);
            let o = self.roll(m, rng, base, bowler, ph, &sit, Hand::of(Some(shot), None).as_ref());
            self.live_ball(m).ahead(o, shot)
        })
    }

    /// `key_moment`: in a Key-moments match, is the coming ball one the person plays?
    fn key_moment(&self) -> bool {
        let n = self.legal;
        self.super_over || n < 6 * KEY_FIRST_OVERS || n >= 6 * (self.max_overs - KEY_LAST_OVERS) || self.after_wicket()
    }

    /// `after_wicket`: has a wicket fallen in the last KEY_AFTER_WICKET balls?
    pub(crate) fn after_wicket(&self) -> bool {
        let Some((o, b)) = self
            .fow
            .last()
            .and_then(|f| f["over"].as_str())
            .and_then(|s| s.split_once('.'))
        else {
            return false;
        };
        let at = |x: &str| x.parse::<i64>().unwrap_or(0);
        self.legal - (6 * at(o) + at(b)) < KEY_AFTER_WICKET
    }

    /// `key_skip`: key moments: the person's side plays on through this ball.
    fn key_skip(&self, m: &Match, team: usize) -> bool {
        m.cap.pace[team]
            .as_ref()
            .is_some_and(|pc| pc.until == "key" && pc.inn == self.number && !self.key_moment())
    }

    /// `ball_turn`: ball by ball, before a delivery: the person's side sets its aggression dials and says how far to
    /// play before the next pause. Two people are asked together, neither seeing the other's bars.
    pub(crate) async fn ball_turn(&mut self, m: &mut Match<'_>, bowler: Pid, ph: &'static str, seq: &[String]) {
        let mut items: Vec<Item> = Vec::new();
        let pi = m.fmt.phase_index(ph).expect("a phase");
        for team in [self.bat, self.bowl] {
            let me = m.cap.man[team].clone();
            if let Some(me) = &me {
                let Some(now) = one_player::his_ball(m, self, team, bowler, me) else {
                    continue;
                };
                m.desk.tell(&m.teams[team].name, now);
            }
            if !m.manual(team, "ball", Some(self.number)) {
                continue;
            }
            if let Some(pc) = m.cap.pace[team].as_ref().filter(|pc| pc.inn == self.number)
                && (pc.until == "innings"
                    || (pc.until == "over" && pc.over == py::floordiv(self.legal, 6))
                    || (pc.until == "wicket" && self.wkts == pc.wkts)
                    || ((pc.until == "key" || pc.until == "big")
                        && !me.as_ref().map_or_else(
                            || self.key_moment(),
                            |me| one_player::key_moment(m, self, team, me, pc.until == "big"),
                        )))
            {
                continue;
            }
            let batting = team == self.bat;
            let since = m.since(team, self);
            let fielders: Vec<Pid> = m.teams[self.bowl]
                .players
                .iter()
                .copied()
                .filter(|p| *p != bowler)
                .collect();
            let (st, ns) = (self.cards[self.striker].p, self.cards[self.non_striker].p);
            for p in fielders.iter().copied().chain([st, ns, bowler]) {
                if !m.cap.looks.contains_key(&p) {
                    let l = look(m.data, &m.pool[p]);
                    m.cap.looks.insert(p, l);
                }
            }
            let looks = |p: Pid| &m.cap.looks[&p];
            let bars = |p: Pid| m.cap.bars[team].get(&m.pool[p].id).copied().unwrap_or(NORMAL_BARS);
            let bat = |c: &BatInns| {
                let p = &m.pool[c.p];
                json!({"id": p.id, "name": p.name, "runs": c.runs, "balls": c.balls, "fours": c.fours,
                       "sixes": c.sixes, "settled": py::round(m.sit.settled(c.balls), 2),
                       "bars": batting.then(|| bars(c.p)),
                       "sr": py::round(100.0 * m.base[pi].runs * p.bat[pi].runs, 1),
                       "hand": text_or(&p.bat_hand, "right"), "look": looks(c.p)})
            };
            let bp = &m.pool[bowler];
            let f = &self.figs[&bowler];
            let base = &base_for(&m.pool, &m.base, &m.base_spin, &m.base_pace, bowler)[pi];
            let projected = (self.target.is_none() && !self.super_over).then(|| {
                let par = m.sit.par_runs(self.legal + self.offset(m), self.wkts) * self.par_k(m);
                py::round_int(self.runs as f64 + par)
            });
            let econ = 6.0 * (base.runs * bp.bowl[pi].runs * shown(bp, "bowl"));
            // his own shots, against the computer: every shot's ball ready beforehand (never sent to one of two people)
            let ready = batting && m.desk.ready(&m.teams[team].name) && !m.cap.sides[self.bowl];
            let mut q = Map::new();
            if ready {
                q.insert("ready".into(), self.ready_balls(m, bowler, ph, base));
            }
            let alone = !self.super_over && !m.cap.sides[1 - team];
            let reviews = if alone { drs::remaining(self, m.fmt, team) } else { 0 };
            q.insert("reviews".into(), reviews.into());
            let more = json!({
                "since": since, "delivery_n": self.ball_log.len(),
                "side": if batting { "bat" } else { "bowl" }, "phase": ph, "over": py::floordiv(self.legal, 6) + 1,
                "ball": py::modulo(self.legal, 6) + 1,
                "this_over": seq, "free_hit": self.free_hit, "projected": projected,
                "striker": bat(&self.cards[self.striker]), "non_striker": bat(&self.cards[self.non_striker]),
                "bowler": {"id": bp.id, "name": bp.name, "kind": spaced(&bp.bowl_kind), "arm": bp.bowl_arm,
                    "figures": format!("{}.{}-{}-{}-{}", py::floordiv(f.balls, 6), py::modulo(f.balls, 6), f.maidens,
                                       f.runs, f.wkts),
                    "bars": (!batting).then(|| bars(bowler)),
                    "econ": py::round(econ, 2),
                    // the chance of a wide: the 3D view draws its ball wide (or not) at this rate
                    "p_wide": py::round(m.model.p_wide(base, bp), 4),
                    "control": control_of(bp.wide, bp.bowl[pi].runs), "spell": self.spell(&bp.name),
                    "p_nb": py::round(base.noball * bp.noball, 4),
                    "type": bp.bowl_type, "look": looks(bowler)},
                "field": fielders.iter().map(|p| {
                    let x = &m.pool[*p];
                    json!({"id": x.id, "name": x.name, "keeper": Some(*p) == m.teams[self.bowl].keeper,
                           "look": looks(*p)})
                }).collect::<Vec<_>>()});
            if let Value::Object(more) = more {
                q.extend(more);
            }
            if let Some(me) = &me {
                q.insert(
                    "you".into(),
                    one_player::extra(me, &m.desk.told_now(&m.teams[team].name)),
                );
            }
            q.insert("default".into(), Value::Null);
            items.push((team, "ball", q.into()));
        }
        if items.is_empty() {
            return;
        }
        let teams: Vec<usize> = items.iter().map(|i| i.0).collect();
        let answers = m.ask_all(items, Some(&mut *self), true).await;
        for (team, ans) in teams.into_iter().zip(answers) {
            for side in ["bat", "bowl"] {
                for (pid, v) in ans.get(side).and_then(Value::as_object).into_iter().flatten() {
                    if let Some(n) = py_int(Some(v)) {
                        m.cap.bars[team].insert(pid.clone(), n.clamp(1, 9));
                    }
                }
            }
            if team == self.bat {
                if let Some(mut s) = Shot::from_answer(ans.get("shot")) {
                    drs::enable(Some(&mut s.0), &ans);
                    m.cap.shots[team] = Some(s);
                }
            } else if let Some(mut b) = ball_of(ans.get("ball")) {
                drs::enable(Some(&mut b.0), &ans);
                m.cap.balls[team] = Some(b);
            }
            m.cap.pace[team] = id_of(&ans, "until")
                .filter(|u| ["over", "wicket", "innings", "key", "big"].contains(u))
                .map(|u| Pace {
                    until: u.into(),
                    inn: self.number,
                    over: py::floordiv(self.legal, 6),
                    wkts: self.wkts,
                });
        }
    }

    /// `drs.resolve`: the ball after a review, if there was an appeal the person might take further.
    pub(crate) async fn review(
        &mut self,
        m: &mut Match<'_>,
        shot: &mut Option<Shot>,
        bowled: &mut Option<(Value, HandBall)>,
        o: Outcome,
    ) -> Outcome {
        let roll = drs::Roll {
            book: self,
            fmt: m.fmt,
            key: &m.key,
            logged: self.ball_log.len(),
            sides: m.cap.sides,
            free_hit: self.free_hit,
            super_over: self.super_over,
        };
        let Some(appeal) = roll.appeal(shot.as_mut(), bowled.as_mut(), &o) else {
            return o;
        };
        let team = m.teams[appeal.team].name.clone();
        let q = appeal.question(&roll, &team, &m.pool[self.cards[self.striker].p].name, m.live(self));
        let ans = m
            .desk
            .ask(vec![Question { team, q }])
            .await
            .pop()
            .unwrap_or(Value::Null);
        m.shown(Some(&mut *self), &ans);
        appeal.ruling(&ans, self, shot.as_mut(), bowled.as_mut(), o)
    }

    /// `fielding.field`: the ball's outcome after the hands of the one man of the fielding side, if a chance came to
    /// him.
    pub(crate) async fn field(
        &mut self,
        m: &mut Match<'_>,
        bowler: Pid,
        ph: &'static str,
        base: &BaselineRates,
        o: Outcome,
    ) -> Outcome {
        let team = self.bowl;
        let Some(me) = m.cap.man[team].clone() else { return o };
        // to the end of the innings: the computer takes his catches as well (`played_on`)
        let pc = m.cap.pace[team].as_ref();
        let on = pc.is_some_and(|pc| pc.until == "innings" && pc.inn == self.number);
        if on || !fielding::fields(&m.pool, &m.teams[team], bowler, &me) || !m.manual(team, "catch", Some(self.number))
        {
            return o;
        }
        let pi = m.fmt.phase_index(ph).expect("a phase");
        let btype = m.pool[bowler].bowl_type.as_deref().filter(|t| !t.is_empty());
        let chance = Field {
            pool: &m.pool,
            team: &m.teams[team],
            book: self,
            bowler,
            me: &me,
            key: &m.key,
            rng: &m.rng,
            mix: m.model.mix(ph, btype.unwrap_or("unknown")),
            wkt: base.wkt,
            free_hit: self.free_hit,
        }
        .chance(
            &o,
            (
                m.pool[self.cards[self.striker].p].bat[pi].wkt,
                m.pool[bowler].bowl[pi].wkt,
            ),
        );
        let Some((rng, q)) = chance else { return o };
        let ans = m.ask(team, "catch", q, Some(&mut *self), true).await;
        let needed = self.target.map(|t| t - self.runs);
        fielding::hands(&m.pool, &m.teams[team], self, bowler, &me, (rng, ans), o, needed)
    }

    /// `bowler_turn`: each over in the field: the person's bowler (and Impact Player substitution, if made).
    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn bowler_turn(
        &mut self,
        m: &mut Match<'_>,
        over: i64,
        default: Pid,
        last: Option<Pid>,
        quota_left: &mut Quota,
        ph: &'static str,
    ) -> (Pid, bool) {
        let team = self.bowl;
        if !m.cap.sides[team] {
            return (default, false);
        }
        let num = Some(self.number);
        let left = self.max_overs - over;
        let imp_ok = m.impact_player
            && m.teams[team].impact.is_none()
            && !m.teams[team].bench.is_empty()
            && m.manual(team, "impact", num);
        let mut sugg = None;
        if imp_ok && self.number == 1 {
            // the computer's own rule 3 (bowling first)
            let sb = m.slot_balls();
            let (cx, teams) = m.split();
            let brk = cx.best_break_swap(&mut teams[team], false, &sb).map_or(0.0, |b| b.0);
            let overs_left = self.max_overs - py::floordiv(self.legal, 6);
            sugg = cx
                .bowling_swap(&mut teams[team], quota_left, overs_left, &sb, brk)
                .map(|(gain, out, new, need)| {
                    json!({"out": cx.pool[out].id, "in": cx.pool[new].id, "gain": py::round(gain, 1), "for": need})
                });
        }
        let mut opts = m.valid_bowlers(team, quota_left, left, last);
        let block = if imp_ok {
            m.impact_block(team, None, &sugg)
        } else {
            Value::Null
        };
        let default_id = m.pool[default].id.clone();
        let asked = m.manual(team, "bowler", num) && (opts.len() > 1 || sugg.is_some()) && !self.key_skip(m, team);
        let mut ans;
        if asked {
            let options: Vec<Value> = opts
                .iter()
                .map(|p| {
                    let mut d = m.pinfo(*p, Some(ph));
                    d.insert("quota_left".into(), quota_left.get(p).copied().unwrap_or(0).into());
                    Value::Object(d)
                })
                .collect();
            let q = json!({"options": options, "default": default_id, "over": over + 1, "impact": block});
            ans = m.ask(team, "bowler", q, Some(&mut *self), true).await;
            if ans.is_null() {
                ans = json!({"bowler": default_id, "impact": sugg});
            }
        } else if let Some(s) = &sugg {
            // bowler left to the computer: ask only when it would sub now
            let q = json!({"default": s, "moment": format!("before over {}", over + 1), "for": s["for"],
                           "impact": block});
            let a = m.ask(team, "impact", q, Some(&mut *self), true).await;
            ans = json!({"bowler": default_id, "impact": if a.is_null() { s.clone() } else { a }});
        } else {
            return (default, false);
        }
        let imp = ans.get("impact").cloned().unwrap_or(Value::Null);
        let changed = m.manual_impact(team, &imp, Some(&mut *self), Some(quota_left), None, None);
        if changed {
            opts = m.valid_bowlers(team, quota_left, left, last);
        }
        let want = id_of(&ans, "bowler");
        let pick = match opts.iter().copied().find(|p| Some(m.pool[*p].id.as_str()) == want) {
            Some(p) => p,
            None if opts.contains(&default) => default,
            None => {
                let Match {
                    pool,
                    rng,
                    base,
                    base_spin,
                    base_pace,
                    teams,
                    fmt,
                    ..
                } = &mut *m;
                let base_of = |p: Pid| base_for(pool, base, base_spin, base_pace, p);
                let t = &teams[team];
                captain::choose_bowler(
                    pool, &t.players, t.keeper, quota_left, left, last, ph, *fmt, rng, &base_of,
                )
            }
        };
        if m.manual(team, "impact", num) && (sugg.is_some() || changed) {
            let you = if changed { m.sub_text(&imp) } else { "wait".into() };
            let computer = m.sub_text(&sugg.unwrap_or(Value::Null));
            m.log(team, "impact", &format!("over {}", over + 1), &you, &computer, None);
        }
        if asked {
            let mut d = None;
            if !changed && opts.contains(&default) {
                d = Some(if pick == default {
                    0.0
                } else {
                    let base_of = |p: Pid| base_for(&m.pool, &m.base, &m.base_spin, &m.base_pace, p);
                    let t = &m.teams[team];
                    let v = judge::bowler_values(
                        &m.pool,
                        m.fmt,
                        &base_of,
                        &t.players,
                        t.keeper,
                        over,
                        self.max_overs,
                        &[pick, default],
                        quota_left,
                    );
                    v[0].1 - v[1].1
                });
            }
            let (you, computer) = (m.pool[pick].name.clone(), m.pool[default].name.clone());
            m.log(team, "bowler", &format!("over {}", over + 1), &you, &computer, d);
        }
        (pick, changed)
    }

    /// `batter_turn`: at the fall of a wicket: the person's next batter (and Impact Player substitution, if made): the
    /// index of the card going in.
    pub(crate) async fn batter_turn(&mut self, m: &mut Match<'_>, mut j: usize) -> usize {
        let team = self.bat;
        if !m.cap.sides[team] {
            return j;
        }
        let num = Some(self.number);
        let ph = phase_at(
            py::floordiv(self.legal, 6).min(self.max_overs - 1),
            m.fmt,
            self.max_overs,
        );
        let imp_ok = m.impact_player
            && m.teams[team].impact.is_none()
            && !m.teams[team].bench.is_empty()
            && m.manual(team, "impact", num);
        let rem: Vec<Pid> = self.cards[self.next_in..].iter().map(|c| c.p).collect();
        let mut sugg = None;
        if imp_ok {
            // the computer's own rule 2
            let sb = m.slot_balls();
            let at = self.legal + self.offset(m);
            let gone: Vec<Pid> = self.cards[..self.next_in]
                .iter()
                .filter(|c| c.out)
                .map(|c| c.p)
                .collect();
            let (cx, teams) = m.split();
            let t = &mut teams[team];
            let brk = (self.number == 1).then(|| cx.best_break_swap(t, true, &sb).map_or(0.0, |b| b.0));
            sugg = cx
                .batting_swap(t, &rem, &gone, self.wkts, at, brk)
                .map(|(gain, out, new, i, need)| {
                    json!({"out": cx.pool[out].id, "in": cx.pool[new].id, "gain": py::round(gain, 1), "for": need,
                           "index": i})
                });
        }
        let block = if imp_ok {
            m.impact_block(team, Some(&*self), &sugg)
        } else {
            Value::Null
        };
        let default = self.cards[j].p;
        let asked = m.manual(team, "batter", num) && (rem.len() > 1 || sugg.is_some());
        let mut ans;
        if asked {
            let options: Vec<Value> = rem.iter().map(|p| Value::Object(m.pinfo(*p, Some(ph)))).collect();
            let q = json!({"options": options, "default": m.pool[default].id, "impact": block});
            ans = m.ask(team, "batter", q, Some(&mut *self), true).await;
            if ans.is_null() {
                ans = json!({"batter": null, "impact": sugg});
            }
        } else if let Some(s) = &sugg {
            let q = json!({"default": s, "moment": format!("after the fall of wicket {}", self.wkts),
                           "for": s["for"], "impact": block});
            let a = m.ask(team, "impact", q, Some(&mut *self), true).await;
            ans = json!({"batter": null, "impact": if a.is_null() { s.clone() } else { a }});
        } else {
            return j;
        }
        let imp = ans.get("impact").cloned().unwrap_or(Value::Null);
        let index = sugg.as_ref().and_then(|s| {
            (imp.get("out") == s.get("out") && imp.get("in") == s.get("in"))
                .then(|| s["index"].as_u64().unwrap_or(0) as usize)
        });
        let subbed = m.manual_impact(team, &imp, Some(&mut *self), None, None, index);
        if subbed {
            j = self.pick_next(m);
        }
        let want = id_of(&ans, "batter");
        let k = (self.next_in..self.cards.len())
            .find(|i| Some(m.pool[self.cards[*i].p].id.as_str()) == want)
            .unwrap_or(j);
        let when = format!("wicket {} ({} ov)", self.wkts, self.ball_str());
        if m.manual(team, "impact", num) && (sugg.is_some() || subbed) {
            let you = if subbed { m.sub_text(&imp) } else { "wait".into() };
            let computer = m.sub_text(&sugg.unwrap_or(Value::Null));
            m.log(team, "impact", &when, &you, &computer, None);
        }
        if asked {
            let you = self.cards[k].p;
            let d = if subbed {
                None
            } else if you == default {
                Some(0.0)
            } else {
                let rem: Vec<Pid> = self.cards[self.next_in..].iter().map(|c| c.p).collect();
                let v = judge::batter_values(&m.cx(), self.max_overs, self.legal, self.wkts, &rem, &[you, default]);
                Some(v[0].1 - v[1].1)
            };
            let (y, c) = (m.pool[you].name.clone(), m.pool[default].name.clone());
            m.log(team, "batter", &when, &y, &c, d);
        }
        k
    }
}

/// `p.shown[side]["runs"]`: the factor from what he is to what the teams believe.
fn shown(p: &crate::data::Player, side: &str) -> f64 {
    p.shown.get(side).and_then(|s| s.get("runs")).copied().unwrap_or(1.0)
}

/// `control_of`: how far a bowler's ball strays from where it is aimed, against his kind's average.
pub(crate) fn control_of(wide: f64, runs: f64) -> f64 {
    let w = py::max2(if wide != 0.0 { wide } else { 1.0 }, 0.2);
    let r = py::max2(runs, 0.2);
    py::round(
        py::min2(1.35, py::max2(0.75, pymath::pow(w, 0.25) * pymath::pow(r, 1.5))),
        3,
    )
}

impl Match<'_> {
    /// `manual`: is this decision a person's, now? (inn: the innings' number)
    pub(crate) fn manual(&self, team: usize, kind: &str, inn: Option<i64>) -> bool {
        self.cap.sides[team] && self.desk.manual(&self.teams[team].name, kind, &self.key, inn)
    }

    /// `log`: one of the person's calls for the captaincy report (delta: runs gained against the computer's call).
    fn log(&mut self, team: usize, kind: &str, when: &str, you: &str, computer: &str, delta: Option<f64>) {
        if self.cap.captains(team) {
            self.cap.log[team].push(json!({"kind": kind, "when": when, "you": you, "computer": computer,
                "changed": you != computer, "delta": delta.map(|d| py::round(d, 2))}));
        }
    }

    /// `ask`: the person's answer (null = the computer's choice, also when the decision isn't theirs).
    async fn ask(
        &mut self,
        team: usize,
        kind: &'static str,
        payload: Value,
        inn: Option<&mut Innings>,
        skip_inn: bool,
    ) -> Value {
        self.ask_all(vec![(team, kind, payload)], inn, skip_inn)
            .await
            .pop()
            .unwrap_or(Value::Null)
    }

    /// `ask_all`: questions for several sides at the same moment, about innings `inn`; the answers in the same order.
    pub(crate) async fn ask_all(
        &mut self,
        items: Vec<Item>,
        mut inn: Option<&mut Innings>,
        skip_inn: bool,
    ) -> Vec<Value> {
        let number = inn.as_ref().filter(|_| skip_inn).map(|i| i.number);
        let mut open = Vec::new();
        let mut posted = Vec::new();
        for (team, kind, payload) in items {
            let theirs = self.manual(team, kind, number);
            posted.push(theirs);
            if !theirs {
                continue;
            }
            let name = self.teams[team].name.clone();
            let state = match inn.as_deref() {
                Some(i) => self.live(i),
                None => self.pre_state(team),
            };
            let mut q = json!({"kind": kind, "team": name, "match_key": self.key, "innings": number, "state": state});
            if let (Value::Object(q), Value::Object(p)) = (&mut q, payload) {
                q.extend(p);
            }
            if let Some(i) = inn.as_deref()
                && kind != "ball"
                && self.manual(team, "ball", Some(i.number))
            {
                // the balls before this pause, so the field shows them first
                q["since"] = self.since(team, i).into();
            }
            open.push(Question { team: name, q });
        }
        if open.is_empty() {
            return vec![Value::Null; posted.len()];
        }
        let mut answers = self.desk.ask(open).await.into_iter();
        let answers: Vec<Value> = posted
            .into_iter()
            .map(|p| p.then(|| answers.next()).flatten().unwrap_or(Value::Null))
            .collect();
        for a in &answers {
            self.shown(inn.as_deref_mut(), a);
        }
        answers
    }

    /// What the person was shown of the balls before, sent with an answer (presentation only). inn: the innings being played.
    fn shown(&mut self, inn: Option<&mut Innings>, ans: &Value) {
        let items = seen_items(ans.get("seen"));
        if items.is_empty() {
            return;
        }
        if let Some(i) = inn.filter(|i| !i.super_over) {
            i.take_seen(&self.pool, &items);
        }
        for i in self.prev.iter_mut().chain(&mut self.super_overs) {
            i.take_seen(&self.pool, &items);
        }
    }

    /// `since`: the balls `team`'s captain hasn't been shown yet (at most 18), for the field replay; one man's: of all
    /// of them, those worth showing him.
    fn since(&mut self, team: usize, inn: &Innings) -> Vec<Value> {
        let log = &inn.ball_log;
        let mut out: Vec<Value> = Vec::new();
        match self.cap.shown[team] {
            Some((n, k)) if n == inn.number => out.extend(log[k.min(log.len())..].iter().cloned()),
            seen => {
                if let Some((n, k)) = seen
                    && let Some(p) = self.prev.iter().find(|i| i.number == n)
                {
                    out.extend(p.ball_log[k.min(p.ball_log.len())..].iter().cloned());
                }
                out.extend(log.iter().cloned());
            }
        }
        self.cap.shown[team] = Some((inn.number, log.len()));
        match &self.cap.man[team] {
            None => out.split_off(out.len().saturating_sub(18)),
            Some(me) => one_player::shown(out.split_off(out.len().saturating_sub(400)), me),
        }
    }

    /// `bars_of`: a player's aggression bars; NORMAL_BARS when ball by ball is the computer's.
    pub(crate) fn bars_of(&self, team: usize, p: Pid, inn: i64) -> i64 {
        let mine = &self.cap.bars[team];
        if mine.is_empty() || !self.manual(team, "ball", Some(inn)) {
            return NORMAL_BARS;
        }
        mine.get(&self.pool[p].id).copied().unwrap_or(NORMAL_BARS)
    }

    /// `pre_state`: the match before a ball is bowled.
    fn pre_state(&self, team: usize) -> Value {
        let c = &self.conditions;
        json!({"match": format!("{} v {}", self.teams[0].name, self.teams[1].name), "venue": self.venue,
               "pitch": c["report"], "format": self.fmt.name(), "overs": self.overs, "rain": self.rain_log,
               "opponent": self.teams[1 - team].name,
               "ground": conditions::live_ground(self.data, c)})
    }

    /// `live`: the scorecard so far, for a person captaining.
    fn live(&self, inn: &Innings) -> Value {
        let mut st = self.pre_state(inn.bat);
        let left = inn.max_overs * 6 - inn.legal;
        if self.impact_player && !inn.super_over {
            let now = |t: &usize| self.teams[*t].impact_at == (inn.number, inn.legal);
            let sides: Vec<usize> = [inn.bat, inn.bowl].into_iter().filter(now).collect();
            let swap = |t: &usize| {
                let i = self.teams[*t].impact.as_ref().expect("a substitution");
                format!(
                    "{} replaces {}",
                    id_of(i, "in").unwrap_or(""),
                    id_of(i, "out").unwrap_or("")
                )
            };
            if let Some(first) = sides.first() {
                let detail = sides.iter().map(swap).collect::<Vec<_>>().join(" · ");
                st["interval"] = json!({"kind": "impact", "detail": detail, "fielding": *first == inn.bowl});
            }
        }
        if let Some(p) = self.rain_profile.as_ref().filter(|_| !inn.super_over) {
            let chase = self.m2_final.unwrap_or(inn.max_overs);
            let build = rain::approaching(p, self.fmt, inn.number, inn.legal, inn.max_overs, chase);
            if build != 0.0 {
                st["cloud_build"] = build.into();
            }
        }
        let target = inn.target.filter(|t| *t != 0);
        let need = target.map(|t| t - inn.runs);
        let batters: Vec<Value> = inn
            .cards
            .iter()
            .enumerate()
            .map(|(k, c)| {
                json!({"name": self.pool[c.p].name, "runs": c.runs, "balls": c.balls, "fours": c.fours,
                       "sixes": c.sixes, "out": c.out, "how": c.how.as_ref().map(|h| &h.text), "batted": c.batted,
                       "on_strike": k == inn.striker && !c.out,
                       "at_crease": (k == inn.striker || k == inn.non_striker) && !c.out})
            })
            .collect();
        let kind = |p: Pid| {
            let x = &self.pool[p];
            text_or(&x.bowl_kind, &text_or(&x.bowl_type, "")).replace('_', " ")
        };
        let bowlers: Vec<Value> = inn
            .figs
            .values()
            .map(|f| inn.bowler_line(&self.pool, f, Some(kind(f.p))))
            .collect();
        let tail = |v: &[Value], n: usize| v[v.len().saturating_sub(n)..].to_vec();
        let recent: Vec<Value> = tail(&inn.overs, 4)
            .iter()
            .map(|o| json!({"over": o["over"], "bowler": o["bowler"], "balls": o["balls"], "runs": o["runs"]}))
            .collect();
        let text = |v: &Value| v.as_str().unwrap_or("").to_string();
        let events: Vec<String> = tail(&inn.events, 6)
            .iter()
            .map(|e| format!("{} {}", text(&e["over"]), text(&e["text"])))
            .collect();
        let previous: Vec<String> = self.prev.iter().map(|i| self.score_line(i)).collect();
        let more = json!({
            "innings": inn.number, "batting": self.teams[inn.bat].name, "bowling": self.teams[inn.bowl].name,
            "runs": inn.runs, "pitch_balls": inn.legal + self.prev.iter().map(|i| i.legal).sum::<i64>(),
            "shower_at": self.shower_at, "wkts": inn.wkts, "overs_done": inn.over_str(), "max_overs": inn.max_overs,
            "target": inn.target,
            "crr": (inn.legal != 0).then(|| py::round((6 * inn.runs) as f64 / inn.legal as f64, 2)),
            "need": need, "balls_left": left,
            "rrr": need.filter(|_| left > 0).map(|n| py::round((6 * n) as f64 / left as f64, 2)),
            "win_prob": (!inn.super_over).then(|| py::round(self.wp_batting(inn), 3)),
            "previous": previous, "batters": batters, "bowlers": bowlers,
            "partnership": inn.partnership(&self.pool), "super_over": inn.super_over, "over_runs": inn.over_runs(),
            "over_balls": crate::scorebook::over_balls(&inn.ball_log), "recent": recent, "events": events});
        if let (Value::Object(st), Value::Object(more)) = (&mut st, more) {
            st.extend(more);
        }
        st
    }

    /// "India 180/4 (20.0 ov)"
    pub(crate) fn score_line(&self, i: &Innings) -> String {
        format!("{} {} ({} ov)", self.teams[i.bat].name, i.score_str(), i.over_str())
    }

    /// `pinfo`: what a captain sees about a player: role, career numbers, and expected rates in this phase today.
    fn pinfo(&self, p: Pid, ph: Option<&str>) -> Map<String, Value> {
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
            "kind": spaced(&x.bowl_kind), "slot": x.usual_slot, "bat_avg": get(&x.refs.bat, "avg"),
            "bat_sr": get(&x.refs.bat, "sr"), "bowl_econ": bowl("econ"), "bowl_avg": bowl("avg"),
            "bowl_sr": bowl("sr"), "overs_per_match": py::round(x.bowl_overs_per_match, 1)});
        let Value::Object(mut d) = d else {
            unreachable!("an object")
        };
        for (k, v) in estimate_info(self.data, self.fmt, x) {
            d.insert(k.into(), v);
        }
        if let Some(ph) = ph {
            let i = self.fmt.phase_index(ph).expect("a phase");
            let bw = &base_for(&self.pool, &self.base, &self.base_spin, &self.base_pace, p)[i];
            let (sb, sw) = (shown(x, "bat"), shown(x, "bowl"));
            d.insert("phase".into(), ph.into());
            let sr = 100.0 * self.base[i].runs * x.bat[i].runs * sb;
            d.insert("phase_sr".into(), py::round(sr, 1).into());
            let per_ball = bw.runs * x.bowl[i].runs * sw + bw.wide * x.wide + bw.noball * x.noball;
            d.insert("phase_econ".into(), py::round(6.0 * per_ball, 2).into());
        }
        d
    }

    fn ids(&self, ps: &[Pid]) -> Vec<&str> {
        ps.iter().map(|p| self.pool[*p].id.as_str()).collect()
    }

    /// The toss question; the decision to go with.
    pub(crate) async fn ask_toss(&mut self, winner: usize, decision: String) -> String {
        if !self.cap.sides[winner] {
            return decision;
        }
        let q = json!({"options": ["bat", "bowl"], "default": decision,
                       "text": format!("{} won the toss.", self.teams[winner].name)});
        let ans = self.ask(winner, "toss", q, None, true).await;
        let theirs = ans.as_str().filter(|a| ["bat", "bowl"].contains(a)).map(String::from);
        let chosen = theirs.unwrap_or_else(|| decision.clone());
        if self.manual(winner, "toss", None) {
            self.log(winner, "toss", "toss", &chosen, &decision, None);
        }
        chosen
    }

    /// Both sides' XIs after the toss, asked at once.
    pub(crate) async fn ask_xis(&mut self, first: usize, second: usize, toss: &str) {
        let items: Vec<Item> = [(first, true), (second, false)]
            .into_iter()
            .filter(|(t, _)| self.cap.sides[*t])
            .map(|(t, bat_first)| (t, "xi", self.xi_question(t, bat_first, toss)))
            .collect();
        if items.is_empty() {
            return;
        }
        let teams: Vec<usize> = items.iter().map(|i| i.0).collect();
        let answers = self.ask_all(items, None, true).await;
        for (t, a) in teams.into_iter().zip(answers) {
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

    /// `xi_question`: the squad, the computer's XI, keeper and Impact substitutes.
    fn xi_question(&self, team: usize, batting_first: bool, toss: &str) -> Value {
        let t = &self.teams[team];
        let subs = if self.impact_player {
            self.ids(&t.bench)
        } else {
            Vec::new()
        };
        let options: Vec<Value> = self
            .squad(team)
            .iter()
            .map(|p| Value::Object(self.pinfo(*p, None)))
            .collect();
        json!({"options": options,
               "default": {"xi": self.ids(&t.order), "keeper": t.keeper.map(|k| &self.pool[k].id), "subs": subs},
               "max_overseas": t.max_overseas, "n_subs": if self.impact_player { N_SUBS } else { 0 },
               "batting_first": batting_first, "toss": toss})
    }

    /// `apply_xi`: the person's XI answer (null or invalid = the computer's XI).
    fn apply_xi(&mut self, team: usize, ans: &Value) {
        const THEIRS: &str = "the computer's XI";
        if !ans.is_object() {
            if self.manual(team, "xi", None) {
                self.log(team, "xi", "after the toss", THEIRS, THEIRS, Some(0.0));
            }
            return;
        }
        let squad = self.squad(team);
        let by = |id: Option<&str>| {
            let id = id?;
            squad.iter().rev().copied().find(|p| self.pool[*p].id == id)
        };
        let list = |k: &str| -> Vec<Pid> {
            ans.get(k)
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|i| by(i.as_str()))
                .collect()
        };
        let xi = list("xi");
        let Some(keeper) = by(id_of(ans, "keeper")).filter(|k| xi.contains(k)) else {
            return;
        };
        let mut uniq = xi.clone();
        uniq.sort_unstable();
        uniq.dedup();
        if uniq.len() != 11 || xi.len() != 11 {
            return;
        }
        let t = &self.teams[team];
        let overseas = xi.iter().filter(|p| self.pool[**p].overseas).count() as i64;
        if t.max_overseas.is_some_and(|m| overseas > m) {
            return;
        }
        let mut bench: Vec<Pid> = Vec::new();
        if self.impact_player {
            for p in list("subs") {
                if !xi.contains(&p) && !bench.contains(&p) {
                    bench.push(p);
                }
            }
            bench.truncate(N_SUBS);
        } else {
            bench.extend(squad.iter().copied().filter(|p| !xi.contains(p)));
        }
        let same = xi == t.order && Some(keeper) == t.keeper;
        let sb = self.slot_balls();
        let delta = {
            let cx = self.cx();
            judge::xi_value(&cx, &xi, Some(keeper), &sb) - judge::xi_value(&cx, &t.order, t.keeper, &sb)
        };
        let you = if same { THEIRS } else { "your XI" };
        self.log(team, "xi", "after the toss", you, THEIRS, Some(delta));
        let pool = &self.pool;
        let t = &mut self.teams[team];
        t.players = xi.clone();
        t.order = xi;
        t.own_order = !same;
        t.keeper = Some(keeper);
        t.bench = bench;
        if !t.players.contains(&t.captain) {
            t.captain = py::max_by_key(t.players.iter().copied(), |p| pool[*p].bat_balls + pool[*p].bowl_balls)
                .expect("players");
        }
    }

    /// `impact_block`: who can go out, who can come in, and the computer's suggestion. batting: the innings the side
    /// is batting in (its batters at the crease can't go out).
    fn impact_block(&self, team: usize, batting: Option<&Innings>, sugg: &Option<Value>) -> Value {
        let t = &self.teams[team];
        let at_crease = batting.map(|i| [i.cards[i.striker].p, i.cards[i.non_striker].p]);
        let outs: Vec<Value> = t
            .players
            .iter()
            .filter(|p| Some(**p) != t.keeper && at_crease.is_none_or(|a| !a.contains(p)))
            .map(|p| Value::Object(self.pinfo(*p, None)))
            .collect();
        let ins: Vec<Value> = t.bench.iter().map(|p| Value::Object(self.pinfo(*p, None))).collect();
        let overseas = t.players.iter().filter(|p| self.pool[**p].overseas).count();
        json!({"outs": outs, "ins": ins, "max_overseas": t.max_overseas, "overseas_in_xi": overseas,
               "suggestion": sugg})
    }

    /// `manual_impact`: make the person's Impact Player substitution, if allowed. Batting: the new player takes the
    /// place of the one going out in the order still to come (or goes in next if that player has batted).
    fn manual_impact(
        &mut self,
        team: usize,
        choice: &Value,
        inn: Option<&mut Innings>,
        quota_left: Option<&mut Quota>,
        when: Option<&str>,
        index: Option<usize>,
    ) -> bool {
        let t = &self.teams[team];
        if !choice.is_object() || t.impact.is_some() {
            return false;
        }
        let named = |ps: &[Pid], k: &str| {
            let id = id_of(choice, k)?;
            ps.iter().copied().find(|p| self.pool[*p].id == id)
        };
        let (Some(out), Some(new)) = (named(&t.players, "out"), named(&t.bench, "in")) else {
            return false;
        };
        if Some(out) == t.keeper || !self.cx().sub_allowed(&t.players, t.max_overseas, new) {
            return false;
        }
        let batting = inn.as_ref().is_some_and(|i| i.bat == team);
        if let Some(i) = inn.as_ref().filter(|_| batting)
            && [i.striker, i.non_striker]
                .iter()
                .any(|c| i.cards[*c].p == out && !i.cards[*c].out)
        {
            return false;
        }
        let need = id_of(choice, "for")
            .filter(|n| !n.is_empty())
            .unwrap_or(if batting { "bat" } else { "bowl" });
        let when = when.map(String::from).unwrap_or_else(|| match &inn {
            Some(i) => format!("after {} overs", i.ball_str()),
            None => "innings break".into(),
        });
        let gain = py_float(choice.get("gain")).unwrap_or(0.0);
        let at: Option<&Scorebook> = inn.as_deref().map(|i| &**i);
        let t = &mut self.teams[team];
        apply_impact(&self.pool, t, (out, new), need, when, gain, at);
        t.order = replace(&t.order, out, new);
        let quota = match &inn {
            Some(i) => rain::quota(i.max_overs),
            None => self.fmt.quota().expect("a limited-overs format"),
        };
        if let Some(i) = inn.filter(|_| batting) {
            let next_in = i.next_in;
            let rem = i.cards[next_in..].iter().position(|c| c.p == out);
            match (rem, index) {
                (Some(k), None) => i.cards[next_in + k] = BatInns::new(new, 0),
                _ => {
                    let mut k = 0;
                    i.cards.retain(|c| {
                        k += 1;
                        k <= next_in || c.p != out
                    });
                    i.cards.insert(next_in + index.unwrap_or(0), BatInns::new(new, 0));
                }
            }
            for (k, c) in i.cards.iter_mut().enumerate() {
                c.pos = k as i64 + 1;
            }
        }
        if let Some(q) = quota_left {
            q.insert(new, quota);
            q.shift_remove(&out);
        }
        true
    }

    /// `ask_break_impact`: the innings break: the person's Impact Player call (the computer's suggestion is its own
    /// break swap).
    pub(crate) async fn ask_break_impact(&mut self, team: usize, need_bowl: bool, i1: &mut Innings) {
        if self.teams[team].impact.is_some() || self.teams[team].bench.is_empty() {
            return;
        }
        let need = if need_bowl { "bowl" } else { "bat" };
        let sb = self.slot_balls();
        let sugg = {
            let (cx, teams) = self.split();
            cx.best_break_swap(&mut teams[team], need_bowl, &sb)
                .map(|(gain, out, new)| {
                    json!({"out": cx.pool[out].id, "in": cx.pool[new].id, "gain": py::round(gain, 1), "for": need})
                })
        };
        let q = json!({"default": sugg, "moment": "innings break", "for": need,
                       "impact": self.impact_block(team, None, &sugg)});
        let mut ans = self.ask(team, "impact", q, Some(i1), false).await;
        let computer = self.sub_text(&sugg.unwrap_or(Value::Null));
        if ans.is_null() {
            self.impact_swap(team, need_bowl); // the computer's choice
            self.log(team, "impact", "innings break", &computer, &computer, None);
            return;
        }
        let mut done = false;
        if ans.is_object() && id_of(&ans, "in").is_some_and(|i| !i.is_empty()) {
            ans["for"] = need.into();
            done = self.manual_impact(team, &ans, None, None, Some("innings break"), None);
        }
        let you = if done { self.sub_text(&ans) } else { "wait".into() };
        self.log(team, "impact", "innings break", &you, &computer, None);
    }

    /// `_sub_text`: "New Player for Old Player", or "wait".
    fn sub_text(&self, s: &Value) -> String {
        let Some(new) = id_of(s, "in").filter(|i| !i.is_empty()) else {
            return "wait".into();
        };
        let name = |id: Option<&str>| {
            let Some(id) = id else { return "None".to_string() };
            let all: Vec<Pid> = [0, 1].iter().flat_map(|t| self.squad(*t)).collect();
            let p = all.iter().rev().find(|p| self.pool[**p].id == id);
            p.map_or(id.to_string(), |p| self.pool[*p].name.clone())
        };
        format!("{} for {}", name(Some(new)), name(id_of(s, "out")))
    }

    /// The pause after a match: both people see the result at once, each says when to go on.
    pub(crate) async fn ask_result(&mut self, card: &Value) {
        if !self.cap.any() {
            return;
        }
        let mut last = self.prev.pop().expect("an innings");
        let mut scores: Vec<String> = self.prev.iter().map(|i| self.score_line(i)).collect();
        scores.push(self.score_line(&last));
        let r = &card["result"];
        let q = json!({"result": r["text"], "winner": r["winner"], "pom": card["player_of_match"], "scores": scores});
        self.desk.set_last_card(card);
        let items = [0, 1]
            .into_iter()
            .filter(|t| self.cap.sides[*t])
            .map(|t| {
                let mut q = q.clone();
                if let Some(me) = &self.cap.man[t] {
                    q["mine"] = one_player::his_match(card, me);
                }
                (t, "result", q)
            })
            .collect();
        self.ask_all(items, Some(&mut last), true).await;
        for t in [0, 1] {
            // with no such pause, the match's last ball is still shown (webui/run.js)
            if self.cap.sides[t] {
                let balls = self.since(t, &last);
                self.desk.set_last_balls(&self.teams[t].name, balls);
            }
        }
        self.prev.push(last);
    }
}
