//! Port of engine/auction.py: an IPL-style player auction with retentions and Right to Match (or a mini auction, where
//! teams release players), then a league. See the Python module for the rules and how the computer values players.
//!
//! Python runs the auction as a generator that stops at each decision of a person's team. Here `Auction` keeps where it
//! is in `at` and `wait`: `act` and `auto` take it on to the next questions or the end.

use crate::belief::{seen_balls, seen_player};
use crate::captain::sort_by_key_f;
use crate::data::{BaselineRates, Data, Fmt, Mode, Player, Refs};
use crate::draft::appearances;
use crate::py;
use crate::pymath::{erf, exp, sqrt};
use crate::pyrand::PyRandom;
use crate::tournament::{int, list, s, strings, truthy};
use crate::{selection, test_selection};
use indexmap::{IndexMap, IndexSet};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

/// lakh (Rs 120 crore)
pub const PURSE: i64 = 12000;
const SQUAD_MIN: i64 = 18;
const SQUAD_MAX: usize = 25;
const OVERSEAS_MAX: usize = 8;
const RETAIN_MAX: usize = 6;
const RETAIN_CAPPED: usize = 5;
const RETAIN_UNCAPPED: usize = 2;
const CAPPED_COST: [i64; 5] = [1800, 1400, 1100, 1800, 1400];
const UNCAPPED_COST: i64 = 400;
const CAPPED_BASES: [i64; 5] = [200, 150, 125, 100, 75];
const UNCAPPED_BASES: [i64; 3] = [50, 40, 30];
pub const MIN_PRICE: i64 = 30;
const MARQUEE: usize = 12;
const SET_SIZE: usize = 8;
/// share of the free purse the market rate expects to spend on XI players
const SPEND: f64 = 0.9;
/// spread of a team's valuation (log scale)
const NOISE: f64 = 0.12;
const ROLES: [&str; 5] = ["Batter", "All-rounder", "WK", "Pace", "Spin"];
const SET_LABEL: [&str; 5] = ["batters", "all-rounders", "keepers", "fast bowlers", "spinners"];
/// mini auction: release a player expected to fetch less than this x his contract
const RELEASE: f64 = 0.75;
/// mini auction: most an overseas player is paid (the top retention price)
const FEE_CAP: i64 = 1800;
/// the places of an XI
const SLOTS: [&str; 3] = ["keeper", "bowler", "other"];

/// `step`: the next bid above `price` (lakh).
fn step(price: i64) -> i64 {
    price
        + match price {
            ..100 => 5,
            100..200 => 10,
            200..500 => 20,
            _ => 25,
        }
}

fn money(lakh: i64) -> String {
    if lakh >= 100 {
        format!("Rs {:.2} cr", lakh as f64 / 100.0)
    } else {
        format!("Rs {lakh} lakh")
    }
}

/// A player in the auction (`Lot`).
#[derive(Clone, Debug)]
pub struct Lot {
    pub id: String,
    pub name: String,
    /// nation (or main team) shown
    pub team: String,
    pub role: &'static str,
    /// runs value per match (batting + bowling) relative to an average player
    pub value: f64,
    pub keeper: bool,
    pub bowler: bool,
    pub overseas: bool,
    pub capped: bool,
    /// balls of record the teams have seen of him
    seen: Value,
    /// runs above replacement
    var: f64,
    /// expected price (lakh)
    pub est: i64,
    pub base: i64,
    pub set: String,
    /// team of the previous squad (retention / RTM)
    pub prev: Option<String>,
    /// mini auction: his current contract price (lakh)
    pub contract: Option<i64>,
    /// mini auction: what an overseas player bought above FEE_CAP is paid
    pub fee: Option<i64>,
    /// pool / retained / sold / unsold
    pub status: &'static str,
    pub buyer: Option<String>,
    pub price: Option<i64>,
    pub refs: Refs,
}

impl Lot {
    /// `_lot`
    pub fn new(
        data: &Data,
        fmt: Fmt,
        p: &Player,
        base: &[BaselineRates],
        team: &str,
        overseas: bool,
        capped: bool,
    ) -> Lot {
        let test = fmt == Fmt::Test;
        let ((mut bat, bowl), bowler) = if test {
            (test_selection::value(p, &base[0], None), test_selection::is_bowler(p))
        } else {
            (selection::value_parts(data, p, fmt, base), selection::is_bowler(p, fmt))
        };
        let role = if p.keeper {
            "WK"
        } else if bowler && bat > 0.0 && bowl > 0.0 {
            "All-rounder"
        } else if bowler {
            if p.bowl_type.as_deref() == Some("spin") {
                "Spin"
            } else {
                "Pace"
            }
        } else {
            "Batter"
        };
        if test && bowler && bowl > 0.0 {
            // he takes a bowler's place: his batting against a bowler's
            bat += test_selection::bowler_place(data, &base[0]);
        }
        Lot {
            id: p.id.clone(),
            name: p.name.clone(),
            team: team.into(),
            role,
            value: bat + bowl,
            keeper: p.keeper,
            bowler,
            overseas,
            capped,
            seen: seen_balls(p),
            var: 0.0,
            est: 0,
            base: MIN_PRICE,
            set: String::new(),
            prev: None,
            contract: None,
            fee: None,
            status: "pool",
            buyer: None,
            price: None,
            refs: p.refs.clone(),
        }
    }

    pub fn row(&self) -> Value {
        let get = |r: &Option<Value>, k: &str| r.as_ref().map_or(Value::Null, |r| r[k].clone());
        let (b, w) = (&self.refs.bat, if self.bowler { &self.refs.bowl } else { &None });
        json!({"id": self.id, "name": self.name, "team": self.team, "role": self.role,
               "value": py::round(self.value, 1), "overseas": self.overseas, "capped": self.capped, "base": self.base,
               "est": self.est, "set": self.set, "prev": self.prev, "contract": self.contract, "fee": self.fee,
               "status": self.status, "buyer": self.buyer, "price": self.price, "bat_avg": get(b, "avg"),
               "bat_sr": get(b, "sr"), "econ": get(w, "econ"), "bowl_avg": get(w, "avg"), "seen": self.seen})
    }
}

/// `second_best`: E[exp(Z)] for Z the second-highest of k normal(0, sigma) draws (k >= 2), by quadrature.
fn second_best(k: usize, sigma: f64) -> f64 {
    let (n, mut out) = (k as f64, 0.0);
    for i in -800..=800 {
        let z = f64::from(i) / 100.0;
        let cdf = 0.5 * (1.0 + erf(z / sqrt(2.0)));
        let pdf = exp(-z * z / 2.0) / sqrt(2.0 * std::f64::consts::PI);
        let below = crate::pymath::pow(cdf, n - 2.0);
        out += n * (n - 1.0) * below * (1.0 - cdf) * pdf * exp(sigma * z) / 100.0;
    }
    out
}

/// `report_scale`: runs per match of XI strength that make a side 73% favourite (engine/fit/fit_auction.py); None when
/// the fit found no clear link between strength and results.
fn report_scale(data: &Data, fmt: Fmt) -> Option<f64> {
    let r: Value = data
        .parse_optional(&format!("engine/auction_{fmt}.json"))
        .ok()
        .flatten()?;
    if r["slope"]
        .as_f64()
        .is_some_and(|x| x < 2.0 * r["slope_se"].as_f64().unwrap_or(0.0))
    {
        return None;
    }
    r["scale"].as_f64()
}

// ------------------------------------------------------------------------------------------------ pools

/// What an auction is held with.
#[derive(Clone, Debug)]
pub struct Pool {
    pub fmt: Fmt,
    pub comp: Option<String>,
    pub year: Option<i64>,
    pub label: String,
    pub lots: Vec<Lot>,
    pub teams: Vec<String>,
    /// team -> home ground
    pub homes: Map<String, Value>,
    pub max_overseas: Option<i64>,
    /// team -> its previous squad
    pub prev: IndexMap<String, Vec<String>>,
    pub years: Option<(i64, i64, Mode)>,
    /// a mini auction: team -> player -> contract price (None: not known)
    pub kept: Option<IndexMap<String, IndexMap<String, Option<i64>>>>,
}

/// `season_pool`: everyone who played a league season, valued on what was known before it. hindsight: shown with his
/// career numbers. None: there is no such season.
pub fn season_pool(data: &Data, league: &str, season: &str, hindsight: bool) -> Option<Pool> {
    let lg = &data.league_data()[league];
    let seasons = list(&lg["seasons"]); // newest first
    let i = seasons.iter().position(|x| x["season"] == season)?;
    let (x, year) = (&seasons[i], int(&seasons[i]["year"]));
    let base = data.baseline(Fmt::T20, league, year).ok()?;
    let teams = list(&x["teams"]);
    let overseas: HashSet<&Value> = teams.iter().flat_map(|t| list(&t["overseas"])).collect();
    let everyone: IndexSet<&Value> = teams.iter().flat_map(|t| list(&t["players"])).collect();
    let lots = everyone
        .into_iter()
        .map(|id| {
            let pid = s(id);
            let p = seen_player(data, &pid, year, league);
            let capped = data.first_cap(&pid).unwrap_or(9999) < year;
            let mut x = Lot::new(data, Fmt::T20, &p, &base, &p.team, overseas.contains(id), capped);
            if hindsight {
                x.refs = data.player(Fmt::T20, &pid, None, None, None, Mode::Blend).refs;
            }
            x
        })
        .collect();
    let franchise = |t: &Value| s(&t["franchise"]);
    let before = seasons.get(i + 1).map_or(&[][..], |x| list(&x["teams"]));
    Some(Pool {
        fmt: Fmt::T20,
        comp: Some(league.into()),
        year: Some(year),
        label: format!("{} {season}", s(&lg["label"])),
        lots,
        teams: teams.iter().map(franchise).collect(),
        homes: teams.iter().map(|t| (franchise(t), t["home_venue"].clone())).collect(),
        max_overseas: x["max_overseas"].as_i64(),
        prev: before
            .iter()
            .map(|t| (franchise(t), strings(t.get("players"))))
            .collect(),
        years: None,
        kept: None,
    })
}

/// `years_pool`: a period's players, as in the fantasy draft, rated on those years. home: the nation whose players are
/// not overseas (None: no overseas limits).
#[allow(clippy::too_many_arguments)]
pub fn years_pool(
    data: &Data,
    fmt: Fmt,
    y1: i64,
    y2: i64,
    teams: &[String],
    source: &str,
    home: Option<&str>,
    mode: Mode,
) -> Result<Pool, String> {
    let base = data.baseline(fmt, fmt.intl(), y2)?;
    let mut lots = Vec::new();
    for (pid, (m, nation)) in appearances(data, fmt, y1, y2, source)? {
        if m < crate::draft::MIN_MATCHES {
            continue;
        }
        let p = data.player(fmt, &pid, None, None, Some((y1, y2)), mode);
        if p.rated_bat || p.rated_bowl {
            let capped = data.first_cap(&pid).unwrap_or(9999) <= y2;
            let overseas = home.is_some_and(|h| h != nation);
            lots.push(Lot::new(data, fmt, &p, &base, &nation, overseas, capped));
        }
    }
    sort_by_key_f(&mut lots, |x| -x.value);
    let k = teams.len();
    let rest = lots.split_off(lots.len().min(30 * k));
    if home.is_some() {
        // enough home players to fill every squad, if there are that many
        let have = lots.iter().filter(|x| !x.overseas).count();
        let need = ((SQUAD_MIN as usize - OVERSEAS_MAX + 2) * k).saturating_sub(have);
        lots.extend(rest.into_iter().filter(|x| !x.overseas).take(need));
    }
    Ok(Pool {
        fmt,
        comp: None,
        year: None,
        label: format!("Players from {y1}-{y2}"),
        lots,
        teams: teams.to_vec(),
        homes: Map::new(),
        max_overseas: home.map(|_| 4),
        prev: IndexMap::new(),
        years: Some((y1, y2, mode)),
        kept: None,
    })
}

// ------------------------------------------------------------------------------------------------ auction

/// user -> their open question
type Questions = IndexMap<String, Value>;

/// Who bids for a user's team on the lot: the person, the computer, up to their top bid, or nobody.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Plan {
    Ask,
    Auto,
    Max,
    Out,
}

/// Where the auction goes on from.
#[derive(Clone, Copy, Debug)]
enum At {
    /// before a set
    Set(usize),
    /// a set, and its next player
    Lot(usize, usize),
}

/// What several people were asked at once, for.
#[derive(Clone, Debug)]
enum Asked {
    /// who to retain, or release
    Keep,
    /// a set about to start: nothing to do with the answers
    Set(usize),
    /// players for the accelerated round, with those the computer's teams named
    Nominate(HashSet<String>),
}

/// The bidding for a player (`_sell`'s locals).
#[derive(Clone, Debug)]
struct Bidding {
    pid: String,
    /// the most each team will pay
    worth: IndexMap<String, i64>,
    mode: IndexMap<String, Plan>,
    /// the bid being asked for, and the teams still in at it
    next: i64,
    still: Vec<String>,
}

/// Right to Match (`_rtm`'s locals).
#[derive(Clone, Debug)]
struct Match {
    pid: String,
    holder: String,
    buyer: String,
    price: i64,
    ask_holder: bool,
    cap: i64,
}

/// The answers the auction is waiting for.
#[derive(Clone, Debug)]
enum Wait {
    Nothing,
    All {
        left: Questions,
        got: Questions,
        asked: Asked,
    },
    Bid(Bidding),
    Use(Match),
    Raise(Match),
    Match(Match),
}

/// The player on the block.
#[derive(Clone, Debug)]
struct OnBlock {
    id: String,
    set: String,
    price: Option<i64>,
    leader: Option<String>,
    log: Vec<Value>,
    user_max: IndexMap<String, i64>,
}

/// A wishlist entry: a top bid, or "ask me".
#[derive(Clone, Copy, Debug)]
struct Wish {
    max: Option<i64>,
    ask: bool,
}

impl Wish {
    fn value(self) -> Value {
        json!({"max": self.max, "ask": self.ask})
    }
}

pub struct Auction {
    pub fmt: Fmt,
    pub comp: Option<String>,
    pub year: Option<i64>,
    pub label: String,
    pub teams: Vec<String>,
    pub users: Vec<String>,
    /// the person, when there is only one
    pub user: Option<String>,
    pub homes: Map<String, Value>,
    pub xi_overseas: Option<i64>,
    pub years: Option<(i64, i64, Mode)>,
    pub seed: i64,
    pub lots: IndexMap<String, Lot>,
    pub squad: IndexMap<String, Vec<String>>,
    /// "mega" or "mini"
    pub kind: &'static str,
    xi_n: usize,
    rng: PyRandom,
    squad_min: i64,
    news: Vec<String>,
    purse: IndexMap<String, i64>,
    retained: IndexMap<String, Vec<String>>,
    rtm: IndexMap<String, i64>,
    has_prev: bool,
    /// replacement level of a keeper, a bowler and anyone else
    repl: [f64; 3],
    lam: f64,
    scale: Option<f64>,
    second: f64,
    sets: Vec<(String, Vec<String>)>,
    set_no: i64,
    lot: Option<OnBlock>,
    /// the lot before (its bids, for the room to replay)
    prev_lot: Option<OnBlock>,
    sales: Vec<Value>,
    phase: &'static str,
    /// the accelerated round: the players named whose turn has not come
    again: Option<Vec<String>>,
    /// per user: None (asked), "set", "all": the computer bids for them; "wish": by their wishlist
    autos: IndexMap<String, Option<String>>,
    wishes: IndexMap<String, IndexMap<String, Wish>>,
    /// wishlist mode: stop before each set to change the list
    pauses: IndexMap<String, bool>,
    questions: Questions,
    seq: i64,
    at: At,
    wait: Wait,
    /// (team, player) -> the team's own spread on his value
    spread: HashMap<(String, String), f64>,
    report: Option<Value>,
    /// a player whose lot is kept in `watched` (a career as one player)
    pub watch: Option<String>,
    /// how the bidding for him went (unsold first, then called again: the last)
    pub watched: Option<Value>,
}

/// `int(x)` of a value from outside.
fn whole(v: &Value) -> Result<i64, String> {
    match v {
        Value::Number(n) => Ok(n.as_i64().unwrap_or_else(|| n.as_f64().unwrap_or(0.0) as i64)),
        Value::Bool(b) => Ok(i64::from(*b)),
        _ => {
            let t = s(v);
            let n = t.trim().parse();
            n.map_err(|_| format!("invalid literal for int() with base 10: {}", py::repr(&t)))
        }
    }
}

/// The players of an answer, each once.
fn ids_of(a: &Value) -> Vec<String> {
    let ids: IndexSet<String> = strings(a.get("ids")).into_iter().collect();
    ids.into_iter().collect()
}

impl Auction {
    /// Set up the pool and its prices without running anything (`start=False`). prev: the squads to retain from (None:
    /// the pool's own).
    pub fn new(
        data: &Data,
        pool: Pool,
        users: &[String],
        prev: Option<IndexMap<String, Vec<String>>>,
        seed: i64,
    ) -> Result<Auction, String> {
        let teams = pool.teams;
        if teams.len() < 2 {
            return Err("An auction needs at least 2 teams.".into());
        }
        let users: Vec<String> = users.iter().cloned().collect::<IndexSet<_>>().into_iter().collect();
        if users.iter().any(|u| !teams.contains(u)) {
            return Err("Your team must be one of the teams.".into());
        }
        let mut lots: IndexMap<String, Lot> = pool.lots.into_iter().map(|x| (x.id.clone(), x)).collect();
        let squad_min = SQUAD_MIN.min((0.85 * lots.len() as f64 / teams.len() as f64) as i64);
        if squad_min < 11 {
            return Err(format!(
                "Only {} players for {} teams: not enough for squads.",
                lots.len(),
                teams.len()
            ));
        }
        let (mut news, mut xi_overseas) = (Vec::new(), pool.max_overseas);
        let home = lots.values().filter(|x| !x.overseas).count() as i64;
        if home < lots.len() as i64 && home < (squad_min - OVERSEAS_MAX as i64) * teams.len() as i64 {
            // too few home players to fill the squads: no overseas limits
            lots.values_mut().for_each(|x| x.overseas = false);
            xi_overseas = None;
            news.push(format!(
                "Only {home} home players in the pool: overseas limits are off."
            ));
        }
        let mini = pool.kept.is_some();
        let kept = pool.kept.unwrap_or_default();
        for (t, ids) in kept.iter().filter(|(t, _)| teams.contains(t)) {
            for (pid, price) in ids {
                if let Some(x) = lots.get_mut(pid) {
                    (x.contract, x.prev) = (*price, Some(t.clone()));
                }
            }
        }
        for (t, ids) in prev.unwrap_or(pool.prev).into_iter().filter(|(t, _)| teams.contains(t)) {
            for pid in ids {
                if let Some(x) = lots.get_mut(&pid) {
                    x.prev = Some(t.clone());
                }
            }
        }
        let each = |v: i64| teams.iter().map(|t| (t.clone(), v)).collect::<IndexMap<_, _>>();
        let none = || {
            teams
                .iter()
                .map(|t| (t.clone(), Vec::new()))
                .collect::<IndexMap<_, _>>()
        };
        // Impact Player seasons: a 12th man plays, so one more place is worth paying for
        let twelfth = pool.comp.as_deref() == Some("ipl") && pool.year.unwrap_or(0) >= 2023;
        let mut a = Auction {
            fmt: pool.fmt,
            comp: pool.comp,
            year: pool.year,
            label: pool.label,
            user: (users.len() == 1).then(|| users[0].clone()),
            homes: pool.homes,
            xi_overseas,
            years: pool.years,
            seed,
            has_prev: lots.values().any(|x| x.prev.is_some()),
            lots,
            squad: none(),
            kind: if mini { "mini" } else { "mega" },
            xi_n: if twelfth { 12 } else { 11 },
            rng: PyRandom::from_int(seed),
            squad_min,
            news,
            purse: each(PURSE),
            retained: none(),
            rtm: each(0),
            repl: [0.0; 3],
            lam: 0.0,
            scale: report_scale(data, pool.fmt),
            second: second_best(teams.len(), NOISE),
            sets: Vec::new(),
            set_no: -1,
            lot: None,
            prev_lot: None,
            sales: Vec::new(),
            phase: "retain",
            again: None,
            autos: users.iter().map(|u| (u.clone(), None)).collect(),
            wishes: users.iter().map(|u| (u.clone(), IndexMap::new())).collect(),
            pauses: users.iter().map(|u| (u.clone(), true)).collect(),
            questions: Questions::new(),
            seq: 0,
            at: At::Set(0),
            wait: Wait::Nothing,
            spread: HashMap::new(),
            report: None,
            watch: None,
            watched: None,
            users,
            teams,
        };
        a.replacement();
        a.lam = a.lambda();
        a.set_prices(a.lam);
        for t in kept.keys() {
            // contracts not known: expected prices, scaled down where the squad would cost over 95% of the purse
            let open = |x: &&mut Lot| x.prev.as_ref() == Some(t) && x.contract.is_none();
            let total: i64 = a.lots.values_mut().filter(open).map(|x| x.est).sum();
            let k = py::min2(1.0, 0.95 * PURSE as f64 / total.max(1) as f64);
            for x in a.lots.values_mut().filter(open) {
                x.contract = Some(MIN_PRICE.max((x.est as f64 * k) as i64));
            }
        }
        Ok(a)
    }

    /// Hold it: to the first question, or to the end.
    pub fn start(mut self) -> Auction {
        let qs = self.keep_flow();
        self.number(qs);
        self
    }

    // ---------------------------------------------------------------- valuation

    /// The lots by value, best first.
    fn by_value<'i>(&self, ids: impl Iterator<Item = &'i String>) -> Vec<&Lot> {
        let mut xs: Vec<&Lot> = ids.map(|i| &self.lots[i]).collect();
        sort_by_key_f(&mut xs, |x| -x.value);
        xs
    }

    /// `_replacement`: the best keeper / bowler / other who would not make any of the k XIs.
    fn replacement(&mut self) {
        let k = self.teams.len();
        let xs = self.by_value(self.lots.keys());
        let keepers: Vec<&Lot> = xs.iter().copied().filter(|x| x.keeper).collect();
        let mut used: HashSet<&str> = keepers.iter().take(k).map(|x| x.id.as_str()).collect();
        let bowlers: Vec<&Lot> = xs
            .iter()
            .copied()
            .filter(|x| x.bowler && !used.contains(x.id.as_str()))
            .collect();
        used.extend(bowlers.iter().take(5 * k).map(|x| x.id.as_str()));
        let others: Vec<&Lot> = xs.iter().copied().filter(|x| !used.contains(x.id.as_str())).collect();
        let level = |v: &[&Lot], n: usize| v.get(n).or(v.last()).map_or(0.0, |x| x.value);
        let repl = [
            level(&keepers, k),
            level(&bowlers, 5 * k),
            level(&others, (self.xi_n - 6) * k),
        ];
        self.repl = repl;
        for x in self.lots.values_mut() {
            let mut best = x.value - repl[2];
            if x.keeper {
                best = py::max2(best, x.value - repl[0]);
            }
            if x.bowler {
                best = py::max2(best, x.value - repl[1]);
            }
            x.var = py::max2(0.0, best);
        }
    }

    /// `_price`: expected prices (and base prices) of the players still in the pool.
    fn set_prices(&mut self, lam: f64) {
        let mut free: Vec<i64> = self.teams.iter().map(|t| self.free(t, 1)).collect();
        free.sort_by_key(|x| -x);
        let cap = free[1].max(MIN_PRICE) as f64;
        for x in self.lots.values_mut().filter(|x| x.status == "pool") {
            x.est = py::min2(MIN_PRICE as f64 + lam * self.second * x.var, cap) as i64;
            let bases: &[i64] = if x.capped { &CAPPED_BASES } else { &UNCAPPED_BASES };
            let fits = bases.iter().find(|b| x.est >= 4 * **b);
            x.base = *fits.unwrap_or(&bases[bases.len() - 1]);
        }
    }

    /// `_free`: what the team can spend now, keeping 30 lakh for each place still needed to reach the minimum squad.
    fn free(&self, t: &str, buying: i64) -> i64 {
        self.purse[t] - (self.squad_min - self.squad[t].len() as i64 - buying).max(0) * MIN_PRICE
    }

    /// `_xi`: (value of the best XI, real players in it) with empty places at replacement level.
    fn xi(&self, ids: &[String], and: Option<&String>) -> (f64, usize) {
        let (total, picks) = self.xi_pick(ids, and);
        (total, picks.iter().filter(|(_, i)| i.is_some()).count())
    }

    /// `_xi_pick`: (value of the best XI, its places as (slot, player or None)). The gloves go to the keeper who adds
    /// most there, or to nobody (a replacement keeper).
    fn xi_pick<'a>(&'a self, ids: &[String], and: Option<&String>) -> (f64, Vec<(usize, Option<&'a Lot>)>) {
        let xs = self.by_value(ids.iter().chain(and));
        let mut best = self.xi_greedy(&xs, None);
        for k in xs.iter().filter(|x| x.keeper && x.value > self.repl[0]).take(3) {
            let alt = self.xi_greedy(&xs, Some(k));
            if alt.0 > best.0 {
                best = alt;
            }
        }
        best
    }

    /// `_xi_greedy`: the best XI by value with the gloves given to `keeper`, the rest greedy.
    fn xi_greedy<'a>(&self, xs: &[&'a Lot], keeper: Option<&'a Lot>) -> (f64, Vec<(usize, Option<&'a Lot>)>) {
        let mut picks = vec![(0, keeper)];
        let mut overseas = i64::from(keeper.is_some_and(|k| k.overseas));
        let mut total = keeper.map_or(self.repl[0], |k| k.value);
        for (slot, n) in [(1, 5), (2, self.xi_n - 6)] {
            let mut got = 0;
            for x in xs {
                if got >= n {
                    break;
                }
                let chosen = picks.iter().any(|(_, p)| p.is_some_and(|p| p.id == x.id));
                let room = !x.overseas || self.xi_overseas.is_none_or(|m| overseas < m);
                if !chosen && room && (slot == 2 || x.bowler) && x.value > self.repl[slot] {
                    picks.push((slot, Some(*x)));
                    overseas += i64::from(x.overseas);
                    total += x.value;
                    got += 1;
                }
            }
            total += (n - got) as f64 * self.repl[slot];
            picks.extend((got..n).map(|_| (slot, None)));
        }
        (total, picks)
    }

    /// `_lambda`: the market rate (lakh per run per match): free money over the runs above replacement left for open
    /// places.
    fn lambda(&self) -> f64 {
        let free: i64 = self.teams.iter().map(|t| self.free(t, 0).max(0)).sum();
        let open: usize = self
            .teams
            .iter()
            .map(|t| self.xi_n - self.xi(&self.squad[t], None).1)
            .sum();
        // (the last round offers unsold players again)
        let supply = if self.phase == "accelerated" { "unsold" } else { "pool" };
        let mut left: Vec<f64> = self
            .lots
            .values()
            .filter(|x| x.status == supply)
            .map(|x| x.var)
            .collect();
        sort_by_key_f(&mut left, |x| -x);
        left.truncate(open.max(1));
        SPEND * free as f64 / py::max2(py::sum(left), 1.0)
    }

    /// `_rate` of every team: the market rate scaled by its money per open place against the others'.
    fn rates(&self) -> IndexMap<String, f64> {
        let free: Vec<f64> = self.teams.iter().map(|t| self.free(t, 0).max(0) as f64).collect();
        let open = |t: &String| py::max2((self.xi_n - self.xi(&self.squad[t], None).1) as f64, 0.5);
        let open: Vec<f64> = self.teams.iter().map(open).collect();
        let avg = py::sum(free.iter().copied()) / py::sum(open.iter().copied());
        let rate = |i: usize| {
            let r = if avg > 0.0 { (free[i] / open[i]) / avg } else { 1.0 };
            self.lam * py::min2(2.0, py::max2(0.5, r))
        };
        self.teams
            .iter()
            .enumerate()
            .map(|(i, t)| (t.clone(), rate(i)))
            .collect()
    }

    fn overseas_in(&self, t: &str) -> usize {
        self.squad[t].iter().filter(|i| self.lots[*i].overseas).count()
    }

    fn can_buy(&self, t: &str, x: &Lot) -> bool {
        self.squad[t].len() < SQUAD_MAX && (!x.overseas || self.overseas_in(t) < OVERSEAS_MAX)
    }

    /// `worth` without the team's spread, at its money rate: the most team t would pay for x, within what it can afford.
    fn advice(&self, t: &str, x: &Lot, rate: f64) -> i64 {
        self.pays(t, x, rate, None)
    }

    fn pays(&self, t: &str, x: &Lot, rate: f64, spread: Option<f64>) -> i64 {
        if !self.can_buy(t, x) {
            return 0;
        }
        let squad = &self.squad[t];
        let gain = self.xi(squad, Some(&x.id)).0 - self.xi(squad, None).0;
        let need = if (squad.len() as i64) < self.squad_min {
            MIN_PRICE
        } else {
            0
        };
        let mut v = rate * gain + need as f64;
        if let Some(k) = spread {
            v *= k;
        }
        py::min2(v, self.free(t, 1) as f64) as i64
    }

    /// `worth`
    fn worth(&mut self, t: &str, pid: &str, rate: Option<f64>) -> i64 {
        if !self.can_buy(t, &self.lots[pid]) {
            return 0;
        }
        let rate = rate.unwrap_or_else(|| self.rates()[t]);
        let key = (t.to_string(), pid.to_string());
        let seed = self.seed;
        let draw = || exp(PyRandom::from_str_seed(&format!("{seed}|{t}|{pid}")).gauss(0.0, NOISE));
        let spread = *self.spread.entry(key).or_insert_with(draw);
        self.pays(t, &self.lots[pid], rate, Some(spread))
    }

    // ---------------------------------------------------------------- questions and answers

    /// Number the open questions; one that is the same as before keeps its number.
    fn number(&mut self, qs: Questions) {
        let old = std::mem::take(&mut self.questions);
        for (u, mut q) in qs {
            let same = old.get(&u).filter(|o| {
                let mut o = (*o).clone();
                o.as_object_mut().and_then(|o| o.shift_remove("seq"));
                o == q
            });
            match same {
                Some(o) => q = o.clone(),
                None => {
                    self.seq += 1;
                    q["seq"] = self.seq.into();
                }
            }
            self.questions.insert(u, q);
        }
    }

    /// The person's open question, in a one-person auction.
    pub fn question(&self) -> Option<&Value> {
        self.questions.get(self.user.as_ref()?)
    }

    fn who(&self, user: Option<&str>) -> Result<String, String> {
        let u = user.map(String::from).or_else(|| self.user.clone());
        u.filter(|u| self.users.contains(u))
            .ok_or_else(|| "Not a bidder in this auction.".into())
    }

    /// `act`: a user's answer to their open question; Err if it is not allowed.
    pub fn act(&mut self, answer: &Value, user: Option<&str>) -> Result<(), String> {
        let u = self.who(user)?;
        let q = self.questions.get(&u).cloned().ok_or("Nothing to decide.")?;
        if !answer["seq"].is_null() && whole(&answer["seq"])? != int(&q["seq"]) {
            return Err("Too late: the bidding has moved on.".into());
        }
        let mut answer = answer.clone();
        answer.as_object_mut().and_then(|o| o.shift_remove("seq"));
        let (next, cap) = (int(&q["next"]), int(&q["cap"]));
        match q["kind"].as_str().unwrap_or("") {
            k @ ("retain" | "release") => {
                let ids = ids_of(&answer);
                let err = if k == "retain" {
                    self.retain_error(&u, &ids)
                } else {
                    self.release_error(&u, &ids)
                };
                if let Some(e) = err {
                    return Err(e);
                }
                answer = json!({"ids": ids});
            }
            "bid" => {
                if let Some(scope) = answer["skip"].as_str().filter(|x| ["set", "all"].contains(x)) {
                    self.autos[&u] = Some(scope.into());
                } else if !answer["max"].is_null() {
                    let m = whole(&answer["max"])?;
                    if m < next {
                        return Err(format!("Your limit must be at least {}.", money(next)));
                    }
                    answer = json!({"max": m.min(cap)});
                } else if truthy(answer.get("bid")) && next > cap {
                    return Err("You cannot afford that bid.".into());
                }
            }
            "nominate" => {
                let ids = ids_of(&answer);
                if ids
                    .iter()
                    .any(|i| !list(&q["players"]).iter().any(|p| p["id"] == i.as_str()))
                {
                    return Err("You can only name unsold players.".into());
                }
                answer = json!({"ids": ids});
            }
            "set" if truthy(answer.get("self")) => self.autos[&u] = None,
            "rtm_raise" => {
                let price = int(&q["price"]);
                let amount = if truthy(answer.get("amount")) {
                    whole(&answer["amount"])?
                } else {
                    price
                };
                if !(price..=cap).contains(&amount) {
                    return Err(format!("Raise to between {} and {}.", money(price), money(cap)));
                }
                answer = json!({"amount": amount});
            }
            _ => (),
        }
        let qs = self.resume(u, answer);
        self.number(qs);
        Ok(())
    }

    /// `auto`: hand a user's bidding to the computer ("set", "all") or the wishlist ("wish"); "ask": back to being asked.
    pub fn auto(&mut self, scope: &str, user: Option<&str>) -> Result<(), String> {
        if user.is_none() && self.users.is_empty() {
            return Ok(());
        }
        let u = self.who(user)?;
        if scope == "ask" {
            self.autos[&u] = None;
            return Ok(());
        }
        self.autos[&u] = Some(scope.into());
        let open = self.questions.get(&u).and_then(|q| q["kind"].as_str());
        if open.is_some_and(|k| !["retain", "release", "nominate", "set"].contains(&k)) {
            let qs = self.resume(u, json!({"auto": true}));
            self.number(qs);
        }
        Ok(())
    }

    /// `set_wish`: a wishlist entry for a player still to be sold; no top bid and not "ask me" takes him off the list.
    pub fn set_wish(&mut self, pid: &str, top: Option<i64>, ask: bool, user: Option<&str>) -> Result<(), String> {
        let u = self.who(user)?;
        let on_sale = |x: &&Lot| ["pool", "unsold"].contains(&x.status);
        let x = self
            .lots
            .get(pid)
            .filter(on_sale)
            .ok_or("That player is not up for sale.")?;
        if top.is_some_and(|t| t < x.base) {
            return Err(format!(
                "A top bid must be at least his base price ({}).",
                money(x.base)
            ));
        }
        if top.is_none() && !ask {
            self.wishes[&u].shift_remove(pid);
        } else {
            self.wishes[&u].insert(pid.into(), Wish { max: top, ask });
        }
        Ok(())
    }

    /// One thing done in an auction, as kept to do it again: {"act": answer}, {"auto": scope}, {"wish": [player, top bid,
    /// ask]} or {"pause"}, by "user" (default: the one user).
    pub fn step(&mut self, op: &Value) -> Result<(), String> {
        let user = op["user"].as_str();
        if let Some(scope) = op["auto"].as_str() {
            self.auto(scope, user)
        } else if let Some(w) = op["wish"].as_array() {
            self.set_wish(w[0].as_str().unwrap_or(""), w[1].as_i64(), w[2] == true, user)
        } else if let Some(on) = op["pause"].as_bool() {
            self.set_pause(on);
            Ok(())
        } else {
            self.act(&op["act"], user)
        }
    }

    /// The one person's pause before each set, in wishlist mode.
    pub fn set_pause(&mut self, on: bool) {
        if let Some(u) = &self.user {
            self.pauses[u] = on;
        }
    }

    /// The one person's wishlist and pause, as the wishlist call answers.
    pub fn wish_state(&self) -> Value {
        json!({"wish": self.wish_of(self.user.as_deref()), "pause_sets": self.pause_of(self.user.as_deref())})
    }

    fn wish_of(&self, u: Option<&str>) -> Value {
        let mine = u.and_then(|u| self.wishes.get(u));
        Value::Object(
            mine.into_iter()
                .flatten()
                .map(|(k, w)| (k.clone(), w.value()))
                .collect(),
        )
    }

    fn pause_of(&self, u: Option<&str>) -> bool {
        u.and_then(|u| self.pauses.get(u)).copied().unwrap_or(true)
    }

    /// `_user_plan`: how user u's team bids on a player.
    fn user_plan(&self, u: &str, pid: &str) -> Plan {
        match self.autos[u].as_deref() {
            None => Plan::Ask,
            Some("wish") => match self.wishes[u].get(pid) {
                Some(w) if w.ask => Plan::Ask,
                Some(w) if w.max.unwrap_or(0) != 0 => Plan::Max,
                _ => Plan::Out,
            },
            Some(_) => Plan::Auto,
        }
    }

    pub fn done(&self) -> bool {
        self.phase == "done"
    }

    // ---------------------------------------------------------------- flow

    /// Go on with a user's answer, to the next questions (none: it is over).
    fn resume(&mut self, u: String, answer: Value) -> Questions {
        match std::mem::replace(&mut self.wait, Wait::Nothing) {
            Wait::Nothing => Questions::new(),
            Wait::All {
                mut left,
                mut got,
                asked,
            } => {
                left.shift_remove(&u);
                got.insert(u, answer);
                if left.is_empty() {
                    return self.answered(asked, &got);
                }
                self.wait = Wait::All {
                    left: left.clone(),
                    got,
                    asked,
                };
                left
            }
            Wait::Bid(mut b) => {
                let lot = self.lot.as_mut().expect("a player on the block");
                if truthy(answer.get("bid")) {
                    (lot.price, lot.leader) = (Some(b.next), Some(u.clone()));
                    lot.log.push(json!({"team": u, "price": b.next, "in": b.still}));
                } else if !answer["max"].is_null() {
                    b.mode[&u] = Plan::Max;
                    lot.user_max.insert(u, int(&answer["max"]));
                } else if truthy(answer.get("auto")) || truthy(answer.get("skip")) {
                    b.mode[&u] = self.plan(&u, &b.pid);
                } else {
                    b.mode[&u] = Plan::Out;
                }
                self.bidding(b).unwrap_or_else(|| self.play_on())
            }
            Wait::Use(m) => {
                let yes = if truthy(answer.get("auto")) {
                    self.top_bid(&m.holder, &m.pid) >= m.price
                } else {
                    truthy(answer.get("yes"))
                };
                self.matching(m, yes).unwrap_or_else(|| self.play_on())
            }
            Wait::Raise(m) => {
                let raise = (!truthy(answer.get("auto"))).then(|| {
                    let amount = int(&answer["amount"]);
                    if amount != 0 { amount } else { m.price }
                });
                self.raised(m, raise).unwrap_or_else(|| self.play_on())
            }
            Wait::Match(m) => {
                let yes = if truthy(answer.get("auto")) {
                    self.top_bid(&m.holder, &m.pid) >= m.price
                } else {
                    truthy(answer.get("yes"))
                };
                self.matched(m, yes);
                self.play_on()
            }
        }
    }

    /// Ask everyone at once; with nobody to ask, go straight on.
    fn ask_all(&mut self, qs: Questions, asked: Asked) -> Questions {
        if qs.is_empty() {
            return self.answered(asked, &Questions::new());
        }
        self.wait = Wait::All {
            left: qs.clone(),
            got: Questions::new(),
            asked,
        };
        qs
    }

    fn answered(&mut self, asked: Asked, got: &Questions) -> Questions {
        match asked {
            Asked::Keep => {
                // everyone's choices are known before any is applied
                for u in self.users.clone() {
                    let ids = got.get(&u).map_or(Vec::new(), ids_of);
                    self.keep(&u, &ids);
                }
                self.phase = "auction";
                self.make_sets();
                self.at = At::Set(0);
            }
            Asked::Set(n) => self.at = At::Lot(n, 0),
            Asked::Nominate(mut named) => {
                named.extend(got.values().flat_map(ids_of));
                let mut again: Vec<&Lot> = self.lots.values().filter(|x| x.status == "unsold").collect();
                again.retain(|x| named.contains(&x.id));
                again.sort_by_key(|x| -x.est);
                let ids: Vec<String> = again.into_iter().map(|x| x.id.clone()).collect();
                self.again = Some(ids.clone());
                self.sets.push(("Accelerated round".into(), ids));
                self.set_no = self.sets.len() as i64 - 1;
                self.at = At::Lot(self.sets.len() - 1, 0);
            }
        }
        self.play_on()
    }

    /// Play sets and players until somebody is asked something, or to the end.
    fn play_on(&mut self) -> Questions {
        loop {
            match self.at {
                At::Set(n) if n == self.sets.len() => return self.accelerate(),
                At::Set(n) => {
                    self.set_no = n as i64;
                    self.end_of_set();
                    let (name, ids) = self.sets[n].clone();
                    let mut qs = Questions::new();
                    for u in &self.users {
                        let wish = self.autos[u].as_deref() == Some("wish") && self.pauses[u];
                        if wish && ids.iter().any(|i| self.can_buy(u, &self.lots[i])) {
                            let players: Vec<Value> = ids.iter().map(|i| self.lots[i].row()).collect();
                            qs.insert(u.clone(), json!({"kind": "set", "name": name, "players": players}));
                        }
                    }
                    if !qs.is_empty() {
                        return self.ask_all(qs, Asked::Set(n));
                    }
                    self.at = At::Lot(n, 0);
                }
                At::Lot(n, i) => {
                    let (name, ids) = &self.sets[n];
                    if let Some(again) = &mut self.again {
                        *again = ids[i.min(ids.len())..].to_vec(); // the one before has been offered
                    }
                    let Some(pid) = ids.get(i).cloned() else {
                        if self.phase == "accelerated" {
                            self.fill_up();
                            return Questions::new();
                        }
                        self.at = At::Set(n + 1);
                        continue;
                    };
                    let name = name.clone();
                    self.at = At::Lot(n, i + 1);
                    if let Some(qs) = self.sell(pid, name) {
                        return qs;
                    }
                }
            }
        }
    }

    /// A user's computer bidding "for the set" ends with it.
    fn end_of_set(&mut self) {
        for a in self.autos.values_mut().filter(|a| a.as_deref() == Some("set")) {
            *a = None;
        }
    }

    /// The accelerated round: the players the teams name.
    fn accelerate(&mut self) -> Questions {
        self.phase = "accelerated";
        self.end_of_set();
        let mut unsold: Vec<String> = Vec::new();
        unsold.extend(
            self.lots
                .values()
                .filter(|x| x.status == "unsold")
                .map(|x| x.id.clone()),
        );
        let mut named = HashSet::new();
        for t in &self.teams {
            if self.autos.get(t).is_none_or(|a| a.as_deref() == Some("all")) {
                named.extend(self.nominate(t, &unsold));
            }
        }
        let mut qs = Questions::new();
        for u in &self.users {
            if self.autos[u].as_deref() == Some("all") || unsold.is_empty() {
                continue;
            }
            let suggested = if self.autos[u].as_deref() == Some("wish") {
                unsold
                    .iter()
                    .filter(|i| self.wishes[u].contains_key(*i))
                    .cloned()
                    .collect()
            } else {
                self.nominate(u, &unsold)
            };
            let mut xs: Vec<&Lot> = unsold.iter().map(|i| &self.lots[i]).collect();
            xs.sort_by_key(|x| -x.est);
            let players: Vec<Value> = xs.into_iter().map(Lot::row).collect();
            qs.insert(
                u.clone(),
                json!({"kind": "nominate", "players": players, "suggested": suggested}),
            );
        }
        self.ask_all(qs, Asked::Nominate(named))
    }

    /// Teams still short of the minimum squad fill up at the lowest price; then it is over.
    fn fill_up(&mut self) {
        // first every side's home players, without whom it could not name an XI within the overseas limit
        let teams = self.teams.clone();
        for (home, t) in [true, false]
            .into_iter()
            .flat_map(|h| teams.iter().map(move |t| (h, t)))
        {
            while if home {
                self.short_of_home(t)
            } else {
                (self.squad[t].len() as i64) < self.squad_min
            } {
                let free = |x: &&Lot| ["unsold", "pool"].contains(&x.status) && self.can_buy(t, x);
                let left = self.lots.values().filter(free).filter(|x| !(home && x.overseas));
                let gain = |x: &&Lot| self.xi(&self.squad[t], Some(&x.id)).0 + 0.01 * x.value;
                let Some(x) = py::max_by_key(left, gain) else { break };
                let pid = x.id.clone();
                self.assign(&pid, t, MIN_PRICE.min(self.purse[t]), "fill");
            }
        }
        self.lot = None;
        self.phase = "done";
    }

    fn short_of_home(&self, t: &str) -> bool {
        let home = self.squad[t].iter().filter(|i| !self.lots[*i].overseas).count() as i64;
        self.xi_overseas.is_some_and(|n| home < 11 - n)
    }

    /// `nominate`: the unsold players team t names for the accelerated round.
    fn nominate(&self, t: &str, unsold: &[String]) -> Vec<String> {
        let rate = self.rates()[t];
        let xs = unsold.iter().map(|i| &self.lots[i]).filter(|x| self.can_buy(t, x));
        let mut want: Vec<(i64, &Lot)> = xs
            .map(|x| (self.advice(t, x, rate), x))
            .filter(|(w, x)| *w >= x.base)
            .collect();
        want.sort_by_key(|(w, _)| -w);
        want.truncate(SQUAD_MAX.saturating_sub(self.squad[t].len()));
        want.into_iter().map(|(_, x)| x.id.clone()).collect()
    }

    // ---------------------------------------------------------------- retention and release

    /// `_release_flow` / `_retain_flow`: each team keeps some of its squad.
    fn keep_flow(&mut self) -> Questions {
        let mini = self.kind == "mini";
        self.phase = if mini { "release" } else { "retain" };
        for t in self.teams.clone() {
            if !self.users.contains(&t) {
                let ids = self.suggest(&t);
                self.keep(&t, &ids);
            }
        }
        let mut qs = Questions::new();
        for u in &self.users {
            let squad: Vec<Value> = self.candidates(u).iter().map(|i| self.lots[i].row()).collect();
            if !squad.is_empty() {
                let key = if mini { "squad" } else { "candidates" };
                qs.insert(
                    u.clone(),
                    json!({"kind": self.phase, key: squad, "suggested": self.suggest(u)}),
                );
            }
        }
        self.ask_all(qs, Asked::Keep)
    }

    fn suggest(&self, t: &str) -> Vec<String> {
        if self.kind == "mini" {
            self.suggest_release(t)
        } else {
            self.suggest_retain(t)
        }
    }

    /// Keep these players (a mega auction) or release them (a mini auction).
    fn keep(&mut self, t: &str, ids: &[String]) {
        if self.kind == "mega" {
            return self.retain(t, ids);
        }
        for i in self.candidates(t) {
            if ids.contains(&i) {
                self.lots[&i].prev = None; // back in the pool
            } else {
                let contract = self.lots[&i].contract;
                self.hold(&i, t, contract);
            }
        }
    }

    /// A player stays with his team at this price.
    fn hold(&mut self, pid: &str, t: &str, price: Option<i64>) {
        self.purse[t] -= price.unwrap_or(0);
        self.squad[t].push(pid.into());
        self.retained[t].push(pid.into());
        let x = &mut self.lots[pid];
        (x.status, x.buyer, x.price) = ("retained", Some(t.into()), price);
    }

    /// `suggest_release`: those worth less than their contracts, then the worst value for money while it keeps too many.
    fn suggest_release(&self, t: &str) -> Vec<String> {
        let contract = |x: &Lot| x.contract.unwrap_or(0);
        let cands = self.candidates(t);
        let poor = |i: &String| (self.lots[i].est as f64) < RELEASE * contract(&self.lots[i]) as f64;
        let (mut out, mut keep): (Vec<String>, Vec<String>) = cands.into_iter().partition(poor);
        sort_by_key_f(&mut keep, |i| {
            -(self.lots[i].est as f64) / contract(&self.lots[i]).max(MIN_PRICE) as f64
        });
        let (mut kept, mut overseas, mut cost) = (0, 0, 0);
        for i in keep {
            let x = &self.lots[&i];
            let room = self.xi_overseas.is_none() || !x.overseas || overseas < OVERSEAS_MAX;
            if kept < SQUAD_MAX && room && cost + contract(x) <= PURSE {
                kept += 1;
                overseas += usize::from(x.overseas);
                cost += contract(x);
            } else {
                out.push(i);
            }
        }
        out
    }

    fn release_error(&self, t: &str, ids: &[String]) -> Option<String> {
        let cands = self.candidates(t);
        if ids.iter().any(|i| !cands.contains(i)) {
            return Some("You can only release players from your squad.".into());
        }
        let keep: Vec<&Lot> = cands
            .iter()
            .filter(|i| !ids.contains(i))
            .map(|i| &self.lots[i])
            .collect();
        if keep.len() > SQUAD_MAX {
            return Some(format!("Keep at most {SQUAD_MAX} players."));
        }
        if keep.iter().map(|x| x.contract.unwrap_or(0)).sum::<i64>() > PURSE {
            return Some("The players you keep cost more than the purse.".into());
        }
        if self.xi_overseas.is_some() && keep.iter().filter(|x| x.overseas).count() > OVERSEAS_MAX {
            return Some(format!("Keep at most {OVERSEAS_MAX} overseas players."));
        }
        None
    }

    /// `retain_candidates`
    fn candidates(&self, t: &str) -> Vec<String> {
        let mut xs: Vec<&Lot> = self
            .lots
            .values()
            .filter(|x| x.prev.as_deref() == Some(t) && x.status == "pool")
            .collect();
        xs.sort_by_key(|x| -x.est);
        xs.into_iter().map(|x| x.id.clone()).collect()
    }

    fn retain_error(&self, t: &str, ids: &[String]) -> Option<String> {
        let cands = self.candidates(t);
        if ids.iter().any(|i| !cands.contains(i)) {
            return Some("You can only retain players from your previous squad.".into());
        }
        let count = |f: fn(&Lot) -> bool| ids.iter().filter(|i| f(&self.lots[*i])).count();
        let capped = count(|x| x.capped);
        if ids.len() > RETAIN_MAX || capped > RETAIN_CAPPED || ids.len() - capped > RETAIN_UNCAPPED {
            return Some(format!(
                "Retain at most {RETAIN_MAX} players: {RETAIN_CAPPED} capped and {RETAIN_UNCAPPED} uncapped."
            ));
        }
        (count(|x| x.overseas) > OVERSEAS_MAX).then(|| "Too many overseas players.".into())
    }

    /// `suggest_retain`: keep a player while his expected price is above the cost of the next retention slot.
    fn suggest_retain(&self, t: &str) -> Vec<String> {
        let (mut out, mut capped, mut uncapped) = (Vec::new(), 0, 0);
        for i in self.candidates(t) {
            let x = &self.lots[&i];
            if out.len() >= RETAIN_MAX {
                break;
            }
            if x.capped && capped < RETAIN_CAPPED && x.est >= CAPPED_COST[capped] {
                out.push(i);
                capped += 1;
            } else if !x.capped && uncapped < RETAIN_UNCAPPED && x.est >= UNCAPPED_COST {
                out.push(i);
                uncapped += 1;
            }
        }
        out
    }

    /// `_retain`
    fn retain(&mut self, t: &str, ids: &[String]) {
        let mut capped = 0;
        for i in ids {
            let cost = if self.lots[i].capped {
                capped += 1;
                CAPPED_COST[capped - 1]
            } else {
                UNCAPPED_COST
            };
            self.hold(i, t, Some(cost));
        }
        if self.lots.values().any(|x| x.prev.as_deref() == Some(t)) {
            self.rtm[t] = (RETAIN_MAX - ids.len()) as i64;
        }
    }

    // ---------------------------------------------------------------- sets

    /// `_make_sets`
    fn make_sets(&mut self) {
        self.lam = self.lambda();
        self.set_prices(self.lam); // re-priced now that retentions have taken players and money
        let mut left: Vec<&Lot> = self.lots.values().filter(|x| x.status == "pool").collect();
        left.sort_by_key(|x| -x.est);
        let n = if self.kind == "mega" { MARQUEE } else { 0 }; // mini auctions have no marquee set
        let marquee: Vec<&Lot> = left.iter().copied().filter(|x| x.capped).take(n).collect();
        let ids = |xs: &[&Lot]| xs.iter().map(|x| x.id.clone()).collect::<Vec<_>>();
        let mut sets: Vec<(String, Vec<String>)> = marquee
            .chunks(6)
            .enumerate()
            .map(|(k, xs)| (format!("Marquee {}", k + 1), ids(xs)))
            .collect();
        for (capped, label) in [(true, "Capped"), (false, "Uncapped")] {
            let of = |r: &&str| -> Vec<&Lot> {
                let xs = left.iter().copied();
                xs.filter(|x| x.capped == capped && x.role == *r && !marquee.iter().any(|m| m.id == x.id))
                    .collect()
            };
            let by: Vec<Vec<&Lot>> = ROLES.iter().map(of).collect();
            let rounds = by.iter().map(|v| v.len().div_ceil(SET_SIZE)).max().unwrap_or(0);
            for round in 0..rounds {
                for (xs, role) in by.iter().zip(SET_LABEL) {
                    if let Some(chunk) = xs.chunks(SET_SIZE).nth(round) {
                        sets.push((format!("{label} {role} {}", round + 1), ids(chunk)));
                    }
                }
            }
        }
        for (name, ids) in &mut sets {
            self.rng.shuffle(ids);
            for i in ids {
                self.lots[i.as_str()].set = name.clone();
            }
        }
        self.sets = sets;
    }

    // ---------------------------------------------------------------- one player

    /// `_assign`
    fn assign(&mut self, pid: &str, t: &str, price: i64, how: &str) {
        self.purse[t] -= price;
        self.squad[t].push(pid.into());
        let capped = self.kind == "mini" && self.xi_overseas.is_some() && price > FEE_CAP;
        let x = &mut self.lots[pid];
        (x.status, x.buyer, x.price) = ("sold", Some(t.into()), Some(price));
        if capped && x.overseas {
            x.fee = Some(FEE_CAP); // the whole price still comes off the purse
        }
        self.sales.push(
            json!({"id": x.id, "name": x.name, "team": t, "price": price, "how": how, "role": x.role,
                               "fee": x.fee}),
        );
    }

    /// `plan` in `_sell`: how a user bids on the player on the block.
    fn plan(&mut self, u: &str, pid: &str) -> Plan {
        let m = self.user_plan(u, pid);
        if m == Plan::Max
            && let (Some(lot), Some(top)) = (self.lot.as_mut(), self.wishes[u][pid].max)
        {
            lot.user_max.insert(u.into(), top);
        }
        m
    }

    /// `_sell`: the bidding for a player. Some: somebody is asked something.
    fn sell(&mut self, pid: String, set: String) -> Option<Questions> {
        self.lam = self.lambda();
        let rates = self.rates();
        let worth = self.teams.clone().into_iter().map(|t| {
            let w = self.worth(&t, &pid, Some(rates[&t]));
            (t, w)
        });
        let worth = worth.collect();
        let lot = OnBlock {
            id: pid.clone(),
            set,
            price: None,
            leader: None,
            log: Vec::new(),
            user_max: IndexMap::new(),
        };
        self.prev_lot = self.lot.replace(lot);
        let mut mode = IndexMap::new();
        for u in self.users.clone() {
            let m = if self.can_buy(&u, &self.lots[&pid]) {
                self.plan(&u, &pid)
            } else {
                Plan::Out
            };
            mode.insert(u, m);
        }
        self.bidding(Bidding {
            pid,
            worth,
            mode,
            next: 0,
            still: Vec::new(),
        })
    }

    /// The bids, until a person is asked (Some) or the player is sold or not (and Right to Match does not ask).
    fn bidding(&mut self, mut b: Bidding) -> Option<Questions> {
        loop {
            let lot = self.lot.as_ref().expect("a player on the block");
            let leader = lot.leader.clone();
            let next = lot
                .price
                .filter(|_| leader.is_some())
                .map_or(self.lots[&b.pid].base, step);
            for u in self.users.clone() {
                if b.mode[&u] == Plan::Ask && self.user_plan(&u, &b.pid) != Plan::Ask {
                    b.mode[&u] = self.plan(&u, &b.pid); // handed over mid-lot
                }
                match b.mode[&u] {
                    Plan::Auto => b.worth[&u] = self.worth(&u, &b.pid, None),
                    Plan::Max => {
                        let top = self.lot.as_ref().and_then(|l| l.user_max.get(&u)).copied().unwrap_or(0);
                        b.worth[&u] = top.min(self.free(&u, 1));
                    }
                    _ => (),
                }
            }
            let leads = |t: &String| leader.as_ref() == Some(t);
            let mode = |t: &String| b.mode.get(t).copied();
            let bids = |t: &&String| {
                !leads(t) && b.worth[*t] >= next && matches!(mode(t), None | Some(Plan::Auto | Plan::Max))
            };
            let bidders: Vec<String> = self.teams.iter().filter(bids).cloned().collect();
            // teams still in at this price: the leader, the willing, users being asked
            let still = |t: &&String| leads(t) || bidders.contains(t) || mode(t) == Some(Plan::Ask);
            let still: Vec<String> = self.teams.iter().filter(still).cloned().collect();
            let asked = |u: &&String| mode(u) == Some(Plan::Ask) && !leads(u) && next <= self.free(u, 1);
            let ask: Vec<String> = self.users.iter().filter(asked).cloned().collect();
            if !ask.is_empty() && !(leader.is_none() && !bidders.is_empty()) {
                // everyone asked at once; the first answer counts
                let qs = ask.into_iter().map(|u| {
                    let q = self.bid_question(&u, next);
                    (u, q)
                });
                let qs: Questions = qs.collect();
                (b.next, b.still) = (next, still);
                self.wait = Wait::Bid(b);
                return Some(qs);
            }
            if bidders.is_empty() {
                break;
            }
            let t = self.rng.choice(&bidders).expect("a bidder").clone();
            let lot = self.lot.as_mut().expect("a player on the block");
            lot.log.push(json!({"team": t, "price": next, "in": still}));
            (lot.price, lot.leader) = (Some(next), Some(t));
        }
        let lot = self.lot.as_ref().expect("a player on the block");
        if self.watch.as_ref() == Some(&b.pid) {
            self.watched = Some(
                json!({"id": lot.id, "set": lot.set, "price": lot.price, "leader": lot.leader, "log": lot.log,
                                      "passed": [], "user_max": lot.user_max, "base": self.lots[&b.pid].base}),
            );
        }
        let (Some(buyer), Some(price)) = (lot.leader.clone(), lot.price) else {
            let x = &mut self.lots[&b.pid];
            x.status = "unsold";
            self.sales.push(
                json!({"id": x.id, "name": x.name, "team": null, "price": null, "how": "unsold",
                                   "role": x.role}),
            );
            return None;
        };
        let x = &self.lots[&b.pid];
        if let Some(holder) = x.prev.clone()
            && holder != buyer
            && self.rtm.get(&holder).is_some_and(|n| *n > 0)
            && self.can_buy(&holder, x)
            && price <= self.free(&holder, 1)
        {
            return self.right_to_match(Match {
                pid: b.pid,
                holder,
                buyer,
                price,
                ask_holder: false,
                cap: 0,
            });
        }
        let how = if x.prev.as_ref() == Some(&buyer) { "rtm" } else { "bid" };
        self.assign(&b.pid, &buyer, price, how);
        None
    }

    /// `value` in `_rtm`: the most t would pay.
    fn top_bid(&mut self, t: &str, pid: &str) -> i64 {
        match if self.users.iter().any(|u| u == t) {
            self.user_plan(t, pid)
        } else {
            Plan::Auto
        } {
            Plan::Max => self.wishes[t][pid].max.unwrap_or(0).min(self.free(t, 1)),
            Plan::Out => 0,
            _ => self.worth(t, pid, None),
        }
    }

    fn asks(&self, t: &str, pid: &str) -> bool {
        self.users.iter().any(|u| u == t) && self.user_plan(t, pid) == Plan::Ask
    }

    fn advice_on(&self, t: &str, pid: &str) -> i64 {
        self.advice(t, &self.lots[pid], self.rates()[t])
    }

    fn ask_one(&mut self, u: &str, q: Value, wait: Wait) -> Option<Questions> {
        self.wait = wait;
        Some(Questions::from([(u.to_string(), q)]))
    }

    /// `_rtm`: the old team may match; the buyer gets one last raise first.
    fn right_to_match(&mut self, mut m: Match) -> Option<Questions> {
        m.ask_holder = self.asks(&m.holder, &m.pid);
        if m.ask_holder {
            let q = json!({"kind": "rtm_use", "player": self.lots[&m.pid].row(), "buyer": m.buyer, "price": m.price,
                           "advice": self.advice_on(&m.holder, &m.pid), "cards": self.rtm[&m.holder]});
            return self.ask_one(&m.holder.clone(), q, Wait::Use(m));
        }
        let yes = self.top_bid(&m.holder, &m.pid) >= m.price;
        self.matching(m, yes)
    }

    fn log(&mut self, entry: Value) {
        self.lot.as_mut().expect("a player on the block").log.push(entry);
    }

    /// The old team uses its card, or not: then the buyer's raise.
    fn matching(&mut self, mut m: Match, yes: bool) -> Option<Questions> {
        if !yes {
            self.matched(m, false);
            return None;
        }
        self.log(json!({"team": m.holder, "price": m.price, "rtm": true}));
        m.cap = m.price.max(self.free(&m.buyer, 1));
        if self.asks(&m.buyer, &m.pid) {
            let q = json!({"kind": "rtm_raise", "player": self.lots[&m.pid].row(), "holder": m.holder,
                           "price": m.price, "cap": m.cap, "advice": self.advice_on(&m.buyer, &m.pid)});
            return self.ask_one(&m.buyer.clone(), q, Wait::Raise(m));
        }
        self.raised(m, None)
    }

    /// The buyer's last raise (None: the computer's), then the old team's answer to it.
    fn raised(&mut self, mut m: Match, raise: Option<i64>) -> Option<Questions> {
        let new = raise.unwrap_or_else(|| {
            // half way to what he is worth to the buyer
            let top = self.top_bid(&m.buyer, &m.pid).min(m.cap);
            let mut new = m.price;
            while step(new) <= top && new < m.price + py::floordiv(top - m.price, 2) {
                new = step(new);
            }
            new
        });
        let more = new > m.price;
        m.price = new;
        if more {
            self.log(json!({"team": m.buyer, "price": new, "raise": true}));
        }
        let yes = if new > self.free(&m.holder, 1) {
            false
        } else if m.ask_holder && more {
            let q = json!({"kind": "rtm_match", "player": self.lots[&m.pid].row(), "buyer": m.buyer, "price": new,
                           "advice": self.advice_on(&m.holder, &m.pid)});
            return self.ask_one(&m.holder.clone(), q, Wait::Match(m));
        } else {
            m.ask_holder || self.top_bid(&m.holder, &m.pid) >= new
        };
        self.matched(m, yes);
        None
    }

    fn matched(&mut self, m: Match, yes: bool) {
        if yes {
            self.rtm[&m.holder] -= 1;
            self.assign(&m.pid, &m.holder, m.price, "rtm");
        } else {
            self.assign(&m.pid, &m.buyer, m.price, "bid");
        }
    }

    fn bid_question(&self, u: &str, next: i64) -> Value {
        let lot = self.lot.as_ref().expect("a player on the block");
        json!({"kind": "bid", "player": self.lots[&lot.id].row(), "price": lot.price, "leader": lot.leader,
               "next": next, "cap": self.free(u, 1), "advice": self.advice_on(u, &lot.id)})
    }

    // ---------------------------------------------------------------- planner and report

    /// `planner`: team t's best XI now, against the other teams', and what the player on the block would change in it.
    fn planner(&self, t: &str) -> Value {
        let (total, picks) = self.xi_pick(&self.squad[t], None);
        let all = self.teams.iter().map(|u| self.xi(&self.squad[u], None).0);
        let avg = py::sum(all) / self.teams.len() as f64;
        let place = |(slot, x): &(usize, Option<&Lot>)| match x {
            None => json!({"slot": SLOTS[*slot], "open": true, "value": py::round(self.repl[*slot], 1)}),
            Some(x) => json!({"slot": SLOTS[*slot], "id": x.id, "name": x.name, "role": x.role,
                              "value": py::round(x.value, 1), "overseas": x.overseas}),
        };
        let mut change = Value::Null;
        if let Some(x) = self.lot.as_ref().and_then(|l| self.lots.get(&l.id))
            && ["pool", "unsold"].contains(&x.status)
            && self.can_buy(t, x)
        {
            let (t2, p2) = self.xi_pick(&self.squad[t], Some(&x.id));
            let slot = p2
                .iter()
                .find(|(_, p)| p.is_some_and(|p| p.id == x.id))
                .map(|(s, _)| SLOTS[*s]);
            let stays = |p: &Lot| p2.iter().any(|(_, q)| q.is_some_and(|q| q.id == p.id));
            let out = picks
                .iter()
                .filter_map(|(_, p)| *p)
                .find(|p| !stays(p))
                .map(|p| p.name.as_str());
            change = json!({"name": x.name, "gain": py::round(t2 - total, 1), "slot": slot,
                            "replaces": out.or(slot.map(|_| "an open place"))});
        }
        let overseas = picks.iter().filter(|(_, p)| p.is_some_and(|p| p.overseas)).count();
        json!({"xi": picks.iter().map(place).collect::<Vec<_>>(), "total": py::round(total, 1),
               "vs_avg": py::round(total - avg, 1), "open": open_places(&picks), "xi_overseas": overseas,
               "xi_overseas_max": self.xi_overseas, "lot": change})
    }

    /// `needs`: open places in team t's best XI, and overseas places left in the squad.
    fn needs(&self, t: &str) -> Value {
        let mut out = open_places(&self.xi_pick(&self.squad[t], None).1);
        out["os_left"] = (OVERSEAS_MAX as i64 - self.overseas_in(t) as i64).into();
        out
    }

    /// `to_you`: what each player still for sale is worth to the person's team now.
    pub fn to_you(&self) -> Value {
        let Some(u) = self.user.as_ref().filter(|_| !self.done()) else {
            return json!({});
        };
        let rate = self.rates()[u];
        let xs = self.lots.values().filter(|x| ["pool", "unsold"].contains(&x.status));
        Value::Object(xs.map(|x| (x.id.clone(), self.advice(u, x, rate).into())).collect())
    }

    /// `report`: each squad's strength, spend, best and worst buys, and a predicted table for a double round robin.
    pub fn report(&self) -> Value {
        const SIMS: usize = 2000;
        let n = self.teams.len();
        let strength: Vec<f64> = self.teams.iter().map(|t| self.xi(&self.squad[t], None).0).collect();
        let avg = py::sum(strength.iter().copied()) / n as f64;
        let sims = self.scale.map_or(0, |_| SIMS);
        let win = |a: usize, b: usize| match self.scale {
            Some(k) => 1.0 / (1.0 + exp(-(strength[a] - strength[b]) / k)),
            None => 0.5,
        };
        let top = match n {
            5.. => 4,
            3.. => 2,
            _ => 1,
        };
        let mut rng = PyRandom::from_str_seed(&format!("{}|report", self.seed));
        let (mut made, mut first) = (vec![0; n], vec![0; n]);
        let pairs: Vec<(usize, usize, f64)> = (0..n)
            .flat_map(|a| (a + 1..n).map(move |b| (a, b)))
            .map(|(a, b)| (a, b, win(a, b)))
            .collect();
        for _ in 0..sims {
            let mut wins = vec![0.0; n];
            for (a, b, p) in &pairs {
                for _ in 0..2 {
                    wins[if rng.random() < *p { *a } else { *b }] += 1.0;
                }
            }
            let mut order: Vec<(f64, f64, usize)> = (0..n).map(|t| (-wins[t], rng.random(), t)).collect();
            order.sort_by(|x, y| x.0.total_cmp(&y.0).then(x.1.total_cmp(&y.1)));
            first[order[0].2] += 1;
            for o in &order[..top] {
                made[o.2] += 1;
            }
        }
        let by_bid: HashSet<String> = self
            .sales
            .iter()
            .filter(|x| x["how"] == "bid" || x["how"] == "rtm")
            .map(|x| s(&x["id"]))
            .collect();
        let diff = |x: &&Lot| x.est - x.price.unwrap_or(0);
        let deal = |x: &Lot| {
            json!({"name": x.name, "team": x.buyer, "role": x.role, "price": x.price, "est": x.est,
                   "diff": x.est - x.price.unwrap_or(0)})
        };
        let mut teams: Vec<(f64, f64, Value)> = Vec::new();
        for (i, t) in self.teams.iter().enumerate() {
            let sq: Vec<&Lot> = self.squad[t].iter().map(|p| &self.lots[p]).collect();
            let mine: Vec<&Lot> = sq.iter().copied().filter(|x| by_bid.contains(&x.id)).collect();
            let spent =
                |f: &dyn Fn(&Lot) -> bool| sq.iter().filter(|x| f(x)).map(|x| x.price.unwrap_or(0)).sum::<i64>();
            let share = |k: i64| (sims > 0).then(|| py::round_int(100.0 * k as f64 / sims as f64));
            let wins = py::round(py::sum((0..n).filter(|u| *u != i).map(|u| 2.0 * win(i, u))), 1);
            let str1 = py::round(strength[i], 1);
            let row = json!({"team": t, "strength": str1, "vs_avg": py::round(strength[i] - avg, 1),
                "spent": spent(&|_| true), "retained": spent(&|x| x.status == "retained"), "purse": self.purse[t],
                "players": sq.len(), "overseas": sq.iter().filter(|x| x.overseas).count(),
                "wins": (sims > 0).then_some(wins), "games": 2 * (n - 1), "top": share(made[i]),
                "first": share(first[i]), "best": py::max_by_key(mine.iter().copied(), diff).map(deal),
                "dear": py::min_by_key(mine.iter().copied(), diff).map(deal)});
            teams.push((if sims > 0 { wins } else { str1 }, str1, row));
        }
        sort_by_key_f(&mut teams, |r| -r.0);
        let mut order: Vec<usize> = (0..n).collect();
        sort_by_key_f(&mut order, |i| -teams[*i].1);
        for (rank, i) in order.into_iter().enumerate() {
            teams[i].2["rank"] = (rank + 1).into();
        }
        let mut bid: Vec<&Lot> = self
            .lots
            .values()
            .filter(|x| x.status == "sold" && by_bid.contains(&x.id))
            .collect();
        bid.sort_by_key(|x| -diff(x));
        let bargains: Vec<Value> = bid.iter().take(8).map(|x| deal(x)).collect();
        // ties in the order of the lots, both ways
        let mut dear: Vec<&Lot> = self
            .lots
            .values()
            .filter(|x| x.status == "sold" && by_bid.contains(&x.id))
            .collect();
        dear.sort_by_key(|x| diff(x));
        let dearest: Vec<Value> = dear.iter().take(8).map(|x| deal(x)).collect();
        json!({"teams": teams.into_iter().map(|t| t.2).collect::<Vec<_>>(), "top_n": top, "scale": self.scale,
               "bargains": bargains, "dearest": dearest})
    }

    // ---------------------------------------------------------------- output

    /// `team_specs`
    pub fn team_specs(&self) -> Vec<Value> {
        let spec = |t: &String| {
            let squad = &self.squad[t];
            let overseas: Vec<&String> = squad.iter().filter(|i| self.lots[*i].overseas).collect();
            let mut sp = json!({"name": t, "squad": squad, "overseas": overseas, "max_overseas": self.xi_overseas});
            if let Some((y1, y2, mode)) = self.years {
                sp["years"] = json!([y1, y2]);
                sp["years_mode"] = mode.name().into();
            }
            sp
        };
        self.teams.iter().map(spec).collect()
    }

    /// `board`: every squad with its prices.
    pub fn board(&self) -> Value {
        let row = |t: &String, i: &String| {
            let x = &self.lots[i];
            json!({"id": i, "name": x.name, "role": x.role, "price": x.price, "fee": x.fee, "overseas": x.overseas,
                   "retained": self.retained[t].contains(i)})
        };
        let squad = |t: &String| self.squad[t].iter().map(|i| row(t, i)).collect::<Vec<_>>();
        Value::Object(self.teams.iter().map(|t| (t.clone(), squad(t).into())).collect())
    }

    /// `state`: the auction as one user sees it (viewer; default the one user).
    pub fn state(&mut self, viewer: Option<&str>) -> Value {
        if self.done() && self.report.is_none() {
            self.report = Some(self.report()); // the auction is over: worked out once
        }
        let me = viewer
            .or(self.user.as_deref())
            .filter(|u| self.users.iter().any(|x| x == u));
        let lot = self.lot.as_ref().map(|l| {
            json!({"id": l.id, "set": l.set, "price": l.price, "leader": l.leader, "log": l.log,
                   "player": self.lots[&l.id].row(), "user_max": me.and_then(|u| l.user_max.get(u))})
        });
        let sold: Vec<&Value> = self.sales.iter().filter(|x| truthy(x.get("team"))).collect();
        let now = self.lot.as_ref().map(|l| &l.id);
        let coming = self.upcoming();
        let left = coming.len(); // of the current set, with the lot being sold
        let upcoming: Vec<&String> = coming.into_iter().filter(|i| Some(*i) != now).collect();
        let sets: Vec<Value> = self
            .sets
            .iter()
            .map(|(n, ids)| json!({"name": n, "n": ids.len()}))
            .collect();
        let needs: Map<String, Value> = self.teams.iter().map(|t| (t.clone(), self.needs(t))).collect();
        json!({"label": self.label, "fmt": self.fmt.name(), "comp": self.comp, "year": self.year, "teams": self.teams,
               "kind": self.kind, "years": self.years.map(|(y1, y2, _)| [y1, y2]), "user": me, "users": self.users, "phase": self.phase, "done": self.done(),
               "purse": self.purse, "rtm": self.rtm, "squad_min": self.squad_min, "squad_max": SQUAD_MAX,
               "overseas_max": OVERSEAS_MAX, "xi_overseas": self.xi_overseas, "board": self.board(),
               "question": me.and_then(|u| self.questions.get(u)), "lot": lot,
               "user_auto": me.and_then(|u| self.autos[u].as_ref()),
               "waiting": self.questions.keys().filter(|u| Some(u.as_str()) != me).collect::<Vec<_>>(),
               "prev_lot": self.prev_lot.as_ref().map(|l| json!({"id": l.id, "log": l.log})),
               "set_no": self.set_no, "sets": sets, "upcoming": upcoming, "left": left,
               "sales": self.sales.iter().rev().take(12).collect::<Vec<_>>(), "n_sold": sold.len(),
               "spent": sold.iter().map(|x| int(&x["price"])).sum::<i64>(), "news": self.news,
               "has_prev": self.has_prev, "wish": self.wish_of(me), "pause_sets": self.pause_of(me),
               "planner": me.map(|u| self.planner(u)), "needs": needs,
               "report": self.report.as_ref().filter(|_| self.done())})
    }

    /// `_upcoming`: the players of the current set not yet offered.
    fn upcoming(&self) -> Vec<&String> {
        if let Some(again) = &self.again {
            return again.iter().collect();
        }
        let set = usize::try_from(self.set_no).ok().and_then(|n| self.sets.get(n));
        let ids = set.into_iter().flat_map(|(_, ids)| ids);
        ids.filter(|i| self.lots[*i].status == "pool").collect()
    }

    /// `summary`: for the results page: squads with prices, purse left, the top buys.
    pub fn summary(&self) -> Value {
        let mut top: Vec<&Lot> = self.lots.values().filter(|x| x.price.is_some()).collect();
        top.sort_by_key(|x| -x.price.unwrap_or(0));
        let row =
            |x: &&Lot| json!({"name": x.name, "team": x.buyer, "price": x.price, "retained": x.status == "retained"});
        json!({"label": self.label, "user": self.user, "users": self.users, "teams": self.teams,
               "board": self.board(), "purse": self.purse, "top": top.iter().take(15).map(row).collect::<Vec<_>>()})
    }
}

/// How many places of each kind an XI has open.
fn open_places(picks: &[(usize, Option<&Lot>)]) -> Value {
    let open = |k: usize| picks.iter().filter(|(slot, p)| *slot == k && p.is_none()).count();
    json!({"keeper": open(0), "bowler": open(1), "other": open(2)})
}
