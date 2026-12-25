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

pub use crate::scorebook::take_seen_card;
use indexmap::IndexMap;
use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeSet;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard};
use std::task::{Context, Poll, Waker};

pub const TEST_KINDS: [&str; 4] = ["declare", "follow_on", "new_ball", "nightwatchman"];
/// Every kind of decision (`KINDS`).
pub const KINDS: [&str; 11] = [
    "toss",
    "xi",
    "bowler",
    "batter",
    "impact",
    "result",
    "ball",
    "declare",
    "follow_on",
    "new_ball",
    "nightwatchman",
];

/// How a side is captained, in a spec's `control`: `manual` lists the kinds the person decides (default: all but
/// "ball").
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ControlSpec {
    #[serde(default)]
    pub manual: Option<Vec<String>>,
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

/// `Controller`: which decisions of a side are the person's, now.
#[derive(Clone, Debug)]
struct Controller {
    manual_kinds: BTreeSet<String>,
    skip: Option<Skip>,
    ready: bool,
    /// the match's balls the person has not been shown, when no question followed them
    last_balls: Vec<Value>,
}

impl Controller {
    fn new(spec: &ControlSpec) -> Controller {
        let manual_kinds = match &spec.manual {
            Some(v) => v.iter().cloned().collect(),
            None => KINDS.iter().filter(|k| **k != "ball").map(|k| k.to_string()).collect(),
        };
        Controller {
            manual_kinds,
            skip: None,
            ready: spec.ready,
            last_balls: Vec::new(),
        }
    }

    /// `manual`: is this decision the person's, now?
    fn manual(&self, kind: &str, match_key: &str, innings: Option<i64>) -> bool {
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

#[derive(Default)]
struct Inner {
    controllers: IndexMap<String, Controller>,
    asked: Vec<Question>,
    answers: Option<Vec<Value>>,
    context: Value,
    last_card: Option<Value>,
    report: bool,
    played: Option<Value>,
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

    pub(crate) fn captains(&self, team: &str) -> bool {
        self.lock().controllers.contains_key(team)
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

    pub(crate) fn set_last_card(&self, card: &Value) {
        let mut d = self.lock();
        if !d.controllers.is_empty() {
            d.last_card = Some(card.clone());
        }
    }

    /// `ask_all`: open these questions together and wait for all the answers.
    pub(crate) async fn ask(&self, questions: Vec<Question>) -> Vec<Value> {
        {
            let mut d = self.lock();
            d.asked = questions;
            d.answers = None;
        }
        std::future::poll_fn(|_| match self.lock().answers.take() {
            Some(a) => Poll::Ready(a),
            None => Poll::Pending,
        })
        .await
    }

    /// A match is over: stop here once if the caller wants to hear of every match.
    pub(crate) async fn match_played(&self, card: &Value) {
        {
            let mut d = self.lock();
            if !d.report {
                return;
            }
            d.played = Some(card.clone());
        }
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
}

/// What a run needs next.
#[derive(Debug)]
pub enum Step<T> {
    /// answers to these questions, in this order
    Ask(Vec<Question>),
    /// nothing: a match of the competition is over (`report_matches`); step on with no answers
    Played(Value),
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

    /// The balls of the match just finished that no question brought the captain of `team` (`Controller.last_balls`).
    pub fn last_balls(&self, team: &str) -> Vec<Value> {
        let d = self.desk.lock();
        d.controllers.get(team).map_or_else(Vec::new, |c| c.last_balls.clone())
    }

    /// The scorecard of the match just finished, while its result waits (`Controller.last_card`).
    pub fn last_card(&self) -> Option<Value> {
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
                Step::Played(_) => answers = Vec::new(),
                Step::Done(out) => return out,
            }
        }
    }
}
