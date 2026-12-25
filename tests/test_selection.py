"""Tests for the learned XI selection (engine/selection.py, captain.select_xi).

    python tests/test_selection.py          (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import captain, selection  # noqa: E402
from engine.data import baseline, player  # noqa: E402
from engine.history import historical_team  # noqa: E402


def test_xi_valid_and_varies_only_for_close_calls():
    assert selection.model("t20")
    t = historical_team("t20", "India", 2021, 2024)
    squad = [player("t20", p, years=t["years"]) for p in t["squad"]]
    base = baseline("t20", "t20i_full", 2024)
    seen = set()
    for s in range(40):
        xi = captain.select_xi(squad, "t20", base, rng=random.Random(s))
        assert len(xi) == 11 and len({p.id for p in xi}) == 11
        assert captain.xi_ok(xi, squad, "t20")
        seen.add(frozenset(p.id for p in xi))
    assert len(seen) > 1                                    # close calls rotate
    a = captain.select_xi(squad, "t20", base)               # no rng: the most likely XI, deterministic
    b = captain.select_xi(squad, "t20", base)
    assert [p.id for p in a] == [p.id for p in b]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok  {name}")
