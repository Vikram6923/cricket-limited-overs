//! A limited-overs match (engine/match.py) as the computer plays it: toss, both innings, the bowling plan and
//! reactive changes, the result, super overs and the player of the match.
//!
//! Phase 3a covers matches with fixed XIs. Not yet ported, and refused by `Match::new` rather than played
//! differently: XIs picked from squads, rain, the Impact Player and weaker computer captains (phase 3b), a person
//! captaining (phase 6). The card has everything the golden test reads; the events (commentary lines) come with the
//! match report (phase 5).

use crate::ballmodel::{BallModel, Outcome, winning_delivery};
use crate::captain::{self, BowlingPlan, Pid, Quota};
use crate::conditions;
use crate::data::{BaselineRates, Data, Fmt, Mode, Player, phase_at};
use crate::py;
use crate::pyrand::PyRandom;
use crate::rain::{self, Dls};
use crate::scorebook::{BatInns, BowlFig, How, Partnership, dismissal_text};
use crate::situation::{Mult, Situation, bat_quality};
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
    /// pick the XI from a squad (phase 3b)
    #[serde(default)]
    pub squad: Option<Vec<PlayerSpec>>,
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
    #[serde(default)]
    pub control: Option<Value>,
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
    free_hit: bool,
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
    deliveries: Vec<(usize, Pid, i64, &'static str, &'static str)>,
    pub next_in: usize,
    pub striker: usize,
    pub non_striker: usize,
    pship: Partnership,
    pub done: bool,
    /// commentary lines (`events`)
    pub events: Vec<Value>,
    /// consecutive legal balls taking wickets, per bowler (hat-tricks)
    streak: IndexMap<Pid, i64>,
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
    fn offset(&self, m: &Match) -> i64 {
        if self.super_over {
            0
        } else {
            (m.fmt_overs() - self.max_overs) * 6
        }
    }

    /// `par_k`: scale on par runs in a shortened innings.
    fn par_k(&self, m: &Match) -> f64 {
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

    fn play(&mut self, m: &mut Match) {
        let fmt = m.fmt;
        let fielders: Vec<Pid> = self
            .allowed_bowlers
            .clone()
            .unwrap_or_else(|| m.teams[self.bowl].players.clone());
        let quota = if self.super_over {
            1
        } else {
            rain::quota(self.max_overs)
        };
        let mut quota_left: Quota = fielders.iter().map(|p| (*p, quota)).collect();
        let mut last: Option<Pid> = None;
        let mut react = if self.super_over { None } else { m.reactive(self.number) };
        let keeper = m.teams[self.bowl].keeper;
        let plan = if !self.super_over && m.use_plan {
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
                    match bowler {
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
                    }
                }
            };
            *quota_left.entry(bowler).or_insert(0) -= 1;
            self.bowl_over(m, over, bowler, ph);
            last = Some(bowler);
            if !self.done && py::modulo(self.legal, 6) == 0 {
                std::mem::swap(&mut self.striker, &mut self.non_striker);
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

    fn bowl_over(&mut self, m: &mut Match, over: i64, bowler: Pid, ph: &'static str) {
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
        while balls_in_over < 6 && !self.done {
            let sit = self.situation(m, bowler);
            let striker = self.cards[self.striker].p;
            let mut o = m.model.delivery(
                &mut m.rng,
                &base,
                &m.pool[striker],
                &m.pool[bowler],
                ph,
                &btype,
                &sit,
                self.free_hit,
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
            self.apply(m, o, bowler, &mut seq);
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

    /// `Scorebook.apply`: book one delivery.
    fn apply(&mut self, m: &mut Match, o: Outcome, bowler: Pid, seq: &mut Vec<String>) {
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
            self.wicket(m, o, bowler);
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
    fn wicket(&mut self, m: &mut Match, o: Outcome, bowler: Pid) {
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
        let new = self.next_batter(m, out);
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
    fn next_batter(&mut self, m: &Match, out: usize) -> Option<usize> {
        let all_out = self.wkts >= self.max_wkts || self.next_in >= self.cards.len();
        if all_out {
            self.done = true;
        }
        if all_out || self.legal >= self.max_overs * 6 || self.chase_won() {
            // the innings is over: nobody else comes in, and the partnership just recorded was its last
            self.new_partnership();
            return None;
        }
        let j = self.pick_next(m);
        Some(self.bring_in(j, out))
    }

    /// `pick_next`: index of the next batter (a death hitter promoted late on; a left/right pair otherwise).
    fn pick_next(&self, m: &Match) -> usize {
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
            .map(|(c, b, r, x, w)| {
                let fi = self.figs.get_index_of(b).map_or(-1, |i| i as i64);
                json!([*c as i64, fi, r, x, w])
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
fn base_for<'a>(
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
    data: &'d Data,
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
    base: Vec<BaselineRates>,
    base_spin: Vec<BaselineRates>,
    base_pace: Vec<BaselineRates>,
    conditions: Value,
    model: BallModel<'d>,
    sit: Situation<'d>,
    dls: Dls<'d>,
    use_situation: bool,
    use_plan: bool,
    use_matchups: bool,
    use_depth: bool,
    use_reactive: bool,
    pub overs: i64,
    toss_spec: Option<String>,
    decision_spec: Option<String>,
    /// win probability added, per player id
    pub wpa: IndexMap<String, f64>,
    /// the per-ball trace (scripts/trace_match.py's records), when asked for
    pub trace: Option<Vec<Value>>,
}

fn make_team(data: &Data, fmt: Fmt, spec: &TeamSpec, pool: &mut Vec<Player>) -> Result<Team, String> {
    if spec.squad.is_some() {
        return Err("XI selection from a squad is not ported yet (phase 3b)".into());
    }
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
    Ok(Team {
        name: spec.name.clone(),
        players: ps.clone(),
        keeper: Some(keeper),
        captain: capt,
        order,
        fixed_order: spec.order.as_ref().is_some_and(|o| !o.is_empty()),
    })
}

impl<'d> Match<'d> {
    /// `Match.__init__`. Err for what is not ported yet, or a spec Python would refuse.
    pub fn new(data: &'d Data, spec: &MatchSpec) -> Result<Match<'d>, String> {
        let fmt = Fmt::parse(&spec.fmt).ok_or_else(|| format!("unknown format {:?}", spec.fmt))?;
        let fmt_overs = fmt
            .overs()
            .ok_or_else(|| format!("{:?} has no over limit: not a limited-overs match", spec.fmt))?;
        if spec.rain_on {
            return Err("rain is not ported yet (phase 3b)".into());
        }
        if spec
            .control
            .as_ref()
            .is_some_and(|c| c.as_object().is_none_or(|o| !o.is_empty()))
        {
            return Err("a person captaining is not ported yet (phase 6)".into());
        }
        if spec
            .skill
            .as_ref()
            .is_some_and(|s| s.values().any(|v| ["easy", "average"].contains(&v.as_str())))
        {
            return Err("weaker computer captains are not ported yet (phase 3b)".into());
        }
        let comp = spec.comp.clone().unwrap_or_else(|| fmt.intl().to_string());
        let impact = spec.impact_player.unwrap_or(comp == "ipl" && spec.year >= 2023);
        if impact {
            return Err("the Impact Player is not ported yet (phase 3b)".into());
        }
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
        // XI selection's own stream (made even with fixed XIs, as Python does)
        streams.insert("xi".into(), PyRandom::from_int(py::crc32(&format!("xi|{seed}")) as i64));
        let mut pool = Vec::new();
        let ta = make_team(data, fmt, &spec.team_a, &mut pool)?;
        let tb = make_team(data, fmt, &spec.team_b, &mut pool)?;
        let dls = Dls::new(&sit, data.dls(fmt));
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
            overs: spec.overs.filter(|o| *o != 0).unwrap_or(fmt_overs),
            toss_spec: spec.toss.clone(),
            decision_spec: spec.decision.clone(),
            wpa: IndexMap::new(),
            trace: None,
        })
    }

    fn fmt_overs(&self) -> i64 {
        self.fmt.overs().expect("a limited-overs format")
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

    fn wp_batting(&self, inn: &Innings) -> f64 {
        if inn.super_over {
            return 0.5;
        }
        let w = self.wp_first(inn);
        if inn.number == 1 { w } else { 1.0 - w }
    }

    /// `play`: the whole match; the scorecard.
    pub fn play(&mut self) -> Value {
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
        let decision: String = match self.decision_spec.clone().filter(|d| !d.is_empty()) {
            Some(d) => d,
            None => captain::toss_decision(self.data, self.fmt, &mut self.rng, self.venue.as_deref()).into(),
        };
        let first = if decision == "bat" {
            toss_winner
        } else {
            1 - toss_winner
        };
        let second = 1 - first;
        let mut i1 = Innings::new(self, first, second, 1, None, self.overs, 10, None, None, false);
        i1.play(self);
        i1.close_partnership(self);
        let m2 = self.chase_overs(&i1);
        let target = self.dls.target(i1.runs);
        let mut i2 = Innings::new(self, second, first, 2, Some(target), m2, 10, None, None, false);
        let mut rain_log: Vec<String> = Vec::new();
        if target != i1.runs + 1 {
            rain_log.push(format!(
                "{} need {target} from {m2} overs (DLS).",
                self.teams[second].name
            ));
        }
        i2.play(self);
        i2.close_partnership(self);
        let mut result = self.result(&i1, &i2);
        let mut super_overs = Vec::new();
        if result["type"] == "tie" && result.get("no_super_over").is_none_or(|v| !truthy(v)) {
            result = self.play_super_overs(first, second, result, &mut super_overs);
        }
        let innings = [i1, i2];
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
        let mut card = json!({
            "format": self.fmt.name(), "competition": self.comp, "year": self.year, "venue": self.venue,
            "seed": self.seed, "overs": self.overs, "teams": [self.teams[0].name, self.teams[1].name],
            "xi": xi, "impact_player": {}, "rain": rain_log,
            "toss": {"winner": self.teams[toss_winner].name, "decision": decision},
            "conditions": self.conditions,
            "innings": innings.iter().map(|i| i.to_value(self)).collect::<Vec<_>>(),
            "super_overs": super_overs.iter().map(|i| i.to_value(self)).collect::<Vec<_>>(),
            "result": result,
            "events": innings.iter().chain(super_overs.iter()).flat_map(|i| i.events.iter().cloned()).collect::<Vec<_>>(),
        });
        let mut wpa: Vec<(&String, f64)> = self.wpa.iter().map(|(k, v)| (k, *v)).collect();
        captain::sort_by_key_f(&mut wpa, |kv| -kv.1);
        let impact: Map<String, Value> = wpa
            .into_iter()
            .map(|(k, v)| (k.clone(), json!(py::round(v, 3))))
            .collect();
        card["impact"] = Value::Object(impact);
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
        card
    }

    /// `chase_overs`: overs for the chase and DLS resources after the first innings.
    fn chase_overs(&mut self, i1: &Innings) -> i64 {
        let m1 = i1.max_overs;
        self.dls.r1 = Some(self.dls.res(&self.sit, m1 * 6, 0) - 0.0);
        let m2 = m1;
        self.dls.r2 = Some(self.dls.res(&self.sit, m2 * 6, 0));
        m2
    }

    /// `result`.
    fn result(&self, i1: &Innings, i2: &Innings) -> Value {
        let target = i2.target.expect("a target");
        let dls = target != i1.runs + 1 || i2.rain_stopped || (self.dls.r2.is_some() && self.dls.r2 != self.dls.r1);
        let tag = if dls { " (DLS method)" } else { "" };
        let (t1, t2) = (&self.teams[i1.bat].name, &self.teams[i2.bat].name);
        let s = |n: i64| if n != 1 { "s" } else { "" };
        if i2.runs >= target {
            let w = 10 - i2.wkts;
            let left = i2.max_overs * 6 - i2.legal;
            return json!({"type": "win", "winner": t2, "loser": t1, "by": "wickets", "margin": w,
                          "balls_left": left, "dls": dls,
                          "text": format!("{t2} won by {w} wicket{} ({left} ball{} left){tag}", s(w), s(left))});
        }
        let r = target - 1 - i2.runs;
        if r > 0 {
            return json!({"type": "win", "winner": t1, "loser": t2, "by": "runs", "margin": r, "dls": dls,
                          "text": format!("{t1} won by {r} run{}{tag}", s(r))});
        }
        json!({"type": "tie", "winner": null, "dls": dls, "text": format!("Match tied{tag}")})
    }

    /// `play_super_overs`: super overs until there is a winner; the side that batted second bats first.
    fn play_super_overs(&mut self, first: usize, second: usize, result: Value, out: &mut Vec<Innings>) -> Value {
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
            s1.play(self);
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
            s2.play(self);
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
            out.push(s1);
            out.push(s2);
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
