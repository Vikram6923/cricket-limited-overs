//! Match conditions: venue factor, the day's pitch and spin's edge (engine/conditions.py).

use crate::data::{BaselineRates, Data, Fmt};
use crate::py;
use crate::pymath;
use crate::pyrand::PyRandom;
use indexmap::IndexMap;

/// `venue_key`: 'M.Chinnaswamy Stadium, Bengaluru' -> 'm chinnaswamy stadium'.
pub fn venue_key(name: Option<&str>) -> String {
    let first = name.unwrap_or("").split(',').next().unwrap_or("").to_lowercase();
    let cleaned: String = first
        .chars()
        .map(|c| {
            if c.is_ascii_lowercase() || c.is_ascii_digit() {
                c
            } else {
                ' '
            }
        })
        .collect();
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Cricsheet renamed many grounds in late 2026. The fitted tables (venues, spin, toss) still have the names they were fitted
/// with, the seasons built since have the new ones: new key -> the old keys, most used first (`OLD_NAMES`).
const OLD_NAMES: [(&str, &[&str]); 30] = [
    (
        "the county ground",
        &[
            "county ground",
            "the cooper associates county ground",
            "the kent county cricket ground",
        ],
    ),
    ("new road", &["county ground"]),
    ("the oval", &["kennington oval"]),
    ("wanderers stadium", &["the wanderers stadium", "new wanderers stadium"]),
    (
        "waca",
        &["western australia cricket association ground", "w a c a ground"],
    ),
    ("marvel stadium", &["docklands stadium"]),
    ("etihad stadium", &["docklands stadium"]),
    ("telstra dome", &["docklands stadium"]),
    ("metricon stadium", &["carrara oval"]),
    ("heritage bank stadium", &["carrara oval"]),
    ("people first stadium", &["carrara oval"]),
    ("anz stadium", &["stadium australia"]),
    ("engie stadium", &["sydney showground stadium"]),
    ("cazalys stadium", &["cazaly s stadium"]),
    ("marrara cricket ground", &["marrara stadium"]),
    ("national bank cricket arena", &["national stadium"]),
    ("chittagong stadium", &["ma aziz stadium"]),
    ("malahide cricket ground", &["the village", "malahide"]),
    ("clontarf cricket club ground", &["castle avenue"]),
    ("niranjan shah stadium", &["saurashtra cricket association stadium"]),
    ("hnry stadium", &["sky stadium"]),
    ("p saravanamuttu stadium", &["p sara oval"]),
    ("queenstown events centre", &["john davies oval"]),
    ("vanuatu cricket ground", &["independence park"]),
    ("sheikh zayed stadium nursery 1", &["tolerance oval"]),
    ("sheikh zayed stadium nursery 2", &["tolerance oval"]),
    (
        "university of dar es salaam ground 1",
        &["university of dar es salaam ground"],
    ),
    (
        "andhra cricket association visakhapatnam district cricket association stadium",
        &["dr y s rajasekhara reddy aca vdca cricket stadium"],
    ),
    ("jb marks oval", &["senwes park", "sedgars park"]),
    ("north west cricket stadium", &["sedgars park"]),
];

/// `at_venue`: a ground's entry in a fitted table, under its name or an older one.
pub fn at_venue<'t, T>(table: &'t IndexMap<String, T>, venue: Option<&str>) -> Option<&'t T> {
    let key = venue_key(venue);
    let old = OLD_NAMES
        .iter()
        .find(|(new, _)| *new == key)
        .map_or(&[][..], |(_, old)| old);
    table.get(&key).or_else(|| old.iter().find_map(|name| table.get(*name)))
}

/// `venue_factor`.
#[derive(Clone, Debug, PartialEq)]
pub struct VenueFactor {
    pub runs: f64,
    pub wkt: f64,
    pub known: bool,
    pub name: Option<String>,
}

pub fn venue_factor(data: &Data, fmt: Fmt, venue: Option<&str>) -> VenueFactor {
    let v = data.venues(fmt).and_then(|t| at_venue(&t.venues, venue));
    match v {
        Some(v) => VenueFactor {
            runs: v.runs,
            wkt: v.wkt,
            known: true,
            name: Some(v.name.clone()),
        },
        None => VenueFactor {
            runs: 1.0,
            wkt: 1.0,
            known: false,
            name: venue.map(str::to_string),
        },
    }
}

/// The competitions whose matches draw a pitch of the day (`PITCH_COMPS`).
pub const PITCH_COMPS: [&str; 6] = ["t20i_full", "t20i", "odi_full", "odi", "test_full", "test"];

/// `draw_pitch`: (runs, wkt) factors of the day's pitch, from the match stream.
pub fn draw_pitch(data: &Data, fmt: Fmt, rng: &mut PyRandom, comp: Option<&str>) -> (f64, f64) {
    if !comp.is_some_and(|c| PITCH_COMPS.contains(&c)) {
        return (1.0, 1.0);
    }
    let t = data.venues(fmt);
    let p = t.and_then(|t| t.pitch_by_comp.get(comp.unwrap_or("")).or(Some(&t.pitch)));
    let (sr, sw, c) = p.map_or((0.0, 0.0, 0.0), |p| (p.sd_runs, p.sd_wkt, p.corr));
    let z1 = rng.gauss(0.0, 1.0);
    let z2 = rng.gauss(0.0, 1.0);
    (
        pymath::exp(sr * z1),
        pymath::exp(sw * (c * z1 + pymath::sqrt(py::max2(1.0 - c * c, 0.0)) * z2)),
    )
}

/// `pitch_report`: one line for the match report.
pub fn pitch_report(runs: f64, wkt: f64) -> &'static str {
    if runs > 1.08 && wkt < 0.95 {
        "a batting paradise"
    } else if runs > 1.04 {
        "a good batting pitch"
    } else if runs < 0.92 && wkt > 1.05 {
        "a difficult pitch for batting"
    } else if runs < 0.96 {
        "a slow, low-scoring surface"
    } else if wkt > 1.06 {
        "a lively pitch that helped the bowlers"
    } else {
        "a fair pitch"
    }
}

/// `spin_edge`: spin's (runs, wkt) edge over pace in this match (log scale), the ground's plus the day's, from its
/// own stream (returned for the trace; None when there is no table and Python makes no stream).
pub fn spin_edge(data: &Data, fmt: Fmt, venue: Option<&str>, seed: i64) -> (f64, f64, Option<PyRandom>) {
    let Some(t) = data.spin(fmt) else {
        return (0.0, 0.0, None);
    };
    let mut rng = PyRandom::from_int(py::crc32(&format!("spin|{seed}")) as i64);
    let v = at_venue(&t.venues, venue);
    let g = &t.overall;
    let runs = v.map_or(0.0, |v| v.runs - g.runs) + rng.gauss(0.0, t.day.sd_runs);
    let wkt = v.map_or(0.0, |v| v.wkt - g.wkt) + rng.gauss(0.0, t.day.sd_wkt);
    (runs, wkt, Some(rng))
}

/// `spin_report`.
pub fn spin_report(runs: f64, wkt: f64) -> Option<&'static str> {
    if wkt > 0.2 || wkt - runs > 0.25 {
        Some("it turned")
    } else if wkt < -0.2 || wkt - runs < -0.25 {
        Some("it helped the seamers")
    } else {
        None
    }
}

/// `by_type`: baselines for (spin, pace) deliveries, so the match's overall level is unchanged.
pub fn by_type(
    data: &Data,
    base: &[BaselineRates],
    edge: (f64, f64),
    fmt: Fmt,
) -> (Vec<BaselineRates>, Vec<BaselineRates>) {
    let t = data.spin(fmt);
    let share = t.map_or(0.4, |t| t.spin_share);
    let (sd_runs, sd_wkt) = t.map_or((0.0, 0.0), |t| (t.day.sd_runs, t.day.sd_wkt));
    let scaled = |w: f64| -> Vec<BaselineRates> {
        // minus half the day's variance: the day's draw then leaves each type's average rate unchanged
        let fr = pymath::exp(edge.0 * w - 0.5 * pymath::pow(sd_runs * w, 2.0));
        let fw = pymath::exp(edge.1 * w - 0.5 * pymath::pow(sd_wkt * w, 2.0));
        base.iter()
            .map(|b| BaselineRates {
                runs: b.runs * fr,
                four: b.four * fr,
                six: b.six * fr,
                wkt: b.wkt * fw,
                ..*b
            })
            .collect()
    };
    (scaled(1.0 - share), scaled(-share))
}

/// `apply`: the baseline with the match conditions folded in.
pub fn apply(base: &[BaselineRates], runs: f64, wkt: f64) -> Vec<BaselineRates> {
    base.iter()
        .map(|b| BaselineRates {
            runs: b.runs * runs,
            four: b.four * runs,
            six: b.six * runs,
            wkt: b.wkt * wkt,
            ..*b
        })
        .collect()
}
