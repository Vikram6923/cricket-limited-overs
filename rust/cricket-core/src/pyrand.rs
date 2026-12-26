// Port of CPython's random module (Lib/random.py and Modules/_randommodule.c, Python 3.10).
//
// The engine draws every random number through `random.Random` objects, so the Rust engine can only play Python's
// matches ball by ball if this reproduces them bit for bit: the Mersenne Twister, CPython's seeding from an int or a
// string, and each method the engine calls (docs/rust_rewrite_plan.md, section 2.1). Checked against vectors written
// by Python: rust/cricket-core/tests/pyrandom.rs.

use crate::pymath;
use sha2::{Digest, Sha512};

const N: usize = 624;
const M: usize = 397;
const MATRIX_A: u32 = 0x9908_b0df;
const UPPER_MASK: u32 = 0x8000_0000;
const LOWER_MASK: u32 = 0x7fff_ffff;
/// `math.tau`, as `random.py` imports it for `gauss` (`TWOPI`).
const TWOPI: f64 = std::f64::consts::TAU;

/// Why a call that Python would raise on was refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RandError {
    /// `randrange` with an empty range, or a zero step (Python: ValueError).
    EmptyRange,
    /// `choice` / `choices` on an empty sequence (Python: IndexError).
    EmptySequence,
    /// `choices` weights that do not match the population, add up to zero or less, or are not finite
    /// (Python: ValueError).
    BadWeights,
}

/// Python's `random.Random`: a Mersenne Twister with CPython's seeding and methods, plus the `gauss` pair it keeps.
#[derive(Clone, Debug)]
pub struct PyRandom {
    mt: [u32; N],
    index: usize,
    gauss_next: Option<f64>,
    draws: u64,
}

impl PyRandom {
    fn unseeded() -> PyRandom {
        PyRandom {
            mt: [0; N],
            index: N + 1,
            gauss_next: None,
            draws: 0,
        }
    }

    /// `random.Random(n)` for an int that fits in 64 bits (negative seeds use their absolute value, as CPython).
    pub fn from_int(n: i64) -> PyRandom {
        Self::from_u128(n.unsigned_abs() as u128)
    }

    /// `random.Random(n)` for a non-negative int below 2**128.
    pub fn from_u128(n: u128) -> PyRandom {
        let mut words = Vec::with_capacity(4);
        let mut x = n;
        while x > 0 {
            words.push(x as u32);
            x >>= 32;
        }
        Self::from_words(&words)
    }

    /// `random.Random(n)` for an int of any size, given its absolute value as big-endian bytes (as
    /// `int.to_bytes(..., "big")`). Leading zero bytes are ignored.
    pub fn from_magnitude_be(bytes: &[u8]) -> PyRandom {
        // 32-bit words, least significant first, as CPython's random_seed splits the int
        let mut words = Vec::with_capacity(bytes.len() / 4 + 1);
        let mut end = bytes.len();
        while end > 0 {
            let start = end.saturating_sub(4);
            let mut w = 0u32;
            for &b in &bytes[start..end] {
                w = (w << 8) | b as u32;
            }
            words.push(w);
            end = start;
        }
        while words.last() == Some(&0) {
            words.pop();
        }
        Self::from_words(&words)
    }

    /// `random.Random(s)` for a str seed (version 2): the int `int.from_bytes(s + sha512(s), "big")`.
    pub fn from_str_seed(s: &str) -> PyRandom {
        let mut bytes = s.as_bytes().to_vec();
        bytes.extend_from_slice(&Sha512::digest(s.as_bytes()));
        Self::from_magnitude_be(&bytes)
    }

    /// CPython's random_seed: init_by_array with the int's 32-bit words, least significant first; the int 0 gives
    /// the key [0].
    fn from_words(words: &[u32]) -> PyRandom {
        let mut r = Self::unseeded();
        if words.is_empty() {
            r.init_by_array(&[0]);
        } else {
            r.init_by_array(words);
        }
        r
    }

    fn init_genrand(&mut self, s: u32) {
        self.mt[0] = s;
        for i in 1..N {
            let prev = self.mt[i - 1];
            self.mt[i] = 1_812_433_253u32
                .wrapping_mul(prev ^ (prev >> 30))
                .wrapping_add(i as u32);
        }
        self.index = N;
    }

    fn init_by_array(&mut self, key: &[u32]) {
        self.init_genrand(19_650_218);
        let (mut i, mut j) = (1usize, 0usize);
        let mut k = N.max(key.len());
        while k > 0 {
            let prev = self.mt[i - 1];
            self.mt[i] = (self.mt[i] ^ (prev ^ (prev >> 30)).wrapping_mul(1_664_525))
                .wrapping_add(key[j])
                .wrapping_add(j as u32);
            i += 1;
            j += 1;
            if i >= N {
                self.mt[0] = self.mt[N - 1];
                i = 1;
            }
            if j >= key.len() {
                j = 0;
            }
            k -= 1;
        }
        k = N - 1;
        while k > 0 {
            let prev = self.mt[i - 1];
            self.mt[i] = (self.mt[i] ^ (prev ^ (prev >> 30)).wrapping_mul(1_566_083_941)).wrapping_sub(i as u32);
            i += 1;
            if i >= N {
                self.mt[0] = self.mt[N - 1];
                i = 1;
            }
            k -= 1;
        }
        self.mt[0] = 0x8000_0000;
        self.gauss_next = None;
    }

    fn genrand_u32(&mut self) -> u32 {
        if self.index >= N {
            for kk in 0..N {
                let y = (self.mt[kk] & UPPER_MASK) | (self.mt[(kk + 1) % N] & LOWER_MASK);
                let mag = if y & 1 == 1 { MATRIX_A } else { 0 };
                self.mt[kk] = self.mt[(kk + M) % N] ^ (y >> 1) ^ mag;
            }
            self.index = 0;
        }
        let mut y = self.mt[self.index];
        self.index += 1;
        y ^= y >> 11;
        y ^= (y << 7) & 0x9d2c_5680;
        y ^= (y << 15) & 0xefc6_0000;
        y ^ (y >> 18)
    }

    /// How many times `random()` and `getrandbits()` have been called on this object (the numbers the trace tool
    /// counts on the Python side; docs/rust_rewrite_plan.md, section 4).
    pub fn draws(&self) -> u64 {
        self.draws
    }

    /// `random()`: a float in [0, 1) from 53 random bits.
    pub fn random(&mut self) -> f64 {
        self.draws += 1;
        let a = (self.genrand_u32() >> 5) as f64;
        let b = (self.genrand_u32() >> 6) as f64;
        (a * 67_108_864.0 + b) * (1.0 / 9_007_199_254_740_992.0)
    }

    /// `getrandbits(k)` for 0 <= k <= 64: 32-bit words least significant first, the last one cut to what is left.
    pub fn getrandbits(&mut self, k: u32) -> u64 {
        assert!(k <= 64, "getrandbits: only k <= 64 is supported, got {k}");
        self.draws += 1;
        if k == 0 {
            return 0;
        }
        if k <= 32 {
            return (self.genrand_u32() >> (32 - k)) as u64;
        }
        let low = self.genrand_u32() as u64;
        let rest = k - 32;
        let high = (self.genrand_u32() >> (32 - rest)) as u64;
        low | (high << 32)
    }

    /// `_randbelow(n)` (`_randbelow_with_getrandbits`): an int in [0, n), 0 if n is 0.
    pub fn randbelow(&mut self, n: u64) -> u64 {
        if n == 0 {
            return 0;
        }
        let k = 64 - n.leading_zeros();
        let mut r = self.getrandbits(k);
        while r >= n {
            r = self.getrandbits(k);
        }
        r
    }

    /// `randrange(stop)`.
    pub fn randrange(&mut self, stop: i64) -> Result<i64, RandError> {
        if stop > 0 {
            Ok(self.randbelow(stop as u64) as i64)
        } else {
            Err(RandError::EmptyRange)
        }
    }

    /// `randrange(start, stop, step)` (step 1 for the two-argument form).
    pub fn randrange_step(&mut self, start: i64, stop: i64, step: i64) -> Result<i64, RandError> {
        let width = stop as i128 - start as i128;
        if step == 1 {
            return if width > 0 {
                Ok((start as i128 + self.randbelow(width as u64) as i128) as i64)
            } else {
                Err(RandError::EmptyRange)
            };
        }
        let st = step as i128;
        let n = match step {
            s if s > 0 => floordiv_i128(width + st - 1, st),
            s if s < 0 => floordiv_i128(width + st + 1, st),
            _ => return Err(RandError::EmptyRange),
        };
        if n <= 0 {
            return Err(RandError::EmptyRange);
        }
        Ok((start as i128 + st * self.randbelow(n as u64) as i128) as i64)
    }

    /// `randint(a, b)` = `randrange(a, b + 1)`.
    pub fn randint(&mut self, a: i64, b: i64) -> Result<i64, RandError> {
        self.randrange_step(a, b + 1, 1)
    }

    /// `choice(seq)`, as the index of the chosen item.
    pub fn choice_index(&mut self, len: usize) -> Result<usize, RandError> {
        let i = self.randbelow(len as u64) as usize;
        if len == 0 { Err(RandError::EmptySequence) } else { Ok(i) }
    }

    /// `choice(seq)`.
    pub fn choice<'a, T>(&mut self, seq: &'a [T]) -> Result<&'a T, RandError> {
        let i = self.choice_index(seq.len())?;
        Ok(&seq[i])
    }

    /// `shuffle(x)`: swaps from the end, each with `_randbelow(i + 1)`.
    pub fn shuffle<T>(&mut self, x: &mut [T]) {
        for i in (1..x.len()).rev() {
            let j = self.randbelow(i as u64 + 1) as usize;
            x.swap(i, j);
        }
    }

    /// `sample(population, k)`, as indexes.
    pub fn sample(&mut self, n: usize, k: usize) -> Vec<usize> {
        let mut room = 21;
        if k > 5 {
            // a set of the chosen costs about as much as a list of the rest from here: 4 ** ceil(log(3k, 4))
            let mut four = 4;
            while four < 3 * k {
                four *= 4;
            }
            room += four;
        }
        let k = k.min(n);
        if n <= room {
            let mut pool: Vec<usize> = (0..n).collect();
            let mut one = |i: usize| {
                let j = self.randbelow((n - i) as u64) as usize;
                let x = pool[j];
                pool[j] = pool[n - i - 1];
                x
            };
            return (0..k).map(&mut one).collect();
        }
        let mut out: Vec<usize> = Vec::with_capacity(k);
        while out.len() < k {
            let j = self.randbelow(n as u64) as usize;
            if !out.contains(&j) {
                out.push(j);
            }
        }
        out
    }

    /// `choices(population, k=k)` without weights, as indexes: `floor(random() * n)` each.
    pub fn choices_uniform(&mut self, n: usize, k: usize) -> Vec<usize> {
        let nf = n as f64;
        (0..k).map(|_| (self.random() * nf).floor() as usize).collect()
    }

    /// `choices(population, weights, k=k)`, as indexes: cumulative weights added left to right, then
    /// `bisect_right(cum, random() * total, 0, n - 1)` for each pick.
    pub fn choices_weighted(&mut self, weights: &[f64], k: usize) -> Result<Vec<usize>, RandError> {
        if weights.is_empty() {
            return Err(RandError::EmptySequence);
        }
        let mut cum = Vec::with_capacity(weights.len());
        let mut acc = 0.0;
        for (i, &w) in weights.iter().enumerate() {
            acc = if i == 0 { w } else { acc + w };
            cum.push(acc);
        }
        self.choices_cum(&cum, k)
    }

    /// `choices(population, cum_weights=cum, k=k)`, as indexes.
    pub fn choices_cum(&mut self, cum: &[f64], k: usize) -> Result<Vec<usize>, RandError> {
        let Some(&last) = cum.last() else {
            return Err(RandError::EmptySequence);
        };
        let total = last + 0.0;
        if total <= 0.0 || !total.is_finite() {
            return Err(RandError::BadWeights);
        }
        let hi = cum.len() - 1;
        Ok((0..k)
            .map(|_| crate::py::bisect_right(cum, self.random() * total, 0, hi))
            .collect())
    }

    /// `uniform(a, b)` = `a + (b - a) * random()`.
    pub fn uniform(&mut self, a: f64, b: f64) -> f64 {
        a + (b - a) * self.random()
    }

    /// `gauss(mu, sigma)`: two normal deviates from two `random()`, one returned and one kept for the next call.
    pub fn gauss(&mut self, mu: f64, sigma: f64) -> f64 {
        let z = match self.gauss_next.take() {
            Some(z) => z,
            None => {
                let x2pi = self.random() * TWOPI;
                let g2rad = pymath::sqrt(-2.0 * pymath::log(1.0 - self.random()));
                self.gauss_next = Some(pymath::sin(x2pi) * g2rad);
                pymath::cos(x2pi) * g2rad
            }
        };
        mu + z * sigma
    }
}

fn floordiv_i128(a: i128, b: i128) -> i128 {
    let q = a / b;
    if a % b != 0 && ((a < 0) != (b < 0)) { q - 1 } else { q }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_first_values() {
        // Python 3.10: random.Random(1).random(), random.Random(0).random(), random.Random(42).getrandbits(32)
        assert_eq!(PyRandom::from_int(1).random(), 0.13436424411240122);
        assert_eq!(PyRandom::from_int(0).random(), 0.8444218515250481);
        assert_eq!(PyRandom::from_int(42).getrandbits(32), 2_746_317_213);
    }

    #[test]
    fn samples_as_python() {
        // r = random.Random(1); [r.sample(range(30), k) for k in (0, 1, 3, 5, 6, 12)], r.sample(range(200), 6)
        let mut r = PyRandom::from_int(1);
        let got = [0, 1, 3, 5, 6, 12].map(|k| r.sample(30, k));
        let want: [&[usize]; 6] = [
            &[],
            &[4],
            &[18, 27, 25],
            &[24, 2, 8, 3, 15],
            &[24, 14, 15, 20, 12, 6],
            &[3, 15, 0, 26, 12, 13, 19, 27, 14, 8, 7, 18],
        ];
        assert_eq!(got.each_ref().map(Vec::as_slice), want);
        assert_eq!(r.sample(200, 6), [26, 81, 7, 5, 6, 166]);
        assert_eq!(r.random(), 0.5414124727934966);
    }

    #[test]
    fn negative_seed_is_its_absolute_value() {
        let (mut a, mut b) = (PyRandom::from_int(-7), PyRandom::from_int(7));
        assert_eq!(a.random(), b.random());
    }

    #[test]
    fn errors_where_python_raises() {
        let mut r = PyRandom::from_int(3);
        assert_eq!(r.randrange(0), Err(RandError::EmptyRange));
        assert_eq!(r.randrange_step(5, 5, 1), Err(RandError::EmptyRange));
        assert_eq!(r.randrange_step(0, 10, 0), Err(RandError::EmptyRange));
        assert_eq!(r.choice::<u8>(&[]), Err(RandError::EmptySequence));
        assert_eq!(r.choices_weighted(&[0.0, 0.0], 1), Err(RandError::BadWeights));
    }
}
