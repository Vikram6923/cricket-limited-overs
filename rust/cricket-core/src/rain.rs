//! Rain interruptions, DLS resources and targets, and bowlers' quotas (engine/rain.py).

use crate::data::{Data, Fmt};
use crate::py;
use crate::pymath;
use crate::pyrand::PyRandom;
use crate::situation::Situation;
use crate::tables::Dls as Table;
use indexmap::IndexMap;

/// Fewest overs a side must face for a result (`MIN_OVERS`).
pub fn min_overs(fmt: Fmt) -> i64 {
    match fmt {
        Fmt::Odi => 20,
        _ => 5,
    }
}

/// `quota`: most overs one bowler may bowl, a fifth of the innings rounded up.
pub fn quota(max_overs: i64) -> i64 {
    1.max((max_overs + 4).div_euclid(5))
}

/// `DLS`.
pub struct Dls<'d> {
    n: i64,
    g: f64,
    p: Option<&'d Table>,
    z_full: f64,
    pub r1: Option<f64>,
    pub r2: Option<f64>,
}

impl<'d> Dls<'d> {
    pub fn new(sit: &Situation<'d>, table: Option<&'d Table>) -> Dls<'d> {
        let n = sit.fmt.overs().expect("a limited-overs format") * 6;
        let mut d = Dls {
            n,
            g: sit.scale,
            p: table,
            z_full: 0.0,
            r1: None,
            r2: None,
        };
        if d.p.is_some() {
            d.z_full = d.z(n as f64 / 6.0, 0);
        }
        d
    }

    fn z(&self, u: f64, w: i64) -> f64 {
        let p = self.p.expect("a DLS table");
        let f = p.f[w as usize];
        p.z0 * f * (1.0 - pymath::exp(-p.b * u / f))
    }

    /// `res`: resources with `balls_left` and `wk` wickets down.
    pub fn res(&self, sit: &Situation, balls_left: i64, wk: i64) -> f64 {
        if balls_left <= 0 || wk >= 10 {
            return 0.0;
        }
        if self.p.is_some() {
            return self.z(balls_left.min(self.n) as f64 / 6.0, wk) / self.z_full;
        }
        sit.par_frac(self.n - balls_left.min(self.n), wk)
    }

    pub fn par(&self, s: i64, r2: f64) -> f64 {
        let r1 = self.r1.expect("R1 set");
        if r2 <= r1 {
            return s as f64 * r2 / r1;
        }
        s as f64 + self.g * (r2 - r1)
    }

    pub fn target(&self, s: i64) -> i64 {
        self.par(s, self.r2.expect("R2 set")).floor() as i64 + 1
    }
}

/// A real match's rain profile, replayed as shares of the scheduled overs (o2, start, stop1, stop2, cut1), plus "u":
/// where in the chase a reduction happens.
pub type Profile = IndexMap<String, f64>;

/// `country`: where the match is played, for its rain record.
fn country(data: &Data, fmt: Fmt, venue: Option<&str>, comp: Option<&str>) -> Option<String> {
    let t = data.rain(fmt)?;
    if let Some(c) = comp.and_then(|c| t.league_home.get(c)) {
        return Some(c.clone());
    }
    let first = venue.unwrap_or("").split(',').next().unwrap_or("");
    t.venue_country.get(first).cloned()
}

/// `sample`: a rain profile for this match, or None if it stays dry; with the match's rain stream (made even when
/// it stays dry, as Python makes it).
pub fn sample(
    data: &Data,
    fmt: Fmt,
    venue: Option<&str>,
    comp: Option<&str>,
    seed: i64,
) -> (Option<Profile>, PyRandom) {
    let mut rng = PyRandom::from_int(py::crc32(&format!("rain|{seed}")) as i64);
    let Some(t) = data.rain(fmt) else {
        return (None, rng);
    };
    let key = country(data, fmt, venue, comp).unwrap_or_default();
    let Some(c) = t.countries.get(&key).or_else(|| t.countries.get("all")) else {
        return (None, rng);
    };
    if rng.random() >= c.p {
        return (None, rng);
    }
    let mut p = rng.choice(&c.profiles).expect("profiles").clone();
    p.insert("u".into(), rng.random());
    (Some(p), rng)
}

/// `cloud_build`: how dark it has become, over the last three overs before a shower, counted in legal balls.
pub(crate) fn cloud_build(balls: i64) -> f64 {
    if (1..=18).contains(&balls) {
        py::round((19 - balls) as f64 / 18.0, 4)
    } else {
        0.0
    }
}

/// `approaching`: `cloud_build` before this match's next stoppage. limit: the innings' overs now; chase_limit: what the
/// chase is finally reduced to (`rain_check` stops play before an over).
pub(crate) fn approaching(p: &Profile, fmt: Fmt, innings: i64, legal: i64, limit: i64, chase_limit: i64) -> f64 {
    if p.is_empty() || ![1, 2].contains(&innings) {
        return 0.0;
    }
    let sched = fmt.overs().expect("a limited-overs format") as f64;
    let get = |k: &str| p.get(k).copied();
    let over = |share: f64, of: i64| (share * of as f64) as i64;
    if innings == 1 {
        if let Some(end) = get("stop1").or_else(|| get("cut1")) {
            let at = if end < 1.0 { (end * sched) as i64 } else { limit };
            return if at <= limit { cloud_build(at * 6 - legal) } else { 0.0 };
        }
        if let Some(o2) = get("o2") {
            let reduced = limit.min(min_overs(fmt).max(py::round_int(o2 * sched)));
            if reduced < limit && over(p["u"], reduced) == 0 {
                return cloud_build(limit * 6 - legal);
            }
        } else if let Some(stop2) = get("stop2")
            && over(stop2, limit) == 0
        {
            return cloud_build(limit * 6 - legal);
        }
        return 0.0;
    }
    let reduction = match get("o2") {
        Some(_) => 1.max(over(get("u").unwrap_or(0.0), chase_limit)),
        None => 0,
    };
    if reduction != 0 && limit > chase_limit {
        return cloud_build(reduction * 6 - legal);
    }
    if let Some(stop2) = get("stop2") {
        let at = over(stop2, chase_limit).max(reduction);
        if at < limit {
            return cloud_build(at * 6 - legal);
        }
    }
    0.0
}
