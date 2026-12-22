//! Port of engine/draft.py: a fantasy draft. Teams take turns picking squads from a period's players, computer teams by
//! a squad template plus "best available"; then they play a league.

use crate::captain::{batting_value, bowling_cost, sort_by_key_f};
use crate::data::{Data, Fmt, Mode, Player, Refs};
use crate::exact::{mean, pstdev};
use crate::history::{FULL_MEMBERS, IntlYears};
use crate::py;
use crate::pyrand::PyRandom;
use crate::selection::quota;
use crate::test_selection;
use indexmap::{IndexMap, IndexSet};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;

pub const SQUAD: usize = 15;
/// A player needs this many matches in the years to be in a pool.
pub const MIN_MATCHES: f64 = 10.0;
/// The places a squad needs filled, and the least and most of each a computer team wants.
const PLACES: [&str; 4] = ["keeper", "pace", "spin", "batter"];
const NEEDS: [i64; 4] = [1, 3, 2, 6];
const CAPS: [i64; 4] = [2, 6, 4, 9];
const SOURCES: [&str; 3] = ["full", "intl", "leagues"];

/// team -> matches
type Teams = IndexMap<String, f64>;

/// `max(d, key=d.get)`
fn most(t: &Teams) -> String {
    py::max_by_key(t.iter(), |x| *x.1).map_or(String::new(), |x| x.0.clone())
}

/// (player, (his matches in a period, the team shown for him))
pub type Appearances = (String, (f64, String));

/// `_appearances`: player -> (matches in the period that count for the pool, team shown: his nation, else his main
/// league team), by id.
pub fn appearances(data: &Data, fmt: Fmt, y1: i64, y2: i64, source: &str) -> Result<Vec<Appearances>, String> {
    #[derive(Deserialize)]
    struct Year {
        #[serde(default)]
        teams: Option<Teams>,
    }
    #[derive(Deserialize)]
    struct Rec {
        #[serde(default)]
        by_year: Option<IndexMap<String, Year>>,
    }
    let within = |y: i64| (y1..=y2).contains(&y);
    let count = |into: &mut IndexMap<String, Teams>, pid: &str, teams: &Teams| {
        let c = into.entry(pid.into()).or_default();
        for (t, n) in teams {
            *c.entry(t.clone()).or_insert(0.0) += n;
        }
    };
    let (mut intl, mut league) = (IndexMap::new(), IndexMap::new());
    let read = |file: &str, into: &mut IndexMap<String, Teams>| -> Result<(), String> {
        let path = format!("raw_stats/{file}");
        let all: Option<IndexMap<String, Rec>> = data.parse_optional(&path).map_err(|e| e.to_string())?;
        for (pid, r) in all.into_iter().flatten() {
            for (y, rec) in r.by_year.into_iter().flatten() {
                if within(y.parse().map_err(|_| format!("{path}: year {y:?}"))?) {
                    count(into, &pid, &rec.teams.unwrap_or_default());
                }
            }
        }
        Ok(())
    };
    match fmt {
        Fmt::T20 => {
            read("players_t20.json", &mut intl)?;
            if source == "leagues" {
                read("players_t20_league.json", &mut league)?;
            }
        }
        // ODIs before Cricsheet and all Tests since 1877: career totals spread over the years (history.rs)
        Fmt::Odi | Fmt::Test => {
            if fmt == Fmt::Odi {
                read("players_odi.json", &mut intl)?;
            }
            for (pid, y, teams) in data.intl(fmt).rows() {
                if within(y) && (fmt == Fmt::Test || y < 2002) {
                    count(&mut intl, pid, teams);
                }
            }
        }
    }
    let member = |t: &str| FULL_MEMBERS.contains(&t);
    let none = Teams::new();
    let mut out = Vec::new();
    for pid in intl.keys().chain(league.keys()).collect::<BTreeSet<_>>() {
        let (all, cl) = (intl.get(pid).unwrap_or(&none), league.get(pid).unwrap_or(&none));
        let ci = all.iter().filter(|(t, _)| source == "intl" || member(t)).map(|x| *x.1);
        let m = py::sum(ci) + py::sum(cl.values().copied());
        if m != 0.0 {
            let rated = data.ratings(fmt).players.get(pid).and_then(|r| r.team.clone());
            let nation = if !all.is_empty() {
                most(all)
            } else {
                rated.filter(|t| member(t)).unwrap_or_else(|| most(cl))
            };
            out.push((pid.clone(), (m, nation)));
        }
    }
    Ok(out)
}

/// A player of the pool (`PoolPlayer`).
#[derive(Clone, Debug)]
pub struct PoolPlayer {
    pub id: String,
    pub name: String,
    pub nation: String,
    matches: f64,
    /// WK / Batter / All-rounder / Pace / Spin
    pub role: &'static str,
    /// which of `PLACES` he fills
    fills: [bool; 4],
    z_bat: f64,
    z_bowl: f64,
    refs: Refs,
}

impl PoolPlayer {
    fn bowler(&self) -> bool {
        self.fills[1] || self.fills[2]
    }

    pub fn row(&self) -> Value {
        let get = |r: &Option<Value>, k: &str| r.as_ref().map_or(Value::Null, |r| r[k].clone());
        let (b, w) = (&self.refs.bat, if self.bowler() { &self.refs.bowl } else { &None });
        json!({"id": self.id, "name": self.name, "team": self.nation, "role": self.role, "m": self.matches,
               "bat_avg": get(b, "avg"), "bat_sr": get(b, "sr"), "econ": get(w, "econ"), "bowl_avg": get(w, "avg"),
               "value": py::round(self.value(), 2)})
    }

    /// Draft value: the better of the two skills, plus a share of the other for genuine all-rounders.
    fn value(&self) -> f64 {
        let (hi, lo) = (py::max2(self.z_bat, self.z_bowl), py::min2(self.z_bat, self.z_bowl));
        hi + 0.3 * py::max2(lo, 0.0)
    }
}

/// `x or 1.0`
fn or_one(x: f64) -> f64 {
    if x == 0.0 { 1.0 } else { x }
}

/// `build_pool`
pub fn build_pool(
    data: &Data,
    fmt: Fmt,
    y1: i64,
    y2: i64,
    source: &str,
    mode: Mode,
) -> Result<Vec<PoolPlayer>, String> {
    if !SOURCES.contains(&source) {
        return Err(format!("Unknown pool: {source}"));
    }
    let apps = appearances(data, fmt, y1, y2, source)?;
    let base = data.baseline(fmt, fmt.intl(), y2)?;
    let (mut pool, mut bats, mut bowls) = (Vec::new(), Vec::new(), Vec::new());
    for (pid, (m, team)) in apps {
        if m < MIN_MATCHES {
            continue;
        }
        let p: Player = data.player(fmt, &pid, None, None, Some((y1, y2)), mode);
        if !(p.rated_bat || p.rated_bowl) {
            continue;
        }
        let bowler = if fmt == Fmt::Test {
            test_selection::is_bowler(&p)
        } else {
            p.rated_bowl && p.bowl_overs_per_match >= quota(fmt) * 0.5
        };
        let spin = p.bowl_type.as_deref() == Some("spin");
        let (bat, bowl) = if fmt == Fmt::Test {
            test_selection::value(&p, &base[0], None)
        } else {
            let cost = fmt
                .phase_names()
                .iter()
                .zip(base.iter())
                .map(|(ph, b)| bowling_cost(&p, ph, b, fmt));
            (batting_value(&p), -py::sum(cost))
        };
        bats.push(bat);
        if bowler {
            bowls.push(bowl);
        }
        pool.push(PoolPlayer {
            id: pid,
            name: p.name,
            nation: team,
            matches: m,
            role: "",
            fills: [p.keeper, bowler && !spin, bowler && spin, false],
            z_bat: bat,
            z_bowl: bowl,
            refs: p.refs,
        });
    }
    if pool.is_empty() {
        return Err("mean requires at least one data point".into());
    }
    let (mb, sb) = (mean(&bats), or_one(pstdev(&bats)));
    let (mw, sw) = if bowls.is_empty() {
        (0.0, 1.0)
    } else {
        (mean(&bowls), or_one(pstdev(&bowls)))
    };
    for p in &mut pool {
        let bowler = p.bowler();
        p.z_bat = (p.z_bat - mb) / sb;
        p.z_bowl = if bowler { (p.z_bowl - mw) / sw } else { -3.0 };
        p.fills[3] = p.z_bat > 0.5 || !bowler;
        p.role = if p.fills[0] {
            "WK"
        } else if bowler && p.z_bat > 0.5 {
            "All-rounder"
        } else if bowler {
            if p.fills[2] { "Spin" } else { "Pace" }
        } else {
            "Batter"
        };
    }
    sort_by_key_f(&mut pool, |p| -p.value());
    Ok(pool)
}

/// What a draft is held with.
#[derive(Clone, Debug)]
pub struct Setup {
    pub fmt: Fmt,
    pub years: (i64, i64),
    pub teams: Vec<String>,
    /// the one team a person drafts for
    pub user: Option<String>,
    /// several people, each picking on their turn (empty: `user`)
    pub users: Vec<String>,
    pub source: String,
    pub seed: i64,
    pub squad: usize,
    pub mode: Mode,
}

pub struct Draft {
    pub fmt: Fmt,
    pub y1: i64,
    pub y2: i64,
    pub teams: Vec<String>,
    pub user: Option<String>,
    users: IndexSet<String>,
    squad: usize,
    mode: Mode,
    pub seed: i64,
    rng: PyRandom,
    pub pool: Vec<PoolPlayer>,
    /// id -> his place in the pool
    by_id: IndexMap<String, usize>,
    order: Vec<String>,
    pub picks: IndexMap<String, Vec<String>>,
    pub log: Vec<Value>,
    taken: BTreeSet<String>,
}

impl Draft {
    pub fn new(data: &Data, a: Setup) -> Result<Draft, String> {
        let teams = a.teams;
        if teams.len() < 2 {
            return Err("A draft needs at least 2 teams.".into());
        }
        if teams.iter().map(|t| t.to_lowercase()).collect::<BTreeSet<_>>().len() != teams.len() {
            return Err("Team names must be different.".into());
        }
        if a.user.as_ref().is_some_and(|u| !teams.contains(u)) {
            return Err("Your team must be one of the teams.".into());
        }
        if a.users.iter().any(|u| !teams.contains(u)) {
            return Err("Every player's team must be one of the teams.".into());
        }
        let (y1, y2) = a.years;
        let mut rng = PyRandom::from_int(a.seed);
        let pool = build_pool(data, a.fmt, y1, y2, &a.source, a.mode)?;
        if pool.len() < a.squad * teams.len() {
            return Err(format!(
                "Only {} players in the pool for {y1}-{y2}: not enough for {} squads of {}. Widen the years or use fewer teams.",
                pool.len(),
                teams.len(),
                a.squad
            ));
        }
        let mut first = teams.clone();
        rng.shuffle(&mut first);
        let mut order = Vec::new();
        for _ in 0..a.squad {
            order.extend(first.iter().cloned());
            first.reverse(); // snake
        }
        let users = if a.users.is_empty() {
            a.user.iter().cloned().collect()
        } else {
            a.users.into_iter().collect()
        };
        Ok(Draft {
            fmt: a.fmt,
            y1,
            y2,
            user: a.user,
            users,
            squad: a.squad,
            mode: a.mode,
            seed: a.seed,
            rng,
            by_id: pool.iter().enumerate().map(|(i, p)| (p.id.clone(), i)).collect(),
            pool,
            order,
            picks: teams.iter().map(|t| (t.clone(), Vec::new())).collect(),
            teams,
            log: Vec::new(),
            taken: BTreeSet::new(),
        })
    }

    // ---------------------------------------------------------------- state
    pub fn done(&self) -> bool {
        self.log.len() >= self.order.len()
    }

    pub fn current(&self) -> Option<&str> {
        self.order.get(self.log.len()).map(String::as_str)
    }

    pub fn player(&self, pid: &str) -> Option<&PoolPlayer> {
        self.by_id.get(pid).map(|i| &self.pool[*i])
    }

    fn counts(&self, team: &str) -> [i64; 4] {
        let mut c = [0; 4];
        for p in self.picks[team].iter().filter_map(|i| self.player(i)) {
            for (n, fills) in c.iter_mut().zip(p.fills) {
                *n += i64::from(fills);
            }
        }
        c
    }

    fn available(&self) -> impl Iterator<Item = &PoolPlayer> {
        self.pool.iter().filter(|p| !self.taken.contains(&p.id))
    }

    // ---------------------------------------------------------------- picking
    /// `pick`: a player for the team whose turn it is (team: checked, if given).
    pub fn pick(&mut self, pid: &str, team: Option<&str>) -> Result<(), String> {
        let cur = self.current().ok_or("The draft is over.")?.to_string();
        if team.is_some_and(|t| t != cur) {
            return Err(format!("It is {cur}'s pick."));
        }
        let name = self.player(pid).ok_or("That player is not in the pool.")?.name.clone();
        if !self.taken.insert(pid.into()) {
            return Err(format!("{name} has already been picked."));
        }
        self.picks[&cur].push(pid.into());
        self.log.push(
            json!({"n": self.log.len() + 1, "round": self.picks[&cur].len(), "team": cur, "id": pid,
                             "name": name}),
        );
        Ok(())
    }

    /// `score` without the noise, for a team with these counts and picks left.
    fn score(p: &PoolPlayer, c: &[i64; 4], left: i64) -> f64 {
        let short: [i64; 4] = std::array::from_fn(|r| (NEEDS[r] - c[r]).max(0));
        let lacking: i64 = short.iter().sum();
        let mut s = p.value();
        let fills = || (0..4).filter(|r| p.fills[*r]);
        let needed = fills().any(|r| short[r] > 0);
        if needed {
            s += 0.6 + 1.5 * lacking as f64 / left.max(1) as f64;
        }
        if fills().next().is_some() && fills().all(|r| c[r] >= CAPS[r]) {
            s -= 2.0;
        }
        // don't leave a need unfilled: once remaining picks equal the shortfall, only needed roles count
        if lacking >= left && !needed {
            s -= 10.0;
        }
        s
    }

    fn left(&self, team: &str) -> i64 {
        self.squad as i64 - self.picks[team].len() as i64
    }

    /// `suggestions`: the best picks for the team's needs, at most 2 of each role so the list shows the options.
    fn suggestions(&self, team: &str) -> Vec<&PoolPlayer> {
        let (c, left) = (self.counts(team), self.left(team));
        let mut all: Vec<&PoolPlayer> = self.available().collect();
        sort_by_key_f(&mut all, |p| -Draft::score(p, &c, left));
        let mut out: Vec<&PoolPlayer> = Vec::new();
        for p in all {
            if out.iter().filter(|q| q.role == p.role).count() < 2 {
                out.push(p);
            }
            if out.len() >= 8 {
                break;
            }
        }
        out
    }

    fn cpu_pick(&mut self, team: &str) {
        let (c, left) = (self.counts(team), self.left(team));
        let mut rng = self.rng.clone();
        let best = py::max_by_key(self.available().take(400), |p| {
            Draft::score(p, &c, left) + rng.gauss(0.0, 0.25)
        });
        let best = best.expect("enough players for every squad").id.clone();
        self.rng = rng;
        self.pick(&best, None).expect("a player still there");
    }

    /// The computer picks for the team whose turn it is.
    pub fn auto_pick(&mut self) {
        if let Some(t) = self.current().map(String::from) {
            self.cpu_pick(&t);
        }
    }

    /// `run_cpu`: computer teams pick until it is a person's turn or the draft is over.
    pub fn run_cpu(&mut self) {
        while let Some(t) = self.current().filter(|t| !self.users.contains(*t)).map(String::from) {
            self.cpu_pick(&t);
        }
    }

    // ---------------------------------------------------------------- output
    pub fn team_specs(&self) -> Vec<Value> {
        let spec = |t: &String| json!({"name": t, "squad": self.picks[t], "years": [self.y1, self.y2], "years_mode": self.mode.name()});
        self.teams.iter().map(spec).collect()
    }

    pub fn state(&self) -> Value {
        let places =
            |c: [i64; 4]| Value::Object(PLACES.iter().zip(c).map(|(k, n)| (k.to_string(), n.into())).collect());
        let each = |f: &dyn Fn(&String) -> Value| self.teams.iter().map(|t| (t.clone(), f(t))).collect::<Map<_, _>>();
        let squad = |t: &String| {
            let of = |p: &PoolPlayer| json!({"id": p.id, "name": p.name, "role": p.role});
            self.picks[t]
                .iter()
                .filter_map(|i| self.player(i))
                .map(of)
                .collect::<Vec<_>>()
                .into()
        };
        let cur = self.current();
        let mine = cur.filter(|c| self.user.as_deref() == Some(*c));
        let ideas: Vec<&str> = mine.map_or(Vec::new(), |t| {
            self.suggestions(t).iter().map(|p| p.id.as_str()).collect()
        });
        json!({"fmt": self.fmt.name(), "y1": self.y1, "y2": self.y2, "teams": self.teams, "user": self.user,
               "squad": self.squad, "order": self.order[..self.teams.len().min(self.order.len())], "current": cur,
               "done": self.done(), "pick_no": self.log.len() + usize::from(!self.done()), "total": self.order.len(),
               "board": each(&squad), "needs": each(&|t| places(self.counts(t))), "targets": places(NEEDS),
               "taken": self.taken, "suggestions": ideas})
    }
}

/// Everything about a period's matches by team, for the pools above.
impl IntlYears {
    fn rows(&self) -> impl Iterator<Item = (&str, i64, &Teams)> {
        self.by
            .iter()
            .flat_map(|(pid, b)| b.iter().map(move |(y, t)| (pid.as_str(), *y, t)))
    }
}
