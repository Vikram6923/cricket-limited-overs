//! Phase 1 check (docs/rust_rewrite_plan.md): the Rust `PyRandom` and number helpers reproduce Python bit for bit.
//!
//! tests/data/pyrandom.tsv and pynumbers.tsv are written by `python scripts/rust_vectors.py` (Python is the
//! reference). Each random case seeds a generator the way the engine does and runs a program of calls; the results,
//! as bytes, must hash to what Python's did. The programs here mirror `program` and `write_numbers` in that script
//! line for line, including the order in which arguments are drawn.

use cricket_core::py;
use cricket_core::pymath;
use cricket_core::pyrand::PyRandom;
use sha2::{Digest, Sha256};

const DATA: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/data");
const OPS: usize = 5000;

/// The arguments of a program: the script's `Args`.
struct Args(u64);

impl Args {
    fn new(case: u64) -> Args {
        Args(case.wrapping_mul(0x9E37_79B9_7F4A_7C15).wrapping_add(1))
    }
    fn next(&mut self) -> i64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) as i64
    }
}

/// Results as bytes, hashed as they go: the script's `Stream`.
struct Stream {
    h: Sha256,
    n: u64,
}

impl Stream {
    fn new() -> Stream {
        Stream { h: Sha256::new(), n: 0 }
    }
    fn f(&mut self, x: f64) {
        self.h.update(b"F");
        self.h.update(x.to_le_bytes());
        self.n += 1;
    }
    fn i(&mut self, v: i128) {
        self.h.update(b"I");
        self.h.update(v.to_le_bytes());
        self.n += 1;
    }
    fn hex(self) -> String {
        self.h.finalize().iter().map(|b| format!("{b:02x}")).collect()
    }
}

fn program(rng: &mut PyRandom, a: &mut Args, main: &mut Stream, gauss: &mut Stream, mut dump: Option<&mut Vec<f64>>) {
    for _ in 0..OPS {
        let r = a.next() % 100;
        if r < 35 {
            main.f(rng.random());
        } else if r < 50 {
            let n = 1 + a.next() % 30;
            main.i(rng.choice_index(n as usize).unwrap() as i128);
        } else if r < 57 {
            let lo = (a.next() % 2001 - 1000) as f64 * 0.37;
            let hi = lo + (a.next() % 4001) as f64 * 0.0625;
            main.f(rng.uniform(lo, hi));
        } else if r < 66 {
            let mu = (a.next() % 201 - 100) as f64 * 0.25;
            let sigma = (a.next() % 40 + 1) as f64 * 0.125;
            let g = rng.gauss(mu, sigma);
            gauss.f(g);
            if let Some(d) = dump.as_deref_mut() {
                d.push(g);
            }
        } else if r < 70 {
            main.i(rng.randrange(1 + a.next() % 1000).unwrap() as i128);
        } else if r < 72 {
            let start = a.next() % 2001 - 1000;
            let stop = start + 1 + a.next() % 500;
            main.i(rng.randrange_step(start, stop, 1).unwrap() as i128);
        } else if r < 74 {
            let start = a.next() % 201 - 100;
            let size = 1 + a.next() % 7;
            let step = size * if a.next() % 2 != 0 { 1 } else { -1 };
            let stop = start + step * (1 + a.next() % 40);
            main.i(rng.randrange_step(start, stop, step).unwrap() as i128);
        } else if r < 77 {
            let lo = a.next() % 21 - 10;
            let hi = lo + a.next() % 50;
            main.i(rng.randint(lo, hi).unwrap() as i128);
        } else if r < 84 {
            let n = 1 + a.next() % 25;
            let k = 1 + a.next() % 6;
            let mut w = Vec::with_capacity(n as usize);
            for _ in 0..n {
                if a.next() % 4 == 0 {
                    w.push(0.0);
                } else {
                    let x = a.next() as f64 * 2f64.powi(-31);
                    w.push(x * (1 + a.next() % 8) as f64);
                }
            }
            if w.iter().all(|&v| v == 0.0) {
                w[0] = 1.0;
            }
            for v in rng.choices_weighted(&w, k as usize).unwrap() {
                main.i(v as i128);
            }
        } else if r < 87 {
            let n = 1 + a.next() % 40;
            let k = 1 + a.next() % 6;
            for v in rng.choices_uniform(n as usize, k as usize) {
                main.i(v as i128);
            }
        } else if r < 91 {
            let mut lst: Vec<i128> = (0..a.next() % 25).map(|v| v as i128).collect();
            rng.shuffle(&mut lst);
            for v in lst {
                main.i(v);
            }
        } else if r < 96 {
            main.i(rng.getrandbits(1 + (a.next() % 64) as u32) as i128);
        } else if r < 98 {
            let hi = a.next();
            let n = 1 + ((hi << 31) | a.next());
            main.i(rng.randrange(n).unwrap() as i128);
        } else {
            let n = 1 + a.next() % 100_000;
            main.i(rng.choice_index(n as usize).unwrap() as i128);
        }
    }
}

fn from_hex(s: &str) -> Vec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}

fn seeded(kind: &str, seed: &str) -> PyRandom {
    match kind {
        "int" => PyRandom::from_magnitude_be(&from_hex(seed.trim_start_matches('-'))),
        "str" => PyRandom::from_str_seed(seed),
        _ => panic!("unknown seed kind {kind:?}"),
    }
}

struct Case {
    kind: String,
    seed: String,
    n_main: u64,
    sha_main: String,
    n_gauss: u64,
    sha_gauss: String,
    probe: Vec<String>,
}

fn cases() -> Vec<Case> {
    let text = std::fs::read_to_string(format!("{DATA}/pyrandom.tsv")).expect("run python scripts/rust_vectors.py");
    text.lines()
        .filter(|l| !l.starts_with('#') && !l.is_empty())
        .map(|l| {
            let f: Vec<&str> = l.split('\t').collect();
            Case {
                kind: f[0].into(),
                seed: f[1].into(),
                n_main: f[2].parse().unwrap(),
                sha_main: f[3].into(),
                n_gauss: f[4].parse().unwrap(),
                sha_gauss: f[5].into(),
                probe: f[6].split(',').map(String::from).collect(),
            }
        })
        .collect()
}

/// Every random case: the seeding probe, then the program's results (bit for bit), then the gauss results.
/// gauss() also goes through cos, sin and log, so it is reported separately (see `gauss_values_against_python`).
#[test]
fn random_matches_python() {
    let cases = cases();
    let (mut draws, mut results, mut gauss_bad) = (0u64, 0u64, Vec::new());
    for (k, c) in cases.iter().enumerate() {
        let mut probe = seeded(&c.kind, &c.seed);
        let mut got: Vec<String> = Vec::new();
        for _ in 0..3 {
            got.push(
                probe
                    .random()
                    .to_le_bytes()
                    .iter()
                    .map(|b| format!("{b:02x}"))
                    .collect(),
            );
        }
        for _ in 0..3 {
            got.push(probe.getrandbits(32).to_string());
        }
        assert_eq!(
            got, c.probe,
            "case {k} ({} seed {:?}): first values differ",
            c.kind, c.seed
        );

        let mut rng = seeded(&c.kind, &c.seed);
        let (mut main, mut gauss) = (Stream::new(), Stream::new());
        program(&mut rng, &mut Args::new(k as u64), &mut main, &mut gauss, None);
        assert_eq!(main.n, c.n_main, "case {k}: number of results");
        assert_eq!(gauss.n, c.n_gauss, "case {k}: number of gauss results");
        assert_eq!(
            main.hex(),
            c.sha_main,
            "case {k} ({} seed {:?}): results differ from Python",
            c.kind,
            c.seed
        );
        if gauss.hex() != c.sha_gauss {
            gauss_bad.push(k);
        }
        draws += rng.draws();
        results += c.n_main + c.n_gauss;
    }
    println!(
        "{} cases, {results} results, {draws} draws; gauss streams differing: {}",
        cases.len(),
        gauss_bad.len()
    );
    assert!(
        draws >= 10_000_000,
        "the plan asks for at least 10 million draws, got {draws}"
    );
    if cfg!(all(feature = "sysmath", windows)) {
        // the system maths library is the one Python used to write the vectors (Windows): gauss must match exactly
        assert!(gauss_bad.is_empty(), "gauss differs from Python in cases {gauss_bad:?}");
    }
}

/// With `PYRANDOM_GAUSS_DUMP` pointing at the gauss.bin that `python scripts/rust_vectors.py --dump-gauss DIR`
/// writes, counts how many gauss values differ from Python's and by how many units in the last place.
#[test]
#[ignore]
fn gauss_values_against_python() {
    let path = std::env::var("PYRANDOM_GAUSS_DUMP").expect("set PYRANDOM_GAUSS_DUMP to gauss.bin");
    let bytes = std::fs::read(path).unwrap();
    let want: Vec<f64> = bytes
        .as_chunks::<8>()
        .0
        .iter()
        .map(|c| f64::from_le_bytes(*c))
        .collect();
    let mut got = Vec::with_capacity(want.len());
    for (k, c) in cases().iter().enumerate() {
        let mut rng = seeded(&c.kind, &c.seed);
        program(
            &mut rng,
            &mut Args::new(k as u64),
            &mut Stream::new(),
            &mut Stream::new(),
            Some(&mut got),
        );
    }
    assert_eq!(got.len(), want.len());
    let mut by_ulps = std::collections::BTreeMap::new();
    for (g, w) in got.iter().zip(&want) {
        let d = (g.to_bits() as i64 - w.to_bits() as i64).unsigned_abs();
        *by_ulps.entry(d.min(1000)).or_insert(0u64) += 1;
    }
    println!(
        "maths: {}; {} gauss values; ulps apart -> count: {by_ulps:?}",
        pymath::BACKEND,
        want.len()
    );
}

/// round, // and %, sum and crc32 against Python (tests/data/pynumbers.tsv).
#[test]
fn numbers_match_python() {
    let text = std::fs::read_to_string(format!("{DATA}/pynumbers.tsv")).unwrap();
    let want: std::collections::HashMap<&str, (u64, &str)> = text
        .lines()
        .filter(|l| !l.starts_with('#') && !l.is_empty())
        .map(|l| {
            let f: Vec<&str> = l.split('\t').collect();
            (f[0], (f[2].parse().unwrap(), f[3]))
        })
        .collect();
    let mut a = Args::new(1_000_000);
    let check = |name: &str, s: Stream| {
        let (n, sha) = want[name];
        assert_eq!(s.n, n, "{name}: number of results");
        assert_eq!(s.hex(), sha, "{name}: results differ from Python");
    };

    let mut s = Stream::new();
    for _ in 0..10_000_000 {
        let kind = a.next() % 3;
        let d = (a.next() % 7) as u32;
        let mut x = match kind {
            0 => {
                let hi = a.next() << 21;
                let m = (hi ^ a.next()) & ((1i64 << 52) - 1);
                let e = (a.next() % 61 - 30) as i32;
                (1.0 + m as f64 / 2f64.powi(52)) * 2f64.powi(e)
            }
            1 => {
                let whole = (a.next() % 1000) as f64;
                let odd = 2 * (a.next() % (1i64 << d)) + 1;
                whole + odd as f64 / (1u64 << (d + 1)) as f64
            }
            _ => (a.next() % 100_000) as f64 / 10u64.pow(d + 1) as f64,
        };
        if a.next() % 2 != 0 {
            x = -x;
        }
        s.f(py::round(x, d));
        s.i(py::round_int(x) as i128);
    }
    check("round", s);

    let mut s = Stream::new();
    for _ in 0..1_000_000 {
        let p = a.next() % 20001 - 10000;
        let q = match a.next() % 199 - 99 {
            0 => 7,
            q => q,
        };
        s.i(py::floordiv(p, q) as i128);
        s.i(py::modulo(p, q) as i128);
        let x = (a.next() % 20001 - 10000) as f64 * 0.13;
        let y = match (a.next() % 2001 - 1000) as f64 * 0.07 {
            0.0 => 0.5,
            y => y,
        };
        s.f(py::floordiv_f(x, y));
        s.f(py::modulo_f(x, y));
    }
    check("divmod", s);

    let mut s = Stream::new();
    for _ in 0..100_000 {
        let n = 1 + a.next() % 20;
        let xs: Vec<f64> = (0..n)
            .map(|_| {
                let v = (a.next() % 2_000_001 - 1_000_000) as f64 * 1e-3;
                v * (a.next() % 9 + 1) as f64
            })
            .collect();
        s.f(py::sum(xs));
    }
    check("sum", s);

    let mut s = Stream::new();
    for k in 0..20_000 {
        s.i(py::crc32(&format!("react|{k}|{}é", k % 3)) as i128);
    }
    check("crc32", s);
}
