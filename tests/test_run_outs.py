"""Run-outs and runs in the 3D view (webui/bat3d.js: plan): the ball is chased and thrown, not stood over."""
import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(shutil.which("node"), "requires Node")
class RunOuts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        out = json.loads(subprocess.check_output(["node", "tests/run_outs.js"], cwd=ROOT, text=True, encoding="utf-8"))
        cls.rows, cls.byes = out["rows"], out["byes"]

    def test_a_run_out_is_a_chase_and_a_throw(self):
        outs = [r for r in self.rows if r["out"]]
        self.assertGreater(len(outs), 200)
        self.assertEqual([r for r in outs if r["fallback"]], [])
        # (1.8 s is the longest get-up after a dive; a third run may still need a little more than that)
        self.assertLess(max(r["hold"] for r in outs if r["ran"] < 2), 2.0)
        self.assertLess(max(r["hold"] for r in outs), 4.0)

    def test_the_keeper_up_does_not_stop_every_ball(self):
        near = [r for r in self.rows if r["spin"] and r["ran"] and r["pick"] is not None and r["pick"] < 0.3]
        self.assertEqual(near, [])
        ones = [r for r in self.rows if r["spin"] and not r["out"] and r["ran"] == 1]
        self.assertLess(sum(1 for r in ones if r["fallback"]) / len(ones), 0.15)

    def test_twos_and_threes_are_chased(self):
        for ran in (2, 3):
            rows = [r for r in self.rows if not r["out"] and r["ran"] == ran]
            self.assertGreater(len(rows), 30)
            self.assertEqual([r for r in rows if r["fallback"]], [])

    def test_byes_are_not_dot_balls(self):
        said = {("b", 4): "4 BYES", ("lb", 4): "4 LEG BYES", ("b", 1): "1 BYE", ("nb", 5): "NO BALL · 4 BYES",
                ("nb", 3): "NO BALL · 2 LEG BYES"}
        for r in self.byes:
            self.assertEqual(r["label"], said[r["extra"], r["extra_runs"]])
            if not r["ran"]:
                self.assertGreater(r["away"], 40, r)           # four of them: over the rope


if __name__ == "__main__":
    unittest.main()
