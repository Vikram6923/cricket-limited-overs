//! Test captaincy (engine/test_captain.py): batting order, the XI by rule, the toss, declarations, the follow-on,
//! bowling by spells from two ends, the new ball and the nightwatchman. Every probability is fitted on real captains
//! (data/engine/test_captain.json); the named constants are Python's.

use crate::captain::{Pid, climb, slot_position, sort_by_key_f};
use crate::data::{Data, Player};
use crate::py;
use crate::pymath;
use crate::pyrand::PyRandom;
use crate::scorebook::BatInns;
use crate::test_selection;
use crate::test_tables::{self as tt, ByGroup};
use indexmap::IndexMap;

/// a wicket this close to stumps brings a nightwatchman
const NIGHTWATCH_OVERS: i64 = 6;
/// ... if the next man in is one of the top six
const NIGHTWATCH_TOP: usize = 6;
/// the new ball is available
pub const NEW_BALL_OVERS: i64 = 80;
/// cap on "runs an over the other side would need" as a model feature
pub const RR_CAP: f64 = 8.0;

pub fn sigmoid(z: f64) -> f64 {
    1.0 / (1.0 + pymath::exp(-py::max2(-30.0, py::min2(30.0, z))))
}

fn logit(p: f64) -> f64 {
    let p = py::min2(py::max2(p, 1e-4), 1.0 - 1e-4);
    pymath::log(p / (1.0 - p))
}

fn dot(coef: &[f64], x: &[f64]) -> f64 {
    py::sum(coef.iter().zip(x).map(|(c, x)| c * x))
}

// ------------------------------------------------------------------------------------------------ weaker captains

/// `Loose`: a weaker computer captain for one side of one Test, with his own random stream.
pub struct Loose {
    chance: f64,
    slip: f64,
    flat: f64,
    pub rng: PyRandom,
    /// innings number -> his misreading of it
    bias: IndexMap<i64, f64>,
}

/// `loose_captain`: the weaker captain of a side, or None (expert, or an unknown level).
pub fn loose_captain(level: Option<&str>, team: &str, seed: i64) -> Option<Loose> {
    let (chance, slip) = match level? {
        "average" => (0.35, 2.0),
        "easy" => (0.8, 3.0),
        _ => return None,
    };
    Some(Loose {
        chance,
        slip,
        flat: 1.0 / (1.0 + slip),
        rng: PyRandom::from_int(py::crc32(&format!("test-loose|{seed}|{team}")) as i64),
        bias: IndexMap::new(),
    })
}

impl Loose {
    fn weights(&mut self, ws: &mut [f64]) {
        if self.rng.random() < self.chance {
            for w in ws {
                *w = pymath::pow(*w, self.flat);
            }
        }
    }

    /// `prob`: the fitted chance p of a call as this captain sees it.
    pub fn prob(&mut self, innings: i64, p: f64) -> f64 {
        if !self.bias.contains_key(&innings) {
            let b = if self.rng.random() < self.chance {
                self.rng.gauss(0.0, self.slip)
            } else {
                0.0
            };
            self.bias.insert(innings, b);
        }
        let b = self.bias[&innings];
        if b == 0.0 || p <= 0.0 { p } else { sigmoid(logit(p) + b) }
    }
}

// ------------------------------------------------------------------------------------------------ the side

/// The kinds of bowler the fits group by (`group`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Group {
    Pace,
    Spin,
    Part,
}

impl<T> ByGroup<T> {
    pub fn of(&self, g: Group) -> &T {
        match g {
            Group::Pace => &self.pace,
            Group::Spin => &self.spin,
            Group::Part => &self.part,
        }
    }
}

pub fn group(p: &Player) -> Group {
    if !p.bowl_role.starts_with("spec") {
        Group::Part
    } else if p.bowl_type.as_deref() == Some("spin") {
        Group::Spin
    } else {
        Group::Pace
    }
}

/// `batting_value`: runs per dismissal, as an index.
pub fn batting_value(p: &Player) -> f64 {
    p.bat[0].runs / py::max2(p.bat[0].wkt, 0.2)
}

/// `bowling_value`: wickets per run conceded, as an index; a man who never bowls is worth nothing.
pub fn bowling_value(p: &Player) -> f64 {
    if p.rated_bowl {
        p.bowl[0].wkt / py::max2(p.bowl[0].runs, 0.2)
    } else {
        0.0
    }
}

/// `sorted(..., key=key, reverse=True)`: equal items keep their order.
fn best_first(v: &mut [Pid], key: impl Fn(Pid) -> f64) {
    sort_by_key_f(v, |p| -key(*p));
}

/// `batting_order`: by usual Test batting position. More than two openers: the two best open, the others drop to No. 4.
pub fn batting_order(pool: &[Player], players: &[Pid]) -> Vec<Pid> {
    let mut openers: Vec<Pid> = players
        .iter()
        .copied()
        .filter(|p| pool[*p].opener_share >= 0.5)
        .collect();
    best_first(&mut openers, |p| batting_value(&pool[p]));
    let demoted: Vec<&str> = openers.iter().skip(2).map(|p| pool[*p].id.as_str()).collect();
    let mut order = players.to_vec();
    sort_by_key_f(&mut order, |p| {
        if demoted.contains(&pool[*p].id.as_str()) {
            4.0
        } else {
            slot_position(&pool[*p])
        }
    });
    climb(pool, order, |p, base| test_selection::value(p, &base[0], None).0)
}

/// `select_xi`: the XI from a squad by rule; max_overseas: a league's limit on overseas players.
pub fn select_xi(pool: &[Player], squad: &[Pid], max_overseas: Option<i64>) -> Vec<Pid> {
    let mut left = squad.to_vec();
    let mut xi = rule_xi(pool, &left);
    while let Some(m) = max_overseas
        && xi.iter().filter(|p| pool[**p].overseas).count() as i64 > m
        && left.len() > 11
    {
        let foreign = xi.iter().copied().filter(|p| pool[*p].overseas);
        let worst = py::min_by_key(foreign, |p| {
            py::max2(batting_value(&pool[*p]), bowling_value(&pool[*p]))
        });
        left.retain(|p| Some(*p) != worst);
        xi = rule_xi(pool, &left);
    }
    xi
}

fn rule_xi(pool: &[Player], squad: &[Pid]) -> Vec<Pid> {
    if squad.len() <= 11 {
        return squad.to_vec();
    }
    let keepers = squad.iter().copied().filter(|p| pool[*p].keeper);
    let mut xi: Vec<Pid> = py::max_by_key(keepers, |p| batting_value(&pool[*p]))
        .into_iter()
        .collect();
    let kind = |p: &Pid| group(&pool[*p]);
    let mut spec: Vec<Pid> = squad
        .iter()
        .copied()
        .filter(|p| !xi.contains(p) && kind(p) != Group::Part)
        .collect();
    best_first(&mut spec, |p| bowling_value(&pool[p]));
    let mut bowlers: Vec<Pid> = spec.iter().copied().take(4).collect();
    let spinner = spec.iter().copied().find(|p| kind(p) == Group::Spin);
    if let Some(s) = spinner
        && !bowlers.iter().any(|p| kind(p) == Group::Spin)
    {
        bowlers = spec.iter().copied().take(3).chain([s]).collect();
    }
    xi.extend(bowlers);
    let mut rest: Vec<Pid> = squad.iter().copied().filter(|p| !xi.contains(p)).collect();
    best_first(&mut rest, |p| batting_value(&pool[p]));
    let need = 11 - xi.len();
    xi.extend(rest.into_iter().take(need));
    xi
}

pub fn toss_decision(data: &Data, rng: &mut PyRandom) -> &'static str {
    if rng.random() < data.test_captain().toss.p_bat {
        "bat"
    } else {
        "bowl"
    }
}

// ------------------------------------------------------------------------------------------------ declarations

/// `declare_prob`: the chance that the batting captain declares at the end of this over. left: overs left in the match.
pub fn declare_prob(data: &Data, innings: i64, runs: i64, lead: i64, wkts: i64, left: i64, nineties: bool) -> f64 {
    let Some(d) = data.test_captain().declare.get(innings.to_string().as_str()) else {
        return 0.0;
    };
    if wkts >= 10 || (if innings == 1 { runs } else { lead }) < d.floor {
        return 0.0;
    }
    let (r, l, w, o) = (
        runs as f64 / 100.0,
        lead as f64 / 100.0,
        wkts as f64 / 10.0,
        left as f64 / 100.0,
    );
    let n = f64::from(u8::from(nineties));
    let z = match innings {
        1 => dot(&d.coef, &[1.0, r, w, o, n]),
        2 => dot(&d.coef, &[1.0, l, r, w, o, n]),
        _ => {
            let rate = py::min2(lead.max(0) as f64 / left.max(1) as f64, RR_CAP);
            dot(&d.coef, &[1.0, l, o, rate, w, n])
        }
    };
    sigmoid(z)
}

/// `follow_on_lead`: Law 14.1, the lead needed by the length of the match in days.
pub fn follow_on_lead(data: &Data, days: i64) -> i64 {
    match days {
        1 => 75,
        2 => 100,
        3 | 4 => 150,
        _ => data.test_captain().follow_on.lead,
    }
}

/// `follow_on_prob`: the chance of enforcing the follow-on with this lead.
pub fn follow_on_prob(data: &Data, lead: i64, left: i64, overs_bowled: i64, days: i64) -> f64 {
    let f = &data.test_captain().follow_on;
    let mark = follow_on_lead(data, days);
    if lead < mark {
        return 0.0;
    }
    let x = [
        1.0,
        (lead - mark + f.lead - 200) as f64 / 100.0,
        left as f64 / 100.0,
        overs_bowled as f64 / 100.0,
    ];
    sigmoid(dot(&f.coef, &x))
}

// ------------------------------------------------------------------------------------------------ bowling

/// The spell in progress at an end: overs, and runs and wickets against what his ratings predicted.
#[derive(Clone, Copy, Debug)]
struct SpellNow {
    p: Pid,
    overs: i64,
    runs: f64,
    wkts: f64,
}

impl SpellNow {
    fn new(p: Pid) -> SpellNow {
        SpellNow {
            p,
            overs: 0,
            runs: 0.0,
            wkts: 0.0,
        }
    }
}

/// `Bowling`: who bowls each over of one innings.
pub struct Bowling<'d> {
    t: &'d tt::Captain,
    pub cands: Vec<Pid>,
    /// per bowler: his kind, and his weight from the overs he usually bowls
    kinds: IndexMap<Pid, (Group, f64)>,
    ends: [Option<SpellNow>; 2],
    /// bowled the last over
    pub prev: Option<Pid>,
    /// bowler -> the over he last bowled
    pub last: IndexMap<Pid, i64>,
    /// bowler -> overs this innings
    overs: IndexMap<Pid, i64>,
}

/// overnight, everyone who has bowled is rested
const LONG_AGO: i64 = -1_000_000;

impl<'d> Bowling<'d> {
    pub fn new(data: &'d Data, pool: &[Player], fielders: &[Pid], keeper: Option<Pid>) -> Bowling<'d> {
        let mut cands: Vec<Pid> = fielders.iter().copied().filter(|p| Some(*p) != keeper).collect();
        if cands.is_empty() {
            cands = fielders.to_vec();
        }
        let mut b = Bowling {
            t: data.test_captain(),
            cands: Vec::new(),
            kinds: IndexMap::new(),
            ends: [None, None],
            prev: None,
            last: IndexMap::new(),
            overs: IndexMap::new(),
        };
        for p in cands {
            b.add(pool, p);
        }
        b
    }

    fn add(&mut self, pool: &[Player], p: Pid) {
        let c = &self.t.choice;
        let opm = pool[p].bowl_overs_per_match;
        let w0 = py::max2(opm, c.opm_floor) * c.opm[bucket(&c.opm_edges, opm)] * pool[p].bowl_pull;
        self.cands.push(p);
        self.kinds.insert(p, (group(&pool[p]), w0));
    }

    pub fn group(&self, p: Pid) -> Group {
        self.kinds[&p].0
    }

    /// `swap`: old can bowl no more in this innings (hurt); new, if any, has come in for him.
    pub fn swap(&mut self, pool: &[Player], old: Pid, new: Option<Pid>) {
        if self.cands.contains(&old) && (new.is_some() || self.cands.len() > 2) {
            self.cands.retain(|p| *p != old);
            for e in &mut self.ends {
                if e.is_some_and(|e| e.p == old) {
                    *e = None;
                }
            }
        }
        if let Some(new) = new
            && !self.cands.contains(&new)
        {
            self.add(pool, new);
        }
    }

    /// `new_day`: overnight both spells are over and everyone who has bowled is rested.
    pub fn new_day(&mut self) {
        self.ends = [None, None];
        for v in self.last.values_mut() {
            *v = LONG_AGO;
        }
    }

    /// `pick`: the bowler of over n (0-based) of the innings. age: overs since the ball was new; wear: overs bowled in
    /// the match; due: the new ball has just been taken; sit: the situation tables (for their edges).
    #[allow(clippy::too_many_arguments)]
    pub fn pick(
        &mut self,
        rng: &mut PyRandom,
        loose: Option<&mut Loose>,
        n: i64,
        age: i64,
        wear: i64,
        due: bool,
        sit: &tt::Situation,
    ) -> Pid {
        let end = py::modulo(n, 2) as usize;
        let sp = self.ends[end];
        if let Some(sp) = sp.filter(|sp| Some(sp.p) != self.prev) {
            let g = self.t.spell.groups.of(self.group(sp.p));
            let row = if due { &g.go_on.due } else { &g.go_on.normal };
            let overs = self.overs.get(&sp.p).copied().unwrap_or(0);
            let mut z = logit(row[bucket(&self.t.spell.len_edges, sp.overs as f64)]);
            z += dot(&g.coef, &[1.0, sp.runs / 10.0, sp.wkts, overs as f64 / 10.0]);
            if rng.random() < sigmoid(z) {
                return sp.p;
            }
        }
        let off = sp.map(|sp| sp.p);
        let free = |f: &dyn Fn(Pid) -> bool| -> Vec<Pid> { self.cands.iter().copied().filter(|p| f(*p)).collect() };
        let mut men = free(&|p| Some(p) != self.prev && Some(p) != off);
        if men.is_empty() {
            men = free(&|p| Some(p) != self.prev);
        }
        if men.is_empty() {
            men = self.cands.clone();
        }
        let c = &self.t.choice;
        let ab = bucket(&sit.age_edges, age as f64);
        let wb = bucket(&sit.wear_edges, wear as f64);
        let mut ws: Vec<f64> = men
            .iter()
            .map(|p| {
                let (g, w0) = self.kinds[p];
                let rest = self
                    .last
                    .get(p)
                    .map_or(0, |lb| 1 + bucket(&c.rest_edges, (n - lb) as f64));
                w0 * c.age.of(g)[ab] * c.wear.of(g)[wb] * c.rest.of(g)[rest]
            })
            .collect();
        if let Some(l) = loose {
            l.weights(&mut ws);
        }
        let u = rng.random() * py::sum(ws.iter().copied());
        let mut acc = 0.0;
        let mut pick = *men.last().expect("bowlers");
        for (p, w) in men.iter().zip(&ws) {
            acc += w;
            if u < acc {
                pick = *p;
                break;
            }
        }
        self.ends[end] = Some(SpellNow::new(pick));
        pick
    }

    /// `record`: over n has been bowled by p: his spell and rest move on.
    pub fn record(&mut self, p: Pid, n: i64, runs_excess: f64, wkts_excess: f64) {
        let end = &mut self.ends[py::modulo(n, 2) as usize];
        let sp = match end {
            Some(sp) if sp.p == p => sp,
            _ => end.insert(SpellNow::new(p)),
        };
        sp.overs += 1;
        sp.runs += runs_excess;
        sp.wkts += wkts_excess;
        self.prev = Some(p);
        self.last.insert(p, n);
        *self.overs.entry(p).or_insert(0) += 1;
    }
}

fn bucket(edges: &[f64], x: f64) -> usize {
    py::bisect_right(edges, x, 0, edges.len())
}

/// `take_new_ball`: the new ball is available: does the captain take it before this over? spinners: how many of the
/// last two overs were spin; waited: overs since it became available.
pub fn take_new_ball(data: &Data, rng: &mut PyRandom, spinners: usize, waited: i64) -> bool {
    let Some(t) = data.test_new_ball() else {
        return true;
    };
    let row = &t.take[spinners.to_string().as_str()];
    rng.random() < row[bucket(&t.edges, waited as f64)]
}

/// `nightwatchman`: the card to send in ahead of the next batter, or None: late in the day with a top-six batter due,
/// the best defender of Nos. 8-10.
pub fn nightwatchman(pool: &[Player], cards: &[BatInns], next_in: usize, overs_left_today: i64) -> Option<usize> {
    if overs_left_today > NIGHTWATCH_OVERS || next_in >= NIGHTWATCH_TOP {
        return None;
    }
    let cand = (next_in + 1).max(7)..cards.len().min(10);
    py::min_by_key(cand, |j| pool[cards[*j].p].bat[0].wkt)
}
