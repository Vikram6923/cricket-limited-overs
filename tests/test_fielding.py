"""Catches as one player (engine/fielding.py): only his, only when asked, and fair at HOLD.

    python tests/test_fielding.py"""
from __future__ import annotations

import random
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from engine import fielding, simulate_match  # noqa: E402
from engine.one_player import OneMan  # noqa: E402
from test_control import ipl_teams  # noqa: E402
from test_engine import check_card  # noqa: E402
from test_one_player import scores  # noqa: E402


class Hands(OneMan):
    """Asked for his catches (and, with balls, for his own balls); hold: True, False, a share of them, None (left)."""

    def __init__(self, team, player, hold, balls=False, until="ball", seed=0):
        super().__init__(team, player, {"catch"} | ({"ball"} if balls else set()))
        self.hold, self.until, self.asked, self.rng = hold, until, [], random.Random(f"{player}|{seed}")

    def decide(self, q):
        if q["kind"] == "ball":
            return {"until": self.until}
        assert q["kind"] == "catch" and q["default"] is None and 1 < q["flight"] < 3 and "wicket" not in q
        self.asked.append(q)
        return None if self.hold is None else {"held": self.rng.random() < self.hold}


def caught(card: dict, pid: str) -> int:
    """His catches off the others' bowling (off his own he is never asked)."""
    return sum((b["how_out"] or {}).get("fielder_id") == pid and b["how_out"]["kind"] in fielding.CATCHES
               for i in card["innings"] for b in i["batting"])


def game(seed: int, i: int, hold, **kw):
    a, b = ipl_teams("2022")
    pid = simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=seed)["xi"][a["name"]][i]["id"]
    me = Hands(a["name"], pid, hold, seed=seed, **kw)
    return simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=seed, control={a["name"]: me}), me, pid


def part(seeds: range) -> tuple:
    """(catches the engine gives him, chances in the same matches, chances and catches when he holds HOLD) over some matches, with the exact checks."""
    engine = same = chances = held = 0
    for seed in seeds:
        i = seed % 11
        left, me, pid = game(seed, i, None)                  # left to the computer: nothing changes
        a, b = ipl_teams("2022")
        assert scores(left) == scores(simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=seed)), seed
        engine += caught(left, pid)
        same += len(me.asked)
        card, me, pid = game(seed, i, fielding.HOLD)
        check_card(card)
        chances += len(me.asked)
        held += caught(card, pid)
        if me.asked:
            down, me, pid = game(seed, i, 0.0)
            check_card(down)
            assert caught(down, pid) == 0
            assert sum(e["kind"] == "dropped" for x in down["innings"] for e in x.get("events", [])) \
                + sum(e["kind"] == "dropped" for e in down.get("events", [])) == len(me.asked), seed
            up, me, pid = game(seed, i, 1.0)
            check_card(up)
            assert caught(up, pid) == len(me.asked) > 0
    return engine, same, chances, held


def played_on() -> str:
    """To the end of the innings: his catches are the computer's from the ball he said so."""
    n = [0, 0]
    for seed in range(12):
        for k, until in enumerate(("ball", "innings")):
            n[k] += len(game(seed, 9, 1.0, balls=True, until=until)[1].asked)
    assert n[1] < n[0], n
    return f"ok played_on: {n[0]} chances ball by ball, {n[1]} when he plays on"


def test_match() -> str:
    from test_test_engine import AUS, IND, team
    a, b = team("India", IND), team("Australia", AUS)
    n = 0
    for seed in range(4):
        pid = simulate_match(a, b, fmt="test", seed=seed)["xi"][a["name"]][2]["id"]
        for hold in (None, 1.0, 0.0):
            me = Hands(a["name"], pid, hold)
            c = simulate_match(a, b, fmt="test", seed=seed, control={a["name"]: me})
            got = caught(c, pid)
            n += len(me.asked)
            assert got == (len(me.asked) if hold else 0 if hold == 0.0 else got), (seed, hold, got, len(me.asked))
            if hold is None:
                assert scores(c) == scores(simulate_match(a, b, fmt="test", seed=seed)), seed
    assert n, "no chance in twelve Tests"
    return f"ok a Test: {n} chances"


def main() -> None:
    with ProcessPoolExecutor(6) as ex:
        others = [ex.submit(played_on), ex.submit(test_match)]
        got = [sum(x) for x in zip(*ex.map(part, [range(k, k + 60) for k in range(0, 480, 60)]))]
        engine, same, chances, held = got
        want = engine * (1 / fielding.HOLD - 1)                    # the chances the engine did not count
        assert abs(same - engine - want) < 3 * want ** 0.5, (got, want)
        assert abs(held - fielding.HOLD * chances) < 3 * (chances * 0.16) ** 0.5, got
        print(f"ok fair: 480 matches, {engine} catches by the engine and {same} chances; holding {fielding.HOLD}, {held} of {chances}")
        for j in others:
            print(j.result())
    print("All checks passed.")


if __name__ == "__main__":
    main()
