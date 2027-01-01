//! The scorecard of one innings, whatever the format (engine/scorebook.py): batting cards, bowling figures, extras,
//! fall of wickets, partnerships, the over log and events.
//!
//! Python's `Scorebook` is the base class of both kinds of innings. Here an innings holds one and lends out its
//! fields (`Deref`): match.rs for limited overs, test_match.rs for Tests. Python's `apply` calls the format's
//! `next_batter` in the middle of booking a wicket; here the innings books a ball in three steps (`apply`, `wicket`,
//! then, once it knows who comes in, `wicket_event`), because choosing the next batter may wait for a person.

use crate::ballmodel::Outcome;
use crate::captain::{Pid, sort_by_key_f};
use crate::data::Player;
use crate::r#match::Team;
use crate::py;
use crate::pyrand::PyRandom;
use crate::situation::py_int;
use indexmap::IndexMap;
use serde_json::{Map, Value, json};

/// `BatInns`: one batter's innings.
#[derive(Clone, Debug, PartialEq)]
pub struct BatInns {
    pub p: Pid,
    pub pos: i64,
    pub runs: i64,
    pub balls: i64,
    pub fours: i64,
    pub sixes: i64,
    pub dots: i64,
    pub out: bool,
    pub how: Option<How>,
    pub batted: bool,
}

impl BatInns {
    pub fn new(p: Pid, pos: i64) -> BatInns {
        BatInns {
            p,
            pos,
            runs: 0,
            balls: 0,
            fours: 0,
            sixes: 0,
            dots: 0,
            out: false,
            how: None,
            batted: false,
        }
    }
}

/// How a batter was out (`how`).
#[derive(Clone, Debug, PartialEq)]
pub struct How {
    pub kind: &'static str,
    pub bowler: Option<String>,
    pub bowler_id: Option<String>,
    pub fielder: Option<String>,
    pub fielder_id: Option<String>,
    pub text: String,
}

/// `BowlFig`: a bowler's figures.
#[derive(Clone, Debug, PartialEq)]
pub struct BowlFig {
    pub p: Pid,
    /// what his ratings predicted for the balls he bowled (reactive changes)
    pub exp_runs: f64,
    pub exp_wkts: f64,
    pub balls: i64,
    pub runs: i64,
    pub wkts: i64,
    pub maidens: i64,
    pub wides: i64,
    pub noballs: i64,
    pub dots: i64,
    pub fours: i64,
    pub sixes: i64,
}

impl BowlFig {
    pub fn new(p: Pid) -> BowlFig {
        BowlFig {
            p,
            exp_runs: 0.0,
            exp_wkts: 0.0,
            balls: 0,
            runs: 0,
            wkts: 0,
            maidens: 0,
            wides: 0,
            noballs: 0,
            dots: 0,
            fours: 0,
            sixes: 0,
        }
    }
}

/// `dismissal_text`.
pub fn dismissal_text(kind: &str, bowler: &Player, fielder: Option<&Player>) -> String {
    let f = || fielder.map_or("", |f| f.name.as_str());
    match kind {
        "bowled" => format!("b {}", bowler.name),
        "lbw" => format!("lbw b {}", bowler.name),
        "caught_bowler" => format!("c & b {}", bowler.name),
        "caught_keeper" => format!("c †{} b {}", f(), bowler.name),
        "caught_fielder" => format!("c {} b {}", f(), bowler.name),
        "stumped" => format!("st †{} b {}", f(), bowler.name),
        "hit_wicket" => format!("hit wicket b {}", bowler.name),
        "run_out" => match fielder {
            Some(f) => format!("run out ({})", f.name),
            None => "run out".to_string(),
        },
        k => k.to_string(),
    }
}

/// `how_out`: how a batter was out, for his card: the dismissal and who took part (a catch in the field, or a run out,
/// is anyone's: drawn from rng). team: the fielding side.
pub fn how_out(pool: &[Player], team: &Team, rng: &mut PyRandom, k: &'static str, bowler: Pid) -> How {
    let fielder: Option<Pid> = match k {
        "caught_keeper" | "stumped" => team.keeper,
        "caught_fielder" => {
            let fielders: Vec<Pid> = team
                .players
                .iter()
                .copied()
                .filter(|p| Some(*p) != team.keeper && *p != bowler)
                .collect();
            Some(rng.choice(&fielders).copied().unwrap_or(bowler))
        }
        "caught_bowler" => Some(bowler),
        "run_out" => Some(*rng.choice(&team.players).expect("players")),
        _ => None,
    };
    let bp = &pool[bowler];
    let fp = fielder.map(|f| &pool[f]);
    How {
        kind: k,
        bowler: (k != "run_out").then(|| bp.name.clone()),
        bowler_id: (k != "run_out").then(|| bp.id.clone()),
        fielder: fp.map(|f| f.name.clone()),
        fielder_id: fp.map(|f| f.id.clone()),
        text: dismissal_text(k, bp, fp),
    }
}

/// Each player's (player id, place of his team in "teams") figure: one man can be in both teams.
pub(crate) type ByMan<T> = IndexMap<(String, usize), T>;

/// `put_impact`: each player's impact on the card: card["impact"], player id -> win probability added, biggest first. A man
/// in both teams has a figure for each side as well, in card["impact_teams"][team].
pub(crate) fn put_impact(card: &mut Value, wpa: &ByMan<f64>) {
    let mut total: IndexMap<&str, f64> = IndexMap::new();
    for ((pid, _), v) in wpa {
        *total.entry(pid).or_insert(0.0) += v;
    }
    let mut rows: Vec<(&str, f64)> = total.into_iter().collect();
    sort_by_key_f(&mut rows, |r| -r.1);
    let figure = |(pid, v): (&str, f64)| (pid.to_string(), py::round(v, 3).into());
    card["impact"] = Value::Object(rows.into_iter().map(figure).collect());
    put_by_team(
        card,
        "impact",
        wpa.iter().map(|(k, v)| (k.clone(), py::round(*v, 3).into())).collect(),
    );
}

/// `put_by_team`: card[field + "_teams"][team][player id] for the men who are in both teams.
pub(crate) fn put_by_team(card: &mut Value, field: &str, values: ByMan<Value>) {
    for ((pid, team), v) in &values {
        if values.contains_key(&(pid.clone(), 1 - team)) {
            let name = card["teams"][*team].as_str().expect("a team").to_string();
            card[format!("{field}_teams")][name][pid] = v.clone();
        }
    }
}

/// `of_team`: a player's card[field] ("impact", "points") for one of the two teams, None if he has none.
pub(crate) fn of_team<'c>(card: &'c Value, field: &str, pid: &str, team: &str) -> Option<&'c Value> {
    let own = card.get(format!("{field}_teams")).and_then(Value::as_object);
    if let Some(own) = own.filter(|o| o.values().any(|men| men.get(pid).is_some())) {
        return own.get(team)?.get(pid);
    }
    card.get(field)?.get(pid)
}

pub(crate) fn impact_of(card: &Value, pid: &str, team: &str) -> Option<f64> {
    of_team(card, "impact", pid, team).and_then(Value::as_f64)
}

/// `all_out`: was an innings of a scorecard bowled out? Ten wickets, or in a Test fewer with nobody left to come in.
pub(crate) fn all_out(inn: &Value) -> bool {
    inn["wickets"].as_i64().is_some_and(|w| w >= 10) || inn["ended"] == "all out"
}

/// A partnership (`pship`): its batters are cards of the innings.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Partnership {
    pub runs: i64,
    pub balls: i64,
    pub a: usize,
    pub b: usize,
    pub a_runs: i64,
    pub b_runs: i64,
}

const EXTRAS: [&str; 4] = ["b", "lb", "w", "nb"];

fn extra_index(e: &str) -> usize {
    EXTRAS.iter().position(|x| *x == e).expect("an extra")
}

/// A wicket just booked: whose card, and what his partnership was worth.
pub struct Out {
    pub card: usize,
    pship: i64,
}

/// `Scorebook`.
pub struct Scorebook {
    /// the two sides: places in the match's `teams`
    pub bat: usize,
    pub bowl: usize,
    pub number: i64,
    /// team fifties and partnership fifties as events (off in a super over)
    pub log_milestones: bool,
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
    /// every delivery: (striker, bowler, bat runs, extra, how out)
    pub deliveries: Vec<(Pid, Pid, i64, &'static str, &'static str)>,
    /// ball -> what the person was shown of it
    pub seen: IndexMap<usize, Value>,
    pub next_in: usize,
    pub striker: usize,
    pub non_striker: usize,
    pub pship: Partnership,
    pub done: bool,
    /// commentary lines
    pub events: Vec<Value>,
    /// consecutive legal balls taking wickets, per bowler (hat-tricks)
    pub streak: IndexMap<Pid, i64>,
    /// the score when the over being bowled began (None before the first), for the live score
    pub over_from: Option<i64>,
    /// a Test's (day, session) now, for the events
    pub stamp: Option<(i64, i64)>,
    /// a catch a person held himself, and one he dropped (fielding.rs), until the ball is booked
    pub caught_by: Option<Pid>,
    pub dropped: Option<(String, Pid)>,
    /// the reviews each side has left, once it has lost one (drs.rs)
    pub reviews: [Option<i64>; 2],
}

/// `over_balls`: the balls of the over last bowled, whole, from an innings's `ball_log`: a pause shows them, whoever
/// chose the first of them.
pub(crate) fn over_balls(log: &[Value]) -> Vec<Value> {
    let Some(last) = log.last() else {
        return Vec::new();
    };
    let of_it = log[log.len().saturating_sub(24)..]
        .iter()
        .filter(|b| b["over"] == last["over"]);
    of_it.map(|b| b["sym"].clone()).collect()
}

impl Scorebook {
    /// `order`: the batting order of this innings.
    pub fn new(bat: usize, bowl: usize, number: i64, order: &[Pid]) -> Scorebook {
        let mut cards: Vec<BatInns> = order
            .iter()
            .enumerate()
            .map(|(i, p)| BatInns::new(*p, i as i64 + 1))
            .collect();
        cards[0].batted = true;
        cards[1].batted = true;
        Scorebook {
            bat,
            bowl,
            number,
            log_milestones: true,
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
            seen: IndexMap::new(),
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
            over_from: None,
            stamp: None,
            caught_by: None,
            dropped: None,
            reviews: [None; 2],
        }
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

    pub fn score_str(&self) -> String {
        format!("{}/{}", self.runs, self.wkts)
    }

    /// `event`: a commentary line, with what it is about.
    pub fn event(&mut self, text: String, kind: &str, data: &[(&str, Value)]) {
        let mut e = json!({"innings": self.number, "over": self.ball_str(), "score": self.score_str(),
                           "kind": kind, "text": text});
        for (k, v) in data {
            e[*k] = v.clone();
        }
        if let (Some((day, session)), Value::Object(e)) = (self.stamp, &mut e) {
            e.entry("day").or_insert(day.into());
            e.entry("session").or_insert(session.into());
        }
        self.events.push(e);
    }

    /// `spell`: the overs he has bowled in a row from this end before the one he is bowling.
    pub fn spell(&self, name: &str) -> i64 {
        let (mut n, mut i) = (0, self.overs.len() as i64 - 2);
        while i >= 0 && self.overs[i as usize]["bowler"] == name {
            n += 1;
            i -= 2;
        }
        n
    }

    // what the live score shows of the over, the stand and the bowlers (engine/match.py `live`)

    pub fn over_runs(&self) -> i64 {
        self.runs - self.over_from.unwrap_or(self.runs)
    }

    pub fn partnership(&self, pool: &[Player]) -> Value {
        let (p, name) = (&self.pship, |k: usize| &pool[self.cards[k].p].name);
        json!({"runs": p.runs, "balls": p.balls, "split": [[name(p.a), p.a_runs], [name(p.b), p.b_runs]]})
    }

    /// kind: how he bowls, where the board shows it
    pub fn bowler_line(&self, pool: &[Player], f: &BowlFig, kind: Option<String>) -> Value {
        let mut v = json!({"name": pool[f.p].name});
        if let Some(k) = kind {
            v["kind"] = k.into();
        }
        let line = json!({"overs": format!("{}.{}", py::floordiv(f.balls, 6), py::modulo(f.balls, 6)),
               "maidens": f.maidens, "runs": f.runs, "wkts": f.wkts,
               "streak": self.streak.get(&f.p).copied().unwrap_or(0)});
        let line = line.as_object().expect("an object").clone();
        v.as_object_mut().expect("an object").extend(line);
        v
    }

    pub fn fig(&mut self, p: Pid) -> &mut BowlFig {
        self.figs.entry(p).or_insert_with(|| BowlFig::new(p))
    }

    // -------------------------------------------------------------------------------------- one delivery

    /// `apply`: book one delivery, all but what a wicket brings.
    pub fn apply(&mut self, pool: &[Player], o: &Outcome, bowler: Pid, seq: &mut Vec<String>) {
        let s = self.striker;
        self.deliveries
            .push((self.cards[s].p, bowler, o.bat_runs, o.extra, o.wicket));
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
        if total != 0 && self.log_milestones {
            self.fifties(pool, total);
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
        seq.push(symbol(o));
        let before = self.cards[s].runs - o.bat_runs;
        for mark in [50, 100, 150, 200] {
            let c = &self.cards[s];
            if before < mark && mark <= c.runs {
                let p = &pool[c.p];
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
            self.swap_ends();
        }
        if o.legal {
            if !o.wicket.is_empty() && o.wicket != "run_out" {
                let n = self.streak.entry(bowler).or_insert(0);
                *n += 1;
                if *n == 3 {
                    self.event(format!("Hat-trick for {}!", pool[bowler].name), "hat_trick", &[]);
                }
            } else {
                self.streak.insert(bowler, 0);
            }
        }
    }

    /// Team fifties and partnership fifties.
    fn fifties(&mut self, pool: &[Player], total: i64) {
        if py::floordiv(self.runs - total, 50) < py::floordiv(self.runs, 50) {
            let (a, b) = (&self.cards[self.striker], &self.cards[self.non_striker]);
            let r = 50 * py::floordiv(self.runs, 50);
            let text = format!(
                "{r} up - {} {}* ({}b), {} {}* ({}b)",
                pool[a.p].name, a.runs, a.balls, pool[b.p].name, b.runs, b.balls
            );
            self.event(text, "team_50", &[("runs", r.into())]);
        }
        let pr = self.pship.runs;
        if py::floordiv(pr - total, 50) < py::floordiv(pr, 50) {
            let r = 50 * py::floordiv(pr, 50);
            let (pa, pb) = (
                &pool[self.cards[self.pship.a].p].name,
                &pool[self.cards[self.pship.b].p].name,
            );
            let text = format!("{r} partnership between {pa} and {pb} ({}b)", self.pship.balls);
            self.event(text, "partnership", &[("runs", r.into())]);
        }
    }

    /// `wicket`, up to the choice of the next batter: who is out and how. rng: the match's stream (who takes a catch).
    pub fn wicket(&mut self, pool: &[Player], team: &Team, rng: &mut PyRandom, o: &Outcome, bowler: Pid) -> Out {
        let out = if o.wicket == "run_out" && o.non_striker_out {
            self.non_striker
        } else {
            self.striker
        };
        if o.wicket != "run_out" {
            self.figs.get_mut(&bowler).expect("figures").wkts += 1;
        }
        let mut how = how_out(pool, team, rng, o.wicket, bowler);
        if let Some(by) = self.caught_by.take() {
            let by = &pool[by];
            how.fielder = Some(by.name.clone());
            how.fielder_id = Some(by.id.clone());
            how.text = dismissal_text(o.wicket, &pool[bowler], Some(by));
        }
        let c = &mut self.cards[out];
        c.out = true;
        c.how = Some(how);
        self.wkts += 1;
        let name = &pool[self.cards[out].p].name;
        self.fow
            .push(json!({"wkt": self.wkts, "runs": self.runs, "over": self.ball_str(), "batter": name}));
        let p = self.pship;
        self.partnerships
            .push(json!({"wkt": self.wkts, "runs": p.runs, "balls": p.balls,
            "batters": [pool[self.cards[p.a].p].name, pool[self.cards[p.b].p].name],
            "split": [p.a_runs, p.b_runs]}));
        Out {
            card: out,
            pship: p.runs,
        }
    }

    /// The rest of `wicket`: its commentary line, with who came in, and a bowler's five wickets.
    pub fn wicket_event(&mut self, pool: &[Player], o: &Outcome, bowler: Pid, out: &Out, new: Option<usize>) {
        let c = &self.cards[out.card];
        let op = &pool[c.p];
        let how = c.how.as_ref().map_or("", |h| h.text.as_str());
        let mut text = format!(
            "{} {how} {} ({}b) {}x4 {}x6 - partnership {}",
            op.name, c.runs, c.balls, c.fours, c.sixes, out.pship
        );
        let new_name = new.map(|n| pool[self.cards[n].p].name.clone());
        if let Some(n) = &new_name {
            text = format!("{text} - new batter {n}");
        }
        let data = [
            ("player_id", op.id.clone().into()),
            ("partnership", out.pship.into()),
            ("new_batter", new_name.map_or(Value::Null, Value::from)),
        ];
        self.event(text, "wicket", &data);
        let f = &self.figs[&bowler];
        if o.wicket != "run_out" && f.wkts >= 5 {
            let mut ov = py::floordiv(f.balls, 6).to_string();
            if py::modulo(f.balls, 6) != 0 {
                ov = format!("{ov}.{}", py::modulo(f.balls, 6));
            }
            let text = format!("{} {ov}-{}-{}-{}", pool[bowler].name, f.maidens, f.runs, f.wkts);
            let data = [
                ("player_id", pool[bowler].id.clone().into()),
                ("wickets", f.wkts.into()),
            ];
            self.event(text, "five_wickets", &data);
        }
    }

    // -------------------------------------------------------------------------------------- the next batter

    /// The batters change ends.
    pub fn swap_ends(&mut self) {
        std::mem::swap(&mut self.striker, &mut self.non_striker);
    }

    pub fn new_partnership(&mut self) {
        self.pship = Partnership {
            a: self.striker,
            b: self.non_striker,
            ..Default::default()
        };
    }

    /// Positions as the cards now lie.
    pub fn renumber(&mut self) {
        for (i, c) in self.cards.iter_mut().enumerate() {
            c.pos = i as i64 + 1;
        }
    }

    /// `bring_in`: the batter on card j takes the place of `out` at the crease.
    pub fn bring_in(&mut self, j: usize, out: usize) -> usize {
        self.bring_in_for(j, out == self.striker)
    }

    /// `bring_in`, for the striker or for the other batter.
    pub fn bring_in_for(&mut self, j: usize, striker: bool) -> usize {
        if j != self.next_in {
            // move the chosen batter up to the next slot
            let c = self.cards.remove(j);
            self.cards.insert(self.next_in, c);
            self.renumber();
        }
        let new = self.next_in;
        self.cards[new].batted = true;
        self.next_in += 1;
        if striker {
            self.striker = new;
        } else {
            self.non_striker = new;
        }
        self.new_partnership();
        new
    }

    pub fn close_partnership(&mut self, pool: &[Player]) {
        let p = self.pship;
        if p.balls != 0 || p.runs != 0 {
            self.partnerships
                .push(json!({"wkt": self.wkts + 1, "runs": p.runs, "balls": p.balls,
                "batters": [pool[self.cards[p.a].p].name, pool[self.cards[p.b].p].name],
                "split": [p.a_runs, p.b_runs], "unbroken": true}));
        }
    }

    // -------------------------------------------------------------------------------------- what was watched

    /// `take_seen` for this innings.
    pub fn take_seen(&mut self, pool: &[Player], items: &[SeenItem]) {
        for (num, n, bat, rec) in items {
            if *num != self.number || *n < 0 {
                continue;
            }
            let n = *n as usize;
            let Some(d) = self.deliveries.get(n) else { continue };
            if Some(pool[d.0].id.as_str()) != *bat {
                continue;
            }
            if self.seen.get(&n).is_some_and(|o| o["src"] == "3d") && rec["src"] != "3d" {
                continue;
            }
            self.seen.insert(n, rec.clone());
        }
    }

    // -------------------------------------------------------------------------------------- output

    /// `to_dict`: the innings' scorecard; `state`: what the format adds to its header (`state_dict`).
    pub fn to_value(&self, pool: &[Player], teams: &[Team; 2], state: Value) -> Value {
        let team = &teams[self.bat];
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
                let p = &pool[c.p];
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
                let p = &pool[b.p];
                let economy = (b.balls != 0).then(|| py::round(6.0 * b.runs as f64 / b.balls as f64, 2));
                json!({"id": p.id, "name": p.name, "balls": b.balls,
                       "overs": format!("{}.{}", py::floordiv(b.balls, 6), py::modulo(b.balls, 6)),
                       "maidens": b.maidens, "runs": b.runs, "wickets": b.wkts, "wides": b.wides,
                       "noballs": b.noballs, "dots": b.dots, "fours": b.fours, "sixes": b.sixes,
                       "economy": economy, "type": p.bowl_type.clone().filter(|t| !t.is_empty()).unwrap_or("pace".into()),
                       "kind": p.bowl_kind.clone().unwrap_or_default().replace('_', " ")})
            })
            .collect();
        let place: IndexMap<Pid, usize> = self.cards.iter().enumerate().map(|(i, c)| (c.p, i)).collect();
        let deliveries: Vec<Value> = self
            .deliveries
            .iter()
            .enumerate()
            .map(|(n, (c, b, r, x, w))| {
                let ci = place.get(c).map_or(-1, |i| *i as i64);
                let fi = self.figs.get_index_of(b).map_or(-1, |i| i as i64);
                match self.seen.get(&n) {
                    Some(s) => json!([ci, fi, r, x, w, s]),
                    None => json!([ci, fi, r, x, w]),
                }
            })
            .collect();
        let mut card = Map::new();
        for (k, v) in [
            ("number", self.number.into()),
            ("team", team.name.clone().into()),
            ("bowling_team", teams[self.bowl].name.clone().into()),
            ("runs", self.runs.into()),
            ("wickets", self.wkts.into()),
            ("balls", self.legal.into()),
            ("overs", Value::from(self.over_str())),
        ] {
            card.insert(k.into(), v);
        }
        if let Value::Object(state) = state {
            card.extend(state);
        }
        let extras: Map<String, Value> = EXTRAS
            .iter()
            .zip(self.extras)
            .map(|(k, v)| (k.to_string(), v.into()))
            .collect();
        for (k, v) in [
            ("extras", Value::Object(extras)),
            ("batting", batting.into()),
            ("bowling", bowling.into()),
            ("fall_of_wickets", self.fow.clone().into()),
            ("partnerships", self.partnerships.clone().into()),
            ("overs_log", self.overs.clone().into()),
            ("deliveries", deliveries.into()),
        ] {
            card.insert(k.into(), v);
        }
        Value::Object(card)
    }
}

/// `ball_symbol`: a delivery in the over log.
pub fn symbol(o: &Outcome) -> String {
    if !o.wicket.is_empty() {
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
    }
}

/// What the person was shown of a ball, checked and clamped: (innings, ball, batter id, record).
pub type SeenItem<'v> = (i64, i64, Option<&'v str>, Value);

/// `_seen_items`: what the person was shown of some balls, checked and clamped: (innings, ball, batter id, record).
pub fn seen_items(seen: Option<&Value>) -> Vec<SeenItem<'_>> {
    let mut out = Vec::new();
    for s in seen.and_then(Value::as_array).into_iter().flatten().take(200) {
        let Some(src) = s
            .get("src")
            .and_then(Value::as_str)
            .filter(|x| ["3d", "hl"].contains(x))
        else {
            continue;
        };
        let (Some(num), Some(n)) = (py_int(s.get("inn")), py_int(s.get("n"))) else {
            continue;
        };
        let mut rec = json!({"src": src});
        for (k, lo, hi) in [
            ("ang", -180.0, 180.0),
            ("reach", 0.0, 1.2),
            ("len", -1.0, 25.0),
            ("line", -3.0, 3.0),
            ("hgt", 0.0, 4.0),
            ("spd", 40.0, 175.0),
        ] {
            if let Some(v) = s.get(k).and_then(Value::as_f64) {
                rec[k] = py::round(py::min2(hi, py::max2(lo, v)), 2).into();
            }
        }
        if let Some(w) = s
            .get("word")
            .and_then(Value::as_str)
            .filter(|w| ["yorker", "full", "good", "short"].contains(w))
        {
            rec["word"] = w.into();
        }
        out.push((num, n, s.get("bat").and_then(Value::as_str), rec));
    }
    out
}

/// `take_seen_card`: what the person was shown of some balls, kept on a finished scorecard. True if any ball took one.
pub fn take_seen_card(card: &mut Value, seen: &Value) -> bool {
    let mut changed = false;
    for (num, n, bat, rec) in seen_items(Some(seen)) {
        let Some(place) = ["innings", "super_overs"].into_iter().find_map(|k| {
            let inns = card.get(k)?.as_array()?;
            let i = inns.iter().position(|i| {
                i["number"].as_i64() == Some(num)
                    && n >= 0
                    && i["deliveries"].as_array().is_some_and(|d| (n as usize) < d.len())
            })?;
            Some((k, i))
        }) else {
            continue;
        };
        let inn = &mut card[place.0][place.1];
        let d = &inn["deliveries"][n as usize];
        let who = d[0].as_u64().and_then(|i| inn["batting"].get(i as usize));
        if who.is_none_or(|b| b["id"].as_str() != bat) {
            continue;
        }
        if d.get(5).is_some_and(|o| o["src"] == "3d") && rec["src"] != "3d" {
            continue;
        }
        let d = inn["deliveries"][n as usize].as_array_mut().expect("a delivery");
        d.truncate(5);
        d.push(rec);
        changed = true;
    }
    changed
}
