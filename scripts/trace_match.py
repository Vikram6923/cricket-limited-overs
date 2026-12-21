"""Trace a limited-overs match ball by ball in Python, to compare the Rust engine with (docs/rust_rewrite_plan.md,
section 4). engine/ is not changed: `random.Random` is replaced by a subclass that counts draws, and two methods are
wrapped from outside; neither draws a number, so the match plays exactly as it does untraced.

    python scripts/trace_match.py SPEC.json TRACE.jsonl [CARD.json]

SPEC: {"team_a": {...}, "team_b": {...}, "fmt": "t20", "comp": ..., "year": ..., "venue": ..., "seed": ...,
       and any other keyword of simulate_match}. TRACE gets one JSON record a line:
  {"t": "over", "inn", "over", "bowler", "draws"}         before each over
  {"t": "ball", "inn", "striker", "bowler", "o": [legal, faced, bat_runs, extra, extra_runs, wicket,
   non_striker_out, ran, byes, bye_kind], "score": [runs, wkts, legal], "draws"}       after each delivery is booked
"draws" counts random() and getrandbits() calls so far on each stream, named by its seed (match, xi, loose, spin,
rain, react1, react2, setup). scripts/trace_diff.py runs this and the Rust engine and compares them.
"""
from __future__ import annotations

import json
import random
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

_Random = random.Random
STREAMS: list = []
NAMES: dict = {}


def stream_names(seed: int) -> dict:
    """Seed -> stream name, for the streams a limited-overs match with this seed makes (engine/match.py)."""
    c = lambda s: zlib.crc32(s.encode())   # noqa: E731
    return {c(f"xi|{seed}"): "xi", c(f"loose|{seed}"): "loose", c(f"spin|{seed}"): "spin",
            c(f"rain|{seed}"): "rain", c(f"react|{seed}|1"): "react1", c(f"react|{seed}|2"): "react2",
            10: "setup", seed: "match"}


class Counting(_Random):
    """random.Random counting its draws. Both random() and getrandbits() are overridden, so _randbelow keeps
    using getrandbits (overriding random() alone would switch it to another algorithm)."""
    def __init__(self, x=None):
        self.n = 0
        self.stream = NAMES.get(x, f"seed:{x}")
        super().__init__(x)
        STREAMS.append(self)

    def random(self):
        self.n += 1
        return super().random()

    def getrandbits(self, k):
        self.n += 1
        return super().getrandbits(k)


def draws() -> dict:
    out: dict = {}
    for s in STREAMS:
        out[s.stream] = out.get(s.stream, 0) + s.n
    return out


def outcome(o) -> list:
    return [o.legal, o.faced, o.bat_runs, o.extra, o.extra_runs, o.wicket, o.non_striker_out, o.ran, o.byes,
            o.bye_kind]


def trace(spec: dict) -> tuple[dict, list]:
    """Play the match in `spec` with the tracer on: (card, records)."""
    STREAMS.clear()
    NAMES.clear()
    NAMES.update(stream_names(spec["seed"]))
    random.Random = Counting
    from engine import match as M
    from engine import simulate_match
    recs: list = []
    apply0, over0 = M.Innings.apply, M.Innings.bowl_over

    def apply(self, o, bowler, f, seq):
        striker = self.striker.p.id
        r = apply0(self, o, bowler, f, seq)
        recs.append({"t": "ball", "inn": self.number, "striker": striker, "bowler": bowler.id, "o": outcome(o),
                     "score": [self.runs, self.wkts, self.legal], "draws": draws()})
        return r

    def bowl_over(self, over, bowler, ph, base):
        recs.append({"t": "over", "inn": self.number, "over": over, "bowler": bowler.id, "draws": draws()})
        return over0(self, over, bowler, ph, base)

    M.Innings.apply, M.Innings.bowl_over = apply, bowl_over
    try:
        kw = {k: v for k, v in spec.items() if k not in ("team_a", "team_b")}
        card = simulate_match(spec["team_a"], spec["team_b"], **kw)
    finally:
        M.Innings.apply, M.Innings.bowl_over = apply0, over0
        random.Random = _Random
    return card, recs


def main() -> None:
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    spec = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    card, recs = trace(spec)
    Path(sys.argv[2]).write_text("".join(json.dumps(r) + "\n" for r in recs), encoding="utf-8")
    if len(sys.argv) > 3:
        Path(sys.argv[3]).write_text(json.dumps(card), encoding="utf-8")


if __name__ == "__main__":
    main()
