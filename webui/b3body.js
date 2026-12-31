/* People in motion for the 3D batting view (docs/physics_play_research.md, step 7). The figures bat3d.js builds
   (person) have joints: hips, knees and ankles, a pelvis that turns, a spine that leans, twists and bends to the
   side, shoulders and elbows, and a head that follows the ball. This file poses them, frame by frame:
   - two-bone IK (the law of cosines, the joint bent towards a pole) puts the feet on the ground and the hands where
     they should be: both hands on the handle through impact, the top hand controlling a one-handed finish;
   - a run cycle whose cadence, stride and time on the ground come from the speed (walking about 1.8 steps a
     second with each foot down 60% of the time, sprinting about 4.4 steps a second and 25%), so a foot on the
     ground does not slide;
   - the bowler's run-up, bound, delivery stride, release and follow-through, timed so that the hand is where the
     ball leaves it at the moment of release: captured actions when the page has them (b3bowl.json), else coded;
   - stances: a fielder walking in and set, the keeper's crouch, the umpire, the batter's stance and stride.
   The figures wear a skinned body (model, dress, wear, at the end: research doc 9.13); without its file they are
   the shaped figures. Three.js is passed in (init). */
'use strict';

const B3BODY = (() => {
  let T = null;
  /* the figure's sizes (metres, at scale 1): legs from the hip joint, arms from the shoulder; person() in bat3d.js
     builds to these */
  const L = {thigh: 0.44, shin: 0.43, ankle: 0.07, upper: 0.29, fore: 0.27, hipY: 0.95, hipJ: 0.02, hipW: 0.1, shY: 0.48, shW: 0.2};
  const LEG = L.thigh + L.shin, ARM = L.upper + L.fore;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, k) => a + (b - a) * k;
  const smooth = k => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
  const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
  const SIDES = [['L', 1], ['R', -1]];               // the left side is +x in the figure's own frame (it faces +z)
  function init(three) { T = three; }

  /* the joints, as groups (bat3d.js: person hangs the meshes on them): g (feet at the origin, facing +z, the left
     side +x), pelvis (hipL, hipR, each with knee, then ankle), spine on the pelvis (head; shoulders shL, shR, each
     with an elbow elL/elR, then the hand hL/hR) */
  function rig() {
    const joint = (parent, x, y, z) => { const j = new T.Group(); j.position.set(x, y, z); if (parent) parent.add(j); return j; };
    const g = joint(null, 0, 0, 0), pelvis = joint(g, 0, L.hipY, 0), spine = joint(pelvis, 0, 0, 0);
    const f = {g, pelvis, spine, head: joint(spine, 0, 0.72, 0)};
    for (const [k, s] of SIDES) {
      const hip = joint(pelvis, L.hipW * s, -L.hipJ, 0), knee = joint(hip, 0, -L.thigh, 0), sh = joint(spine, L.shW * s, L.shY, 0), el = joint(sh, 0, -L.upper, 0);
      Object.assign(f, {['hip' + k]: hip, ['knee' + k]: knee, ['ankle' + k]: joint(knee, 0, -L.shin, 0), ['sh' + k]: sh, ['el' + k]: el, ['h' + k]: joint(el, 0, -L.fore, 0)});
    }
    return f;
  }

  /* two-bone IK: root (hip or shoulder) and mid (knee or elbow) are groups whose bone runs down their local -y;
     the end (ankle or hand) is l2 down mid. Turns root so that the end reaches the target (world), with the joint
     pointing towards pole (a world direction); a target out of reach is reached for. */
  function ik2(root, mid, target, pole, l1, l2) {
    const par = root.parent;
    par.updateWorldMatrix(true, false);
    const inv = new T.Matrix4().copy(par.matrixWorld).invert();
    const d = target.clone().applyMatrix4(inv).sub(root.position);
    const pl = pole.clone().transformDirection(inv);
    const dist = clamp(d.length(), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-4);
    d.normalize();
    const cosA = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
    let pp = pl.clone().addScaledVector(d, -pl.dot(d));
    if (pp.lengthSq() < 1e-8) pp = Math.abs(d.y) < 0.9 ? V(0, 1, 0).addScaledVector(d, -d.y) : V(0, 0, 1).addScaledVector(d, -d.z);
    pp.normalize();
    const up = d.clone().multiplyScalar(cosA).addScaledVector(pp, sinA);            // the first bone
    const yA = up.clone().negate(), zA = pp.clone().addScaledVector(up, -pp.dot(up)).normalize();
    const xA = V().crossVectors(yA, zA);
    root.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(xA, yA, zA));
    const cosB = clamp((l1 * l1 + l2 * l2 - dist * dist) / (2 * l1 * l2), -1, 1);
    mid.rotation.set(Math.PI - Math.acos(cosB), 0, 0);       // the second bone swings away from the pole side
  }

  /* the highest the pelvis can be (figure frame) with these ankles still reached */
  function maxHip(hip, yaw, feet) {
    let y = L.hipY;
    for (const [s, side] of SIDES) {
      const f = feet[s];
      if (!f) continue;
      const hx = hip.x + side * L.hipW * Math.cos(yaw), hz = hip.z - side * L.hipW * Math.sin(yaw);
      const dh = Math.hypot(f.x - hx, f.z - hz);
      y = Math.min(y, f.y + L.hipJ + Math.sqrt(Math.max(0.01, (LEG * 0.995) ** 2 - dh * dh)));
    }
    return y;
  }

  /* a pose, in the figure's frame: the pelvis (hip: position, yaw), the spine (lean forward, twist, roll), the ankles
     (footL, footR and their yaw), the hands (world points, or functions of the figure giving one, or handLs/handRs in
     the spine's frame), the elbows' poles, and a point to look at */
  function solve(f, P) {
    const g = f.g;
    f.pelvis.position.copy(P.hip);
    f.pelvis.rotation.set(0, P.yaw || 0, 0);
    f.spine.rotation.set(P.lean || 0, P.twist || 0, P.roll || 0, 'YXZ');
    f.head.rotation.set(0, 0, 0);
    g.updateWorldMatrix(true,false);
    const gq = g.getWorldQuaternion(new T.Quaternion()), Y = V(0, 1, 0);
    for (const [s, side] of SIDES) {
      const fy = P['fyaw' + s] ?? (P.yaw || 0);
      const foot = P['foot' + s];
      const pole = V(Math.sin(fy) + side * 0.12, 0.05, Math.cos(fy)).transformDirection(g.matrixWorld);
      ik2(f['hip' + s], f['knee' + s], g.localToWorld(foot.clone()), pole, L.thigh, L.shin);
      const an = f['ankle' + s];
      const pq = an.parent.getWorldQuaternion(new T.Quaternion()).invert();
      // flat on the ground; fpitch tips the toe down (up on the toes, as the back foot of a sweep)
      const fq = new T.Quaternion().setFromAxisAngle(Y, fy), fp = P['fpitch' + s] || 0;
      if (fp) fq.multiply(new T.Quaternion().setFromAxisAngle(V(1, 0, 0), fp));
      an.quaternion.copy(pq.multiply(gq.clone().multiply(fq)));
    }
    for (const [s, side] of SIDES) {
      let hand = P['hand' + s];
      if (typeof hand === 'function') hand = hand(f);
      if (!hand) hand = f.spine.localToWorld((P['hand' + s + 's'] || V(side * 0.22, -0.06, 0.03)).clone());
      const pole = P['pole' + s] || (P['pole' + s + 's'] || V(side * 0.5, -0.2, -1)).clone().transformDirection(f.spine.matrixWorld);
      ik2(f['sh' + s], f['el' + s], hand, pole, L.upper, L.fore);
    }
    aimHead(f,P.look);
    g.updateWorldMatrix(true,false);
    f.pelvis.updateMatrixWorld(true);
  }

  function aimHead(f,look) {
    if (look) {
      const lp = f.spine.worldToLocal(look.clone()).sub(f.head.position);
      const yaw = clamp(Math.atan2(lp.x, lp.z), -1.3, 1.3), nod = clamp(Math.atan2(-lp.y, Math.hypot(lp.x, lp.z)), -0.6, 0.8);
      f.head.rotation.set(nod, yaw, 0, 'YXZ');
    }
  }

  /* motion capture (webui/b3moves.json, made by scripts/build_moves.py from CMU clips; the bowling actions in
     b3bowl.json, from a pack each copy of the game adds itself: see the README): each frame is a pose of
     these joints, in the move's own frame (the pelvis at its first frame over the figure's origin, heading +z): the
     pelvis's place and turn, the spine's turn on it and the head's on the spine; each ankle's place and the foot's
     turn, and the knee's place; each hand and elbow in the spine's frame. play() poses a figure at time t (s) of a
     move, putting the limbs there by the same IK as solve(), so the skinned body follows as it always does.
     moves() takes the files (any of them may be missing) and replaces what it had. */
  let MOVES = {};
  function moves(...docs) {
    MOVES = {};
    for (const doc of docs) {
      if (!doc || !doc.moves) continue;
      const off = {};
      let k = 0;
      for (const s of doc.layout) { const [name, n] = s.split(':'); off[name] = k; k += +n; }
      for (const [name, m] of Object.entries(doc.moves)) MOVES[name] = {n: m.n, fps: m.fps || doc.fps, w: k, off, rel: m.rel, ev: m.ev, v: m.v, f: Float32Array.from(m.f)};
      for (const [name, m] of Object.entries(doc.moves)) if (m.rel !== undefined) { evenBound(MOVES[name]); evenRun(MOVES[name]); }
    }
  }
  /* A fast bowler's jump into the delivery stride is captured at up to 17 m/s, half as fast again as any sprinter:
     while both his feet are off the ground he is given one steady speed, no more than a fast run-up's. All that is on
     the ground stays where it was: what comes before the jump only moves up nearer to it. */
  function evenBound(M) {
    const {f, w, off, fps} = M, FAST = 7.6, last = Math.round(M.rel * fps);
    const up = i => Math.min(f[i * w + off.aL + 1], f[i * w + off.aR + 1]) > 0.115;
    let a = 0, b = 0;
    for (let i = 1, from = 0; i < last; i++) { if (!up(i)) from = 0; else { from ||= i; if (i - from > b - a) { a = from; b = i; } } }
    const at = i => f[i * w + off.hip + 2], air = (b - a) / fps, over = at(b) - at(a) - FAST * air;
    if (air < 0.2 || over <= 0) return;
    const v = [];
    for (let i = a; i < b; i++) v.push(at(i + 1) - at(i));
    let shift = 0;
    for (let i = b - 1; i >= 0; i--) {
      if (i >= a) shift += v[i - a] - FAST / fps;
      for (const key of ['hip', 'aL', 'aR', 'kL', 'kR']) f[i * w + off[key] + 2] += shift;
    }
  }
  /* and his run-up lurches: the hips go from 5 to 10 m/s and back at every step, where a runner's hardly change. Their
     way is averaged over about a step, the feet staying where they are; all as captured from 0.2 s before the release */
  function evenRun(M) {
    const {f, w, off, fps} = M, o = off.hip + 2, z = [], last = Math.round(M.rel * fps);
    for (let i = 0; i < M.n; i++) z.push(f[i * w + o]);
    if ((z[last] - z[0]) / M.rel < 4) return;           // (a spinner walks in)
    const S = 0.062 * fps, R = Math.ceil(3 * S);
    // before the first frame: as if he had come in at the speed he starts with
    const v0 = (z[24] - z[0]) / 24, at = i => i < 0 ? z[0] + i * v0 : z[Math.min(i, M.n - 1)];
    for (let i = 0; i < last; i++) {
      let sum = 0, all = 0;
      for (let j = -R; j <= R; j++) { const k = Math.exp(-j * j / (2 * S * S)); sum += k * at(i + j); all += k; }
      f[i * w + o] = lerp(z[i], sum / all, smooth(((last - i) / fps - 0.2) / 0.15));
    }
  }
  const hasMove = name => !!MOVES[name];
  const moveTime = name => (MOVES[name] ? (MOVES[name].n - 1) / MOVES[name].fps : 0);
  // Retarget a captured arm independently of the legs and mirror it when the
  // player uses the opposite hand. The caller can align the hand to a prop or partner.
  function gestureArm(f, name, t, side, weight, source = side, align = null, contact = 0, adjust = null) {
    const M = MOVES[name];
    if (!M || weight <= 0) return false;
    const x = clamp(t * M.fps, 0, M.n - 1), i = Math.floor(x), j = Math.min(i + 1, M.n - 1), u = x - i;
    const sample = key => {
      const a = i * M.w + M.off[key + source], b = j * M.w + M.off[key + source], p = M.f;
      return V((side === source ? 1 : -1) * lerp(p[a], p[b], u), lerp(p[a + 1], p[b + 1], u), lerp(p[a + 2], p[b + 2], u));
    };
    const shoulder = f['sh' + side], elbow = f['el' + side];
    const q1 = shoulder.quaternion.clone(), q2 = elbow.quaternion.clone();
    const hand = sample('h');
    if (adjust) hand.add(adjust);
    const to = f.spine.localToWorld(hand);
    const pole = f.spine.localToWorld(sample('e')).sub(shoulder.getWorldPosition(V()).add(to).multiplyScalar(0.5));
    if (align) to.lerp(align, contact);
    ik2(shoulder, elbow, to, pole, L.upper, L.fore);
    shoulder.quaternion.slerp(q1, 1 - weight);
    elbow.quaternion.slerp(q2, 1 - weight);
    return true;
  }
  /* where the move's pelvis is at time t (its own frame, x and z) */
  function moveRoot(name, t, out = V()) {
    const M = MOVES[name], x = clamp(t * M.fps, 0, M.n - 1), i = Math.floor(x), a = x - i, j = Math.min(i + 1, M.n - 1), o = M.off.hip;
    return out.set(lerp(M.f[i * M.w + o], M.f[j * M.w + o], a), 0, lerp(M.f[i * M.w + o + 2], M.f[j * M.w + o + 2], a));
  }

  function moveFoot(name, t, side) {
    const M = MOVES[name], x = clamp(t*M.fps,0,M.n-1), i = Math.floor(x), j = Math.min(i+1,M.n-1);
    const at = M.off['a'+side], k = i*M.w+at, n = j*M.w+at, u = x-i;
    return V(lerp(M.f[k],M.f[n],u),lerp(M.f[k+1],M.f[n+1],u),lerp(M.f[k+2],M.f[n+2],u))
      .sub(moveRoot(name,t));
  }

  let diveRig;
  function divePush(f, phase, weight) {
    if (!hasMove('fieldDivePush') || weight<=0) return;
    const d = diveRig ||= rig(), t = phase*moveTime('fieldDivePush');
    play(d,'fieldDivePush',t,null,moveRoot('fieldDivePush',t));
    for (const [side] of SIDES) for (const joint of ['hip','knee','ankle'])
      f[joint+side].quaternion.slerp(d[joint+side].quaternion,weight);
  }
  // Both running clips travel forward throughout the loop and its overlap.
  // Sample their poses by travelled metres, so subtracting the clip root in
  // play() cancels the matching world travel during a recorded foot plant.
  function runFrame(M, start, z) {
    const at = i => M.f[i * M.w + M.off.hip + 2];
    let lo = start, hi = M.n - 1;
    while (hi - lo > 1) {
      const i = (hi + lo) >> 1;
      if (at(i) <= z) lo = i;
      else hi = i;
    }
    return (lo + clamp((z - at(lo)) / Math.max(.001, at(hi) - at(lo)), 0, 1)) / M.fps;
  }
  const PV = {}, PQ = {};
  /* reach: {k: 'L' or 'R', to: a world point, w}: that hand is moved w of the way there (the bowler's, to the ball).
     shift: a point of the move's frame (x, z) put at the figure's origin, so that a move that travels (a run-up)
     keeps the figure's place (g) under him */
  function play(f, name, t, reach, shift) {
    const M = MOVES[name], g = f.g;
    const x = clamp(t * M.fps, 0, M.n - 1), i = Math.floor(x), a = x - i, j = Math.min(i + 1, M.n - 1);
    const vec = (key, moved) => {
      const o = M.off[key], A = M.f, p = i * M.w + o, q = j * M.w + o, v = PV[key] || (PV[key] = V());
      v.set(lerp(A[p], A[q], a), lerp(A[p + 1], A[q + 1], a), lerp(A[p + 2], A[q + 2], a));
      if (moved && shift) { v.x -= shift.x; v.z -= shift.z; }
      return v;
    };
    const rot = key => {
      const o = M.off[key], A = M.f, p = i * M.w + o, q = j * M.w + o, r = PQ[key] || (PQ[key] = new T.Quaternion());
      const b = PQ._b || (PQ._b = new T.Quaternion());
      r.set(A[p], A[p + 1], A[p + 2], A[p + 3]);
      return r.slerp(b.set(A[q], A[q + 1], A[q + 2], A[q + 3]), a);
    };
    f.pelvis.position.copy(vec('hip', true));
    f.pelvis.quaternion.copy(rot('pq'));
    f.spine.quaternion.copy(rot('sq'));
    f.head.quaternion.copy(rot('hq'));
    g.updateMatrixWorld(true);
    const gq = g.getWorldQuaternion(new T.Quaternion()), mid = V(), pole = V();
    for (const [s] of SIDES) {
      const ankle = g.localToWorld(vec('a' + s, true).clone()), knee = g.localToWorld(vec('k' + s, true).clone());
      mid.copy(f['hip' + s].getWorldPosition(V())).add(ankle).multiplyScalar(0.5);
      ik2(f['hip' + s], f['knee' + s], ankle, pole.copy(knee).sub(mid), L.thigh, L.shin);
      const an = f['ankle' + s];
      an.parent.updateWorldMatrix(true, false);
      an.quaternion.copy(an.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(gq.clone().multiply(rot('f' + s))));
    }
    for (const [s] of SIDES) {
      const hand = f.spine.localToWorld(vec('h' + s).clone()), elbow = f.spine.localToWorld(vec('e' + s).clone());
      if (reach && reach.k === s && reach.w > 0) {
        if (reach.offset) hand.addScaledVector(reach.offset, reach.w);
        else hand.lerp(reach.to, reach.w);
      }
      mid.copy(f['sh' + s].getWorldPosition(V())).add(hand).multiplyScalar(0.5);
      ik2(f['sh' + s], f['el' + s], hand, pole.copy(elbow).sub(mid), L.upper, L.fore);
    }
    g.updateMatrixWorld(true);
  }

  /* walking as someone was captured walking ('walk', or 'sadWalk' for a man who is out): one cycle, round and round, at
     v m/s (the clip runs faster or slower to keep his feet still on the ground). Without the clip, the coded walk. */
  function stroll(f, dt, v, o = {}) {
    const name = o.clip || 'walk', M = MOVES[name];
    if (!M || !M.v) return gait(f, dt, v, o);
    const round = (M.n - 1) / M.fps;
    f.stroll = ((f.stroll ?? (f.ph || 0) * round) + dt * v / (M.v * f.g.scale.y)) % round;
    play(f, name, f.stroll, null, V(0, 0, M.v * f.stroll));
    if (o.look) { aimHead(f, o.look); f.pelvis.updateMatrixWorld(true); }
  }

  /* from one pose into another without a jump: grab() keeps where each joint is turned (and the pelvis is) in the
     world, the figure as a whole included, so a pose held with the figure tipped over can be blended into one
     with it upright; blend() then turns each joint, parents first, part of the way (w: 0 the grabbed pose, 1 the
     pose the figure has now). Only the turns are mixed (and the pelvis's place), so no limb changes its length. */
  function grab(f, o = {q: {}, p: V()}) {
    f.g.updateMatrixWorld(true);
    for (const j of JOINTS) o.q[j] = f[j].getWorldQuaternion(o.q[j] || new T.Quaternion());
    f.pelvis.getWorldPosition(o.p);
    return o;
  }
  function blend(f, from, w) {
    if (w >= 1) return;
    const now = grab(f, {q: {}, p: V()}), pq = new T.Quaternion();
    for (const j of JOINTS) {
      const o = f[j], par = o.parent;
      par.updateWorldMatrix(true, false);
      o.quaternion.copy(par.getWorldQuaternion(pq).invert().multiply(from.q[j].clone().slerp(now.q[j], w)));
      if (j === 'pelvis') o.position.copy(par.worldToLocal(from.p.clone().lerp(now.p, w)));
      o.updateMatrixWorld(true);
    }
  }

  // Root travel belongs to the intercept planner. Layer the three CMU
  // actions in that moving frame and leave the final reach to the caller.
  // Absolute distance and time keep the strides identical on replay seeks.
  function fieldRun(f, elapsed, distance, remaining, stopping, short = false, turn = 0, batter = false) {
    if (!MOVES.fieldStart || !MOVES.fieldRun || !MOVES.fieldStop) return false;
    const sample = (key, t, lateral) => {
      const shift = moveRoot(key, t);
      if (lateral !== undefined) shift.x = lateral;
      play(f, key, t, null, shift);
    };
    const mix = (key, t, w, lateral) => {
      if (w <= 0) return;
      if (w < 1) f.fieldPose = grab(f, f.fieldPose);
      sample(key, t, lateral);
      if (w < 1) blend(f, f.fieldPose, w);
    };
    // The first strides build up to a running cycle. Cross-fade overlapping
    // parts of the two recorded strides at the seam of each loop.
    const sprint = smooth((distance - 1.05) / 1.05);
    if (sprint < 1) {
      if (batter && MOVES.batterStart) sample('batterStart', Math.min(.93, elapsed));
      else sample('fieldStart', Math.min(1.06, 0.12 + elapsed * 1.42));
    }
    if (sprint > 0) {
      // Match the distance travelled in each capture, scaled to this rig.
      const controlled = short && MOVES.fieldApproach;
      const clip = controlled ? 'fieldApproach' : 'fieldRun';
      const M = MOVES[clip];
      if (!M.runCycle) {
        const first = Math.round(.1 * M.fps), last = first + (controlled ? 22 : 19);
        const start = moveRoot(clip, first / M.fps), end = moveRoot(clip, last / M.fps);
        M.runCycle = {first, last, start, end, overlap: moveRoot(clip, first / M.fps + .15).z - start.z};
      }
      const {first, last, start, end, overlap} = M.runCycle;
      const length = end.z - start.z, phase = (distance - 1.05) / f.g.scale.z % length;
      // Remove the clip's overall sideways drift but retain the small
      // transfer of weight between the boots within each stride.
      const lateral = (end.x - start.x) * phase / length;
      if (sprint < 1) f.startPose = grab(f, f.startPose);
      sample(clip, runFrame(M, first, start.z + phase), start.x + lateral);
      if (phase < overlap) mix(clip, runFrame(M, last, end.z + phase), 1 - smooth(phase / overlap), end.x + lateral);
      if (sprint < 1) blend(f, f.startPose, sprint);
    }
    if (stopping) {
      const brake = smooth((0.49 - remaining) / 0.23) * smooth(elapsed / 0.2);
      mix('fieldStop', 0.64 - remaining, brake);
    }
    f.spine.rotateZ(-0.16 * turn);
    f.spine.rotateX(0.12 * (1 - smooth(elapsed / 0.55)));
    return true;
  }

  // Keep the inside boot at its original world contact during the first
  // weight shift. Release it as the captured first step takes over.
  function fieldPlant(f, origin, yaw, sign, weight) {
    const side = sign > 0 ? 'L' : 'R', g = f.g;
    const foot = V(sign * 0.18, L.ankle, 0).multiply(g.scale)
      .applyAxisAngle(V(0,1,0), yaw).add(origin);
    const ankle = f['ankle'+side], old = ankle.getWorldQuaternion(new T.Quaternion());
    const target = ankle.getWorldPosition(V()).lerp(foot, weight);
    const pole = V(sign * 0.28,0,1).applyQuaternion(g.quaternion);
    ik2(f['hip'+side],f['knee'+side],target,pole,L.thigh,L.shin);
    old.slerp(new T.Quaternion().setFromAxisAngle(V(0,1,0),yaw+sign*0.18), weight);
    ankle.quaternion.copy(ankle.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(old));
  }

  // A world-space support target survives changes in the figure's heading.
  // Retain the sampled knee's bend direction and keep the sole level.
  function pinFoot(f, side, contact, weight, heading) {
    if (weight <= 0) return;
    const hip = f['hip' + side], knee = f['knee' + side], ankle = f['ankle' + side];
    const at = ankle.getWorldPosition(V()), root = hip.getWorldPosition(V());
    const pole = knee.getWorldPosition(V()).sub(root.clone().lerp(at, .5));
    const facing = ankle.getWorldQuaternion(new T.Quaternion());
    const target = at.lerp(contact, weight);
    ik2(hip, knee, target, pole, L.thigh, L.shin);
    if (heading !== undefined)
      facing.slerp(new T.Quaternion().setFromAxisAngle(V(0,1,0), heading), weight);
    ankle.quaternion.copy(knee.getWorldQuaternion(new T.Quaternion()).invert().multiply(facing));
  }

  /* standing: crouch 0 (upright) to 1 (the keeper's squat), feet spread, hands: side, ready, up, front, keeper, kfront,
     or world points (handL, handR) */
  const HANDS = {
    ready: [0.14, 0.1, 0.36, 0.8],                   // the left hand in the spine's frame (the right mirrors it), the elbows' spread
    up: [0.12, 1.0, 0.18, 1],
    front: [0.05, 0.1, 0.22, 0.6],
    keeper: [0.085, 0.02, 0.42, 0.9],                // (the keeper's gloves are big: his hands a little apart, not into each other)
    kfront: [0.085, 0.1, 0.22, 0.6],                 // the keeper standing between balls: as front, his gloves apart
    hips: [0.19, 0.04, 0.0, 1.6],                    // between balls: hands on the hips, elbows out
    behind: [0.05, 0.02, -0.15, 0.7],
    cheer: [0.3, 0.95, 0.14, 1.2],                   // a wicket: both arms up and apart                // or clasped behind the back
  };
  const fieldStances = [{}, {hands:'ready',crouch:.28}, {hands:'keeper',crouch:.62}];
  const work = {uses:0, reuse:0, batches:0};
  let poses;
  function fieldPoses() {
    return fieldStances.map(opts => {
      const f=rig(), data=new Float64Array(3+4*JOINTS.length);
      stand(f,opts);
      f.pelvis.position.toArray(data);
      JOINTS.forEach((j,i)=>f[j].quaternion.toArray(data,3+i*4));
      return data;
    });
  }
  function startPoses() {
    if(poses || typeof Worker==='undefined')return;
    try {
      const worker=new Worker('/ui/b3stances.js');
      worker.onmessage=e=>{poses=e.data;worker.terminate();};
      worker.onerror=()=>worker.terminate();
    } catch { /* stand() remains available without workers */ }
  }
  function fieldStand(f,index,look) {
    const pose=poses?.[index];
    // Player records can move the shoulders. Their IK must be solved
    // against the individual skeleton, not the generic worker rig.
    if(!pose || f.shL.position.x!==L.shW || f.shR.position.x!==-L.shW)return stand(f,{...fieldStances[index],look});
    work.uses++;
    f.pelvis.position.fromArray(pose);
    for(let i=0;i<JOINTS.length;i++)f[JOINTS[i]].quaternion.fromArray(pose,3+i*4);
    aimHead(f,look);
    f.g.updateWorldMatrix(true,false);
    f.pelvis.updateMatrixWorld(true);
  }
  function stand(f, o = {}) {
    const c = o.crouch || 0, w = o.spread ?? (0.12 + 0.22 * c), fz = o.fz || 0, st = o.stagger || 0;
    const feet = {L: V(w, L.ankle, fz + st), R: V(-w, L.ankle, fz - st)};
    const hip = V(o.hx || 0, 0, o.hz ?? -0.05 * c);
    hip.y = Math.min(L.hipY - 0.01 - 0.42 * c, maxHip(hip, 0, feet));
    const P = {hip, lean: o.lean ?? 0.04 + 0.55 * c, twist: o.twist || 0, roll: o.roll || 0, footL: feet.L, footR: feet.R,
      fyawL: o.toeOut ?? 0.18, fyawR: -(o.toeOut ?? 0.18), look: o.look};
    const hs = HANDS[o.hands];
    if (hs) {
      P.handLs = V(hs[0], hs[1], hs[2]); P.handRs = V(-hs[0], hs[1], hs[2]);
      P.poleLs = V(hs[3], -0.3, -0.5); P.poleRs = V(-hs[3], -0.3, -0.5);
    }
    if (o.handL) P.handL = o.handL;
    if (o.handR) P.handR = o.handR;
    solve(f, P);
  }

  /* walking or running at v m/s along the figure's heading (+z): the cycle's phase is kept on the figure. carry: the
     hand ('L' or 'R') that holds a bat, held low and still */
  /* where in its cycle a walk at v m/s has the feet most nearly as this captured pose has them (shift: as in play) */
  function gaitPhase(name, t, shift, v) {
    const M = MOVES[name], i = clamp(Math.round(t * M.fps), 0, M.n - 1) * M.w, at = s => { const o = i + M.off['a' + s]; return [M.f[o + 1], M.f[o + 2] - shift.z]; };
    const aL = at('L'), aR = at('R'), {foot} = gaitFeet(v);
    let best = 0, least = Infinity;
    for (let n = 0; n < 32; n++) {
      const l = foot(n / 32, 1), r = foot((n / 32 + 0.5) % 1, -1);
      const d = (l.z - aL[1]) ** 2 + (r.z - aR[1]) ** 2 + (l.y - aL[0]) ** 2 + (r.y - aR[0]) ** 2;
      if (d < least) { least = d; best = n / 32; }
    }
    return best;
  }
  function gaitFeet(v) {
    const fr = (1.6 + 0.37 * v) / 2;
    const run = v > 2.3, beta = run ? clamp(0.52 - 0.036 * v, 0.25, 0.45) : 0.6;
    const reach = Math.min(0.48, v * beta / fr / 2), lift = run ? 0.05 + 0.025 * v : 0.07;
    const foot = (p, side) => {
      let z, y = 0;
      if (p < beta) z = reach * (1 - 2 * p / beta);
      else {
        const s = (p - beta) / (1 - beta);
        z = -reach + 2 * reach * smooth(s);
        y = lift * Math.sin(Math.PI * s) + (run ? 0.03 * v * Math.sin(Math.PI * s) * (1 - s) : 0);   // the heel kicks up
      }
      return V(side * L.hipW, L.ankle + y, z - 0.03);
    };
    return {foot, reach, beta, run, fr};
  }
  function gait(f, dt, v, o = {}) {
    const {foot, reach, beta, run, fr} = gaitFeet(v);
    f.ph = ((f.ph || 0) + dt * fr) % 1;
    const pL = f.ph, pR = (f.ph + 0.5) % 1;
    const feet = {L: foot(pL, 1), R: foot(pR, -1)};
    const bob = run ? 0.035 : 0.018;
    const hip = V(0, 0, 0);
    hip.y = (run ? 0.9 : 0.94) - bob * Math.cos(4 * Math.PI * (f.ph - beta / 2));
    hip.y = Math.min(hip.y, maxHip(hip, 0, {L: pL < beta ? feet.L : null, R: pR < beta ? feet.R : null}));
    const yaw = 0.1 * Math.sin(2 * Math.PI * f.ph) * Math.min(1, v / 3);
    const rc = o.reach || 0;   // a batter reaching his bat out over the crease: the carrying arm forward and down, leaning in
    const P = {hip, yaw, lean: (run ? 0.08 + 0.022 * v : 0.04) + (o.lean || 0) + 0.3 * rc, twist: -1.6 * yaw, footL: feet.L, footR: feet.R,
      fyawL: 0, fyawR: 0, look: o.look};
    for (const [s, side] of SIDES) {
      const other = s === 'L' ? feet.R : feet.L, sw = clamp(other.z / Math.max(0.05, reach), -1, 1);
      if (o.carry === s) { P['hand' + s + 's'] = V(side * 0.2, -0.02, 0.16).lerp(V(side * 0.1, -0.2, 0.55), rc); continue; }
      P['hand' + s + 's'] = run ? V(side * 0.17, 0.16 + 0.1 * Math.max(0, sw), 0.06 + 0.24 * sw) : V(side * 0.21, -0.04 + 0.03 * Math.abs(sw), 0.03 + 0.17 * sw);
      P['pole' + s + 's'] = V(side * 0.3, -0.2, -1);
    }
    solve(f, P);
  }

  /* the same with the joints' own turns, each on the one before it: for a man who turns round as he changes over (the
     world's turns would each take their own shortest way, legs through one another) */
  function keepPose(f, o = {q: {}, p: V()}) {
    for (const j of JOINTS) (o.q[j] ||= new T.Quaternion()).copy(f[j].quaternion);
    o.p.copy(f.pelvis.position);
    return o;
  }
  function easePose(f, from, w) {
    if (w >= 1) return;
    const q = new T.Quaternion();
    for (const j of JOINTS) f[j].quaternion.copy(q.copy(from.q[j]).slerp(f[j].quaternion, w));
    f.pelvis.position.lerpVectors(from.p, f.pelvis.position, w);
    f.g.updateMatrixWorld(true);
  }

  /* the bowling arm's direction (the bowler's own frame: he faces +z) at angle th from straight down, swung back,
     up and over (0 down, pi/2 behind, pi up, past pi forward); after the release it comes down across the body */
  const armDir = (th, across) => V(across, -Math.cos(th), -Math.sin(th)).normalize();
  const KIND = {
    pace: {vA: 6.2, tB: -.42, tBF: -.20, tFF: -.06, stride: 1.1, rise: .20, knee: .46, coil: 1.30, armSet: 2.04, guide: .86, runOut: 2.20, veer: 1.4, thR: Math.PI + .35},
    medium: {vA: 5.1, tB: -.39, tBF: -.18, tFF: -.06, stride: .94, rise: .13, knee: .35, coil: 1.06, armSet: 1.82, guide: .72, runOut: 1.95, veer: 1.15, thR: Math.PI + .35},
    spin: {vA: 3.4, tB: -.32, tBF: -.16, tFF: -.05, stride: .70, rise: .075, knee: .22, coil: .78, armSet: 1.64, guide: .64, runOut: 1.48, veer: .68, thR: Math.PI + .30},
    wrist: {vA: 3.0, tB: -.35, tBF: -.17, tFF: -.05, stride: .64, rise: .12, knee: .30, coil: 1.24, armSet: 1.97, guide: .78, runOut: 1.75, veer: .88, thR: Math.PI + .30},
  };
  const bowlKind = D => KIND[D.spin ? (D.wrist ? 'wrist' : 'spin') : (D.fast === false ? 'medium' : 'pace')];
  /* where the bowler's body (pelvis, on the ground) is at time tau from the release: the run-up at vA, slowing
     through the bound and the delivery stride to half that at the release, then the follow-through peeling away
     off the pitch */
  function bowlerAt(D, tau) {
    const K = bowlKind(D), vA = K.vA, A = -K.tB, z0 = D.z0, FT = K.runOut;
    let z;
    if (tau >= 0) { const t = Math.min(tau, FT); z = z0 + 0.5 * vA * (t - t * t / (2 * FT)); }
    else if (tau >= K.tB) { const a = -tau; z = z0 - vA * (0.5 * a + 0.25 * a * a / A); }
    else z = z0 - 0.75 * vA * A - vA * (K.tB - tau);
    const x = D.x0 + (tau > 0 ? D.veer * K.veer * smooth(tau / 1.3) : 0);
    const v = tau >= FT ? 0 : tau >= 0 ? 0.5 * vA * (1 - tau / FT) : tau >= K.tB ? vA * (0.5 + 0.5 * (-tau) / A) : vA;
    // Integrate the launch ramp backwards from full speed. This preserves
    // the bound and release coordinates, even on the first replay frame.
    if (D.runup && tau < K.tB) {
      const ramp = D.spin ? .49 : .78, u = clamp((tau+D.runup)/ramp,0,1);
      z += vA*(ramp*(1-u)**2/2 + Math.max(0,-tau-D.runup));
      return {x,z,v:v*u};
    }
    return {x, z, v};
  }
  /* D: {rel (the release point, world), arm (+1 right, -1 left), spin, s (scale), x0, z0 (body at the release),
     veer, crease (the popping crease's z), and for a captured action wrist and fast (which one)}. fitBowler sets s, x0 and z0 so that the hand is at rel at the release. */
  function fitBowler(f, D) {
    D.fit = true; D.s = 1; D.veer = Math.sign(D.rel.x) || D.arm;
    D.x0 = D.rel.x + D.arm * 0.2; D.z0 = D.rel.z - 0.35;
    const hand = () => f[D.arm > 0 ? 'hR' : 'hL'].getWorldPosition(V());
    bowl(f, 0, D, 0);
    D.s = clamp(D.rel.y / Math.max(1, hand().y), 0.94, 1.15);
    bowl(f, 0, D, 0);
    const p = hand();
    D.x0 += D.rel.x - p.x; D.z0 += D.rel.z - p.z;
    D.hand = D.rel.clone();
    if (D.move && MOVES[D.move] && D.crease !== undefined) {
      // a captured bowler lets go almost over his front foot, the ball physics half a metre in front of the popping
      // crease: he is drawn back until his front heel lands behind the line, the hand meeting the ball's line and
      // height there (the ball, at 20-40 m/s, is that far ahead of it in less than a frame or two)
      bowl(f, 0, D, 0);
      const fz = f[D.arm > 0 ? 'ankleL' : 'ankleR'].getWorldPosition(V()).z, back = Math.max(0, fz - (D.crease + 0.02));
      D.z0 -= back; D.hand.z -= back;
    }
    // Correct only the residual fitting error. Pulling the hand towards a
    // stationary point here used to cancel nearly all its release velocity.
    D.releaseOffset = V(0, D.rel.y - p.y, 0);
    D.fit = false; f.ftStart = false;
    bowl(f, 0, D, 0);
    D.hand.copy(hand());
  }
  /* the captured action for this bowler (b3bowl.json): by arm, pace or spin, and the kind of each */
  function bowlMove(D) {
    const name = `bowl_${D.arm > 0 ? 'R' : 'L'}_${D.spin ? (D.wrist ? (D.arm > 0 ? 'leg' : 'wrist') : (D.arm > 0 ? 'off' : 'orthodox')) : (D.fast ? 'fast' : 'medium')}`;
    return MOVES[name] && MOVES[name].rel !== undefined ? name : null;
  }
  /* the captured action's moments (b3bowl.json's ev: scripts/build_moves.py), in seconds from the release: the back
     foot and the front foot landing in the delivery stride. The procedural action has its own contact times. */
  function bowlEvents(D) {
    const M = MOVES[D.move === undefined ? bowlMove(D) : D.move];
    if (!M) {
      const K = bowlKind(D);
      return {bfc: K.tBF, ffc: K.tFF};
    }
    return M.ev && M.rel !== undefined ? {bfc: M.ev.bfc - M.rel, ffc: M.ev.ffc - M.rel} : null;
  }
  /* the captured action at tau from the release: the move's own run-up, played so that its pelvis is at (x0, z0) at
     the release. After it the bowler turns off the pitch, his heading easing round by `veer` (the way his hips
     go comes from the move, turned as he turns, so his feet stay where they are put down); at the move's end he
     settles into a stand. */
  const TURN_OFF = {pace: 0.5, spin: 0.35};          // radians the follow-through turns away from the pitch
  /* the run-up's length, s before the release. A captured action starts with the bowler already running, so its
     first LEAD_IN s are played slowly at first and up to speed (he gets going from his mark: the feet stay where
     the capture puts them), and between balls he stands at his mark */
  const leadIn = D => D.spin ? (D.wrist ? .66 : .59) : D.fast ? .94 : .78;
  const FROM_STAND = .45;
  function runupTime(D) {
    const name = D.move === undefined ? (D.move = bowlMove(D)) : D.move;
    return name && MOVES[name] ? MOVES[name].rel + leadIn(D) / 2 : D.spin ? (D.wrist ? 1.12 : 1.05) : D.fast === false ? 1.35 : 1.5;
  }
  /* The captures stop him dead: the fast bowler from 5 m/s in a tenth of a second (the room was not long enough). A
     real one runs on for another second and more, slower and slower, off the pitch. So just before that he leaves the
     capture (at: s after the release) and slows down himself, from v m/s to nothing in over s. */
  const RUN_ON = {fast: {at: 0.56, v: 3.7, over: 1.7}, medium: {at: 0.56, v: 3.3, over: 1.6}, spin: {at: 0.42, v: 1.1, over: 1.2}, wrist: {at: 0.6, v: 1.6, over: 1.2}};
  function bowlCaptured(f, tau, D, name) {
    const R = RUN_ON[D.spin ? D.wrist || D.arm < 0 && /orthodox/.test(name) ? 'wrist' : 'spin' : D.fast ? 'fast' : 'medium'];
    const M = MOVES[name], g = f.g, s = D.s, end = R.at;
    const LEAD_IN = leadIn(D), run = tau + M.rel + LEAD_IN / 2;          // s since he set off
    if (run < LEAD_IN) tau = Math.max(0, run) * Math.max(0, run) / (2 * LEAD_IN) - M.rel;   // the capture's time, speeding up
    const tc = clamp(tau, -M.rel, end), A = TURN_OFF[D.spin ? 'spin' : 'pace'] * D.veer;
    const head = u => A * smooth((u - 0.1) / 0.7);
    const r0 = moveRoot(name, M.rel), p = V(), q = V();
    let wx = D.x0, wz = D.z0;
    if (tc <= 0) { moveRoot(name, M.rel + tc, p); wx += s * (p.x - r0.x); wz += s * (p.z - r0.z); }
    else {                                             // step along the move, each step turned as he is then
      const st = 1 / M.fps;
      q.copy(r0);
      for (let u = 0; u < tc - 1e-9; u += st) {
        const u1 = Math.min(u + st, tc), a = head((u + u1) / 2);
        moveRoot(name, M.rel + u1, p);
        const dx = p.x - q.x, dz = p.z - q.z;
        wx += s * (Math.cos(a) * dx + Math.sin(a) * dz); wz += s * (-Math.sin(a) * dx + Math.cos(a) * dz);
        q.copy(p);
      }
    }
    const a = tc > 0 ? head(tc) : 0;
    moveRoot(name, M.rel + tc, p);
    g.scale.setScalar(s);
    g.rotation.set(0, a, 0);
    g.position.set(wx, 0, wz);                        // the figure's place: under his hips
    const bk = D.arm > 0 ? 'R' : 'L';
    // the hand meets the ball's first point at the release (the move's hand is the actor's, on our arm)
    const reach = D.fit ? null : {k: bk, offset: D.releaseOffset, w: smooth(1 - Math.abs(tau) / 0.08)};
    play(f, name, M.rel + tc, reach, p);
    if (run < FROM_STAND) {                          // from standing at his mark into the run
      stand(f, {look: V(0, 0.8, 0)});
      const st = grab(f, f.leadIn || (f.leadIn = {q: {}, p: V()}));
      play(f, name, M.rel + tc, reach, p);
      blend(f, st, smooth(run / FROM_STAND));
    }
    if (tau > end) {                                  // running on, slower and slower, then standing
      const t = tau - end, left = Math.max(0, 1 - t / R.over), v = R.v * left * left, gone = R.v * R.over * (1 - left ** 3) / 3;
      if (D.stepAt === undefined) D.stepAt = gaitPhase(name, M.rel + end, p, R.v);
      g.position.x += s * gone * Math.sin(a); g.position.z += s * gone * Math.cos(a);
      const still = smooth((0.75 - v) / 0.5), look = V(0, 0.8, 0);
      // the pose he left the capture in: gone in a quarter of a second
      const from = t < 0.26 ? (play(f, name, M.rel + end, null, p), grab(f, f.settle || (f.settle = {q: {}, p: V()}))) : null;
      if (still < 1) {
        f.ph = (D.stepAt + 0.8 * t + 0.185 * gone) % 1;
        gait(f, 0, v, {look, lean: 0.16 * smooth(v / 3)});
      }
      if (still > 0) {
        const w = still < 1 ? grab(f, f.slowing || (f.slowing = {q: {}, p: V()})) : null;
        stand(f, {look, crouch: 0.1});
        if (w) blend(f, w, still);
      }
      if (from) blend(f, from, smooth(t / 0.26));
    }
  }
  // Apply the action in the bowler's local frame, after either source
  // pose. The plant and ball handoff are constraints: all extra trunk
  // motion and its derivative vanish at release. Wrist roll pivots on
  // the ball centre, so opening the fingers cannot move the delivery.
  function bowl(f, tau, D, dt) {
    bowlBase(f,tau,D,dt);
    const arm=D.arm, side=arm>0?'R':'L', spin=D.spin;
    const coil=smooth((tau+(spin?.57:.69))/.33)*smooth(-tau/.24);
    const through=smooth(tau/(spin?.34:.26))*smooth(((spin?1.12:1.46)-tau)/.88);
    const drive=spin ? .11 : D.fast ? .25 : .18;
    const load=smooth((tau+runupTime(D))/.47)*smooth((-tau-.32)/.41);
    f.spine.rotateY(arm*((spin && D.wrist ? -.32 : -.21)*coil + drive*through));
    // Some of the supplied clips already fold almost horizontal.
    const vertical=V(0,1,0).applyQuaternion(f.spine.getWorldQuaternion(new T.Quaternion())).y;
    f.spine.rotateX(drive*(.46*load-.36*coil+.84*through*smooth(vertical/.65)));
    f.spine.rotateZ(-arm*drive*(.38*coil+.52*through));
    f.head.rotateY(arm*(.15*coil-.65*drive*through));
    f.head.rotateX(-drive*(.4*load+.62*through));
    // The capture's recovery sometimes folds the chest almost horizontally.
    // Let the delivery complete before supporting the trunk over the legs.
    if (D.move && tau>.035) {
      const world=f.spine.getWorldQuaternion(new T.Quaternion());
      const up=V(0,1,0).applyQuaternion(world), upright=V(0,1,0);
      const tilt=up.angleTo(upright), limit=spin?.91:1.02;
      // Support the chest before the low point of the arm swing.
      const correction=Math.max(0,tilt-limit)*smooth((tau-.035)/.105);
      if(correction>0) {
        const axis=up.clone().cross(upright).normalize();
        world.premultiply(new T.Quaternion().setFromAxisAngle(axis,correction));
        f.spine.quaternion.copy(f.spine.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(world));
      }
      // Counter the shoulder roll as the bowler sights the striker again.
      const sight=smooth((tau-.035)/.14)*(1-smooth((tau-.32)/.28));
      if (sight>0) {
        const local=f.spine.worldToLocal(V(0,.85,0)).sub(f.head.position);
        const yaw=clamp(Math.atan2(local.x,local.z),-.94,.94);
        const pitch=clamp(Math.atan2(-local.y,Math.hypot(local.x,local.z)),-.82,.52);
        f.head.quaternion.slerp(new T.Quaternion().setFromEuler(new T.Euler(pitch,yaw,0,'YXZ')),.75*sight);
      }
    }
    const set=smooth((tau+.39)/.24), snap=smooth((tau+.055)/.13);
    const relax=smooth((tau-.13)/.38), roll=spin ? (D.wrist ? -.90 : .68) : .21;
    f['h'+side].rotation.set((.32*set-.72*snap)*(1-relax),
      arm*roll*(1.38*snap-.5*set)*(1-relax),-arm*.16*coil,'YXZ');
    const open=smooth((tau+.023)/.074);
    grip(f,.72-.59*open+.29*relax,.68-.49*open+.21*relax,side);
    f.g.updateMatrixWorld(true);
  }
  function bowlApproach(f, tau, D, K, at, look, dt) {
    const start = D.runup ? smooth((tau + D.runup) / .40) : 1;
    let mark;
    if (start < 1) {
      stand(f, {look});
      mark = f.mark = grab(f, f.mark);
    }
    if (D.runup) {
      const bound = bowlerAt(D, K.tB);
      const plant = gaitFeet(bound.v).beta - .035 + (D.arm > 0 ? 0 : .5);
      const phase = plant + .8 * (tau - K.tB) + .185 * (at.z - bound.z);
      f.ph = (phase % 1 + 1) % 1;
    }
    gait(f, D.runup ? 0 : dt, at.v / D.s, {lean: .05 * start, look});
    if (mark) blend(f, mark, start);
    const gather = smooth((tau - K.tB + .40) / .36);
    if (gather <= 0) return;
    // Collect the ball at the lower chest before separating the hands.
    // The bowling hand stays the ball's attachment point throughout.
    for (const [side, sign] of SIDES) {
      const target = f.spine.localToWorld(V(sign * .13, D.spin ? .24 : .32, .29));
      const hand = f['h' + side].getWorldPosition(V()).lerp(target, gather * .84);
      const elbow = V(sign, -.65, -.38).transformDirection(f.spine.matrixWorld);
      ik2(f['sh' + side], f['el' + side], hand, elbow, L.upper, L.fore);
    }
  }

  function bowlBase(f, tau, D, dt) {
    const name = D.move === undefined ? (D.move = bowlMove(D)) : D.move;
    if (name && MOVES[name]) return bowlCaptured(f, tau, D, name);
    const K = bowlKind(D), g = f.g, s = D.s, arm = D.arm;
    const bk = arm > 0 ? 'R' : 'L', fk = arm > 0 ? 'L' : 'R', sb = -arm, sf = arm;   // bowling side, front side (local x)
    const at = bowlerAt(D, tau);
    g.scale.setScalar(s);
    g.position.set(at.x, 0, at.z);
    g.rotation.set(0, 0, 0);
    const look = V(0, 0.8, 0);
    let approach;
    if (tau < K.tB + 0.11) {
      bowlApproach(f, tau, D, K, at, look, dt);
      if (tau < K.tB) return;
      approach = grab(f, f.approach);
      f.approach = approach;
    }
    // where the feet land (world z): the front foot just behind the hips at the release (the hand is let go about
    // half a metre in front of it, so the heel is behind the popping crease), the back foot a stride behind
    const z0 = D.z0, ffW = z0 - .08 * s, x0 = D.x0;
    const bfW = Math.max(ffW - K.stride * s, bowlerAt(D, K.tBF).z - .13 * s);
    const toL = (x, y, z) => V((x - at.x) / s, y, (z - at.z) / s);
    const P = {look};
    let th, front, yaw, twist, lean, roll = 0;
    const thB = K.armSet, guide = V(sf * .40, K.guide, .10), raised = V(sf * .10, L.ankle + K.knee, .22);
    if (tau < K.tBF) {                                   // the bound: up, side-on, the front knee high, arm coiled
      const k = (tau - K.tB) / (K.tBF - K.tB), e = smooth(k);
      P.hip = V(0, 0.88 + K.rise * Math.sin(Math.PI * k), 0);
      yaw = -arm * K.coil * e; twist = -arm * 0.25 * e; lean = lerp(0.12, -0.2, e);
      P['foot' + fk] = raised.clone().setY(L.ankle + lerp(.10, K.knee, e));
      P['fyaw' + fk] = -arm * 0.9 * e;
      const land = toL(x0 + sb * 0.05 * s, L.ankle, bfW);
      P['foot' + bk] = V(sb * 0.1, L.ankle + 0.12 * Math.sin(Math.PI * k), -0.12).lerp(land, smooth((k - 0.55) / 0.45));
      P['fyaw' + bk] = -arm * 1.3 * e;
      th = lerp(0.35, thB, e);
      front = V(sf * .20, .28, .29).lerp(guide, e);
    } else if (tau < 0.2) {                              // the delivery stride, the release, the first step after it
      const k = (tau - K.tBF) / -K.tBF;                 // 0 at the back foot landing, 1 at the release
      const kf = (tau - K.tBF) / (K.tFF - K.tBF);       // 0 to 1 as the front foot comes down
      const ffL = toL(x0 + sf * 0.06 * s, L.ankle, ffW);
      P['foot' + fk] = kf < 1 ? raised.clone().lerp(ffL, smooth(kf)).add(V(0, 0.06 * Math.sin(Math.PI * clamp(kf, 0, 1)), 0)) : ffL;
      P['fyaw' + fk] = -arm * lerp(0.9, 0.25, smooth(kf));
      // Switch off the back foot as weight moves into the front-foot
      // landing. Holding that ankle all the way to release overextends
      // the leg and makes the planted foot slide forward.
      const toeOff = lerp(K.tBF, K.tFF, .48);
      const j = clamp((tau - toeOff) / (.20 - toeOff), 0, 1);
      const next = toL(x0 + D.veer * K.veer * smooth(.20 / 1.3) + sf * .02 * s, L.ankle, ffW + .95 * s);
      P['foot' + bk] = toL(x0 + sb * .05 * s, L.ankle, bfW).lerp(next, smooth(j)).add(V(0, .19 * Math.sin(Math.PI * smooth(j)), 0));
      P['fyaw' + bk] = -arm * 1.3 * (1 - smooth(j));
      yaw = lerp(-arm * K.coil, arm * .25, smooth(k * 1.05));
      twist = lerp(-arm * 0.25, arm * 0.35, smooth(k));
      lean = tau < 0 ? lerp(-0.2, 0.55, smooth(k)) : lerp(0.55, 0.9, smooth(tau / 0.25));
      roll = -arm * 0.22 * Math.sin(Math.PI * clamp(k, 0, 1.4) / 1.4);
      P.hip = V(0, 0, 0);
      // the hips drop into the stride; as the front foot comes down the back heel lifts and the toe drags
      const support = Math.max(0.78, Math.min(0.9, maxHip(P.hip, yaw, {[bk]: P['foot' + bk]})));
      const planted = Math.max(0.78, Math.min(0.9, maxHip(P.hip, yaw, {[fk]: P['foot' + fk]})));
      P.hip.y = lerp(lerp(0.88, support, smooth(kf * 4)), planted, smooth((kf - 0.55) / 0.45));
      // the arm: coiled at the back foot landing, then hurried over to the release (it speeds up), then through
      // Match angular velocity across release. A pace arm accelerates
      // through the top faster than a spinner's shorter action.
      const power = D.spin ? 2 : 3;
      const tangent = -K.tBF * 2.2 * power / 0.3;
      th = tau < 0 ? thB + (K.thR - thB) * smooth(k) + tangent * k * k * (k - 1)
        : K.thR + 2.2 * (1 - (1 - tau / 0.3) ** power);
      front = tau < 0 ? guide.lerp(V(sf * .28, 0, -.12), smooth(k * 1.1)) : V(sf * .28, 0, -.12);
    } else {                                             // running on, slowing, peeling away
      // Reconstruct the last delivery pose also on replay seeks and dropped
      // frames. Keep its planted feet fixed while weight passes to the jog.
      let finish;
      if (tau < 0.36) {
        bowlBase(f, 0.2 - 1e-7, D, 0);
        finish = grab(f, f.finish);
        f.finish = finish;
        g.position.set(at.x, 0, at.z);
      }
      f.ph = (arm > 0 ? 0.5 : 0) + 0.8 * (tau - 0.2) + .185 * (at.z - bowlerAt(D, .2).z);
      g.rotation.y = Math.atan2(D.veer * 0.45, 1) * (1 - smooth((tau - 1.3) / 0.6));
      // the momentum carries him on bent forward over the front leg, straightening up as he slows
      const lean2 = lerp(0.75, 0, smooth((tau - 0.2) / 1.4));
      if (at.v > 0.35) gait(f, 0, at.v, {lean: lean2, look});
      else stand(f, {look, lean: 0.08});
      const wA = 1 - smooth((tau - 0.75) / 0.35);       // the arm finishes across the body, then swings again
      if (wA > 0) {
        const thE = K.thR + 2.2, sh = f['sh' + bk].getWorldPosition(V());
        let h = sh.clone().addScaledVector(armDir(thE + 0.4 * smooth((tau - 0.2) / 0.4), arm * 0.6).applyQuaternion(g.quaternion), ARM * s * 0.97);
        if (wA < 1) h = f['h' + bk].getWorldPosition(V()).lerp(h, wA);
        ik2(f['sh' + bk], f['el' + bk], h, V(sb, 0, 0).applyQuaternion(g.quaternion), L.upper, L.fore);
        g.updateMatrixWorld(true);
      }
      if (finish) blend(f, finish, smooth((tau - 0.2) / 0.16));
      return;
    }
    P.yaw = yaw; P.twist = twist; P.lean = lean; P.roll = roll;
    P['fyaw' + fk] = P['fyaw' + fk] ?? yaw;
    P['fyaw' + bk] = P['fyaw' + bk] ?? yaw;
    P['hand' + fk + 's'] = front;
    P['pole' + fk + 's'] = V(sf * 0.6, -0.5, -0.6);
    const across = tau > 0 ? arm * 0.6 * smooth(tau / 0.3) : 0;
    P['hand' + bk] = fig => {
      let h = fig['sh' + bk].getWorldPosition(V()).addScaledVector(armDir(th, across), ARM * s * 0.97);
      if (!D.fit && D.releaseOffset) h.addScaledVector(D.releaseOffset, smooth(1 - Math.abs(tau) / 0.08));
      return h;
    };
    P['pole' + bk] = V(sb, -0.2, 0.2);
    solve(f, P);
    if (approach) blend(f, approach, smooth((tau - K.tB) / 0.11));
  }

  /* the batter: hands on the handle (top and bottom, world), the ankles (front and back, world, with their yaw in
     the figure's frame), front: which foot is the front one ('L' for a right-hander), look: the ball. The pelvis sits
     between the feet, nearer the front one as the weight goes forward; the shoulders turn, lean and bend towards the
     hands so that both arms reach. */
  /* where a figure's joints are in the world, from how they are turned: the 14 groups, without the 80 pieces of kit on them */
  function joints(f) {
    const J = f.joints ||= [f.pelvis, f.spine, f.head, ...['L', 'R'].flatMap(s => [f['hip' + s], f['knee' + s], f['ankle' + s], f['sh' + s], f['el' + s], f['h' + s]])];
    f.g.updateWorldMatrix(true, false);
    for (const j of J) { j.updateMatrix(); j.matrixWorld.multiplyMatrices(j.parent.matrixWorld, j.matrix); }
  }
  function batter(f, o) {
    const g = f.g;
    joints(f);
    const toL = p => g.worldToLocal(p.clone());
    const fk = o.front, bk = fk === 'L' ? 'R' : 'L';
    const feet = {[fk]: toL(o.frontFoot), [bk]: toL(o.backFoot)};
    const top = toL(o.top), bot = toL(o.bot), hands = top.clone().lerp(bot, 0.5);
    const hip = feet[bk].clone().lerp(feet[fk], o.weight ?? 0.5);
    hip.y = 0;
    // he turns to his hands, which are in front of him: right over his hips they have no direction, and just behind
    // them it was the far side's (his chest went half round and back, in a frame, as he hit a drive close to him)
    // cramped, with the hands low: the hips go back to make room for them, which also brings his head over the ball
    // (upright with his hands in his belt he looked like nobody hitting a ball)
    const back = 0.24 * smooth((0.3 - (hands.z - hip.z)) / 0.4) * (1 - smooth((hands.y - 1.38) / 0.22));
    hip.z -= back;
    const ahead = hands.z - hip.z, a = Math.atan2(hands.x - hip.x, 0.5 * (ahead + 0.2 + Math.hypot(ahead - 0.2, 0.12)));
    const yaw = clamp(0.3 * a, -0.6, 0.6), twist = clamp(0.75 * a - yaw, -1.1, 1.1);
    // the hands in the turned shoulders' frame: lean towards them (forward) and bend towards them (sideways)
    const rel = hands.clone().sub(hip).applyAxisAngle(V(0, 1, 0), -(yaw + twist));
    const y0 = 0.86 - (o.crouch ?? 0.06);
    const ry = rel.y - y0;
    let lean = clamp(Math.atan2(rel.z, Math.max(0.1, ry + 0.25)) * 0.75, -0.06, 0.95);      // (never leaning back from the ball: he finishes over his front foot)
    let roll = clamp(-Math.atan2(rel.x, Math.max(0.1, ry + 0.4)) * 0.5, -0.45, 0.45);
    // too far still: the hips go towards the hands (the knees take it)
    const sh = V(0, y0 + L.shY * Math.cos(lean), L.shY * Math.sin(lean)).applyAxisAngle(V(0, 1, 0), yaw + twist).add(hip);
    const gap = hands.clone().sub(sh), over = gap.length() - 0.46;
    if (over > 0) { const hz = V(gap.x, 0, gap.z); if (hz.lengthSq() > 1e-6) hip.addScaledVector(hz.normalize(), Math.min(over, 0.22)); }
    // room for the bat (o.room, 0 to 1, asked for by the caller where it helps): the handle and the top half of the
    // blade, in at his belly or chest, stay off his trunk (the hips go back from them, the trunk as leaned)
    if (o.room > 0) {
      const spine = V(0, L.shY, 0).applyEuler(new T.Euler(lean, twist, roll, 'YXZ')).applyAxisAngle(V(0, 1, 0), yaw);
      const dir = o.dir ? toL(o.top.clone().add(o.dir)).sub(top).normalize() : top.clone().sub(bot).normalize().negate();
      let worst = 0, away = null;
      for (const [s, R] of [[0, 0.24], [0.24, 0.2], [0.4, 0.2], [0.55, 0.2]]) {
        const p = hands.clone().addScaledVector(dir, s), pel = V(hip.x, y0, hip.z);
        const k = clamp(p.clone().sub(pel).dot(spine) / spine.lengthSq(), 0, 1);
        if (k >= 0.95) continue;                       // up by his shoulders and head: the clearance's
        const off = p.clone().sub(pel.addScaledVector(spine, k)), oh = V(off.x, 0, off.z), need = R - oh.length();
        if (need > worst && oh.lengthSq() > 1e-6) { worst = need; away = oh.normalize(); }
      }
      if (away) hip.addScaledVector(away, -Math.min(worst, 0.15) * Math.min(1, o.room));
    }
    // the front leg takes the weight; in a long stride the back heel lifts and the toe drags (it does not hold
    // the hips down)
    const stride = Math.hypot(feet.L.x - feet.R.x, feet.L.z - feet.R.z);
    // down on one knee (a sweep): the hips drop and the back knee goes towards the ground
    const kn = o.kneel || 0;
    hip.y = Math.max(0.74 - 0.25 * kn, Math.min(y0 - 0.31 * kn, maxHip(hip, yaw, stride > 0.7 ? {[fk]: feet[fk]} : feet)));
    if (o.lean) lean = Math.min(0.95, lean + o.lean);   // asked for by the stroke (head over the ball)
    let backPitch = o.tipBack || 0;
    if (kn) {
      lean = Math.min(0.95, lean + 0.25 * kn);
      // the back knee down on the turf: the knee bends the way the foot points (solve: its pole), so the back foot
      // comes in behind its own hip along that line, up on its toes, as far as puts the knee on the ground with the
      // hips this low (the thigh down and a little forward, the shin back along the turf); where the stride left
      // it, out to the side, the leg could only splay and the knee stayed up
      const side = bk === 'L' ? 1 : -1, fy = o.yawBack ?? 0;
      const hj = V(hip.x + side * L.hipW * Math.cos(yaw), 0, hip.z - side * L.hipW * Math.sin(yaw));
      const dk = Math.sqrt(Math.max(0, L.thigh ** 2 - (hip.y - L.hipJ - 0.05) ** 2));
      const behind = Math.max(0.1, Math.sqrt(L.shin ** 2 - 0.07 ** 2) - dk);
      feet[bk].lerp(V(hj.x - Math.sin(fy) * behind, 0.12, hj.z - Math.cos(fy) * behind), kn);
      backPitch = 0.6 * kn;
    }
    const P = {hip, yaw, twist, lean, roll, footL: feet.L, footR: feet.R, look: o.look,
      ['fyaw' + fk]: o.yawFront ?? 0.5, ['fyaw' + bk]: o.yawBack ?? 0, ['fpitch' + bk]: backPitch, ['hand' + fk]: o.top, ['hand' + bk]: o.bot};
    if(o.capture && o.capture.rise){
      P.lean=lerp(P.lean,.38,o.capture.rise);
    }
    if(o.capture && o.capture.back){
      P.hip.x+=(fk==='L'?1:-1)*.14*o.capture.back;
    }
    if(o.capture && o.capture.across){
      // Keep the head on the front shoulder as a high ball passes the body.
      const side = fk==='L'?1:-1, w = o.capture.across;
      P.yaw = lerp(yaw,side*.34,w);
      P.twist = lerp(twist,side*.32,w);
      const high = clamp((hands.y-1.16)/.19,0,1);
      P.hip.x += side * w * (high*.09 - .052);
      P.roll = lerp(roll,-side*(.16+.12*high),w);
      P.lean = lerp(lean,-.08+.12*high,w);
    }
    const st = fk === 'L' ? 1 : -1;
    P['pole' + fk + 's'] = V(st * 1, -0.7, 0.1);
    P['pole' + bk + 's'] = V(-st * 0.6, -0.8, -0.4).lerp(V(-st * 0.2, -1, 0.5), kn);
    if (o.capture && o.capture.amount > 0) {
      const {row, amount} = o.capture;
      // Transfer the measured turn and elbow bend in the spine's frame.
      // The contact solver retains control as the hands approach impact.
      P.yaw = lerp(P.yaw, row[6] * st, 0.38 * amount);
      P.twist = lerp(P.twist, (row[7] - row[6]) * st, 0.38 * amount);
      for (const [side, j] of [[fk, 8], [bk, 11]]) {
        const pole = V(row[j] * st, row[j+1] - L.shY, row[j+2])
          .applyAxisAngle(V(0, 1, 0), -st * row[7]);
        P['pole' + side + 's'].lerp(pole.normalize(), 0.42 * amount);
      }
    }
    // Keep the elbow bend away from the shoulder-to-wrist line where
    // the two-bone solve can flip sides as the hands cross the chest.
    if (o.capture?.squareFold)
      P['pole' + bk + 's'].lerp(V(-st*.78,-.55,-.95),o.capture.squareFold);
    if (o.capture?.punchFold)
      P['pole' + fk + 's'].lerp(V(st*.8,-.45,.8),o.capture.punchFold);
    if (o.capture?.recovery) {
      // Stop reaching down after the return. Straighten over the feet
      // and let both elbows hang outside the grip as the bat settles.
      const w = o.capture.recovery;
      P.lean = lerp(P.lean, .16, w);
      P.roll *= 1 - .8*w;
      P['pole' + fk + 's'].lerp(V(st*.68,-1,-.36), w);
      P['pole' + bk + 's'].lerp(V(-st*.72,-1,-.41), w);
    }
    if (o.free) {
      // In the chest frame the trailing arm peels away from the handle.
      // Let gravity lower it in world space while the batter straightens.
      const w=o.free, arc=4*w*(1-w);
      P['hand'+bk]=()=>{
        const shoulder=f['sh'+bk].getWorldPosition(V());
        const away=V(-st*(.105+.14*arc),0,.065-.15*arc)
          .applyQuaternion(f.spine.getWorldQuaternion(new T.Quaternion()));
        const wrist=shoulder.add(away);
        wrist.y-=.51-.12*arc;
        return o.bot.clone().lerp(wrist,w);
      };
      P['pole'+bk+'s'].lerp(V(-st*.75,-.42,-.92),w);
    }
    inReach(P, {[fk]: top, [bk]: bot}, back, kn);
    solve(f, P);
    if (!o.clear) return;
    const changed=clearArms(f,P,o,feet);
    // Only the final solve owns history. Trial poses for blade clearance
    // must never feed back into the next frame. Dampen the trunk before
    // solving the limbs so the pads and both grips keep their IK targets.
    const state=o.clear, prev=state.balance;
    // A second low-pass stage limits acceleration when the arm solver
    // changes its preferred side. Seed it from the last displayed pose.
    if (prev && state.cushion) {
      const from=state.follow || prev, w=1-Math.exp(-state.step*23);
      P.hip.lerp(from.hip,1-w);
      for(const key of ['yaw','twist','lean','roll']) P[key]=lerp(from[key],P[key],w);
      state.follow={hip:P.hip.clone(),yaw:P.yaw,twist:P.twist,lean:P.lean,roll:P.roll};
    } else state.follow=null;
    if (prev && state.dampTrunk) {
      const dt=state.step, w=1-Math.exp(-dt*state.response);
      P.hip.copy(prev.hip.clone().add(P.hip.clone().sub(prev.hip)
        .multiplyScalar(w).clampLength(0,dt*2.4)));
      for(const key of ['yaw','twist','lean','roll'])
        P[key]=prev[key]+clamp((P[key]-prev[key])*w,-dt*4,dt*4);
    }
    if (changed || (prev && state.dampTrunk)) solve(f,P);
    if (state.cushion) {
      // The shoulders now trail the intended grip. Bring the handle
      // inside both reach spheres as a unit, then refit the elbows.
      // Stop constraining the lower glove once it starts to open.
      const limit=(L.upper+L.fore-.002)*g.scale.y, shift=V();
      const lead=f['sh'+fk].getWorldPosition(V()).sub(o.top);
      const trail=f['sh'+bk].getWorldPosition(V()).sub(o.bot);
      const delta=V();
      for(let i=0;i<4;i++){
        let moved=false;
        for(const centre of [lead,trail]){
          if(centre===trail && o.free) continue;
          const d=delta.copy(centre).sub(shift).length();
          if(d>limit){
            shift.addScaledVector(delta,1-limit/d);
            moved=true;
          }
        }
        if(!moved) break;
      }
      if(shift.lengthSq()>1e-12){
        state.grip.add(shift);
        o.top.add(shift);
        o.bot.add(shift);
        solve(f,P);
      }
    }
    // A side-on batter keeps the eyes nearly level even as the shoulders
    // dip. Roll around the sight line so the gaze stays on the ball.
    if(o.look){
      const up=V(0,1,0).applyQuaternion(f.head.getWorldQuaternion(new T.Quaternion()).invert());
      const bank=Math.atan2(up.x,up.y);
      const level=smooth((up.y-.18)/.58);
      f.head.rotateZ(-clamp(bank,-.58,.58)*.84*level);
      f.head.updateMatrixWorld(true);
    }
    if(prev && state.settling) {
      // A ball passing behind the helmet can switch atan2 branches.
      f.head.quaternion.copy(prev.head.rotateTowards(f.head.quaternion,6*state.step));
      f.head.updateMatrixWorld(true);
    }
    state.balance={hip:P.hip,yaw:P.yaw,twist:P.twist,lean:P.lean,roll:P.roll,head:f.head.quaternion.clone()};
  }
  /* both hands reach the handle: of the step back that made room for them (back, m), as much is given up as an arm is
     short of. On one knee (kn; a sweep with the hands beside or behind
     him) the hips go to them for the rest. */
  function inReach(P, at, back, kn) {
    const turn = new T.Quaternion().setFromAxisAngle(V(0, 1, 0), P.yaw).multiply(new T.Quaternion().setFromEuler(new T.Euler(P.lean, P.twist, P.roll, 'YXZ')));
    const reach = L.upper + L.fore - 0.004, d = V(), sh = V();
    for (let i = 0; i < 3 && back > 0; i++) {
      let short = 0;
      for (const [s, side] of SIDES) {
        d.copy(at[s]).sub(P.hip).sub(sh.set(side * L.shW, L.shY, 0).applyQuaternion(turn));
        if (d.z > 0) short = Math.max(short, d.z - Math.sqrt(Math.max(0, reach * reach - d.x * d.x - d.y * d.y)));
      }
      short = Math.min(short, back); back -= short; P.hip.z += short;
    }
    for (let i = 0; i < 4 && kn; i++) {
      let short = 0.003, x = 0, z = 0;
      for (const [s, side] of SIDES) {
        d.copy(at[s]).sub(P.hip).sub(sh.set(side * L.shW, L.shY, 0).applyQuaternion(turn));
        const flat = Math.hypot(d.x, d.z), k = flat - Math.sqrt(Math.max(0, reach * reach - d.y * d.y));
        if (k > short && flat > 0.05) { short = k; x = d.x / flat; z = d.z / flat; }
      }
      if (!x && !z) break;
      short = kn * Math.min(0.08, short - 0.003); P.hip.x += x * short; P.hip.z += z * short;
    }
  }
  /* the arms out of the body (b3arms.js): the hands stay on the bat, the hips, the trunk and the elbows give way */
  function clearArms(f, P, o, feet) {
    if (typeof B3ARMS === 'undefined') return false;
    const local = s => f.g.worldToLocal(f['h' + s].getWorldPosition(V())).toArray();
    const target = s => (typeof P['hand' + s] === 'function' ? local(s) : f.g.worldToLocal(P['hand' + s].clone()).toArray());
    const at = f.g.worldToLocal(o.top.clone()), dir = o.dir && f.g.worldToLocal(o.top.clone().add(o.dir)).sub(at);
    const long = Math.hypot(feet.L.x - feet.R.x, feet.L.z - feet.R.z) > 0.7;
    const free = long ? {[o.front]: feet[o.front]} : feet, probe = V();
    const r = B3ARMS.solve({hip: P.hip.toArray(), turn: P.yaw + P.twist, lean: P.lean, roll: P.roll, headYaw: f.head.rotation.y,
      hands: {L: target('L'), R: target('R')}, poles: {L: P.poleLs.toArray(), R: P.poleRs.toArray()}, blade: dir && {at: at.toArray(), dir: dir.toArray()},
      hipY: (x, z) => maxHip(probe.set(x, 0, z), P.yaw, free)}, L, o.clear.v, o.clear.dt);
    o.clear.v = r && r.v;
    if (!r) return false;
    const v = r.v;
    P.hip.x += v[0]; P.hip.z += v[1]; P.hip.y = Math.min(P.hip.y, maxHip(P.hip, P.yaw, free));
    P.twist += v[2]; P.lean += v[3]; P.roll += v[4];
    P.poleLs.fromArray(r.poles.L); P.poleRs.fromArray(r.poles.R);
    return true;
  }

  // The intercept scheduler owns release time. Retain movement relative to
  // the release hip so the front foot plants and the back leg comes through.
  function fieldThrow(f, distance, k, lead) {
    const name = distance < 11 ? 'fieldToss' : distance < 27 ? 'fieldThrow' : 'fieldLong';
    const clip = MOVES[name];
    if (!clip) { throwArm(f,k); return; }
    const time = clip.rel + (k < 0 ? k * clip.rel / lead : k * 1.35);
    play(f,name,time,null,moveRoot(name,clip.rel));
    if (name === 'fieldLong' && k < 0 && lead > 0.38) {
      // Skip into the plant only when the gather left time for a crow hop.
      const hop = smooth((k+lead)/(lead*0.3)) * (1-smooth((k+lead*0.7)/(lead*0.42)));
      f.pelvis.position.y += 0.075*hop;
      f.kneeR.rotateX(0.38*hop);
    }
  }

  /* throwing, at k = time from the release (s): wound back with the arm up behind, then whipped over to let go
     just in front of the head, and through towards the target (the figure faces it) */
  function throwArm(f, k, hand = 'R') {
    const side = hand === 'L' ? 1 : -1;
    const th = k < -0.1 ? lerp(0.6, 2.0, smooth((k + 0.3) / 0.2)) : k < 0 ? lerp(2.0, Math.PI + 0.35, ((k + 0.1) / 0.1) ** 1.5) : Math.PI + 0.35 + 1.3 * smooth(k / 0.25);
    const p = f['sh' + hand].getWorldPosition(V()).addScaledVector(armDir(th, side * 0.35).applyQuaternion(f.g.quaternion), ARM * 0.92);
    ik2(f['sh' + hand], f['el' + hand], p, V(side, -0.3, -0.3).applyQuaternion(f.g.quaternion), L.upper, L.fore);
    f.g.updateMatrixWorld(true);
  }

  /* ------------------------------------------------------------------ the body (research doc, 9.13)
     A skinned human body (MakeHuman's, CC0: webui/b3model.bin and its pictures in webui/b3tex/, made by
     scripts/build_body.py) worn over the joints above. Its shape keys (build, age, ancestry, the face) give each
     player his own body and face (look), so a player creator can set them. The joints still do all the moving (the IK, the run cycle,
     the bowling and batting actions); after each frame's pose, wear() turns each of the body's bones the way the
     joint it stands for faces, and puts the limbs' bones at the joints, so the body's hands are on the bat where the
     joints' are and its feet where they are planted (its arms stretch about 15% to the figure's reach).
     The bones are matched by a frame each: a limb's bone along its length (from the joint to the next) and towards
     the way the joint points (a knee forward, an elbow back, as the IK bends them); the pelvis, spine, neck, head
     and feet upright and facing forward. In the body's own rest pose (a T-pose) that frame is turned to the
     figure's rest frame once (OFF); a bone then takes its joint's turn from rest. */
  let MODEL = null;
  const MAP = {                                         // body bone: [joint, its frame (spine-like or a limb), where it points]
    pelvis: ['pelvis', 'up'], spine_01: [['pelvis', 'spine', 0.35], 'up'], spine_02: [['pelvis', 'spine', 0.7], 'up'],
    spine_03: ['spine', 'up'], neck_01: [['spine', 'head', 0.45], 'up'], Head: ['head', 'up'],
    thigh_l: ['hipL', 'limb', 1], calf_l: ['kneeL', 'limb', 1], foot_l: ['ankleL', 'up'],
    thigh_r: ['hipR', 'limb', 1], calf_r: ['kneeR', 'limb', 1], foot_r: ['ankleR', 'up'],
    upperarm_l: ['shL', 'limb', -1], lowerarm_l: ['elL', 'limb', -1], hand_l: ['hL', 'hand'],
    upperarm_r: ['shR', 'limb', -1], lowerarm_r: ['elR', 'limb', -1], hand_r: ['hR', 'hand'],
  };
  const AT = {pelvis: 'pelvis', thigh_l: 'hipL', calf_l: 'kneeL', foot_l: 'ankleL', thigh_r: 'hipR', calf_r: 'kneeR', foot_r: 'ankleR',
    upperarm_l: 'shL', lowerarm_l: 'elL', upperarm_r: 'shR', lowerarm_r: 'elR'};     // bones put at their joints
  const JOINTS = ['pelvis', 'spine', 'head', 'hipL', 'kneeL', 'ankleL', 'hipR', 'kneeR', 'ankleR', 'shL', 'elL', 'hL', 'shR', 'elR', 'hR'];
  const WRIST = 0.07;                                   // the hand joint is the grip, 7 cm past the wrist bone
  let HEEL = 0;                                         // how much higher the body's ankle bone stands than the joints' (the file)

  /* the body file (an ArrayBuffer) into a geometry with its shape keys, the skeleton's bind pose, each bone's
     frame offset and the pictures (loaded in a page, not under node) */
  // Five HSRD-100 contour fields, Digital Reality Lab, CC BY 4.0.
  // See scripts/fit_heads.py. The sixth profile keeps the original relief.
  function headFields(buf,n){
    if(!buf || buf.byteLength<8)return [];
    const header=new DataView(buf),count=header.getUint16(6,true);
    if(header.getUint32(0)!==0x48535231 || header.getUint16(4,true)!==n ||
       !count || buf.byteLength!==8+22*count)return [];
    const ids=new Uint16Array(buf,8,count);
    if(ids.some(v=>v>=n))return [];
    return Array.from({length:5},(_,i)=>{
      const data=new Int8Array(buf,8+2*count+i*count*4,count*4);
      const slopes=new Int8Array(2*n);
      for(let j=0;j<count;j++){
        slopes[2*ids[j]]=data[4*j+2];
        slopes[2*ids[j]+1]=data[4*j+3];
      }
      return {ids,data,slopes};
    });
  }
  function model(buf,heads) {
    const dv = new DataView(buf);
    if (String.fromCharCode(...new Uint8Array(buf, 0, 4)) !== 'B3M2') throw new Error('not a body file');
    const jl = dv.getUint32(4, true), H = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, jl)));
    let off = 8 + jl, s = 0;
    const take = Ctor => { const n = H.sizes[s++], a = new Ctor(buf.slice(off, off + n)); off += n + (-n % 4 + 4) % 4; return a; };
    const qp = take(Int16Array), qn = take(Int8Array), qu = take(Uint16Array), jn = take(Uint8Array), wt = take(Uint8Array), ix = take(Uint16Array);
    const n = H.count, pos = new Float32Array(3 * n), nor = new Float32Array(3 * n), [lo, sc] = H.box;
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
      pos[3 * i + k] = lo[k] + (qp[3 * i + k] + 32767) * sc[k];
      nor[3 * i + k] = qn[4 * i + k] / 127;
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new T.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new T.BufferAttribute(Float32Array.from(qu, u => u / 65535), 2));
    geo.setAttribute('skinIndex', new T.Uint16BufferAttribute(Uint16Array.from(jn), 4));
    geo.setAttribute('skinWeight', new T.BufferAttribute(Float32Array.from(wt, w => w / 255), 4));
    geo.setIndex(new T.BufferAttribute(ix, 1));
    for (const [start, count, r] of H.groups) geo.addGroup(start, count, r);
    // the shape keys: each moves some vertices (and turns their normals) from the base body; kept as they are in
    // the file, the vertices each moves, and mixed into a player's own copy of the body when he is dressed (shape)
    const keys = {}, morph = {};
    for (const m of H.morphs) {
      const vi = take(Uint16Array), d = take(Int16Array), dn = take(Int8Array);
      morph[m.name] = {vi, d, dn, step: m.step}; keys[m.name] = m.min;
    }
    geo.computeBoundingSphere();
    SKULL = H.skull; HEEL = H.heel - L.ankle;
    // the pictures: ready when all have loaded or failed (a missing one is drawn without), so the first frame has them
    const tex = {}, wait = [];
    if (typeof document !== 'undefined') {
      const ld = new T.TextureLoader();
      for (const [k, file] of Object.entries(H.tex)) {
        let done;
        wait.push(new Promise(r => { done = r; }));
        const t = ld.load('/ui/b3tex/' + file, done, undefined, done);
        t.colorSpace = k.startsWith('kit_') ? T.NoColorSpace : T.SRGBColorSpace;   // the kit's folds are data, not colour
        t.anisotropy = 4; tex[k] = t;
      }
    }
    // the bind pose in the body's space, bone by bone (parents come first), and each mapped bone's frame offset
    const B = H.bones, wq = [], wp = [], idx = {};
    B.forEach((b, i) => {
      idx[b.name] = i;
      const lq = new T.Quaternion(...b.r), lt = V(...b.t);
      if (b.parent < 0) { wq[i] = lq; wp[i] = lt; } else {
        wq[i] = wq[b.parent].clone().multiply(lq); wp[i] = lt.applyQuaternion(wq[b.parent]).add(wp[b.parent]);
      }
    });
    const childOf = name => ({thigh_l: 'calf_l', calf_l: 'foot_l', thigh_r: 'calf_r', calf_r: 'foot_r', upperarm_l: 'lowerarm_l',
      lowerarm_l: 'hand_l', upperarm_r: 'lowerarm_r', lowerarm_r: 'hand_r'})[name];
    const frame = (name, point) => {                    // a limb bone's frame in the rest pose, as a rotation
      const y = wp[idx[name]].clone().sub(wp[idx[childOf(name)]]).normalize();   // up the bone (the joints' -y runs down it)
      const z = V(0, 0, point); z.addScaledVector(y, -z.dot(y)).normalize();
      return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(V().crossVectors(y, z), y, z));
    };
    const OFF = {};
    for (const [name, [, kind, point]] of Object.entries(MAP)) {
      const i = idx[name];
      if (i === undefined) continue;
      const q = kind === 'limb' ? frame(name, point) : kind === 'hand' ? frame(name.replace('hand', 'lowerarm'), -1) : new T.Quaternion();
      OFF[name] = q.invert().multiply(wq[i]);
    }
    const ibm = [];
    for (let i = 0; i < B.length; i++) ibm.push(new T.Matrix4().fromArray(H.ibm, 16 * i));
    // The bones wear() moves. The grip solver owns the finger chains.
    const need = new Set();
    for (const name of Object.keys(MAP)) for (let i = idx[name]; i !== undefined && i >= 0; i = B[i].parent) need.add(i);
    // A half-angle joint under each sleeve keeps volume when a bowling
    // arm swings overhead. Only the jersey uses these extra influences.
    // Keep the original bones and their indices intact for animation/gear.
    const sleeves=[];
    const chest=idx.spine_03;
    for(const side of ['l','r']){
      const arm=idx['upperarm_'+side];
      if(arm==null || chest==null) continue;
      const helper=B.length+sleeves.length;
      sleeves.push({arm,chest,helper,side:side.toUpperCase(),rest:wq[chest].clone().invert().multiply(wq[arm])});
    }
    if(sleeves.length===2){
      const shirt=geo.groups.find(g=>H.regions[g.materialIndex]==='shirt');
      const verts=new Set(ix.subarray(shirt.start,shirt.start+shirt.count));
      const J=geo.attributes.skinIndex.array,W=geo.attributes.skinWeight.array;
      for(const v of verts){
        const x=Math.abs(pos[3*v]),y=pos[3*v+1];
        if(y<1.18 || x>.34) continue;
        const {arm,helper}=sleeves[pos[3*v]>0?0:1];
        let w=0;
        for(let j=4*v;j<4*v+4;j++) if(J[j]===arm) w+=W[j];
        // Anchor the neck rib to the chest, fading out at the shoulder.
        if(y>1.34 && x<.14) w*=clamp((x-.085)/.055,0,1);
        if(w===0 && (x>=.14 || y<=1.34)) continue;
        if(w>.998) continue;
        const neck=clamp((y-1.407)/.075,0,1)*clamp((.145-x)/.06,0,1)*.32;
        const mid=.66*Math.min(w,1-w);
        const torso=1-w-mid*.5;
        J.set([chest,helper,arm,idx.neck_01],4*v);
        W.set([torso*(1-neck),mid,w-mid*.5,torso*neck],4*v);
      }
    }
    if (typeof B3PRO !== 'undefined') B3PRO?.bind(geo,morph);
    // Direction of the extended index in the right hand's bind frame.
    // The fingers point away from the forearm in the source pose.
    const indexAxis=idx.index_03_r!=null && idx.index_01_r!=null ?
      wp[idx.index_03_r].clone().sub(wp[idx.index_01_r]).normalize()
        .applyQuaternion(wq[idx.hand_r].clone().invert()) : null;
    MODEL = {geo, heads:headFields(heads,n), sleeves, legVertices:[...new Set(ix.subarray(H.groups[1][0],H.groups[1][0]+H.groups[1][1]))], shirtVertices:[...new Set(ix.subarray(H.groups[0][0],H.groups[0][0]+H.groups[0][1]))], bones: B, ibm, OFF, idx, regions: H.regions, need: [...need].sort((a, b) => a - b), keys, morph, tex, mean: H.mean, ready: Promise.all(wait), shapes: new Map(),
      indexAxis,bq: B.map(b => new T.Quaternion(...b.r)), bt: B.map(b => V(...b.t))};
    return MODEL;
  }

  /* a player's look, from a random number source r (0..1, the same each time for him): his skin (a picture of
     the nearest of three and a tint that brings it to the tone asked, a colour such as bat3d.js's), his hair's
     colour and his shape keys. With o.rec, his appearance record (engine/look.py: what a player creator sets), its
     hair and shape keys are used instead of drawn. */
  const ONSKIN = {polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8};
  const HAIR = ['#141110', '#1c1612', '#241a13', '#2e2117', '#3b2a1c', '#57402b'];
  function look(r, tone, o = {}) {
    const c = new T.Color(tone), lum = x => 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2];
    const want = lum([c.r, c.g, c.b]), M = MODEL ? MODEL.mean : {};
    const pic = ['skin_light', 'skin_mid', 'skin_dark'].filter(k => M[k])
      .sort((a, b) => Math.abs(Math.log(lum(M[a]) / want)) - Math.abs(Math.log(lum(M[b]) / want)))[0];
    const tint = pic ? new T.Color(c.r / M[pic][0], c.g / M[pic][1], c.b / M[pic][2]) : c;
    const rec = o.rec || null;
    const h = new T.Color(rec && rec.hair ? rec.hair : HAIR[Math.floor(r() * HAIR.length)]), hm = M.hair || [1, 1, 1];
    if (rec && rec.keys) return {skin: pic ? MODEL.tex[pic] : null, tint, hair: new T.Color(h.r / hm[0], h.g / hm[1], h.b / hm[2]), keys: {...rec.keys}};
    const u = (a, b) => a + (b - a) * r(), keys = {};
    // build: athletes, some broader, some heavier or slighter; mostly young, the umpires older
    keys.muscle = u(0, 0.8);
    const w = r();
    if (w < 0.3) keys.heavy = u(0, 0.7); else if (w > 0.6) keys.slim = u(0, 0.6);
    keys.old = o.old ?? u(0, 0.15);
    // ancestry, leaning with the skin's tone (the base is an even mix of the three)
    const dark = clamp((0.45 - want) / 0.4, 0, 1), anc = {african: dark * u(0.2, 0.8), asian: u(0, 0.5) * (1 - dark), caucasian: u(0, 0.6) * (1 - dark)};
    Object.assign(keys, anc);
    // the face: each feature somewhere either side of the base's, one head shape a little stronger
    for (const [k, mn] of Object.entries(MODEL ? MODEL.keys : {})) if (keys[k] === undefined && mn < 0) keys[k] = u(-0.7, 0.7);
    keys[['head-oval', 'head-round', 'head-square'][Math.floor(r() * 3)]] = u(0, 0.6);
    return {skin: pic ? MODEL.tex[pic] : null, tint, hair: new T.Color(h.r / hm[0], h.g / hm[1], h.b / hm[2]), keys};
  }

  /* the kit's folds and seams for the shirt's and trousers' materials (their colour is the team's): a normal map
     and an ambient occlusion map; none without the body's pictures */
  function kit() {
    const tx = MODEL ? MODEL.tex : {};
    return tx.kit_normal ? {normalMap: tx.kit_normal, normalScale: new T.Vector2(1, 1), aoMap: tx.kit_ao, aoMapIntensity: 0.8} : {};
  }

  /* a body shaped by shape keys (name: weight; build, age, ancestry, the face, the hair under a cap): its own
     positions and normals, the rest shared with the body. The players' bodies are kept by their keys (the same
     player gets the same body back each ball); the oldest go past 40. A player creator would move a key and call
     reshape: mixing in every key is a sum over about 150,000 moved vertices. */
  function mix(keys, pos, nor) {
    const P0 = MODEL.geo.attributes.position.array, N0 = MODEL.geo.attributes.normal.array;
    pos.set(P0); nor.set(N0);
    for (const [k, w] of Object.entries(keys)) {
      const m = MODEL.morph[k];
      if (!m || !w) continue;
      const {vi, d, dn} = m, s = w * m.step, sn = w / 127;
      for (let i = 0; i < vi.length; i++) {
        const o = 3 * vi[i];
        pos[o] += d[3 * i] * s; pos[o + 1] += d[3 * i + 1] * s; pos[o + 2] += d[3 * i + 2] * s;
        nor[o] += dn[4 * i] * sn; nor[o + 1] += dn[4 * i + 1] * sn; nor[o + 2] += dn[4 * i + 2] * sn;
      }
    }
    for (let o = 0; o < nor.length; o += 3) {
      const l = Math.hypot(nor[o], nor[o + 1], nor[o + 2]) || 1;
      nor[o] /= l; nor[o + 1] /= l; nor[o + 2] /= l;
    }
  }
  /* loose trousers (keys.slack, 0 to 1): the cloth hangs straight from the seat instead of following the back of the
     thigh, the hollow of the knee and the calf, which looked like tights. Per height: how much further from the
     leg's middle the cloth is behind, in front and at the sides */
  const SLACK = [[0.05, 1.1, 1.05, 1.06], [0.2, 1.12, 1.07, 1.07], [0.36, 1.13, 1.1, 1.07], [0.45, 1.3, 1.12, 1.13],
    [0.55, 1.36, 1.07, 1.13], [0.66, 1.3, 1.02, 1.07], [0.76, 1.15, 1, 1.02], [0.86, 1, 1, 1]];
  function slacken(pos, nor, much) {
    for (const i of MODEL.legVertices) {
      const o = 3 * i, y = pos[o + 1], s = pos[o] < 0 ? -1 : 1, x = Math.abs(pos[o]);
      // the seat: cloth goes straight across, not in between
      if (y > 0.81 && y < 1 && pos[o + 2] < 0.02 && x < 0.06) {
        const w = much * smooth(1 - x / 0.06) * smooth((y - 0.81) / 0.05) * smooth((1 - y) / 0.06), to = -0.093;
        if (pos[o + 2] > to) pos[o + 2] += (to - pos[o + 2]) * 0.85 * w;
        nor[o] *= 1 - 0.8 * w; nor[o + 2] -= 0.5 * w;
      }
      // the hem lies on the shoe
      if (y < 0.16) pos[o + 1] -= 0.018 * much * smooth((0.16 - y) / 0.08);
      if (y >= 0.86) continue;
      let k = 0; while (k < SLACK.length - 2 && y > SLACK[k + 1][0]) k++;
      const a = SLACK[k], b = SLACK[k + 1], u = smooth((y - a[0]) / (b[0] - a[0]));
      const at = j => 1 + much * (lerp(a[j], b[j], u) - 1);
      const cx = lerp(0.2, 0.112, clamp((y - 0.1) / 0.62, 0, 1)), cz = lerp(0.014, 0.036, clamp((y - 0.3) / 0.4, 0, 1));
      const dz = pos[o + 2] - cz, in_ = y > 0.7 ? smooth((x - 0.02) / 0.05) : 1;    // (not in the fork)
      pos[o + 2] = cz + dz * lerp(1, at(dz < 0 ? 1 : 2), in_);
      if (x > 0.02) pos[o] = s * Math.max(0.004, cx + (x - cx) * at(3));
    }
  }
  // Jaw width, malar projection, chin depth, bridge width, temple width.
  // Millimetres on the neutral cage. Both the detailed skin and the
  // distance meshes inherit these contours before equipment is fitted.
  const headForms=[
    [5,1,3,1,2],[-5,4,1,-1,1],[2,3,-2,2,3],
    [-3,-1,4,0,-2],[1,5,2,-2,-1],[4,-1,-1,1,-3]
  ];
  function sculptHead(keys,pos) {
    const neutral=MODEL.geo.attributes.position.array;
    const [jaw,cheek,chin,nose,temple]=headForms[keys.profile-1];
    const fall=(v,r)=>Math.exp(-(v*v)/(r*r));
    for(let i=0;i<pos.length;i+=3){
      const y=neutral[i+1],z=neutral[i+2],x=Math.abs(neutral[i]);
      if(y<1.49 || y>1.73 || x>.1 || z<0)continue;
      const side=Math.sign(neutral[i]),front=smooth((z-.055)/.065);
      const angle=fall(y-1.554,.036)*smooth(x/.055)*smooth(z/.05);
      const malar=fall(y-1.588,.02)*fall(x-.045,.024)*front;
      const bridge=fall(y-1.59,.023)*fall(x-.01,.009)*smooth((z-.14)/.019)*smooth(x/.01);
      pos[i]+=.001*side*(jaw*angle+cheek*.5*malar+nose*bridge+
        temple*fall(y-1.635,.044)*smooth((x-.048)/.03)*smooth(z/.048));
      const tip=fall(y-1.578,.018)*fall(x,.014)*smooth((z-.15)/.018);
      pos[i+2]+=.001*(chin*front*fall(y-1.523,.021)*fall(x,.036)+cheek*malar-nose*1.65*tip);
      pos[i+1]+=.001*tip*(chin-cheek)*.57;
      // A slight difference between the two halves, including eyelids and brows.
      pos[i+1]+=.0012*keys.asymmetry*side*smooth(x/.03)*front*fall(y-1.625,.04);
    }
  }
  // Work in the neutral pose so height and build keys cannot move a muscle
  // past its joint. The fitted mesh also drives shadows and kit attachments.
  function athlete(pos,nor,padded) {
    const ref=MODEL.geo.attributes.position.array, skin=regionV('skin');
    const bell=(t,width)=>Math.exp(-((t/width)**2));
    for(const v of MODEL.shirtVertices){
      const i=v*3,x=Math.abs(ref[i]),y=ref[i+1],z=ref[i+2];
      const torso=1-smooth((x-.135)/.062);
      const chest=bell(y-1.305,.084), ribs=bell(y-1.223,.085);
      const waist=bell(y-1.094,.095)*smooth((y-.935)/.076);
      const front=smooth((z-.05)/.075);
      // Balance the rib cage against the pelvis. The refined shirt already
      // adds depth over the pectorals, so ease the underlying chest back.
      const hem=bell(y-.953,.079);
      pos[i]*=1+torso*(.019*ribs-.092*waist)-.024*hem;
      pos[i+2]+=torso*(front*(-.021*chest-.009*waist-.003*hem)
        -(1-front)*.003*ribs);
      // Round off the sleeve along its diagonal axis, keeping the cuff open.
      const sleeve=smooth((x-.15)/.071)*smooth((y-1.18)/.054);
      const cap=bell(x-.226,.072)*bell(y-1.389,.061);
      pos[i+1]-=.023*cap;
      const round=.008*bell(x-.259,.052)*bell(y-1.34,.077);
      for(let k=0;k<3;k++)pos[i+k]-=round*nor[i+k];
      pos[i+2]-=sleeve*.115*(z-.018);
      const radial=.69*(x-.204)+.724*(y-1.369);
      pos[i]-=Math.sign(pos[i])*sleeve*.089*radial;
      pos[i+1]-=sleeve*.094*radial;
    }
    for(let v=0;v<skin.length;v++){
      if(!skin[v])continue;
      const i=v*3,x=Math.abs(ref[i]),y=ref[i+1],z=ref[i+2];
      if(x<.24 || y>1.34 || y<1)continue;
      // Distance along the bent arm, measured from the elbow. Keep
      // the joint narrow, with the forearm fullest just below it.
      const t=.65*(x-.382)-.54*(y-1.161)+.53*(z-.047);
      const fade=smooth((t+.14)/.064)*(1-smooth((t-.123)/.06));
      const depth=fade*(-.002*bell(t+.072,.05)-.005*bell(t,.032)
        -.008*bell(t-.064,.055)-.003*bell(t-.135,.045));
      for(let k=0;k<3;k++)pos[i+k]+=nor[i+k]*depth;
    }
    if(padded)return;
    for(const v of MODEL.legVertices){
      const i=v*3,y=ref[i+1],x=Math.abs(ref[i]);
      if(y>.91)continue;
      const cx=lerp(.2,.112,clamp((y-.1)/.62,0,1));
      const cz=lerp(.014,.036,clamp((y-.3)/.4,0,1));
      // Let fabric break over the boot and behind the knee, leaving
      // room over the quadriceps and the upper calf.
      const knee=bell(y-.49,.065),ankle=bell(y-.16,.117);
      const thigh=bell(y-.665,.148)*smooth((.91-y)/.15);
      const taper=.186*knee+.19*ankle+.225*bell(y-.305,.118)+.257*thigh;
      const fold=.036*Math.sin(84*y+13*x+7*ref[i+2])*(ankle+knee);
      // Keep the inner seam joined at the seat. Leave the upper calf
      // fuller in profile than at the sides.
      const seam=1-smooth((y-.678)/.11)*(1-smooth(x/.088));
      pos[i]-=Math.sign(pos[i])*(x-cx)*(taper-fold)*seam;
      pos[i+2]-=(ref[i+2]-cz)*(taper*.84-fold)*seam;
    }
  }

  function copy(keys) {
    const base = MODEL.geo, n = base.attributes.position.count, g = new T.BufferGeometry();
    const pos = new Float32Array(3 * n), nor = new Float32Array(3 * n);
    mix(keys, pos, nor);
    if(keys.profile) sculptHead(keys,pos);
    if(keys.portraitFit) g.userData.portraitFit=true;
    const scan=MODEL.heads[keys.profile-1];
    if(scan){
      g.userData.headSlopes=scan.slopes;
      for(let j=0;j<scan.ids.length;j++){
        const i=3*scan.ids[j],k=4*j;
        pos[i]+=scan.data[k]*.0001;
        pos[i+2]+=scan.data[k+1]*.0001;
        nor[i]+=scan.data[k+2]/200;
        nor[i+1]+=scan.data[k+3]/200;
      }
    }
    // Ease the sleeve cap into the shoulder. Use the same fitted surface
    // for the close mesh, far mesh and shadows, leaving the arm untouched.
    if(keys.matchFit) for(const i of MODEL.shirtVertices){
      const o=i*3,x=Math.abs(pos[o]),y=pos[o+1];
      // Ease the jersey over the rib cage, drawing in the sides above
      // the waistband. Fade out before the collar, seams and armholes.
      if(y<1.43 && y>1.01 && x<.21){
        const torso=1-smooth((x-.14)/.07);
        const waist=Math.exp(-(((y-1.12)/.092)**2))*smooth((y-1.01)/.065);
        const chest=Math.exp(-(((y-1.315)/.071)**2))*smooth((1.43-y)/.06);
        pos[o]*=1+torso*(.035*chest-.052*waist);
        pos[o+2]+=torso*(.009*chest-.005*waist)*nor[o+2];
      }
      if(x<.09 || y<1.19) continue;
      const cap=Math.exp(-(((x-.213)/.082)**2+((y-1.415)/.101)**2));
      const sleeve=T.MathUtils.smoothstep(x,.14,.232);
      // the shoulder slopes down to the sleeve: straight out and then down, it looked padded
      const top=smooth((y-1.3)/.07)*smooth((x-.12)/.09)*(1-smooth((x-.25)/.05));
      const taper=sleeve*smooth((y-1.19)/.08);
      pos[o+1]-=.021*cap+.007*sleeve*nor[o+1]+.027*top;
      pos[o]-=(.009*sleeve+.005*taper+.012*top*Math.max(0,nor[o]*Math.sign(pos[o])))*nor[o];
      pos[o+2]-=(.009*sleeve+.007*taper)*nor[o+2];
    }
    if (keys.slack) slacken(pos, nor, keys.slack);
    if (keys.athleticFit) {
      athlete(pos,nor,keys.slack<1);
      g.userData.athleticFit=true;
    }
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    if(keys.matchFit) g.setAttribute('neutral',base.attributes.position);
    g.setAttribute('normal', new T.BufferAttribute(nor, 3));
    for (const a of ['uv', 'skinIndex', 'skinWeight']) g.setAttribute(a, base.attributes[a]);
    g.setIndex(base.index);
    for (const gr of base.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
    g.boundingSphere = base.boundingSphere.clone();
    return g;
  }
  function shape(keys) {
    if (!keys || !Object.values(keys).some(Boolean)) return MODEL.geo;
    const id = Object.entries(keys).filter(([, w]) => w).map(([k, w]) => k + w.toFixed(3)).sort().join(), S = MODEL.shapes;
    if (S.has(id)) { const g = S.get(id); S.delete(id); S.set(id, g); return g; }
    const g = copy(keys);
    S.set(id, g);
    if (S.size > 40) { const [old, og] = S.entries().next().value; S.delete(old); for (const k of ['low', 'flat', 'joined']) if (og.userData[k]) og.userData[k].dispose(); og.dispose(); }
    return g;
  }
  /* a skinned piece of gear (b3gear.bin: the gloves, the arm guards) on this figure's body: each vertex moved by as
     much as his shape keys moved its nearest body vertex (the part's userData.nb), so it stays outside a thicker
     forearm or a bigger hand. Its own copy (disposed by undress); the shared one when the body is the base. */
  function fitGear(f, geo) {
    const nb = geo.userData.nb, m = f.body && f.body.mesh;
    if (!nb || !m || m.geometry === MODEL.geo) return geo;
    const P0 = MODEL.geo.attributes.position.array, P = m.geometry.attributes.position.array;
    const g = geo.clone(), a = g.attributes.position.array;
    for (let i = 0; i < nb.length; i++) {
      const o = 3 * nb[i];
      a[3 * i] += P[o] - P0[o]; a[3 * i + 1] += P[o + 1] - P0[o + 1]; a[3 * i + 2] += P[o + 2] - P0[o + 2];
    }
    g.computeBoundingSphere();
    g.userData = {fitted: true, of: geo};
    return g;
  }
  /* is this one of the body's parts that are only on the front of the face (by its place among its materials) */
  const facial = i => ['eye', 'brow', 'lash'].includes(MODEL.regions[i]);
  /* a figure taken out of the scene: its skeleton's bone texture and its fitted gear's buffers */
  function undress(f) {
    if (!f.body) return;
    for (const o of f.trim || []) if (o.userData.full) o.geometry = o.userData.full;
    for (const part of f.equipment || []) {
      part.o.geometry = part.full;
      if(part.original?.userData.fitted)part.original.dispose();
    }
    f.body.flat?.material.dispose();
    f.body.mesh.skeleton.dispose();
    f.g.traverse(o => { if (o.isInstancedMesh) o.dispose(); if (o.isMesh && o.geometry.userData.fitted) o.geometry.dispose(); });
  }
  /* the hair of a man whose helmet is off (b3scene.js): sprung up again, or pressed down under it as he was dressed */
  function hairUp(f, on) {
    const bd = f.body;
    if (!bd || !bd.keys || !bd.keys['hair-flat']) return;
    if (on) { bd.under ||= bd.mesh.geometry; bd.mesh.geometry = shape({...bd.keys, 'hair-flat': 0.12}); }
    else if (bd.under) { bd.mesh.geometry = bd.under; bd.under = null; }
  }
  /* how tall a dressed figure stands at rest (metres, feet at 0), as his shape keys made him: the top of his head */
  function stature(f) {
    const g = f.body && f.body.mesh.geometry;
    if (!g) return 1.75;
    if (!g.userData.stature) {
      const P = g.attributes.position.array;
      let top = 0;
      for (let o = 1; o < P.length; o += 3) if (P[o] > top) top = P[o];
      g.userData.stature = top;
    }
    return g.userData.stature;
  }
  /* the player creator's: a dressed figure's body to new shape keys, in place (in its own copy, not a kept one) */
  function reshape(f, keys) {
    const m = f.body && f.body.mesh;
    if (!m) return;
    if (!m.geometry.userData.own) { m.geometry = copy(keys); m.geometry.userData.own = true; return; }
    const g = m.geometry;
    mix(keys, g.attributes.position.array, g.attributes.normal.array);
    g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true;
  }

  /* the materials of the parts with their own pictures (eyes, brows, lashes, shoes; the hair, one per colour) */
  const OWN = {}, HAIRS = new Map();
  function ownMats(hair) {
    const tx = MODEL.tex;
    if (!OWN.eye) Object.assign(OWN, {
      eye: new T.MeshStandardMaterial({map: tx.eye || null, color: tx.eye ? 0xffffff : 0x16181c, roughness: 0.25}),
      // the brows and lashes lie on the skin: drawn a little towards the eye so the skin does not cover them
      brow: new T.MeshStandardMaterial({map: tx.brow || null, roughness: 0.9, transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, visible: !!tx.brow, ...ONSKIN}),
      lash: new T.MeshStandardMaterial({map: tx.lash || null, roughness: 0.9, transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, visible: !!tx.lash, ...ONSKIN}),
    }, tx.shoe ? {shoe: new T.MeshStandardMaterial({map: tx.shoe, color: 0xb2b2b2, roughness: 0.9})} : {});
    const h = hair.getHexString();
    // the hair's edge is smoothed by the antialiasing's samples (alpha to coverage), not cut off hard
    if (!HAIRS.has(h)) HAIRS.set(h, new T.MeshStandardMaterial({map: tx.hair || null, color: hair, roughness: 0.7, alphaTest: 0.2, alphaToCoverage: true, side: T.DoubleSide}));
    return {...OWN, hair: HAIRS.get(h)};
  }

  /* dress a figure (from rig) in the body: mats, one material per region of the body file (shirt, trousers, skin,
     shoe, eye, hand, brow, lash, hair: the shoes, eyes, brows, lashes and hair have their own, with their
     pictures, unless given); lk, the player's look (look), shapes the body. Returns the mesh, or null without a
     body file. */
  /* A skinned body's own bounds are its bind pose's, which the posed bones leave behind, so three.js cannot cull it
     by them: a fixed ball round the figure instead (its group's origin is at his feet; measured, no joint goes more
     than 1.75 m from it standing; 2.5 m leaves room for a dive or a throw). With it, a player off the screen is not
     drawn, and one outside the sun's shadow box casts no shadow, where before all fourteen were drawn every pass. */
  function cullRound(mesh) {
    mesh.boundingSphere = new T.Sphere(new T.Vector3(0, 0.9, 0), 2.5);
    mesh.frustumCulled = true;
    return mesh;
  }
  /* The far body: the same vertices (so every player's shaped copy can use it as it is), fewer triangles. The base
     body's vertices are gathered into grid cells; each cube's vertex nearest its middle stands for all of it,
     and the triangles left with three different corners are kept (each once), in their own parts; the eyes, brows
     and lashes are left out. 31,677 triangles become about 6,600. A figure under LOW_PX pixels tall on the screen
     wears it: there a cube is a pixel or two. Worked out once, from the base. */
  // The one-draw distant body and the depth pass share a coarser
  // silhouette. Keep material seams and all original bone influences.
  const lowIndices = new Map();
  function lowIndex(flat) {
    const cellSize = flat ? .043 : .025;
    if (lowIndices.has(cellSize)) return lowIndices.get(cellSize);
    const g = MODEL.geo, P = g.attributes.position.array, ix = g.index.array, n = P.length / 3, cell = new Int32Array(n);
    // Keep colour and skin boundaries separate when simplifying adjacent
    // surfaces (sleeve/arm, waist and hairline).
    const region=new Uint8Array(n);
    for(const g0 of g.groups)
      for(let i=g0.start;i<g0.start+g0.count;i++) region[ix[i]]=g0.materialIndex;
    const key = new Map(), sum = [];
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      const k = region[i]+':'+Math.floor(P[o] / cellSize) + ',' + Math.floor(P[o + 1] / cellSize) + ',' + Math.floor(P[o + 2] / cellSize);
      let c = key.get(k);
      if (c === undefined) { c = sum.length; key.set(k, c); sum.push([0, 0, 0, 0]); }
      cell[i] = c;
      const s = sum[c]; s[0] += P[o]; s[1] += P[o + 1]; s[2] += P[o + 2]; s[3]++;
    }
    const rep = new Int32Array(sum.length), best = new Float64Array(sum.length).fill(Infinity);
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      const c = cell[i], s = sum[c];
      const d = (P[o] - s[0] / s[3]) ** 2 + (P[o + 1] - s[1] / s[3]) ** 2 + (P[o + 2] - s[2] / s[3]) ** 2;
      if (d < best[c]) { best[c] = d; rep[c] = i; }
    }
    const out = [], groups = [], seen = new Set(), drop = new Set(['eye', 'brow', 'lash']);
    for (const gr of g.groups) {
      if (drop.has(MODEL.regions[gr.materialIndex])) continue;
      const start = out.length;
      for (let t = gr.start; t < gr.start + gr.count; t += 3) {
        const a = rep[cell[ix[t]]], b = rep[cell[ix[t + 1]]], c = rep[cell[ix[t + 2]]];
        if (a === b || b === c || a === c) continue;
        const k = a < b ? (b < c ? [a, b, c] : a < c ? [a, c, b] : [c, a, b]) : (a < c ? [b, a, c] : b < c ? [b, c, a] : [c, b, a]);
        const id = k.join();
        if (seen.has(id)) continue;
        seen.add(id); out.push(a, b, c);
      }
      if (out.length > start) groups.push([start, out.length - start, gr.materialIndex]);
    }
    // each vertex's part, for the one-piece body (flatMat): the last part to use it
    const reg = new Float32Array(n);
    for (const [s0, c, r] of groups) for (let k = s0; k < s0 + c; k++) reg[out[k]] = r;
    const result = {index: new T.BufferAttribute(Uint16Array.from(out), 1), groups, reg: new T.BufferAttribute(reg, 1)};
    lowIndices.set(cellSize,result);
    return result;
  }
  /* a body's far copy: its own attributes (shared, not copied) with the far triangles; kept on the body. With flat,
     the farthest copy: the same triangles in one piece (no parts), each vertex carrying its part's number (kReg) */
  function lowOf(geo, flat, mats) {
    // Bare hands use the exact same material as skin. Reorder indices
    // once per shape, retaining the original vertex and skin buffers.
    const skin=MODEL.regions.indexOf('skin'), hand=MODEL.regions.indexOf('hand');
    const join=mats && mats[skin] && mats[skin]===mats[hand];
    const key = flat ? 'flat' : join ? 'joined' : 'low';
    if (geo.userData[key]) return geo.userData[key];
    const L = lowIndex(flat), g = new T.BufferGeometry();
    for (const [k, a] of Object.entries(geo.attributes)) g.setAttribute(k, a);
    g.setIndex(L.index);
    if (flat) g.setAttribute('kReg', L.reg);
    else if(join){
      const indices=[], parts=new Map();
      for(const [s,c,m] of L.groups){
        const region=m===hand?skin:m;
        if(!parts.has(region))parts.set(region,[]);
        parts.get(region).push(L.index.array.subarray(s,s+c));
      }
      for(const [m,ranges] of parts){
        const start=indices.length;
        for(const range of ranges)for(const i of range)indices.push(i);
        g.addGroup(start,indices.length-start,m);
      }
      g.setIndex(indices);
      work.batches+=L.groups.length-parts.size;
    }
    else for (const [s, c, m] of L.groups) g.addGroup(s, c, m);
    g.boundingSphere = geo.boundingSphere ? geo.boundingSphere.clone() : null;
    return (geo.userData[key] = g);
  }
  /* The farthest body is drawn in one go, not part by part: a figure a few dozen pixels tall was six draws (shirt,
     trousers, skin, shoes, hands, hair), each costing the browser more than the drawing (about 25 us on the test
     laptop, several times that on a phone). Each part takes the colour it shows from afar: its material's colour
     times the mean of its picture (the body file's means, linear), the kit's folds' shade included. One program for
     all of them; each figure its own colours. */
  const FLAT_VS = ['attribute float kReg;\nuniform vec3 kCols[9];\nuniform float kSheen[9];\nvarying vec3 vKCol;\nvarying float vKSheen;\nvoid main() {\nvKCol = kCols[int(kReg + 0.5)];\nvKSheen = kSheen[int(kReg + 0.5)];'];
  function flatMat(mats) {
    const M = MODEL.mean || {}, tx = MODEL.tex, name = t => Object.keys(tx).find(k => tx[k] === t);
    const skin = mats[MODEL.regions.indexOf('skin')];
    const cols = mats.map((m, i) => {
      const src = m && m.visible !== false ? m : skin;
      const c = (src && src.color ? src.color.clone() : new T.Color(1, 1, 1));
      const mean = src && src.map && M[name(src.map)];
      if (mean) c.multiply(new T.Color(mean[0], mean[1], mean[2]));
      const ao = src && src.aoMap && M[name(src.aoMap)];
      if (ao) c.multiplyScalar(1 - (src.aoMapIntensity ?? 1) * (1 - (ao[0] + ao[1] + ao[2]) / 3));
      return c;
    });
    while (cols.length < 9) cols.push(new T.Color());
    // the cloth's sheen (bat3d.js: CLOTH), only where the material has it: without it the shirt read darker and
    // more saturated than the textured one beside it (measured: sRGB 12,56,123 against 32,71,133)
    const sheen = mats.map(m => (m && m.sheen) || 0);
    while (sheen.length < 9) sheen.push(0);
    const m = new T.MeshPhysicalMaterial({roughness: 0.75, metalness: 0, sheen: 1, sheenRoughness: 0.7, sheenColor: 0xffffff});
    m.onBeforeCompile = sh => {
      sh.uniforms.kCols = {value: cols}; sh.uniforms.kSheen = {value: sheen};
      sh.uniforms.kTrim={value:mats[0].userData.trimColour || cols[0]};
      sh.vertexShader = 'uniform vec3 kTrim;\n' + sh.vertexShader.replace('void main() {', FLAT_VS[0]+`
        // Carry the shoulder yoke, neck, cuffs and trouser stripe into
        // the one-draw boundary players using bind-space vertex colours.
        float x=abs(position.x), y=position.y;
        if(kReg<.5) {
          float panel=smoothstep(1.438,1.477,y+.47*x);
          float neck=1.-smoothstep(.085,.11,length(vec2(x,position.z-.015)));
          float cuff=smoothstep(-.81,-.77,.68*x-.73*y)*step(.205,x);
          vKCol=mix(vKCol,kTrim,max(max(panel,cuff),neck*step(1.37,y)));
        } else if(kReg<1.5 && x>.12 && abs(position.z)<.037) vKCol=mix(vKCol,kTrim,.6);
      `);
      sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'varying vec3 vKCol;\nvarying float vKSheen;\nvoid main() {')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vKCol;')
        .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.sheenColor *= vKSheen;');
    };
    m.customProgramCacheKey = () => 'b3flat';
    return m;
  }
  /* how much of the body is drawn (bat3d.js, each frame, by how tall he is on the screen): 0 all of it, 1 the far
     body, 2 the far body in one piece. Each a skinned mesh on the same skeleton, made the first time it is needed
     (after the figure is dressed, so it has his materials, the hair cut under his cap too); only one is drawn.
     f.body.mesh stays the full body. */
  const HIDE_LAYER = 31;
  function detail(f, level, shadowLayer, compact=0) {
    const bd = f.body;
    if (!bd || (bd.level === level && bd.compact === compact && (shadowLayer == null || bd.proxy))) return;
    bd.compact=compact;
    bd.level = level; bd.far = level > 0;
    const m = bd.mesh;
    const make = (geo, mat) => { const o = new T.SkinnedMesh(geo, mat); o.bind(m.skeleton, m.bindMatrix); o.castShadow = m.castShadow; cullRound(o); m.parent.add(o); return o; };
    if (shadowLayer != null && !bd.proxy) {
      // One depth draw sharing the exact pose, independent of visible kit groups.
      bd.proxy = make(lowOf(m.geometry, true), m.material[0]);
      bd.proxy.layers.set(shadowLayer);
      bd.proxy.castShadow = true;
      m.castShadow = false;
      if (bd.lo) bd.lo.castShadow = false;
      if (bd.flat) bd.flat.castShadow = false;
    }
    if (level === 1) {
      const geo=lowOf(m.geometry);
      if (!bd.lo) bd.lo = make(geo, m.material);
      bd.lo.material = m.material; bd.lo.geometry = geo;
    }
    if (level === 2) {
      if (!bd.flat || bd.flatOf !== m.material) { if (bd.flat) bd.flat.removeFromParent(); bd.flat = make(lowOf(m.geometry, true), flatMat(m.material)); bd.flatOf = m.material; }
      bd.flat.geometry = lowOf(m.geometry, true);
    }
    // the full body is put out of the cameras' sight (a layer none draws), not made invisible: the bones are its
    // children, and with them what is on them (the cap, helmet or hat, the sunglasses), which an invisible parent
    // would hide too
    const close = typeof B3TAILOR !== 'undefined' && B3TAILOR?.detail(f,level,MODEL.regions,compact);
    if(level===1)bd.lo.geometry=lowOf(m.geometry,false,bd.lo.material);
    if (level === 0 && !close) m.layers.set(0); else m.layers.set(HIDE_LAYER);
    if (bd.lo) bd.lo.visible = level === 1;
    if (bd.flat) bd.flat.visible = level === 2;
  }
  function dress(f, mats, lk) {
    if (!MODEL) return null;
    const bones = MODEL.bones.map(b => { const o = new T.Bone(); o.name = b.name; o.position.set(...b.t); o.quaternion.set(...b.r); return o; });
    MODEL.bones.forEach((b, i) => { if (b.parent >= 0) bones[b.parent].add(bones[i]); });
    const own = ownMats(lk ? lk.hair : new T.Color(0.2, 0.2, 0.2));
    const mesh = new T.SkinnedMesh(shape(lk && lk.keys), MODEL.regions.map(r => mats[r] || own[r] || mats.skin));
    bones.forEach((b, i) => { if (MODEL.bones[i].parent < 0) mesh.add(b); });
    const skinBones=bones.slice(), inverses=MODEL.ibm.map(m=>m.clone());
    for(const {arm,chest,rest} of MODEL.sleeves){
      const sleeve=new T.Bone();
      sleeve.name='sleeve_'+bones[arm].name;
      sleeve.quaternion.copy(rest);
      sleeve.position.setFromMatrixPosition(MODEL.ibm[arm].clone().invert()).applyMatrix4(MODEL.ibm[chest]);
      bones[chest].add(sleeve);
      skinBones.push(sleeve);
      inverses.push(MODEL.ibm[arm].clone());
    }
    // nothing reads a bone's angles: don't work them out again (three arctangents) each time its turn is set
    for(const b of skinBones) b.quaternion._onChange(()=>{});
    mesh.bind(new T.Skeleton(skinBones,inverses), new T.Matrix4());
    mesh.castShadow = true; cullRound(mesh);
    f.g.add(mesh);
    const jq = {}, jp = {};
    for (const j of JOINTS) { jq[j] = new T.Quaternion(); jp[j] = V(); }
    f.body = {keys: lk && lk.keys, mesh, bones, q: bones.map(() => new T.Quaternion()), p: bones.map(() => V()),
      w: {gq: new T.Quaternion(), gp: V(), gs: V(), s: V(), jq, jp, inv: new T.Quaternion(), tmp: new T.Quaternion(), d: V()}};
    grip(f, 0.5);
    return mesh;
  }

  /* the hair under a cap or hat (bat3d.js): the figure's hair drawn only below the cap's lower edge, a plane in the
     skull's frame (headGroup's) at height y0 over its middle rising by slope per metre forward; the hair above it,
     which would poke through the cap wherever it is fuller than the cap, is not drawn. One material per edge and
     colour, its picture's edge still smoothed (alpha to coverage). */
  /* which of the body's vertices are in a region (hair, eye, ...): a mask, worked out once */
  function regionV(name) {
    const M = MODEL.masks || (MODEL.masks = {});
    if (!M[name]) {
      const ri = MODEL.regions.indexOf(name), ix = MODEL.geo.index.array, m = new Uint8Array(MODEL.geo.attributes.position.count);
      for (const gr of MODEL.geo.groups) if (gr.materialIndex === ri) for (let k = gr.start; k < gr.start + gr.count; k++) m[ix[k]] = 1;
      M[name] = m;
    }
    return M[name];
  }
  /* the middle of this figure's skull at rest: the file's, moved as far as his shape keys moved his eyes (a taller
     body carries the head up to 6 cm higher on the same skeleton, and the head bone does not follow) */
  function skull(f) {
    const g = f.body && f.body.mesh.geometry;
    if (!g || g === MODEL.geo) return SKULL;
    if (!g.userData.skull) {
      const E = regionV('eye'), P = g.attributes.position.array, P0 = MODEL.geo.attributes.position.array, d = [0, 0, 0];
      let n = 0;
      for (let v = 0, o = 0; v < E.length; v++, o += 3) if (E[v]) { n++; for (let a = 0; a < 3; a++) d[a] += P[o + a] - P0[o + a]; }
      g.userData.skull = SKULL.map((x, a) => x + (n ? d[a] / n : 0));
    }
    return g.userData.skull;
  }
  /* how much bigger a cap or helmet (an ellipsoid in the skull's frame: middle c, half-widths r) must be to hold
     this figure's head as its shape keys made it: the largest of each scalp vertex's distance from c over the
     ellipsoid's, the hair left out (capHair hides it); at least 1. Kept on the shaped body. */
  function headFit(f, c, r) {
    const g = f.body && f.body.mesh.geometry;
    if (!g) return 1;
    const key = c.join() + '|' + r.join(), F = g.userData.fit || (g.userData.fit = {});
    if (F[key]) return F[key];
    const P = g.attributes.position.array, H = regionV('hair'), sk = skull(f);
    let best = 1;
    for (let v = 0, o = 0; v < H.length; v++, o += 3) {
      if (H[v]) continue;
      const y = P[o + 1] - sk[1] - c[1];
      if (y < 0.02 || y > 0.2) continue;
      const x = P[o] - sk[0] - c[0], z = P[o + 2] - sk[2] - c[2];
      if (Math.abs(x) > 0.15 || Math.abs(z) > 0.18) continue;
      best = Math.max(best, Math.hypot(x / r[0], y / r[1], z / r[2]));
    }
    return (F[key] = best);
  }
  const CAPHAIR = new Map();
  function capHair(f, y0, slope) {
    const m = f.body && f.body.mesh, i = MODEL ? MODEL.regions.indexOf('hair') : -1;
    if (!m || i < 0) return;
    const sk = skull(f), base = m.material[i], key = base.uuid + '|' + y0 + '|' + slope + '|' + sk.map(x => x.toFixed(3));
    if (!CAPHAIR.has(key)) {
      const c = base.clone();
      c.onBeforeCompile = sh => {
        sh.uniforms.kCut = {value: new T.Vector4(sk[1] + y0, sk[2], slope, 0)};
        sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying vec3 vRest;\nvoid main() {\nvRest = position;');
        sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec4 kCut;\nvarying vec3 vRest;\nvoid main() {\nif (vRest.y > kCut.x + kCut.z * (vRest.z - kCut.y)) discard;');
      };
      c.customProgramCacheKey = () => 'b3caphair';
      CAPHAIR.set(key, c);
    }
    m.material = m.material.slice();
    m.material[i] = CAPHAIR.get(key);
  }

  /* a group that stays on the body's head, for a helmet, cap or hat (bat3d.js): on the Head bone, in the model's
     own frame (metres, +y up, +z the way the face looks) with its origin at the middle of the skull (from the
     file): the eyes 7.1 cm forward and 1.6 cm below it; the skull 8.6 cm either side, 11.3 cm back and 10.5 cm
     forward (the nose); the crown 9.3 cm above, the chin 15 cm below. A vertex all on the Head bone is
     drawn at bone x inverse bind x its bind position, so a child of the bone with the inverse bind as its own
     transform stays on the skin whatever the head does. */
  let SKULL = [0, 1.7, 0];
  function headGroup(f) {
    const bd = f.body;
    if (!bd) return null;
    const i = MODEL.bones.findIndex(b => b.name === 'Head'), bind = new T.Group(), g = new T.Group();
    MODEL.ibm[i].decompose(bind.position, bind.quaternion, bind.scale);
    g.position.set(...skull(f));
    bind.add(g);
    bd.bones[i].add(bind);
    return g;
  }

  /* the fingers' curl: 0 is the body's flat open hand, 0.5 a hand at rest, 1 a fist round a handle. Each finger's
     three joints bend about their own x axis (towards the palm, in this body's bones), the knuckle less than the
     middle joint; the thumb folds over the fingers about its own x. The fingers are not moved by wear(), so this
     holds until it is set again. */
  const CURL = {finger: [1.0, 1.25, 0.9], thumb: [0.35, 0.45, 0.55]};
  // Delay, relaxed curl, spread at the first knuckle. The index clears
  // the grip before the little finger and rests a little straighter.
  const DIGITS = {
    thumb:[0,.38,-.10], index:[.035,.22,-.07], middle:[.09,.30,-.02],
    ring:[.14,.37,.035], pinky:[.19,.44,.095]
  };
  function fingerChains(bd) {
    if (bd.digits) return bd.digits;
    const chains=bd.digits={L:[],R:[]};
    bd.bones.forEach((bone,i)=>{
      const m=/^(index|middle|ring|pinky|thumb)_0([123])_([lr])$/.exec(bone.name);
      if(!m)return;
      const thumb=m[1]==='thumb', joint=Number(m[2])-1;
      chains[m[3].toUpperCase()].push({bone,bind:MODEL.bq[i],thumb,joint,
        bend:CURL[thumb?'thumb':'finger'][joint],profile:DIGITS[m[1]]});
    });
    return chains;
  }
  function grip(f, c, thumb = c, side = null, pointing = false) {
    const bd = f.body;
    if (!bd) return;
    bd.w.grasp=null;
    if(!side || side==='R')bd.w.pointing=Number(pointing);
    const ax = V(1, 0, 0), q = new T.Quaternion();
    const chains=fingerChains(bd);
    for(const chain of side ? [chains[side]] : Object.values(chains))for(const d of chain)
      d.bone.quaternion.copy(d.bind).multiply(q.setFromAxisAngle(ax,
        (pointing && d.profile===DIGITS.index ? 0 : d.thumb?thumb:c)*d.bend));
  }

  // Keeper leather and the thumb web are bound to the body skeleton.
  // Rebuild every segment from bind space so scrubbing cannot accumulate curl.
  function keeperHands(f, reach, close, height) {
    const bd=f.body, q=new T.Quaternion(), axis=V(1,0,0);
    const high=smooth((height-.82)/.52);
    for (const [side,sign] of SIDES) {
      const hand=f['h'+side];
      hand.rotation.set(reach*lerp(-.34,.30,high),
        sign*reach*lerp(1.49,.47,close),
        sign*reach*lerp(.24,-.29,high),'YXZ');
      if (!bd) continue;
      bd.w.grasp=null;
      for (const d of fingerChains(bd)[side]) {
        const [delay,rest,spread]=d.profile;
        const hold=smooth((close-.08*d.joint-delay*.55)/.73);
        const ready=d.thumb ? .32 : rest+.09;
        const open=d.thumb ? .08 : .045+rest*.13;
        const shut=d.thumb ? .79 : .49+rest*.47;
        const curl=lerp(ready,lerp(open,shut,hold),reach);
        d.bone.quaternion.copy(d.bind).multiply(q.setFromAxisAngle(axis,d.bend*curl));
        if (!d.joint) d.bone.rotateZ(sign*spread*reach*(1.5-1.18*hold));
      }
    }
  }

  // Rebuild from the bind pose every time, including when a replay seeks
  // backwards. The logical grip points remain fixed by the arm solve.
  function batHands(f,dir,hand,roll,free,pressure,carry=false) {
    const top=hand>0?'L':'R', bd=f.body;
    const axis=V(), inv=new T.Quaternion(), q=new T.Quaternion();
    for(const [side,sign] of SIDES){
      const j=f['h'+side], front=side===top;
      const open=carry ? (front?1:0) : (front?0:free);
      // The grip channel runs along local Z. Correct the forearm twist
      // and wrist hinge with a bounded torque towards the shaft line.
      // Both directions are equivalent, including through a full wrap.
      const twist=-.9*Math.tanh(roll*(front?.72:.88));
      j.rotation.set(0,twist,0);
      j.getWorldQuaternion(inv).invert();
      axis.copy(dir).applyQuaternion(inv);
      // Fade alignment as the shaft passes perpendicular to the
      // knuckles. The wrist must not flip in the middle of a hook.
      const align=axis.z*(.56+.44*axis.z*axis.z)*(1-.40*pressure);
      const turn=1.48*axis.x*align;
      const bend=-.98*axis.y*align;
      const trail=4*open*(1-open);
      j.rotation.set(lerp(bend,.13,open)-.21*trail,
        lerp(twist+turn,-sign*.38,open)-sign*.29*trail,
        sign*(.11*open+.19*trail),'YXZ');
      if(!bd)continue;
      const grasp=bd.w.grasp ||= {};
      grasp['h'+side]=1-open;
      const chain=fingerChains(bd)[side];
      // The glove opens faster than the arm drops. Distal joints
      // follow the knuckles, then curl back into a loose resting hand.
      const uncoil=open*(2-open);
      for(const d of chain){
        const [delay,rest,spread]=d.profile;
        const release=smooth((uncoil-delay-.035*d.joint)/.44);
        const settle=smooth((open-.58)/.42);
        const closed=d.thumb ? 1.12+.08*pressure : .94+.06*pressure;
        const curl=lerp(closed,lerp(d.thumb?.16:.09,rest,settle),release);
        d.bone.quaternion.copy(d.bind).multiply(q.setFromAxisAngle(axis.set(1,0,0),curl*d.bend));
        if(!d.joint)d.bone.rotateZ(sign*spread*release*(1.45-.45*settle));
      }
    }
  }

  /* after the figure is posed: the body's bones to the joints (see above) */
  function wear(f) {
    const bd = f.body;
    if (!bd) return;
    // the joints' world transforms, fresh (the body's own bones are left for the renderer to update)
    f.g.updateWorldMatrix(true, false);
    f.pelvis.updateMatrixWorld(true);
    const W = bd.w;
    // Compare exact world transforms, including the root. Grip controls
    // write the finger bones independently of this retargeting pass.
    const last=W.last ||= new Float64Array(16*(JOINTS.length+1));
    let same=true;
    for(let i=0;i<=JOINTS.length;i++){
      const e=(i?f[JOINTS[i-1]]:f.g).matrixWorld.elements;
      for(let j=0;j<16;j++)if(last[16*i+j]!==e[j]){
        same=false;last[16*i+j]=e[j];
      }
    }
    if (W.grasp?.hL!==W.leftGrip || W.grasp?.hR!==W.rightGrip) {
      W.leftGrip=W.grasp?.hL; W.rightGrip=W.grasp?.hR; same=false;
    }
    if(W.lastPoint!==W.pointing){same=false;W.lastPoint=W.pointing;}
    if(same){work.reuse++;return;}
    f.g.matrixWorld.decompose(W.gp, W.gq, W.gs);
    const k = W.gs.x, jq = W.jq, jp = W.jp;
    for (const j of JOINTS) f[j].matrixWorld.decompose(jp[j], jq[j], W.s);
    const {inv, tmp, d} = W;
    // a deep bend is not all at the waist: past about 20 degrees the hips tip with the back and the lower spine rounds
    // (all of it at one joint tore the shirt from the trousers)
    const tip = smooth((d.set(0, 1, 0).applyQuaternion(jq.pelvis).angleTo(W.s.set(0, 1, 0).applyQuaternion(jq.spine)) - 0.35) / 0.9);
    for (const i of MODEL.need) {                         // the bones with a joint of their own, or one below them
      const b = MODEL.bones[i], bone = bd.bones[i], pq = b.parent < 0 ? W.gq : bd.q[b.parent], pp = b.parent < 0 ? W.gp : bd.p[b.parent];
      const m = MAP[b.name], q = bd.q[i], p = bd.p[i];
      // where it turns: its joint's turn times its offset; else as in the bind pose under its parent
      if (m) {
        const j = m[0];
        if (Array.isArray(j)) q.copy(jq[j[0]]).slerp(jq[j[1]], j[2] + (j[0] === 'pelvis' ? tip * (0.92 - j[2]) * 0.6 : 0)); else q.copy(jq[j]);
        if (tip && j === 'pelvis') q.slerp(jq.spine, 0.45 * tip);
        q.multiply(MODEL.OFF[b.name]);
        if(b.name==='hand_r' && W.pointing && MODEL.indexAxis){
          d.copy(MODEL.indexAxis).applyQuaternion(q);
          inv.setFromUnitVectors(d,W.s.set(0,1,0));
          q.premultiply(tmp.identity().slerp(inv,W.pointing));
        }
      } else q.copy(pq).multiply(MODEL.bq[i]);
      // where it is: at its joint (the limbs, the pelvis), the hand short of the grip; else its bind offset
      const at = AT[b.name];
      if (at) {
        p.copy(jp[at]);
        if (at.startsWith('ankle')) p.add(d.set(0, HEEL * k, 0).applyQuaternion(jq[at]));   // soles on the ground
      } else if (m && m[1] === 'hand') {
        p.copy(jp[m[0]]);
        d.copy(p).sub(bd.p[b.parent]).normalize();
        p.addScaledVector(d, -WRIST * k);
        // The logical hand is the handle centre. In the padded fist
        // that channel is between the curled fingers and palm, offset
        // from the wrist in the rotated hand frame. Limit cuff travel.
        const hold=W.grasp?.[m[0]];
        if(hold){
          d.set(m[0]==='hL' ? .024 : -.024,-.09,0).applyQuaternion(jq[m[0]]).multiplyScalar(-k);
          d.add(jp[m[0]]).sub(p).clampLength(0,.048*k);
          p.addScaledVector(d,hold);
        }
      } else p.copy(MODEL.bt[i]).multiplyScalar(k).applyQuaternion(pq).add(pp);
      inv.copy(pq).invert();
      bone.quaternion.copy(inv).multiply(q);
      bone.position.copy(p).sub(pp).applyQuaternion(inv).divideScalar(k);
    }
    for(const {arm,chest,helper,rest,side} of MODEL.sleeves){
      const sleeve=bd.mesh.skeleton.bones[helper];
      inv.copy(bd.q[chest]).invert();
      sleeve.position.copy(bd.p[arm]).sub(bd.p[chest]).applyQuaternion(inv).divideScalar(k);
      // The shoulder blade rotates upward as the arm passes horizontal.
      // Offset only the sleeve helper so release and hand targets stay fixed.
      if(bd.keys?.athleticFit){
        const q=f['sh'+side].quaternion;
        const raise=smooth((2*(q.x*q.x+q.z*q.z)-.55)/1.4);
        d.set(side==='L'?-.013:.013,.036,.006).applyQuaternion(jq.spine).applyQuaternion(inv);
        sleeve.position.addScaledVector(d,raise);
      }
      tmp.copy(inv).multiply(bd.q[arm]);
      // Ease through the ambiguous half-turn to avoid flipping a sleeve.
      const blend=.5*clamp(Math.abs(tmp.dot(rest))/.18,0,1);
      sleeve.quaternion.copy(rest).slerp(tmp,blend);
    }
  }

  return {keepPose, easePose, init, rig, stroll, hairUp, fieldPoses, startPoses, fieldStand, work, ik2, solve, moves, hasMove, moveTime, gestureArm, moveRoot, moveFoot, divePush, bowlMove, bowlEvents, runupTime, play, grab, blend, stand, gait, fieldRun, fieldPlant, pinFoot, bowl, bowlerAt, fitBowler, batter, batHands, keeperHands, throwArm, fieldThrow, L, KIND, model, look, kit, dress, reshape, wear, grip, headGroup, capHair, headFit, stature, joints, fitGear, facial, undress, cullRound, detail};
})();
if (typeof module !== 'undefined') module.exports = B3BODY;
