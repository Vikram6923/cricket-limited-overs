//! Port of engine/growth.py: the created player of a career as one player: what he can do, how it grows, and what
//! teams see of him. (The reasons for the numbers are in the Python module.)

use crate::aging::log_f;
use crate::belief::{self, Obs};
use crate::data::{Data, Fmt, METRICS, MetricRatios, Metrics, Player, scale_indexes};
use crate::periods::noise;
use crate::py;
use crate::pymath::{exp, log, pow};
use crate::pyrand::PyRandom;
use crate::tournament::{int, s};
use indexmap::IndexMap;
use serde_json::{Map, Value, json};

/// The skills, in this order: five of batting, four of bowling, fitness.
pub const SKILLS: [&str; 10] = [
    "defence",
    "rotation",
    "power",
    "bat_powerplay",
    "bat_death",
    "accuracy",
    "threat",
    "bowl_powerplay",
    "bowl_death",
    "fitness",
];
pub const LABELS: [&str; 10] = [
    "Defence",
    "Rotation",
    "Power",
    "Powerplay batting",
    "Death batting",
    "Accuracy",
    "Threat",
    "Powerplay bowling",
    "Death bowling",
    "Fitness",
];
/// Where a side's skills stand in `SKILLS`.
pub const KEYS: [std::ops::Range<usize>; 2] = [0..5, 5..9];
pub const FITNESS: usize = 9;
const ROTATION: usize = 1;
const ACCURACY: usize = 5;
pub const LO: f64 = 1.0;
pub const HI: f64 = 99.0;
/// how much of the gap between a phase skill and his level shows in that phase
const PHASE_SHARE: f64 = 0.5;
const WEIGHT: [f64; 9] = [0.38, 0.24, 0.26, 0.06, 0.06, 0.40, 0.40, 0.10, 0.10];
/// power's and rotation's parts of the runs index (in logs)
const RUNS_P: f64 = 0.62;
const RUNS_R: f64 = 0.38;

/// What kind of player he is (`TYPES`).
#[derive(Debug)]
pub struct Type {
    pub id: &'static str,
    pub label: &'static str,
    bat_role: &'static str,
    slot: i64,
    /// what he is in the side for: batting and bowling (None: not for that)
    pub main: [Option<f64>; 2],
    pub keeper: bool,
    /// overs a T20 (0: he does not bowl)
    pub bowls: f64,
    kind: Option<&'static str>,
    arm: Option<&'static str>,
    /// how his skills differ from his level
    pub shape: &'static [(&'static str, i64)],
}

const BAT: [Option<f64>; 2] = [Some(1.0), None];
const BOWL: [Option<f64>; 2] = [None, Some(1.0)];
const BLANK: Type = Type {
    id: "",
    label: "",
    bat_role: "middle",
    slot: 5,
    main: BAT,
    keeper: false,
    bowls: 0.0,
    kind: None,
    arm: None,
    shape: &[],
};
pub static TYPES: [Type; 11] = [
    Type {
        id: "opener",
        label: "Opener",
        bat_role: "top",
        slot: 1,
        shape: &[("bat_powerplay", 8), ("bat_death", -6), ("defence", 2)],
        ..BLANK
    },
    Type {
        id: "middle",
        label: "Middle order",
        slot: 4,
        shape: &[("rotation", 6), ("defence", 2), ("bat_powerplay", -4), ("power", -2)],
        ..BLANK
    },
    Type {
        id: "finisher",
        label: "Finisher",
        slot: 6,
        shape: &[("power", 8), ("bat_death", 10), ("defence", -6), ("bat_powerplay", -8)],
        ..BLANK
    },
    Type {
        id: "keeper",
        label: "Keeper-batter",
        keeper: true,
        shape: &[("rotation", 3), ("power", 1), ("defence", -2)],
        ..BLANK
    },
    Type {
        id: "bat_ar",
        label: "Batting all-rounder",
        main: [Some(0.65), Some(0.35)],
        bowls: 2.2,
        shape: &[("power", 3)],
        ..BLANK
    },
    Type {
        id: "bowl_ar",
        label: "Bowling all-rounder",
        bat_role: "lower",
        slot: 7,
        main: [Some(0.35), Some(0.65)],
        bowls: 3.3,
        shape: &[("power", 4), ("defence", -4)],
        ..BLANK
    },
    Type {
        id: "fast",
        label: "Fast bowler",
        bat_role: "tail",
        slot: 10,
        main: BOWL,
        bowls: 3.7,
        kind: Some("fast"),
        shape: &[
            ("threat", 4),
            ("accuracy", -4),
            ("bowl_powerplay", 2),
            ("bowl_death", 3),
        ],
        ..BLANK
    },
    Type {
        id: "swing",
        label: "Swing bowler",
        bat_role: "tail",
        slot: 9,
        main: BOWL,
        bowls: 3.6,
        kind: Some("fast_medium"),
        shape: &[("bowl_powerplay", 10), ("bowl_death", -6), ("accuracy", 2)],
        ..BLANK
    },
    Type {
        id: "off",
        label: "Off-spinner",
        bat_role: "lower",
        slot: 9,
        main: BOWL,
        bowls: 3.6,
        kind: Some("off_spin"),
        shape: &[("accuracy", 5), ("threat", -4), ("bowl_death", -4)],
        ..BLANK
    },
    Type {
        id: "leg",
        label: "Leg-spinner",
        bat_role: "tail",
        slot: 10,
        main: BOWL,
        bowls: 3.6,
        kind: Some("leg_spin"),
        shape: &[("threat", 6), ("accuracy", -5), ("bowl_death", -2)],
        ..BLANK
    },
    Type {
        id: "left_arm",
        label: "Left-arm spinner",
        bat_role: "lower",
        slot: 9,
        main: BOWL,
        bowls: 3.6,
        kind: Some("left_arm_orthodox"),
        arm: Some("left"),
        shape: &[("accuracy", 6), ("threat", -3), ("bowl_death", -4)],
        ..BLANK
    },
];

pub const SPIN: [&str; 4] = ["off_spin", "leg_spin", "left_arm_orthodox", "left_arm_wrist"];
pub const PACE_KINDS: [&str; 3] = ["fast", "fast_medium", "medium"];
/// One strength: a few points now, and that skill grows a little faster: (id, label, skill).
pub const STRENGTHS: [(&str, &str, &str); 10] = [
    ("wall", "Hard to dismiss", "defence"),
    ("busy", "Quick between the wickets", "rotation"),
    ("hitter", "Clean hitter", "power"),
    ("starter", "Fast starter", "bat_powerplay"),
    ("closer", "Finishes innings", "bat_death"),
    ("miser", "Never a bad ball", "accuracy"),
    ("taker", "Takes wickets", "threat"),
    ("new_ball", "Good with the new ball", "bowl_powerplay"),
    ("death", "Death bowler", "bowl_death"),
    ("engine", "Never tired", "fitness"),
];
const STRENGTH_POINTS: f64 = 5.0;
const STRENGTH_GROWTH: f64 = 1.25;
/// points to spend when he is made, and the most on one skill
pub const POINTS: i64 = 20;
pub const MOST: i64 = 10;

/// his level at 16
pub const START: f64 = 27.0;
/// matches behind a made player at the start
pub const SCHOOL: i64 = 8;
/// what he could become: mean and spread
const CEILING: (f64, f64) = (50.0, 18.0);

/// How hard a career is: his level at 16, and what he could become (mean and spread).
pub const DIFFICULTY: [(&str, f64, (f64, f64)); 3] = [
    ("real", START, CEILING),
    ("easy", 33.0, (62.0, 12.0)),
    ("star", 37.0, (74.0, 8.0)),
];

/// The level at 16 of a career as hard as this.
pub fn start_level(difficulty: &str) -> Option<f64> {
    DIFFICULTY.iter().find(|x| x.0 == difficulty).map(|x| x.1)
}
/// from this age the fitted age curves of real careers take over
pub(crate) const PEAK: i64 = 28;

/// The share of the gap to his ceiling a full season closes, by age (`PACE`).
pub(crate) fn pace_at(age: i64) -> f64 {
    const PACE: [f64; 14] = [
        0.15, 0.17, 0.18, 0.18, 0.17, 0.15, 0.13, 0.11, 0.09, 0.07, 0.05, 0.04, 0.03, 0.02,
    ];
    usize::try_from(age - 16)
        .ok()
        .and_then(|i| PACE.get(i))
        .copied()
        .unwrap_or(0.0)
}

pub fn clamp(x: f64, lo: f64, hi: f64) -> f64 {
    py::max2(lo, py::min2(hi, x))
}

pub(crate) fn held(x: f64) -> f64 {
    clamp(x, LO, HI)
}

pub(crate) fn skill_index(k: &str) -> Option<usize> {
    SKILLS.iter().position(|x| *x == k)
}

/// A created player's record, and a made-up man's of the cricket below the state side.
#[derive(Clone, Debug)]
pub struct Man {
    pub name: String,
    pub kind: &'static Type,
    pub hand: String,
    pub arm: String,
    pub bowl_kind: Option<String>,
    /// his strength, by its place in `STRENGTHS`
    pub strength: Option<usize>,
    pub skills: [f64; 10],
    pub ceiling: f64,
    /// Python holds the ceiling as an int (it was cut to a bound): it shows in the seed of `ceiling_words`
    whole: bool,
    pub shape: [i64; 10],
    pub nation: String,
    pub face: String,
    /// how hard his career is, if not the realistic one
    pub difficulty: Option<String>,
    pub caps: Option<i64>,
    /// a man of a side of the made-up cricket: his id and year of birth
    pub id: String,
    pub born: i64,
    /// keys this code does not know, and the order of the shape's
    shape_keys: Vec<usize>,
    rest: Map<String, Value>,
}

const KNOWN: [&str; 16] = [
    "name",
    "type",
    "hand",
    "arm",
    "bowl_kind",
    "strength",
    "skills",
    "ceiling",
    "shape",
    "nation",
    "face",
    "difficulty",
    "caps",
    "id",
    "born",
    "look",
];

impl Man {
    pub fn to_value(&self) -> Value {
        let mut v = Map::new();
        let skills: Map<String, Value> = SKILLS
            .iter()
            .zip(self.skills)
            .map(|(k, x)| (k.to_string(), x.into()))
            .collect();
        let shape: Map<String, Value> = self
            .shape_keys
            .iter()
            .map(|k| (SKILLS[*k].to_string(), self.shape[*k].into()))
            .collect();
        v.insert("name".into(), self.name.as_str().into());
        v.insert("type".into(), self.kind.id.into());
        v.insert("hand".into(), self.hand.as_str().into());
        v.insert("arm".into(), self.arm.as_str().into());
        v.insert("bowl_kind".into(), json!(self.bowl_kind));
        v.insert("strength".into(), json!(self.strength.map(|i| STRENGTHS[i].0)));
        v.insert("skills".into(), skills.into());
        let ceiling = if self.whole {
            (self.ceiling as i64).into()
        } else {
            self.ceiling.into()
        };
        v.insert("ceiling".into(), ceiling);
        v.insert("shape".into(), shape.into());
        v.insert("nation".into(), self.nation.as_str().into());
        v.insert("face".into(), self.face.as_str().into());
        if let Some(d) = &self.difficulty {
            v.insert("difficulty".into(), d.as_str().into());
        }
        if let Some(c) = self.caps {
            v.insert("caps".into(), c.into());
        }
        if !self.id.is_empty() {
            v.insert("id".into(), self.id.as_str().into());
            v.insert("born".into(), self.born.into());
        }
        v.extend(self.rest.clone());
        v.into()
    }

    pub fn from_value(v: &Value) -> Result<Man, String> {
        let kind = type_of(&s(&v["type"]))?;
        let strength = v["strength"].as_str();
        let mut shape = [0; 10];
        let mut shape_keys = Vec::new();
        for (k, x) in v["shape"].as_object().into_iter().flatten() {
            if let Some(i) = skill_index(k) {
                shape[i] = int(x);
                shape_keys.push(i);
            }
        }
        let rest = v.as_object().into_iter().flatten();
        Ok(Man {
            name: s(&v["name"]),
            kind,
            hand: s(&v["hand"]),
            arm: s(&v["arm"]),
            bowl_kind: v["bowl_kind"].as_str().map(String::from),
            strength: strength.and_then(|k| STRENGTHS.iter().position(|x| x.0 == k)),
            skills: SKILLS.map(|k| v["skills"][k].as_f64().unwrap_or(START)),
            ceiling: v["ceiling"].as_f64().unwrap_or(CEILING.0),
            whole: v["ceiling"].is_i64(),
            shape,
            nation: s(&v["nation"]),
            face: s(&v["face"]),
            difficulty: v["difficulty"].as_str().map(String::from),
            caps: v["caps"].as_i64(),
            id: s(&v["id"]),
            born: int(&v["born"]),
            shape_keys,
            rest: rest
                .filter(|(k, _)| !KNOWN.contains(&k.as_str()))
                .map(|(k, x)| (k.clone(), x.clone()))
                .collect(),
        })
    }

    /// `round(clamp(x, lo, hi), digits)` for his ceiling.
    pub fn set_ceiling(&mut self, x: f64, lo: f64, hi: f64, digits: u32) {
        self.whole = x <= lo || x >= hi;
        self.ceiling = py::round(clamp(x, lo, hi), digits);
    }

    /// The same man under another id, of another age.
    pub fn named(self, id: String, born: i64) -> Man {
        Man { id, born, ..self }
    }

    fn with(&self, skills: [f64; 10]) -> Man {
        Man { skills, ..self.clone() }
    }

    /// The same man with one skill up by five points.
    pub fn five_more(&self, k: usize) -> Man {
        let mut skills = self.skills;
        skills[k] = py::min2(HI, skills[k] + 5.0);
        self.with(skills)
    }

    /// The same man at another level: every skill moved by d.
    pub fn moved(&self, d: f64) -> Man {
        self.with(self.skills.map(|v| held(v + d)))
    }
}

pub fn type_of(id: &str) -> Result<&'static Type, String> {
    TYPES
        .iter()
        .find(|t| t.id == id)
        .ok_or_else(|| "Choose what kind of player he is.".into())
}

// ------------------------------------------------------------------------------------------------ skills and indexes

/// `index_of`: the engine's index of a skill (metric: runs, else wkt).
fn index_of(bat: bool, runs: bool, s: f64) -> f64 {
    match (bat, runs) {
        (true, true) => 0.50 + 0.0085 * s,
        (true, false) => py::max2(0.35, 1.545 - 0.0084 * s),
        (false, true) => py::max2(0.6, 1.395 - 0.0059 * s),
        (false, false) => 0.435 + 0.0090 * s,
    }
}

/// `skill_of`
fn skill_of(bat: bool, runs: bool, index: f64) -> f64 {
    held(match (bat, runs) {
        (true, true) => (index - 0.50) / 0.0085,
        (true, false) => (1.545 - index) / 0.0084,
        (false, true) => (1.395 - index) / 0.0059,
        (false, false) => (index - 0.435) / 0.0090,
    })
}

fn bat_metrics(defence: f64, rotation: f64, power: f64) -> Metrics {
    let (p, r) = (log(index_of(true, true, power)), log(index_of(true, true, rotation)));
    let lead = p - r; // more of a hitter than a runner, or the other way
    let runs = RUNS_P * p + RUNS_R * r;
    Metrics {
        runs: exp(runs),
        wkt: index_of(true, false, defence),
        dot: exp(-0.59 * runs + 0.35 * lead - 0.02),
        four: exp(0.94 * runs + 0.25 * lead),
        six: exp(2.4 * runs + 1.2 * lead - 0.10),
    }
}

fn bowl_metrics(accuracy: f64, threat: f64) -> Metrics {
    let (runs, wkt) = (index_of(false, true, accuracy), index_of(false, false, threat));
    let (r, w) = (log(runs), log(wkt));
    Metrics {
        runs,
        wkt,
        dot: exp(-0.57 * r + 0.3 * w),
        four: exp(1.5 * r),
        six: exp(1.2 * r - 0.3 * w),
    }
}

/// `level`: his batting (0) or bowling (1) level: the weighted mean of its skills.
fn level(skills: &[f64; 10], side: usize) -> f64 {
    py::sum(KEYS[side].clone().map(|k| WEIGHT[k] * skills[k]))
}

/// `overall`: his level at what he is in the side for.
pub fn overall(m: &Man) -> f64 {
    overall_of(m, &m.skills)
}

/// The same with these skills in place of his own (`now`).
pub fn overall_of(m: &Man, skills: &[f64; 10]) -> f64 {
    let main = m.kind.main.iter().enumerate();
    py::sum(main.filter_map(|(side, w)| Some((*w)? * level(skills, side))))
}

/// `_age_factor`: a factor from real careers' age curves after his peak; before it growth says it all.
fn age_factor(data: &Data, side: usize, metric: usize, age: i64) -> f64 {
    exp(log_f(data, side, metric, age) - log_f(data, side, metric, PEAK))
}

/// `now`: his skills as they are worth at this age: what he learned, moved by the same age curve `engine_player` puts
/// on his indexes. This is what the page shows; the record keeps what he learned.
pub fn now(data: &Data, rec: &Man, age: i64) -> [f64; 10] {
    let (s, mut out) = (rec.skills, rec.skills);
    if age <= PEAK {
        return out;
    }
    // side -> its main skills, each with whether it is about runs (else wickets)
    let sides: [&[(usize, bool)]; 2] = [&[(0, false), (1, true), (2, true)], &[(5, true), (6, false)]];
    for (side, keys) in sides.into_iter().enumerate() {
        let bat = side == 0;
        for &(k, runs) in keys {
            let f = age_factor(data, side, usize::from(!runs), age);
            out[k] = skill_of(bat, runs, index_of(bat, runs, s[k]) * f);
        }
        let moved = py::sum(keys.iter().map(|&(k, _)| out[k] - s[k])) / keys.len() as f64;
        for k in if bat { [3, 4] } else { [7, 8] } {
            out[k] = held(s[k] + moved); // these are measured against the ones above
        }
    }
    out
}

/// `phase_skills`: the main skills of a side as they are in a phase ("all": a Test has one).
fn phase_skills(skills: &[f64; 10], side: usize, phase: &str) -> Vec<f64> {
    let keys = if side == 0 { 0..3 } else { 5..7 };
    let own = &skills[keys];
    let k = match (phase, side) {
        ("powerplay", 0) => 3,
        ("death", 0) => 4,
        ("powerplay", _) => 7,
        ("death", _) => 8,
        _ => return own.to_vec(),
    };
    let d = PHASE_SHARE * (skills[k] - py::sum(own.iter().copied()) / own.len() as f64);
    own.iter().map(|x| held(x + d)).collect()
}

// ------------------------------------------------------------------------------------------------ the player

/// What a new player is made from (`create`'s arguments).
#[derive(Clone, Debug)]
pub struct New {
    pub name: String,
    pub kind: String,
    pub hand: String,
    pub arm: String,
    pub strength: Option<String>,
    /// skill -> points put on it
    pub points: IndexMap<String, i64>,
    pub bowl_kind: Option<String>,
    pub seed: i64,
    /// None: what his career's difficulty gives
    pub start: Option<f64>,
    pub ceiling: Option<f64>,
    pub nation: String,
    pub face: i64,
    /// one of `DIFFICULTY`
    pub difficulty: String,
}

impl Default for New {
    fn default() -> New {
        New {
            name: String::new(),
            kind: String::new(),
            hand: "right".into(),
            arm: "right".into(),
            strength: None,
            points: IndexMap::new(),
            bowl_kind: None,
            seed: 0,
            start: None,
            ceiling: None,
            nation: "India".into(),
            face: 0,
            difficulty: "real".into(),
        }
    }
}

/// `create`: a new player's record. His ceiling is drawn from the seed and never shown as a number.
pub fn create(a: New) -> Result<Man, String> {
    let t = type_of(&a.kind)?;
    let is_hand = |h: &str| h == "right" || h == "left";
    if !is_hand(&a.hand) || !is_hand(&a.arm) {
        return Err("Hands are right or left.".into());
    }
    let strength = match &a.strength {
        None => None,
        Some(k) => Some(
            STRENGTHS
                .iter()
                .position(|x| x.0 == k)
                .ok_or("Choose one of the strengths.")?,
        ),
    };
    let points: Vec<(&String, i64)> = a.points.iter().map(|(k, v)| (k, *v)).filter(|x| x.1 != 0).collect();
    let bad = points
        .iter()
        .any(|(k, v)| skill_index(k).is_none() || !(0..=MOST).contains(v));
    if bad || points.iter().map(|x| x.1).sum::<i64>() > POINTS {
        return Err(format!(
            "There are {POINTS} points to spend, at most {MOST} on one skill."
        ));
    }
    let hard = DIFFICULTY.iter().find(|x| x.0 == a.difficulty);
    let (_, level, could) = *hard.ok_or("Choose how hard the career is.")?;
    let start = a.start.unwrap_or(level);
    let mut shape = [0; 10];
    let mut shape_keys = Vec::new();
    for (k, v) in t.shape {
        let i = skill_index(k).expect("a skill");
        shape[i] = *v;
        shape_keys.push(i);
    }
    let mut skills = [50.0; 10];
    for side in 0..2 {
        let base = match (t.main[side], side) {
            (Some(_), _) => start,
            (None, 0) => start - 12.0,
            _ => start - 15.0,
        };
        for k in KEYS[side].clone() {
            skills[k] = base + shape[k] as f64;
        }
    }
    for (k, v) in points {
        skills[skill_index(k).expect("checked")] += v as f64;
    }
    if let Some(i) = strength {
        skills[skill_index(STRENGTHS[i].2).expect("a skill")] += STRENGTH_POINTS;
    }
    let ceiling = a
        .ceiling
        .unwrap_or_else(|| PyRandom::from_str_seed(&format!("{}|ceiling", a.seed)).gauss(could.0, could.1));
    let asked = a.bowl_kind.as_deref();
    let kind = match t.id {
        "bat_ar" | "bowl_ar" => Some(
            asked
                .filter(|k| SPIN.contains(k) || PACE_KINDS.contains(k))
                .unwrap_or("fast_medium"),
        ),
        "fast" => asked.filter(|k| PACE_KINDS.contains(k)).or(t.kind),
        _ => t.kind,
    };
    let arm = match kind {
        Some(k) if k.starts_with("left_arm") => "left",
        Some("off_spin" | "leg_spin") => "right",
        _ => t.arm.unwrap_or(&a.arm),
    };
    let mut m = Man {
        name: a.name.trim().into(),
        kind: t,
        hand: a.hand.clone(),
        arm: arm.into(),
        bowl_kind: kind.map(String::from),
        strength,
        skills: skills.map(|v| py::round(held(v), 2)),
        ceiling: 0.0,
        whole: false,
        shape,
        face: format!("{}@{}", a.face, a.nation),
        nation: a.nation,
        difficulty: (a.difficulty != "real").then_some(a.difficulty),
        caps: None,
        id: String::new(),
        born: 0,
        shape_keys,
        rest: Map::new(),
    };
    m.set_ceiling(ceiling, 35.0, 97.0, 1);
    Ok(m)
}

/// How much a career's own player bowls in a Test or a four-day match, by his Test bowling value
/// (`test_captain::bowling_value`). Up to the first he bowls what his type does, from the second on RED_MORE times that,
/// never over a leading bowler's overs (`red_most`). engine/growth.py says where the numbers are from.
const RED_VALUE: (f64, f64) = (0.90, 1.35);
const RED_MORE: f64 = 2.1;
/// a man of so many overs is one of the main bowlers
const MAIN_OVERS: f64 = 15.0;

fn red_most(bowl_type: &str) -> f64 {
    if bowl_type == "spin" { 38.0 } else { 33.0 }
}

/// A batting all-rounder is to bowl about his usual overs and no more (`RED_PULL`, `Player::bowl_pull`).
fn red_pull(kind: &str) -> f64 {
    if kind == "bat_ar" { 0.4 } else { 1.0 }
}

/// `red_ball`: the player of `engine_player` in Tests, as much of a bowler as his bowling deserves: his usual overs, and
/// whether captains and selectors count him as a main bowler or a part-timer.
pub(crate) fn red_ball(mut p: Player, kind: &str) -> Player {
    let base = p.bowl_overs_per_match;
    let Some(t) = p
        .bowl_type
        .clone()
        .filter(|t| p.rated_bowl && base != 0.0 && !t.is_empty())
    else {
        return p;
    };
    let (lo, hi) = RED_VALUE;
    let up = clamp((crate::test_captain::bowling_value(&p) - lo) / (hi - lo), 0.0, 1.0);
    p.bowl_overs_per_match = py::min2(base * (1.0 + (RED_MORE - 1.0) * up), py::max2(base, red_most(&t)));
    if p.bowl_overs_per_match >= MAIN_OVERS {
        p.bowl_role = format!("spec_{t}");
        p.bowl_pull = red_pull(kind);
    }
    p
}

/// `engine_player`: the engine's player of a created record: his skills as indexes, times the age curve (from PEAK on)
/// and the season's form.
pub fn engine_player(
    data: &Data,
    rec: &Man,
    fmt: Fmt,
    age: Option<i64>,
    form: Option<&[[f64; 2]; 2]>,
    pid: &str,
    look: Option<&Value>,
) -> Player {
    let (t, sk) = (rec.kind, &rec.skills);
    let kind = rec.bowl_kind.as_deref().filter(|k| !k.is_empty());
    let btype = kind.map(|k| if SPIN.contains(&k) { "spin" } else { "pace" });
    let mut p = Player::new(fmt, pid, &rec.name);
    p.team = if rec.nation.is_empty() { "India" } else { &rec.nation }.into();
    p.bat_role = t.bat_role.into();
    p.bowl_role = match btype {
        Some(b) if t.bowls >= 3.0 => format!("spec_{b}"),
        Some(b) => format!("part_{b}"),
        None => "part_unk".into(),
    };
    p.bat_hand = Some(rec.hand.clone());
    p.bowl_type = btype.map(String::from);
    p.bowl_kind = kind.map(String::from);
    p.bowl_arm = Some(rec.arm.clone());
    p.keeper = t.keeper;
    p.position = Some(t.slot as f64);
    p.usual_slot = Some(t.slot);
    p.opener_share = if t.slot <= 2 { 1.0 } else { 0.0 };
    let phases = fmt.phase_names();
    let bat = |ph: &&str| {
        let k = phase_skills(sk, 0, ph);
        bat_metrics(k[0], k[1], k[2])
    };
    let bowl = |ph: &&str| {
        let k = phase_skills(sk, 1, ph);
        bowl_metrics(k[0], k[1])
    };
    p.bat = phases.iter().map(bat).collect();
    p.bowl = phases.iter().map(bowl).collect();
    p.rated_bowl = t.bowls != 0.0;
    // the age curves of real careers after his peak; before it growth says it all
    let factor = |side: usize, m: usize| match age.filter(|a| *a > PEAK) {
        Some(a) => age_factor(data, side, m, a),
        None => 1.0,
    };
    for side in 0..2 {
        let idx = if side == 0 { &mut p.bat } else { &mut p.bowl };
        for m in 0..METRICS.len() {
            let f = form.and_then(|f| f[side].get(m)).copied().unwrap_or(0.0);
            let k = factor(side, m) * (1.0 + f);
            for ph in idx.iter_mut() {
                ph.set(m, ph.get(m) * k);
            }
        }
    }
    p.other_out = py::round(1.35 - 0.006 * sk[ROTATION], 3);
    p.wide = py::round(clamp(1.75 - 0.0125 * sk[ACCURACY], 0.45, 1.9), 3);
    p.noball = p.wide;
    p.bowl_overs_per_match = t.bowls
        * match fmt {
            Fmt::T20 => 1.0,
            Fmt::Odi => 2.4,
            Fmt::Test => 5.0,
        };
    p.bowl_phase_share = data.typical_phase_share(fmt, btype);
    p.bat_phase_share = bat_shares(t.slot, phases.len());
    (p.bat_conf, p.bowl_conf) = (0.9, 0.9);
    (p.bat_balls, p.bowl_balls) = (1000, 1000);
    p.caps = rec.caps.unwrap_or(SCHOOL);
    p.own_look = look.cloned();
    p.face = Some(rec.face.clone());
    let mid = fmt.phase_index("middle").unwrap_or(0);
    let m = &p.bat[mid];
    p.refs.bat = Some(
        json!({"avg": py::round(26.0 * m.runs / m.wkt, 1), "sr": py::round(130.0 * m.runs, 1),
                             "level": py::round_int(level(sk, 0))}),
    );
    if p.rated_bowl {
        let m = &p.bowl[mid];
        p.refs.bowl = Some(
            json!({"econ": py::round(7.9 * m.runs, 2), "avg": py::round(26.0 * m.runs / m.wkt, 1),
                                  "level": py::round_int(level(sk, 1))}),
        );
    }
    p
}

fn bat_shares(slot: i64, phases: usize) -> Vec<f64> {
    if phases == 1 {
        return vec![1.0];
    }
    match slot {
        ..=2 => [0.52, 0.38, 0.10],
        3 => [0.34, 0.50, 0.16],
        4 => [0.18, 0.60, 0.22],
        5 => [0.10, 0.57, 0.33],
        6 => [0.05, 0.45, 0.50],
        7..=8 => [0.03, 0.37, 0.60],
        _ => [0.02, 0.30, 0.68],
    }
    .to_vec()
}

// ------------------------------------------------------------------------------------------------ growth

/// What a stretch of training works on: (id, label, the skills).
pub const FOCUS: [(&str, &str, &[&str]); 8] = [
    ("all", "A bit of everything", &[]),
    ("batting", "Batting basics", &["defence", "rotation", "power"]),
    ("power", "Hitting", &["power", "bat_death"]),
    ("new_ball_bat", "Facing the new ball", &["defence", "bat_powerplay"]),
    ("bowling", "Bowling basics", &["accuracy", "threat"]),
    ("death", "Death bowling", &["accuracy", "bowl_death"]),
    ("new_ball", "The new ball", &["threat", "bowl_powerplay"]),
    ("fitness", "Fitness", &["fitness"]),
];
/// How hard he trains: (id, growth).
pub const EFFORT: [(&str, f64); 3] = [("easy", 0.75), ("normal", 1.0), ("hard", 1.22)];
/// how far a block's growth leans towards what he works on
const FOCUS_TILT: f64 = 0.5;

/// How a stretch of a season went (`grow`'s arguments).
#[derive(Clone, Copy, Debug)]
pub struct Stretch<'a> {
    /// of a whole season
    pub share: f64,
    /// 0.7 (no matches) to 1.25 (many, at a level above his own)
    pub played: f64,
    pub focus: &'a str,
    pub effort: &'a str,
    pub pace: f64,
}

impl Stretch<'_> {
    pub const YEAR: Stretch<'static> = Stretch {
        share: 1.0,
        played: 1.0,
        focus: "all",
        effort: "normal",
        pace: 1.0,
    };
}

/// `grow`: a stretch of a season added to his skills. Returns skill -> change.
pub fn grow(rec: &mut Man, age: i64, a: Stretch) -> Map<String, Value> {
    let effort = EFFORT.iter().find(|e| e.0 == a.effort).map_or(1.0, |e| e.1);
    let mut rate = 1.0 - pow(1.0 - py::min2(0.6, pace_at(age.max(16)) * a.pace), a.share);
    rate *= a.played * effort;
    let want: Vec<usize> = FOCUS
        .iter()
        .find(|f| f.0 == a.focus)
        .map_or(&[][..], |f| f.2)
        .iter()
        .filter_map(|k| skill_index(k))
        .collect();
    let quick = rec.strength.and_then(|i| skill_index(STRENGTHS[i].2));
    let mut out = [0.0; 10];
    for side in 0..2 {
        let top = match (rec.kind.main[side], side) {
            (Some(_), _) => rec.ceiling,
            (None, 0) => rec.ceiling - 28.0,
            _ => rec.ceiling - 30.0,
        };
        for k in KEYS[side].clone() {
            let tilt = if want.is_empty() {
                1.0
            } else {
                1.0 + FOCUS_TILT * (if want.contains(&k) { 2.0 } else { -0.6 })
            };
            let is_quick = quick == Some(k);
            let goal = top + rec.shape[k] as f64 + if is_quick { 6.0 } else { 0.0 };
            let d = py::max2(0.0, goal - rec.skills[k]) * rate * tilt * if is_quick { STRENGTH_GROWTH } else { 1.0 };
            out[k] = py::min2(d, py::max2(0.0, goal + 3.0 - rec.skills[k]));
        }
    }
    let top = if age < 30 { 88.0 } else { 88.0 - 2.5 * (age - 29) as f64 };
    let f = 0.10 * a.share * effort * if want.contains(&FITNESS) { 3.0 } else { 1.0 };
    out[FITNESS] = (top - rec.skills[FITNESS]) * f;
    for (x, d) in rec.skills.iter_mut().zip(out) {
        *x = py::round(held(*x + d), 2);
    }
    let grew = SKILLS.iter().zip(out).filter(|(_, d)| d.abs() >= 0.05);
    grew.map(|(k, d)| (k.to_string(), py::round(d, 2).into())).collect()
}

/// `ceiling_words`: what coaches think he could become: a range, narrower as he gets older, around a guess that is a
/// little off.
pub fn ceiling_words(rec: &Man, age: i64) -> String {
    const STEPS: [(f64, &str); 7] = [
        (40.0, "club cricketer"),
        (50.0, "state squad player"),
        (58.0, "state regular"),
        (66.0, "IPL squad player"),
        (75.0, "IPL regular"),
        (84.0, "India player"),
        (200.0, "one of the best in the world"),
    ];
    let shown = if rec.whole {
        format!("{}", rec.ceiling as i64)
    } else {
        format!("{:?}", rec.ceiling)
    };
    let mut rng = PyRandom::from_str_seed(&format!("{}|{shown}|guess", rec.name));
    let wide = clamp(14.0 - 1.2 * (age - 16) as f64, 3.0, 14.0);
    let mid = rec.ceiling + rng.uniform(-0.4, 0.4) * wide;
    let word = |x: f64| STEPS.iter().find(|w| x < w.0).map_or("", |w| w.1);
    let (a, b) = (word(mid - wide / 2.0), word(mid + wide / 2.0));
    let first = a[..1].to_uppercase() + &a[1..];
    if a == b { first } else { format!("{first} to {b}") }
}

// ------------------------------------------------------------------------------------------------ what teams see of him

/// where an ordinary created player ends up
const TYPICAL: f64 = 54.0;
/// how much of the gap between an ordinary player of his age and him the coaches see at once
const HINT: f64 = 0.35;
/// what a year does to what was seen of a player who still changes
const FADE: f64 = 0.65;

/// `typical_level`: an ordinary player's level at an age, who started where everybody starts.
fn typical_level(age: i64) -> f64 {
    let left = (16..age.max(16)).fold(1.0, |left, a| left * (1.0 - pace_at(a)));
    TYPICAL - (TYPICAL - START) * left
}

/// `seen`: the player as teams believe him to be: an ordinary man of his age moved HINT of the way to what he is, then
/// towards his record by its weight. real: as good as he is.
pub fn seen(data: &Data, rec: &Man, age: i64, obs: Option<&Obs>, real: &Player) -> Player {
    let ty = typical_level(age);
    let mut guess = [50.0; 10];
    for side in 0..2 {
        let less = if rec.kind.main[side].is_some() { 0.0 } else { 13.0 };
        for k in KEYS[side].clone() {
            guess[k] = (ty + rec.shape[k] as f64 - less) * (1.0 - HINT) + HINT * rec.skills[k];
        }
    }
    let first = engine_player(data, &rec.with(guess), Fmt::T20, Some(age), None, "me", None);
    let tau2 = &data.ratings(Fmt::T20).meta.tau2;
    let mut rat: [Option<(MetricRatios, f64)>; 2] = [None, None];
    for (side, out) in rat.iter_mut().enumerate() {
        if side == 1 && !real.rated_bowl {
            continue;
        }
        let (prior, truth) = (belief::level(&first, side), belief::level(real, side));
        let acc = obs.and_then(|o| o[side].as_ref());
        let ratio = std::array::from_fn(|j| {
            let e = acc.map_or(0.0, |a| a[2 + 2 * j]);
            let mut b = prior[j];
            if let Some(acc) = acc.filter(|_| e > 0.0) {
                // a youngster is less like the ordinary man than a rated player is
                let t2 = tau2[METRICS[j]][crate::aging::SIDES[side]] * 1.6;
                b += t2 / (t2 + noise(j, acc, prior[j])) * (acc[1 + 2 * j] / e - prior[j]);
            }
            Some(if truth[j] != 0.0 {
                py::max2(b, 0.05) / truth[j]
            } else {
                1.0
            })
        });
        *out = Some((ratio, acc.map_or(0.0, |a| a[0])));
    }
    let mut p = real.clone();
    let of = |i: usize| rat[i].as_ref().map(|r| &r.0);
    scale_indexes(&mut p, of(0), of(1), &[]);
    for (slot, r) in [&mut p.refs.bat, &mut p.refs.bowl].into_iter().zip(&rat) {
        if let Some((_, balls)) = r {
            slot.get_or_insert_with(|| json!({}))["seen_balls"] = (*balls).into();
        }
    }
    p
}

/// `fade`: a year on: what was seen of him counts less.
pub fn fade(obs: Option<&Obs>) -> Obs {
    let side = |r: &Option<Vec<f64>>| r.as_ref().map(|r| r.iter().map(|x| py::round(x * FADE, 3)).collect());
    obs.map_or_else(Obs::default, |o| [side(&o[0]), side(&o[1])])
}
