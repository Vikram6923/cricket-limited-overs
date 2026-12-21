//! `cricket`: the command line for the Rust engine (docs/rust_rewrite_plan.md, section 3.1).
//!
//!     cricket version      the crate version and the `main` commit the engine matches
//!
//! Later phases add `play` (a JSON spec in, the card JSON out, `--trace` for the per-ball trace), `bench` and `load`.

use std::process::ExitCode;

const USAGE: &str = "usage: cricket version";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("version") => {
            println!(
                "cricket-core {} (engine of main at {})",
                cricket_core::VERSION,
                cricket_core::synced_with()
            );
            ExitCode::SUCCESS
        }
        Some("-h" | "--help" | "help") => {
            println!("{USAGE}");
            ExitCode::SUCCESS
        }
        _ => {
            eprintln!("{USAGE}");
            ExitCode::from(2)
        }
    }
}
