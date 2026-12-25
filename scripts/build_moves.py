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

The bowling actions come from a Unity Asset Store pack ("Cricket Bowling Animations": eight actions, pace, medium
and spin, both arms), which has to be added with the owner's own Unity account and copied into
data/raw/mocap/unity_bowling/ (see the README). The Asset Store's licence lets a game ship them but not a public
source repository, so they are written to their own file, webui/b3bowl.json, which git ignores; without the pack
it is not made and the game bowls with its coded action. Its FBX is turned into BVH files by Blender
(scripts/fbx_to_bvh.py), in Blender's axes (z up, facing -y): they are turned into ours here. Each action is kept
at 60 frames a second (the arm is over in a tenth of a second) from a little before the run-up the game shows to
the end of the follow-through, with the moment of release: the arm passing 10 degrees past straight up with the
front foot down (the fast bowler's arm also goes over in his bound, feet off the ground). The pack is keyframed,
not captured, and its quicker run-ups slide the feet along the ground (2 m/s and more): each foot is held where it
comes down for as long as it is down (lock), and the legs' IK reaches for it.

Each bowling action is tagged with its moments (`ev`, seconds from its first frame; engine/skeleton.py: EVENTS):
back-foot contact, front-foot contact and the release, so another front end can line its own clip up with the
game, and a check can see the delivery stride is in the right order. A foot lands when its ankle comes within
`DOWN` of its lowest in the clip; the front foot's is the last landing before the release, the back foot's the
last before that.

    python scripts/build_moves.py [--raw DIR]     # DIR: another checkout's data/raw/mocap (its cmu/, unity_bowling/)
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
BOWL_RAW = ROOT / "data" / "raw" / "mocap" / "unity_bowling" / "bvh"
BOWL_OUT = ROOT / "webui" / "b3bowl.json"
if "--raw" in sys.argv:                                   # the downloads kept in another checkout (a git worktree)
    _raw = Path(sys.argv[sys.argv.index("--raw") + 1])
    RAW, BOWL_RAW = _raw / "cmu", _raw / "unity_bowling" / "bvh"
DOWN = 0.025                                              # m above its lowest an ankle counts as down (as lock's `up`)
BLENDER = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]])     # Blender's axes (z up, facing -y) to ours (y up, facing +z)
FPS = 30
LEG, ARM, ANKLE, HIP_J = 0.87, 0.56, 0.07, 0.02          # b3body.js: L.thigh + L.shin, L.upper + L.fore, L.ankle, L.hipJ
SH = {"L": np.array([0.2, 0.48, 0.0]), "R": np.array([-0.2, 0.48, 0.0])}   # the shoulders on the spine (b3body.js)

# name -> (clip, first and last second, how the clip's heading is taken at its first frame: 'face' the way the
# pelvis faces, 'head' the way the spine points (lying down); where the ground is: 'last' under the ankles at the
# last frame (he ends standing), 'low' under the lower ankle most of the time (a run))
MOVES = {
    "roar": ("79_69", 0.9, 4.7, "face", "low"),           # the arms thrown up and shaken
    "batSalute": ("141_16", 0, 0.37, "face", "low"),        # lift through the first peak of the wave
    "gloveA": ("20_12", 0.4, 1.23, "face", "low"),
    "gloveB": ("21_12", 0.4, 1.23, "face", "low"),          # same recording clock as A (touch at 0.83 s)
    "appealReach": ("19_10", 11.67, 12.9, "face", "low"),  # emphatic upward gesture
    "boundaryReact": ("19_10", 3.93, 5.13, "face", "low"), # reaches out, spreads arms, drops them
    "edgeAppeal": ("18_10", 11.43, 12.53, "face", "low"),   # arms forward, palms towards the other performer
    "ballSalute": ("20_11", 0.40, 1.20, "face", "low"),     # lift, before the follow-through across his body
    "applause": ("80_43", 6.33, 7.60, "face", "low"),
    "getup": ("140_01", 1.9, 4.6, "head", "last"),        # face down after a dive, up on his feet
    # Trim the standing lead-in and the walk after stopping. The runtime
    # subtracts the horizontal root so the game's intercept remains authoritative.
    "fieldApproach": ("09_01", 0, 1.16, "face", "low"),
    # Receive the pass before the actor changes to a throwing grip.
    "fieldReceive": ("33_01", 3.2, 4.0, "face", "low"),
    # Align the arm velocity at release with +z. Exclude the pitcher's
    # stationary windup and leg lift, retaining the plant and follow-through.
    "fieldLong": ("124_01", 98/30, 133/30, "throw", "low"),
    "fieldThrow": ("111_33", 187/30, 218/30, "throw", "low"),
    "fieldToss": ("124_12", 24/30, 56/30, "throw", "low"),
    "fieldStart": ("127_04", 2.3, 3.4, "face", "low"),
    "fieldRun": ("127_07", 0, 1.16, "face", "low"),
    "fieldBrake": ("127_19", 0.4, 1.6, "face", "low"),  # batter braking into the crease
    "fieldDivePush": ("127_23", 0.22, 0.52, "face", "low"),  # drive off the turf, before the roll
    "fieldSlide": ("128_09", 0.43, 0.83, "face", "low"),  # lower-body descent, before the roll
    "fieldStop": ("127_05", 0.4, 1.5, "face", "low"),
    "batterStart": ("143_03", 1.0, 1.95, "face", "low"),
}
# a frame: pelvis 3 + 4, spine 4, head 4, then per side (L, R): ankle 3, foot 4, knee 3; then per side: hand 3,
# elbow 3 (both in the chest's frame)
# the bowling actions: name -> (the pack's clip, seconds kept before the release, mirrored). The game's run-up shows
# the last 1.5 s (pace) or 1.05 s (spin) before the release. The pack's left-arm medium-pacer's arm never goes over
# the top (it rises in front and comes down again), so the right-arm one is mirrored for it
BOWL = {
    "bowl_R_fast": ("RightArmFastBowler", 2.0, False),
    "bowl_R_medium": ("RightArmMediumFastBowler", 2.0, False),
    "bowl_R_off": ("RightArmOffSpinner", 1.5, False),
    "bowl_R_leg": ("RightArmLegSpinner", 1.5, False),
    "bowl_L_fast": ("LeftArmFastBowler", 2.0, False),
    "bowl_L_medium": ("RightArmMediumFastBowler", 2.0, True),
    "bowl_L_orthodox": ("LeftArmOrthodox", 1.5, False),
    "bowl_L_wrist": ("LeftArmWristSpinner", 1.5, False),
}
# walks that go round and round (webui/b3scene.js): name -> (clip, first second, one cycle's length)
LOOPS = {"sadWalk": ("91_14", 112/30, 44/30), "walk": ("142_08", 113/30, 33/30)}
LAYOUT = ["hip:3", "pq:4", "sq:4", "hq:4", "aL:3", "fL:4", "kL:3", "aR:3", "fR:4", "kR:3", "hL:3", "eL:3", "hR:3", "eR:3"]


def resample(x: np.ndarray, t_src: np.ndarray, t: np.ndarray) -> np.ndarray:
    return np.stack([np.interp(t, t_src, c) for c in x.reshape(len(x), -1).T], 1).reshape(len(t), *x.shape[1:])


def lock(a: np.ndarray, fps: float, up: float = 0.025, ease: float = 0.05) -> np.ndarray:
    """an ankle's path (n, 3) with the foot held still while it is down (within `up` m of its lowest): each time
    it is down it stays where it came down, eased in and out over `ease` s so that it does not jump"""
    a = a.copy()
    down = a[:, 1] < a[:, 1].min() + up
    k, m, n = 0, max(1, int(round(ease * fps))), len(a)
    while k < n:
        if not down[k]:
            k += 1
            continue
        e = k
        while e < n and down[e]:
            e += 1
        at = a[k, [0, 2]].copy()                           # where it came down
        for i in range(max(0, k - m), min(n, e + m)):
            w = 1.0 if k <= i < e else (1 - (k - i) / (m + 1) if i < k else 1 - (i - e + 1) / (m + 1))
            a[i, [0, 2]] += w * (at - a[i, [0, 2]])
        k = e
    return a


def frames(clip_id: str, t0: float, t1: float, heading: str, floor: str, path: Path | None = None,
           axes: np.ndarray | None = None, chest: str = "Spine1", fps: float = FPS, hold: bool = False) -> tuple[np.ndarray, dict]:
    clip = read_bvh(path or RAW / f"{clip_id}.bvh")
    P, R, _ = world(clip)
    C = np.eye(3) if axes is None else axes
    P, R = P @ C.T, C @ R @ C.T
    ix = clip.index
    J = clip.joints
    s = LEG / (np.linalg.norm(J[ix("LeftLeg")].offset) + np.linalg.norm(J[ix("LeftFoot")].offset))
    k0, k1 = int(round(t0 * clip.fps)), min(len(P), int(round(t1 * clip.fps)) + 1)
    P, R = P[k0:k1] * s, R[k0:k1]
    t_src = np.arange(len(P)) / clip.fps
    t = np.arange(0, t_src[-1] + 1e-9, 1 / fps)
    # rotations are resampled as matrices and made orthonormal again (fine at 120 -> 30 frames a second)
    P, R = resample(P, t_src, t), resample(R, t_src, t)
    u, _, vt = np.linalg.svd(R)
    R = u @ vt

    def side(name: str, k: str) -> str:
        return ("Left" if k == "L" else "Right") + name

    arm = {k: s * sum(np.linalg.norm(J[ix(side(n, k))].offset) for n in ("ForeArm", "Hand")) + s * np.linalg.norm(
        J[ix(("LeftHandIndex1" if k == "L" else "RightHandIndex1"))].offset) for k in "LR"}
    pelvis_R = R[:, ix("Hips")]
    chest_R = R[:, ix(chest)]
    hipj = (P[:, ix("LeftUpLeg")] + P[:, ix("RightUpLeg")]) / 2
    pelvis = hipj + np.einsum("nij,j->ni", pelvis_R, [0, HIP_J, 0])
    ankles = np.minimum(P[:, ix("LeftFoot"), 1], P[:, ix("RightFoot"), 1])
    ground = (ankles[-1] if floor == "last" else np.percentile(ankles, 10)) - ANKLE
    # the clip's own frame: the pelvis at the first frame over the origin, heading +z
    ax = pelvis_R[0][:, 2] if heading == "face" else pelvis_R[0][:, 1]
    yaw = 0.0 if heading == "keep" else np.arctan2(ax[0], ax[2])
    if heading == "throw":
        frame = {"124_01": 110, "111_33": 201, "124_12": 39}[clip_id]
        release = frame - round(t0 * fps)
        hand = P[:, ix("RightHandIndex1")]
        dx, _, dz = hand[release + 1] - hand[release - 1]
        yaw = np.arctan2(dx, dz)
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
        if hold:
            out["a" + k] = lock(out["a" + k], fps)
        # the actor's foot at rest points its toes a little down; ours is flat at rest, so the foot's turn is
        # taken from the flat foot that points where his does
        d0 = C @ J[ix(side("ToeBase", k))].offset
        d0 = d0 / np.linalg.norm(d0)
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
    return F, {**({"rel": release / fps} if heading == "throw" else {}), "src": clip_id, "scale": round(float(s), 4), "from": t0, "to": t1}


def release(clip_id: str) -> float:
    """the moment the ball is let go (s into the clip): the bowling arm passing 10 degrees past straight up, the
    front foot on the ground"""
    clip = read_bvh(BOWL_RAW / f"{clip_id}.bvh")
    P, _, _ = world(clip)
    P = P @ BLENDER.T
    b, fr = ("Right", "Left") if clip_id.startswith("Right") else ("Left", "Right")
    up = P[:, clip.index(b + "Hand")] - P[:, clip.index(b + "Arm")]
    ang = np.degrees(np.arctan2(up[:, 2], up[:, 1]))          # 0 straight up, + forward of it
    foot = P[:, clip.index(fr + "Foot"), 1]
    for k in range(len(ang) - 1):
        if ang[k] < 10 <= ang[k + 1] and abs(ang[k]) < 90 and foot[k] < foot.min() + 0.05:
            return (k + (10 - ang[k]) / (ang[k + 1] - ang[k])) / clip.fps
    raise SystemExit(f"{clip_id}: no release found")


def field(name: str) -> int:
    """where a frame's field starts (LAYOUT)"""
    k = 0
    for f in LAYOUT:
        n, w = f.split(":")
        if n == name:
            return k
        k += int(w)
    raise KeyError(name)


def events(F: np.ndarray, arm: str, rel: float, fps: float) -> dict:
    """the delivery stride's moments (s from the first frame): back-foot contact (the bowling arm's side), front-foot
    contact, the release"""
    def landings(k: str) -> np.ndarray:
        y = F[:, field("a" + k) + 1]
        down = y < y.min() + DOWN
        return np.flatnonzero(down[1:] & ~down[:-1]) + 1
    front = "L" if arm == "R" else "R"
    r = int(np.floor(rel * fps + 1e-6))
    ff = [k for k in landings(front) if k <= r]
    if not ff:
        raise SystemExit(f"no front-foot landing before the release ({arm} arm)")
    bf = [k for k in landings(arm) if k < ff[-1]]
    if not bf:
        raise SystemExit(f"no back-foot landing before the front foot's ({arm} arm)")
    return {"bfc": round(bf[-1] / fps, 4), "ffc": round(ff[-1] / fps, 4), "rel": round(rel, 4)}


def mirror(F: np.ndarray) -> np.ndarray:
    """the frames of the same move, left for right: across the figure's x = 0 (a turn's quaternion (x, y, z, w)
    becomes (x, -y, -z, w)), each side's joints swapped"""
    off, k = {}, 0
    for f in LAYOUT:
        name, n = f.split(":")
        off[name] = (k, int(n))
        k += int(n)
    G = F.copy()
    for name, (o, n) in off.items():
        other = name[:-1] + {"L": "R", "R": "L"}[name[-1]] if name[-1] in "LR" else name
        src = F[:, off[other][0]:off[other][0] + n]
        G[:, o:o + n] = src * ([1, -1, -1, 1] if n == 4 else [-1, 1, 1])
    return G


def loop(F: np.ndarray, fps: float) -> tuple[np.ndarray, float]:
    """one cycle of a walk (its last frame the first again, further on) made to close: turned so that it goes along
    +z, and what is left between the last frame and the first shared out over the cycle. Returns it and its speed."""
    F = F.copy()
    n = len(F) - 1
    dx, dz = F[n, 0] - F[0, 0], F[n, 2] - F[0, 2]
    a, far = -np.arctan2(dx, dz), float(np.hypot(dx, dz))
    c, s = np.cos(a), np.sin(a)
    Y = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
    q = np.array([0, np.sin(a / 2), 0, np.cos(a / 2)])

    def turned(b: np.ndarray) -> np.ndarray:              # q * b (x, y, z, w)
        x, y, z, w = b.T
        return np.stack([q[3] * x + q[1] * z, q[3] * y + q[1] * w, q[3] * z - q[1] * x, q[3] * w - q[1] * y], 1)

    for f in LAYOUT:
        name, m = f.split(":")
        o, m = field(name), int(m)
        ground = name in ("hip", "aL", "aR", "kL", "kR")
        if ground:
            F[:, o:o + 3] = F[:, o:o + 3] @ Y.T
        elif name in ("pq", "fL", "fR"):
            F[:, o:o + 4] = turned(F[:, o:o + 4])
        if m == 4:                                        # neighbours on the same side of the sphere, so they mix
            for k in range(1, len(F)):
                if F[k, o:o + 4] @ F[k - 1, o:o + 4] < 0:
                    F[k, o:o + 4] *= -1
        gap = F[0, o:o + m] - F[n, o:o + m]
        if ground:
            gap = gap + [0, 0, far]
        F[:, o:o + m] += np.linspace(0, 1, n + 1)[:, None] * gap
        if m == 4:
            F[:, o:o + 4] /= np.linalg.norm(F[:, o:o + 4], axis=1)[:, None]
    F[:, [field(k) for k in ("hip", "aL", "aR", "kL", "kR")]] -= F[:n, 0].mean()      # his line under him
    return F, far * fps / n


def write(path: Path, moves: dict, note: str, fps: int) -> None:
    doc = {"note": note, "fps": fps, "layout": LAYOUT, "moves": moves}
    path.write_text(json.dumps(doc, separators=(",", ":")))
    print(f"{path} {path.stat().st_size // 1024} KB")


def main() -> None:
    moves = {}
    for name, (cid, t0, t1, heading, floor) in MOVES.items():
        F, meta = frames(cid, t0, t1, heading, floor, hold=name.startswith(("field", "batter")))
        moves[name] = {**meta, "n": len(F), "f": [round(float(x), 3) for x in F.reshape(-1)]}
        print(f"{name}: {cid} {t0}-{t1} s, {len(F)} frames")
    for name, (cid, t0, cycle) in LOOPS.items():
        F, meta = frames(cid, t0, t0 + cycle, "face", "low")
        F, v = loop(F, FPS)
        moves[name] = {**meta, "v": round(v, 4), "n": len(F), "f": [round(float(x), 3) for x in F.reshape(-1)]}
        print(f"{name}: {cid} from {t0:.2f} s, a cycle of {cycle:.2f} s at {v:.2f} m/s")
    write(OUT, moves, "made by scripts/build_moves.py from CMU motion capture (mocap.cs.cmu.edu); see the README's Credits", FPS)
    if not BOWL_RAW.is_dir():
        print(f"no bowling actions: {BOWL_RAW} is missing (see the README); the game uses its coded bowler")
        return
    bowl = {}
    for name, (cid, before, flip) in BOWL.items():
        rel = release(cid)
        t0 = round(max(0.0, rel - before) * 60) / 60          # on a frame of the clip
        F, meta = frames(cid, t0, 1e3, "keep", "low", path=BOWL_RAW / f"{cid}.bvh", axes=BLENDER, chest="Spine2", fps=60, hold=True)
        if flip:
            F, meta["mirrored"] = mirror(F), True
        ev = events(F, name.split("_")[1], rel - t0, 60)
        bowl[name] = {**meta, "rel": round(rel - t0, 4), "ev": ev, "fps": 60, "n": len(F),
                      "f": [round(float(x), 3) for x in F.reshape(-1)]}
        print(f"{name}: {cid}{' mirrored' if flip else ''} from {t0:.2f} s, release {rel:.3f} s, {len(F)} frames; "
              f"back foot {ev['bfc'] - ev['rel']:+.3f} s, front foot {ev['ffc'] - ev['rel']:+.3f} s from the release")
    write(BOWL_OUT, bowl, "made by scripts/build_moves.py from the Unity Asset Store pack 'Cricket Bowling Animations'; "
          "not for redistribution outside the game (see the README)", 60)


if __name__ == "__main__":
    main()
