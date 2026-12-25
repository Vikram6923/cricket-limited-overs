"""Scoring, competition, storage and UI regressions from the December review."""
import random
import shutil
import subprocess
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from engine import tournament
from engine.ballmodel import BallModel, Outcome, winning_delivery
from engine.control import Cancelled, WaitingController
from server import runs


class Regressions(unittest.TestCase):
    def test_create_and_edit(self):
        players = [{"id": str(i), "name": str(i)} for i in range(11)]
        teams = [{"name": t, "players": players} for t in ("A", "B")]
        with patch.object(runs, "load_teams", return_value=teams), patch.object(runs, "save_teams") as save:
            for original, name, status in [(None, "A", 400), ("B", "A", 400), ("X", "C", 409),
                                           ("A", "A", 200), ("A", "C", 200), (None, "C", 200)]:
                save.reset_mock()
                data = dict(name=name, players=players, replace=original)
                with runs.app.test_request_context("/api/team", method="POST", json=data):
                    response = runs.app.make_response(runs.api_team_save())
                    self.assertEqual(response.status_code, status)
                    self.assertEqual(save.call_count, int(status == 200))
                    if status == 200:
                        names = [t["name"] for t in response.json["teams"]]
                        self.assertCountEqual(names, [n for n in ("A", "B") if n != original] + [name])

    def test_chase(self):
        single = Outcome(True, True, bat_runs=1, ran=1)
        for dismissal in ("", "run_out"):
            two = Outcome(True, True, bat_runs=2, ran=2, wicket=dismissal)
            self.assertEqual(winning_delivery(two, 1), single)
            self.assertEqual(winning_delivery(two, 3), two)
        for runs in (4, 6):
            hit = Outcome(True, True, bat_runs=runs)
            self.assertEqual(winning_delivery(hit, 1), hit)
        for kind in ("w", "nb"):
            extra = Outcome(False, kind == "nb", extra=kind, extra_runs=5)
            self.assertEqual(winning_delivery(extra, 1), Outcome(False, kind == "nb", extra=kind, extra_runs=1))
        nb = Outcome(False, True, extra="nb", extra_runs=4, ran=3, byes=3, bye_kind="lb")
        self.assertEqual(winning_delivery(nb, 2),
                         Outcome(False, True, extra="nb", extra_runs=2, ran=1, byes=1, bye_kind="lb"))

    def test_knockout(self):
        teams = {t: dict(name=t) for t in "ABCD"}
        table = [dict(team=t, pos=i, points=8-i, nrr=0) for i, t in enumerate(teams, 1)]

        def win(a, b):
            return dict(result=dict(type="win", winner=a, loser=b, text="win"))

        for bracket, prelim in [("semis", [win("D", "A"), win("B", "C")]),
                                ("ipl", [win("B", "A"), win("D", "C"), win("A", "D")])]:
            for ending in ("tie", "no_result", "win"):
                run = tournament._Runner("t20", None, 2024, 7, None, None, None)
                first, higher = ("D", "B") if bracket == "semis" else ("B", "A")
                final = win(first, higher) if ending == "win" else dict(result=dict(type=ending, text=ending), rain=[])
                with patch.object(tournament, "simulate_match", side_effect=prelim + [final, final]) as play:
                    result = tournament._knockouts(run, teams, {"G": table}, ["G"], bracket, None, 2, [])
                    self.assertEqual(result["champion"], first if ending == "win" else higher)
                    self.assertEqual(play.call_args.args, (teams[first], teams[higher]))
                    self.assertEqual(play.call_count, len(prelim) + 1 + (ending == "no_result"))

    def test_one_reply(self):
        c = WaitingController("A")
        c.post({"kind": "toss"})
        self.assertTrue(c.answer(1, "bat"))
        self.assertFalse(c.answer(1, "bowl", {"toss": True}, "all"))
        self.assertEqual(c.wait(), "bat")
        self.assertTrue(c.manual("toss"))
        c.clock["toss"] = 5
        with patch("engine.control.time.time", return_value=10):
            c.post({"kind": "toss"})
        self.assertFalse(c.answer(2, "bat"))
        self.assertIsNone(c.wait())
        c.post({"kind": "toss"})
        c.cancel()
        self.assertFalse(c.answer(3, "bat"))
        with self.assertRaises(Cancelled):
            c.wait()

    def test_overstep(self):
        m = object.__new__(BallModel)
        m.wide_runs, m.no_ball = {1: 1}, {}
        p = SimpleNamespace(wide=1, noball=1, bat={"p": {}}, bowl={"p": {}}, other_out=1)
        for nb, wide, expected in [(True, True, "nb"), (True, False, "nb"), (False, True, "w"), (False, False, "")]:
            with patch.object(m, "wide_given", return_value=float(wide)), patch.object(m, "legal_probs"), patch.object(m, "_given"), \
                    patch.object(m, "_legal", return_value=Outcome(True, True)):
                o = m.delivery(random.Random(1), dict(wide=.1, noball=.1), p, p, "p", "pace", {}, ball={"nb": nb})
                self.assertEqual((o.extra, o.legal, o.extra_runs), (expected, not expected, int(bool(expected))))

    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_scorecard_retry(self):
        subprocess.run(["node", "tests/results_retry.js"], cwd=ROOT, check=True, timeout=15)

    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_table_sort_column_gone(self):
        subprocess.run(["node", "tests/table_sort.js"], cwd=ROOT, check=True, timeout=15)

    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_kit_has_no_unlit_triangles(self):
        subprocess.run(["node", "tests/kit_light.js"], cwd=ROOT, check=True, timeout=30)


if __name__ == "__main__":
    unittest.main()
