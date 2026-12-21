"""Loading the data in Rust against Python: time and memory (docs/rust_rewrite_plan.md, phase 2).

    python scripts/rust_bench_load.py [--rounds 5] [--cli PATH]

Each item is measured cold, in a fresh process: Rust's `cricket load --tsv --repeat 1` and, for Python, a small
program that imports the engine and then times the same step. Rounds alternate Rust and Python, every process pinned
to one core at high priority (timings on a busy laptop vary a lot; the best of the rounds is kept). Memory is the
heap held after the step and the peak during it: Rust's counting allocator, Python's tracemalloc (a separate run,
since tracing slows Python down).
"""
from __future__ import annotations

import argparse
import ctypes
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HIGH = 0x80   # HIGH_PRIORITY_CLASS

TABLES = ["basics", "situation", "depth", "aggression", "venues", "spin", "toss", "reactive", "selection", "rain",
          "dls", "impact", "delivery"]
# key -> (description, Python statements; `keep` holds the result so it stays in memory)
ITEMS = {
    "ratings_t20": ("ratings_t20.json", "keep = json.loads((DATA / 'ratings_t20.json').read_text(encoding='utf-8'))"),
    "ratings_odi": ("ratings_odi.json", "keep = json.loads((DATA / 'ratings_odi.json').read_text(encoding='utf-8'))"),
    "years_t20": ("ratings_t20_years.json", "keep = periods.load_years('t20')"),
    "raw_t20": ("raw stats, T20 (positions, years)", "keep = (data._positions('t20'), data.year_records('t20'))"),
    "tables": ("engine tables, T20 and ODI",
               "keep = [json.loads(p.read_text(encoding='utf-8')) for f in ('t20', 'odi') for t in TABLES "
               "for p in [DATA / 'engine' / f'{t}_{f}.json'] if p.exists()]"),
    "first_t20": ("first T20 player (everything he needs)", "keep = data.player('t20', 'dcce6f09')"),
    "all_t20": ("every rated T20 player", "keep = [data.player('t20', p) for p in data.ratings('t20')['players']]"),
    "period_t20": ("first T20 player rated on 2010-2014",
                   "keep = data.player('t20', 'dcce6f09', years=(2010, 2014))"),
    "standin_odi": ("first ODI stand-in (fits T20 -> ODI)", "keep = data.player('odi', '00029c30')"),
}

CHILD = """
import ctypes, json, sys, time, tracemalloc
sys.path.insert(0, {root!r})
from engine import data, periods
DATA = data.DATA
TABLES = {tables!r}
traced = {traced!r}
if traced:
    tracemalloc.start()
    tracemalloc.reset_peak()
    before = tracemalloc.get_traced_memory()[0]
t = time.perf_counter()
{code}
ms = (time.perf_counter() - t) * 1000
if traced:
    cur, peak = tracemalloc.get_traced_memory()
    print(ms, cur - before, peak - before)
else:
    print(ms, 0, 0)
"""


def pin() -> None:
    k = ctypes.windll.kernel32
    h = k.GetCurrentProcess()
    k.SetProcessAffinityMask(h, 1)     # children inherit the affinity
    k.SetPriorityClass(h, HIGH)


def run(cmd: list[str]) -> str:
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", creationflags=HIGH, cwd=ROOT)
    if r.returncode:
        sys.exit(f"{cmd[0]} failed:\n{r.stderr}")
    return r.stdout


def rust_round(cli: Path) -> dict:
    out = {}
    for line in run([str(cli), "load", "--tsv", "--repeat", "1", "--data", str(ROOT / "data")]).splitlines():
        key, ms, held, peak = line.split("\t")
        out[key] = (float(ms), int(held), int(peak))
    return out


def python_item(key: str, traced: bool) -> tuple:
    code = CHILD.format(root=str(ROOT), tables=TABLES, traced=traced, code=ITEMS[key][1])
    ms, held, peak = run([sys.executable, "-c", code]).split()
    return float(ms), int(held), int(peak)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rounds", type=int, default=5)
    ap.add_argument("--cli", type=Path, default=ROOT / "rust" / "target" / "release" / "cricket.exe")
    args = ap.parse_args()
    if sys.platform == "win32":
        pin()
    best_r: dict = {}
    best_p: dict = {}
    for r in range(args.rounds):
        order = ["rust", "python"] if r % 2 == 0 else ["python", "rust"]
        for side in order:
            if side == "rust":
                for k, v in rust_round(args.cli).items():
                    best_r[k] = min(best_r.get(k, (1e18,)), v)
            else:
                for k in ITEMS:
                    v = python_item(k, False)
                    best_p[k] = min(best_p.get(k, (1e18,)), v)
        print(f"round {r + 1} of {args.rounds} done", file=sys.stderr)
    mem_p = {k: python_item(k, True) for k in ITEMS}
    rows = []
    print(f"{'':40} {'Python ms':>10} {'Rust ms':>9} {'ratio':>6}   {'Python MB held/peak':>19}   "
          f"{'Rust MB held/peak':>17}")
    for k, (what, _) in ITEMS.items():
        p, r_ = best_p[k][0], best_r[k][0]
        mp, mr = mem_p[k], best_r[k]
        print(f"{what:40} {p:10.1f} {r_:9.1f} {p / r_:6.1f}   {mp[1] / 1e6:8.1f} / {mp[2] / 1e6:7.1f}   "
              f"{mr[1] / 1e6:7.1f} / {mr[2] / 1e6:7.1f}")
        rows.append({"item": k, "python_ms": p, "rust_ms": r_, "python_held": mp[1], "python_peak": mp[2],
                     "rust_held": mr[1], "rust_peak": mr[2]})
    print(json.dumps(rows), file=sys.stderr)


if __name__ == "__main__":
    main()
