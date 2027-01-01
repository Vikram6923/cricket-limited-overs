'use strict';
// The cutaways between balls (webui/b3breaks.js) borrow the players on the field. Play each one through, in the
// order a match might, and see that the field is given back as it was and the next ball can start from it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync('webui/' + file + '.js', 'utf8');
(async () => {
  const T = await import('../webui/vendor/three/three.module.js');
  const clips = JSON.parse(fs.readFileSync('webui/b3moves.json', 'utf8'));
  const B3BODY = vm.runInNewContext(read('b3body') + '\nB3BODY', {console});
  const pen = new Proxy({}, {get: () => () => pen, set: () => true}), document = {createElement: () => ({getContext: () => pen})};
  const BP = {CENTRE_Z: -10.06}, B3BALL = {rng: () => { let n = 1; return () => (n = n * 16807 % 2147483647) / 2147483647; }};
  const B3RAIN = vm.runInNewContext(read('b3rain') + '\nB3RAIN', {B3BALL, BP, document});
  const B3BREAKS = vm.runInNewContext(read('b3breaks') + '\nB3BREAKS', {B3BODY, B3RAIN, BP, document});
  B3BODY.init(T); B3BODY.moves(clips);
  const man = (x, z) => { const f = B3BODY.rig(); f.g.position.set(x, 0, z); f.g.rotation.y = x; f.moving = false; return f; };
  const figs = {bat: man(-.3, -1), ns: man(1, -18.5), ump: man(0, -22), bowl: man(.6, -24), keep: man(0, 3)};
  const field = Array.from({length: 9}, (_, i) => ({who: 'Fielder ' + i, close: i === 0, fig: figs['f_' + i] = man(5 * i - 20, -30 + i)}));
  const bails = [{visible: false}, {visible: false}];
  let whole = true;
  const S = {figs, field, bowlD: {arm: 1}, camera: new T.PerspectiveCamera(40, 16 / 9), scene: new T.Scene(), bat: {}, nsBat: {},
    near: {bails, intact(on) { whole = on; for (const b of bails) b.visible = !on; }},
    q: {striker: {name: 'Sharma'}, non_striker: {name: 'Gill', hand: 'left'}, bowler: {name: 'Starc'}, state: {batting: 'India', bowling: 'Australia'}}};
  S.sheet = B3RAIN.sheet(T, S.scene, BP.CENTRE_Z);
  for (const f of Object.values(figs)) S.scene.add(f.g);
  const where = () => Object.entries(figs).map(([k, f]) => [k, f.g.position.toArray(), f.g.rotation.y, f.moving]);
  const before = where(), kit = {extra: () => { const f = man(0, 0); S.scene.add(f.g); return f; }, carry(f, bat) { kit.carried.add(bat); }, ball(p) { kit.at = p.clone(); }};
  const cues = [['lunch'], ['tea'], ['stumps'], ['light'], ['injury', 'Head (Australia) is hurt and will take no further part'],
    ['injury', 'Gill (India) is hurt and will take no further part'], ['retired_hurt', 'Gill retires hurt on 17 (22b)'],
    ['replacement', 'Smith comes into the Australia side for Marsh, who is hurt'], ['replacement', 'Fielder 3 comes into the Australia side for Marsh, who is hurt'],
    ['impact', 'Sharma replaces Singh'], ['impact', 'Starc replaces Abbott', true], ['new_ball', 'New ball taken'],
    ['innings', 'Australia 327'], ['washout', 'No play, rain'], ['rain']];
  const seen = {};
  for (const [kind, detail = '', fielding = false] of cues) {
    kit.carried = new Set(); kit.at = null;
    S.interval = {kind};
    const scene = B3BREAKS.stage(T, S, kind, {kind, detail, fielding}, kit);
    assert.ok(scene && scene.crew.size, kind);
    seen[kind + detail] = scene;
    for (let t = 0, all = kind === 'rain' ? 6 : 4.5; t <= all; t += .1) {
      scene.step(t ? .1 : 0, t, t / all);
      const c = S.camera.position.toArray().concat(S.camera.fov);
      assert.ok(c.every(Number.isFinite) && c[1] > .3, kind + ' camera');
      for (const f of scene.crew) {
        assert.ok(f.g.position.toArray().every(Number.isFinite), kind);
        for (const j of ['pelvis', 'spine', 'head', 'hL', 'hR']) assert.ok(f[j].quaternion.toArray().every(Number.isFinite), kind + ' ' + j);
        // nobody stands where the camera is, nor inside another
        assert.ok(f.g.position.distanceTo(S.camera.position.clone().setY(0)) > 1, kind + ': in the lens');
      }
      const men = [...scene.crew];
      men.forEach((a, i) => men.slice(i + 1).forEach(b => assert.ok(a.g.position.distanceTo(b.g.position) > .45, kind + ': one in another')));
    }
    assert.equal(whole, kind !== 'stumps', kind);
    scene.end();
    assert.deepEqual(where(), before, kind + ': not put back');
    assert.deepEqual([whole, bails[0].visible], [true, false], kind + ': the bails');
    // the next ball eases each man on from the pose he was left in
    for (const f of Object.values(figs)) f.didFrom = B3BODY.keepPose(f, f.didFrom);
  }
  const crew = k => seen[k].crew;
  // the man named is the man shown, when he is on the field; a batter who is hurt is a batter
  assert.ok(crew('impactSharma replaces Singh').has(figs.bat));
  assert.ok(crew('impactStarc replaces Abbott').has(figs.bowl));
  assert.ok(crew('replacementFielder 3 comes into the Australia side for Marsh, who is hurt').has(figs.f_3));
  assert.ok(crew('injuryGill (India) is hurt and will take no further part').has(figs.ns));
  assert.ok(!crew('injuryHead (Australia) is hurt and will take no further part').has(figs.ns));
  // the rain delay leaves the whole pitch under the sheet, laid flat; men and crew are in the picture together
  assert.ok(S.sheet.front === B3RAIN.LENGTH && B3RAIN.LENGTH > 22 && 2 * B3RAIN.HALF > 3.66);
  assert.ok(seen.rain.crew.has(figs.bowl) && seen.rain.crew.has(figs.ump) && seen.rain.crew.size > 12);
  assert.equal(B3BREAKS.stage(T, S, 'nothing', {}, kit), null);
  // each break the engine reports has a scene or its own view, and a caption
  const source = read('bat3d'), names = source.slice(source.indexOf('const intervals={'), source.indexOf('};', source.indexOf('const intervals={')));
  for (const k of ['lunch', 'tea', 'stumps', 'light', 'washout', 'injury', 'retired_hurt', 'replacement', 'impact', 'new_ball', 'innings'])
    assert.ok(names.includes(k + ':'), k);
  console.log('Every break is played by the men on the field, who go back to their places');
})().catch(e => { console.error(e); process.exit(1); });
