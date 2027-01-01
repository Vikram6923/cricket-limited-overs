// The transcendental functions Python's `math` module (and `**` on floats) calls, in one place.
//
// Python calls the platform's C library, which differs between Windows, Linux, Android and iOS in the last bit of
// some results. By default this crate uses the pure-Rust `libm` crate on every target, so the Rust engine gives the
// same bits on a PC, a phone and in a browser (docs/rust_rewrite_plan.md, section 2.2 and open question 6). With the
// `sysmath` feature it calls the system library instead (`f64::exp` and the rest), which on Windows is the same
// library Python uses there (build with `--no-default-features --features sysmath`). The basic operations and `sqrt`
// are exact in IEEE 754 and the same everywhere.
//
// Measured in phase 1 (tests/pyrandom.rs, gauss_values_against_python): of 605,274 gauss() values, `sysmath` on
// Windows gives all of Python's bit for bit; `libm` gives 98.8% exactly, 0.9% one ulp apart and a few further apart.

#[cfg(all(feature = "libm", not(feature = "sysmath")))]
mod imp {
    pub fn exp(x: f64) -> f64 {
        libm::exp(x)
    }
    pub fn log(x: f64) -> f64 {
        libm::log(x)
    }
    pub fn log1p(x: f64) -> f64 {
        libm::log1p(x)
    }
    pub fn pow(x: f64, y: f64) -> f64 {
        libm::pow(x, y)
    }
    pub fn sin(x: f64) -> f64 {
        libm::sin(x)
    }
    pub fn cos(x: f64) -> f64 {
        libm::cos(x)
    }
    pub fn erf(x: f64) -> f64 {
        libm::erf(x)
    }
}

#[cfg(feature = "sysmath")]
mod imp {
    pub fn exp(x: f64) -> f64 {
        x.exp()
    }
    pub fn log(x: f64) -> f64 {
        x.ln()
    }
    pub fn log1p(x: f64) -> f64 {
        x.ln_1p()
    }
    pub fn pow(x: f64, y: f64) -> f64 {
        // really the C library's, as in Python: the compiler would turn a power of 2 into x * x, now and then a bit away
        x.powf(std::hint::black_box(y))
    }
    pub fn sin(x: f64) -> f64 {
        x.sin()
    }
    pub fn cos(x: f64) -> f64 {
        x.cos()
    }
    pub fn erf(x: f64) -> f64 {
        // std has no erf: the C library's, as Python's `math.erf` (checked on every value an auction needs)
        unsafe extern "C" {
            safe fn erf(x: f64) -> f64;
        }
        erf(x)
    }
}

#[cfg(not(any(feature = "libm", feature = "sysmath")))]
compile_error!("cricket-core needs a maths library: the `libm` feature (default) or `sysmath`");

pub use imp::{cos, erf, exp, log, log1p, pow, sin};

/// `math.radians`.
pub fn radians(x: f64) -> f64 {
    x * (std::f64::consts::PI / 180.0)
}

/// `math.sqrt`: correctly rounded on every target.
pub fn sqrt(x: f64) -> f64 {
    x.sqrt()
}

/// Which maths library this build uses ("libm" or "system").
pub const BACKEND: &str = if cfg!(feature = "sysmath") { "system" } else { "libm" };
