//! The app for a web worker (webui/offline/engine.js), over a plain C interface, so that `cargo build --target
//! wasm32-unknown-unknown` is all it takes:
//!
//! ```text
//! p = room(n)          room for a message of n bytes, to be written at p
//! a = message()        take it (cricket-app/src/shelf.rs says what messages there are); its answer starts at a
//! m = answer_len()     and is m bytes, to be read before the next call
//! ```
//!
//! The host gives three functions: `size(name, len)`, a data file's size (-1: there is none), `read(to)`, copying the
//! file last asked about, and `log(text, len)`, for what a crash said.

use cricket_app::Counter;
use cricket_core::data::{Data, Source};
use std::cell::RefCell;

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "host")]
unsafe extern "C" {
    fn size(name: *const u8, len: usize) -> i32;
    fn read(to: *mut u8);
    fn log(text: *const u8, len: usize);
}

/// The host of a test outside the browser: the repository's data folder.
#[cfg(not(target_arch = "wasm32"))]
mod outside {
    use std::cell::RefCell;

    thread_local!(static FILE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) });

    pub unsafe fn size(name: *const u8, len: usize) -> i32 {
        let name = std::str::from_utf8(unsafe { std::slice::from_raw_parts(name, len) }).expect("a name");
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../data/");
        match std::fs::read(format!("{dir}{name}")) {
            Ok(b) => FILE.with_borrow_mut(|f| {
                *f = b;
                f.len() as i32
            }),
            Err(_) => -1,
        }
    }

    pub unsafe fn read(to: *mut u8) {
        FILE.with_borrow_mut(|f| {
            unsafe { std::ptr::copy_nonoverlapping(f.as_ptr(), to, f.len()) };
            f.clear();
        });
    }

    pub unsafe fn log(text: *const u8, len: usize) {
        eprintln!(
            "{}",
            String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(text, len) })
        );
    }
}
#[cfg(not(target_arch = "wasm32"))]
use outside::{log, read, size};

struct HostFiles;

impl Source for HostFiles {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        let n = usize::try_from(unsafe { size(path.as_ptr(), path.len()) }).ok()?;
        let mut out = Vec::with_capacity(n);
        // SAFETY: the host copies the n bytes it has just promised
        unsafe {
            read(out.as_mut_ptr());
            out.set_len(n);
        }
        Some(out)
    }
}

struct State {
    app: Counter,
    message: Vec<u8>,
    answer: String,
}

thread_local!(static STATE: RefCell<Option<State>> = const { RefCell::new(None) });

fn with<T>(f: impl FnOnce(&mut State) -> T) -> T {
    STATE.with_borrow_mut(|s| {
        f(s.get_or_insert_with(|| {
            std::panic::set_hook(Box::new(|e| {
                let text = e.to_string();
                unsafe { log(text.as_ptr(), text.len()) }
            }));
            State {
                app: Counter::new(Box::leak(Box::new(Data::new(HostFiles)))),
                message: Vec::new(),
                answer: String::new(),
            }
        }))
    })
}

/// Room for a message of n bytes.
#[unsafe(no_mangle)]
pub extern "C" fn room(n: usize) -> *mut u8 {
    with(|s| {
        s.message = vec![0; n];
        s.message.as_mut_ptr()
    })
}

/// Take the message written in `room`'s bytes; where its answer starts.
#[unsafe(no_mangle)]
pub extern "C" fn message() -> *const u8 {
    with(|s| {
        let m = String::from_utf8_lossy(&std::mem::take(&mut s.message)).into_owned();
        s.answer = s.app.message(&m);
        s.answer.as_ptr()
    })
}

/// The length of the last answer in bytes.
#[unsafe(no_mangle)]
pub extern "C" fn answer_len() -> usize {
    with(|s| s.answer.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn send(m: &str) -> String {
        let p = room(m.len());
        unsafe { std::ptr::copy_nonoverlapping(m.as_ptr(), p, m.len()) };
        let a = message();
        String::from_utf8(unsafe { std::slice::from_raw_parts(a, answer_len()) }.to_vec()).expect("text")
    }

    /// A match through the C interface, as the worker plays one.
    #[test]
    fn a_match_through_the_interface() {
        let a = send(r#"{"op": "start", "now": 1.0, "tz": 0, "seed": 9, "keys": [], "texts": {}}"#);
        assert!(a.contains(r#""status":200"#), "{a}");
        let run = r#"{"op": "call", "method": "POST", "url": "/api/run", "body": "{\"mode\": \"series\", \"fmt\": \"t20\",
            \"comp\": \"t20i_full\", \"year\": 2024, \"team1\": \"India T20 2024\", \"team2\": \"Australia T20 2024\"}"}"#;
        let a = send(&run.replace('\n', " "));
        assert!(a.ends_with(r#""more":true}"#), "{a}");
        while send(r#"{"op": "work"}"#).ends_with(r#""more":true}"#) {}
        let a = send(r#"{"op": "call", "method": "GET", "url": "/api/status"}"#);
        assert!(a.contains(r#"\"status\":\"done\""#), "{a}");
    }
}
