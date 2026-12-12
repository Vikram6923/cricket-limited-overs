"""Bowling yourself in the 3D view (docs/bowling_plan.md, section 9: the unit tests), in node (no page, no three.js):
- webui/b3ball.js bowlBall: the scatter (a typical bowler with a middling release spreads it as the research's
  "7 m +- 0.5 m"; better control narrower, tired and a missed release wider), the ball as sent (its length word
  as hawkeye.js says, the stray ones where wides go, a good release never a no-ball, a tap well late sometimes
  one), and makeDelivery(q, ball): the ball pitches and passes where the person's ball did, at its speed, and each
  kind moves its own way (outswing away, inswing in, the cutters, the googly the other way to the leg-break).
Run: python tests/test_bowl3d.py (needs node; skipped without it)."""
import json
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

JS = r"""
const fs = require('fs'), [dir] = process.argv.slice(1);
globalThis.location = {search: ''};
const load = (f, name) => eval(fs.readFileSync(dir + '/' + f, 'utf8') + `;globalThis.${name} = ${name};`);
load('ballphys.js', 'BP'); load('hawkeye_data.js', 'HAWK_DATA'); load('hawkeye.js', 'HK');
load('b3shots.js', 'B3SHOT'); load('b3ball.js', 'B3BALL'); load('b3cpu.js', 'B3CPU');
const B = B3BALL;
const q = (kind = 'right arm fast', i = 0, o = {}) => ({match_key: 'b' + i, id: i, over: 8, ball: 1 + i % 6, phase: 'middle',
  bowler: {name: 'B', kind, arm: /left/.test(kind) ? 'left' : 'right', control: 1, p_wide: 0.03, p_nb: 0.004, spell: 0, ...o},
  striker: {hand: o.hand || 'right', sr: 130, settled: 0.5}, state: {format: 't20', innings: 1, venue: 'V'}});
const sd = a => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
const N = 3000;
const many = (kind, o, opt) => Array.from({length: N}, (_, i) => B.bowlBall(q(kind, i, o), {kind: 'stock', aim: {y: 7, line: 0.1}, ...opt}));
const out = {};
const spread = (balls) => { const s = balls.filter(b => !b.stray); return {len: sd(s.map(b => b.y)), line: sd(s.map(b => b.line)),
  good: s.filter(b => b.len === 'good').length / s.length, stray: balls.filter(b => b.stray).length / balls.length,
  nb: balls.filter(b => b.nb).length / balls.length}; };
out.neutral = spread(many('right arm fast', {}, {}));                    // no tap: a middling release
out.spin = spread(Array.from({length: N}, (_, i) => B.bowlBall(q('off spin', i), {kind: 'offbreak', aim: {y: 4.6, line: 0.05}})));
out.onTime = spread(many('right arm fast', {}, {e: 0}));
out.miss = spread(many('right arm fast', {}, {e: 2.5}));
out.metronome = spread(many('right arm fast', {control: 0.75}, {}));
out.wayward = spread(many('right arm fast', {control: 1.35}, {}));
out.tired = spread(many('right arm fast', {spell: 8}, {}));
out.tiredSpin = B.tiredK(true, 8);
// confidence (plan 4.6, the view's confK: x0.9 at full, x1.1 rattled)
out.confident = spread(many('right arm fast', {}, {conf: 0.9}));
out.rattled = spread(many('right arm fast', {}, {conf: 1.1}));
out.easy = spread(many('right arm fast', {}, {e: 2.5, level: 'easy'}));
out.lateNb = spread(many('right arm fast', {}, {e: 2.2}));
// the ball as sent: its word is hawkeye's
const b0 = B.bowlBall(q(), {kind: 'stock', aim: {y: 7, line: 0.1}, e: 0});
out.word = {len: b0.len, hk: HK.word(b0.y, false, b0.speed / 3.6), keys: Object.keys(b0)};
out.strayLines = many('right arm fast', {p_wide: 0.2}, {}).filter(b => b.stray).map(b => Math.abs(b.line));
// the balls each bowler has
out.balls = {fast: B.ballsFor(q('right arm fast')), medium: B.ballsFor(q('right arm medium')),
  off: B.ballsFor(q('right arm off spin')), leg: B.ballsFor(q('right arm leg spin'))};
// the speeds of the kinds, against the stock ball
const spd = (kind, k) => Array.from({length: 200}, (_, i) => B.bowlBall(q(kind, i), {kind: k, aim: {y: 7, line: 0}}).speed).reduce((a, b) => a + b) / 200;
out.speed = {stock: spd('right arm fast', 'stock'), slower: spd('right arm fast', 'slower'), yorker: spd('right arm fast', 'yorker'),
  flat: spd('right arm off spin', 'flat'), flight: spd('right arm off spin', 'flight'), offbreak: spd('right arm off spin', 'offbreak')};
// the delivery follows the ball as bowled
const follow = [];
for (const [kind, k, y, line, hand] of [['right arm fast', 'stock', 7, 0.1, 'right'], ['right arm fast', 'yorker', 1.0, 0.0, 'left'],
  ['right arm fast medium', 'bouncer', 11, 0.2, 'right'], ['right arm off spin', 'offbreak', 4.5, 0.05, 'right'],
  ['right arm leg spin', 'googly', 4.0, 0.1, 'left'], ['left arm orthodox', 'arm', 4.2, 0.2, 'right'], ['right arm fast', 'stock', -0.6, 0.1, 'right']]) {
  const qq = q(kind, 7, {hand});
  const ball = B.bowlBall(qq, {kind: k, aim: {y, line}, e: 0});
  const d = B.makeDelivery(qq, ball);
  follow.push({k, y: ball.y, line: ball.line, ft: d.ft, bounceZ: d.bounce ? -d.bounce.p[2] : null,
    stumpsX: d.stumpsAt ? d.stumpsAt.p[0] * d.hand : null, speed: d.speed * 3.6, sent: ball.speed, wide: d.wide});
}
out.follow = follow;
// each kind moves its own way: swing (cs, + = which way across), the cutters' seam, the spinners' turn
const avg = (kind, k, f, hand = 'right') => Array.from({length: 40}, (_, i) => { const qq = q(kind, 300 + i, {hand});
  return f(B.makeDelivery(qq, B.bowlBall(qq, {kind: k, aim: {y: k === 'yorker' ? 1 : 6.5, line: 0.1}, e: 0}))); }).reduce((a, b) => a + b) / 40;
const swingAway = d => (d.sw ? d.sw.cs : 0) * d.hand;     // + : towards the batter's off side, away from him
out.swing = {out: avg('right arm fast', 'outswing', swingAway), in: avg('right arm fast', 'inswing', swingAway),
  outLeft: avg('right arm fast', 'outswing', swingAway, 'left')};
out.cut = {off: avg('right arm medium', 'offcut', d => d.turn * d.hand), leg: avg('right arm medium', 'legcut', d => d.turn * d.hand)};
out.turn = {legbreak: avg('right arm leg spin', 'legbreak', d => d.turned || 0), googly: avg('right arm leg spin', 'googly', d => d.turned || 0),
  offbreak: avg('right arm off spin', 'offbreak', d => d.turned || 0)};
// the same ball bowled twice draws the same path (a replay is the same)
const qr = q('right arm fast', 11), br = B.bowlBall(qr, {kind: 'stock', aim: {y: 7, line: 0.1}, e: 0.3});
out.same = JSON.stringify(B.bowlBall(qr, {kind: 'stock', aim: {y: 7, line: 0.1}, e: 0.3})) === JSON.stringify(br)
  && JSON.stringify(B.makeDelivery(qr, br).path) === JSON.stringify(B.makeDelivery(qr, br).path);
// the computer's batter: for each result and each length, the stroke and where it met the bat
const results = {dot: {runs: 0}, one: {runs: 1}, two: {runs: 2}, four: {runs: 4}, six: {runs: 6}, bowled: {runs: 0, wicket: 'bowled'},
  lbw: {runs: 0, wicket: 'lbw'}, behind: {runs: 0, wicket: 'caught_keeper'}, caught: {runs: 0, wicket: 'caught_fielder'},
  cab: {runs: 0, wicket: 'caught_bowler'}, stumped: {runs: 0, wicket: 'stumped'}, wide: {runs: 0, extra: 'w', extra_runs: 1},
  legbye: {runs: 0, extra: 'lb', extra_runs: 1}, runout: {runs: 1, wicket: 'run_out'}};
const cpu = [];
for (const [kind, k] of [['right arm fast', 'stock'], ['right arm off spin', 'offbreak'], ['right arm leg spin', 'legbreak']]) {
  for (const [y, line] of [[1.0, 0.0], [3.5, 0.1], [6.5, 0.2], [6.5, 0.45], [10.5, 0.1], [-0.6, 0.1]]) {
    for (let i = 0; i < 6; i++) {
      const qq = q(kind, 500 + i, {hand: i % 2 ? 'left' : 'right'});
      const yy = /spin/.test(kind) && y > 0 ? y * 0.65 : y;
      const d = B.makeDelivery(qq, B.bowlBall(qq, {kind: k, aim: {y: yy, line}, e: 0}));
      for (const [name, e] of Object.entries(results)) {
        const s = B3CPU.shotFor(d, {...e, n: i}, qq);
        cpu.push({res: name, len: d.ft ? 'fulltoss' : d.len, spin: d.spin, intent: s.intent, stroke: s.stroke, contact: s.contact,
          edge: s.edge, thick: s.thick, fw: s.fw && s.fw.kind});
      }
    }
  }
}
out.cpu = cpu;
// swiping the ball (step 9): a swipe up the screen, L of its height, ending dx across, bowed by bulge, wobbling
const H = 600, swipe = (L, dx = 0, bulge = 0, dur = 250, wob = 0) => Array.from({length: 21}, (_, i) => {
  const t = i / 20;
  return {x: 300 + dx * H * t + bulge * H * Math.sin(Math.PI * t) + (i % 2 ? wob : -wob) * H * (i > 0 && i < 20), y: 500 - L * H * t, t: dur * t};
});
const SW = (pts, o = {}) => B.swipeBall(pts, {H, hand: 1, spin: false, kind: 'stock', kinds: ['stock', 'outswing', 'inswing', 'slower', 'bouncer', 'yorker'], ...o});
out.swipe = {good: SW(swipe(0.42)), yorker: SW(swipe(0.72)), bouncer: SW(swipe(0.15)), toLeg: SW(swipe(0.42, 0.2)),
  toLegLeft: SW(swipe(0.42, 0.2), {hand: -1}), out: SW(swipe(0.42, 0, 0.06)), in: SW(swipe(0.42, 0, -0.06)),
  outLeft: SW(swipe(0.42, 0, 0.06), {hand: -1}), slow: SW(swipe(0.42, 0, 0, 600)), wobbly: SW(swipe(0.42, 0, 0, 250, 0.02)),
  spin: SW(swipe(0.42, 0, 0.06), {spin: true, kind: 'offbreak'}), bouncerKept: SW(swipe(0.42, 0, 0.06), {kind: 'bouncer'}),
  short: SW(swipe(0.05)), down: SW(swipe(-0.4))};
const dd = B.makeDelivery(q(), B.bowlBall(q(), {kind: 'stock', aim: {y: 7, line: 0.1}, e: 0}));
out.cpuSame = JSON.stringify(B3CPU.shotFor(dd, {runs: 4, n: 3}, q())) === JSON.stringify(B3CPU.shotFor(dd, {runs: 4, n: 3}, q()));
// the release meter, the confidence and what the engine is told (moved from bat3d.js)
out.rel = {mark: B.relErr(1.2, 1.5, 0.12), edge: B.relErr(1.2 + 0.12, 1.5, 0.12), early: B.relErr(1.2 - 0.24, 1.5, 0.12),
  lead: B.REL_LEAD, w: B.REL_W, words: [0, 0.2, -0.6, 0.8, 1.5, -2, null].map(B.relWord)};
const W = {wicket: {runs: 0, wicket: 'bowled'}, runOut: {runs: 1, wicket: 'run_out'}, dot: {runs: 0}, single: {runs: 1},
  four: {runs: 4}, six: {runs: 6}, wide: {runs: 0, extra: 'w'}};
out.conf = {wicket: B.confNext(0, 1, W.wicket), six: B.confNext(0, 0, W.six), top: B.confNext(1, 1, W.wicket),
  runOut: B.confNext(0, 0, W.runOut), dot: B.confNext(0, 0, W.dot), fade: B.confNext(1, 0, W.single), four: B.confNext(0, 0, W.four),
  wide: B.confNext(0, 0, W.wide), floor: B.confNext(-1, -1, W.six), k: [B.confK(1), B.confK(0), B.confK(-1)],
  form: [B.formK(q(), 0), B.formK(q('right arm fast', 0, {control: 1.35, spell: 8}), 0.5),
    1.35 * B.tiredK(false, 8) * B.confK(0.5), B.formK(q('right arm fast', 0, {control: 3}), 0)]};
out.rec = [];
for (const [k, y, line, hand] of [['stock', 7, 0.1, 'right'], ['stock', 7, 0.1, 'left'], ['yorker', 1.0, 0.0, 'right'], ['stock', -0.6, 0.1, 'right']]) {
  const qq = q('right arm fast', 5, {hand}), ball = B.bowlBall(qq, {kind: k, aim: {y, line}, e: 0}), d = B.makeDelivery(qq, ball);
  const r = B.bowledRecord(d, ball), st = d.stumpsAt || d.contact;
  out.rec.push({r, ball: {y: ball.y, line: ball.line, kind: ball.kind, q: ball.q}, ft: !!d.ft, bounceY: d.bounce ? -d.bounce.p[2] : null,
    stLine: st ? st.p[0] * d.hand : null, speed: d.speed * 3.6});
}
console.log(JSON.stringify(out));
"""


def run() -> dict:
    p = subprocess.run(["node", "-e", JS, str(ROOT / "webui")], capture_output=True, text=True, timeout=300)
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout)


def main() -> None:
    if not shutil.which("node"):
        print("skipped: no node")
        return
    o = run()
    meter_and_record(o)
    n = o["neutral"]
    # a typical bowler, middling release: the research's 7 m +- 0.5 m (within the tracked good-length spread, 0.83 to
    # 0.88 m, which holds his changes of length too); across 0.12 m; most balls aimed at 7 m are a good length
    assert 0.45 < n["len"] < 0.65 and 0.1 < n["line"] < 0.14 and n["good"] > 0.75, n
    assert 0.25 < o["spin"]["len"] < 0.5 and o["spin"]["good"] > 0.6, o["spin"]
    assert o["onTime"]["len"] < 0.8 * n["len"] and o["miss"]["len"] > 1.4 * n["len"], (o["onTime"], o["miss"])
    assert o["metronome"]["len"] < n["len"] < o["wayward"]["len"] and o["tired"]["len"] > 1.15 * n["len"]
    assert o["confident"]["len"] < n["len"] < o["rattled"]["len"] and o["confident"]["line"] < o["rattled"]["line"]
    assert 1.04 < o["tiredSpin"] < 1.06
    assert abs(o["easy"]["len"] - n["len"]) < 0.05, o["easy"]               # Easy: no release, a middling one
    # stray balls: about twice his wide rate on a middling release, rarer on time, more on a miss; they go wide
    assert 0.04 < n["stray"] < 0.08 and o["onTime"]["stray"] < n["stray"] < o["miss"]["stray"], (n, o["onTime"], o["miss"])
    assert sum(x > 0.5 for x in o["strayLines"]) > 0.8 * len(o["strayLines"]), o["strayLines"][:20]
    # no-balls: never on time or without a tap; sometimes from a tap well late
    assert n["nb"] == 0 and o["onTime"]["nb"] == 0 and 0.005 < o["lateNb"]["nb"] < 0.2, (n["nb"], o["lateNb"])
    assert o["word"]["len"] == o["word"]["hk"], o["word"]
    assert set(o["word"]["keys"]) >= {"kind", "len", "y", "line", "speed", "q", "nb", "aim", "spin"}
    b = o["balls"]
    assert b["fast"] == ["stock", "outswing", "inswing", "slower", "bouncer", "yorker"], b
    assert "offcut" in b["medium"] and "googly" in b["leg"] and "arm" in b["off"] and "googly" not in b["off"], b
    s = o["speed"]
    assert 0.8 < s["slower"] / s["stock"] < 0.9 and s["yorker"] > s["stock"] and s["flight"] < s["offbreak"] < s["flat"], s
    for f in o["follow"]:
        if f["ft"]:                                    # a full toss: past the stumps before it lands
            assert f["y"] < 0.25, f
            continue
        assert abs(f["bounceZ"] - f["y"]) < 0.05 and abs(f["stumpsX"] - f["line"]) < 0.03, f
        assert abs(f["speed"] - f["sent"]) < 0.2 and not f["wide"], f
    assert any(f["ft"] for f in o["follow"])
    sw = o["swing"]
    assert sw["out"] > 0.005 > -0.005 > sw["in"] and sw["outLeft"] > 0.005, sw
    assert o["cut"]["off"] < -0.2 and o["cut"]["leg"] > 0.2, o["cut"]
    t = o["turn"]
    assert t["legbreak"] > 0 > t["googly"] and t["offbreak"] < 0, t
    assert o["same"]
    cpu_batter(o)
    swipe_grades(o["swipe"])
    print("bowling in 3D:", json.dumps({k: o[k] for k in ("neutral", "onTime", "miss", "speed", "swing", "cut", "turn")}))


BACK = {"pull", "hook", "cut", "upper", "glide", "punch", "backDef", "ramp"}
DRIVES = {"straight", "cover", "onDrive", "loftDrive", "loftCover", "square", "helicopter"}


def cpu_batter(o: dict) -> None:
    """The computer's batter plays a real stroke for the ball (no pull to a yorker, no drive to a bouncer) and
    meets it as the result needs (no middled lbw)."""
    rows = o["cpu"]
    assert len(rows) > 1000
    for x in rows:
        if x["len"] in ("yorker", "fulltoss", "full"):
            assert x["stroke"] not in ("pull", "hook", "upper", "backDef", "punch"), x    # (a wide full one is cut)
        if x["len"] == "short" and x["fw"] != "out":
            assert x["stroke"] not in DRIVES - {"loftDrive"} and x["stroke"] not in ("fwdDef", "sweep", "slogSweep"), x
        r, c = x["res"], x["contact"]
        if r in ("lbw", "stumped", "legbye"):
            assert c in ("miss", None), x
        if r == "bowled":
            assert c == "miss" or (c == "edge" and x["edge"] == "inside"), x
        if r == "behind":
            assert c == "edge" and x["edge"] == "outside" and not x["thick"], x
        if r == "six":
            assert x["intent"] == "loft" and c in ("middle", "edge"), x
        if r == "wide":
            assert x["intent"] == "leave" and x["stroke"] is None, x
        if r == "stumped":
            assert x["fw"] == "out", x
        if x["intent"] == "leave":
            assert x["stroke"] is None and c is None or r in ("lbw",), x
    # the dots are a mix: some left, most blocked, some beaten, some edged (CONTACT_GIVEN)
    dots = [x for x in rows if x["res"] == "dot"]
    share = lambda f: sum(map(f, dots)) / len(dots)  # noqa: E731
    assert 0.05 < share(lambda x: x["intent"] == "leave") < 0.4 and 0.1 < share(lambda x: x["contact"] == "miss") < 0.4
    assert 0.03 < share(lambda x: x["contact"] == "edge") < 0.2, share(lambda x: x["contact"] == "edge")
    fours = [x for x in rows if x["res"] == "four"]
    assert len({x["stroke"] for x in fours}) >= 6, {x["stroke"] for x in fours}          # not the same shot each time
    assert o["cpuSame"]


def swipe_grades(w: dict) -> None:
    """Swiping the ball (step 9): length from the swipe's length, line from where it ends, swing from its bend,
    the slower ball from a slow one, and a wobble graded down; a flick too short or downwards is no swipe."""
    g = w["good"]
    assert g["ok"] and abs(g["aim"]["y"] - 7.0) < 0.3 and abs(g["aim"]["line"]) < 0.01 and g["kind"] == "stock" and g["pen"] == 0, g
    assert w["yorker"]["aim"]["y"] < 1.2 and w["bouncer"]["aim"]["y"] > 12, w
    assert abs(w["toLeg"]["aim"]["line"] + 0.4) < 0.01 and abs(w["toLegLeft"]["aim"]["line"] - 0.4) < 0.01, w
    assert w["out"]["kind"] == "outswing" and w["in"]["kind"] == "inswing" and w["outLeft"]["kind"] == "inswing", w
    assert w["out"]["pen"] < 0.2 and w["in"]["pen"] < 0.2, w                 # a clean bend is not a wobble
    assert w["slow"]["kind"] == "slower" and w["wobbly"]["pen"] > 0.5, w
    assert w["spin"]["kind"] == "offbreak" and abs(w["spin"]["aim"]["y"] - 4.62) < 0.3, w
    assert w["bouncerKept"]["kind"] == "bouncer", w
    assert not w["short"]["ok"] and not w["down"]["ok"], w


def meter_and_record(o: dict) -> None:
    """The release meter's error and word, the confidence after a ball, the scatter's k before the release, and the
    record the engine is told (b3ball.js: relErr, relWord, confNext, confK, formK, bowledRecord)."""
    r = o["rel"]
    assert r["lead"] == 0.3 and r["w"] == 0.12
    assert abs(r["mark"]) < 1e-9 and abs(r["edge"] - 1) < 1e-9 and abs(r["early"] + 2) < 1e-9, r
    assert r["words"] == ["Perfect release", "Perfect release", "Good, early", "Good, late", "Too late", "Too early", "No release"], r
    c = o["conf"]
    assert abs(c["wicket"] - 0.5) < 1e-9 and abs(c["six"] + 0.3) < 1e-9 and c["top"] == 1 and c["floor"] == -1, c
    assert c["runOut"] == 0 and abs(c["dot"] - 0.1) < 1e-9 and abs(c["fade"] - 0.8) < 1e-9, c   # a run out is not his; old balls fade
    assert abs(c["four"] + 0.2) < 1e-9 and abs(c["wide"] + 0.3) < 1e-9, c
    assert [round(x, 9) for x in c["k"]] == [0.9, 1, 1.1], c["k"]
    f = c["form"]
    assert abs(f[0] - 1) < 1e-9 and abs(f[1] - f[2]) < 1e-9 and abs(f[3] - 1.5) < 1e-9, f     # control capped at 1.5
    for x in o["rec"]:
        rec = x["r"]
        assert set(rec) == {"kind", "y", "line", "speed", "q", "nb", "spin", "aim"}, rec
        assert rec["kind"] == x["ball"]["kind"] and rec["q"] == x["ball"]["q"] and rec["spin"] is False, x
        if x["ft"] or x["bounceY"] is None:
            assert rec["y"] == x["ball"]["y"], x                                    # a full toss: the aim's length
        else:
            assert abs(rec["y"] - x["bounceY"]) < 0.001 and abs(rec["y"] - x["ball"]["y"]) < 0.05, x   # where it pitched
        assert abs(rec["line"] - x["stLine"]) < 0.001, x                           # where it passed his stumps, + off side
        assert abs(rec["speed"] - x["speed"]) < 0.051, x
    lines = [x["r"]["line"] for x in o["rec"][:2]]
    assert abs(lines[0] - lines[1]) < 0.08, lines                               # off side for a left-hander too


def test_bowl3d():
    main()


if __name__ == "__main__":
    main()
