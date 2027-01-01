//! The rope at real grounds (engine/boundaries.py): how far a hit a person plays, or concedes as the bowler, must carry, and
//! what a longer or shorter boundary makes of it. Distances in metres from mid-pitch, most of them estimates from published
//! ground guides.

use crate::ballmodel::{HandBall, Outcome, winning_delivery};
use crate::conditions::venue_key;
use crate::py;
use crate::pymath;
use crate::situation::Stroke;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::OnceLock;

/// The rope of the scoring model, and the middle of the pitch measured from the batter's stumps (engine/ballphys.py).
const ROPE: f64 = 65.0;
const CENTRE_Z: f64 = -20.12 / 2.0;
/// Where the ball leaves the bat (`CONTACT`).
const CONTACT: (f64, f64) = (0.0, -1.05);

/// `PROFILES`: left, right and straight, by the ground's names (older ones too).
const PROFILES: [(&str, [f64; 3]); 99] = [
    ("Adelaide Oval", [63.0, 63.0, 82.0]),
    ("Melbourne Cricket Ground", [75.0, 75.0, 65.0]),
    ("Sydney Cricket Ground", [68.0, 68.0, 77.5]),
    ("Hagley Oval", [66.0, 66.0, 70.0]),
    ("Basin Reserve", [65.0, 65.0, 68.0]),
    ("Lord's|Lord's Cricket Ground", [63.0, 63.0, 72.0]),
    ("Newlands|Newlands Cricket Ground", [65.0, 65.0, 72.0]),
    ("Galle International Stadium", [65.0, 65.0, 72.0]),
    (
        "Himachal Pradesh Cricket Association Stadium|HPCA Stadium",
        [63.0, 65.0, 72.0],
    ),
    ("Narendra Modi Stadium", [61.0, 67.0, 73.0]),
    (
        "Dubai International Cricket Stadium|Dubai International Stadium",
        [62.0, 74.0, 82.0],
    ),
    ("Warner Park|Warner Park Sporting Complex", [58.0, 58.0, 63.0]),
    (
        "Shere Bangla National Stadium|Sher e Bangla National Stadium",
        [65.0, 65.0, 70.0],
    ),
    ("National Stadium|National Bank Cricket Arena", [66.0, 66.0, 72.0]),
    (
        "Rajiv Gandhi International Stadium|Rajiv Gandhi International Cricket Stadium",
        [68.0, 68.0, 74.0],
    ),
    ("M Chinnaswamy Stadium", [61.0, 61.0, 68.0]),
    ("Grange Cricket Club Ground|The Grange Club", [60.0, 60.0, 63.0]),
    ("The Oval|Kennington Oval", [68.0, 68.0, 76.0]),
    ("Moosa Cricket Stadium", [67.0, 67.0, 72.0]),
    ("Bay Oval", [65.0, 65.0, 71.0]),
    ("Seddon Park", [62.0, 62.0, 67.0]),
    ("University Oval", [60.0, 60.0, 70.0]),
    ("Saxton Oval", [62.0, 62.0, 66.0]),
    ("John Davies Oval|Queenstown Events Centre", [62.0, 62.0, 66.0]),
    ("Eden Gardens", [67.0, 67.0, 71.0]),
    ("Rawalpindi Cricket Stadium", [64.0, 64.0, 70.0]),
    (
        "Al Amerat Cricket Ground Oman Cricket (Ministry Turf 1)",
        [62.0, 62.0, 67.0],
    ),
    ("Sabina Park", [63.0, 63.0, 68.0]),
    ("Grand Prairie Stadium", [62.0, 62.0, 68.0]),
    ("Queens Sports Club", [65.0, 65.0, 70.0]),
    ("Tribhuvan University International Cricket Ground", [63.0, 63.0, 68.0]),
    ("The Village|Malahide Cricket Club Ground", [62.0, 62.0, 68.0]),
    ("Wankhede Stadium", [65.0, 65.0, 70.0]),
    ("Kabul International Cricket Stadium", [62.0, 62.0, 66.0]),
    ("Harare Sports Club", [66.0, 66.0, 71.0]),
    ("Gaddafi Stadium", [68.0, 68.0, 73.0]),
    ("R Premadasa Stadium", [67.0, 67.0, 73.0]),
    ("Kensington Oval", [66.0, 66.0, 70.0]),
    ("Providence Stadium|Guyana National Stadium", [66.0, 66.0, 73.0]),
    ("Sheikh Zayed Stadium|Zayed Cricket Stadium", [70.0, 70.0, 75.0]),
    ("Bayuemas Oval", [78.0, 78.0, 73.0]),
    ("Wanderers Cricket Ground", [60.0, 60.0, 64.0]),
    ("SuperSport Park", [66.0, 66.0, 72.0]),
    ("Maharashtra Cricket Association Stadium", [67.0, 67.0, 73.0]),
    ("Amini Park", [68.0, 68.0, 81.0]),
    (
        "Gahanga International Cricket Stadium|Gahanga International Cricket Stadium Rwanda",
        [62.0, 62.0, 66.0],
    ),
    ("Sano International Cricket Ground", [67.0, 67.0, 66.0]),
    (
        "Maple Leaf North-West Ground|Maple Leaf Cricket Club",
        [60.0, 60.0, 64.0],
    ),
    ("Gymkhana Club Ground|Nairobi Gymkhana Club", [62.0, 62.0, 66.0]),
    ("West End Park International Cricket Stadium", [68.0, 68.0, 72.0]),
    ("Mission Road Ground", [66.0, 66.0, 57.0]),
    ("Terdthai Cricket Ground", [76.0, 76.0, 75.0]),
    (
        "Sharjah Cricket Stadium|Sharjah Cricket Association Stadium",
        [60.0, 60.0, 66.0],
    ),
    ("Edgbaston", [63.0, 63.0, 70.0]),
    ("Trent Bridge", [62.0, 62.0, 69.0]),
    ("Headingley", [64.0, 64.0, 68.0]),
    ("The Gabba|Brisbane Cricket Ground", [69.0, 69.0, 76.0]),
    ("Perth Stadium|Optus Stadium", [65.0, 65.0, 78.0]),
    ("Bellerive Oval", [62.0, 62.0, 75.0]),
    ("Eden Park", [65.0, 65.0, 55.0]),
    ("MA Chidambaram Stadium|M A Chidambaram Stadium", [67.0, 67.0, 73.0]),
    ("Arun Jaitley Stadium|Feroz Shah Kotla", [62.0, 62.0, 68.0]),
    (
        "Wanderers Stadium|The Wanderers Stadium|New Wanderers Stadium",
        [64.0, 64.0, 70.0],
    ),
    ("Kingsmead", [64.0, 64.0, 70.0]),
    ("Pallekele International Cricket Stadium", [66.0, 66.0, 74.0]),
    ("Sophia Gardens", [71.0, 71.0, 62.0]),
    ("Zahur Ahmed Chowdhury Stadium", [64.0, 64.0, 69.0]),
    ("The Rose Bowl|The Ageas Bowl|Utilita Bowl", [68.0, 68.0, 75.0]),
    ("Sylhet International Cricket Stadium", [65.0, 65.0, 70.0]),
    ("Old Trafford|Emirates Old Trafford", [65.0, 65.0, 73.0]),
    ("Grace Road", [70.0, 70.0, 72.0]),
    (
        "Docklands Stadium|Marvel Stadium|Etihad Stadium|Telstra Dome",
        [62.0, 62.0, 75.0],
    ),
    (
        "The Cooper Associates County Ground|The County Ground Taunton",
        [61.0, 61.0, 63.0],
    ),
    ("St Lawrence Ground", [62.0, 62.0, 66.0]),
    (
        "Daren Sammy National Cricket Stadium|Beausejour Stadium",
        [66.0, 66.0, 72.0],
    ),
    ("Brian Lara Stadium|Brian Lara Cricket Academy", [68.0, 68.0, 73.0]),
    ("Holkar Cricket Stadium", [59.0, 59.0, 68.0]),
    (
        "Saurashtra Cricket Association Stadium|Niranjan Shah Stadium",
        [66.0, 66.0, 71.0],
    ),
    (
        "Punjab Cricket Association IS Bindra Stadium|Punjab Cricket Association Stadium",
        [70.0, 70.0, 75.0],
    ),
    ("Mahinda Rajapaksa International Cricket Stadium", [72.0, 72.0, 76.0]),
    (
        "Central Broward Regional Park Stadium Turf Ground|Central Broward Park",
        [63.0, 63.0, 69.0],
    ),
    ("Barabati Stadium", [65.0, 65.0, 70.0]),
    ("Sydney Showground Stadium|ENGIE Stadium", [62.0, 62.0, 70.0]),
    ("Sir Vivian Richards Stadium", [68.0, 68.0, 73.0]),
    ("JSCA International Stadium Complex", [68.0, 68.0, 73.0]),
    ("Multan Cricket Stadium", [68.0, 68.0, 74.0]),
    ("Buffalo Park", [64.0, 64.0, 68.0]),
    ("McLean Park", [60.0, 60.0, 73.0]),
    (
        "Wellington Regional Stadium|Sky Stadium|Westpac Stadium",
        [63.0, 63.0, 65.0],
    ),
    ("Rangiri Dambulla International Stadium", [68.0, 68.0, 74.0]),
    ("Windsor Park", [65.0, 65.0, 70.0]),
    ("Arnos Vale Ground", [62.0, 62.0, 68.0]),
    ("Coolidge Cricket Ground", [62.0, 62.0, 66.0]),
    ("National Cricket Stadium", [64.0, 64.0, 70.0]),
    ("Queen's Park Oval", [67.0, 67.0, 74.0]),
    ("ICC Academy|ICC Academy Ground", [62.0, 62.0, 68.0]),
    ("Riverside Ground|Riverside Stadium", [66.0, 66.0, 71.0]),
    ("Sawai Mansingh Stadium", [68.0, 68.0, 68.0]),
    (
        "Bharat Ratna Shri Atal Bihari Vajpayee Ekana Cricket Stadium|Ekana Cricket Stadium",
        [76.0, 76.0, 75.0],
    ),
];

fn profiles() -> &'static [(String, [f64; 3])] {
    static ALL: OnceLock<Vec<(String, [f64; 3])>> = OnceLock::new();
    ALL.get_or_init(|| {
        let mut out: Vec<(String, [f64; 3])> = Vec::new();
        for (names, dims) in PROFILES {
            for alias in names.split('|') {
                let key = venue_key(Some(alias));
                match out.iter_mut().find(|x| x.0 == key) {
                    Some(x) => x.1 = dims,
                    None => out.push((key, dims)),
                }
            }
        }
        out
    })
}

/// A whole number of metres is an int in Python.
fn metres(x: f64) -> Value {
    if x.fract() == 0.0 { json!(x as i64) } else { json!(x) }
}

/// Every ground's rope, by its key (`PROFILES`), for the page.
pub fn all() -> Value {
    let dims = |d: &[f64; 3]| Value::from(d.iter().map(|x| metres(*x)).collect::<Vec<_>>());
    Value::Object(
        profiles()
            .iter()
            .map(|(k, d)| (k.clone(), dims(d)))
            .collect::<Map<_, _>>(),
    )
}

/// `Oval` (engine/ballphys.py): an ellipse along the pitch, moved sideways where one square boundary is longer.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Oval {
    dims: [f64; 3],
    cx: f64,
    rx: f64,
    rz: f64,
}

impl Oval {
    fn new(dims: [f64; 3]) -> Oval {
        let [left, right, straight] = dims;
        let cx = (right - left) / 2.0;
        let rx = (right + left) / 2.0;
        // the straight line runs through x = 0, not the centre of the ellipse
        let off = cx / rx;
        let rz = straight / pymath::sqrt(1.0 - off * off);
        Oval { dims, cx, rx, rz }
    }

    /// `to_rope`: from the bat to the rope at an angle (degrees, 0 = straight, + = off side).
    fn to_rope(self, angle: f64, hand: f64) -> f64 {
        let a = pymath::radians(angle);
        let (x, z) = ((CONTACT.0 - self.cx) / self.rx, (CONTACT.1 - CENTRE_Z) / self.rz);
        let (u, v) = (pymath::sin(a) * hand / self.rx, -pymath::cos(a) / self.rz);
        let (b, d) = (x * u + z * v, u * u + v * v);
        (pymath::sqrt(py::max2(0.0, b * b + d * (1.0 - x * x - z * z))) - b) / d
    }

    pub fn dims(&self) -> Value {
        self.dims.iter().map(|x| metres(*x)).collect::<Vec<_>>().into()
    }

    /// `delta_bounds`: the least and the most its rope can differ from the scoring model's, whatever the angle.
    fn delta_bounds(&self) -> (f64, f64) {
        let offset = self.cx.abs();
        let lo = py::min2(self.rx, self.rz) - offset;
        let hi = py::max2(self.rx, self.rz) + offset;
        let z = CONTACT.1 - CENTRE_Z;
        let zz = z * z;
        let at = pymath::sqrt(ROPE * ROPE - zz);
        (
            py::min2(lo - ROPE, pymath::sqrt(lo * lo - zz) - at) - 0.00001,
            py::max2(hi - ROPE, pymath::sqrt(hi * hi - zz) - at) + 0.00001,
        )
    }

    /// `distance_change`: the extra metres to the rope along the shot, against the scoring model's.
    fn distance_change(&self, angle: f64, hand: f64) -> f64 {
        let standard = Oval::new([ROPE; 3]);
        py::round(self.to_rope(angle, hand) - standard.to_rope(angle, hand), 5)
    }
}

/// `oval`: a ground's rope, if it is known.
pub(crate) fn oval(venue: Option<&str>) -> Option<Oval> {
    static BY_KEY: OnceLock<HashMap<&'static str, [f64; 3]>> = OnceLock::new();
    let by_key = BY_KEY.get_or_init(|| profiles().iter().map(|(k, d)| (k.as_str(), *d)).collect());
    by_key.get(venue_key(venue).as_str()).copied().map(Oval::new)
}

fn divmod(x: f64, by: f64) -> (f64, f64) {
    (py::floordiv_f(x, by), py::modulo_f(x, by))
}

/// What a hit becomes on this ground.
#[derive(Clone, Copy)]
enum Score {
    Runs(i64),
    Caught,
}

/// `limits`: how far past the scoring model's rope the ball carries (negative: short of it), and what it scores on a nearer
/// and on a longer boundary. The model gives a score, not a distance, so the distance is where its draw fell within the
/// score's share.
fn limits(o: &Outcome, loft: bool, protected: bool) -> (f64, Score, Score) {
    let u = o.fraction;
    if o.bat_runs == 6 {
        // the draw is split, so the carry does not depend on the chance of a catch
        let (chance, carry) = divmod(u * 8.0, 1.0);
        let far = if chance == 0.0 && !protected {
            Score::Caught
        } else {
            Score::Runs(4)
        };
        return (36.0 * carry, Score::Runs(6), far);
    }
    if o.bat_runs == 4 {
        if loft && u < 0.45 {
            return (-18.0 * (u / 0.45), Score::Runs(6), Score::Runs(4));
        }
        let v = if loft { (u - 0.45) / 0.55 } else { u };
        return (48.0 * v, Score::Runs(4), Score::Runs(2));
    }
    let most = if o.bat_runs == 3 { 32.0 } else { 60.0 };
    (-most * u, Score::Runs(4), Score::Runs(o.bat_runs))
}

/// The ball being played: where, and what the chase still allows.
pub(crate) struct Live<'a> {
    pub venue: Option<&'a str>,
    /// runs still needed in a chase
    pub needed: Option<i64>,
    pub free_hit: bool,
    pub left_handed: bool,
}

/// A ball worked out before its shot is played: one result, or one for a near and one for a far rope.
pub(crate) enum Ahead {
    One(Outcome),
    /// (the extra distance it reaches, near, far)
    Two(f64, Outcome, Outcome),
}

impl Live<'_> {
    fn finish(&self, o: Outcome) -> Outcome {
        self.needed.map_or(o, |n| winning_delivery(o, n))
    }

    fn scored(&self, o: Outcome, s: Score) -> Outcome {
        self.finish(match s {
            Score::Runs(r) if r == o.bat_runs => o,
            Score::Runs(r) => Outcome {
                bat_runs: r,
                ran: if r < 4 { r } else { 0 },
                ..o
            },
            Score::Caught => Outcome {
                bat_runs: 0,
                ran: 0,
                wicket: "caught_fielder",
                ..o
            },
        })
    }

    fn rope(&self, o: &Outcome, shot: Option<&Stroke>) -> Option<Oval> {
        if !o.wicket.is_empty() || ![2, 3, 4, 6].contains(&o.bat_runs) {
            return None;
        }
        if shot.is_some_and(|s| s.contact != Some("middle") || !["ground", "loft"].contains(&s.intent)) {
            return None;
        }
        oval(self.venue)
    }

    fn limits(&self, o: &Outcome, loft: bool) -> (f64, Score, Score) {
        limits(o, loft, self.free_hit || o.extra == "nb")
    }

    /// `settle`: a ball as it stands on this ground: a shot a person played (with its angle), or a ball bowled by hand.
    pub fn settle(&self, mut o: Outcome, shot: Option<(&Stroke, Option<f64>)>, bowled: Option<&HandBall>) -> Outcome {
        let Some(field) = (shot.is_some() || bowled.is_some())
            .then(|| self.rope(&o, shot.map(|s| s.0)))
            .flatten()
        else {
            return self.finish(o);
        };
        let (angle, loft) = match (shot, bowled) {
            (Some((s, Some(angle))), _) => (angle, s.intent == "loft"),
            (None, Some(b)) => {
                // short balls go squarer, full ones straighter: other digits of the same draw say how far
                let (sector, fraction) = divmod(o.fraction * 100.0, 1.0);
                let spread = if b.y >= 7.0 { 95.0 } else { 52.0 };
                let angle = py::round((sector - 49.5) * spread / 50.0 + 36.0 * b.line, 1);
                o.direction = Some(angle);
                o.fraction = fraction;
                (angle, o.bat_runs == 6)
            }
            _ => return self.finish(o),
        };
        let (limit, near, far) = self.limits(&o, loft);
        let hand = if self.left_handed { -1.0 } else { 1.0 };
        let change = field.distance_change(angle, hand);
        self.scored(o, if change <= limit { near } else { far })
    }

    /// `settle` with a preview: the same before the angle is known.
    pub fn ahead(&self, o: Outcome, shot: &Stroke) -> Ahead {
        let Some(field) = self.rope(&o, Some(shot)) else {
            return Ahead::One(self.finish(o));
        };
        let (limit, near, far) = self.limits(&o, shot.intent == "loft");
        let (low, high) = field.delta_bounds();
        if limit < low {
            Ahead::One(self.scored(o, far))
        } else if limit >= high {
            Ahead::One(self.scored(o, near))
        } else {
            Ahead::Two(limit, self.scored(o, near), self.scored(o, far))
        }
    }
}
