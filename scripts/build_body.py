"""Builds webui/b3model.bin and webui/b3tex/, the body the 3D batting view's people wear (docs/physics_play_research.md,
9.13), from MakeHuman's base mesh, shape targets, game-engine skeleton and system assets (all CC0: the base mesh,
targets and rig from MPFB 2, github.com/makehumancommunity/mpfb2, src/mpfb/data; skins, eyes, eyebrows, eyelashes
and hair from makehuman_system_assets_cc0.zip, makehumancommunity.org). They are downloaded by hand into
data/raw/makehuman/ (git-ignored):

    data/raw/makehuman/mpfb2/                    a sparse clone of mpfb2 (src/mpfb/data)
    data/raw/makehuman/system_assets/x/          makehuman_system_assets_cc0.zip, unpacked

The body is MakeHuman's own, shaped by its macro targets into a young, athletic man (the base), with shape keys
(morph targets) a player creator can mix: build (muscle, weight), age, the look of three ancestries, and the face
(head shape, nose, chin, mouth, brows, ears). The skeleton is the "game engine" rig (the Unreal mannequin's bone
names, as b3body.js expects), placed on the shaped body the way MakeHuman places it (each joint at the middle of
its marker cube in the base mesh), each bone turned as Blender would (along the bone, then its roll). Eyes,
eyebrows, eyelashes and a short haircut are MakeHuman proxies fitted to the body (each vertex a weighted mix of
three body vertices plus an offset), so they follow the shape keys too.

The triangles are grouped by what each part wears in a cricket kit, from the bone its vertices follow most: the
shirt (spine, clavicles, upper arms), trousers (pelvis, thighs, calves), skin (head, neck, forearms), shoes (feet),
the hands (skin, or gloves); then the eyes, brows, lashes and hair. bat3d.js colours each group for the team; the
skin, eyes, brows, lashes and hair have pictures (webui/b3tex/). The file is small and binary:

    "B3M2", u32 length of the JSON header, the JSON (padded to 4 bytes), then the arrays it describes, each padded to
    4 bytes: positions int16 x3 (scaled by the header's box), normals int8 x4, uvs u16 x2 (0..65535 is 0..1),
    joints u8 x4, weights u8 x4 (summing to 255), triangle indices u16 (sorted by group); then for each shape key
    the vertices it moves (u16), their moves int16 x3 (scaled by its own step) and the change of their normals
    int8 x4.
The header has the skeleton: each bone's name, parent and bind pose (translation, rotation), and its inverse bind
matrix (column-major, as glTF has it); and points on the body b3body.js fits things to (skull, heel).

Run: python scripts/build_body.py
"""
from __future__ import annotations

import gzip
import json
import math
import struct
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "makehuman"
if not RAW.exists():                                      # a git worktree: the downloads live in the main checkout
    RAW = next((p / "data" / "raw" / "makehuman" for p in ROOT.parents if (p / "data" / "raw" / "makehuman").exists()), RAW)
MPFB = RAW / "mpfb2" / "src" / "mpfb" / "data"
SYS = RAW / "system_assets" / "x"
OUT = ROOT / "webui" / "b3model.bin"
TEX = ROOT / "webui" / "b3tex"
REGIONS = ("shirt", "trousers", "skin", "shoe", "eye", "hand", "brow", "lash", "hair")
DM = 0.1                                                  # MakeHuman's units are decimetres

# the base: a young (25), athletic man; ancestry an even mix (the shape keys move it towards one)
BASE = {"gender": 1.0, "age": 0.5, "muscle": 0.65, "weight": 0.48, "proportions": 0.8, "height": 0.5,
        "race": {"african": 1 / 3, "asian": 1 / 3, "caucasian": 1 / 3}}
# shape keys from the macro sliders: the base with one slider moved
MACRO_KEYS = {"muscle": {"muscle": 1.0}, "heavy": {"weight": 0.85}, "slim": {"weight": 0.15}, "old": {"age": 0.75},
              "african": {"race": {"african": 1.0, "asian": 0.0, "caucasian": 0.0}},
              "asian": {"race": {"african": 0.0, "asian": 1.0, "caucasian": 0.0}},
              "caucasian": {"race": {"african": 0.0, "asian": 0.0, "caucasian": 1.0}}}
# shape keys from the face's targets: a pair (incr, decr) makes one key that runs -1..1, a single one 0..1
FACE_KEYS = {
    "head-fat": ("head/head-fat-incr", "head/head-fat-decr"), "head-wide": ("head/head-scale-horiz-incr", "head/head-scale-horiz-decr"),
    "head-long": ("head/head-scale-vert-incr", "head/head-scale-vert-decr"), "head-oval": ("head/head-oval",),
    "head-round": ("head/head-round",), "head-square": ("head/head-square",),
    "nose-wide": ("nose/nose-scale-horiz-incr", "nose/nose-scale-horiz-decr"), "nose-long": ("nose/nose-scale-vert-incr", "nose/nose-scale-vert-decr"),
    "nose-hump": ("nose/nose-hump-incr", "nose/nose-hump-decr"), "nose-flare": ("nose/nose-flaring-incr", "nose/nose-flaring-decr"),
    "chin-jut": ("chin/chin-prominent-incr", "chin/chin-prominent-decr"), "chin-wide": ("chin/chin-width-incr", "chin/chin-width-decr"),
    "jaw": ("chin/chin-bones-incr", "chin/chin-bones-decr"), "mouth-wide": ("mouth/mouth-scale-horiz-incr", "mouth/mouth-scale-horiz-decr"),
    "lips": ("mouth/mouth-lowerlip-volume-incr", "mouth/mouth-lowerlip-volume-decr"),
    "brows": ("eyebrows/eyebrows-trans-up", "eyebrows/eyebrows-trans-down"), "brow-angle": ("eyebrows/eyebrows-angle-up", "eyebrows/eyebrows-angle-down"),
    "forehead": ("forehead/forehead-scale-vert-incr", "forehead/forehead-scale-vert-decr"),
    "ears": (("ears/l-ear-scale-incr", "ears/r-ear-scale-incr"), ("ears/l-ear-scale-decr", "ears/r-ear-scale-decr")),
    "cheeks": (("cheek/l-cheek-bones-incr", "cheek/r-cheek-bones-incr"), ("cheek/l-cheek-bones-decr", "cheek/r-cheek-bones-decr")),
}
# the pictures: (source, output, longest side); a skin is drawn under the kit only on the skin and the hands
PICTURES = {"skin_light": ("skins/young_caucasian_male/young_lightskinned_male_diffuse.png", 1024),
            "skin_mid": ("skins/young_asian_male/young_lightskinned_male_diffuse3.png", 1024),
            "skin_dark": ("skins/young_african_male/young_darkskinned_male_diffuse.png", 1024),
            "eye": ("eyes/materials/brown_eye.png", 256), "brow": ("eyebrows/eyebrow001/eyebrow001.png", 256),
            "lash": ("eyelashes/eyelashes01/eyelashes01.png", 256), "hair": ("hair/short02/short02_diffuse.png", 512),
            "kit_normal": ("clothes/male_casualsuit06/male_casualsuit06_normal.png", 1024),
            "kit_ao": ("clothes/male_casualsuit06/male_casualsuit06_ao.png", 512),
            "shoe": ("clothes/shoes05/shoes05_diffuse.png", 512)}
# the proxies: the eyes, brows, lashes and hair; and the kit, a t-shirt and trousers (male_casualsuit06: their folds
# and seams are kept, as pictures, but not their colours: the kit is in the team's) and trainers with socks (shoes05)
PROXIES = {"eye": "eyes/low-poly/low-poly.mhclo", "brow": "eyebrows/eyebrow001/eyebrow001.mhclo",
           "lash": "eyelashes/eyelashes01/eyelashes01.mhclo", "hair": "hair/short02/short02.mhclo",
           "kit": "clothes/male_casualsuit06/male_casualsuit06.mhclo", "shoe": "clothes/shoes05/shoes05.mhclo"}
COVER = 0.04                                              # the body under clothes within 4 cm of them is not drawn


def region_of(bone: str) -> int:
    """the body's own skin: the hands (skin, or the batters' and keeper's gloves), or the rest (head, neck, arms)"""
    if bone.lower().startswith(("hand", "thumb", "index", "middle", "ring", "pinky")):
        return 5
    return 2


def covered(P: np.ndarray, N: np.ndarray, cand: np.ndarray, Q: np.ndarray, tris: np.ndarray) -> np.ndarray:
    """which of the vertices cand (positions P, normals N) are under the surface (Q, tris): a ray out along the
    normal meets it within COVER (Moller-Trumbore, all the triangles at once, the vertices a few hundred at a time)"""
    a, e1, e2 = Q[tris[:, 0]], Q[tris[:, 1]] - Q[tris[:, 0]], Q[tris[:, 2]] - Q[tris[:, 0]]
    lo, hi = Q.min(0) - COVER, Q.max(0) + COVER
    cand = cand[np.all((P[cand] >= lo) & (P[cand] <= hi), axis=1)]
    out = np.zeros(len(P), bool)
    for i in range(0, len(cand), 256):
        c = cand[i:i + 256]
        o, d = P[c][:, None, :], N[c][:, None, :]
        pv = np.cross(d, e2[None])
        det = (e1[None] * pv).sum(-1)
        ok = np.abs(det) > 1e-12
        inv = np.where(ok, 1 / np.where(ok, det, 1), 0)
        tv = o - a[None]
        u = (tv * pv).sum(-1) * inv
        qv = np.cross(tv, e1[None])
        v = (d * qv).sum(-1) * inv
        t = (e2[None] * qv).sum(-1) * inv
        hit = ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > -0.005) & (t < COVER)
        out[c] = hit.any(1)
    return out


def read_obj(path: Path):
    """positions, uvs and faces (each a list of (vertex, uv) corners) by group"""
    V, T, F, g = [], [], {}, None
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        s = line.split()
        if not s:
            continue
        if s[0] == "v":
            V.append([float(x) for x in s[1:4]])
        elif s[0] == "vt":
            T.append([float(x) for x in s[1:3]])
        elif s[0] == "g":
            g = s[1] if len(s) > 1 else None
        elif s[0] == "f":
            corners = []
            for c in s[1:]:
                p = c.split("/")
                corners.append((int(p[0]) - 1, int(p[1]) - 1 if len(p) > 1 and p[1] else -1))
            F.setdefault(g, []).append(corners)
    return np.array(V), np.array(T) if T else np.zeros((0, 2)), F


def target(name: str, n: int) -> np.ndarray:
    d = np.zeros((n, 3))
    p = MPFB / "targets" / f"{name}.target.gz"
    for line in gzip.open(p, "rt").read().splitlines():
        s = line.split()
        if len(s) == 4 and not line.startswith("#"):
            d[int(s[0])] += [float(x) for x in s[1:]]
    return d


MACRO = json.loads((MPFB / "targets" / "macrodetails" / "macro.json").read_text())["macrotargets"]


def part_weights(name: str, v: float) -> dict[str, float]:
    """MakeHuman's macro slider: its value as weights of the targets at the ends of the part it falls in"""
    snap = lambda x: min(1.0, max(0.0, round(x * 16) / 16))   # the parts' edges are 0, 0.1875, 0.5 and 1
    for p in MACRO[name]["parts"]:
        lo, hi = snap(p["lowest"]), snap(p["highest"])
        if lo <= v <= hi:
            t = (v - lo) / (hi - lo)
            return {k: w for k, w in ((p["low"], 1 - t), (p["high"], t)) if k and w > 1e-9}
    raise ValueError((name, v))


_cache: dict[str, np.ndarray] = {}


def macro_shape(base: np.ndarray, prm: dict) -> np.ndarray:
    def T_(name: str) -> np.ndarray:
        if name not in _cache:
            _cache[name] = target("macrodetails/" + name, len(base))
        return _cache[name]
    out = base.copy()
    G, A = part_weights("gender", prm["gender"]), part_weights("age", prm["age"])
    M, W = part_weights("muscle", prm["muscle"]), part_weights("weight", prm["weight"])
    for r, wr in prm["race"].items():
        for g, wg in G.items():
            for a, wa in A.items():
                if wr * wg * wa > 1e-9:
                    out += wr * wg * wa * T_(f"{r}-{g}-{a}")
    for g, wg in G.items():
        for a, wa in A.items():
            for m, wm in M.items():
                for w, ww in W.items():
                    k = wg * wa * wm * ww
                    if k < 1e-9:
                        continue
                    out += k * T_(f"universal-{g}-{a}-{m}-{w}")
                    for sub, val in (("proportions", prm["proportions"]), ("height", prm["height"])):
                        for x, wx in part_weights(sub, val).items():
                            out += k * wx * T_(f"{sub}/{g}-{a}-{m}-{w}-{x}")
    return out


def read_mhclo(path: Path):
    """a proxy's fitting: for each of its vertices three body vertices, their weights and an offset; its scales"""
    refs, scales, obj, inside = [], {}, None, False
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        s = line.split()
        if not s or s[0].startswith("#"):
            continue
        if inside:
            if len(s) == 9:
                refs.append(([int(x) for x in s[:3]], [float(x) for x in s[3:6]], [float(x) for x in s[6:9]]))
                continue
            if len(s) == 1 and s[0].isdigit():
                refs.append(([int(s[0])] * 3, [1.0, 0, 0], [0.0, 0, 0]))
                continue
            if s[0] in ("delete_verts", "weights"):         # another list of numbers: the vertices are over
                inside = False
        if s[0] == "verts":
            inside = True
        elif s[0] in ("x_scale", "y_scale", "z_scale"):
            scales[s[0][0]] = (int(s[1]), int(s[2]), float(s[3]))
        elif s[0] == "obj_file":
            obj = s[1]
    return refs, scales, path.parent / obj


def fit(refs, scales, P: np.ndarray, lift: float = 1.0) -> np.ndarray:
    """a proxy's vertices on the body P; lift scales each one's offset from the body (the hair pressed flat)"""
    sc = lift * np.array([abs(P[scales[a][0], i] - P[scales[a][1], i]) / scales[a][2] for i, a in enumerate("xyz")])
    idx = np.array([r[0] for r in refs]); w = np.array([r[1] for r in refs]); off = np.array([r[2] for r in refs])
    return (P[idx] * w[:, :, None]).sum(1) + off * sc


def vertex_normals(P: np.ndarray, tris: np.ndarray) -> np.ndarray:
    n = np.zeros_like(P)
    fn = np.cross(P[tris[:, 1]] - P[tris[:, 0]], P[tris[:, 2]] - P[tris[:, 0]])
    for k in range(3):
        np.add.at(n, tris[:, k], fn)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def bone_frame(head_b: np.ndarray, tail_b: np.ndarray, roll: float) -> np.ndarray:
    """Blender's bone matrix (columns: the bone's x, y, z) from its head, tail and roll, in Blender's coordinates"""
    n = tail_b - head_b
    n = n / np.linalg.norm(n)
    x, y, z = n
    th, alt = 1 + y, x * x + z * z                    # as Blender's vec_roll_to_mat3_normalized, with its thresholds:
    if th > 6.1e-3 or alt > 2.5e-4 ** 2:              # near -y, 1 + y is computed from x and z, not by subtracting
        if th <= 6.1e-3:                              # 1 - sqrt(1 - alt), without the cancellation
            th = alt / (1 + math.sqrt(max(0.0, 1 - alt)))
        B = np.array([[1 - x * x / th, x, -x * z / th], [-x, y, -z], [-x * z / th, z, 1 - z * z / th]])
    else:                                             # pointing straight down -y
        B = np.diag([-1.0, -1.0, 1.0])
    c, s = math.cos(roll), math.sin(roll)
    K = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    R = np.eye(3) * c + s * K + (1 - c) * np.outer(n, n)
    return R @ B


def quat(m: np.ndarray) -> list[float]:
    """a rotation matrix as a quaternion (x, y, z, w)"""
    t = np.trace(m)
    if t > 0:
        s = math.sqrt(t + 1) * 2
        q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, s / 4]
    else:
        i = int(np.argmax(np.diag(m)))
        j, k = (i + 1) % 3, (i + 2) % 3
        s = math.sqrt(1 + m[i, i] - m[j, j] - m[k, k]) * 2
        q = [0.0] * 4
        q[i] = s / 4; q[j] = (m[j, i] + m[i, j]) / s; q[k] = (m[k, i] + m[i, k]) / s; q[3] = (m[k, j] - m[j, k]) / s
    q = np.array(q)
    return (q / np.linalg.norm(q)).tolist()


def picture(src: str, longest: int, name: str) -> tuple[str, list[float]]:
    """the picture, made smaller, into webui/b3tex/; and its average colour (linear, where it is not see-through)"""
    im = Image.open(SYS / src)
    alpha = im.mode in ("RGBA", "LA") or "transparency" in im.info
    im = im.convert("RGBA" if alpha else "RGB")
    if alpha and im.getchannel("A").getextrema()[0] == 255:   # see-through nowhere: a jpeg, smaller
        im, alpha = im.convert("RGB"), False
    f = longest / max(im.size)
    if f < 1:
        im = im.resize((round(im.size[0] * f), round(im.size[1] * f)), Image.LANCZOS)
    TEX.mkdir(parents=True, exist_ok=True)
    if alpha:
        out = TEX / f"{name}.png"
        im.save(out, optimize=True)
    else:
        out = TEX / f"{name}.jpg"
        im.save(out, quality=85, optimize=True, progressive=True)
    a = np.asarray(im, dtype=np.float64) / 255
    rgb = a[..., :3].reshape(-1, 3)
    lin = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    keep = a[..., 3].reshape(-1) > 0.5 if alpha else np.ones(len(lin), bool)
    if not alpha:                                       # a skin: its middle (the face and body), not the dark margins
        keep &= rgb.sum(1) > 0.15
    return out.name, [round(float(x), 4) for x in lin[keep].mean(0)]


def main() -> None:
    V0, UV0, F0 = read_obj(MPFB / "3dobjs" / "base.obj")
    n0 = len(V0)
    base = macro_shape(V0, BASE)
    shapes = {}
    for k, ch in MACRO_KEYS.items():
        shapes[k] = macro_shape(V0, {**BASE, **ch}) - base
    for k, spec in FACE_KEYS.items():
        load = lambda t: sum(target(x, n0) for x in t) if isinstance(t, tuple) else target(t, n0)
        shapes[k] = (load(spec[0]) - load(spec[1])) / 2 if len(spec) == 2 else load(spec[0])

    # the skeleton, on the shaped body: each end of a bone at the middle of its marker cube (or of its vertices)
    rig = json.loads((MPFB / "rigs" / "standard" / "rig.game_engine.json").read_text())
    groups = {g: sorted({v for f in fs for v, _ in f}) for g, fs in F0.items()}

    def at(spec: dict, P: np.ndarray) -> np.ndarray:
        if spec["strategy"] == "CUBE":
            return P[groups[spec["cube_name"]]].mean(0)
        if spec["strategy"] in ("MEAN", "VERTEX"):
            return P[spec["vertex_indices"]].mean(0)
        raise ValueError(spec)

    body_v = groups["body"]
    ground = base[body_v, 1].min()
    to_m = lambda P: (P - [0, ground, 0]) * DM            # decimetres, feet on the ground -> metres, y up, facing +z
    C = np.array([[1.0, 0, 0], [0, 0, 1], [0, -1, 0]])    # Blender's (x, y, z) -> ours (x, z, -y)
    names = list(rig)
    order, seen = [], set()
    while len(order) < len(names):                        # parents first
        for nm in names:
            p = rig[nm]["parent"]
            if nm not in seen and (not p or p in seen):
                order.append(nm); seen.add(nm)
    wrot, wpos = {}, {}
    for nm in order:
        h, t = to_m(at(rig[nm]["head"], base)), to_m(at(rig[nm]["tail"], base))
        if np.linalg.norm(t - h) < 1e-6:
            t = h + [0, 0.05, 0]
        hb, tb = C.T @ h, C.T @ t
        wrot[nm] = C @ bone_frame(hb, tb, rig[nm]["roll"])
        assert np.allclose(wrot[nm] @ wrot[nm].T, np.eye(3), atol=1e-6) and np.linalg.det(wrot[nm]) > 0, nm
        wpos[nm] = h
    bones, ibm = [], []
    for nm in order:
        p = rig[nm]["parent"]
        if p:
            lr = wrot[p].T @ wrot[nm]; lt = wrot[p].T @ (wpos[nm] - wpos[p])
        else:
            lr, lt = wrot[nm], wpos[nm]
        bones.append({"name": "Head" if nm == "head" else nm, "parent": order.index(p) if p else -1,
                      "t": [round(float(x), 6) for x in lt], "r": [round(x, 7) for x in quat(lr)]})
        M = np.eye(4); M[:3, :3] = wrot[nm]; M[:3, 3] = wpos[nm]
        ibm += [round(float(x), 7) for x in np.linalg.inv(M).T.reshape(-1)]   # column-major

    # each base vertex's four strongest bones
    wts = json.loads((MPFB / "rigs" / "standard" / "weights.game_engine.json").read_text())["weights"]
    per = [[] for _ in range(n0)]
    for nm, lst in wts.items():
        for v, w in lst:
            per[v].append((w, order.index(nm)))
    J0 = np.zeros((n0, 4), np.int64); W0 = np.zeros((n0, 4))
    for v, lst in enumerate(per):
        lst.sort(reverse=True)
        for k, (w, j) in enumerate(lst[:4]):
            J0[v, k] = j; W0[v, k] = w
    s = W0.sum(1, keepdims=True); W0 = np.where(s > 0, W0 / np.maximum(s, 1e-12), W0)
    bone_names = [b["name"] for b in bones]

    # the parts: the body (its own uvs), then the proxies; each vertex a (position source, uv) pair
    parts = []                                            # (region per triangle or None, P_fn(shape), uv, tris, J, W)
    bf = F0["body"]
    pairs, remap, tris_b = [], {}, []
    for f in bf:
        ids = []
        for c in f:
            if c not in remap:
                remap[c] = len(pairs); pairs.append(c)
            ids.append(remap[c])
        for k in range(1, len(ids) - 1):
            tris_b.append([ids[0], ids[k], ids[k + 1]])
    src_b = np.array([p[0] for p in pairs]); uv_b = UV0[[p[1] for p in pairs]]
    tris_b = np.array(tris_b)
    body_part = len(parts)
    parts.append(("body", lambda P, src=src_b: P[src], uv_b, tris_b, J0[src_b], W0[src_b], None))
    for reg, rel in PROXIES.items():
        refs, scales, objp = read_mhclo(SYS / rel)
        Vp, UVp, Fp = read_obj(objp)
        assert len(Vp) == len(refs), (rel, len(Vp), len(refs))
        allf = [f for fs in Fp.values() for f in fs]
        pairs, remap, tr = [], {}, []
        for f in allf:
            ids = []
            for c in f:
                if c not in remap:
                    remap[c] = len(pairs); pairs.append(c)
                ids.append(remap[c])
            for k in range(1, len(ids) - 1):
                tr.append([ids[0], ids[k], ids[k + 1]])
        src = np.array([p[0] for p in pairs]); uv = UVp[[max(p[1], 0) for p in pairs]]
        ref_i = np.array([r[0] for r in refs])[src]; ref_w = np.array([r[1] for r in refs])[src]
        # weights: the mix of the three body vertices' weights
        J = np.zeros((len(src), 4), np.int64); W = np.zeros((len(src), 4))
        for i in range(len(src)):
            acc: dict[int, float] = {}
            for v, w in zip(ref_i[i], ref_w[i]):
                for j, ww in zip(J0[v], W0[v]):
                    if ww > 0:
                        acc[j] = acc.get(j, 0) + w * ww
            # (a proxy vertex can lie outside its three body vertices, a mix with negative weights: keep what is positive)
            top = sorted(((j, w) for j, w in acc.items() if w > 1e-6), key=lambda kv: -kv[1])[:4]
            tot = sum(w for _, w in top) or 1
            for k, (j, w) in enumerate(top):
                J[i, k] = j; W[i, k] = w / tot
        sub = [refs[i] for i in src]
        tr = np.array(tr)
        if reg == "kit":                                  # the shirt is the top half of the kit's picture, the trousers the bottom
            fixed = np.where(uv[tr][:, :, 1].mean(1) > 0.56, 0, 1)
        else:
            fixed = REGIONS.index(reg)
        parts.append((reg, lambda P, lift=1.0, sub=sub, scales=scales: fit(sub, scales, P, lift), uv, tr, J, W, fixed))

    # the body under the kit and shoes is not drawn (it would show through where the body bends): a body triangle
    # goes when all three of its corners are under them
    Pb = to_m(base[src_b]); Nb = vertex_normals(Pb, tris_b)
    hide = np.zeros(len(src_b), bool)
    for reg, fn, uv, tr, *_ in parts:
        if reg in ("kit", "shoe"):
            hide |= covered(Pb, Nb, np.arange(len(src_b)), to_m(fn(base)), tr)
    keep = ~hide[tris_b].all(1)
    print(f"body: {int((~keep).sum())} of {len(tris_b)} triangles under the kit")
    tris_b = tris_b[keep]
    used = np.unique(tris_b)                              # and the vertices only they had
    remap = np.full(len(src_b), -1); remap[used] = np.arange(len(used))
    src_b, uv_b, tris_b = src_b[used], uv_b[used], remap[tris_b]
    parts[body_part] = ("body", lambda P, src=src_b: P[src], uv_b, tris_b, J0[src_b], W0[src_b], None)

    def build(P_mh: np.ndarray, flat: bool = False):
        """positions (metres) and normals of every part's vertices for a shape of the base mesh (flat: the hair
        pressed down to a quarter of its height over the scalp, as under a cap, helmet or hat)"""
        Ps, Ns = [], []
        for reg, fn, _, tr, *_ in parts:
            Q = to_m(fn(P_mh, 0.25) if flat and reg == "hair" else fn(P_mh))
            Ps.append(Q); Ns.append(vertex_normals(Q, tr))
        return np.concatenate(Ps), np.concatenate(Ns)

    P, N = build(base)
    # the body's normals across its uv seams: from the base mesh's own vertices, so a seam does not show
    Pm = to_m(base)
    tri0 = src_b[tris_b]                                  # the body's triangles on the base mesh's own vertices
    N0 = vertex_normals(Pm, tri0)
    N[:len(src_b)] = N0[src_b]
    UV = np.concatenate([p[2] for p in parts])
    J = np.concatenate([p[4] for p in parts]); W = np.concatenate([p[5] for p in parts])
    tris, treg, off = [], [], 0
    for reg, fn, uv, tr, Jp, Wp, fixed in parts:
        if fixed is None:
            vreg = np.array([region_of(bone_names[Jp[v, np.argmax(Wp[v])]]) for v in range(len(uv))])
            r3 = vreg[tr]
            rg = np.where(r3[:, 1] == r3[:, 2], r3[:, 1], r3[:, 0])
        else:
            rg = np.broadcast_to(np.asarray(fixed), (len(tr),)).copy()
        tris.append(tr + off); treg.append(rg); off += len(uv)
    tris, treg = np.concatenate(tris), np.concatenate(treg)
    o = np.argsort(treg, kind="stable"); tris, treg = tris[o], treg[o]
    groups_out = []
    for r in range(len(REGIONS)):
        ix = np.nonzero(treg == r)[0]
        if len(ix):
            groups_out.append([int(ix[0]) * 3, len(ix) * 3, r])
    assert len(P) < 65536, len(P)

    # the shape keys: what each moves, against the base
    keys = []
    shapes["hair-flat"] = np.zeros_like(base)
    for k, d in shapes.items():
        Pk, Nk = build(base + d, flat=k == "hair-flat")
        Nk[:len(src_b)] = vertex_normals(to_m(base + d), tri0)[src_b]
        dp, dn = Pk - P, Nk - N
        moved = np.nonzero(np.abs(dp).max(1) > 1e-4)[0]          # a tenth of a millimetre
        if not len(moved):
            print("shape key moves nothing:", k); continue
        step = float(np.abs(dp[moved]).max() / 32767)
        qd = np.round(dp[moved] / step).astype(np.int16)
        qn = np.zeros((len(moved), 4), np.int8); qn[:, :3] = np.clip(np.round(dn[moved] * 127), -127, 127)
        keys.append((k, moved.astype(np.uint16), qd, qn, step, -1.0 if k in FACE_KEYS and len(FACE_KEYS[k]) == 2 else 0.0))

    lo, hi = P.min(0), P.max(0)
    scale = (hi - lo) / 65534.0
    qp = np.round((P - lo) / scale - 32767).astype(np.int16)
    qn = np.zeros((len(N), 4), np.int8); qn[:, :3] = np.round(N * 127).astype(np.int8)
    quv = np.round(np.clip(UV, 0, 1) * 65535).astype(np.uint16)
    assert W.min() >= 0 and np.allclose(W.sum(1), 1), "weights"
    qw = np.round(W / np.maximum(W.sum(1, keepdims=True), 1e-9) * 255).astype(np.int64)
    qw[np.arange(len(qw)), qw.argmax(1)] += 255 - qw.sum(1)
    arrays = [qp.tobytes(), qn.tobytes(), quv.tobytes(), J.astype(np.uint8).tobytes(), qw.astype(np.uint8).tobytes(),
              tris.astype(np.uint16).tobytes()]
    morphs = []
    for k, moved, qd, qnn, step, mn in keys:
        morphs.append({"name": k, "n": int(len(moved)), "step": step, "min": mn})
        arrays += [moved.tobytes(), qd.tobytes(), qnn.tobytes()]

    # points b3body.js fits things to: the middle of the skull (helmets, caps), and how high the ankle bone stands
    head_v = np.array([v for v in body_v if per[v] and max(per[v])[1] == order.index("head")])
    hp = to_m(base[head_v])
    # the helmets, caps and hats (bat3d.js) were shaped round a skull whose eyes are 7.1 cm in front of its middle
    # and 1.6 cm below it: so the middle is put there from this body's eyes
    e0 = sum(len(p[2]) for p in parts[:1 + list(PROXIES).index("eye")])
    eyes = P[e0:e0 + len(parts[1 + list(PROXIES).index("eye")][2])].mean(0)
    skull = [0.0, round(float(eyes[1] + 0.016), 4), round(float(eyes[2] - 0.071), 4)]
    heel = round(float(wpos["foot_l"][1]), 4)
    made = {k: picture(src, n, k) for k, (src, n) in PICTURES.items()}
    pics = {k: v[0] for k, v in made.items()}
    tint = {k: v[1] for k, v in made.items()}
    rel = hp - skull
    print("skull: half width %.3f, back %.3f, front %.3f, crown %.3f, chin %.3f" % (rel[:, 0].max(), -rel[:, 2].min(), rel[:, 2].max(), rel[:, 1].max(), -rel[:, 1].min()))
    head = {"src": "MakeHuman (CC0): base mesh hm08, macro and face targets, game_engine rig (MPFB 2); "
                   "system assets: skins, low-poly eyes, eyebrow001, eyelashes01, short02",
            "regions": REGIONS, "count": int(len(P)), "tris": int(len(tris)), "box": [lo.round(6).tolist(), scale.tolist()],
            "groups": groups_out, "bones": bones, "ibm": ibm, "morphs": morphs, "skull": skull, "heel": heel,
            "tex": pics, "mean": tint, "sizes": [len(x) for x in arrays]}
    js = json.dumps(head, separators=(",", ":")).encode("utf-8")
    js += b" " * (-len(js) % 4)
    body = b"".join(x + b"\0" * (-len(x) % 4) for x in arrays)
    OUT.write_bytes(b"B3M2" + struct.pack("<I", len(js)) + js + body)
    print(f"wrote {OUT} {OUT.stat().st_size / 1024:.0f} KB: {len(P)} vertices, {len(tris)} triangles, "
          f"{len(keys)} shape keys ({sum(m['n'] for m in morphs)} moved vertices); height {P[:, 1].max():.3f} m; "
          f"groups {[(REGIONS[r], c // 3) for _, c, r in groups_out]}; skull {skull}, heel {heel}")
    for k, (src, n) in PICTURES.items():
        print(f"  {pics[k]} {(TEX / pics[k]).stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
