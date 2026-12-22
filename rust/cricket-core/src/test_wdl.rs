//! Win / draw / loss chances in a Test from the state of the match (engine/test_wdl.py): the three-band chart, each
//! player's impact and the turning point. They never change how a match is played.

use crate::data::Data;
use crate::py;
use crate::test_tables as tt;
use serde_json::{Value, json};

const SESSION_NAMES: [&str; 3] = ["before lunch", "between lunch and tea", "after tea"];

/// `WDL`: the table, read by linear interpolation over the lead and the overs left.
pub struct Wdl {
    x0: i64,
    xs: i64,
    nx: usize,
    ls: i64,
    nl: usize,
    pub runs_per_win: f64,
    /// [innings - 1][wickets] -> flat list over (overs left, x), in thousandths
    win: [Vec<Vec<u16>>; 4],
    draw: [Vec<Vec<u16>>; 4],
}

/// Where a state falls: the first of its four nodes, and the shares towards the next ones.
struct At {
    k: usize,
    tx: f64,
    tl: f64,
}

impl Wdl {
    fn new(mut t: tt::Wdl) -> Wdl {
        let mut take = |win: bool| {
            let m = if win { &mut t.win } else { &mut t.draw };
            ["1", "2", "3", "4"].map(|i| m.shift_remove(i).expect("four innings"))
        };
        let (win, draw) = (take(true), take(false));
        Wdl {
            x0: t.x0,
            xs: t.x_step,
            nx: t.nx,
            ls: t.l_step,
            nl: t.nl,
            runs_per_win: t.runs_per_win,
            win,
            draw,
        }
    }

    fn at(&self, x: i64, left: f64) -> At {
        let clip = |v: f64, n: usize| {
            if v < 0.0 { 0.0 } else { py::min2(v, n as f64 - 1.000001) }
        };
        let fx = clip((x - self.x0) as f64 / self.xs as f64, self.nx);
        let fl = clip(left / self.ls as f64, self.nl);
        let (xi, li) = (fx as usize, fl as usize);
        At {
            k: li * self.nx + xi,
            tx: fx - xi as f64,
            tl: fl - li as f64,
        }
    }

    fn read(&self, at: &At, v: impl Fn(usize) -> f64) -> f64 {
        let (k, nx) = (at.k, self.nx);
        let a = v(k) + (v(k + 1) - v(k)) * at.tx;
        let b = v(k + nx) + (v(k + nx + 1) - v(k + nx)) * at.tx;
        a + (b - a) * at.tl
    }

    fn rows(&self, innings: i64, wkts: i64) -> (&[u16], &[u16]) {
        let (i, w) = (innings.min(4) as usize - 1, wkts.min(9) as usize);
        (&self.win[i][w], &self.draw[i][w])
    }

    /// `value`: the batting side's chance of winning plus half the chance of a draw.
    pub fn value(&self, innings: i64, wkts: i64, x: i64, left: f64) -> f64 {
        let (w, d) = self.rows(innings, wkts);
        self.read(&self.at(x, left), |k| {
            f64::from(w[k]) / 1000.0 + f64::from(d[k]) / 1000.0 / 2.0
        })
    }

    /// `probs`: (the batting side wins, the match is drawn).
    pub fn probs(&self, innings: i64, wkts: i64, x: i64, left: f64) -> (f64, f64) {
        let (w, d) = self.rows(innings, wkts);
        let at = self.at(x, left);
        let pw = self.read(&at, |k| f64::from(w[k]) / 1000.0);
        let pd = self.read(&at, |k| f64::from(d[k]) / 1000.0);
        let s = pw + pd;
        if s > 1.0 { (pw / s, pd / s) } else { (pw, pd) }
    }
}

/// `table`: None until data/engine/wdl_test.json has been built.
pub fn table(data: &Data) -> Option<&Wdl> {
    data.tests
        .wdl
        .get_or_init(|| Data::must(data.parse_optional::<tt::Wdl>("engine/wdl_test.json")).map(Wdl::new))
        .as_ref()
}

fn int(v: &Value) -> i64 {
    v.as_i64().unwrap_or_else(|| panic!("an int, not {v}"))
}

fn score(o: &Value) -> String {
    let (t, w) = (int(&o["total"]), int(&o["wickets"]));
    if w >= 10 { t.to_string() } else { format!("{t}/{w}") }
}

/// `turning_point`: the session that moved the match most towards the side that won it.
pub fn turning_point(card: &Value) -> Option<Value> {
    // (day, session, innings, over, value for the side that batted first)
    let mut seq: Vec<(i64, i64, &Value, &Value, f64)> = Vec::new();
    let inns = card["innings"].as_array()?;
    for inn in inns {
        for o in inn["overs_log"].as_array().into_iter().flatten() {
            if let Some(w) = o.get("wdl").and_then(Value::as_array) {
                let p = |i: usize| w[i].as_f64().expect("a chance");
                seq.push((int(&o["day"]), int(&o["session"]), inn, o, p(0) + p(1) / 2.0));
            }
        }
    }
    if seq.len() < 2 {
        return None;
    }
    let first = inns[0]["team"].as_str().expect("a team");
    let other = card["teams"]
        .as_array()?
        .iter()
        .filter_map(Value::as_str)
        .find(|t| *t != first)
        .unwrap_or(first);
    let win = card["result"]
        .get("winner")
        .and_then(Value::as_str)
        .filter(|w| !w.is_empty());
    let sign = win.map_or(0.0, |w| if w == first { 1.0 } else { -1.0 });
    let mut swings: Vec<(f64, usize, usize)> = Vec::new();
    let (mut prev, mut k) = (0.5, 0);
    while k < seq.len() {
        let mut j = k;
        while j + 1 < seq.len() && (seq[j + 1].0, seq[j + 1].1) == (seq[k].0, seq[k].1) {
            j += 1;
        }
        swings.push((seq[j].4 - prev, k, j));
        prev = seq[j].4;
        k = j + 1;
    }
    let towards: Vec<_> = swings.iter().copied().filter(|s| s.0 * sign > 0.0).collect();
    let pool = if towards.is_empty() { swings } else { towards };
    let (sw, k, j) = py::max_by_key(pool, |s| s.0.abs())?;
    let (day, ses, inn, o0, _) = seq[k];
    // the same innings' last over of the session
    let o1 = seq[k..=j]
        .iter()
        .rev()
        .find(|x| std::ptr::eq(x.2, inn))
        .expect("its own over")
        .3;
    let start = (
        int(&o0["total"]) - int(&o0["runs"]),
        int(&o0["wickets"]) - int(&o0["wkts"]),
    );
    let was = format!("{}/{}", start.0, start.1);
    let gainer = if sw > 0.0 { first } else { other };
    let team = inn["team"].as_str().expect("a team");
    let text = format!(
        "Turning point: day {day}, {} ({team} from {was} to {}{}) swung the match {:.0}% towards {gainer}",
        SESSION_NAMES[ses.min(3) as usize - 1],
        score(o1),
        if int(&o1["wickets"]) >= 10 { ", all out" } else { "" },
        sw.abs() * 100.0
    );
    Some(
        json!({"day": day, "session": ses, "innings": inn["number"], "over": o1["over"],
                "swing": py::round(sw.abs(), 3), "towards": gainer, "team": team, "from": was, "to": score(o1),
                "text": text}),
    )
}
