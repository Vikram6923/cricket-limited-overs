//! A Test match (engine/test_match.py): days of three sessions counted in overs, up to four innings, the follow-on,
//! declarations, the new ball, bowling by spells, weather, injuries, the last hour, and the result.
//!
//! The scorecard is scorebook.rs, the ball ballmodel.rs, the ratings data.rs: all shared with limited overs. A person's
//! decisions are in test_control.rs; like a limited-overs match this is an `async fn` only so that it can wait for them.

use crate::ballmodel::{BallModel, Hand, Outcome};
use crate::boundaries;
use crate::captain::{Pid, choose_keeper};
use crate::conditions;
use crate::control::{ControlSpec, Desk, Run};
use crate::data::{BaselineRates, Data, Fmt, Player};
use crate::fielding;
use crate::r#match::{PitchSpec, SelectCtx, Team, TeamSpec, make_team};
use crate::py;
use crate::pymath;
use crate::pyrand::PyRandom;
use crate::ready::{HandBalls, Unlogged};
use crate::scorebook::{BatInns, ByMan, How, Scorebook, impact_of, put_by_team, put_impact};
use crate::situation::{Mult, NORMAL_BARS, Shot, Situation, Stroke};
use crate::test_captain::{self, Bowling, Loose};
use crate::test_conditions::{self, Lost};
use crate::test_control::TestCaptaincy;
use crate::test_situation::{Cell, TestSituation, tail_role};
use crate::test_tables::Injuries;
use crate::test_wdl::{self, Wdl};
use indexmap::IndexMap;
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::ops::{Deref, DerefMut};

pub(crate) const PHASE: &str = "all";
/// the phase a Test's balls are logged and shown under
pub(crate) const LOG_PHASE: &str = "middle";
/// overs lost at a change of innings (the playing conditions; not a fitted number)
pub(crate) const CHANGE_OVERS: i64 = 2;
const BREAKS: [&str; 3] = ["Lunch", "Tea", "Stumps"];

// ------------------------------------------------------------------------------------------------ the spec

fn yes() -> bool {
    true
}

fn default_year() -> i64 {
    2025
}

/// The factors on an early year's baseline: the year's own (true), none (false), or these.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(untagged)]
pub enum EraSpec {
    On(bool),
    These {
        runs: f64,
        wkt: f64,
        #[serde(default)]
        day_overs: Option<i64>,
    },
}

impl Default for EraSpec {
    fn default() -> Self {
        EraSpec::On(true)
    }
}

/// `simulate_match`'s arguments for a Test (`TestMatch.__init__`).
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TestSpec {
    pub team_a: TeamSpec,
    pub team_b: TeamSpec,
    pub fmt: String,
    #[serde(default)]
    pub comp: Option<String>,
    #[serde(default = "default_year")]
    pub year: i64,
    #[serde(default)]
    pub venue: Option<String>,
    pub seed: i64,
    /// "a" | "b": who wins the toss
    #[serde(default)]
    pub toss: Option<String>,
    #[serde(default)]
    pub decision: Option<String>,
    #[serde(default)]
    pub days: Option<i64>,
    #[serde(default)]
    pub day_overs: Option<i64>,
    #[serde(default)]
    pub pitch: Option<PitchSpec>,
    #[serde(default = "yes")]
    pub use_situation: bool,
    #[serde(default = "yes")]
    pub use_venue: bool,
    #[serde(default = "yes")]
    pub use_pitch: bool,
    #[serde(default = "yes")]
    pub use_spin: bool,
    /// false: nobody declares
    #[serde(default = "yes")]
    pub declare: bool,
    /// always / never enforced when on offer; none: the captain's choice
    #[serde(default)]
    pub follow_on: Option<bool>,
    #[serde(default = "yes")]
    pub nightwatchman: bool,
    /// the country whose ground it is (none: looked up from the venue)
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default = "yes")]
    pub use_weather: bool,
    #[serde(default = "yes")]
    pub use_home: bool,
    #[serde(default = "yes")]
    pub use_wdl: bool,
    /// the sides people captain, by team name
    #[serde(default)]
    pub control: Option<IndexMap<String, Option<ControlSpec>>>,
    /// team name -> "expert" | "average" | "easy" for computer captains
    #[serde(default)]
    pub skill: Option<IndexMap<String, String>>,
    #[serde(default)]
    pub era: EraSpec,
    #[serde(default = "yes")]
    pub use_matchups: bool,
    #[serde(default = "yes")]
    pub use_tail: bool,
    /// a pink-ball Test
    #[serde(default)]
    pub day_night: bool,
    /// played to a finish, with no declarations
    #[serde(default)]
    pub timeless: bool,
    /// false: the last hour is always played out
    #[serde(default = "yes")]
    pub last_hour: bool,
    #[serde(default = "yes")]
    pub injuries: bool,
    /// each side's first innings is closed after this many overs (two-day cricket)
    #[serde(default)]
    pub first_overs: Option<i64>,
}

// ------------------------------------------------------------------------------------------------ the clock

/// `Clock`: the match's time, in overs. `used` counts today's overs gone, bowled or lost.
#[derive(Clone, Copy, Debug)]
pub struct Clock {
    pub days: i64,
    pub day_overs: i64,
    pub day: i64,
    pub used: i64,
}

impl Clock {
    fn new(days: i64, day_overs: i64) -> Clock {
        Clock {
            days,
            day_overs,
            day: 1,
            used: 0,
        }
    }

    fn session_overs(&self) -> f64 {
        self.day_overs as f64 / 3.0
    }

    /// Overs left in the match.
    pub fn left(&self) -> i64 {
        if self.day > self.days {
            0
        } else {
            (self.days - self.day) * self.day_overs + self.day_overs - self.used
        }
    }

    pub fn left_today(&self) -> i64 {
        self.day_overs - self.used
    }

    pub fn session(&self) -> i64 {
        (py::floordiv_f(self.used as f64, self.session_overs()) as i64).min(2) + 1
    }

    /// `spend`: n overs of today go by. Returns the intervals reached: (0 lunch | 1 tea | 2 stumps, day).
    fn spend(&mut self, n: i64) -> Vec<(usize, i64)> {
        let (before, day) = (self.used, self.day);
        self.used = (self.used + n).min(self.day_overs);
        let mut out: Vec<(usize, i64)> = (0..2)
            .filter(|k| {
                let at = (k + 1) as f64 * self.session_overs();
                (before as f64) < at && at <= self.used as f64 && self.used < self.day_overs
            })
            .map(|k| (k, day))
            .collect();
        if self.used >= self.day_overs {
            out.push((2, day));
            (self.day, self.used) = (day + 1, 0);
        }
        out
    }
}

// ------------------------------------------------------------------------------------------------ the innings

/// `TestInnings`: no over limit; it ends all out, declared, with the target reached, or when time is up.
pub struct TestInnings<'d> {
    book: Scorebook,
    pub label: String,
    /// (place in the order, card) of batters retired hurt, until they go back to the card at the end
    retired: Vec<(usize, BatInns)>,
    absent_hurt: Vec<String>,
    pub target: Option<i64>,
    follow_on: bool,
    /// the batting side's lead before this innings
    pub(crate) lead0: i64,
    pub declared: bool,
    /// "all out" | "declared" | "target" | "time"
    pub ended: Option<&'static str>,
    /// the over at which the ball in use was new
    pub(crate) ball_start: i64,
    /// a fielding side's bowlers: name -> type
    bowl_types: IndexMap<String, Option<String>>,
    pub(crate) bowling: Bowling<'d>,
    /// last innings: "chase" | "steady" | "save"
    pub(crate) mode: Option<&'static str>,
    nightwatchmen: Vec<String>,
    /// deliveries, for a person's field replay
    pub(crate) ball_log: Vec<Value>,
    pub(crate) unlogged: Option<Unlogged>,
    /// the over log's symbol of the last ball
    pub(crate) last_sym: String,
    by_hand: HandBalls,
}

impl Deref for TestInnings<'_> {
    type Target = Scorebook;

    fn deref(&self) -> &Scorebook {
        &self.book
    }
}

impl DerefMut for TestInnings<'_> {
    fn deref_mut(&mut self) -> &mut Scorebook {
        &mut self.book
    }
}

pub(crate) fn bowl_type(p: &Player) -> &str {
    p.bowl_type.as_deref().filter(|t| !t.is_empty()).unwrap_or("unknown")
}

fn plural(n: i64) -> &'static str {
    if n == 1 { "" } else { "s" }
}

impl<'d> TestInnings<'d> {
    fn new(m: &TestMatch<'d>, bat: usize, bowl: usize, number: i64, target: Option<i64>, follow_on: bool) -> Self {
        let (bt, ft) = (&m.teams[bat], &m.teams[bowl]);
        let (fit, out): (Vec<Pid>, Vec<Pid>) = bt.order.iter().partition(|p| !m.absent.contains(p));
        let mut bowling = Bowling::new(m.data, &m.pool, &ft.players, ft.keeper);
        for p in ft.players.iter().filter(|p| m.absent.contains(p)) {
            bowling.swap(&m.pool, *p, None);
        }
        let nth = m.innings.iter().filter(|i| i.bat == bat).count();
        TestInnings {
            book: Scorebook::new(bat, bowl, number, &fit),
            label: format!(
                "{} {} innings{}",
                bt.name,
                if nth == 0 { "1st" } else { "2nd" },
                if follow_on { " (following on)" } else { "" }
            ),
            retired: Vec::new(),
            absent_hurt: out.iter().map(|p| m.pool[*p].name.clone()).collect(),
            target,
            follow_on,
            lead0: m.total(bat) - m.total(bowl),
            declared: false,
            ended: None,
            ball_start: 0,
            bowl_types: ft
                .players
                .iter()
                .map(|p| (m.pool[*p].name.clone(), m.pool[*p].bowl_type.clone()))
                .collect(),
            bowling,
            mode: None,
            nightwatchmen: Vec::new(),
            ball_log: Vec::new(),
            unlogged: None,
            last_sym: String::new(),
            by_hand: HandBalls::default(),
        }
    }

    // -------------------------------------------------------------------------------------- helpers

    pub fn lead(&self) -> i64 {
        self.lead0 + self.runs
    }

    /// `event`: an event of the innings, with the day and session it is now (unless given).
    fn event_at(&mut self, clock: &Clock, text: String, kind: &str, data: &[(&str, Value)]) {
        self.book.stamp = Some((clock.day, clock.session()));
        self.book.event(text, kind, data);
    }

    fn not_out(&self, pool: &[Player]) -> String {
        [self.striker, self.non_striker]
            .iter()
            .map(|c| &self.cards[*c])
            .filter(|c| c.batted && !c.out)
            .map(|c| format!("{} {}* ({}b)", pool[c.p].name, c.runs, c.balls))
            .collect::<Vec<_>>()
            .join(", ")
    }

    /// `x`: the state the win / draw / loss table reads: the batting side's lead, or in the last innings minus the
    /// runs still needed.
    pub(crate) fn x(&self) -> i64 {
        match self.target {
            Some(t) => self.runs - t,
            None => self.lead0 + self.runs,
        }
    }

    /// `margin_text`: "lead by 120" / "trail by 45" / "need 88 more".
    pub(crate) fn margin_text(&self) -> String {
        if let Some(t) = self.target {
            return format!("need {} more", (t - self.runs).max(0));
        }
        let d = self.lead();
        if self.number == 1 {
            String::new()
        } else if d == 0 {
            "scores level".into()
        } else if d > 0 {
            format!("lead by {d}")
        } else {
            format!("trail by {}", -d)
        }
    }

    fn end(&mut self, how: &'static str) {
        self.ended = Some(how);
        self.done = true;
    }

    // -------------------------------------------------------------------------------------- play

    async fn play(&mut self, m: &mut TestMatch<'d>) {
        while !self.done {
            m.lose_time(self);
            if m.clock.left() <= 0 || m.agreed_draw(self) {
                self.ended = Some("time");
                break;
            }
            if m.cap.any() && m.over_start(self).await {
                // a person declares before the over
                self.declare_event(m);
                self.declared = true;
                self.end("declared");
                break;
            }
            if self.play_over(m).await {
                // a person, ball by ball, declared before its first ball
                self.declare_event(m);
                self.declared = true;
                self.end("declared");
                break;
            }
            if !self.done {
                if py::modulo(self.legal, 6) == 0 {
                    self.swap_ends();
                }
                if let Some(n) = m.first_overs.filter(|_| self.number <= 2) {
                    // nobody gives away overs he is sure of
                    if self.overs.len() as i64 >= n {
                        self.overs_up(m, n);
                        self.declared = true;
                        self.end("declared");
                    }
                } else if self.number < 4 && m.declare_on && self.declaration(m).await {
                    self.declared = true;
                    self.end("declared");
                }
            }
            let breaks = m.clock.spend(1);
            m.over_done(self, breaks);
        }
        self.done = true;
        while let Some((i, c)) = self.retired.pop() {
            self.put_back(i, c); // the retired hurt go back to their places on the card
        }
        self.renumber();
        let ended = self.ended.expect("how it ended");
        let how = match ended {
            "declared" => "declared at ",
            "all out" => "all out for ",
            _ => "",
        };
        let score = if ended == "all out" {
            self.runs.to_string()
        } else {
            self.score_str()
        };
        let mut text = format!(
            "End of innings: {} {how}{score} ({} ov)",
            m.teams[self.bat].name,
            self.over_str()
        );
        let left = self.not_out(&m.pool);
        if !left.is_empty() {
            text = format!("{text} - {left}");
        }
        self.event_at(&m.clock, text, "end_of_innings", &[]);
    }

    /// `take_new_ball`: the new ball is available before over n: is it taken?
    async fn take_new_ball(&mut self, m: &mut TestMatch<'d>, n: i64) -> bool {
        let last = &self.overs[self.overs.len().saturating_sub(2)..];
        let spin = last
            .iter()
            .filter(|o| {
                let t = o["bowler"].as_str().and_then(|b| self.bowl_types.get(b));
                t.is_some_and(|t| t.as_deref() == Some("spin"))
            })
            .count();
        let waited = n - self.ball_start - test_captain::NEW_BALL_OVERS;
        let call = test_captain::take_new_ball(m.data, &mut m.crng, spin, waited);
        if m.cap.any() {
            m.ask_new_ball(self, n, call).await
        } else {
            call
        }
    }

    fn cell(&self, m: &TestMatch, left: i64) -> Cell {
        match self.target {
            None => m.sit.cell(self.number, self.wkts, self.lead0 + self.runs),
            Some(t) => m.sit.last_cell(self.wkts, t - self.runs, left),
        }
    }

    /// `situation`: the multipliers of the situation for the coming ball, before a person's bars.
    fn situation(&self, m: &TestMatch, bowler: Pid) -> Mult {
        if !m.use_situation {
            return Mult::default();
        }
        let (a, b) = (&self.cards[self.striker], &self.cards[self.non_striker]);
        let btype = bowl_type(&m.pool[bowler]);
        let age = self.overs.len() as i64 - self.ball_start;
        let cell = self.cell(m, m.clock.left());
        let mut mult = m.sit.multipliers(cell, a.balls, btype, m.overs_bowled, age);
        if m.use_matchups {
            mult = m
                .sit
                .with_matchup(mult, m.pool[a.p].bat_hand.as_deref(), &m.pool[bowler]);
        }
        if m.use_tail && self.wkts >= m.tail_wkts && m.farms(self) {
            let role = tail_role(m.sit.tail, a.pos, b.pos, self.wkts);
            mult = m.sit.with_tail(mult, role, self.wkts, py::modulo(self.legal, 6));
        }
        mult
    }

    /// The multipliers with a person's bars (5 and 5: nothing changes) and the shot played. by_hand: the ball was bowled
    /// by hand, and is the plan itself.
    pub(crate) fn dialled(&self, m: &TestMatch, bowler: Pid, sit: Mult, shot: Option<&Stroke>, by_hand: bool) -> Mult {
        if !m.cap.any() {
            return sit;
        }
        let (mut bb, mut wb) = m.bars_for(self, bowler);
        if let Some(s) = shot {
            bb = s.bars();
        }
        if by_hand {
            wb = NORMAL_BARS;
        }
        let sit = m.sit.with_bars(sit, bb, wb);
        shot.map_or(sit, |s| Situation::with_shot(&sit, s.quality()))
    }

    /// `ready_balls`: the coming ball for every shot, for the 3D view.
    pub(crate) fn ready_balls(&self, m: &TestMatch, bowler: Pid) -> Value {
        let sit = self.situation(m, bowler);
        let base = m.base_of(bowler, self.bat);
        let (st, bp) = (&m.pool[self.cards[self.striker].p], &m.pool[bowler]);
        let venue = m.venue.as_deref();
        self.scene(m, bowler).ready_balls(&m.rng, venue, |rng, shot| {
            let sit = self.dialled(m, bowler, sit, Some(shot), false);
            let hand = Hand::of(Some(shot), None);
            let o = m
                .model
                .delivery(rng, base, st, bp, PHASE, bowl_type(bp), &sit, false, hand.as_ref());
            self.live_ball(m).ahead(o, shot)
        })
    }

    /// The ball being played, for what this ground makes of it.
    fn live_ball<'a>(&self, m: &'a TestMatch) -> boundaries::Live<'a> {
        boundaries::Live {
            venue: m.venue.as_deref(),
            needed: self.target.map(|t| t - self.runs),
            free_hit: false,
            left_handed: m.pool[self.cards[self.striker].p].bat_hand.as_deref() == Some("left"),
        }
    }

    /// One over. True: nothing was bowled, the person declared at its first ball (declared after that, the over is
    /// closed where it stands).
    async fn play_over(&mut self, m: &mut TestMatch<'d>) -> bool {
        let n = self.overs.len() as i64;
        self.book.over_from = Some(self.book.runs);
        self.by_hand.new_over();
        let (day, session) = (m.clock.day, m.clock.session());
        self.book.stamp = Some((day, session));
        if n - self.ball_start >= test_captain::NEW_BALL_OVERS && self.take_new_ball(m, n).await {
            self.ball_start = n;
            self.event_at(&m.clock, "New ball taken".into(), "new_ball", &[]);
        }
        let due = n >= test_captain::NEW_BALL_OVERS && n - self.ball_start < 2;
        let age = n - self.ball_start;
        let mut bowler = {
            let loose = m.loose[self.bowl].as_mut();
            self.bowling
                .pick(&mut m.crng, loose, n, age, m.overs_bowled, due, m.sit.t)
        };
        if m.cap.any() {
            bowler = m.over_bowler(self, n, bowler, due).await;
        }
        m.trace_over(self, n, bowler);
        let f = self.fig(bowler).clone();
        let base = *m.base_of(bowler, self.bat);
        let left = m.clock.left();
        if let Some(t) = self.target {
            let mode = m.sit.mode(self.wkts, t - self.runs, left);
            if mode == "save" && self.mode != Some("save") {
                let text = format!(
                    "{} are batting for the draw: {} needed with {left} overs left",
                    m.teams[self.bat].name,
                    t - self.runs
                );
                self.event_at(&m.clock, text, "mode", &[]);
            }
            self.mode = Some(mode);
        }
        let (runs0, wkts0) = (self.runs, self.wkts);
        let mut balls = 0;
        let mut seq: Vec<String> = Vec::new();
        // the batting side's chances now (time lost before this over is nobody's doing)
        let mut v = m
            .wdl
            .map_or(0.0, |w| w.value(self.number, self.wkts, self.x(), left as f64));
        while balls < 6 && !self.done {
            // a person playing ball by ball: the shot played, or the ball bowled
            let (mut shot, mut bowled) = (None, None);
            if m.cap.any() {
                if m.ball_turn(self, bowler, &seq).await {
                    if seq.is_empty() {
                        return true;
                    }
                    self.declare_event(m); // declared part-way: the over closes as it does when all out
                    self.declared = true;
                    self.end("declared");
                    break;
                }
                shot = m.cap.shots[self.bat].take();
                bowled = m.cap.balls[self.bowl].take();
            }
            let striker = self.striker;
            let sp = self.cards[striker].p;
            let stroke = shot.as_ref().map(Shot::stroke);
            let mult = self.situation(m, bowler);
            let mult = self.dialled(m, bowler, mult, stroke.as_ref(), bowled.is_some());
            let ball = bowled.as_ref().and_then(|b| {
                let (bat, bowl) = (&m.pool[sp], &m.pool[bowler]);
                let guess = shot.as_ref().and_then(|s| s.text("guess"));
                self.by_hand
                    .ready(m.data.ball_table(Fmt::Test), &b.1, bat, bowl, PHASE, guess)
            });
            let hand = Hand::of(stroke.as_ref(), ball);
            let o = m.model.delivery(
                &mut m.rng,
                &base,
                &m.pool[sp],
                &m.pool[bowler],
                PHASE,
                bowl_type(&m.pool[bowler]),
                &mult,
                false,
                hand.as_ref(),
            );
            let played = stroke.as_ref().map(|s| (s, shot.as_ref().and_then(Shot::angle)));
            let mut o = self.live_ball(m).settle(o, played, bowled.as_ref().map(|b| &b.1));
            if m.cap.any() {
                o = m.review(self, &mut shot, &mut bowled, o).await;
                o = m.field(self, bowler, base.wkt, o).await;
                self.unlogged = Some(Unlogged {
                    o,
                    bowler,
                    ph: LOG_PHASE,
                    striker,
                    non_striker: self.non_striker,
                    free_hit: false,
                    legal_before: self.legal,
                    shot,
                    bowled: bowled.map(|b| b.0),
                });
            }
            if o.legal {
                balls += 1;
                self.legal += 1;
                let (ib, iw) = (m.pool[sp].bat[0], m.pool[bowler].bowl[0]);
                let f = self.fig(bowler);
                f.exp_runs += base.runs * ib.runs * iw.runs + base.wide + base.noball;
                f.exp_wkts += base.wkt * ib.wkt * iw.wkt;
            }
            self.apply(m, o, bowler, &mut seq).await;
            self.flush(m);
            fielding::tell(&m.pool, &mut self.book);
            if self.target.is_some_and(|t| self.runs >= t) {
                self.end("target");
            } else if self.done {
                self.ended = Some("all out"); // `next_batter` found nobody left
            } else if o.legal
                && let Some(inj) = m.inj
            {
                m.to_retire -= 1.0;
                if m.to_retire <= 0.0 && o.wicket.is_empty() && (striker == self.striker || striker == self.non_striker)
                {
                    m.to_retire = m.gap(inj.retire.per_ball);
                    self.retire_hurt(m, striker);
                }
            }
            if let Some(w) = m.wdl {
                // each ball moves the chances; the move goes to the striker and against the bowler. The ball that ends
                // the innings is worth what it leads to: settled when that is known (`TestMatch::settle`)
                if self.done {
                    m.pending = Some((sp, bowler, v));
                } else {
                    let v2 = w.value(self.number, self.wkts, self.x(), left as f64 - balls as f64 / 6.0);
                    m.credit(self.bat, sp, bowler, v2 - v);
                    v = v2;
                }
            }
        }
        let now = self.fig(bowler);
        if balls == 6 && now.runs == f.runs {
            now.maidens += 1;
        }
        let (de_runs, de_wkts) = (
            (now.runs - f.runs) as f64 - (now.exp_runs - f.exp_runs),
            (now.wkts - f.wkts) as f64 - (now.exp_wkts - f.exp_wkts),
        );
        self.bowling.record(bowler, n, de_runs, de_wkts);
        let mut over = json!({"over": n + 1, "bowler": m.pool[bowler].name, "runs": self.runs - runs0,
                              "wkts": self.wkts - wkts0, "total": self.runs, "wickets": self.wkts, "balls": seq,
                              "day": day, "session": session, "left": left - 1});
        if let Some(mode) = self.mode {
            over["mode"] = mode.into();
        }
        if m.wdl.is_some() && !self.done {
            over["wdl"] = m.chances(self, left - 1);
        }
        self.overs.push(over);
        false
    }

    /// Book one delivery (`Scorebook.apply`), with who comes in after a wicket.
    async fn apply(&mut self, m: &mut TestMatch<'d>, o: Outcome, bowler: Pid, seq: &mut Vec<String>) {
        let striker = self.cards[self.striker].p;
        self.book.apply(&m.pool, &o, bowler, seq);
        if self.unlogged.is_some() {
            self.last_sym = seq.last().cloned().unwrap_or_default();
        }
        if !o.wicket.is_empty() {
            let team = &m.teams[self.bowl];
            let out = self.book.wicket(&m.pool, team, &mut m.rng, &o, bowler);
            let new = self.next_batter(m, out.card).await;
            self.book.wicket_event(&m.pool, &o, bowler, &out, new);
        }
        m.trace_ball(self, striker, bowler, o);
    }

    // -------------------------------------------------------------------------------------- hurt

    /// Take a card off the innings: the indexes that point past it move down.
    fn take_off(&mut self, i: usize) -> BatInns {
        let c = self.cards.remove(i);
        let b = &mut self.book;
        for k in [&mut b.striker, &mut b.non_striker, &mut b.pship.a, &mut b.pship.b] {
            if *k > i {
                *k -= 1;
            }
        }
        c
    }

    /// Put a card back at its place: the indexes from there on move up.
    fn put_back(&mut self, i: usize, c: BatInns) {
        self.cards.insert(i, c);
        let b = &mut self.book;
        for k in [&mut b.striker, &mut b.non_striker, &mut b.pship.a, &mut b.pship.b] {
            if *k >= i {
                *k += 1;
            }
        }
    }

    /// `retire_hurt`: this batter is hurt and goes off; he does not bat again in the innings. The next man comes in, or
    /// the innings is over.
    fn retire_hurt(&mut self, m: &mut TestMatch<'d>, i: usize) {
        let inj = m.inj.expect("the injury table");
        let c = &mut self.cards[i];
        c.how = Some(How {
            kind: "retired_hurt",
            bowler: None,
            bowler_id: None,
            fielder: None,
            fielder_id: None,
            text: "retired hurt".into(),
        });
        let (p, runs, balls) = (c.p, c.runs, c.balls);
        let id = m.pool[p].id.clone();
        let text = format!("{} retires hurt on {runs} ({balls}b)", m.pool[p].name);
        self.event_at(&m.clock, text, "retired_hurt", &[("player_id", id.into())]);
        self.close_partnership(&m.pool);
        let striking = i == self.striker;
        let card = self.take_off(i);
        self.next_in -= 1;
        let plays_on = m.irng.random() < inj.retire.plays_on;
        m.hurt(self, self.bat, p, plays_on);
        if self.next_in >= self.cards.len() {
            // nobody left: he stays at his end on the card (Python still points at him)
            self.cards.insert(i, card);
            let b = &mut self.book;
            let other = if striking { &mut b.non_striker } else { &mut b.striker };
            if *other >= i {
                *other += 1;
            }
            if striking {
                b.striker = i;
            } else {
                b.non_striker = i;
            }
            self.new_partnership();
            self.end("all out");
            return;
        }
        self.retired.push((i, card));
        let j = self.next_in;
        let new = self.bring_in_for(j, striking);
        let np = &m.pool[self.cards[new].p];
        let (text, id) = (format!("{} comes in", np.name), np.id.clone());
        self.event_at(&m.clock, text, "new_batter", &[("player_id", id.into())]);
    }

    // -------------------------------------------------------------------------------------- the captain's calls

    async fn declaration(&mut self, m: &mut TestMatch<'d>) -> bool {
        let nineties = self.nineties();
        let left = m.clock.left() - 1;
        let p = test_captain::declare_prob(m.data, self.number, self.runs, self.lead(), self.wkts, left, nineties);
        let mut call = p > 0.0 && m.crng.random() < p;
        if let Some(l) = m.loose[self.bat].as_mut().filter(|_| p > 0.0) {
            // a weaker captain: his own reading, his own stream (Python draws the call before the reading)
            let u = l.rng.random();
            call = u < l.prob(self.number, p);
        }
        if m.cap.sides[self.bat] {
            call = m.ask_declare(self, call, left, false).await;
        }
        if call {
            self.declare_event(m);
        }
        call
    }

    /// Is a batter at the crease in the nineties?
    pub(crate) fn nineties(&self) -> bool {
        [self.striker, self.non_striker]
            .iter()
            .any(|c| py::modulo(self.cards[*c].runs, 100) >= 90)
    }

    fn declare_event(&mut self, m: &TestMatch) {
        let captain = &m.pool[m.teams[self.bat].captain].name;
        let mut text = format!("{captain} declares at {}", self.score_str());
        let margin = self.margin_text();
        if !margin.is_empty() {
            text = format!("{text}, {margin}");
        }
        self.event_at(&m.clock, text, "declaration", &[]);
    }

    /// The innings is closed by the competition's rule, not by the captain.
    fn overs_up(&mut self, m: &TestMatch, n: i64) {
        let mut text = format!(
            "The {n} overs are up: {} close at {}",
            m.teams[self.bat].name,
            self.score_str()
        );
        let margin = self.margin_text();
        if !margin.is_empty() {
            text = format!("{text}, {margin}");
        }
        self.event_at(&m.clock, text, "declaration", &[]);
    }

    /// `next_batter`: end the innings, or bring in who comes next.
    async fn next_batter(&mut self, m: &mut TestMatch<'d>, out: usize) -> Option<usize> {
        if self.wkts >= 10 || self.next_in >= self.cards.len() {
            self.done = true;
        }
        if self.done || self.target.is_some_and(|t| self.runs >= t) {
            self.new_partnership();
            return None;
        }
        let mine = m.cap.sides[self.bat]; // a person captains the batting side
        let left_today = m.clock.left_today() - 1; // the over in progress is not yet off the clock
        let mut nw = None;
        if m.nightwatchman && (mine || !m.teams[self.bat].fixed_order) && m.clock.day < m.clock.days {
            nw = test_captain::nightwatchman(&m.pool, &self.cards, self.next_in, left_today);
        }
        let mut k = nw.unwrap_or(self.next_in);
        if mine {
            k = m.ask_batter(self, nw, left_today).await;
        }
        let new = self.bring_in(k, out);
        if nw == Some(k) {
            let p = &m.pool[self.cards[new].p];
            self.nightwatchmen.push(p.name.clone());
            let (text, id) = (format!("{} comes in as nightwatchman", p.name), p.id.clone());
            self.event_at(&m.clock, text, "nightwatchman", &[("player_id", id.into())]);
        }
        Some(new)
    }

    // -------------------------------------------------------------------------------------- output

    /// `to_dict`, with `state_dict`.
    fn to_value(&self, m: &TestMatch) -> Value {
        let mut state = json!({"label": self.label, "target": self.target, "declared": self.declared,
                               "follow_on": self.follow_on, "lead": self.lead(), "ended": self.ended,
                               "nightwatchmen": self.nightwatchmen});
        if !self.absent_hurt.is_empty() {
            state["absent_hurt"] = json!(self.absent_hurt);
        }
        self.book.to_value(&m.pool, &m.teams, state)
    }
}

// ------------------------------------------------------------------------------------------------ the match

/// The baselines balls are bowled on: overall and by the bowler's type.
#[derive(Clone, Copy)]
struct Bases {
    all: BaselineRates,
    spin: BaselineRates,
    pace: BaselineRates,
}

impl Bases {
    fn apply(&self, runs: f64, wkt: f64) -> Bases {
        Bases {
            all: scaled(&self.all, runs, wkt),
            spin: scaled(&self.spin, runs, wkt),
            pace: scaled(&self.pace, runs, wkt),
        }
    }
}

fn scaled(b: &BaselineRates, runs: f64, wkt: f64) -> BaselineRates {
    conditions::apply(std::slice::from_ref(b), runs, wkt)[0]
}

/// The day so far (`_today`).
#[derive(Clone, Copy, Default)]
struct Today {
    overs: i64,
    runs: i64,
    wickets: i64,
    lost: i64,
}

/// `TestMatch`.
pub struct TestMatch<'d> {
    pub(crate) data: &'d Data,
    pub comp: String,
    pub year: i64,
    pub venue: Option<String>,
    pub seed: i64,
    /// the match's stream: pitch, toss, every ball, fielders
    pub rng: PyRandom,
    /// the captains' calls: declarations, the follow-on, bowling changes
    crng: PyRandom,
    /// injuries, drawn as balls until the next one
    irng: PyRandom,
    /// the streams that are finished with once the match is set up (for the trace)
    setup: Vec<(String, PyRandom)>,
    pub(crate) timeless: bool,
    pub(crate) day_night: bool,
    last_hour: bool,
    last_hour_called: bool,
    first_overs: Option<i64>,
    pub(crate) clock: Clock,
    pub pool: Vec<Player>,
    pub teams: [Team; 2],
    pub(crate) base: BaselineRates,
    /// per batting side, with the home edge
    bases: [Bases; 2],
    pub(crate) conditions: Value,
    pub(crate) host: Option<String>,
    pub(crate) weather: IndexMap<i64, Lost>,
    pub(crate) model: BallModel<'d>,
    pub(crate) sit: TestSituation<'d>,
    pub(crate) use_situation: bool,
    use_matchups: bool,
    pub(crate) use_tail: bool,
    pub(crate) tail_wkts: i64,
    pub(crate) declare_on: bool,
    follow_on_spec: Option<bool>,
    nightwatchman: bool,
    toss_spec: Option<String>,
    decision_spec: Option<String>,
    /// the innings already played (not the one in progress)
    pub(crate) innings: Vec<TestInnings<'d>>,
    /// the side that batted first
    first: usize,
    /// in the match (pitch wear)
    pub(crate) overs_bowled: i64,
    pub(crate) day_log: Vec<Value>,
    today: Today,
    pub(crate) wdl: Option<&'d Wdl>,
    /// each player's impact for his team: chances added (win plus half a draw)
    wpa: ByMan<f64>,
    /// the day rain last took time, and the balls of the match before it
    pub(crate) shower_at: Option<(i64, i64)>,
    /// the ball that ended the last innings, until it is settled: (striker, bowler, chances before it)
    pending: Option<(Pid, Pid, f64)>,
    /// weaker computer captains
    loose: [Option<Loose>; 2],
    inj: Option<&'d Injuries>,
    /// players who take no further part
    absent: Vec<Pid>,
    replacements: Vec<Value>,
    /// balls until the next batter / fielder is hurt
    to_retire: f64,
    to_field: f64,
    pub(crate) desk: Desk,
    pub(crate) key: String,
    pub(crate) cap: TestCaptaincy,
    /// the per-ball trace, when asked for
    pub trace: Option<Vec<Value>>,
}

/// `draw_pitch`: the day's pitch as in limited overs, less half its variance on the log scale.
fn draw_pitch(data: &Data, rng: &mut PyRandom, comp: &str) -> (f64, f64) {
    let (runs, wkt) = conditions::draw_pitch(data, Fmt::Test, rng, Some(comp));
    if !conditions::PITCH_COMPS.contains(&comp) {
        return (runs, wkt);
    }
    let p = data
        .venues(Fmt::Test)
        .map(|t| t.pitch_by_comp.get(comp).unwrap_or(&t.pitch));
    let (sr, sw) = p.map_or((0.0, 0.0), |p| (p.sd_runs, p.sd_wkt));
    let half = |sd: f64| pymath::exp(-0.5 * pymath::pow(sd, 2.0));
    (runs * half(sr), wkt * half(sw))
}

fn stream(name: &str) -> PyRandom {
    PyRandom::from_int(py::crc32(name) as i64)
}

impl<'d> TestMatch<'d> {
    /// `TestMatch.__init__`. Err for a spec Python would refuse.
    pub fn new(data: &'d Data, spec: &TestSpec) -> Result<TestMatch<'d>, String> {
        Self::at_desk(data, spec, Desk::new(spec.control.as_ref()))
    }

    /// A Test whose people answer at `desk` (the spec's own `control` is not read).
    pub(crate) fn at_desk(data: &'d Data, spec: &TestSpec, desk: Desk) -> Result<TestMatch<'d>, String> {
        const FMT: Fmt = Fmt::Test;
        if spec.fmt != FMT.name() {
            return Err(format!("{:?} is not a Test", spec.fmt));
        }
        let (fmt_days, fmt_day_overs) = FMT.days().expect("a Test's length");
        let comp = spec.comp.clone().unwrap_or_else(|| FMT.intl().to_string());
        let venue = spec.venue.as_deref();
        let seed = spec.seed;
        let mut rng = PyRandom::from_int(seed);
        let era = match spec.era {
            EraSpec::On(true) => Some(test_conditions::era_factors(data, spec.year)),
            EraSpec::On(false) => None,
            EraSpec::These { runs, wkt, day_overs } => Some((runs, wkt, day_overs)),
        };
        let given = |x: Option<i64>| x.filter(|x| *x != 0);
        let days = if spec.timeless {
            test_conditions::TIMELESS_DAYS
        } else {
            given(spec.days).unwrap_or(fmt_days)
        };
        let day_overs = given(spec.day_overs)
            .or_else(|| given(era.and_then(|e| e.2)))
            .unwrap_or(fmt_day_overs);
        let mut base = data.baseline(FMT, &comp, spec.year)?[0];
        if let Some((runs, wkt, _)) = era
            && (runs != 1.0 || wkt != 1.0)
        {
            base = scaled(&base, runs, wkt);
        }
        // conditions: the ground x the day's pitch, then spin's edge over pace
        let (vr, vw, known) = if spec.use_venue {
            let v = conditions::venue_factor(data, FMT, venue);
            (v.runs, v.wkt, v.known)
        } else {
            (1.0, 1.0, false)
        };
        let pitch = match &spec.pitch {
            Some(p) => (p.runs, p.wkt),
            None if spec.use_pitch => draw_pitch(data, &mut rng, &comp),
            None => (1.0, 1.0),
        };
        let (cr, cw) = (vr * pitch.0, vw * pitch.1);
        let base = scaled(&base, cr, cw);
        let mut setup = Vec::new();
        let spin = if spec.use_spin {
            let (r, w, s) = conditions::spin_edge(data, FMT, venue, seed);
            setup.extend(s.map(|s| ("spin".to_string(), s)));
            // a prepared pitch says how it turns
            spec.pitch
                .as_ref()
                .and_then(|p| p.spin)
                .map_or((r, w), |s| (s.runs, s.wkt))
        } else {
            (0.0, 0.0)
        };
        let (bs, bp) = conditions::by_type(data, std::slice::from_ref(&base), spin, FMT);
        let mut b = Bases {
            all: base,
            spin: bs[0],
            pace: bp[0],
        };
        if let Some(dn) = data.test_day_night().filter(|_| spec.day_night) {
            // the pink ball: by bowling kind; an unknown kind is read as pace
            b = Bases {
                all: scaled(&b.all, dn.pace.runs, dn.pace.wkt),
                spin: scaled(&b.spin, dn.spin.runs, dn.spin.wkt),
                pace: scaled(&b.pace, dn.pace.runs, dn.pace.wkt),
            };
        }
        let host = spec
            .host
            .clone()
            .filter(|h| !h.is_empty())
            .or_else(|| test_conditions::host_of(data, venue));
        let weather = if spec.use_weather {
            let (w, s) = test_conditions::draw_weather(data, host.as_deref(), seed, days, day_overs);
            setup.extend(s.map(|s| ("test-weather".to_string(), s)));
            w
        } else {
            IndexMap::new()
        };
        let mut report = conditions::pitch_report(cr, cw).to_string();
        if let Some(sr) = conditions::spin_report(spin.0, spin.1) {
            report = format!("{report}; {sr}");
        }
        if spec.day_night {
            report.push_str("; day-night, pink ball");
        }
        let mut cond = json!({"venue": venue, "venue_known": known, "venue_runs": py::round(vr, 3),
            "venue_wkt": py::round(vw, 3), "pitch_runs": py::round(pitch.0, 3), "pitch_wkt": py::round(pitch.1, 3),
            "report": report, "spin_edge": {"runs": py::round(spin.0, 3), "wkt": py::round(spin.1, 3)},
            "host": host});
        if spec.day_night {
            cond["day_night"] = true.into();
        }
        if let Some(p) = &spec.pitch {
            p.tell(&mut cond);
        }
        // each side's XI from its squad: its own stream, so the balls of the match are drawn as before
        let mut pool = Vec::new();
        let mut teams = Vec::new();
        for (k, sp) in [&spec.team_a, &spec.team_b].into_iter().enumerate() {
            let mut xi = stream(&format!("test-xi|{seed}|{k}"));
            let career = desk.players();
            let mut ctx = SelectCtx {
                career: career.as_deref(),
                rng: &mut xi,
                venue,
                runs_factor: cr,
                base: std::slice::from_ref(&b.all),
                host: host.as_deref(),
            };
            teams.push(make_team(data, FMT, sp, &mut pool, &mut ctx)?);
            setup.push((format!("test-xi{k}"), xi));
        }
        let Ok(teams) = <[Team; 2]>::try_from(teams) else {
            unreachable!("two sides")
        };
        // the home edge: the host's batters do better than their ratings, the visitors' worse (a side is the host's by
        // its name, or by the "nation" of its spec)
        let home = [&spec.team_a, &spec.team_b].iter().position(|sp| {
            let nation = sp.nation.as_ref().filter(|n| !n.is_empty()).unwrap_or(&sp.name);
            spec.use_home && host.as_deref().is_some_and(|h| !h.is_empty() && h == nation)
        });
        let mut bases = [b, b];
        if let Some(h) = home {
            let (hr, hw) = test_conditions::home_factors(data);
            bases[h] = b.apply(hr, hw);
            bases[1 - h] = b.apply(1.0 / hr, 1.0 / hw);
        }
        cond["home"] = home.map_or(Value::Null, |h| teams[h].name.clone().into());
        let names = [&teams[0].name, &teams[1].name];
        let loose = names.map(|n| {
            let level = spec.skill.as_ref()?.get(n)?;
            if desk.controls(n) {
                return None;
            }
            test_captain::loose_captain(Some(level), n, seed)
        });
        let sit = TestSituation::new(data);
        let tail_wkts = sit.tail.filter(|_| spec.use_tail).map(|t| t.wickets[0]);
        let mut m = TestMatch {
            data,
            comp,
            year: spec.year,
            venue: spec.venue.clone(),
            seed,
            rng,
            crng: stream(&format!("test-captain|{seed}")),
            irng: stream(&format!("test-injury|{seed}")),
            setup,
            timeless: spec.timeless,
            day_night: spec.day_night,
            last_hour: spec.last_hour,
            last_hour_called: false,
            first_overs: spec.first_overs.filter(|n| *n != 0),
            clock: Clock::new(days, day_overs),
            key: format!("{seed}|{}|{}", names[0], names[1]),
            cap: TestCaptaincy::new(data, &desk, names.map(String::as_str)),
            desk,
            pool,
            teams,
            base: b.all,
            bases,
            conditions: cond,
            host,
            weather,
            model: BallModel::new(data.basics(FMT)),
            sit,
            use_situation: spec.use_situation,
            use_matchups: spec.use_matchups,
            use_tail: tail_wkts.is_some(),
            tail_wkts: tail_wkts.unwrap_or(99),
            declare_on: spec.declare && !spec.timeless,
            follow_on_spec: spec.follow_on,
            nightwatchman: spec.nightwatchman,
            toss_spec: spec.toss.clone(),
            decision_spec: spec.decision.clone(),
            innings: Vec::new(),
            first: 0,
            overs_bowled: 0,
            day_log: Vec::new(),
            today: Today::default(),
            wdl: if spec.use_wdl { test_wdl::table(data) } else { None },
            wpa: IndexMap::new(),
            shower_at: None,
            pending: None,
            loose,
            inj: data.test_injuries().filter(|_| spec.injuries),
            absent: Vec::new(),
            replacements: Vec::new(),
            to_retire: f64::INFINITY,
            to_field: f64::INFINITY,
            trace: None,
        };
        if let Some(inj) = m.inj {
            m.to_retire = m.gap(inj.retire.per_ball);
            m.to_field = m.gap(inj.field.per_ball);
        }
        Ok(m)
    }

    // -------------------------------------------------------------------------------------- helpers

    /// `credit`: a move of the chances, to the striker (of team `bat`) and against the bowler.
    fn credit(&mut self, bat: usize, striker: Pid, bowler: Pid, d: f64) {
        *self.wpa.entry((self.pool[striker].id.clone(), bat)).or_insert(0.0) += d;
        *self.wpa.entry((self.pool[bowler].id.clone(), 1 - bat)).or_insert(0.0) -= d;
    }

    /// `chances`: [the side that batted first wins, a draw] in the innings' present state, for the chart.
    fn chances(&self, inn: &TestInnings, left: i64) -> Value {
        let w = self.wdl.expect("the win / draw / loss table");
        let (mut pw, pd) = w.probs(inn.number, inn.wkts, inn.x(), left as f64);
        if inn.bat != self.first {
            pw = py::max2(1.0 - pw - pd, 0.0);
        }
        json!([py::round(pw, 3), py::round(pd, 3)])
    }

    /// `settle`: the last innings is over. v: its batting side's chances as things now stand. The ball that ended it
    /// gets the difference; its last over gets the chart point.
    fn settle(&mut self, v: f64, chances: Value, force: bool) {
        if let Some((s, b, v0)) = self.pending.take() {
            let bat = self.innings.last().expect("an innings").bat;
            self.credit(bat, s, b, v - v0);
        }
        let inn = self.innings.last_mut().expect("an innings");
        if let Some(o) = inn.overs.last_mut()
            && (force || o.get("wdl").is_none())
        {
            o["wdl"] = chances;
        }
    }

    /// `base_of`: the baseline for this bowler's type against this batting side.
    pub(crate) fn base_of(&self, p: Pid, bat: usize) -> &BaselineRates {
        let b = &self.bases[bat];
        match self.pool[p].bowl_type.as_deref() {
            Some("spin") => &b.spin,
            Some("pace") => &b.pace,
            _ => &b.all,
        }
    }

    /// `lose_time`: today's lost overs go off the clock when their time comes.
    fn lose_time(&mut self, inn: &mut TestInnings) {
        while self.clock.left() > 0 {
            let clock = self.clock;
            let Some(w) = self
                .weather
                .get_mut(&clock.day)
                .filter(|w| !w.done && clock.used >= w.start)
            else {
                return;
            };
            w.done = true;
            let (day, n, why) = (clock.day, w.overs.min(clock.left_today()), w.why);
            if n <= 0 {
                return;
            }
            self.today.lost += n;
            if why.contains("rain") {
                let before: i64 = self.innings.iter().map(|i| i.legal).sum();
                self.shower_at = Some((day, before + inn.legal));
            }
            let text = format!("Day {day}: {why}, {n} over{} lost", plural(n));
            inn.event_at(&clock, text, "weather", &[("overs", n.into()), ("day", day.into())]);
            let breaks = self.clock.spend(n);
            self.intervals(inn, breaks);
        }
    }

    /// `gap`: balls until the next event of this rate a ball.
    fn gap(&mut self, rate: f64) -> f64 {
        if rate <= 0.0 {
            return f64::INFINITY;
        }
        let u = self.irng.random();
        (pymath::log(1.0 - u) / pymath::log(1.0 - rate)).trunc() + 1.0
    }

    /// `hurt`: p is hurt. Unless he plays on later in the match he takes no further part: a like-for-like man from the
    /// bench comes in for him, or his side is a man short.
    fn hurt(&mut self, inn: &mut TestInnings, team: usize, p: Pid, plays_on: bool) {
        let u = self.irng.random(); // drawn every time, so the next injury does not depend on this one
        if plays_on {
            return;
        }
        let inj = self.inj.expect("the injury table");
        let (pool, t) = (&self.pool, &mut self.teams[team]);
        let keeps = t.keeper == Some(p);
        let like =
            t.bench.iter().copied().filter(|b| {
                test_captain::group(&pool[*b]) == test_captain::group(&pool[p]) && (!keeps || pool[*b].keeper)
            });
        let best = py::max_by_key(like, |b| {
            test_captain::batting_value(&pool[*b]) + test_captain::bowling_value(&pool[*b])
        });
        let (name, id) = (pool[p].name.clone(), pool[p].id.clone());
        if let Some(new) = best.filter(|_| self.year >= inj.subs_from && u < inj.replaced) {
            let np = &pool[new];
            t.bench.retain(|b| *b != new);
            for v in [&mut t.players, &mut t.order] {
                let i = v.iter().position(|x| *x == p).expect("a player of the side");
                v[i] = new;
            }
            if keeps {
                t.keeper = Some(new);
            }
            self.replacements.push(
                json!({"team": t.name, "out": name, "out_id": id, "in": np.name, "in_id": np.id,
                                          "innings": inn.number, "day": self.clock.day}),
            );
            let text = format!("{} comes into the {} side for {name}, who is hurt", np.name, t.name);
            let data = [("player_id", np.id.clone().into())];
            inn.event_at(&self.clock, text, "replacement", &data);
            if team == inn.bat {
                let pos = inn.cards.len() as i64 + 1;
                inn.cards.push(BatInns::new(new, pos));
            } else {
                inn.bowling.swap(pool, p, Some(new));
                inn.bowl_types.insert(np.name.clone(), np.bowl_type.clone());
            }
            return;
        }
        self.absent.push(p);
        let text = format!("{name} ({}) is hurt and will take no further part in the match", t.name);
        inn.event_at(&self.clock, text, "injury", &[("player_id", id.into())]);
        if keeps {
            // someone else takes the gloves
            let fit: Vec<Pid> = t.players.iter().copied().filter(|q| !self.absent.contains(q)).collect();
            t.keeper = Some(choose_keeper(pool, &fit));
        }
        if team == inn.bowl {
            inn.bowling.swap(pool, p, None);
        }
    }

    /// `agreed_draw`: in the last hour of the last day the captains shake hands when no result is possible.
    fn agreed_draw(&mut self, inn: &mut TestInnings) -> bool {
        let clock = self.clock;
        let left = clock.left();
        if !self.last_hour || self.timeless || clock.day != clock.days || left > test_conditions::LAST_HOUR_OVERS {
            return false;
        }
        if !self.last_hour_called {
            self.last_hour_called = true;
            let text = format!("The last hour: {left} overs left");
            inn.event_at(&clock, text, "last_hour", &[("overs", left.into())]);
        }
        if inn.number > 3 || (inn.number == 3 && inn.lead() as f64 <= test_captain::RR_CAP * left as f64) {
            return false;
        }
        let text = "The captains shake hands on a draw: no result is possible".to_string();
        inn.event_at(&clock, text, "agreed_draw", &[("overs", left.into())]);
        true
    }

    /// `total`: a side's runs in the innings already played.
    fn total(&self, team: usize) -> i64 {
        self.innings.iter().filter(|i| i.bat == team).map(|i| i.runs).sum()
    }

    fn over_done(&mut self, inn: &mut TestInnings, breaks: Vec<(usize, i64)>) {
        let o = inn.overs.last().expect("an over");
        let int = |k: &str| o[k].as_i64().expect("a number");
        self.overs_bowled += 1;
        self.today.overs += 1;
        self.today.runs += int("runs");
        self.today.wickets += int("wkts");
        if let Some(inj) = self.inj.filter(|_| !inn.done) {
            self.to_field -= 6.0;
            if self.to_field <= 0.0 {
                // a fielder (not the keeper) is hurt and goes off for good
                self.to_field = self.gap(inj.field.per_ball);
                let keeper = self.teams[inn.bowl].keeper;
                let pool: Vec<Pid> = inn
                    .bowling
                    .cands
                    .iter()
                    .copied()
                    .filter(|p| Some(*p) != keeper && !self.absent.contains(p))
                    .collect();
                if pool.len() > 2 {
                    let p = *self.irng.choice(&pool).expect("fielders");
                    self.hurt(inn, inn.bowl, p, false);
                }
            }
        }
        self.intervals(inn, breaks);
    }

    /// `intervals`: lunch, tea and stumps reached.
    fn intervals(&mut self, inn: &mut TestInnings, breaks: Vec<(usize, i64)>) {
        for (k, day) in breaks {
            let line = format!("{} {}", self.teams[inn.bat].name, inn.score_str());
            let mut extra = inn.margin_text();
            let left = if inn.done {
                String::new()
            } else {
                inn.not_out(&self.pool)
            };
            if !extra.is_empty() && !left.is_empty() {
                extra.push_str(", ");
            }
            extra.push_str(&left);
            let mut text = format!("{}, day {day}: {line}", BREAKS[k]);
            if !extra.is_empty() {
                text = format!("{text} ({extra})");
            }
            let data = [
                ("day", day.into()),
                ("session", (k + 1).into()),
                ("interval", BREAKS[k].to_lowercase().into()),
            ];
            inn.event_at(&self.clock, text, "break", &data);
            if k == 2 {
                self.close_day(inn, day);
                inn.bowling.new_day();
            }
        }
    }

    fn close_day(&mut self, inn: &TestInnings, day: i64) {
        if self.day_log.iter().any(|d| d["day"] == day) {
            return;
        }
        let extra = if inn.ended == Some("target") {
            String::new()
        } else {
            inn.margin_text()
        };
        let mut close = format!("{} {}", self.teams[inn.bat].name, inn.score_str());
        if !extra.is_empty() {
            close = format!("{close}, {extra}");
        }
        let t = std::mem::take(&mut self.today);
        self.day_log.push(
            json!({"day": day, "overs": t.overs, "runs": t.runs, "wickets": t.wickets, "lost": t.lost,
                                 "innings": inn.number, "close": close}),
        );
    }

    /// `start`: play the next innings; its index, or None when there is no time left to start it.
    async fn start(&mut self, bat: usize, bowl: usize, target: Option<i64>, follow_on: bool) -> Option<usize> {
        if let Some(mut last) = self.innings.pop() {
            let breaks = self.clock.spend(CHANGE_OVERS);
            self.intervals(&mut last, breaks);
            self.lose_time(&mut last); // rain that has come by now: no innings starts only to stop
            self.innings.push(last);
        } else {
            self.first = bat;
        }
        let left = self.clock.left();
        if left <= 0 {
            return None;
        }
        let number = self.innings.len() as i64 + 1;
        let mut inn = TestInnings::new(self, bat, bowl, number, target, follow_on);
        if let (Some(w), Some(prev)) = (self.wdl, self.innings.last()) {
            let v = w.value(number, 0, inn.x(), left as f64);
            let v = if prev.bat == bat { v } else { 1.0 - v };
            let chances = self.chances(&inn, left);
            self.settle(v, chances, false);
        }
        inn.play(self).await;
        inn.close_partnership(&self.pool);
        self.innings.push(inn);
        Some(self.innings.len() - 1)
    }

    // -------------------------------------------------------------------------------------- the trace

    /// Draws so far on each stream.
    pub fn draws(&self) -> Value {
        let mut m = Map::new();
        let live = [
            ("match", &self.rng),
            ("test-captain", &self.crng),
            ("test-injury", &self.irng),
        ];
        for (k, r) in live {
            m.insert(k.into(), r.draws().into());
        }
        for (k, r) in &self.setup {
            m.insert(k.clone(), r.draws().into());
        }
        for (t, l) in self.teams.iter().zip(&self.loose) {
            if let Some(l) = l {
                m.insert(format!("test-loose|{}", t.name), l.rng.draws().into());
            }
        }
        Value::Object(m)
    }

    fn trace_over(&mut self, inn: &TestInnings, over: i64, bowler: Pid) {
        if self.trace.is_none() {
            return;
        }
        let rec = json!({"t": "over", "inn": inn.number, "over": over, "bowler": self.pool[bowler].id,
                         "draws": self.draws()});
        self.trace.get_or_insert_default().push(rec);
    }

    fn trace_ball(&mut self, inn: &TestInnings, striker: Pid, bowler: Pid, o: Outcome) {
        if self.trace.is_none() {
            return;
        }
        let rec = json!({"t": "ball", "inn": inn.number, "striker": self.pool[striker].id,
                         "bowler": self.pool[bowler].id, "o": o.to_value(),
                         "score": [inn.runs, inn.wkts, inn.legal], "draws": self.draws()});
        self.trace.get_or_insert_default().push(rec);
    }

    // -------------------------------------------------------------------------------------- the match

    /// The whole Test with every decision the computer's: the scorecard.
    pub fn play(&mut self) -> Value {
        let desk = self.desk.clone();
        Run::new(desk, self.play_on()).finish(|_| Default::default())
    }

    /// `play`: the whole Test, stopping wherever a person is asked; the scorecard.
    pub(crate) async fn play_on(&mut self) -> Value {
        let toss_winner = match self.toss_spec.as_deref() {
            Some("a") => 0,
            Some("b") => 1,
            _ => usize::from(self.rng.random() >= 0.5),
        };
        let mut decision: String = match self.decision_spec.clone().filter(|d| !d.is_empty()) {
            Some(d) => d,
            None => test_captain::toss_decision(self.data, &mut self.rng).into(),
        };
        if self.cap.any() {
            decision = self.ask_toss(toss_winner, decision).await;
        }
        let first = if decision == "bat" {
            toss_winner
        } else {
            1 - toss_winner
        };
        let second = 1 - first;
        if self.cap.any() {
            let toss = format!("{} won the toss and chose to {decision}.", self.teams[toss_winner].name);
            self.ask_xis(first, second, &toss).await;
        }
        let result = self.play_innings(first, second).await;
        let day = self.clock.day;
        if let Some(last) = self.innings.pop() {
            if !self.day_log.iter().any(|d| d["day"] == day) && self.today.overs != 0 {
                self.close_day(&last, day); // the match ended during a day
            }
            self.innings.push(last);
        }
        if let (Some(_), Some(last)) = (self.wdl, self.innings.last()) {
            let win = result["winner"].as_str();
            let v = match win {
                None => 0.5,
                Some(w) => f64::from(u8::from(w == self.teams[last.bat].name)),
            };
            let flag = |b: bool| f64::from(u8::from(b));
            let chances = json!([
                flag(win == Some(self.teams[self.first].name.as_str())),
                flag(win.is_none())
            ]);
            self.settle(v, chances, true);
        }
        let mut card = Map::new();
        let mut put = |k: &str, v: Value| {
            card.insert(k.into(), v);
        };
        put("format", Fmt::Test.name().into());
        put("competition", self.comp.clone().into());
        put("year", self.year.into());
        put("venue", json!(self.venue));
        put("seed", self.seed.into());
        put("overs", Value::Null);
        put("scheduled_days", self.clock.days.into());
        put("day_overs", self.clock.day_overs.into());
        if self.timeless {
            put("timeless", true.into());
        }
        if self.day_night {
            put("day_night", true.into());
        }
        put("teams", json!([self.teams[0].name, self.teams[1].name]));
        let xi: Map<String, Value> = self
            .teams
            .iter()
            .map(|t| {
                let v: Vec<Value> = t
                    .order
                    .iter()
                    .map(|p| {
                        let p = &self.pool[*p];
                        json!({"id": p.id, "name": p.name, "rated": p.rated_bat || p.rated_bowl})
                    })
                    .collect();
                (t.name.clone(), Value::Array(v))
            })
            .collect();
        put("xi", xi.into());
        if !self.replacements.is_empty() {
            put("replacements", self.replacements.clone().into());
        }
        put(
            "toss",
            json!({"winner": self.teams[toss_winner].name, "decision": decision}),
        );
        put("conditions", self.conditions.clone());
        put("innings", self.innings.iter().map(|i| i.to_value(self)).collect());
        put("days", self.day_log.clone().into());
        put("result", result);
        put(
            "events",
            self.innings.iter().flat_map(|i| i.events.iter().cloned()).collect(),
        );
        let mut card = Value::Object(card);
        if let Some(w) = self.wdl {
            put_impact(&mut card, &self.wpa);
            card["runs_per_win"] = w.runs_per_win.into();
        }
        if self.wdl.is_some()
            && let Some(tp) = test_wdl::turning_point(&card)
        {
            let ev = json!({"innings": tp["innings"], "over": format!("{}.0", tp["over"]), "score": tp["to"],
                            "kind": "turning_point", "text": tp["text"], "day": tp["day"],
                            "session": tp["session"]});
            card["turning_point"] = tp;
            card["events"].as_array_mut().expect("events").push(ev);
        }
        let pom = player_of_match(&mut card, &self.base);
        card["player_of_match"] = pom;
        if self.cap.any() {
            if let Some(log) = self.captaincy_log() {
                card["captaincy"] = log;
            }
            self.ask_result(&card).await;
        }
        card
    }

    async fn play_innings(&mut self, first: usize, second: usize) -> Value {
        let draw = json!({"type": "draw", "winner": null, "text": "Match drawn"});
        // an innings that was played and did not run out of time
        let over = |m: &Self, i: Option<usize>| i.filter(|i| m.innings[*i].ended != Some("time"));
        let i = self.start(first, second, None, false).await;
        let Some(i1) = over(self, i) else { return draw };
        let i = self.start(second, first, None, false).await;
        let Some(i2) = over(self, i) else { return draw };
        let lead = self.innings[i1].runs - self.innings[i2].runs;
        let mut enforce = false;
        if lead >= test_captain::follow_on_lead(self.data, self.clock.days) {
            enforce = match self.follow_on_spec {
                Some(f) => f,
                None => self.follow_on_call(first, lead, i2).await,
            };
            let does = if enforce { "enforces" } else { "does not enforce" };
            let t = &self.teams[first];
            let text = format!(
                "{} {does} the follow-on ({} lead by {lead})",
                self.pool[t.captain].name, t.name
            );
            let clock = self.clock;
            self.innings[i2].event_at(&clock, text, "follow_on", &[("enforced", enforce.into())]);
        }
        let (third, fourth) = if enforce { (second, first) } else { (first, second) };
        let i = self.start(third, fourth, None, enforce).await;
        if over(self, i).is_none() {
            return draw;
        }
        let ahead = self.total(third) - self.total(fourth);
        if ahead < 0 {
            return self.win(fourth, third, "innings", -ahead);
        }
        let i = self.start(fourth, third, Some(ahead + 1), false).await;
        let Some(i4) = i.map(|i| &self.innings[i]) else {
            return draw;
        };
        match i4.ended {
            Some("target") => {
                let margin = self.teams[fourth].order.len() as i64 - 1 - i4.wkts;
                self.win(fourth, third, "wickets", margin)
            }
            Some("all out") if i4.runs == ahead => json!({"type": "tie", "winner": null, "text": "Match tied"}),
            Some("all out") => self.win(third, fourth, "runs", ahead - i4.runs),
            _ => draw,
        }
    }

    /// Does the captain of `team` enforce the follow-on?
    async fn follow_on_call(&mut self, team: usize, lead: i64, i2: usize) -> bool {
        let overs = self.innings[i2].overs.len() as i64;
        let p = test_captain::follow_on_prob(self.data, lead, self.clock.left(), overs, self.clock.days);
        let mut enforce = self.crng.random() < p;
        if let Some(l) = self.loose[team].as_mut() {
            let u = l.rng.random();
            enforce = u < l.prob(0, p);
        }
        if self.cap.any() {
            enforce = self.ask_follow_on(team, lead, enforce, p).await;
        }
        enforce
    }

    fn win(&self, winner: usize, loser: usize, by: &str, margin: i64) -> Value {
        let s = plural(margin);
        let how = match by {
            "innings" => format!("an innings and {margin} run{s}"),
            "runs" => format!("{margin} run{s}"),
            _ => format!("{margin} wicket{s}"),
        };
        let (w, l) = (&self.teams[winner].name, &self.teams[loser].name);
        json!({"type": "win", "winner": w, "loser": l, "by": by, "margin": margin,
               "text": format!("{w} won by {how}")})
    }
}

/// A Test to play step by step, stopping wherever a person (the spec's `control`) is asked.
pub fn start_test<'d>(data: &'d Data, spec: &TestSpec) -> Result<Run<'d, Value>, String> {
    let mut m = TestMatch::new(data, spec)?;
    Ok(Run::new(m.desk.clone(), async move { m.play_on().await }))
}

/// `player_of_match`: everyone's points (`card["points"]`: batting, bowling, fielding, winning) and the player of the
/// match, by points plus impact turned into runs.
fn player_of_match(card: &mut Value, base: &BaselineRates) -> Value {
    let int = |v: &Value| v.as_i64().unwrap_or_else(|| panic!("an int, not {v}"));
    let text = |v: &Value| v.as_str().expect("a string").to_string();
    let inns = card["innings"].as_array().expect("innings");
    let par = base.runs / py::max2(base.wkt + base.other_out, 1e-6); // the era's runs per wicket
    let wk: i64 = inns.iter().map(|i| int(&i["wickets"])).sum();
    let runs: i64 = inns.iter().map(|i| int(&i["runs"])).sum();
    let rpw = if wk != 0 { runs as f64 / wk as f64 } else { par };
    let weight = py::min2(py::max2(par / py::max2(rpw, 1.0), 0.5), 2.0);
    // by player and team: one man can be in both teams
    let mut parts: ByMan<[f64; 4]> = IndexMap::new();
    let mut names: ByMan<String> = IndexMap::new();
    let mut add = |man: &(String, usize), k: usize, v: f64| parts.entry(man.clone()).or_insert([0.0; 4])[k] += v;
    let side = |t: &Value| usize::from(*t != card["teams"][0]);
    for i in inns {
        let (bat, bowl) = (side(&i["team"]), side(&i["bowling_team"]));
        for b in i["batting"].as_array().expect("batting") {
            if b["batted"] == true {
                let man = (text(&b["id"]), bat);
                add(&man, 0, int(&b["runs"]) as f64 * weight);
                names.insert(man, text(&b["name"]));
            }
            let h = &b["how_out"];
            if let Some(fid) = h.get("fielder_id").and_then(Value::as_str).filter(|f| !f.is_empty())
                && ["caught_fielder", "caught_keeper", "stumped", "run_out"].contains(&h["kind"].as_str().unwrap_or(""))
            {
                let man = (fid.to_string(), bowl);
                add(&man, 2, 5.0);
                names.entry(man).or_insert_with(|| text(&h["fielder"]));
            }
        }
        for w in i["bowling"].as_array().expect("bowling") {
            let man = (text(&w["id"]), bowl);
            add(&man, 1, par * int(&w["wickets"]) as f64);
            names.insert(man, text(&w["name"]));
        }
    }
    let team = |t: usize| card["teams"][t].as_str().expect("a team");
    if let Some(win) = card["result"]["winner"].as_str().filter(|w| !w.is_empty()) {
        for ((_, t), v) in parts.iter_mut() {
            if team(*t) == win {
                v[3] += 25.0;
            }
        }
    }
    let mut total: IndexMap<&str, [f64; 4]> = IndexMap::new();
    for ((id, _), v) in &parts {
        let t = total.entry(id).or_insert([0.0; 4]);
        *t = std::array::from_fn(|k| t[k] + v[k]);
    }
    let round = |v: &[f64; 4]| json!(v.map(|x| py::round(x, 1)));
    let points: Map<String, Value> = total.iter().map(|(id, v)| (id.to_string(), round(v))).collect();
    let by_team: ByMan<Value> = parts.iter().map(|(man, v)| (man.clone(), round(v))).collect();
    let k = card.get("runs_per_win").and_then(Value::as_f64).unwrap_or(0.0);
    let impact = |man: &(String, usize)| impact_of(card, &man.0, team(man.1));
    let score = parts
        .iter()
        .map(|(man, v)| (man, py::sum(v.iter().copied()) + k * impact(man).unwrap_or(0.0)));
    let pom = match py::max_by_key(score, |s| s.1) {
        None => json!({}),
        Some((best, s)) => json!({"id": best.0, "name": names[best], "team": team(best.1), "score": py::round(s, 1),
                                  "impact": impact(best)}),
    };
    card["points"] = points.into();
    put_by_team(card, "points", by_team);
    pom
}
