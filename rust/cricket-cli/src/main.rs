//! `cricket`: the command line for the Rust engine (docs/rust_rewrite_plan.md, section 3.1).
//!
//!     cricket version                the crate version and the `main` commit the engine matches
//!     cricket players [--data DIR]   build players: one case a line on stdin, tab-separated
//!                                    (fmt, id, first year, last year, mode, name, team; empty = none),
//!                                    one JSON player a line on stdout (scripts/rust_players.py compares them)
//!     cricket load [--data DIR] [--repeat N] [--tsv]
//!                                    time loading the data files and count the memory they hold
//!                                    (scripts/rust_bench_load.py compares with Python)
//!
//!     cricket play [--data DIR] [--trace FILE] [--time]
//!                                    play matches: one JSON spec a line on stdin (simulate_match's arguments,
//!                                    with "team_a" and "team_b"), one JSON scorecard a line on stdout; --trace
//!                                    writes every ball (scripts/trace_match.py's records, with "match": the
//!                                    line's number from 0), for scripts/trace_diff.py; --time writes to stderr
//!                                    the seconds spent playing every match after the first (which loads the
//!                                    data), for scripts/rust_bench_match.py
//!     cricket series [--data DIR]    play series: one JSON line of play_series's arguments on stdin (teams as
//!                                    "team_a" and "team_b"), one JSON result a line on stdout
//!     cricket tournament [--data DIR]
//!                                    play tournaments: one JSON line of play_tournament's arguments, one result
//!     cricket wtc [--data DIR]       a World Test Championship: one JSON line of play_wtc's arguments, one result
//!     cricket firstclass [--data DIR]
//!                                    a domestic first-class season: one JSON line of play_first_class's arguments
//!                                    (the season as "season"), one result
//!     cricket manage [--data DIR]    drafts and auctions: one JSON line each with everything done in it, the states
//!                                    after every step out (src/manage.rs; scripts/rust_manage.py compares)
//!     cricket captain [--data DIR]   play with people captaining: one JSON line a run on stdin, {"call": "match",
//!                                    "series", "tournament" or "wtc", "args": {.., "control": {team: {"manual": [kinds]}}},
//!                                    "answers": [{"choice", "auto", "skip"}, ..]}; out, one JSON line a question as
//!                                    it is asked ({"context", "q"}), answered in order (the computer's choice when
//!                                    the answers run out), then {"reports", "result"} (scripts/rust_captain.py compares)
//!     cricket app [--data DIR]       the web pages' server calls: one JSON message a line on stdin, its answer at once
//!                                    on stdout (cricket-app/src/shelf.rs; scripts/rust_app.py compares with Flask)
//!     cricket history [--data DIR]   historical teams: one JSON line a call on stdin, {"fmt", "nation", "y1",
//!                                    "y2", "size", "name", "years_mode"} for a team, or without "nation" for the
//!                                    nations of the period; one JSON line out ({"error": ...} if Python raises)
//!     cricket render                 one JSON card a line on stdin; a JSON line out with its "scorecard" and "full"
//!                                    text (engine/render.py)
//!     cricket run CONFIG [--seed N] [--data DIR] [--json]
//!                                    a series or tournament from a config file (examples/), its summary printed
//!                                    as `python -m engine.tournament CONFIG` prints it (--json: the result)
//!
//! DIR is the repository's `data` folder (default: found from the current folder upwards). A later phase adds
//! `bench`.

mod manage;

use cricket_core::data::{Data, Fmt, Mode, Source};
use cricket_core::r#match::{Match, MatchSpec};
use cricket_core::test_match::{TestMatch, TestSpec};
use cricket_core::tournament;
use std::alloc::{GlobalAlloc, Layout, System};
use std::io::{BufRead, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

const USAGE: &str = "usage: cricket version | players [--data DIR] | load [--data DIR] [--repeat N] [--tsv] | play [--data DIR] [--trace FILE] [--time] | series [--data DIR] | tournament [--data DIR] | wtc [--data DIR] | firstclass [--data DIR] | manage [--data DIR] | captain [--data DIR] | app [--data DIR] | history [--data DIR] | render | run CONFIG [--seed N] [--data DIR] [--json]";

// ------------------------------------------------------------------------------------------------ heap counter

/// The system allocator, counting the bytes held now and the most held since the last `reset_peak`.
struct Counting;

static HELD: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);

fn grew(n: usize) {
    let now = HELD.fetch_add(n, Ordering::Relaxed) + n;
    PEAK.fetch_max(now, Ordering::Relaxed);
}

unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let p = unsafe { System.alloc(layout) };
        if !p.is_null() {
            grew(layout.size());
        }
        p
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) };
        HELD.fetch_sub(layout.size(), Ordering::Relaxed);
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        let p = unsafe { System.realloc(ptr, layout, new_size) };
        if !p.is_null() {
            HELD.fetch_sub(layout.size(), Ordering::Relaxed);
            grew(new_size);
        }
        p
    }
}

#[global_allocator]
static ALLOC: Counting = Counting;

fn reset_peak() {
    PEAK.store(HELD.load(Ordering::Relaxed), Ordering::Relaxed);
}

// ------------------------------------------------------------------------------------------------ data folder

/// Data files from a folder on disk.
struct DirSource(PathBuf);

impl Source for DirSource {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        std::fs::read(self.0.join(path)).ok()
    }
}

fn data_dir(args: &[String]) -> Result<PathBuf, String> {
    if let Some(i) = args.iter().position(|a| a == "--data") {
        return args
            .get(i + 1)
            .map(PathBuf::from)
            .ok_or_else(|| "--data needs a folder".to_string());
    }
    let mut dir = std::env::current_dir().map_err(|e| e.to_string())?;
    loop {
        if dir.join("data").join("ratings_t20.json").is_file() {
            return Ok(dir.join("data"));
        }
        if !dir.pop() {
            return Err("no data folder found above the current folder; pass --data DIR".into());
        }
    }
}

fn flag_value(args: &[String], name: &str) -> Option<String> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1).cloned())
}

// ------------------------------------------------------------------------------------------------ commands

fn players(dir: &Path) -> Result<(), String> {
    let data = Data::new(DirSource(dir.to_path_buf()));
    let stdin = std::io::stdin();
    let mut out = BufWriter::new(std::io::stdout().lock());
    for line in stdin.lock().lines() {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let f: Vec<&str> = line.split('\t').collect();
        let get = |i: usize| f.get(i).copied().filter(|s| !s.is_empty());
        let fmt = Fmt::parse(f[0]).ok_or_else(|| format!("unknown format {:?}", f[0]))?;
        let years = match (get(2), get(3)) {
            (Some(a), Some(b)) => Some((a.parse().map_err(|_| "bad year")?, b.parse().map_err(|_| "bad year")?)),
            _ => None,
        };
        let mode = get(4).map_or(Some(Mode::Blend), Mode::parse).ok_or("unknown mode")?;
        let p = data.player(fmt, f[1], get(5), get(6), years, mode);
        serde_json::to_writer(&mut out, &p.to_value()).map_err(|e| e.to_string())?;
        out.write_all(b"\n").map_err(|e| e.to_string())?;
    }
    out.flush().map_err(|e| e.to_string())
}

/// One measurement: best time over `repeat` fresh loads, heap held after and peak during (bytes).
fn measure(dir: &Path, repeat: usize, load: &dyn Fn(&Data)) -> (f64, usize, usize) {
    let mut best = f64::INFINITY;
    let (mut held, mut peak) = (0, 0);
    for _ in 0..repeat {
        let before = HELD.load(Ordering::Relaxed);
        reset_peak();
        let data = Data::new(DirSource(dir.to_path_buf()));
        let t = Instant::now();
        load(&data);
        best = best.min(t.elapsed().as_secs_f64() * 1000.0);
        held = HELD.load(Ordering::Relaxed) - before;
        peak = PEAK.load(Ordering::Relaxed) - before;
        drop(data);
    }
    (best, held, peak)
}

type LoadItem = (&'static str, &'static str, Box<dyn Fn(&Data)>);

/// What `load` measures: (key, description, what to load). scripts/rust_bench_load.py measures Python on the same
/// keys.
fn load_items() -> Vec<LoadItem> {
    vec![
        (
            "ratings_t20",
            "ratings_t20.json",
            Box::new(|d: &Data| {
                let _ = d.ratings(Fmt::T20);
            }),
        ),
        (
            "ratings_odi",
            "ratings_odi.json",
            Box::new(|d: &Data| {
                let _ = d.ratings(Fmt::Odi);
            }),
        ),
        (
            "years_t20",
            "ratings_t20_years.json",
            Box::new(|d: &Data| {
                let _ = d.year_rows(Fmt::T20);
            }),
        ),
        (
            "raw_t20",
            "raw stats, T20 (positions, years)",
            Box::new(|d: &Data| {
                let _ = d.positions(Fmt::T20, "");
            }),
        ),
        (
            "tables",
            "engine tables, T20 and ODI",
            Box::new(|d: &Data| {
                for f in [Fmt::T20, Fmt::Odi] {
                    d.basics(f);
                    cricket_core::tables::load_all(d, f);
                }
            }),
        ),
        (
            "first_t20",
            "first T20 player (everything he needs)",
            Box::new(|d: &Data| {
                let _ = d.player(Fmt::T20, "dcce6f09", None, None, None, Mode::Blend);
            }),
        ),
        (
            "all_t20",
            "every rated T20 player",
            Box::new(|d: &Data| {
                let ids: Vec<String> = d.ratings(Fmt::T20).players.keys().cloned().collect();
                for id in ids {
                    d.player(Fmt::T20, &id, None, None, None, Mode::Blend);
                }
            }),
        ),
        (
            "period_t20",
            "first T20 player rated on 2010-2014",
            Box::new(|d: &Data| {
                let _ = d.player(Fmt::T20, "dcce6f09", None, None, Some((2010, 2014)), Mode::Blend);
            }),
        ),
        (
            "standin_odi",
            "first ODI stand-in (fits T20 -> ODI)",
            Box::new(|d: &Data| {
                let _ = d.player(Fmt::Odi, STAND_IN, None, None, None, Mode::Blend);
            }),
        ),
    ]
}

/// A player rated in T20 with no ODI record (the first such id in ratings_t20.json).
const STAND_IN: &str = "00029c30";

fn load(dir: &Path, repeat: usize, tsv: bool) {
    if !tsv {
        println!("best of {repeat}; heap counted by the allocator (the file's bytes are in the peak)");
    }
    for (key, what, f) in load_items() {
        let (ms, held, peak) = measure(dir, repeat, f.as_ref());
        let mb = |b: usize| b as f64 / 1e6;
        if tsv {
            println!("{key}\t{ms:.2}\t{held}\t{peak}");
        } else {
            println!(
                "{what:<40} {ms:>8.1} ms   held {:>6.1} MB   peak {:>6.1} MB",
                mb(held),
                mb(peak)
            );
        }
    }
}

/// `play`: one match per spec line.
fn play(dir: &Path, trace: Option<&str>, time: bool) -> Result<(), String> {
    let mut spent = 0.0;
    let data = Data::new(DirSource(dir.to_path_buf()));
    let mut out = BufWriter::new(std::io::stdout().lock());
    let mut tw = match trace {
        Some(f) => Some(BufWriter::new(
            std::fs::File::create(f).map_err(|e| format!("{f}: {e}"))?,
        )),
        None => None,
    };
    for (k, line) in std::io::stdin().lock().lines().enumerate() {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let bad = |e: String| format!("spec {k}: {e}");
        let spec: serde_json::Value = serde_json::from_str(&line).map_err(|e| bad(e.to_string()))?;
        let test = spec["fmt"] == "test";
        let started;
        let tracing = tw.is_some().then(Vec::new);
        let (card, recs) = if test {
            let spec: TestSpec = serde_json::from_value(spec).map_err(|e| bad(e.to_string()))?;
            started = Instant::now();
            let mut m = TestMatch::new(&data, &spec).map_err(bad)?;
            m.trace = tracing;
            (m.play(), m.trace.take())
        } else {
            let spec: MatchSpec = serde_json::from_value(spec).map_err(|e| bad(e.to_string()))?;
            started = Instant::now();
            let mut m = Match::new(&data, &spec).map_err(bad)?;
            m.trace = tracing;
            (m.play(), m.trace.take())
        };
        if k > 0 {
            spent += started.elapsed().as_secs_f64();
        }
        if let (Some(w), Some(recs)) = (tw.as_mut(), recs) {
            for mut r in recs {
                r["match"] = k.into();
                writeln!(w, "{r}").map_err(|e| e.to_string())?;
            }
        }
        writeln!(out, "{card}").map_err(|e| e.to_string())?;
    }
    if time {
        eprintln!("{spent}");
    }
    Ok(())
}

/// `series`, `tournament` and `wtc`: one JSON line of arguments in, one JSON result out.
fn competition(
    dir: &Path,
    run: fn(&Data, &serde_json::Value) -> Result<serde_json::Value, String>,
) -> Result<(), String> {
    let data = Data::new(DirSource(dir.to_path_buf()));
    let mut out = BufWriter::new(std::io::stdout().lock());
    for (k, line) in std::io::stdin().lock().lines().enumerate() {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let args: serde_json::Value = serde_json::from_str(&line).map_err(|e| format!("line {k}: {e}"))?;
        let res = run(&data, &args).map_err(|e| format!("line {k}: {e}"))?;
        writeln!(out, "{res}").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// `manage`: a draft or auction a line.
fn manage_all(dir: &Path) -> Result<(), String> {
    let data = Data::new(DirSource(dir.to_path_buf()));
    let mut out = BufWriter::new(std::io::stdout().lock());
    for (k, line) in std::io::stdin().lock().lines().enumerate() {
        let line = line.map_err(|e| e.to_string())?;
        manage::run(&data, &line, &mut out).map_err(|e| format!("line {k}: {e}"))?;
        out.flush().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// `captain`: runs with people captaining, their answers given beforehand.
fn captain(dir: &Path) -> Result<(), String> {
    use cricket_core::control::{Answer, Run, Step};
    use serde_json::{Value, json};
    /// Play to the end, writing every question. last: the balls no question brought each captain, filled in here.
    fn drive<T>(mut run: Run<T>, answers: Vec<Answer>, last: &mut Value, out: &mut impl Write) -> Result<T, String> {
        let mut answers = answers.into_iter();
        let mut next = Vec::new();
        loop {
            match run.step(std::mem::take(&mut next))? {
                Step::Ask(qs) => {
                    for q in qs {
                        writeln!(out, "{}", json!({"context": run.context(), "q": q.q})).map_err(|e| e.to_string())?;
                        next.push(answers.next().unwrap_or_default());
                    }
                }
                Step::Played(_) | Step::Next(_) => {}
                Step::Done(r) => {
                    for (team, balls) in last.as_object_mut().into_iter().flatten() {
                        *balls = run.last_balls(team).into();
                    }
                    return Ok(r);
                }
            }
        }
    }
    let data = Data::new(DirSource(dir.to_path_buf()));
    let mut out = BufWriter::new(std::io::stdout().lock());
    for (k, line) in std::io::stdin().lock().lines().enumerate() {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let bad = |e: serde_json::Error| format!("line {k}: {e}");
        let mut l: Value = serde_json::from_str(&line).map_err(bad)?;
        let answers: Vec<Answer> = serde_json::from_value(l["answers"].take()).map_err(bad)?;
        let args = l["args"].take();
        let people = args["control"].clone();
        let mut balls = people.clone();
        let res = match l["call"].as_str() {
            Some("match") => {
                if args["fmt"] == "test" {
                    let spec: TestSpec = serde_json::from_value(args).map_err(bad)?;
                    drive(
                        cricket_core::test_match::start_test(&data, &spec)?,
                        answers,
                        &mut balls,
                        &mut out,
                    )?
                } else {
                    let spec: MatchSpec = serde_json::from_value(args).map_err(bad)?;
                    drive(
                        cricket_core::r#match::start_match(&data, &spec)?,
                        answers,
                        &mut balls,
                        &mut out,
                    )?
                }
            }
            Some("series") => drive(tournament::start_series(&data, &args)?, answers, &mut balls, &mut out)??,
            Some("wtc") => drive(
                cricket_core::test_tournament::start_wtc(&data, &args)?,
                answers,
                &mut balls,
                &mut out,
            )??,
            Some("firstclass") => drive(
                cricket_core::first_class::start_first_class(&data, &args)?,
                answers,
                &mut balls,
                &mut out,
            )??,
            Some("tournament") => drive(
                tournament::start_tournament(&data, &args)?,
                answers,
                &mut balls,
                &mut out,
            )??,
            c => return Err(format!("line {k}: unknown call {c:?}")),
        };
        let mut last = json!({});
        if let (Some(cards), Some(people)) = (res["matches"].as_array(), people.as_object()) {
            last["reports"] = people
                .keys()
                .map(|t| cricket_core::judge::season_report(cards, t))
                .collect();
        }
        last["result"] = res;
        last["last"] = balls;
        writeln!(out, "{last}").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// `app`: the server calls of the web pages, a message a line.
fn app(dir: &Path) -> Result<(), String> {
    let data = Box::leak(Box::new(Data::new(DirSource(dir.to_path_buf()))));
    let mut app = cricket_app::Counter::new(data);
    let mut out = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let answer = app.message(&line.map_err(|e| e.to_string())?);
        writeln!(out, "{answer}")
            .and_then(|()| out.flush())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// `history`: historical teams and the nations of a period (engine/history.py).
fn history(dir: &Path) -> Result<(), String> {
    use cricket_core::history::{IntlYears, MIN_PLAYERS, SQUAD_SIZE};
    use serde_json::{Value, json};
    let data = Data::new(DirSource(dir.to_path_buf()));
    let mut cache: Vec<(Fmt, IntlYears)> = Vec::new();
    let mut out = BufWriter::new(std::io::stdout().lock());
    for (k, line) in std::io::stdin().lock().lines().enumerate() {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let a: Value = serde_json::from_str(&line).map_err(|e| format!("line {k}: {e}"))?;
        let f = a["fmt"].as_str().unwrap_or("odi");
        let fmt = Fmt::parse(f).ok_or_else(|| format!("line {k}: unknown format {f:?}"))?;
        if !cache.iter().any(|(x, _)| *x == fmt) {
            cache.push((fmt, IntlYears::new(&data, fmt)?));
        }
        let iy = &cache.iter().find(|(x, _)| *x == fmt).expect("cached").1;
        let (y1, y2) = (a["y1"].as_i64().unwrap_or(0), a["y2"].as_i64().unwrap_or(0));
        let res = match a.get("nation").and_then(Value::as_str) {
            None => {
                let min = a
                    .get("min_players")
                    .and_then(Value::as_u64)
                    .map_or(MIN_PLAYERS, |m| m as usize);
                json!(iy.nations(y1, y2, min))
            }
            Some(nation) => {
                let size = match a.get("size") {
                    None => Some(SQUAD_SIZE),
                    Some(Value::Null) => None,
                    Some(v) => v.as_u64().map(|n| n as usize),
                };
                let mode = a.get("years_mode").and_then(Value::as_str).unwrap_or("blend");
                iy.historical_team(&data, nation, y1, y2, size, a.get("name").and_then(Value::as_str), mode)
                    .unwrap_or_else(|e| json!({"error": e}))
            }
        };
        writeln!(out, "{res}").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// `render`: the text scorecard and match report of each card.
fn render() -> Result<(), String> {
    use cricket_core::render::{full_text, scorecard_text};
    let mut out = BufWriter::new(std::io::stdout().lock());
    for line in std::io::stdin().lock().lines() {
        let line = line.map_err(|e| e.to_string())?;
        let card: serde_json::Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
        let v = serde_json::json!({"scorecard": scorecard_text(&card), "full": full_text(&card)?});
        writeln!(out, "{v}").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// `run`: a config file's series or tournament.
fn run_config(dir: &Path, args: &[String]) -> Result<(), String> {
    let file = args.get(1).filter(|a| !a.starts_with("--")).ok_or(USAGE)?;
    let text = std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?;
    let mut cfg: serde_json::Value = serde_json::from_str(&text).map_err(|e| format!("{file}: {e}"))?;
    if let Some(seed) = flag_value(args, "--seed") {
        cfg["seed"] = seed.parse::<i64>().map_err(|_| "--seed: a whole number")?.into();
    }
    let data = Data::new(DirSource(dir.to_path_buf()));
    let res = tournament::run_config(&data, &cfg)?;
    if args.iter().any(|a| a == "--json") {
        println!("{res}");
    } else {
        println!("{}", tournament::summary_text(&res, 5));
    }
    Ok(())
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("version") => {
            println!(
                "cricket-core {} (engine of main at {})",
                cricket_core::VERSION,
                cricket_core::synced_with()
            );
            Ok(())
        }
        Some("players") => data_dir(&args).and_then(|d| players(&d)),
        Some("play") => data_dir(&args).and_then(|d| {
            play(
                &d,
                flag_value(&args, "--trace").as_deref(),
                args.iter().any(|a| a == "--time"),
            )
        }),
        Some("series") => data_dir(&args).and_then(|d| competition(&d, tournament::play_series)),
        Some("tournament") => data_dir(&args).and_then(|d| competition(&d, tournament::play_tournament)),
        Some("wtc") => data_dir(&args).and_then(|d| competition(&d, cricket_core::test_tournament::play_wtc)),
        Some("firstclass") => {
            data_dir(&args).and_then(|d| competition(&d, cricket_core::first_class::play_first_class))
        }
        Some("manage") => data_dir(&args).and_then(|d| manage_all(&d)),
        Some("captain") => data_dir(&args).and_then(|d| captain(&d)),
        Some("app") => data_dir(&args).and_then(|d| app(&d)),
        Some("run") => data_dir(&args).and_then(|d| run_config(&d, &args)),
        Some("render") => render(),
        Some("history") => data_dir(&args).and_then(|d| history(&d)),
        Some("load") => data_dir(&args).map(|d| {
            let repeat = flag_value(&args, "--repeat").and_then(|n| n.parse().ok()).unwrap_or(5);
            load(&d, repeat, args.iter().any(|a| a == "--tsv"))
        }),
        Some("-h" | "--help" | "help") => {
            println!("{USAGE}");
            Ok(())
        }
        _ => {
            eprintln!("{USAGE}");
            return ExitCode::from(2);
        }
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("cricket: {e}");
            ExitCode::FAILURE
        }
    }
}
