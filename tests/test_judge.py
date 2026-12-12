"""The 3D batting view's judging and its states, tested directly in node (no page, no three.js):
- webui/b3ball.js: judge (timing, direction, level, offset, footwork, improvised strokes), meet (where the ball met
  the bat), contactAt (where his feet take him);
- webui/b3flow.js: the states' table (what may follow what, what the person may do in each) and its machine.
Run: python tests/test_judge.py (needs node; skipped without it)."""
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
load('b3shots.js', 'B3SHOT'); load('b3ball.js', 'B3BALL'); load('b3flow.js', 'B3FLOW');
const B = B3BALL, F = B3FLOW;
const q = (kind = 'right arm fast', over = 8, i = 0) => ({match_key: 'j' + i, id: i, over, ball: 1 + i % 6, phase: 'middle',
  bowler: {name: 'B', kind, arm: 'right'}, striker: {hand: 'right', sr: 130, settled: 0.5}, state: {format: 't20', innings: 1, venue: 'V'}});
const out = {};
// the same question draws the same ball
const q0 = q(), d0 = B.makeDelivery(q0);
out.same = JSON.stringify(B.makeDelivery(q0).path) === JSON.stringify(d0.path);
// timing: perfect, then a window late; a perfect shot, aimed at the ideal
const shot = (d, dt, o = {}) => ({intent: 'ground', angle: d.ideal, t: d.tc - B.LEAD + dt, ...o});
const j = (d, s, qq = q0) => B.judge(d, s, qq);
const p = j(d0, shot(d0, 0)), late1 = j(d0, shot(d0, p.W / 1000)), late3 = j(d0, shot(d0, 3 * p.W / 1000));
out.timing = {perfect: p.q, err: p.err, oneWindow: late1.q, threeWindows: late3.q, W: p.W};
// across the line: 90 degrees off the ideal
out.across = j(d0, shot(d0, 0, {angle: d0.ideal + 90})).q;
// the level widens the window; the offset moves where 'on time' is
B.setTiming({level: () => 'easy'}); out.easyW = j(d0, shot(d0, 0)).W;
B.setTiming({level: () => 'hard'}); out.hardW = j(d0, shot(d0, 0)).W;
B.setTiming({level: () => 'normal', offset: () => 40}); out.offsetErr = j(d0, shot(d0, 0.04)).err;
B.setTiming({offset: () => 0});
// leave and block
out.leave = j(d0, {intent: 'leave'});
out.block = j(d0, {intent: 'block', t: d0.tc - B.LEAD}).q;
// meet: on time and straight, the middle; two and a half windows late, a miss; a leave, nothing
const m = (d, dt, o = {}) => { const s = shot(d, dt, o); Object.assign(s, j(d, s)); return B.meet(d, s, q0, d.tc); };
// (over many balls: the seam's late movement can still find an edge on time)
const many = Array.from({length: 60}, (_, i) => B.makeDelivery(q(['right arm fast', 'off spin', 'leg spin'][i % 3], 1 + i % 20, 200 + i)));
const share = (dt, cls) => many.filter(d => m(d, dt * j(d, shot(d, 0)).W / 1000).cls === cls).length / many.length;
out.meet = {onTime: share(0, 'middle'), veryLate: share(2.5, 'miss'), leave: B.meet(d0, {intent: 'leave'}, q0, d0.tc)};
// footwork: down the pitch meets a spinner earlier and further up; back, later; forward to a bouncer costs quality
const spin = Array.from({length: 40}, (_, i) => B.makeDelivery(q('off spin', 10, i))).find(d => d.len === 'good');
const tc0 = spin.tc, zc0 = spin.zc;
B.contactAt(spin, {kind: 'out', adv: 1.5}); out.charge = {earlier: spin.tc < tc0, further: spin.zc < zc0 - 1};
B.contactAt(spin, null); out.chargeBack = Math.abs(spin.tc - tc0) < 1e-9;
const shortQ = Array.from({length: 60}, (_, i) => q('right arm fast', 18, 100 + i)).find(x => B.makeDelivery(x).len === 'short');
const sd = B.makeDelivery(shortQ);
out.feet = {front: B.feetFit(sd, {kind: 'front'}), back: B.feetFit(sd, {kind: 'back'}), none: B.feetFit(sd, null)};
// an improvised stroke: a scoop to a full ball on the stumps against one wide outside off
const full = {...d0, len: 'full', lineAtBat: 0}, wide = {...d0, len: 'full', lineAtBat: 0.45};
const sc = (d) => j(d, shot(d, 0, {stroke: 'scoop', angle: 180})).q;
out.scoop = {suits: sc(full), wide: sc(wide)};
// the states
out.flow = {
  ball: ['runup', 'flight', 'wait', 'post', 'replay', 'hold', 'ready'].every((s, i, a) => F.allowed(i ? a[i - 1] : 'ready', s)),
  skipBack: F.allowed('ready', 'flight'), anyReady: Object.keys(F.FLOW).every(s => F.allowed(s, 'ready') && F.allowed(s, 'idle')),
  shotOnlyInFlight: Object.keys(F.FLOW).filter(s => F.can(s, 'shot')), feet: Object.keys(F.FLOW).filter(s => F.can(s, 'feet')),
  next: Object.keys(F.FLOW).filter(s => F.can(s, 'next')),
  every: Object.values(F.FLOW).every(v => v.to.every(t => t in F.FLOW)),
  // bowling: aim between balls, the release in the run-up, and never the batter's shot or feet (nor he the bowler's)
  aim: Object.keys(F.FLOW).filter(s => F.can(s, 'aim', 'bowl')), release: Object.keys(F.FLOW).filter(s => F.can(s, 'release', 'bowl')),
  bowlerBats: Object.keys(F.FLOW).filter(s => F.can(s, 'shot', 'bowl') || F.can(s, 'feet', 'bowl')),
  batterBowls: Object.keys(F.FLOW).filter(s => F.can(s, 'aim') || F.can(s, 'release')),
};
const o = {st: 'ready'}, M = F.machine(o);
const warn = console.warn; console.warn = () => {};
M.go('runup'); M.go('flight'); M.go('ready'); M.go('post'); const inside = M.asIf('flight', () => o.st);
console.warn = warn;
out.machine = {st: o.st, bad: M.bad, inside, can: M.can('skip')};
let threw = false; try { M.go('nowhere'); } catch (e) { threw = true; } out.machine.threw = threw;
console.log(JSON.stringify(out));
"""


def main() -> None:
    node = shutil.which("node")
    if not node:
        print("node not found: judging not tested")
        return
    p = subprocess.run([node, "-e", JS, str(ROOT / "webui")], capture_output=True, text=True, timeout=120)
    assert p.returncode == 0, p.stderr
    r = json.loads(p.stdout)
    if __debug__ and "-v" in __import__("sys").argv:
        print(json.dumps(r, indent=1))
    assert r["same"], "the same question must draw the same ball"
    t = r["timing"]
    assert abs(t["err"]) < 1e-6 and t["perfect"] > t["oneWindow"] + 0.4 and t["oneWindow"] > t["threeWindows"] + 0.4, t
    assert r["across"] < t["perfect"] - 0.2, r["across"]
    assert abs(r["easyW"] / t["W"] - 1.5) < 1e-9 and abs(r["hardW"] / t["W"] - 0.7) < 1e-9, (r["easyW"], r["hardW"])
    assert abs(r["offsetErr"]) < 1e-6, r["offsetErr"]            # 40 ms late, with a 40 ms offset: on time
    assert r["leave"]["err"] is None and r["block"] > 0.4, (r["leave"], r["block"])
    assert r["meet"]["onTime"] > 0.8 and r["meet"]["veryLate"] > 0.9 and r["meet"]["leave"] is None, r["meet"]
    assert r["charge"] == {"earlier": True, "further": True} and r["chargeBack"], r
    f = r["feet"]
    assert f["front"] < f["none"] and f["back"] >= f["none"], f
    assert r["scoop"]["suits"] > r["scoop"]["wide"] + 0.3, r["scoop"]
    fl = r["flow"]
    assert fl["ball"] and not fl["skipBack"] and fl["anyReady"] and fl["every"], fl
    assert fl["shotOnlyInFlight"] == ["flight"] and sorted(fl["feet"]) == ["flight", "runup"] and fl["next"] == ["ready"], fl
    assert fl["aim"] == ["ready"] and fl["release"] == ["runup"] and not fl["bowlerBats"] and not fl["batterBowls"], fl
    mc = r["machine"]
    assert mc == {"st": "post", "bad": ["ready>post"], "inside": "flight", "can": True, "threw": True}, mc
    print(f"judging tests passed: perfect {t['perfect']:.2f}, a window late {t['oneWindow']:.2f}, across the line "
          f"{r['across']:.2f}; on time {100 * r['meet']['onTime']:.0f}% middled; window {t['W']:.0f} ms (easy x1.5, hard x0.7); charge, feet, scoop and the states as they should be")


if __name__ == "__main__":
    main()
