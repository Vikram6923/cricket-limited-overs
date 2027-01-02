//! Port of engine/career.py: a franchise career, one league season after season from a real season onward. Players age
//! and retire, real debutants and then made-up ones arrive, an auction before every later season.
//!
//! A career holds its `Club` (Python's attributes but for the players) and the players: the IPL alongside a state
//! career (ipl_link.rs) is a `Club` that shares the state career's players.

use crate::aging::{self, Ref, RefOut, SIDES, log_f, profile, ref_of, seasons};
use crate::auction::{Auction, Lot, MIN_PRICE, PURSE, Pool};
use crate::belief::{self, Obs, View};
use crate::captain::sort_by_key_f;
use crate::data::{BaselineRates, Data, Fmt, Player};
use crate::growth::{self, Man};
use crate::made::{Made, Shown};
use crate::py;
use crate::pymath::exp;
use crate::pyrand::PyRandom;
use crate::tournament::{int, list, match_count, s, strings, truthy};
use indexmap::{IndexMap, IndexSet};
use serde::ser::SerializeMap;
use serde::{Deserialize, Serialize, Serializer};
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use std::sync::Arc;

pub const FMT: Fmt = Fmt::T20;
/// opening squads cost at most this share of the purse
const OPENING: f64 = 0.95;
/// everyone retires at this age
pub const OLDEST: i64 = 44;
/// unsold in this many auctions in a row: leaves the league
pub const UNSOLD_LEAVE: i64 = 2;
/// made-up newcomers per season = average real debutants over the last 5 seasons
const NEWCOMER_SEASONS: usize = 5;

/// Season form: runs and wickets, batting and bowling.
pub type Form = [[f64; 2]; 2];

/// A player's record in a career. `rest`: keys this code does not know, kept as they are.
#[derive(Clone, Debug)]
pub struct Rec {
    pub id: String,
    /// the real player whose ratings he has
    pub src: String,
    pub name: String,
    pub nation: String,
    pub born: i64,
    pub refs: Ref,
    pub overseas: bool,
    /// (0: capped, the year unknown: Afghanistan)
    pub cap_year: Option<i64>,
    pub joined: i64,
    pub made_up: bool,
    pub form: Option<Form>,
    pub retired: Option<i64>,
    /// season -> team played for
    pub teams: IndexMap<String, String>,
    /// what the teams have seen of him (None: a career saved before players were observed)
    pub obs: Option<Obs>,
    pub obs_from: Option<i64>,
    pub left: Option<String>,
    /// season -> IPL team (a state career's)
    pub ipl: Option<IndexMap<String, String>>,
    /// a created player: his skills, not a copied profile
    pub made: Option<Box<Man>>,
    /// a created player's look, if one was drawn for him (null: his made one)
    pub look: Option<Value>,
    /// an international of a career begun in a year that is over: no squad drops him
    pub keep: bool,
}

pub type Players = IndexMap<String, Rec>;

pub(crate) fn form_of(v: &Value) -> Option<Form> {
    truthy(Some(v)).then(|| SIDES.map(|side| ["runs", "wkt"].map(|m| v[side][m].as_f64().unwrap_or(0.0))))
}

fn texts(v: &Value) -> IndexMap<String, String> {
    v.as_object()
        .into_iter()
        .flatten()
        .map(|(k, x)| (k.clone(), s(x)))
        .collect()
}

impl Rec {
    /// A new player, joining in `year`.
    pub fn new(data: &Data, id: &str, src: &str, year: i64, overseas: bool) -> Rec {
        let (born, refs) = profile(data, src, year);
        let rec = data.ratings(FMT).players.get(src);
        let cap = data.first_cap(src);
        Rec {
            id: id.into(),
            src: src.into(),
            name: rec
                .map(|r| r.name.clone())
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| src.into()),
            nation: rec.and_then(|r| r.team.clone()).unwrap_or_default(),
            born,
            refs,
            overseas,
            cap_year: cap,
            joined: year,
            made_up: false,
            form: None,
            retired: None,
            teams: IndexMap::new(),
            obs: Some(Obs::default()),
            obs_from: None,
            left: None,
            ipl: None,
            made: None,
            look: None,
            keep: false,
        }
    }

    /// The look drawn for him.
    fn own_look(&self) -> Option<&Value> {
        self.look.as_ref().filter(|l| !l.is_null())
    }

    fn from_json(v: &Value) -> Rec {
        Rec {
            id: s(&v["id"]),
            src: s(&v["src"]),
            name: s(&v["name"]),
            nation: s(&v["nation"]),
            born: int(&v["born"]),
            refs: ref_of(&v["ref"]),
            overseas: v["overseas"] == true,
            cap_year: v["cap_year"].as_i64(),
            joined: int(&v["joined"]),
            made_up: v["made_up"] == true,
            form: form_of(&v["form"]),
            retired: v["retired"].as_i64(),
            teams: texts(&v["teams"]),
            obs: v.get("obs").map(belief::obs_of),
            obs_from: v["obs_from"].as_i64(),
            left: v["left"].as_str().map(String::from),
            ipl: v.get("ipl").map(texts),
            made: v
                .get("made")
                .filter(|m| truthy(Some(m)))
                .and_then(|m| Man::from_value(m).ok())
                .map(Box::new),
            look: v.get("look").cloned(),
            keep: v["keep"] == true,
        }
    }
}

/// As he is kept in a saved career. A career is saved after every match and holds thousands of players, so it is written
/// from what it is, with no `Value` in between.
impl Serialize for Rec {
    fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        let mut m = to.serialize_map(None)?;
        entries!(m, "id": self.id, "src": self.src, "name": self.name, "nation": self.nation, "born": self.born,
            "ref": RefOut(&self.refs), "overseas": self.overseas, "cap_year": self.cap_year, "joined": self.joined,
            "made_up": self.made_up, "form": FormOut(self.form), "retired": self.retired, "teams": self.teams);
        if let Some(o) = &self.obs {
            entries!(m, "obs": belief::ObsOut(o));
        }
        if let Some(y) = self.obs_from {
            entries!(m, "obs_from": y);
        }
        if let Some(l) = &self.left {
            entries!(m, "left": l);
        }
        if let Some(t) = &self.ipl {
            entries!(m, "ipl": t);
        }
        if let Some(x) = &self.made {
            entries!(m, "made": x.to_value());
        }
        if let Some(l) = &self.look {
            entries!(m, "look": l);
        }
        if self.keep {
            entries!(m, "keep": true);
        }
        m.end()
    }
}

/// `form_value`, as it is written in a saved career.
pub(crate) struct FormOut(pub Option<Form>);

impl Serialize for FormOut {
    fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        struct Side<'a>(&'a [f64; 2]);
        impl Serialize for Side<'_> {
            fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
                to.collect_map(["runs", "wkt"].iter().zip(self.0))
            }
        }
        to.collect_map(SIDES.iter().zip(self.0.iter().flatten().map(Side)))
    }
}

pub(crate) fn players_of(v: &Value) -> Players {
    v.as_object()
        .into_iter()
        .flatten()
        .map(|(k, r)| (k.clone(), Rec::from_json(r)))
        .collect()
}

/// A player's career statistics (`_stat`).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Stat {
    pub name: String,
    pub seasons: i64,
    pub titles: i64,
    pub matches: i64,
    pub inns: i64,
    pub not_outs: i64,
    pub runs: i64,
    pub balls: i64,
    pub fifties: i64,
    pub hundreds: i64,
    pub fours: i64,
    pub sixes: i64,
    pub hs: i64,
    pub hs_no: bool,
    pub wkts: i64,
    pub bowl_balls: i64,
    pub bowl_runs: i64,
    pub five_w: i64,
    pub best: (i64, i64),
}

pub type Stats = IndexMap<String, Stat>;

/// A played season's batting and bowling into the statistics (`_add_stats`, but for seasons and titles).
pub(crate) fn add_stats(stats: &mut Stats, res: &Value) {
    let batted: HashSet<&Value> = list(&res["batting"]).iter().map(|b| &b["id"]).collect();
    let stat = |stats: &mut Stats, r: &Value| -> usize {
        let fresh = || Stat {
            name: s(&r["name"]),
            ..Stat::default()
        };
        let e = stats.entry(s(&r["id"]));
        let i = e.index();
        e.or_insert_with(fresh);
        i
    };
    for b in list(&res["batting"]) {
        let i = stat(stats, b);
        let x = &mut stats[i];
        x.matches += int(&b["matches"]);
        x.inns += int(&b["inns"]);
        x.not_outs += int(&b["not_outs"]);
        x.runs += int(&b["runs"]);
        x.balls += int(&b["balls"]);
        x.fifties += int(&b["fifties"]);
        x.hundreds += int(&b["hundreds"]);
        x.fours += int(&b["fours"]);
        x.sixes += int(&b["sixes"]);
        let text = s(&b["hs"]);
        let (hs, no) = (text.trim_end_matches('*').parse().unwrap_or(0), text.ends_with('*'));
        if hs > x.hs || (hs == x.hs && no) {
            (x.hs, x.hs_no) = (hs, no);
        }
    }
    for w in list(&res["bowling"]) {
        let i = stat(stats, w);
        let x = &mut stats[i];
        if !batted.contains(&w["id"]) {
            x.matches += int(&w["matches"]);
        }
        x.wkts += int(&w["wickets"]);
        x.bowl_balls += int(&w["balls"]);
        x.bowl_runs += int(&w["runs"]);
        x.five_w += int(&w["five_w"]);
        if let Some((bw, br)) = w["best"].as_str().and_then(|b| b.split_once('/')) {
            let (bw, br) = (bw.parse().unwrap_or(0), br.parse().unwrap_or(0));
            if (bw, -br) > (x.best.0, -x.best.1) {
                x.best = (bw, br);
            }
        }
    }
}

/// `leaders`: most runs and most wickets.
pub(crate) fn leaders(stats: &Stats, active: impl Fn(&str) -> bool, n: usize) -> Value {
    let per = |a: f64, b: i64, digits: u32| (b != 0).then(|| py::round(a / b as f64, digits));
    let row = |(pid, x): (&String, &Stat)| {
        let mut r = json!(x);
        r["id"] = pid.as_str().into();
        r["active"] = active(pid).into();
        r["avg"] = json!(per(x.runs as f64, x.inns - x.not_outs, 1));
        r["sr"] = json!(per((100 * x.runs) as f64, x.balls, 1));
        r["econ"] = json!(per((6 * x.bowl_runs) as f64, x.bowl_balls, 2));
        r["bowl_avg"] = json!(per(x.bowl_runs as f64, x.wkts, 1));
        r
    };
    let top = |key: fn(&Stat) -> i64| {
        let mut all: Vec<(&String, &Stat)> = stats.iter().collect();
        all.sort_by_key(|x| -key(x.1));
        all.into_iter().take(n).map(row).collect::<Vec<_>>()
    };
    json!({"runs": top(|x| x.runs), "wkts": top(|x| x.wkts)})
}

/// How often each side won.
pub(crate) fn titles(history: &[Value]) -> Value {
    let mut out: IndexMap<String, i64> = IndexMap::new();
    for h in history {
        *out.entry(s(&h["champion"])).or_insert(0) += 1;
    }
    json!(out)
}

/// `check_knowledge`: whether the person sees what the teams know ("realistic"), or how good players are.
pub fn check_knowledge(k: Option<&str>) -> Result<bool, String> {
    match k.filter(|k| !k.is_empty()).unwrap_or("realistic") {
        "realistic" => Ok(true),
        "hindsight" => Ok(false),
        _ => Err("knowledge must be one of ('realistic', 'hindsight')".into()),
    }
}

pub(crate) fn knowledge_name(realistic: bool) -> &'static str {
    if realistic { "realistic" } else { "hindsight" }
}

/// `max(rows, key=...)`: the row with the most of k.
pub(crate) fn most<'v>(rows: &'v Value, k: &str) -> Option<&'v Value> {
    py::max_by_key(list(rows).iter(), |r| int(&r[k]))
}

/// `season_leaders`: a season's most runs, most wickets, MVP and the person's captaincy score, added to its history.
pub(crate) fn season_leaders(h: &mut Map<String, Value>, res: &Value) {
    let (orange, purple) = (most(&res["batting"], "runs"), most(&res["bowling"], "wickets"));
    let orange = orange.map(|r| json!({"name": r["name"], "team": r["team"], "runs": r["runs"]}));
    let purple = purple.map(|r| json!({"name": r["name"], "team": r["team"], "wkts": r["wickets"]}));
    let mvp = match list(&res["mvp"]["balanced"]).first() {
        Some(m) => json!({"name": m["name"], "team": m["team"], "pts": m["balanced"]}),
        None => json!([]),
    };
    h.insert("orange".into(), json!(orange));
    h.insert("purple".into(), json!(purple));
    h.insert("mvp".into(), mvp);
    h.insert("captaincy".into(), res["captaincy"]["runs"].clone());
}

/// Python's `f"{n}{'st' if n == 1 ...}"`.
pub(crate) fn ordinal(n: usize) -> String {
    let end = match n {
        1 => "st",
        2 => "nd",
        3 => "rd",
        _ => "th",
    };
    format!("{n}{end}")
}

/// A made-up name from two players' of `pool`, not in `taken` if 50 tries find one.
pub(crate) fn new_name(rng: &mut PyRandom, pool: &[&str], taken: &HashSet<String>) -> String {
    let mut name = String::new();
    for _ in 0..50 {
        let first = rng
            .choice(pool)
            .expect("a name to copy")
            .split(' ')
            .next()
            .unwrap_or("");
        let last = rng
            .choice(pool)
            .expect("a name to copy")
            .rsplit(' ')
            .next()
            .unwrap_or("");
        name = format!("{first} {last}");
        if !taken.contains(&name) {
            break;
        }
    }
    name
}

/// Every name in use: the career's players' and every rated player's.
pub(crate) fn taken_names<'a>(data: &Data, fmt: Fmt, names: impl Iterator<Item = &'a String>) -> HashSet<String> {
    let rated = data.ratings(fmt).players.values().map(|r| r.name.clone());
    names.cloned().chain(rated).collect()
}

/// Everything about a career but its players.
#[derive(Clone, Debug, Default)]
pub struct Club {
    pub league: String,
    pub league_label: String,
    pub franchises: Vec<String>,
    pub user: Option<String>,
    pub homes: IndexMap<String, Option<String>>,
    pub max_overseas: Option<i64>,
    pub mega_every: i64,
    pub seed: i64,
    pub start_season: String,
    pub year: i64,
    pub real_i: usize,
    pub season_no: i64,
    pub season_label: String,
    pub name: String,
    /// team -> player -> contract (lakh)
    pub squads: IndexMap<String, IndexMap<String, i64>>,
    /// player -> auctions in a row unsold
    pub free: IndexMap<String, i64>,
    pub history: Vec<Value>,
    pub stats: Stats,
    pub news: Vec<String>,
    pub phase: String,
    pub auction_kind: Option<String>,
    /// the person sees what the teams know
    pub realistic: bool,
    /// the IPL alongside a state career: teams played for go under "ipl"
    pub linked: bool,
    /// players whose cricket outside this league the same career observes
    pub local: HashSet<String>,
    /// the IPL alongside another country's league: no Trophy to find Indians in, so they are made up too
    pub all_made_up: bool,
    /// how the bidding went for the player `auto_auction` watched
    pub watched: Option<Value>,
}

impl Club {
    // ---------------------------------------------------------------- players
    pub(crate) fn rng(&self, key: &str) -> PyRandom {
        PyRandom::from_int(i64::from(py::crc32(&format!("{}|{key}", self.seed))))
    }

    pub fn age(&self, r: &Rec) -> i64 {
        self.year - r.born
    }

    pub(crate) fn add_real(&self, data: &Data, players: &mut Players, pid: &str, overseas: bool) {
        if !players.contains_key(pid) {
            players.insert(pid.into(), Rec::new(data, pid, pid, self.year, overseas));
        }
    }

    pub(crate) fn draw_form(&self, data: &Data, players: &mut Players) {
        let drift = &data.age_tables().drift;
        for (pid, r) in players.iter_mut().filter(|(_, r)| r.retired.is_none()) {
            let mut rng = self.rng(&format!("form|{}|{pid}", self.year));
            r.form =
                Some(SIDES.map(|side| ["runs", "wkt"].map(|m| py::round(rng.gauss(0.0, drift[side][m].sigma), 4))));
        }
    }

    /// `_player`: the player this season: age, and form if asked.
    fn made(&self, data: &Data, r: &Rec, form: bool) -> Made {
        let a = self.age(r);
        let in_form = |side: usize, m: usize| match r.form {
            Some(f) if form => 1.0 + f[side].get(m).copied().unwrap_or(0.0),
            _ => 1.0,
        };
        let factor = |side: usize, m: usize| exp(log_f(data, side, m, a) - r.refs[side][m]) * in_form(side, m);
        Made {
            id: r.id.clone(),
            src: r.src.clone(),
            name: r.name.clone(),
            team: None,
            caps: None,
            overseas: r.overseas,
            factors: std::array::from_fn(|side| std::array::from_fn(|m| factor(side, m))),
            seen: None,
        }
    }

    /// `engine_player`: as good as he is this season.
    pub fn engine_player(&self, data: &Data, r: &Rec) -> Player {
        self.player(data, r, true)
    }

    /// `_player`
    fn player(&self, data: &Data, r: &Rec, form: bool) -> Player {
        let Some(m) = &r.made else {
            return self.made(data, r, form).player(data, FMT);
        };
        let form = r.form.as_ref().filter(|_| form);
        let mut p = growth::engine_player(data, m, FMT, Some(self.age(r)), form, &r.id, r.own_look());
        p.overseas = r.overseas;
        p
    }

    /// His ratings in one-day matches or Tests this season, as good as he is (`PlayerCareer.in_format`).
    pub(crate) fn in_format(&self, data: &Data, r: &Rec, fmt: Fmt) -> Player {
        match &r.made {
            Some(m) => growth::engine_player(data, m, fmt, Some(self.age(r)), r.form.as_ref(), &r.id, r.own_look()),
            None => self.made(data, r, true).player(data, fmt),
        }
    }

    /// `match_player`: as good as he is; what a captain is shown of him is what the teams believe.
    pub(crate) fn match_man(&self, data: &Data, r: &Rec) -> Player {
        let mut p = self.engine_player(data, r);
        if self.realistic {
            belief::show(&mut p, &self.seen_player(data, r));
        }
        p
    }

    /// `seen_player`: as the teams believe him to be before this season.
    pub fn seen_player(&self, data: &Data, r: &Rec) -> Player {
        let real = self.player(data, r, false);
        if let Some(m) = &r.made {
            return growth::seen(data, m, self.age(r), r.obs.as_ref(), &real);
        }
        let shift = if r.made_up {
            r.born - profile(data, &r.src, r.joined).0
        } else {
            0
        };
        let real_until = if r.obs.is_some() {
            r.obs_from.unwrap_or(r.joined)
        } else {
            self.year
        };
        let view = View {
            cutoff: self.year,
            born: r.born,
            refs: &r.refs,
            league: &self.league,
            shift,
            real_until: Some(real_until),
            obs: r.obs.as_ref(),
        };
        belief::apply(real, &belief::ratios(data, &r.src, &view))
    }

    pub fn capped(&self, r: &Rec) -> bool {
        r.cap_year.is_some_and(|c| c <= self.year)
    }

    pub fn active(&self) -> Vec<String> {
        let squads = self
            .franchises
            .iter()
            .filter_map(|t| self.squads.get(t))
            .flat_map(|q| q.keys());
        squads.chain(self.free.keys()).cloned().collect()
    }

    // ---------------------------------------------------------------- seasons
    /// `cond_year`: the real season whose scoring level is used.
    pub(crate) fn cond_year(&self, data: &Data) -> i64 {
        let ss = seasons(data, &self.league);
        int(&ss[self.real_i.min(ss.len() - 1)]["year"])
    }

    pub(crate) fn base(&self, data: &Data, year: i64) -> Arc<Vec<BaselineRates>> {
        data.baseline(FMT, &self.league, year).unwrap_or_else(|e| panic!("{e}"))
    }

    /// `match_player`, as part of a team's JSON.
    pub(crate) fn match_player(&self, data: &Data, r: &Rec) -> Value {
        let mut m = self.made(data, r, true);
        if self.realistic {
            let mut p = m.player(data, FMT);
            belief::show(&mut p, &self.seen_player(data, r));
            m.seen = Some(Shown::of(&p));
        }
        json!(m)
    }

    pub fn specs(&self, data: &Data, players: &Players) -> Vec<Value> {
        self.specs_of(players, &mut |r| self.match_player(data, r))
    }

    /// `specs`, each man of a squad as `one` puts him.
    fn specs_of(&self, players: &Players, one: &mut dyn FnMut(&Rec) -> Value) -> Vec<Value> {
        let spec = |t: &String| {
            let rs: Vec<&Rec> = self.squads[t].keys().map(|i| &players[i]).collect();
            let squad: Vec<Value> = rs.iter().map(|r| one(r)).collect();
            let overseas: Vec<&String> = rs.iter().filter(|r| r.overseas).map(|r| &r.id).collect();
            json!({"name": t, "squad": squad, "overseas": overseas, "max_overseas": self.max_overseas})
        };
        self.franchises.iter().map(spec).collect()
    }

    /// The arguments of the season's `play_tournament`, its teams included.
    pub fn play_args(&self, data: &Data, players: &Players) -> Value {
        self.play_args_of(data, players, &mut |r| self.match_player(data, r))
    }

    /// `play_args`, each man of a squad as `one` puts him.
    pub(crate) fn play_args_of(&self, data: &Data, players: &Players, one: &mut dyn FnMut(&Rec) -> Value) -> Value {
        let homes: IndexMap<&String, &String> = self
            .homes
            .iter()
            .filter_map(|(t, h)| Some((t, h.as_ref().filter(|h| !h.is_empty())?)))
            .collect();
        json!({"teams": self.specs_of(players, one), "fmt": FMT.name(), "comp": self.league, "year": self.cond_year(data),
               "rounds": 2, "knockout": "ipl", "home_venues": homes, "seed": self.season_seed()})
    }

    pub(crate) fn season_seed(&self) -> u32 {
        py::crc32(&format!("{}|season|{}", self.seed, self.year))
    }

    pub fn match_total(&self) -> i64 {
        match_count(self.franchises.len(), 2, None, "ipl", None, None).unwrap_or(0)
    }

    /// `record`: a played season into the history and the statistics.
    pub fn record(&mut self, data: &Data, players: &mut Players, res: &Value, run: Option<&str>) -> Value {
        let table: Vec<String> = list(&res["tables"]["League"]).iter().map(|r| s(&r["team"])).collect();
        let pos = self.user.as_ref().map(|me| {
            let nth = ordinal(table.iter().position(|t| t == me).map_or(0, |i| i + 1));
            let lost = |k: &&Value| strings(k.get("teams")).contains(me) && k["winner"] != me.as_str();
            let out = list(&res["knockouts"]).iter().rfind(lost);
            if res["winner"] == me.as_str() {
                "Champions".into()
            } else if res["runner_up"] == me.as_str() {
                "Runners-up".into()
            } else if let Some(k) = out {
                format!("Out in the {} ({nth} in the league)", s(&k["stage"]))
            } else {
                format!("{nth} in the league")
            }
        });
        let mut h = match json!({"season": self.season_label, "year": self.year, "champion": res["winner"],
                                 "runner_up": res["runner_up"], "table": table, "user_pos": pos, "run": run})
        {
            Value::Object(h) => h,
            _ => Map::new(),
        };
        season_leaders(&mut h, res);
        let h = Value::Object(h);
        self.history.push(h.clone());
        self.add_season(players, res);
        self.observe(data, players, res, self.cond_year(data));
        self.phase = "advance".into();
        h
    }

    /// `_observe`: what the teams saw of every active player this season.
    pub(crate) fn observe(&self, data: &Data, players: &mut Players, res: &Value, cond_year: i64) {
        let active: IndexSet<String> = self.active().into_iter().collect();
        let truth: IndexMap<String, Player> = active
            .into_iter()
            .map(|i| (i.clone(), self.engine_player(data, &players[&i])))
            .collect();
        let base = self.base(data, cond_year);
        let league = belief::league_obs(list(&res["matches"]), &truth, &base);
        for (pid, p) in &truth {
            let r = &mut players[pid];
            if r.obs.is_none() {
                (r.obs, r.obs_from) = (Some(Obs::default()), Some(self.year));
            }
            let mut rows = if self.local.contains(pid) {
                Obs::default()
            } else {
                let balls = belief::outside_balls(data, &r.src, &self.league);
                belief::outside_obs(p, balls, &base, &mut self.rng(&format!("outside|{}|{pid}", self.year)))
            };
            let a = self.age(r);
            for side in 0..2 {
                if let Some(row) = league.get(pid).and_then(|o| o[side].as_ref()) {
                    rows[side] = Some(belief::add(rows[side].take(), row));
                }
                if let Some(row) = &rows[side] {
                    if r.made.is_some() {
                        // he changes as he grows: nothing to bring to one age
                        let obs = r.obs.as_mut().expect("set above");
                        obs[side] = Some(belief::add(obs[side].take(), row));
                        continue;
                    }
                    let k = std::array::from_fn(|m| exp(r.refs[side][m] - log_f(data, side, m, a)));
                    let obs = r.obs.as_mut().expect("set above");
                    obs[side] = Some(belief::accumulate(obs[side].take(), row, &k));
                }
            }
        }
    }

    /// `_add_stats`
    pub(crate) fn add_season(&mut self, players: &mut Players, res: &Value) {
        add_stats(&mut self.stats, res);
        let mut seen = HashSet::new();
        for t in &self.franchises {
            for pid in self.squads[t].keys() {
                let r = &mut players[pid];
                let teams = if self.linked {
                    r.ipl.get_or_insert_default()
                } else {
                    &mut r.teams
                };
                teams.insert(self.season_label.clone(), t.clone());
                if let Some(x) = self.stats.get_mut(pid).filter(|_| seen.insert(pid)) {
                    x.seasons += 1;
                    x.titles += i64::from(res["winner"] == t.as_str());
                }
            }
        }
    }

    // ---------------------------------------------------------------- between seasons
    pub(crate) fn retires(&self, data: &Data, r: &Rec) -> bool {
        let a = self.age(r);
        a >= OLDEST
            || self.rng(&format!("retire|{}|{}", self.year, r.id)).random()
                < data.age_tables().retire.get(&a.to_string()).copied().unwrap_or(0.0)
    }

    /// `advance`: a year passes; then an auction is due.
    pub fn advance(&mut self, data: &Data, players: &mut Players) {
        self.year += 1;
        self.season_no += 1;
        let mut news = Vec::new();
        for pid in self.active() {
            let r = &players[&pid];
            if self.retires(data, r) {
                let team = self.team_of(&pid).map_or(String::new(), |t| format!(" ({t})"));
                news.push(format!("{} retires at {}{team}.", r.name, self.age(r)));
                self.leave(players, &pid, "retired");
            }
        }
        for (pid, n) in self.free.clone() {
            if n >= UNSOLD_LEAVE {
                self.leave(players, &pid, "unsold");
            }
        }
        let ss = seasons(data, &self.league);
        if self.real_i + 1 < ss.len() {
            self.real_i += 1;
            let x = ss[self.real_i];
            self.season_label = s(&x["season"]);
            let before = aging::everyone(&ss[..self.real_i]);
            let mut made = 0;
            for t in list(&x["teams"]) {
                for pid in list(&t["players"]) {
                    let id = s(pid);
                    if !before.contains(&id) && !players.contains_key(&id) {
                        self.add_real(data, players, &id, list(&t["overseas"]).contains(pid));
                        self.free.insert(id, 0);
                        made += 1;
                    }
                }
            }
            let label = &self.season_label;
            news.push(format!(
                "{made} players from the real {label} season make their debut in the auction pool."
            ));
        } else {
            let last = s(&ss[ss.len() - 1]["season"]);
            self.season_label = if last.contains('-') {
                format!("{}-{:02}", self.year, (self.year + 1) % 100)
            } else {
                self.year.to_string()
            };
            let made = self.make_up(data, players, None);
            news.push(format!("{made} new young players enter the auction pool."));
        }
        for r in players.values_mut() {
            r.form = None; // drawn after the auction, so no team bids on it
        }
        self.auction_kind = Some(
            if self.season_no % self.mega_every == 0 {
                "mega"
            } else {
                "mini"
            }
            .into(),
        );
        self.news = news;
        self.phase = "auction".into();
    }

    pub(crate) fn team_of(&self, pid: &str) -> Option<&String> {
        self.franchises.iter().find(|t| self.squads[*t].contains_key(pid))
    }

    pub(crate) fn leave(&mut self, players: &mut Players, pid: &str, why: &str) {
        for q in self.squads.values_mut() {
            q.shift_remove(pid);
        }
        self.free.shift_remove(pid);
        let r = &mut players[pid];
        (r.retired, r.left) = (Some(self.year), Some(why.into()));
    }

    fn debuts(&self, data: &Data, overseas: Option<bool>) -> Vec<aging::Debut> {
        let all = aging::debutants(data, &self.league);
        all.iter()
            .filter(|d| overseas.is_none_or(|o| d.2 == o))
            .cloned()
            .collect()
    }

    /// `_made_up`: made-up newcomers into the auction pool; how many.
    pub(crate) fn make_up(&mut self, data: &Data, players: &mut Players, overseas: Option<bool>) -> usize {
        let overseas = overseas.filter(|_| !self.all_made_up);
        let deb = self.debuts(data, overseas);
        if deb.is_empty() {
            return 0;
        }
        let n = self.debut_rate(data, overseas);
        let mut rng = self.rng(&format!("newcomers|{}", self.year));
        let mut names: IndexMap<String, Vec<String>> = IndexMap::new();
        for r in players.values() {
            names.entry(r.nation.clone()).or_default().push(r.name.clone());
        }
        let mut taken = taken_names(data, FMT, players.values().map(|r| &r.name));
        for k in 0..n {
            let (src, y, os) = rng.choice(&deb).expect("a debutant");
            let pid = format!("mx{}{k:03}", self.year);
            let mut r = Rec::new(data, &pid, src, *y, *os);
            let full = |v: &[String]| {
                v.iter()
                    .map(String::as_str)
                    .filter(|x| x.contains(' '))
                    .map(String::from)
                    .collect()
            };
            let mut pool: Vec<String> = names.get(&r.nation).map_or(Vec::new(), |v| full(v));
            if pool.is_empty() {
                pool = names.values().flat_map(|v| full(v)).collect::<Vec<String>>();
            }
            let pool: Vec<&str> = pool.iter().map(String::as_str).collect();
            r.name = new_name(&mut rng, &pool, &taken);
            r.born = self.year - (y - r.born);
            r.cap_year = r.cap_year.map(|c| if c == 0 { 0 } else { self.year + (c - y) });
            (r.joined, r.made_up) = (self.year, true);
            taken.insert(r.name.clone());
            players.insert(pid.clone(), r);
            self.free.insert(pid, 0);
        }
        n
    }

    /// `debut_rate`: real debutants a season over the last NEWCOMER_SEASONS seasons.
    pub(crate) fn debut_rate(&self, data: &Data, overseas: Option<bool>) -> usize {
        let ss = seasons(data, &self.league);
        let recent: HashSet<i64> = ss
            .iter()
            .rev()
            .take(NEWCOMER_SEASONS)
            .map(|x| int(&x["year"]))
            .collect();
        let n = self
            .debuts(data, overseas)
            .iter()
            .filter(|d| recent.contains(&d.1))
            .count();
        py::round_int(n as f64 / recent.len().max(1) as f64) as usize
    }

    // ---------------------------------------------------------------- auction
    /// `pool`: the auction pool.
    fn pool(&self, data: &Data, players: &Players) -> Pool {
        let base = self.base(data, self.cond_year(data));
        let lot = |pid: String| {
            let r = &players[&pid];
            let seen = self.seen_player(data, r);
            let mut x = Lot::new(data, FMT, &seen, &base, &r.nation, r.overseas, self.capped(r));
            if !self.realistic {
                x.refs = self.player(data, r, false).refs;
            }
            x
        };
        let mini = self.auction_kind.as_deref() == Some("mini");
        let teams = || self.franchises.iter().map(|t| (t.clone(), &self.squads[t]));
        let prev = |(t, q): (String, &IndexMap<String, i64>)| (t, q.keys().cloned().collect());
        let kept =
            |(t, q): (String, &IndexMap<String, i64>)| (t, q.iter().map(|(k, v)| (k.clone(), Some(*v))).collect());
        Pool {
            fmt: FMT,
            comp: Some(self.league.clone()),
            year: Some(self.cond_year(data)),
            label: format!("{} {}", self.league_label, self.season_label),
            lots: self.active().into_iter().map(lot).collect(),
            teams: self.franchises.clone(),
            homes: self.homes.iter().map(|(t, h)| (t.clone(), json!(h))).collect(),
            max_overseas: self.max_overseas,
            prev: if mini {
                IndexMap::new()
            } else {
                teams().map(prev).collect()
            },
            years: None,
            kept: mini.then(|| teams().map(kept).collect()),
        }
    }

    pub fn auction(&self, data: &Data, players: &Players) -> Result<Auction, String> {
        Ok(self.new_auction(data, players)?.start())
    }

    /// The auction that is due, not yet begun.
    fn new_auction(&self, data: &Data, players: &Players) -> Result<Auction, String> {
        if self.phase != "auction" {
            return Err("No auction is due.".into());
        }
        let seed = i64::from(py::crc32(&format!("{}|auction|{}", self.seed, self.year)));
        let users: Vec<String> = self.user.iter().cloned().collect();
        Auction::new(data, self.pool(data, players), &users, None, seed)
    }

    pub fn apply_auction(&mut self, data: &Data, players: &mut Players, a: &Auction) {
        for t in &self.franchises {
            let paid = |pid: &String| {
                let x = &a.lots[pid];
                let price = x.fee.filter(|f| *f != 0).or(x.price).unwrap_or(0);
                (pid.clone(), price)
            };
            self.squads.insert(t.clone(), a.squad[t].iter().map(paid).collect());
        }
        let bought: HashSet<&String> = self.franchises.iter().flat_map(|t| &a.squad[t]).collect();
        self.free.retain(|pid, _| !bought.contains(pid));
        for pid in a.lots.keys().filter(|i| !bought.contains(i)) {
            *self.free.entry(pid.clone()).or_insert(0) += 1;
        }
        self.draw_form(data, players);
        self.phase = "season".into();
    }

    /// `auto_auction`: the computer decides for every team, the person's too.
    pub fn auto_auction(&mut self, data: &Data, players: &mut Players) -> Result<(), String> {
        self.watch_auction(data, players, None)
    }

    /// `auto_auction(watch)`: how the bidding for one player went is kept in `watched`.
    pub(crate) fn watch_auction(
        &mut self,
        data: &Data,
        players: &mut Players,
        watch: Option<&str>,
    ) -> Result<(), String> {
        let mut a = self.new_auction(data, players)?;
        a.watch = watch.map(String::from);
        let mut a = a.start();
        a.auto("all", None)?;
        while !a.done() {
            let q = a.question().ok_or("the auction asks nobody")?;
            let answer = match q["kind"].as_str() {
                Some("retain" | "release") => json!({"ids": q["suggested"]}),
                _ => json!({"auto": true}),
            };
            a.act(&answer, None)?;
        }
        self.watched = a.watched.take();
        self.apply_auction(data, players, &a);
        Ok(())
    }

    // ---------------------------------------------------------------- views
    pub fn squad_rows(&self, data: &Data, players: &Players, t: &str) -> Vec<Value> {
        let row = |(pid, price): (&String, &i64)| {
            let r = &players[pid];
            let seen = self.seen_player(data, r);
            let real = (!self.realistic).then(|| self.engine_player(data, r));
            let p = real.as_ref().unwrap_or(&seen);
            let get = |x: &Option<Value>, k: &str| x.as_ref().map_or(Value::Null, |x| x[k].clone());
            let bowl = if p.rated_bowl { &p.refs.bowl } else { &None };
            json!({"id": pid, "name": r.name, "age": self.age(r), "nation": r.nation, "overseas": r.overseas,
                   "price": price, "made_up": r.made_up, "bat_avg": get(&p.refs.bat, "avg"),
                   "bat_sr": get(&p.refs.bat, "sr"), "econ": get(bowl, "econ"), "bowl_avg": get(bowl, "avg"),
                   "seasons": self.stats.get(pid).map_or(0, |x| x.seasons), "seen": belief::seen_balls(&seen)})
        };
        let mut rows: Vec<Value> = self.squads[t].iter().map(row).collect();
        rows.sort_by_key(|r| -int(&r["price"]));
        rows
    }

    pub fn leaders(&self, players: &Players, n: usize) -> Value {
        leaders(&self.stats, |pid| players[pid].retired.is_none(), n)
    }

    fn state(&self, data: &Data, players: &Players) -> Value {
        let ss = seasons(data, &self.league);
        let real = self.real_i < ss.len() && self.year <= int(&ss[ss.len() - 1]["year"]);
        let squads: Map<String, Value> = self
            .franchises
            .iter()
            .map(|t| (t.clone(), self.squad_rows(data, players, t).into()))
            .collect();
        json!({"name": self.name, "league": self.league, "league_label": self.league_label, "user": self.user,
               "start": self.start_season, "season": self.season_label, "year": self.year, "phase": self.phase,
               "auction_kind": self.auction_kind, "mega_every": self.mega_every, "teams": self.franchises,
               "history": self.history, "titles": titles(&self.history), "news": self.news, "squads": squads,
               "leaders": self.leaders(players, 15), "real": real, "pool_size": self.active().len(),
               "knowledge": knowledge_name(self.realistic)})
    }

    // ---------------------------------------------------------------- storage
    /// `to_json`, with the players if they are kept here: its entries into an object being written.
    pub(crate) fn save<M: SerializeMap>(&self, m: &mut M, players: Option<&Players>) -> Result<(), M::Error> {
        entries!(m, "league": self.league, "league_label": self.league_label, "franchises": self.franchises,
            "user": self.user, "homes": self.homes, "max_overseas": self.max_overseas, "mega_every": self.mega_every,
            "seed": self.seed, "start_season": self.start_season, "year": self.year, "real_i": self.real_i,
            "season_no": self.season_no, "season_label": self.season_label, "name": self.name);
        if let Some(p) = players {
            entries!(m, "players": p);
        }
        entries!(m, "squads": self.squads, "free": self.free, "history": self.history, "stats": self.stats,
            "news": self.news, "phase": self.phase, "auction_kind": self.auction_kind,
            "knowledge": knowledge_name(self.realistic));
        Ok(())
    }

    pub(crate) fn from_json(v: &Value) -> Result<Club, String> {
        let read = |k: &str| {
            v.get(k)
                .cloned()
                .ok_or_else(|| format!("the saved career has no {k:?}"))
        };
        let bad = |k: &str, e: serde_json::Error| format!("the saved career's {k:?}: {e}");
        Ok(Club {
            league: s(&v["league"]),
            league_label: s(&v["league_label"]),
            franchises: strings(v.get("franchises")),
            user: v["user"].as_str().map(String::from),
            homes: serde_json::from_value(read("homes")?).map_err(|e| bad("homes", e))?,
            max_overseas: v["max_overseas"].as_i64(),
            mega_every: int(&v["mega_every"]),
            seed: int(&v["seed"]),
            start_season: s(&v["start_season"]),
            year: int(&v["year"]),
            real_i: int(&v["real_i"]) as usize,
            season_no: int(&v["season_no"]),
            season_label: s(&v["season_label"]),
            name: s(&v["name"]),
            squads: serde_json::from_value(read("squads")?).map_err(|e| bad("squads", e))?,
            free: serde_json::from_value(read("free")?).map_err(|e| bad("free", e))?,
            history: list(&v["history"]).to_vec(),
            stats: serde_json::from_value(read("stats")?).map_err(|e| bad("stats", e))?,
            news: strings(v.get("news")),
            phase: s(&v["phase"]),
            auction_kind: v["auction_kind"].as_str().map(String::from),
            // careers saved before the setting: as they were shown
            realistic: v["knowledge"] == "realistic",
            linked: false,
            local: HashSet::new(),
            all_made_up: false,
            watched: None,
        })
    }
}

/// How a career starts.
#[derive(Clone, Debug, Default)]
pub struct Start {
    pub league: String,
    pub season: String,
    pub user: Option<String>,
    pub mega_every: i64,
    pub seed: i64,
    pub name: Option<String>,
    pub knowledge: Option<String>,
}

/// A franchise career.
pub struct Career {
    pub club: Club,
    pub players: Players,
}

impl Career {
    pub fn new(data: &Data, a: &Start) -> Result<Career, String> {
        let realistic = check_knowledge(a.knowledge.as_deref())?;
        let lg = data.league_data().get(&a.league).ok_or_else(|| py::repr(&a.league))?;
        let ss = seasons(data, &a.league);
        let i0 = ss
            .iter()
            .position(|x| x["season"] == a.season.as_str())
            .ok_or("Unknown season.")?;
        let x = ss[i0];
        let teams = list(&x["teams"]);
        let franchises: Vec<String> = teams.iter().map(|t| s(&t["franchise"])).collect();
        let user = a.user.clone().filter(|u| !u.is_empty());
        if user.as_ref().is_some_and(|u| !franchises.contains(u)) {
            return Err("Your team must be one of the season's franchises.".into());
        }
        let label = s(&lg["label"]);
        let whose = user.as_ref().map_or(String::new(), |u| format!(" - {u}"));
        let name = a.name.clone().filter(|n| !n.is_empty());
        let mut club = Club {
            league: a.league.clone(),
            homes: teams
                .iter()
                .map(|t| (s(&t["franchise"]), t["home_venue"].as_str().map(String::from)))
                .collect(),
            max_overseas: x["max_overseas"].as_i64(),
            mega_every: a.mega_every.max(1),
            seed: a.seed,
            start_season: a.season.clone(),
            year: int(&x["year"]),
            real_i: i0,
            season_label: a.season.clone(),
            name: name.unwrap_or_else(|| format!("{label} career from {}{whose}", a.season)),
            league_label: label,
            phase: "season".into(),
            franchises,
            user,
            realistic,
            ..Club::default()
        };
        let mut players = Players::new();
        for t in teams {
            for pid in list(&t["players"]) {
                club.add_real(data, &mut players, &s(pid), list(&t["overseas"]).contains(pid));
            }
            club.squads.insert(
                s(&t["franchise"]),
                strings(t.get("players")).into_iter().map(|p| (p, 0)).collect(),
            );
        }
        club.draw_form(data, &mut players);
        // opening contracts: what each player would be expected to fetch at auction, scaled down where a squad would
        // cost more than OPENING x the purse
        let priced = Auction::new(data, club.pool(data, &players), &[], None, 0)?;
        for q in club.squads.values_mut() {
            let total: i64 = q.keys().map(|i| priced.lots[i].est).sum();
            let k = py::min2(1.0, OPENING * PURSE as f64 / total.max(1) as f64);
            for (pid, price) in q.iter_mut() {
                *price = MIN_PRICE.max((priced.lots[pid].est as f64 * k) as i64);
            }
        }
        Ok(Career { club, players })
    }

    pub fn state(&self, data: &Data) -> Value {
        self.club.state(data, &self.players)
    }

    pub fn to_json(&self) -> Value {
        json!(self)
    }

    pub fn from_json(v: &Value) -> Result<Career, String> {
        Ok(Career {
            club: Club::from_json(v)?,
            players: players_of(&v["players"]),
        })
    }
}

/// The saved career.
impl Serialize for Career {
    fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        let mut m = to.serialize_map(None)?;
        self.club.save(&mut m, Some(&self.players))?;
        m.end()
    }
}

/// By a number, largest first.
pub(crate) fn sort_desc<T>(v: &mut [T], mut key: impl FnMut(&T) -> f64) {
    sort_by_key_f(v, |x| -key(x));
}
