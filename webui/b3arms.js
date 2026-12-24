/* Keeps a player's arms out of his own body. The poses put the hands where the bat (or the ball) is and the trunk
   where the stroke wants it; with the hands close in, that ran the forearms through the chest, the elbows through the
   shirt and the gloves into the helmet. Here the hands stay exactly where they are and everything else gives way a
   little: the hips step off, the trunk turns, leans or bends, the elbows swing round the line from shoulder to hand.

   It is a small least-squares problem (seven numbers; damped Gauss-Newton, a fixed number of rounds from the pose as
   asked for, so the answer changes smoothly as the pose does): how deep each part of the arms is in the trunk, the
   helmet, or the blade in the trunk, against how far each number is moved. Lengths in metres in the figure's frame,
   the spine's frame being the trunk's (y up the back, +x his left, +z forward). Plain numbers, so it runs under node. */
const B3ARMS = (() => {
  // the trunk of the body file (webui/b3model.bin) with a shirt on, as ellipses up the spine: height, half the width,
  // half the depth, how far the middle is in front of the spine
  const TRUNK = [[-0.08, 0.12, 0.12, 0.03], [0.02, 0.178, 0.135, 0.028], [0.2, 0.18, 0.141, 0.018], [0.36, 0.188, 0.142, 0.016],
    [0.44, 0.19, 0.125, 0.008], [0.5, 0.15, 0.085, -0.004], [0.56, 0.08, 0.045, -0.012]];
  const HEAD = [0, -0.05, 0.06], HEAD_R = 0.135;                       // the helmet, from the head's joint
  // points of an arm: 0 = upper arm, 1 = forearm; how far down it; its radius (glove and cuff at the end)
  const ARM = [[0, 0.62, 0.05], [0, 0.82, 0.048], [1, 0.0, 0.046], [1, 0.25, 0.046], [1, 0.5, 0.042], [1, 0.75, 0.042], [1, 1, 0.05]];
  const BLADE = [0.24, 0.36, 0.48, 0.6, 0.72];
  const N = 7, ROUNDS = 6, STEP = 1e-3;
  const FREE = [0.13, 0.13, 0.55, 0.3, 0.28, 0.9, 0.9];               // what a movement of cost 1 is: hips x, z (m), turn, lean, bend, elbows
  const MOST = [0.26, 0.26, 1.0, 0.5, 0.45, 2.0, 2.0];
  const RATE = [1.6, 1.6, 7, 4, 4, 16, 16];                           // a second
  const PER = 2 * ARM.length + 2;                                       // the numbers each arm gives
  // worked on in place: this runs on every frame of a shot
  const res = new Float64Array(64), r0 = new Float64Array(64), J = new Float64Array(64 * N), A = new Float64Array(N * (N + 1)), w = new Float64Array(N), dv = new Float64Array(N);
  const hyp = (x, y, z = 0) => Math.sqrt(x * x + y * y + z * z), clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

  /* how deep a ball of radius r at a point (spine frame) is in the trunk */
  function inTrunk(x, y, z, r) {
    if (y < TRUNK[0][0] - r || y > TRUNK[TRUNK.length - 1][0] + r) return 0;
    let i = 0;
    while (i < TRUNK.length - 2 && y > TRUNK[i + 1][0]) i++;
    const A = TRUNK[i], B = TRUNK[i + 1], k = clamp((y - A[0]) / (B[0] - A[0]), 0, 1);
    const a = A[1] + (B[1] - A[1]) * k + r, b = A[2] + (B[2] - A[2]) * k + r, c = A[3] + (B[3] - A[3]) * k;
    const e = hyp(x / a, (z - c) / b);
    if (e >= 1) return 0;
    // over the ends it eases off, so a hand coming over the shoulder is not thrown off it
    const end = Math.min(1, (y - TRUNK[0][0] + r) / 0.06, (TRUNK[TRUNK.length - 1][0] + r - y) / 0.06);
    return (1 - e) * (hyp(x, z - c) > 1e-6 ? Math.min(a, hyp(x, z - c) / Math.max(e, 1e-6)) : b) * Math.max(0, end);
  }

  /* p: hip [x, y, z], turn (pelvis and spine together), lean, roll; hands {L, R} [x, y, z] in the figure's frame;
     poles {L, R} the elbows' way in the spine's frame; head: the head's yaw and nod; blade: {at, dir} or null;
     hipY(x, z): the highest the hips can be there; L: B3BODY's lengths. from: the last frame's seven numbers and dt the
     time since (s), so he carries on the same way out and no faster than a man moves. Returns the seven numbers, or
     null if he is clear. */
  function solve(p, L, from, dt) {
    const out = {L: null, R: null};
    // only: just this elbow has moved, so of the other arm and the blade nothing is worked out again
    function at(v, keep, only) {
      let n = 0;
      const hx = p.hip[0] + v[0], hz = p.hip[2] + v[1], hy = Math.min(p.hip[1], p.hipY ? p.hipY(hx, hz) : p.hip[1]);
      const cy = Math.cos(p.turn + v[2]), sy = Math.sin(p.turn + v[2]), cx = Math.cos(p.lean + v[3]), sx = Math.sin(p.lean + v[3]);
      const cz = Math.cos(p.roll + v[4]), sz = Math.sin(p.roll + v[4]);
      // the spine's axes in the figure's frame: Ry Rx Rz, as three.js's 'YXZ'
      const m00 = cy * cz + sy * sx * sz, m01 = -cy * sz + sy * sx * cz, m02 = sy * cx;
      const m10 = cx * sz, m11 = cx * cz, m12 = -sx;
      const m20 = -sy * cz + cy * sx * sz, m21 = sy * sz + cy * sx * cz, m22 = cy * cx;
      const ch = Math.cos(p.headYaw || 0), shh = Math.sin(p.headYaw || 0);
      const hdx = HEAD[0] * ch + HEAD[2] * shh, hdy = 0.72 + HEAD[1], hdz = HEAD[2] * ch - HEAD[0] * shh;
      for (let a = 0; a < 2; a++) {
        const s = a ? 'R' : 'L', side = a ? -1 : 1, ip = 5 + a;
        if (only && only !== ip) { n += PER; continue; }
        const H = p.hands[s], X = H[0] - hx, Y = H[1] - hy, Z = H[2] - hz, sxx = side * L.shW, syy = L.shY;
        let dx = m00 * X + m10 * Y + m20 * Z - sxx, dy = m01 * X + m11 * Y + m21 * Z - syy, dz = m02 * X + m12 * Y + m22 * Z;
        const d0 = Math.max(1e-6, hyp(dx, dy, dz)), l1 = L.upper, l2 = L.fore, d = clamp(d0, 0.05, l1 + l2 - 1e-4);
        dx /= d0; dy /= d0; dz /= d0;
        // the elbow: the pole made square to the line, turned about it
        const q = p.poles[s], dot = q[0] * dx + q[1] * dy + q[2] * dz;
        let ux = q[0] - dot * dx, uy = q[1] - dot * dy, uz = q[2] - dot * dz;
        const ul = hyp(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
        const wx = dy * uz - dz * uy, wy = dz * ux - dx * uz, wz = dx * uy - dy * ux, c = Math.cos(v[ip]), sn = Math.sin(v[ip]);
        const ex = ux * c + wx * sn, ey = uy * c + wy * sn, ez = uz * c + wz * sn;
        if (keep) out[s] = [ex, ey, ez];
        const ca = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), sa = Math.sqrt(1 - ca * ca);
        const bx = sxx + l1 * (dx * ca + ex * sa), by = syy + l1 * (dy * ca + ey * sa), bz = l1 * (dz * ca + ez * sa);
        const gx = sxx + dx * d, gy = syy + dy * d, gz = dz * d;
        for (let i = 0; i < ARM.length; i++) {
          const part = ARM[i][0], k = ARM[i][1], r = ARM[i][2];
          const x = part ? bx + (gx - bx) * k : sxx + (bx - sxx) * k, y = part ? by + (gy - by) * k : syy + (by - syy) * k, z = part ? bz + (gz - bz) * k : bz * k;
          res[n++] = inTrunk(x, y, z, r) / 0.012;
          res[n++] = part ? Math.max(0, HEAD_R + r - hyp(x - hdx, y - hdy, z - hdz)) / 0.016 : 0;
        }
        // the hand still reached, and the arm not folded shut
        res[n++] = Math.max(0, d0 - (l1 + l2 - 0.012)) / 0.008;
        res[n++] = Math.max(0, 0.17 - d0) / 0.03;
      }
      if (p.blade) for (let i = 0; i < BLADE.length; i++) {
        if (only) { n++; continue; }
        const s = BLADE[i], X = p.blade.at[0] + p.blade.dir[0] * s - hx, Y = p.blade.at[1] + p.blade.dir[1] * s - hy, Z = p.blade.at[2] + p.blade.dir[2] * s - hz;
        res[n++] = inTrunk(m00 * X + m10 * Y + m20 * Z, m01 * X + m11 * Y + m21 * Z, m02 * X + m12 * Y + m22 * Z, 0.03) / 0.02;
      }
      const hard = n;
      for (let i = 0; i < N; i++) res[n++] = v[i] / FREE[i];
      let sum = 0, bad = 0;
      for (let i = 0; i < n; i++) { sum += res[i] * res[i]; if (i < hard) bad = Math.max(bad, res[i]); }
      at.n = n; at.bad = bad;
      return sum;
    }
    let v = from ? Float64Array.from(from) : new Float64Array(N), cost = at(v);
    if (at.bad <= 0 && !(from && from.some(x => Math.abs(x) > 1e-4))) return null;
    let damp = 0.3;
    const rounds = from && from.some(x => x) ? 3 : ROUNDS;             // carrying on, he is nearly there already
    for (let it = 0; it < rounds; it++) {
      cost = at(v); const n = at.n; r0.set(res);
      for (let j = 0; j < N; j++) {
        if (j >= 5) res.set(r0);                                       // (an elbow leaves the rest as it was)
        w.set(v); w[j] += STEP; at(w, false, j >= 5 ? j : 0);
        for (let i = 0; i < n; i++) J[i * N + j] = (res[i] - r0[i]) / STEP;
      }
      for (let a = 0; a < N; a++) {
        for (let b = 0; b < N; b++) { let s = 0; for (let i = 0; i < n; i++) s += J[i * N + a] * J[i * N + b]; A[a * (N + 1) + b] = s; }
        let s = 0; for (let i = 0; i < n; i++) s += J[i * N + a] * r0[i];
        A[a * (N + 1) + N] = -s; A[a * (N + 1) + a] *= 1 + damp;
      }
      // Gauss elimination (the matrix is positive: the costs of moving are on its diagonal)
      for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) {
        const f = A[b * (N + 1) + a] / A[a * (N + 1) + a];
        for (let c = a; c <= N; c++) A[b * (N + 1) + c] -= f * A[a * (N + 1) + c];
      }
      for (let a = N - 1; a >= 0; a--) { let s = A[a * (N + 1) + N]; for (let c = a + 1; c < N; c++) s -= A[a * (N + 1) + c] * dv[c]; dv[a] = s / A[a * (N + 1) + a]; }
      let k = 1;
      for (let a = 0; a < N; a++) k = Math.min(k, 0.6 * FREE[a] / Math.max(1e-9, Math.abs(dv[a])));
      for (let a = 0; a < N; a++) v[a] = clamp(v[a] + k * dv[a], -MOST[a], MOST[a]);
    }
    if (from) for (let a = 0; a < N; a++) v[a] = from[a] + clamp(v[a] - from[a], -RATE[a] * dt, RATE[a] * dt);
    cost = at(v, true);
    return {v, poles: {L: out.L, R: out.R}, left: at.bad};
  }
  return {solve, inTrunk, TRUNK};
})();
if (typeof module !== 'undefined') module.exports = B3ARMS;
