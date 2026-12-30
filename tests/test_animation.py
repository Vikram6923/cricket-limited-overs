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

    def test_guard_taps(self):
        for hand in ("left", "right"):
            start, first, down, second, rest, pickup = self.report["taps"][hand]
            self.assertEqual(start, down)
            self.assertEqual(start, rest)
            self.assertGreater(first, second)
            self.assertGreater(second, rest)
            self.assertGreater(pickup, first)

    def test_bowler_tracks_shot(self):
        early, spin, eyes, turn = self.report["followShot"]
        self.assertEqual(early, [0, 0])
        self.assertGreater(spin[0], 0)
        self.assertGreater(eyes[0], .1)
        self.assertEqual(eyes[1], 0)
        self.assertGreater(turn[1], .2)

    def test_keeper_returns(self):
        near, other_side, far = self.report["keeperReturns"]
        self.assertGreater(far["duration"], near["duration"])
        self.assertGreater(far["rise"], other_side["rise"])
        for case in self.report["keeperReturns"]:
            self.assertGreater(case["belowHead"], .30, case)
            self.assertAlmostEqual(case["rise"], 9.81 * case["duration"] ** 2 / 8, delta=.001)
            for key in ("receipt", "held", "seam", "seek"):
                self.assertLess(case[key], .1, case)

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

    def test_delivery_motion(self):
        motions = self.report["deliveryMotion"]
        self.assertEqual(len(motions), 16 if (ROOT / "webui/b3bowl.json").exists() else 8)
        for case in motions:
            self.assertEqual(case["moving"], 15, case)
            self.assertGreater(case["roll"], .5, case)
            self.assertLess(case["launch"], .15, case)
            self.assertLess(max(case["seek"], case["hand"]), .1, case)
            if case["pack"]:
                self.assertLessEqual(case["recoveryTilt"], .92 if case["spin"] else 1.14, case)
            else:
                self.assertLess(max(case["support"].values()), .5, case)
        for arm in [1, -1]:
            pace = {case["fast"]: case["approach"] for case in motions
                    if not case["pack"] and not case["spin"] and case["arm"] == arm}
            self.assertGreater(pace[True] - pace[False], .5, pace)

    def test_running_between_wickets(self):
        self.assertIn("fieldBrake", self.report["clips"])
        self.assertIn("batterStart", self.report["clips"])
        self.assertEqual(len(self.report["runners"]), 24)
        for case in self.report["runners"]:
            self.assertLess(case["seam"], .1, case)
            self.assertLess(case["rewind"], .1, case)
            self.assertLess(case["peak"], 18, case)
            self.assertGreaterEqual(case["minToe"], 0, case)
            self.assertLess(case["toe"], .025, case)
            if case["kind"] == "out":
                self.assertLess(case["margin"], -.05, case)
            else:
                self.assertGreater(case["margin"], .05, case)

    def test_running_partners(self):
        self.assertEqual(len(self.report["runningPairs"]), 10)
        for case in self.report["runningPairs"]:
            self.assertEqual(len(case["arrivals"]), 2 * case["count"], case)
            self.assertEqual(len(case["seams"]), 2 * (case["count"] - 1), case)
            for seam in case["seams"]:
                self.assertLess(seam, .1, case)
            for arrival in case["arrivals"]:
                self.assertGreaterEqual(arrival["toe"], 0, arrival)
                self.assertLess(arrival["toe"], .025, arrival)
                if arrival["out"]:
                    self.assertLess(arrival["margin"], -.05, arrival)
                else:
                    self.assertGreater(arrival["margin"], .05, arrival)

    def test_steady_running_support(self):
        cases = json.loads(subprocess.check_output(
            ["node", "scripts/audit_foot_plant.mjs"], cwd=ROOT, text=True, encoding="utf-8"))
        self.assertEqual(len(cases), 6)
        for case in cases:
            self.assertGreater(case["contacts"], 100, case)
            self.assertLess(case["median"], .035 if case["short"] else .06, case)
            self.assertLess(case["p95"], .20 if case["short"] else .30, case)
            self.assertLess(case["seek"], 1e-6, case)

    def test_braking_and_pivot_contacts(self):
        contacts = [contact for case in self.report["runningPairs"] for contact in case["contacts"]]
        self.assertEqual(len(contacts), 8)
        for contact in contacts:
            self.assertLess(contact["drift"], .5, contact)
            self.assertLess(contact["twist"], 1, contact)
            if contact["kind"] == "pivot":
                self.assertGreater(contact["turn"], 45, contact)
        self.assertLess(self.report["pursuit"]["brakeDriftCm"], .5)

    def test_keeper_shuffle_and_reach(self):
        self.assertEqual(len(self.report["keeperShuffle"]), 8)
        for case in self.report["keeperShuffle"]:
            self.assertLess(case["planted"], .5, case)
            self.assertGreater(case["lift"], .045, case)
            self.assertLess(case["peak"], 10, case)
            self.assertLess(case["gap"], 3, case)
            self.assertLess(case["seek"], .01, case)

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

    def test_fielding_possession(self):
        cases = self.report["receives"]
        self.assertEqual(len(cases), 24)
        for case in cases:
            self.assertLess(case["gap"], 1, case)
            self.assertLess(case["air"], 5, case)
            self.assertLess(case["step"], 6, case)
            self.assertGreaterEqual(case["minY"], 0.036, case)
            self.assertLess(case["peak"], 15, case)
            if case["kind"].startswith("dive"):
                self.assertLess(case["bootPeak"], 5, case)
            if case["kind"] == "diveStop":
                self.assertGreater(case["headAtTake"], .23, case)

    def test_boundary_slides(self):
        self.assertIn("fieldDivePush", self.report["clips"])
        self.assertIn("fieldSlide", self.report["clips"])
        cases = self.report["boundarySaves"]
        self.assertEqual(len(cases), 18)
        for case in cases:
            self.assertTrue(case["slide"], case)
            self.assertEqual(case["blocked"], [False] * 4, case)
            self.assertLess(max(case["pickup"], case["release"]), 1, case)
            self.assertGreater(case["travel"], 1, case)
            self.assertLess(case["reachHip"], .35, case)
            self.assertGreater(case["minAnkle"], .055, case)
            self.assertGreater(case["margin"], .24, case)
            self.assertLess(case["peak"], 20, case)
            self.assertLess(case["seek"], .1, case)

    def test_off_ball_reactions(self):
        read = self.report["fieldRead"]
        self.assertEqual(read["before"], 0, read)
        self.assertGreater(read["after"], .10, read)
        self.assertGreater(read["stagger"], .04, read)
        self.assertLess(read["reduced"], read["after"] * .5, read)
        self.assertLess(max(read["feet"], read["seek"]), .01, read)
        gesture = self.report["gestures"]
        self.assertGreater(gesture["lead"], gesture["reply"] + 10, gesture)
        self.assertGreater(min(gesture["free"], gesture["partnerFree"]), 10, gesture)
        self.assertGreater(gesture["boundary"], 10, gesture)
        self.assertLess(max(gesture["appealBoot"], gesture["grip"], gesture["chaser"], gesture["boundaryBoot"]), .01, gesture)
        self.assertLess(gesture["decisionSeam"], .08, gesture)
        salute, reduced, close, open_hands = self.report["responses"]
        self.assertGreater(salute["glove"], 15)
        self.assertLess(salute["grip"], .1)
        self.assertLess(reduced["glove"], .1)
        self.assertGreater(open_hands["clap"] - close["clap"], 15)
        self.assertLess(close["foot"], .1)

    def test_batting_pad_clearance(self):
        self.assertEqual(len(self.report["battingPads"]), 3)
        for case in self.report["battingPads"]:
            self.assertLess(case["before"], -.01, case)
            self.assertGreaterEqual(case["after"], .002, case)
            self.assertLessEqual(case["lift"], .10, case)
            self.assertLess(max(case["bootDrift"], case["reset"]), .001, case)

    def test_keeper_recovery(self):
        self.assertEqual(len(self.report["recoveries"]), 4)
        for case in self.report["recoveries"]:
            self.assertGreater(case["minHeight"], 0.05, case)
            self.assertLess(case["peakMps"], 6, case)
            self.assertLess(case["seekCm"], 0.01, case)

    def test_keeper_gloves(self):
        self.assertEqual(self.report["gloveMotion"]["moving"], 30)
        self.assertTrue(self.report["gloveMotion"]["rewind"])
        self.assertEqual(len(self.report["keeping"]), 10)
        for x, y, scale, gap, bail_gap, step, low in self.report["keeping"]:
            with self.subTest(x=x, y=y, scale=scale):
                self.assertLess(gap, 1)
                self.assertLess(bail_gap, 1)
                self.assertLess(step, 9)
                self.assertGreaterEqual(low, 0.036)

    def test_return_releases(self):
        self.assertEqual(len(self.report["returns"]), 6)
        for distance, delay, gap, peak, frame, height in self.report["returns"]:
            with self.subTest(distance=distance, delay=delay, frame=frame):
                self.assertLess(gap, 0.5)
                self.assertLess(peak, 20)
                if distance < 11:
                    self.assertLess(height, 1.0)
                else:
                    self.assertGreater(height, 1.2)

    def test_dive_to_throw(self):
        timings = self.report["diveTiming"]
        self.assertEqual(len(timings), 5)
        self.assertAlmostEqual(timings[4]["delay"] - timings[4]["rise"], .555, places=3)
        for case in timings:
            self.assertGreater(case["hips"], .78, case)
            self.assertGreater(case["delay"] - case["rise"], .37, case)
            self.assertLess(case["step"], 10, case)
            self.assertLess(case["releaseGap"], .5, case)
        self.assertGreater(timings[1]["rise"], timings[0]["rise"])
        self.assertGreater(timings[3]["delay"], timings[1]["delay"])

    def test_gear_clearance(self):
        self.assertEqual(len(self.report["clearance"]), 15)
        for case in self.report["clearance"]:
            self.assertGreaterEqual(case["clearance"], .002, case)
            if not case["dive"]:
                self.assertGreater(case["shin"], .15, case)
                self.assertGreater(case["thigh"], .14, case)


if __name__ == "__main__":
    unittest.main()
