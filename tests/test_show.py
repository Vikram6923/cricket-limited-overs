"""The 3D view's score bar and TV cards (webui/b3show.js), against the engine's own scorebook over whole matches: the
score worked out from a ball is the one the next question brings, every batter out has his card with his real score,
and the fifties, hundreds, partnerships, five wickets and results are the ones on the scorecard."""
from __future__ import annotations

import json
import random
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

from engine.control import Controller  # noqa: E402
from test_aggression import GAMES, play  # noqa: E402
from test_test_control import play as play_test  # noqa: E402


class Watcher(Controller):
    """Plays by the bars, wildly now and then so that games are won in every way; keeps each question."""

    def __init__(self, team, seed):
        super().__init__(team, {"ball"})
        self.r, self.asked, self.balls = random.Random(seed), [], []

    def decide(self, q):
        self.balls += q["since"]
        if q.get("unit") == "over":                 # a Test: down to the balls (engine/test_balls.py)
            return {"until": "balls"}
        keep = {k: q.get(k) for k in ("state", "striker", "non_striker", "this_over", "over", "delivery_n")}
        self.asked.append({**keep, "bowler": {"name": q["bowler"]["name"]}})
        bars = self.r.choice([5, 5, 3, 9])
        return {"until": None, "bars": {"striker": bars, "non_striker": bars, "bowler": 5}}


def match(fmt: str, seed: int) -> dict:
    c = Watcher("India" if fmt == "test" else GAMES[fmt][0], seed)
    if fmt == "test":
        m = play_test(seed, {"India": c})
    else:
        m = play(fmt, seed, c)
    assert c.last_balls, "the match's last ball has no question after it: it is kept for the page"
    ends = [{"batting": i["batting"], "bowling": i["bowling"], "runs": i["runs"], "wickets": i["wickets"],
             "balls": i["balls"], "partnerships": i["partnerships"]} for i in m["innings"]]
    return {"asked": c.asked, "balls": c.balls + c.last_balls, "innings": ends, "events": m["events"], "result": m["result"], "test": fmt == "test"}


class Show(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_cards_are_the_scorebook(self):
        games = [match("t20", s) for s in range(12)] + [match("odi", s) for s in range(4)] + [match("test", s) for s in range(6)]
        done = subprocess.run(["node", "tests/show_check.js"], cwd=ROOT, input=json.dumps(games), text=True,
                              encoding="utf-8", capture_output=True)
        self.assertEqual(done.returncode, 0, done.stderr[-3000:])
        print(done.stdout.strip())


if __name__ == "__main__":
    unittest.main()
