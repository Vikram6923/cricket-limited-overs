// Compact shapes for the big data files, so they load fast and hold little memory: small maps keyed by phase without
// a string per key, maps with integer keys ("2021", "3") as vectors, and JSON values read straight into what the
// engine needs. Each keeps the file's order, which Python's dicts keep too.

use serde::de::{self, Deserialize, Deserializer, MapAccess, Visitor};
use std::fmt;
use std::marker::PhantomData;

/// A phase of an innings, as the data files name them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Default)]
pub enum Phase {
    #[default]
    Powerplay,
    Middle,
    Death,
    All,
}

impl Phase {
    pub fn name(self) -> &'static str {
        match self {
            Phase::Powerplay => "powerplay",
            Phase::Middle => "middle",
            Phase::Death => "death",
            Phase::All => "all",
        }
    }

    pub fn parse(s: &str) -> Option<Phase> {
        match s {
            "powerplay" => Some(Phase::Powerplay),
            "middle" => Some(Phase::Middle),
            "death" => Some(Phase::Death),
            "all" => Some(Phase::All),
            _ => None,
        }
    }
}

/// A dict keyed by phase name, in the file's order, held inline.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct PhaseMap<T: Copy + Default> {
    len: u8,
    keys: [Phase; 4],
    vals: [T; 4],
}

impl<T: Copy + Default> PhaseMap<T> {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get(&self, name: &str) -> Option<&T> {
        let p = Phase::parse(name)?;
        self.keys[..self.len as usize]
            .iter()
            .position(|k| *k == p)
            .map(|i| &self.vals[i])
    }

    /// Set a phase's value (a new phase goes last, as in a dict). Panics on a name that is not a phase.
    pub fn insert(&mut self, name: &str, v: T) {
        let p = Phase::parse(name).unwrap_or_else(|| panic!("not a phase: {name:?}"));
        self.put(p, v);
    }

    fn put(&mut self, p: Phase, v: T) {
        let n = self.len as usize;
        match self.keys[..n].iter().position(|k| *k == p) {
            Some(i) => self.vals[i] = v,
            None => {
                self.keys[n] = p;
                self.vals[n] = v;
                self.len += 1;
            }
        }
    }

    pub fn len(&self) -> usize {
        self.len as usize
    }

    pub fn is_empty(&self) -> bool {
        self.len == 0
    }

    pub fn values(&self) -> impl Iterator<Item = T> + '_ {
        self.vals[..self.len as usize].iter().copied()
    }

    pub fn iter(&self) -> impl Iterator<Item = (&'static str, T)> + '_ {
        self.keys[..self.len as usize]
            .iter()
            .map(|k| k.name())
            .zip(self.values())
    }
}

impl<'a, T: Copy + Default> FromIterator<(&'a str, T)> for PhaseMap<T> {
    fn from_iter<I: IntoIterator<Item = (&'a str, T)>>(iter: I) -> Self {
        let mut m = PhaseMap::new();
        for (k, v) in iter {
            m.insert(k, v);
        }
        m
    }
}

impl<'de, T: Copy + Default + Deserialize<'de>> Deserialize<'de> for PhaseMap<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V<T>(PhantomData<T>);
        impl<'de, T: Copy + Default + Deserialize<'de>> Visitor<'de> for V<T> {
            type Value = PhaseMap<T>;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a map keyed by phase")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut out = PhaseMap::new();
                while let Some(k) = map.next_key::<PhaseKey>()? {
                    out.put(k.0, map.next_value()?);
                }
                Ok(out)
            }
        }
        d.deserialize_map(V(PhantomData))
    }
}

struct PhaseKey(Phase);

impl<'de> Deserialize<'de> for PhaseKey {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl Visitor<'_> for V {
            type Value = PhaseKey;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a phase name")
            }
            fn visit_str<E: de::Error>(self, s: &str) -> Result<PhaseKey, E> {
                Phase::parse(s)
                    .map(PhaseKey)
                    .ok_or_else(|| E::custom(format!("unknown phase {s:?}")))
            }
        }
        d.deserialize_str(V)
    }
}

/// A dict whose keys are whole numbers written as strings ("2021", "3"), as (int(key), value) in the file's order.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct IntMap<T>(pub Vec<(i64, T)>);

impl<T> IntMap<T> {
    pub fn iter(&self) -> impl Iterator<Item = &(i64, T)> {
        self.0.iter()
    }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for IntMap<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V<T>(PhantomData<T>);
        impl<'de, T: Deserialize<'de>> Visitor<'de> for V<T> {
            type Value = IntMap<T>;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a map with integer keys")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut out = Vec::with_capacity(map.size_hint().unwrap_or(0));
                while let Some(k) = map.next_key::<IntKey>()? {
                    out.push((k.0, map.next_value()?));
                }
                Ok(IntMap(out))
            }
        }
        d.deserialize_map(V(PhantomData))
    }
}

struct IntKey(i64);

impl<'de> Deserialize<'de> for IntKey {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl Visitor<'_> for V {
            type Value = IntKey;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("an integer written as a string")
            }
            fn visit_str<E: de::Error>(self, s: &str) -> Result<IntKey, E> {
                s.trim()
                    .parse()
                    .map(IntKey)
                    .map_err(|_| E::custom(format!("not an int: {s:?}")))
            }
        }
        d.deserialize_str(V)
    }
}

/// A dict as (key, value) pairs in the file's order, for big maps read once and then re-sorted into other shapes.
#[derive(Debug, Default)]
pub struct Pairs<T>(pub Vec<(String, T)>);

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Pairs<T> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V<T>(PhantomData<T>);
        impl<'de, T: Deserialize<'de>> Visitor<'de> for V<T> {
            type Value = Pairs<T>;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a map")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut out = Vec::with_capacity(map.size_hint().unwrap_or(0));
                while let Some(k) = map.next_key::<String>()? {
                    out.push((k, map.next_value()?));
                }
                Ok(Pairs(out))
            }
        }
        d.deserialize_map(V(PhantomData))
    }
}

/// A JSON value that is a number, a string (an infobox field such as "11,265") or null (or another kind of value,
/// which the engine treats as missing).
#[derive(Debug, Clone, PartialEq, Default)]
pub enum NumOrStr {
    Num(f64),
    Str(String),
    #[default]
    Null,
}

impl<'de> Deserialize<'de> for NumOrStr {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = NumOrStr;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a number, a string or null")
            }
            fn visit_f64<E>(self, v: f64) -> Result<NumOrStr, E> {
                Ok(NumOrStr::Num(v))
            }
            fn visit_i64<E>(self, v: i64) -> Result<NumOrStr, E> {
                Ok(NumOrStr::Num(v as f64))
            }
            fn visit_u64<E>(self, v: u64) -> Result<NumOrStr, E> {
                Ok(NumOrStr::Num(v as f64))
            }
            fn visit_str<E>(self, v: &str) -> Result<NumOrStr, E> {
                Ok(NumOrStr::Str(v.to_string()))
            }
            fn visit_string<E>(self, v: String) -> Result<NumOrStr, E> {
                Ok(NumOrStr::Str(v))
            }
            fn visit_unit<E>(self) -> Result<NumOrStr, E> {
                Ok(NumOrStr::Null)
            }
            fn visit_none<E>(self) -> Result<NumOrStr, E> {
                Ok(NumOrStr::Null)
            }
            fn visit_bool<E>(self, _: bool) -> Result<NumOrStr, E> {
                Ok(NumOrStr::Null)
            }
            fn visit_seq<A: de::SeqAccess<'de>>(self, mut seq: A) -> Result<NumOrStr, A::Error> {
                while seq.next_element::<de::IgnoredAny>()?.is_some() {}
                Ok(NumOrStr::Null)
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<NumOrStr, A::Error> {
                while map.next_entry::<de::IgnoredAny, de::IgnoredAny>()?.is_some() {}
                Ok(NumOrStr::Null)
            }
        }
        d.deserialize_any(V)
    }
}

/// A number from an infobox field ("11,265"); decimal_comma: an average written "32,82" is 32.82
/// (stand_in.py `_num`).
pub fn num(v: Option<&NumOrStr>, decimal_comma: bool) -> Option<f64> {
    let s = match v {
        Some(NumOrStr::Num(x)) => return Some(*x),
        Some(NumOrStr::Str(s)) => s.as_str(),
        _ => "",
    };
    if decimal_comma {
        // re.fullmatch(r"\s*\d+,\d{1,2}\s*", s)
        let t = s.trim();
        if let Some((a, b)) = t.split_once(',')
            && !a.is_empty()
            && a.chars().all(|c| c.is_ascii_digit())
            && (1..=2).contains(&b.len())
            && b.chars().all(|c| c.is_ascii_digit())
        {
            return format!("{a}.{b}").parse().ok();
        }
    }
    // re.search(r"-?[\d,]+(?:\.\d+)?", s): the leftmost match
    let c: Vec<char> = s.chars().collect();
    let digit_or_comma = |ch: char| ch.is_ascii_digit() || ch == ',';
    for start in 0..c.len() {
        let mut i = start;
        if c[i] == '-' && i + 1 < c.len() && digit_or_comma(c[i + 1]) {
            i += 1;
        }
        if !digit_or_comma(c[i]) {
            continue;
        }
        let mut end = i;
        while end < c.len() && digit_or_comma(c[end]) {
            end += 1;
        }
        if end + 1 < c.len() && c[end] == '.' && c[end + 1].is_ascii_digit() {
            end += 1;
            while end < c.len() && c[end].is_ascii_digit() {
                end += 1;
            }
        }
        let text: String = c[start..end].iter().filter(|ch| **ch != ',').collect();
        return text.parse().ok(); // Python raises on a match of commas alone; none in the data
    }
    None
}

/// A player's career rows, summed as the engine reads them: `caps` = the sum of "m" (data.py), `matches` = the sum
/// of "m", or else "matches" read as a number, as floats in row order (stand_in.py `_matches`).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct CareerSum {
    pub caps: i64,
    pub matches: f64,
}

#[derive(serde::Deserialize)]
struct CareerRow {
    #[serde(default)]
    m: Option<i64>,
    #[serde(default)]
    matches: Option<NumOrStr>,
}

impl<'de> Deserialize<'de> for CareerSum {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = CareerSum;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("career rows")
            }
            fn visit_unit<E>(self) -> Result<CareerSum, E> {
                Ok(CareerSum::default())
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<CareerSum, A::Error> {
                let mut out = CareerSum::default();
                while let Some((_, row)) = map.next_entry::<de::IgnoredAny, CareerRow>()? {
                    out.caps += row.m.unwrap_or(0);
                    let v = match row.m {
                        Some(m) if m != 0 => Some(NumOrStr::Num(m as f64)),
                        _ => row.matches,
                    };
                    out.matches += num(v.as_ref(), false).unwrap_or(0.0);
                }
                Ok(out)
            }
        }
        d.deserialize_any(V)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &str) -> Option<NumOrStr> {
        Some(NumOrStr::Str(v.into()))
    }

    #[test]
    fn infobox_numbers_read_as_python_does() {
        assert_eq!(num(s("11,265").as_ref(), false), Some(11265.0));
        assert_eq!(num(s("45.60").as_ref(), true), Some(45.6));
        assert_eq!(num(s(" 32,82 ").as_ref(), true), Some(32.82));
        assert_eq!(num(s("32,82").as_ref(), false), Some(3282.0));
        assert_eq!(num(s("44/.15").as_ref(), false), Some(44.0));
        assert_eq!(num(s("–").as_ref(), false), None);
        assert_eq!(num(s("").as_ref(), false), None);
        assert_eq!(num(s("x-12.5y").as_ref(), false), Some(-12.5));
        assert_eq!(num(s("--3").as_ref(), false), Some(-3.0));
        assert_eq!(num(Some(&NumOrStr::Num(7.0)), false), Some(7.0));
        assert_eq!(num(None, false), None);
    }

    #[test]
    fn compact_maps_keep_the_file_order() {
        let m: PhaseMap<f64> = serde_json::from_str(r#"{"middle": 2, "powerplay": 1.5}"#).unwrap();
        assert_eq!(m.iter().collect::<Vec<_>>(), vec![("middle", 2.0), ("powerplay", 1.5)]);
        assert_eq!(m.get("powerplay"), Some(&1.5));
        assert_eq!(m.get("death"), None);
        assert!(serde_json::from_str::<PhaseMap<f64>>(r#"{"tea": 1}"#).is_err());
        let y: IntMap<i64> = serde_json::from_str(r#"{"2021": 3, "2019": 4}"#).unwrap();
        assert_eq!(y.0, vec![(2021, 3), (2019, 4)]);
        let c: CareerSum =
            serde_json::from_str(r#"{"odi": {"m": 39}, "pre": {"matches": "92", "m": 0}, "x": {}}"#).unwrap();
        assert_eq!(
            c,
            CareerSum {
                caps: 39,
                matches: 131.0
            }
        );
    }
}
