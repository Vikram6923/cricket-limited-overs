//! DLS resources and targets, and bowlers' quotas (engine/rain.py). The rain profiles themselves come with
//! phase 3b.

use crate::data::Fmt;
use crate::pymath;
use crate::situation::Situation;
use crate::tables::Dls as Table;

/// Fewest overs a side must face for a result (`MIN_OVERS`).
pub fn min_overs(fmt: Fmt) -> i64 {
    match fmt {
        Fmt::Odi => 20,
        _ => 5,
    }
}

/// `quota`: most overs one bowler may bowl, a fifth of the innings rounded up.
pub fn quota(max_overs: i64) -> i64 {
    1.max((max_overs + 4).div_euclid(5))
}

/// `DLS`.
pub struct Dls<'d> {
    n: i64,
    g: f64,
    p: Option<&'d Table>,
    z_full: f64,
    pub r1: Option<f64>,
    pub r2: Option<f64>,
}

impl<'d> Dls<'d> {
    pub fn new(sit: &Situation<'d>, table: Option<&'d Table>) -> Dls<'d> {
        let n = sit.fmt.overs().expect("a limited-overs format") * 6;
        let mut d = Dls {
            n,
            g: sit.scale,
            p: table,
            z_full: 0.0,
            r1: None,
            r2: None,
        };
        if d.p.is_some() {
            d.z_full = d.z(n as f64 / 6.0, 0);
        }
        d
    }

    fn z(&self, u: f64, w: i64) -> f64 {
        let p = self.p.expect("a DLS table");
        let f = p.f[w as usize];
        p.z0 * f * (1.0 - pymath::exp(-p.b * u / f))
    }

    /// `res`: resources with `balls_left` and `wk` wickets down.
    pub fn res(&self, sit: &Situation, balls_left: i64, wk: i64) -> f64 {
        if balls_left <= 0 || wk >= 10 {
            return 0.0;
        }
        if self.p.is_some() {
            return self.z(balls_left.min(self.n) as f64 / 6.0, wk) / self.z_full;
        }
        sit.par_frac(self.n - balls_left.min(self.n), wk)
    }

    pub fn par(&self, s: i64, r2: f64) -> f64 {
        let r1 = self.r1.expect("R1 set");
        if r2 <= r1 {
            return s as f64 * r2 / r1;
        }
        s as f64 + self.g * (r2 - r1)
    }

    pub fn target(&self, s: i64) -> i64 {
        self.par(s, self.r2.expect("R2 set")).floor() as i64 + 1
    }
}
