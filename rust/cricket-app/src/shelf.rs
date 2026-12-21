//! The app behind one function that takes a JSON text and gives one back, for a host in another language (a web
//! worker, a phone's shell). `Shelf` is the `Host` it runs on: it knows the keys of everything kept, holds the texts
//! at hand, and lists what changed for the outside to store.
//!
//! In: {"op", "now": seconds since 1970, "tz": minutes ahead of UTC, "seed": a random number, ..} with op
//!   "start"  first, once: {"keys": [every key kept], "texts": {key: text}} (the texts of `small` keys)
//!   "call"   {"method", "url", "body": text}
//!   "text"   {"key", "text"}: a text an answer asked for
//!   "work"   take the run one step on
//! Out: {"status", "body": text, "changes": [..], "more": is there work?}. Status 0: send the text of the key in
//! "body", then make the call again. Changes, to be stored in order: ["put", key, text], ["remove", prefix],
//! ["copy", from prefix, to prefix].

use crate::{App, Host, Kept, Response};
use cricket_core::data::Data;
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Default)]
pub struct Shelf {
    now: f64,
    tz: i64,
    seed: i64,
    /// key -> its text, or None if only the outside has it
    texts: BTreeMap<String, Option<String>>,
    changes: Vec<Value>,
}

/// Texts held all the time; the others (scorecards, results) are fetched when asked for.
pub fn small(key: &str) -> bool {
    !key.contains('/') || key.ends_with("/meta.json")
}

impl Shelf {
    fn under(&self, prefix: &str) -> Vec<String> {
        let from = self.texts.range(prefix.to_string()..);
        from.map(|(k, _)| k)
            .take_while(|k| k.starts_with(prefix))
            .cloned()
            .collect()
    }
}

/// The day of `days` since 1970 as (year, month, day).
fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, doy - (153 * mp + 2) / 5 + 1)
}

impl Host for Shelf {
    fn now(&self) -> f64 {
        self.now
    }

    fn local_time(&self, t: f64) -> String {
        let min = (t / 60.0).floor() as i64 + self.tz;
        let (y, m, d) = civil(min.div_euclid(1440));
        let min = min.rem_euclid(1440);
        format!("{y:04}-{m:02}-{d:02} {:02}:{:02}", min / 60, min % 60)
    }

    fn new_seed(&mut self) -> i64 {
        self.seed.rem_euclid(1 << 30)
    }

    fn get(&self, key: &str) -> Kept {
        match self.texts.get(key) {
            None => Kept::Nothing,
            Some(None) => Kept::Later,
            Some(Some(t)) => Kept::Text(t.clone()),
        }
    }

    fn put(&mut self, key: &str, text: String) {
        self.changes.push(json!(["put", key, text]));
        self.texts.insert(key.into(), Some(text));
    }

    fn keys(&self, prefix: &str) -> Vec<String> {
        self.under(prefix)
    }

    fn remove(&mut self, prefix: &str) {
        let gone = self.under(prefix);
        if !gone.is_empty() {
            self.changes.push(json!(["remove", prefix]));
        }
        for k in gone {
            self.texts.remove(&k);
        }
    }

    fn copy(&mut self, from: &str, to: &str) {
        self.changes.push(json!(["copy", from, to]));
        for k in self.under(from) {
            let text = self.texts[&k].clone();
            self.texts.insert(format!("{to}{}", &k[from.len()..]), text);
        }
    }
}

/// The app and its shelf.
pub struct Counter {
    app: App<Shelf>,
}

impl Counter {
    pub fn new(data: &'static Data) -> Counter {
        Counter {
            app: App::new(data, Shelf::default()),
        }
    }

    /// Take a message, give the answer (see the top of this file).
    pub fn message(&mut self, text: &str) -> String {
        let m: Value = serde_json::from_str(text).unwrap_or(Value::Null);
        let str = |k: &str| m[k].as_str().unwrap_or("");
        let shelf = &mut self.app.host;
        shelf.now = m["now"].as_f64().unwrap_or(shelf.now);
        shelf.tz = m["tz"].as_i64().unwrap_or(shelf.tz);
        shelf.seed = m["seed"].as_i64().unwrap_or(shelf.seed);
        let done = |body: &str| Response {
            status: 200,
            body: body.into(),
        };
        let r = match str("op") {
            "start" => {
                let keys = m["keys"].as_array().into_iter().flatten().filter_map(Value::as_str);
                shelf.texts = keys.map(|k| (k.to_string(), None)).collect();
                for (k, t) in m["texts"].as_object().into_iter().flatten() {
                    shelf.texts.insert(k.clone(), t.as_str().map(String::from));
                }
                self.app.resume();
                done("")
            }
            "call" => self.app.handle(str("method"), str("url"), str("body")),
            "text" => {
                shelf
                    .texts
                    .insert(str("key").into(), m["text"].as_str().map(String::from));
                done("")
            }
            "work" => {
                self.app.work();
                done("")
            }
            op => Response {
                status: 400,
                body: json!({"error": format!("unknown op {op:?}")}).to_string(),
            },
        };
        let more = self.app.working();
        let shelf = &mut self.app.host;
        // an answer that needs a text comes again with it; otherwise the long texts are the outside's to hold
        if r.status != 0 && str("op") != "text" {
            for (_, t) in shelf.texts.iter_mut().filter(|(k, _)| !small(k)) {
                *t = None;
            }
        }
        json!({"status": r.status, "body": r.body, "changes": std::mem::take(&mut shelf.changes), "more": more})
            .to_string()
    }
}
