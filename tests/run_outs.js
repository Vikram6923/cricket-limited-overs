'use strict';
// Plans run-outs and ordinary runs with the page's own routine (webui/bat3d.js: plan), without a browser, and
// checks that a fielder never stands about with the ball. Run by tests/test_run_outs.py.
const fs = require('node:fs'), vm = require('node:vm');
const read = f => fs.readFileSync('webui/' + f, 'utf8');
(async () => {
  const T = await import('../webui/vendor/three/three.module.js');
  globalThis.location = {search: ''};           // (in this context: a separate one is ten times slower)
  for (const f of ['ballphys', 'hawkeye_data', 'hawkeye', 'b3shots', 'b3capture', 'b3ball', 'b3paint', 'b3body', 'b3flow'])
    vm.runInThisContext(read(f + '.js'), {filename: f + '.js'});
  const src = read('bat3d.js'), end = src.lastIndexOf('  return {supported,');
  const {B, BP, G} = vm.runInThisContext('var B3SHOW = {moments: () => []}, HL = {idle() {}};\n' + src.slice(0, end) +
    'return {bind(three, state) {T = three; S = state;}, plan}; })();\n({B: B3BODY, BP, G: BAT3D})', {filename: 'bat3d.js'});
  B.init(T); B.moves(JSON.parse(read('b3moves.json')), null);
  const man = (name, x, z, prof = {}, more = {}) => {
    const fig = B.rig(); fig.g.position.set(x, 0, z);
    return {name, who: name, fig, prof: {...BP.FIELDER, thr: 27, ...prof}, home: new T.Vector3(x, 0, z), ...more};
  };
  const rows = [], byes = [];
  // an ordinary field: x to the off side of a right-hander, z back past the striker's stumps
  const FIELD = [['near slip', 1.8, 2.1, 1], ['point', 24, -4], ['cover', 22, -17], ['mid off', 9, -31], ['mid on', -9, -31],
    ['midwicket', -24, -15], ['deep square', -58, -4, 0, 1], ['long on', -26, -68, 0, 1], ['third man', 30, 46, 0, 1]];
  for (const spin of [true, false]) for (const hand of [1, -1]) {
    const S = {q: {nets: false}, tvm: null, tcEff: 0.6, shotsOn: false, reduced: true,
      d: {hand, spin, tc: 0.6, seed: 5, path: [], ground: BP.ground ? {decel: BP.ROLL_DECEL} : {}},
      shot: {angle: 0, q: 0.6, intent: 'ground', contact: 'middle', meet: {cls: 'middle'}},
      contact: {p: [0.1 * hand, 0.4, -0.85], v: [0, -0.7, spin ? 16 : 29]},
      field: FIELD.map(([n, x, z, close, deep]) => man(n, x * hand, z, deep ? {react: 0.27} : {}, {close: !!close, deep: !!deep})),
      figs: {bat: B.rig(), ns: B.rig(), bowl: null, keep: null}, near: {}, far: {}};
    S.figs.bat.g.position.set(-0.5 * hand, 0, -1.2); S.figs.ns.g.position.set(-0.9, 0, -18.7);
    S.bowlerF = man('bowler', -0.8, -16.5, {react: 0.3});
    S.keeperF = man('keeper', 0.1, spin ? 0.9 : 12, {react: 0.2, dive: 2.3});
    S.figs.bowl = S.bowlerF.fig; S.figs.keep = S.keeperF.fig;
    S.keeper = new T.Vector3(0.1, 0.6, spin ? 0.6 : 11.7);
    G.bind(T, S);
    for (let a = -170; a < 180; a += 35) for (const ran of [0, 1, 2, 3]) for (const out of ['striker', 'non_striker', null]) {
      if (out ? ran === 3 : !ran) continue;
      S.shot.angle = a;
      const p = G.plan(out ? {runs: ran, ran, wicket: 'run_out', out_end: out} : {runs: ran, ran});
      const m = p.moves.find(x => x.pickT !== undefined && x.throwT !== undefined);
      rows.push({spin, hand, a, ran, out, fallback: p.fallback || null, hold: m ? m.throwT - m.pickT : null, pick: m ? m.pickT : null});
    }
    S.shot = {angle: 0, q: -0.6, intent: 'ground', contact: 'miss'};
    for (const e of [{extra: 'b', extra_runs: 4, ran: 0}, {extra: 'lb', extra_runs: 4, ran: 0}, {extra: 'b', extra_runs: 1, ran: 1},
      {extra: 'nb', extra_runs: 5, byes: 4, bye_kind: 'b', ran: 0}, {extra: 'nb', extra_runs: 3, byes: 2, bye_kind: 'lb', ran: 2}]) {
      const p = G.plan({runs: 0, ...e});
      byes.push({...e, label: p.label, away: Math.max(...p.path.map(x => BP.flat(x.p, S.contact.p)))});
    }
  }
  process.stdout.write(JSON.stringify({rows, byes}));
})().catch(e => { console.error(e); process.exit(1); });
