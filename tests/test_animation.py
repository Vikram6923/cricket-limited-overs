"""Exercise production poses, contact geometry and optional local bowling data."""
import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(shutil.which("node"), "requires Node")
class AnimationTests(unittest.TestCase):
    def test_batting_captures(self):
        subprocess.run(["node", "scripts/build_cover_demo.mjs", "--phase2", "--check"],
                       cwd=ROOT, check=True)
        subprocess.run(["node", "scripts/build_cover_demo.mjs", "--phase3", "--check"],
                       cwd=ROOT, check=True)
        subprocess.run(["node", "scripts/build_cover_demo.mjs", "--transfers", "--check"],
                       cwd=ROOT, check=True)

    @classmethod
    def setUpClass(cls):
        cls.report = json.loads(subprocess.check_output(
            ["node", "scripts/audit_animation.mjs"], cwd=ROOT, text=True, encoding="utf-8"))

    def test_hits(self):
        bat = self.report["batting"]
        self.assertEqual(bat["middles"], 144)
        self.assertLess(bat["frontAnkleLiveReplayCm"][-1], 1)
        for mode in ["live", "replay"]:
            with self.subTest(mode=mode):
                sample = bat[mode]
                self.assertLess(sample["surfaceErrorCm"][-1], 0.5)
                self.assertLess(sample["gripGapCm"][-1], 2)
                self.assertLess(sample["bodyOverlapCm"][-1], 2)

    def test_procedural_transitions(self):
        b = self.report["bowling"]
        for step in ["bound", "back", "follow"]:
            for joint, samples in b[step].items():
                self.assertLess(samples[-1], 0.5, (step, joint, samples))
        for style in ["pace", "spin"]:
            sample = b[style]
            self.assertLess(sample["frontAnkleDriftCm"][-1], 1)
            self.assertGreater(sample["handSpeedBeforeMps"][0], 5)
            self.assertLess(abs(sample["handSpeedBeforeMps"][0] - sample["handSpeedAfterMps"][0]), 1)

    def test_local_pack(self):
        if not (ROOT / "webui/b3bowl.json").exists():
            self.skipTest("optional Unity pack absent")
        actions = self.report["pack"]
        self.assertEqual(len({a["name"] for a in actions}), 8)
        for a in actions:
            self.assertLess(a["handoffCm"], 0.1, a)
            self.assertLess(a["flightErrorCm"], 0.1, a)
            self.assertGreater(a["beforeMps"], 5, a)
            self.assertLess(abs(a["beforeMps"] - a["afterMps"]), 1, a)

    def test_fielders(self):
        chase = self.report["pursuit"]
        self.assertTrue(chase["captured"])
        self.assertLess(chase["frameRateGapCm"][-1], 0.5)
        self.assertLess(chase["peakJointMps"][-1], 25)
        for f in self.report["fielding"]:
            self.assertLess(f["pickupGapCm"], 3, f)
            self.assertLess(f["releaseHandGapCm"], 1, f)
            self.assertLess(f["largestPelvisStepCm"], 6, f)
        for c in self.report["catches"]:
            self.assertLess(c["handsMidpointCm"], 3, c)


if __name__ == "__main__":
    unittest.main()
