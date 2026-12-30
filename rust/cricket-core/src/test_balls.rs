//! A Test ball by ball for the person who captains a side (engine/test_balls.py): each ball batted or bowled, as in
//! limited overs. The bars question comes before an over (test_control.rs); from there the person can go down to the
//! balls (the answer {"until": "balls"}), and every ball of the innings then has its own question, the same one limited
//! overs asks (kind "ball" with no "unit"). The answers' "until":
//!
//! - none                       the next ball
//! - "over", "wicket", "key"    play on to there, then back to the balls
//! - "overs"                    the rest of the over is played out, then the bars before each over again
//! - "session", "day", "innings" as from the bars question, which is also where the match comes back to
//!
//! With no shot and no ball bowled (bars 5) each ball is rolled exactly as the computer's. Offered only when the other
//! side is the computer's. The roll itself is in test_match.rs (`dialled`, `ready_balls`).

use crate::ballmodel::{HandBall, Outcome};
use crate::captain::Pid;
use crate::control::Question;
use crate::data::Fmt;
use crate::decisions::{control_of, id_of};
use crate::drs;
use crate::look::look;
use crate::r#match::truthy;
use crate::py;
use crate::situation::{Shot, ball_of};
use crate::test_match::{TestInnings, TestMatch};
use serde_json::{Value, json};

/// Answers that end ball by ball (`LEAVE_BALLS`).
const LEAVE_BALLS: [&str; 4] = ["overs", "session", "day", "innings"];

/// How far to play before the next ball asked (`ball_pace`): "over", "wicket" or "key", from when it was said.
#[derive(Clone, Copy, Debug)]
pub(crate) enum BallPace {
    /// the overs bowled then
    Over(usize),
    /// the wickets down then
    Wicket(i64),
    Key,
}

impl<'d> TestMatch<'d> {
    /// `ball_mode`: is this side playing the innings ball by ball?
    pub(crate) fn ball_mode(&self, team: usize, inn: &TestInnings) -> bool {
        self.cap.by_ball[team] == Some(inn.number)
    }

    pub(crate) fn can_play_balls(&self, team: usize, inn: &TestInnings) -> bool {
        self.manual(team, "ball", Some(inn.number)) && !self.cap.sides[1 - team]
    }

    /// `set_ball_pace`: how far to play before the next ball question. None: the next ball.
    pub(crate) fn set_ball_pace(&mut self, team: usize, inn: &TestInnings, until: Option<&str>) {
        if let Some(u) = until.filter(|u| LEAVE_BALLS.contains(u)) {
            self.cap.by_ball[team] = None;
            self.set_pace(team, inn, Some(if u == "overs" { "over" } else { u }));
            return;
        }
        if until == Some("balls") && self.can_play_balls(team, inn) {
            self.cap.by_ball[team] = Some(inn.number);
            self.cap.pace[team] = None;
        }
        self.cap.ball_pace[team] = match until {
            Some("over") => Some(BallPace::Over(inn.overs.len())),
            Some("wicket") => Some(BallPace::Wicket(inn.wkts)),
            Some("key") => Some(BallPace::Key),
            _ => None,
        };
    }

    /// `ball_pause`: ball by ball: is the coming ball one the person plays?
    pub(crate) fn ball_pause(&self, team: usize, inn: &TestInnings) -> bool {
        self.ball_mode(team, inn)
            && self.manual(team, "ball", Some(inn.number))
            && match self.cap.ball_pace[team] {
                None => true,
                Some(BallPace::Over(n)) => inn.overs.len() != n,
                Some(BallPace::Wicket(n)) => inn.wkts != n,
                Some(BallPace::Key) => self.key_moment(inn),
            }
    }

    /// `ball_question`: the question limited overs asks before a ball, for a ball of a Test.
    fn ball_question(&mut self, team: usize, inn: &mut TestInnings, bowler: Pid, seq: &[String]) -> Value {
        let batting = team == inn.bat;
        let first = seq.is_empty();
        let mut q = self.bars_question(team, inn, Some(bowler));
        let (st, ns) = (inn.cards[inn.striker].p, inn.cards[inn.non_striker].p);
        let field = &self.teams[inn.bowl];
        let fielders: Vec<Pid> = field.players.iter().copied().filter(|p| *p != bowler).collect();
        for p in fielders.iter().copied().chain([st, ns, bowler]) {
            if !self.cap.looks.contains_key(&p) {
                let l = look(self.data, &self.pool[p]);
                self.cap.looks.insert(p, l);
            }
        }
        let looks = |p: Pid| self.cap.looks[&p].clone();
        q["reviews"] = drs::remaining(inn, Fmt::Test, team).into();
        q.as_object_mut().expect("an object").shift_remove("unit");
        q["striker"]["look"] = looks(st);
        q["non_striker"]["look"] = looks(ns);
        let (bp, base) = (&self.pool[bowler], self.base_of(bowler, inn.bat));
        let more = json!({
            "arm": bp.bowl_arm, "type": bp.bowl_type, "look": looks(bowler),
            "p_wide": py::round(self.model.p_wide(base, bp), 4), "control": control_of(bp.wide, bp.bowl[0].runs),
            "spell": inn.spell(&bp.name), "p_nb": py::round(base.noball * bp.noball, 4)});
        put(&mut q["bowler"], more);
        let field: Vec<Value> = fielders
            .iter()
            .map(|p| {
                let x = &self.pool[*p];
                json!({"id": x.id, "name": x.name, "keeper": Some(*p) == field.keeper, "look": looks(*p)})
            })
            .collect();
        // a change of bowler comes between overs; a side may declare after any ball (the bars question's own)
        let more = json!({
            "ball": py::modulo(inn.legal, 6) + 1, "this_over": seq, "delivery_n": inn.ball_log.len(),
            "can_change": q["can_change"] == true && first, "by_ball": true, "field": field});
        put(&mut q, more);
        if let Some(me) = &self.cap.man[team] {
            self.man_question(team, inn, me, &mut q);
        }
        if batting && self.desk.ready(&self.teams[team].name) {
            q["ready"] = inn.ready_balls(self, bowler);
        }
        q
    }

    /// `ball_turn`: before a ball: the person's shot or ball, if this side plays ball by ball. True: declared.
    pub(crate) async fn ball_turn(&mut self, inn: &mut TestInnings<'d>, bowler: Pid, seq: &[String]) -> bool {
        for team in [inn.bat, inn.bowl] {
            if !self.cap.sides[team] {
                continue;
            }
            let me = self.cap.man[team].clone();
            let asked = match &me {
                Some(me) => self.man_asked(team, inn, bowler, me),
                None => !std::mem::take(&mut self.cap.asked_first[team]) && self.ball_pause(team, inn),
            };
            if !asked {
                continue;
            }
            let ans = self.ask_ball(team, inn, bowler, seq).await;
            let declare = ans.get("declare").is_some_and(truthy);
            let may = me.is_none() || self.manual(team, "declare", Some(inn.number));
            if declare && team == inn.bat && inn.number < 4 && self.declare_on && may {
                let adv = self.declare_advice(inn, self.clock.left());
                let delta = self.delta(&adv, true, false);
                let when = inn.when(self);
                self.note(team, "declare", &when, "declare", "bat on", delta);
                return true;
            }
        }
        false
    }

    /// `drs.resolve`: the ball after a review, if there was an appeal the person might take further.
    pub(crate) async fn review(
        &mut self,
        inn: &mut TestInnings<'d>,
        shot: &mut Option<Shot>,
        bowled: &mut Option<(Value, HandBall)>,
        o: Outcome,
    ) -> Outcome {
        let roll = drs::Roll {
            book: inn,
            fmt: Fmt::Test,
            key: &self.key,
            logged: inn.ball_log.len(),
            sides: self.cap.sides,
            free_hit: false,
            super_over: false,
        };
        let Some(appeal) = roll.appeal(shot.as_mut(), bowled.as_mut(), &o) else {
            return o;
        };
        let team = self.teams[appeal.team].name.clone();
        let batter = &self.pool[inn.cards[inn.striker].p].name;
        let q = appeal.question(&roll, &team, batter, self.live(inn));
        let ans = self
            .desk
            .ask(vec![Question { team, q }])
            .await
            .pop()
            .unwrap_or(Value::Null);
        self.shown(Some(&mut *inn), &ans);
        appeal.ruling(&ans, inn, shot.as_mut(), bowled.as_mut(), o)
    }

    /// `ask_ball`
    pub(crate) async fn ask_ball(
        &mut self,
        team: usize,
        inn: &mut TestInnings<'d>,
        bowler: Pid,
        seq: &[String],
    ) -> Value {
        let q = self.ball_question(team, inn, bowler, seq);
        let ans = self.ask(team, "ball", q, Some(inn), true).await;
        self.set_bars(team, &ans);
        self.cap.shots[team] = Shot::from_answer(ans.get("shot")).filter(|_| team == inn.bat);
        self.cap.balls[team] = ball_of(ans.get("ball")).filter(|_| team == inn.bowl);
        drs::enable(self.cap.shots[team].as_mut().map(|s| &mut s.0), &ans);
        drs::enable(self.cap.balls[team].as_mut().map(|b| &mut b.0), &ans);
        match self.cap.man[team] {
            Some(_) => self.set_man_pace(team, inn, id_of(&ans, "until")),
            None => self.set_ball_pace(team, inn, id_of(&ans, "until")),
        }
        ans
    }
}

/// `dict.update`
pub(crate) fn put(to: &mut Value, from: Value) {
    if let (Value::Object(to), Value::Object(from)) = (to, from) {
        to.extend(from);
    }
}
