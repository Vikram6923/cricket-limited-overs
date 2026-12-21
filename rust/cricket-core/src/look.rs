//! Port of engine/look.py: what a player looks like in the 3D view, a small record made from his id (and nation), the
//! same every match. Looks someone has set (data/looks.json) win over the made ones. The player creator's side
//! (`options`, `clean`, `save`) is not here.

use crate::data::{Data, Fmt, Player};
use crate::py;
use crate::pyrand::PyRandom;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

const VERSION: i64 = 2;
const SKINS: [&str; 6] = ["#f1c7a5", "#e0ac85", "#c68c63", "#a96f4a", "#8a5536", "#5e3a24"];
const HAIR_DARK: [&str; 5] = ["#141110", "#1c1612", "#241a13", "#2e2117", "#3b2a1c"];
const HAIR_LIGHT: [&str; 4] = ["#57402b", "#6b4a2b", "#8a6a42", "#a8875a"];

/// `GEAR`: the variants of each part, with how often a made record has each.
const GEAR: [(&str, &[(&str, f64)]); 6] = [
    ("helmet", &[("std", 0.7), ("black", 0.3)]),
    (
        "bat",
        &[
            ("std", 0.3),
            ("navy", 0.15),
            ("green", 0.15),
            ("red", 0.15),
            ("gold", 0.15),
            ("plain", 0.1),
        ],
    ),
    ("gloves", &[("std", 0.6), ("black", 0.25), ("white", 0.15)]),
    ("pads", &[("std", 0.6), ("black", 0.25), ("team", 0.15)]),
    ("arm_guard", &[("none", 0.75), ("std", 0.25)]),
    ("blade", &[("std", 0.4), ("low", 0.2), ("high", 0.2), ("classic", 0.2)]),
];

const MIXED: [f64; 6] = [1.0 / 6.0; 6];

/// `REGIONS`: broad weights over SKINS by where a player comes from.
fn region_weights(region: &str) -> [f64; 6] {
    match region {
        "south_asia" => [0.02, 0.18, 0.40, 0.30, 0.10, 0.0],
        "afghanistan" => [0.10, 0.40, 0.35, 0.15, 0.0, 0.0],
        "caribbean" => [0.0, 0.02, 0.05, 0.13, 0.35, 0.45],
        "africa" => [0.05, 0.05, 0.05, 0.10, 0.35, 0.40],
        "south_africa" => [0.40, 0.15, 0.15, 0.10, 0.10, 0.10],
        "europe_oceania" => [0.45, 0.30, 0.12, 0.08, 0.03, 0.02],
        _ => MIXED,
    }
}

/// `NATION_REGION`
fn region_of(nation: &str) -> &'static str {
    match nation {
        "India"
        | "Pakistan"
        | "Sri Lanka"
        | "Bangladesh"
        | "Nepal"
        | "United Arab Emirates"
        | "Oman"
        | "Kuwait"
        | "Bahrain"
        | "Qatar"
        | "Saudi Arabia"
        | "Hong Kong"
        | "Singapore"
        | "Malaysia"
        | "Canada"
        | "United States of America" => "south_asia",
        "Afghanistan" => "afghanistan",
        "West Indies" => "caribbean",
        "Zimbabwe" | "Kenya" | "Uganda" | "Nigeria" | "Tanzania" | "Rwanda" | "Botswana" | "Ghana" | "Sierra Leone" => {
            "africa"
        }
        "South Africa" | "Namibia" => "south_africa",
        "England" | "Australia" | "New Zealand" | "Ireland" | "Scotland" | "Netherlands" | "Jersey" | "Guernsey" => {
            "europe_oceania"
        }
        _ => "mixed",
    }
}

/// `LEAGUE_NATION`: a franchise league's country, a weaker guess.
const LEAGUE_NATION: [(&str, &str); 9] = [
    ("league:ipl", "India"),
    ("league:psl", "Pakistan"),
    ("league:bpl", "Bangladesh"),
    ("league:lpl", "Sri Lanka"),
    ("league:cpl", "West Indies"),
    ("league:bbl", "Australia"),
    ("league:ntb", "England"),
    ("league:ssm", "New Zealand"),
    ("league:sa20", "South Africa"),
];

const FACE: [&str; 17] = [
    "head-fat",
    "head-wide",
    "head-long",
    "nose-wide",
    "nose-long",
    "nose-hump",
    "nose-flare",
    "chin-jut",
    "chin-wide",
    "jaw",
    "mouth-wide",
    "lips",
    "brows",
    "brow-angle",
    "forehead",
    "ears",
    "cheeks",
];
const HEADS: [&str; 3] = ["head-oval", "head-round", "head-square"];

/// `_rng`: a random source fixed by its parts.
fn rng(what: &str, pid: &str) -> PyRandom {
    PyRandom::from_magnitude_be(&Sha256::digest(format!("{what}|{pid}").as_bytes())[..8])
}

/// His side in each format's ratings that know him, Tests first.
fn sides<'d>(data: &'d Data, pid: &str) -> Vec<&'d str> {
    [Fmt::Test, Fmt::Odi, Fmt::T20]
        .into_iter()
        .filter_map(|f| data.try_ratings(f)?.players.get(pid)?.team.as_deref())
        .filter(|t| !t.is_empty())
        .collect()
}

/// `nation`: his national side where any format's ratings know one, else his main league's country, else "";
/// and whether it is a national side (`_has_intl`).
fn nation(data: &Data, pid: &str) -> (String, bool) {
    let sides = sides(data, pid);
    if let Some(t) = sides.iter().find(|t| !t.starts_with("league:") && **t != "unknown") {
        return (t.to_string(), true);
    }
    let league = sides.iter().find(|t| t.starts_with("league:"));
    let country = league.and_then(|l| LEAGUE_NATION.iter().find(|x| x.0 == *l));
    (country.map_or("", |c| c.1).to_string(), false)
}

/// `bowl_action`: the captured bowling action for his kind, or null.
fn bowl_action(p: &Player) -> Value {
    let Some(t) = p.bowl_type.as_deref().filter(|t| !t.is_empty()) else {
        return Value::Null;
    };
    let left = p.bowl_arm.as_deref() == Some("left");
    let kind = p.bowl_kind.as_deref().unwrap_or("").to_lowercase();
    let what = if t == "spin" {
        match (kind.contains("leg") || kind.contains("wrist"), left) {
            (true, false) => "leg",
            (true, true) => "wrist",
            (false, false) => "off",
            (false, true) => "orthodox",
        }
    } else if kind == "fast" || kind == "fast_medium" {
        "fast"
    } else {
        "medium"
    };
    format!("bowl_{}_{what}", if left { "L" } else { "R" }).into()
}

/// `made`: the record made from his id and nation.
fn made(data: &Data, p: &Player) -> Map<String, Value> {
    let mut r = rng("look", &p.id);
    let (nat, intl) = nation(data, &p.id);
    let mut w = region_weights(region_of(&nat));
    if !nat.is_empty() && !intl {
        // a league-only guess: half way to anyone
        for (a, b) in w.iter_mut().zip(MIXED) {
            *a = (*a + b) / 2.0;
        }
    }
    let tone = r.choices_weighted(&w, 1).expect("weights")[0];
    let pick = |r: &mut PyRandom, of: &[&'static str]| *r.choice(of).expect("a choice");
    let hair = if tone <= 1 && r.random() < 0.45 {
        pick(&mut r, &[&HAIR_LIGHT[..], &HAIR_DARK[..]].concat())
    } else {
        pick(&mut r, &HAIR_DARK)
    };
    let mut keys = Map::new();
    let mut key = |k: &str, v: f64| {
        keys.insert(k.into(), py::round(v, 2).into());
    };
    key("muscle", r.uniform(0.1, 0.8));
    let build = r.random();
    if build < 0.3 {
        key("heavy", r.uniform(0.0, 0.6));
    } else if build > 0.6 {
        key("slim", r.uniform(0.0, 0.6));
    }
    key("old", r.uniform(0.0, 0.15));
    let dark = py::max2(0.0, py::min2(1.0, (tone as f64 - 1.5) / 3.5));
    key("african", dark * r.uniform(0.2, 0.8));
    let asian = if region_of(&nat) == "south_asia" { 0.25 } else { 0.5 };
    key("asian", r.uniform(0.0, asian) * (1.0 - dark));
    key("caucasian", r.uniform(0.2, 0.7) * (1.0 - dark));
    for k in FACE {
        key(k, r.uniform(-0.7, 0.7));
    }
    let much = r.uniform(0.0, 0.6); // (Python draws the value before the key)
    key(pick(&mut r, &HEADS), much);
    let tall = if p.bowl_type.as_deref() == Some("pace") {
        0.05
    } else {
        0.0
    };
    let h = r.gauss(1.78, 0.06) + tall - if p.keeper { 0.03 } else { 0.0 };
    let beard = if r.random() < 0.45 {
        py::round(r.uniform(0.35, 0.9), 1)
    } else {
        0.0
    };
    let shades = r.random() < 0.35;
    let v = json!({"v": VERSION, "skin": SKINS[tone], "hair": hair,
        "height": py::round(py::min2(1.98, py::max2(1.62, h)), 2), "keys": keys, "beard": beard, "shades": shades,
        "bones": bones(p), "kit": kit(p), "gear": gear(&p.id),
        "bat_style": p.bat_hand.as_deref().filter(|h| !h.is_empty()).unwrap_or("right"),
        "bowl_action": bowl_action(p)});
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

/// `gear`, on its own stream.
fn gear(pid: &str) -> Value {
    let mut r = rng("gear", pid);
    let m: Map<String, Value> = GEAR
        .iter()
        .map(|(part, ids)| {
            let w: Vec<f64> = ids.iter().map(|x| x.1).collect();
            let i = r.choices_weighted(&w, 1).expect("weights")[0];
            (part.to_string(), ids[i].0.into())
        })
        .collect();
    Value::Object(m)
}

/// `bones`, on their own stream.
fn bones(p: &Player) -> Value {
    let mut r = rng("bones", &p.id);
    let broad = if p.bowl_type.as_deref() == Some("pace") {
        0.02
    } else {
        0.0
    };
    let sh = r.uniform(0.95, 1.05) + broad;
    json!({"clavicle": py::round(sh, 3), "Head": py::round(r.uniform(0.97, 1.03), 3)})
}

/// `kit`: his shirt number and the name on his back.
fn kit(p: &Player) -> Value {
    let n = rng("kit", &p.id).randint(1, 99).expect("a number");
    json!({"number": n, "name": p.name.split_whitespace().last().unwrap_or("")})
}

/// `look`: his record: what has been set for him on top of the made one.
pub fn look(data: &Data, p: &Player) -> Value {
    let mut rec = made(data, p);
    if let Some(own) = data.looks().get(&p.id).and_then(Value::as_object) {
        for (k, v) in own {
            let parts = ["keys", "gear", "bones", "kit"].contains(&k.as_str());
            match (rec.get_mut(k), v) {
                (Some(Value::Object(old)), v) if parts => {
                    old.extend(v.as_object().into_iter().flatten().map(|(a, b)| (a.clone(), b.clone())));
                }
                _ => {
                    rec.insert(k.clone(), v.clone());
                }
            }
        }
        rec.insert("v".into(), VERSION.into());
    }
    Value::Object(rec)
}
