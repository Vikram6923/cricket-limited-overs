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

from engine import simulate_match, tournament
from engine.ballmodel import BallModel, Outcome, winning_delivery
from engine.control import Cancelled, WaitingController
from engine.match import Match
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

    def test_super_overs_are_hit_at(self):
        from engine.fit.fit_aggression import squads
        t, first, chase = squads(), [], []
        for seed in range(150):
            m = Match("t20", t["India T20 2024"], t["Australia T20 2024"], "t20i_full", 2024, seed=seed)
            m.innings = []
            m.play_super_overs(*m.teams, {"type": "tie"})
            first.append(m.super_overs[0].runs)
            chase.append(m.super_overs[1].runs)
        self.assertTrue(8.5 < sum(first) / 150 < 13, sum(first) / 150)       # real ones: 9 to 12
        self.assertGreater(sum(chase) / 150, 7.5)

    def test_report_gives_the_dls_target(self):
        from engine import match_report, simulate_match
        from engine.fit.fit_aggression import squads
        t = squads()
        for seed in range(400):
            c = simulate_match(t["India T20 2024"], t["Australia T20 2024"], "t20", year=2024, seed=seed, rain_on=True)
            i = c["innings"]
            if len(i) == 2 and i[1].get("target") and i[1]["target"] != i[0]["runs"] + 1:
                self.assertIn(f"set a target of {i[1]['target']} (DLS method)", match_report(c))
                return
        self.fail("no match with a DLS target")

    def test_three_groups_reach_the_final(self):
        from engine.fit.fit_aggression import squads
        teams = [{**t, "name": f"T{k}"} for k, t in enumerate(list(squads().values())[:9])]
        for ko in ("semis", "final"):
            r = tournament.play_tournament(teams, "t20", groups=3, knockout=ko, seed=3)
            self.assertTrue(r["winner"])
        best = sorted((rows[0] for rows in r["tables"].values()), key=lambda x: (-x["points"], -x["nrr"]))[:2]
        self.assertEqual({x["team"] for x in best}, {r["winner"], r["runner_up"]})

    def test_too_few_teams_for_a_knockout_is_said_at_once(self):
        from engine.fit.fit_aggression import squads
        teams = [{**t, "name": f"T{k}"} for k, t in enumerate(list(squads().values())[:3])]
        with patch.object(tournament, "_round_robin", side_effect=AssertionError("played")):
            for kw in ({"knockout": "semis"}, {"knockout": "ipl"}, {"knockout": "qf"}, {"groups": 2, "knockout": "final"}):
                with self.assertRaises(ValueError):
                    tournament.play_tournament(teams, "t20", seed=1, **kw)

    def presets(self, *names):
        from server.core import default_teams
        by = {t["name"]: t for t in default_teams()}
        return [{"name": n, "players": [p["id"] for p in by[n]["players"]][:11]} for n in names]

    def test_no_ball_after_rain_ends_a_chase(self):
        """Rain cut the target below what the side already had, and one more ball was bowled (seeds 120 and 441)."""
        from engine import match as M
        late, roll = [], M.Innings.roll

        def watched(inn, *a, **k):
            if inn.target and inn.runs >= inn.target and not inn.super_over:
                late.append((inn.runs, inn.target))
            return roll(inn, *a, **k)
        with patch.object(M.Innings, "roll", watched):
            for seed in (120, 441):
                c = simulate_match(*self.presets("Australia ODI 2023", "India ODI 2023"), fmt="odi", venue="Old Trafford", year=2025, seed=seed, rain_on=True)
                self.assertTrue(c["rain"])
                self.assertGreaterEqual(c["innings"][1]["runs"], c["innings"][1]["target"])
        self.assertEqual(late, [])

    def test_a_player_in_both_teams_has_two_matches(self):
        a, = self.presets("India T20 2024")
        c = simulate_match(a, {**a, "name": "Copy XI"}, fmt="t20", seed=0, year=2024)
        who, by = c["player_of_match"], c["impact_teams"]
        self.assertEqual(set(by), {a["name"], "Copy XI"})
        self.assertAlmostEqual(who["impact"], by[who["team"]][who["id"]], places=2)
        for pid, v in c["impact"].items():
            self.assertAlmostEqual(v, sum(men.get(pid, 0) for men in by.values()), places=2)
        res = tournament.play_series(a, {**a, "name": "Copy XI"}, n=1, fmt="t20", year=2024, seed=3)
        rows = [r for r in res["mvp"]["balanced"] if r["id"] == who["id"]]
        self.assertEqual({r["team"] for r in rows}, {a["name"], "Copy XI"})

    def test_super_over_partnerships_add_up(self):
        for seed in range(400):
            c = simulate_match(*self.presets("Australia T20 2024", "India T20 2024"), fmt="t20", year=2024, seed=seed)
            if c["super_overs"]:
                for inn in c["super_overs"]:
                    self.assertEqual(sum(p["runs"] for p in inn["partnerships"]), inn["runs"])
                return
        self.fail("no super over")

    def test_all_out_with_a_man_retired_hurt(self):
        from engine.scorebook import all_out
        self.assertTrue(all_out({"wickets": 9, "ended": "all out"}))
        self.assertTrue(all_out({"wickets": 10}))
        self.assertFalse(all_out({"wickets": 9, "ended": "declared"}))
        self.assertFalse(all_out({"wickets": 9}))

    def test_a_replaced_player_keeps_his_match(self):
        c = {"xi": {"A": [{"id": "new", "name": "New"}]}, "replacements": [{"team": "A", "out_id": "hurt", "out": "Hurt"}]}
        self.assertEqual({p["id"] for p in tournament.match_players(c)["A"]}, {"new", "hurt"})

    def test_editing_a_franchise_keeps_its_rules(self):
        cl = runs.app.test_client()
        old = {"name": "Kings", "players": [], "overseas": ["p1", "gone"], "max_overseas": 4, "home_venue": "Ground"}
        ps = [{"id": f"p{i}", "name": f"P{i}"} for i in range(11)]
        with patch.object(runs, "load_teams", return_value=[old]), patch.object(runs, "save_teams"):
            r = cl.post("/api/team", json={"name": "Kings 2", "players": ps, "replace": "Kings"}).get_json()
        self.assertEqual({k: r["teams"][0].get(k) for k in ("overseas", "max_overseas", "home_venue")},
                         {"overseas": ["p1"], "max_overseas": 4, "home_venue": "Ground"})

    def test_replay_code_in_words(self):
        r = runs.app.test_client().post("/api/run", json={"mode": "series", "fmt": "t20", "seed": "abc"})
        self.assertEqual(r.status_code, 400)
        self.assertIn("replay code", r.get_json()["error"])

    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_scorecard_retry(self):
        subprocess.run(["node", "tests/results_retry.js"], cwd=ROOT, check=True, timeout=15)

    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_table_sort_column_gone(self):
        subprocess.run(["node", "tests/table_sort.js"], cwd=ROOT, check=True, timeout=15)

    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_compare_two_players(self):
        subprocess.run(["node", "tests/compare.js"], cwd=ROOT, check=True, timeout=15)

    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_kit_has_no_unlit_triangles(self):
        subprocess.run(["node", "tests/kit_light.js"], cwd=ROOT, check=True, timeout=30)


if __name__ == "__main__":
    unittest.main()
