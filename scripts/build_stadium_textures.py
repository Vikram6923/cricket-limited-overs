"""Bake the procedural tree crowns and match crowd into the two stadium atlases.
Run with numpy, OpenCV and Pillow. No third-party artwork or network access.
"""
from pathlib import Path
import math
import sys

import cv2
import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / "webui" / "b3tex"
SIDE = 512


def rgba(colour):
    return tuple(int(x) for x in colour) + (255,)


def tree(species):
    # World coordinates in texels. +Y down, +Z toward the pitch.
    rng = np.random.default_rng(103 + species)
    canvas = np.zeros((SIDE, SIDE, 4), np.uint8)
    rnd = rng.uniform

    def branch(p, q, w):
        u, v = np.rint(p[:2]).astype(int), np.rint(q[:2]).astype(int)
        cv2.line(canvas, u, v, (48, 41, 32, 255), max(1, int(w)))
        if w > 3:
            cv2.line(canvas, u - [int(w*.27), 0], v - [int(w*.27), 0], (98, 86, 68, 255), max(1, int(w*.26)))

    root = np.array([256., 515., 0.])
    fork = np.array([rnd(244, 266), 375., 0.])
    branch(root, fork, 26)
    crowns, limbs = [], []
    for i in range(23):
        angle = i * 2.4
        reach = rnd(.73, 1) if i < 16 else rnd(.1, .55)
        centre = np.array([256+reach*149*math.sin(angle), 88+reach**2*148+rnd(-12, 39),
                           reach*141*math.cos(angle)])
        joint = fork*.52+centre*.48+[rnd(-24, 24), rnd(-26, 10), 0]
        limbs.extend([(fork, joint, 11), (joint, centre, 6)])
        # Three scales of branches followed by tiny sprays of leaves.
        for j in range(7):
            limb = centre+rng.normal(size=3)*[29, 31, 36]
            limbs.append((centre, limb, 2.7))
            for k in range(7):
                tip = limb+rng.normal(size=3)*[16, 15, 18]
                limbs.append((limb, tip, 1))
                crowns.append(tip)
    centres = np.array(crowns)
    leaves = centres[:, None, :]+rng.normal(size=(len(centres), 290, 3))*[9.5, 7.5, 11]
    leaves = leaves.reshape(-1, 3)
    scale, shift = np.ones(3), np.zeros(3)
    for i in (0, 1):
        lo, hi = np.percentile(leaves[:, i], [.002, 99.998])
        scale[i] = (496 if i == 0 else 379) / (hi-lo)
        shift[i] = 8-lo*scale[i]
    leaves = leaves*scale+shift
    # Reproject the twigs along with the leaf mass. Trunk stays rooted.
    for p, q, thickness in limbs:
        branch(fork if p is fork else p*scale+shift, q*scale+shift, thickness)
    x, y, z = leaves.T
    # Build orthographic depth maps for the sun and the ambient sky.
    def transmission(u, v, depth, radius):
        ix, iy = np.clip(np.rint([u+512, v+400]).astype(int), 0, 1023)
        roof = np.full((1024, 1024), -400., np.float32)
        np.maximum.at(roof, (iy, ix), depth)
        front = cv2.dilate(roof, np.ones((4, 4), np.uint8))[iy, ix]
        return np.exp(-np.maximum(0, front-depth)/radius)
    sunlight = transmission(.8*x-.6*y, .36*x+.48*y+.8*z, -.48*x-.64*y+.6*z, 18)
    sky = transmission(x-256, z, -y, 51)
    base = np.array([(128, 154, 62), (144, 161, 69), (94, 138, 71)][species])
    light = (.12+.36*sky+.73*sunlight) * rnd(.5, 1.4, len(z))
    colours = np.clip(light[:, None]*base+[5, 10, 16], 0, 255).astype(np.uint8)
    # Small irregular leaf clusters, resolved front to back using a Z buffer.
    ids = np.arange(len(z))
    near = np.full((SIDE, SIDE), -1, dtype=int)
    order = np.argsort(z)
    rank = np.argsort(order)
    for dx, dy in [(0, 0), (1, 0), (0, 1), (-1, 0), (1, 1), (-1, -1), (0, -1)]:
        k = ids if dx == dy == 0 else ids[rnd(size=len(z)) < .77]
        xx, yy = (x[k]+dx).astype(int), (y[k]+dy).astype(int)
        valid = (xx > 2) & (xx < SIDE-3) & (yy > 2) & (yy < 425)
        np.maximum.at(near, (yy[valid], xx[valid]), rank[k[valid]])
    mask = near >= 0
    canvas[mask, :3] = colours[order[near[mask]]]
    canvas[mask, 3] = 255
    return canvas


def palm():
    rng = np.random.default_rng(202)
    canvas = np.zeros((SIDE, SIDE, 4), np.uint8)

    def line(p, q, w, c):
        cv2.line(canvas, np.rint(p).astype(int), np.rint(q).astype(int), rgba(c), w)

    def trunk(t):
        return np.array([256 - 53*(1-t)**2, 515-t*359])
    for j in range(103):
        p, q = trunk(j/103), trunk((j+1)/103)
        w = round(15-8*j/103)
        line(p, q, w, [80, 63, 43])
        line(p-[w*.29, 0], q-[w*.29, 0], w//3, [136, 118, 82])
        line(p-[w*.41, 0], p+[w*.42, 0], 1, [67, 54, 38])
    for j in range(23):
        angle = j*2.4
        length = rng.uniform(170, 226)
        dx, dy = np.cos(angle)*length, np.sin(angle)*127+rng.uniform(-22, 25)
        sag = rng.uniform(170, 375) if dy > 0 else rng.uniform(65, 180)
        colour = np.array([72., 107., 37.]) * rng.uniform(.46, 1.27)
        def rib(t):
            return trunk(1)+[dx*t, t*dy-t*(1-t)*sag]
        for i in range(80):
            t = i/80
            p, q = rib(t), rib(t+.0125)
            line(p, q, 2, colour*.74)
            for side in [-1, 1]:
                size = math.sin(t*math.pi)**.7*rng.uniform(26, 47)
                mid = p + [size*(.45*side+dx/370), size*.28]
                tip = mid + [size*side*.19, size*(.68+side*.3)]
                c = colour*rng.uniform(.72, 1.29)+[3, 9, 11]
                line(p, mid, 2, c)
                line(mid, tip, 1, c*.84)
    return canvas


def foliage():
    out = np.hstack([tree(i) for i in range(3)]+[palm()])
    Image.fromarray(out).save(OUT / "canopy.webp", quality=91, method=6)


def supporters():
    # Same UV cells as the low-bandwidth fallback, with the lower half of
    # the atlas reserved for the raised-arm pose of each individual.
    result = np.zeros((2048, 1024, 4), np.uint8)
    rng = np.random.default_rng(1466)
    colours = ['#2364ac', '#117ab6', '#394579', '#e3b233', '#efe2c8', '#f3f1e8',
               '#e9edef', '#cb5438', '#354f44', '#272d3b', '#3894ab', '#b03441',
               '#4c6099', '#d28726', '#7b929e', '#165646', '#717275']
    def colour(c):
        return np.array(list(bytes.fromhex(c[1:])), float)

    def pick(palette):
        return colour(rng.choice(palette))

    y, x = np.mgrid[:128, :64]
    x = x-32.
    for i in range(128):
        skin = pick(['#eab68a', '#cc916a', '#a06d51', '#dfae83', '#875438', '#613b27'])
        hair = pick(['#231f1d', '#1e1512', '#413021', '#5c4032', '#867055'])
        shirt, hat, jeans = pick(colours), pick(colours), pick(['#344772', '#41434e', '#343847', '#baa27d'])
        has_hat, shades = rng.random(2) < [.45, .31]
        lean, turn, width, lift = rng.uniform([-5, -3, 10, -4], [5, 3, 14, 5])
        style = rng.integers(6)
        for pose in (0, 1):
            pixels = np.zeros((128, 64, 4), np.uint8)
            depth = np.full((128, 64), -200.)
            # Project rounded body segments. Normals provide diffuse
            # shading and the depth buffer handles bent arms and legs.
            def part(a, b, radius, c, sy=1):
                dx, dy, dz = np.subtract(b, a)
                t = np.clip(((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy+1e-8), 0, 1)
                u = (x-a[0]-t*dx)/radius
                v = (y-a[1]-t*dy)/(radius*sy)
                d = 1-u*u-v*v
                z = np.sqrt(np.maximum(d, 0))
                front = a[2]+dz*t+z*radius
                take = (d > 0) & (front > depth)
                light = .54+.57*np.maximum(0, -.49*u-.66*v+.57*z)
                pixels[take, :3] = np.clip(light[take, None]*c, 0, 255)
                pixels[take, 3] = 255
                depth[take] = front[take]

            def oval(cx, cy, cz, r, h, col):
                part((cx, cy, cz), (cx, cy, cz), r, col, h/r)

            waist = 84 if pose else 101
            shoulder = waist-29+lift
            for s in (-1, 1):
                knee = (s*(7 if pose else 11), 105 if pose else 101, 5)
                foot = (s*10, 122, 2)
                part((s*6, waist, 0), knee, 6.7, jeans*.86)
                part(knee, foot, 5.3, jeans)
                oval(*foot, 5.2, 3.1, colour('#d7d3c8'))
            part((0, waist-5, 0), (lean, shoulder+6, 0), width, shirt)
            for s in [-1, 1]:
                arm = (lean+s*width*.82, shoulder+3, 2)
                up = pose and (style not in [1, 3] or s == 1)
                elbow = (s*(21 if up else 16), shoulder+(-9 if up else 14), 5)
                hand = (s*(12 if style == 0 else 23) if up else s*(3+style),
                        shoulder-29 if up else waist-4, 15)
                part(arm, elbow, 4.3, skin*.88)
                part(arm, np.array(arm)*.36+np.array(elbow)*.64, 5.3, shirt)
                part(elbow, hand, 3.3, skin)
                oval(*hand, 3.2, 4, skin)
            if style == 4:
                for k in range(2):
                    part((lean-10, shoulder+6+k*4, 13), (lean+10, shoulder+6+k*4, 13), 1.25, hat)
            neck = shoulder-3
            oval(lean, neck+2, 7, 4.5, 7, skin*.66)
            head = neck-9
            if i % 4 == 2:
                oval(lean, head+4, -1, 10, 15, hair)
            oval(lean, head, 7, 8.1, 10, hair)
            oval(lean+turn*.45, head+1, 10, 7, 9, skin)
            for s in [-1, 1]:
                oval(lean+turn+3*s, head, 17, 2.8 if shades else 1.3, 1.8 if shades else .82, hair)
            oval(lean+turn, head+2, 18, 1.55, 1.8, skin*1.08)
            oval(lean+turn, head+5, 17, 2.4, 1.2, skin*.52)
            oval(lean, head-7, 13, 8.2, 4.7, hat if has_hat else hair)
            if has_hat:
                oval(lean+turn, head-4, 20, 9.7, 1.75, hat*.76)
            # Contact shadows beneath chin and between limbs.
            surface = np.maximum(depth, 0).astype(np.float32)
            diff = cv2.GaussianBlur(surface, (11, 11), 2.5)-surface
            occlusion = np.clip(1-.09*np.maximum(diff, 0), .54, 1)
            pixels[:, :, :3] = pixels[:, :, :3]*occlusion[:, :, None]
            pixels[:3] = pixels[-3:] = 0
            row, col = (i//16+8*pose)*128, (i%16)*64
            result[row:row+128, col:col+64] = pixels
    Image.fromarray(result).save(OUT / "supporters.webp", quality=90, method=6)


if __name__ == '__main__':
    if '--fans' not in sys.argv:
        foliage()
    if '--trees' not in sys.argv:
        supporters()
