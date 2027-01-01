"""The ball physics of the 3D batting view, in Python: a twin of webui/ballphys.js (docs/physics_play_research.md,
sections 3 and 9; the pitch, the ground and people running: 9.8). It is presentation only, like the page's copy: the engine decides each ball and the page draws
a flight that fits. This copy exists so the physics can be tested against published numbers
(tests/test_ballphys.py, which also checks that the two copies agree), and later so a server can check what a
page did. Keep the two in step: same steps, same order, same constants.

World, in metres: y up; the striker's stumps at the origin, the bowler's at z = -20.12; +x is the off side of a
right-hander. Spin w is [w_x, w_y, w_z] in rad/s: w_x > 0 is topspin, w_z > 0 turns the ball to -x off the pitch,
w_y > 0 makes it drift to +x in the air.
"""
from __future__ import annotations

import math
from typing import Callable

G, RHO, MASS, RADIUS = 9.81, 1.2, 0.16, 0.036
AREA = math.pi * RADIUS * RADIUS
K_DRAG = 0.5 * RHO * 0.45 * AREA / MASS
KS = 0.5 * RHO * AREA / MASS
DT = 0.002
PITCH_LEN, CREASE, STUMP_W, STUMP_H = 20.12, 1.22, 0.2286, 0.711
WICKET_H = STUMP_H + 0.0127      # the top of the bails: no more than 12.7 mm above the stumps (Law 8)
ROPE, CENTRE_Z = 65.0, -20.12 / 2
ROLL_DECEL = 2.2
ALPHA = 0.4


def CL(S: float) -> float:
    """Lift coefficient against the spin parameter S = R w / v (an assumption, not a fit: see the JS copy)."""
    return 0.8 * S / (1 + 2.5 * S)


def fly(p0, v0, e=0.55, mu=0.35, cs=0.0, spin=None, turn=0.0, roll=True, drag=True, maxT=8.0,
        stop: Callable[[dict], bool] | None = None, decel: float | None = None) -> list[dict]:
    """Integrate from p0 with velocity v0; samples every step: {t, p, v, ev, bounces, w}. decel: the outfield's
    rolling friction (m/s²)."""
    KD = K_DRAG if drag else 0.0
    DEC = ROLL_DECEL if decel is None else decel
    p, v, t, bounces, rolling = list(p0), list(v0), 0.0, 0, False
    dt = DT                          # shorter for the one step after a bounce (below)
    w = list(spin) if spin else None

    def sample(ev):
        s = {"t": t, "p": list(p), "v": list(v), "ev": ev, "bounces": bounces}
        if w:
            s["w"] = list(w)
        return s

    out = [sample(None)]
    while t < maxT:
        sp = math.hypot(v[0], v[1], v[2])
        if rolling:
            h = math.hypot(v[0], v[2])
            if h < 0.05:
                v = [0.0, 0.0, 0.0]
                t += dt
                out.append(sample("stop"))
                break
            k = max(0.0, h - (DEC + KD * h * h) * dt) / h
            v[0] *= k
            v[2] *= k
        else:
            mx = my = mz = 0.0
            if w:
                wm = math.hypot(w[0], w[1], w[2])
                if wm > 1 and sp > 1:
                    k = KS * CL(RADIUS * wm / sp) * sp / wm
                    mx = k * (w[1] * v[2] - w[2] * v[1])
                    my = k * (w[2] * v[0] - w[0] * v[2])
                    mz = k * (w[0] * v[1] - w[1] * v[0])
            v[0] += (-KD * sp * v[0] + (0.0 if bounces else KS * cs * sp * sp) + mx) * dt
            v[1] += (-KD * sp * v[1] - G + my) * dt
            v[2] += (-KD * sp * v[2] + mz) * dt
        ev = None
        if not rolling and p[1] + v[1] * dt < RADIUS and v[1] < 0:
            # it reaches the ground part way through the step: bounce at that moment and place, then the next
            # step makes up the rest of this one, so the 2 ms grid is kept
            f = min(1.0, max(0.0, (p[1] - RADIUS) / -(v[1] * dt)))
            p = [p[0] + v[0] * dt * f, RADIUS, p[2] + v[2] * dt * f]
            t += dt * f
            dt *= 1 - f
            if dt < 1e-9:
                dt = DT
            vn = -v[1]
            en = min(e, 0.45) if bounces else e
            v[1] = en * vn
            ux = v[0] + (RADIUS * w[2] if w else 0.0)
            uz = v[2] - (RADIUS * w[0] if w else 0.0)
            u = math.hypot(ux, uz)
            if u > 1e-9:
                J = min(mu * (1 + en) * vn, u * ALPHA / (1 + ALPHA))
                jx, jz = J * ux / u, J * uz / u
                v[0] -= jx
                v[2] -= jz
                if w:
                    w[0] += jz / (ALPHA * RADIUS)
                    w[2] -= jx / (ALPHA * RADIUS)
            if not bounces and turn:
                v[0] += turn
            bounces += 1
            ev = "bounce" if bounces == 1 else "bounce2"
            if roll and v[1] < 0.8:
                rolling = True
                v[1] = 0.0
        else:
            p = [p[0] + v[0] * dt, p[1] + v[1] * dt, p[2] + v[2] * dt]
            t += dt
            dt = DT
        s = sample(ev)
        out.append(s)
        if stop and stop(s):
            break
    return out


def first(path, f):
    return next((s for s in path if f(s)), None)


def crossing(path, z):
    """Where the path first gets to z (linear between the samples either side), or None if it never does."""
    i = next((i for i, s in enumerate(path) if s["p"][2] >= z), None)
    if i is None:
        return None
    if i == 0:
        return path[0]
    a, b = path[i - 1], path[i]
    k = (z - a["p"][2]) / ((b["p"][2] - a["p"][2]) or 1)
    s = {**b, "t": a["t"] + (b["t"] - a["t"]) * k, "p": [x + (y - x) * k for x, y in zip(a["p"], b["p"])], "ev": None}
    s["p"][2] = z
    return s


def deliver(d: dict) -> dict:
    """A delivery aimed at d["pitchX"], d["pitchZ"] (see the JS copy). d: speed, relX, relY, pitchX, pitchZ and
    optionally cs, w (spin), turn (seam), e, mu, el, az (a guess)."""
    p0 = [d["relX"], d["relY"], -PITCH_LEN + CREASE + 0.5]
    kw = dict(cs=d.get("cs") or 0.0, spin=d.get("w"), turn=d.get("turn") or 0.0,
              e=0.55 if d.get("e") is None else d["e"], mu=0.35 if d.get("mu") is None else d["mu"], roll=False)

    def vel(el, az):
        s = d["speed"]
        return [s * math.cos(el) * math.sin(az), s * math.sin(el), s * math.cos(el) * math.cos(az)]

    def to_bounce(el, az):
        path = fly(p0, vel(el, az), stop=lambda s: s["bounces"] >= 1 or s["p"][2] > 3, **kw)
        b = path[-1]
        return b if b["ev"] == "bounce" else None

    def search(az, lo, hi, n):
        el, b = 0.0, None
        for _ in range(n):
            el = (lo + hi) / 2
            b = to_bounce(el, az)
            if not b or b["p"][2] > d["pitchZ"]:
                hi = el
            else:
                lo = el
        return el, b

    az = d["az"] if d.get("az") is not None else math.atan2(d["pitchX"] - p0[0], d["pitchZ"] - p0[2])
    el = d["el"] if d.get("el") is not None else 0.0
    for k in range(3):
        r = None
        if k > 0 or d.get("el") is not None:
            r = search(az, el - 0.03, el + 0.03, 16)
            if abs(r[0] - (el - 0.03)) < 1e-4 or abs(r[0] - (el + 0.03)) < 1e-4:
                r = None
        if not r:
            r = search(az, -0.6, 0.35, 24)
        el, b = r
        if not b:
            break
        az += (d["pitchX"] - b["p"][0]) / (abs(b["p"][2] - p0[2]) or 1)
    path = fly(p0, vel(el, az), stop=lambda s: s["p"][2] > 3 or s["bounces"] >= 2, **kw)
    bounce = first(path, lambda s: s["ev"] == "bounce")
    stumps = crossing(path, 0)
    hits = bool(stumps and abs(stumps["p"][0]) < STUMP_W / 2 + RADIUS and stumps["p"][1] < WICKET_H + RADIUS)
    return {"path": path, "p0": p0, "bounce": bounce, "stumps": stumps, "hits": hits, "el": el, "az": az}


def swing(r: Callable[[], float], speed: float, age: float, way: int, wear: float = 1.0) -> dict:
    """Swing for a pace delivery (see the JS copy): |C_S| from Test ball tracking by the ball's age, conventional
    below a critical speed and reverse above it."""
    k = min(1.0, max(0.0, (max(0.0, age) / 50) ** 1.5 * wear))
    p0, p1 = 0.44 + 0.09 * k, 0.41 + 0.02 * k
    u = r()
    size = 0.1 * r() if u < p0 else 0.1 + 0.2 * r() if u < p0 + p1 else 0.3 + 0.15 * r()
    vc = 43 - 11 * k + (r() - 0.5) * 2
    x = min(1.0, max(0.0, ((speed - vc) / (0.025 * vc) + 1) / 2))
    rev = x * x * (3 - 2 * x)
    f = 1 - rev * (1 + (0.33 + 0.47 * k))
    return {"cs": way * size * f, "size": size, "reverse": rev, "k": k}


# ---- the pitch and the ground (see the JS copy) ----
PITCHES = {
    "good": {"e": 1, "mu": 1, "seam": 1, "sd": 0.03, "word": "good, even"},
    "flat": {"e": 1, "mu": 0.92, "seam": 0.6, "sd": 0.02, "word": "flat, true"},
    "hard": {"e": 1.08, "mu": 0.95, "seam": 1.1, "sd": 0.035, "word": "hard, bouncy"},
    "green": {"e": 0.97, "mu": 0.88, "seam": 1.6, "sd": 0.045, "word": "green, seaming"},
    "dry": {"e": 0.95, "mu": 1.15, "seam": 0.8, "sd": 0.05, "word": "dry, turning"},
    "slow": {"e": 0.9, "mu": 1.08, "seam": 0.8, "sd": 0.04, "word": "slow, low"},
}


def ground(c: dict | None, u1: float, u2: float) -> dict:
    """The match's pitch and outfield from the engine's conditions (venue and day's factors, spin's edge), read
    the way engine/conditions.py words them in the match report; drawn from u1 without them."""
    kind = "good"
    if c and c.get("pitch_kind") in PITCHES:
        kind = c["pitch_kind"]
    elif c and c.get("pitch_runs") is not None:
        cr = (c.get("venue_runs") if c.get("venue_runs") is not None else 1) * c["pitch_runs"]
        cw = ((c.get("venue_wkt") if c.get("venue_wkt") is not None else 1)
              * (c.get("pitch_wkt") if c.get("pitch_wkt") is not None else 1))
        s = c.get("spin_edge") or {"runs": 0, "wkt": 0}
        if s["wkt"] > 0.2 or s["wkt"] - s["runs"] > 0.25:
            kind = "dry"
        elif s["wkt"] < -0.2 or s["wkt"] - s["runs"] < -0.25:
            kind = "green" if cw >= 1 else "hard"
        elif cr > 1.04:
            kind = "flat"
        elif cr < 0.92 and cw > 1.05:
            kind = "green"
        elif cr < 0.96:
            kind = "slow"
        elif cw > 1.06:
            kind = "hard"
    else:
        x = u1
        for k, w in (("good", 0.4), ("flat", 0.2), ("hard", 0.12), ("green", 0.1), ("dry", 0.12), ("slow", 0.06)):
            if x < w:
                kind = k
                break
            x -= w
    vr = c["venue_runs"] if c and c.get("venue_known") and c.get("venue_runs") else None
    decel = min(3.2, max(1.5, ROLL_DECEL * vr ** -3)) if vr else 1.7 + 1.1 * u2
    return {"kind": kind, **PITCHES[kind], "decel": decel,
            "outfield": "fast" if decel < 1.9 else "slow" if decel > 2.6 else "average"}


def pitch_ball(g: dict, wear: float, z: float) -> dict:
    """One ball on that pitch, worn by wear (0-1); z: a standard normal number for this ball."""
    sd = g["sd"] + 0.06 * wear
    return {"e": g["e"] * math.exp(max(-2.5, min(2.5, z)) * sd),
            "mu": g["mu"] * (1 + (0.25 if g["kind"] == "dry" else 0.12) * wear), "seam": g["seam"]}


# ---- people running (see the JS copy) ----
FIELDER = {"react": 0.25, "vmax": 7.4, "tau": 0.45, "reach": 0.8, "dive": 2.0}
BATTER = {"react": 0, "vmax": 6.6, "tau": 0.55}


def run_dist(t: float, f: dict) -> float:
    s = t - (f.get("react") or 0)
    return 0.0 if s <= 0 else f["vmax"] * (s - f["tau"] * (1 - math.exp(-s / f["tau"])))


def run_time(d: float, f: dict) -> float:
    lo = f.get("react") or 0
    hi = lo + d / f["vmax"] + f["tau"] + 1
    if d <= 0:
        return lo
    for _ in range(50):
        m = (lo + hi) / 2
        if run_dist(m, f) < d:
            lo = m
        else:
            hi = m
    return (lo + hi) / 2


class Oval:
    """Axes aligned with the pitch. Offset the ellipse, keeping the wickets fixed."""

    def __init__(self, left=ROPE, right=ROPE, straight=ROPE):
        self.dims = (left, right, straight)
        self.cx = (right - left) / 2
        self.rx = (right + left) / 2
        # The straight line runs through x=0, not the centre of the ellipse.
        self.rz = straight / math.sqrt(1 - (self.cx / self.rx)**2)

    def to_rope(self, p, angle, hand=1):
        a = math.radians(angle)
        x, z = (p[0] - self.cx) / self.rx, (p[2] - CENTRE_Z) / self.rz
        u, v = math.sin(a) * hand / self.rx, -math.cos(a) / self.rz
        b, d = x*u + z*v, u*u + v*v
        return (math.sqrt(max(0, b*b + d*(1 - x*x - z*z))) - b) / d

    def inside(self, p, inset=0):
        return ((p[0] - self.cx) / (self.rx - inset))**2 + ((p[2] - CENTRE_Z) / (self.rz - inset))**2 < 1


STANDARD = Oval()


def in_field(p, oval=STANDARD) -> bool:
    return oval.inside(p, 0.3)  # fielder clearance, not the scoring line


def intercept(path: list[dict], f: dict, h: float = 1.0, step: int = 5, tMax: float = math.inf,
              oval=STANDARD) -> dict | None:
    """Where a fielder f (x, z, react, vmax, tau, reach, dive) first gets to a ball on `path` (see the JS copy)."""
    reach = f.get("reach", 0.8)
    dv = f.get("dive", 2.0)
    stand = dive = last = None
    for i in range(0, len(path), step):
        s = path[i]
        if s["t"] > tMax:
            last = None
            break
        if not in_field(s["p"], oval):
            last = None
            break
        last = s
        if s["p"][1] > h:
            continue
        d = math.hypot(s["p"][0] - f["x"], s["p"][2] - f["z"])
        r = run_dist(s["t"], f)
        if not dive and r >= d - dv:
            dive = {"t": s["t"], "i": i, "p": s["p"], "v": s["v"], "d": d}
        if r >= d - reach:
            stand = {"t": s["t"], "i": i, "p": s["p"], "v": s["v"], "d": d}
            break
    end = path[-1]
    if not stand and last and end["ev"] == "stop" and in_field(end["p"], oval) and end["t"] <= tMax:
        d = math.hypot(end["p"][0] - f["x"], end["p"][2] - f["z"])
        stand = {"t": max(end["t"], run_time(d - reach, f)), "i": len(path) - 1, "p": end["p"], "v": end["v"], "d": d}
    if dive and (not stand or dive["t"] < stand["t"] - 0.25):
        return {**dive, "dive": True}
    return {**stand, "dive": False} if stand else None
