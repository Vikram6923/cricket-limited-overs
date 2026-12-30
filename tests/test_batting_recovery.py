"""Exercise both hands through the previously unstable recovery and launch."""
import json
import shutil
import subprocess
import unittest
from pathlib import Path


@unittest.skipUnless(shutil.which("node"), "requires Node")
class BattingRecoveryTests(unittest.TestCase):
    def test_follow_through(self):
        strokes = ["paddle", "sweep", "reverse", "flick", "cover",
                   "fwdDef", "backDef", "onDrive", "glide"]
        limits = {("fwdDef", "late"): 2, ("fwdDef", "early"): 1,
                  ("backDef", "late"): 1, ("onDrive", "early"): 5,
                  ("glide", "early"): 1, ("flick", "miss"): 1.5}
        results = json.loads(subprocess.check_output(
            ["node", "scripts/audit_batting.mjs", *strokes],
            cwd=Path(__file__).resolve().parents[1], text=True))
        self.assertEqual(len(results), len(strokes) * 2 * 5)
        for row in results:
            with self.subTest(stroke=row["stroke"], hand=row["hand"], scenario=row["scenario"]):
                # At 60 Hz, reject head snaps and repeated late reversals.
                self.assertLess(row["peak"], 12)
                self.assertLess(row["tail"], 65)
                self.assertLess(row["launch"], .1)
                key = row["stroke"], row["scenario"]
                if key in limits:
                    self.assertLess(row["peak"], limits[key])
                    self.assertLess(row["grip"], .5)
                if key == ("flick", "miss"):
                    self.assertGreater(row["glove"], 24)
                    self.assertLess(row["tail"], 6)
                if key == ("fwdDef", "early"):
                    self.assertLess(row["tip"], 6)


if __name__ == "__main__":
    unittest.main()
