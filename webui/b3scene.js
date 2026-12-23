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

    /* standing with each arm somewhere: arms {L, R} in his own frame (left +x); what is missing hangs */
    const stand = (f, o = {}) => {
      const rest = s => [s * 0.27, 0.86, 0.1], P = {crouch: o.crouch || 0, lean: o.lean ?? 0.02, spread: o.spread ?? 0.15, stagger: o.stagger || 0, twist: o.twist || 0, look: o.look};
      f.g.position.y = o.up || 0;
      P.handL = local(f, ...(o.L || rest(1))); P.handR = local(f, ...(o.R || rest(-1)));
      B3BODY.stand(f, P);
    };
    /* the bat arm on its way from hanging to straight up (k 0 to 1), through in front of him */
    const armUp = (s, k, wide = 0.2) => [s * lerp(0.27, wide, k), lerp(0.86, 1.97, k), 0.1 + 0.42 * Math.sin(Math.PI * k) * (1 - 0.4 * k)];
    const batUp = (f, s, k) => V(s * lerp(0.12, 0.16, k), lerp(-0.96, 0.98, k), 0.27 + 0.75 * Math.sin(Math.PI * k) - 0.2 * k).normalize().applyQuaternion(f.g.quaternion);
    /* clapping in front of the chest, each at his own pace */
    const clap = (t, i) => { const g = 0.035 + 0.1 * Math.abs(Math.sin((3.1 + 0.35 * (i % 3)) * Math.PI * t + i)); return {L: [g, 1.27, 0.36], R: [-g, 1.24, 0.36]}; };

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
      C.lids.push(f);
      return g;
    }
    function lidOn(f) {
      if (!f.lidGroup) return;
      for (const o of f.lidParts) f.lidHome.add(o);
      f.lidGroup.removeFromParent();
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

    /* walking or running to a place: true once he is there */
    const go = (f, to, v, dt, o = {}) => {
      const p = f.g.position, d = Math.hypot(to.x - p.x, to.z - p.z), step = v * dt;
      p.y = 0;
      if (d < 0.03 || d <= step) { p.x = to.x; p.z = to.z; return true; }
      turn(f, yawTo(p, to), 1 - Math.exp(-dt * 9));
      p.x += (to.x - p.x) * step / d; p.z += (to.z - p.z) * step / d;
      B3BODY.gait(f, dt, v, o);
      if (o.carry) holdBat(f, runBat(f, f['h' + o.carry].getWorldPosition(V())));
      return false;
    };
    const eyes = f => f.g.position.clone().setY(1.6 * f.g.scale.y);
    const carryKey = f => sideKey(batSide(f));

    // ---------------------------------------------------------------- the scenes: each returns what it does at t
    /* his fifty or hundred. The bat goes up to the dressing room and round to the crowd; for a hundred (and 150, 200)
       the helmet comes off first and goes up in the other hand, and each man has his way: he looks up to the sky,
       kisses the badge on the helmet, leaps and punches the air, or takes it in with his arms held wide. Then his partner is there: gloves, or for a hundred
       an arm round him. */
    function mark(c) {
      const S = env.S(), a = S.figs.bat, b = S.figs.ns, s = batSide(a), big = c.mark >= 100, style = hash(c.name) % (big ? 4 : 3);
      place(a, at(0, 0), FACE + 0.9); place(b, at(2.9 * (style === 1 ? -1 : 1), -2.4), FACE);
      const tLid = 0.75, tUp = big ? 1.25 : 0.25, tMeet = big ? 4.35 : 3.0, near = big ? 0.62 : 0.95, side = style === 1 ? -1 : 1;
      const spot = at(side * near, big ? -0.1 : -0.15);
      let there = false;
      return {
        look: () => V().copy(a.g.position).lerp(b.g.position, 0.5 * ramp(C.t, tMeet - 0.9, tMeet)).setY(big ? 1.42 : 1.38), tall: big ? 2.75 : 2.6, wide: 2.1,
        step(t, dt) {
          if (t > tMeet - 2.1) there = there || go(b, spot, 1.7, dt, {carry: carryKey(b), look: eyes(a)});
          else { turn(b, yawTo(b.g.position, a.g.position)); stand(b, {look: eyes(a)}); holdBat(b, down(b, batSide(b))); }
          const meet = ramp(t, tMeet - 0.35, tMeet), lower = 1 - ramp(t, tMeet - 0.7, tMeet - 0.15);
          // he turns as he holds it up: to the dressing room, then round to the rest of the ground
          const sweep = FACE + 0.75 * Math.cos(0.95 * Math.max(0, t - 0.4)) * (1 - meet);
          turn(a, meet > 0 ? lerp(sweep, yawTo(a.g.position, b.g.position), meet) : sweep, 1 - Math.exp(-dt * 5));
          const k = ramp(t, tUp, tUp + 0.55) * lower, pump = 0.05 * Math.sin(5.2 * (t - tUp)) * k * (t > tUp + 0.5 ? 1 : 0);
          // one man in three leaps first, punching the air
          const j = big && style === 2 ? clamp((t - 0.12) / 0.62, 0, 1) : 0, up = 0.42 * 4 * j * (1 - j);
          const punch = j > 0 && j < 1 ? Math.sin(Math.PI * j) : 0;
          const wide = big && style === 3 ? 0.3 * ramp(t, tUp + 0.8, tUp + 1.3) : 0;
          const arm = armUp(s, Math.max(k, 0.9 * punch), 0.2 + wide); arm[1] += pump - 0.35 * wide;
          let other = null, kiss = 0;
          if (big) {
            const reach = ramp(t, tLid - 0.42, tLid) * (1 - ramp(t, tLid + 0.05, tLid + 0.45)), high = ramp(t, tUp + 0.15, tUp + 0.75) * lower;
            const hang = [-s * 0.3, 0.9, 0.16], head = [-s * 0.13, 1.66, 0.1], top = [-s * (0.34 + 1.1 * wide), 1.84 + pump - 1.1 * wide, 0.12];
            other = hang.map((x, i) => lerp(lerp(x, top[i], high), head[i], reach));
            kiss = style === 1 ? ramp(t, tUp + 1.2, tUp + 1.6) * (1 - ramp(t, tUp + 2.1, tUp + 2.45)) : 0;
            other = other.map((x, i) => lerp(x, [-s * 0.06, 1.43, 0.36][i], kiss));
            if (t >= tLid) lidOff(a);
          } else if (style === 0) {                                   // a hand to the badge on his heart
            const heart = ramp(t, 1.5, 1.9) * (1 - ramp(t, 2.3, 2.65));
            other = [lerp(-s * 0.27, 0.05, heart), lerp(0.86, 1.3, heart), lerp(0.1, 0.2, heart)];
          }
          const sky = big && (style === 0 || style === 3) ? ramp(t, tUp + 0.9, tUp + 1.3) * (1 - ramp(t, tUp + 2.0, tUp + 2.5)) : 0;     // a look up to the sky
          const look = V().copy(eyes(a)).add(V(0, 0.35 + 2.6 * sky, 3).applyQuaternion(a.g.quaternion)).lerp(eyes(b), meet);
          const arms = {[sideKey(s)]: arm, [sideKey(-s)]: other || undefined};
          let bs = null;
          if (there || t > tMeet - 0.35) {
            turn(b, yawTo(b.g.position, a.g.position), 1 - Math.exp(-dt * 8));
            if (big) { arms[sideKey(-s)] = arms[sideKey(-s)] && pat(a, b, meet, arms[sideKey(-s)]); bs = {free: pat(b, a, meet, null)}; }
            else bs = {free: null};
          }
          stand(a, {...arms, up, crouch: 0.05 + 0.25 * (j > 0 && j < 0.12 ? 1 : 0), lean: -0.05 * k - 0.05 * sky, look});
          if (bs) {
            const sb = batSide(b);
            stand(b, {[sideKey(-sb)]: bs.free || undefined, look: eyes(a)});
          }
          if (!big) gloves(a, b, t - tMeet);
          holdBat(a, batUp(a, s, Math.max(k, 0.85 * punch)));
          if (bs) holdBat(b, down(b, batSide(b)));
          carryLid(a, -s, big ? ramp(t, tUp + 0.15, tUp + 0.75) * lower : 0);
        },
      };
    }
    /* a hand on the other man's far shoulder, in the first man's own frame */
    function pat(f, o, k, from) {
      const s = -batSide(f), p = o.g.position.clone().setY(1.36 * o.g.scale.y), v = p.sub(f.g.position).setY(0);
      f.g.updateMatrixWorld(true);
      const w = f.g.worldToLocal(o.g.position.clone().addScaledVector(v.normalize(), 0.1).setY(1.45 * o.g.scale.y));
      const a = from || [s * 0.27, 0.86, 0.1], b = [w.x + s * 0.1, w.y + 0.03 * Math.sin(11 * C.t), w.z];
      return a.map((x, i) => lerp(x, b[i], k));
    }
    /* gloves: the free hands come together between them, twice, u seconds from the first touch */
    function gloves(a, b, u) {
      const k = Math.max(ramp(u, -0.32, 0) * (1 - ramp(u, 0.12, 0.3)), ramp(u, 0.3, 0.46) * (1 - ramp(u, 0.6, 0.9)));
      if (k <= 0) return;
      const mid = a.g.position.clone().lerp(b.g.position, 0.5).setY(1.22), L = B3BODY.L;
      for (const [f, o] of [[a, b], [b, a]]) {
        const s = -batSide(f), key = sideKey(s), away = f.g.position.clone().sub(o.g.position).setY(0).normalize();
        const to = f['h' + key].getWorldPosition(V()).lerp(mid.clone().addScaledVector(away, 0.075), k);
        B3BODY.ik2(f['sh' + key], f['el' + key], to, V(s, -0.6, -0.4).applyQuaternion(f.g.quaternion), L.upper, L.fore);
      }
      for (const f of [a, b]) f.g.updateMatrixWorld(true);
    }

    /* the partnership: the two walk to each other in the middle, touch gloves and have a word; for a hundred or more
       both bats go up after it */
    function stands(c) {
      const S = env.S(), a = S.figs.bat, b = S.figs.ns, big = c.mark >= 100;
      place(a, at(-1.45, 0.1), FACE); place(b, at(1.45, -0.1), FACE);
      const ta = at(-0.5, 0.1), tb = at(0.5, -0.1);
      let ga = false, gb = false, met = null;
      return {
        look: () => at(0, 0).setY(1.32), tall: big ? 2.65 : 2.3, wide: 2.5,
        step(t, dt) {
          ga = ga || go(a, ta, 1.45, dt, {carry: carryKey(a), look: eyes(b)}); gb = gb || go(b, tb, 1.45, dt, {carry: carryKey(b), look: eyes(a)});
          if (ga && gb && met === null) met = t + 0.35;
          const u = met === null ? -9 : t - met, k = big ? ramp(u, 0.95, 1.5) : 0;
          for (const [f, o, there] of [[a, b, ga], [b, a, gb]]) {
            if (!there) continue;
            const s = batSide(f), nod = 0.12 * Math.sin(5 * t + (f === a ? 0 : 2)) * (u > 0.9 && !big ? 1 : 0);
            turn(f, lerpYaw(yawTo(f.g.position, o.g.position), FACE + (f === a ? -0.25 : 0.25), k), 1 - Math.exp(-dt * 7));
            stand(f, {[sideKey(s)]: armUp(s, k), look: eyes(o).add(V(0, nod, 0)).lerp(eyes(f).add(F.clone().multiplyScalar(4)), k)});
          }
          if (ga && gb) gloves(a, b, u);
          for (const [f, there] of [[a, ga], [b, gb]]) if (there) holdBat(f, k > 0 ? batUp(f, batSide(f), k) : down(f, batSide(f)));
        },
      };
    }
    const lerpYaw = (a, b, k) => { let d = b - a; d = Math.atan2(Math.sin(d), Math.cos(d)); return a + d * k; };

    /* the fielders for a shot: those nearest the middle, the keeper left out (his gloves and pads) */
    const mates = n => env.S().field.map(x => x.fig).filter(Boolean).sort((p, q) => p.g.position.distanceTo(O) - q.g.position.distanceTo(O)).slice(0, n);

    /* five wickets: he holds the ball up to the crowd, turning, the others come in round him clapping */
    function five() {
      const S = env.S(), f = S.figs.bowl, s = -S.d.arm, m = mates(4);
      place(f, at(0, 0), FACE + 0.7);
      const spots = [[-0.95, -0.45], [0.98, -0.5], [-0.52, -1.25], [0.6, -1.35]];
      m.forEach((x, i) => place(x, at(spots[i][0] * 2.4, spots[i][1] * 2.2 - 1.2), FACE));
      const there = m.map(() => false);
      return {
        look: () => f.g.position.clone().setY(1.42), tall: 2.55, wide: 2.3, ball: true,
        step(t, dt) {
          turn(f, FACE + 0.7 * Math.cos(1.05 * t), 1 - Math.exp(-dt * 5));
          const k = ramp(t, 0.3, 0.85), arm = armUp(s, k, 0.17); arm[1] += 0.03 * Math.sin(4 * t) * k;
          stand(f, {[sideKey(s)]: arm, lean: -0.05 * k, look: eyes(f).add(V(0, 0.4, 3).applyQuaternion(f.g.quaternion))});
          m.forEach((x, i) => {
            there[i] = there[i] || go(x, at(...spots[i]), 1.9, dt, {look: eyes(f)});
            if (!there[i]) return;
            turn(x, lerpYaw(yawTo(x.g.position, f.g.position), FACE, 0.35), 1 - Math.exp(-dt * 6));
            stand(x, {...clap(t, i), look: eyes(f)});
          });
          const h = f['h' + sideKey(s)].getWorldPosition(V());
          placeBall([h.x, h.y + lerp(-0.02, 0.085, k), h.z]);
        },
      };
    }
    /* a hat-trick: he runs with his arms out wide, the others after him, and they catch him up and jump round him */
    function hat() {
      const S = env.S(), f = S.figs.bowl, m = mates(5), run = 5.2, stop = 1.55;
      place(f, at(0.4, -run * stop), FACE);
      const ring = [[-0.72, -0.25], [0.74, -0.3], [-0.42, -0.85], [0.5, -0.9], [0.02, -1.15]];
      m.forEach((x, i) => place(x, at(ring[i][0] * 2.2 + 0.4, -run * stop - 2.4 - 0.7 * i), FACE));
      const there = m.map(() => false);
      const wide = (g, k) => {                                     // the arms held out like wings over his running legs
        const L = B3BODY.L;
        g.g.updateMatrixWorld(true);
        for (const [key, s] of [['L', 1], ['R', -1]]) {
          const to = g.spine.localToWorld(V(s * 0.69, 0.36 + s * 0.07 * Math.sin(5 * C.t), 0));
          B3BODY.ik2(g['sh' + key], g['el' + key], g['h' + key].getWorldPosition(V()).lerp(to, k), V(s * 0.3, -1, -0.3).applyQuaternion(g.g.quaternion), L.upper, L.fore);
        }
        g.g.updateMatrixWorld(true);
      };
      let done = false;
      return {
        look: () => f.g.position.clone().setY(1.35), tall: 2.55, wide: 2.4, follow: true,
        step(t, dt) {
          if (!done) { done = go(f, at(0, 0), run * (1 - 0.55 * ramp(t, stop - 0.5, stop)), dt, {look: eyes(f).add(F.clone().multiplyScalar(5))}); wide(f, ramp(t, 0, 0.25)); }
          if (done) {
            C.stop ??= t;
            const u = t - C.stop, k = ramp(u, 0, 0.35), hop = env.reduced() ? 0 : 0.09 * Math.abs(Math.sin(2 * Math.PI * 1.35 * u)) * (1 - ramp(u, 2.4, 3));
            stand(f, {L: [lerp(0.6, 0.3, k), lerp(1.3, 1.9, k), 0.12], R: [lerp(-0.6, -0.3, k), lerp(1.3, 1.9, k), 0.12], up: hop, lean: -0.08, look: eyes(f).add(V(0, 1.1, 3).applyQuaternion(f.g.quaternion))});
          }
          m.forEach((x, i) => {
            there[i] = there[i] || go(x, at(...ring[i]), 5.6 - 0.25 * i, dt, {look: eyes(f)});
            if (!there[i]) return;
            const hop = env.reduced() ? 0 : 0.11 * Math.abs(Math.sin(2 * Math.PI * (1.3 + 0.07 * i) * t + i)) * (1 - ramp(t, 4.2, 5));
            turn(x, yawTo(x.g.position, f.g.position), 1 - Math.exp(-dt * 8));
            const o = x.g.position.distanceTo(f.g.position), up = i % 2 ? 1.9 : 1.55;
            stand(x, {L: [0.2, up, Math.min(0.42, o * 0.5)], R: [-0.24, i % 2 ? 1.88 : 1.42, Math.min(0.42, o * 0.5)], up: hop, look: eyes(f)});
          });
        },
      };
    }
    /* out: he walks off towards the camera with his head down, the bat in his hand, the fielding side together behind
       him; a man who made fifty lifts the bat to the applause */
    function walk(c) {
      const S = env.S(), a = c.striker ? S.figs.bat : S.figs.ns, s = batSide(a), ok = c.runs >= 50, m = [S.figs.bowl, ...mates(3)];
      place(a, at(-0.35, -1.6), FACE);
      const mid = at(1.7, -10.5), n = m.length;
      m.forEach((x, i) => { const p = mid.clone().add(V(Math.sin(2 * Math.PI * i / n + 0.4) * 0.72, 0, Math.cos(2 * Math.PI * i / n + 0.4) * 0.72)); place(x, p, yawTo(p, mid)); });
      const v = 1.05;
      return {
        look: () => a.g.position.clone().addScaledVector(R, 0.3).setY(1.18), tall: ok ? 2.5 : 2.2, wide: 1.6, follow: true,
        step(t, dt) {
          const p = a.g.position, k = ok ? ramp(t, 0.9, 1.4) * (1 - ramp(t, 2.5, 3)) : 0;
          p.addScaledVector(F, v * dt); turn(a, FACE, 1);
          const shake = 0.35 * Math.sin(3.4 * t) * ramp(t, 0.3, 0.8) * (1 - ramp(t, 1.7, 2.3)) * (ok ? 0 : 1);
          B3BODY.gait(a, dt, v, {carry: carryKey(a), look: p.clone().addScaledVector(F, 2.2).addScaledVector(R, shake * 2).setY(lerp(0.1, 1.9, k))});
          if (k > 0) {
            const key = carryKey(a), L = B3BODY.L, to = a['h' + key].getWorldPosition(V()).lerp(local(a, ...armUp(s, k)), k);
            B3BODY.ik2(a['sh' + key], a['el' + key], to, V(s, -0.4, -0.5).applyQuaternion(a.g.quaternion), L.upper, L.fore);
            a.g.updateMatrixWorld(true);
          }
          holdBat(a, k > 0 ? batUp(a, s, k) : runBat(a, a['h' + carryKey(a)].getWorldPosition(V())));
          m.forEach((x, i) => {
            const hop = env.reduced() ? 0 : 0.07 * Math.abs(Math.sin(2 * Math.PI * 1.3 * t + i));
            stand(x, {L: [0.28, i % 2 ? 1.85 : 1.45, 0.34], R: [-0.28, i % 2 ? 1.5 : 1.9, 0.34], up: hop, look: eyes(m[(i + 2) % n])});
          });
        },
      };
    }
    /* the match won: the pair meet with their arms up, or the fielding side come together */
    function win(c) {
      if (c.win === 'bowl') { const h = hat(); return h; }
      const S = env.S(), a = S.figs.bat, b = S.figs.ns;
      place(a, at(-1.9, 0.1), FACE); place(b, at(1.9, -0.1), FACE);
      let ga = false, gb = false, met = null;
      return {
        look: () => at(0, 0).setY(1.36), tall: 2.7, wide: 2.5,
        step(t, dt) {
          ga = ga || go(a, at(-0.42, 0.08), 3, dt, {carry: carryKey(a), look: eyes(b)}); gb = gb || go(b, at(0.42, -0.08), 3, dt, {carry: carryKey(b), look: eyes(a)});
          if (ga && gb && met === null) met = t;
          const u = met === null ? 0 : t - met, hug = met === null ? 0 : ramp(u, 0, 0.3) * (1 - ramp(u, 1.3, 1.7)), up = ramp(u, 1.5, 2.05);
          for (const [f, o, there] of [[a, b, ga], [b, a, gb]]) {
            if (!there) continue;
            const s = batSide(f), hop = env.reduced() ? 0 : 0.08 * Math.abs(Math.sin(2 * Math.PI * 1.4 * u)) * Math.max(hug, up) * (1 - ramp(u, 3, 3.6));
            turn(f, lerpYaw(yawTo(f.g.position, o.g.position), FACE + (f === a ? -0.3 : 0.3), up), 1 - Math.exp(-dt * 7));
            stand(f, {[sideKey(s)]: armUp(s, up), [sideKey(-s)]: up > 0.02 ? armUp(-s, up, 0.3) : pat(f, o, hug, null), up: hop, look: eyes(o).lerp(eyes(f).add(F.clone().multiplyScalar(4)).add(V(0, 0.6, 0)), up)});
          }
          for (const [f, there] of [[a, ga], [b, gb]]) if (there) holdBat(f, up > 0 ? batUp(f, batSide(f), up) : down(f, batSide(f)));
        },
      };
    }

    const KINDS = {mark, stand: stands, five, hat, out: walk, win};
    const place = (f, p, yaw) => { f.g.position.set(p.x, 0, p.z); f.g.rotation.set(0, yaw, 0); f.g.visible = true; f.ph = (hash(f.slot || '') % 100) / 100; f.moving = false; f.running = null; C.cast.add(f); };

    /* cut to the moment c (b3show.js: moments); false if there is no shot for it */
    function start(c) {
      end();
      const make = KINDS[c.kind], S = env.S();
      if (!make || c.kind === 'win' && !c.win) return false;
      C = {c, t: 0, lids: [], cast: new Set(), hid: [], fov: S.camera.fov};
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
    /* the camera: low, a long lens, drifting round them and slowly in; far enough back that the people, knees to the
       top of a raised bat (tall), fit between the score bar and the card (env.room: the parts of the picture's height
       those take), whatever its shape */
    function camera(dt) {
      const S = env.S(), cam = S.camera, D = C.do, fov = 27, want = D.look();
      C.at = C.at ? C.at.lerp(want, D.follow ? 1 : 1 - Math.exp(-dt * 3)) : want.clone();
      C.room ||= env.room();
      const half = Math.tan(fov * Math.PI / 360), {top, bottom} = C.room, low = 0.42;
      const tall = Math.max((D.tall - low) / Math.max(0.3, 1 - top - bottom), D.wide / cam.aspect);
      const a = env.reduced() ? 0.1 : -0.2 + 0.075 * C.t, dist = tall / (2 * half) * (env.reduced() ? 1 : 1.04 - 0.01 * C.t);
      const dir = F.clone().multiplyScalar(Math.cos(a)).addScaledVector(R, Math.sin(a));
      cam.fov = fov; cam.updateProjectionMatrix();
      cam.position.copy(C.at).setY(0).addScaledVector(dir, dist).setY(1.12);
      cam.lookAt(C.at.x, D.tall + tall * (top - 0.5) + 0.04, C.at.z);
    }
    /* what the shot took is given back: helmets on, everyone in sight, the lens */
    function end() {
      if (!C) return;
      const S = env.S();
      for (const f of C.lids) lidOn(f);
      for (const f of C.hid) f.g.visible = true;
      for (const f of C.cast) f.g.position.y = 0;
      for (const b of [S.bat, S.nsBat]) if (b) b.visible = true;
      S.camera.fov = C.fov; S.camera.updateProjectionMatrix();
      C = null;
    }
    return {start, step, end, on: () => !!C, KINDS};
  }
  return {make};
})();
if (typeof module !== 'undefined') module.exports = B3SCENE;
