//! Money in a career as one player, in the currency of his country (engine/currency.py). The career counts in lakh of Indian
//! rupees; only what is shown is changed.

use crate::first_class::general;
use crate::py;
use serde_json::{Value, json};

/// A nation, its sign, Indian rupees to one of it, and whether it counts in lakh and crore (`CURRENCY`).
const CURRENCY: [(&str, &str, f64, bool); 9] = [
    ("India", "₹", 1.0, true),
    ("Australia", "A$", 57.0, false),
    ("England", "£", 112.0, false),
    ("New Zealand", "NZ$", 51.0, false),
    ("South Africa", "R", 4.8, false),
    ("Pakistan", "PKR ", 0.31, true),
    ("Sri Lanka", "LKR ", 0.29, false),
    ("Bangladesh", "Tk ", 0.72, true),
    ("West Indies", "US$", 87.0, false),
];

fn of(nation: &str) -> (&'static str, f64, bool) {
    let (_, sign, rate, indian) = CURRENCY.iter().find(|c| c.0 == nation).unwrap_or(&CURRENCY[0]);
    (sign, *rate, *indian)
}

/// `cash`: "₹25 lakh", "A$43,900", "£1.34 million".
pub fn cash(lakh: f64, nation: &str) -> String {
    let (sign, rate, indian) = of(nation);
    let v = lakh * 1e5 / rate;
    if indian && v >= 1e7 {
        return format!("{sign}{:.2} crore", v / 1e7);
    }
    if indian && v >= 1e5 {
        return format!("{sign}{} lakh", general(three(v / 1e5)));
    }
    if !indian && v >= 1e6 {
        return format!("{sign}{:.2} million", v / 1e6);
    }
    format!("{sign}{}", commas(py::round_int(three(v))))
}

/// `f"{n:,}"`
fn commas(n: i64) -> String {
    let (digits, mut out) = (n.abs().to_string(), String::new());
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    if n < 0 { format!("-{out}") } else { out }
}

/// `_three`: three figures are enough.
fn three(v: f64) -> f64 {
    let near = |x: f64| (x + 0.5).trunc();
    if v <= 0.0 {
        0.0
    } else if v >= 100.0 {
        let k = 10f64.powi((v as i64).to_string().len() as i32 - 3);
        near(v / k) * k
    } else if v >= 10.0 {
        near(v * 10.0) / 10.0
    } else {
        near(v * 100.0) / 100.0
    }
}

/// `spec`: a nation's currency, for the page.
pub fn spec(nation: &str) -> Value {
    let (sign, rate, indian) = of(nation);
    json!({"sign": sign, "rate": rate, "indian": indian})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_as_a_page_shows_it() {
        for (lakh, nation, shown) in [
            (25.0, "India", "₹25 lakh"),
            (1825.0, "India", "₹18.25 crore"),
            (0.6, "India", "₹60,000"),
            (25.0, "Australia", "A$43,900"),
            (1500.0, "England", "£1.34 million"),
            (0.0, "England", "£0"),
            (-3.0, "Nowhere", "₹0"),
        ] {
            assert_eq!(cash(lakh, nation), shown);
        }
    }
}
