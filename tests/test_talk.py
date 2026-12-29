"""The commentary of the 3D view (webui/b3talk.js, webui/talk, scripts/build_commentary.py): what is said over whole matches
(tests/talk.js), the lines themselves, the recorded clips if there are any, and the cutting of a reading into its lines."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "tests"), str(ROOT / "scripts")]
TALK = ROOT / "webui" / "talk"
LINES = json.loads((TALK / "lines.json").read_text(encoding="utf-8"))


class Talk(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_whole_matches(self):
        from test_show import match
        games = [match("t20", s) for s in range(8)] + [match("odi", s) for s in range(2)] + [match("test", 1)]
        done = subprocess.run(["node", "tests/talk.js"], cwd=ROOT, input=json.dumps(games), text=True, encoding="utf-8",
                              capture_output=True, timeout=100)
        self.assertEqual(done.returncode, 0, done.stderr[-3000:])
        print(done.stdout.strip())

    def test_lines(self):
        texts = [t for k in LINES.values() for t in k["lines"]]
        self.assertEqual(len(texts), len(set(texts)))
        for k, v in LINES.items():
            self.assertIn(v["mood"], ("calm", "lively", "big", "expert"), k)
            for t in v["lines"]:
                self.assertRegex(t, r"^[A-Z][A-Za-z ,.'!?-]*[.!?]$")       # words a voice can read: no figures, no signs
                self.assertLess(len(t), 75, t)                            # a ball leaves about four seconds
        # every kind the chooser can ask for is written, and every kind written can be asked for
        code = (ROOT / "webui" / "b3talk.js").read_text(encoding="utf-8")
        asked = set(re.findall(r"'((?:run|start|new|after|near|hat|on|free|chase|over|ball|go|st|dot|edge|air|four|six|out|x|mark|stand|win)\.[a-z]+)'", code))
        self.assertEqual(asked - set(LINES), set())
        for k in LINES:
            self.assertIn(f"'{k}'", code)

    def test_clips(self):
        c = json.loads((TALK / "clips.json").read_text(encoding="utf-8"))
        texts = {t for k in LINES.values() for t in k["lines"]}
        blob = (TALK / "clips.bin").read_bytes() if c["clips"] else b""
        for t, (at, n, secs, *_) in c["clips"].items():
            self.assertIn(t, texts)
            self.assertLessEqual(at + n, len(blob))
            self.assertEqual(blob[at:at + 4], b"OggS", t)                  # the start of an Ogg file
            self.assertTrue(0.2 < secs < 9, t)

    def test_lots(self):
        try:
            import build_commentary as B
        except ImportError:
            self.skipTest("numpy and soundfile are only on the computer that makes the clips")
        lots = B.batches(LINES)
        self.assertEqual(sorted(t for b in lots for t in b["texts"]), sorted(t for k in LINES.values() for t in k["lines"]))
        kind = {t: k for k, v in LINES.items() for t in v["lines"]}
        for b in lots:
            self.assertLessEqual(len(b["texts"]), B.BATCH)
            self.assertEqual({LINES[kind[t]]["mood"] for t in b["texts"]}, {b["mood"]})
        six = next(b for b in lots if "Six!" in b["texts"])
        self.assertTrue(all(kind[t].startswith(("six", "four")) for t in six["texts"]))      # one feeling in a reading

    def test_cutting(self):
        try:
            import numpy as np
            import build_commentary as B
        except ImportError:
            self.skipTest("numpy and soundfile are only on the computer that makes the clips")
        sr, r = 24000, np.random.default_rng(3)
        texts = ["Six!", "That has gone a long, long way!", "In the air!", "He's gone! That is a huge wicket!"]

        def said(t):                                                      # noise with the gaps between words that speech has
            return np.concatenate([np.concatenate([0.2 * r.standard_normal(int(sr * 0.06 * len(w))), np.zeros(int(sr * 0.05))]) for w in t.split()])

        def reading(ts, gap=0.9):
            parts = [np.zeros(sr // 3)]
            for t in ts:
                parts += [said(t), 0.0005 * r.standard_normal(int(sr * (gap + 0.2 * r.random())))]
            return np.concatenate(parts)

        clips = B.cut(reading(texts), sr, 4)
        self.assertEqual(len(clips), 4)
        self.assertTrue(B.fits(clips, sr, texts))
        self.assertLess(len(clips[0]), len(clips[1]) / 2)
        self.assertIsNone(B.cut(reading(texts[:3]), sr, 4))               # a line left out
        self.assertIsNone(B.cut(reading(texts), sr, 3))                   # one too many
        self.assertIsNone(B.cut(np.zeros(sr), sr, 2))
        self.assertFalse(B.fits([clips[1], clips[0]], sr, texts[:2]))      # the wrong way round
        if not shutil.which("ffmpeg"):
            return
        with tempfile.TemporaryDirectory() as d:
            import soundfile as sf
            B.RAW, voices = Path(d), {m: "Test" for m in B.STYLE}
            two = {"six": {"mood": "big", "lines": texts[:2]}, "four.big": {"mood": "big", "lines": texts[2:]}}
            sf.write(B.path_of(B.batches(two)[0], "Test"), reading(texts), sr)
            self.assertEqual(B.pack(two, voices, Path(d)), 4)
            c = json.loads((Path(d) / "clips.json").read_text(encoding="utf-8"))["clips"]
            blob = (Path(d) / "clips.bin").read_bytes()
            self.assertEqual(sum(n for _, n, *_ in c.values()), len(blob))
            self.assertTrue(all(blob[at:at + 4] == b"OggS" for at, *_ in c.values()))


if __name__ == "__main__":
    unittest.main()
