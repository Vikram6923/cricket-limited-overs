// B3ARMS (webui/b3arms.js) under node: the arms end up outside the trunk, smoothly, with the hands where they were
const A = require('../webui/b3arms.js');
const L = {upper: 0.29, fore: 0.27, shY: 0.48, shW: 0.2};
const pose = (x, y, z) => ({hip: [0, 0.9, 0], turn: 0, lean: 0.1, roll: 0, headYaw: 0, hands: {L: [x, y, z], R: [x - 0.03, y - 0.1, z + 0.02]},
  poles: {L: [0.5, -0.2, -1], R: [-0.5, -0.2, -1]}, blade: null});
const say = (ok, what) => { if (!ok) { console.error('FAIL ' + what); process.exitCode = 1; } };
say(A.inTrunk(0, 0.3, 0, 0.04) > 0.1, 'the middle of the chest is inside');
say(A.inTrunk(0.4, 0.3, 0, 0.04) === 0, 'beside him is outside');
say(A.solve({...pose(0, 0, 0), hands: {L: [0.45, 1.1, 0.2], R: [-0.45, 1.1, 0.2]}}, L) === null, 'arms held out wide are left alone');
let n = 0;
for (const x of [-0.25, -0.1, 0, 0.1, 0.25]) for (const y of [1.0, 1.08, 1.15]) for (const z of [0.12, 0.18, 0.25]) {
  const r = A.solve(pose(x, y, z), L);
  if (!r) continue;
  n++;
  say([...r.v, ...r.poles.L, ...r.poles.R].every(Number.isFinite), `finite at ${x} ${y} ${z}`);
  say(r.left < 4, `clear at ${x} ${y} ${z}: ${r.left.toFixed(1)}`);
}
say(n > 12, 'close hands need moving: ' + n);
// carrying on from the last frame it never moves faster than a man can
let v = new Float64Array(7);
for (let i = 0; i < 60; i++) {
  const r = A.solve(pose(0.3 - i * 0.01, 1.1, 0.16), L, v, 1 / 60), w = r ? r.v : new Float64Array(7);
  say(Math.abs(w[0] - v[0]) < 0.03 && Math.abs(w[2] - v[2]) < 0.13, 'no jump at frame ' + i);
  v = w;
}
if (!process.exitCode) console.log('ok');
