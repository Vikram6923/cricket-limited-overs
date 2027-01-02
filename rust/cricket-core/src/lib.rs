//! The match engine, ported from the Python package `engine/` (docs/rust_rewrite_plan.md).
//!
//! Python stays the reference: for the same seed this crate must play the same match ball by ball, checked against
//! `tests/golden/limited_overs.json`. Each module here is a port of the Python module of the same name and starts
//! with `// Port of engine/<file>.py`.
//!
//! Rules for this crate: pure logic. It reads data only as bytes or values handed to it by the caller, and does no
//! file or network I/O, keeps no clock, starts no threads and prints nothing, so the same code runs natively, in
//! WebAssembly and inside phone apps.

/// The entries of an object being written (serde's `SerializeMap`), in this order.
macro_rules! entries {
    ($m:ident, $($k:literal: $v:expr),+ $(,)?) => {
        $($m.serialize_entry($k, &$v)?;)+
    };
}

pub mod abroad;
pub mod aging;
pub mod auction;
pub mod ballmodel;
pub mod belief;
pub mod boundaries;
pub mod captain;
pub mod career;
pub mod careers;
pub mod compact;
pub mod conditions;
pub mod control;
pub mod currency;
pub mod data;
mod decisions;
pub mod draft;
mod drs;
mod exact;
mod fielding;
pub mod first_class;
pub mod growth;
pub mod history;
pub mod home_league;
pub mod impact;
mod ipl_link;
pub mod judge;
pub mod leagues;
pub mod life;
pub mod local_sides;
pub mod look;
pub mod made;
pub mod r#match;
pub mod nations;
pub mod one_player;
pub mod pathway;
pub mod periods;
pub mod player_career;
pub mod py;
pub mod pymath;
pub mod pyrand;
pub mod rain;
mod ready;
pub mod render;
pub mod scorebook;
pub mod season_book;
pub mod selection;
pub mod situation;
pub mod stand_in;
pub mod state_career;
pub mod tables;
mod test_balls;
pub mod test_captain;
pub mod test_career;
pub mod test_conditions;
mod test_control;
pub mod test_match;
mod test_one_player;
pub mod test_records;
pub mod test_report;
pub mod test_selection;
pub mod test_series;
pub mod test_situation;
pub mod test_tables;
pub mod test_tournament;
pub mod test_wdl;
pub mod tournament;
pub mod tours;

/// The commit of `main` whose Python engine this crate matches (`rust/SYNCED_WITH`; section 6 of the plan).
pub const SYNCED_WITH: &str = include_str!("../../SYNCED_WITH");

/// This crate's version.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// The `main` commit this crate matches, without the file's line ending.
pub fn synced_with() -> &'static str {
    SYNCED_WITH.trim()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn synced_with_is_a_full_commit_id() {
        let c = synced_with();
        assert_eq!(
            c.len(),
            40,
            "rust/SYNCED_WITH must hold a full 40-character commit id, got {c:?}"
        );
        assert!(
            c.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()),
            "not a commit id: {c:?}"
        );
    }
}
