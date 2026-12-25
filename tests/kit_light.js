// Every triangle drawn of the match kit has a direction to be lit from, on the full kit and on the lighter one for the
// middle distance: without one the disc on the helmets and the soles of the boots shone pure white on some screens.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ui = path.join(process.argv[2] || path.join(__dirname, '..', 'webui')), read = n => fs.readFileSync(path.join(ui, n), 'utf8');
const kits = path.join(__dirname, '..', 'webui');
const bytes = n => { const b = fs.readFileSync(path.join(kits, n)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };

(async () => {
  const T = await import('../webui/vendor/three/three.module.js');
  const B3BODY = {fitGear: (f, g) => g, cullRound() {}};
  const PRO = vm.runInNewContext(read('b3pro.js') + '\n;B3PRO', {B3BODY, TextDecoder, console, DataView, Uint8Array, Uint16Array, Int8Array, Int16Array, Float32Array});
  PRO.load(T, bytes('athletes.bin'), bytes('match-kit.bin'));

  const src = read('bat3d.js').replace(/\r\n/g, '\n'), from = src.indexOf('  const reducedTo ='), to = src.indexOf('\n  }\n', from) + 5;
  assert(from > 0 && to > from, 'reducedGear not found');
  const lighter = new Function('T', src.slice(from, to) + '\nreturn reducedGear;')(T);

  const f = {trim: [], faceRole: 'bat', body: {mesh: {skeleton: new T.Skeleton([])}}}, home = new T.Object3D();
  for (const n of ['uniform', 'helmet', 'cap', 'pad']) PRO.trim(f, n, home);
  f.faceRole = 'bowl'; PRO.trim(f, 'uniform', home);

  const unlit = g => {
    const p = g.attributes.position, n = g.attributes.normal, ix = g.index, a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
    let bad = 0;
    for (let i = 0; i < ix.count; i += 3) {
      const t = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)];
      if (t.every(v => Math.hypot(n.getX(v), n.getY(v), n.getZ(v)) > 0.5)) continue;
      a.fromBufferAttribute(p, t[0]); b.fromBufferAttribute(p, t[1]).sub(a); c.fromBufferAttribute(p, t[2]).sub(a);
      if (b.cross(c).length() > 1e-10) bad++;
    }
    return bad;
  };
  const drawn = f.trim.map(o => [unlit(o.geometry), unlit(lighter(o.geometry, true)), unlit(lighter(o.geometry, false))]);
  assert(f.trim[1].geometry.index.count > lighter(f.trim[1].geometry, true).index.count, 'the lighter helmet is not lighter');
  assert.deepStrictEqual(drawn, drawn.map(() => [0, 0, 0]), 'triangles with no direction: ' + JSON.stringify(drawn));
  console.log('kit light ok');
})().catch(e => { console.error(e.message); process.exit(1); });
