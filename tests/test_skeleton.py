"""Tests for the standard skeleton (engine/skeleton.py) against the body file, and the bowling actions' moments.

    python tests/test_skeleton.py      (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import ast
import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from engine import skeleton as S  # noqa: E402

# build_moves.py's LAYOUT, read from its source: importing the script needs numpy (for the motion capture), which
# the app and CI do not install, and the constant itself is plain Python
_SRC = (ROOT / "scripts" / "build_moves.py").read_text(encoding="utf-8")
LAYOUT = next(ast.literal_eval(n.value) for n in ast.parse(_SRC).body
              if isinstance(n, ast.Assign) and any(getattr(t, "id", None) == "LAYOUT" for t in n.targets))

MODEL = ROOT / "webui" / "b3model.bin"
BOWL = ROOT / "webui" / "b3bowl.json"                 # only where the bowling pack has been added (README)


def test_matches_the_body_file():
    b = MODEL.read_bytes()
    n = struct.unpack("<I", b[4:8])[0]
    bones = json.loads(b[8:8 + n])["bones"]
    names = [x["name"] for x in bones]
    got = {x["name"]: names[x["parent"]] if x["parent"] >= 0 else None for x in bones}
    assert got == S.BONES                             # every bone, each under the same parent


def test_other_rigs_named_once_each():
    assert set(S.OTHER_NAMES) == set(S.BONES) - {"Root"}
    for i in (0, 1):
        names = [v[i] for v in S.OTHER_NAMES.values()]
        assert len(set(names)) == len(names)
    # Unity's Humanoid avatar needs these fifteen; each is here
    need = {"Hips", "Spine", "Head", "LeftUpperLeg", "LeftLowerLeg", "LeftFoot", "RightUpperLeg", "RightLowerLeg",
            "RightFoot", "LeftUpperArm", "LeftLowerArm", "LeftHand", "RightUpperArm", "RightLowerArm", "RightHand"}
    assert need <= {v[0] for v in S.OTHER_NAMES.values()}
    assert S.OTHER_NAMES["pinky_02_l"] == ("LeftLittleIntermediate", "LeftHandPinky2")


def test_chains_run_down_the_skeleton():
    seen = []
    for chain in S.CHAINS.values():
        for a, b in zip(chain, chain[1:]):
            assert S.BONES[b] == a                    # each bone the child of the one before
        seen += chain
    assert len(seen) == len(set(seen))                # no bone in two chains
    assert set(seen) == set(S.BONES) - {"pelvis"}     # Unreal's retarget root is the pelvis, outside every chain


def test_clip_fields_are_the_layout():
    assert [f.split(":")[0] for f in LAYOUT] == list(S.CLIP_FIELDS)
    assert all(b in S.BONES for b, _ in S.CLIP_FIELDS.values())
    json.dumps(S.describe())


def test_bowling_moments_in_order():
    if not BOWL.exists():
        print("no webui/b3bowl.json: the bowling actions' moments were not checked")
        return
    doc = json.loads(BOWL.read_text())
    for name, m in doc["moves"].items():
        ev = m["ev"]
        assert set(ev) <= set(S.EVENTS)
        assert ev["rel"] == m["rel"]
        assert 0 < ev["bfc"] < ev["ffc"] <= ev["rel"] < (m["n"] - 1) / m["fps"], name
        # the delivery stride: back foot to front foot 0.1-0.4 s; the front foot down at most 0.3 s before the release
        assert 0.1 <= ev["ffc"] - ev["bfc"] <= 0.4 and ev["rel"] - ev["ffc"] <= 0.3, (name, ev)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok  {name}")
