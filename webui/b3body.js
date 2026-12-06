/* People in motion for the 3D batting view (docs/physics_play_research.md, step 7). The figures bat3d.js builds
   (person) have joints: hips, knees and ankles, a pelvis that turns, a spine that leans, twists and bends to the
   side, shoulders and elbows, and a head that follows the ball. This file poses them, frame by frame:
   - two-bone IK (the law of cosines, the joint bent towards a pole) puts the feet on the ground and the hands where
     they should be: both hands on the bat handle through the whole swing;
   - a run cycle whose cadence, stride and time on the ground come from the speed (walking about 1.8 steps a
     second with each foot down 60% of the time, sprinting about 4.4 steps a second and 25%), so a foot on the
     ground does not slide;
   - the bowler's run-up, bound, delivery stride, release and follow-through, timed so that the hand is where the
     ball leaves it at the moment of release;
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
    g.updateMatrixWorld(true);
    const gq = g.getWorldQuaternion(new T.Quaternion()), Y = V(0, 1, 0);
    for (const [s, side] of SIDES) {
      const fy = P['fyaw' + s] ?? (P.yaw || 0);
      const foot = P['foot' + s];
      const pole = V(Math.sin(fy) + side * 0.12, 0.05, Math.cos(fy)).transformDirection(g.matrixWorld);
      ik2(f['hip' + s], f['knee' + s], g.localToWorld(foot.clone()), pole, L.thigh, L.shin);
      const an = f['ankle' + s];
      an.parent.updateWorldMatrix(true, false);
      const pq = an.parent.getWorldQuaternion(new T.Quaternion()).invert();
      an.quaternion.copy(pq.multiply(gq.clone().multiply(new T.Quaternion().setFromAxisAngle(Y, fy))));   // flat on the ground
    }
    for (const [s, side] of SIDES) {
      let hand = P['hand' + s];
      if (typeof hand === 'function') hand = hand(f);
      if (!hand) hand = f.spine.localToWorld((P['hand' + s + 's'] || V(side * 0.22, -0.06, 0.03)).clone());
      const pole = P['pole' + s] || (P['pole' + s + 's'] || V(side * 0.5, -0.2, -1)).clone().transformDirection(f.spine.matrixWorld);
      ik2(f['sh' + s], f['el' + s], hand, pole, L.upper, L.fore);
    }
    if (P.look) {
      const lp = f.spine.worldToLocal(P.look.clone()).sub(f.head.position);
      const yaw = clamp(Math.atan2(lp.x, lp.z), -1.3, 1.3), nod = clamp(Math.atan2(-lp.y, Math.hypot(lp.x, lp.z)), -0.6, 0.8);
      f.head.rotation.set(nod, yaw, 0, 'YXZ');
    }
    g.updateMatrixWorld(true);
  }

  /* standing: crouch 0 (upright) to 1 (the keeper's squat), feet spread, hands: side, ready, up, front, keeper,
     or world points (handL, handR) */
  const HANDS = {
    ready: [0.14, 0.1, 0.36, 0.8],                   // the left hand in the spine's frame (the right mirrors it), the elbows' spread
    up: [0.12, 1.0, 0.18, 1],
    front: [0.05, 0.1, 0.22, 0.6],
    keeper: [0.07, 0.02, 0.42, 0.9],
  };
  function stand(f, o = {}) {
    const c = o.crouch || 0, w = o.spread ?? (0.12 + 0.22 * c), fz = o.fz || 0, st = o.stagger || 0;
    const feet = {L: V(w, L.ankle, fz + st), R: V(-w, L.ankle, fz - st)};
    const hip = V(o.hx || 0, 0, o.hz ?? -0.05 * c);
    hip.y = Math.min(L.hipY - 0.01 - 0.42 * c, maxHip(hip, 0, feet));
    const P = {hip, lean: o.lean ?? 0.04 + 0.55 * c, twist: o.twist || 0, roll: o.roll || 0, footL: feet.L, footR: feet.R,
      fyawL: 0.18, fyawR: -0.18, look: o.look};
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
  function gait(f, dt, v, o = {}) {
    const steps = 1.6 + 0.37 * v, fr = steps / 2;
    f.ph = ((f.ph || 0) + dt * fr) % 1;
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
    const pL = f.ph, pR = (f.ph + 0.5) % 1;
    const feet = {L: foot(pL, 1), R: foot(pR, -1)};
    const bob = run ? 0.035 : 0.018;
    const hip = V(0, 0, 0);
    hip.y = (run ? 0.9 : 0.94) - bob * Math.cos(4 * Math.PI * (f.ph - beta / 2));
    hip.y = Math.min(hip.y, maxHip(hip, 0, {L: pL < beta ? feet.L : null, R: pR < beta ? feet.R : null}));
    const yaw = 0.1 * Math.sin(2 * Math.PI * f.ph) * Math.min(1, v / 3);
    const P = {hip, yaw, lean: (run ? 0.08 + 0.022 * v : 0.04) + (o.lean || 0), twist: -1.6 * yaw, footL: feet.L, footR: feet.R,
      fyawL: 0, fyawR: 0, look: o.look};
    for (const [s, side] of SIDES) {
      const other = s === 'L' ? feet.R : feet.L, sw = clamp(other.z / Math.max(0.05, reach), -1, 1);
      if (o.carry === s) { P['hand' + s + 's'] = V(side * 0.2, -0.02, 0.16); continue; }
      P['hand' + s + 's'] = run ? V(side * 0.17, 0.16 + 0.1 * Math.max(0, sw), 0.06 + 0.24 * sw) : V(side * 0.21, -0.04 + 0.03 * Math.abs(sw), 0.03 + 0.17 * sw);
      P['pole' + s + 's'] = V(side * 0.3, -0.2, -1);
    }
    solve(f, P);
  }

  /* the bowling arm's direction (the bowler's own frame: he faces +z) at angle th from straight down, swung back,
     up and over (0 down, pi/2 behind, pi up, past pi forward); after the release it comes down across the body */
  const armDir = (th, across) => V(across, -Math.cos(th), -Math.sin(th)).normalize();
  const KIND = {
    pace: {vA: 6.2, tB: -0.42, tBF: -0.2, tFF: -0.06, stride: 1.1, rise: 0.2, thR: Math.PI + 0.35},
    spin: {vA: 3.4, tB: -0.32, tBF: -0.16, tFF: -0.05, stride: 0.7, rise: 0.09, thR: Math.PI + 0.3},
  };
  /* where the bowler's body (pelvis, on the ground) is at time tau from the release: the run-up at vA, slowing
     through the bound and the delivery stride to half that at the release, then the follow-through peeling away
     off the pitch */
  const FT = 1.4;                                    // s the follow-through takes to stop
  function bowlerAt(D, tau) {
    const K = KIND[D.spin ? 'spin' : 'pace'], vA = K.vA, A = -K.tB, z0 = D.z0;
    let z;
    if (tau >= 0) { const t = Math.min(tau, FT); z = z0 + 0.5 * vA * (t - t * t / (2 * FT)); }
    else if (tau >= K.tB) { const a = -tau; z = z0 - vA * (0.5 * a + 0.25 * a * a / A); }
    else z = z0 - 0.75 * vA * A - vA * (K.tB - tau);
    const x = D.x0 + (tau > 0 ? D.veer * 1.4 * smooth(tau / 1.1) : 0);
    const v = tau >= FT ? 0 : tau >= 0 ? 0.5 * vA * (1 - tau / FT) : tau >= K.tB ? vA * (0.5 + 0.5 * (-tau) / A) : vA;
    return {x, z, v};
  }
  /* D: {rel (the release point, world), arm (+1 right, -1 left), spin, s (scale), x0, z0 (body at the release),
     veer}. fitBowler sets s, x0 and z0 so that the hand is at rel at the release. */
  function fitBowler(f, D) {
    D.fit = true; D.s = 1; D.veer = Math.sign(D.rel.x) || D.arm;
    D.x0 = D.rel.x + D.arm * 0.2; D.z0 = D.rel.z - 0.35;
    const hand = () => f[D.arm > 0 ? 'hR' : 'hL'].getWorldPosition(V());
    bowl(f, 0, D, 0);
    D.s = clamp(D.rel.y / Math.max(1, hand().y), 0.94, 1.15);
    bowl(f, 0, D, 0);
    const p = hand();
    D.x0 += D.rel.x - p.x; D.z0 += D.rel.z - p.z;
    D.fit = false; f.ftStart = false;
  }
  function bowl(f, tau, D, dt) {
    const K = KIND[D.spin ? 'spin' : 'pace'], g = f.g, s = D.s, arm = D.arm;
    const bk = arm > 0 ? 'R' : 'L', fk = arm > 0 ? 'L' : 'R', sb = -arm, sf = arm;   // bowling side, front side (local x)
    const at = bowlerAt(D, tau);
    g.scale.setScalar(s);
    g.position.set(at.x, 0, at.z);
    g.rotation.set(0, 0, 0);
    const look = V(0, 0.8, 0);
    if (tau < K.tB) { gait(f, dt, at.v, {lean: 0.05, look}); return; }
    // where the feet land (world z): the front foot just behind the hips at the release (the hand is let go about
    // half a metre in front of it, so the heel is behind the popping crease), the back foot a stride behind
    const z0 = D.z0, ffW = z0 - 0.08 * s, bfW = ffW - K.stride * s;
    const toL = (x, y, z) => V((x - at.x) / s, y, (z - at.z) / s);
    const P = {look};
    let th, front, yaw, twist, lean, roll = 0;
    const thB = 1.9;
    if (tau < K.tBF) {                                   // the bound: up, side-on, the front knee high, arm coiled
      const k = (tau - K.tB) / (K.tBF - K.tB), e = smooth(k);
      P.hip = V(0, 0.88 + K.rise * Math.sin(Math.PI * k), 0);
      yaw = -arm * 1.25 * e; twist = -arm * 0.25 * e; lean = lerp(0.12, -0.2, e);
      P['foot' + fk] = V(sf * 0.1, L.ankle + 0.1 + 0.32 * Math.sin(Math.PI * Math.min(1, k * 1.3)), 0.22);
      const land = toL(at.x + sb * 0.05 * s, L.ankle, bfW);
      P['foot' + bk] = V(sb * 0.1, L.ankle + 0.12 * Math.sin(Math.PI * k), -0.12).lerp(land, smooth((k - 0.55) / 0.45));
      P['fyaw' + bk] = yaw;
      th = lerp(0.35, thB, e);
      front = V(sf * 0.45, lerp(0.2, 0.85, e), lerp(0.25, 0.05, e));
    } else if (tau < 0.2) {                              // the delivery stride, the release, the first step after it
      const k = (tau - K.tBF) / -K.tBF;                 // 0 at the back foot landing, 1 at the release
      const kf = (tau - K.tBF) / (K.tFF - K.tBF);       // 0 to 1 as the front foot comes down
      const raised = V(sf * 0.1, L.ankle + 0.42, 0.22), ffL = toL(at.x + sf * 0.06 * s, L.ankle, ffW);
      P['foot' + fk] = kf < 1 ? raised.clone().lerp(ffL, smooth(kf)).add(V(0, 0.06 * Math.sin(Math.PI * clamp(kf, 0, 1)), 0)) : ffL;
      P['fyaw' + fk] = -arm * lerp(0.9, 0.25, smooth(kf));
      if (tau < 0.02) { P['foot' + bk] = toL(at.x + sb * 0.05 * s, L.ankle, bfW); P['fyaw' + bk] = -arm * 1.3; }
      else {                                             // the back foot comes through
        const j = (tau - 0.02) / 0.18, to = toL(at.x + sf * 0.02 * s, L.ankle, ffW + 0.95 * s);
        P['foot' + bk] = toL(at.x + sb * 0.05 * s, L.ankle, bfW).lerp(to, smooth(j)).add(V(0, 0.2 * Math.sin(Math.PI * j), 0));
        P['fyaw' + bk] = -arm * 1.3 * (1 - j);
      }
      yaw = -arm * 1.25 + arm * 1.5 * smooth(k * 1.05);
      twist = lerp(-arm * 0.25, arm * 0.35, smooth(k));
      lean = tau < 0 ? lerp(-0.2, 0.55, smooth(k)) : lerp(0.55, 0.9, smooth(tau / 0.25));
      roll = -arm * 0.22 * Math.sin(Math.PI * clamp(k, 0, 1.4) / 1.4);
      P.hip = V(0, 0, 0);
      // the hips drop into the stride; as the front foot comes down the back heel lifts and the toe drags
      P.hip.y = Math.max(0.78, Math.min(0.9, maxHip(P.hip, yaw, {[bk]: kf < 0.6 ? P['foot' + bk] : null, [fk]: kf >= 1 ? P['foot' + fk] : null})));
      // the arm: coiled at the back foot landing, then hurried over to the release (it speeds up), then through
      th = tau < 0 ? thB + (K.thR - thB) * smooth(k) ** 1.6 : K.thR + 2.2 * (1 - (1 - Math.min(1, tau / 0.3)) ** 2);
      front = tau < 0 ? V(sf * 0.45, 0.85, 0.05).lerp(V(sf * 0.28, 0.0, -0.12), smooth(k * 1.1)) : V(sf * 0.28, 0.0, -0.12);
    } else {                                             // running on, slowing, peeling away
      if (!f.ftStart) { f.ftStart = true; f.ph = arm > 0 ? 0.5 : 0; }
      g.rotation.y = Math.atan2(D.veer * 0.45, 1) * (1 - smooth((tau - 1.1) / 0.5));
      const lean2 = lerp(0.45, 0, smooth((tau - 0.2) / 1.0));
      if (at.v > 0.35) gait(f, dt, at.v, {lean: lean2, look});
      else stand(f, {look, lean: 0.08});
      if (tau < 0.6) {                                   // the arm finishes across the body
        const thE = K.thR + 2.2, hand = (fig) => fig['sh' + bk].getWorldPosition(V()).addScaledVector(
          armDir(thE + 0.4 * smooth((tau - 0.2) / 0.4), arm * 0.6).applyQuaternion(g.quaternion), ARM * s * 0.97);
        ik2(f['sh' + bk], f['el' + bk], hand(f), V(sb, 0, 0).applyQuaternion(g.quaternion), L.upper, L.fore);
        g.updateMatrixWorld(true);
      }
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
      if (!D.fit) h = h.lerp(D.rel, clamp(1 - Math.abs(tau) / 0.06, 0, 1));
      return h;
    };
    P['pole' + bk] = V(sb, -0.2, 0.2);
    solve(f, P);
  }

  /* the batter: hands on the handle (top and bottom, world), the ankles (front and back, world, with their yaw in
     the figure's frame), front: which foot is the front one ('L' for a right-hander), look: the ball. The pelvis sits
     between the feet, nearer the front one as the weight goes forward; the shoulders turn, lean and bend towards the
     hands so that both arms reach. */
  function batter(f, o) {
    const g = f.g;
    g.updateMatrixWorld(true);
    const toL = p => g.worldToLocal(p.clone());
    const fk = o.front, bk = fk === 'L' ? 'R' : 'L';
    const feet = {[fk]: toL(o.frontFoot), [bk]: toL(o.backFoot)};
    const top = toL(o.top), bot = toL(o.bot), hands = top.clone().lerp(bot, 0.5);
    const hip = feet[bk].clone().lerp(feet[fk], o.weight ?? 0.5);
    hip.y = 0;
    const a = Math.atan2(hands.x - hip.x, hands.z - hip.z);
    const yaw = clamp(0.3 * a, -0.6, 0.6), twist = clamp(0.75 * a - yaw, -1.1, 1.1);
    // the hands in the turned shoulders' frame: lean towards them (forward) and bend towards them (sideways)
    const rel = hands.clone().sub(hip).applyAxisAngle(V(0, 1, 0), -(yaw + twist));
    const y0 = 0.86 - (o.crouch ?? 0.06);
    const ry = rel.y - y0;
    let lean = clamp(Math.atan2(rel.z, Math.max(0.1, ry + 0.25)) * 0.75, -0.25, 0.95);
    let roll = clamp(-Math.atan2(rel.x, Math.max(0.1, ry + 0.4)) * 0.5, -0.45, 0.45);
    // too far still: the hips go towards the hands (the knees take it)
    const sh = V(0, y0 + L.shY * Math.cos(lean), L.shY * Math.sin(lean)).applyAxisAngle(V(0, 1, 0), yaw + twist).add(hip);
    const gap = hands.clone().sub(sh), over = gap.length() - 0.46;
    if (over > 0) { const hz = V(gap.x, 0, gap.z); if (hz.lengthSq() > 1e-6) hip.addScaledVector(hz.normalize(), Math.min(over, 0.22)); }
    // the front leg takes the weight; in a long stride the back heel lifts and the toe drags (it does not hold
    // the hips down)
    const stride = Math.hypot(feet.L.x - feet.R.x, feet.L.z - feet.R.z);
    hip.y = Math.max(0.74, Math.min(y0, maxHip(hip, yaw, stride > 0.7 ? {[fk]: feet[fk]} : feet)));
    const P = {hip, yaw, twist, lean, roll, footL: feet.L, footR: feet.R, look: o.look,
      ['fyaw' + fk]: o.yawFront ?? 0.5, ['fyaw' + bk]: o.yawBack ?? 0, ['hand' + fk]: o.top, ['hand' + bk]: o.bot};
    const st = fk === 'L' ? 1 : -1;
    P['pole' + fk + 's'] = V(st * 1, -0.7, 0.1);
    P['pole' + bk + 's'] = V(-st * 0.6, -0.8, -0.4);
    solve(f, P);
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
     A skinned human body (Quaternius's Universal Base Characters, CC0: webui/b3model.bin, made by
     scripts/build_body.py) worn over the joints above. The joints still do all the moving (the IK, the run cycle,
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
  const HEEL = 0.016;                                   // the body's ankle bone stands this much higher than the joints' ankle

  /* the body file (an ArrayBuffer) into a geometry, the skeleton's bind pose and each bone's frame offset */
  function model(buf) {
    const dv = new DataView(buf);
    if (String.fromCharCode(...new Uint8Array(buf, 0, 4)) !== 'B3M1') throw new Error('not a body file');
    const jl = dv.getUint32(4, true), H = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, jl)));
    let off = 8 + jl;
    const take = (Ctor, n) => { const a = new Ctor(buf.slice(off, off + n)); off += n + (-n % 4 + 4) % 4; return a; };
    const [sp, sn, sj, sw, si] = H.sizes;
    const qp = take(Int16Array, sp), qn = take(Int8Array, sn), jn = take(Uint8Array, sj), wt = take(Uint8Array, sw), ix = take(Uint16Array, si);
    const n = H.count, pos = new Float32Array(3 * n), nor = new Float32Array(3 * n), [lo, sc] = H.box;
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
      pos[3 * i + k] = lo[k] + (qp[3 * i + k] + 32767) * sc[k];
      nor[3 * i + k] = qn[4 * i + k] / 127;
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new T.BufferAttribute(nor, 3));
    geo.setAttribute('skinIndex', new T.Uint16BufferAttribute(Uint16Array.from(jn), 4));
    geo.setAttribute('skinWeight', new T.BufferAttribute(Float32Array.from(wt, w => w / 255), 4));
    geo.setIndex(new T.BufferAttribute(ix, 1));
    for (const [start, count, r] of H.groups) geo.addGroup(start, count, r);
    geo.computeBoundingSphere();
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
    // the bones wear() moves: those with a joint, and their parents (the fingers and toes keep their bind pose)
    const need = new Set();
    for (const name of Object.keys(MAP)) for (let i = idx[name]; i !== undefined && i >= 0; i = B[i].parent) need.add(i);
    MODEL = {geo, bones: B, ibm, OFF, idx, regions: H.regions, need: [...need].sort((a, b) => a - b),
      bq: B.map(b => new T.Quaternion(...b.r)), bt: B.map(b => V(...b.t))};
    return MODEL;
  }

  /* dress a figure (from rig) in the body: mats, one material per region of the body file (shirt, trousers, skin,
     shoe, eye). Returns the mesh, or null without a body file. */
  function dress(f, mats) {
    if (!MODEL) return null;
    const bones = MODEL.bones.map(b => { const o = new T.Bone(); o.name = b.name; o.position.set(...b.t); o.quaternion.set(...b.r); return o; });
    MODEL.bones.forEach((b, i) => { if (b.parent >= 0) bones[b.parent].add(bones[i]); });
    const mesh = new T.SkinnedMesh(MODEL.geo, MODEL.regions.map(r => mats[r] || mats.skin));
    bones.forEach((b, i) => { if (MODEL.bones[i].parent < 0) mesh.add(b); });
    mesh.bind(new T.Skeleton(bones, MODEL.ibm.map(m => m.clone())), new T.Matrix4());
    mesh.castShadow = true; mesh.frustumCulled = false;
    f.g.add(mesh);
    const jq = {}, jp = {};
    for (const j of JOINTS) { jq[j] = new T.Quaternion(); jp[j] = V(); }
    f.body = {mesh, bones, q: bones.map(() => new T.Quaternion()), p: bones.map(() => V()),
      w: {gq: new T.Quaternion(), gp: V(), gs: V(), s: V(), jq, jp, inv: new T.Quaternion(), tmp: new T.Quaternion(), d: V()}};
    grip(f, 0.5);
    return mesh;
  }

  /* a group that stays on the body's head, for a helmet, cap or hat (bat3d.js): on the Head bone, in the model's
     own frame (metres, +y up, +z the way the face looks) with its origin at the middle of the skull. The skull,
     measured in b3model.bin: 9 cm either side, 10.5 cm back and 11.5 cm forward (the nose) of here; the crown
     9.5 cm above, the eyes 1.5 cm below and 6.5 cm forward, the chin 13 cm below. A vertex all on the Head bone is
     drawn at bone x inverse bind x its bind position, so a child of the bone with the inverse bind as its own
     transform stays on the skin whatever the head does. */
  const SKULL = [0, 1.715, -0.005];
  function headGroup(f) {
    const bd = f.body;
    if (!bd) return null;
    const i = MODEL.bones.findIndex(b => b.name === 'Head'), bind = new T.Group(), g = new T.Group();
    MODEL.ibm[i].decompose(bind.position, bind.quaternion, bind.scale);
    g.position.set(...SKULL);
    bind.add(g);
    bd.bones[i].add(bind);
    return g;
  }

  /* the fingers' curl: 0 is the body's flat open hand, 0.5 a hand at rest, 1 a fist round a handle. Each finger's
     three joints bend about their own x axis (towards the palm, in this body's bones), the knuckle less than the
     middle joint; the thumb folds over the fingers about its own x. The fingers are not moved by wear(), so this
     holds until it is set again. */
  const CURL = {finger: [1.0, 1.25, 0.9], thumb: [0.35, 0.45, 0.55]};
  function grip(f, c, thumb = c) {
    const bd = f.body;
    if (!bd) return;
    const ax = V(1, 0, 0), q = new T.Quaternion();
    bd.bones.forEach((bone, i) => {
      const m = /^(index|middle|ring|pinky|thumb)_0([123])_/.exec(bone.name);
      if (!m) return;
      const t = m[1] === 'thumb';
      bone.quaternion.copy(MODEL.bq[i]).multiply(q.setFromAxisAngle(ax, (t ? thumb : c) * CURL[t ? 'thumb' : 'finger'][m[2] - 1]));
    });
  }

  /* after the figure is posed: the body's bones to the joints (see above) */
  function wear(f) {
    const bd = f.body;
    if (!bd) return;
    // the joints' world transforms, fresh (the body's own bones are left for the renderer to update)
    f.g.updateWorldMatrix(true, false);
    f.pelvis.updateMatrixWorld(true);
    const W = bd.w;
    f.g.matrixWorld.decompose(W.gp, W.gq, W.gs);
    const k = W.gs.x, jq = W.jq, jp = W.jp;
    for (const j of JOINTS) f[j].matrixWorld.decompose(jp[j], jq[j], W.s);
    const {inv, tmp, d} = W;
    for (const i of MODEL.need) {                         // the bones with a joint of their own, or one below them
      const b = MODEL.bones[i], bone = bd.bones[i], pq = b.parent < 0 ? W.gq : bd.q[b.parent], pp = b.parent < 0 ? W.gp : bd.p[b.parent];
      const m = MAP[b.name], q = bd.q[i], p = bd.p[i];
      // where it turns: its joint's turn times its offset; else as in the bind pose under its parent
      if (m) {
        const j = m[0];
        if (Array.isArray(j)) q.copy(jq[j[0]]).slerp(jq[j[1]], j[2]); else q.copy(jq[j]);
        q.multiply(MODEL.OFF[b.name]);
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
      } else p.copy(MODEL.bt[i]).multiplyScalar(k).applyQuaternion(pq).add(pp);
      inv.copy(pq).invert();
      bone.quaternion.copy(inv).multiply(q);
      bone.position.copy(p).sub(pp).applyQuaternion(inv).divideScalar(k);
    }
  }

  return {init, rig, ik2, solve, stand, gait, bowl, bowlerAt, fitBowler, batter, throwArm, L, KIND, model, dress, wear, grip, headGroup};
})();
if (typeof module !== 'undefined') module.exports = B3BODY;
