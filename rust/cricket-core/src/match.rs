//! A limited-overs match (engine/match.py) as the computer plays it: toss, both innings, the bowling plan and
//! reactive changes, the result, super overs and the player of the match.
//!
//! XIs from squads, rain and DLS, the Impact Player and weaker computer captains are here; a person's decisions are in
//! decisions.rs. The match is an `async fn` only so that it can wait for a person's answer (control.rs).

use crate::ballmodel::{BallModel, BallTable, Hand, HandBall, Outcome, winning_delivery};
use crate::captain::{self, BowlingPlan, Pid, Quota};
use crate::conditions;
use crate::control::{ControlSpec, Desk, Run};
use crate::data::{BaselineRates, Data, Fmt, Mode, Player, phase_at};
use crate::decisions::{Captaincy, Unlogged};
use crate::impact::{self, Cx};
use crate::judge;
use crate::py;
use crate::pyrand::PyRandom;
use crate::rain::{self, Dls};
use crate::scorebook::{BatInns, BowlFig, How, Partnership, dismissal_text};
use crate::selection;
use crate::situation::{Mult, NORMAL_BARS, Shot, Situation, bat_quality};
use crate::tables::Reactive;
use indexmap::IndexMap;
use serde::Deserialize;
use serde_json::{Map, Value, json};

// ------------------------------------------------------------------------------------------------ the spec

/// A player in a team spec: an id, or {"id", "name"}.
#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum PlayerSpec {
    Id(String),
    Named {
        id: String,
        #[serde(default)]
        name: Option<String>,
    },
}

/// A side (`make_team`'s spec).
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TeamSpec {
    pub name: String,
    #[serde(default)]
    pub players: Vec<PlayerSpec>,
    #[serde(default)]
    pub keeper: Option<String>,
    #[serde(default)]
    pub captain: Option<String>,
    /// an explicit batting order (no promotions)
    #[serde(default)]
    pub order: Option<Vec<String>>,
    /// rate the players on these years
    #[serde(default)]
    pub years: Option<(i64, i64)>,
    #[serde(default)]
    pub years_mode: Option<String>,
    #[serde(default)]
    pub team_level_as: Option<String>,
    /// pick the XI from a squad
    #[serde(default)]
    pub squad: Option<Vec<String>>,
    /// players who count toward a league's overseas limit
    #[serde(default)]
    pub overseas: Option<Vec<String>>,
    #[serde(default)]
    pub max_overseas: Option<i64>,
    /// read only by callers (a league side's home ground, a classic side's nation)
    #[serde(default)]
    pub venue: Option<String>,
    #[serde(default)]
    pub nation: Option<String>,
    /// the scoring level XI selection uses when no match gives one (`make_team` without a match)
    #[serde(default)]
    pub comp: Option<String>,
    #[serde(default)]
    pub year: Option<i64>,
}

fn yes() -> bool {
    true
}

fn default_year() -> i64 {
    2025
}

/// The day's pitch, when the caller fixes it.
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct PitchSpec {
    pub runs: f64,
    pub wkt: f64,
}

/// `simulate_match`'s arguments.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MatchSpec {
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
    #[serde(default)]
    pub toss: Option<String>,
    #[serde(default)]
    pub decision: Option<String>,
    #[serde(default)]
    pub overs: Option<i64>,
    #[serde(default = "yes")]
    pub use_situation: bool,
    #[serde(default = "yes")]
    pub use_plan: bool,
    #[serde(default = "yes")]
    pub use_venue: bool,
    #[serde(default)]
    pub pitch: Option<PitchSpec>,
    #[serde(default = "yes")]
    pub use_matchups: bool,
    #[serde(default = "yes")]
    pub use_pitch: bool,
    #[serde(default)]
    pub impact_player: Option<bool>,
    #[serde(default)]
    pub rain_on: bool,
    #[serde(default = "yes")]
    pub use_spin: bool,
    #[serde(default = "yes")]
    pub use_reactive: bool,
    /// the sides people captain, by team name
    #[serde(default)]
    pub control: Option<IndexMap<String, Option<ControlSpec>>>,
    #[serde(default)]
    pub skill: Option<IndexMap<String, String>>,
    #[serde(default = "yes")]
    pub use_depth: bool,
}

// ------------------------------------------------------------------------------------------------ teams

/// A side (`Team`).
#[derive(Clone, Debug)]
pub struct Team {
    pub name: String,
    pub players: Vec<Pid>,
    pub keeper: Option<Pid>,
    pub captain: Pid,
    /// batting order
    pub order: Vec<Pid>,
    /// the caller gave an explicit order (no promotions)
    pub fixed_order: bool,
    /// squad players not in the XI (Impact Player candidates)
    pub bench: Vec<Pid>,
    pub max_overseas: Option<i64>,
    /// the Impact Player substitution made, if any
    pub impact: Option<Value>,
    /// everyone available (XI + bench) before the toss
    pub squad: Vec<Pid>,
    /// values the Impact Player rule keeps between calls
    pub cache: impact::Cache,
}

/// `_apply_impact`: `inn` replaces `out` in the XI.
pub(crate) fn apply_impact(
    pool: &[Player],
    team: &mut Team,
    swap: (Pid, Pid),
    need: &str,
    when: String,
    gain: f64,
    inn_: Option<(i64, String)>,
) {
    let (out, inn) = swap;
    team.players = team.players.iter().map(|p| if *p == out { inn } else { *p }).collect();
    team.bench = team.bench.iter().map(|p| if *p == inn { out } else { *p }).collect();
    let (pi, po) = (&pool[inn], &pool[out]);
    let mut v = json!({"in": pi.name, "in_id": pi.id, "out": po.name, "out_id": po.id, "for": need,
                       "when": when, "gain": py::round(gain, 1)});
    if let Some((n, score)) = inn_ {
        v["innings"] = n.into();
        v["score"] = score.into();
    }
    team.impact = Some(v);
}

pub(crate) fn replace(v: &[Pid], out: Pid, inn: Pid) -> Vec<Pid> {
    v.iter().map(|p| if *p == out { inn } else { *p }).collect()
}

// ------------------------------------------------------------------------------------------------ the innings

/// Reactive bowling changes in one innings (`Match.reactive`): its stream is `m.streams[stream]`.
struct React<'d> {
    coef: &'d Reactive,
    stream: String,
    off: IndexMap<Pid, f64>,
    on: IndexMap<Pid, f64>,
    skip: Option<Pid>,
}

/// One limited-overs innings (`Innings`, with the scorebook it is built on).
pub struct Innings {
    pub bat: usize,
    pub bowl: usize,
    pub number: i64,
    pub target: Option<i64>,
    pub max_overs: i64,
    pub max_wkts: i64,
    pub super_over: bool,
    allowed_bowlers: Option<Vec<Pid>>,
    pub(crate) free_hit: bool,
    pub rain_stopped: bool,
    pub cards: Vec<BatInns>,
    pub figs: IndexMap<Pid, BowlFig>,
    pub runs: i64,
    pub wkts: i64,
    pub legal: i64,
    /// b, lb, w, nb
    pub extras: [i64; 4],
    pub fow: Vec<Value>,
    pub partnerships: Vec<Value>,
    pub overs: Vec<Value>,
    /// (striker's card, bowler, bat runs, extra, how out)
    pub(crate) deliveries: Vec<(usize, Pid, i64, &'static str, &'static str)>,
    pub next_in: usize,
    pub striker: usize,
    pub non_striker: usize,
    pub(crate) pship: Partnership,
    pub done: bool,
    /// commentary lines (`events`)
    pub events: Vec<Value>,
    /// consecutive legal balls taking wickets, per bowler (hat-tricks)
    streak: IndexMap<Pid, i64>,
    /// what each delivery was, for the highlights (`ball_log`: only when a person captains)
    pub(crate) ball_log: Vec<Value>,
    pub(crate) unlogged: Option<Unlogged>,
    /// the over log's symbol of the last ball
    pub(crate) last_sym: String,
    /// ball -> what the person was shown of it
    pub(crate) seen: IndexMap<usize, Value>,
    /// batter id -> the lengths of the balls bowled to him by hand
    seen_len: IndexMap<String, Vec<usize>>,
    /// (batter id, cell) of this over's hand-bowled balls
    over_cells: Vec<(String, usize)>,
}

const EXTRAS: [&str; 4] = ["b", "lb", "w", "nb"];

fn extra_index(e: &str) -> usize {
    EXTRAS.iter().position(|x| *x == e).expect("an extra")
}

impl Innings {
    #[allow(clippy::too_many_arguments)]
    fn new(
        m: &Match,
        bat: usize,
        bowl: usize,
        number: i64,
        target: Option<i64>,
        max_overs: i64,
        max_wkts: i64,
        order: Option<Vec<Pid>>,
        bowlers: Option<Vec<Pid>>,
        super_over: bool,
    ) -> Innings {
        let order = order.unwrap_or_else(|| m.teams[bat].order.clone());
        let mut cards: Vec<BatInns> = order
            .iter()
            .enumerate()
            .map(|(i, p)| BatInns::new(*p, i as i64 + 1))
            .collect();
        cards[0].batted = true;
        cards[1].batted = true;
        Innings {
            bat,
            bowl,
            number,
            target,
            max_overs,
            max_wkts,
            super_over,
            allowed_bowlers: bowlers,
            free_hit: false,
            rain_stopped: false,
            cards,
            figs: IndexMap::new(),
            runs: 0,
            wkts: 0,
            legal: 0,
            extras: [0; 4],
            fow: Vec::new(),
            partnerships: Vec::new(),
            overs: Vec::new(),
            deliveries: Vec::new(),
            next_in: 2,
            striker: 0,
            non_striker: 1,
            pship: Partnership {
                a: 0,
                b: 1,
                ..Default::default()
            },
            done: false,
            events: Vec::new(),
            streak: IndexMap::new(),
            ball_log: Vec::new(),
            unlogged: None,
            last_sym: String::new(),
            seen: IndexMap::new(),
            seen_len: IndexMap::new(),
            over_cells: Vec::new(),
        }
    }

    pub fn score_str(&self) -> String {
        format!("{}/{}", self.runs, self.wkts)
    }

    /// `event`: a commentary line, with what it is about.
    fn event(&mut self, text: String, kind: &str, data: &[(&str, Value)]) {
        let mut e = json!({"innings": self.number, "over": self.ball_str(), "score": self.score_str(),
                           "kind": kind, "text": text});
        for (k, v) in data {
            e[*k] = v.clone();
        }
        self.events.push(e);
    }

    // -------------------------------------------------------------------------------------- helpers

    /// `ball_str`: the ball just bowled, as scorers write it (0.6 = the 6th ball of the 1st over).
    pub fn ball_str(&self) -> String {
        let n = self.legal;
        if n == 0 {
            return "0.0".into();
        }
        format!("{}.{}", py::floordiv(n - 1, 6), py::modulo(n - 1, 6) + 1)
    }

    pub fn over_str(&self) -> String {
        format!("{}.{}", py::floordiv(self.legal, 6), py::modulo(self.legal, 6))
    }

    /// `depth`: batting still to come (the batting average indexes of the players yet to bat).
    fn depth(&self, m: &Match) -> f64 {
        let tail = m.sit.depth_table().expect("a depth table").tail;
        py::sum(
            self.cards[self.next_in..]
                .iter()
                .map(|c| bat_quality(&m.pool[c.p], tail)),
        )
    }

    /// `offset`: balls to add so the situation tables see the right balls left in a shortened innings.
    pub(crate) fn offset(&self, m: &Match) -> i64 {
        if self.super_over {
            0
        } else {
            (m.fmt_overs() - self.max_overs) * 6
        }
    }

    /// `par_k`: scale on par runs in a shortened innings.
    pub(crate) fn par_k(&self, m: &Match) -> f64 {
        if self.super_over || self.max_overs >= m.fmt_overs() {
            return 1.0;
        }
        let off = self.offset(m);
        m.dls.res(&m.sit, self.max_overs * 6, 0) / py::max2(m.sit.par_frac(off, 0), 1e-3)
    }

    fn chase_won(&self) -> bool {
        self.target.is_some_and(|t| self.runs >= t)
    }

    fn fig(&mut self, p: Pid) -> &mut BowlFig {
        self.figs.entry(p).or_insert_with(|| BowlFig::new(p))
    }

    // -------------------------------------------------------------------------------------- play

    async fn play(&mut self, m: &mut Match<'_>) {
        let fmt = m.fmt;
        let mut fielders: Vec<Pid> = self
            .allowed_bowlers
            .clone()
            .unwrap_or_else(|| m.teams[self.bowl].players.clone());
        let mut quota = if self.super_over {
            1
        } else {
            rain::quota(self.max_overs)
        };
        let mut quota_left: Quota = fielders.iter().map(|p| (*p, quota)).collect();
        let mut last: Option<Pid> = None;
        let mut react = if self.super_over { None } else { m.reactive(self.number) };
        let keeper = m.teams[self.bowl].keeper;
        let mut plan = if !self.super_over && m.use_plan {
            let Match {
                pool,
                rng,
                base,
                base_spin,
                base_pace,
                ..
            } = &mut *m;
            let base_of = |p: Pid| base_for(pool, base, base_spin, base_pace, p);
            Some(BowlingPlan::new(
                pool,
                &fielders,
                keeper,
                fmt,
                self.max_overs,
                quota,
                rng,
                &base_of,
            ))
        } else {
            None
        };
        let mut over = -1;
        while over + 1 < self.max_overs {
            over += 1;
            if self.done {
                break;
            }
            if m.rain_profile.is_some() && !self.super_over {
                let cut = self.rain_check(m, over);
                if cut == Some("stop") {
                    break;
                }
                if cut.is_some() {
                    // overs reduced: new quota, the rest chosen over by over
                    let q2 = rain::quota(self.max_overs);
                    for v in quota_left.values_mut() {
                        *v = (*v - (quota - q2)).max(0);
                    }
                    quota = q2;
                    plan = None;
                    if over >= self.max_overs {
                        break;
                    }
                }
            }
            // phases scale with a shortened innings (as powerplays do)
            let ph = if self.super_over {
                "death"
            } else {
                phase_at(over, fmt, self.max_overs)
            };
            let bowler = match self.allowed_bowlers.as_deref() {
                Some([only]) => *only,
                _ => {
                    let mut bowler = plan.as_ref().and_then(|pl| pl.bowler_for(over, last, &quota_left));
                    if let (Some(b), Some(r)) = (bowler, react.as_mut()) {
                        bowler = self.react(
                            m,
                            plan.as_ref().expect("a plan"),
                            over,
                            b,
                            last,
                            &quota_left,
                            &fielders,
                            r,
                        );
                    }
                    if let Some(b) = bowler
                        && !captain::feasible_minus(&quota_left, Some(b), self.max_overs - over - 1, Some(b))
                    {
                        bowler = None;
                    }
                    let bowler = match bowler {
                        Some(b) => b,
                        None => {
                            let skip = react.as_mut().and_then(|r| r.skip.take());
                            let mut pool_: Vec<Pid> = match skip {
                                Some(s) => fielders.iter().copied().filter(|p| *p != s).collect(),
                                None => fielders.clone(),
                            };
                            if skip.is_some()
                                && !pool_
                                    .iter()
                                    .any(|p| Some(*p) != last && quota_left.get(p).copied().unwrap_or(0) > 0)
                            {
                                pool_ = fielders.clone();
                            }
                            let Match {
                                pool,
                                rng,
                                base,
                                base_spin,
                                base_pace,
                                ..
                            } = &mut *m;
                            let base_of = |p: Pid| base_for(pool, base, base_spin, base_pace, p);
                            captain::choose_bowler(
                                pool,
                                &pool_,
                                keeper,
                                &quota_left,
                                self.max_overs - over,
                                last,
                                ph,
                                fmt,
                                rng,
                                &base_of,
                            )
                        }
                    };
                    let mut bowler = if !m.skill.is_empty() && !self.super_over {
                        self.loose_bowler(m, over, bowler, last, &quota_left)
                    } else {
                        bowler
                    };
                    if m.cap.any() {
                        let changed;
                        (bowler, changed) = self.bowler_turn(m, over, bowler, last, &mut quota_left, ph).await;
                        if changed {
                            // the Impact Player came in: the rest chosen over by over
                            fielders = m.teams[self.bowl].players.clone();
                            plan = None;
                        }
                    }
                    bowler
                }
            };
            *quota_left.entry(bowler).or_insert(0) -= 1;
            self.bowl_over(m, over, bowler, ph).await;
            last = Some(bowler);
            if !self.done && py::modulo(self.legal, 6) == 0 {
                std::mem::swap(&mut self.striker, &mut self.non_striker);
            }
            if !self.done
                && self.number == 1
                && m.impact_player
                && !self.super_over
                && !m.manual(self.bowl, "impact", None)
                && self.impact_mid_bowling(m, &mut quota_left)
            {
                // a bowler came in: the rest of the innings is chosen over by over
                fielders = m.teams[self.bowl].players.clone();
                plan = None;
            }
        }
        self.done = true;
        let left: Vec<String> = [self.striker, self.non_striker]
            .iter()
            .map(|i| &self.cards[*i])
            .filter(|c| c.batted && !c.out)
            .map(|c| format!("{} {}* ({}b)", m.pool[c.p].name, c.runs, c.balls))
            .collect();
        let mut text = format!("End of innings: {}/{} ({} ov)", self.runs, self.wkts, self.over_str());
        if !left.is_empty() {
            text = format!("{text} - {}", left.join(", "));
        }
        self.event(text, "end_of_innings", &[]);
    }

    /// `react`: reactive bowling changes; None = take the planned bowler off.
    #[allow(clippy::too_many_arguments)]
    fn react(
        &mut self,
        m: &mut Match,
        plan: &BowlingPlan,
        over: i64,
        planned: Pid,
        last: Option<Pid>,
        quota_left: &Quota,
        fielders: &[Pid],
        st: &mut React,
    ) -> Option<Pid> {
        let k = st.coef;
        let g = k.gain;
        let delta = |p: Pid| -> f64 {
            match self.figs.get(&p) {
                None => 0.0,
                Some(f) => g * (k.per_run * (f.runs as f64 - f.exp_runs) + k.per_wicket * (f.wkts as f64 - f.exp_wkts)),
            }
        };
        let rng = m.streams.get_mut(&st.stream).expect("the react stream");
        let d = delta(planned);
        if d < 0.0 {
            let rem = match plan.remaining(over, planned) {
                0 => 1,
                n => n,
            };
            let off = st.off.get(&planned).copied().unwrap_or(0.0);
            let q = py::min2(1.0, py::max2(0.0, -d - off) / rem as f64);
            st.off.insert(planned, off + q);
            if q > 0.0 && rng.random() < q {
                let f = &self.figs[&planned];
                let text = format!(
                    "{} is taken off after going for {} from {} overs.",
                    m.pool[planned].name,
                    f.runs,
                    py::floordiv(f.balls, 6)
                );
                self.event(text, "bowling_change", &[]);
                st.skip = Some(planned);
                return None;
            }
        }
        let left = (self.max_overs - over).max(1);
        let keeper = m.teams[self.bowl].keeper;
        for &p in fielders {
            if p == planned || Some(p) == last || quota_left.get(&p).copied().unwrap_or(0) <= 0 || Some(p) == keeper {
                continue;
            }
            let d = delta(p);
            if d > 0.0 {
                let on = st.on.get(&p).copied().unwrap_or(0.0);
                let a = py::min2(1.0, py::max2(0.0, d - on) / left as f64);
                st.on.insert(p, on + a);
                if a > 0.0 && rng.random() < a {
                    return Some(p);
                }
            }
        }
        Some(planned)
    }

    fn situation(&self, m: &Match, bowler: Pid) -> Mult {
        let inn = if self.target.is_none() { 1 } else { 2 };
        let striker = &m.pool[self.cards[self.striker].p];
        let mut sit = if m.use_situation {
            m.sit.multipliers(
                inn,
                self.legal + self.offset(m),
                self.wkts,
                self.runs,
                self.target,
                self.cards[self.striker].balls,
                self.par_k(m),
            )
        } else {
            Mult::default()
        };
        if m.use_matchups {
            sit = m
                .sit
                .with_matchup(&sit, striker.bat_hand.as_deref(), m.pool[bowler].bowl_kind.as_deref());
        }
        if m.use_depth && !sit.is_empty() && !self.super_over {
            sit = m.sit.with_depth(&sit, inn, self.wkts, self.depth(m));
        }
        sit
    }

    async fn bowl_over(&mut self, m: &mut Match<'_>, over: i64, bowler: Pid, ph: &'static str) {
        if m.trace.is_some() {
            let rec = json!({"t": "over", "inn": self.number, "over": over, "bowler": m.pool[bowler].id,
                             "draws": m.draws()});
            if let Some(t) = m.trace.as_mut() {
                t.push(rec);
            }
        }
        let pi = m.fmt.phase_index(ph).expect("a phase");
        let base = base_for(&m.pool, &m.base, &m.base_spin, &m.base_pace, bowler)[pi];
        let conceded0 = self.fig(bowler).runs;
        let (start_runs, start_wkts) = (self.runs, self.wkts);
        let mut balls_in_over = 0;
        let btype = m.pool[bowler]
            .bowl_type
            .clone()
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| "unknown".into());
        let mut seq: Vec<String> = Vec::new();
        self.over_cells.clear();
        while balls_in_over < 6 && !self.done {
            if m.cap.any() {
                self.ball_turn(m, bowler, ph, &seq).await;
            }
            let mut sit = self.situation(m, bowler);
            let striker = self.cards[self.striker].p;
            // a shot the person played, a ball the person bowled
            let shot = m.cap.shots[self.bat].take();
            let bowled = m.cap.balls[self.bowl].take();
            if m.cap.any() && !sit.is_empty() {
                let bb = match &shot {
                    Some(s) => s.bars(),
                    None => m.bars_of(self.bat, striker, self.number),
                };
                // bowled by hand: the ball is the plan (rolled given where it went)
                let wb = if bowled.is_some() {
                    NORMAL_BARS
                } else {
                    m.bars_of(self.bowl, bowler, self.number)
                };
                sit = m.sit.with_aggression(&sit, ph, bb, wb);
                if let Some(s) = &shot {
                    sit = Situation::with_shot(&sit, s.quality());
                }
            }
            let hand = (shot.is_some() || bowled.is_some()).then(|| {
                self.hand(
                    m.data.ball_table(m.fmt),
                    &m.pool,
                    bowler,
                    ph,
                    shot.as_ref(),
                    bowled.as_ref(),
                )
            });
            let mut o = m.model.delivery(
                &mut m.rng,
                &base,
                &m.pool[striker],
                &m.pool[bowler],
                ph,
                &btype,
                &sit,
                self.free_hit,
                hand.as_ref(),
            );
            if let Some(t) = self.target {
                o = winning_delivery(o, t - self.runs);
            }
            let wp0 = m.wp_batting(self);
            if o.legal {
                // counted first so events carry the ball they happened on
                balls_in_over += 1;
                self.legal += 1;
                let (ib, iw) = (m.pool[striker].bat[pi], m.pool[bowler].bowl[pi]);
                let f = self.fig(bowler);
                f.exp_runs += base.runs * ib.runs * iw.runs + base.wide + base.noball;
                f.exp_wkts += base.wkt * ib.wkt * iw.wkt;
            }
            if m.cap.any() {
                self.unlogged = Some(Unlogged {
                    o,
                    bowler,
                    ph,
                    striker: self.striker,
                    non_striker: self.non_striker,
                    free_hit: self.free_hit,
                    legal_before: self.legal - i64::from(o.legal),
                    shot,
                    bowled: bowled.map(|b| b.0),
                });
            }
            self.apply(m, o, bowler, &mut seq).await;
            self.flush_log(m);
            self.free_hit = o.extra == "nb" || (self.free_hit && o.extra == "w");
            if self.chase_won() || self.wkts >= self.max_wkts {
                self.done = true;
            }
            if !self.super_over {
                let d = m.wp_batting(self) - wp0;
                if o.faced {
                    let id = m.pool[striker].id.clone();
                    *m.wpa.entry(id).or_insert(0.0) += d;
                }
                let id = m.pool[bowler].id.clone();
                *m.wpa.entry(id).or_insert(0.0) -= d;
            }
        }
        if balls_in_over == 6 && self.figs[&bowler].runs == conceded0 {
            self.fig(bowler).maidens += 1;
        }
        let runs = self.runs - start_runs;
        let wp_bat = if self.super_over {
            None
        } else {
            Some(m.wp_batting(self))
        };
        self.overs
            .push(json!({"over": over + 1, "bowler": m.pool[bowler].name, "runs": runs,
                               "wkts": self.wkts - start_wkts, "total": self.runs, "wickets": self.wkts,
                               "balls": seq, "win_prob": wp_bat.map(|w| py::round(w, 3))}));
        let big = if m.fmt == Fmt::T20 { 20 } else { 18 };
        if runs >= big {
            let text = format!(
                "{runs} runs off the over from {} ({})",
                m.pool[bowler].name,
                seq.join(" ")
            );
            self.event(text, "big_over", &[]);
        }
    }

    // -------------------------------------------------------------------------------------- one delivery

    /// What a person playing by hand said about the coming ball. A ball bowled by hand is made ready and its length
    /// kept for the batter it was bowled to (`hand_ball`).
    fn hand<'a>(
        &mut self,
        table: Option<&'a BallTable>,
        pool: &[Player],
        bowler: Pid,
        ph: &str,
        shot: Option<&'a Shot>,
        bowled: Option<&(Value, HandBall)>,
    ) -> Hand<'a> {
        let text = |k: &str| shot.and_then(|s| s.text(k));
        let mut hand = Hand {
            contact: text("contact"),
            wide: shot.and_then(|s| s.flag("wide")),
            lbw: shot.and_then(|s| s.flag("lbw")),
            feet: text("feet"),
            ball: None,
        };
        if let (Some(t), Some((_, b))) = (table, bowled) {
            let pid = &pool[self.cards[self.striker].p].id;
            let seen = self.seen_len.entry(pid.clone()).or_default();
            let before: Vec<usize> = self.over_cells.iter().filter(|x| x.0 == *pid).map(|x| x.1).collect();
            let bb = t.ready(b, pool[bowler].bowl_type.as_deref(), ph, seen, &before, text("guess"));
            seen.push(bb.len);
            self.over_cells.push((pid.clone(), bb.cell));
            hand.ball = Some(bb);
        }
        hand
    }

    /// `Scorebook.apply`: book one delivery.
    async fn apply(&mut self, m: &mut Match<'_>, o: Outcome, bowler: Pid, seq: &mut Vec<String>) {
        let s = self.striker;
        let striker_id = m.pool[self.cards[s].p].id.clone();
        self.deliveries.push((s, bowler, o.bat_runs, o.extra, o.wicket));
        let total = o.bat_runs + o.extra_runs;
        self.runs += total;
        if !o.extra.is_empty() {
            self.extras[extra_index(o.extra)] += o.extra_runs - o.byes;
            if o.byes != 0 {
                self.extras[extra_index(o.bye_kind)] += o.byes;
            }
        }
        {
            let c = &mut self.cards[s];
            if o.faced {
                c.balls += 1;
                self.pship.balls += 1;
                if o.bat_runs == 0 {
                    c.dots += 1;
                }
            }
            c.runs += o.bat_runs;
            let f = self.figs.get_mut(&bowler).expect("the bowler's figures");
            if o.bat_runs == 4 {
                c.fours += 1;
                f.fours += 1;
            } else if o.bat_runs == 6 {
                c.sixes += 1;
                f.sixes += 1;
            }
        }
        self.pship.runs += total;
        if total != 0 && !self.super_over {
            // team fifties and partnership fifties (not in a super over)
            if py::floordiv(self.runs - total, 50) < py::floordiv(self.runs, 50) {
                let (a, b) = (&self.cards[self.striker], &self.cards[self.non_striker]);
                let r = 50 * py::floordiv(self.runs, 50);
                let text = format!(
                    "{r} up - {} {}* ({}b), {} {}* ({}b)",
                    m.pool[a.p].name, a.runs, a.balls, m.pool[b.p].name, b.runs, b.balls
                );
                self.event(text, "team_50", &[("runs", r.into())]);
            }
            let pr = self.pship.runs;
            if py::floordiv(pr - total, 50) < py::floordiv(pr, 50) {
                let r = 50 * py::floordiv(pr, 50);
                let (pa, pb) = (
                    &m.pool[self.cards[self.pship.a].p].name,
                    &m.pool[self.cards[self.pship.b].p].name,
                );
                let text = format!("{r} partnership between {pa} and {pb} ({}b)", self.pship.balls);
                self.event(text, "partnership", &[("runs", r.into())]);
            }
        }
        if self.pship.a == s {
            self.pship.a_runs += o.bat_runs;
        } else {
            self.pship.b_runs += o.bat_runs;
        }
        {
            let f = self.figs.get_mut(&bowler).expect("the bowler's figures");
            if o.legal {
                f.balls += 1;
                if total == 0 {
                    f.dots += 1;
                }
            }
            f.runs += o.bat_runs
                + if o.extra == "w" || o.extra == "nb" {
                    o.extra_runs - o.byes
                } else {
                    0
                };
            if o.extra == "w" {
                f.wides += 1;
            } else if o.extra == "nb" {
                f.noballs += 1;
            }
        }
        // ball symbol for the over log
        seq.push(if !o.wicket.is_empty() {
            "W".into()
        } else if o.extra == "w" {
            if o.extra_runs > 1 {
                format!("{}wd", o.extra_runs)
            } else {
                "wd".into()
            }
        } else if o.extra == "nb" {
            if o.bat_runs != 0 {
                format!("{}nb", o.bat_runs)
            } else if o.byes != 0 {
                format!("nb+{}{}", o.byes, o.bye_kind)
            } else {
                "nb".into()
            }
        } else if o.extra == "b" || o.extra == "lb" {
            format!("{}{}", o.extra_runs, o.extra)
        } else if o.bat_runs != 0 {
            o.bat_runs.to_string()
        } else {
            ".".into()
        });
        if self.unlogged.is_some() {
            self.last_sym = seq.last().cloned().unwrap_or_default();
        }
        let c = &self.cards[s];
        let before = c.runs - o.bat_runs;
        for mark in [50, 100, 150, 200] {
            let c = &self.cards[s];
            if before < mark && mark <= c.runs {
                let p = &m.pool[c.p];
                let text = format!("{} reaches {mark} ({}b, {}x4, {}x6)", p.name, c.balls, c.fours, c.sixes);
                let data = [
                    ("player_id", p.id.clone().into()),
                    ("player", p.name.clone().into()),
                    ("mark", mark.into()),
                    ("balls", c.balls.into()),
                ];
                self.event(text, "milestone", &data);
            }
        }
        if py::modulo(o.ran, 2) == 1 {
            std::mem::swap(&mut self.striker, &mut self.non_striker);
        }
        if o.legal {
            if !o.wicket.is_empty() && o.wicket != "run_out" {
                let n = self.streak.entry(bowler).or_insert(0);
                *n += 1;
                if *n == 3 {
                    self.event(format!("Hat-trick for {}!", m.pool[bowler].name), "hat_trick", &[]);
                }
            } else {
                self.streak.insert(bowler, 0);
            }
        }
        if !o.wicket.is_empty() {
            self.wicket(m, o, bowler).await;
        }
        if m.trace.is_some() {
            let rec = json!({"t": "ball", "inn": self.number, "striker": striker_id, "bowler": m.pool[bowler].id,
                             "o": [o.legal, o.faced, o.bat_runs, o.extra, o.extra_runs, o.wicket,
                                   o.non_striker_out, o.ran, o.byes, o.bye_kind],
                             "score": [self.runs, self.wkts, self.legal], "draws": m.draws()});
            if let Some(t) = m.trace.as_mut() {
                t.push(rec);
            }
        }
    }

    /// `Scorebook.wicket`.
    async fn wicket(&mut self, m: &mut Match<'_>, o: Outcome, bowler: Pid) {
        let out = if o.wicket == "run_out" && o.non_striker_out {
            self.non_striker
        } else {
            self.striker
        };
        let team = &m.teams[self.bowl];
        let k = o.wicket;
        let fielder: Option<Pid> = match k {
            "caught_keeper" | "stumped" => team.keeper,
            "caught_fielder" => {
                let fielders: Vec<Pid> = team
                    .players
                    .iter()
                    .copied()
                    .filter(|p| Some(*p) != team.keeper && *p != bowler)
                    .collect();
                if fielders.is_empty() {
                    Some(bowler)
                } else {
                    Some(*m.rng.choice(&fielders).expect("fielders"))
                }
            }
            "caught_bowler" => Some(bowler),
            "run_out" => {
                let players = team.players.clone();
                Some(*m.rng.choice(&players).expect("players"))
            }
            _ => None,
        };
        if k != "run_out" {
            self.figs.get_mut(&bowler).expect("figures").wkts += 1;
        }
        let bp = &m.pool[bowler];
        let fp = fielder.map(|f| &m.pool[f]);
        let c = &mut self.cards[out];
        c.out = true;
        c.how = Some(How {
            kind: k,
            bowler: (k != "run_out").then(|| bp.name.clone()),
            bowler_id: (k != "run_out").then(|| bp.id.clone()),
            fielder: fp.map(|f| f.name.clone()),
            fielder_id: fp.map(|f| f.id.clone()),
            text: dismissal_text(k, bp, fp),
        });
        self.wkts += 1;
        let name = m.pool[self.cards[out].p].name.clone();
        self.fow
            .push(json!({"wkt": self.wkts, "runs": self.runs, "over": self.ball_str(), "batter": name}));
        let p = self.pship;
        self.partnerships
            .push(json!({"wkt": self.wkts, "runs": p.runs, "balls": p.balls,
            "batters": [m.pool[self.cards[p.a].p].name, m.pool[self.cards[p.b].p].name],
            "split": [p.a_runs, p.b_runs]}));
        let new = self.next_batter(m, out).await;
        let c = &self.cards[out];
        let op = &m.pool[c.p];
        let how = c.how.as_ref().map_or("", |h| h.text.as_str());
        let mut text = format!(
            "{} {how} {} ({}b) {}x4 {}x6 - partnership {}",
            op.name, c.runs, c.balls, c.fours, c.sixes, p.runs
        );
        let new_name = new.map(|n| m.pool[self.cards[n].p].name.clone());
        if let Some(n) = &new_name {
            text = format!("{text} - new batter {n}");
        }
        let data = [
            ("player_id", op.id.clone().into()),
            ("partnership", p.runs.into()),
            ("new_batter", new_name.map_or(Value::Null, Value::from)),
        ];
        self.event(text, "wicket", &data);
        let f = &self.figs[&bowler];
        if k != "run_out" && f.wkts >= 5 {
            let mut ov = py::floordiv(f.balls, 6).to_string();
            if py::modulo(f.balls, 6) != 0 {
                ov = format!("{ov}.{}", py::modulo(f.balls, 6));
            }
            let text = format!("{} {ov}-{}-{}-{}", m.pool[bowler].name, f.maidens, f.runs, f.wkts);
            let data = [
                ("player_id", m.pool[bowler].id.clone().into()),
                ("wickets", f.wkts.into()),
            ];
            self.event(text, "five_wickets", &data);
        }
    }

    // -------------------------------------------------------------------------------------- the next batter

    fn new_partnership(&mut self) {
        self.pship = Partnership {
            a: self.striker,
            b: self.non_striker,
            ..Default::default()
        };
    }

    /// `next_batter`: end the innings, or bring in who comes next.
    async fn next_batter(&mut self, m: &mut Match<'_>, out: usize) -> Option<usize> {
        let all_out = self.wkts >= self.max_wkts || self.next_in >= self.cards.len();
        if all_out {
            self.done = true;
        }
        if all_out || self.legal >= self.max_overs * 6 || self.chase_won() {
            // the innings is over: nobody else comes in, and the partnership just recorded was its last
            self.new_partnership();
            return None;
        }
        if m.impact_player && !self.super_over && !m.manual(self.bat, "impact", None) {
            self.impact_mid_innings(m);
        }
        let mut j = self.pick_next(m);
        if !m.skill.is_empty() && !self.super_over {
            j = self.loose_batter(m, j);
        }
        if m.cap.any() && !self.super_over {
            self.flush_log(m); // the wicket ball goes with the next-batter question
            j = self.batter_turn(m, j).await;
        }
        Some(self.bring_in(j, out))
    }

    // -------------------------------------------------------------------------------------- rain

    /// `Match.rain_check`: at the start of an over: None, "stop" (no more play in this innings) or "reduce".
    fn rain_check(&mut self, m: &mut Match, over: i64) -> Option<&'static str> {
        let p = m.rain_profile.clone().expect("a rain profile");
        let sched = m.fmt_overs() as f64;
        if self.number == 1 {
            let k = p.get("stop1").or_else(|| p.get("cut1")).copied();
            if let Some(k) = k
                && k < 1.0
                && over == (k * sched) as i64
            {
                let (score, ov) = (self.score_str(), self.over_str());
                if p.contains_key("cut1") {
                    m.cut1 = Some((self.max_overs * 6 - self.legal, self.wkts));
                    self.event(
                        format!("Rain: the innings ends at {score} after {ov} overs."),
                        "rain",
                        &[],
                    );
                } else {
                    self.event(format!("Rain stops play at {score} after {ov} overs."), "rain", &[]);
                }
                return Some("stop");
            }
            return None;
        }
        let m2f = m.m2_final.unwrap_or(self.max_overs);
        let u = p.get("u").copied().unwrap_or(0.0);
        if p.contains_key("o2") && self.max_overs > m2f && over == 1.max((u * m2f as f64) as i64) {
            let lost = m.dls.res(&m.sit, self.max_overs * 6 - self.legal, self.wkts)
                - m.dls.res(&m.sit, m2f * 6 - self.legal, self.wkts);
            m.dls.r2 = Some(m.dls.r2.expect("R2 set") - lost);
            self.max_overs = m2f;
            self.target = Some(m.dls.target(m.innings_first_runs));
            let msg = format!(
                "Rain: the chase is reduced to {m2f} overs; revised target {} (DLS).",
                self.target.expect("a target")
            );
            self.event(msg.clone(), "rain", &[]);
            m.rain_log.push(msg);
            return Some("reduce");
        }
        if let Some(stop2) = p.get("stop2").copied() {
            let k2 = ((stop2 * m2f as f64) as i64).max(if p.contains_key("o2") {
                1.max((u * m2f as f64) as i64)
            } else {
                0
            });
            if over == k2 {
                self.rain_stopped = true;
                let (score, ov) = (self.score_str(), self.over_str());
                self.event(format!("Rain stops play at {score} after {ov} overs."), "rain", &[]);
                m.rain_log
                    .push(format!("Rain stopped play in the chase at {score} ({ov} ov)."));
                return Some("stop");
            }
        }
        None
    }

    // -------------------------------------------------------------------------------------- the Impact Player

    /// `Match.impact_mid_innings`: batting side, at the fall of a wicket: bring in a batter now if the runs he adds
    /// beat what waiting is worth.
    fn impact_mid_innings(&mut self, m: &mut Match) {
        if m.loose(self.bat).is_some() {
            return;
        }
        let sb = m.slot_balls();
        let offset = (m.fmt_overs() - self.max_overs) * 6;
        let (cx, teams) = m.split();
        let team = &mut teams[self.bat];
        if team.impact.is_some() || team.bench.is_empty() {
            return;
        }
        let brk = if self.number == 1 {
            Some(cx.best_break_swap(team, true, &sb).map_or(0.0, |b| b.0))
        } else {
            None
        };
        let rem: Vec<Pid> = self.cards[self.next_in..].iter().map(|c| c.p).collect();
        let gone: Vec<Pid> = self.cards[..self.next_in]
            .iter()
            .filter(|c| c.out)
            .map(|c| c.p)
            .collect();
        let Some((gain, out, new, i, need)) = cx.batting_swap(team, &rem, &gone, self.wkts, self.legal + offset, brk)
        else {
            return;
        };
        let when = format!("after {} overs", self.ball_str());
        apply_impact(
            cx.pool,
            team,
            (out, new),
            need,
            when,
            gain,
            Some((self.number, self.score_str())),
        );
        team.order = replace(&team.order, out, new);
        let next_in = self.next_in;
        let mut k = 0;
        self.cards.retain(|c| {
            let keep = k < next_in || c.p != out;
            k += 1;
            keep
        });
        self.cards.insert(next_in + i, BatInns::new(new, 0));
        for (k, c) in self.cards.iter_mut().enumerate() {
            c.pos = k as i64 + 1;
        }
    }

    /// `Match.impact_mid_bowling`: bowling first, at the end of an over: bring in a bowler now if the better
    /// remaining overs beat the batter the side could bring in for the chase.
    fn impact_mid_bowling(&mut self, m: &mut Match, quota_left: &mut Quota) -> bool {
        if m.loose(self.bowl).is_some() {
            return false;
        }
        let sb = m.slot_balls();
        let (cx, teams) = m.split();
        let team = &mut teams[self.bowl];
        if team.impact.is_some() || team.bench.is_empty() {
            return false;
        }
        let keep = cx.best_break_swap(team, false, &sb).map_or(0.0, |b| b.0);
        let overs_left = self.max_overs - py::floordiv(self.legal, 6);
        let Some((gain, out, new, need)) = cx.bowling_swap(team, quota_left, overs_left, &sb, keep) else {
            return false;
        };
        let when = format!("after {} overs", self.ball_str());
        apply_impact(
            cx.pool,
            team,
            (out, new),
            need,
            when,
            gain,
            Some((self.number, self.score_str())),
        );
        team.order = replace(&team.order, out, new);
        quota_left.insert(new, rain::quota(self.max_overs));
        quota_left.shift_remove(&out);
        true
    }

    // -------------------------------------------------------------------------------------- weaker captains

    /// `Match.loose_bowler`: a loose captain may give the over to someone else.
    fn loose_bowler(&mut self, m: &mut Match, over: i64, bowler: Pid, last: Option<Pid>, quota_left: &Quota) -> Pid {
        let Some(s) = m.loose(self.bowl) else {
            return bowler;
        };
        let opts = m.valid_bowlers(self.bowl, quota_left, self.max_overs - over, last);
        if opts.len() < 2 {
            return bowler;
        }
        let Match {
            pool,
            base,
            base_spin,
            base_pace,
            fmt,
            streams,
            teams,
            ..
        } = &mut *m;
        let team = &teams[self.bowl];
        let base_of = |p: Pid| base_for(pool, base, base_spin, base_pace, p);
        let values = judge::bowler_values(
            pool,
            *fmt,
            &base_of,
            &team.players,
            team.keeper,
            over,
            self.max_overs,
            &opts,
            quota_left,
        );
        judge::pick(&values, s.1, streams.get_mut("loose").expect("the loose stream")).unwrap_or(bowler)
    }

    /// `Match.loose_batter`: a loose captain may send in someone else next.
    fn loose_batter(&mut self, m: &mut Match, j: usize) -> usize {
        let s = m.loose(self.bat);
        let end = (self.next_in + 4).min(self.cards.len());
        let cands: Vec<Pid> = self.cards[self.next_in..end].iter().map(|c| c.p).collect();
        let Some(s) = s else {
            return j;
        };
        if cands.len() < 2 {
            return j;
        }
        let rem: Vec<Pid> = self.cards[self.next_in..].iter().map(|c| c.p).collect();
        let values = {
            let cx = m.cx();
            judge::batter_values(&cx, self.max_overs, self.legal, self.wkts, &rem, &cands)
        };
        let p = judge::pick(&values, s.1, m.streams.get_mut("loose").expect("the loose stream")).expect("candidates");
        (self.next_in..self.cards.len())
            .find(|k| self.cards[*k].p == p)
            .expect("the batter's card")
    }

    /// `pick_next`: index of the next batter (a death hitter promoted late on; a left/right pair otherwise).
    pub(crate) fn pick_next(&self, m: &Match) -> usize {
        let i = self.next_in;
        if m.teams[self.bat].fixed_order || self.super_over || i + 1 >= self.cards.len() {
            return i;
        }
        let balls_left = self.max_overs * 6 - self.legal;
        let late = balls_left <= if m.fmt == Fmt::T20 { 30 } else { 72 };
        let nxt = &self.cards[i..(i + 3).min(self.cards.len())];
        if late && self.wkts <= 6 {
            let death = m.fmt.phase_index("death").expect("death overs");
            let hit = |c: &BatInns| {
                let d = &m.pool[c.p].bat[death];
                d.runs * (1.0 + 2.0 * d.six)
            };
            let best = py::max_by_key(0..nxt.len(), |j| hit(&nxt[*j]) - 0.02 * *j as f64).expect("batters");
            return i + best;
        }
        let stay = if self.cards[self.striker].out {
            self.non_striker
        } else {
            self.striker
        };
        let (a, b) = (&m.pool[self.cards[i].p], &m.pool[self.cards[i + 1].p]);
        let st = &m.pool[self.cards[stay].p];
        let (pa, pb) = (captain::slot_position(a), captain::slot_position(b));
        let hand = |p: &Player| p.bat_hand.clone().filter(|h| !h.is_empty());
        if (pa - pb).abs() <= 0.4
            && hand(st).is_some()
            && hand(a) == hand(st)
            && hand(b).is_some()
            && hand(b) != hand(st)
        {
            return i + 1;
        }
        i
    }

    /// `bring_in`: the batter on card j takes the place of `out` at the crease.
    fn bring_in(&mut self, j: usize, out: usize) -> usize {
        if j != self.next_in {
            // move the chosen batter up to the next slot
            let c = self.cards.remove(j);
            self.cards.insert(self.next_in, c);
            for (i, c) in self.cards.iter_mut().enumerate() {
                c.pos = i as i64 + 1;
            }
        }
        let new = self.next_in;
        self.cards[new].batted = true;
        self.next_in += 1;
        if out == self.striker {
            self.striker = new;
        } else {
            self.non_striker = new;
        }
        self.new_partnership();
        new
    }

    fn close_partnership(&mut self, m: &Match) {
        let p = self.pship;
        if p.balls != 0 || p.runs != 0 {
            self.partnerships
                .push(json!({"wkt": self.wkts + 1, "runs": p.runs, "balls": p.balls,
                "batters": [m.pool[self.cards[p.a].p].name, m.pool[self.cards[p.b].p].name],
                "split": [p.a_runs, p.b_runs], "unbroken": true}));
        }
    }

    // -------------------------------------------------------------------------------------- output

    /// `to_dict`: the innings' scorecard.
    pub fn to_value(&self, m: &Match) -> Value {
        let team = &m.teams[self.bat];
        let how = |h: &Option<How>| -> Value {
            h.as_ref().map_or(Value::Null, |h| {
                json!({"kind": h.kind, "bowler": h.bowler, "bowler_id": h.bowler_id, "fielder": h.fielder,
                       "fielder_id": h.fielder_id, "text": h.text})
            })
        };
        let batting: Vec<Value> = self
            .cards
            .iter()
            .map(|c| {
                let p = &m.pool[c.p];
                let dismissal = if c.batted {
                    c.how.as_ref().map_or("not out".to_string(), |h| h.text.clone())
                } else {
                    "did not bat".to_string()
                };
                json!({"id": p.id, "name": p.name, "position": c.pos, "runs": c.runs, "balls": c.balls,
                       "fours": c.fours, "sixes": c.sixes, "dots": c.dots, "out": c.out, "dismissal": dismissal,
                       "how_out": how(&c.how), "batted": c.batted, "captain": c.p == team.captain,
                       "keeper": Some(c.p) == team.keeper, "hand": p.bat_hand.clone().filter(|h| !h.is_empty()).unwrap_or("right".into())})
            })
            .collect();
        let bowling: Vec<Value> = self
            .figs
            .values()
            .map(|b| {
                let p = &m.pool[b.p];
                let economy = (b.balls != 0).then(|| py::round(6.0 * b.runs as f64 / b.balls as f64, 2));
                json!({"id": p.id, "name": p.name, "balls": b.balls,
                       "overs": format!("{}.{}", py::floordiv(b.balls, 6), py::modulo(b.balls, 6)),
                       "maidens": b.maidens, "runs": b.runs, "wickets": b.wkts, "wides": b.wides,
                       "noballs": b.noballs, "dots": b.dots, "fours": b.fours, "sixes": b.sixes,
                       "economy": economy, "type": p.bowl_type.clone().filter(|t| !t.is_empty()).unwrap_or("pace".into()),
                       "kind": p.bowl_kind.clone().unwrap_or_default().replace('_', " ")})
            })
            .collect();
        let deliveries: Vec<Value> = self
            .deliveries
            .iter()
            .enumerate()
            .map(|(n, (c, b, r, x, w))| {
                let fi = self.figs.get_index_of(b).map_or(-1, |i| i as i64);
                match self.seen.get(&n) {
                    Some(s) => json!([*c as i64, fi, r, x, w, s]),
                    None => json!([*c as i64, fi, r, x, w]),
                }
            })
            .collect();
        json!({"number": self.number, "team": team.name, "bowling_team": m.teams[self.bowl].name,
               "runs": self.runs, "wickets": self.wkts, "balls": self.legal, "overs": self.over_str(),
               "target": self.target, "max_overs": self.max_overs, "rain_stopped": self.rain_stopped,
               "extras": {"b": self.extras[0], "lb": self.extras[1], "w": self.extras[2], "nb": self.extras[3]},
               "batting": batting, "bowling": bowling, "fall_of_wickets": self.fow,
               "partnerships": self.partnerships, "overs_log": self.overs, "deliveries": deliveries})
    }
}

/// `Match.base_of`: phase baselines for this bowler's deliveries (spin or pace on today's pitch).
pub(crate) fn base_for<'a>(
    pool: &[Player],
    base: &'a [BaselineRates],
    spin: &'a [BaselineRates],
    pace: &'a [BaselineRates],
    p: Pid,
) -> &'a [BaselineRates] {
    match pool[p].bowl_type.as_deref() {
        Some("spin") => spin,
        Some("pace") => pace,
        _ => base,
    }
}

// ------------------------------------------------------------------------------------------------ the match

/// `Match`.
pub struct Match<'d> {
    pub(crate) data: &'d Data,
    pub fmt: Fmt,
    pub comp: String,
    pub year: i64,
    pub venue: Option<String>,
    pub seed: i64,
    /// the match's stream: pitch, toss, plans, bowler choice, every ball, fielders
    pub rng: PyRandom,
    /// the other streams, by the names the trace gives them (spin, xi, loose, react1, react2)
    pub streams: IndexMap<String, PyRandom>,
    pub pool: Vec<Player>,
    pub teams: [Team; 2],
    pub(crate) base: Vec<BaselineRates>,
    pub(crate) base_spin: Vec<BaselineRates>,
    pub(crate) base_pace: Vec<BaselineRates>,
    pub(crate) conditions: Value,
    pub(crate) model: BallModel<'d>,
    pub(crate) sit: Situation<'d>,
    dls: Dls<'d>,
    use_situation: bool,
    use_plan: bool,
    use_matchups: bool,
    use_depth: bool,
    use_reactive: bool,
    pub overs: i64,
    toss_spec: Option<String>,
    decision_spec: Option<String>,
    /// IPL Impact Player rule: one substitute per side
    pub impact_player: bool,
    /// weaker computer captains: team name -> (chance of a loose call, temperature in runs)
    skill: IndexMap<String, (f64, f64)>,
    /// this match's rain, if it rains
    rain_profile: Option<rain::Profile>,
    pub rain_log: Vec<String>,
    /// the first innings was cut short by rain: (balls left, wickets) when it ended
    cut1: Option<(i64, i64)>,
    /// overs the chase is finally reduced to
    m2_final: Option<i64>,
    innings_first_runs: i64,
    /// win probability added, per player id
    pub wpa: IndexMap<String, f64>,
    /// the innings already played (`innings_so_far` without the current one)
    pub(crate) prev: Vec<Innings>,
    pub(crate) super_overs: Vec<Innings>,
    /// where people's answers come in, shared by every match of a competition
    pub(crate) desk: Desk,
    /// this match, for a skip to its end (`key`)
    pub(crate) key: String,
    pub(crate) cap: Captaincy,
    /// the per-ball trace (scripts/trace_match.py's records), when asked for
    pub trace: Option<Vec<Value>>,
}

/// What a squad's XI is picked with: the selection stream, the venue, the scoring level the captain can see and the
/// competition's baselines.
pub struct SelectCtx<'a> {
    pub rng: &'a mut PyRandom,
    pub venue: Option<&'a str>,
    pub runs_factor: f64,
    pub base: &'a [BaselineRates],
}

/// `make_team`: a side from its spec (players or a squad to pick the XI from).
pub fn make_team(
    data: &Data,
    fmt: Fmt,
    spec: &TeamSpec,
    pool: &mut Vec<Player>,
    ctx: &mut SelectCtx,
) -> Result<Team, String> {
    let mode = match spec.years_mode.as_deref() {
        None | Some("") => Mode::Blend,
        Some(m) => Mode::parse(m).ok_or_else(|| format!("unknown years_mode {m:?}"))?,
    };
    let mut ps: Vec<Pid> = Vec::new();
    for x in &spec.players {
        let p = match x {
            PlayerSpec::Id(id) => data.player(fmt, id, None, None, spec.years, mode),
            PlayerSpec::Named { id, name } => data.player(
                fmt,
                id,
                name.as_deref(),
                spec.team_level_as.as_deref(),
                spec.years,
                mode,
            ),
        };
        pool.push(p);
        ps.push(pool.len() - 1);
    }
    let squad_spec = spec.squad.as_ref().filter(|s| !s.is_empty());
    let mut squad: Vec<Pid> = Vec::new();
    if let Some(ids) = squad_spec {
        let overseas: Vec<&String> = spec.overseas.iter().flatten().collect();
        for id in ids {
            let mut p = data.player(fmt, id, None, None, spec.years, mode);
            p.overseas = overseas.contains(&&p.id);
            pool.push(p);
            squad.push(pool.len() - 1);
        }
        ps = selection::select_xi(
            data,
            pool,
            &squad,
            fmt,
            ctx.base,
            Some(ctx.rng),
            ctx.venue,
            ctx.runs_factor,
            spec.max_overseas,
        );
    }
    if ps.len() < 2 {
        return Err(format!("{}: a side needs at least two players", spec.name));
    }
    // {p.id: p for p in ps}: the last of a repeated id wins
    let by_id = |id: &str| ps.iter().rev().copied().find(|p| pool[*p].id == id);
    let order = match &spec.order {
        Some(o) if !o.is_empty() => {
            let mut order: Vec<Pid> = o.iter().filter_map(|i| by_id(i)).collect();
            for p in captain::batting_order(pool, &ps) {
                if !order.contains(&p) {
                    order.push(p);
                }
            }
            order
        }
        _ => captain::batting_order(pool, &ps),
    };
    let keeper = spec
        .keeper
        .as_deref()
        .and_then(by_id)
        .unwrap_or_else(|| captain::choose_keeper(pool, &ps));
    let capt = spec.captain.as_deref().and_then(by_id).unwrap_or_else(|| {
        py::max_by_key(ps.iter().copied(), |p| pool[*p].bat_balls + pool[*p].bowl_balls).expect("players")
    });
    let same = |a: Pid, b: Pid| pool[a].id == pool[b].id;
    let bench: Vec<Pid> = if squad_spec.is_some() {
        squad
            .iter()
            .copied()
            .filter(|p| !ps.iter().any(|x| same(*x, *p)))
            .collect()
    } else {
        Vec::new()
    };
    let mut all = ps.clone();
    all.extend(&bench);
    Ok(Team {
        name: spec.name.clone(),
        players: ps,
        keeper: Some(keeper),
        captain: capt,
        order,
        fixed_order: spec.order.as_ref().is_some_and(|o| !o.is_empty()),
        bench,
        max_overseas: spec.max_overseas,
        impact: None,
        squad: all,
        cache: impact::Cache::default(),
    })
}

impl<'d> Match<'d> {
    /// `Match.__init__`. Err for a spec Python would refuse.
    pub fn new(data: &'d Data, spec: &MatchSpec) -> Result<Match<'d>, String> {
        Self::at_desk(data, spec, Desk::new(spec.control.as_ref()))
    }

    /// A match whose people answer at `desk` (the spec's own `control` is not read).
    pub(crate) fn at_desk(data: &'d Data, spec: &MatchSpec, desk: Desk) -> Result<Match<'d>, String> {
        let fmt = Fmt::parse(&spec.fmt).ok_or_else(|| format!("unknown format {:?}", spec.fmt))?;
        let fmt_overs = fmt
            .overs()
            .ok_or_else(|| format!("{:?} has no over limit: not a limited-overs match", spec.fmt))?;
        let comp = spec.comp.clone().unwrap_or_else(|| fmt.intl().to_string());
        let venue = spec.venue.clone();
        let seed = spec.seed;
        let mut rng = PyRandom::from_int(seed);
        let base0 = data.baseline(fmt, &comp, spec.year)?;
        // conditions: venue factor x the day's pitch
        let vf = if spec.use_venue {
            conditions::venue_factor(data, fmt, venue.as_deref())
        } else {
            conditions::VenueFactor {
                runs: 1.0,
                wkt: 1.0,
                known: false,
                name: venue.clone(),
            }
        };
        let pitch = match spec.pitch {
            Some(p) => (p.runs, p.wkt),
            None if spec.use_pitch => conditions::draw_pitch(data, fmt, &mut rng, Some(&comp)),
            None => (1.0, 1.0),
        };
        let cr = vf.runs * pitch.0;
        let cw = vf.wkt * pitch.1;
        let base = conditions::apply(&base0, cr, cw);
        let mut streams = IndexMap::new();
        let spin = if spec.use_spin {
            let (r, w, s) = conditions::spin_edge(data, fmt, venue.as_deref(), seed);
            if let Some(s) = s {
                streams.insert("spin".to_string(), s);
            }
            (r, w)
        } else {
            (0.0, 0.0)
        };
        let (base_spin, base_pace) = conditions::by_type(data, &base, spin, fmt);
        let mut report = conditions::pitch_report(cr, cw).to_string();
        if let Some(sr) = conditions::spin_report(spin.0, spin.1) {
            report = format!("{report}; {sr}");
        }
        let conditions = json!({"venue": venue, "venue_known": vf.known, "venue_runs": py::round(vf.runs, 3),
            "venue_wkt": py::round(vf.wkt, 3), "pitch_runs": py::round(pitch.0, 3),
            "pitch_wkt": py::round(pitch.1, 3), "report": report,
            "spin_edge": {"runs": py::round(spin.0, 3), "wkt": py::round(spin.1, 3)}});
        let sit = Situation::new(data, fmt, &comp, spec.year);
        // XI selection from squads: its own stream (so it doesn't shift the ball-by-ball stream), the venue and the
        // scoring level of ground x day's pitch that the captain can see
        let mut sel_rng = PyRandom::from_int(py::crc32(&format!("xi|{seed}")) as i64);
        let mut pool = Vec::new();
        let (ta, tb) = {
            let mut ctx = SelectCtx {
                rng: &mut sel_rng,
                venue: venue.as_deref(),
                runs_factor: cr,
                base: &base0,
            };
            let ta = make_team(data, fmt, &spec.team_a, &mut pool, &mut ctx)?;
            let tb = make_team(data, fmt, &spec.team_b, &mut pool, &mut ctx)?;
            (ta, tb)
        };
        streams.insert("xi".into(), sel_rng);
        let mut overs = spec.overs.filter(|o| *o != 0).unwrap_or(fmt_overs);
        // rain: a real match's interruption pattern for the host country, own stream
        let mut rain_profile = None;
        let mut rain_log = Vec::new();
        if spec.rain_on && spec.overs.is_none_or(|o| o == 0) {
            let (prof, rng) = rain::sample(data, fmt, venue.as_deref(), Some(&comp), seed);
            streams.insert("rain".into(), rng);
            rain_profile = prof;
        }
        if let Some(start) = rain_profile.as_ref().and_then(|p| p.get("start")) {
            overs = rain::min_overs(fmt).max(py::round_int(start * fmt_overs as f64));
            rain_log.push(format!("Rain before the start: {overs} overs a side."));
        }
        let dls = Dls::new(&sit, data.dls(fmt));
        let impact_player = spec.impact_player.unwrap_or(comp == "ipl" && spec.year >= 2023);
        let names = [spec.team_a.name.clone(), spec.team_b.name.clone()];
        let skill: IndexMap<String, (f64, f64)> = names
            .iter()
            .filter_map(|n| {
                let lv = spec.skill.as_ref()?.get(n)?;
                judge::level(lv).map(|l| (n.clone(), l))
            })
            .collect();
        streams.insert(
            "loose".into(),
            PyRandom::from_int(py::crc32(&format!("loose|{seed}")) as i64),
        );
        Ok(Match {
            data,
            fmt,
            comp,
            year: spec.year,
            venue,
            seed,
            rng,
            streams,
            pool,
            teams: [ta, tb],
            base,
            base_spin,
            base_pace,
            conditions,
            model: BallModel::new(data.basics(fmt)),
            sit,
            dls,
            use_situation: spec.use_situation,
            use_plan: spec.use_plan,
            use_matchups: spec.use_matchups,
            use_depth: spec.use_depth && data.depth(fmt).is_some(),
            use_reactive: spec.use_reactive,
            overs,
            toss_spec: spec.toss.clone(),
            decision_spec: spec.decision.clone(),
            impact_player,
            skill,
            rain_profile,
            rain_log,
            cut1: None,
            m2_final: None,
            innings_first_runs: 0,
            wpa: IndexMap::new(),
            prev: Vec::new(),
            super_overs: Vec::new(),
            key: format!("{seed}|{}|{}", names[0], names[1]),
            cap: Captaincy::new([desk.captains(&names[0]), desk.captains(&names[1])]),
            desk,
            trace: None,
        })
    }

    fn fmt_overs(&self) -> i64 {
        self.fmt.overs().expect("a limited-overs format")
    }

    /// `_slot_balls`: balls faced per match by each batting position.
    pub(crate) fn slot_balls(&self) -> Vec<f64> {
        self.data
            .selection(self.fmt)
            .map(|m| m.balls_by_slot.clone())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| vec![20.0; 11])
    }

    /// What the Impact Player and judge values are computed from, and the teams to change.
    pub(crate) fn split(&mut self) -> (Cx<'_>, &mut [Team; 2]) {
        let Match {
            pool,
            base,
            teams,
            data,
            fmt,
            ..
        } = self;
        let cx = Cx {
            pool,
            fmt: *fmt,
            base,
            table: data.impact(Fmt::T20), // (the one table, for every format)
        };
        (cx, teams)
    }

    pub(crate) fn cx(&self) -> Cx<'_> {
        Cx {
            pool: &self.pool,
            fmt: self.fmt,
            base: &self.base,
            table: self.data.impact(Fmt::T20),
        }
    }

    /// `loose`: (chance, temperature) when this computer side makes a loose call now, else None.
    fn loose(&mut self, team: usize) -> Option<(f64, f64)> {
        let s = *self.skill.get(&self.teams[team].name)?;
        let rng = self.streams.get_mut("loose").expect("the loose stream");
        (rng.random() < s.0).then_some(s)
    }

    /// `valid_bowlers`: who may bowl the next over (the keeper only if no one else can).
    pub(crate) fn valid_bowlers(&self, team: usize, quota_left: &Quota, left: i64, last: Option<Pid>) -> Vec<Pid> {
        let t = &self.teams[team];
        let out: Vec<Pid> = t
            .players
            .iter()
            .copied()
            .filter(|p| Some(*p) != last && quota_left.get(p).copied().unwrap_or(0) > 0)
            .filter(|p| captain::feasible_minus(quota_left, Some(*p), left - 1, Some(*p)))
            .collect();
        let no_keeper: Vec<Pid> = out.iter().copied().filter(|p| Some(*p) != t.keeper).collect();
        if no_keeper.is_empty() { out } else { no_keeper }
    }

    /// `impact_swap`: Impact Player at the innings break, the biggest gain in the discipline still to come
    /// (`need_bowl`: the side that batted first).
    pub(crate) fn impact_swap(&mut self, team: usize, need_bowl: bool) {
        if self.loose(team).is_some() {
            return;
        }
        let sb = self.slot_balls();
        let (cx, teams) = self.split();
        let t = &mut teams[team];
        if t.impact.is_some() || t.bench.is_empty() {
            return;
        }
        let Some((gain, out, inn)) = cx.best_break_swap(t, need_bowl, &sb) else {
            return;
        };
        let need = if need_bowl { "bowl" } else { "bat" };
        apply_impact(cx.pool, t, (out, inn), need, "innings break".into(), gain, None);
        t.order = if !need_bowl && !t.fixed_order {
            captain::batting_order(cx.pool, &t.players)
        } else {
            replace(&t.order, out, inn)
        };
    }

    /// `loose_xi`: a loose captain may leave out a better player: one swap with the bench, likelier the less it
    /// costs.
    fn loose_xi(&mut self, team: usize) {
        let s = self.loose(team);
        let t = &self.teams[team];
        let mut bench: Vec<Pid> = t
            .squad
            .iter()
            .copied()
            .filter(|p| !t.players.contains(p) && !t.bench.contains(p))
            .collect();
        bench.extend(&t.bench);
        let Some(s) = s else {
            return;
        };
        if bench.is_empty() {
            return;
        }
        let sb = self.slot_balls();
        let cx = self.cx();
        let pool = &self.pool;
        let now = judge::xi_value(&cx, &t.order, t.keeper, &sb);
        let n_os = t.players.iter().filter(|p| pool[**p].overseas).count() as i64;
        let mut opts: Vec<((Pid, Pid), f64)> = Vec::new();
        for &out in &t.players {
            if Some(out) == t.keeper {
                continue;
            }
            for &new in &bench {
                if t.max_overseas
                    .is_some_and(|m| pool[new].overseas && !pool[out].overseas && n_os >= m)
                {
                    continue;
                }
                let xi = replace(&t.players, out, new);
                let v = judge::xi_value(&cx, &captain::batting_order(pool, &xi), t.keeper, &sb) - now;
                opts.push(((out, new), v));
            }
        }
        if opts.is_empty() {
            return;
        }
        let rng = self.streams.get_mut("loose").expect("the loose stream");
        let (out, new) = judge::pick(&opts, s.1, rng).expect("options");
        let t = &mut self.teams[team];
        t.players = replace(&t.players, out, new);
        t.order = captain::batting_order(&self.pool, &t.players);
        if t.bench.contains(&new) {
            t.bench = replace(&t.bench, new, out);
        }
        if t.captain == out {
            let pool = &self.pool;
            t.captain = py::max_by_key(t.players.iter().copied(), |p| pool[*p].bat_balls + pool[*p].bowl_balls)
                .expect("players");
        }
    }

    /// Draws so far on each stream (the trace's "draws").
    pub fn draws(&self) -> Value {
        let mut m = Map::new();
        m.insert("match".into(), self.rng.draws().into());
        for (k, r) in &self.streams {
            m.insert(k.clone(), r.draws().into());
        }
        Value::Object(m)
    }

    /// `reactive`: state for reactive bowling changes in this innings (own stream), or None if off.
    fn reactive(&mut self, number: i64) -> Option<React<'d>> {
        if !self.use_reactive {
            return None;
        }
        let coef = self.data.reactive(self.fmt)?;
        let stream = format!("react{number}");
        let rng = PyRandom::from_int(py::crc32(&format!("react|{}|{number}", self.seed)) as i64);
        self.streams.insert(stream.clone(), rng);
        Some(React {
            coef,
            stream,
            off: IndexMap::new(),
            on: IndexMap::new(),
            skip: None,
        })
    }

    /// `wp_first`: win probability of the side batting first, at the current state of `inn`.
    fn wp_first(&self, inn: &Innings) -> f64 {
        let (n, off) = (inn.max_overs * 6, inn.offset(self));
        if inn.number == 1 {
            if inn.done || inn.wkts >= 10 || inn.legal >= n {
                return self.sit.win_prob_first(n + off, 9, inn.runs, inn.par_k(self), off);
            }
            return self
                .sit
                .win_prob_first(inn.legal + off, inn.wkts, inn.runs, inn.par_k(self), off);
        }
        let need = inn.target.expect("a target") - inn.runs;
        if need <= 0 {
            return 0.0;
        }
        if inn.wkts >= 10 || inn.legal >= n {
            return if need == 1 { 0.5 } else { 1.0 };
        }
        1.0 - self
            .sit
            .win_prob_chase(inn.legal + off, inn.wkts, need, inn.par_k(self))
    }

    pub(crate) fn wp_batting(&self, inn: &Innings) -> f64 {
        if inn.super_over {
            return 0.5;
        }
        let w = self.wp_first(inn);
        if inn.number == 1 { w } else { 1.0 - w }
    }

    /// The whole match with every decision the computer's: the scorecard. A side with a controller plays as Python's
    /// base `Controller` answers, None to everything.
    pub fn play(&mut self) -> Value {
        let desk = self.desk.clone();
        Run::new(desk, self.play_on()).finish(|_| Default::default())
    }

    /// `play`: the whole match, stopping wherever a person is asked; the scorecard.
    pub(crate) async fn play_on(&mut self) -> Value {
        let (a, b) = (0usize, 1usize);
        let toss_winner = match self.toss_spec.as_deref() {
            Some("a") => a,
            Some("b") => b,
            _ => {
                if self.rng.random() < 0.5 {
                    a
                } else {
                    b
                }
            }
        };
        let spec_decision = self.decision_spec.clone().filter(|d| !d.is_empty());
        let mut decision: String = match spec_decision.clone() {
            Some(d) => d,
            None => captain::toss_decision(self.data, self.fmt, &mut self.rng, self.venue.as_deref()).into(),
        };
        if spec_decision.is_none() && self.loose(toss_winner).is_some() {
            decision = if decision == "bat" { "bowl".into() } else { "bat".into() };
        }
        decision = self.ask_toss(toss_winner, decision).await;
        let first = if decision == "bat" {
            toss_winner
        } else {
            1 - toss_winner
        };
        let second = 1 - first;
        for (t, bat_first) in [(first, true), (second, false)] {
            if self.impact_player {
                // XI and substitutes are named after the toss
                let sb = self.slot_balls();
                let (cx, teams) = self.split();
                cx.choose_xi(&mut teams[t], bat_first, &sb);
            }
            if self.skill.contains_key(&self.teams[t].name) {
                self.loose_xi(t);
            }
        }
        if self.cap.any() {
            let toss = format!("{} won the toss and chose to {decision}.", self.teams[toss_winner].name);
            self.ask_xis(first, second, &toss).await;
        }
        let mut i1 = Innings::new(self, first, second, 1, None, self.overs, 10, None, None, false);
        i1.play(self).await;
        i1.close_partnership(self);
        self.innings_first_runs = i1.runs;
        if self.impact_player {
            // batted first: the best bowler for the defence; has bowled: the best batter for the chase
            for (t, need_bowl) in [(first, true), (second, false)] {
                if self.manual(t, "impact", None) {
                    self.ask_break_impact(t, need_bowl, &mut i1).await;
                } else {
                    self.impact_swap(t, need_bowl);
                }
            }
        }
        let mut result;
        if self.rain_profile.as_ref().is_some_and(|p| p.contains_key("stop1")) {
            // washed out during the first innings or at the break
            self.rain_log.push("Rain: no further play possible.".into());
            self.prev.push(i1);
            result = json!({"type": "no_result", "winner": null, "text": "No result"});
        } else {
            let m2 = self.chase_overs(&i1);
            let target = self.dls.target(i1.runs);
            let mut i2 = Innings::new(self, second, first, 2, Some(target), m2, 10, None, None, false);
            if target != i1.runs + 1 {
                let msg = format!("{} need {target} from {m2} overs (DLS).", self.teams[second].name);
                self.rain_log.push(msg);
            }
            self.prev.push(i1);
            i2.play(self).await;
            i2.close_partnership(self);
            let i1 = self.prev.pop().expect("the first innings");
            result = self.result(&i1, &i2);
            self.prev.extend([i1, i2]);
        }
        if result["type"] == "tie" && result.get("no_super_over").is_none_or(|v| !truthy(v)) {
            result = self.play_super_overs(first, second, result).await;
        }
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
        let impact_player: Map<String, Value> = self
            .teams
            .iter()
            .filter_map(|t| t.impact.clone().map(|v| (t.name.clone(), v)))
            .collect();
        let mut card = json!({
            "format": self.fmt.name(), "competition": self.comp, "year": self.year, "venue": self.venue,
            "seed": self.seed, "overs": self.overs, "teams": [self.teams[0].name, self.teams[1].name],
            "xi": xi, "impact_player": impact_player, "rain": self.rain_log,
            "toss": {"winner": self.teams[toss_winner].name, "decision": decision},
            "conditions": self.conditions,
            "innings": self.prev.iter().map(|i| i.to_value(self)).collect::<Vec<_>>(),
            "super_overs": self.super_overs.iter().map(|i| i.to_value(self)).collect::<Vec<_>>(),
            "result": result,
            "events": self.prev.iter().chain(&self.super_overs).flat_map(|i| i.events.iter().cloned()).collect::<Vec<_>>(),
        });
        let mut wpa: Vec<(&String, f64)> = self.wpa.iter().map(|(k, v)| (k, *v)).collect();
        captain::sort_by_key_f(&mut wpa, |kv| -kv.1);
        let impact: Map<String, Value> = wpa
            .into_iter()
            .map(|(k, v)| (k.clone(), json!(py::round(v, 3))))
            .collect();
        card["impact"] = Value::Object(impact);
        if self.cap.any() {
            let log: Map<String, Value> = [0, 1]
                .into_iter()
                .filter(|t| self.cap.sides[*t])
                .map(|t| {
                    (
                        self.teams[t].name.clone(),
                        Value::Array(std::mem::take(&mut self.cap.log[t])),
                    )
                })
                .collect();
            card["captaincy"] = Value::Object(log);
        }
        // runs worth one whole win at the break: converts win probability added into runs for the player of the match
        let s = py::round_int(self.sit.scale);
        let slope = self.sit.win_prob_chase(0, 0, s - 5, 1.0) - self.sit.win_prob_chase(0, 0, s + 5, 1.0);
        card["runs_per_win"] = json!(py::round(10.0 / py::max2(slope, 1e-3), 1));
        card["player_of_match"] = player_of_match(&card, self.fmt);
        if let Some(tp) = turning_point(&card) {
            let ev = json!({"innings": tp["innings"], "over": tp["over"].to_string(), "score": tp["score"],
                            "kind": "turning_point", "text": tp["text"]});
            card["turning_point"] = tp;
            card["events"].as_array_mut().expect("events").push(ev);
        }
        self.ask_result(&card).await;
        card
    }

    /// `chase_overs`: overs for the chase and DLS resources after the first innings.
    fn chase_overs(&mut self, i1: &Innings) -> i64 {
        let p = self.rain_profile.clone().unwrap_or_default();
        let sched = self.fmt_overs();
        let m1 = i1.max_overs;
        let cut = match self.cut1 {
            Some((b, w)) => self.dls.res(&self.sit, b, w),
            None => 0.0,
        };
        self.dls.r1 = Some(self.dls.res(&self.sit, m1 * 6, 0) - cut);
        let mut m2 = m1;
        if let Some(o2) = p.get("o2") {
            let m2f = m1.min(rain::min_overs(self.fmt).max(py::round_int(o2 * sched as f64)));
            self.m2_final = Some(m2f);
            let u = p.get("u").copied().unwrap_or(0.0);
            if p.contains_key("cut1") || (u * m2f as f64) as i64 == 0 {
                // reduced before the chase starts
                m2 = m2f;
                if m2 < m1 {
                    self.rain_log
                        .push(format!("Rain at the break: the chase is reduced to {m2} overs."));
                }
            }
        }
        self.dls.r2 = Some(self.dls.res(&self.sit, m2 * 6, 0));
        m2
    }

    /// `result`.
    fn result(&mut self, i1: &Innings, i2: &Innings) -> Value {
        let target = i2.target.expect("a target");
        let dls = target != i1.runs + 1 || i2.rain_stopped || (self.dls.r2.is_some() && self.dls.r2 != self.dls.r1);
        let tag = if dls { " (DLS method)" } else { "" };
        let (t1, t2) = (self.teams[i1.bat].name.clone(), self.teams[i2.bat].name.clone());
        let s = |n: i64| if n != 1 { "s" } else { "" };
        if i2.runs >= target {
            let w = 10 - i2.wkts;
            let left = i2.max_overs * 6 - i2.legal;
            return json!({"type": "win", "winner": t2, "loser": t1, "by": "wickets", "margin": w,
                          "balls_left": left, "dls": dls,
                          "text": format!("{t2} won by {w} wicket{} ({left} ball{} left){tag}", s(w), s(left))});
        }
        if i2.rain_stopped {
            if i2.legal < rain::min_overs(self.fmt) * 6 {
                return json!({"type": "no_result", "winner": null, "text": "No result"});
            }
            let used = self.dls.r2.expect("R2 set") - self.dls.res(&self.sit, i2.max_overs * 6 - i2.legal, i2.wkts);
            let par = self.dls.par(i1.runs, used) as i64;
            self.rain_log.push(format!("DLS par score at the stoppage: {par}."));
            if i2.runs > par {
                // ahead of par when play ended: a win by runs, as scorers record it
                let r = i2.runs - par;
                return json!({"type": "win", "winner": t2, "loser": t1, "by": "runs", "margin": r, "dls": true,
                              "par": par, "text": format!("{t2} won by {r} run{} (DLS method, par {par})", s(r))});
            }
            if i2.runs == par {
                return json!({"type": "tie", "winner": null, "no_super_over": true, "dls": true, "par": par,
                              "text": format!("Match tied (DLS method, par {par})")});
            }
            let r = par - i2.runs;
            return json!({"type": "win", "winner": t1, "loser": t2, "by": "runs", "margin": r, "dls": true,
                          "par": par, "text": format!("{t1} won by {r} run{} (DLS method)", s(r))});
        }
        let r = target - 1 - i2.runs;
        if r > 0 {
            return json!({"type": "win", "winner": t1, "loser": t2, "by": "runs", "margin": r, "dls": dls,
                          "text": format!("{t1} won by {r} run{}{tag}", s(r))});
        }
        json!({"type": "tie", "winner": null, "dls": dls, "text": format!("Match tied{tag}")})
    }

    /// `play_super_overs`: super overs until there is a winner; the side that batted second bats first.
    async fn play_super_overs(&mut self, first: usize, second: usize, result: Value) -> Value {
        let (mut bat_first, mut bat_second) = (second, first);
        let mut out_before: [Vec<Pid>; 2] = [Vec::new(), Vec::new()];
        let mut bowled_last: [Option<Pid>; 2] = [None, None];
        let death = self.fmt.phase_index("death").expect("death overs");
        for n in 1..=20i64 {
            let base = self.base[death];
            let (bats1, bowler1) = captain::super_over_picks(
                &self.pool,
                &self.teams[bat_first].players,
                &base,
                self.fmt,
                &out_before[bat_first],
                bowled_last[bat_first],
            );
            let (bats2, bowler2) = captain::super_over_picks(
                &self.pool,
                &self.teams[bat_second].players,
                &base,
                self.fmt,
                &out_before[bat_second],
                bowled_last[bat_second],
            );
            bowled_last[bat_first] = Some(bowler1);
            bowled_last[bat_second] = Some(bowler2);
            let mut s1 = Innings::new(
                self,
                bat_first,
                bat_second,
                100 + 2 * n - 1,
                None,
                1,
                2,
                Some(bats1),
                Some(vec![bowler2]),
                true,
            );
            s1.play(self).await;
            let mut s2 = Innings::new(
                self,
                bat_second,
                bat_first,
                100 + 2 * n,
                Some(s1.runs + 1),
                1,
                2,
                Some(bats2),
                Some(vec![bowler1]),
                true,
            );
            s2.play(self).await;
            for s in [&s1, &s2] {
                for c in s.cards.iter().filter(|c| c.out) {
                    if !out_before[s.bat].contains(&c.p) {
                        out_before[s.bat].push(c.p);
                    }
                }
            }
            let (r1, r2) = (s1.runs, s2.runs);
            let text1 = format!("{} {}/{}", self.teams[s1.bat].name, s1.runs, s1.wkts);
            let text2 = format!("{} {}/{}", self.teams[s2.bat].name, s2.runs, s2.wkts);
            let (wb, lb) = if r1 > r2 { (s1.bat, s2.bat) } else { (s2.bat, s1.bat) };
            self.super_overs.extend([s1, s2]);
            if r1 != r2 {
                let so = if n == 1 {
                    "super over".to_string()
                } else {
                    format!("{n} super overs")
                };
                let (w, l) = (&self.teams[wb].name, &self.teams[lb].name);
                return json!({"type": "win", "winner": w, "loser": l, "by": "super_over", "margin": null,
                              "text": format!("Match tied; {w} won the {so} ({text1}, {text2})")});
            }
            std::mem::swap(&mut bat_first, &mut bat_second);
        }
        result
    }
}

/// A match to play step by step, stopping wherever a person (the spec's `control`) is asked.
pub fn start_match<'d>(data: &'d Data, spec: &MatchSpec) -> Result<Run<'d, Value>, String> {
    let mut m = Match::new(data, spec)?;
    Ok(Run::new(m.desk.clone(), async move { m.play_on().await }))
}

fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64() != Some(0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    }
}

fn int(v: &Value) -> i64 {
    v.as_i64().unwrap_or_else(|| panic!("an int, not {v}"))
}

/// `player_of_match`: a balanced score plus win probability added converted into runs.
pub fn player_of_match(card: &Value, fmt: Fmt) -> Value {
    let inns = card["innings"].as_array().expect("innings");
    let balls = match inns.iter().map(|i| int(&i["balls"])).sum::<i64>() {
        0 => 1,
        b => b,
    };
    let rate = inns.iter().map(|i| int(&i["runs"])).sum::<i64>() as f64 / balls as f64;
    let wkt_val = if fmt == Fmt::T20 { 20 } else { 25 };
    let mut score: IndexMap<String, f64> = IndexMap::new();
    let mut names: IndexMap<String, String> = IndexMap::new();
    let mut team_of: IndexMap<String, String> = IndexMap::new();
    let s = |v: &Value| v.as_str().expect("a string").to_string();
    for i in inns {
        for b in i["batting"].as_array().expect("batting") {
            if !b["batted"].as_bool().unwrap_or(false) {
                continue;
            }
            let id = s(&b["id"]);
            names.insert(id.clone(), s(&b["name"]));
            team_of.insert(id.clone(), s(&i["team"]));
            let (runs, bb) = (int(&b["runs"]), int(&b["balls"]));
            let prev = score.get(&id).copied().unwrap_or(0.0);
            score.insert(id, prev + runs as f64 + 0.5 * (runs as f64 - bb as f64 * rate));
        }
        for w in i["bowling"].as_array().expect("bowling") {
            let id = s(&w["id"]);
            names.insert(id.clone(), s(&w["name"]));
            team_of.insert(id.clone(), s(&i["bowling_team"]));
            let prev = score.get(&id).copied().unwrap_or(0.0);
            let v = prev
                + (wkt_val * int(&w["wickets"])) as f64
                + 0.5 * (int(&w["balls"]) as f64 * rate - int(&w["runs"]) as f64);
            score.insert(id, v);
        }
        for b in i["batting"].as_array().expect("batting") {
            let h = &b["how_out"];
            let (Some(fid), Some(kind)) = (h.get("fielder_id").and_then(Value::as_str), h.get("kind")) else {
                continue;
            };
            if fid.is_empty()
                || !["caught_fielder", "caught_keeper", "stumped", "run_out"].contains(&kind.as_str().unwrap_or(""))
            {
                continue;
            }
            let prev = score.get(fid).copied().unwrap_or(0.0);
            score.insert(fid.to_string(), prev + 5.0);
            team_of.entry(fid.to_string()).or_insert_with(|| s(&i["bowling_team"]));
            names.entry(fid.to_string()).or_insert_with(|| s(&h["fielder"]));
        }
    }
    let win = card["result"]
        .get("winner")
        .and_then(Value::as_str)
        .filter(|w| !w.is_empty());
    for (pid, v) in score.iter_mut() {
        if let Some(w) = win
            && team_of.get(pid).map(String::as_str) == Some(w)
        {
            *v += 25.0;
        }
    }
    if score.is_empty() {
        return json!({});
    }
    let impact = card.get("impact").and_then(Value::as_object);
    let imp = |pid: &str| impact.and_then(|m| m.get(pid)).and_then(Value::as_f64);
    let k = card
        .get("runs_per_win")
        .and_then(Value::as_f64)
        .filter(|k| *k != 0.0)
        .unwrap_or(if fmt == Fmt::T20 { 140.0 } else { 270.0 });
    let total: Vec<(&String, f64)> = score
        .iter()
        .map(|(pid, s)| (pid, s + k * imp(pid).unwrap_or(0.0)))
        .collect();
    let (best, t) = py::max_by_key(total, |(_, t)| *t).expect("players");
    json!({"id": best, "name": names[best], "team": team_of[best], "score": py::round(t, 1),
           "impact": imp(best)})
}

/// `turning_point`: the over with the biggest swing in the first-batting side's win probability.
pub fn turning_point(card: &Value) -> Option<Value> {
    let mut best: Option<(f64, &Value, &Value)> = None;
    let mut prev: Option<f64> = None;
    for inn in card["innings"].as_array()? {
        for o in inn["overs_log"].as_array()? {
            let Some(wp) = o.get("win_prob").and_then(Value::as_f64) else {
                continue;
            };
            let wp1 = if int(&inn["number"]) == 1 { wp } else { 1.0 - wp };
            if let Some(p) = prev {
                let sw = wp1 - p;
                if best.is_none_or(|b| sw.abs() > b.0.abs()) {
                    best = Some((sw, inn, o));
                }
            }
            prev = Some(wp1);
        }
    }
    let (sw, inn, o) = best?;
    let first = int(&inn["number"]) == 1;
    let gainer = if (sw > 0.0) == first {
        &inn["team"]
    } else {
        &inn["bowling_team"]
    };
    let gainer = gainer.as_str().expect("a team");
    let which = if first { "first" } else { "second" };
    let (runs, wkts) = (int(&o["runs"]), int(&o["wkts"]));
    let runs_t = format!("{runs} run{}", if runs == 1 { "" } else { "s" });
    let wk = if wkts != 0 {
        format!(", {wkts} wicket{}", if wkts == 1 { "" } else { "s" })
    } else {
        String::new()
    };
    let pct = py::round(sw.abs() * 100.0, 0);
    Some(json!({"innings": inn["number"], "over": o["over"],
                "score": format!("{}/{}", int(&o["total"]), int(&o["wickets"])),
                "swing": py::round(sw.abs(), 3), "bowler": o["bowler"], "runs": runs, "wickets": wkts,
                "towards": gainer, "which": which,
                "text": format!("Turning point: over {} of the {which} innings ({}: {runs_t}{wk}) swung the match {pct:.0}% towards {gainer}",
                                o["over"], o["bowler"].as_str().unwrap_or(""))}))
}
