"""Motion-capture moves for the 3D view's people -> webui/b3moves.json (from the CMU clips: scripts/fetch_mocap.py).

The people in the 3D view are moved through a few joints (webui/b3body.js: rig): the pelvis, a spine, the head,
hips, knees and ankles, shoulders, elbows and hands, and the skinned body follows them. So a clip is not copied
bone by bone onto the body: each frame becomes the pose those joints take, and the game's own IK puts the limbs
there (b3body.js: play), so a foot on the ground stays where it is and a hand can still be sent to the ball:
- the pelvis: where it is and how it is turned (in the CMU skeleton, as in ours, the hips' rest frame faces +z
  with the left side +x and y up, so its turn is the pelvis's);
- the spine (the chest's turn from the pelvis) and the head (from the chest);
- each foot: the ankle's place and the foot's turn; the knee's place, for the way it bends;
- each hand, in the chest's frame from its shoulder, as a share of the arm's length (our arms are not the
  actor's); the elbow's place in the same frame, for the way it bends.
The actor is scaled so that his legs are as long as the figure's (b3body.js: L.thigh + L.shin), and set on the
ground so that his lowest ankle in the clip stands where a standing figure's does. Each clip's frames are put in
its own frame: the pelvis at its first frame over the origin, facing +z (lying face down, the way his head
points). Resampled to 30 frames a second.

    python scripts/build_moves.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mocap import quat, read_bvh, world  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "mocap" / "cmu"
OUT = ROOT / "webui" / "b3moves.json"
FPS = 30
LEG, ARM, ANKLE, HIP_J = 0.87, 0.56, 0.07, 0.02          # b3body.js: L.thigh + L.shin, L.upper + L.fore, L.ankle, L.hipJ
SH = {"L": np.array([0.2, 0.48, 0.0]), "R": np.array([-0.2, 0.48, 0.0])}   # the shoulders on the spine (b3body.js)

# name -> (clip, first and last second, how the clip's heading is taken at its first frame: 'face' the way the
# pelvis faces, 'head' the way the spine points (lying down); where the ground is: 'last' under the ankles at the
# last frame (he ends standing), 'low' under the lower ankle most of the time (a run))
MOVES = {
    "getup": ("140_01", 1.9, 4.6, "head", "last"),        # face down after a dive, up on his feet
}
# a frame: pelvis 3 + 4, spine 4, head 4, then per side (L, R): ankle 3, foot 4, knee 3; then per side: hand 3,
# elbow 3 (both in the chest's frame)
LAYOUT = ["hip:3", "pq:4", "sq:4", "hq:4", "aL:3", "fL:4", "kL:3", "aR:3", "fR:4", "kR:3", "hL:3", "eL:3", "hR:3", "eR:3"]


def resample(x: np.ndarray, t_src: np.ndarray, t: np.ndarray) -> np.ndarray:
    return np.stack([np.interp(t, t_src, c) for c in x.reshape(len(x), -1).T], 1).reshape(len(t), *x.shape[1:])


def frames(clip_id: str, t0: float, t1: float, heading: str, floor: str) -> tuple[np.ndarray, dict]:
    clip = read_bvh(RAW / f"{clip_id}.bvh")
    P, R, _ = world(clip)
    ix = clip.index
    J = clip.joints
    s = LEG / (np.linalg.norm(J[ix("LeftLeg")].offset) + np.linalg.norm(J[ix("LeftFoot")].offset))
    k0, k1 = int(round(t0 * clip.fps)), int(round(t1 * clip.fps)) + 1
    P, R = P[k0:k1] * s, R[k0:k1]
    t_src = np.arange(len(P)) / clip.fps
    t = np.arange(0, t_src[-1] + 1e-9, 1 / FPS)
    # rotations are resampled as matrices and made orthonormal again (fine at 120 -> 30 frames a second)
    P, R = resample(P, t_src, t), resample(R, t_src, t)
    u, _, vt = np.linalg.svd(R)
    R = u @ vt

    def side(name: str, k: str) -> str:
        return ("Left" if k == "L" else "Right") + name

    arm = {k: s * sum(np.linalg.norm(J[ix(side(n, k))].offset) for n in ("ForeArm", "Hand")) + s * np.linalg.norm(
        J[ix(("LeftHandIndex1" if k == "L" else "RightHandIndex1"))].offset) for k in "LR"}
    pelvis_R = R[:, ix("Hips")]
    chest_R = R[:, ix("Spine1")]
    hipj = (P[:, ix("LeftUpLeg")] + P[:, ix("RightUpLeg")]) / 2
    pelvis = hipj + np.einsum("nij,j->ni", pelvis_R, [0, HIP_J, 0])
    ankles = np.minimum(P[:, ix("LeftFoot"), 1], P[:, ix("RightFoot"), 1])
    ground = (ankles[-1] if floor == "last" else np.percentile(ankles, 10)) - ANKLE
    # the clip's own frame: the pelvis at the first frame over the origin, heading +z
    ax = pelvis_R[0][:, 2] if heading == "face" else pelvis_R[0][:, 1]
    yaw = np.arctan2(ax[0], ax[2])
    c, sn = np.cos(-yaw), np.sin(-yaw)
    Y = np.array([[c, 0, sn], [0, 1, 0], [-sn, 0, c]])            # turns the heading to +z
    o = np.array([pelvis[0, 0], ground, pelvis[0, 2]])
    place = lambda p: (p - o) @ Y.T
    turn = lambda m: Y @ m
    out = {"hip": place(pelvis), "pq": quat(turn(pelvis_R)),
           "sq": quat(np.swapaxes(pelvis_R, 1, 2) @ chest_R),
           "hq": quat(np.swapaxes(chest_R, 1, 2) @ R[:, ix("Head")])}
    for k in "LR":
        out["a" + k] = place(P[:, ix(side("Foot", k))])
        # the actor's foot at rest points its toes a little down; ours is flat at rest, so the foot's turn is
        # taken from the flat foot that points where his does
        d0 = J[ix(side("ToeBase", k))].offset / np.linalg.norm(J[ix(side("ToeBase", k))].offset)
        ax0 = np.cross([0, 0, 1], d0)
        ang = np.arccos(np.clip(d0[2], -1, 1))
        ax0 = ax0 / np.linalg.norm(ax0)
        K = np.array([[0, -ax0[2], ax0[1]], [ax0[2], 0, -ax0[0]], [-ax0[1], ax0[0], 0]])
        Q0 = np.eye(3) + np.sin(ang) * K + (1 - np.cos(ang)) * K @ K   # flat forward -> his toes' way
        out["f" + k] = quat(turn(R[:, ix(side("Foot", k))] @ Q0))
        out["k" + k] = place(P[:, ix(side("Leg", k))])
        sh = P[:, ix(side("Arm", k))]
        to_chest = lambda p: np.einsum("nji,nj->ni", chest_R, p - sh)   # chest frame, from the shoulder
        hand = P[:, ix(("LeftHandIndex1" if k == "L" else "RightHandIndex1"))]
        out["h" + k] = SH[k] + to_chest(hand) / arm[k] * ARM
        out["e" + k] = SH[k] + to_chest(P[:, ix(side("ForeArm", k))]) / arm[k] * ARM
    F = np.concatenate([out[f.split(":")[0]] for f in LAYOUT], axis=1)
    return F, {"src": clip_id, "scale": round(float(s), 4), "from": t0, "to": t1}


def main() -> None:
    moves = {}
    for name, (cid, t0, t1, heading, floor) in MOVES.items():
        F, meta = frames(cid, t0, t1, heading, floor)
        moves[name] = {**meta, "n": len(F), "f": [round(float(x), 3) for x in F.reshape(-1)]}
        print(f"{name}: {cid} {t0}-{t1} s, {len(F)} frames")
    doc = {"note": "made by scripts/build_moves.py from CMU motion capture (mocap.cs.cmu.edu); see the README's Credits",
           "fps": FPS, "layout": LAYOUT, "moves": moves}
    OUT.write_text(json.dumps(doc, separators=(",", ":")))
    print(f"{OUT} {OUT.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
