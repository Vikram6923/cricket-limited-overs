// Python's number and ordering rules, where Rust's differ (docs/rust_rewrite_plan.md, sections 2.2 and 2.3).
//
// Ported code uses these instead of Rust's operators and iterator methods wherever Python's result could differ:
// `round`, `//` and `%` (Python floors), `max` / `min` (Python keeps the first of equal items), `bisect`, `sum` and
// `zlib.crc32`. Checked against vectors written by Python: rust/cricket-core/tests/pyrandom.rs.

use std::cmp::Ordering;

/// `round(x)`: the nearest whole number, ties to even (Python returns an int; this returns it as a float).
pub fn round0(x: f64) -> f64 {
    x.round_ties_even()
}

/// `round(x)` as an int, for code that uses the result as a count.
pub fn round_int(x: f64) -> i64 {
    x.round_ties_even() as i64
}

/// `round(x, ndigits)` for ndigits >= 0: the decimal nearest to the exact binary value of `x`, ties to even, read
/// back as a float (CPython's `double_round`: `_Py_dg_dtoa` mode 3, then `_Py_dg_strtod`). Rust's exact formatting
/// gives the same decimal string.
pub fn round(x: f64, ndigits: u32) -> f64 {
    if !x.is_finite() || ndigits > 323 {
        return x;
    }
    format!("{x:.prec$}", prec = ndigits as usize)
        .parse()
        .expect("a formatted float parses")
}

/// `a // b` on ints: rounds towards minus infinity. Panics on b == 0, as Python raises ZeroDivisionError.
pub fn floordiv(a: i64, b: i64) -> i64 {
    let q = a / b;
    if a % b != 0 && ((a < 0) != (b < 0)) { q - 1 } else { q }
}

/// `a % b` on ints: takes the sign of `b`.
pub fn modulo(a: i64, b: i64) -> i64 {
    let r = a % b;
    if r != 0 && ((r < 0) != (b < 0)) { r + b } else { r }
}

/// `a // b` on floats (CPython's float_floor_div via float_divmod).
pub fn floordiv_f(vx: f64, wx: f64) -> f64 {
    let m = vx % wx;
    let mut div = (vx - m) / wx;
    if m != 0.0 && ((wx < 0.0) != (m < 0.0)) {
        div -= 1.0;
    }
    if div != 0.0 {
        let mut floordiv = div.floor();
        if div - floordiv > 0.5 {
            floordiv += 1.0;
        }
        floordiv
    } else {
        0.0f64.copysign(vx / wx)
    }
}

/// `a % b` on floats (CPython's float_rem): takes the sign of `b`.
pub fn modulo_f(vx: f64, wx: f64) -> f64 {
    let m = vx % wx;
    if m != 0.0 {
        if (wx < 0.0) != (m < 0.0) { m + wx } else { m }
    } else {
        0.0f64.copysign(wx)
    }
}

/// `max(a, b)` of two floats as Python picks: `a` unless `b > a`.
pub fn max2(a: f64, b: f64) -> f64 {
    if b > a { b } else { a }
}

/// `min(a, b)` of two floats as Python picks: `a` unless `b < a`.
pub fn min2(a: f64, b: f64) -> f64 {
    if b < a { b } else { a }
}

/// `repr` of a text.
pub fn repr(s: &str) -> String {
    let quote = if s.contains('\'') && !s.contains('"') {
        '"'
    } else {
        '\''
    };
    let mut out = String::from(quote);
    for c in s.chars() {
        if c == quote || c == '\\' {
            out.push('\\');
        }
        out.push(c);
    }
    out.push(quote);
    out
}

/// `bisect.bisect_right(a, x, lo, hi)`: the first index in [lo, hi) whose item is > x (hi if none).
pub fn bisect_right(a: &[f64], x: f64, lo: usize, hi: usize) -> usize {
    let (mut lo, mut hi) = (lo, hi);
    while lo < hi {
        let mid = (lo + hi) / 2;
        if x < a[mid] { hi = mid } else { lo = mid + 1 }
    }
    lo
}

/// `bisect.bisect_left(a, x, lo, hi)`: the first index in [lo, hi) whose item is >= x (hi if none).
pub fn bisect_left(a: &[f64], x: f64, lo: usize, hi: usize) -> usize {
    let (mut lo, mut hi) = (lo, hi);
    while lo < hi {
        let mid = (lo + hi) / 2;
        if a[mid] < x { lo = mid + 1 } else { hi = mid }
    }
    lo
}

/// `sum(xs)` of floats as Python 3.10 and 3.11 add them: left to right from 0. (Python 3.12 adds with
/// compensation; see docs/rust_rewrite_plan.md, open question 5.)
pub fn sum<I: IntoIterator<Item = f64>>(xs: I) -> f64 {
    let mut s = 0.0;
    for x in xs {
        s += x;
    }
    s
}

/// `max(items, key=key)`: the first item whose key is greatest (Python keeps the current best unless a later key
/// is strictly greater; Rust's `Iterator::max_by` would return the last). None for no items (`default=None`).
pub fn max_by_key<T, K: PartialOrd, I: IntoIterator<Item = T>>(items: I, mut key: impl FnMut(&T) -> K) -> Option<T> {
    let mut best: Option<(T, K)> = None;
    for item in items {
        let k = key(&item);
        // Python's `>`: true only when the key compares greater (never for NaN or equal keys)
        let better = best
            .as_ref()
            .is_none_or(|(_, bk)| k.partial_cmp(bk) == Some(Ordering::Greater));
        if better {
            best = Some((item, k));
        }
    }
    best.map(|(t, _)| t)
}

/// `min(items, key=key)`: the first item whose key is least.
pub fn min_by_key<T, K: PartialOrd, I: IntoIterator<Item = T>>(items: I, mut key: impl FnMut(&T) -> K) -> Option<T> {
    let mut best: Option<(T, K)> = None;
    for item in items {
        let k = key(&item);
        // Python's `<`: true only when the key compares less (never for NaN or equal keys)
        let better = best
            .as_ref()
            .is_none_or(|(_, bk)| k.partial_cmp(bk) == Some(Ordering::Less));
        if better {
            best = Some((item, k));
        }
    }
    best.map(|(t, _)| t)
}

/// `zlib.crc32(s.encode())`.
pub fn crc32(s: &str) -> u32 {
    crc32fast::hash(s.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn max_and_min_keep_the_first_of_equals() {
        let xs = [(1, 5.0), (2, 7.0), (3, 7.0), (4, 1.0), (5, 1.0)];
        assert_eq!(max_by_key(xs.iter(), |x| x.1).unwrap().0, 2);
        assert_eq!(min_by_key(xs.iter(), |x| x.1).unwrap().0, 4);
        assert_eq!(max_by_key(std::iter::empty::<f64>(), |x| *x), None);
    }

    #[test]
    fn floor_division_and_modulo_follow_python() {
        assert_eq!((floordiv(-7, 2), modulo(-7, 2)), (-4, 1));
        assert_eq!((floordiv(7, -2), modulo(7, -2)), (-4, -1));
        assert_eq!((floordiv(-7, -2), modulo(-7, -2)), (3, -1));
        assert_eq!((floordiv_f(-7.5, 2.0), modulo_f(-7.5, 2.0)), (-4.0, 0.5));
        assert_eq!(modulo_f(-0.0, 3.0).to_bits(), 0.0f64.to_bits());
    }

    #[test]
    fn round_ties_to_even_on_the_exact_value() {
        assert_eq!(round0(2.5), 2.0);
        assert_eq!(round0(-0.5).to_bits(), (-0.0f64).to_bits());
        assert_eq!(round(0.125, 2), 0.12);
        assert_eq!(round(2.675, 2), 2.67); // 2.675 is just below 2.675 in binary
        assert_eq!(round(0.375, 2), 0.38);
        // and so does text: f"{x:.1f}"
        let text = [8.25, 0.25, 0.35, 26.75, 12.75].map(|x| format!("{x:.1}"));
        assert_eq!(text, ["8.2", "0.2", "0.3", "26.8", "12.8"]);
    }
}
