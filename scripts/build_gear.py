"""Model the players' gear in Blender and write it for the 3D view: webui/b3gear.bin.

Stage 1 of the graphics plan (reports/Cricket game graphics and engine choice.md): the batting helmet (a shell with
ear guards, a peak, padding inside and a steel grille), a six-panel cap, the umpire's wide-brimmed hat, the bat
(a willow blade with a spine, shoulders and toe, a splice and a ribbed rubber grip), the batting and keeping pads
(rounded canes, knee rolls, a lining and straps), the LED stumps and bails, and the batting gloves (skinned to the
body's hand bones, from webui/b3model.bin), in place of the shapes and paint webui/bat3d.js used before. Everything here is modelled from numbers in this file (no
downloaded model), so the result is the project's own.

Run it with Blender (5.x; the portable zip needs no install):

    blender --background --factory-startup --python scripts/build_gear.py

The models are in three.js's axes and metres (y up; on the head +z is the way the face looks, the origin at the
middle of the skull as webui/b3body.js headGroup gives it; the bat's origin at the hands with the blade down -y and
its face towards -z). Each piece is built as a surface from formulas, then Blender's modifiers give it thickness
(Solidify, which also lines the inside) and smooth curves (Subdivision Surface); the result is split by material
and written as one small binary file:

    "B3G1", uint32 header length, header (JSON, padded with spaces to 4 bytes), then for each part:
    positions int16 x3 (times the part's scale / 32767), normals int8 x3 (/127), uvs float32 x2 (only for the
    blade and the pads, in metres), for a skinned part (the gloves, the arm guards) the body's bones u8 x4 and
    weights u8 x4 (out of 255) per vertex and its nearest body vertex u16, indices uint16 (each block padded to 4
    bytes)

    header: {"parts": {name: {"n": vertices, "i": indices, "s": scale, "uv": bool, "o": [x, y, z], "pos": offset,
                               "nrm": offset, "tex": offset or null, "jw": offset or null, "nb": offset (skinned only),
                               "idx": offset}}}

"o" is where the part's origin sits in its frame (the helmet's and cap's are the middle of the head ellipsoid the
view fits them to, B3BODY.headFit, so it can scale them about that point).
"""
from __future__ import annotations

import json
import math
import struct
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "webui" / "b3gear.bin"

TAU = math.tau


def smoothstep(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def interp(pts, x):
    """a smooth (cosine) curve through (x, y) points; flat beyond the ends"""
    if x <= pts[0][0]:
        return pts[0][1]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x <= x1:
            t = (1 - math.cos(math.pi * (x - x0) / (x1 - x0))) / 2
            return y0 + (y1 - y0) * t
    return pts[-1][1]


def new_obj(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob


def surface(name, P, nu, nv, wrap=True, pole=None):
    """a surface from P(i, j) over columns i (round, when wrap) and rows j = 0..nv; pole: a point joined to row 0"""
    bm = bmesh.new()
    cols = nu if wrap else nu + 1
    V = [[bm.verts.new(P(i, j)) for j in range(nv + 1)] for i in range(cols)]
    for i in range(nu):
        a, b = V[i], V[(i + 1) % cols]
        for j in range(nv):
            bm.faces.new((a[j], a[j + 1], b[j + 1], b[j]))
    if pole is not None:
        p = bm.verts.new(pole)
        for i in range(nu):
            bm.faces.new((p, V[i][0], V[(i + 1) % cols][0]))
    return new_obj(name, bm)


def outward(ob, centre):
    """turn the faces to face away from centre (Solidify thickens along the normals)"""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    c = Vector(centre)
    if sum((f.calc_center_median() - c).dot(f.normal) for f in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()


def solidify(ob, t, offset=1.0, inner=0, rim=0):
    m = ob.modifiers.new("solid", "SOLIDIFY")
    m.thickness, m.offset, m.use_rim, m.use_even_offset = t, offset, True, True
    m.material_offset, m.material_offset_rim = inner, rim
    return m


def subsurf(ob, levels=1):
    m = ob.modifiers.new("sub", "SUBSURF")
    m.levels = m.render_levels = levels
    return m


def mats(ob, n):
    for k in range(n):
        ob.data.materials.append(bpy.data.materials.get(f"m{k}") or bpy.data.materials.new(f"m{k}"))


def tube(name, pts, r, closed=False):
    """a round bar along points (a steel grille's bars)"""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution, cu.use_fill_caps = "3D", r, 2, True
    sp = cu.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for p, q in zip(sp.points, pts):
        p.co = (*q, 1)
    sp.use_cyclic_u = closed
    ob = bpy.data.objects.new(name, cu)
    bpy.context.collection.objects.link(ob)
    return ob


# ------------------------------------------------------------------ the helmet
# the shell's inside is the head ellipsoid the view fits it to (bat3d.js: 0.118 x (0.93, 0.92, 1) about
# (0, 0.005, -0.008)); above its middle the shell follows it, below it hangs straight down at the sides and back
# (the ear guards and the back of the neck), tapering in a little
HC = Vector((0, 0.005, -0.008))
# (1.5% bigger: Subdivision Surface pulls a surface in a little, and the inside must clear the head)
HR = Vector((0.118 * 0.93, 0.118 * 0.92, 0.118)) * 1.015
# how far down the shell comes all round, by the angle from the front (0) round to the back (pi): just above the
# eyes at the front, down to the jaw over the ears, to the nape behind
EDGE = [(0.0, 0.034), (0.45, 0.03), (0.78, -0.01), (1.12, -0.098), (1.9, -0.1), (2.2, -0.05), (2.6, -0.062), (math.pi, -0.066)]


def shell_point(phi, u):
    a = abs(math.atan2(math.sin(phi), math.cos(phi)))
    yb = interp(EDGE, a)
    if yb >= HC.y:
        end = math.acos(max(-1.0, min(1.0, (yb - HC.y) / HR.y)))
    else:
        end = math.pi / 2 + (HC.y - yb) / HR.y
    return shell_at(phi, u * end)


def shell_at(phi, th):
    """the shell's inside at an angle round (0 the front) and down from the top (past pi/2, the skirt)"""
    a = abs(math.atan2(math.sin(phi), math.cos(phi)))
    if th <= math.pi / 2:
        y = HC.y + HR.y * math.cos(th)
        s = math.sin(th)
    else:                                    # the skirt: straight down, tapering in
        d = (th - math.pi / 2) * HR.y
        y = HC.y - d
        s = 1 - 0.1 * (d / 0.1) ** 2
        # the ear guards stand out from the ears
        s += 0.06 * smoothstep(1.15, 1.45, a) * (1 - smoothstep(1.95, 2.25, a)) * smoothstep(0.0, 0.05, d)
    x, z = HR.x * s * math.sin(phi), HR.z * s * math.cos(phi)
    # a raised ridge from front to back over the crown, as moulded shells have
    if th < math.pi / 2:
        ridge = 1 + 0.03 * math.exp(-(x / 0.02) ** 2) * math.sin(th * 2) ** 0.5
        x, y, z = x, HC.y + (y - HC.y) * ridge, z * (1 + 0.012 * math.exp(-(x / 0.02) ** 2))
    return Vector((x, y, z + HC.z))


def helmet():
    nu, nv = 40, 12
    sh = surface("shell", lambda i, j: shell_point(TAU * i / nu, (j + 1) / (nv + 1)), nu, nv,
                 pole=HC + Vector((0, HR.y * 1.03, 0)))
    outward(sh, HC)
    mats(sh, 2)                              # 0 the shell, 1 the padding inside and round the edge
    solidify(sh, 0.008, inner=1, rim=1)
    subsurf(sh, 1)
    # the peak over the eyes: out from the shell at the height of its front edge, sloping down and curving down at
    # its sides
    n, w0 = 28, 1.0
    th0 = math.acos((EDGE[0][1] - HC.y) / HR.y)
    def peak(i, j):
        phi = -w0 + 2 * w0 * i / n
        base = shell_at(phi, th0)
        base += Vector((math.sin(phi), 0, math.cos(phi))) * 0.006
        f = max(0.0, 1 - (phi / w0) ** 2)
        w = 0.058 * f ** 0.6 + 0.004
        s = j / 3
        return base + Vector((math.sin(phi) * w * s, -s * (0.3 * w) - 0.012 * (phi / w0) ** 2 * s, math.cos(phi) * w * s))
    pk = surface("peak", peak, n, 3, wrap=False)
    outward(pk, HC + Vector((0, 0.2, 0)))
    mats(pk, 2)
    solidify(pk, 0.0045, offset=0, rim=0)
    subsurf(pk, 1)
    # the grille: three bars round in front of the face (eyes, mouth, chin), three bars down them, and one down
    # each side into the ear guards
    bars = []
    def arc(y, r, a0, a1, n=24):
        return [(0.75 * r * math.sin(a), y, -0.02 + r * math.cos(a)) for a in (a0 + (a1 - a0) * k / n for k in range(n + 1))]
    rows = [(-0.045, 0.15), (-0.085, 0.145), (-0.12, 0.13)]
    for y, r in rows:
        bars.append(arc(y, r, -1.45, 1.45))
    for a in (-0.45, 0.0, 0.45):
        bars.append([(0.75 * r * math.sin(a), y, -0.02 + r * math.cos(a)) for y, r in rows])
    for s in (1, -1):
        top = arc(*rows[0], s * 1.45, s * 1.45, 1)[0]
        bot = arc(*rows[2], s * 1.45, s * 1.45, 1)[0]
        bars.append([bot, top])
    gr = [tube(f"bar{k}", b, 0.0042) for k, b in enumerate(bars)]
    return {"helmet": [(sh, 0, "helmet"), (sh, 1, "helmet_pad"), (pk, 0, "helmet"), (pk, 1, "helmet")]
            + [(g, 0, "helmet_grille") for g in gr]}, HC


# ------------------------------------------------------------------ the cap
CC = Vector((0, -0.003, -0.01))
CR = Vector((0.106 * 0.94, 0.106 * 0.94, 0.106 * 1.07))
CTILT = Matrix.Rotation(-0.1, 4, "X")


def crown_point(phi, th):
    # six panels: the cloth dips a little along each seam
    seam = min(abs(math.atan2(math.sin(phi - k * TAU / 6), math.cos(phi - k * TAU / 6))) for k in range(6))
    dip = 1 - 0.012 * math.exp(-(seam * math.sin(th) / 0.025) ** 2) * smoothstep(0.1, 0.4, th)
    p = Vector((CR.x * math.sin(th) * math.sin(phi), CR.y * math.cos(th), CR.z * math.sin(th) * math.cos(phi))) * dip
    return CTILT @ p


def crown_end(phi):
    """how far down the crown comes: to the forehead at the front, lower round the back of the head"""
    return math.pi / 2 + 0.05 - 0.17 * math.cos(phi / 2) ** 2


def cap():
    nu, nv = 60, 16                          # fine enough without Subdivision Surface (which, round the crown's
    cr = surface("crown", lambda i, j: crown_point(TAU * i / nu, crown_end(TAU * i / nu) * (j + 1) / (nv + 1)), nu, nv,
                 pole=CTILT @ Vector((0, CR.y, 0)))
    outward(cr, (0, 0, 0))
    mats(cr, 2)
    solidify(cr, 0.003, inner=1, rim=1)      # top point, gave slightly different triangles from build to build)
    # the button on top
    def button(i, j):
        a, t = TAU * i / 12, (j + 1) / 4 * math.pi / 2
        return CTILT @ Vector((0.008 * math.sin(t) * math.sin(a), CR.y + 0.0025 + 0.0036 * math.cos(t), 0.008 * math.sin(t) * math.cos(a)))
    bt = surface("button", button, 12, 3, pole=CTILT @ Vector((0, CR.y + 0.0061, 0)))
    outward(bt, CTILT @ Vector((0, CR.y, 0)))
    # the bill: out from the crown's front edge, sloping down, its sides curving down
    n, w0 = 28, 1.2
    def bill(i, j):
        phi = -w0 + 2 * w0 * i / n
        base = crown_point(phi, crown_end(phi))
        f = max(0.0, 1 - (phi / w0) ** 2)
        w = 0.066 * f ** 0.55 + 0.003
        s = j / 3
        return base + Vector((math.sin(phi) * w * s, -s * (0.15 * w + 0.02 * (phi / w0) ** 2), math.cos(phi) * w * s))
    bl = surface("bill", bill, n, 3, wrap=False)
    outward(bl, (0, 0.2, 0))
    mats(bl, 2)
    solidify(bl, 0.005, offset=0, inner=1, rim=0)
    subsurf(bl, 1)
    return {"cap": [(cr, 0, "cap"), (cr, 1, "cap_in"), (bt, 0, "cap"), (bl, 0, "cap"), (bl, 1, "cap_in")]}, CC


# ------------------------------------------------------------------ the umpire's hat
def hat():
    y0, y1 = 0.02, 0.1                     # the crown from the brim up
    rx, rz = 0.104, 0.104 * 1.06
    tilt = Matrix.Translation((0, 0, -0.005)) @ Matrix.Rotation(0.05, 4, "X")
    nu = 40
    def crown(i, j):
        phi = TAU * i / nu
        if j <= 4:                            # the sides, narrowing upwards
            t = j / 4
            y, k = y0 + (y1 - y0) * t, 1 - 0.1 * t ** 1.5
        else:                                 # the top: rounding over, with a crease along the middle
            t = (j - 4) / 5
            y = y1 + 0.018 * math.sin(t * math.pi / 2) - 0.012 * t ** 2 * math.exp(-(math.sin(phi) / 0.35) ** 2)
            k = 0.9 * math.cos(t * math.pi / 2 * 0.98)
        return tilt @ Vector((rx * k * math.sin(phi), y, rz * k * math.cos(phi)))
    cw = surface("hcrown", crown, nu, 9, pole=tilt @ Vector((0, y1 + 0.007, 0)))
    outward(cw, tilt @ Vector((0, 0.06, 0)))
    mats(cw, 1)
    solidify(cw, 0.003)
    subsurf(cw, 1)
    def brim(i, j):
        phi = TAU * i / (2 * nu)
        s = j / 6
        r = 1 + s * (0.19 / 0.104 - 1)
        y = y0 - 0.022 * s ** 2 - 0.004 * math.sin(s * math.pi) * (1 + math.cos(2 * phi))
        return tilt @ Vector((rx * r * math.sin(phi), y, rz * r * math.cos(phi) * (1 - 0.04 * s)))
    bm_ = surface("brim", brim, nu * 2, 6)
    outward(bm_, tilt @ Vector((0, 0.3, 0)))
    mats(bm_, 1)
    solidify(bm_, 0.004, offset=0)
    def band(i, j):
        phi = TAU * i / nu
        y = y0 + 0.004 + 0.02 * j
        k = (1 - 0.1 * ((y - y0) / (y1 - y0)) ** 1.5) * 1.035   # just outside the crown's cloth
        return tilt @ Vector((rx * k * math.sin(phi), y, rz * k * math.cos(phi)))
    bd = surface("band", band, nu, 1)
    outward(bd, tilt @ Vector((0, 0.03, 0)))
    mats(bd, 1)
    solidify(bd, 0.0015, offset=1)
    return {"hat": [(cw, 0, "hat"), (bm_, 0, "hat"), (bd, 0, "hat_band")]}, Vector((0, 0, 0))


# ------------------------------------------------------------------ the bat
# the blade 10.8 cm wide (the Laws' limit), 55 cm from the shoulders to the toe; its face (towards -z) almost flat,
# its back a ridge (the spine) falling to the edges, thickest at the middle (the "sweet spot"), thinner at the toe and
# the shoulders, which slope round into the handle. The bats' shapes (engine/look.py GEAR "blade"): where the middle
# is and how thick the edges and the spine are. A modern bat has edges near the Laws' 4 cm.
W = 0.054
FACE = -0.02
TOE, SHOULDER = -0.756, -0.235
BLADES = {                                    # middle (m from the hands), edge and spine at it (m), how long a middle
    "std": (-0.6, 0.039, 0.064, 0.14),        # low-to-mid middle, big edges
    "low": (-0.66, 0.038, 0.064, 0.12),       # the middle near the toe: for driving on slow, low pitches
    "high": (-0.5, 0.037, 0.062, 0.15),       # a high middle: for back-foot play on bouncy pitches
    "classic": (-0.6, 0.029, 0.057, 0.16),    # an older shape: thinner edges, a gentler spine
}


def blade_profile(shape):
    """along the blade, from the toe up: (y, edge thickness, spine thickness)"""
    mid, e1, s1, w = BLADES[shape]
    rows = []
    for y in [-0.75, -0.72, -0.68, -0.64, -0.6, -0.56, -0.52, -0.47, -0.42, -0.36, -0.3, -0.265, SHOULDER]:
        k = math.exp(-((y - mid) / w) ** 2)
        toe = smoothstep(-0.75, -0.7, y)      # thinner right at the toe
        e = 0.024 + (e1 - 0.024) * k - 0.004 * (1 - toe)
        t = 0.033 + (s1 - 0.033) * k - 0.006 * (1 - toe)
        rows.append((y, e, t))
    return rows


def bat_blade(shape):
    # the cage: one ring per row (face, edge, back), smoothed by Subdivision Surface
    ring = []
    xs_face = [-W, -0.8 * W, -0.35 * W, 0.35 * W, 0.8 * W, W]
    ridge = 1.6 if shape == "classic" else 1.0     # how sharp the spine is
    for y, e, t in blade_profile(shape):
        cw = 1 - 0.12 * (1 - smoothstep(-0.756, -0.715, y))   # the toe's corners rounded off
        r = [Vector((x * cw, y, FACE + 0.002 * (1 - (x / W) ** 2))) for x in xs_face]
        r.append(Vector((W * 1.01 * cw, y, FACE + e * 0.55)))
        for x in [W, 0.75 * W, 0.35 * W, 0.0, -0.35 * W, -0.75 * W, -W]:
            u = abs(x) / W
            z = FACE + e + (t - e) * (1 - u ** ridge) ** 1.2 if u < 1 else FACE + e
            r.append(Vector((x * cw, y, z)))
        r.append(Vector((-W * 1.01 * cw, y, FACE + e * 0.55)))
        ring.append(r)
    bm = bmesh.new()
    rows = [[bm.verts.new(p) for p in r] for r in ring]
    n = len(rows[0])
    for a, b in zip(rows, rows[1:]):
        for k in range(n):
            bm.faces.new((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]))
    # the toe: rounded under, higher at the corners; the shoulders: two rings rounding in and up to the splice
    toe = [bm.verts.new(Vector((p.x * 0.9, TOE + 0.01 * (abs(p.x) / W) ** 3, FACE + (p.z - FACE) * 0.75))) for p in ring[0]]
    sh = []
    for f, dy, dz in [(0.86, 0.013, 0.85), (0.6, 0.024, 0.68)]:
        sh.append([bm.verts.new(Vector((p.x * f, SHOULDER + dy - 0.012 * (abs(p.x) / W) ** 2, FACE + (p.z - FACE) * dz)))
                   for p in ring[-1]])                          # (the face stays flat up to the splice)
    top = [bm.verts.new(Vector((p.x * 0.42, SHOULDER + 0.03, FACE + 0.002 + (p.z - FACE) * 0.58))) for p in ring[-1]]
    for k in range(n):
        bm.faces.new((toe[k], toe[(k + 1) % n], rows[0][(k + 1) % n], rows[0][k]))
    for lo, hi in zip([rows[-1]] + sh, sh + [top]):
        for k in range(n):
            bm.faces.new((lo[k], lo[(k + 1) % n], hi[(k + 1) % n], hi[k]))
    bm.faces.new(list(reversed(toe)))
    bm.faces.new(top)
    bl = new_obj("blade_" + shape, bm)
    outward(bl, (0, -0.48, FACE + 0.02))
    mats(bl, 1)
    subsurf(bl, 2)
    return bl


def bat():
    blades = [(bat_blade(k), 0, "bat_blade" if k == "std" else "bat_blade_" + k) for k in BLADES]
    # the handle: cane, oval (a little wider across the face), into the blade's shoulders; the grip's rubber over
    # most of it in fine rings, and rounded over at the top
    nu = 16
    def cane(i, j):
        a = TAU * i / nu
        y = -0.215 + 0.06 * j / 4
        f = smoothstep(-0.16, -0.215, y)
        return Vector((math.sin(a) * (0.0165 + 0.008 * f), y, FACE + 0.021 + math.cos(a) * (0.0145 + 0.003 * f)))
    cn = surface("cane", cane, nu, 4)
    outward(cn, (0, -0.18, FACE + 0.021))
    mats(cn, 1)
    rows_g = 72
    def grip(i, j):
        a = TAU * i / nu
        if j < rows_g:
            y = -0.17 + 0.255 * j / rows_g
            rib = 0.0007 * (0.5 + 0.5 * math.cos(TAU * j / 3))
            r = 0.0185 + rib
        else:                                 # the top: rounded over
            t = (j - rows_g + 1) / 4
            y = 0.085 + 0.008 * math.sin(t * math.pi / 2)
            r = 0.0185 * math.cos(t * math.pi / 2 * 0.95)
        return Vector((math.sin(a) * r, y, FACE + 0.021 + math.cos(a) * r * 0.9))
    gp = surface("grip", grip, nu, rows_g + 3, pole=Vector((0, 0.094, FACE + 0.021)))
    outward(gp, (0, -0.04, FACE + 0.021))
    mats(gp, 1)
    return {"bat": blades + [(cn, 0, "bat_cane"), (gp, 0, "bat_grip")]}, Vector((0, 0, 0))


# ------------------------------------------------------------------ the pads
# on the knee joint, as webui/bat3d.js padGeo has them (its -y down the shin, +z forward, rounded about a line 3 cm
# in front of the joint): a shell round the front and sides of the leg from the instep to above the knee, seven
# rounded canes down the shin, three rolls across the knee, wings at the sides, flared over the foot, lined inside,
# with three straps round the back. A keeper's is shorter.
def pad_point(keeper, th, y):
    y0, y1 = (-0.43, 0.1) if keeper else (-0.47, 0.17)
    knee = max(0.0, 1 - abs(y - 0.01) / 0.085)
    r = 0.074 + 0.012 * knee + (0.03 * ((-0.36 - y) / 0.11) ** 1.5 if y < -0.36 else 0) - (0.006 * (y - 0.1) / 0.07 if y > 0.1 else 0)
    edge = min(1.0, (y - y0) / 0.04, (y1 - y) / 0.05)
    top = max(0.0, (y - 0.06) / (y1 - 0.06))
    th *= 1 - 0.4 * top * top                 # the top flap narrower and rounded
    r -= 0.01 * top * top
    front = math.cos(th)
    def tube(f):                              # a rounded cane: highest in its middle, a groove where two meet
        d = abs(f - math.floor(f) - 0.5)
        return math.sqrt(max(0.0, 1 - (2 * d) ** 2))
    w = smoothstep(0.15, 0.35, knee)          # canes down the shin, rolls across the knee
    bump = (1 - w) * 0.008 * tube(th / 0.38) + w * 0.009 * tube((y + 0.075) / (0.17 / 3))
    rr = r + bump * max(0.0, front + 0.3) * max(0.0, edge) + 0.012 * max(0.0, -front)   # the wings stand off the leg
    return Vector((math.sin(th) * rr * 1.06, y, math.cos(th) * rr * 0.86 + 0.03))


def pad_rows(keeper):
    """heights down the pad: close together over the knee rolls, wider apart down the shin"""
    y0, y1 = (-0.43, 0.1) if keeper else (-0.47, 0.17)
    ys, y = [y0], y0
    while y < y1:
        y = min(y1, y + (0.0075 if -0.085 < y < 0.105 else 0.02))
        ys.append(y)
    return ys


def pad_uv(v):
    """round the leg and down it, in metres (the leather's grain: bat3d.js relief('pad'))"""
    return (math.atan2(v[0] / 1.06, (v[2] - 0.03) / 0.86) * 0.08, v[1])


def pad(keeper):
    name = "kpad" if keeper else "pad"
    ys, nt = pad_rows(keeper), 64
    sh = surface(name, lambda i, j: pad_point(keeper, -2.0 + 4.0 * i / nt, ys[j]), nt, len(ys) - 1, wrap=False)
    outward(sh, (0, -0.15, 0.03))
    mats(sh, 2)                               # 0 the leather, 1 the lining inside and round the edge
    solidify(sh, 0.012, offset=0, inner=1, rim=1)
    groups = [(sh, 0, name), (sh, 1, name + "_in")]
    if not keeper:
        straps = []
        for k, y in enumerate((-0.38, -0.2, 0.05)):
            e = pad_point(False, 2.0, y)          # from the pad's edge, round behind the calf, to its other edge
            n = 20
            def strap(i, j, e=e, y=y):
                a = 2.0 + (TAU - 4.0) * i / n
                back = math.sin(math.pi * i / n)
                rx = abs(e.x) / math.sin(2.0) * (1 - 0.08 * back)
                rz = 0.068 if y < 0 else 0.078
                return Vector((math.sin(a) * rx, y - 0.014 + 0.028 * j, 0.03 + math.cos(a) * (rz * back + abs(e.z - 0.03) / abs(math.cos(2.0)) * (1 - back))))
            st = surface(f"strap{k}", strap, n, 1, wrap=False)
            outward(st, (0, y, 0.03))
            mats(st, 1)
            solidify(st, 0.003, offset=1)
            straps.append((st, 0, "pad_straps"))
        groups += straps
    return groups


def pads():
    return {"pads": pad(False) + pad(True)}, Vector((0, 0, 0))


# ------------------------------------------------------------------ the stumps and bails
# LED stumps (webui/bat3d.js stumpSet): 71.1 cm out of the ground, 3.8 cm across, the top 20 cm a frosted part that
# holds the lights, domed on top; the bails 10.95 cm long, a barrel between two collars and spigots
STUMP_H, LED_TOP, SR = 0.711, 0.2, 0.019


def lathe(name, prof, nu=24):
    """a round shape about y from (radius, height) pairs; a radius of 0 at either end closes it"""
    bm = bmesh.new()
    rows = []
    for r, y in prof:
        if r == 0:
            rows.append([bm.verts.new((0, y, 0))])
        else:
            rows.append([bm.verts.new((math.sin(TAU * i / nu) * r, y, math.cos(TAU * i / nu) * r)) for i in range(nu)])
    for a, b in zip(rows, rows[1:]):
        if len(a) == 1:
            for i in range(nu):
                bm.faces.new((a[0], b[(i + 1) % nu], b[i]))
        elif len(b) == 1:
            for i in range(nu):
                bm.faces.new((a[i], a[(i + 1) % nu], b[0]))
        else:
            for i in range(nu):
                bm.faces.new((a[i], a[(i + 1) % nu], b[(i + 1) % nu], b[i]))
    ob = new_obj(name, bm)
    outward(ob, (0, sum(y for _, y in prof) / len(prof), 0))
    mats(ob, 1)
    return ob


def stumps():
    lo = STUMP_H - LED_TOP
    body = lathe("stump", [(SR, -0.02), (SR, lo - 0.0025), (SR - 0.0012, lo)])
    top = lathe("stump_top", [(SR - 0.0012, lo), (SR, lo + 0.0025), (SR, STUMP_H - 0.008), (SR * 0.86, STUMP_H - 0.002),
                              (SR * 0.45, STUMP_H), (0, STUMP_H + 0.0003)])
    half = [(0, -0.0548), (0.0042, -0.0545), (0.0056, -0.053), (0.0056, -0.043), (0.0082, -0.0415), (0.0086, -0.039),
            (0.0092, -0.036), (0.0108, -0.029), (0.0116, -0.015), (0.0118, 0)]
    bail = lathe("bail", half + [(r, -y) for r, y in reversed(half[:-1])], 20)
    return {"stumps": [(body, 0, "stump"), (top, 0, "stump_top"), (bail, 0, "bail")]}, Vector((0, 0, 0))


# ------------------------------------------------------------------ the batting gloves
# Fitted to the body (webui/b3model.bin, scripts/build_body.py), not to a head or a joint: the glove is the body's
# own hands made a padded shell, skinned to the same bones (each vertex keeps the hand's bone weights, carried
# through the Subdivision Surface by vertex groups), so the fingers bend with the grip (b3body.js: grip) and there
# is no seam at a knuckle. Over that hand, pushed out along its normals: 2.5 mm everywhere (leather over a palm);
# on the backs of the fingers and thumb a padded roll on each section, highest in its middle and down to a groove
# at each joint (where a glove bends); a thinner pad over the back of the hand. A cuff round the wrist, in the
# team's colour with a white band, lined inside, skinned like the skin under it. The palm side is its own part
# (a grey leather), as the painted glove had it (bat3d.js: GLOVE_FS).
# The keeper's gloves (kglove...) are made the same way, thicker all over (a mitt: the padding of neighbouring
# fingers meets), with lower rolls, a thick pad on the back of the hand and a padded palm, and a web of leather
# between the thumb and the index finger, skinned to both.
BODY = ROOT / "webui" / "b3model.bin"
BACK = {"l": Vector((0.747, 0.665, -0.007)).normalized(), "r": Vector((-0.747, 0.665, -0.007)).normalized()}
DIGITS = ("thumb", "index", "middle", "ring", "pinky")
GLOVE_SUB = 0                                 # Subdivision levels on the hand (1 is four times the triangles)
TIP = 0.026                                   # the last section's length past its joint (the fingertip)
# the padding (m): everywhere, at the bottom of a finger roll and its height, the back of the hand, the palm side
PADDING = {"glove": dict(base=0.0025, roll=0.0035, rise=0.005, back=0.0045, palm=0.0),
           "kglove": dict(base=0.005, roll=0.005, rise=0.003, back=0.008, palm=0.003)}


def body_file():
    """the body's base mesh, bone weights, hand triangles and bones at rest (b3model.bin, as b3body.js reads it)"""
    import numpy as np
    b = BODY.read_bytes()
    n = struct.unpack("<I", b[4:8])[0]
    H = json.loads(b[8:8 + n])
    off, arr = 8 + n, []
    for sz in H["sizes"][:6]:
        arr.append(b[off:off + sz])
        off += sz + (-sz % 4)
    lo, sc = np.array(H["box"][0]), np.array(H["box"][1])
    P = lo + (np.frombuffer(arr[0], np.int16).reshape(-1, 3).astype(float) + 32767) * sc
    J = np.frombuffer(arr[3], np.uint8).reshape(-1, 4)
    W = np.frombuffer(arr[4], np.uint8).reshape(-1, 4) / 255.0
    ix = np.frombuffer(arr[5], np.uint16).reshape(-1, 3)
    hand = H["regions"].index("hand")
    tris = np.concatenate([ix[s // 3:(s + c) // 3] for s, c, r in H["groups"] if r == hand])
    names = [x["name"] for x in H["bones"]]
    bind = [Matrix([[H["ibm"][16 * i + 4 * c + r] for c in range(4)] for r in range(4)]).inverted() for i in range(len(names))]
    return P, J, W, tris, names, bind


def skin_groups(ob, names):
    for nm in names:                          # a vertex group per bone, in the body's order: group index = bone index
        ob.vertex_groups.new(name=nm)


def glove_hands(P, J, W, tris, names):
    bm = bmesh.new()
    dl = bm.verts.layers.deform.verify()
    used = sorted({int(v) for t in tris for v in t})
    at = {}
    for v in used:
        bv = at[v] = bm.verts.new(tuple(P[v]))
        for j, w in zip(J[v], W[v]):
            if w > 0:
                bv[dl][int(j)] = float(w)
    for t in tris:
        try:
            bm.faces.new([at[int(v)] for v in t])
        except ValueError:                    # a doubled face
            pass
    # the body file splits a vertex where its picture has a seam (one copy per side, the same place and weights):
    # joined again, or each copy would be pushed out along its own normal and the glove would open along the seam
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    ob = new_obj("glove_src", bm)
    skin_groups(ob, names)
    if GLOVE_SUB:
        subsurf(ob, GLOVE_SUB)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    out = bpy.data.objects.new("glove", me)
    bpy.context.collection.objects.link(out)
    skin_groups(out, names)
    bpy.data.objects.remove(ob)
    return out


def glove_pad(ob, names, bind, k):
    """push the hand out (k: PADDING's): the leather, the rolls on the backs of the fingers and thumb, the pad on
    the back of the hand, the palm's; and each face to the back (m0) or the palm (m1)"""
    heads = {nm: bind[i].to_translation() for i, nm in enumerate(names)}
    frame = {}
    for i, nm in enumerate(names):
        m = bind[i].to_3x3()
        y, z = m.col[1].normalized(), m.col[2].normalized()
        d = nm.split("_")
        if d[0] in DIGITS:
            nxt = f"{d[0]}_0{int(d[1]) + 1}_{d[2]}"
            ln = (heads[nxt] - heads[nm]).length if nxt in heads else TIP
            frame[i] = ("digit", heads[nm], y, -z, ln)
        elif d[0] == "hand":
            frame[i] = ("hand", heads[nm], y, BACK[d[1]], 0)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    dl = bm.verts.layers.deform.verify()
    bm.normal_update()
    moves = []
    for v in bm.verts:
        n, d, tot = v.normal, 0.0, 0.0
        for j, w in v[dl].items():
            tot += w
            f = frame.get(j)
            if f is None:                     # the forearm, at the wrist's edge: under the cuff
                d += w * k["base"]
                continue
            kind, h, y, back, ln = f
            if kind == "digit":
                u = min(1.0, max(0.0, (v.co - h).dot(y) / ln))
                roll = math.sin(math.pi * u) ** 0.6
                b = smoothstep(-0.15, 0.6, n.dot(back))
                d += w * (k["base"] + b * (k["roll"] + k["rise"] * roll) + (1 - b) * k["palm"])
            else:                             # the pads start past the wrist, so the glove goes inside its cuff there
                b = smoothstep(-0.2, 0.5, n.dot(back))
                t = smoothstep(0.01, 0.045, (v.co - h).dot(y))
                d += w * (k["base"] + t * (k["back"] * b + (1 - b) * k["palm"]))
        moves.append(n * (d / max(tot, 1e-6)))
    for v, m in zip(bm.verts, moves):
        v.co += m
    bm.normal_update()
    for f in bm.faces:
        side = "l" if f.calc_center_median().x > 0 else "r"
        f.material_index = 1 if f.normal.dot(BACK[side]) < -0.35 else 0
    bm.to_mesh(ob.data)
    bm.free()
    mats(ob, 2)


def glove_web(side, names, bind):
    """the keeper's web: leather between the thumb (its middle and last sections) and the index finger (its first
    two), level with the bones (the backs of the thumb and finger, so it fills the gap between them seen from
    above) and sagging a little towards the palm; each vertex skinned to the thumb's
    bone and the finger's at its place, blended across"""
    at = lambda nm: bind[names.index(f"{nm}_{side}")]
    pos = lambda nm: at(nm).to_translation()
    palm = -BACK[side]
    t_tip = pos("thumb_03") + at("thumb_03").to_3x3().col[1].normalized() * TIP * 0.5
    thumb = [pos("thumb_02"), pos("thumb_03"), t_tip]          # the thumb's inner edge, root to tip
    index = [pos("index_01"), pos("index_02"), pos("index_03")]
    nu, nv = 6, 4

    def along(line, u):                       # a point on the 3-point line at u in 0..1
        a = min(1.0, u * 2)
        return line[0].lerp(line[1], a) if u <= 0.5 else line[1].lerp(line[2], (u - 0.5) * 2)

    def pt(i, j):
        u, v = 0.15 + 0.7 * i / nu, j / nv                     # not to the tips: the web stops short
        p = along(thumb, u).lerp(along(index, u * 0.8), v)
        return tuple(p + palm * (0.001 + 0.004 * math.sin(math.pi * v)))
    ob = surface("kglove_web_" + side, pt, nu, nv, wrap=False)
    mats(ob, 1)
    skin_groups(ob, names)
    for i in range(nu + 1):                                    # surface() makes the vertices column by column
        u = 0.15 + 0.7 * i / nu
        tb, ib = ("thumb_02" if u < 0.5 else "thumb_03"), ("index_01" if u * 0.8 < 0.5 else "index_02")
        for j in range(nv + 1):
            k, v = i * (nv + 1) + j, j / nv
            ob.vertex_groups[names.index(f"{tb}_{side}")].add([k], 1 - v + 1e-3, "REPLACE")
            ob.vertex_groups[names.index(f"{ib}_{side}")].add([k], v + 1e-3, "REPLACE")
    solidify(ob, 0.003, offset=0)
    subsurf(ob, 1)
    return ob


def glove_cuff(side, P, J, W, names, bind, out=0.008, tag="glove"):
    """the cuff: a tube round the end of the forearm, on the forearm's axis from 8 cm up it to just past the wrist,
    fitted row by row round the body there (8 mm out, never narrower towards the elbow: a cuff flares), a little
    squarer than an ellipse and rolled in at its ends; skinned like the body's nearest vertex"""
    import numpy as np
    w0 = bind[names.index("hand_" + side)].to_translation()            # the wrist
    ax = bind[names.index("lowerarm_" + side)].to_3x3().col[1].normalized()
    a1 = (BACK[side] - ax * BACK[side].dot(ax)).normalized()
    a2 = ax.cross(a1)
    R = (P - np.array(w0)) @ np.array([a1, a2, ax]).T     # each body vertex: (back, across, along the forearm)
    mine = (P[:, 0] > 0) if side == "l" else (P[:, 0] < 0)
    near = mine & (np.hypot(R[:, 0], R[:, 1]) < 0.06) & (R[:, 2] > -0.095) & (R[:, 2] < 0.025)
    rows = [-0.078, -0.074, -0.065, -0.05, -0.035, -0.02, -0.01, -0.006, 0.0, 0.003, 0.006, 0.009]
    fit = []
    for s in rows:
        m = near & (np.abs(R[:, 2] - s) < 0.012)
        lo, hi = R[m, :2].min(0), R[m, :2].max(0)
        fit.append([(lo + hi) / 2, (hi - lo) / 2 + out])
    for j in range(len(rows) - 2, -1, -1):                 # towards the elbow, never narrower
        fit[j][1] = np.maximum(fit[j][1], fit[j + 1][1])
    nu = 20

    def pt(i, j):
        th, (c, e) = TAU * i / nu, fit[j]
        cs, sn = math.cos(th), math.sin(th)
        r = (abs(cs) ** 2.6 + abs(sn) ** 2.6) ** (-1 / 2.6)     # a rounded box, a little squarer than an ellipse
        r *= 0.97 if j in (0, len(rows) - 1) else 1.0           # rolled in at the ends
        return tuple(w0 + a1 * (c[0] + e[0] * r * cs) + a2 * (c[1] + e[1] * r * sn) + ax * rows[j])
    ob = surface(f"{tag}_cuff_{side}", pt, nu, len(rows) - 1)
    outward(ob, w0 - ax * 0.03)
    mats(ob, 5)                               # 0 the cuff, 1 its lining, 3 the band (4 the band's lining)
    for p in ob.data.polygons:                            # the white band, the last centimetre before the wrist
        p.material_index = 3 if -0.011 < (p.center - w0).dot(ax) < -0.001 else 0
    skin_groups(ob, names)
    sel = np.flatnonzero(near)
    for v in ob.data.vertices:
        k = sel[np.argmin(((P[sel] - np.array(v.co)) ** 2).sum(1))]
        for j, w in zip(J[k], W[k]):
            if w > 0:
                ob.vertex_groups[int(j)].add([v.index], float(w), "REPLACE")
    solidify(ob, 0.004, offset=-1, inner=1, rim=1)
    subsurf(ob, 1)
    return ob


def body_file_tris():
    """all the body file's triangles (vertex indices)"""
    import numpy as np
    b = BODY.read_bytes()
    n = struct.unpack("<I", b[4:8])[0]
    H = json.loads(b[8:8 + n])
    off = 8 + n
    for sz in H["sizes"][:5]:
        off += sz + (-sz % 4)
    return np.frombuffer(b[off:off + H["sizes"][5]], np.uint16).reshape(-1, 3).astype(int)


def arm_guard(side, P, J, W, names, bind):
    """a forearm guard: a moulded plate over the back of the forearm (the side towards the bowler on a batter's
    front arm), from the glove's cuff most of the way to the elbow, 7 mm out from the skin, wrapping 220 degrees
    round it; and two straps round the arm. Fitted row by row like the cuff; skinned like the nearest body vertex."""
    import numpy as np
    w0 = bind[names.index("hand_" + side)].to_translation()            # the wrist
    e0 = bind[names.index("lowerarm_" + side)].to_translation()        # the elbow
    ax = (w0 - e0).normalized()
    a1 = (BACK[side] - ax * BACK[side].dot(ax)).normalized()
    a2 = ax.cross(a1)
    R = (P - np.array(w0)) @ np.array([a1, a2, ax]).T
    mine = (P[:, 0] > 0) if side == "l" else (P[:, 0] < 0)
    ln = (w0 - e0).length
    near = mine & (np.hypot(R[:, 0], R[:, 1]) < 0.07) & (R[:, 2] > -ln) & (R[:, 2] < -0.05)
    end = -(ln - 0.05)
    rows = [-0.082 + (end + 0.082) * t for t in (0, 0.03, 0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 0.96, 1)]
    # each row fitted by angle round the forearm's middle line: the body is coarse there (a dozen vertices to a
    # 2 cm slice), so its triangles are sampled (21 points each), the middle is a straight line fitted along the
    # arm, and at each of 72 angles the row takes the farthest point within 12 degrees and 8 mm of it (an empty
    # angle from its neighbours): a box or an ellipse would cut the corners of its flattened, turned section
    tri = body_file_tris()
    T3 = P[tri]                                                        # (triangles, 3, 3)
    cen = T3.mean(1)
    Rc = (cen - np.array(w0)) @ np.array([a1, a2, ax]).T
    keep = ((cen[:, 0] > 0) if side == "l" else (cen[:, 0] < 0)) & (np.hypot(Rc[:, 0], Rc[:, 1]) < 0.07)         & (Rc[:, 2] > -ln) & (Rc[:, 2] < -0.04)
    bary = np.array([(i / 5, j / 5, 1 - i / 5 - j / 5) for i in range(6) for j in range(6 - i)])
    S = np.einsum("kb,tbx->tkx", bary, T3[keep]).reshape(-1, 3)
    RS = (S - np.array(w0)) @ np.array([a1, a2, ax]).T
    cz = [(RS[np.abs(RS[:, 2] - z) < 0.01, :2].min(0) + RS[np.abs(RS[:, 2] - z) < 0.01, :2].max(0)) / 2 for z in rows]
    line = np.polyfit(rows, np.array(cz), 1)                           # the middle: x and y, each straight in z
    th = np.linspace(-math.pi, math.pi, 72, endpoint=False)
    fit = []
    for z in rows:
        c = line[0] * z + line[1]
        m = np.abs(RS[:, 2] - z) < 0.008
        d = RS[m, :2] - c
        ang, rad = np.arctan2(d[:, 1], d[:, 0]), np.hypot(d[:, 0], d[:, 1])
        diff = np.abs((ang[None, :] - th[:, None] + math.pi) % TAU - math.pi)
        r = np.where(diff < math.radians(12), rad[None, :], 0).max(1)
        ok = r > 0
        if not ok.all():                                               # an empty angle: from its neighbours
            r = np.interp(th, np.concatenate([th[ok] - TAU, th[ok], th[ok] + TAU]), np.tile(r[ok], 3))
        fit.append((c, th, r))

    def ring(j, t, out):
        c, th, r = fit[j]
        k = (t + math.pi) / TAU * len(th)
        i0 = int(math.floor(k)) % len(th)
        rr = r[i0] + (r[(i0 + 1) % len(th)] - r[i0]) * (k - math.floor(k)) + out
        return w0 + a1 * (c[0] + rr * math.cos(t)) + a2 * (c[1] + rr * math.sin(t)) + ax * rows[j]
    span, nu = math.radians(220), 16

    def plate(i, j):
        th = -span / 2 + span * i / nu
        edge = j in (0, len(rows) - 1) or i in (0, nu)
        return tuple(ring(j, th, 0.0055 if edge else 0.007))          # the edges turned in towards the arm
    pl = surface(f"arm_guard_{side}", plate, nu, len(rows) - 1, wrap=False)
    outward(pl, w0 + ax * (end / 2))
    mats(pl, 1)
    solidify(pl, 0.004, offset=-1)
    subsurf(pl, 1)
    straps = []
    for z in (0.25, 0.85):                                             # 2.5 cm wide, round the whole arm
        j0 = min(range(len(rows)), key=lambda j: abs(rows[j] - (rows[0] + (end - rows[0]) * z)))

        def band(i, j, j0=j0):
            th = TAU * i / 24
            zz = rows[j0] + (0.0125 if j else -0.0125)
            p = ring(j0, th, 0.0035)
            return tuple(p + ax * (zz - rows[j0]))
        st = surface(f"arm_guard_strap_{side}{z}", band, 24, 1)
        outward(st, w0 + ax * rows[j0])
        mats(st, 1)
        solidify(st, 0.002, offset=-1)
        straps.append(st)
    sel = np.flatnonzero(near)
    for ob in [pl] + straps:
        skin_groups(ob, names)
        for v in ob.data.vertices:
            k = sel[np.argmin(((P[sel] - np.array(v.co)) ** 2).sum(1))]
            for j, w in zip(J[k], W[k]):
                if w > 0:
                    ob.vertex_groups[int(j)].add([v.index], float(w), "REPLACE")
    return [(pl, 0, "arm_guard_" + side)] + [(st, 0, f"arm_guard_{side}_strap") for st in straps]


def arm_guards():
    P, J, W, tris, names, bind = body_file()
    return {"arm_guards": [g for side in "lr" for g in arm_guard(side, P, J, W, names, bind)]}, Vector((0, 0, 0))


def gloves():
    P, J, W, tris, names, bind = body_file()
    groups = []
    for tag, out in (("glove", 0.008), ("kglove", 0.011)):     # the batters', the keeper's
        hands = glove_hands(P, J, W, tris, names)
        glove_pad(hands, names, bind, PADDING[tag])
        groups += [(hands, 0, tag), (hands, 1, tag + "_palm")]
        for side in "lr":
            cf = glove_cuff(side, P, J, W, names, bind, out, tag)
            groups += [(cf, 0, tag + "_cuff"), (cf, 3, tag + "_band"), (cf, 1, tag + "_lining"), (cf, 4, tag + "_lining")]
            if tag == "kglove":
                groups.append((glove_web(side, names, bind), 0, "kglove_palm"))
    return {"gloves": groups}, Vector((0, 0, 0))


# ------------------------------------------------------------------ out
UVS = {"bat_blade": lambda v: (v[0], v[1]),   # the blade's picture: its UVs are the face's x and y in metres
       "pad": pad_uv, "kpad": pad_uv}
UVS.update({"bat_blade_" + k: UVS["bat_blade"] for k in BLADES if k != "std"})   # every shape of blade alike


def parts_of(groups):
    """each (object, material, part name) with its modifiers applied, as triangles with corner normals; the same
    part from several objects joined"""
    dg = bpy.context.evaluated_depsgraph_get()
    out: dict[str, dict] = {}
    for ob, mi, name in groups:
        ev = ob.evaluated_get(dg)
        me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
        skinned = len(ob.vertex_groups) > 0
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.triangulate(bm, faces=bm.faces, quad_method='FIXED', ngon_method='EAR_CLIP')   # the same every build
        bm.to_mesh(me)
        bm.free()
        for p in me.polygons:
            p.use_smooth = True
        if not skinned:                       # soft leather (the gloves): no hard edges, or a crease between two rolls
            me.set_sharp_from_angle(angle=math.radians(50))   # lights one thin triangle on its own
        P = out.setdefault(name, {"v": [], "n": [], "uv": [], "i": [], "jw": [] if skinned else None, "map": {}})
        for tri in me.loop_triangles:
            if tri.material_index != mi:
                continue
            for li, vi in zip(tri.loops, tri.vertices):
                co, nr = me.vertices[vi].co, me.corner_normals[li].vector
                key = (round(co.x, 5), round(co.y, 5), round(co.z, 5), round(nr.x, 2), round(nr.y, 2), round(nr.z, 2))
                k = P["map"].get(key)
                if k is None:
                    k = P["map"][key] = len(P["v"])
                    P["v"].append(tuple(co))
                    P["n"].append(tuple(nr))
                    if skinned:
                        P["jw"].append(top4(me.vertices[vi].groups))
                P["i"].append(k)
        bpy.data.meshes.remove(me)
    return out


def top4(groups):
    """a vertex's four strongest bones (group index = bone index) and their weights out of 255"""
    g = sorted(((x.weight, x.group) for x in groups if x.weight > 0), reverse=True)[:4]
    t = sum(w for w, _ in g) or 1.0
    w = [round(255 * w / t) for w, _ in g]
    if w:
        w[0] += 255 - sum(w)
    j = [k for _, k in g]
    return (j + [0] * 4)[:4], (w + [0] * 4)[:4]


def pad4(b: bytearray):
    while len(b) % 4:
        b.append(0)


def nearest_body(V):
    """each point's nearest vertex of the body file (bind pose), u16: the view moves a skinned part's vertex by as
    much as the player's shape keys move that body vertex, so a guard or glove stays out of a thicker arm"""
    import numpy as np
    P = body_file()[0]
    Q, out = np.array([tuple(v) for v in V]), []
    for i in range(0, len(Q), 512):
        d = ((Q[i:i + 512, None, :] - P[None, :, :]) ** 2).sum(2)
        out.append(d.argmin(1))
    nb = np.concatenate(out)
    assert nb.max() < 65536
    return [int(k) for k in nb]


def write(models):
    head, data = {"parts": {}}, bytearray()
    for parts, origin in models:
        for name, P in parts.items():
            V = [Vector(v) - origin for v in P["v"]]
            s = max(max(abs(c) for c in v) for v in V) * 1.0001
            uv = name in UVS
            rec = {"n": len(V), "i": len(P["i"]), "s": round(s, 6), "uv": uv, "o": [round(c, 5) for c in origin]}
            assert len(V) < 65536, name
            rec["pos"] = len(data)
            data += struct.pack(f"<{3 * len(V)}h", *(round(c / s * 32767) for v in V for c in v))
            pad4(data)
            rec["nrm"] = len(data)
            data += struct.pack(f"<{3 * len(V)}b", *(max(-127, min(127, round(c * 127))) for n in P["n"] for c in n))
            pad4(data)
            rec["tex"] = None
            if uv:
                rec["tex"] = len(data)
                data += struct.pack(f"<{2 * len(V)}f", *(c for v in P["v"] for c in UVS[name](v)))
            rec["jw"] = None
            if P.get("jw"):                   # skinned: the body's bones (b3model.bin's order) u8 x4, weights u8 x4
                rec["jw"] = len(data)
                data += bytes(x for j, w in P["jw"] for x in (*j, *w))
                rec["nb"] = len(data)             # and each vertex's nearest body vertex, u16 (nearest_body)
                data += struct.pack(f"<{len(V)}H", *nearest_body(P["v"]))
                pad4(data)
            rec["idx"] = len(data)
            data += struct.pack(f"<{len(P['i'])}H", *P["i"])
            pad4(data)
            head["parts"][name] = rec
    hj = bytearray(json.dumps(head, separators=(",", ":")).encode())
    while len(hj) % 4:                        # spaces, so the header still reads as JSON
        hj += b" "
    OUT.write_bytes(b"B3G1" + struct.pack("<I", len(hj)) + bytes(hj) + bytes(data))
    for name, r in head["parts"].items():
        print(f"  {name:14s} {r['n']:6d} vertices {r['i'] // 3:6d} triangles")
    print(f"wrote {OUT} ({OUT.stat().st_size // 1024} KB)")


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    models = []
    for make in (helmet, cap, hat, bat, pads, stumps, gloves, arm_guards):
        groups, origin = make()
        models.append((parts_of([g for gs in groups.values() for g in gs]), origin))
    write(models)
    if "--blend" in sys.argv:                 # keep the scene to look at in Blender
        bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "data" / "raw" / "gear.blend"))


main()
