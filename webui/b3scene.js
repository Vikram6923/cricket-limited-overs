/* How the players mark a moment in the 3D view: the TV shot that goes with a card (b3show.js). The picture cuts to
   the people it is about, placed for the shot beside the middle of the pitch: a batter raises his bat for a fifty,
   takes his helmet off for a hundred, the pair meet and touch gloves on their partnership, a bowler holds the ball
   up for his five with the others clapping, and the batter who is out walks off. What they do follows how cricketers
   do it (docs/celebrations.md has the sources). Which of the ways a man marks a hundred goes by his name, so each
   has his own.
     A scene is posed from its own clock (t, seconds from the cut) by the same joints and IK as the rest
   (b3body.js); the bat is held as a runner holds it. end() gives back what a scene took (the helmet). */
'use strict';

const B3SCENE = (() => {
  /* env: {T, S: () => the view, B3BODY, placeBat, runBat, placeBall, reduced, room} */
  function make(env) {
    const {T, B3BODY, placeBat, runBat, placeBall} = env;
    const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), lerp = (a, b, k) => a + (b - a) * k;
    const sm = k => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
    const ramp = (t, a, b) => sm((t - a) / (b - a));
    const hash = s => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
    // the shot's own axes: O beside the middle of the pitch, F towards the camera (into the sun, so the faces are
    // lit), R the camera's right
    const O = V(1.1, 0, -8.6), F = V(-0.82, 0, 0.572).normalize(), R = V(F.z, 0, -F.x);
    const at = (r, f) => O.clone().addScaledVector(R, r).addScaledVector(F, f);
    const yawTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
    const FACE = Math.atan2(F.x, F.z);
    let C = null;

    const turn = (f, yaw, k = 1) => {
      let d = yaw - f.g.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      f.g.rotation.y += d * k;
    };
    const local = (f, x, y, z) => { f.g.updateMatrixWorld(true); return f.g.localToWorld(V(x, y, z)); };
    const handOf = f => (f === env.S().figs.ns ? ((env.S().q.non_striker || {}).hand === 'left' ? -1 : 1) : env.S().d.hand);
    /* which side (figure's x) his bat hand is, as a runner carries it: the right for a right-hander (-x) */
    const batSide = f => -handOf(f), sideKey = s => (s > 0 ? 'L' : 'R');
    const batOf = f => (f === env.S().figs.ns ? env.S().nsBat : env.S().bat);
    /* the bat in his bat hand, its blade along dir (world) */
    const holdBat = (f, dir) => {
      const hand = f['h' + sideKey(batSide(f))].getWorldPosition(V());
      placeBat(batOf(f), hand, dir);
      B3BODY.batHands(f, dir, handOf(f), 0, 0, 1, true);
    };
    const down = (f, s) => V(s * 0.12, -0.96, 0.27).applyQuaternion(f.g.quaternion);

    /* ---------------------------------------------------------------- the body between the big gestures
       A man standing is never still and never symmetrical: his weight is over one leg, he sways and breathes, when he
       turns he steps round rather than spinning on the spot, and an arm sent somewhere swings there, a little past
       it, and settles. men holds that for each of them (where his feet are planted, his arms' and bat's motion). */
    const LEN = B3BODY.L, LEG = LEN.thigh + LEN.shin, TAU = 2 * Math.PI;
    const REST = s => [s * 0.27, -0.07, 0.06];                       // an arm hanging, in the spine's frame (left +x)
    const mind = f => {
      let m = C.men.get(f);
      if (!m) C.men.set(f, m = {seed: (hash(f.slot || '') % 628) / 100 + C.men.size, arms: {}, bat: null, feet: null, step: null, t: -9, hip: 0});
      return m;
    };
    /* from what he was doing into what he does now (standing, walking, running, a captured move) without a jump: his
       pose as he changed, carried along with him, turned into the new one over a quarter of a second */
    function doing(f, what, pose, over = 0.28) {
      const m = mind(f), now = C.t;
      if (m.what && m.what !== what && now - m.done < 0.12) { m.from = B3BODY.grab(f, {q: {}, p: V()}); m.from.p.sub(m.at); m.t0 = now; }
      m.what = what; m.done = now;
      pose();
      const k = m.from ? ramp(now, m.t0, m.t0 + over) : 1;
      m.at = f.g.position.clone();
      if (k >= 1) m.from = null;
      else { m.from.p.add(m.at); B3BODY.blend(f, m.from, k); m.from.p.sub(m.at); }
      if (what === 'stand') reach(f, m);
    }
    /* his arms to the hands' places (swing), the elbows turning smoothly to where they belong from wherever they were:
       worked out from the body as it is now, so no arm is blended the long way round */
    function reach(f, m) {
      for (const [key, s] of [['L', 1], ['R', -1]]) {
        const a = m.arms[key], w = elbow(s, a.x[1], a.x[2]).normalize();
        a.pole = a.pole ? a.pole.lerp(w, a.ease).normalize() : w;
        B3BODY.ik2(f['sh' + key], f['el' + key], f.spine.localToWorld(V(...a.x)), a.pole.clone().transformDirection(f.spine.matrixWorld), LEN.upper, LEN.fore);
      }
      f.g.updateMatrixWorld(true);
    }
    /* x moved towards to as a damped spring (hz: how quick, z: 1 no overshoot), in place */
    const spring = (x, v, to, dt, hz = 1.7, z = 0.72) => {
      const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n, w = TAU * hz;
      for (let k = 0; k < n; k++) for (let i = 0; i < x.length; i++) { v[i] += (w * w * (to[i] - x[i]) - 2 * z * w * v[i]) * h; x[i] += v[i] * h; }
    };
    /* his arms on their way to where they are wanted: arms {L, R} in the spine's frame, what is missing hangs */
    function swing(f, m, o, dt) {
      f.g.updateMatrixWorld(true);
      for (const [key, s] of [['L', 1], ['R', -1]]) {
        if (!m.arms[key]) {
          const x = f.spine.worldToLocal(f['h' + key].getWorldPosition(V())), mid = V(s * LEN.shW, LEN.shY, 0).add(x).multiplyScalar(0.5);
          m.arms[key] = {x: x.toArray(), v: [0, 0, 0], pole: f.spine.worldToLocal(f['el' + key].getWorldPosition(V())).sub(mid).normalize()};
        }
        const a = m.arms[key];
        a.ease = 1 - Math.exp(-dt * 9);
        const to = o[key] || REST(s), d = Math.hypot(to[0] - s * LEN.shW, to[1] - LEN.shY, to[2]), k = Math.min(1, 0.545 / d);
        // round in front of him and out, not straight past the shoulder
        const out = 0.34 * Math.min(1, Math.abs(to[1] - a.x[1]) / 0.6), was = a.x.slice();
        spring(a.x, a.v, [s * LEN.shW + (to[0] - s * LEN.shW) * k + s * 0.4 * out, LEN.shY + (to[1] - LEN.shY) * k, to[2] * k + out], dt, o.quick || 1.7);
        const r = [a.x[0] - s * LEN.shW, a.x[1] - LEN.shY, a.x[2]], n = Math.hypot(...r), far = clamp(n, 0.24, 0.55) / Math.max(0.01, n);
        a.x[0] = s * LEN.shW + r[0] * far; a.x[1] = LEN.shY + r[1] * far; a.x[2] = r[2] * far;
        const went = Math.hypot(a.x[0] - was[0], a.x[1] - was[1], a.x[2] - was[2]), most = 8 * dt;
        if (went > most) for (let i = 0; i < 3; i++) { a.x[i] = was[i] + (a.x[i] - was[i]) * most / went; a.v[i] *= 0.9; }
      }
    }
    /* an elbow points down and out when the hand is up, back when it hangs */
    const elbow = (s, y, z = 0.1) => {
      if (z < 0) return V(s * 0.15, -1, 0.15); const k = sm((y - 0.05) / 0.45); return V(s * lerp(0.35, 0.75, k), lerp(-0.2, -0.75, k), lerp(-1, -0.3, k)); };
    /* standing, each arm somewhere, lean, twist, roll, crouch, up (off the ground), look (a point), yaw is the figure's
       own; stance: how far apart the feet */
    const stand = (f, o = {}, dt = 0) => doing(f, 'stand', () => standing(f, o, dt));
    function standing(f, o, dt) {
      const m = mind(f), g = f.g, fresh = C.t - m.t > 0.12;
      g.position.y = 0; g.updateMatrixWorld(true);
      if (fresh) {
        m.arms = {}; m.step = null; m.hip = 0; m.tuck = 0;
        m.feet = {};
        for (const k of 'LR') { const w = f['ankle' + k].getWorldPosition(V()); m.feet[k] = {x: w.x, z: w.z, yaw: g.rotation.y + (k === 'L' ? 0.25 : -0.25)}; }
      }
      m.t = C.t;
      m.tuck += ((o.tuck ? 1 : 0) - m.tuck) * (1 - Math.exp(-dt * 7));      // clapping: the elbows down, not out, so the palms meet
      swing(f, m, o, dt);
      // the feet: planted until the body has turned or moved off them, then one steps, then the other
      const t = C.t + m.seed, half = o.stance || 0.15, home = {};
      for (const [k, s] of [['L', 1], ['R', -1]]) {
        const w = g.localToWorld(V(s * half, 0, (o.fore ?? 0.05) * s * (Math.sin(m.seed * 7) > 0 ? 1 : -1)));
        home[k] = {x: w.x, z: w.z, yaw: g.rotation.y + s * 0.28};
      }
      const off = k => Math.hypot(home[k].x - m.feet[k].x, home[k].z - m.feet[k].z) + 0.2 * Math.abs(Math.atan2(Math.sin(home[k].yaw - m.feet[k].yaw), Math.cos(home[k].yaw - m.feet[k].yaw)));
      const air = o.up || 0;
      if (air > 0.01) { m.step = null; for (const k of 'LR') m.feet[k] = home[k]; }
      else if (!m.step) { const k = off('L') > off('R') ? 'L' : 'R'; if (off(k) > 0.12) m.step = {k, u: 0, from: {...m.feet[k]}}; }
      const foot = {}, lift = {L: 0, R: 0};
      if (m.step) {
        const q = m.step, to = home[q.k], a = m.feet[q.k];
        q.u = Math.min(1, q.u + dt / 0.34);
        const e = sm(q.u), dy = Math.atan2(Math.sin(to.yaw - q.from.yaw), Math.cos(to.yaw - q.from.yaw));
        a.x = lerp(q.from.x, to.x, e); a.z = lerp(q.from.z, to.z, e); a.yaw = q.from.yaw + dy * e; lift[q.k] = 0.07 * Math.sin(Math.PI * q.u);
        if (q.u >= 1) m.step = null;
      }
      for (const k of 'LR') foot[k] = g.worldToLocal(V(m.feet[k].x, 0, m.feet[k].z)).setY(LEN.ankle + lift[k]);
      // the weight: over the leg that is not stepping, else drifting from one to the other
      const lean = m.step ? (m.step.k === 'L' ? -1 : 1) : 0.85 * Math.sin(TAU * 0.13 * t + m.seed) + 0.25 * Math.sin(TAU * 0.31 * t);
      m.hip += (lean * 0.055 - m.hip) * (1 - Math.exp(-dt * 6));
      const mid = V().copy(foot.L).add(foot.R).multiplyScalar(0.5), hip = V(mid.x + m.hip, 0, mid.z - 0.02 - 0.05 * (o.crouch || 0));
      hip.y = LEN.hipY - 0.012 - 0.42 * (o.crouch || 0);
      for (const [k, s] of [['L', 1], ['R', -1]]) {
        const d = Math.hypot(foot[k].x - hip.x - s * LEN.hipW, foot[k].z - hip.z);
        hip.y = Math.min(hip.y, foot[k].y - lift[k] + LEN.hipJ + Math.sqrt(Math.max(0.01, (LEG * 0.996) ** 2 - d * d)) + lift[k] * 0.3);
      }
      const eye = o.look && (m.look = m.look && !fresh ? m.look.lerp(o.look, 1 - Math.exp(-dt * 7)) : o.look.clone());
      const h = k => V(...m.arms[k].x), tip = (m.hip / 0.055) * 0.045;
      B3BODY.solve(f, {hip, yaw: 0.04 * Math.sin(TAU * 0.11 * t), lean: (o.lean ?? 0.02) + 0.012 * Math.sin(TAU * 0.27 * t), twist: o.twist || 0, roll: (o.roll || 0) - tip,
        footL: foot.L, footR: foot.R, fyawL: m.feet.L.yaw - g.rotation.y, fyawR: m.feet.R.yaw - g.rotation.y,
        handLs: h('L'), handRs: h('R'), poleLs: elbow(1, m.arms.L.x[1], m.arms.L.x[2]).lerp(V(0.38, -1, -0.12), m.tuck), poleRs: elbow(-1, m.arms.R.x[1], m.arms.R.x[2]).lerp(V(-0.38, -1, -0.12), m.tuck), look: eye});
      flat(f, m.tuck);
      if (air) { g.position.y = air; g.updateMatrixWorld(true); }
    }
    /* clapping hands: the fingers nearly straight, forward and up from the wrists (k 0-1; 0: as they were) */
    const flatted = new Set();
    function flat(f, k) {
      if (k < 0.02 && !flatted.has(f)) return;
      if (k < 0.02) { flatted.delete(f); f.hL.quaternion.identity(); f.hR.quaternion.identity(); B3BODY.grip(f, 0.5, 0.4); return; }
      flatted.add(f);
      B3BODY.grip(f, lerp(0.5, 0.12, k), lerp(0.4, 0.15, k));
      f.g.updateMatrixWorld(true);
      const qs = f.spine.getWorldQuaternion(new T.Quaternion()), qe = new T.Quaternion(), to = V();
      for (const [key, s] of [['L', 1], ['R', -1]]) {
        to.set(-0.06 * s, 0.72, 0.69).applyQuaternion(qs).applyQuaternion(f['el' + key].getWorldQuaternion(qe).invert()).normalize();
        f['h' + key].quaternion.identity().slerp(qe.setFromUnitVectors(V(0, -1, 0), to), 0.8 * k);
      }
      f.g.updateMatrixWorld(true);
    }
    /* walking (as captured) with an arm doing something else: arms {L, R}, only those given leave the walk's own */
    const stride = (f, v, o, dt) => doing(f, 'walk', () => striding(f, v, o, dt));
    function striding(f, v, o, dt) {
      const m = mind(f);
      B3BODY.stroll(f, dt, v, {clip: o.clip, look: o.look});
      if (!o.L && !o.R && !m.busy) return;
      m.busy = m.busy || {L: 0, R: 0};
      if (C.t - (m.tw ?? -9) > 0.12) m.arms = {};
      m.tw = C.t;
      const own = {};
      for (const k of 'LR') own[k] = f.spine.worldToLocal(f['h' + k].getWorldPosition(V())).toArray();
      swing(f, m, {L: o.L || own.L, R: o.R || own.R, quick: o.quick}, dt);
      for (const [k, s] of [['L', 1], ['R', -1]]) {
        m.busy[k] += ((o[k] ? 1 : 0) - m.busy[k]) * (1 - Math.exp(-dt * 6));
        if (m.busy[k] < 0.01) continue;
        const to = f['h' + k].getWorldPosition(V()).lerp(f.spine.localToWorld(V(...m.arms[k].x)), m.busy[k]);
        B3BODY.ik2(f['sh' + k], f['el' + k], to, elbow(s, m.arms[k].x[1]).transformDirection(f.spine.matrixWorld), LEN.upper, LEN.fore);
      }
      f.g.updateMatrixWorld(true);
    }
    /* the bat in his hand swinging to point along dir (his own frame) */
    function wave(f, dir, dt, hz = 1.8) {
      const m = mind(f), to = V(...dir).normalize().toArray();
      if (!m.bat || C.t - m.bat.t > 0.12) {
        const now = V(0, -1, 0).applyQuaternion(batOf(f).quaternion).applyQuaternion(f.g.getWorldQuaternion(new T.Quaternion()).invert());
        m.bat = {x: (m.bat ? now : V(...LOW(f))).toArray(), v: [0, 0, 0], t: 0};
      }
      m.bat.t = C.t;
      spring(m.bat.x, m.bat.v, to, dt, hz, 0.8);
      holdBat(f, V(...m.bat.x).normalize().applyQuaternion(f.g.quaternion));
    }
    const LOW = f => [batSide(f) * 0.14, -0.96, 0.26];
    /* where the arms go (the spine's frame; s the bat's side). Held up a bat is not a pole over the head: the arms are
       wide, the elbows bent, the hands about as high as his head, the blade tipped back */
    const UP = s => [s * 0.43, 0.8, 0.17], WIDE = s => [s * 0.56, 0.62, 0.16], DIP = s => [s * 0.44, 0.34, 0.27];
    const BLADE = {up: s => [s * 0.2, 0.95, -0.24], wide: s => [s * 0.3, 0.92, -0.2], dip: s => [s * 0.42, 0.8, 0.42]};
    /* hands together and apart in front of the chest, each at his own pace */
    const clap = (t, i) => { const g = 0.03 + 0.12 * (0.5 + 0.5 * Math.cos(TAU * (2.1 + 0.23 * (i % 3)) * t + 1.7 * i)); return {L: [g, 0.34 + 0.03 * (i % 2), 0.38], R: [-g, 0.32 + 0.03 * (i % 2), 0.38], quick: 7, tuck: true}; };
    /* a point of the world, for a hand (the spine's frame) */
    const toHand = (f, p) => { f.g.updateMatrixWorld(true); return f.spine.worldToLocal(p.clone()).toArray(); };

    /* the helmet off his head and into a hand, and back on at the end. Its parts keep their places about the skull's
       middle, so carried on a group they stay the helmet. */
    function lidOff(f) {
      if (f.lidGroup || !f.equipment) return f.lidGroup || null;
      const parts = f.equipment.filter(e => /^helmet/.test(e.full.name) && e.o.parent).map(e => e.o);      // (by the whole part: its lighter copies have no name)
      const home = parts[0] && parts[0].parent;
      if (!home) return null;
      const g = new T.Group();
      home.getWorldScale(g.scale);
      for (const o of parts) g.add(o);
      env.S().scene.add(g);
      f.lidGroup = g; f.lidHome = home; f.lidParts = parts;
      B3BODY.hairUp(f, true);
      C.lids.push(f);
      return g;
    }
    function lidOn(f) {
      if (!f.lidGroup) return;
      for (const o of f.lidParts) f.lidHome.add(o);
      f.lidGroup.removeFromParent();
      B3BODY.hairUp(f, false);
      f.lidGroup = f.lidHome = f.lidParts = null;
    }
    /* carried by the peak in the hand on side s: the shell hangs under the fingers, or sits on the raised hand */
    function carryLid(f, s, up) {
      const g = f.lidGroup;
      if (!g) return;
      const hand = f['h' + sideKey(s)].getWorldPosition(V());
      g.quaternion.copy(f.g.quaternion).multiply(new T.Quaternion().setFromEuler(new T.Euler(lerp(0.9, 0.15, up), 0, s * 0.15 * up)));
      g.position.copy(hand).add(V(0, lerp(-0.1, 0.12, up), lerp(-0.05, -0.05, up)).applyQuaternion(f.g.quaternion));
    }

    /* walking or running to a place: true once he is there. Walking pace is the captured walk */
    const go = (f, to, v, dt, o = {}) => {
      const p = f.g.position, d = Math.hypot(to.x - p.x, to.z - p.z), slow = v * lerp(0.55, 1, Math.min(1, d / 0.5)), step = slow * dt;
      p.y = 0;
      if (d < 0.03 || d <= step) { p.x = to.x; p.z = to.z; return true; }
      turn(f, yawTo(p, to), 1 - Math.exp(-dt * 9));
      p.x += (to.x - p.x) * step / d; p.z += (to.z - p.z) * step / d;
      if (v > 2.5) doing(f, 'run', () => { B3BODY.gait(f, dt, slow, o); if (o.arms) o.arms(dt); }); else stride(f, slow, o, dt);
      if (o.carry) holdBat(f, runBat(f, f['h' + o.carry].getWorldPosition(V())));
      return false;
    };
    const eyes = f => f.g.position.clone().setY(1.6 * f.g.scale.y);
    const carryKey = f => sideKey(batSide(f));
    const lerpYaw = (a, b, k) => { let d = b - a; d = Math.atan2(Math.sin(d), Math.cos(d)); return a + d * k; };
    /* an arm (in f's spine frame) across the other man's back, to his far shoulder */
    const round = (f, o, y = 1.4) => {
      const d = o.g.position.clone().sub(f.g.position).setY(0), n = d.clone().normalize();
      return toHand(f, o.g.position.clone().addScaledVector(n, 0.1).addScaledVector(V(-n.z, 0, n.x), 0.05).setY(y * o.g.scale.y).addScaledVector(V(0, 0, -1).applyQuaternion(o.g.quaternion), 0.14));
    };
    /* gloves: the free hands come together between them, twice, u seconds from the first touch */
    function gloves(a, b, u) {
      const k = Math.max(ramp(u, -0.3, 0) * (1 - ramp(u, 0.1, 0.32)), ramp(u, 0.36, 0.52) * (1 - ramp(u, 0.62, 0.95)));
      if (k <= 0) return;
      const mid = a.g.position.clone().lerp(b.g.position, 0.5).setY(1.2);
      for (const [f, o] of [[a, b], [b, a]]) {
        const s = -batSide(f), key = sideKey(s), away = f.g.position.clone().sub(o.g.position).setY(0).normalize();
        const to = f['h' + key].getWorldPosition(V()).lerp(mid.clone().addScaledVector(away, 0.075), k);
        B3BODY.ik2(f['sh' + key], f['el' + key], to, V(s, -0.6, -0.4).applyQuaternion(f.g.quaternion), LEN.upper, LEN.fore);
      }
      for (const f of [a, b]) f.g.updateMatrixWorld(true);
    }
    /* a ring of men with their arms over each other's shoulders, bouncing */
    function huddle(men, there, centre, t, dt, hopping = 1) {
      const n = men.length;
      men.forEach((x, i) => {
        if (!there[i]) return;
        const a = (i + 1) % n, b = (i + n - 1) % n, l = men[a], p = x.g.position;
        turn(x, yawTo(p, centre), 1 - Math.exp(-dt * 8));
        const side = V(1, 0, 0).applyQuaternion(x.g.quaternion), dl = l.g.position.clone().sub(p).setY(0);
        const [L, R] = dl.dot(side) > 0 ? [a, b] : [b, a], arm = j => (there[j] ? round(x, men[j], 1.44) : undefined);
        const hop = env.reduced() ? 0 : 0.055 * hopping * Math.abs(Math.sin(TAU * 1.15 * t + 0.35 * i));
        stand(x, {L: arm(L), R: arm(R), lean: 0.24, up: hop, crouch: 0.06, look: centre.clone().setY(1.25), quick: 2.6}, dt);
      });
    }
    const ringOf = (n, r) => Array.from({length: n}, (_, i) => [Math.sin(TAU * i / n + 2.9) * r, Math.cos(TAU * i / n + 2.9) * r]);

    // ---------------------------------------------------------------- the scenes: each returns what it does at t
    // shots: [from (s), lowest and highest thing in the picture (m), how far round (rad)]; a new one is a cut
    /* his fifty or hundred. He strolls out of his run with the bat going up to the dressing room, lowers it, turns and
       holds it up to the rest of the ground; for a hundred (and 150, 200) the helmet comes off first and is held out in
       the other hand, and each man has his way: he looks up to the sky, kisses the badge on the helmet, leaps and
       punches the air, or roars with his arms thrown up. Then his partner is there: gloves, or for a hundred an arm
       round each other. */
    function mark(c) {
      const S = env.S(), a = S.figs.bat, b = S.figs.ns, s = batSide(a), big = c.mark >= 100, style = hash(c.name) % (big ? 4 : 3), side = style === 1 ? -1 : 1;
      const own = sideKey(s), free = sideKey(-s), roar = big && style === 3 && B3BODY.hasMove('roar'), leap = big && style === 2;
      place(a, at(-0.25 * side, -1.25), FACE + 0.35); place(b, at(2.9 * side, -2.6), FACE);
      const walk = big ? 0.75 : 1.15, tLid = roar ? 1.75 : leap ? 1.35 : 1.05, tUp = big ? tLid + 0.35 : 0.15, tTurn = big ? tUp + 1.35 : 1.75, tMeet = big ? 4.7 : 3.15;
      const near = big ? 0.5 : 0.92;
      let there = false, spot = null;
      return {
        look: () => V().copy(a.g.position).lerp(b.g.position, 0.5 * ramp(C.t, tMeet - 0.75, tMeet - 0.1)), wide: C.t > tMeet - 0.7 ? 1.7 : 1.35,
        shots: big ? [[0, 0.45, 2.5, -0.1], [tUp + 0.35, 0.98, 2.42, 0.24 * side], [tMeet - 0.75, 0.75, 2.05, -0.2 * side]] : [[0, 0.4, 2.55, -0.12], [1.55, 0.95, 2.45, 0.22 * side], [tMeet - 0.7, 0.62, 2.08, -0.15]],
        step(t, dt) {
          const going = t < walk, meet = ramp(t, tMeet - 0.5, tMeet - 0.05), lower = t > tMeet - 0.7;
          // up to the dressing room, down as he turns, up again to the rest of the ground
          const first = t > tUp && t < tTurn, dip = t >= tTurn && t < tTurn + 0.38, again = t >= tTurn + 0.38 && !lower;
          const yaw = lerpYaw(FACE + (first || t < tUp ? 0.42 : -0.38) * side, yawTo(a.g.position, b.g.position), meet);
          turn(a, yaw, 1 - Math.exp(-dt * 3.6));
          const arms = {}, high = big ? WIDE : UP, pump = again ? 0.045 * Math.sin(TAU * 1.5 * (t - tTurn)) : 0;
          let blade = LOW(a), look = V().copy(eyes(a)).add(V(0, 0.3, 3).applyQuaternion(a.g.quaternion)), lean = 0.02, up = 0, crouch = 0, twist = 0;
          if (first || again) { arms[own] = high(s); arms[own][1] += pump; blade = big ? BLADE.wide(s) : BLADE.up(s); lean = -0.07; twist = -0.12 * s; }
          else if (dip) { arms[own] = DIP(s); blade = BLADE.dip(s); }
          if (big) {
            // the free hand: to the helmet, down with it, out wide with it
            if (t > tLid - 0.42 && t < tLid + 0.04) { arms[free] = [-s * 0.1, 0.8, 0.13]; arms.quick = 2.8; look.y -= 0.5; }
            else if (t >= tLid) arms[free] = first || again ? [-s * 0.54, 0.56, 0.2] : dip ? [-s * 0.42, 0.18, 0.28] : [-s * 0.3, 0.02, 0.2];
            if (t >= tLid) lidOff(a);
            if (style === 0 && again && t < tTurn + 1.5) look = V().copy(eyes(a)).add(V(0, 3.4, 2.4).applyQuaternion(a.g.quaternion));      // up to the sky
            if (style === 1 && t > tTurn + 0.1 && t < tTurn + 0.95) { arms[free] = [-s * 0.05, 0.6, 0.27]; look = V().copy(eyes(a)).add(V(0, -0.6, 2).applyQuaternion(a.g.quaternion)); }
            if (leap) {                                               // a crouch, off the ground, the bat hand punching
              crouch = 0.3 * ramp(t, walk - 0.1, walk + 0.12) * (1 - ramp(t, walk + 0.12, walk + 0.24)) + 0.2 * ramp(t, walk + 0.7, walk + 0.78) * (1 - ramp(t, walk + 0.8, walk + 1.05));
              const j = clamp((t - walk - 0.2) / 0.52, 0, 1); up = j < 1 ? 0.36 * 4 * j * (1 - j) : 0;
              if (t > walk + 0.05 && t < walk + 0.75) { arms[own] = [s * 0.3, 0.92, 0.2]; arms[free] = [-s * 0.3, 0.3, 0.3]; arms.quick = 3; blade = BLADE.up(s); lean = -0.12; }
            }
          } else if (again && style === 0) arms[free] = [s * 0.02, 0.3, 0.2];                      // a hand to the badge on his heart
          else if (again && style === 1) arms[free] = [-s * 0.34, 0.62, 0.36];                      // pointing to someone up there
          else if (again) { const j = Math.max(0, Math.sin(TAU * 1.5 * (t - tTurn - 0.4))); arms[free] = [-s * 0.26, 0.2 + 0.16 * j, 0.36]; arms.quick = 4; }   // a fist, shaken
          if (going) {
            const v = 1.15 * (1 - 0.35 * ramp(t, walk - 0.4, walk));
            a.g.position.addScaledVector(V(0, 0, 1).applyQuaternion(a.g.quaternion), v * dt);
            stride(a, v, {...arms, look}, dt);
          } else if (roar && t < tLid - 0.45 && t < walk + 1.9) {
            doing(a, 'roar', () => B3BODY.play(a, 'roar', (t - walk) * 1.25 + 0.15, null, B3BODY.moveRoot('roar', 0.15)));
            blade = BLADE.wide(s);
          } else {
            if (meet > 0 && big) { arms[free] = round(a, b, 1.36); lean = 0.1 * meet; }
            stand(a, {...arms, look: meet > 0 ? look.lerp(eyes(b), meet) : look, lean, twist, up, crouch}, dt);
          }
          // his partner
          if (t > tMeet - 2.2) {
            spot ||= a.g.position.clone().addScaledVector(R, side * near).addScaledVector(F, -0.12);
            there = there || go(b, spot, 1.75, dt, {carry: carryKey(b), look: eyes(a)});
          }
          if (there || t <= tMeet - 2.2) {
            const sb = batSide(b), hug = big && there;
            turn(b, yawTo(b.g.position, a.g.position), 1 - Math.exp(-dt * 7));
            stand(b, {...(hug ? {[sideKey(-sb)]: round(b, a, 1.4), lean: 0.09} : {}), look: eyes(a)}, dt);
          }
          if (!big && there) { C.met ??= t + 0.32; gloves(a, b, t - C.met); }
          wave(a, blade, dt);
          if (there || t <= tMeet - 2.2) wave(b, LOW(b), dt);
          carryLid(a, -s, first || again ? 1 : 0);
        },
      };
    }

    /* the partnership: the two walk to each other in the middle, touch gloves and have a word; for a hundred or more
       both bats go up after it, one man's arm round the other */
    function stands(c) {
      const S = env.S(), a = S.figs.bat, b = S.figs.ns, big = c.mark >= 100;
      place(a, at(-1.15, 0.25), FACE - 1.2); place(b, at(1.15, -0.2), FACE + 1.2);
      const ta = at(-0.46, 0.06), tb = at(0.46, -0.06);
      let ga = false, gb = false, met = null;
      return {
        look: () => at(0, 0), wide: 1.75, shots: big ? [[0, 0.5, 2.05, -0.12], [2.35, 0.75, 2.45, 0.16]] : [[0, 0.5, 2.05, -0.12]],
        step(t, dt) {
          ga = ga || go(a, ta, 1.5, dt, {carry: carryKey(a), look: eyes(b)}); gb = gb || go(b, tb, 1.4, dt, {carry: carryKey(b), look: eyes(a)});
          if (ga && gb && met === null) met = t + 0.3;
          const u = met === null ? -9 : t - met, k = big ? ramp(u, 0.95, 1.5) : 0;
          // bats up to this side, a little shake of them, down a way as they turn, and up again to the other stand
          const way = 0.22 + 0.62 * ramp(u, 2.45, 3.15), low = ramp(u, 2.3, 2.6) * (1 - ramp(u, 2.95, 3.3));
          for (const [f, o, there, w] of [[a, b, ga, -1], [b, a, gb, 1]]) {
            if (!there) continue;
            const s = batSide(f), says = u > 0.9 && !k ? Math.max(0, Math.sin(4.2 * t + (w > 0 ? 0 : 2.6))) : 0, arms = {};
            turn(f, lerpYaw(yawTo(f.g.position, o.g.position), FACE + 0.22 * w + (way - 0.22), k), 1 - Math.exp(-dt * 4));
            const inner = Math.sign(o.g.position.clone().sub(f.g.position).dot(V(1, 0, 0).applyQuaternion(f.g.quaternion)));
            if (k > 0) f.g.position.lerp(at(0.29 * w, 0.03 * w), 1 - Math.exp(-dt * 3.2)).setY(0);
            if (k > 0) { const h = UP(s); h[1] += -0.34 * low + 0.045 * Math.sin(TAU * 1.5 * t + w) * k; h[2] += 0.16 * low; arms[sideKey(s)] = h; if (inner === -s) arms[sideKey(-s)] = round(f, o, 1.4); }
            else if (says) arms[sideKey(-s)] = [-s * 0.24, 0.16 + 0.12 * says, 0.34];                  // the free hand talks too
            stand(f, {...arms, lean: k ? -0.05 : 0.05, look: eyes(o).add(V(0, -0.1 * says, 0)).lerp(eyes(f).add(V(0, 0.4, 4).applyQuaternion(f.g.quaternion)), k)}, dt);
          }
          if (ga && gb && !k) gloves(a, b, u);
          for (const [f, there] of [[a, ga], [b, gb]]) if (there) wave(f, k > 0 ? BLADE.up(batSide(f)) : LOW(f), dt);
        },
      };
    }

    /* the fielders for a shot: those nearest the middle, the keeper left out (his gloves and pads) */
    const mates = n => env.S().field.map(x => x.fig).filter(Boolean).sort((p, q) => p.g.position.distanceTo(O) - q.g.position.distanceTo(O)).slice(0, n);
    /* the ball in his fingers, past the palm */
    const inFingers = (f, key) => { env.S().ballM.scale.setScalar(0.62); const h = f['h' + key].getWorldPosition(V()), e = f['el' + key].getWorldPosition(V()); h.addScaledVector(h.clone().sub(e).normalize(), 0.055); placeBall([h.x, h.y, h.z]); };

    /* five wickets: he walks towards the crowd with the ball held up, stops and turns with it to the rest of them; the
       others come up round him, clapping, one with an arm on his shoulder */
    function five() {
      const S = env.S(), f = S.figs.bowl, s = -S.d.arm, m = mates(4), key = sideKey(s);
      place(f, at(0, -1.7), FACE + 0.25);
      const spots = [[-s * -0.62, -0.32], [s * 1.02, -0.62], [-0.42, -1.25], [0.5, -1.35]], from = [[-2.3, -3.4], [2.5, -3.2], [-1.1, -4.4], [1.4, -4.6]];
      if (Math.sign(spots[0][0]) === Math.sign(spots[1][0])) spots[1][0] *= -1;
      m.forEach((x, i) => { const w = from[i][0] * (Math.sign(from[i][0]) === Math.sign(spots[i][0]) ? 1 : -1); place(x, at(w, from[i][1]), FACE); });
      const there = m.map(() => false), stop = 1.75;
      return {
        look: () => f.g.position.clone(), wide: C.t > 1.9 ? 1.75 : 1.4, ball: true, shots: [[0, 0.45, 2.45, -0.15], [2.05, 0.95, 2.4, 0.2]],
        step(t, dt) {
          // up to the stand in front of him, down as he turns, up again to the far side, the free hand to his heart
          const u = t - stop, dip = ramp(u, 1.05, 1.35) * (1 - ramp(u, 1.7, 2.0)), up = t > 0.3, bob = up ? 0.03 * Math.sin(TAU * 1.1 * t) : 0;
          const arms = {[key]: up ? [s * (0.38 - 0.06 * dip), 0.88 + bob - 0.62 * dip, 0.15 + 0.2 * dip] : REST(s)};
          if (u > 1.9) arms[sideKey(-s)] = [s * 0.02, 0.3, 0.2];
          const look = eyes(f).add(V(0, 0.45, 3).applyQuaternion(f.g.quaternion));
          if (t < stop) {
            const v = 1.05 * (1 - 0.4 * ramp(t, stop - 0.5, stop));
            f.g.position.addScaledVector(V(0, 0, 1).applyQuaternion(f.g.quaternion), v * dt);
            turn(f, FACE, 1 - Math.exp(-dt * 2)); stride(f, v, {...arms, look}, dt);
          } else {
            turn(f, FACE + s * (0.22 - 0.85 * ramp(u, 1.1, 1.9)), 1 - Math.exp(-dt * 4));
            stand(f, {...arms, lean: -0.05, twist: -0.1 * s, look}, dt);
          }
          m.forEach((x, i) => {
            const to = f.g.position.clone().addScaledVector(R, spots[i][0]).addScaledVector(F, spots[i][1]);
            if (t < stop) there[i] = false;
            there[i] = there[i] || go(x, to, 2.1 + 0.12 * i, dt, {look: eyes(f)});
            if (!there[i]) return;
            turn(x, lerpYaw(yawTo(x.g.position, f.g.position), FACE, 0.3), 1 - Math.exp(-dt * 6));
            const near = sideKey(Math.sign(f.g.position.clone().sub(x.g.position).dot(V(1, 0, 0).applyQuaternion(x.g.quaternion))) || 1);
            // the nearest: a few pats on the back, then his arm stays there
            const pat = i === 0 ? 0.1 * Math.max(0, Math.sin(TAU * 2 * u)) * (1 - ramp(u, 1.3, 1.6)) : 0, h = i === 0 ? round(x, f, 1.36) : null;
            if (h) { h[1] += 0.6 * pat; h[2] -= pat; }
            stand(x, i === 0 ? {[near]: h, look: eyes(f)} : {...clap(t, i), look: eyes(f)}, dt);
          });
          inFingers(f, key);
        },
      };
    }
    /* a hat-trick, or the match won in the field: he runs with an arm up, the others after him; they catch him up and
       it ends in a ring of them bouncing with their arms round each other */
    function hat(c = {}) {
      const S = env.S(), f = S.figs.bowl, m = mates(5), run = 5.2, stop = 1.55, style = hash(c.name || 'x') % 2;
      place(f, at(0.4, -run * stop), FACE);
      const all = [f, ...m], ring = ringOf(all.length, 0.62), mid = at(0, -0.6);
      const spot = i => mid.clone().addScaledVector(R, ring[i][0]).addScaledVector(F, ring[i][1]);
      m.forEach((x, i) => place(x, at(ring[i + 1][0] * 2.6 + 0.4, -run * stop - 2.4 - 0.7 * i), FACE));
      const there = all.map(() => false);
      const arms = dt => {                                          // both arms out like wings, or one flung up and the other pumping
        const q = mind(f), wing = z => [z * 0.7, 0.42 + z * 0.08 * Math.sin(5 * C.t), 0.02], key = -S.d.arm;
        const own = k => f.spine.worldToLocal(f['h' + k].getWorldPosition(V())).toArray();
        f.g.updateMatrixWorld(true);
        const want = style ? {L: wing(1), R: wing(-1)} : {[sideKey(key)]: [key * 0.44, 0.86, 0.12], [sideKey(-key)]: own(sideKey(-key))};
        swing(f, q, {...want, quick: 3}, dt);
        for (const [k, z] of [['L', 1], ['R', -1]]) B3BODY.ik2(f['sh' + k], f['el' + k], f.spine.localToWorld(V(...q.arms[k].x)), elbow(z, q.arms[k].x[1]).transformDirection(f.spine.matrixWorld), LEN.upper, LEN.fore);
        f.g.updateMatrixWorld(true);
      };
      return {
        look: () => f.g.position.clone().lerp(mid, ramp(C.t, stop, stop + 0.6)), wide: C.t > stop ? 2.0 : 1.7, follow: true, shots: [[0, 0.4, 2.35, -0.1], [stop + 0.75, 0.5, 2.05, 0.25]],
        step(t, dt) {
          if (!there[0]) { there[0] = go(f, spot(0), run * (1 - 0.6 * ramp(t, stop - 0.6, stop)), dt, {look: eyes(f).add(F.clone().multiplyScalar(5)), arms}); }
          m.forEach((x, i) => { there[i + 1] = there[i + 1] || go(x, spot(i + 1), (5.9 - 0.25 * i) * (1 - 0.45 * ramp(t, stop, stop + 0.6)), dt, {look: eyes(f)}); });
          const in_ = all.filter((x, i) => there[i]);
          if (in_.length > 1) huddle(all, there, mid, t, dt, there.every(Boolean) ? 1.3 : 0.5);
          else if (in_.length) { turn(f, FACE, 1 - Math.exp(-dt * 4)); stand(f, {L: UP(1), R: UP(-1), lean: -0.08, quick: 2.4, look: eyes(f).add(V(0, 0.8, 3).applyQuaternion(f.g.quaternion))}, dt); }
        },
      };
    }
    /* out: he walks off towards the camera, head down, dragging his feet, the bat trailing in his hand; one shakes his
       head, one looks back up at the replay, one swats at the turf. A man who made fifty lifts the bat to the applause.
       The fielding side is in its ring behind him, a man or two still arriving */
    function walk(c) {
      const S = env.S(), a = c.striker ? S.figs.bat : S.figs.ns, s = batSide(a), ok = c.runs >= 50, m = [S.figs.bowl, ...mates(4)], style = hash(c.name) % 3, key = carryKey(a);
      place(a, at(-0.3, -1.9), FACE);
      const mid = at(1.55, -9.5), ring = ringOf(m.length, 0.6), spot = i => mid.clone().add(V(ring[i][0], 0, ring[i][1])), there = m.map((x, i) => i < 3);
      m.forEach((x, i) => { const p = i < 3 ? spot(i) : spot(i).add(V(ring[i][0], 0, ring[i][1]).multiplyScalar(3.4 + i)); place(x, p, yawTo(p, mid)); });
      const v = ok ? 1.15 : 0.82;
      return {
        look: () => a.g.position.clone().addScaledVector(R, 0.28), wide: 1.5, follow: true, shots: ok ? [[0, 0.7, 2.4, -0.1]] : [[0, 0.72, 1.98, -0.12]],
        step(t, dt) {
          const p = a.g.position, up = ok && t > 0.55 && t < 2.35, arms = {};
          p.addScaledVector(F, v * dt); turn(a, FACE, 1);
          if (up) arms[key] = UP(s);
          const swat = !ok && style === 2 ? ramp(t, 0.7, 0.95) * (1 - ramp(t, 1.02, 1.3)) : 0;
          if (swat > 0.02) { arms[key] = [s * 0.4, 0.1, 0.34]; arms.quick = 3; }
          // where he looks: the turf in front, or up at the screen for a moment
          const screen = !ok && style === 1 ? ramp(t, 0.6, 1.0) * (1 - ramp(t, 1.7, 2.1)) : 0, shake = !ok && style !== 1 ? 0.55 * Math.sin(TAU * 0.85 * t) * ramp(t, 0.4, 0.8) * (1 - ramp(t, 2, 2.5)) : 0;
          const look = p.clone().addScaledVector(F, 2.1).addScaledVector(R, shake + 2.4 * screen).setY(up ? 2.0 : lerp(ok ? 1.2 : 0.35, 3.4, screen));
          stride(a, v, {clip: ok ? 'walk' : 'sadWalk', ...arms, look}, dt);
          if (up) wave(a, BLADE.up(s), dt);
          else if (swat > 0.02) wave(a, [s * 0.5, -0.5, 0.75], dt, 3);
          else if (mind(a).bat) wave(a, LOW(a), dt);
          else holdBat(a, runBat(a, a['h' + key].getWorldPosition(V())));
          m.forEach((x, i) => { there[i] = there[i] || go(x, spot(i), 4.2, dt, {look: mid.clone().setY(1.5)}); });
          huddle(m, there, mid, t, dt);
        },
      };
    }
    /* the match won: the pair run to each other, an arm round each other, then the bats and arms go up; or the fielding
       side come together */
    function win(c) {
      if (c.win === 'bowl') return hat(c);
      const S = env.S(), a = S.figs.bat, b = S.figs.ns;
      place(a, at(-1.75, 0.2), FACE - 1.2); place(b, at(1.75, -0.2), FACE + 1.2);
      let ga = false, gb = false, met = null;
      return {
        look: () => at(0, 0), wide: C.t > 0.9 ? 1.8 : 3.2, shots: [[0, 0.35, 2.35, -0.1], [1.05, 0.7, 2.1, 0.15], [2.55, 0.65, 2.5, -0.15]],
        step(t, dt) {
          ga = ga || go(a, at(-0.27, 0.07), 3.4, dt, {carry: carryKey(a), look: eyes(b)}); gb = gb || go(b, at(0.27, -0.07), 3.4, dt, {carry: carryKey(b), look: eyes(a)});
          if (ga && gb && met === null) met = t;
          const u = met === null ? -1 : t - met, hug = u >= 0 && u < 1.45, up = u >= 1.45;
          for (const [f, o, there, w] of [[a, b, ga, -1], [b, a, gb, 1]]) {
            if (!there) continue;
            const s = batSide(f), n = env.reduced() ? 0 : Math.abs(Math.sin(TAU * 1.2 * u + (up ? 0.5 * w : 0))), hop = 0.09 * n * (hug ? 1 : up ? 1 - ramp(u, 2.6, 3.2) : 0);
            if (up) f.g.position.lerp(at(0.46 * w, 0), 1 - Math.exp(-dt * 4)).setY(0);
            turn(f, up ? FACE + 0.25 * w : yawTo(f.g.position, o.g.position), 1 - Math.exp(-dt * 5));
            stand(f, {[sideKey(s)]: up ? UP(s) : undefined, [sideKey(-s)]: up ? [-s * 0.4, 0.84, 0.14] : hug ? round(f, o, 1.4) : undefined, up: hop, lean: up ? -0.08 : 0.1, quick: 2.2,
              look: up ? eyes(f).add(V(0, 0.8, 4).applyQuaternion(f.g.quaternion)) : eyes(o)}, dt);
            wave(f, up ? BLADE.up(s) : LOW(f), dt);
          }
        },
      };
    }

    const KINDS = {mark, stand: stands, five, hat, out: walk, win};
    const place = (f, p, yaw) => { f.g.position.set(p.x, 0, p.z); f.g.rotation.set(0, yaw, 0); f.g.visible = true; f.ph = (hash(f.slot || '') % 100) / 100; f.moving = false; f.running = null; f.stroll = undefined; C.cast.add(f); };

    /* cut to the moment c (b3show.js: moments); false if there is no shot for it */
    function start(c) {
      end();
      const make = KINDS[c.kind], S = env.S();
      if (!make || c.kind === 'win' && !c.win) return false;
      C = {c, t: 0, lids: [], cast: new Set(), hid: [], men: new Map(), fov: S.camera.fov};
      // everyone else back where he fields, and out of the shot if he stood in it
      for (const x of S.field) { x.fig.g.position.copy(x.home).setY(0); x.fig.g.rotation.set(0, yawTo(x.home, O), 0); B3BODY.stand(x.fig, {hands: 'hips', look: O.clone().setY(1.5)}); }
      C.do = make(c);
      const lens = O.clone().addScaledVector(F, 2.5);
      for (const f of Object.values(S.figs)) {
        if (C.cast.has(f)) continue;
        const p = f.g.position;
        if (f === S.figs.keep || f === S.figs.bowl || f === S.figs.bat || f === S.figs.ns || p.distanceTo(lens) < 8.5) { if (f.g.visible) { f.g.visible = false; C.hid.push(f); } }
      }
      for (const [f, b] of [[S.figs.bat, S.bat], [S.figs.ns, S.nsBat]]) if (b) b.visible = C.cast.has(f);
      S.ballM.visible = !!C.do.ball; S.ballSh.visible = false; S.trail.visible = false;
      step(0);
      return true;
    }
    function step(dt) {
      if (!C) return;
      C.t += dt;
      C.do.step(C.t, dt);
      camera(dt);
    }
    /* the camera: a long lens, drifting slowly in; far enough back that what the shot is of (from its lowest to its
       highest, metres) fits between the score bar and the card (env.room: the parts of the picture's height those
       take), whatever its shape. A scene cuts from shot to shot as television does: first the whole man, then from the
       waist up, then the two of them */
    function camera(dt) {
      const S = env.S(), cam = S.camera, D = C.do, fov = 24, want = D.look();
      let i = 0;
      while (i + 1 < D.shots.length && C.t >= D.shots[i + 1][0]) i++;
      const [t0, low, high, turned] = D.shots[i], cut = C.shot !== i;
      C.shot = i;
      C.at = C.at && !cut ? C.at.lerp(want, D.follow ? 1 : 1 - Math.exp(-dt * 3)) : want.clone();
      C.span = C.span && !cut ? lerp(C.span, D.wide, 1 - Math.exp(-dt * 2.5)) : D.wide;
      C.room ||= env.room();
      const half = Math.tan(fov * Math.PI / 360), {top, bottom} = C.room, u = C.t - t0;
      const tall = Math.max((high - low) / Math.max(0.3, 1 - top - bottom), C.span / cam.aspect);
      const a = turned + (env.reduced() ? 0 : 0.05 * u * (turned > 0 ? -1 : 1)), dist = tall / (2 * half) * (env.reduced() ? 1 : 1.03 - 0.012 * u);
      const dir = F.clone().multiplyScalar(Math.cos(a)).addScaledVector(R, Math.sin(a)), y = high + tall * (top - 0.5) + 0.04;
      cam.fov = fov; cam.updateProjectionMatrix();
      cam.position.copy(C.at).setY(0).addScaledVector(dir, dist).setY(lerp(1.12, Math.max(1.12, y), 0.6));
      cam.lookAt(C.at.x, y, C.at.z);
    }
    /* what the shot took is given back: helmets on, everyone in sight, the lens */
    function end() {
      if (!C) return;
      const S = env.S();
      for (const f of C.lids) lidOn(f);
      for (const f of C.hid) f.g.visible = true;
      for (const f of C.cast) f.g.position.y = 0;
      for (const f of [...flatted]) flat(f, 0);
      for (const b of [S.bat, S.nsBat]) if (b) b.visible = true;
      S.camera.fov = C.fov; S.camera.updateProjectionMatrix();
      C = null;
    }
    return {start, step, end, on: () => !!C, KINDS};
  }
  return {make};
})();
if (typeof module !== 'undefined') module.exports = B3SCENE;
