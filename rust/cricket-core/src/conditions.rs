//! Match conditions: venue factor, the day's pitch and spin's edge (engine/conditions.py).

use crate::data::{BaselineRates, Data, Fmt};
use crate::py;
use crate::pymath;
use crate::pyrand::PyRandom;
use indexmap::IndexMap;
use serde::Deserialize;
use serde_json::{Map, Value, json};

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

impl Data {
    /// `venue_hosts()`: ground -> the country it stands in (the rain tables can credit a neutral ground to a visiting
    /// side).
    fn venue_hosts(&self) -> &IndexMap<String, String> {
        self.tables.hosts.get_or_init(|| {
            let groups: IndexMap<String, Vec<String>> = Data::must(self.parse("venue_hosts.json"));
            let pairs = |(host, grounds): (String, Vec<String>)| grounds.into_iter().map(move |g| (g, host.clone()));
            groups.into_iter().flat_map(pairs).collect()
        })
    }
}

/// `venue_host`
pub fn venue_host(data: &Data, venue: Option<&str>) -> Option<String> {
    let venue = venue.filter(|v| !v.is_empty())?;
    at_venue(data.venue_hosts(), Some(venue)).cloned()
}

/// Pitches a person can have prepared (`SURFACES`): runs, wickets, spin's wicket edge (log scale) and the report.
pub const SURFACES: [(&str, f64, f64, f64, &str); 6] = [
    ("good", 1.00, 1.00, 0.00, "even bounce and carry"),
    ("flat", 1.08, 0.90, 0.00, "flat and true for batting"),
    ("hard", 1.02, 1.07, -0.14, "hard with extra bounce"),
    ("green", 0.93, 1.13, -0.28, "green with help for seamers"),
    ("dry", 0.97, 1.06, 0.28, "dry with grip for spin"),
    ("slow", 0.91, 1.02, 0.10, "slow with low bounce"),
];

/// `prepared_pitch`: a match's "pitch" argument for one of them.
pub fn prepared_pitch(kind: &str) -> Option<Value> {
    let (_, runs, wkt, edge, report) = SURFACES.iter().find(|s| s.0 == kind)?;
    Some(json!({"runs": runs, "wkt": wkt, "kind": kind, "report": report,
                "spin": {"runs": -edge / 3.0, "wkt": edge}}))
}

/// The pitch of a match when the caller fixes it; a prepared one has a kind, a report and spin's edge.
#[derive(Clone, Debug, Deserialize)]
pub struct PitchSpec {
    pub runs: f64,
    pub wkt: f64,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub report: Option<String>,
    #[serde(default)]
    pub spin: Option<SpinEdge>,
}

#[derive(Clone, Copy, Debug, Deserialize)]
pub struct SpinEdge {
    pub runs: f64,
    pub wkt: f64,
}

impl PitchSpec {
    /// A prepared pitch is said in the match's conditions.
    pub(crate) fn tell(&self, conditions: &mut Value) {
        if let Some(kind) = &self.kind {
            conditions["pitch_kind"] = kind.as_str().into();
            conditions["report"] = self.report.clone().into();
        }
    }
}

/// `live_ground`: the numbers behind the pitch report, for the 3D view.
pub(crate) fn live_ground(data: &Data, c: &Value) -> Value {
    let mut out = Map::new();
    for k in [
        "venue_known",
        "venue_runs",
        "venue_wkt",
        "pitch_runs",
        "pitch_wkt",
        "spin_edge",
    ] {
        out.insert(k.into(), c[k].clone());
    }
    if let Some(host) = venue_host(data, c["venue"].as_str()) {
        out.insert("country".into(), host.into());
    }
    if let Some(kind) = c.get("pitch_kind") {
        out.insert("pitch_kind".into(), kind.clone());
    }
    out.into()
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
