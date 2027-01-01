//! A person's balls, the same in limited overs and Tests (engine/match.py: `ball_record`, `hand_ball`, `ready_balls`):
//! what each delivery was, for the field replay; a ball bowled by hand made ready; and what the coming ball will be for
//! every shot the person could play, worked out while the bowler runs in.

use crate::ballmodel::{BallTable, BowledBall, FEET, HandBall, Outcome, Q_STEPS, step_q};
use crate::boundaries::{self, Ahead};
use crate::captain::Pid;
use crate::data::Player;
use crate::decisions::{spaced, text_or};
use crate::r#match::Team;
use crate::py;
use crate::pyrand::PyRandom;
use crate::scorebook::{How, Scorebook, how_out, symbol};
use crate::situation::{Shot, Stroke};
use indexmap::IndexMap;
use serde_json::{Map, Value, json};

/// The delivery just bowled, until it is logged (`_unlogged`, a Test's `_ball`).
pub(crate) struct Unlogged {
    pub o: Outcome,
    pub bowler: Pid,
    pub ph: &'static str,
    pub striker: usize,
    pub non_striker: usize,
    pub free_hit: bool,
    pub legal_before: i64,
    pub shot: Option<Shot>,
    pub bowled: Option<Value>,
}

/// The balls bowled by hand in an innings so far.
#[derive(Default)]
pub(crate) struct HandBalls {
    /// batter id -> the lengths of the balls bowled to him by hand
    seen_len: IndexMap<String, Vec<usize>>,
    /// (batter id, cell) of this over's hand-bowled balls
    over_cells: Vec<(String, usize)>,
}

impl HandBalls {
    pub fn new_over(&mut self) {
        self.over_cells.clear();
    }

    /// `hand_ball`: a ball the person bowled, made ready for the engine, and its length kept for the batter it was
    /// bowled to. guess: the length the other person, batting, said they expected.
    pub fn ready<'t>(
        &mut self,
        table: Option<&'t BallTable>,
        ball: &HandBall,
        batter: &Player,
        bowler: &Player,
        ph: &str,
        guess: Option<&str>,
    ) -> Option<BowledBall<'t>> {
        let seen = self.seen_len.entry(batter.id.clone()).or_default();
        let before: Vec<usize> = self
            .over_cells
            .iter()
            .filter(|x| x.0 == batter.id)
            .map(|x| x.1)
            .collect();
        let bb = table?.ready(ball, bowler.bowl_type.as_deref(), ph, seen, &before, guess);
        seen.push(bb.len);
        self.over_cells.push((batter.id.clone(), bb.cell));
        Some(bb)
    }
}

/// Where a delivery happens: the innings and who is in it.
pub(crate) struct Scene<'a> {
    pub pool: &'a [Player],
    pub teams: &'a [Team; 2],
    pub book: &'a Scorebook,
    pub striker: usize,
    pub non_striker: usize,
    pub bowler: Pid,
    pub ph: &'a str,
    pub free_hit: bool,
    pub legal_before: i64,
    /// its place in the ball log
    pub n: usize,
    /// the bowler's plan bars
    pub plan: i64,
}

impl Scene<'_> {
    /// `ball_record`: what a delivery was. played: the batter's bars, the shot and the ball played by hand (None: a ball
    /// worked out beforehand, whose shot the page knows). out: the card of who is out, and how.
    fn record(
        &self,
        o: &Outcome,
        sym: &str,
        played: Option<(i64, Option<&Shot>, Option<&Value>)>,
        out: Option<usize>,
        how: Option<&How>,
        score: String,
    ) -> Map<String, Value> {
        let (st, ns) = (&self.book.cards[self.striker], &self.book.cards[self.non_striker]);
        let (sp, np, bp) = (&self.pool[st.p], &self.pool[ns.p], &self.pool[self.bowler]);
        let field = &self.teams[self.book.bowl];
        let keeper = field.keeper.map(|k| self.pool[k].id.as_str());
        let role = how.and_then(|h| h.fielder_id.as_deref()).map(|f| {
            if Some(f) == keeper {
                "keeper"
            } else if f == bp.id {
                "bowler"
            } else {
                "fielder"
            }
        });
        let name = |k: usize| &self.pool[self.book.cards[k].p].name;
        let end = |k: usize| if k == self.striker { "striker" } else { "non_striker" };
        let mut r = object(json!({
            "n": self.n, "innings": self.book.number, "over": py::floordiv(self.legal_before, 6) + 1,
            "ball": py::modulo(self.legal_before, 6) + 1, "sym": sym, "phase": self.ph,
            "batter": sp.name, "batter_id": sp.id, "hand": text_or(&sp.bat_hand, "right"),
            "non_striker": np.name, "bowler": bp.name, "bowl_type": text_or(&bp.bowl_type, "pace"),
            "bowl_kind": spaced(&bp.bowl_kind), "plan": self.plan}));
        if let Some((bars, shot, _)) = played {
            r.insert("bars".into(), bars.into());
            r.insert("shot".into(), json!(shot.map(|s| &s.0)));
        }
        r.insert("bowled".into(), json!(played.and_then(|p| p.2)));
        if let Some(d) = o.direction {
            r.insert("direction".into(), d.into());
        }
        r.extend(object(json!({
            "runs": o.bat_runs, "extra": o.extra, "extra_runs": o.extra_runs, "ran": o.ran,
            "byes": o.byes, "bye_kind": o.bye_kind,
            "wicket": Some(o.wicket).filter(|w| !w.is_empty()), "out": out.map(name), "out_end": out.map(end),
            "fielder": how.and_then(|h| h.fielder.as_ref()), "fielder_role": role, "how": how.map(|h| &h.text),
            "free_hit": self.free_hit, "score": score, "batting": self.teams[self.book.bat].name})));
        r
    }

    /// The record of a ball that has been booked. bars: the batter's.
    pub fn booked(&self, u: &Unlogged, sym: &str, bars: i64) -> Value {
        let is_out = |k: &usize| self.book.cards[*k].out;
        // both were in before the ball
        let out = (!u.o.wicket.is_empty())
            .then(|| [self.striker, self.non_striker].into_iter().find(is_out))
            .flatten();
        let how = out.and_then(|k| self.book.cards[k].how.as_ref());
        let bars = u.shot.as_ref().map_or(bars, |s| s.stroke().bars());
        let played = (bars, u.shot.as_ref(), u.bowled.as_ref());
        self.record(&u.o, sym, Some(played), out, how, self.book.score_str())
            .into()
    }

    /// `ready_balls`: what the coming ball will be for every shot the person could play. rng: the match's stream, read
    /// from copies and never moved on: when the shot arrives the same numbers roll the ball. roll: the ball for a shot.
    ///
    /// {"base": what every record shares, "balls": how each differs, "of": a shot's key -> index, or a list of them by
    /// the timing's step, "rope": the ground's boundary, if known}. Where the boundary is nearer or further than the scoring
    /// model's, an index can be [the extra distance the ball reaches, index if the rope is within it, index if not]. (Python keeps the odds that a shot's timing does not touch between shots; here they are
    /// worked out each time, which gives the same.)
    pub fn ready_balls(
        &self,
        rng: &PyRandom,
        venue: Option<&str>,
        roll: impl Fn(&mut PyRandom, &Stroke) -> Ahead,
    ) -> Value {
        let mut at: Vec<(Outcome, Option<String>)> = Vec::new();
        let mut recs: Vec<Map<String, Value>> = Vec::new();
        let mut record = |o: Outcome, mut rng: PyRandom| -> usize {
            let field = &self.teams[self.book.bowl];
            let how = (!o.wicket.is_empty()).then(|| how_out(self.pool, field, &mut rng, o.wicket, self.bowler));
            let key = (o, how.as_ref().and_then(|h| h.fielder_id.clone()));
            at.iter().position(|k| *k == key).unwrap_or_else(|| {
                let out = how.is_some().then(|| self.leaving(&o));
                let (runs, wkts) = (self.book.runs + o.bat_runs + o.extra_runs, self.book.wkts);
                let score = format!("{runs}/{}", wkts + i64::from(how.is_some()));
                recs.push(self.record(&o, &symbol(&o), None, out, how.as_ref(), score));
                at.push(key);
                at.len() - 1
            })
        };
        let mut look = |s: Stroke| -> Value {
            let mut rng = rng.clone();
            match roll(&mut rng, &s) {
                Ahead::One(o) => record(o, rng).into(),
                Ahead::Two(limit, near, far) => {
                    let (short, long) = (record(near, rng.clone()), record(far, rng));
                    if short == long {
                        short.into()
                    } else {
                        json!([limit, short, long])
                    }
                }
            }
        };
        let mut of = Map::new();
        for s in shots() {
            let at_step = |i: i64| Stroke { q: step_q(i), ..s };
            let found: Value = if s.contact == Some("middle") {
                (0..=2 * Q_STEPS).map(|i| look(at_step(i))).collect()
            } else if s.intent == "leave" && s.contact.is_none() && s.wide != Some(true) {
                LEAVE_STEPS.iter().map(|i| (i.to_string(), look(at_step(*i)))).collect()
            } else {
                look(s)
            };
            of.insert(key(&s), found);
        }
        let shared = |k: &str, v: &Value| recs.iter().all(|r| r[k] == *v);
        let (mut base, mut balls) = (Map::new(), Vec::new());
        for (k, v) in recs[0].iter().filter(|(k, v)| shared(k, v)) {
            base.insert(k.clone(), v.clone());
        }
        for r in &recs {
            let own = r.iter().filter(|(k, _)| !base.contains_key(*k));
            balls.push(Value::Object(own.map(|(k, v)| (k.clone(), v.clone())).collect()));
        }
        let mut ready = json!({"base": base, "balls": balls, "of": of});
        if let Some(rope) = boundaries::oval(venue) {
            ready["rope"] = rope.dims();
        }
        ready
    }

    /// The card of who is out if a wicket falls (`danger_end` for a run out): the batter at the danger end after any runs
    /// completed.
    fn leaving(&self, o: &Outcome) -> usize {
        let (mut a, mut b) = (self.striker, self.non_striker);
        if o.wicket == "run_out" {
            if py::modulo(o.ran, 2) == 1 {
                (a, b) = (b, a);
            }
            if o.non_striker_out {
                return b;
            }
        }
        a
    }
}

fn object(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        _ => unreachable!("an object"),
    }
}

/// `LEAVE_STEPS`: a leave's quality: -1 if it would hit the stumps, else 0.2.
const LEAVE_STEPS: [i64; 2] = [0, 24];

/// `ready_key`: the parts of a shot that change what the engine makes of it, apart from its timing (webui/captain.js:
/// b3Known builds the same). A wide is a wide whatever the shot.
pub(crate) fn key(s: &Stroke) -> String {
    if s.wide == Some(true) {
        return "wide".into();
    }
    let feet = match (s.contact, s.feet) {
        (Some("miss"), f) => f.unwrap_or(""),
        // off the bat the feet say only whether he made room
        (Some("middle" | "edge"), Some("leg")) => "leg",
        _ => "",
    };
    let lbw = if s.lbw == Some(false) { "0" } else { "" };
    [s.intent, s.contact.unwrap_or(""), feet, lbw].join("|")
}

/// `ready_shots`: every shot the 3D view can send, but for its timing.
fn shots() -> Vec<Stroke<'static>> {
    let shot = |intent: &'static str| Stroke {
        intent,
        wide: Some(false),
        ..Default::default()
    };
    let leave = shot("leave");
    let mut out = vec![
        Stroke {
            wide: Some(true),
            ..leave
        },
        leave,
        Stroke {
            lbw: Some(false),
            ..leave
        },
        Stroke {
            contact: Some("pad_out"),
            ..leave
        },
    ];
    for intent in ["block", "ground", "loft"] {
        let with = |contact: &'static str, feet: Option<&'static str>, lbw: Option<bool>| Stroke {
            contact: Some(contact),
            feet,
            lbw,
            ..shot(intent)
        };
        for c in ["middle", "edge"] {
            out.extend(["in", "leg"].map(|f| with(c, Some(f), None)));
        }
        for f in FEET {
            out.extend([None, Some(false)].map(|lbw| with("miss", Some(f), lbw)));
        }
        out.push(with("pad_out", None, None));
    }
    out
}
