"""Builds webui/b3model.bin, the body the 3D batting view's people wear (docs/physics_play_research.md, 9.13), from
Quaternius's Universal Base Characters (CC0, quaternius.com; free "Standard" pack from quaternius.itch.io). The pack
is downloaded by hand into data/raw/quaternius/ (git-ignored: 123 MB, mostly textures we do not use).

Kept: the male base body and its eyes, skinned to the pack's 65-bone humanoid skeleton (the Unreal mannequin's bone
names). Not kept: textures, hair, UV sets, vertex colours. The triangles are grouped by what each part of the body
wears in a cricket kit, from the bone its vertices follow most: the shirt (spine, clavicles, upper arms), trousers
(pelvis, thighs, calves), skin (head, neck, forearms), shoes (feet), the eyes and the hands (skin, or gloves);
bat3d.js colours each group for the team. The file is small and binary:

    "B3M1", u32 length of the JSON header, the JSON (padded to 4 bytes), then the arrays it describes:
    positions int16 x3 (scaled by the header's box), normals int8 x4, joints u8 x4, weights u8 x4 (summing to 255),
    triangle indices u16 (sorted by group).
The header has the skeleton: each bone's name, parent and bind pose (translation, rotation, scale), and its inverse
bind matrix (column-major, as glTF has it).

Run: python scripts/build_body.py
"""
from __future__ import annotations

import json
import struct
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "raw" / "quaternius" / "x" / "Universal Base Characters[Standard]" / "Base Characters" / "Godot - UE"
ZIP = ROOT / "data" / "raw" / "quaternius" / "UniversalBaseCharacters_Standard.zip"
OUT = ROOT / "webui" / "b3model.bin"
MODEL = "Superhero_Male_FullBody.gltf"
REGIONS = ("shirt", "trousers", "skin", "shoe", "eye", "hand")


def region_of(bone: str) -> int:
    b = bone.lower()
    if b.startswith(("foot", "ball")):
        return 3
    if b.startswith(("pelvis", "thigh", "calf")):
        return 1
    if b.startswith(("spine", "clavicle", "upperarm")):
        return 0
    if b.startswith(("hand", "thumb", "index", "middle", "ring", "pinky")):
        return 5                                      # the hands: skin, or the batters' and keeper's gloves
    return 2                                          # head, neck, forearms, root


def extract() -> None:
    """the model's files from the downloaded zip, if not yet out"""
    if (SRC / MODEL).exists():
        return
    import zipfile
    with zipfile.ZipFile(ZIP) as z:
        for n in z.namelist():
            if "/Godot - UE/Superhero_Male_FullBody" in n:
                z.extract(n, ZIP.parent / "x")


def main() -> None:
    extract()
    g = json.loads((SRC / MODEL).read_text(encoding="utf-8"))
    buf = (SRC / g["buffers"][0]["uri"]).read_bytes()

    def acc(i: int) -> np.ndarray:
        a = g["accessors"][i]
        v = g["bufferViews"][a["bufferView"]]
        n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
        dt = {5126: np.float32, 5123: np.uint16, 5121: np.uint8, 5125: np.uint32, 5122: np.int16}[a["componentType"]]
        off = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        item = np.dtype(dt).itemsize * n
        stride = v.get("byteStride") or item
        raw = np.frombuffer(buf, np.uint8, count=stride * (a["count"] - 1) + item, offset=off)
        rows = np.lib.stride_tricks.as_strided(raw, (a["count"], item), (stride, 1)).copy()
        out = rows.view(dt).reshape(-1, n).astype(np.float64 if dt == np.float32 else np.int64)
        if a.get("normalized") and dt == np.uint8:
            out = out / 255.0
        elif a.get("normalized") and dt == np.uint16:
            out = out / 65535.0
        return out

    skin = g["skins"][0]
    joints = skin["joints"]
    names = [g["nodes"][j]["name"] for j in joints]
    parent_of = {c: i for i, n in enumerate(g["nodes"]) for c in n.get("children", [])}
    bones = []
    for j in joints:
        n = g["nodes"][j]
        p = parent_of.get(j)
        bones.append({"name": n["name"], "parent": joints.index(p) if p in joints else -1,
                      "t": [round(x, 6) for x in n.get("translation", [0, 0, 0])],
                      "r": [round(x, 7) for x in n.get("rotation", [0, 0, 0, 1])],
                      "s": [round(x, 6) for x in n.get("scale", [1, 1, 1])]})
    ibm = acc(skin["inverseBindMatrices"]).reshape(-1)

    # the body and the eyes, as one mesh: each triangle in the group of the bone its vertices follow most
    parts = []
    for mesh_name, fixed in (("SuperHero_Male", None), ("Eyes", 4)):
        node = next(n for n in g["nodes"] if n.get("name") == mesh_name)
        assert not any(k in node for k in ("translation", "rotation", "scale")), node
        for prim in g["meshes"][node["mesh"]]["primitives"]:
            a = prim["attributes"]
            P, N = acc(a["POSITION"]), acc(a["NORMAL"])
            J, W = acc(a["JOINTS_0"]), acc(a["WEIGHTS_0"])
            I = acc(prim["indices"]).reshape(-1, 3)
            parts.append((P, N, J, W, I, fixed))
    P = np.concatenate([p[0] for p in parts])
    N = np.concatenate([p[1] for p in parts])
    J = np.concatenate([p[2] for p in parts])
    W = np.concatenate([p[3] for p in parts])
    tris, treg, base = [], [], 0
    for p in parts:
        I = p[4] + base
        base += len(p[0])
        if p[5] is not None:
            reg = np.full(len(I), p[5])
        else:
            vreg = np.array([region_of(names[J[v, np.argmax(W[v])]]) for v in range(len(P))])
            # a triangle goes with the most of its corners (the first corner breaks a three-way tie)
            r3 = vreg[I]
            reg = np.where(r3[:, 1] == r3[:, 2], r3[:, 1], r3[:, 0])
        tris.append(I)
        treg.append(reg)
    tris, treg = np.concatenate(tris), np.concatenate(treg)
    order = np.argsort(treg, kind="stable")
    tris, treg = tris[order], treg[order]
    groups = []
    for r in range(len(REGIONS)):
        idx = np.nonzero(treg == r)[0]
        if len(idx):
            groups.append([int(idx[0]) * 3, len(idx) * 3, r])
    assert len(P) < 65536

    lo, hi = P.min(0), P.max(0)
    scale = (hi - lo) / 65534.0
    qp = np.round((P - lo) / scale - 32767).astype(np.int16)
    nn = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    qn = np.zeros((len(N), 4), np.int8)
    qn[:, :3] = np.round(nn * 127).astype(np.int8)
    qw = np.round(W / np.maximum(W.sum(1, keepdims=True), 1e-9) * 255).astype(np.int64)
    qw[np.arange(len(qw)), qw.argmax(1)] += 255 - qw.sum(1)            # each vertex's weights sum to 255 exactly
    arrays = [qp.tobytes(), qn.tobytes(), J.astype(np.uint8).tobytes(), qw.astype(np.uint8).tobytes(),
              tris.astype(np.uint16).tobytes()]
    head = {"src": "Quaternius, Universal Base Characters (CC0): Superhero_Male_FullBody", "regions": REGIONS,
            "count": int(len(P)), "tris": int(len(tris)), "box": [lo.round(6).tolist(), scale.tolist()],
            "groups": groups, "bones": bones, "ibm": [round(float(x), 7) for x in ibm],
            "sizes": [len(x) for x in arrays]}
    js = json.dumps(head, separators=(",", ":")).encode("utf-8")
    js += b" " * (-len(js) % 4)
    body = b"".join(x + b"\0" * (-len(x) % 4) for x in arrays)
    OUT.write_bytes(b"B3M1" + struct.pack("<I", len(js)) + js + body)
    print(f"wrote {OUT} {OUT.stat().st_size / 1024:.0f} KB: {len(P)} vertices, {len(tris)} triangles, "
          f"groups {[(REGIONS[r], c // 3) for _, c, r in groups]}")


if __name__ == "__main__":
    main()
