//! Port of engine/control.py: a person captains a side and makes its decisions, the engine the rest.
//!
//! Python blocks a thread until the person answers. Here a match (or a whole competition) is a value that is stepped:
//!
//! ```text
//! let mut run = start_match(&data, &spec)?;
//! let mut step = run.step(vec![])?;
//! loop {
//!     step = match step {
//!         Step::Ask(questions) => run.step(answers_to(questions))?,   // one answer per question, in order
//!         Step::Played(card) => run.step(vec![])?,                    // only if `report_matches` was asked for
//!         Step::Next(fixture) => run.step(vec![])?,                   // only in a career's competition (`resume`)
//!         Step::Done(result) => break,
//!     };
//! }
//! ```
//!
//! Inside, the match is an `async fn` that waits at the `Desk` for the answers; nothing but `Run::step` ever polls it,
//! so there is no runtime, thread or clock. Questions both sides answer at the same moment come in one `Ask`.
//!
//! To keep a match for later, keep its spec and the answers given so far, and step a new run through them: the same
//! answers give the same match, and a T20 replays in a few milliseconds. A saved match belongs to the engine version
//! that played it.

use crate::data::Player;
use crate::one_player::with_him;
pub use crate::scorebook::take_seen_card;
use indexmap::IndexMap;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard};
use std::task::{Context, Poll, Waker};

pub const TEST_KINDS: [&str; 4] = ["declare", "follow_on", "new_ball", "nightwatchman"];
/// Every kind of decision (`KINDS`).
pub const KINDS: [&str; 12] = [
    "toss",
    "xi",
    "bowler",
    "batter",
    "impact",
    "result",
    "ball",
    "catch",
    "declare",
    "follow_on",
    "new_ball",
    "nightwatchman",
];

/// How a side is captained, in a spec's `control`: `manual` lists the kinds the person decides (default: all but
/// "ball" and "catch"; of one man, "ball").
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ControlSpec {
    #[serde(default)]
    pub manual: Option<Vec<String>>,
    /// the person is one man of the side, this one, and not its captain (`OneMan`, one_player.rs)
    #[serde(default)]
    pub player: Option<String>,
    /// one man: he is in the XI whatever the selection says (default: he is)
    #[serde(default)]
    pub sure: Option<bool>,
    /// one man: he leads the side in a career, and is asked the captain's questions among `manual` too
    #[serde(default)]
    pub leads: bool,
    /// send each ball's result for every shot with the question (`Controller.ready_balls`)
    #[serde(default)]
    pub ready: bool,
}

/// Play skipped ahead, to the end of the innings, the match, or everything.
#[derive(Clone, Debug, PartialEq)]
struct Skip {
    scope: String,
    match_key: Option<String>,
    innings: Option<i64>,
}

/// One man of the side (`OneMan`): who he is, whether the XI must have him, and what his captain told him.
#[derive(Clone, Debug)]
struct Man {
    player: String,
    sure: bool,
    leads: bool,
    told: Vec<Value>,
    now: Value,
}

/// `Controller`: which decisions of a side are the person's, now.
#[derive(Clone, Debug)]
struct Controller {
    manual_kinds: BTreeSet<String>,
    skip: Option<Skip>,
    ready: bool,
    /// the match's balls the person has not been shown, when no question followed them
    last_balls: Vec<Value>,
    man: Option<Man>,
}

impl Controller {
    fn new(spec: &ControlSpec) -> Controller {
        let manual_kinds = match &spec.manual {
            Some(v) => v.iter().cloned().collect(),
            None if spec.player.is_some() => BTreeSet::from(["ball".to_string()]),
            None => KINDS
                .iter()
                .filter(|k| **k != "ball" && **k != "catch")
                .map(|k| k.to_string())
                .collect(),
        };
        Controller {
            manual_kinds,
            skip: None,
            ready: spec.ready,
            last_balls: Vec::new(),
            man: spec.player.as_ref().map(|p| Man {
                player: p.clone(),
                sure: spec.sure.unwrap_or(true),
                leads: spec.leads,
                told: Vec::new(),
                now: Value::Null,
            }),
        }
    }

    /// `manual`: is this decision the person's, now? One man's XI question is his only to be put in the side
    /// (`Desk::ask` answers it), unless he leads it.
    fn manual(&self, kind: &str, match_key: &str, innings: Option<i64>) -> bool {
        match &self.man {
            Some(m) if kind == "xi" => m.sure || self.asks_xi(match_key, innings),
            _ => self.theirs(kind, match_key, innings),
        }
    }

    /// Is the person really asked for the XI: the captain, or the one man who leads the side?
    fn asks_xi(&self, match_key: &str, innings: Option<i64>) -> bool {
        self.man.as_ref().is_none_or(|m| m.leads) && self.theirs("xi", match_key, innings)
    }

    fn theirs(&self, kind: &str, match_key: &str, innings: Option<i64>) -> bool {
        if !self.manual_kinds.contains(kind) {
            return false;
        }
        let Some(s) = &self.skip else { return true };
        if s.scope == "all" {
            return false;
        }
        if kind == "result" {
            return true; // skipping to the end of an innings or match still shows the result
        }
        !(s.match_key.as_deref() == Some(match_key) && (s.scope == "match" || s.innings == innings))
    }

    /// What `WaitingController.answer` does besides keeping the choice: decision kinds handed over or taken back, and
    /// a skip.
    fn answered(&mut self, q: &Value, a: &Answer) {
        for (k, computer) in &a.auto {
            if KINDS.contains(&k.as_str()) {
                if *computer {
                    self.manual_kinds.remove(k);
                } else {
                    self.manual_kinds.insert(k.clone());
                }
            }
        }
        let key = q["match_key"].as_str().map(String::from);
        if q["kind"] == "result"
            && self
                .skip
                .as_ref()
                .is_some_and(|s| s.scope != "all" && s.match_key == key)
        {
            self.skip = None; // that match is over: the skip no longer applies
        }
        if let Some(scope) = a
            .skip
            .as_ref()
            .filter(|s| ["innings", "match", "all"].contains(&s.as_str()))
        {
            self.skip = Some(Skip {
                scope: scope.clone(),
                match_key: key,
                innings: q["innings"].as_i64(),
            });
        }
    }
}

/// A question to the person captaining `team`: `q` is Python's question ("kind", "team", "match_key", "innings",
/// "state", then what the kind needs, with the computer's own choice as "default").
#[derive(Clone, Debug)]
pub struct Question {
    pub team: String,
    pub q: Value,
}

/// A person's answer.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Answer {
    /// the choice (null = the computer's; for "ball", keep the bars)
    #[serde(default)]
    pub choice: Value,
    /// decision kinds to hand to the computer (true) or take back (false)
    #[serde(default)]
    pub auto: IndexMap<String, bool>,
    /// skip ahead: "innings", "match" or "all"
    #[serde(default)]
    pub skip: Option<String>,
}

/// The scorecard of a match that is over. Many hold it at once (the run, a career, the pages), and it is long: it is
/// shared, not copied.
pub type Card = Arc<Value>;

#[derive(Default)]
struct Inner {
    controllers: IndexMap<String, Controller>,
    asked: Vec<Question>,
    answers: Option<Vec<Value>>,
    context: Value,
    last_card: Option<Card>,
    report: bool,
    played: Option<Card>,
    career: Option<Arc<Resumed>>,
    next: Option<Value>,
}

/// Players no ratings know, for a run's squads, and what a career as one player goes on with.
#[derive(Default)]
pub struct Resumed {
    /// a career's competition goes on from the last match of his side: match number -> the card of a match already
    /// played. None: a run like any other
    pub cards: Option<IndexMap<i64, Card>>,
    /// the players its squads name by their place here ({"nth", "id"})
    pub men: Vec<Player>,
    /// those of them (by place) who are with their country on the day of the next match: not in its XIs
    pub out: Mutex<BTreeSet<usize>>,
}

impl Resumed {
    /// Is this man injured or away?
    pub(crate) fn is_out(&self, nth: usize) -> bool {
        let away = self.out.lock().unwrap_or_else(|e| e.into_inner());
        away.contains(&nth) || self.men.get(nth).is_some_and(|p| p.unavailable)
    }
}

/// Where the match and the people meet: the controllers of the sides that people captain, the open questions and
/// their answers. Shared by every match of a competition.
#[derive(Clone, Default)]
pub struct Desk(Arc<Mutex<Inner>>);

impl Desk {
    pub fn new(control: Option<&IndexMap<String, Option<ControlSpec>>>) -> Desk {
        let controllers = control
            .into_iter()
            .flatten()
            .map(|(t, c)| {
                (
                    t.clone(),
                    Controller::new(c.as_ref().unwrap_or(&ControlSpec::default())),
                )
            })
            .collect();
        Desk(Arc::new(Mutex::new(Inner {
            controllers,
            context: Value::Object(Default::default()),
            ..Default::default()
        })))
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Does a person play for this side, as its captain or as one man of it?
    pub(crate) fn controls(&self, team: &str) -> bool {
        self.lock().controllers.contains_key(team)
    }

    /// The one man of this side a person plays as; None: its captain, or the computer's side.
    pub(crate) fn man(&self, team: &str) -> Option<String> {
        let d = self.lock();
        d.controllers.get(team)?.man.as_ref().map(|m| m.player.clone())
    }

    /// `his_ball`: keep what the one man of this side is told before a ball of his.
    pub(crate) fn tell(&self, team: &str, now: Value) {
        let mut d = self.lock();
        let Some(m) = d.controllers.get_mut(team).and_then(|c| c.man.as_mut()) else {
            return;
        };
        let new = |last: &Value| ["match", "innings", "side", "id"].iter().any(|k| last[*k] != now[*k]);
        if m.told.last().is_none_or(new) {
            m.told.push(now.clone());
        }
        m.now = now;
    }

    /// What he was told with the coming ball.
    pub(crate) fn told_now(&self, team: &str) -> Value {
        let d = self.lock();
        let m = d.controllers.get(team).and_then(|c| c.man.as_ref());
        m.map_or(Value::Null, |m| m.now.clone())
    }

    /// What his captain told him since this was last asked (`told`, cleared).
    pub fn take_told(&self, team: &str) -> Vec<Value> {
        let mut d = self.lock();
        let m = d.controllers.get_mut(team).and_then(|c| c.man.as_mut());
        m.map_or_else(Vec::new, |m| std::mem::take(&mut m.told))
    }

    /// A career's one man, before his next match: is he sure of his place, and does he lead the side?
    pub fn set_man(&self, team: &str, sure: bool, leads: bool) {
        let mut d = self.lock();
        if let Some(m) = d.controllers.get_mut(team).and_then(|c| c.man.as_mut()) {
            (m.sure, m.leads) = (sure, leads);
        }
    }

    /// The men of a career's squads who miss the next match (`Resumed::out`).
    pub(crate) fn send_away(&self, out: BTreeSet<usize>) {
        if let Some(c) = self.players() {
            *c.out.lock().unwrap_or_else(|e| e.into_inner()) = out;
        }
    }

    pub(crate) fn manual(&self, team: &str, kind: &str, match_key: &str, innings: Option<i64>) -> bool {
        self.lock()
            .controllers
            .get(team)
            .is_some_and(|c| c.manual(kind, match_key, innings))
    }

    /// Does this side get every shot's result with the ball?
    pub(crate) fn ready(&self, team: &str) -> bool {
        self.lock().controllers.get(team).is_some_and(|c| c.ready)
    }

    pub(crate) fn set_last_balls(&self, team: &str, balls: Vec<Value>) {
        if let Some(c) = self.lock().controllers.get_mut(team) {
            c.last_balls = balls;
        }
    }

    pub(crate) fn set_context(&self, context: Value) {
        self.lock().context = context;
    }

    /// What a career goes on with, if it is one's.
    pub(crate) fn resumed(&self) -> Option<Arc<Resumed>> {
        self.players().filter(|r| r.cards.is_some())
    }

    /// The players this run's squads name by their place.
    pub(crate) fn players(&self) -> Option<Arc<Resumed>> {
        self.lock().career.clone()
    }

    pub(crate) fn set_last_card(&self, card: &Value) {
        let mut d = self.lock();
        if !d.controllers.is_empty() {
            d.last_card = Some(Arc::new(card.clone()));
        }
    }

    /// `ask_all`: open these questions together and wait for all the answers. The XI question of one man who does not
    /// lead his side is answered here: with him in it.
    pub(crate) async fn ask(&self, questions: Vec<Question>) -> Vec<Value> {
        let mut out: Vec<Option<Value>> = Vec::with_capacity(questions.len());
        {
            let mut d = self.lock();
            let mut asked = Vec::new();
            for q in questions {
                let c = d.controllers.get(&q.team).filter(|_| q.q["kind"] == "xi");
                let m = c.and_then(|c| c.man.as_ref().map(|m| (c, m)));
                let key = q.q["match_key"].as_str().unwrap_or("");
                match m.filter(|(c, _)| !c.asks_xi(key, q.q["innings"].as_i64())) {
                    Some((_, m)) => out.push(Some(with_him(&q.q, &m.player))),
                    None => {
                        out.push(None);
                        asked.push(q);
                    }
                }
            }
            if asked.is_empty() {
                return out.into_iter().flatten().collect();
            }
            d.asked = asked;
            d.answers = None;
        }
        let answers = std::future::poll_fn(|_| match self.lock().answers.take() {
            Some(a) => Poll::Ready(a),
            None => Poll::Pending,
        })
        .await;
        let mut answers = answers.into_iter();
        out.into_iter()
            .map(|a| a.or_else(|| answers.next()).unwrap_or(Value::Null))
            .collect()
    }

    /// A match is over: stop here once if the caller wants to hear of every match.
    pub(crate) async fn match_played(&self, card: &Card) {
        {
            let mut d = self.lock();
            if !d.report {
                return;
            }
            d.played = Some(card.clone());
        }
        stop_once().await
    }

    /// `before`: a career's competition stops here before every match it plays.
    pub(crate) async fn match_next(&self, a: &Value, b: &Value) {
        {
            let mut d = self.lock();
            if d.career.as_ref().is_none_or(|r| r.cards.is_none()) {
                return;
            }
            let mut m = json!({"teams": [a["name"], b["name"]]});
            for k in ["stage", "match_no", "knockout", "venue"] {
                m[k] = d.context[k].clone();
            }
            d.next = Some(m);
        }
        stop_once().await
    }
}

/// Give the caller of the run its turn, once.
async fn stop_once() {
    let mut told = false;
    std::future::poll_fn(|_| {
        if std::mem::replace(&mut told, true) {
            Poll::Ready(())
        } else {
            Poll::Pending
        }
    })
    .await
}

/// What a run needs next.
#[derive(Debug)]
pub enum Step<T> {
    /// answers to these questions, in this order
    Ask(Vec<Question>),
    /// nothing: a match of the competition is over (`report_matches`); step on with no answers
    Played(Card),
    /// nothing: this match comes next (`resume`: a career's competition, which may be left here)
    Next(Value),
    Done(T),
}

/// A match or competition being played, one step at a time.
pub struct Run<'d, T> {
    play: Pin<Box<dyn Future<Output = T> + 'd>>,
    desk: Desk,
    open: Vec<Question>,
    over: bool,
}

impl<'d, T> Run<'d, T> {
    pub(crate) fn new(desk: Desk, play: impl Future<Output = T> + 'd) -> Run<'d, T> {
        Run {
            play: Box::pin(play),
            desk,
            open: Vec::new(),
            over: false,
        }
    }

    /// Also stop after every match of a competition (`Step::Played`), for progress.
    pub fn report_matches(&mut self, on: bool) {
        self.desk.lock().report = on;
    }

    /// Before the first step: the players its squads name, and the matches of this competition already played. The run
    /// takes those as they are, plays its league in match days, and stops before every match (`Step::Next`).
    pub fn resume(&mut self, from: Resumed) {
        self.desk.lock().career = Some(Arc::new(from));
    }

    /// Where the match being played belongs in its competition: stage, match number, knockout, venue
    /// (`Controller.context`).
    pub fn context(&self) -> Value {
        self.desk.lock().context.clone()
    }

    /// The decisions that are the person's now, sorted, and the scope of a skip under way, for the captain of `team`
    /// (`Controller.manual_kinds`, `Controller.skip`).
    pub fn captain(&self, team: &str) -> Option<(Vec<String>, Option<String>)> {
        let d = self.desk.lock();
        let c = d.controllers.get(team)?;
        let kinds = c.manual_kinds.iter().cloned().collect();
        Some((kinds, c.skip.as_ref().map(|s| s.scope.clone())))
    }

    /// Where the people of this run answer (a career sets its man there before each of his matches).
    pub fn desk(&self) -> &Desk {
        &self.desk
    }

    /// The balls of the match just finished that no question brought the captain of `team` (`Controller.last_balls`).
    pub fn last_balls(&self, team: &str) -> Vec<Value> {
        let d = self.desk.lock();
        d.controllers.get(team).map_or_else(Vec::new, |c| c.last_balls.clone())
    }

    /// The scorecard of the match just finished, while its result waits (`Controller.last_card`).
    pub fn last_card(&self) -> Option<Card> {
        self.desk.lock().last_card.clone()
    }

    /// Play on to the next questions or the end. `answers`: one for each question of the last `Step::Ask`, in order
    /// (none at the start). Err if they do not match or the run is over; the run is then unchanged.
    pub fn step(&mut self, answers: Vec<Answer>) -> Result<Step<T>, String> {
        if self.over {
            return Err("the run is over".into());
        }
        if answers.len() != self.open.len() {
            return Err(format!("{} answers to {} questions", answers.len(), self.open.len()));
        }
        if !self.open.is_empty() {
            let mut d = self.desk.lock();
            for (q, a) in self.open.iter().zip(&answers) {
                if let Some(c) = d.controllers.get_mut(&q.team) {
                    c.answered(&q.q, a);
                }
            }
            d.answers = Some(answers.into_iter().map(|a| a.choice).collect());
            self.open.clear();
        }
        match self.play.as_mut().poll(&mut Context::from_waker(Waker::noop())) {
            Poll::Ready(out) => {
                self.over = true;
                Ok(Step::Done(out))
            }
            Poll::Pending => {
                let mut d = self.desk.lock();
                if let Some(card) = d.played.take() {
                    return Ok(Step::Played(card));
                }
                if let Some(m) = d.next.take() {
                    return Ok(Step::Next(m));
                }
                self.open = std::mem::take(&mut d.asked);
                Ok(Step::Ask(self.open.clone()))
            }
        }
    }

    /// Play to the end, with `decide` answering every question as it comes.
    pub fn finish(mut self, mut decide: impl FnMut(&Question) -> Answer) -> T {
        let mut answers = Vec::new();
        loop {
            match self.step(answers).expect("as many answers as questions") {
                Step::Ask(qs) => answers = qs.iter().map(&mut decide).collect(),
                Step::Played(_) | Step::Next(_) => answers = Vec::new(),
                Step::Done(out) => return out,
            }
        }
    }
}
