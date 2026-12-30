"""Review decisions must precede scoring and never consume the match RNG."""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine import drs
from engine.ballmodel import Outcome
from engine.control import Controller
from test_aggression import GAMES, play


class Reviews(unittest.TestCase):
    def setUp(self):
        self.bat, self.bowl = NS(name="Home"), NS(name="Away")
        self.game = NS(fmt="t20", key="fixture", live=lambda inn: {})
        self.inn = NS(m=self.game, number=1, ball_log=[], bat=self.bat, bowl=self.bowl,
                      striker=NS(p=NS(name="A")))
        self.questions = []

    def resolve(self, wicket="", batting=True, review=True, pad=None):
        def decide(q):
            self.questions.append(q)
            return {"review": review, "pad": pad}
        team = self.bat if batting else self.bowl
        self.game.control = {team.name: NS(decide=decide)}
        action = {"contact": "pad_out" if wicket=="lbw" else "miss"} if batting else {"line": .1}
        drs.enable(action, {"drs": True, "pad": pad if batting else None})
        with patch("engine.drs.random.Random") as rng:
            rng.return_value.random.return_value = .01
            result = drs.resolve(self.game, self.game, self.inn, action if batting else None,
                                 None if batting else action, Outcome(True, True, wicket=wicket))
        return result.wicket, action.get("drs")

    def test_limit_and_retention(self):
        self.assertEqual(self.resolve("lbw", pad="marginal")[1]["remaining"], 2)
        self.assertEqual(self.resolve("caught_keeper")[1]["remaining"], 1)
        self.assertEqual(self.resolve("lbw")[1]["remaining"], 0)
        self.assertEqual(self.resolve("lbw"), ("lbw", None))
        self.assertEqual(len(self.questions), 3)
        self.assertEqual(drs.remaining(self.inn, self.bowl), 2)
        self.game.fmt = "test"
        self.assertEqual(drs.remaining(self.inn, self.bowl), 3)

    def test_batting_overturn_or_accept(self):
        self.assertEqual(self.resolve()[0], "")
        self.assertEqual(self.resolve(review=False)[0], "caught_keeper")
        self.assertEqual(self.resolve(pad="missing")[0], "")
        self.assertEqual(self.resolve(review=False, pad="missing")[0], "lbw")
        self.assertEqual(drs.remaining(self.inn, self.bat), 2)

    def test_fielding(self):
        self.assertEqual(self.resolve("caught_keeper", False)[0], "caught_keeper")
        self.assertEqual(self.resolve("caught_keeper", False, False)[0], "")
        self.assertEqual(self.resolve("", False, pad="hitting")[0], "lbw")
        self.assertEqual(self.resolve("", False, pad="marginal")[1]["remaining"], 2)
        self.assertEqual(self.resolve("", False, pad="missing")[1]["remaining"], 1)
        self.inn.free_hit = True
        self.assertEqual(self.resolve("", False), ("", None))

    def test_match_log(self):
        class Captain(Controller):
            def decide(self, q):
                if q["kind"] == "drs":
                    self.calls.append(q)
                    return {"review": True}
                self.log.extend(q["since"])
                if q["side"] == "bat":
                    return {"drs": True, "shot": {"intent": "block", "q": 0,
                            "contact": "pad_out", "wide": False, "feet": "in"}}
                return {}
        captain = Captain(GAMES["t20"][0], {"ball"})
        captain.calls, captain.log = [], []
        play("t20", 4, captain)
        captain.log.extend(captain.last_balls)
        reviewed = [e for e in captain.log if (e.get("shot") or {}).get("drs")]
        self.assertEqual(len(reviewed), 2)
        self.assertEqual([q["remaining"] for q in captain.calls], [2, 1])
        for q, e in zip(captain.calls, reviewed):
            self.assertEqual(q["delivery_n"], e["n"])
            self.assertEqual(e["wicket"], "lbw")
            self.assertTrue(e["shot"]["drs"]["out"])

    def test_test_match(self):
        from test_test_balls import Player, play as play_test

        class TestCaptain(Player):
            def decide(self, q):
                if q["kind"] == "drs":
                    self.calls.append(q)
                    return {"review": True}
                return super().decide(q)

        captain = TestCaptain("India", ball=lambda q: {"drs": True, "shot": {
            "intent": "block", "q": 0, "contact": "pad_out", "wide": False,
        }} if q["side"] == "bat" else {})
        captain.calls = []
        play_test(1, {"India": captain})
        self.assertTrue(captain.calls)
        for innings in {q["innings"] for q in captain.calls}:
            calls = [q["remaining"] for q in captain.calls if q["innings"] == innings]
            self.assertEqual(calls, [3, 2, 1][:len(calls)])

    def test_bowling_match_log(self):
        class Bowler(Controller):
            def decide(self, q):
                if q["kind"] == "drs":
                    self.calls.append(q)
                    return {"review": True, "pad": "hitting"}
                self.log.extend(q["since"])
                if q["side"] != "bowl":
                    return {}
                spin = q["bowler"]["type"] == "spin"
                return {"drs": True, "ball": {"kind": "stock", "y": 5, "line": .05,
                        "speed": 85 if spin else 135, "q": 0, "nb": False, "spin": spin}}

        captain = Bowler(GAMES["t20"][0], {"ball"})
        captain.calls, captain.log = [], []
        play("t20", 4, captain)
        captain.log.extend(captain.last_balls)
        reviewed = [e for e in captain.log if (e.get("bowled") or {}).get("drs")]
        self.assertTrue(reviewed)
        self.assertEqual(len(reviewed), len(captain.calls))
        for q, e in zip(captain.calls, reviewed):
            self.assertFalse(q["given"])
            self.assertEqual(q["delivery_n"], e["n"])
            self.assertEqual(e["wicket"], q["appeal"])
            self.assertEqual(e["bowled"]["drs"]["remaining"], 2)


if __name__ == "__main__":
    unittest.main()
