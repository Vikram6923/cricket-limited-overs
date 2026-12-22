//! Python's `statistics.mean` and `statistics.pstdev`: exact sums of the floats as fractions, rounded once at the end.
//! Unsigned big integers as little-endian 32-bit words, with just the operations that needs.

use std::cmp::Ordering;

type Big = Vec<u32>;

fn trim(a: &mut Big) {
    while a.last() == Some(&0) {
        a.pop();
    }
}

fn cmp(a: &Big, b: &Big) -> Ordering {
    a.len().cmp(&b.len()).then_with(|| a.iter().rev().cmp(b.iter().rev()))
}

fn add(a: &Big, b: &Big) -> Big {
    let mut carry = 0u64;
    let mut out: Big = (0..a.len().max(b.len()))
        .map(|i| {
            carry += u64::from(a.get(i).copied().unwrap_or(0)) + u64::from(b.get(i).copied().unwrap_or(0));
            let w = carry as u32;
            carry >>= 32;
            w
        })
        .collect();
    out.push(carry as u32);
    trim(&mut out);
    out
}

/// a - b, a >= b
fn sub(a: &Big, b: &Big) -> Big {
    let mut borrow = 0i64;
    let mut out: Big = (0..a.len())
        .map(|i| {
            let d = i64::from(a[i]) - i64::from(b.get(i).copied().unwrap_or(0)) - borrow;
            borrow = i64::from(d < 0);
            d as u32
        })
        .collect();
    trim(&mut out);
    out
}

fn mul(a: &Big, b: &Big) -> Big {
    let mut out = vec![0u32; a.len() + b.len()];
    for (i, x) in a.iter().enumerate() {
        let mut carry = 0u64;
        for (j, y) in b.iter().enumerate() {
            carry += u64::from(*x) * u64::from(*y) + u64::from(out[i + j]);
            out[i + j] = carry as u32;
            carry >>= 32;
        }
        out[i + b.len()] = carry as u32;
    }
    trim(&mut out);
    out
}

fn shl(a: &Big, n: usize) -> Big {
    let mut out = vec![0u32; n / 32];
    let bits = n % 32;
    let mut carry = 0u64;
    for x in a {
        carry |= u64::from(*x) << bits;
        out.push(carry as u32);
        carry >>= 32;
    }
    out.push(carry as u32);
    trim(&mut out);
    out
}

fn bits(a: &Big) -> i64 {
    a.last()
        .map_or(0, |t| a.len() as i64 * 32 - i64::from(t.leading_zeros()))
}

fn big(n: u64) -> Big {
    let mut out = vec![n as u32, (n >> 32) as u32];
    trim(&mut out);
    out
}

/// num / den x 2^exp as the nearest float (ties to even), as `Fraction.__float__` rounds; the result is neither huge
/// nor subnormal.
fn ratio(num: &Big, den: &Big, exp: i64) -> f64 {
    if num.is_empty() {
        return 0.0;
    }
    // a quotient of 55 or 56 bits, and whether anything was left over
    let shift = 55 - (bits(num) - bits(den));
    let (mut n, d) = if shift >= 0 {
        (shl(num, shift as usize), den.clone())
    } else {
        (num.clone(), shl(den, -shift as usize))
    };
    let mut q = 0u64;
    for i in (0..57).rev() {
        let t = shl(&d, i);
        if cmp(&n, &t) != Ordering::Less {
            n = sub(&n, &t);
            q |= 1 << i;
        }
    }
    // with the lowest bit set for a remainder, u64 -> f64 rounds the way the whole fraction would
    let q = q << 1 | u64::from(!n.is_empty());
    q as f64 * 2f64.powi((exp - shift - 1) as i32)
}

/// A float as (negative, mantissa, exponent): mantissa x 2^exponent.
fn parts(x: f64) -> (bool, u64, i64) {
    let b = x.to_bits();
    let e = (b >> 52 & 0x7ff) as i64;
    let m = b & ((1 << 52) - 1);
    let (m, e) = if e == 0 { (m, -1074) } else { (m | 1 << 52, e - 1075) };
    (x < 0.0, m, e)
}

/// (sum of the floats as (negative, whole number), sum of their squares, k): in units of 2^-k and 2^-2k.
fn sums(xs: &[f64]) -> ((bool, Big), Big, i64) {
    let least = xs.iter().filter(|x| **x != 0.0).map(|x| parts(*x).2).min().unwrap_or(0);
    let k = (-least).max(0);
    let (mut pos, mut neg, mut squares) = (Big::new(), Big::new(), Big::new());
    for x in xs.iter().filter(|x| **x != 0.0) {
        let (minus, m, e) = parts(*x);
        let v = shl(&big(m), (e + k) as usize);
        squares = add(&squares, &mul(&v, &v));
        let side = if minus { &mut neg } else { &mut pos };
        *side = add(side, &v);
    }
    let total = match cmp(&pos, &neg) {
        Ordering::Less => (true, sub(&neg, &pos)),
        _ => (false, sub(&pos, &neg)),
    };
    (total, squares, k)
}

/// `statistics.mean`
pub fn mean(xs: &[f64]) -> f64 {
    let ((minus, t), _, k) = sums(xs);
    let m = ratio(&t, &big(xs.len() as u64), -k);
    if minus { -m } else { m }
}

/// `statistics.pstdev`
pub fn pstdev(xs: &[f64]) -> f64 {
    let ((_, t), squares, k) = sums(xs);
    let n = big(xs.len() as u64);
    let num = sub(&mul(&n, &squares), &mul(&t, &t));
    ratio(&num, &mul(&n, &n), -2 * k).sqrt()
}

#[cfg(test)]
mod tests {
    use super::{mean, pstdev};

    /// Values from Python 3.10's `statistics`.
    #[test]
    fn as_python_rounds_them() {
        let xs = [1.5, 2.5, 2.5, 2.75, 3.25, 4.75];
        assert_eq!((mean(&xs), pstdev(&xs)), (2.875, 0.986893273527251));
        let xs = [0.1, 0.2, 0.3, -1e-9, 12345.678];
        assert_eq!((mean(&xs), pstdev(&xs)), (2469.2555999998, 4938.211201012612));
        assert_eq!(
            (mean(&[-0.1, -0.2]), pstdev(&[0.3, 0.3, 0.3])),
            (-0.15000000000000002, 0.0)
        );
    }
}
