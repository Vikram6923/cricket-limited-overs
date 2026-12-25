"""The coming ball worked out beforehand for every shot (engine/match.py: ready_balls): what the page would show from
it (webui/captain.js: b3Known, found here the same way) is exactly the ball the engine then logs, for every kind of
shot, in both formats, with free hits, wickets, chases and super overs in it. Asking for it changes nothing in the
match, and it is never sent when both sides are people."""
from __future__ import annotations

import json
import random
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import simulate_match  # noqa: E402
from engine.ballmodel import q_step  # noqa: E402
from engine.control import Controller  # noqa: E402
from engine.match import Innings, ready_key  # noqa: E402
from engine.situation import shot_of  # noqa: E402
from test_aggression import GAMES, TEAMS, play  # noqa: E402


def a_shot(r: random.Random) -> dict:
    """A shot as webui/bat3d.js (played) sends one."""
    intent = r.choice(["leave", "block", "ground", "ground", "loft", "loft"])
    s = {"intent": intent, "q": round(r.uniform(-1, 1), 3), "angle": round(r.uniform(-180, 180), 1),
         "feet": r.choice(["in", "in", "out", "leg", "off"]), "wide": False}
    if intent == "leave":
        s["q"] = r.choice([-1] + [0.2] * 7)      # (-1: hitting the stumps, and so bowled)
        s.update(r.choice([{"lbw": False}, {"lbw": False}, {"contact": "pad_out"}, {"wide": True}]))
    else:
        s["contact"] = r.choice(["middle"] * 5 + ["edge", "miss", "pad_out"])
        if s["contact"] == "miss":
            s.update(r.choice([{}, {"lbw": False}, {"wide": True}]))
    return s


def known(ready: dict, shot: dict) -> dict:
    """The ball `ready` says this shot makes (as webui/captain.js: b3Known)."""
    i = ready["of"][ready_key(shot)]
    if not isinstance(i, int):
        i = i[q_step(shot["q"])]
    return {**ready["base"], **ready["balls"][i]}


class Reader(Controller):
    """Bats with random shots; keeps what was foretold for each, to set against the ball logged.
    """

    def __init__(self, team, seed):
        super().__init__(team, {"ball"})
        self.ready_balls = True
        self.r, self.told, self.balls, self.size = random.Random(seed), {}, [], 0

    def decide(self, q):
        self.balls += q["since"]
        ans = {"until": None}
        if q["side"] == "bat":
            ans["shot"] = s = a_shot(self.r)
            ready = q["ready"]
            self.size = max(self.size, len(json.dumps(q["ready"])))
            self.told[(q["state"]["innings"], q["delivery_n"])] = known(ready, shot_of(s))
        else:
            assert "ready" not in q
        return ans


def main() -> None:
    n, seen, biggest = 0, {}, 0
    for fmt, seeds in (("t20", 16), ("odi", 2)):
        for seed in range(seeds):
            c = Reader(GAMES[fmt][0], seed)
            play(fmt, seed, c)
            biggest = max(biggest, c.size)
            for b in c.balls:
                t = c.told.get((b["innings"], b["n"]))
                if t is None:
                    continue
                real = {k: v for k, v in b.items() if k not in ("bars", "shot")}
                assert t == real, (fmt, seed, b["shot"], {k: (t.get(k), real[k]) for k in real if t.get(k) != real[k]})
                n += 1
                for k in (b["wicket"], b["extra"], "free hit" if b["free_hit"] else None):
                    if k:
                        seen[k] = seen.get(k, 0) + 1
    assert n > 1500 and {"bowled", "lbw", "caught_fielder", "caught_keeper", "run_out", "w", "nb", "lb",
                         "free hit"} <= set(seen), (n, seen)
    assert biggest < 20000, biggest                      # it goes with every question: a few kilobytes

    # working it out moves nothing: the same match without it
    a = GAMES["t20"][0]
    one = play("t20", 3, Reader(a, 3))
    keep, Innings.ready_balls = Innings.ready_balls, lambda self, *x: None
    try:
        class Blind(Reader):
            def decide(self, q):
                return {"until": None, "shot": a_shot(self.r)} if q["side"] == "bat" else {"until": None}
        two = play("t20", 3, Blind(a, 3))
    finally:
        Innings.ready_balls = keep
    assert json.dumps(one["innings"]) == json.dumps(two["innings"])

    # two people: neither is sent it
    class Peek(Controller):
        ready_balls = True

        def decide(self, q):
            assert "ready" not in q
            return {"until": "over"}
    a, b, comp, year = GAMES["t20"]
    simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=1, control={x: Peek(x, {"ball"}) for x in (a, b)})

    # quick enough to do before every ball
    took = []

    def timed(self, *x):
        t = time.perf_counter()
        r = keep(self, *x)
        took.append(time.perf_counter() - t)
        return r
    Innings.ready_balls = timed
    try:
        play("t20", 5, Reader(a, 5))
    finally:
        Innings.ready_balls = keep
    ms = 1000 * sorted(took)[len(took) // 2]
    assert ms < 60, ms
    print(f"ready balls: {n} foretold exactly ({', '.join(f'{k} {v}' for k, v in sorted(seen.items()))}); "
          f"{ms:.1f} ms a ball, at most {biggest / 1000:.1f} kB")


def test_ready():
    main()


if __name__ == "__main__":
    main()
