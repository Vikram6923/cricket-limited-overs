//! Playing a Test as one man of a side (engine/test_one_player.py): one_player.rs for the long game. He is asked only
//! for his own balls; the captain's plans and the key moments are the Test's own. Nothing here draws random numbers.

use crate::ballmodel::Outcome;
use crate::captain::Pid;
use crate::fielding::{self, Field};
use crate::one_player::{self, Plan, plan};
use crate::test_captain;
use crate::test_match::{TestInnings, TestMatch, bowl_type};
use serde_json::{Value, json};

/// his first balls, in or with the ball: always a key moment
const START: i64 = 12;
/// balls a new batter faces that the man bowling to him plays
const NEW_MAN: i64 = 6;
/// runs from a fifty or a hundred that make it one
const CLOSE: i64 = 6;
/// overs left in the match
const LAST: i64 = 8;
/// runs still needed
const CHASE: i64 = 15;
/// overs a ball is new for the plan
const NEW_BALL: i64 = 15;
/// the computer's captain declares at least this often an over: quick runs are wanted
const DECLARE_SOON: f64 = 0.02;
/// how far he may play on
const UNTIL: [&str; 7] = ["over", "wicket", "key", "big", "session", "day", "innings"];

/// How far one man plays on, and where the match stood when he said it (`man_pace`).
#[derive(Clone, Debug)]
pub(crate) struct ManPace {
    until: String,
    at: (i64, i64),
}

/// Where the match stands, as `until` counts it.
fn at(m: &TestMatch, inn: &TestInnings, until: &str) -> (i64, i64) {
    let c = &m.clock;
    match until {
        "over" => (inn.number, inn.overs.len() as i64),
        "wicket" => (inn.number, inn.wkts),
        "innings" => (inn.number, 0),
        "session" => (c.day, c.session()),
        "day" => (c.day, 0),
        _ => (0, 0),
    }
}

/// `bat_plan`: what the captain wants of the batter on strike.
fn bat_plan(m: &TestMatch, inn: &TestInnings) -> Plan {
    let (c, w, n) = (&m.clock, inn.wkts, inn.overs.len() as i64);
    if let Some(t) = inn.target {
        let (need, left) = (t - inn.runs, c.left().max(1));
        if need <= 20 {
            return plan("home", format!("{need} to win. Just be there at the end."), (2, 5));
        }
        if inn.mode == Some("save") {
            return plan(
                "save",
                format!("We are playing for the draw. {left} overs to bat out."),
                (1, 3),
            );
        }
        if need as f64 / left as f64 > 4.0 {
            return plan("chase", format!("{need} to win in {left} overs. We go for it."), (6, 8));
        }
        return plan(
            "steady",
            format!("{need} to win and {left} overs to get them. No hurry."),
            (3, 5),
        );
    }
    let declares =
        || test_captain::declare_prob(m.data, inn.number, inn.runs, inn.lead(), w, c.left(), false) >= DECLARE_SOON;
    if inn.number < 4 && m.declare_on && declares() {
        return plan("declare", "We declare soon. Quick runs now.", (6, 9));
    }
    if c.left_today() <= 5 {
        return plan(
            "stumps",
            format!("{} overs to stumps. Be there tomorrow.", c.left_today()),
            (1, 4),
        );
    }
    if n - inn.ball_start < NEW_BALL {
        return plan("new", "The ball is new. Leave what you can.", (2, 5));
    }
    if w >= 4 && inn.runs < 40 * w {
        return plan(
            "rebuild",
            format!("{w} down for {}. Build a stand, take all day.", inn.runs),
            (2, 5),
        );
    }
    plan("long", "Bat long. Wait for the bad ball and put it away.", (3, 5))
}

/// `bowl_plan`: what the captain wants of the man with the ball.
fn bowl_plan(m: &TestMatch, inn: &TestInnings) -> Plan {
    let n = inn.overs.len() as i64;
    if let Some(t) = inn.target {
        if inn.mode == Some("save") {
            let left = m.clock.left().max(1);
            return plan(
                "wicket",
                format!("They only want the draw. {} wickets in {left} overs.", 10 - inn.wkts),
                (6, 9),
            );
        }
        if t - inn.runs <= 60 {
            return plan(
                "tight",
                format!("Only {} to defend. Give them nothing.", t - inn.runs),
                (3, 5),
            );
        }
    }
    if inn.wkts >= 8 {
        return plan("tail", "The tail is in. Finish it.", (6, 8));
    }
    if n - inn.ball_start < NEW_BALL {
        return plan("new", "The ball is new. Make them play.", (5, 7));
    }
    if inn.pship.runs >= 70 {
        return plan(
            "wicket",
            format!("They have put on {}. Break this stand.", inn.pship.runs),
            (6, 8),
        );
    }
    plan("tight", "Be patient. The same spot, ball after ball.", (3, 5))
}

impl<'d> TestMatch<'d> {
    /// `key_moment`: is the coming ball, his own, one of his key moments? big: only the ones that decide something.
    fn his_key_moment(&self, team: usize, inn: &TestInnings, me: &str, big: bool) -> bool {
        let k = if big { 2 } else { 1 };
        let left = self.clock.left();
        if left <= LAST / k || inn.target.is_some_and(|t| t - inn.runs <= CHASE / k) {
            // a match already decided has none
            let ch = self.three_chances(inn, left);
            let most = ch.as_array().into_iter().flatten().filter_map(Value::as_f64);
            if ch.is_null() || most.fold(0.0, f64::max) < 0.95 {
                return true;
            }
        }
        let new = |c: usize| !big && inn.cards[c].balls < NEW_MAN;
        if inn.bat == team {
            let c = &inn.cards[inn.striker];
            let near = if big { 4 } else { CLOSE };
            let to_go = (-c.runs).rem_euclid(50);
            return c.balls < START / k || (c.runs >= 40 && 0 < to_go && to_go <= near) || new(inn.non_striker);
        }
        let (f, streak) = one_player::spell_of(&self.pool, inn, me);
        f.is_none_or(|(balls, wkts)| balls < START / k || wkts == 4) || streak || new(inn.striker)
    }

    /// `man_asked`: is the coming ball his, and one he stops at?
    pub(crate) fn man_asked(&mut self, team: usize, inn: &TestInnings, bowler: Pid, me: &str) -> bool {
        let Some(batting) = one_player::whose(&self.pool, inn, team, bowler, me) else {
            return false;
        };
        let p = if batting {
            bat_plan(self, inn)
        } else {
            bowl_plan(self, inn)
        };
        let now = one_player::told(inn, &self.key, batting, bowler, inn.ball_log.len(), &p);
        self.desk.tell(&self.teams[team].name, now);
        if !self.manual(team, "ball", Some(inn.number)) {
            return false;
        }
        match &self.cap.man_pace[team] {
            None => true,
            Some(pc) if pc.until == "key" || pc.until == "big" => self.his_key_moment(team, inn, me, pc.until == "big"),
            Some(pc) => at(self, inn, &pc.until) != pc.at,
        }
    }

    pub(crate) fn set_man_pace(&mut self, team: usize, inn: &TestInnings, until: Option<&str>) {
        self.cap.man_pace[team] = until.filter(|u| UNTIL.contains(u)).map(|u| ManPace {
            until: u.into(),
            at: at(self, inn, u),
        });
    }

    /// `man_question`: the ball's question as he gets it: with who he is and the captain's plan; to declare is the
    /// captain's.
    pub(crate) fn man_question(&self, team: usize, inn: &TestInnings, me: &str, q: &mut Value) {
        q["you"] = one_player::extra(me, &self.desk.told_now(&self.teams[team].name));
        q["can_change"] = false.into();
        if !self.manual(team, "declare", Some(inn.number)) {
            q["can_declare"] = false.into();
            q["advice"] = Value::Null;
        }
    }

    /// `fielding.field`: the ball's outcome after the hands of the one man of the fielding side, if a chance came to
    /// him.
    pub(crate) async fn field(&mut self, inn: &mut TestInnings<'d>, bowler: Pid, wkt: f64, o: Outcome) -> Outcome {
        let team = inn.bowl;
        let Some(me) = self.cap.man[team].clone() else { return o };
        // to the end of the innings, the session or the day: the computer takes his catches as well (`played_on`)
        let on = self.cap.man_pace[team].as_ref().is_some_and(|pc| {
            ["innings", "session", "day"].contains(&pc.until.as_str()) && at(self, inn, &pc.until) == pc.at
        });
        if on || !fielding::fields(&self.pool, &self.teams[team], bowler, &me) {
            return o;
        }
        if !self.manual(team, "catch", Some(inn.number)) {
            return o;
        }
        let chance = Field {
            pool: &self.pool,
            team: &self.teams[team],
            book: inn,
            bowler,
            me: &me,
            key: &self.key,
            rng: &self.rng,
            mix: self.model.mix("all", bowl_type(&self.pool[bowler])),
            wkt,
            free_hit: false,
        }
        .chance(
            &o,
            (
                self.pool[inn.cards[inn.striker].p].bat[0].wkt,
                self.pool[bowler].bowl[0].wkt,
            ),
        );
        let Some((rng, q)) = chance else { return o };
        let ans = self.ask(team, "catch", q, Some(&mut *inn), true).await;
        let needed = inn.target.map(|t| t - inn.runs);
        fielding::hands(&self.pool, &self.teams[team], inn, bowler, &me, (rng, ans), o, needed)
    }

    /// What the result's pause carries for one man besides the result.
    pub(crate) fn his_result(&self, team: usize, card: &Value) -> Value {
        match &self.cap.man[team] {
            Some(me) => json!({"mine": one_player::his_match(card, me)}),
            None => json!({}),
        }
    }
}
