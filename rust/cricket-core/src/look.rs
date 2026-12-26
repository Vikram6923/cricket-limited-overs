//! Port of engine/look.py: what a player looks like in the 3D view, a small record made from his id (and nation), the
//! same every match. Looks someone has set (data/looks.json) win over the made ones; `options` and `clean` are for the
//! player creator, and keeping what it sets is the caller's (`Data::set_looks`).

use crate::data::{Data, Fmt, Player};
use crate::leagues::competition;
use crate::r#match::truthy;
use crate::py;
use crate::pyrand::PyRandom;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

const VERSION: i64 = 2;
const SKINS: [&str; 6] = ["#f1c7a5", "#e0ac85", "#c68c63", "#a96f4a", "#8a5536", "#5e3a24"];
const HAIR_DARK: [&str; 5] = ["#141110", "#1c1612", "#241a13", "#2e2117", "#3b2a1c"];
const HAIR_LIGHT: [&str; 4] = ["#57402b", "#6b4a2b", "#8a6a42", "#a8875a"];

/// A variant of a part: its name, what it is, how often a made record has it.
type Variant = (&'static str, &'static str, f64);

/// `GEAR`: each part and its variants.
const GEAR: [(&str, &[Variant]); 6] = [
    (
        "helmet",
        &[("std", "a steel grille", 0.7), ("black", "a black grille", 0.3)],
    ),
    (
        "bat",
        &[
            ("std", "black and red stickers, a black grip", 0.3),
            ("navy", "navy and gold, a navy grip", 0.15),
            ("green", "green and lime, a dark green grip", 0.15),
            ("red", "red and black, a red grip", 0.15),
            ("gold", "black and gold, a charcoal grip", 0.15),
            ("plain", "bare willow and a maker's band, a cream grip", 0.1),
        ],
    ),
    (
        "gloves",
        &[
            ("std", "the cuff in the side's colour, a white band", 0.6),
            ("black", "a black cuff", 0.25),
            ("white", "a white cuff, the band in the side's colour", 0.15),
        ],
    ),
    (
        "pads",
        &[
            ("std", "grey straps", 0.6),
            ("black", "black straps", 0.25),
            ("team", "straps in the side's colour", 0.15),
        ],
    ),
    (
        "arm_guard",
        &[("none", "none", 0.75), ("std", "a guard on the front forearm", 0.25)],
    ),
    (
        "blade",
        &[
            ("std", "a low-to-mid middle and big edges", 0.4),
            ("low", "a low middle, for driving", 0.2),
            ("high", "a high middle, for back-foot play", 0.2),
            ("classic", "thinner edges, an older shape", 0.2),
        ],
    ),
];

/// `BONES`: the lowest, the highest, what it is.
const BONES: [(&str, f64, f64, &str); 2] = [
    ("clavicle", 0.92, 1.08, "the shoulders' width"),
    ("Head", 0.94, 1.06, "the head's size"),
];
const BUILD: [&str; 4] = ["muscle", "heavy", "slim", "old"];
const ANCESTRY: [&str; 3] = ["african", "asian", "caucasian"];
const ACTIONS: [&str; 8] = [
    "bowl_R_fast",
    "bowl_R_medium",
    "bowl_R_off",
    "bowl_R_leg",
    "bowl_L_fast",
    "bowl_L_medium",
    "bowl_L_orthodox",
    "bowl_L_wrist",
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

/// `LEAGUE_NATION`: a league's home country, a weaker guess ("league:ipl", "league:sma:Kerala"); none for the ILT20 and
/// Major League Cricket, whose players come from everywhere.
fn league_nation(league: &str) -> Option<&'static str> {
    let code = league.split(':').nth(1)?;
    competition(code)
        .filter(|l| !["ilt", "mlc"].contains(&l.code))
        .map(|l| l.home)
}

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
    if let Some((_, of)) = pid.split_once('@') {
        return (of.into(), true); // a created player: `Player::face`
    }
    let sides = sides(data, pid);
    if let Some(t) = sides.iter().find(|t| !t.starts_with("league:") && **t != "unknown") {
        return (t.to_string(), true);
    }
    let league = sides.iter().find(|t| t.starts_with("league:"));
    let country = league.and_then(|l| league_nation(l));
    (country.unwrap_or("").to_string(), false)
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

/// What his made look is drawn from: a created player's face, else his id.
fn face(p: &Player) -> &str {
    p.face.as_deref().filter(|f| !f.is_empty()).unwrap_or(&p.id)
}

/// `made`: the record made from his id and nation.
pub fn made(data: &Data, p: &Player) -> Map<String, Value> {
    let mut r = rng("look", face(p));
    let (nat, intl) = nation(data, face(p));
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
        "bones": bones(p), "kit": kit(p), "gear": gear(face(p)),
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
            let w: Vec<f64> = ids.iter().map(|x| x.2).collect();
            let i = r.choices_weighted(&w, 1).expect("weights")[0];
            (part.to_string(), ids[i].0.into())
        })
        .collect();
    Value::Object(m)
}

/// `bones`, on their own stream.
fn bones(p: &Player) -> Value {
    let mut r = rng("bones", face(p));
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
    let n = rng("kit", face(p)).randint(1, 99).expect("a number");
    json!({"number": n, "name": p.name.split_whitespace().last().unwrap_or("")})
}

const NONE: Value = Value::Null;

/// `key_range`
fn key_range(k: &str) -> (f64, f64) {
    if FACE.contains(&k) { (-1.0, 1.0) } else { (0.0, 1.0) }
}

/// `KEYS`
fn keys() -> impl Iterator<Item = &'static str> {
    BUILD.into_iter().chain(ANCESTRY).chain(FACE).chain(HEADS)
}

/// `options`: everything a player creator offers, with its range.
pub fn options() -> Value {
    let ranges: Map<String, Value> = keys().map(|k| (k.into(), json!(key_range(k)))).collect();
    let bones: Map<String, Value> = BONES.iter().map(|b| (b.0.into(), json!([b.1, b.2, b.3]))).collect();
    let gear: Map<String, Value> = GEAR
        .iter()
        .map(|(part, ids)| {
            let ids: Map<String, Value> = ids.iter().map(|x| (x.0.into(), x.1.into())).collect();
            (part.to_string(), ids.into())
        })
        .collect();
    let hair = [&HAIR_DARK[..], &HAIR_LIGHT[..]].concat();
    json!({"v": VERSION, "skins": SKINS, "hair": hair, "height": [1.55, 2.05],
        "keys": ranges, "build": BUILD, "ancestry": ANCESTRY, "face": FACE, "heads": HEADS, "bones": bones,
        "gear": gear, "bat_style": ["right", "left"], "bowl_action": ACTIONS})
}

/// `clean`'s `num`: held to its range and rounded.
fn held(v: &Value, lo: f64, hi: f64, what: &str) -> Result<f64, String> {
    let x = v.as_f64().ok_or_else(|| format!("{what} is a number"))?;
    Ok(py::round(py::min2(hi, py::max2(lo, x)), 3))
}

/// `str(v)` of a text, number, true, false or null.
fn py_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "None".into(),
        Value::Bool(true) => "True".into(),
        Value::Bool(false) => "False".into(),
        v => v.to_string(),
    }
}

/// `clean`: a record from a player creator, checked field by field: what is unknown is dropped, numbers are held to
/// their ranges; an error for a field that is there but wrong.
pub fn clean(rec: &Value) -> Result<Map<String, Value>, String> {
    let rec = rec.as_object().ok_or("a record is an object")?;
    let part = |k: &str| rec.get(k).and_then(Value::as_object);
    let mut out = Map::new();
    for k in ["skin", "hair"] {
        let Some(v) = rec.get(k) else { continue };
        let hex = |s: &&str| s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|c| c.is_ascii_hexdigit());
        match v.as_str().filter(hex) {
            Some(s) => out.insert(k.into(), s.to_lowercase().into()),
            None => return Err(format!("{k} is a colour like #a1b2c3")),
        };
    }
    if let Some(v) = rec.get("height") {
        out.insert("height".into(), held(v, 1.55, 2.05, "height")?.into());
    }
    if let Some(v) = rec.get("beard") {
        // (Python's limits are whole numbers here, and one of them is what a value at or past it becomes)
        let x = held(v, 0.0, 1.0, "beard")?;
        let whole = v.as_f64().is_some_and(|x| x <= 0.0 || x >= 1.0);
        out.insert("beard".into(), if whole { (x as i64).into() } else { x.into() });
    }
    if let Some(v) = rec.get("shades") {
        let empty = [
            json!(false),
            json!(0),
            json!(0.0),
            json!(-0.0),
            json!(""),
            json!([]),
            json!({}),
            NONE,
        ];
        out.insert("shades".into(), (!empty.contains(v)).into());
    }
    if let Some(m) = part("keys") {
        let mut own = Map::new();
        for (k, v) in m.iter().filter(|(k, _)| keys().any(|x| x == *k)) {
            let (lo, hi) = key_range(k);
            own.insert(k.clone(), held(v, lo, hi, k)?.into());
        }
        out.insert("keys".into(), own.into());
    }
    if let Some(m) = part("bones") {
        let mut own = Map::new();
        for (k, v) in m {
            if let Some(b) = BONES.iter().find(|b| b.0 == k) {
                own.insert(k.clone(), held(v, b.1, b.2, k)?.into());
            }
        }
        out.insert("bones".into(), own.into());
    }
    if let Some(m) = part("gear") {
        let mut own = Map::new();
        for (k, v) in m {
            let Some((_, ids)) = GEAR.iter().find(|g| g.0 == k) else {
                continue;
            };
            if !ids.iter().any(|x| *v == x.0) {
                let v = v.as_str().map_or_else(|| py_text(v), py::repr);
                return Err(format!("no {k} called {v}"));
            }
            own.insert(k.clone(), v.clone());
        }
        out.insert("gear".into(), own.into());
    }
    if let Some(m) = part("kit") {
        let mut own = Map::new();
        if let Some(n) = m.get("number") {
            if !n.as_i64().is_some_and(|n| (0..=999).contains(&n)) {
                return Err("the shirt number is a whole number from 0 to 999".into());
            }
            own.insert("number".into(), n.clone());
        }
        if let Some(n) = m.get("name") {
            let name = py_text(n).trim().to_string();
            if name.chars().count() > 14 {
                return Err("the name on the back is at most 14 letters".into());
            }
            own.insert("name".into(), name.into());
        }
        out.insert("kit".into(), own.into());
    }
    if let Some(v) = rec.get("bat_style") {
        if v != "right" && v != "left" {
            return Err("bat_style is right or left".into());
        }
        out.insert("bat_style".into(), v.clone());
    }
    if let Some(v) = rec.get("bowl_action") {
        if !v.is_null() && !ACTIONS.iter().any(|a| v == a) {
            return Err("no such bowling action".into());
        }
        out.insert("bowl_action".into(), v.clone());
    }
    Ok(out)
}

/// `look`: his record: what has been set for him on top of the made one.
pub fn look(data: &Data, p: &Player) -> Value {
    let mut rec = made(data, p);
    let looks = data.looks();
    let own = p.own_look.as_ref().filter(|l| truthy(l)).or_else(|| looks.get(&p.id));
    if let Some(own) = own.and_then(Value::as_object) {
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
