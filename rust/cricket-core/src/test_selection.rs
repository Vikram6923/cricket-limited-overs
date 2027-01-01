//! Learned XI selection for Tests (engine/test_selection.py) and what a Test player is worth (engine/test_value.py).

use crate::captain::Pid;
use crate::data::{BaselineRates, Data, Fmt, Mode, Player};
use crate::py;
use crate::pymath;
use crate::pyrand::PyRandom;
use crate::selection::on_batting;
use crate::tables::Keyed;
use crate::test_captain::{Group, batting_value, group};
use crate::test_tables::Selection;

const FEATURES: [&str; 6] = [
    "value",
    "top_keeper",
    "other_keeper",
    "spinner",
    "spin_x_host",
    "experience",
];
const XI: usize = 11;
/// experience counts at half its fitted weight, as in limited overs
const EXPERIENCE_WEIGHT: f64 = 0.5;
/// a side loses about 16 wickets a Test, so a player is out about one and a half times
const INNINGS: f64 = 1.5;

// ------------------------------------------------------------------------------------------------ worth

/// `is_bowler`: a specialist bowler, as the Test captain groups them.
pub fn is_bowler(p: &Player) -> bool {
    p.rated_bowl && group(p) != Group::Part
}

/// `bowler_batting`: the batting of the average specialist Test bowler as a share of an average player's.
pub fn bowler_batting(data: &Data) -> f64 {
    *data.tests.bowler_batting.get_or_init(|| {
        let (mut num, mut den) = (0.0, 0.0);
        for pid in data.ratings(Fmt::Test).players.keys() {
            let p = data.player(Fmt::Test, pid, None, None, None, Mode::Blend);
            if is_bowler(&p) {
                let balls = p.bowl_balls as f64;
                num += balls * p.bat[0].runs / py::max2(p.bat[0].wkt, 0.2);
                den += balls;
            }
        }
        if den != 0.0 { num / den } else { 1.0 }
    })
}

/// `bowler_place`: runs a match to add to a specialist bowler's batting value, against a bowler's batting.
pub fn bowler_place(data: &Data, base: &BaselineRates) -> f64 {
    INNINGS * (base.runs / py::max2(base.wkt, 1e-6)) * (1.0 - bowler_batting(data))
}

/// `value` / `value_parts`: (batting, bowling) in runs a match above an average player. z: his log indexes shifted by
/// these (bat runs, bat wkt, bowl runs, bowl wkt).
pub fn value(p: &Player, base: &BaselineRates, z: Option<&[f64; 4]>) -> (f64, f64) {
    let shift = |v: f64, i: usize| z.map_or(v, |z| v * pymath::exp(z[i]));
    let par = base.runs / py::max2(base.wkt, 1e-6);
    let (mut bat, mut bowl) = (0.0, 0.0);
    if p.rated_bat {
        let (r, w) = (shift(p.bat[0].runs, 0), shift(p.bat[0].wkt, 1));
        bat = INNINGS * par * (r / py::max2(w, 0.2) - 1.0);
    }
    if p.rated_bowl {
        let (r, w) = (shift(p.bowl[0].runs, 2), shift(p.bowl[0].wkt, 3));
        bowl = 6.0 * p.bowl_overs_per_match * base.runs * (w - r);
    }
    (bat, bowl)
}

// ------------------------------------------------------------------------------------------------ the XI

/// `posterior_sd`: spread of his true log indexes given his data, in the order of `value`'s z.
fn posterior_sd(data: &Data, p: &Player) -> [f64; 4] {
    let t2 = &data.ratings(Fmt::Test).meta.tau2;
    let sd = |side: &str, conf: f64, metric: &str, v: f64| {
        pymath::sqrt(py::max2(1.0 - conf, 0.0) * t2[metric][side]) / py::max2(v, 0.3)
    };
    let (b, w) = (&p.bat[0], &p.bowl[0]);
    [
        sd("bat", p.bat_conf, "runs", b.runs),
        sd("bat", p.bat_conf, "wkt", b.wkt),
        sd("bowl", p.bowl_conf, "runs", w.runs),
        sd("bowl", p.bowl_conf, "wkt", w.wkt),
    ]
}

/// The kinds of player the XI is balanced from.
struct Kinds {
    bowler: Vec<bool>,
    keeper: Vec<bool>,
    spin: Vec<bool>,
}

impl Kinds {
    fn of(ps: &[&Player]) -> Kinds {
        let bowler: Vec<bool> = ps.iter().map(|p| group(p) != Group::Part && !p.keeper).collect();
        let spins = |(p, b): (&&Player, &bool)| *b && p.bowl_type.as_deref() == Some("spin");
        Kinds {
            spin: ps.iter().zip(&bowler).map(spins).collect(),
            keeper: ps.iter().map(|p| p.keeper).collect(),
            bowler,
        }
    }
}

/// `features` and `utilities`: what each squad player adds to an XI.
fn utilities(
    ps: &[&Player],
    k: &Kinds,
    base: &BaselineRates,
    host_spin: f64,
    noise: Option<&[[f64; 4]]>,
    m: &Selection,
) -> Vec<f64> {
    let keepers = (0..ps.len()).filter(|i| k.keeper[*i]);
    // sorted(..., key=-value)[0]: the first of equals
    let top = py::max_by_key(keepers, |i| batting_value(ps[*i]));
    let ex: Vec<f64> = ps.iter().map(|p| pymath::log1p(p.caps as f64)).collect();
    let mu = py::sum(ex.iter().copied()) / ex.len() as f64;
    let flag = |b: bool| f64::from(u8::from(b));
    ps.iter()
        .enumerate()
        .map(|(i, p)| {
            let (bat, bowl) = value(p, base, noise.map(|n| &n[i]));
            let spin = flag(k.spin[i]);
            let row = [
                bat + bowl,
                flag(top == Some(i)),
                flag(p.keeper && top != Some(i)),
                spin,
                spin * host_spin,
                ex[i] - mu,
            ];
            py::sum(m.beta.iter().zip(FEATURES).zip(row).map(|((b, f), x)| {
                let w = if f == "experience" { EXPERIENCE_WEIGHT } else { 1.0 };
                b * w * x
            }))
        })
        .collect()
}

/// `best_xi`: the best XI of the players `idx` under the utilities and the balance: the best keeper, the best bowlers
/// in a mix real sides pick, and the best of the rest.
fn best_xi(u: &[f64], k: &Kinds, idx: &[usize], comp: &Keyed<f64>, mixes: &[[usize; 2]]) -> Vec<usize> {
    let mut order = idx.to_vec();
    crate::captain::sort_by_key_f(&mut order, |i| -u[*i]);
    let keeper = order.iter().copied().find(|i| k.keeper[*i]);
    let pick = |f: &dyn Fn(usize) -> bool| -> Vec<usize> { order.iter().copied().filter(|i| f(*i)).collect() };
    let bowlers = pick(&|i| k.bowler[i]);
    let others = pick(&|i| !k.bowler[i] && Some(i) != keeper);
    let need = XI - usize::from(keeper.is_some());
    let mut best: Option<(Vec<usize>, f64)> = None;
    let mut consider = |picked: Vec<usize>| {
        let j = picked.len();
        let Some(c) = comp.get(j.to_string().as_str()) else {
            return;
        };
        if j > need || need - j > others.len() {
            return;
        }
        let s: Vec<usize> = keeper
            .into_iter()
            .chain(picked)
            .chain(others[..need - j].iter().copied())
            .collect();
        let v = py::sum(s.iter().map(|i| u[*i])) + c;
        if v > best.as_ref().map_or(-1e18, |b| b.1) {
            best = Some((s, v));
        }
    };
    let (pace, spin) = (
        pick(&|i| k.bowler[i] && !k.spin[i]),
        pick(&|i| k.bowler[i] && k.spin[i]),
    );
    for [a, b] in mixes {
        if *a <= pace.len() && *b <= spin.len() {
            consider(pace[..*a].iter().chain(&spin[..*b]).copied().collect());
        }
    }
    if best.is_none() {
        for j in 0..=bowlers.len() {
            let mut take = |v: Vec<usize>| {
                let jj = v.len();
                let Some(c) = comp.get(jj.to_string().as_str()) else {
                    return;
                };
                if jj > need || need - jj > others.len() {
                    return;
                }
                let s: Vec<usize> = keeper
                    .into_iter()
                    .chain(v)
                    .chain(others[..need - jj].iter().copied())
                    .collect();
                let v = py::sum(s.iter().map(|i| u[*i])) + c;
                if v > best.as_ref().map_or(-1e18, |b| b.1) {
                    best = Some((s, v));
                }
            };
            take(bowlers[..j].to_vec());
        }
    }
    best.map_or_else(|| order.iter().copied().take(XI).collect(), |b| b.0)
}

/// How much each player adds to a side anywhere, and the best XI of them (positions in `ps`): a Test career's squads.
/// Without a fitted model, what he is worth and no XI.
pub(crate) fn squad_ranking(data: &Data, ps: &[Player], base: &BaselineRates) -> (Vec<f64>, Vec<usize>) {
    let ps: Vec<&Player> = ps.iter().collect();
    let Some(m) = data.test_selection().filter(|m| m.features == FEATURES) else {
        let worth = |p: &&Player| {
            let (bat, bowl) = value(p, base, None);
            bat + bowl
        };
        return (ps.iter().map(worth).collect(), Vec::new());
    };
    let k = Kinds::of(&ps);
    let u = utilities(&ps, &k, base, 0.0, None, m);
    let idx: Vec<usize> = (0..ps.len()).collect();
    let xi = best_xi(&u, &k, &idx, &m.composition, &m.mixes);
    (u, xi)
}

/// `choose`: the XI from a squad, or None when there is no fitted model. host: the country it is played in;
/// max_overseas: a league's limit on overseas players in the XI.
pub fn choose(
    data: &Data,
    pool: &[Player],
    squad: &[Pid],
    base: &BaselineRates,
    rng: Option<&mut PyRandom>,
    host: Option<&str>,
    max_overseas: Option<i64>,
) -> Option<Vec<Pid>> {
    let m = data.test_selection().filter(|m| m.features == FEATURES)?;
    if squad.len() <= XI {
        return Some(squad.to_vec());
    }
    let believed: Vec<Player> = squad.iter().map(|p| pool[*p].believed().clone()).collect(); // picked on what is thought of them
    let foreign = |i: usize| pool[squad[i]].overseas;
    let noise: Option<Vec<[f64; 4]>> = rng.map(|rng| {
        believed
            .iter()
            .map(|p| posterior_sd(data, p).map(|sd| rng.gauss(0.0, sd)))
            .collect()
    });
    let host_spin = m.host_spin.get(host.unwrap_or("")).copied().unwrap_or(0.0);
    let all: Vec<usize> = (0..squad.len()).collect();
    let s = on_batting(&believed, &all, |men| {
        let ps: Vec<&Player> = men.iter().collect();
        let k = Kinds::of(&ps);
        let u = utilities(&ps, &k, base, host_spin, noise.as_deref(), m);
        let mut idx = all.clone();
        let mut s = best_xi(&u, &k, &idx, &m.composition, &m.mixes);
        while let Some(max) = max_overseas
            && s.iter().filter(|i| foreign(**i)).count() as i64 > max
            && idx.len() > XI
        {
            let worst = py::min_by_key(s.iter().copied().filter(|i| foreign(*i)), |i| u[*i]);
            idx.retain(|i| Some(*i) != worst);
            s = best_xi(&u, &k, &idx, &m.composition, &m.mixes);
        }
        s
    });
    (s.len() == XI).then(|| s.into_iter().map(|i| squad[i]).collect())
}
