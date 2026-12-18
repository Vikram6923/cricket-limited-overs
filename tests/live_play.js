'use strict';
// Exercise the actual browser routines with small stand-ins for the canvas,
// animation scheduler and DOM. No test hooks are installed in the live game.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync('webui/' + file + '.js', 'utf8');
const load = (file, name) => vm.runInNewContext(read(file) + '\n' + name, {});
const F = require('../webui/b3flow.js');
const BP = load('ballphys', 'BP');
const B = vm.runInNewContext(read('b3ball') + '\nB3BALL', {BP});
const source = read('bat3d');
function routine(name) {
  const start = source.indexOf('  function ' + name + '(');
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf('\n  }', start) + 4);
}
const noop = () => {};
const nodes = {};
const wrap = {querySelector: key => nodes[key] ||= {querySelector:wrap.querySelector, style: {}, classList: {add: noop}}};
const q = {match_key:'match', state:{innings:1}, delivery_n:7, bowler:{name:'Bowler'}, striker:{name:'A'}};
const event = {innings:1, n:7, over:2, ball:1, bowler:'Bowler', batter:'A', extra:'w'};
const d = {speed:118.4 / 3.6, ground:{word:'dry', outfield:'average'}};
const S = {q, wrap, mode:'bowl', st:'runup', runup:2, runStart:1000, ballM:{}, ballSh:{}};
S.flow = F.machine(S);
let now = 2500, aborted = 0;
const env = {S, B3FLOW:F, ...B, document:{hidden:false}, performance:{now:()=>now},
  cancelAnimationFrame:noop, clearTimeout, idle:noop, loop:noop, SND:{ambient:noop, wake:noop},
  batPose:noop, people:noop, relW:()=>.12, relStep:noop,
  letGo:()=>{ S.d = d; S.bowled = {speed:118.4}; }};
vm.runInNewContext(['release','tick','hud','visibility','celebOf','seamAt'].map(routine).join('\n'), env);
for (const hz of [30,60,120]) {
  S.d = {speed:143 / 3.6};
  S.bowled = S.relTap = null;
  S.flow.go('ready'); S.flow.go('runup');
  for (let i = 1; i < 1.65 * hz; ++i) env.tick(1/hz, 1000 + i * 1000/hz);
  // A 50+ ms gap after the last frame must not change the event's grade.
  env.release(2700);
  assert.equal(S.relTap, 0);
  env.release(2900);
  assert.equal(S.relTap, 0);
  env.tick(1/hz, 3000);
  assert.equal(S.st, 'flight');
  assert.equal(nodes['.b3-speed'].textContent, '118 km/h');
  assert.equal(F.speedKmh(S.d), S.bowled.speed);
}
const last = F.completed(q, event, d, {speed:d.speed}, 'Wide');
assert.equal(last.speed, 118.4);
const next = {...q, striker:{name:'B'}, delivery_n:8};
assert.equal(F.previous(last, next).batter, 'A');
for (const changed of [{delivery_n:9}, {delivery_n:0}, {match_key:'other'}, {nets:true}, {state:{innings:2}}])
  assert.equal(F.previous(last, {...next, ...changed}), null);
for (const other of [{n:8}, {innings:2}])
  assert.equal(F.completed(q, {...event,...other}, d, {}), null);
assert.equal(F.completed(q, event, d, null), null);
env.document.hidden = true;
S.ptr = {}; S.waitFrom = 2100;
env.visibility();
assert.equal(S.ptr, null);
now += 20000;
env.document.hidden = false; env.visibility();
assert.equal(S.t0, 23000);
assert.equal(S.runStart, 21000);
assert.equal(S.waitFrom, 22100);
S.waitMax = 60000; S.onAbort = () => aborted++;
env.document.hidden = true; env.visibility();
env.document.hidden = false; env.visibility(); env.visibility();
assert.equal(aborted, 1);
assert.equal(S.st, 'ready');
assert.deepEqual(S.flow.bad, []);
const stats = F.frameStats([...Array(95).fill(16), ...Array(5).fill(36)]);
assert.deepEqual(stats, {frames:100,p50:16,p95:16,worst:36});
assert.deepEqual(F.quality(2,0,{...stats, p95:46}), {level:1,good:0});
assert.equal(F.quality(-1,0,{...stats,p50:40}).level,-1);
assert.equal(F.quality(0,16,stats).level,0);
assert.equal(F.quality(0,17,stats).level,1);
assert.equal(F.quality(3,17,stats).level,3);
assert.equal(F.quality(3,0,{frames:10,p95:80}).level,3);
Object.assign(q.state,{need:2,target:101,wkts:9,balls_left:1});
assert.equal(env.celebOf({runs:1,wicket:'run out'}),null);
assert.equal(env.celebOf({runs:0,wicket:'caught'}).win,'bowl');
assert.equal(env.celebOf({extra:'w',extra_runs:1}),null);
assert.equal(env.celebOf({runs:2}).win,'bat');
q.state.target = null; q.striker.runs = 98;
assert.equal(env.celebOf({runs:4}).mark,100);
for (const spin of [null, [10,-50,2], [-60,0,120]]) {
  for (const vz of [20,30,40]) {
    const args = [[.2,2,-18], [.1,-3,vz]];
    const path = BP.fly(...args,{spin});
    const probe = BP.fly(...args,{spin,firstBounceOnly:true});
    assert.deepEqual(probe,path.find(p => p.ev === 'bounce'));
  }
}
const snd = load('b3sound','SND');
snd.setVolume(37); snd.set(false); assert.equal(snd.volume(),37);
snd.setVolume(-1); assert.equal(snd.volume(),0);
snd.setVolume(120); assert.equal(snd.volume(),100);
async function seam() {
  const T = env.T = await import('../webui/vendor/three/three.module.js');
  const path = [{w:[1,0,0]}], bounce = {t:.5,w:[0,2,0]};
  const rot = new T.Quaternion();
  const at = t => { env.seamAt({path,bounce}, t, rot); return rot.clone(); };
  const expected = new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),.5)
    .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),.5));
  assert.ok(at(.75).equals(expected));
  at(.1); at(.3);
  assert.ok(at(.75).equals(expected));
}

function responses() {
  const captain = read('captain');
  const ball = {...q, id:4, kind:'ball'}, CAP = {q:ball, qid:4};
  let unmounted = 0, replayed = 0, offered = 0, landed, finish;
  const ctx = {CAP, toast:noop, HL:{idle:noop}, nextBall:noop, qBall:()=>offered++,
    $:()=>({classList:{remove:noop}}), capRender:s=>{landed = s;},
    BAT3D:{unmount:()=>unmounted++, result:(e,done)=>{
      assert.equal(e.n,7); replayed++; finish = done;
    }}};
  vm.runInNewContext('let B3_FAILED = false;\n' +
    captain.slice(captain.indexOf('function pitchLost('),captain.indexOf('function b3Ready(')) +
    captain.slice(captain.indexOf('function b3Intercept('),captain.indexOf('/* the XI:')),ctx);
  const reply = id => {
    const pending = {id,match_key:q.match_key,since:[{...event,shot:{},n:6},{...event,bowled:{}}]};
    return ctx.b3Intercept({captain:{pending}},pending);
  };
  CAP.b3 = {q:ball,st:'wait'};
  reply(4); assert.equal(replayed,0);
  reply(5); reply(7); reply(6);
  assert.equal(replayed,1);
  finish();
  assert.equal(landed.captain.pending.id,7);
  assert.equal(landed.captain.pending.since.length,1);
  assert.equal(landed.captain.pending.since[0].n,6);
  CAP.b3 = {q:ball,st:'wait'};
  ctx.pitchLost();
  assert.equal(offered,0); // already sent
  CAP.b3 = {q:ball,st:'bowl'};
  ctx.pitchLost();
  assert.equal(offered,1);
  assert.equal(unmounted,2);
}
async function retry() {
  const src = read('app');
  let attempts = 0;
  const button = {}, hero = {querySelector:()=>button};
  const context = {esc:String, $:()=>hero, init:async()=>{
    if (++attempts === 1) throw Error('offline');
  }};
  vm.runInNewContext(src.slice(src.indexOf('async function startUI()'),src.lastIndexOf('startUI();')),context);
  await context.startUI();
  assert.match(hero.innerHTML,/Retry/);
  button.onclick();
  assert.match(hero.innerHTML,/Loading teams/);
  assert.equal(attempts,2);
}
responses();
Promise.all([seam(),retry()]).catch(err => { console.error(err); process.exitCode = 1; });
