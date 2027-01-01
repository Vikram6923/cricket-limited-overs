"""Play the same Tests in Python and in Rust and compare them ball by ball, then the whole scorecards, every key in
order (docs/rust_rewrite_plan.md, phase 7).

    python scripts/rust_tests.py [--cli PATH] [--n N] [--seed S] [--procs P] [--case NAME]

First the fixed cases of tests/test_golden_tests.py, then N random Tests (other sides, eras, grounds, lengths and
switches). Python is traced as in scripts/trace_match.py. A build with other maths than Python's
(the default one) may differ in a last digit: floats are then compared with --close.
"""
from __future__ import annotations

import argparse
import json
import random
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

import trace_match  # noqa: E402
from trace_diff import first_diff, show  # noqa: E402

DEFAULT_CLI = ROOT / "rust" / "target" / "release" / ("cricket.exe" if sys.platform == "win32" else "cricket")


def random_specs(n: int, seed: int) -> list[tuple[str, dict]]:
    from engine.conditions import SURFACES, prepared_pitch
    from engine.history import historical_team
    from tests.test_golden import _presets
    P = {k.removesuffix(" Test 2025"): v for k, v in _presets().items() if k.endswith(" Test 2025")}
    grounds = json.loads((ROOT / "data" / "home_grounds.json").read_text(encoding="utf-8"))["test_grounds"]
    r = random.Random(seed)
    out = []
    while len(out) < n:
        a, b = r.sample(sorted(P), 2)
        year = r.choice([2025] * 3 + [r.randrange(1900, 2025)] * 2)
        s: dict = {"fmt": "test", "year": year, "seed": r.randrange(1 << 30)}
        try:
            if year < 2025:
                w = r.randrange(0, 5)
                s["team_a"], s["team_b"] = (historical_team("test", t, year - w, year + w, years_mode=r.choice(
                    ["blend", "blend", "only"])) for t in (a, b))
            else:
                s["team_a"], s["team_b"] = ({"name": t, "squad": P[t]} for t in (a, b))
        except ValueError:                       # not enough players then
            continue
        if r.random() < 0.15:                    # a league's limit on overseas players
            for t in ("team_a", "team_b"):
                ids = s[t]["squad"]
                s[t] = {**s[t], "overseas": r.sample(ids, len(ids) // 2), "max_overseas": 4}
        if r.random() < 0.6:
            s["comp"] = r.choice(["test_full", "test"])
        if r.random() < 0.5:
            s["venue"] = r.choice(grounds[r.choice([a, b])])
        elif r.random() < 0.5:
            s["host"] = r.choice([a, b])
        if r.random() < 0.2:
            s["skill"] = {t: r.choice(["easy", "average", "expert"]) for t in (s["team_a"]["name"], s["team_b"]["name"])}
        for k, p, v in (("day_night", 0.15, True), ("timeless", 0.1, True), ("last_hour", 0.1, False),
                        ("follow_on", 0.1, r.random() < 0.5), ("days", 0.15, r.choice([1, 2, 3, 4, 6])),
                        ("day_overs", 0.1, r.choice([80, 100, 98])), ("nightwatchman", 0.05, False),
                        ("use_tail", 0.05, False), ("declare", 0.05, False), ("era", 0.05, False),
                        ("use_wdl", 0.05, False), ("injuries", 0.05, False)):
            if r.random() < p:
                s[k] = v
        if r.random() < 0.2:
            s["pitch"] = prepared_pitch(r.choice(sorted(SURFACES)))
        out.append((f"random {seed}:{len(out)}", s))
    return out


def trace_test(spec: dict) -> tuple[dict, list, float]:
    """(card, records, seconds): the Test in Python with the tracer of scripts/trace_match.py."""
    import zlib
    from engine import simulate_match
    from engine import test_match as M
    trace_match.STREAMS.clear()
    c = lambda s: zlib.crc32(s.encode())   # noqa: E731
    sd = spec["seed"]
    names = {c(f"spin|{sd}"): "spin", sd: "match"}
    names.update({c(f"{k}|{sd}"): k for k in ("test-captain", "test-injury", "test-weather")})
    names.update({c(f"test-xi|{sd}|{k}"): f"test-xi{k}" for k in (0, 1)})
    names.update({c(f"test-loose|{sd}|{t['name']}"): f"test-loose|{t['name']}" for t in (spec["team_a"], spec["team_b"])})
    trace_match.NAMES.clear()
    trace_match.NAMES.update(names)
    recs: list = []
    now: list = [0]
    apply0, over0, pick0 = M.TestInnings.apply, M.TestInnings.play_over, M.test_captain.Bowling.pick

    def apply(self, o, bowler, f, seq):
        striker = self.striker.p.id
        r = apply0(self, o, bowler, f, seq)
        recs.append({"t": "ball", "inn": self.number, "striker": striker, "bowler": bowler.id,
                     "o": trace_match.outcome(o), "score": [self.runs, self.wkts, self.legal],
                     "draws": trace_match.draws()})
        return r

    def play_over(self):
        now[0] = self.number
        return over0(self)

    def pick(self, n, *a):
        b = pick0(self, n, *a)
        recs.append({"t": "over", "inn": now[0], "over": n, "bowler": b.id, "draws": trace_match.draws()})
        return b

    real = random.Random
    random.Random = trace_match.Counting
    M.TestInnings.apply, M.TestInnings.play_over, M.test_captain.Bowling.pick = apply, play_over, pick
    try:
        t = time.perf_counter()
        card = simulate_match(spec["team_a"], spec["team_b"],
                              **{k: v for k, v in spec.items() if k not in ("team_a", "team_b")})
        t = time.perf_counter() - t
    finally:
        M.TestInnings.apply, M.TestInnings.play_over, M.test_captain.Bowling.pick = apply0, over0, pick0
        random.Random = real
    return card, recs, t


def card_diff(a, b, close: bool, at: str = "") -> str | None:
    """Where two scorecards first differ (types, values and the order of keys)."""
    if isinstance(a, float) and isinstance(b, float) and close and abs(a - b) <= 1.01e-3 * max(1.0, abs(a)):
        return None
    if type(a) is not type(b):
        return f"{at}: {a!r} (Python) {b!r} (Rust)"
    if isinstance(a, dict):
        if list(a) != list(b) and not (close and sorted(a) == sorted(b)):
            return f"{at}: keys {list(a)} (Python) {list(b)} (Rust)"
        return next((d for k in a if (d := card_diff(a[k], b[k], close, f"{at}.{k}"))), None)
    if isinstance(a, list):
        if len(a) != len(b):
            return f"{at}: {len(a)} items (Python) {len(b)} (Rust)"
        return next((d for i, (x, y) in enumerate(zip(a, b)) if (d := card_diff(x, y, close, f"{at}[{i}]"))), None)
    return None if a == b else f"{at}: {a!r} (Python) {b!r} (Rust)"


def job(args: tuple) -> tuple[list[str], int, int, float]:
    """Compare a share of the matches: (what differs, matches, balls, Python seconds)."""
    todo, cli, close = args
    tmp = Path(tempfile.mkdtemp(prefix="rust_tests_")) / "trace.jsonl"
    run = subprocess.run([cli, "play", "--data", str(ROOT / "data"), "--trace", str(tmp)], capture_output=True,
                         input="".join(json.dumps(s) + "\n" for _, s in todo), text=True, encoding="utf-8")
    if run.returncode:
        return [f"cricket play failed: {run.stderr[-600:]}"], 0, 0, 0.0
    cards = [json.loads(x) for x in run.stdout.splitlines()]
    theirs: list[list] = [[] for _ in todo]
    for line in tmp.read_text(encoding="utf-8").splitlines():
        r = json.loads(line)
        theirs[r.pop("match")].append(r)
    tmp.unlink()
    tmp.parent.rmdir()
    bad, balls, secs = [], 0, 0.0
    for (name, spec), rs, rc in zip(todo, theirs, cards):
        card, recs, t = trace_test(spec)
        secs += t
        balls += sum(r["t"] == "ball" for r in recs)
        i = first_diff(recs, rs)
        if i is not None:
            bad.append(f"{name}: traces differ at record {i} of {len(recs)} (Python) / {len(rs)} (Rust)\n"
                       + show(recs, i, "Python") + "\n" + show(rs, i, "Rust"))
        elif d := card_diff(json.loads(json.dumps(card)), rc, close):
            bad.append(f"{name}: same balls, but the cards differ at {d[:700]}")
    return bad, len(todo), balls, secs


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cli", default=str(DEFAULT_CLI))
    ap.add_argument("--n", type=int, default=40)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--procs", type=int, default=6)
    ap.add_argument("--case", help="only this golden case (no random Tests)")
    ap.add_argument("--close", action="store_true", help="floats may differ in the last shown digit")
    a = ap.parse_args()
    from tests.test_golden_tests import specs
    todo = [(f"{c}:{i + 1}", s) for c, ss in specs().items() if a.case in (None, c) for i, s in enumerate(ss)]
    if not a.case:
        todo += random_specs(a.n, a.seed)
    t = time.perf_counter()
    shares = [(todo[k::a.procs], str(Path(a.cli).resolve()), a.close) for k in range(a.procs) if todo[k::a.procs]]
    bad, n, balls, secs = [], 0, 0, 0.0
    with ProcessPoolExecutor(len(shares)) as ex:
        for b, k, bl, s in ex.map(job, shares):
            bad += b
            n, balls, secs = n + k, balls + bl, secs + s
    for b in bad[:6]:
        print(b)
    print(f"{n - len(bad)} of {n} Tests identical ({balls:,} balls; Python {secs / max(n, 1):.2f} s a Test, traced); "
          f"{time.perf_counter() - t:.0f} s")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
