//! Phase 2 check (docs/rust_rewrite_plan.md): the repository's data files load into the typed structs.
//!
//! Every limited-overs table must parse with no field left over (the structs deny unknown fields), so a table that
//! gains a key on `main` fails here first. Player-by-player equality with Python is scripts/rust_players.py.

use cricket_core::data::{Data, Fmt, MemSource, Mode, Source};
use std::path::PathBuf;

struct Dir(PathBuf);

impl Source for Dir {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        std::fs::read(self.0.join(path)).ok()
    }
}

fn data() -> Data {
    Data::new(Dir(PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../data"))))
}

#[test]
fn every_file_parses() {
    let d = data();
    for fmt in [Fmt::T20, Fmt::Odi] {
        d.check(fmt).unwrap_or_else(|e| panic!("{e}"));
        assert!(d.situation(fmt).is_some(), "{fmt}: situation table");
        assert!(
            d.venues(fmt).is_some() && d.dls(fmt).is_some() && d.rain(fmt).is_some(),
            "{fmt}: tables"
        );
        assert!(!d.basics(fmt).keepers.is_empty(), "{fmt}: keepers");
    }
    d.check(Fmt::Test).unwrap_or_else(|e| panic!("{e}"));
    assert!(d.impact(Fmt::T20).is_some() && d.impact(Fmt::Odi).is_none());
    assert!(d.depth(Fmt::T20).is_some());
    assert_eq!(d.super_over().chase.len(), d.super_over().need_edges.len() + 1);
}

#[test]
fn players_and_baselines_build() {
    let d = data();
    let p = d.player(Fmt::T20, "dcce6f09", None, None, None, Mode::Blend);
    assert_eq!(p.name, "DA Warner");
    assert!(p.rated_bat && p.bat.len() == 3);
    let q = d.player(
        Fmt::T20,
        "nobody",
        Some("A N Other"),
        Some("India"),
        Some((2010, 2014)),
        Mode::Only,
    );
    assert!(!q.rated_bat && q.team == "India" && q.name == "A N Other");
    let b = d.baseline(Fmt::T20, "ipl", 2019).unwrap();
    assert_eq!(b.len(), 3);
    assert!(b[0].runs > 0.5 && b[0].runs < 2.0);
    assert!(d.baseline(Fmt::T20, "no-such-league", 2019).is_err());
    assert_eq!(d.resolve(Fmt::T20, "DA Warner").unwrap(), "dcce6f09");
    assert!(d.resolve(Fmt::T20, "Nobody Atall").is_err());
    // by his full name too
    let hits = d.search(Fmt::T20, "Virat", 2);
    assert_eq!((hits[0].1.as_str(), hits[1].1.as_str()), ("V Kohli", "Virat Singh"));
}

#[test]
fn a_missing_file_is_reported_not_guessed() {
    let d = Data::new(MemSource::default());
    let e = d.check(Fmt::T20).unwrap_err();
    assert_eq!(e.path, "ratings_t20.json");
    assert!(d.situation(Fmt::T20).is_none());
}
