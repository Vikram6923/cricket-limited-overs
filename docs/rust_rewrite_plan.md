# Rust rewrite of the match engine: plan (approved 2026-12-21)

Goal: the match engine in Rust, so it can later run inside phone apps (Play Store / App Store) and in the browser
without Python. **Python stays the reference.** The Rust engine must play the same match as Python for the same
seed, ball by ball, so `tests/test_golden.py` keeps guarding both and every difference can be traced to a ball.

Status: **approved on 2026-12-21, in the recommended order: phases 0-6, then 9, then 7 and 8** (decisions in
section 9). **All phases written: the whole game but two-player rooms runs in Rust, with the same results as Python in
every comparison, and the website runs in a browser as WebAssembly without a server** (build log in section 10). Tried on
an imitated phone, not yet on a real one.
Branch `rust-rewrite` (worktree `.claude/worktrees/rust-rewrite`, made from `main` at 9f04dd0; `main`
merged at 4fcffa3 on 2026-12-25).

Everything below marked *measured* was measured on this laptop on 2026-12-21 (Python 3.10.11, Windows 11; timings
pinned to one core at high priority, best of several rounds, as the benchmarking notes require).

---

## 0. What is already true (findings that shape the plan)

| Finding | Evidence | Consequence |
|---|---|---|
| The golden file was written on Windows with Python 3.10 and is checked on Linux with Python 3.12 in CI, and passes both | local `python tests/test_golden.py` → `ok` (26 s); `.github/workflows/tests.yml` uses `python-version: "3.12"` on `ubuntu-latest`; CI run 50755022105 logs `ok test_golden` | Two different maths libraries (MSVC UCRT, glibc) and two `sum()` algorithms (3.12 sums floats with compensation) give the **same whole-number facts** for all 63 matches. Last-bit float differences do not, in practice, change a ball. This is the strongest evidence that exact matching is achievable. |
| The golden test compares only whole numbers | `tests/test_golden.py:28-43` (`facts()`: scores, every batting and bowling line, fall of wickets, toss, XI, Impact Player, rain log, result text, player of the match) | Rust has to reproduce those, not every float. Floats are compared with a tolerance in the trace tool (section 4). |
| Counting random draws needs no engine change | Replacing `random.Random` with a subclass that counts `random()` and `getrandbits()` calls (patched from outside, `engine/` untouched) leaves all 63 golden matches identical: 73,498 draws in total (*measured*) | The trace tool can run on unmodified Python. |
| No engine code uses the shared module-level random state during play | every draw goes through a `random.Random` object (list in 2.1); the only module-level calls are `random.randrange(1 << 30)` when no seed is given (`match.py:439`, `tournament.py:110`, `test_match.py:402`, ...) | Seeded play is fully determined by the seeds. |
| A computer-answering controller is not always the same as no controller | `tests/test_control.py:78-85`: "plays like no controller (bar Impact timing)"; the test uses IPL 2022 (no Impact Player) | The Rust state machine must reproduce both Python paths: no controller, and a controller that answers "the computer's choice". |
| Rust tools are not installed | `rustup`, `cargo`, `rustc`, `cl`, `link`, `vswhere` all not found; no Windows SDK headers in `C:\Program Files (x86)\Windows Kits\10\Include` | See section 8 (what to install). Nothing was downloaded or installed. |

---

## 1. Scope: what is ported, what stays in Python

**Ported:** code that runs while matches are played. **Stays Python for good:** the data pipeline (`scripts/`,
9,507 lines), the fits (`engine/fit/`, 5,315 lines) and calibration. They write the JSON in `data/` and
`data/engine/`; Rust only reads it.

Line counts are from `wc -l` on 9f04dd0. "Uses" / "used by" are imports inside `engine/` (AST scan); server and
tests are noted where they are the only users.

### 1.1 Runtime modules, grouped by the phase that ports them

**Limited-overs core (phases 3-4): 5,350 lines**

| Module | Lines | Uses | Used by | Notes |
|---|---:|---|---|---|
| `data.py` | 385 | periods, stand_in | 32 modules (everything) | players, baselines, phases, `basics_*.json`; JSON via `lru_cache` (`data.py:115-122`) |
| `stand_in.py` | 405 | data, leagues | data, match, test_control, test_situation | estimates for players with no record of the format |
| `periods.py` | 206 | data | data, belief | ratings for a year range (`years`, `years_mode`) |
| `leagues.py` | 98 | – | first_class, stand_in, test_calibrate | league table, no maths |
| `ballmodel.py` | 446 | – | match, situation, test_match | the per-ball model; `_pick` (`:162-171`) |
| `situation.py` | 301 | ballmodel, data | match | multipliers, par, win probability (`math.exp/log`) |
| `conditions.py` | 119 | data | captain, match, selection, test_conditions, test_match | venue, pitch of the day, spin edge |
| `captain.py` | 352 | conditions, data, selection | draft, impact, judge, match, selection, test_captain, test_match | batting order, keeper, toss, `BowlingPlan` (`:205`), `choose_bowler` (`:174`) |
| `selection.py` | 318 | captain, conditions, data | auction, captain, match, state_career | XI from a squad (note the captain ↔ selection cycle) |
| `scorebook.py` | 355 | data | match, test_control, test_match | scorecard bookkeeping, fielder choice (`:264`, `:268`) |
| `rain.py` | 99 | data | match | interruption profiles, DLS |
| `impact.py` | 430 | captain, data | judge, match | Impact Player |
| `judge.py` | 199 | captain, data, impact | match | weaker computer captains, captaincy report |
| `match.py` | 1,410 | 13 modules | `__init__`, calibrate, test_match, test_series, test_tournament, tournament | `Innings`, `Match`, POM, turning point |
| `look.py` | 325 | data | match | players' appearance for the 3D view; only in `ball_turn` (`match.py:772-800`), so it moves to phase 6 |

**Competitions (phase 5): 1,380 lines.** `tournament.py` 905 (series, tournaments, leagues, stats, records;
uses data, match, render, test_series, test_tournament), `history.py` 119 (`historical_team`, `:112`),
`render.py` 258 (text scorecard and match report, own random stream from the card's seed, `:186`),
`leagues.py` (above). `render.py` also uses `test_report.py` 128.

**Captaincy (phase 6):** `control.py` 148, plus the decision code in `match.py` (`log` .. `batter_turn`,
`:689-1131`, about 440 lines) and `look.py`.

**Test matches (phase 7): 3,025 lines.** `test_match` 787, `test_control` 617, `test_captain` 294,
`test_series` 231, `test_tournament` 235, `test_situation` 190, `test_selection` 165, `test_report` 128,
`test_conditions` 114, `test_wdl` 111, `test_records` 89, `test_value` 64.

**Games and careers (phase 8): 3,760 lines.** `auction` 1,085, `career` 571, `state_career` 539,
`test_career` 456, `belief` 321, `first_class` 293, `draft` 286, `ipl_link` 147, `domestic` 62. (Cycles:
auction ↔ belief ↔ career; fine inside one Rust crate.)

**Not ported (tools, or presentation that already exists in JavaScript): 1,320 lines.** `calibrate.py` 284,
`test_calibrate.py` 454, `test_era.py` 179 (calibration suites: they may later call the Rust CLI for speed);
`ballphys.py` 305 (the Python twin of `webui/ballphys.js`, used only by `tests/test_ballphys.py`);
`skeleton.py` 98 (3D rig names, used only by `tests/test_skeleton.py`).

### 1.2 Porting order

Bottom of the dependency graph first, so each step can be tested alone:

1. RNG and Python-number helpers (section 2) → 2. `data` (+ `periods`, `stand_in`, `leagues`) →
3. `ballmodel` → 4. `situation`, `conditions` → 5. `scorebook` → 6. `captain` + `selection` (together, they
call each other) → 7. `match` without control, rain, Impact or weaker captains → **go / no-go** →
8. `rain`, `impact`, `judge` → 9. `tournament` (`play_series`, `play_tournament`), `history` → 10. `render` →
11. `control` + `look` + the decision half of `match` → 12. the `test_*` modules → 13. games and careers.

### 1.3 What the 63 golden matches need

From `tests/test_golden.py:66-117`:

| Case | Matches | Needs beyond the core |
|---|---:|---|
| `t20i_xi` | 8 | – (includes a super over: seed 1) |
| `flags_off` | 2 | every `use_*` off; ODI with `overs=30`, forced toss |
| `t20i_squads_venue` | 4 | `selection` (XI from squads), venue factor |
| `odi_xi`, `odi_squads_venue` | 6 + 3 | ODI tables |
| `t20i_rain`, `odi_rain` | 8 + 8 | `rain` + DLS |
| `ipl_impact` | 4 | `impact` (XI after the toss, swaps) |
| `ipl_2019_no_impact` | 2 | squads with an overseas limit |
| `classic_odi`, `classic_pre2002`, `classic_t20` | 2 + 1 + 2 | `periods` (year-range ratings, `years_mode="only"`); the teams come from `history.historical_team` |
| `weaker_captains` | 3 | `judge` (loose calls) |
| `series` | 3 | `play_series` |
| `tournament` | 7 | `play_tournament` with rain and a final |

The teams of the classic cases can be built by Python and handed to Rust as plain specs, so `history.py` is not
needed until phase 5.

---

## 2. Exact match with Python

### 2.1 How the engine uses `random` (all call sites in the runtime modules)

**Methods used:** `random()` (38 sites), `choice` (25), `uniform` (12, all in `look.py`), `gauss` (11),
`randrange` (9, all "no seed given"), `choices` (4), `shuffle` (3), `randint` (1, `look.py:205`).
Never used: `sample`, `getrandbits` directly, `betavariate`, `expovariate`, `triangular`, `getstate`/`setstate`.

**Streams.** Each match has several independent `random.Random` objects, each seeded once:

| Stream | Seed | Where | Used for |
|---|---|---|---|
| match | `seed` (int) | `match.py:440` | pitch of the day (`conditions.draw_pitch`, `:445`), toss (`:1135`), toss decision (`captain.py:145`), `BowlingPlan` (`match.py:153`, `captain.py:326`), `choose_bowler` (`captain.py:187`), every delivery (`ballmodel.py:246`, `_pick` `:163`, `:429`, `:438`), fielder (`scorebook.py:264`, `:268`) |
| xi | `crc32("xi|{seed}")` | `match.py:468` | XI from a squad (`selection.py:172`, `:314` gauss noise) |
| loose | `crc32("loose|{seed}")` | `match.py:499` | weaker captains (`match.py:630`, `judge.py:165`) |
| react | `crc32("react|{seed}|{n}")` per innings | `match.py:511` | reactive bowling changes (`match.py:233`, `:246`) |
| rain | `crc32("rain|{seed}")` | `rain.py:51` | interruption profile (`:54-57`) |
| spin | `crc32("spin|{seed}")` | `conditions.py:81` | the day's spin edge (`:84`) |
| setup | `10` | `ballmodel.py:326` | `setup_z`, a fixed Monte Carlo constant (hand-bowled balls only) |
| report | `card["seed"]` | `render.py:186` | wording of the match report |
| look | `int.from_bytes(sha256(...)[:8], "big")` | `look.py:104-105` | appearance (presentation) |
| series / tournament | `crc32("{base}|{match_no}") & 0x7FFFFFFF` per match | `tournament.py:94-95` | each match's seed |
| Test | `seed`, `crc32("test-captain|..")`, `crc32("test-xi|..|k")`, `crc32("test-injury|..")`, `crc32("test-weather|..")`, `crc32("test-loose|..|team")` | `test_match.py:403-481`, `test_conditions.py:92`, `test_captain.py:98` | Test matches |
| games | `str` seeds: `f"{seed}|{t}|{id}"`, `f"{seed}|report"` | `auction.py:480`, `:990` | auction noise; `career.py:183` / `test_career.py:173` seed with `crc32` of a joined key |
| era | `(crc32(..) & 0x7FFFFFFF) ^ 0x5EED` | `test_era.py:116` | tool only |

So seeds are Python ints (from `crc32`, or the user's seed) and, in the auction, **strings**. Rust has to
reproduce:

- **MT19937** and CPython's `init_by_array` seeding from an int: the absolute value split into 32-bit words,
  least significant first; `0` gives the key `[0]`.
- **String seeds** (version 2): `int.from_bytes(s.encode() + sha512(s.encode()).digest(), "big")`, then as an int
  (`Lib/random.py:157`). Needs SHA-512 (the `sha2` crate) and a big-int to word split. `look.py` needs SHA-256.
- `random()`: `((a >> 5) * 67108864 + (b >> 6)) / 2**53` from two 32-bit outputs.
- `getrandbits(k)` and `_randbelow_with_getrandbits(n)`: `k = n.bit_length()`, redraw while `r >= n`
  (`random.py:239-248`). Used by `choice`, `randrange`, `randint`, `shuffle`.
- `choice(seq)` = `seq[_randbelow(len(seq))]`; `shuffle` swaps from the end with `_randbelow(i + 1)`.
- `choices(pop, weights, k)`: cumulative sums with `itertools.accumulate` (left to right), `total = cum[-1] + 0.0`,
  `bisect_right(cum, random() * total, 0, n - 1)` per pick (`random.py:520-541`).
- `uniform(a, b)` = `a + (b - a) * random()`.
- `gauss(mu, sigma)`: the cached pair (`gauss_next`), `x2pi = random() * 2π`,
  `g2rad = sqrt(-2 log(1 - random()))`, returns `cos` and caches `sin` (`random.py:591-626`). The cache lives in
  the Random object, so the Rust RNG carries it too.
- `zlib.crc32` (the `crc32fast` crate, same polynomial).

Order inside an expression matters: `max(avail, key=lambda b: (..., -cost + rng.random() * 1e-3))`
(`captain.py:326`) draws one number per option in list order; `{k: rng.gauss(...) for k in posterior_sd(...)}`
(`selection.py:314`) draws in dict order. Rust has to evaluate in the same order.

### 2.2 Floating-point pitfalls

- **Transcendental functions.** `math.exp` (21 sites), `math.log` (9), `math.log1p` (1), `**` (16), `math.sqrt`
  (2), plus `cos`, `sin`, `log` inside `gauss`. Python calls the platform C library (MSVC UCRT on this machine,
  glibc on CI, and Android/iOS have their own). Rust's `f64::exp` on Windows also calls the system library, but on
  `wasm32` it uses a port of musl's libm. These can differ by one ulp. **Plan:** Rust uses the pure-Rust `libm`
  crate on every target, so Rust gives the same bits on a PC, a phone and in a browser. Against Python on
  Windows, some exp/log results may differ in the last bit; phase 3 measures how often (log every argument once,
  compare). `sqrt` and the four basic operations are exact in IEEE 754 everywhere. Rust never fuses `a * b + c`
  into an FMA unless asked, so expression order is kept if the code keeps Python's grouping
  (`a * b * c` = `(a * b) * c`).
- **`sum()`.** Python 3.12 sums floats with compensated (Neumaier) summation; 3.10 adds left to right. The golden
  file was made with 3.10 here, and CI runs 3.12. Rust implements one helper, `py_sum`, with 3.10 semantics by
  default (a switch for 3.12), and traces are always made with the local 3.10. If you move the local Python to
  3.12, Rust switches too.
- **`round()`.** 31 sites in `match.py`, 9 in `stand_in.py`, 14 in `look.py`, others. Most are for display, but
  some reach whole-number facts:
  - `round(v, 3)` of each player's win probability added (`match.py:1199`) feeds `player_of_match`
    (`:1370-1371`), and the player of the match is a golden fact;
  - `round(self.rain_profile["start"] * overs)` and `round(p["o2"] * sched)` (`match.py:478`, `:1228`) set overs;
  - `round(self.sit.scale)` and `round(..., 1)` set `runs_per_win` (`:1204-1206`), also in the POM score.
  Python's `round(x, n)` is correctly rounded on the exact binary value, ties to even
  (`_Py_dg_dtoa` mode 3, then back to float); `round(x)` returns an int, ties to even. Rust: `round_ties_even`
  for `round(x)`; for `round(x, n)`, exact decimal formatting (`format!("{:.n$}")`, which since Rust 1.67 rounds
  ties to even on the exact value) parsed back. Phase 1 checks this against Python on millions of values.
- **`//` and `%`.** Python floors; Rust truncates. There are 42 `//` and 27 `%` sites in the modules of phases 3-5. Most work on balls and
  overs (never negative), but the port uses `py_floordiv` / `py_mod` helpers everywhere rather than reason about
  each. Float floor division (`judge.py:122`, `int(mid // 6)`) follows CPython's `float_floor_div`.
- **Int and float.** Python ints are exact and unbounded; JSON `1` stays an int, `1.0` a float. No value in the
  engine gets near 2**53; seeds fit in 64 bits except string seeds (handled in the RNG). `int(x)` truncates
  toward zero, like Rust's `as i64`.
- **JSON numbers.** 574,462 floats, 211,699 ints and 3,216 booleans in `ratings_t20.json`, `ratings_odi.json` and
  `data/engine/*.json` (*measured*); no `NaN` or `Infinity`. Python parses floats correctly rounded; `serde_json`
  does so only with the `float_roundtrip` feature, which must be on (without it a few values come out one ulp off).
- **Exact `statistics`.** `draft.py:150-151` uses `statistics.mean` and `pstdev`, which work in exact fractions;
  `pstdev` also changed between 3.10 and 3.12. Phase 8 ports them exactly (rational arithmetic on the floats'
  exact values), not as `sum / n`.

### 2.3 Order pitfalls

- **Dict order.** Python dicts keep insertion order, and the engine depends on it: `_pick` walks a dict's items in
  order (`ballmodel.py:162-171`), so the order of `wide_runs`, `runs_completed`, `legbye_runs`, the dismissal mix
  and the outcome dict `{"W", "RO", "6", "4", "0", "1", "2", "3"}` (`:228-229`) decides which outcome a random
  number gives. JSON key order must survive loading: `serde_json` with `preserve_order` (`IndexMap`). Rust code
  uses `Vec` or `IndexMap` wherever Python iterates a dict; `HashMap` only for lookups.
- **Sets.** Python randomises string hashing per process, so iterating a set of strings is in a random order.
  Audit of every set in the core (AST scan): all are order-free. `situation.py:243` builds a dict from
  `set(mult) | set(f)` (each value depends only on its key; read by key); `tournament.py:226-237` loops
  `for n in set(names)` to add counts (commutative); `judge.py:96-97` keys a dict by `id(p)` (lookups only);
  the rest are membership tests (`match.py:66`, `:942`, `:962`, `:1304`, `:1321`, `captain.py:26`,
  `data.py:127`). `Player.__hash__` is `hash(self.id)` (`data.py:109`), used only for membership. Phases 7-8
  repeat the audit for their modules.
- **Sorting.** Python's sort is stable, including `reverse=True`; Rust's `slice::sort_by` is stable too, and
  `sort_by(|a, b| b.cmp(a))` keeps equal items in their original order like Python's `reverse=True`. Keys must
  compare the same way (tuples element by element; strings by code point, which is byte order in UTF-8).
- **`max` / `min` ties.** Python returns the **first** of equal items. Rust's `Iterator::max_by` returns the
  **last**. The port uses `py_max_by` / `py_min_by` helpers everywhere (`captain.py` alone has 26 max/min calls).
  `default=` is an `Option`.
- **Parallel matches.** `tournament.py:153` plays matches in a process pool; each match's seed comes from its
  number (`:94-95`), so the order of execution does not matter. Rust may play them in any order too.

### 2.4 What could make exact matching impossible, and the fallback

1. **One-ulp differences in exp/log/pow** between Python's C library and Rust's `libm`. A ball flips only if a
   random number falls within an ulp of a threshold: about one chance in 10^15 per comparison, and the golden
   matches make 73,498 draws. The Windows/Linux CI result says it has not happened in the golden set. If it does
   happen, the trace tool shows the ball and how close the random number was to the threshold, and we record it
   as a known, explained difference (or run that comparison with the platform library, `--features sysmath`).
2. **Choices that compare nearly equal floats** (e.g. `max` over bowler values, the player of the match). A last-bit
   difference could pick a different player when two are tied to 15 digits. Same handling as 1.
3. **Answers from people and clocks.** A person's answers and the shot clock (`control.py:107`, `time.time()`) are
   inputs, not engine behaviour: the trace records them and Rust replays them.
4. **No seed.** A match without a seed is not reproducible in either language, by design.

**Fallback if exact matching fails** (go / no-go in phase 3): statistical equivalence. Run the calibration suites
(`python -m engine.calibrate`: 484 T20Is, 355 IPL, 732 ODIs replayed; Test suite) with the Rust engine through the
CLI and require every gate Python meets, plus a two-sample comparison on 10,000 matches per format (first-innings
mean and spread, wickets, chase win %, phase run rates) within sampling error. Python's golden test would then
guard only Python. This is weaker: a porting bug that shifts results by less than sampling error would go unseen.

---

## 3. Architecture

### 3.1 A Cargo workspace under `rust/`

```
rust/
  Cargo.toml                 workspace
  cricket-core/              the engine: pure logic, data loading with serde; no files, clock, threads or printing
    src/pyrand.rs            Mersenne Twister + Python's methods (section 2.1)
    src/py.rs                py_sum, py_round, py_floordiv, py_mod, py_max_by, py_min_by
    src/data.rs ...          one Rust module per Python module, same names
  cricket-cli/               reads a JSON spec, plays a match / series / tournament, prints the card JSON;
                             --trace writes the per-ball trace (section 4); "bench" and "load" subcommands
  cricket-app/               the pages' `/api/...` calls answered without a server (phase 9)
  cricket-wasm/              cricket-app for a web worker: a C interface, no wasm-bindgen (phase 9)
```

Dependencies kept small: `serde`, `serde_json` (`preserve_order`, `float_roundtrip`), `indexmap`, `sha2`,
`crc32fast`, `libm`. The core takes its data as bytes or parsed structs from the caller, so the same crate works
natively, in Wasm and on phones.

### 3.2 WebAssembly or native, for the phone and the website

**Recommendation: WebAssembly for both.**

- **Website:** Wasm is the only way to play without a server.
- **Phone:** the whole UI is web code (`webui/`, 15,755 lines of JavaScript, including the three.js 3D view). A
  phone app that shows `webui/` in a WebView (Capacitor, or Tauri 2's mobile shell) and runs the engine as Wasm
  inside it is **one build** for the website, Android and iOS, and keeps the UI as it is. Native bindings (UniFFI)
  pay off only with a native UI, which would mean rewriting the UI.
- Wasm in a WebView runs offline, needs no special permission, and iOS has supported it in WKWebView since iOS 11.
- Same numbers everywhere: with `libm` on every target, a match is identical on PC, phone and website.
- Cost: Wasm runs slower than native code (how much is measured in phase 9), still far faster than Python.
- `cricket-core` stays free of Wasm-specific code, so a native build (Tauri commands or UniFFI) stays possible
  if a phone turns out too slow or the app needs it.

Data for the browser: the ratings are large but compress well (*measured*, gzip -9): `ratings_t20.json`
9.75 MB → 1.65 MB, `ratings_odi.json` 4.08 → 0.58 MB, `ratings_test.json` 4.95 → 0.69 MB,
`ratings_t20_years.json` 3.27 → 1.20 MB, all `data/engine/*.json` 1.12 → 0.20 MB. Phase 2 measures whether
parsing JSON in Rust is fast enough or a compact binary copy made at build time is worth it.

### 3.3 The match as a step-by-step state machine

Today a person's decisions block a thread: `Match.ask_all` posts the questions and waits
(`match.py:706-725`); `WaitingController.wait` sleeps on a `threading.Condition` until the browser answers
through the server (`control.py:75-145`). A browser or phone has no thread to block.

Rust: the match is a value that is stepped.

```rust
pub enum Step { Ask(Vec<Question>), Done(Card) }

impl MatchRun {
    pub fn new(spec: &MatchSpec, data: &Data) -> MatchRun;
    pub fn step(&mut self, answers: Vec<Answer>) -> Step;   // answers to the last Ask, in order
}
```

- The loops in `Innings.play` / `bowl_over` (`match.py:144-337`) become an explicit cursor:
  `Toss → Xi → Over(start) → Ball → AfterBall → Wicket → InningsBreak → SuperOver(n) → Result → Finished`.
  `step` runs computer decisions inline and stops only where Python would ask a person (where
  `Match.manual(team, kind)` is true).
- `Ask` carries several questions at once, like `ask_all`, so two people answer together.
- An answer `None` means "the computer's choice", as in Python.
- The state is plain data with `serde`, so a match can be saved and resumed (a phone app can be killed in the
  background at any time). Python cannot do this today.
- Two equalities are tested: Rust without control = Python without control; Rust stepped with `None` answers =
  Python with a `Controller` that answers `None` (they differ from each other in Impact Player matches,
  `tests/test_control.py:79`).
- Test matches get the same treatment for `Desk` (`test_control.py`), which already draws no random numbers.

**As built (phase 6), one thing differs:** there is no hand-written cursor and no `serde` state. The match is an
`async fn` that waits for the answers, and `Run::step` polls it, with no runtime, thread or clock; the compiler makes
the state machine, and the loops stay line for line those of `match.py`. A kept match is its spec and the answers
given so far, stepped through again. The trade-off: a kept match needs the engine version that played it. An explicit
state would have had the same problem in another form (its layout changes with the engine).

---

## 4. Comparison tooling

**Python trace** (`scripts/trace_match.py`, a tool; `engine/` is not changed):

- Replaces `random.Random` with a counting subclass before the match runs. Proven safe: all 63 golden matches
  are identical with it (section 0). Each stream is named by recognising its seed (the tool computes
  `crc32("xi|{seed}")` and the others itself).
- Wraps `BallModel.delivery` and `Innings.bowl_over` on the class to log each ball and each over; the wrappers
  call the original and draw nothing.
- Writes JSON Lines: one record per ball — `inn`, `over`, `ball`, `striker`, `bowler`, the outcome (`legal`,
  `bat_runs`, `extra`, `extra_runs`, `wicket`, `non_striker_out`), `score`, draws so far on each stream, and
  (with `--probs`) the outcome probabilities and the random number drawn — plus one record per over (bowler,
  quota left) and per match event (pitch, toss, XI, Impact swap, rain cut).
- Check, every time the tool changes: `python tests/test_golden.py` run under the tracer still passes.

**Rust trace:** `cricket-cli play --trace` writes the same records (a `Trace` sink inside `cricket-core`, off
unless asked for).

**Diff** (`scripts/trace_diff.py`): reports the **first** record where a whole number or a draw count differs,
with the three balls before it from both sides and, if probabilities were logged, how far the random number was
from the threshold that decided the ball. Float fields are compared with a relative tolerance (1e-12) and listed
as warnings, not failures.

**Golden check for Rust** (`tests/test_golden_rust.py`): builds the same 15 cases as `tests/test_golden.py`
(team specs, including the classic teams, made by Python), plays them with `cricket-cli`, and runs the cards
through the same `facts()` / `digest()` functions, so both engines are checked against
`tests/golden/limited_overs.json` by one piece of code. It does the same with the 26 Tests of
`tests/test_golden_tests.py` (`tests/golden/tests.json`). `scripts/rust_tests.py` traces Tests in both engines and
compares them ball by ball, then the whole scorecards.

---

## 5. Phases

Each phase ends with one commit and a check. Estimates are in working days (a focused day of porting and testing,
with your review between phases); they are estimates, not measurements, and the first three phases will tell how
good they are.

| Phase | What | Check | Estimate |
|---|---|---|---|
| 0 | Workspace: `rust/` with `cricket-core` and `cricket-cli`, `.gitignore` for `target/`, README section; `cargo build` / `cargo test` | builds; a trivial test passes | 0.5 |
| 1 | RNG port: MT19937, int and string seeding, `random`, `getrandbits`, `_randbelow`, `choice`, `choices`, `shuffle`, `uniform`, `gauss`, `randint`, `randrange`; `py_round`, `py_floordiv`, `py_mod`, `py_sum`, `crc32` | a Python script writes test vectors (≥ 1,000 seeds: ints incl. 0, negatives and ≥ 2**32, crc32 seeds, the auction's string seeds; ≥ 10 million draws across the methods, with the call mix the engine uses); Rust reproduces every value bit for bit; `py_round` matches `round()` on 10 million values incl. ties | 1.5-2 |
| 2 | Data loading: serde structs for `ratings_{t20,odi}.json`, `ratings_*_years.json`, `basics`, `situation`, `aggression`, `depth`, `dls`, `rain`, `reactive`, `selection`, `spin`, `toss`, `venues`, `impact` tables; `data.player` incl. `stand_in` and `periods` | load time and memory against Python (below); every player built by Rust equals Python's `data.player` (all indexes, exact floats) for all 7,587 T20 and the ODI players | 2-3 |
| 3a | **Go / no-go:** `ballmodel`, `situation`, `conditions`, `scorebook`, `captain` (no selection yet), `match` for computer v computer T20 with fixed XIs | `t20i_xi` seed 1 identical ball by ball (trace diff empty, draws equal); then all 8 `t20i_xi` and the T20 `flags_off` match identical | 5-8 |
| 3b | The other T20 golden cases: `selection`, `rain`, `impact`, `judge`, overseas limit, year-range ratings | `t20i_squads_venue`, `t20i_rain`, `ipl_impact`, `ipl_2019_no_impact`, `classic_t20`, `weaker_captains` identical | 4-6 |
| 4 | ODI and the rest of the golden file: ODI tables, `play_series` and `play_tournament` (only what the golden cases use) | **all 63 golden matches identical**; speed benchmark against Python (interleaved, pinned, ratios) | 3-5 |
| 5 | Competitions in full: tournaments (groups, knockouts, NRR), league seasons, stats and records, `history`, `render` | results of `tests/test_tournament.py` and `tests/test_history.py` cases equal Python's (whole cards compared, floats with tolerance) | 4-6 |
| 6 | Captaincy state machine: `control`, the decision half of `match`, `look`, key moments, ball-by-ball bars, two people | the two equalities of 3.3 on all golden cases; scripted answers (recorded from Python runs of `tests/test_control.py` / `tests/test_multiplayer.py`) give identical cards | 5-8 |
| 7 | Test matches (`test_*`) | a Test golden file (to make on `main`: fixed Tests, as the limited-overs one) identical in Rust | 8-12 |
| 8 | Auction, draft, career, state career, first-class, judge's season report, records | each mode's Python tests replayed with the same seeds give identical results | 8-12 |
| 9 | Wasm build wired into `webui/`: `cricket-wasm`, a JS adapter that answers the `/api/...` calls the pages make, data loading in the browser, a "no server" mode | the computer-played and captained modes work in the browser with the Python server stopped; same cards as the server for the same seeds; speed and load time in Chrome on a phone | 5-10 |

Total about 46-73 days; phases 0-4 about 16-25.

The user's brief put "every T20 golden match" in phase 3; the T20 `tournament` case needs `play_tournament`, so
it moves to phase 4 with the series.

**Load and speed today (Python, *measured*), the targets for phases 2 and 4:**

| What | Python |
|---|---|
| `ratings_t20.json` (9.75 MB) | 1,191 ms to parse; 52 MB held, 72 MB peak |
| `ratings_odi.json` (4.08 MB) | 363 ms; 22 MB held |
| `ratings_t20_years.json` (3.27 MB) | 368 ms; 23 MB held |
| `data/engine/*.json`, limited overs (27 files, 0.37 MB) | 42 ms; 2 MB |
| `data/engine/*.json`, all (51 files, 1.12 MB) | 100 ms; 5 MB |
| import + first T20 (cold) | 5.7 s; first ODI after that +1.5 s |
| T20, fixed XIs | 63 ms a match (best; median 70); 744 draws, 232 legal balls |
| T20, squads | 74 ms (median 84); 863 draws |
| ODI, fixed XIs | 86 ms (median 117); 1,653 draws, 502 legal balls |

**Where you could stop and still have something useful:**

- **After 3a:** an answer to "can Rust play Python's matches exactly?" before most of the cost is spent.
- **After 4:** a Rust engine that plays every limited-overs match type the golden file covers, much faster than
  Python; usable from the CLI for calibration and fits (the venue fit replays every real match and takes ~25 min).
- **After 5:** everything the computer plays in limited overs. A first offline website (watch / simulate
  tournaments and seasons, no captaincy) could be built from here.
- **After 6:** captaining a limited-overs match without Python — the core of the game. **I recommend doing
  phase 9 straight after 6** (a limited-overs app on the web and phones), then 7 and 8.

---

## 6. Keeping in step with `main`

Engine changes keep landing on `main` in Python (25 commits touched `engine/` since 2026-11-21; the golden file was
regenerated twice since it was made in 2d17211: 4322c8d, 75152bd). Proposal:

- **`rust/SYNCED_WITH`** holds the `main` commit the Rust engine matches. Each Rust module starts with
  `// Port of engine/<file>.py`.
- **Merge, don't rebase:** `main` is merged into `rust-rewrite` at the end of each phase, and whenever the golden
  file changes on `main`.
- **`scripts/rust_sync.py`** (Python tool) lists what changed since `SYNCED_WITH` in `engine/` (by function, from
  the AST), `data/engine/`, `data/ratings_*` and `tests/golden/`, with the Rust module each maps to. It prints
  the checklist below.
- **Checklist per merge** (in the merge commit's message):
  1. every changed runtime function ported, or marked "not used by Rust yet" (a module of a later phase);
  2. changed JSON fields reflected in the serde structs (unknown fields are rejected, so a new field fails loudly);
  3. `python tests/test_golden.py` passes (Python unchanged by the merge);
  4. `python tests/test_golden_rust.py` passes: Rust matches the golden file as it now is on `main`;
  5. trace diff on the 63 golden matches is empty;
  6. `rust/SYNCED_WITH` updated.
- GitHub runs steps 3 and 4 on every push (`.github/workflows/tests.yml`, jobs `tests` and `rust`); step 5, the trace of
  every ball, is for this computer.
- Engine changes are made on `main` in Python first; nobody changes behaviour in Rust alone.

---

## 7. Risks and open questions for you

1. **Order of phases.** *Decided:* 0-6, then 9, then 7 and 8 (a captained limited-overs app first).
2. **iOS needs a Mac.** App Store builds need Xcode on macOS. Do you have a Mac, or should we plan for a cloud Mac /
   GitHub's macOS runners? Android can be built on this laptop.
3. **The phone shell.** Capacitor-style (WebView + Wasm, recommended) or a native UI later? This decides between
   `cricket-wasm` and UniFFI.
4. **Two engines to maintain.** Every engine change on `main` will need porting (section 6). Would you slow engine
   changes on `main` during phases 3-4 so the target stops moving, or accept the extra porting?
5. **Which Python is the reference?** Local 3.10 made the golden file; CI uses 3.12 (different `sum()`, and
   `statistics.pstdev`). I propose 3.10 for traces until you upgrade, then switch both.
6. **Floats on phones.** I propose `libm` everywhere, so Rust is identical on every device but may differ from
   Python in the last bit of some floats (whole-number facts still checked exactly). The alternative, the system
   library, matches Python on Windows only and would make phones differ from each other.
7. **What stays on the server.** Two-player rooms (`server/rooms.py`), saved runs and careers on disk
   (`results/`) are server features today. In an app, saves go to the device's storage (from JavaScript; the core
   does no I/O). Rooms between two phones would still need a server. Keep rooms on the Python server for now?
8. **Data in a store app.** The ratings are built from Cricsheet and Wikipedia data, and the repository is public
   under MIT for code. Check the attribution and share-alike terms of both sources before shipping the data inside
   a published app.
9. **Fits after parity.** `engine/fit/` replays matches with the Python engine. Once Rust is at parity, should the
   fits call the Rust CLI (faster), or keep using Python (simpler, and Python stays the reference)?
10. **Exact matching may fail.** If phase 3a cannot reach ball-by-ball identity, the fallback (section 2.4) gives
    statistical equivalence only. Go on in that case, or stop?

---

## 8. Before phase 0: what to install (nothing has been installed)

1. **Microsoft C++ Build Tools** (the linker Rust uses on Windows): Visual Studio 2022 Build Tools with the
   "Desktop development with C++" workload (MSVC v143 and a Windows 11 SDK).
2. **Rust** through rustup (stable, host `x86_64-pc-windows-msvc`), from https://rustup.rs.

From a PowerShell window, for example:

```powershell
winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
winget install Rustlang.Rustup
```

Then, in a new terminal, `cargo --version` and `rustc --version` should print versions. Phase 9 will also need
`rustup target add wasm32-unknown-unknown` and `wasm-bindgen-cli` (or `wasm-pack`); phone builds need Android
Studio (and Xcode on a Mac for iOS) — not needed until then.

---

## 9. Decisions

- 2026-12-21: plan approved. Order: phases 0, 1, 2, 3a, 3b, 4, 5, 6, then 9 (Wasm build wired into `webui/`, a
  captained limited-overs app on the web and phones), then 7 (Test matches) and 8 (auction, draft, careers).
  Open questions 2-10 in section 7 are still open; each is settled before the phase that needs it (2, 3, 7, 8
  before phase 9; 4, 5, 6 before phase 3a; 9 after phase 4; 10 at the go / no-go).
- 2026-12-22 (overnight run, where I was told to choose and write it down; **all open to change**):
  - 2, iOS: nothing decided or needed yet. The website and an Android shell come first; both use `dist/web` as it is.
    (Written since: see "The iPhone app" at the end.)
  - 3, the phone shell: a WebView around `dist/web`, so `cricket-wasm` and no UniFFI. (Planned with Capacitor; written
    without it, see "The Android app" at the end.)
  - 4, two engines: `main` stayed at 9f04dd0 for the whole run; later engine commits are ported after it
    (section 6).
  - 5, the reference Python: 3.10, which made the golden file.
  - 6, floats: `libm` everywhere; the `sysmath` build only for comparing with Python.
  - 7, what stays on the server: rooms for two players. Saved runs, teams, careers and the run, draft or auction that is
    on are kept on the device.
  - 8, the data's terms: **not settled.** Read Cricsheet's and Wikipedia's (CC BY-SA) terms before publishing a
    build: `dist/web/data` holds figures from both.
  - 9, the fits: stay in Python.
  - 10: settled by phase 3a (identical).

---

## 10. Build log

### Phase 0: workspace (2026-12-21)

- Toolchain: Rust 1.100.1 (`stable-x86_64-pc-windows-msvc`, cargo 1.100.1), Visual Studio Build Tools 2022, Windows
  SDK 10.0.26100.0.
- `rust/Cargo.toml`: a workspace (edition 2024, resolver 3) with `cricket-core` (library) and `cricket-cli` (binary
  `cricket`); `rust/rustfmt.toml` (lines up to 120); release builds keep line-level debug info for profiling.
- No external crates yet, so nothing was downloaded; the crates listed in section 3.1 come in with the phase that
  needs them (phase 1: `sha2`, `crc32fast`).
- `rust/SYNCED_WITH` = 9f04dd07f8dd4536a2e14c617ad678ed25af6cba (`main`); `cricket_core::synced_with()` reads it,
  and a test checks it is a full commit id.
- `cricket version` prints `cricket-core 0.1.0 (engine of main at 9f04dd0...)`; anything else prints the usage and
  exits with code 2.
- `rust/target/` is git-ignored; `rust/Cargo.lock` is committed (the workspace builds a binary).
- Check: `cargo build`, `cargo test` (1 test), `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings`
  all pass. The Python side is untouched (no file in `engine/`, `tests/` or `data/` changed).

### Phase 1: Python's random and number rules (2026-12-21)

- `rust/cricket-core/src/pyrand.rs`: `PyRandom`, CPython 3.10's Mersenne Twister and seeding (ints of any size by
  their 32-bit words, str seeds through SHA-512), `random`, `getrandbits` (k <= 64), `_randbelow`, `randrange`
  (one, two and three arguments), `randint`, `choice`, `shuffle`, `choices` (with and without weights, and
  `cum_weights`), `uniform`, `gauss` (with its kept second value). Each object counts its `random()` and
  `getrandbits()` calls (`draws()`), as the trace tool will count them in Python. Python's exceptions are errors
  (`RandError`).
- `src/py.rs`: `round(x)`, `round(x, n)` (n >= 0; the engine uses 0 to 6), `//` and `%` on ints and floats,
  `bisect_left` / `bisect_right`, `sum` (3.10: left to right), `max` / `min` with a key (first of equals), `crc32`.
- `src/pymath.rs`: exp, log, log1p, pow, sin, cos, sqrt in one place. Feature `libm` (default: the `libm` crate on
  every target) or `sysmath` (the system library, as Python; `cargo test -p cricket-core --no-default-features
  --features sysmath`). Crates added: `sha2`, `crc32fast`, `libm`.
- `scripts/rust_vectors.py` writes `rust/cricket-core/tests/data/pyrandom.tsv` (1,345 seeds: ints 0-199, -1 to -50,
  2**31 to 2**100 and -(2**70), crc32 seeds of the engine's streams (`xi`, `loose`, `react`, `rain`, `spin`,
  `test-captain`, `test-injury`, tournament and era seeds), the auction's str seeds, an empty and a non-ASCII str;
  5,000 calls each in about the engine's mix) and `pynumbers.tsv` (10 million `round(x, n)` and `round(x)` incl.
  exact ties, 1 million int and float `//` and `%` pairs with negatives, 100,000 sums, 20,000 crc32). The results
  are hashed (SHA-256 of their bytes), so the files are small (318 KB); the script takes about 5 minutes.
- Check, `rust/cricket-core/tests/pyrandom.rs`: **every result matches Python bit for bit**: 1,345 seeds, 11,363,130
  results from 13,768,006 draws; all 10 million roundings, the divisions, sums and crc32s. First try, no fixes
  needed. `cargo test` takes about 20 s for this test (the test profile is optimised, overflow checks on).
- **gauss and the maths library** (open question 6), measured on all 605,274 gauss() values (`PYRANDOM_GAUSS_DUMP`
  test, values from `python scripts/rust_vectors.py --dump-gauss DIR`): with `sysmath` on Windows all are
  Python's bit for bit; with `libm` 598,090 (98.8%) are, 5,358 (0.9%) are one ulp apart, 938 two, and 1,288 further
  (up to 1,000 ulps or more, values near zero where an ulp is tiny). The random stream itself never depends on
  this (gauss always draws two numbers per pair). So: **phase 3 compares with `sysmath`** (bit-identical floats to
  Python on Windows), and the `libm` build is compared on whole-number facts. Which one the apps ship with stays
  open question 6.
- Not done: Python 3.12's compensated `sum` (no 3.12 here; 3.10 and 3.11 are installed), `round` with negative
  ndigits (unused), `getrandbits` above 64 bits (unused).

### Phase 2: data loading (2026-12-21)

- Crates added: `serde`, `serde_json` (features `preserve_order`, so dicts keep the file's order as Python's do;
  `float_roundtrip`, so every number is read as Python's `float()` reads it; `raw_value`) and `indexmap`.
- `src/data.rs`: the core crate still does no I/O. A `Source` gives it the bytes of a file under `data/` (the CLI
  reads them from disk; the browser and the apps will hand them over), and `Data` parses each file the first time
  something needs it, keeping the results Python keeps with `lru_cache`. Typed structs for `ratings_{t20,odi,test}`
  (meta, reference, baselines, players), `ratings_*_years.json`, the raw stats Python reads for batting positions
  and year rows, and `basics`. `Data::player` ports `data.player` with everything it calls: `prior`, typical phase
  shares, `apply_period`, `period_usage`, `baseline`, `search` / `resolve`; `Player::to_value` gives Python's
  `dataclasses.asdict` shape, keys in the same order.
- `src/stand_in.rs` (`engine/stand_in.py`: the domestic fits, the format-to-format lines, the estimated record),
  `src/periods.rs` (`engine/periods.py`: year-range ratings, both modes), `src/leagues.rs` (the competition list).
  Not ported yet: `stand_in.estimate_info` / `domestic_line` (the captain's screen, phase 6) and
  `periods.league_ratios` (off in Python: `LEAGUE_TAU_SCALE = None`).
- `src/tables.rs`: every limited-overs table typed (`situation`, `depth`, `aggression`, `venues`, `spin`, `toss`,
  `reactive`, `selection`, `rain`, `dls`, `impact`, `delivery`, `basics`). Every struct refuses unknown fields, so a
  table that gains a key on `main` stops the load (`cargo test --test data_files`) instead of being dropped
  quietly; dicts keyed by data stay in file order (the dismissal kinds, for one, come in a different order in the
  T20 and ODI files). A table Python treats as optional (`p.exists()`) is an `Option`.
- `src/compact.rs`: the first, plain version held 56 MB for `ratings_t20.json`, more than Python's 52. Phase-keyed
  maps became small inline arrays, `ref` numbers stay as JSON text until a player is built, career rows are summed
  while they are read, raw-stats year keys are read as integers: 17 MB.
- Check 1, `scripts/rust_players.py`: **every player identical** to Python's `data.player` (`dataclasses.asdict`,
  floats compared by their bits, key order included): 150,392 players. For each format every rated player (T20
  7,587, ODI 3,041), every player rated only in another format (stand-ins: T20 3,153, ODI 7,699), unknown ids and a
  name / team override, each also on six year ranges (2005-09, 2016-19 and 1996-2001 blended; 2010-14, 2021-25 and
  1990-2001 only). Rust 20-34 s for all of them, Python 218-1,081 s (unpinned runs). Same result with the
  `sysmath` build.
- Check 2, `scripts/rust_bench_load.py` (each item cold in a fresh process, Rust and Python alternating, pinned to
  one core at high priority, best of 5; memory: Rust's counting allocator, Python's `tracemalloc`). *Measured*:

  | Item | Python ms | Rust ms | Python MB held / peak | Rust MB held / peak |
  |---|---:|---:|---:|---:|
  | `ratings_t20.json` | 685 | 158 | 52.4 / 72.2 | 17.0 / 26.8 |
  | `ratings_odi.json` | 290 | 67 | 21.9 / 30.2 | 4.7 / 8.8 |
  | `ratings_t20_years.json` | 228 | 101 | 23.0 / 26.6 | 6.7 / 10.0 |
  | raw stats, T20 (positions, years) | 2,908 | 202 | 48.9 / 102.8 | 8.1 / 20.0 |
  | engine tables, T20 and ODI | 55 | 25 | 2.1 / 2.1 | 1.3 / 1.3 |
  | first T20 player (everything he needs) | 2,381 | 386 | 55.1 / 133.0 | 25.2 / 37.1 |
  | every rated T20 player | 2,914 | 495 | 79.3 / 133.0 | 25.2 / 37.3 |
  | first T20 player rated on 2010-14 | 4,661 | 506 | 125.4 / 179.3 | 32.2 / 37.1 |
  | first ODI stand-in (fits T20 -> ODI) | 4,011 | 669 | 120.6 / 198.5 | 43.9 / 55.7 |

  So loading is 2-14 times faster and holds a third to a fifth of the memory. For the phone and the browser the
  largest cost is still reading `ratings_t20.json` (12 MB of text) and the raw stats; a smaller, pre-built file for
  the apps can come with phase 9 if load time there needs it.
- Also: `cricket players` (TSV in, one JSON player per line out: what `rust_players.py` drives) and `cricket load
  [--repeat N] [--tsv]` in the CLI; `cargo test` 14 tests; `cargo fmt --check` and `cargo clippy --all-targets -- -D
  warnings` pass with both maths builds. Python untouched.

### Phase 3a: go / no-go, a computer v computer T20 (2026-12-22)

- **Answer: go.** The Rust engine plays Python's matches exactly. The first comparison, `t20i_xi` seed 1 (a tie
  settled by a super over), was identical ball by ball on the first run: 260 balls, 777 draws on the match stream,
  and the same draws on every other stream.
- Ported (`cricket-core/src`):
  - `ballmodel.rs`: the delivery model, computer path.
  - `situation.rs`: situation, depth and matchup multipliers, par and win probability.
  - `conditions.rs`: venue factor, the day's pitch, spin edge, pace and spin baselines.
  - `rain.rs`: DLS resources and targets, quotas. Rain profiles come with 3b.
  - `captain.rs`: batting order, keeper, toss, the bowling plan with its spells, bowler choice, super-over picks.
  - `scorebook.rs` and `match.rs`: the innings, reactive bowling changes, promotions, the result, super overs,
    player of the match, turning point, commentary events, and the card with Python's keys in Python's order.
- Players are indexes into the match's pool, so Python's `is` becomes `==` and dicts keyed by player keep insertion
  order (`IndexMap`). Each random stream is created where Python creates it: `xi` and `loose` always; `spin` only
  with a spin table; `react1` / `react2` at the start of each innings.
- `Match::new` refuses what is not ported yet, rather than playing it differently:
  - XIs picked from squads, rain, the Impact Player and `easy` / `average` captains (phase 3b);
  - a person captaining (phase 6).
- Tools:
  - `scripts/trace_match.py`: Python's trace, one record per over and per ball (outcome, score, draws on each
    stream).
  - `cricket play [--trace FILE]`: specs in, cards out, the same records.
  - `scripts/trace_diff.py`: the first differing record with the three before it from both sides, then the golden
    test's facts of both cards.
  - `tests/test_golden_rust.py`: the ported cases through `facts()` / `digest()` against the golden file. It skips
    when there is no Rust build, as on CI.
  - `cargo test`: plays golden seeds 1 and 2 and checks that unported options are refused.
- Checks, *measured*:
  - `trace_diff.py`: all 8 `t20i_xi` matches and both `flags_off` matches (the T20 one, plus the 30-over ODI with
    toss and decision fixed) identical ball by ball. Draw counts are equal on every stream.
  - `test_golden_rust.py`: both cases' digests equal the golden file, with the default `libm` build and with
    `sysmath`.
  - The whole card, not just the facts, is byte-identical to Python's as JSON text for all 10 matches (events,
    over logs, win probabilities, impact, player of the match), with the `libm` build.
  - 500 more seeds (400 `t20i_xi` from 1000, 100 `flags_off` T20 from 2000): facts identical in all 500.
  - The only fix needed after the first run was a line in the rain log that was missing. Python writes it whenever
    the DLS target is not simply runs + 1, which happens in a shortened match without rain.
- Speed (pinned to one core, high priority, best of 3; load time excluded):
  - Rust 7.1 ms a match (most of them T20 with every option on), Python 29 ms (best; 37-43 ms in the other runs).
  - Only about 4 times faster: nothing has been tuned yet. That waits until the port is complete, so tuning cannot
    break exactness half-way.
- `cargo test` 16 tests; `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` pass with both maths
  builds. `main` has not changed the engine since `SYNCED_WITH` (9f04dd0). Python untouched.

### Phase 3b: the other T20 golden cases (2026-12-22, overnight run)

- Ported:
  - `selection.rs`: XI from a squad, the learned model with rating noise, the rules, the overseas limit, and the
    hand rule as a fallback.
  - `impact.rs`: the Impact Player. That covers the XI and substitutes after the toss (valued over real
    first-innings timelines), a batter in at a wicket, a bowler in at the end of an over, and the swap at the
    innings break.
  - `judge.rs`: weaker computer captains. Loose toss calls, XI, bowler and next batter, with a softmax over runs
    values. The bowling value solves the min-cost transport problem by successive shortest paths, as Python
    does.
  - `rain.rs`: rain profiles.
  - `match.rs`: rain checks, overs reduced before or during the chase, revised DLS targets, a chase stopped for
    good (par, or no result), no result in the first innings.
- Python keeps some values on the team object between calls (Impact values, break swaps, attack and batting
  deltas). They are pure functions of the team's XI and bench, so `impact::Cache` keeps them the same way.
- `Match::new` now refuses only a person captaining (phase 6).
- Checks, *measured*:
  - `trace_diff.py`: all 33 ported golden matches are identical ball by ball, with equal draws on every stream
    (`xi`, `rain`, `loose`, `react1` / `react2` included). That is `t20i_squads_venue` 4, `t20i_rain` 8,
    `ipl_impact` 4, `ipl_2019_no_impact` 2, `classic_t20` 2, `weaker_captains` 3, and the 10 of phase 3a. All 23
    new ones matched on the first run.
  - `test_golden_rust.py`: digests equal the golden file with both maths builds.
  - Whole cards byte-identical to Python's as JSON text:
    - 40 extra seeds for each of the 8 cases, 320 cards;
    - 600 rain matches over six grounds. These reached rain before the start, chases reduced at the break and
      during the chase, play stopped in the chase, and no-results.
    - None stopped a chase after the minimum overs, so the "par at the stoppage" branch waits for the ODI rain
      cases (phase 4).
  - Speed: Rust plays the 320 cards in 3.8 s including the data load; Python takes 45 s.
- `cargo test` 17 tests (new: three 3b golden results, and a person captaining refused); fmt and clippy clean with
  both maths builds.

### Phase 4: ODI, series and tournament; all 63 golden matches (2026-12-22, overnight run)

- The ODI golden cases needed no new engine code. `odi_xi` 6, `odi_squads_venue` 3, `odi_rain` 8, `classic_odi`
  2 and `classic_pre2002` 1 were identical ball by ball on the first run. That includes a tie settled by two
  super overs and a win by DLS.
- New `tournament.rs`, a port of the limited-overs half of engine/tournament.py:
  - `team_spec` (names to ids);
  - the runner (seeds `crc32("base|n")`, venues by number, home grounds and knockout grounds, a knockout's
    reserve day at seed + 7919, the higher-placed side through on a washout or an unsettled tie);
  - `points_table` (NRR by the ICC method, DLS par credited, ordered by points, wins, NRR, name);
  - round robins in groups (a number, or lists) over several rounds;
  - the "final", "semis" (one, two or more groups), "ipl" and "none" knockouts;
  - `play_series` (best_of too).
- Refused with an error, for phase 5: "qf", "pre_qf", the Super League knockouts and the Plate. The statistics
  keys (`batting`, `bowling`, `fielding`, `mvp`, `records`, `player_of_series`) are missing from the results.
- CLI: `cricket series` and `cricket tournament` (a JSON line of the Python call's arguments, one result line);
  `cricket play --time` (seconds spent on every match after the first, which loads the data).
- Checks, *measured*:
  - `test_golden_rust.py`: **all 63 golden matches in all 15 cases** equal the golden file, with both maths
    builds. The series and tournament cases run through the new commands.
  - `trace_diff.py`: 53 of 53 single matches identical ball by ball, with equal draws on every stream.
  - 17 more series and tournaments, compared whole with Python's (every key Rust writes: tables with NRR,
    knockouts, fixtures, every card): all identical. They covered:
    - every ported knockout;
    - one league, two groups and explicit groups with `advance` per group;
    - two rounds and 4 points for a win;
    - rain with reserve days, venue lists, knockout grounds, IPL home grounds;
    - best-of series, a one-match series, a weaker captain.
  - Whole ODI cards byte-identical: 30 more seeds for each of the 5 ODI cases (150), and 300 ODI rain matches over
    six grounds.
  - Rust scanned 12,000 rain seeds and found 5 chases stopped for good after the minimum overs (DLS par, both a
    win for the chasing side and for the side batting first). All 5 cards are identical to Python's.
  - `cargo test` 18 tests (new: the golden series and its points table); fmt and clippy clean with both maths
    builds.
- Speed, `scripts/rust_bench_match.py` (*measured*). Both engines played the same 30 matches per kind,
  interleaved, best of 5 rounds, pinned to one core at high priority. Rust's time leaves out the data load.
  Untuned:

  | Kind | Python | Rust | Ratio |
  |---|---|---|---|
  | T20, fixed XIs | 47.1 ms | 4.95 ms | 9.5x |
  | T20, squads | 56.5 ms | 5.08 ms | 11.1x |
  | T20, rain | 63.7 ms | 4.81 ms | 13.2x |
  | IPL, Impact Player | 160.9 ms | 9.24 ms | 17.4x |
  | T20, weaker captains | 147.4 ms | 23.1 ms | 6.4x |
  | ODI, fixed XIs | 81.6 ms | 12.2 ms | 6.7x |
  | ODI, squads | 79.4 ms | 11.7 ms | 6.8x |

  Weaker captains are the slowest kind in Rust. Every over values every bowler, and that value comes from a
  transport solve. It is the first place to look if speed matters.

### Phase 5: competitions in full (2026-12-22, overnight run)

- `tournament.rs` is now the whole limited-overs half of engine/tournament.py. New:
  - statistics: batting, bowling and fielding tables, `records`, both MVP rankings, the player of the series;
  - the "qf", "pre_qf", "super_league" and "super_league_semis" knockouts, with the seeding that keeps
    group-mates apart (it tries permutations in `itertools`' order, so ties fall the same way);
  - the Plate, promotion and relegation; `match_count`, `summary_text`, `run_config`.
- `history.rs`: historical teams, squads and the nations of a period. The Test career file is read too.
- `render.rs`: the text scorecard, innings log and match report, worded from the card seed's own random stream.
- Left out on purpose:
  - process pools (`set_jobs`: the same results on one core) and `save` (files are the caller's job);
  - the report of a match over days (`test_report.py`, phase 7);
  - league seasons: they are in `server/`, which only builds `play_tournament` calls, so they go with phase 9.
- CLI: `cricket run CONFIG` (as `python -m engine.tournament CONFIG`), `cricket history`, `cricket render`.
- Differences from Python, both where Python raised an IndexError:
  - too few qualifiers for a bracket is an error message;
  - *(mended in Python on 2026-12-22, see the end)* `match_report` (engine/render.py) split the result on " won by ", which a
    knockout nobody won on the field ("... go through as the higher-placed side") does not contain. Such a match
    could not be saved or shown as text. Rust prints the result line there.
- Checks, *measured*:
  - 18 whole results (4 series, 14 tournaments: every knockout format, two Plates, uneven groups, IPL home
    grounds, ODI with rain) equal Python's JSON, every key in order, as do the summaries of both files in
    `examples/` for 3 seeds each.
  - 2,132 `history` calls (all full members and four other names, 26 periods, squads of 11, 15, 20 and everyone)
    identical, error messages included.
  - 1,950 cards (all 13 single-match golden set-ups, 150 seeds each) give the same scorecard and full text:
    super overs, DLS wins, no-results, hat-tricks and Impact Players among them.
  - All 63 golden matches still identical. `cargo test` 23 tests; fmt and clippy clean with both maths builds.

### Phase 6: captaincy (2026-12-22, overnight run)

- `control.rs`: what a person decides (`ControlSpec`: `manual` kinds, as Python's `Controller`), the questions and
  answers, decisions handed over and taken back, skips; `Run::step` (section 3.3), and `Run::finish` for a caller
  that answers at once. `start_match`, `start_series`, `start_tournament`; `report_matches` also stops after every
  match of a competition, for a progress bar. Questions both sides answer at the same moment come together.
- `decisions.rs`: the captaincy half of `match.py`: the toss, the XI, each over's bowler, the next batter, the Impact
  Player, the result pause, ball by ball with key moments, the ball log for the replay, the captaincy log.
- `look.rs`: what a player looks like in the 3D view (the player creator's checks and saving came with phase 9).
- `ballmodel.rs`: a ball played by hand (contact, feet, wide, lbw) and one bowled by hand (length, line, repeats,
  set-ups, guesses). `situation.rs`: the aggression dials and shots. `judge.rs`: `season_report`.
- Left out on purpose: the shot clock (time is the host's: it answers for a slow player) and Tests (phase 7).
- CLI: `cricket captain` plays runs with the answers given beforehand and writes every question.
- **A mistake of phases 3b and 4 found and fixed here:** weaker computer captains in ODIs chose their next batter
  with no table of expected balls (Python uses the T20 one for every format). No golden case has an ODI with a weaker
  captain, so nothing had shown it; `scripts/rust_captain.py` now has three such cases.
- With the default `libm` build a captaincy entry worth nothing can read -0.0 where Python has 0.0 (a last-digit
  difference before rounding). With `sysmath` everything is identical, and that is what the script is run with.
- Checks, *measured* (Python v Rust, the `sysmath` build):
  - 340 runs captained by made-up people (T20, ODI, IPL with the Impact Player, rain, one side and both, every ball
    by hand, key moments, weaker opponents, series, tournaments, a league, a Plate): all 76,212 questions and every
    result equal, key by key and in order. The answers include invalid ones, odd types and numbers out of range.
  - A person who answers nothing gives the computer's own match (T20 and ODI). With the Impact Player the two differ
    in its timing now and then, as in Python (`tests/test_control.py:79`), and Rust differs in the same matches.
  - All 63 golden matches still identical with both maths builds. `cargo test` 27 tests; fmt and clippy clean.
  - Being an `async fn` costs nothing measurable: 6-17 times as fast as Python, as in phase 4.

### Phase 9: the pages without a server (2026-12-22, overnight run)

**Done.** Overnight the `wasm32-unknown-unknown` target was not installed, so the checks below ran the same Rust code as a
process on this computer (`scripts/offline_bridge.py`). The WebAssembly build was made and tried later that day: see "The
WebAssembly build" at the end of this section. Still to do: a phone.

- `cricket-app`: `server/core.py`, `runs.py` and `saved.py` for limited overs. `App::handle(method, url, body)` gives
  a status and a JSON text; `App::work` takes the run on by one match or question, so stop and status get through.
  Modes: match or series, tournament, league season (T20 or ODI), Mushtaq Ali Trophy, classic series and tournament,
  team builder, player creator, saved runs. `/api/meta` lists them in "modes"; any other call says it needs the Python
  server.
- The clock, random seeds and files are the `Host`'s. `shelf.rs` is a host behind one function, JSON text in and out,
  that lists what changed for the outside to store; long texts (scorecards) are asked for when needed, so they do not
  fill the memory.
- **A run survives a closed tab or a killed app** (the Python server cannot do that): its call and the answers so far
  are kept, and played again on opening. A run of another engine version is dropped.
- `cricket-wasm`: three exported functions and three imported ones, so `cargo build` is all it needs. Its interface is
  tested natively.
- `webui/offline/`: `page.js` sends the pages' `/api/` calls to `worker.js`, which has the engine (`engine.js`) and
  keeps files in IndexedDB. The rest of `webui/` is the same for both; `home.js` leaves out the modes, formats and
  buttons that `META.modes` does not have.
- `scripts/build_web.py` writes `dist/web` (not in git), to be served from a site's root. The data is what the engine
  reads and no more: 40 files, 28.0 MB, 5.5 MB gzipped (*measured*; the same files whole are 56.4 MB).
- Checks, *measured*:
  - `scripts/rust_app.py`: the same calls to Flask and to `cricket app`. 13 cases (the catalogue, the player creator, own
    teams, 30 refused set-ups, saved runs, series, tournaments, seasons, a cup, captained runs with invalid answers, the
    Rust side stopped and started again half-way): every status and answer equal, 8,681 calls with 6 seeds, 2,269 of
    them with the slimmed data of `dist/web`.
  - In the built-in browser, no Python engine or Flask running: a simulated T20, saving it, an MLC season (34 matches,
    2-3 s), classic series and team builder screens, a captained match reloaded after 9 decisions (it went on at the
    10th), the toss, overs in the 3D view, and a player's look set and still there after a reload. The Flask site with the
    changed `home.js` has all its modes, as before.
  - `cargo test` 33 tests, fmt and clippy clean, 63 golden matches with both maths builds, and
    `tests/test_offline_web.py`: the worker in Node, a crash of the engine included (an error, a new engine, nothing
    kept is lost). The project's Python tests:
    all 42 scripts pass.
- Not done: a progress display while the data loads; serving from a folder that is not the site's root (the pages use `/ui/...`).

### Phase 7: Test matches (2026-12-22, overnight run)

- A Test golden file first: `tests/test_golden_tests.py` with 26 Tests in 11 cases (XIs and squads, grounds and hosts,
  the follow-on, day-night, timeless, 1902-1912 and later sides, weaker captains, injuries, short matches, every switch
  off), recorded from Python and kept as whole numbers only, like the limited-overs one. It was made on this branch,
  not on `main` as planned: take it over when merging.
- `scorebook.rs` is now shared by an innings of either kind, as `engine/scorebook.py` is; `make_team` too.
- New, a file per Python module: `test_match.rs`, `test_situation.rs`, `test_conditions.rs`, `test_captain.rs`,
  `test_selection.rs`, `test_wdl.rs`, `test_control.rs` (a person captaining), `test_series.rs`, `test_tournament.rs`
  (the World Test Championship too), `test_records.rs`, `test_report.rs`; `test_tables.rs` holds the fitted tables.
  A Test's 24 or so switches and conditions are all there (`TestSpec`).
- The commands take Tests ("fmt": "test"), and `cricket wtc` plays a Championship.
- The pages without a server play and captain Tests: match or series (host, length, day-night), classic sides,
  tournaments, the Championship, league seasons as Tests.
- Checks, *measured* (Python v Rust, the `sysmath` build):
  - `scripts/rust_tests.py`: 926 Tests, 1.7 million balls, traced: every ball, every random stream's count, and then the
    whole scorecards equal, every key in order and every float. 900 of them were drawn at random: sides of 1900-2025,
    overseas limits, grounds, hosts, lengths, switches. The script was seen to fail when it should: a changed seed or
    switch is reported at the first ball that differs.
  - `scripts/rust_captain.py --only test_`: 311 runs captained by made-up people or by the computer (matches, series,
    tournaments, a Plate, Championships): 46,041 questions and every result equal. Every
    kind of question a Test can ask came up.
  - `scripts/rust_app.py`: 18 cases, 2,282 calls, all equal, with the slimmed data of `dist/web`.
  - `tests/test_golden_rust.py` now plays the 26 golden Tests as well as the 63 limited-overs matches: identical with
    both maths builds. `cargo test` 36 tests; fmt and clippy clean with both.
  - Speed (`scripts/rust_bench_match.py`, one core, interleaved, best of 3 rounds): a Test takes 18 ms against Python's
    206 ms, 11 times as fast; limited overs 7-18 times, as before.
  - The whole Python suite: 43 of 43 test scripts pass (976 s). `scripts/rust_app.py` against the web build's data: 18 of
    18 cases, 2,282 calls.
  - In the built-in browser through `scripts/offline_bridge.py`: a simulated series of two Tests, and a captained Test to
    lunch on the first day (toss, overs, a session simulated), without errors on the page.
- Python oddity kept as it was *(mended in both on 2026-12-22, see the end)*: in the field, the ball log a captain replays numbers each ball of a Test one too low
  (the first is over 0, ball 6), because `Desk.ball` in `engine/test_control.py` takes the ball away before it is
  counted. It is only shown, nothing is decided by it.

### Phase 8: first-class seasons, drafts, auctions and careers (2026-12-22, overnight run)

- New in `cricket-core`: `first_class.rs`, `draft.rs`, `auction.rs`, `belief.rs`, `aging.rs`, `career.rs`,
  `state_career.rs`, `test_career.rs` and `ipl_link.rs`, a file per Python module; `made.rs` (a player in a squad who is
  aged, or made up, from another's ratings), `careers.rs` (any of the three careers) and `exact.rs` (Python's
  `statistics` functions in exact fractions, section 2.2).
- The pages without a server have every mode now but two-player rooms. A draft or an auction is kept as its settings and
  the moves made, and played again on opening; a career as Python's `career.json`, with its seasons' results beside it.
- Data for the pages: 66 files, 34.1 MB, 7.2 MB gzipped (*measured*; 28.0 and 5.5 MB in phase 9, before Tests and this).
- Found by the comparison: in a Test, Python looks a bowler's match-up (his kind v the batter's hand) up by his id, so a
  career's made-up bowler has none, though the player whose ratings he has does. Rust now does the same. It looks like
  an oversight in `engine/test_situation.py` `matchup_kind`. *(Mended in both on 2026-12-22, see the end.)*
- Known difference: a held auction is only taken for the season it was opened for. Python's server would take last
  season's finished auction again if asked to save it a second time a year later; the pages never ask that. *(Mended.)*
- Checks, *measured* (Python v Rust, the `sysmath` build):
  - `scripts/rust_manage.py`, 24 cases: a person who picks, bids, retains, releases and keeps wishlists, sensibly and not;
    careers of some seasons in leagues, states (with the IPL alongside) and Tests, from real seasons and from past the
    last real one. After every move all that a page would show is equal, key by key. 154 drafts and
    auctions, and 71 careers (three of those only after the match-up above was put right).
  - `scripts/rust_captain.py`: 5 first-class seasons captained, 398 questions; and 48 other runs with new seeds, 7,819
    questions, on the final code.
  - `scripts/rust_app.py`: 25 cases, 6,105 calls, all equal, with the slimmed data of `dist/web`: 7 new cases for these
    modes, the Rust side stopped and started again half-way through runs, drafts and auctions.
  - 176 random and golden Tests traced ball by ball; `tests/test_golden_rust.py` identical with both maths builds; 38 Rust
    tests; fmt and clippy clean with both; the project's Python tests: 43 of 43 scripts.
  - In the built-in browser through `scripts/offline_bridge.py`: a career in Major League Cricket started, its season
    simulated (34 matches), releases and 14 bids in its auction, the page reloaded (it went on at the same bid), the
    auction finished; a draft started. No errors on the pages. Captaining a whole career season by hand was not tried.

### The WebAssembly build (2026-12-22)

- `python scripts/build_web.py`, once the target was installed: `cricket.wasm` is 4.96 MB, 1.50 MB gzipped, and the data
  34.1 MB, 7.2 MB gzipped (*measured*). No change to the code was needed.
- Tried in the built-in browser with all modes in it, from `python -m http.server` on this laptop, no engine behind it:
  - **The same results as the native build** (`libm`, the same data): three T20s, an MLC season, two Tests, a Sheffield
    Shield season and a captained T20 (30 questions, each answered as the computer would) gave the same
    `/api/results`, compared by SHA-256.
  - Time in the browser, calls included, one run each on a busy laptop: the MLC season (34 matches) 0.7 s, the two Tests
    0.2 s, the Shield season 2.4 s. Ready to play 10 s after the first opening. The speed was not compared with the
    native build's match for match.
  - A match started with Play (toss called, 20 balls, the 3D view) and reloaded at 18/0 went on at the same question.
  - The only errors on the page were three files that need not be there: `favicon.ico`, `ui/b3bowl.json` (captured bowling
    actions, added by each user) and `data/looks.json` (looks someone has set).
- Not tried then: a phone, other browsers, a captained match to its end by hand, and drafts, auctions and careers in
  WebAssembly. See "On a phone's screen" below.

### Without a network, and Rust in the GitHub tests (2026-12-22)

- `webui/offline/sw.js`, a service worker, keeps the whole site in the browser on the first visit: 164 files, 49 MB on
  disk. `scripts/build_web.py` writes it with the list of files and a hash of each, so a new build fetches only what
  changed and a broken-off download goes on where it was. Pages that are open keep the build they started with; the new
  one is used once they are all closed. What a person saves is elsewhere (IndexedDB) and is not touched.
- Browsers allow this on https and on `localhost` only. Over plain http to another device (a phone on the same Wi-Fi) the
  site works as before, with a network.
- Tried in the built-in browser with the server stopped: all 164 files answered; ready to play in 1.2 s; an MLC season with
  the same results as the native build; a career and a draft started; a captained match, reloaded, and the 3D view.
  `tests/offline_sw.js` checks a broken-off visit, no network, and an update, in Node.
- `scripts/offline_bridge.py` moved to port 8079, so that a kept site on 8077 does not answer in its place.
- `.github/workflows/tests.yml` has two new jobs. `rust`: format, clippy for both maths builds, the 38 Rust tests, a
  release build, the golden matches and the offline site's tests. `website`: the WebAssembly build. The `rust` job's
  commands were run on this computer (Windows), the tests and golden matches from a clean copy of what is in git, and
  the first push (1d4f9ce) passed all three jobs on GitHub's Linux.

### On a phone's screen (2026-12-22)

Chrome driven by a script as a Pixel 7 (412 px wide, touch), an empty profile, the WebAssembly build:

- Played to the result by taps on the buttons, no errors on the pages: two T20s (one cut to 5 overs by rain, one full), an
  ODI (ended by rain) and a Test (India won on 332 & 271/5; the new ball taken). Most overs were simulated ("Sim over",
  "Sim session"), some played ball by ball in the 2D view. The match screens fit the width.
- A career season with its auction to the end (releases, bids, passes, the rest by the computer), and a draft.
- The engine alone in Node: five whole career auctions, slowest answer 70 ms, 65 MB of memory. The browser tab in a match:
  up to 351 MB.
- First visit 6-7 s, offline 3-4 s, a season of 34 matches about 2 s, on this busy laptop; the same in Edge (as a desktop).
- **Found and mended:** `python -m http.server`, which the README gave for trying the site, refuses connections when a
  first visit asks for many files at once, so a script could be missing. `scripts/serve_web.py` takes its place (`--lan` for a
  phone).
- Found: the auction's Release table was 19 px too wide for a phone (mended, see below).
- A real phone is still to try: its speed (the browser's slowed processor does not slow the engine's worker), its 3D view,
  and Safari.

### Six problems mended (2026-12-22)

Found during the port and mended in Python, Rust and the pages together, on this branch (`main` gets them when it is merged;
`rust/SYNCED_WITH` still names the commit of `main` last compared):

1. The match report of a knockout nobody won on the field gives the result line instead of failing.
2. A bowler's match-up in a Test is read from the player, not looked up by his id, so a career's made-up bowlers have one
   too. Only Test careers with such bowlers play differently; every golden match is as it was.
3. The field replay numbers a Test's balls from over 1, ball 1.
4. The server takes a finished career auction for its own season only, as Rust did.
5. The auction planner's "replaces" names the first in the XI who makes way, not any of them.
6. The auction's lists fit a phone (360 and 412 px wide): names wrap, and a coming set's top bids have a line of their own (that list
   was 63 px too wide; it was not noticed before).

- A test for each but 5, which `scripts/rust_manage.py` now compares strictly, and 6, which was measured in the browser.
- The engine's version is 0.1.1: a match kept half played by 0.1.0 is dropped, as it might go on differently.
- `[profile.dev]` is optimised a little (`opt-level = 1`): without it careers overflow the 1 MB stack of a Windows program.
- Checks, *measured*: Python suite 43 of 43; golden 63 matches and 26 Tests; `rust_manage.py --n 2` 48 of 48 (1,669 steps);
  `rust_tests.py` 86 of 86 Tests; `rust_captain.py --n 3` 106 of 106 (19,914 questions); `rust_app.py` 25 of 25 cases
  (6,007 calls).

### The Android app: built, tried on a simulated phone (2026-12-22)

`android/`: one activity in Java and no libraries, instead of Capacitor, which would add Node packages and a second build for
nothing the game uses. The site is not copied: its folder `dist/web` is the app's assets.

- The pages are at `https://appassets.androidplatform.net/`, a name Google keeps for this; every request is answered from
  the assets. **The name must never change:** what a person saved is kept by it. The service worker is left out.
- Full screen turns the phone (a page in a WebView cannot); `confirm` and `prompt` are the app's dialogs; Back closes a
  sheet, then goes to the home page, then leaves the app with the match waiting (`appBack` in `webui/app.js`).
- If Android ends the page's process, the page is opened again, once; a match goes on from its answers.
- Android 8 or newer (API 26) with Chrome 111 or newer as its WebView (`color-mix` in the styles); it targets API 36, as the
  Play Store asks since August 2026, and compiles against 37, which Android Studio's setup brings. Gradle plugin 9.5.0,
  Gradle 9.6.0 (its checksum is in the wrapper's properties).
- Built: `app-debug.apk`, 19.4 MB, with the site's 165 files byte for byte, and VIBRATE as its only permission.
- Tried on the simulated phone (Android 17, WebView 145) with taps on its glass: the home page, a captained match, the
  `confirm` dialog, full screen on its side, Back (out of full screen, to the home page, out of the app), the app closed in a
  match and opened again (the same score), and the page's process crashed on purpose (opened again, the same score).
- **Answered there:** a WebView does hand the app the requests of the engine's worker, and needs no INTERNET permission for it;
  a request to any other address is refused.
- **Not seen:** the 3D view (still "Preparing the pitch" after about 100 seconds). The simulated phone was out of memory and
  its own services were failing, so neither that nor its opening times (over 40 seconds) say anything about a real phone.
- **To see on a real phone:** the 3D view, the time to open, memory, and an update over an older version keeping what was saved.
- **Not explained:** on 2026-12-22 the tab died twice in Chrome 159 on the laptop (access violation, 0xC0000005), both times
  when the page was loaded again during a match; about 45 loads in all, and none of the 25 with crash dumps on died. The
  laptop was busy.
- Not decided: the package name `app.limitedovers.cricket` (for good once published), the app's name, signing.
- `webui/b3bowl.json` (the bowling actions the repository may not have) goes into the app if it is there when the site is built.

### `main` merged: timing, Tests ball by ball, results ahead of the shot (2026-12-25)

Eight commits of `main` (9f04dd0 to 4fcffa3). Its golden file and its engine tables had not changed, so matches the
computer plays are as they were; what is new is in captaining. Ported, Python file by Python file:

| `engine/` | What is new | `rust/cricket-core/src/` |
|---|---|---|
| `ballmodel.py`, `situation.py` | how well a shot off the middle was timed changes its odds (`timed`); a ground shot is seldom a six | `ballmodel.rs`, `situation.rs` (`Stroke`) |
| `match.py` | every shot's ball worked out while the bowler runs in (`ready_balls`); `live`: a bowler's running wickets, the stand's two shares, the over's runs | `ready.rs` (new, limited overs and Tests), `match.rs`, `decisions.rs` |
| `scorebook.py` | how a batter is out, apart from booking it (`how_out`) | `scorebook.rs` |
| `test_balls.py` (new), `test_control.py`, `test_match.py` | a Test ball by ball, batting and bowling by hand | `test_balls.rs` (new), `test_control.rs`, `test_match.rs` |
| `control.py`, `season_book.py` (new) | the match's last balls; the players' numbers so far with each ball | `control.rs`, `season_book.rs` (new), `cricket-app/src/runs.rs` |

- **Not used by Rust:** `server/usage.py` and `/stats` (visitor counts of the hosted Python site).
- Python keeps the odds that a shot's timing does not touch between shots (`Ahead`). Rust works them out each time, which gives the
  same and is still quick: a whole ball there and back is about 4 ms in the browser; Python's part alone is 21 ms.
- One place where the two sides of the merge met without git seeing it: `main` had moved the line that reads a bowler's match-up in a
  Test, in its old form. It has the mended form again (problem 2 above).
- The engine's version is 0.1.2: a shot off the middle can go differently, so a match kept half played by 0.1.1 is dropped.
- `scripts/rust_captain.py` now goes down to the balls in Tests, asks for the results ahead in cases with one person, and compares the
  last balls. Two new cases: one person playing a Test ball by ball.

**Checklist of section 6:**

1. Every changed runtime function is ported (table above), or named as not used.
2. No engine table changed its fields.
3. Golden matches in Python: ok (63 and 26 Tests).
4. Golden matches in Rust: ok (63 and 26 Tests).
5. Traces of the golden matches, ball by ball: 53 of 53 single matches identical.
6. `rust/SYNCED_WITH` = 4fcffa3c1224969202d391b5ac456b2873142ab2.

**Other checks**, *measured*: Python suite 50 of 50; the Rust tests, with a new one that plays 60 balls shot by shot in an ODI and in a
Test and finds each as foretold; `rust_captain.py` 135 and then, from other seeds and with the new cases, 143 runs, all identical
(28,355 questions in the second: 1,510 balls of Tests, 1,971 with every shot's result); `rust_app.py` 25 of 25 cases (6,235 calls);
`rust_tests.py` 66 of 66 Tests; `rust_manage.py --n 1` 24 of 24.

**The site and the app:** `webui/offline/` needed no change. The site is 53 MB (159 files), the app 21.6 MB with the same files. In the
built-in browser 173 balls of a T20 and a Test were the ones foretold, and the new 3D view showed a ball on the Rust
engine. Not tried again: the app on a phone, simulated or real.

### `main` merged again: declaring after any ball, the match-day look, sounds (2026-12-25)

Nine commits of `main` (4fcffa3 to 2aff7f1), nearly all of them pages and the 3D view. The golden file and the engine tables have
not changed. Ported:

| `engine/` | What is new | `rust/cricket-core/src/` |
|---|---|---|
| `test_balls.py`, `test_match.py` | a side played ball by ball may declare after any ball; the over closes where it stands | `test_balls.rs`, `test_match.rs` |
| `scorebook.py` (`over_balls`), `match.py`, `test_control.py` | a pause carries all the balls of the last over | `scorebook.rs`, `decisions.rs`, `test_control.rs` |

- **Not needed by Rust:** the new file type in `server/core.py` (`.webp`). `scripts/serve_web.py` and the app (`Site.java`) have it
  too, and the app the types of the two sound files.
- Conflicts: `webui/auction.js` (the retention and release lists have both sides' classes) and `webui/home.js` (both sides' calls).
  The fixes of "Problems" above are all still there (`git diff main -- engine server` shows them and nothing else).
- The engine's version is 0.1.3, as a match can go differently: one kept half played by 0.1.2 is dropped.
- `scripts/rust_captain.py` counts the declarations part-way through an over; a new Rust test makes one.
- **To settle before publishing:** the recordings in `webui/sounds/` are CC BY-SA 4.0, made from others' recordings. They are credited
  in the README, but not in the app or on the site, where people who only have those would see it.

**Checklist of section 6:**

1. Every changed runtime function is ported (table above), or named as not needed.
2. No engine table changed its fields.
3. Golden matches in Python: ok (63 and 26 Tests).
4. Golden matches in Rust: ok (63 and 26 Tests).
5. Traces of the golden matches, ball by ball: 53 of 53 single matches identical.
6. `rust/SYNCED_WITH` = 2aff7f18e0ece72a32bc61c774b7b1cd8cf1871d.

**Other checks**, *measured*: Python suite 53 of 53; the Rust tests; `rust_captain.py` 112 of 112 runs of all 50 cases, and 64 of 64 more
Tests played ball by ball (34,498 questions in all, 33 declarations part-way through an over); `rust_app.py` 25 of 25 cases (6,235
calls); `rust_tests.py` 66 of 66 Tests; `rust_manage.py --n 1` 24 of 24.

**The site and the app:** `webui/offline/` needed no change: the new pictures, sounds and spoken lines are in the list of files kept for
when there is no network. The site is 54 MB (172 files), the app 23.7 MB with the same files, byte for byte. In the built-in browser:
a Test ball by ball on the Rust engine, India's declaration after 7.3 overs (25/3d) from the page's own button with the 3D view on,
the same match after loading the page again, and the auction's two merged lists at a phone's width. Not tried again: the app on a
phone, simulated or real.

### `main` merged a third time: super overs fitted to real ones, the code audit's fixes (2026-12-26)

Eight commits of `main` (2aff7f1 to 05b2161). The golden file was made again there on purpose: super overs, the spin table and the
ODI ratings change results for the same seed. Ported:

| `engine/`, `server/` | What is new | `rust/` |
|---|---|---|
| `situation.py`, `match.py`, `data/engine/super_over.json` | super overs have their own table for scoring, wickets and the target | `tables.rs`, `situation.rs`, `match.rs` |
| `scorebook.py`, `match.py`, `test_control.py` | a bowler's line in a pause says what he bowls (left-arm wrist spin is spin) | `scorebook.rs`, `decisions.rs`, `test_control.rs` |
| `auction.py` | the accelerated round: computer teams count the unsold players as supply; the players still to come | `auction.rs` |
| `tournament.py`, `test_series.py`, `test_career.py` | a player hurt and replaced keeps his place in the figures; leagues of three groups reach a final | `tournament.rs`, `test_series.rs`, `test_career.rs` |
| `render.py` | the report of a chase cut by rain names the DLS target | `render.rs` |
| `history.py`, `data/raw_stats/pre2002_players.json` | pre-2002 players of two countries; a period's nations counted in one pass | `history.rs` |
| `career.py`, `first_class.py`, `look.py` | capped Afghanistan players count as capped; County 2023's rules; a nation from the leagues he played in | `career.rs`, `first_class.rs`, `look.rs` |
| `data.py`, `data/engine/positions_*.json` | batting positions from a small file, not from the raw figures | `data.rs` |
| `server/` (`core.py`, `runs.py`, `careers.py`, `draft.py`) | a wrong replay code says so; a changed franchise keeps its home and overseas places; an auction of a career that is gone | `cricket-app/src/`: `squads.rs`, `runs.rs`, `teams.rs`, `careers.rs`, `catalogue.rs` |

- **Not needed by Rust:** `pool.py` and the worker processes, the calibrations and `fit/`, the kept looks' and seasons' caches and the
  player list's ETag (one process, one user), `server/rooms.py` (two players need the server), and the refactors that change no result.
- Conflicts: `engine/test_situation.py` and `server/careers.py`: both sides' fixes kept. The fixes of "Problems" above are all still
  there (`git diff main -- engine server` shows them and nothing else).
- The engine's version is 0.1.4, as matches go differently: one kept half played by 0.1.3 is dropped.
- `scripts/trace_diff.py` has a new case, `super_over`: 13 tied T20s and ODIs, ball by ball. `scripts/rust_app.py` has a new case,
  `groups`, and asks for wrong replay codes, a changed franchise and unknown careers. New Rust tests: two nations, everyone who
  played, three groups, a changed franchise with a wrong code.
- `scripts/build_web.py` also writes `super_over.json` and leaves the career positions out of the raw figures, as they have files now.

**Checklist of section 6:**

1. Every changed runtime function is ported (table above), or named as not needed.
2. One new engine table, `super_over.json`, with its structs in `tables.rs`; `positions_*.json` is new too; no other table changed its fields.
3. Golden matches in Python: ok (63 and 26 Tests).
4. Golden matches in Rust: ok (63 and 26 Tests).
5. Traces, ball by ball: 66 of 66 single matches identical (the 53 golden ones and the 13 with super overs).
6. `rust/SYNCED_WITH` = 05b2161fad77e55cb857181c138b87e3f4995a2f.

**Other checks**, *measured*: Python suite 58 of 58; the Rust tests; `rust_players.py` 150,392 of 150,392 players (the ratings
changed); `rust_captain.py` 286 of 286 runs of all 50 cases (53,000 questions); `rust_app.py` 26 of 26 cases (6,285 calls);
`rust_tests.py` 66 of 66 Tests; `rust_manage.py --n 1` 24 of 24. They found one difference: the place of `pct` in a Test table's row.
It was put right and the 12 runs that showed it were played again.

**The site and the app:** the site is 54 MB (176 files), its data 34.1 MB (7.3 MB gzipped); the app 25.5 MB with the same files, byte
for byte. In the built-in browser: a T20, the whole IPL 2027 auction with only computer teams, and a series with a match decided in
a super over. Not tried again: the app on a phone, simulated or real.

### `main` merged a fourth time: playing as one player, and his career (2026-12-26)

Eighteen commits of `main` (05b2161 to bd92b48; the last three came while it was being done). The golden file is unchanged. Ported:

| `engine/`, `server/` | What is new | `rust/` |
|---|---|---|
| `one_player.py`, `test_one_player.py`, `control.py`, `test_control.py`, `match.py`, `tournament.py`, `test_series.py`, `test_tournament.py` | a person plays one man of a side: only his balls, what the captain wants of him, all his balls or the ones that matter | `one_player.rs`, `test_one_player.rs`, `control.rs`, `decisions.rs`, `test_control.rs`, `match.rs`, `tournament.rs`, `test_series.rs`, `test_tournament.rs` |
| `growth.py`, `server/runs.py` (`/api/mine`, `/api/side`) | made players: types, skills, ratings from skills, growth with age | `growth.rs`, `cricket-app/src/mine.rs` |
| `player_career.py`, `life.py`, `pathway.py`, `abroad.py`, `home_league.py`, `local_sides.py`, `state_career.py`, `career.py`, `belief.py`, `auction.py`, `look.py` | a career as one player: the year, selection, trust, captaincy, the auction, India, the leagues abroad, eight more countries, the life around it, the local sides' real names, a level that falls with age | the same names in `cricket-core/src/` |
| `fielding.py` | the catches that come to him | `fielding.rs` |
| `server/player_career.py`, `server/runs.py` | `/api/pc...`: the careers, their matches, going on after a break | `cricket-app/src/playercareers.rs`, `runs.rs` |
| `test_balls.py`, `ballmodel.py`, `situation.py` | a ball left alone cannot score off the bat | `test_balls.rs`, `ballmodel.rs` |
| `data/league_seasons.json` | Warwickshire is one side in the 2026 T20 Blast | no code: the file is read as it is |

- **Not needed by Rust:** `scripts/career_targets.py` (it measures the assumptions) and `build_league_presets.py`.
- No conflicts. The fixes of "Problems" above are all still there (`git diff main -- engine server` shows them and nothing else).
- The engine's version is 0.1.5: a match kept half played by 0.1.4 is dropped.
- `local_sides.rs` is a copy of the names in `local_sides.py`: a name changed there has to be changed here too.
- A career is kept as `careers/<id>/player.json`, with a small `player/meta.json` for the list and one file a card, so that the
  browser does not read or write a whole career for each match.
- `scripts/rust_manage.py` has ten careers as one player, `scripts/rust_captain.py` seventeen cases of one man in a match or
  competition, `scripts/rust_app.py` seven cases (`mine`, `one_man...`, `player_...`). New Rust tests: `tests/careers.rs`, two in
  `cricket-app/tests/app.rs`, the local sides, `random.sample`, and rounding in text.

**Checklist of section 6:**

1. Every changed runtime function is ported (table above), or named as not needed.
2. No engine table is new or changed its fields.
3. Golden matches in Python: ok (63 and 26 Tests).
4. Golden matches in Rust: ok (63 and 26 Tests).
5. Traces, ball by ball: 66 of 66 single matches identical.
6. `rust/SYNCED_WITH` = bd92b487ac78cbe4b6a70709144902cafcc672b3.

**Other checks**, *measured*: Python suite 64 of 64; the Rust tests; `rust_players.py` 150,392 of 150,392 players;
`rust_captain.py` 202 of 202 runs of 67 cases (27,327 questions); `rust_app.py` 33 of 33 cases (7,433 calls); `rust_tests.py` 66 of
66 Tests; `rust_manage.py` 34 of 34 with one seed, and the ten careers as one player with another. They found three differences, now
put right: the order of the competitions' names in a career's page, the order of two fields of its open competition, and "catch"
among the decisions a captain gets when he chooses none.
After the last commit (the level that falls with age) only what it touches was run again: the ten careers and two more of an old
player, the app's cases of a career, the Rust tests, and the Python tests of careers and growth with the golden matches. All identical.

**Speed:** a step of a career takes 0.1-0.3 s on this computer, the ones that start a season or pick India's squads 1-4 s
(*measured* with other work running): the whole career is written out at each step, and every Indian player is rated.

**The site and the app:** the site is 55 MB (178 files), its data 34.1 MB (7.3 MB gzipped), the engine 6.0 MB; the app 25.9 MB. In the
built-in browser: a career begun from the page, a match of his with the captain's advice, the same ball after loading the page
again, his 15 (18) counted in the career, and the rest of the year simulated, 12 s in all; and, after the last commit, a career
from 16 to 34, where the page says what age has taken. The 3D view was seen, but no ball played
in it to its end: that pane draws no frames while it is hidden. Not tried again: the app on a phone, simulated or real.

### `main` merged a fifth time: birth dates, and three formats in every player's career (2026-12-26)

Three commits of `main` (4a5368c to 3a6fa05), no conflicts:

1. Birth dates put right, and a batting hand, bowling type or birth date for men who had none.
2. One-day and longer cricket from the first year of a player's career: a local one-day cup and two-day league, Under-19 and
   Under-23 one-day and four-day cups, and trials that pick each format by itself.
3. The one-day cup and first-class competition of every other country in the career of a man who is not Indian.

| `engine/`, `server/` | What is new | `rust/` |
|---|---|---|
| `data.py` (`search`) | a player is found by his full name too | `cricket-core/src/data.rs` |
| `server/core.py` (`/api/players`) | the full name, `full`, for the team builder's search | `cricket-app/src/catalogue.rs` |
| `test_match.py` (`first_overs`) | first innings closed after so many overs, by rule and not by a captain | `cricket-core/src/test_match.rs` |
| `test_tournament.py` (`first_innings`, `settle`) | a drawn league match goes to the side that led on first innings | `cricket-core/src/test_tournament.rs` |
| `pathway.py` | Under-23 sides: ages, standard, any format | `cricket-core/src/pathway.rs` |
| `home_league.py` (`PLAYS_FOR`, `LONGER`, `division`) | which side a franchise's men play longer cricket for, the competitions, England's divisions | `cricket-core/src/home_league.rs` |
| `life.py` | match fees, injuries and events of the new competitions | `cricket-core/src/life.rs` |
| `player_career.py` | the longer year, trials by format, the new competitions, books of figures, files of version 1 | `cricket-core/src/player_career.rs` |
| `data/ratings_*.json`, `data/raw_stats/styles.json` | the details | no code: the files are read as they are |

- **Not needed by Rust:** `fetch_details.py`, `apply_details.py`, `fetch_styles.py`, `build_ratings.py`, `wikiutil.py`, and the new
  files `birth_dates.json` and `player_details.json`, which only those scripts read. The website's data leaves both out.
- The engine's version is 0.1.6: men's bowling types changed, so a match kept half played by 0.1.5 is dropped, as it might go on
  differently. Careers are kept: one saved before goes on where it was, as in Python.
- `scripts/rust_manage.py` has a new case, `player_version_1`: a career loaded from a file of version 1, from when the year had
  fewer parts.

**Checklist of section 6:**

1. Every changed runtime function is ported (table above), or named as not needed.
2. No engine table changed. The ratings have one new field, `full_name`, in `data.rs` and `catalogue.rs`.
3. Golden matches in Python: ok (63 and 26 Tests).
4. Golden matches in Rust: ok (63 and 26 Tests).
5. Traces, ball by ball: 66 of 66 single matches identical.
6. `rust/SYNCED_WITH` = 3a6fa05cac6359a543a107bd622a09d6ea31a4ab.

**Other checks**, *measured*: `rust_manage.py` 24 of 24 drafts, auctions and careers with a team, and 30 careers as one player: every case
with two seeds, those abroad with six, so that every country is among them; `rust_app.py` 33 of 33 cases (7,629 calls);
`rust_captain.py` 112 of 112 runs of all 67 cases (14,837 questions); `rust_players.py` 150,392 of 150,392 players; `rust_tests.py` 66 of
66 Tests; the Rust tests (new: a year with the three local competitions, and a file of version 1). No difference was found.
Python suite: 64 of 65. `test_multiplayer.py` failed once with the computer fully loaded and passed when run alone; nothing it tests
was changed. It asks for the state of the two players one after the other, which can miss the moment when both show a result.

**The site:** 55 MB (178 files), its data 34.3 MB (7.3 MB gzipped), the engine 6.1 MB (1.9 MB gzipped). In the built-in browser: a
career begun with the build of the merge before went on with this one, through a whole season with the local, Under-19 and two-day
competitions, and the trials' table on a page as wide as a phone. Not seen there: a county's or state's one-day and first-class
season, which the comparisons cover. The Android app was not built again: the one there is still from the merge before.

### `main` merged a sixth time: umpire reviews, the international year, past seasons (2026-12-31)

Thirteen commits of `main` (2e5be4a to 9882882), no conflicts:

1. Umpire reviews by the person who bats, bowls or captains: he asks for one or not, with the reviews his side has left.
2. A full international year in a player's career: four tours a season, home and away, each with Tests, one-day matches and T20s, for
   India and nine other nations. A man on tour misses his state's matches on those days, and so do the others picked.
3. A career can start in any season from 2020-21, with the men and squads of then.
4. How hard a career is: `real`, `easy` or `star`.
5. The career page shows how near he is to India, format by format; India looks at men who play only one-day or longer cricket.
6. Three corrections: a draw is not a defeat for a captain, a man who has just moved keeps his place at the first trials, and a match
   counted again after a stop keeps what his captain told him.
7. Match data to 21 December 2026.

| `engine/`, `server/` | What is new | `rust/` |
|---|---|---|
| `drs.py`, `conditions.py`, `captain.py`, `match.py`, `test_match.py`, `test_balls.py` | reviews | `drs.rs`, `conditions.rs`, `captain.rs`, `decisions.rs`, `match.rs`, `test_match.rs`, `test_balls.rs`, `test_control.rs`, `scorebook.rs` |
| `tours.py` | the year's tours, and the days they take | `tours.rs` |
| `nations.py` | the men of ten nations, and their squads for each format | `nations.rs` |
| `state_career.py`, `data.py`, `pathway.py`, `abroad.py` | worlds of past seasons, internationals and new men added to them, men away | the same names in `cricket-core/src/`, with `career.rs`, `home_league.rs`, `aging.rs`, `test_career.rs` |
| `growth.py` | how hard | `growth.rs` |
| `player_career.py`, `life.py` | the year of 46 parts, tours, India's squads and queue, places by kind of player, files of versions 1 to 3 | `player_career.rs`, `life.rs` |
| `server/player_career.py` | the seasons and levels to choose from, a card by its season | `cricket-app/src/playercareers.rs` |

- **Not needed by Rust:** `build_commentary.py`, `build_domestic_presets.py`, `career_targets.py`, `fetch_styles.py`, `fit_heads.py`, and
  `b3bowl.json`, which only the hosted server sends. The rest of the 3D work is in `webui/`, which the site copies as it is.
- The engine's version is 0.1.7: a match kept half played by 0.1.6 is dropped, as the players' ratings changed. Careers are kept.
- `tests/golden/tests.json` (26 Tests, made on this branch) was written again from Python: the new match data changes the players. `main` did
  the same with `limited_overs.json`.
- One fault of the Python engine is copied as it is, to be mended in both at once: in a T20 or one-day match, what the person was shown of a ball
  he had reviewed is not kept, so the wagon wheel lacks that ball (`drs.resolve` looks in `m.innings`, which is empty until the match ends).
- `scripts/rust_manage.py` has five new cases (files of versions 2 and 3, two past seasons, a career full of tours),
  `scripts/rust_captain.py` new ones for reviews, and `scripts/rust_app.py` asks for the new fields.

**Checklist of section 6:**

1. Every changed runtime function is ported (table above), or named as not needed.
2. No engine table changed. A player has one new field, `unavailable`, in `data.rs`.
3. Golden matches in Python: ok (63 and 26 Tests).
4. Golden matches in Rust: ok (63 and 26 Tests).
5. Traces, ball by ball: 66 of 66 single matches identical.
6. `rust/SYNCED_WITH` = 9882882ce954141a881eb02a83557a9fd17a91a7.

**Other checks**, *measured*: `rust_manage.py` 24 of 24 drafts, auctions and careers with a team, and 44 careers as one player: every case with
two seeds, those abroad with eight; `rust_app.py` 33 of 33 cases (8,182 calls); `rust_captain.py` 118 of 118 runs of 70 cases (17,356
questions, 37 of them reviews); `rust_tests.py` 66 of 66 Tests; `rust_players.py` 155,740 of 155,740 players; the Rust tests (new: files of
versions 2 and 3, a start in every past season, how hard a career is, a star on tour).

They found two things, neither in the engine as it is shipped:

- The comparison build (`sysmath`) did not call the C library for a square: the compiler makes `x * x` of it, and Python's `x ** 2` is one bit
  away from that about once in 2,000. Three players of 155,740 differed in the last bit. It really calls the library now.
- `cricket-core/tests/play.rs` had results of matches written into it, which new data makes wrong. It reads the golden file now.

Python suite: 68 of 68.

**The site:** 56 MB (180 files), its data 35.2 MB (7.5 MB gzipped), the engine 6.3 MB (2.0 MB gzipped). In the built-in browser: a career begun
from the page in 2021-22 as a "future star", played on to 2024-25, with the card that says how near he is to India; and a captained T20 with
two reviews asked for and answered, through the page's own calls. Not seen there: a tour, which the comparisons cover, and a review in the 3D
view, as that pane draws no frames while it is hidden.

### The iPhone app, built by GitHub's Macs (2026-12-31)

`ios/`: one Swift file and no libraries, the twin of `android/`. Only a Mac can build it, and there is none here, so
`.github/workflows/ios.yml` does: the site on Linux, then the app on a Mac, started in a simulated iPhone where its engine has to
answer (`-check` in `App.swift`, in the debug build only). It leaves a picture and an unsigned `LimitedOvers.ipa`.

- The pages are at `game://app/`, answered from the app's own files. **The address must never change:** what a person saved is kept
  by it. There is no service worker on such an address, and none is needed.
- iOS 16.4 or newer (`color-mix` in the styles needs 16.2). iPhone and iPad, upright or on their side; the 3D view fills the page
  instead of the screen, as the pages do wherever a browser has no full screen, and the person turns the phone.
- `alert`, `confirm` and `prompt` are the app's dialogs. If iOS ends the pages' process, they are opened again, once.
- The signing is the owner's: an iPhone takes no unsigned app. The name and `app.limitedovers.cricket` are as undecided as Android's.
- **The first run passed:** on a simulated iPhone 17 the home page opened, the engine answered from its worker, and storage and WebGL 2
  were there. The app for a real iPhone holds the site's 180 files. `ios/README.md` says how it gets onto one with a paid account.
- **Not known yet:** a match, the 3D view, memory and speed on a real iPhone.

**The Android app** was built again from this version: 25.7 MB, with the site's 180 files byte for byte. On the simulated phone (Android 17) it
opened, its engine answered, and a T20 was simulated to its result, with no crash; the laptop was short of memory, so its times say
nothing. The 3D view was not tried there, and neither app has been on a real phone.

### `main` merged a seventh time: pitches, grounds, careers from 2015-16, fairer selection (2027-01-02)

Six commits of `main` (9882882 to 5181271), no conflicts:

1. A player's career puts him as high in the order as his batting deserves, and gives him the overs his bowling deserves in Tests and
   first-class matches.
2. Careers can start in any season from 2015-16, in the other eight countries too; seasons without a Plate; sides that join, go and change
   their names; three more Mushtaq Ali Trophy seasons with real squads.
3. A match can be given its pitch. Nearly 100 grounds have boundaries of their own, which can change a ball batted or bowled by hand and never a
   simulated one.
4. How near the rain is, for the 3D view. It draws no random number.
5. Fairer selection in a career: internationals away from their sides, all-rounders picked for their batting, bowlers judged in each format, the
   limit on overseas men, a man on the bench asked for by another side. Money in the currency of his country.
6. The best players of each competition of a career are kept. An auction or a draft left half way can be opened again.
7. Corrections: the Impact Player keeps the person's order and the overseas limit, no ball after rain has cut the target below the score, a man in
   both teams, partnerships of a super over, a Test innings all out with a man retired hurt, the ball that was reviewed, too few teams for a
   knockout said before the first match, a run of 2,000 matches at most, "Save this run" saves the one on the screen, and Stop in the IPL alongside a state's season.

| `engine/`, `server/` | What is new | `rust/` |
|---|---|---|
| `boundaries.py` (new), `ballmodel.py`, `ballphys.py`, `conditions.py`, `rain.py` | each ground's boundaries, prepared pitches, hosts of the venues, how near the rain is | `boundaries.rs` (new), `ballmodel.rs`, `ready.rs`, `conditions.rs`, `rain.rs` |
| `currency.py` (new) | money in words | `currency.rs` (new) |
| `match.py`, `test_match.py`, `drs.py`, `impact.py`, `captain.py`, `selection.py`, `test_*.py`, `render.py`, `scorebook.py`, `tournament.py` | the corrections, places in the order, an all-rounder's batting alone | the same names, with `decisions.rs` and `situation.rs` |
| `growth.py`, `data.py` | overs by his bowling | `growth.rs`, `data.rs` |
| `state_career.py`, `home_league.py`, `ipl_link.py`, `auction.py`, `abroad.py`, `local_sides.py` | seasons from 2015-16 | the same names |
| `player_career.py`, `life.py` | selection, the bench, the men away | `player_career.rs`, `life.rs`, `control.rs` |
| `server/core.py`, `runs.py`, `saved.py`, `draft.py`, `auction.py`, `player_career.py` | what the pages are told | `cricket-app/src/`: `lib.rs`, `catalogue.rs`, `runs.rs`, `saved.rs`, `teams.rs`, `squads.rs`, `playercareers.rs` |

- **Not needed by Rust:** `server/rooms.py` and the limits of a public site (two players and many visitors need a server), `build_domestic_presets.py`,
  `build_stadium_textures.py`, `fetch_state_squads.py`. The 3D work is in `webui/`, which the site copies as it is.
- The engine's version is 0.1.8: a match, a draft or an auction kept half way by 0.1.7 is dropped. Careers are kept.
- The site has one more data file, `venue_hosts.json`.
- The fault of the Python engine that the merge before copied (the ball that was reviewed) is mended in both.
- **A fault of the Python engine, copied:** squads over the limit drop their least valuable men by the scoring rates of the Mushtaq Ali Trophy in
  every country (`engine/state_career.py` `_trim` uses `COMP`, not the career's own league). Rust used the league's own rates until now; that showed
  in 2 of 12 careers abroad as another man dropped, and is why such careers are compared with many seeds.
- `scripts/rust_manage.py` has four new cases (past seasons abroad, a season on the bench), `scripts/rust_app.py` one (`surfaces`) and the new calls.

**Checklist of section 6:**

1. Every changed runtime function is ported (table above), or named as not needed.
2. No engine table changed in form.
3. Golden matches in Python: ok (63 and 26 Tests). `limited_overs.json` is `main`'s: one case, `ipl_impact`, changed on purpose.
4. Golden matches in Rust: ok (63 and 26 Tests).
5. Traces, ball by ball: 81 of 81 single matches identical.
6. `rust/SYNCED_WITH` = 518127155b886f0ceb6151e2c2f1ce2669c45b5c.

**Other checks**, *measured*: `rust_manage.py` 34 of 34 drafts, auctions and careers with a team, and 82 careers as one player: every case with two
seeds, those abroad with up to fourteen; `rust_app.py` 34 of 34 cases (8,094 calls); `rust_captain.py` 130 of 130 runs of 76 cases (19,598
questions, 55 of them reviews); `rust_tests.py` 56 of 56 Tests (98,275 balls); `rust_players.py`: every player identical; the Rust tests (new: a start in the first season of every
country, a prepared pitch, results saved only while they are the last, teams kept from the first of one's own, a draft that waits, the best
players of a career, Stop in the IPL alongside). One difference was found, the one above, and everything it can
reach was compared again after it. Three Rust tests held what `main` has changed and were corrected.

Python suite: 73 of 73.

**The site:** 58 MB (189 files), its data 35.3 MB (7.5 MB gzipped), the engine 6.57 MB (2.05 MB gzipped). In the built-in browser: a series
on a dry pitch; a career begun in the West Indies in 2018-19, with the sides' names of then, played on into 2019-20 and there again after a
reload, its best players and its wages in US dollars; and a captained T20 in the 3D view at the Wankhede, one ball faced by hand and an over
simulated. Not seen there: rain and the breaks in 3D. The Android and iPhone apps were not built again.

### The finishing touches and the stores (2027-01-02)

Two branches are merged: `app-release-polish` (43a765d, on top of `main` 5181271; in `main` since) and `store-release`
(e7e10ba). No Rust changed.

- `engine/auction.py` now reads the league seasons once; Rust already did (`aging.rs`). No result changes, so
  `rust/SYNCED_WITH` stayed at 5181271 then.
- `server/core.py`, `server/runs.py`: versioned addresses and headers, for the Flask site only.
- `appBack` is in `webui/app.js` for every build, for the browser's Back too; the one in `webui/offline/page.js` is gone.
- The web manifest's type is known to `scripts/serve_web.py`, `Site.java` and `App.swift`.
- The page's new description promised real players and leagues; `scripts/app_names.py` rewrites it in a build with made-up names.

### Faster careers (2027-01-02)

Matches were 8-18 times as fast as in Python, whole careers as one player only about 2.3 times. Timers showed why: of 15.3 s, 2.7 s were
cricket. 4.6 s went into copying scorecards and 3 s into building and writing the saved career after every step. No result changes, so the
engine's version stays 0.1.8.

- **Scorecards are shared** (`control.rs` `Card`, an `Arc<Value>`). After each of his matches a career's competition is begun again from the
  matches played so far, and every card was copied several times there; Python passes references. A card is now copied only when somebody
  changes it (what his captain told him, a drawn final that is given to one side), and once for the competition's result.
  `tournament.rs` `values` lets the tables take shared cards or plain ones.
- **A career is written as it stands** (`Serialize` for `PlayerCareer`, `StateCareer`, `Career`, `Nations` and their players), instead of being
  copied into a `Value` first. `to_json` is made from the same code, so there is one description of the file. A new check in
  `tests/careers.rs` holds the two to the same text.

*Measured*, one core, the old and the new program in turn, their output the same byte for byte:

| Career (case of `rust_manage.py`) | Before | Now | |
|---|---|---|---|
| `player_abroad_past`, 61 steps | 11.3 s | 6.3 s | 1.8 times as fast |
| `player_past_16`, 46 steps | 15.6 s | 8.0 s | 1.9 times |
| `player_abroad`, 61 steps | 11.3 s | 6.1 s | 1.8 times |

The first of them beside Python, in one sitting on a busier machine: Python 31.3 s, before 13.9 s, now 8.5 s: 3.7 times as fast as Python.

**Checks:** 42 careers as one player and 10 with a team identical to Python's (`rust_manage.py`), 34 of 34 cases of `rust_app.py` (8,094
calls), the golden matches and Tests, 66 of 66 Tests ball by ball (`rust_tests.py`), and all Rust tests. In the browser a career was played
through its first season and on after a reload. `cricket.wasm` is 6.80 MB (2.11 MB gzipped), 0.2 MB more than before.

### The steadier 3D grounds (2027-01-02)

`main` 6154bfa is merged, without conflicts: surfaces of the 3D grounds that were too close together no longer flicker, and the footwork
buttons are off until they are turned on in the 3D settings. Only the page's files changed: nothing to port, no new version of the engine.
`rust/SYNCED_WITH` = 6154bfa07284e76c903764cdb4fa91a03281ca11: since 5181271 `main` has changed one thing in `engine/`, reading the league
seasons once.

**Checks:** all 74 test scripts, all Rust tests, and `dist/web` built again: in the browser a captained T20 opened the 3D ground at the
Wankhede, with the footwork buttons off and their switch working. The Android and iPhone apps were not built again.

### The batting tutorial (2027-01-02)

`main` 86d4ac7 is merged, without conflicts: a 3D batting tutorial on the first visit (`webui/tutorial.js`), and the 2D highlights are off
until they are turned on. Only the page's files changed: nothing to port, no new version of the engine.
`rust/SYNCED_WITH` = 86d4ac7eb762069106c2173c13ae18588a45f619.

Nothing in `webui/offline` keeps a `lo.` or `bat3d.` key when it starts, so a new install counts as a first visit.

**Checks:** all 75 test scripts and all Rust tests. The Android app with the look-alike names, newly installed on the simulated phone: the
tutorial opens with its picture, the phone's Back button closes it, *Skip* works while the engine and while the 3D view load, it does not come
back at the next start, and all of that without a network. The 3D view itself had not come up there after seven minutes (no graphics chip), so
the practice balls were not played on a phone. In the browser the same build loaded it in under ten seconds and the first ball was played.
