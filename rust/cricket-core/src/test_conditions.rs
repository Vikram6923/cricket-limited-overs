//! Test match conditions beyond the pitch (engine/test_conditions.py): whose ground it is, the early decades, overs
//! lost in a day and the home edge.

use crate::conditions::venue_key;
use crate::data::Data;
use crate::py;
use crate::pymath;
use crate::pyrand::PyRandom;
use indexmap::IndexMap;

/// up to this many overs are an early close (bad light, slow over rate); more is rain
const SMALL_LOSS: i64 = 10;
/// the fitted distribution of lost overs is for a 90-over day
const REF_DAY: i64 = 90;
/// the last hour of the last day; a draw may be agreed in it
pub const LAST_HOUR_OVERS: i64 = 15;
/// a timeless Test still going then is left drawn
pub const TIMELESS_DAYS: i64 = 10;

/// `host_of`: the country whose ground this is (None: unknown or neutral).
pub fn host_of(data: &Data, venue: Option<&str>) -> Option<String> {
    let v = venue.filter(|v| !v.is_empty())?;
    data.test_conditions()?.hosts.get(&venue_key(Some(v))).cloned()
}

/// `era_factors`: (runs, wkt, overs in a day) of a year's decade; (1, 1, None) for a covered year.
pub fn era_factors(data: &Data, year: i64) -> (f64, f64, Option<i64>) {
    let Some(t) = data.test_era().filter(|t| year < t.until) else {
        return (1.0, 1.0, None);
    };
    let decade = py::floordiv(year, 10) * 10;
    let away = |k: &String| (k.parse::<i64>().expect("a decade") - decade).abs();
    let d = py::min_by_key(t.decades.iter(), |(k, _)| away(k)).expect("decades").1;
    (d.runs, d.wkt, d.day_overs)
}

/// `home_factors`: (runs, wkt) on the baseline when the home side bats.
pub fn home_factors(data: &Data) -> (f64, f64) {
    let (r, w) = data.test_conditions().map_or((0.0, 0.0), |t| (t.home.runs, t.home.wkt));
    (pymath::exp(r / 2.0), pymath::exp(w / 2.0))
}

/// The overs a day loses.
#[derive(Clone, Debug, PartialEq)]
pub struct Lost {
    /// overs into the day
    pub start: i64,
    pub overs: i64,
    pub why: &'static str,
    pub done: bool,
}

/// `draw_weather`: the days that lose time, and its random stream (for the trace; None when Python makes none).
pub fn draw_weather(
    data: &Data,
    host: Option<&str>,
    seed: i64,
    days: i64,
    day_overs: i64,
) -> (IndexMap<i64, Lost>, Option<PyRandom>) {
    let mut out = IndexMap::new();
    let Some(w) = data.test_conditions().and_then(|t| t.weather.as_ref()) else {
        return (out, None);
    };
    let step = w.step;
    let mut rng = PyRandom::from_int(py::crc32(&format!("test-weather|{seed}")) as i64);
    let share = w
        .wet_share_by_host
        .get(host.unwrap_or(""))
        .copied()
        .unwrap_or(w.wet_share);
    let pmf = if rng.random() < share { &w.wet } else { &w.dry };
    let whole = day_overs as f64;
    for day in 1..=days {
        let (mut u, mut k) = (rng.random(), 0);
        for (i, p) in pmf.iter().enumerate() {
            k = i as i64;
            u -= p;
            if u < 0.0 {
                break;
            }
        }
        let v = rng.random(); // drawn every day, so one day's weather does not move the next's
        let s = rng.random();
        if k == 0 {
            continue;
        }
        let n = if k * step >= REF_DAY {
            k * step
        } else {
            k * step - py::floordiv(step, 2) + (v * step as f64) as i64 // within the grid step
        };
        let n = day_overs.min(1.max(py::round_int((n * day_overs) as f64 / REF_DAY as f64)));
        let lost = if n as f64 <= SMALL_LOSS as f64 * whole / REF_DAY as f64 {
            Lost {
                start: day_overs - n,
                overs: n,
                why: "bad light and a slow over rate",
                done: false,
            }
        } else {
            Lost {
                start: (s * (day_overs - n + 1) as f64) as i64,
                overs: n,
                why: if n >= day_overs { "no play, rain" } else { "rain" },
                done: false,
            }
        };
        out.insert(day, lost);
    }
    (out, Some(rng))
}
