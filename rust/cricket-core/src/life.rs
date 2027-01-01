//! Port of engine/life.py: the life around the cricket in a career as one player: injuries, money and the people it
//! pays, a goal or two for the season, a rival, a friend, and a handful of decisions a year (`EVENTS`).

use crate::career::Rec;
use crate::currency::cash;
use crate::data::{Data, Fmt};
use crate::growth::{self, Man, overall};
use crate::pathway;
use crate::player_career::{PlayerCareer, Row, Who, format_words, share};
use crate::py;
use crate::pyrand::PyRandom;
use crate::state_career::ME;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::borrow::Cow;
use std::collections::HashSet;

/// seasons before the same decision can come again
const GAP: i64 = 3;
/// that a step of the year brings a decision, if one fits
const CHANCE: f64 = 0.72;
/// decisions a season
const MOST: i64 = 9;
/// What is left, from 31 on, of the cricket skill a decision teaches; and from 35.
const LEARNS: [f64; 4] = [0.8, 0.6, 0.4, 0.2];
const LEARNS_LAST: f64 = 0.05;
/// a match in the league of another country
const HOME_FEE: f64 = 4.0;
/// Whom he can pay: (id, what, lakh a year, what it brings).
pub const STAFF: [(&str, &str, i64, &str); 3] = [
    ("coach", "A personal coach", 6, "He improves 8% faster."),
    ("physio", "A physio", 4, "A third fewer injuries."),
    (
        "bats",
        "A bat maker",
        2,
        "The middle of the bat is a little bigger: 2 points of power while you pay him.",
    ),
];
const BATS: f64 = 2.0;
/// an injury, per match, for an ordinary man
const RISK: f64 = 0.011;
/// (what, matches out: from, to, how often)
const INJURIES: [(&str, i64, i64, f64); 6] = [
    ("a sore hamstring", 2, 4, 5.0),
    ("a side strain", 4, 9, 3.0),
    ("a finger knock", 2, 5, 4.0),
    ("a stiff back", 3, 7, 4.0),
    ("a twisted ankle", 3, 6, 4.0),
    ("a stress fracture", 12, 24, 1.0),
];
const COACHES: [&str; 6] = [
    "Raghunath Iyer",
    "Suresh Pillai",
    "Devendra Joshi",
    "Anil Kulkarni",
    "Mohan Rawat",
    "Prakash Menon",
];
pub(crate) const CAPTAINS: [&str; 6] = [
    "Vikas Dhawan",
    "Rohit Nambiar",
    "Karthik Rao",
    "Imran Qureshi",
    "Sandeep Gill",
    "Ajay Bisht",
];

/// lakh a match
fn fee(comp: &str) -> f64 {
    match comp {
        "district" | "district_od" => 0.02,
        "district_long" => 0.03,
        "u19" | "u19_od" => 0.1,
        "u23_od" => 0.2,
        "u19_long" => 0.3,
        "state" | "u19wc" => 0.5,
        "oneday" | "u23_long" => 0.6,
        "ranji" => 2.4,
        "odis" | "odiwc" => 6.0,
        "tests" => 15.0,
        "series" | "worldcup" => 3.0,
        "ipl" => 7.5,
        _ => 0.0,
    }
}

/// matches' worth of rest in a step (`WEEKS`)
fn weeks(step: &str) -> i64 {
    match step {
        "summer" => 8,
        "trials" => 1,
        "camp" => 4,
        "auction" => 3,
        "spring" => 5,
        "end" => 6,
        _ => 0,
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Person {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Injury {
    pub what: String,
    pub left: i64,
    pub of: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Goal {
    pub id: String,
    /// where: the competition
    pub k: String,
    pub n: i64,
    pub text: String,
    pub hard: i64,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub by: String,
}

/// `PlayerCareer.life`
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Life {
    pub coach: String,
    pub captain: String,
    pub money: f64,
    pub staff: Vec<String>,
    /// the sides he leads: "state", "ipl", "india"
    pub leads: Vec<String>,
    pub lead_team: Option<String>,
    pub injury: Option<Injury>,
    pub goals: Vec<Goal>,
    /// decision -> the last year it came
    pub seen: IndexMap<String, i64>,
    pub count: i64,
    pub event: Option<String>,
    pub said: Value,
    pub risk: f64,
    pub boost: f64,
    pub rival: Option<Person>,
    pub friend: Option<Person>,
    /// seasons without a place
    pub stuck: i64,
    pub earned: f64,
    #[serde(default)]
    offers: Vec<Value>,
    /// the part of the year that has begun
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<(i64, String)>,
    /// the season that is over (`on_bench`)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last: Option<String>,
}

fn r2(x: f64) -> f64 {
    py::round(x, 2)
}

// ---------------------------------------------------------------- the career calls these

impl PlayerCareer {
    /// `life.start`
    pub(crate) fn life_start(&mut self, data: &Data) {
        let mut rng = self.rng("life");
        let coach = self.made_up(data, &mut rng, &COACHES);
        let captain = self.made_up(data, &mut rng, &CAPTAINS);
        self.life = Life {
            coach,
            captain,
            money: 0.5,
            risk: 1.0,
            boost: 1.0,
            earned: 0.5,
            ..Life::default()
        };
        self.pick_people(data);
    }

    /// `made_up`: a coach's or a captain's name: one of these, or for a man of another country one made from its players'
    /// names.
    pub(crate) fn made_up(&self, data: &Data, rng: &mut PyRandom, indians: &[&str]) -> String {
        if !self.foreign() {
            return rng.choice(indians).expect("a name").to_string();
        }
        let pool = pathway::nation_names(data, &self.nation);
        let pool: Vec<&str> = pool.iter().map(String::as_str).collect();
        let rated = data.ratings(Fmt::T20).players.values();
        let mut taken: HashSet<String> = rated.map(|r| r.name.clone()).collect();
        pathway::name(rng, &pool, &mut taken)
    }

    /// `pick_people`: the friend: a district mate his age, good enough to come up too. The rival: the man just ahead.
    pub(crate) fn pick_people(&mut self, data: &Data) {
        if self.life.friend.is_none() {
            let born = self.rec().born;
            let key = |m: &&Man| ((m.born - born).abs() as f64, -overall(m));
            if let Some(m) = py::min_by_key(self.clubs[&self.club].iter(), key) {
                let f = Person {
                    id: m.id.clone(),
                    name: m.name.clone(),
                };
                self.flags.insert("friend".into(), json!(f));
                self.life.friend = Some(f);
            }
        }
        if self.abroad() {
            return; // new team-mates every few months
        }
        let w = &self.world;
        let gone = |r: &Person| w.players[&r.id].retired.is_some() || !w.club.squads[&self.state].contains_key(&r.id);
        if self.life.rival.as_ref().is_none_or(gone) {
            let mut ids = self.locals(&self.state);
            if !self.in_state() {
                ids.push(ME.into());
            }
            let rows = self.rows_of(data, &ids);
            let me = rows.iter().find(|x| x.id == ME).expect("he is among them");
            let (mine, group, age) = (me.value, me.group, self.age());
            let near = |x: &&Row| x.group == group && x.id != ME && w.club.age(&w.players[&x.id]) <= age + 9;
            let x = py::min_by_key(rows.iter().filter(near), |x| (x.value - mine - 0.5).abs());
            self.life.rival = x.map(|x| Person {
                id: x.id.clone(),
                name: x.name.clone(),
            });
        }
    }

    /// `new_step`: the year moves on: he heals, and something may come up.
    pub(crate) fn new_step(&mut self, data: &Data, step: &str) {
        self.life.event = None;
        self.heal(weeks(step));
        // played without him
        let away = (step == "state" && !self.in_state()) || (step == "ipl" && self.team().is_none());
        if away || self.life.injury.is_some() || self.rec().retired.is_some() || self.life.count >= MOST {
            return;
        }
        let year = self.year();
        let mut rng = self.rng(&format!("event|{year}|{step}"));
        let luck = rng.random() < CHANCE;
        let fits = |sure: bool, gap: i64| -> Vec<&Event> {
            let fit = |e: &&Event| {
                let since = year - self.life.seen.get(e.id).copied().unwrap_or(-99);
                (e.sure || !sure) && (e.when)(step) && since >= gap && (e.fits)(self, data)
            };
            EVENTS.iter().filter(fit).collect()
        };
        let sure = fits(true, 1);
        let fits = match (sure.is_empty(), luck) {
            (false, _) => sure,
            (true, true) => fits(false, GAP),
            (true, false) => return,
        };
        let Some(top) = fits.iter().map(|e| e.first).max() else {
            return;
        };
        let best: Vec<&Event> = fits.into_iter().filter(|e| e.first == top).collect();
        let id = rng.choice(&best).expect("one fits").id.to_string();
        self.life.count += 1;
        self.life.seen.insert(id.clone(), year);
        self.life.event = Some(id);
    }

    pub(crate) fn heal(&mut self, matches: i64) {
        let Some(j) = self.life.injury.as_mut().filter(|_| matches != 0) else {
            return;
        };
        j.left -= matches;
        if j.left <= 0 {
            let text = format!("Fit again after {}.", j.what);
            self.life.injury = None;
            self.say(text, false);
        }
    }

    fn hurt(&mut self, what: Option<(&str, i64)>, mut rng: PyRandom) {
        let (name, matches) = what.unwrap_or_else(|| {
            let i = rng.choices_weighted(&INJURIES.map(|x| x.3), 1).expect("weights over 0")[0];
            let (name, lo, hi, _) = INJURIES[i];
            (name, rng.randint(lo, hi).expect("a range"))
        });
        self.life.injury = Some(Injury {
            what: name.into(),
            left: matches,
            of: matches,
        });
        self.say(format!("Injured: {name}. Out for about {matches} matches."), true);
    }

    /// `after_match`: money, and the risk every match brings.
    pub(crate) fn after_match(&mut self, comp: &str, leg: Option<&str>, no: i64) {
        let fee = if self.foreign() && comp == "state" {
            HOME_FEE
        } else {
            fee(comp)
        };
        let age = self.age();
        let (kind, fitness) = (self.me().kind.id, self.me().skills[growth::FITNESS]);
        let l = &mut self.life;
        (l.money, l.earned) = (r2(l.money + fee), r2(l.earned + fee));
        let by_kind = match kind {
            "fast" => 1.7,
            "swing" => 1.4,
            "bowl_ar" => 1.3,
            _ => 1.0,
        };
        let mut risk = RISK * l.risk * by_kind * if l.pays("physio") { 0.67 } else { 1.0 };
        risk *= share(comp);
        risk *= 1.3 - fitness / 200.0 + (age - 31).max(0) as f64 * 0.08;
        let mut rng = self.rng(&format!("injury|{}|{}|{no}", self.year(), leg.unwrap_or(comp)));
        if self.life.injury.is_none() && rng.random() < risk {
            self.hurt(None, rng);
        }
    }

    pub(crate) fn growth_factor(&self) -> f64 {
        let l = &self.life;
        l.boost * if l.pays("coach") { 1.08 } else { 1.0 } * if l.injury.is_some() { 0.6 } else { 1.0 }
    }

    pub(crate) fn paid(&mut self, price: f64) {
        self.life.money = r2(self.life.money + price);
        self.life.earned = r2(self.life.earned + py::max2(0.0, price));
    }

    /// `staff`: takes somebody on, or lets him go. Paid by the year, from today.
    pub fn staff(&mut self, who: &str) -> Result<(), String> {
        let x = STAFF.iter().find(|x| x.0 == who).ok_or("Unknown.")?;
        if self.life.pays(who) {
            self.staff_leaves(who);
            return Ok(());
        }
        if self.life.money < x.2 as f64 {
            return Err("Not enough money for that yet.".into());
        }
        self.life.money = r2(self.life.money - x.2 as f64);
        self.life.staff.push(who.into());
        if who == "bats" {
            self.train_skill("power", BATS);
        }
        Ok(())
    }

    fn staff_leaves(&mut self, who: &str) {
        self.life.staff.retain(|x| x != who);
        if who == "bats" {
            self.train_skill("power", -BATS);
        }
    }

    fn train_skill(&mut self, k: &str, d: f64) {
        let i = growth::skill_index(k).expect("a skill");
        let v = &mut self.me_mut().skills[i];
        *v = r2(growth::held(*v + d));
    }

    /// season: the one that is over.
    pub(crate) fn life_new_year(&mut self, data: &Data, season: String) {
        for who in self.life.staff.clone() {
            let x = STAFF.iter().find(|x| x.0 == who).expect("known staff");
            if self.life.money < x.2 as f64 {
                self.staff_leaves(&who);
                self.say(format!("{} could not be paid this year.", x.1), false);
            } else {
                self.life.money = r2(self.life.money - x.2 as f64);
            }
        }
        let l = &mut self.life;
        (l.count, l.risk, l.boost) = (0, 1.0, 1.0);
        l.goals.clear();
        l.said = Value::Null;
        self.leads_check();
        self.life.last = Some(season);
        let placed = self.any_state() || self.team().is_some();
        self.life.stuck = if placed { 0 } else { self.life.stuck + 1 };
        self.pick_people(data);
    }

    // ---------------------------------------------------------------- goals
    /// `goal_options`: goals he can really reach in the matches he will get.
    fn goal_options(&self) -> Vec<Goal> {
        let t = self.me().kind;
        // where he will certainly play this season
        let k = if self.abroad() {
            "abroad"
        } else if self.team().is_some() {
            "ipl"
        } else if self.in_state() {
            "state"
        } else {
            "district"
        };
        let name = match k {
            "abroad" => "the leagues abroad".to_string(),
            "ipl" => "the IPL".into(),
            "state" => format!("the {}", self.label("state")),
            _ => format!("the {}", self.label("district")),
        };
        let mut out = Vec::new();
        let mut add = |id: &str, n: i64, text: String, hard: i64| {
            out.push(Goal {
                id: id.into(),
                k: k.into(),
                n,
                text,
                hard,
                by: String::new(),
            });
        };
        let mine = format!("{k}|");
        let was = self.totals.iter().rfind(|x| x.0.starts_with(&mine)).map(|x| x.1);
        let m = was.map_or(7, |w| w.m);
        let played = m.clamp(6, 14) as f64;
        let per = |n: i64| n as f64 / m.max(1) as f64;
        if t.main[0].is_some() {
            let typical = match t.id {
                "opener" => 24.0,
                "keeper" => 20.0,
                "middle" => 21.0,
                "bat_ar" => 17.0,
                _ => 14.0,
            };
            let per = was.filter(|_| m >= 4).map_or(typical, |w| per(w.runs));
            let n = (py::round_int(per * played * 1.05 / 10.0) * 10).max(60);
            let more = py::round_int(n as f64 * 1.45 / 10.0) * 10;
            add("runs", n, format!("Make {n} runs in {name}"), 1);
            add("runs", more, format!("Make {more} runs in {name}"), 2);
            let (n, what) = if m > 7 { (2, "two fifties") } else { (1, "a fifty") };
            add("fifties", n, format!("Make {what} in {name}"), 1);
        }
        if t.bowls >= 1.5 {
            let per = was.filter(|_| m >= 4).map_or(1.0, |w| per(w.w));
            let n = py::round_int(per * played * 1.05).max(4);
            let more = py::round_int(n as f64 * 1.45);
            add("wkts", n, format!("Take {n} wickets in {name}"), 1);
            add("wkts", more, format!("Take {more} wickets in {name}"), 2);
        }
        let trust = "Win the captain's trust: 65 or more at the end of the season";
        add("trust", 65, trust.into(), 1);
        if self.abroad() {
            return out;
        }
        if !self.in_state() {
            add("state", 1, format!("Get into the {} squad", self.state), 2);
        } else if self.team().is_none() && self.ipl().phase == "advance" && self.eligible() {
            add("ipl", 1, "Get an IPL contract".into(), 2); // an auction is coming
        }
        out
    }

    /// `set_goals`: the coach's goal, and the one he picks.
    pub(crate) fn set_goals(&mut self, pick: Option<i64>) {
        let (first, mut rest) = (self.coach_goal(), self.own_goals());
        let by = |g: Goal, who: &str| Goal { by: who.into(), ..g };
        self.life.goals = vec![by(first, "coach")];
        let i = pick.and_then(|i| usize::try_from(i).ok());
        if let Some(i) = i.filter(|i| *i < rest.len()) {
            self.life.goals.push(by(rest.swap_remove(i), "you"));
        }
    }

    pub(crate) fn coach_goal(&self) -> Goal {
        let mut rng = self.rng(&format!("goal|{}", self.year()));
        let easy: Vec<Goal> = self.goal_options().into_iter().filter(|g| g.hard == 1).collect();
        rng.choice(&easy).expect("there is always the trust goal").clone()
    }

    pub(crate) fn own_goals(&self) -> Vec<Goal> {
        let first = self.coach_goal();
        self.goal_options().into_iter().filter(|g| *g != first).collect()
    }

    /// `progress`: where he stands, and whether the goal is reached.
    pub(crate) fn progress(&self, g: &Goal) -> (i64, bool) {
        let t = self.totals.get(&format!("{}|{}", g.k, self.world.club.season_label));
        let v = match g.id.as_str() {
            "runs" => t.map_or(0, |t| t.runs),
            "wkts" => t.map_or(0, |t| t.w),
            "fifties" => t.map_or(0, |t| t.f50 + t.f100),
            "trust" => py::round_int(self.trust),
            "state" => i64::from(self.in_state()),
            _ => i64::from(self.team().is_some()),
        };
        (v, v >= g.n)
    }

    /// `settle`: the end of the season: what became of the goals, and what they were worth.
    pub(crate) fn settle(&mut self) -> Vec<Value> {
        let mut out = Vec::new();
        for g in self.life.goals.clone() {
            let (v, ok) = self.progress(&g);
            if ok {
                self.trust = py::min2(100.0, self.trust + (3 * g.hard) as f64);
                self.work += 0.10 * g.hard as f64;
                let text = g.text[..1].to_lowercase() + &g.text[1..];
                self.say(format!("Goal reached: {text}."), false);
            } else if g.by == "coach" {
                self.trust = py::max2(0.0, self.trust - 2.0);
            }
            out.push(json!({"text": g.text, "by": g.by, "value": v, "n": g.n, "ok": ok}));
        }
        out
    }

    // ---------------------------------------------------------------- decisions
    /// `view`: the decision before him.
    pub(crate) fn decision(&self, data: &Data) -> Option<Value> {
        let e = event(self.life.event.as_deref()?)?;
        let options: Vec<Value> = (e.options)(self, data)
            .iter()
            .map(|o| {
                let little = learns(self.age()) < 0.5 && teaches(&o.what);
                let more = if little { "; at your age it adds little" } else { "" };
                json!({"label": o.label, "hint": format!("{}{more}", o.hint)})
            })
            .collect();
        Some(json!({"id": e.id, "title": e.title, "text": (e.text)(self, data), "options": options}))
    }

    /// `answer`: he decides. Returns what came of it.
    pub(crate) fn decide(&mut self, data: &Data, choice: Option<i64>) -> Result<String, String> {
        let e = self.life.event.as_deref().and_then(event).ok_or("Unknown.")?;
        let mut opts = (e.options)(self, data);
        let i = choice.and_then(|i| usize::try_from(i).ok()).filter(|i| *i < opts.len());
        let i = i.ok_or("Choose one of the answers.")?;
        let (effect, said) = match opts.swap_remove(i).what {
            What::Sure(fx, said) => (fx, said),
            What::Luck(mut ways) => {
                let mut r = self.rng(&format!("luck|{}|{}|{i}", self.year(), e.id)).random();
                let mut k = 0;
                while k < ways.len() - 1 && r >= ways[k].0 {
                    r -= ways[k].0;
                    k += 1;
                }
                let (_, fx, said) = ways.swap_remove(k);
                (fx, said.to_string())
            }
        };
        // an old player learns less, and gives up less for it
        let part = learns(self.age());
        for x in effect {
            match x {
                Fx::Skill(ks) => ks
                    .iter()
                    .for_each(|(k, d)| self.train_skill(k, if *k == "fitness" { *d } else { *d * part })),
                x => self.take_effect(data, x),
            }
        }
        self.life.event = None;
        self.life.said = json!({"title": e.title, "text": said});
        Ok(said)
    }

    /// `apply`
    fn take_effect(&mut self, data: &Data, x: Fx) {
        let r3 = |x: f64| py::round(x, 3);
        match x {
            Fx::Trust(v) => self.trust = growth::clamp(self.trust + v, 0.0, 100.0),
            Fx::Money(v) => self.paid(v),
            Fx::Skill(ks) => ks.iter().for_each(|(k, d)| self.train_skill(k, *d)),
            Fx::Ceiling(v) => {
                let c = self.me().ceiling + v;
                self.me_mut().set_ceiling(c, 0.0, 97.0, 2);
            }
            Fx::Risk(v) => self.life.risk = r3(self.life.risk * v),
            Fx::Boost(v) => self.life.boost = r3(self.life.boost * v),
            Fx::Work(v) => self.work += v,
            Fx::Hurt(what, n) => {
                let rng = self.rng("hurt");
                self.hurt(Some((what, n)), rng);
            }
            Fx::Form(v) => self.form.push(v),
            Fx::Seen(balls) => self.scouted(data, balls),
            Fx::Move(to) => self.move_to(data, &to, false),
            Fx::Join(to) => self.move_to(data, &to, true),
            Fx::Lead(side) => {
                self.life.leads.push(side.into());
                if side == "ipl" {
                    self.life.lead_team = self.team();
                }
                let text = format!("Captain of {}.", self.side_name(side));
                self.mark(&format!("lead_{side}"), text);
            }
        }
    }

    fn bats(&self) -> bool {
        self.me().kind.main[0].is_some_and(|x| x >= 0.5)
    }

    fn bowls(&self) -> bool {
        self.me().kind.main[1].is_some_and(|x| x >= 0.5)
    }

    fn friend_name(&self) -> &str {
        self.life.friend.as_ref().map_or("", |f| &f.name)
    }

    fn rival_name(&self) -> &str {
        self.life.rival.as_ref().map_or("", |f| &f.name)
    }

    fn friend_near(&self) -> bool {
        let Some(f) = &self.life.friend else { return false };
        let playing = |r: &Rec| r.retired.is_none();
        self.clubs[&self.club].iter().any(|m| m.id == f.id) || self.world.players.get(&f.id).is_some_and(playing)
    }

    /// His last five matches, in runs against an ordinary man's.
    fn last_five(&self) -> Option<f64> {
        let n = self.form.len().checked_sub(5)?;
        Some(py::sum(self.form[n..].iter().copied()))
    }

    /// Men of the world as the selectors see them, by id.
    pub(crate) fn rows_of(&self, data: &Data, ids: &[String]) -> Vec<Row> {
        self.rows(
            data,
            ids.iter().map(|i| Who::Id(i.clone())).collect(),
            crate::data::Fmt::T20,
        )
    }
}

impl Life {
    pub(crate) fn pays(&self, who: &str) -> bool {
        self.staff.iter().any(|x| x == who)
    }
}

/// `learns`: how much of what a decision teaches a man of this age takes in.
fn learns(age: i64) -> f64 {
    match usize::try_from(age - 31) {
        Ok(i) => LEARNS.get(i).copied().unwrap_or(LEARNS_LAST),
        Err(_) => 1.0,
    }
}

/// `_teaches`: a decision that adds to a cricket skill, whichever way it goes. (Fitness is his at any age.)
fn teaches(what: &What) -> bool {
    let adds = |fx: &Vec<Fx>| {
        fx.iter()
            .any(|x| matches!(x, Fx::Skill(ks) if ks.iter().any(|(k, d)| *k != "fitness" && *d > 0.0)))
    };
    match what {
        What::Sure(fx, _) => adds(fx),
        What::Luck(ways) => ways.iter().any(|w| adds(&w.1)),
    }
}

/// What a decision does.
enum Fx {
    Trust(f64),
    Money(f64),
    Skill(&'static [(&'static str, f64)]),
    Ceiling(f64),
    Risk(f64),
    Boost(f64),
    Work(f64),
    Hurt(&'static str, i64),
    Form(f64),
    Seen(i64),
    Move(String),
    /// to a side that wants him in its squad, whatever he is now
    Join(String),
    Lead(&'static str),
}
use Fx::*;

/// What came of it, for sure or one of several: (chance, effect, words).
enum What {
    Sure(Vec<Fx>, String),
    Luck(Vec<(f64, Vec<Fx>, &'static str)>),
}

struct Choice {
    label: String,
    hint: Cow<'static, str>,
    what: What,
}

fn opt(label: impl Into<String>, hint: impl Into<Cow<'static, str>>, fx: Vec<Fx>, said: impl Into<String>) -> Choice {
    Choice {
        label: label.into(),
        hint: hint.into(),
        what: What::Sure(fx, said.into()),
    }
}

fn luck(label: &str, hint: &'static str, ways: Vec<(f64, Vec<Fx>, &'static str)>) -> Choice {
    Choice {
        label: label.into(),
        hint: hint.into(),
        what: What::Luck(ways),
    }
}

struct Event {
    id: &'static str,
    title: &'static str,
    /// of those that fit, only the ones with the highest come up
    first: i64,
    /// it comes whenever it fits, every year
    sure: bool,
    when: fn(&str) -> bool,
    fits: fn(&PlayerCareer, &Data) -> bool,
    text: fn(&PlayerCareer, &Data) -> String,
    options: fn(&PlayerCareer, &Data) -> Vec<Choice>,
}

fn event(id: &str) -> Option<&'static Event> {
    EVENTS.iter().find(|e| e.id == id)
}

/// `_sides`: "T20 and one-day sides": the formats he would play in.
fn sides_in_words(fmts: &[Fmt]) -> String {
    let words: Vec<&str> = fmts.iter().map(|f| format_words(*f)).collect();
    match words.as_slice() {
        [] => String::new(),
        [one] => format!("{one} side"),
        [some @ .., last] => format!("{} and {last} sides", some.join(", ")),
    }
}

fn training(k: &str) -> bool {
    matches!(k, "summer" | "camp" | "spring")
}
fn quiet(k: &str) -> bool {
    matches!(k, "trials" | "auction" | "end")
}
/// before a competition
fn before(k: &str) -> bool {
    let read = k.starts_with("pick_") || (k.starts_with("tour") && !k.contains('_')); // only there to read
    !training(k) && !quiet(k) && k != "u19wc" && !read
}
fn always(_: &PlayerCareer, _: &Data) -> bool {
    true
}

/// The offer of a captaincy (state, IPL side or country).
macro_rules! captaincy {
    ($id:literal, $side:literal, $who:literal, $when:pat) => {
        Event {
            id: $id,
            title: "The captaincy",
            first: 3,
            sure: false,
            when: |k| matches!(k, $when),
            fits: |c, d| c.may_lead(d, $side),
            text: |c, _| {
                format!(
                    "The {} ask you to captain {}. You would choose the XI, the order and the bowlers, and be judged by \
                     the results.",
                    $who,
                    c.side_name($side)
                )
            },
            options: |c, _| {
                vec![
                    opt(
                        "Take it",
                        "Your matches as captain are all yours to run, or the computer's; wins and defeats move the \
                         trust in you",
                        vec![Lead($side)],
                        format!("You are the captain of {}.", c.side_name($side)),
                    ),
                    opt(
                        "Not now",
                        "You keep to your own game",
                        vec![Form(3.0), Work(0.06)],
                        "They understand. They may ask again in a few years.",
                    ),
                ]
            },
        }
    };
}

static EVENTS: [Event; 36] = [
    Event {
        id: "sore_back",
        title: "A sore back",
        first: 0,
        sure: false,
        when: before,
        fits: always,
        text: |_, _| {
            "Your back has been stiff all week, and the first match is close. The physio says rest is best.".into()
        },
        options: |_, _| {
            vec![
                luck(
                    "Play through it",
                    "The captain likes it; it may get worse",
                    vec![
                        (0.7, vec![Trust(4.0), Risk(1.3)], "It held up, and the captain noticed."),
                        (
                            0.3,
                            vec![Trust(2.0), Hurt("a stiff back", 5)],
                            "It got worse in the warm-up.",
                        ),
                    ],
                ),
                opt(
                    "Tell the captain and rest",
                    "Out for two matches",
                    vec![Hurt("a stiff back", 2), Risk(0.8)],
                    "Two matches off. The back settles.",
                ),
            ]
        },
    },
    Event {
        id: "action",
        title: "A small change of technique",
        first: 0,
        sure: false,
        when: training,
        fits: always,
        text: |c, _| {
            format!(
                "{}, your coach, wants to change your {}. It will feel wrong for a while.",
                c.life.coach,
                if c.bats() { "grip" } else { "run-up" }
            )
        },
        options: |_, _| {
            vec![
                opt(
                    "Change it",
                    "Worse now, a higher ceiling",
                    vec![Ceiling(2.0), Form(-5.0)],
                    "It feels strange, but he is right about where it leads.",
                ),
                opt(
                    "Stay as you are",
                    "You keep your rhythm",
                    vec![Form(3.0)],
                    "You go on with what has worked.",
                ),
            ]
        },
    },
    Event {
        id: "extra_nets",
        title: "The nets after dark",
        first: 0,
        sure: false,
        when: training,
        fits: always,
        text: |_, _| "The groundsman will leave the lights on if you want to stay on after training.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Stay every night",
                    "You learn more; tired legs get hurt",
                    vec![Work(0.22), Risk(1.35)],
                    "A long month. The ball comes on nicely.",
                ),
                opt(
                    "Go home and sleep",
                    "Fresh for the season",
                    vec![Risk(0.75)],
                    "You start the season fresh.",
                ),
            ]
        },
    },
    Event {
        id: "friend_nets",
        title: "An old friend",
        first: 0,
        sure: false,
        when: training,
        fits: |c, _| c.friend_near(),
        text: |c, _| {
            format!(
                "{}, who came up with you in the {}, is short of practice and asks for your time.",
                c.friend_name(),
                c.label("district")
            )
        },
        options: |_, _| {
            vec![
                opt(
                    "Train together",
                    "Good for both, less of your own plan",
                    vec![Skill(&[("rotation", 0.8), ("accuracy", 0.8)]), Boost(0.97)],
                    "Good weeks. Bowling and batting against somebody who knows you teaches a lot.",
                ),
                opt(
                    "Keep to your own plan",
                    "More of what you need",
                    vec![Work(0.10)],
                    "You get your own work done.",
                ),
            ]
        },
    },
    Event {
        id: "rival_picked",
        title: "The other man for your place",
        first: 0,
        sure: false,
        when: before,
        fits: |c, _| c.life.rival.is_some(),
        text: |c, _| format!("The papers say {} and you are after the same place.", c.rival_name()),
        options: |c, _| {
            vec![
                opt(
                    "Work harder than ever",
                    "You learn; risk of injury",
                    vec![Work(0.18), Risk(1.25)],
                    "You are first in and last out.",
                ),
                opt(
                    "Watch how he does it",
                    "Learn from him",
                    vec![Skill(if c.bats() {
                        &[("bat_death", 1.0)]
                    } else {
                        &[("bowl_death", 1.0)]
                    })],
                    "He plays the last overs well. You take something from it.",
                ),
                opt(
                    "Pay no attention",
                    "A clear head",
                    vec![Form(3.0)],
                    "You sleep well and think about the next ball.",
                ),
            ]
        },
    },
    Event {
        id: "role",
        title: "A different job",
        first: 0,
        sure: false,
        when: |k| matches!(k, "state" | "district" | "ipl"),
        fits: |c, _| !c.leads_side(),
        text: |c, _| {
            format!(
                "{}, the captain, asks you to {}.",
                c.life.captain,
                if c.bats() {
                    "go hard from the first ball this season, whatever it does to your average"
                } else {
                    "bowl the hard overs at the end this season"
                }
            )
        },
        options: |c, _| {
            vec![
                opt(
                    "Do it",
                    "Trust, and you learn it; your figures may suffer",
                    vec![
                        Trust(7.0),
                        Skill(if c.bats() {
                            &[("bat_death", 1.0), ("power", 0.5)]
                        } else {
                            &[("bowl_death", 1.4)]
                        }),
                        Form(-3.0),
                    ],
                    "He does not forget it.",
                ),
                opt(
                    "Say you are better as you are",
                    "You keep your own game",
                    vec![Trust(-5.0), Form(4.0)],
                    "He nods, and says nothing.",
                ),
            ]
        },
    },
    Event {
        id: "league_offer",
        title: "A league in the off-season",
        first: 0,
        sure: false,
        when: |k| matches!(k, "summer" | "end" | "trials"),
        fits: |c, _| c.age() >= 19 && c.in_state(),
        text: |_, _| "A private league offers you a month of matches for good money.".into(),
        options: |c, _| {
            vec![
                opt(
                    "Play it",
                    "Money and practice; a tired body",
                    vec![Money(4.0), Work(0.12), Risk(1.3)],
                    format!("{}, and a month of cricket in the heat.", cash(4.0, &c.nation)),
                ),
                opt(
                    "Rest",
                    "Fresh for the season",
                    vec![Risk(0.7)],
                    "You rest properly for once.",
                ),
            ]
        },
    },
    Event {
        id: "scout",
        title: "Somebody is watching",
        first: 0,
        sure: false,
        when: |k| {
            matches!(k, "district" | "district_od" | "district_long" | "state")
                || matches!(k, "u19" | "u19_od" | "u19_long" | "u23_od" | "u23_long")
        },
        fits: |c, _| c.team().is_none(),
        text: |_, _| {
            "A scout has written down your name and asks whether you would come to a trial on your free day.".into()
        },
        options: |_, _| {
            vec![
                opt(
                    "Go",
                    "They see more of what you are, good or bad",
                    vec![Seen(160), Risk(1.1)],
                    "They watched you for three hours and wrote a lot.",
                ),
                opt(
                    "Rest for the match",
                    "Fresh for the match that counts",
                    vec![Form(3.0)],
                    "You say you will let the matches speak.",
                ),
            ]
        },
    },
    Event {
        id: "study",
        title: "Exams",
        first: 0,
        sure: false,
        when: |k| matches!(k, "summer" | "camp" | "district"),
        fits: |c, _| c.age() <= 18,
        text: |_, _| "Your family want you to pass your exams. They fall in the training weeks.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Study",
                    "Less cricket for a while, a calmer head later",
                    vec![Boost(0.93), Risk(0.8), Trust(2.0)],
                    "You pass. Everybody is easier to live with.",
                ),
                opt(
                    "Cricket first",
                    "More training",
                    vec![Work(0.15), Trust(-2.0)],
                    "You scrape through. The school coach is not pleased.",
                ),
            ]
        },
    },
    Event {
        id: "diet",
        title: "What you eat",
        first: 0,
        sure: false,
        when: training,
        fits: always,
        text: |_, _| "The trainer hands you a list of what to eat, and a longer one of what not to.".into(),
        options: |c, _| {
            vec![
                opt(
                    "Follow it",
                    "Fitness; it costs a little",
                    vec![Skill(&[("fitness", 3.5)]), Money(-0.2)],
                    "Dull, but you are running quicker twos.",
                ),
                opt(
                    "Eat as you like",
                    "Save the money, enjoy it",
                    vec![Form(2.0), Skill(&[("fitness", -1.0)])],
                    if ["India", "Pakistan", "Bangladesh"].contains(&c.nation.as_str()) {
                        "The biryani stays."
                    } else {
                        "The second helpings stay."
                    },
                ),
            ]
        },
    },
    Event {
        id: "new_shot",
        title: "Something new",
        first: 0,
        sure: false,
        when: training,
        fits: always,
        text: |c, _| {
            let what = if c.bats() {
                "the scoop in the nets."
            } else {
                "a slower ball in the nets."
            };
            format!("You have been trying out {what}")
        },
        options: |c, _| {
            let (new, old): (Fx, Fx) = if c.bats() {
                (Skill(&[("bat_death", 1.6)]), Skill(&[("defence", 0.7)]))
            } else {
                (Skill(&[("bowl_death", 1.6)]), Skill(&[("accuracy", 0.7)]))
            };
            vec![
                opt(
                    "Work on it",
                    "One skill up, the rest wait",
                    vec![new, Boost(0.95)],
                    "It starts to come out right more often than not.",
                ),
                opt(
                    "Leave it for now",
                    "Your basics come first",
                    vec![old],
                    "The basics get a little better.",
                ),
            ]
        },
    },
    Event {
        id: "charity",
        title: "A morning at a school",
        first: 0,
        sure: false,
        when: quiet,
        fits: |c, _| c.in_state(),
        text: |_, _| "A school asks you to spend a morning with its team. It is on your day off.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Go",
                    "People remember it",
                    vec![Trust(3.0), Risk(1.05)],
                    "Forty children, one bat. A good morning.",
                ),
                opt(
                    "Send your excuses",
                    "You need the rest",
                    vec![Risk(0.9)],
                    "You sleep until ten.",
                ),
            ]
        },
    },
    Event {
        id: "sponsor",
        title: "A bat sponsor",
        first: 0,
        sure: false,
        when: quiet,
        fits: |c, _| c.team().is_some(),
        text: |_, _| {
            "A company offers money to put its sticker on your bat. The bats are not the ones you are used to.".into()
        },
        options: |c, _| {
            vec![
                opt(
                    "Take the money",
                    format!("{}; the bats take getting used to", cash(25.0, &c.nation)),
                    vec![Money(25.0), Form(-4.0)],
                    "The money is in the bank. The bats are heavier than they look.",
                ),
                opt(
                    "Keep your own bats",
                    "You know them",
                    vec![Form(3.0)],
                    "Your bat maker is pleased.",
                ),
            ]
        },
    },
    Event {
        id: "captain_row",
        title: "A word with the captain",
        first: 0,
        sure: false,
        when: before,
        fits: |c, _| c.trust < 42.0 && !c.leads_side(),
        text: |c, _| {
            format!(
                "{} thinks you do not listen. The two of you have not really spoken for a week.",
                c.life.captain
            )
        },
        options: |_, _| {
            vec![
                opt(
                    "Go and talk to him",
                    "Swallow some pride",
                    vec![Trust(9.0), Form(-1.0)],
                    "It was not easy, but it was needed.",
                ),
                opt(
                    "Let the cricket answer",
                    "Runs and wickets, not words",
                    vec![Work(0.12), Trust(-2.0)],
                    "You put it all into training.",
                ),
            ]
        },
    },
    Event {
        id: "senior",
        title: "Advice from an old player",
        first: 0,
        sure: false,
        when: |k| quiet(k) || training(k),
        fits: |c, _| c.in_state() || c.team().is_some(),
        text: |_, _| {
            "An old player at the ground offers an hour of advice. He has seen everything, and talks about all of it."
                .into()
        },
        options: |_, _| {
            vec![
                opt(
                    "Ask how he read the game",
                    "Rotation and accuracy",
                    vec![Skill(&[("rotation", 1.0), ("accuracy", 1.0)])],
                    "An hour becomes three.",
                ),
                opt(
                    "Ask how he stayed fit",
                    "Fitness",
                    vec![Skill(&[("fitness", 4.0)])],
                    "Skipping rope, he says. Every day for twenty years.",
                ),
            ]
        },
    },
    Event {
        id: "fitness_test",
        title: "The fitness test",
        first: 0,
        sure: false,
        when: |k| matches!(k, "trials" | "camp"),
        fits: |c, _| c.me().skills[growth::FITNESS] < 70.0,
        text: |_, _| "The board brings in a running test. You are close to the line.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Train for it alone",
                    "Fitness, but no cricket",
                    vec![Skill(&[("fitness", 6.0)]), Boost(0.95)],
                    "You pass with a little to spare.",
                ),
                luck(
                    "Hope for the best",
                    "You train cricket as usual",
                    vec![
                        (0.55, vec![Trust(1.0)], "You pass, just."),
                        (
                            0.45,
                            vec![Trust(-6.0)],
                            "You fail it, and have to do it again in front of everybody.",
                        ),
                    ],
                ),
            ]
        },
    },
    Event {
        id: "move",
        title: "Another side",
        first: 2,
        sure: false,
        when: |k| matches!(k, "summer" | "trials" | "end"),
        fits: |c, d| !c.abroad() && c.life.stuck >= 3 && c.age() >= 19 && c.team().is_none() && c.weaker(d).is_some(),
        text: |c, d| {
            let to = c.weaker(d).unwrap_or_default();
            format!(
                "{} seasons, and no place in the {} squad. {to} would take you: their side is weaker, and they need {}.",
                c.life.stuck,
                c.state,
                if c.bats() { "a batter" } else { "a bowler" }
            )
        },
        options: |c, d| {
            let to = c.weaker(d).unwrap_or_default();
            vec![
                opt(
                    format!("Move to {to}"),
                    "A better chance of a place, new people",
                    vec![Move(to), Trust(-4.0)],
                    "A new room, a new dressing room, a new start.",
                ),
                opt(
                    format!("Stay in {}", c.state),
                    "They know how much you want it",
                    vec![Trust(6.0), Work(0.10)],
                    "You stay, and train harder.",
                ),
            ]
        },
    },
    Event {
        id: "bench_move",
        title: "A side that would play you",
        first: 0,
        sure: true,
        when: |k| matches!(k, "summer" | "trials"),
        fits: |c, d| c.on_bench() && c.taker(d).is_some(),
        text: |c, d| {
            let ((m, n), (to, fmts)) = (c.benched(), c.taker(d).unwrap_or_default());
            format!(
                "You played {m} of {n} matches for your side last season. {to} ask for you: as things stand you would be \
                 in their {}.",
                sides_in_words(&fmts)
            )
        },
        options: |c, d| {
            let to = c.taker(d).unwrap_or_default().0;
            vec![
                opt(
                    format!("Move to {to}"),
                    "Matches, new people, and trust to win again",
                    vec![Join(to)],
                    "They want you to play, not to carry the drinks.",
                ),
                opt(
                    format!("Stay with {}", c.state),
                    "You fight for your place",
                    vec![Trust(6.0), Work(0.10)],
                    "You stay, and train harder.",
                ),
            ]
        },
    },
    Event {
        id: "big_move",
        title: "An offer from a stronger side",
        first: 0,
        sure: false,
        when: |k| matches!(k, "summer" | "end"),
        fits: |c, d| c.in_state() && c.age() >= 22 && c.stronger(d).is_some(),
        text: |c, d| {
            let to = c.stronger(d).unwrap_or_default();
            format!("{to} ask you to play for them. A better side, more people watching, and more men for your place.")
        },
        options: |c, d| {
            let to = c.stronger(d).unwrap_or_default();
            vec![
                opt(
                    format!("Join {to}"),
                    "Stronger cricket; you must win your place again",
                    vec![Move(to), Work(0.15), Money(5.0)],
                    "You leave as a known man and arrive as one of many.",
                ),
                opt(
                    format!("Stay with {}", c.state),
                    "Your captain is grateful",
                    vec![Trust(7.0)],
                    "They will remember it.",
                ),
            ]
        },
    },
    Event {
        id: "slump",
        title: "Nothing goes right",
        first: 0,
        sure: false,
        when: |k| before(k) || training(k),
        fits: |c, _| c.last_five().is_some_and(|x| x < -15.0),
        text: |_, _| "Five poor matches. Everybody has a cure for it.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Go back to basics",
                    "Defence and accuracy",
                    vec![Skill(&[("defence", 1.0), ("accuracy", 1.0)]), Form(0.0)],
                    "A week of nothing but the simple things.",
                ),
                opt(
                    "Take a week off",
                    "Clear your head",
                    vec![Form(5.0), Boost(0.97)],
                    "You do not touch a bat or a ball for a week. It helps.",
                ),
                luck(
                    "Hit your way out of it",
                    "It can go either way",
                    vec![
                        (0.5, vec![Form(10.0)], "It comes back in one mad hour in the nets."),
                        (0.5, vec![Form(-4.0), Trust(-2.0)], "It does not come back like that."),
                    ],
                ),
            ]
        },
    },
    Event {
        id: "hot",
        title: "Everything goes right",
        first: 0,
        sure: false,
        when: before,
        fits: |c, _| c.last_five().is_some_and(|x| x > 35.0),
        text: |_, _| "You are in the form of your life, and everybody wants an hour of you.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Say no to all of them",
                    "Keep it going",
                    vec![Form(5.0)],
                    "You keep the days simple.",
                ),
                opt(
                    "Give your time",
                    "Money and goodwill",
                    vec![Money(1.5), Trust(3.0), Form(-2.0)],
                    "Interviews, photographs, more interviews.",
                ),
            ]
        },
    },
    Event {
        id: "friend_up",
        title: "News of a friend",
        first: 0,
        sure: false,
        when: quiet,
        fits: |c, _| {
            let up = |f: &Person| c.world.players.contains_key(&f.id);
            c.friend_near() && c.life.friend.as_ref().is_some_and(up)
        },
        text: |c, _| {
            format!(
                "{} is in the {} squad now. The two of you used to share a kit bag.",
                c.friend_name(),
                c.friend_state()
            )
        },
        options: |_, _| {
            vec![
                opt(
                    "Train with him in the break",
                    "You push each other",
                    vec![Work(0.12), Risk(1.1)],
                    "Old bets are renewed. You both work harder than you meant to.",
                ),
                opt(
                    "Send him your congratulations",
                    "And rest",
                    vec![Risk(0.85), Form(1.5)],
                    "He answers at once.",
                ),
            ]
        },
    },
    Event {
        id: "weights",
        title: "Stronger",
        first: 0,
        sure: false,
        when: training,
        fits: |c, _| c.bats(),
        text: |_, _| "The trainer thinks another five kilos of muscle would send the ball ten metres further.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Lift",
                    "Power; stiffer, and more injuries",
                    vec![
                        Skill(&[("power", 1.8), ("bat_death", 0.6), ("rotation", -0.6)]),
                        Risk(1.2),
                    ],
                    "The ball goes further. So does your shirt size.",
                ),
                opt(
                    "Stay light",
                    "Quick feet",
                    vec![Skill(&[("rotation", 1.0)]), Risk(0.9)],
                    "You stay quick between the wickets.",
                ),
            ]
        },
    },
    Event {
        id: "pace",
        title: "Faster, or straighter",
        first: 0,
        sure: false,
        when: training,
        fits: |c, _| c.bowls(),
        text: |c, _| format!("{} asks what you want to be known for.", c.life.coach),
        options: |_, _| {
            vec![
                opt(
                    "Taking wickets",
                    "Threat; your body pays",
                    vec![Skill(&[("threat", 1.6), ("accuracy", -0.4)]), Risk(1.2)],
                    "The stumps in the nets have had a hard month.",
                ),
                opt(
                    "Giving nothing away",
                    "Accuracy",
                    vec![Skill(&[("accuracy", 1.5)])],
                    "A coin on a good length, and you hit it one ball in three.",
                ),
            ]
        },
    },
    Event {
        id: "travel",
        title: "A long way from home",
        first: 0,
        sure: false,
        when: |k| {
            matches!(
                k,
                "state" | "oneday" | "ranji" | "ipl" | "u19" | "u19wc" | "odis" | "tests" | "series"
            )
        },
        fits: always,
        text: |_, _| "Six weeks of hotels. Some of the others go out in the evenings, some stay in.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Join in",
                    "You get to know the side",
                    vec![Trust(4.0), Risk(1.12)],
                    "You know everybody's stories now.",
                ),
                opt(
                    "Stay in",
                    "Sleep",
                    vec![Risk(0.85), Trust(-1.0)],
                    "You read three books.",
                ),
            ]
        },
    },
    Event {
        id: "video",
        title: "The analyst",
        first: 0,
        sure: false,
        when: |k| before(k) && k != "district",
        fits: |c, _| c.in_state() || c.team().is_some() || c.abroad(),
        text: |_, _| "The analyst has found something the other sides have found too: a weakness.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Work on it now",
                    "Uncomfortable, but it helps",
                    vec![Skill(&[("bat_powerplay", 1.2), ("bowl_powerplay", 1.2)]), Form(-2.0)],
                    "Twenty clips of you getting it wrong. Then twenty of you getting it right.",
                ),
                opt(
                    "After the season",
                    "Do not think too much now",
                    vec![Form(3.0)],
                    "You will look at it later.",
                ),
            ]
        },
    },
    Event {
        id: "family",
        title: "At home",
        first: 0,
        sure: false,
        when: quiet,
        fits: always,
        text: |_, _| "It has been months since you were home for more than a night.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Go home for a week",
                    "Rest; the coach would rather you trained",
                    vec![Risk(0.75), Form(2.0), Trust(-1.0)],
                    "Home food, and nobody talks about cricket for almost a day.",
                ),
                opt(
                    "Stay and train",
                    "You learn",
                    vec![Work(0.12)],
                    "You ring them every evening.",
                ),
            ]
        },
    },
    Event {
        id: "big_ipl",
        title: "More eyes on you",
        first: 0,
        sure: false,
        when: |k| matches!(k, "spring" | "ipl"),
        fits: |c, _| c.team().is_some(),
        text: |c, _| {
            format!(
                "{} have a coach who only works on {}. He has time for one more man.",
                c.team().unwrap_or_default(),
                if c.bats() { "six-hitting" } else { "yorkers" }
            )
        },
        options: |c, _| {
            vec![
                opt(
                    "Ask for it",
                    "One skill up; long days",
                    vec![
                        Skill(if c.bats() {
                            &[("power", 1.5)]
                        } else {
                            &[("bowl_death", 1.8)]
                        }),
                        Risk(1.15),
                    ],
                    "Two hundred balls a day.",
                ),
                opt(
                    "Leave it to those who need it",
                    "The side likes it",
                    vec![Trust(4.0)],
                    "A youngster gets the time instead.",
                ),
            ]
        },
    },
    Event {
        id: "age_talk",
        title: "The body",
        first: 0,
        sure: false,
        when: |k| matches!(k, "summer" | "camp" | "end"),
        fits: |c, _| c.age() >= 31,
        text: |_, _| "It takes longer to get out of bed the day after a match than it did.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Train less, but better",
                    "Fewer injuries",
                    vec![Risk(0.6), Boost(0.95)],
                    "You choose your days.",
                ),
                opt(
                    "Train as you always did",
                    "You keep your edge",
                    vec![Skill(&[("fitness", 3.0)]), Risk(1.3)],
                    "You keep up with the twenty-year-olds, and feel it.",
                ),
            ]
        },
    },
    Event {
        id: "young_one",
        title: "A youngster",
        first: 0,
        sure: false,
        when: |k| quiet(k) || training(k),
        fits: |c, _| c.age() >= 27 && c.in_state(),
        text: |_, _| "A boy of seventeen in the nets reminds you of somebody. He asks you to look at his game.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Help him",
                    "The captain sees it",
                    vec![Trust(5.0), Boost(0.98)],
                    "He listens to every word. Were you like that?",
                ),
                opt(
                    "You have your own work",
                    "You need the time yourself",
                    vec![Work(0.08)],
                    "He nods, and goes back to his net.",
                ),
            ]
        },
    },
    Event {
        id: "tip",
        title: "A tip for a new ground",
        first: 0,
        sure: false,
        when: |k| matches!(k, "state" | "oneday" | "ranji" | "ipl" | "worldcup"),
        fits: always,
        text: |_, _| "The curator says the pitches will be slow this year.".into(),
        options: |_, _| {
            vec![
                opt(
                    "Prepare for slow pitches",
                    "Rotation and accuracy",
                    vec![Skill(&[("rotation", 1.1), ("accuracy", 1.1)]), Boost(0.98)],
                    "You practise on the oldest strip they have.",
                ),
                opt(
                    "Prepare as always",
                    "Your own game",
                    vec![Form(2.5)],
                    "A pitch is a pitch.",
                ),
            ]
        },
    },
    Event {
        id: "kit",
        title: "New shoes",
        first: 0,
        sure: false,
        when: training,
        fits: |c, _| c.life.money >= 0.5,
        text: |_, _| "Your shoes have had it. The good ones cost more than your first bat.".into(),
        options: |c, _| {
            vec![
                opt(
                    "Buy the good ones",
                    format!("{}; kinder to the feet", cash(0.2, &c.nation)),
                    vec![Money(-0.2), Risk(0.8)],
                    "Your ankles say thank you.",
                ),
                opt(
                    "Make them last",
                    "Save the money",
                    vec![Risk(1.15)],
                    "Tape does wonders.",
                ),
            ]
        },
    },
    Event {
        id: "second_string",
        title: "The other half of your game",
        first: 0,
        sure: false,
        when: training,
        fits: |c, _| c.me().kind.bowls != 0.0,
        text: |_, _| "In this format everybody wants men who do two things.".into(),
        options: |c, _| {
            vec![
                opt(
                    "Work on your second skill",
                    "More useful, a little less in the first",
                    vec![
                        Skill(if c.bowls() && !c.bats() {
                            &[("power", 1.6), ("bat_death", 1.4)]
                        } else {
                            &[("accuracy", 1.5), ("threat", 1.2)]
                        }),
                        Boost(0.96),
                    ],
                    "You are not embarrassed by it any more.",
                ),
                opt(
                    "Be very good at one thing",
                    "Your main skill",
                    vec![Work(0.12)],
                    "One thing, done well.",
                ),
            ]
        },
    },
    captaincy!("lead_state", "state", "selectors", "camp" | "summer"),
    captaincy!("lead_ipl", "ipl", "owners", "spring"),
    captaincy!(
        "lead_india",
        "india",
        "board",
        "auction" | "oneday" | "tour1" | "tour2" | "tour3" | "tour4"
    ),
];
