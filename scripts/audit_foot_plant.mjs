// Measure the steady running pose at fixed pitch distances, with no prior frames.
import fs from 'node:fs';
import vm from 'node:vm';
import * as T from '../webui/vendor/three/three.module.js';

const root = new URL('../webui/', import.meta.url);
const source = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8') : fs.readFileSync(new URL('b3body.js', root), 'utf8');
const B = vm.runInNewContext(source + '\nB3BODY', {console});
B.init(T);
B.moves(JSON.parse(fs.readFileSync(new URL('b3moves.json', root), 'utf8')), null);

function sample(short, scale, heading) {
  const f = B.rig(), ankles = [f.ankleL, f.ankleR];
  f.g.scale.setScalar(scale);
  f.g.rotation.y = heading;
  const forward = new T.Vector3(Math.sin(heading), 0, Math.cos(heading));
  const feetAt = distance => {
    f.g.position.copy(forward).multiplyScalar(distance);
    B.fieldRun(f, distance / 6, distance, 2, false, short);
    return ankles.map(ankle => ankle.getWorldPosition(new T.Vector3()));
  };
  const drift = [], heights = [], step = .02;
  const low = (short ? .091 : .107) * scale;
  let previous = feetAt(3);
  for (let i = 1; i <= 500; i++) {
    const feet = feetAt(3 + i * step);
    for (let j = 0; j < feet.length; j++) {
      heights.push(feet[j].y);
      if (Math.max(feet[j].y, previous[j].y) <= low) {
        drift.push(Math.hypot(feet[j].x - previous[j].x, feet[j].z - previous[j].z) / step);
      }
    }
    previous = feet;
  }
  drift.sort((a,b) => a-b);
  const original = feetAt(6.2);
  feetAt(9.4);
  const rewind = feetAt(6.2);
  return {short, scale, heading, contacts: drift.length, median: drift[Math.floor(drift.length / 2)],
    p95: drift[Math.ceil(drift.length * .95) - 1], minHeight: Math.min(...heights),
    seek: Math.max(...original.map((foot, i) => foot.distanceTo(rewind[i])))};
}

console.log(JSON.stringify([false, true].flatMap(short => [.94, 1, 1.13].map(scale => sample(short, scale, .72))), null, 2));
