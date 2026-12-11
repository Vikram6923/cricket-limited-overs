"""Tests for the gear modelled in Blender (webui/b3gear.bin, written by scripts/build_gear.py): the file reads as the
3D view reads it (bat3d.js: gearParts), every part is there, and each is the right size and in the right place.

    python tests/test_gear.py          (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import json
import math
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GEAR = ROOT / "webui" / "b3gear.bin"
PARTS = {"helmet", "helmet_pad", "helmet_grille", "cap", "cap_in", "hat", "hat_band", "bat_blade", "bat_blade_low", "bat_blade_high", "bat_blade_classic", "bat_cane", "bat_grip",
         "pad", "pad_in", "pad_straps", "kpad", "kpad_in", "stump", "stump_top", "bail",
         "glove", "glove_palm", "glove_cuff", "glove_band", "glove_lining",
         "kglove", "kglove_palm", "kglove_cuff", "kglove_band", "kglove_lining",
         "arm_guard_l", "arm_guard_l_strap", "arm_guard_r", "arm_guard_r_strap"}
SKINNED = {k for k in PARTS if "glove" in k or "arm_guard" in k}   # on the body's bones (b3model.bin), with weights
UV = {"bat_blade", "bat_blade_low", "bat_blade_high", "bat_blade_classic", "pad", "kpad"}             # the parts with a picture or relief on them


def parts():
    buf = GEAR.read_bytes()
    assert buf[:4] == b"B3G1"
    n = struct.unpack_from("<I", buf, 4)[0]
    assert n % 4 == 0
    head = json.loads(buf[8:8 + n])               # the padding is spaces, so JSON.parse reads it whole
    at, out = 8 + n, {}
    for k, p in head["parts"].items():
        for o in ("pos", "nrm", "idx"):
            assert (at + p[o]) % 4 == 0, (k, o)  # typed arrays over the buffer need aligned starts
        q = struct.unpack_from(f"<{3 * p['n']}h", buf, at + p["pos"])
        s = p["s"] / 32767
        pos = [(q[i] * s + p["o"][0], q[i + 1] * s + p["o"][1], q[i + 2] * s + p["o"][2]) for i in range(0, len(q), 3)]
        nq = struct.unpack_from(f"<{3 * p['n']}b", buf, at + p["nrm"])
        idx = struct.unpack_from(f"<{p['i']}H", buf, at + p["idx"])
        uv = struct.unpack_from(f"<{2 * p['n']}f", buf, at + p["tex"]) if p["uv"] else None
        jw = None
        if p.get("jw") is not None:
            b = buf[at + p["jw"]:at + p["jw"] + 8 * p["n"]]
            jw = [(tuple(b[8 * i:8 * i + 4]), tuple(b[8 * i + 4:8 * i + 8])) for i in range(p["n"])]
        nb = None
        if p.get("nb") is not None:
            assert (at + p["nb"]) % 4 == 0, (k, "nb")
            nb = struct.unpack_from(f"<{p['n']}H", buf, at + p["nb"])
        out[k] = {"pos": pos, "nrm": nq, "idx": idx, "uv": uv, "o": p["o"], "jw": jw, "nb": nb}
    return out


def box(pos):
    return [min(v[i] for v in pos) for i in range(3)], [max(v[i] for v in pos) for i in range(3)]


def test_every_part_reads():
    P = parts()
    assert set(P) == PARTS
    for k, p in P.items():
        assert p["idx"] and len(p["idx"]) % 3 == 0 and max(p["idx"]) < len(p["pos"]), k
        for i in range(0, len(p["nrm"]), 3):        # unit normals, to int8's step
            assert abs(math.sqrt(sum(c * c for c in p["nrm"][i:i + 3])) / 127 - 1) < 0.03, k
    assert all(P[k]["uv"] for k in UV) and all(P[k]["uv"] is None for k in PARTS - UV)
    assert all(P[k]["jw"] for k in SKINNED) and all(P[k]["jw"] is None for k in PARTS - SKINNED)
    assert all(P[k]["nb"] for k in SKINNED) and all(P[k]["nb"] is None for k in PARTS - SKINNED)


def test_skinned_parts_know_their_nearest_body_vertex():
    """B3BODY.fitGear moves each skinned vertex with its nearest body vertex: that vertex is in the file, near it
    (within 3 cm: gear sits on the skin) and on its own side"""
    P = parts()
    names, pos, hand = body()
    for k in SKINNED:
        for v, i in zip(P[k]["pos"], P[k]["nb"]):
            assert i < len(pos) and math.dist(v, pos[i]) < 0.03 and (v[0] > 0) == (pos[i][0] > 0), (k, v, i)


def test_arm_guards_on_the_forearms():
    """each guard on its own forearm (skinned to that side's forearm and hand only, weights making 255), from the
    glove's cuff towards the elbow; its plate at least 1.5 mm clear of the forearm's skin, a strap 1 mm"""
    P = parts()
    names, pos, hand = body()
    for side, sx in (("l", 1), ("r", -1)):
        for k in ("arm_guard_" + side, f"arm_guard_{side}_strap"):
            for (x, y, z), (j, w) in zip(P[k]["pos"], P[k]["jw"]):
                assert sum(w) == 255 and x * sx > 0, k
                for b, wt in zip(j, w):
                    assert not wt or names[b].endswith("_" + side) and names[b].split("_")[0] in ("lowerarm", "hand", "upperarm"), (k, names[b])
        skin = [v for i, v in enumerate(pos) if v[0] * sx > 0.3 and 0.9 < v[1] < 1.3 and i not in hand]
        for k, least in (("arm_guard_" + side, 0.0015), (f"arm_guard_{side}_strap", 0.001)):
            d = min(min(math.dist(v, s) for s in skin) for v in P[k]["pos"][::3])
            assert d >= least, (k, d)
        lo, hi = box(P["arm_guard_" + side]["pos"])
        assert 0.1 < math.dist(lo, hi) < 0.3, (lo, hi)


def test_helmet_round_the_head():
    """the shell's inside clears the head ellipsoid the view fits it to, covers the crown and comes down over the
    ears; the grille is in front of the face"""
    P = parts()
    c = P["helmet"]["o"]
    r = (0.118 * 0.93, 0.118 * 0.92, 0.118)
    inside = min(sum(((v[i] - c[i]) / r[i]) ** 2 for i in range(3)) for v in P["helmet_pad"]["pos"])
    assert inside > 0.97, inside                    # nothing far inside the ellipsoid (the view adds 2% on top)
    lo, hi = box(P["helmet"]["pos"])
    assert hi[1] > 0.11 and lo[1] < -0.09           # over the crown, down to the jaw
    assert hi[2] > 0.15                             # the peak out over the eyes
    glo, ghi = box(P["helmet_grille"]["pos"])
    assert ghi[2] > 0.12 and glo[1] < -0.1 and ghi[1] < 0


def test_cap_and_hat_sit_on_the_head():
    P = parts()
    lo, hi = box(P["cap"]["pos"])
    assert 0.09 < hi[1] < 0.12 and hi[2] > 0.15 and lo[1] > -0.05     # crown, bill out in front, not over the face
    lo, hi = box(P["hat"]["pos"])
    assert 0.36 < hi[0] - lo[0] < 0.4 and hi[1] < 0.15               # a brim about 38 cm across


def test_bat_to_the_laws():
    """every shape of blade within Law 5, its face flat and its spine behind; the middle (where it is thickest) low
    on the low one, high on the high one, and the classic one's edges thinner"""
    P = parts()
    middle, edge = {}, {}
    for k in ("bat_blade", "bat_blade_low", "bat_blade_high", "bat_blade_classic"):
        V = P[k]["pos"]
        lo, hi = box(V)
        assert hi[0] - lo[0] <= 0.108 + 1e-3, k                       # Law 5: at most 10.8 cm wide
        assert 0.5 < hi[1] - lo[1] < 0.6 and lo[1] > -0.77, k        # about 55 cm of blade below the hands
        assert hi[2] - lo[2] <= 0.067, k                              # at most 6.7 cm deep
        face = [v for v in V if abs(v[0]) < 0.03 and -0.6 < v[1] < -0.4]
        assert min(v[2] for v in face) < -0.015 and max(v[2] for v in face) > 0.03, k   # flat face forward, spine behind
        spine = [v for v in V if abs(v[0]) < 0.005 and v[2] > 0]
        middle[k] = max(spine, key=lambda v: v[2])[1]
        edges = [v for v in V if abs(v[0]) > 0.052 and -0.7 < v[1] < -0.45]
        edge[k] = max(v[2] for v in edges) - min(v[2] for v in edges)
        assert edge[k] <= 0.04 + 1e-3, k                              # Law 5: edges at most 4 cm
    assert middle["bat_blade_low"] < middle["bat_blade"] < middle["bat_blade_high"], middle
    assert edge["bat_blade_classic"] < edge["bat_blade"] - 0.005, edge
    glo, ghi = box(P["bat_grip"]["pos"])
    assert ghi[1] > 0.08 and glo[1] < -0.15                           # the grip from the shoulders to the top


def test_pads_round_the_shin():
    """from the instep to above the knee, round the front of the leg (its middle 3 cm in front of the knee joint) and
    clear of it; the keeper's shorter; the straps behind"""
    P = parts()
    for k, (y0, y1) in (("pad", (-0.47, 0.17)), ("kpad", (-0.43, 0.1))):
        lo, hi = box(P[k]["pos"])
        assert abs(lo[1] - y0) < 0.01 and abs(hi[1] - y1) < 0.01, k
        assert hi[2] > 0.11 and 0.18 < hi[0] - lo[0] < 0.25, k          # flared wider over the foot
        near = min(math.hypot(v[0], v[2] - 0.03) for v in P[k + "_in"]["pos"] if v[1] < 0)
        assert near > 0.05, (k, near)                                # the shin (about 5 cm round) stays inside
    lo, hi = box(P["pad_straps"]["pos"])
    assert lo[2] < -0.02                                             # round the back of the calf


def test_stumps_and_bails_to_the_laws():
    """71.1 cm out of the ground, 3.49 to 3.81 cm across, the light-up part the top 20 cm; bails 10.95 cm long that
    stand no more than 1.27 cm above the stumps (bat3d.js puts their middles 1.2 cm above)"""
    P = parts()
    lo, hi = box(P["stump"]["pos"] + P["stump_top"]["pos"])
    assert abs(hi[1] - 0.711) < 0.002 and 0.0349 <= hi[0] - lo[0] <= 0.0381
    tlo, _ = box(P["stump_top"]["pos"])
    assert abs(tlo[1] - (0.711 - 0.2)) < 0.003
    lo, hi = box(P["bail"]["pos"])
    assert abs(hi[1] - lo[1] - 0.1095) < 0.002 and 0.012 + hi[0] <= 0.0127 + 0.012


def body():
    """the body file's bone names, base mesh positions and which vertices are the hands' (not drawn under a glove)"""
    b = (ROOT / "webui" / "b3model.bin").read_bytes()
    n = struct.unpack_from("<I", b, 4)[0]
    H = json.loads(b[8:8 + n])
    lo, sc = H["box"]
    q = struct.unpack_from(f"<{3 * H['count']}h", b, 8 + n)
    pos = [tuple(lo[a] + (q[3 * i + a] + 32767) * sc[a] for a in range(3)) for i in range(H["count"])]
    at = 8 + n
    for size in H["sizes"][:5]:
        at += size + (-size % 4)
    ix = struct.unpack_from(f"<{H['sizes'][5] // 2}H", b, at)
    r = H["regions"].index("hand")
    hand = {v for st, c, g in H["groups"] if g == r for v in ix[st:st + c]}
    return [x["name"] for x in H["bones"]], pos, hand


def test_gloves_on_the_hands():
    """each glove vertex follows its own side's hand, fingers or forearm, with weights making 255; the glove stands
    clear of the skin that is still drawn round it (the wrist and forearm: the hands themselves are not drawn under
    a glove, and between the fingers their padding meets), and the cuff's lining clear of the wrist"""
    P = parts()
    names, pos, hand = body()
    for k in (k for k in SKINNED if "glove" in k):
        for (x, y, z), (j, w) in zip(P[k]["pos"], P[k]["jw"]):
            assert sum(w) == 255, k
            side = "_l" if x > 0 else "_r"
            for b, wt in zip(j, w):
                if wt:
                    nm = names[b]
                    assert nm.endswith(side) and nm.split("_")[0] in ("hand", "lowerarm", "thumb", "index", "middle", "ring", "pinky"), (k, nm)
    # the body's vertices round the left hand and wrist, on a 1 cm grid for a quick nearest search
    grid = {}
    for i, v in enumerate(pos):
        if v[0] > 0.4 and 0.85 < v[1] < 1.25 and i not in hand:
            grid.setdefault(tuple(math.floor(c / 0.01) for c in v), []).append(v)

    def nearest(p):
        g = [math.floor(c / 0.01) for c in p]
        return min((math.dist(p, v) for dx in (-1, 0, 1) for dy in (-1, 0, 1) for dz in (-1, 0, 1)
                    for v in grid.get((g[0] + dx, g[1] + dy, g[2] + dz), [])), default=1.0)
    for g in ("glove", "kglove"):
        for k, least in ((g, 0.0015), (g + "_palm", 0.0015), (g + "_lining", 0.002)):
            d = min(nearest(v) for v in P[k]["pos"] if v[0] > 0)
            assert d >= least, (k, d)
        lo, hi = box(P[g + "_cuff"]["pos"])
        assert 0.12 < hi[0] - lo[0] < 1.3               # both cuffs, one either side
    # the keeper's are bigger all round than the batters'
    span = lambda k: [b - a for a, b in zip(*box([v for v in P[k]["pos"] if v[0] > 0]))]
    assert all(a > b for a, b in zip(span("kglove"), span("glove")))
    # the web: on the keeper's palm part, skinned to a thumb bone and an index-finger bone at once
    web = [jw for jw in P["kglove_palm"]["jw"] if {names[j].split("_")[0] for j, w in zip(*jw) if w} == {"thumb", "index"}]
    assert len(web) > 50


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok  {name}")
