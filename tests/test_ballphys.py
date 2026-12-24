"""Ball physics of the 3D batting view (engine/ballphys.py, the twin of webui/ballphys.js) against published numbers
(docs/physics_play_research.md, section 9): time to the stumps, speed kept through the bounce, how far a swinging
ball moves, the Test tracking spread of swing, reverse swing, spin (turn, drift, skid, dip), the pitch and the
outfield (section 9.8), and people running and fielding. If node is installed, the page's copy is run on the same
cases and must agree with this one, and the page's model of where the ball met the bat (bat3d.js: meet, section 9.9)
is checked: late takes the outside edge, early the inside, playing across the line the leading edge, and a typical
player's contacts come out at the engine's own mix; and the people (b3body.js, section 9.10): the IK reaches, feet do
not skate, the bowler's hand is at the release point with his heel behind the crease, both hands stay on the bat;
and the ball-tracking tables (hawkeye_data.js, section 9.11): the deliveries drawn from them have the real length
and speed mixes and still land where aimed, and the highlights' wagon wheel sends shots where real ones go."""
from __future__ import annotations

import json
import math
import random
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BOWL = ROOT / "webui" / "b3bowl.json"         # the captured bowling actions, where the pack has been added (README)
sys.path.insert(0, str(ROOT))

from engine import ballphys as bp  # noqa: E402

REV = 2 * math.pi
ZR = -bp.PITCH_LEN + bp.CREASE + 0.5          # where the ball is let go


def spin(rate, top, side, tilt, way):
    """A spin vector: rate in rev/s, an axis of topspin, side spin and tilt; way = the direction (x) it turns."""
    m = math.hypot(top, side, tilt)
    k = rate * REV / m
    return [top * k, -way * tilt * k, -way * side * k]


def ball(**kw):
    d = dict(speed=38.6, relX=0.35, relY=2.0, pitchX=0.0, pitchZ=-6.0, e=0.56, mu=0.33)
    d.update(kw)
    return d


def keep(f):
    """Speed kept through the bounce."""
    i = f["path"].index(f["bounce"])
    return math.hypot(*f["bounce"]["v"]) / math.hypot(*f["path"][i - 1]["v"])


def turned(f):
    """Degrees the ball changed direction at the bounce (+ = towards +x)."""
    i = f["path"].index(f["bounce"])
    a = lambda v: math.degrees(math.atan2(v[0], v[2]))   # noqa: E731
    return a(f["bounce"]["v"]) - a(f["path"][i - 1]["v"])


def moved(f):
    """How far the ball moved sideways by the bounce, off the line it was let go on (metres)."""
    p0, b = f["path"][0], f["bounce"]
    return b["p"][0] - (p0["p"][0] + p0["v"][0] / p0["v"][2] * (b["p"][2] - p0["p"][2]))


def flight():
    # 139 km/h on a good length: at the stumps in about half a second; through the bounce it keeps 85-92.5%
    # (English turf, 2005); the same with the seam bowler's backspin
    f = bp.deliver(ball())
    assert 0.5 < f["stumps"]["t"] < 0.57, f["stumps"]["t"]
    assert abs(f["bounce"]["p"][2] + 6) < 0.005 and abs(f["bounce"]["p"][0]) < 0.005, f["bounce"]["p"]
    assert 0.85 < keep(f) < 0.925, keep(f)
    # where it pitches and where it passes the stumps hang on the physics, not on the 2 ms step (a step is 8 cm):
    # the bounce is found inside its step and the stumps between two steps, so a step ten times finer agrees
    # to 3 mm
    try:
        bp.DT = 0.0002
        fine = bp.deliver(ball(w=[-11 * REV, 0, 0]))
    finally:
        bp.DT = 0.002
    coarse = bp.deliver(ball(w=[-11 * REV, 0, 0]))
    assert coarse["stumps"]["p"][2] == 0 and coarse["bounce"]["p"][1] == bp.RADIUS
    for k in ("bounce", "stumps"):
        assert math.dist(coarse[k]["p"], fine[k]["p"]) < 0.003, (k, coarse[k]["p"], fine[k]["p"])
    # times stay on the 2 ms grid past a bounce (the bounce's own sample is the one between)
    assert all(abs(s["t"] / bp.DT - round(s["t"] / bp.DT)) < 1e-6 for s in coarse["path"] if s["ev"] is None)
    # an outfield bounce: the friction goes with the softer bounce it makes (e at most 0.45), not the pitch's e
    hop = bp.fly([0, 0.04, 0], [0, -3.0, 20.0], e=0.9, mu=0.6, roll=False, stop=lambda s: s["bounces"] >= 2)
    a, b = hop[-2], hop[-1]
    assert b["ev"] == "bounce2" and math.isclose(a["v"][2] - b["v"][2], 0.6 * 1.45 * -a["v"][1], rel_tol=0.03)
    # the stumps reach the top of the bails: a ball that clips them hits
    assert bp.WICKET_H > bp.STUMP_H
    fb = bp.deliver(ball(w=[-11 * REV, 0, 0]))
    assert 0.85 < keep(fb) < 0.925, keep(fb)
    # backspin holds it up in the air, so it comes in flatter and skids through lower
    assert fb["stumps"]["p"][1] < f["stumps"]["p"][1], (fb["stumps"]["p"], f["stumps"]["p"])
    # swing: C_S 0.3 at 85 mph (38 m/s), pitching 15 m from the hand, moves it about 52 cm (Grimshaw et al.)
    fs = bp.deliver(ball(speed=38.0, cs=0.3, pitchZ=ZR + 15))
    assert 0.45 < moved(fs) < 0.6, moved(fs)
    fs2 = bp.deliver(ball(speed=38.0, cs=-0.3, pitchZ=ZR + 15))
    assert math.isclose(moved(fs2), -moved(fs), rel_tol=0.02), (moved(fs), moved(fs2))


def spinning():
    sb = dict(speed=22.5, relX=0.25, relY=1.9, pitchX=0.0, pitchZ=-3.6, e=0.52, mu=0.42)
    off = bp.deliver({**sb, "w": spin(28, 0.45, 0.75, 0.35, -1)})
    leg = bp.deliver({**sb, "w": spin(32, 0.6, 0.65, 0.35, 1)})
    googly = bp.deliver({**sb, "w": spin(32, 0.55, 0.7, 0.3, -1)})
    top = bp.deliver({**sb, "w": spin(32, 0.95, 0.15, 0.1, 1)})
    flip = bp.deliver({**sb, "speed": 24.0, "w": spin(26, -0.85, 0.3, 0.1, 1)})
    plain = bp.deliver(sb)
    plain_fast = bp.deliver({**sb, "speed": 24.0})
    # the stock balls turn 2-6 degrees, each its own way, and drift the other way in the air
    assert -6 < turned(off) < -2 and 2 < turned(leg) < 6, (turned(off), turned(leg))
    assert moved(off) > 0.03 and moved(leg) < -0.03, (moved(off), moved(leg))
    assert -6 < turned(googly) < -2, turned(googly)                      # the googly turns the off-break's way
    assert abs(turned(top)) < 2 and abs(turned(flip)) < 2                  # these go on
    assert abs(turned(plain)) < 1e-6
    # slow balls lose more speed through the bounce than quick ones (coaching analyses; a steeper, slower ball)
    pace = keep(bp.deliver(ball()))
    assert keep(off) < pace - 0.04 and keep(plain) < pace - 0.04, (keep(off), keep(plain), pace)
    # the top-spinner dips: it comes down steeper than a ball without spin; the flipper skids on lower
    steep = lambda f: -f["path"][f["path"].index(f["bounce"]) - 1]["v"][1]   # noqa: E731
    assert steep(top) > steep(plain) + 0.3, (steep(top), steep(plain))
    assert flip["stumps"]["p"][1] < plain_fast["stumps"]["p"][1] - 0.02, (flip["stumps"]["p"], plain_fast["stumps"]["p"])
    print("spin: turn", round(turned(off), 1), round(turned(leg), 1), "drift cm", round(100 * moved(off)),
          "kept", round(keep(off), 2))


def swing_spread():
    # Test ball tracking (Grimshaw et al. 2024): first over |C_S| < 0.1 for 44%, 0.1-0.3 for 41%, > 0.3 for 15%;
    # 40-80 overs: 53%, 43%, 4%. Slow enough that nothing reverses.
    r = random.Random(7).random
    for age, want in ((0, (0.44, 0.41, 0.15)), (50, (0.53, 0.43, 0.04))):
        n, bins = 20000, [0, 0, 0]
        for _ in range(n):
            c = abs(bp.swing(r, 25.0, age, 1)["cs"])
            bins[0 if c < 0.1 else 1 if c < 0.3 else 2] += 1
        got = [b / n for b in bins]
        assert all(abs(g - w) < 0.015 for g, w in zip(got, want)), (age, got)
    # reverse: a new ball only from the quickest (above ~155 km/h), a worn one from 130 km/h, and the other way
    new_slow = [bp.swing(r, 36.0, 0, 1) for _ in range(500)]
    new_fast = [bp.swing(r, 46.0, 0, 1) for _ in range(500)]
    old = [bp.swing(r, 36.0, 50, 1) for _ in range(500)]
    assert all(s["cs"] >= 0 and s["reverse"] == 0 for s in new_slow)
    assert all(s["cs"] <= 0 and s["reverse"] == 1 for s in new_fast)
    assert all(s["cs"] <= 0 and s["reverse"] == 1 for s in old)
    # reverse is about a third as strong on a new ball, most of the conventional size on an old one
    assert math.isclose(sum(abs(s["cs"]) for s in new_fast) / sum(s["size"] for s in new_fast), 0.33, abs_tol=0.01)
    assert math.isclose(sum(abs(s["cs"]) for s in old) / sum(s["size"] for s in old), 0.8, abs_tol=0.01)


def pitches():
    # the engine's conditions read as its match report words them
    assert bp.ground({"pitch_runs": 1, "pitch_wkt": 1, "spin_edge": {"runs": 0, "wkt": 0.3}}, 0, 0)["kind"] == "dry"
    assert bp.ground({"pitch_runs": 1, "pitch_wkt": 1.1, "spin_edge": {"runs": 0, "wkt": -0.3}}, 0, 0)["kind"] == "green"
    assert bp.ground({"pitch_runs": 1, "pitch_wkt": 0.95, "spin_edge": {"runs": 0, "wkt": -0.3}}, 0, 0)["kind"] == "hard"
    assert bp.ground({"pitch_runs": 1.1, "pitch_wkt": 0.9, "spin_edge": {"runs": 0, "wkt": 0}}, 0, 0)["kind"] == "flat"
    assert bp.ground({"pitch_runs": 0.94, "pitch_wkt": 1, "spin_edge": {"runs": 0, "wkt": 0}}, 0, 0)["kind"] == "slow"
    assert bp.ground({"pitch_runs": 1, "pitch_wkt": 1, "spin_edge": {"runs": 0, "wkt": 0}}, 0, 0)["kind"] == "good"
    # without them, drawn; a high-scoring ground has a fast outfield, a low-scoring one a slow outfield
    kinds = {bp.ground(None, u / 100, 0.5)["kind"] for u in range(100)}
    assert kinds == set(bp.PITCHES), kinds
    fast = bp.ground({"pitch_runs": 1, "venue_known": True, "venue_runs": 1.1}, 0, 0)
    slow = bp.ground({"pitch_runs": 1, "venue_known": True, "venue_runs": 0.9}, 0, 0)
    assert fast["outfield"] == "fast" and slow["outfield"] == "slow", (fast["decel"], slow["decel"])
    # a fast outfield lets a ball run on: a 15 m/s push goes about 20% further than on an average one
    push = [0, 15 * math.sin(math.radians(4)), 15 * math.cos(math.radians(4))]
    far = {dec: bp.fly([0, 1, 0], push, e=0.4, mu=0.4, maxT=12, decel=dec)[-1]["p"][2] for dec in (1.6, 2.2, 3.0)}
    assert far[1.6] > 1.15 * far[2.2] > 1.15 * 1.15 * far[3.0], far
    # wear: the bounce varies more from ball to ball (about ±22% at two sd on a worn dry pitch) and it grips more
    dry = {**bp.PITCHES["dry"], "kind": "dry"}
    new, worn = [bp.pitch_ball(dry, w, 2)["e"] / dry["e"] for w in (0, 1)]
    assert 1.08 < new < 1.12 and 1.2 < worn < 1.26, (new, worn)
    assert bp.pitch_ball(dry, 1, 0)["mu"] > bp.pitch_ball(dry, 0, 0)["mu"] * 1.2
    # each pitch plays as it should: a dry one turns most (more when worn), a hard one bounces highest at the
    # stumps, a slow one lowest, a green one keeps the pace best
    sb = dict(speed=22.5, relX=0.25, relY=1.9, pitchX=0.0, pitchZ=-3.6)
    pace = dict(speed=38.6, relX=0.35, relY=2.0, pitchX=0.0, pitchZ=-6.0, w=[-11 * REV, 0, 0])
    turn, high, kept = {}, {}, {}
    for kind in bp.PITCHES:
        g = {**bp.PITCHES[kind], "kind": kind}
        for wear in (0, 1):
            pb = bp.pitch_ball(g, wear, 0)
            off = bp.deliver({**sb, "e": 0.52 * pb["e"], "mu": 0.42 * pb["mu"], "w": spin(28, 0.45, 0.75, 0.35, -1)})
            quick = bp.deliver({**pace, "e": 0.56 * pb["e"], "mu": 0.33 * pb["mu"]})
            turn[kind, wear] = -turned(off)
            if not wear:
                high[kind], kept[kind] = quick["stumps"]["p"][1], keep(quick)
    assert max(turn, key=turn.get) == ("dry", 1) and all(turn[k, 1] > turn[k, 0] for k in bp.PITCHES), turn
    assert turn["dry", 0] > turn["good", 0] + 0.4 > turn["green", 0] + 0.8, turn
    assert max(high, key=high.get) == "hard" and min(high, key=high.get) == "slow", high
    assert max(kept, key=kept.get) == "green" and all(0.84 < k < 0.925 for k in kept.values()), kept
    print("pitch: off-break turns", round(turn["green", 0], 1), "on a green pitch,", round(turn["dry", 1], 1),
          "on a worn dry one")


def running():
    # fielders: 5 m in about 1.07 s and 10 m in 1.87 s from a standing start (Lockie et al. 2014)
    f = {**bp.FIELDER, "react": 0}
    assert abs(bp.run_time(5, f) - 1.07) < 0.08 and abs(bp.run_time(10, f) - 1.87) < 0.12
    assert abs(bp.run_dist(bp.run_time(23.0, f), f) - 23.0) < 1e-6
    # batters: a single (17.5 m, starting 0.3 s after the hit) in 3.1-3.6 s, two runs with a turn in 6.1-7.3 s
    one = 0.3 + bp.run_time(17.47, bp.BATTER)
    assert 3.1 < one < 3.6 and 6.1 < one + bp.run_time(17.47, bp.BATTER) + 0.2 < 7.3, one
    # a ball pushed along the ground straight at mid-off, 25 m away: he takes it standing, in about two seconds
    push = bp.fly([0, 0.5, -1], [0, 0.6, -13], e=0.4, mu=0.4, maxT=12)
    hit = bp.intercept(push, {**bp.FIELDER, "x": 0.5, "z": -26})
    assert hit and not hit["dive"] and 1.2 < hit["t"] < 2.6, hit
    # a push that slow gives him time to run 8 m across and take it on his feet
    assert not bp.intercept(push, {**bp.FIELDER, "x": 8.0, "z": -26})["dive"]
    # driven at 26 m/s, from 22 m: 3 m wide he stops it standing, 4 m wide he has to dive, 5 m wide it beats him
    drive = bp.fly([0, 0.5, -1], [0, 1.3, -26], e=0.4, mu=0.4, maxT=12)
    side = [bp.intercept(drive, {**bp.FIELDER, "x": x, "z": -22}) for x in (3.0, 4.0, 5.0)]
    assert not side[0]["dive"] and side[1]["dive"] and side[2] is None, side
    # nothing after tMax (someone else has it by then)
    assert bp.intercept(push, {**bp.FIELDER, "x": 0.5, "z": -26}, tMax=0.5) is None


JS = r"""
const fs = require('fs');
eval(fs.readFileSync(process.argv[1], 'utf8') + ';globalThis.BP = BP;');
const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
const out = cases.map(d => { const f = BP.deliver(d); return {stumps: f.stumps.p, t: f.stumps.t, bounce: f.bounce.p, el: f.el, az: f.az, w: f.stumps.w || null}; });
let i = 0; const seq = [0.3, 0.71, 0.05, 0.9, 0.42, 0.66];
const sw = BP.swing(() => seq[i++ % seq.length], 39.5, 18, -1, 0.9);
const g = BP.ground({pitch_runs: 1.02, pitch_wkt: 1.08, venue_runs: 0.97, venue_wkt: 1, venue_known: true, spin_edge: {runs: 0.05, wkt: 0.1}}, 0.3, 0.6);
const pb = BP.pitchBall(g, 0.4, -1.3);
const roll = BP.fly([0.2, 0.5, -1], [3, 0.8, -14], {e: 0.4, mu: 0.4, maxT: 12, decel: g.decel});
const hit = BP.intercept(roll, {...BP.FIELDER, x: 4, z: -24});
// the short cut the search for a stroke uses: every eighth sample and the last, the same ones to the last bit
const eighth = [[3, 0.8, -14], [0, 7, -22], [6, 2, 1], [0.2, 12, -30]].every(v => {
  const o = {e: 0.4, mu: 0.4, maxT: 12, decel: g.decel}, full = BP.fly([0.2, 0.5, -1], v, o), few = BP.fly([0.2, 0.5, -1], v, {...o, every: 8});
  const want = full.filter((s, i) => i % 8 === 0 || i === full.length - 1), down = full.find(s => s.ev === 'bounce');
  return few.length === want.length && few.tb === down.t && few.every((s, i) => s.t === want[i].t && s.p.every((x, k) => x === want[i].p[k]) && s.v.every((x, k) => x === want[i].v[k]));
});
console.log(JSON.stringify({out, sw, g, pb, roll: roll[roll.length - 1], hit, eighth}));
"""


CONTACT_JS = r"""
const fs = require('fs');
globalThis.location = {search: ''};
eval(fs.readFileSync(process.argv[1], 'utf8') + ';globalThis.BP = BP;');
if (process.argv[3]) {      // the tracking tables (hawkeye.js); without them bat3d.js keeps its own rules
  eval(fs.readFileSync(process.argv[3], 'utf8') + ';globalThis.HAWK_DATA = HAWK_DATA;');
  eval(fs.readFileSync(process.argv[4], 'utf8') + ';globalThis.HK = HK;');
} else globalThis.HK = {length: () => null};
eval(fs.readFileSync(process.argv[2].replace(/bat3d\.js$/, 'b3ball.js'), 'utf8') + ';globalThis.B3BALL = B3BALL;');   // the ball and the judging (bat3d.js uses it)
eval(fs.readFileSync(process.argv[2].replace(/bat3d\.js$/, 'b3paint.js'), 'utf8') + ';globalThis.B3PAINT = B3PAINT;');   // the painted textures (bat3d.js reads them)
eval(fs.readFileSync(process.argv[2], 'utf8') + ';globalThis.BAT3D = BAT3D;');
let s = 5; const R = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
const G = () => Math.sqrt(-2 * Math.log(R())) * Math.cos(2 * Math.PI * R());
const kinds = ['right arm fast', 'right arm fast medium', 'right arm medium', 'off spin', 'leg spin', 'left arm orthodox'];
const balls = [];
for (let i = 0; i < 600; i++) {
  const q = {match_key: 'c' + i, id: i, over: 1 + Math.floor(R() * 20), ball: 1 + i % 6, phase: ['powerplay', 'middle', 'death'][Math.floor(R() * 3)],
    bowler: {name: 'B' + (i % 9), kind: kinds[Math.floor(R() * 6)], arm: R() < 0.25 ? 'left' : 'right'},
    striker: {hand: R() < 0.3 ? 'left' : 'right', sr: 130, settled: 0.5}, state: {format: 't20', innings: 1, venue: 'V'}};
  const d = BAT3D.makeDelivery(q);
  balls.push({q, d, W: BAT3D.judge(d, {intent: 'block', t: d.tc}, q).W, g: [G(), G(), R()]});
}
const late = d => (d.stumpsAt ? d.stumpsAt.t : d.tc + 0.06) - 0.015;
// x: the timing error in windows; da: the aim off the ideal, degrees
const play = (b, x, da, intent = 'ground') => {
  const {q, d, W} = b, shot = {intent, angle: intent === 'block' ? d.ideal : d.ideal + da, t: d.tc - 0.08 + x * W / 1000};
  Object.assign(shot, BAT3D.judge(d, shot, q));
  return BAT3D.meet(d, shot, q, Math.min(Math.max(shot.t + 0.08, d.tc - 0.04), Math.max(d.tc, late(d))));
};
const count = f => { const n = {middle: 0, edge: 0, miss: 0, outside: 0, inside: 0, leading: 0, top: 0, up: 0, down: 0};
  for (const b of balls) { const m = f(b); n[m.cls]++; if (m.edge) n[m.edge]++; if (m.u > 0) n.up++; else n.down++; } return n; };
const typical = b => play(b, (b.g[2] < 0.25 ? 2 : 0.7) * b.g[0], 25 * b.g[1]);
const out = {typical: count(typical), block: count(b => play(b, (b.g[2] < 0.25 ? 2 : 0.7) * b.g[0], 0, 'block')),
  perfect: count(b => play(b, 0, 0)), late: count(b => play(b, 1.5, 0)), early: count(b => play(b, -1.5, 0)),
  veryLate: count(b => play(b, 2.5, 0)), across: count(b => play(b, 0, -75)),
  leave: balls.slice(0, 20).every(b => BAT3D.meet(b.d, {intent: 'leave', angle: 0, t: b.d.tc}, b.q, b.d.tc) === null)};
// the bounce: the same ball when it climbs, and when it keeps low, meets the bat higher and lower
const b0 = balls.find(b => !b.d.spin && b.d.len === 'good');
const vAt = e => { const d = {...b0.d, pb: {...b0.d.pb, e: b0.d.ground.e * e}}; return play({...b0, d}, 0, 0).v; };
out.v = [vAt(0.8), vAt(1), vAt(1.2)];
console.log(JSON.stringify(out));
"""


def page_contact():
    """The page's model of where the ball met the bat (bat3d.js: meet)."""
    node = shutil.which("node")
    if not node:
        print("node not found: the page's contact model was not checked")
        return
    p = subprocess.run([node, "-e", CONTACT_JS, str(ROOT / "webui" / "ballphys.js"), str(ROOT / "webui" / "bat3d.js"),
                        str(ROOT / "webui" / "hawkeye_data.js"), str(ROOT / "webui" / "hawkeye.js")],
                       capture_output=True, text=True, timeout=300)
    assert p.returncode == 0, p.stderr
    r = json.loads(p.stdout)
    pc = lambda n, k: 100 * n[k] / 600
    t = r["typical"]
    # a typical player (three swipes in four within 0.7 of the window, the rest within two) gets about the
    # engine's own T20 mix: 76% off the middle, 13% edged, 11% missed
    assert 70 <= pc(t, "middle") <= 82 and 9 <= pc(t, "edge") <= 19 and 6 <= pc(t, "miss") <= 15, t
    assert pc(r["block"], "miss") < pc(t, "miss") + 2 and pc(r["block"], "middle") >= pc(t, "middle") - 2, r["block"]
    # perfect timing nearly always middles (a ball that moved late can still find an edge)
    assert pc(r["perfect"], "middle") > 92 and r["perfect"]["miss"] == 0, r["perfect"]
    # late by a window and a half: the outside edge or past it; early: the inside; two and a half late: a miss
    assert r["late"]["up"] > 0.9 * 600 and r["late"]["outside"] > 0.5 * 600, r["late"]
    assert r["early"]["down"] > 0.9 * 600 and r["early"]["inside"] > 0.5 * 600, r["early"]
    assert pc(r["veryLate"], "miss") > 95, r["veryLate"]
    # well across the line, on time: the leading edge (or a miss)
    assert r["across"]["leading"] > 0.5 * 600, r["across"]
    assert r["leave"]
    lo, mid, hi = r["v"]
    assert lo < mid - 40 and hi > mid + 40, r["v"]
    print("contact (page): typical player", {k: round(pc(t, k)) for k in ("middle", "edge", "miss")})


BODY_JS = r"""
const fs = require('fs'), url = require('url');
eval(fs.readFileSync(process.argv[1], 'utf8') + ';globalThis.B3BODY = B3BODY;');
(async () => {
  const T = await import(url.pathToFileURL(process.argv[2]).href);
  B3BODY.init(T);
  const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z), W = o => o.getWorldPosition(V());
  const scene = new T.Scene(), mk = () => { const f = B3BODY.rig(); scene.add(f.g); return f; };
  let s = 7; const R = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const out = {};
  // two-bone IK: points in reach are reached, and the elbow bends towards the pole
  { const f = mk(); let err = 0, wrong = 0;
    for (let i = 0; i < 300; i++) {
      f.g.updateMatrixWorld(true);
      const sh = W(f.shR), dir = V(R() - 0.5, R() - 0.5, R() - 0.5).normalize(), t = sh.clone().addScaledVector(dir, 0.08 + 0.46 * R());
      const pole = V(R() - 0.5, R() - 0.5, R() - 0.5).normalize();
      B3BODY.ik2(f.shR, f.elR, t, pole, 0.29, 0.27); f.g.updateMatrixWorld(true);
      err = Math.max(err, W(f.hR).distanceTo(t));
      const e = W(f.elR).sub(sh), ax = t.clone().sub(sh).normalize(), perp = e.clone().addScaledVector(ax, -e.dot(ax));
      const pp = pole.clone().addScaledVector(ax, -pole.dot(ax));
      if (perp.length() > 1e-3 && pp.length() > 0.05 && perp.dot(pp) < 0) wrong++;
    }
    out.ik = {err, wrong};
  }
  // standing and crouching: the feet are on the ground where they were put
  { const f = mk(); let err = 0;
    for (const c of [0, 0.3, 0.55, 0.95]) { B3BODY.stand(f, {crouch: c, hands: 'ready'}); const w = 0.12 + 0.22 * c;
      err = Math.max(err, W(f.ankleL).distanceTo(V(w, 0.07, 0)), W(f.ankleR).distanceTo(V(-w, 0.07, 0))); }
    out.stand = err;
  }
  // walking and running: a foot on the ground stays put (no skating), and each foot is down for its share of the cycle
  out.gait = {};
  for (const v of [1.3, 3.5, 5.5, 7.5]) {
    const f = mk(), dt = 1 / 120; let prev = {}, slip = 0, down = 0, n = 0;
    for (let i = 0; i < 480; i++) {
      f.g.position.z += v * dt; B3BODY.gait(f, dt, v);
      for (const k of ['L', 'R']) {
        const a = W(f['ankle' + k]);
        if (i > 120) { n++; if (a.y < 0.075) { down++; if (prev[k]) slip = Math.max(slip, Math.hypot(a.x - prev[k].x, a.z - prev[k].z) / dt); } }
        prev[k] = a.y < 0.075 ? a : null;
      }
    }
    out.gait[v] = {slip: +slip.toFixed(3), down: +(down / n).toFixed(2)};
  }
  // the bowler: the hand at the release point at the release, for both arms, pace and spin, over and round the
  // wicket, short and tall releases; the front foot down with some of it behind the popping crease; no NaN anywhere
  { let err = 0, foot = 0, heel = -9, bad = 0, scale = [9, 0];
    for (const arm of [1, -1]) for (const spin of [false, true]) for (const side of [0.3, -0.75]) for (const y of spin ? [1.8, 1.95] : [1.9, 2.12]) {
      const f = mk(), D = {rel: V(arm * side, y, -20.12 + 1.22 + 0.5), arm, spin};
      B3BODY.fitBowler(f, D);
      scale = [Math.min(scale[0], D.s), Math.max(scale[1], D.s)];
      for (let t = -1.6; t < 1.8; t += 1 / 120) {
        B3BODY.bowl(f, t, D, 1 / 120);
        if (![f.g.position.x, f.g.position.z, f.pelvis.position.y, f.shR.quaternion.x, f.kneeL.rotation.x].every(Number.isFinite)) bad++;
      }
      f.ftStart = false; B3BODY.bowl(f, 0, D, 0);
      err = Math.max(err, W(f[arm > 0 ? 'hR' : 'hL']).distanceTo(D.rel));
      const ff = W(f[arm > 0 ? 'ankleL' : 'ankleR']);
      foot = Math.max(foot, Math.abs(ff.y - 0.07 * D.s)); heel = Math.max(heel, ff.z - 0.085 * D.s - (-20.12 + 1.22));
    }
    out.bowl = {err, foot, heel, bad, scale};
  }
  // the captured bowling actions (webui/b3bowl.json, only where the pack has been added): each of the eight, over and
  // round the wicket, short and tall: the hand on the ball's line and height at the release and at most 0.6 m behind
  // where the ball is let go (the ball covers that in a frame or two); the front foot down, its heel behind the
  // popping crease; a planted foot does not skate in the run-up and the delivery stride; no NaN anywhere
  if (process.argv[4]) {
    B3BODY.moves(null, JSON.parse(fs.readFileSync(process.argv[4], 'utf8')));
    let err = 0, gap = [9, -9], foot = 0, heel = -9, bad = 0, slip = 0, names = new Set(), evOff = [], evMiss = 0;
    for (const arm of [1, -1]) for (const [spin, wrist, fast] of [[false, false, true], [false, false, false], [true, false, false], [true, true, false]])
      for (const side of [0.3, -0.75]) for (const y of spin ? [1.8, 1.95] : [1.9, 2.12]) {
        const f = mk(), D = {rel: V(arm * side, y, -20.12 + 1.22 + 0.5), arm, spin, wrist, fast, crease: -20.12 + 1.22};
        B3BODY.fitBowler(f, D);
        names.add(D.move);
        const prev = {};
        for (let t = -1.6; t < 2.4; t += 1 / 120) {
          B3BODY.bowl(f, t, D, 1 / 120);
          if (![f.g.position.x, f.g.position.z, f.pelvis.position.y, f.shR.quaternion.x, f.kneeL.rotation.x].every(Number.isFinite)) bad++;
          for (const k of ['L', 'R']) {
            const a = W(f['ankle' + k]), down = a.y < 0.075 * D.s;
            // (not in his first 0.45 s from standing at his mark: the feet go from where he stood to the capture's)
            if (down && prev[k] && t < 0.1 && t > 0.45 - B3BODY.runupTime(D)) slip = Math.max(slip, Math.hypot(a.x - prev[k].x, a.z - prev[k].z) * 120);
            prev[k] = down ? a : null;
          }
        }
        // the tagged moments (B3BODY.bowlEvents, footfalls in bat3d.js): each foot off the ground 1/30 s before its
        // moment and down 1/60 s after it (its ankle's height over its height standing)
        const ev = B3BODY.bowlEvents(D);
        if (!ev) evMiss++;
        else for (const [k, t] of [[arm > 0 ? 'R' : 'L', ev.bfc], [arm > 0 ? 'L' : 'R', ev.ffc]]) {
          const y = u => { B3BODY.bowl(f, u, D, 0); return W(f['ankle' + k]).y - 0.07 * D.s; };
          evOff.push([+y(t - 1 / 30).toFixed(3), +y(t + 1 / 60).toFixed(3)]);
        }
        B3BODY.bowl(f, 0, D, 0);
        const h = W(f[arm > 0 ? 'hR' : 'hL']), ff = W(f[arm > 0 ? 'ankleL' : 'ankleR']);
        err = Math.max(err, Math.hypot(h.x - D.rel.x, h.y - D.rel.y));
        gap = [Math.min(gap[0], D.rel.z - h.z), Math.max(gap[1], D.rel.z - h.z)];
        foot = Math.max(foot, Math.abs(ff.y - 0.07 * D.s)); heel = Math.max(heel, ff.z - 0.085 * D.s - (-20.12 + 1.22));
      }
    out.captured = {err, gap, foot, heel, bad, slip, moves: names.size, evMiss, evUp: Math.min(...evOff.map(e => e[0])), evDown: Math.max(...evOff.map(e => e[1]))};
    B3BODY.moves();
  }
  // the batter: both hands on the handle in the stance, the backlift, a drive, a cut and a pull (left- and right-handed)
  { let err = 0, worst = '';
    for (const h of [1, -1]) {
      const f = mk(); f.g.position.set(-0.42 * h, 0, -1.05); f.g.rotation.y = h * Math.PI / 2;
      const g = f.g.position, A = 0.07;
      const cases = {
        stance: [V(g.x + 0.32 * h, 1.0, -1.15), V(0, -1, 0.1), V(g.x + 0.02 * h, A, -1.29), V(g.x, A, -0.85)],
        backlift: [V(g.x + 0.32 * h, 1.0, -1.15), V(0, 0.85, 0.45), V(g.x + 0.02 * h, A, -1.29), V(g.x + 0.08 * h, A, -0.82)],
        drive: [V(-0.15 * h, 0.85, -1.62), V(0.05 * h, -1, -0.25), V(-0.25 * h, A, -1.75), V(g.x + 0.12 * h, A, -0.96)],
        cut: [V(0.25 * h, 1.15, -1.05), V(0.8 * h, -0.4, 0.1), V(g.x + 0.1 * h, A, -1.2), V(0.05 * h, A, -0.7)],
        pull: [V(-0.2 * h, 1.35, -1.0), V(-0.8 * h, 0.2, 0.3), V(g.x + 0.08 * h, A, -1.17), V(0, A, -0.68)],
      };
      for (const [name, [pos, dir, ff, bf]] of Object.entries(cases)) {
        const d = dir.clone().normalize(), top = pos.clone().addScaledVector(d, -0.03), bot = pos.clone().addScaledVector(d, 0.09);
        B3BODY.batter(f, {top, bot, front: h > 0 ? 'L' : 'R', frontFoot: ff, backFoot: bf});
        const tk = h > 0 ? 'L' : 'R', bk = h > 0 ? 'R' : 'L';
        const e = Math.max(W(f['h' + tk]).distanceTo(top), W(f['h' + bk]).distanceTo(bot));
        const fe = W(f['ankle' + tk]).distanceTo(ff);
        if (e > err) { err = e; worst = name + (h > 0 ? ' R' : ' L'); }
        out['foot_' + name + h] = +fe.toFixed(3);
      }
    }
    out.bat = {err: +err.toFixed(3), worst};
  }
  // the body (section 9.13) worn over the joints: its wrists 7 cm short of the grip, its ankles, knees, hips,
  // elbows and shoulders on the joints; every skinned vertex finite; standing it is about as tall as a man, its
  // soles at the ground; in a drive its knees bend forward, as the joints' do
  if (process.argv[3]) {
    const b = fs.readFileSync(process.argv[3]);
    B3BODY.model(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    const mat = new T.MeshBasicMaterial(), mats = {shirt: mat, trousers: mat, skin: mat, shoe: mat, eye: mat};
    let joint = 0, wrist = 0, bad = 0;
    const verts = f => {
      const m = f.body.mesh, pos = m.geometry.attributes.position, v = V(), lo = V(9, 9, 9), hi = V(-9, -9, -9);
      m.updateMatrixWorld(true);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i); m.applyBoneTransform(i, v); v.applyMatrix4(m.matrixWorld);
        if (![v.x, v.y, v.z].every(Number.isFinite)) bad++;
        lo.min(v); hi.max(v);
      }
      return {lo, hi};
    };
    const bone = (f, n) => W(f.body.bones.find(x => x.name === n));
    const check = f => {
      B3BODY.wear(f);
      for (const [n, j] of [['thigh_l', 'hipL'], ['calf_r', 'kneeR'], ['upperarm_r', 'shR'], ['lowerarm_l', 'elL']])
        joint = Math.max(joint, bone(f, n).distanceTo(W(f[j])));
      const sc = f.g.getWorldScale(V()).x;
      for (const k of ['l', 'r']) wrist = Math.max(wrist, Math.abs(bone(f, 'hand_' + k).distanceTo(W(f['h' + k.toUpperCase()])) - 0.07 * sc));
      return verts(f);
    };
    const st = mk(); B3BODY.dress(st, mats); B3BODY.stand(st, {hands: 'side'}); const sb = check(st);
    out.body = {height: +(sb.hi.y - sb.lo.y).toFixed(3), sole: +sb.lo.y.toFixed(3)};
    const dr = mk(); B3BODY.dress(dr, mats); dr.g.position.set(-0.42, 0, -1.05); dr.g.rotation.y = Math.PI / 2;
    B3BODY.batter(dr, {top: V(-0.15, 0.85, -1.62), bot: V(-0.14, 0.73, -1.65), front: 'L', frontFoot: V(-0.25, 0.07, -1.75), backFoot: V(-0.3, 0.07, -0.96)});
    check(dr);
    // the knee (the calf bone's start) is in front of the line from hip to ankle, in the figure's facing direction
    const fwd = V(0, 0, 1).applyQuaternion(dr.g.quaternion);
    const kneeAhead = k => { const h = bone(dr, 'thigh_' + k), a = bone(dr, 'foot_' + k), kn = bone(dr, 'calf_' + k);
      return kn.clone().sub(h.clone().lerp(a, 0.5)).dot(fwd); };
    out.body.knees = [+kneeAhead('l').toFixed(3), +kneeAhead('r').toFixed(3)];
    const bw = mk(), D = {rel: V(0.3, 2.0, -20.12 + 1.22 + 0.5), arm: 1, spin: false};
    B3BODY.dress(bw, mats); B3BODY.fitBowler(bw, D);
    for (let t = -1.2; t < 1.2; t += 0.05) { B3BODY.bowl(bw, t, D, 0.05); check(bw); }
    const rn = mk(); B3BODY.dress(rn, mats);
    for (let i = 0; i < 60; i++) { rn.g.position.z += 7 / 60; B3BODY.gait(rn, 1 / 60, 7); check(rn); }
    // the fingers curl towards the palm: the middle finger's last joint's reach from the hand bone open, at rest and in a fist
    out.body.tip = [0, 0.5, 1].map(c => { B3BODY.grip(st, c); st.body.mesh.updateMatrixWorld(true);
      return +bone(st, 'middle_03_r').distanceTo(bone(st, 'hand_r')).toFixed(3); });
    out.body.groups = st.body.mesh.geometry.groups.length;
    // what is worn on the head (bat3d.js) hangs on headGroup: standing, and in the drive with the head turned to
    // the ball, the skinned eyes are where that frame says, in front of the middle of the skull and a little below
    out.body.eyes = [st, dr].map(f => {
      const hg = B3BODY.headGroup(f), m = f.body.mesh, g = m.geometry, pos = g.attributes.position;
      B3BODY.wear(f); f.g.updateMatrixWorld(true);
      const eg = g.groups.find(x => x.materialIndex === 4), c = V(), v = V(), seen = new Set();
      for (let i = eg.start; i < eg.start + eg.count; i++) {
        const k = g.index.getX(i);
        if (seen.has(k)) continue;
        seen.add(k); v.fromBufferAttribute(pos, k); m.applyBoneTransform(k, v); c.add(v.applyMatrix4(m.matrixWorld));
      }
      return hg.worldToLocal(c.divideScalar(seen.size)).toArray().map(x => +x.toFixed(4));
    });
    Object.assign(out.body, {joint: +joint.toFixed(6), wrist: +wrist.toFixed(6), bad});
  }
  console.log(JSON.stringify(out));
})().catch(e => { console.error(e.stack); process.exit(1); });
"""


def page_body():
    """People in motion (webui/b3body.js, section 9.10): the IK, the feet, the bowler's release, the batter's hands."""
    node = shutil.which("node")
    if not node:
        print("node not found: the page's bodies were not checked")
        return
    p = subprocess.run([node, "-e", BODY_JS, str(ROOT / "webui" / "b3body.js"), str(ROOT / "webui" / "vendor" / "three" / "three.module.js"),
                        str(ROOT / "webui" / "b3model.bin"), str(BOWL) if BOWL.exists() else ""],
                       capture_output=True, text=True, timeout=300)
    assert p.returncode == 0, p.stderr
    r = json.loads(p.stdout)
    # the IK reaches every point in reach (to well under a millimetre) with the joint bent towards its pole
    assert r["ik"]["err"] < 1e-6 and r["ik"]["wrong"] == 0, r["ik"]
    assert r["stand"] < 1e-6, r["stand"]
    # a planted foot does not skate (under 0.15 m/s at any speed), and is down for about the share of the cycle a
    # walker (60%) or a sprinter (25%) has
    for v, g in r["gait"].items():
        assert g["slip"] < 0.15, (v, g)
    assert 0.55 <= r["gait"]["1.3"]["down"] <= 0.65 and 0.2 <= r["gait"]["7.5"]["down"] <= 0.3, r["gait"]
    # the bowler's hand is at the release point at the release; his front foot is down, its heel behind the
    # popping crease (no drawn no-balls); the whole action is finite
    b = r["bowl"]
    assert b["err"] < 0.01 and b["foot"] < 0.01 and b["heel"] < 0 and b["bad"] == 0, b
    c = r.get("captured")
    if c:
        assert c["moves"] == 8 and c["err"] < 0.01 and 0 <= c["gap"][0] and c["gap"][1] < 0.6, c
        assert c["foot"] < 0.02 and c["heel"] < 0 and c["bad"] == 0 and c["slip"] < 0.5, c
        assert c["evMiss"] == 0 and c["evDown"] < 0.03 and c["evUp"] > c["evDown"], c   # each foot lands at its moment
        print("captured bowling (page):", f"hand on the ball's line to {c['err'] * 1000:.1f} mm,",
              f"{c['gap'][0] * 100:.0f}-{c['gap'][1] * 100:.0f} cm behind its release point, heel",
              f"{-c['heel'] * 100:.0f} cm behind the crease, worst skate {c['slip']:.2f} m/s; feet landing at their moments",
              f"(at least {c['evUp'] * 100:.1f} cm up just before, at most {c['evDown'] * 100:.1f} cm just after)")
    else:
        print("no webui/b3bowl.json: the captured bowling actions were not checked")
    # both hands on the handle (within 2 cm) in the stance, the backlift, a drive, a cut and a pull, both hands of batter
    assert r["bat"]["err"] < 0.02, r["bat"]
    assert all(v < 0.01 for k, v in r.items() if k.startswith("foot_")), r
    # the body over the joints (9.13): on them to well under a millimetre, the wrists 7 cm short of the grip, nothing
    # NaN; standing it is 1.7-1.9 m tall with its soles within 3 cm of the ground; in a drive both knees bend forward
    bd = r["body"]
    assert bd["joint"] < 1e-4 and bd["wrist"] < 1e-4 and bd["bad"] == 0, bd
    assert 1.7 <= bd["height"] <= 1.9 and abs(bd["sole"]) < 0.03, bd
    assert min(bd["knees"]) > 0.02, bd
    # nine groups: the kit's (shirt, trousers, shoes), the skin, the hands (skin, or gloves), the eyes, brows, lashes
    # and hair; the fingers close: the middle finger's last joint is about 17.5 cm from the hand bone open, less at
    # rest, and in a fist comes back to within 12 cm
    assert bd["groups"] == 9, bd
    t0, t5, t1 = bd["tip"]
    assert t0 > 0.16 and t0 > t5 > t1 and t1 < 0.12, bd
    # the helmet, cap or hat stays on the head: the eyes 7 cm in front of the head frame's origin and 1.6 cm below,
    # centred, standing and with the head turned in a drive (they were 10 cm off when hung on the rig's head joint)
    for x, y, z in bd["eyes"]:
        assert abs(x) < 0.01 and abs(y + 0.016) < 0.01 and abs(z - 0.071) < 0.01, bd["eyes"]
    print("bodies (page): worn body", f"{bd['height']:.2f} m, knees forward {min(bd['knees']) * 100:.0f} cm in a drive,",
          f"last finger joint {t0 * 100:.0f}/{t5 * 100:.0f}/{t1 * 100:.0f} cm from the hand open/at rest/in a fist;",
          "eyes under the helmet's frame to", f"{max(abs(z - 0.071) for _, _, z in bd['eyes']) * 1000:.0f} mm;",
          "bowler's hand at the release to", f"{b['err'] * 1000:.1f} mm, heel {-b['heel'] * 100:.0f} cm behind the crease;",
          "worst skate", max(g["slip"] for g in r["gait"].values()), "m/s")


TRACK_JS = r"""
const fs = require('fs');
globalThis.location = {search: ''};
const [bpF, b3F, dataF, hkF, hlF] = process.argv.slice(1);
eval(fs.readFileSync(bpF, 'utf8') + ';globalThis.BP = BP;');
eval(fs.readFileSync(dataF, 'utf8') + ';globalThis.HAWK_DATA = HAWK_DATA;');
eval(fs.readFileSync(hkF, 'utf8') + ';globalThis.HK = HK;');
eval(fs.readFileSync(b3F.replace(/bat3d\.js$/, 'b3ball.js'), 'utf8') + ';globalThis.B3BALL = B3BALL;');
eval(fs.readFileSync(b3F.replace(/bat3d\.js$/, 'b3paint.js'), 'utf8') + ';globalThis.B3PAINT = B3PAINT;');   // the painted textures (bat3d.js reads them)
eval(fs.readFileSync(b3F, 'utf8') + ';globalThis.BAT3D = BAT3D;');
eval(fs.readFileSync(hlF, 'utf8') + ';globalThis.HL = HL;');
const D = HAWK_DATA, out = {};
// the tables: every format, class and phase there, each histogram summing to its total
const sums = [];
for (const f of ['test', 'odi', 't20']) for (const c of ['pace', 'finger', 'wrist']) {
  const phs = f === 'test' ? ['new', 'middle', 'old'] : ['powerplay', 'middle', 'death'];
  for (const p of phs) { sums.push(D.len[f][c][p].reduce((a, b) => a + b, 0)); sums.push(D.speedR[f][c][p].reduce((a, b) => a + b, 0)); }
  for (const w of ['yorker', 'full', 'good', 'short']) sums.push(D.line[f][c][w].reduce((a, b) => a + b, 0));
  if (D.speedQ[f][c].length !== 21) sums.push(-1);
}
out.sums = [Math.min(...sums), Math.max(...sums)];
// the table's own share of yorkers (at the bowler's speed) for T20 pace at the death, against the deliveries drawn
const deliveries = (fmt, kind, phase, n, over) => {
  const ds = [];
  for (let i = 0; i < n; i++) {
    const q = {match_key: `t${fmt}${kind}${i}`, id: i, over, ball: 1 + i % 6, phase,
      bowler: {name: 'B' + (i % 25), kind, arm: 'right', p_wide: 0.04}, striker: {hand: i % 3 ? 'right' : 'left', sr: 130, settled: 0.5},
      state: {format: fmt, innings: 1, venue: 'V'}};
    ds.push(BAT3D.makeDelivery(q));
  }
  return ds;
};
const summ = ds => {
  const n = ds.length, sh = w => ds.filter(d => d.len === w).length / n;
  const sorted = a => [...a].sort((x, y) => x - y), med = a => sorted(a)[Math.floor(a.length / 2)];
  return {yorker: sh('yorker'), short: sh('short'), lenMed: med(ds.map(d => -d.pitchZ)), speedMean: ds.reduce((a, d) => a + d.speed, 0) / n,
    slower: ds.filter(d => d.slower).length / n, lineMed: med(ds.map(d => d.line)),
    ft: ds.filter(d => d.ft).length / n,
    // a full toss reaches the bat before it lands, below the waist
    ftAir: ds.filter(d => d.ft).every(d => !d.bounce || d.bounce.t > d.tc) ? 1 : 0,
    ftHigh: Math.max(0, ...ds.filter(d => d.ft).map(d => d.contact.p[1])),
    // wides at p_wide, all past the line a wide is called at; the rest inside it
    wide: ds.filter(d => d.wide).length / n,
    wideIn: Math.min(9, ...ds.filter(d => d.wide).map(d => Math.max(d.line, -d.line / 0.85 * 0.98))),
    restOut: Math.max(-9, ...ds.filter(d => !d.wide).map(d => Math.max(d.line / 0.75, -d.line / 0.45))),
    aim: Math.max(...ds.map(d => Math.abs(d.stumpsAt.p[0] - d.line * d.hand))),
    bounce: Math.max(...ds.map(d => Math.abs(d.bounce.p[2] - d.pitchZ))),
    bad: ds.filter(d => !Number.isFinite(d.speed + d.pitchZ + d.line + d.tc)).length};
};
out.t20death = summ(deliveries('t20', 'fast medium', 'death', 500, 18));
out.t20pp = summ(deliveries('t20', 'fast medium', 'powerplay', 500, 3));
out.testSpin = summ(deliveries('test', 'off spin', 'middle', 300, 40));
out.fast = summ(deliveries('odi', 'fast', 'middle', 300, 25)).speedMean;
out.medium = summ(deliveries('odi', 'medium', 'middle', 300, 25)).speedMean;
// the highlights' wagon wheel (highlight.js plan): where fours, sixes and singles go, and the length behind an lbw
const BAT = {x: 160, y: 192};
const shots = (runs, n, extra = {}) => {
  const res = [];
  for (let i = 0; i < n; i++) {
    const e = {innings: 1, over: 1 + i % 20, ball: 1 + i % 6, batter_id: 'p' + (i % 40), n: i, phase: ['powerplay', 'middle', 'death'][i % 3],
      plan: 5, hand: i % 4 ? 'right' : 'left', bowl_type: i % 3 ? 'pace' : 'spin', bowl_kind: i % 3 ? 'fast medium' : 'off spin',
      bowler: 'B' + (i % 9), runs, fmt: 't20', ...extra};
    const s = HL.plan(e), h = e.hand === 'left' ? -1 : 1, dx = (s.shot.to.x - BAT.x) * h, dy = s.shot.to.y - BAT.y;
    res.push({a: Math.atan2(dx, -dy) * 180 / Math.PI, len: s.len, speed: s.speed});
  }
  return res;
};
const offShare = xs => xs.filter(x => x.a > 0).length / xs.length;
const f4 = shots(4, 1500), f6 = shots(6, 1500), f1 = shots(1, 1500), lbw = shots(0, 800, {wicket: 'lbw'});
out.hl = {four: offShare(f4), six: offShare(f6), single: offShare(f1),
  lbwShort: lbw.filter(x => x.len === 'short' && x.speed > 110).length / lbw.filter(x => x.speed > 110).length,
  speeds: [Math.min(...f4.map(x => x.speed)), Math.max(...f4.map(x => x.speed))]};
// every field the highlights and the 3D view set keeps the laws, and there is more than one
const seenF = {};
for (const [phase, plans] of Object.entries(HL.FIELDS)) for (const [plan, kinds] of Object.entries(plans)) for (const [kind, list] of Object.entries(kinds)) list.forEach((names, i) => {
  const where = `${phase} ${plan} ${kind} ${i}: `, bad = m => { throw new Error(where + m); };
  for (const fmt of phase === 'test' ? ['test'] : ['t20', 'odi']) {
    const max = phase === 'powerplay' ? 2 : phase === 'middle' && fmt === 'odi' ? 4 : 5, f = HL.keepRules(names, max);
    if (f.length !== 9 || new Set(f).size !== 9) bad('not nine men');
    if (f.some(n => !HL.POS[n])) bad('no such place: ' + f.filter(n => !HL.POS[n]));
    const a = f.map(n => HL.POS[n][0]);
    if (f.filter(n => HL.POS[n][1] >= 0.9).length > max) bad(`more than ${max} deep`);
    if (a.filter(x => x < 0).length > 5) bad('more than five on the leg side');
    if (a.filter(x => x < -95).length > 2) bad('more than two behind square leg');
  }
});
for (let i = 0; i < 600; i++) {
  const e = {innings: 1 + i % 2, over: 1 + i % 20, phase: ['powerplay', 'middle', 'death'][i % 3], plan: [2, 5, 8][i % 7 % 3], hand: i % 4 ? 'right' : 'left', bowl_type: i % 5 < 3 ? 'pace' : 'spin',
    bowler: 'B' + i % 9, fresh: i % 6 === 0, fmt: 't20'};
  const f = HL.fieldFor(e);
  if (new Set(f).size !== 9) throw new Error('not nine men: ' + f);
  if (f.join() !== HL.fieldFor(e).join()) throw new Error('the field changed between two looks');
  (seenF[`${e.phase} ${e.plan} ${e.bowl_type}`] ||= new Set()).add(f.join());
}
if (Object.values(seenF).some(s => s.size < 2)) throw new Error('only one field for a phase');
console.log(JSON.stringify(out));
"""


def page_tracking():
    """Step 8 (section 9.11): the ball-tracking tables (webui/hawkeye_data.js, scripts/build_hawkeye.py) and what the
    page draws from them."""
    node = shutil.which("node")
    if not node:
        print("node not found: the tracking tables were not checked")
        return
    data = ROOT / "webui" / "hawkeye_data.js"
    # only aggregate counts are kept from the source (never its rows): a small file
    assert data.stat().st_size < 40_000, data.stat().st_size
    p = subprocess.run([node, "-e", TRACK_JS, str(ROOT / "webui" / "ballphys.js"), str(ROOT / "webui" / "bat3d.js"), str(data),
                        str(ROOT / "webui" / "hawkeye.js"), str(ROOT / "webui" / "highlight.js")],
                       capture_output=True, text=True, timeout=600)
    assert p.returncode == 0, p.stderr
    r = json.loads(p.stdout)
    assert 9990 <= r["sums"][0] and r["sums"][1] <= 10010, r["sums"]
    d, pp, sp = r["t20death"], r["t20pp"], r["testSpin"]
    # at the death a T20 seamer bowls yorkers and slower balls (in the IPL tracking about 18% and one in six); in the
    # powerplay hardly either, and more short
    # (balls the tracking has landing within 0.25 m of the stumps, or past them, are full tosses: 2.3% of T20 balls,
    # most of them at the death)
    assert 0.07 <= d["yorker"] <= 0.2 and pp["yorker"] < 0.06 and pp["short"] > d["short"], (d, pp)
    assert 0.03 <= d["ft"] <= 0.12 and pp["ft"] < d["ft"], (d, pp)
    assert d["ftAir"] == 1 and d["ftHigh"] < 1.0, d
    # wides come at the rate the engine sends (4% here) and pass the stumps where a wide is called; nothing else does
    for k in (d, pp):
        assert 0.015 <= k["wide"] <= 0.07 and k["wideIn"] >= 0.98 and k["restOut"] <= 1.0, k
    assert d["slower"] > 0.08 and pp["slower"] < d["slower"], (d, pp)
    assert d["speedMean"] < pp["speedMean"], (d, pp)
    # a Test off spinner pitches about 4.4 m out (tracking median), a quick a good 7 m; the line is a little outside off
    assert 4.0 <= sp["lenMed"] <= 4.9 and 6.3 <= pp["lenMed"] <= 8.0, (sp, pp)
    assert 0.05 <= pp["lineMed"] <= 0.3, pp
    # a "fast" bowler is quicker than a "medium" one (about 38-40 m/s against 32-35)
    assert 37 <= r["fast"] <= 41 and 30 <= r["medium"] <= 35.5, (r["fast"], r["medium"])
    # the aim still lands: the ball pitches where it was meant to and passes the stumps on its line; nothing is NaN
    for k in (d, pp, sp):
        assert k["aim"] < 0.02 and k["bounce"] < 0.08 and k["bad"] == 0, k
    # the wagon wheel: fours a little more to the off side, sixes mostly to the leg side, singles about even
    h = r["hl"]
    assert 0.45 <= h["four"] <= 0.72 and h["six"] < 0.45 and 0.35 <= h["single"] <= 0.62, h
    # a seamer's lbw is rarely short (back of a length rarely hits the pad below the knee roll in line)
    assert h["lbwShort"] < 0.15, h
    # speeds in km/h from a slow spinner's (about 75) to a quick's (about 150)
    assert 65 <= h["speeds"][0] and h["speeds"][1] <= 160, h
    print("tracking (page): T20 death", f"{d['yorker']:.0%} yorkers, {d['ft']:.0%} full tosses, {d['slower']:.0%} slower balls;",
          f"Test off spin pitches {sp['lenMed']:.1f} m out; highlights: {h['four']:.0%} of fours and {h['six']:.0%} of sixes to the off side")


def twins():
    node = shutil.which("node")
    if not node:
        print("node not found: the page's copy was not compared")
        return
    cases = [ball(), ball(cs=0.25, w=[-10 * REV, 2.0, -3.0], turn=0.3, pitchX=0.2),
             dict(speed=22.0, relX=-0.7, relY=1.85, pitchX=-0.3, pitchZ=-3.2, e=0.52, mu=0.42,
                  w=spin(30, 0.6, 0.65, 0.35, 1), cs=0.01)]
    p = subprocess.run([node, "-e", JS, str(ROOT / "webui" / "ballphys.js")], input=json.dumps(cases),
                       capture_output=True, text=True, check=True)
    js = json.loads(p.stdout)
    for d, j in zip(cases, js["out"]):
        f = bp.deliver(d)
        for a, b in zip(f["stumps"]["p"] + [f["stumps"]["t"], f["el"], f["az"]], j["stumps"] + [j["t"], j["el"], j["az"]]):
            assert math.isclose(a, b, abs_tol=1e-9), (d, f["stumps"]["p"], j["stumps"])
    seq, i = [0.3, 0.71, 0.05, 0.9, 0.42, 0.66], [0]

    def r():
        i[0] += 1
        return seq[(i[0] - 1) % len(seq)]
    s = bp.swing(r, 39.5, 18, -1, 0.9)
    assert all(math.isclose(s[k], js["sw"][k], abs_tol=1e-12) for k in s), (s, js["sw"])
    g = bp.ground({"pitch_runs": 1.02, "pitch_wkt": 1.08, "venue_runs": 0.97, "venue_wkt": 1, "venue_known": True,
                   "spin_edge": {"runs": 0.05, "wkt": 0.1}}, 0.3, 0.6)
    assert g["kind"] == js["g"]["kind"] and math.isclose(g["decel"], js["g"]["decel"], abs_tol=1e-12), (g, js["g"])
    pb = bp.pitch_ball(g, 0.4, -1.3)
    assert all(math.isclose(pb[k], js["pb"][k], abs_tol=1e-12) for k in pb), (pb, js["pb"])
    roll = bp.fly([0.2, 0.5, -1], [3, 0.8, -14], e=0.4, mu=0.4, maxT=12, decel=g["decel"])
    assert all(math.isclose(a, b, abs_tol=1e-9) for a, b in zip(roll[-1]["p"] + [roll[-1]["t"]], js["roll"]["p"] + [js["roll"]["t"]]))
    hit = bp.intercept(roll, {**bp.FIELDER, "x": 4, "z": -24})
    assert hit["dive"] == js["hit"]["dive"] and math.isclose(hit["t"], js["hit"]["t"], abs_tol=1e-9), (hit, js["hit"])
    assert js["eighth"], "fly's every: 8 is not every eighth sample"
    print("the page's copy (node) agrees")


STROKES_JS = r"""
const B = require(process.argv[1]);
const c = (len, intent, angle, o = {}, feet) => B.choose({len, spin: false, lineAtBat: 0.1, ...o}, {intent, angle, feet});
const out = {
  // behind him, the improvised strokes; the feet pick the foot and open up strokes
  behind: [c('full', 'ground', 175), c('good', 'loft', -165), c('short', 'loft', 140), c('short', 'loft', -160), c('full', 'ground', -155),
           c('good', 'ground', 110, {spin: true}), c('good', 'ground', -140, {spin: true}), c('yorker', 'loft', -20), c('full', 'loft', 40, {}, 'leg')],
  feet: [c('short', 'ground', 30, {}, 'front'), c('good', 'ground', 75, {}, 'back'), c('good', 'block', 0, {}, 'back'),
         c('good', 'loft', -80, {spin: true}, 'out'), c('short', 'loft', 0, {}, 'out')],
  suit: [B.suit({len: 'full', lineAtBat: 0}, 'scoop'), B.suit({len: 'full', lineAtBat: 0.4}, 'scoop'), B.suit({len: 'short', lineAtBat: 0.05}, 'ramp'),
         B.suit({len: 'yorker', lineAtBat: 0.4}, 'helicopter'), B.suit({len: 'full', lineAtBat: 0}, 'cover')],
  block: [c('good', 'block', 0), c('short', 'block', 0)],
  short: [c('short', 'ground', 85), c('short', 'ground', -70), c('short', 'loft', -70), c('short', 'ground', 10), c('short', 'ground', 150)],
  full: [c('full', 'ground', 0), c('full', 'ground', 50), c('full', 'ground', -35, {lineAtBat: 0.1}), c('full', 'ground', -35, {lineAtBat: -0.1}),
         c('full', 'ground', -90), c('full', 'loft', 0), c('full', 'loft', -60), c('full', 'ground', -150)],
  spin: [c('good', 'ground', -80, {spin: true}), c('good', 'loft', -80, {spin: true})],
  leave: c('good', 'leave', 0),
  ok: Object.values(B.S).every(s => s.name && s.hit.length === 3 && (s.fin === 'hold' || (s.fin.length >= 2 && s.fin.every((k, i) => k[0] > (i ? s.fin[i - 1][0] : 0) && k[1].length === 3 && k[2].length === 3)))
    && [s.top, s.via].every(k => k.length === 2 && k.every(v => v.length === 3)) && s.ds >= 0.15 && s.ds <= 0.4 && s.top[1][2] > 0),
};
console.log(JSON.stringify(out));
"""


def page_strokes():
    """The stroke for a ball and a swipe (webui/b3shots.js): a cut or pull to a short one, drives to a full one, a
    flick off the pads, the sweep to a spinner, defence for a tap; every stroke's shape is well formed (its backlift
    with the bat up, its mid-swing, a downswing of 0.15-0.4 s: docs/batting_strokes.md)."""
    node = shutil.which("node")
    if not node:
        print("node not found: the strokes were not checked")
        return
    p = subprocess.run([node, "-e", STROKES_JS, str(ROOT / "webui" / "b3shots.js")], capture_output=True, text=True, check=True)
    r = json.loads(p.stdout)
    assert r["block"] == ["fwdDef", "backDef"], r
    assert r["short"] == ["cut", "pull", "hook", "punch", "glide"], r
    assert r["full"] == ["straight", "cover", "onDrive", "flick", "flick", "loftDrive", "slog", "glance"], r
    assert r["spin"] == ["sweep", "slogSweep"] and r["leave"] is None and r["ok"], r
    assert r["behind"] == ["scoop", "scoop", "ramp", "scoop", "paddle", "reverse", "paddle", "helicopter", "insideOut"], r
    assert r["feet"] == ["cover", "cut", "backDef", "slog", "loftDrive"], r
    s = r["suit"]
    assert s[0] > 0.5 > -0.5 > s[1] and s[2] > 0.5 and s[3] < 0 and s[4] is None, s
    print("strokes (page): cut, pull, drives, flick, sweep, defence, the improvised strokes and footwork chosen as they should be")


def main() -> None:
    flight()
    spinning()
    swing_spread()
    pitches()
    running()
    twins()
    page_contact()
    page_body()
    page_tracking()
    page_strokes()
    print("ball physics tests passed")


def test_ballphys():
    main()


if __name__ == "__main__":
    main()
