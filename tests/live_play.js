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
  cancelAnimationFrame:noop, clearTimeout, idle:noop, loop:noop, SND:{ambient:noop, wake:noop}, TALK:{stop:noop},
  batPose:noop, people:noop, relW:()=>.12, relStep:noop, bowlLens:noop,
  bowlBall:(ball, o)=>{ made.push(o); return {speed:118.4}; }, makeDelivery:()=>d, levelOf:()=>1, confK:()=>1,
  B3BALL:{...B, bowledRecord:(ball, bowled)=>bowled},
  letGo:()=>{ env.settleBall(); S.d = S.settled.d; S.bowled = S.settled.bowled; }};
const made = [], sent = [];
S.aim = {y:6, line:0, kind:'stock'}; S.onBall = ball => sent.push(ball);
vm.runInNewContext(['release','settleBall','tick','hud','visibility','seamAt'].map(routine).join('\n'), env);
for (const hz of [30,60,120]) {
  S.d = {speed:143 / 3.6};
  S.bowled = S.settled = S.relTap = null; made.length = sent.length = 0;
  S.flow.go('ready'); S.flow.go('runup');
  for (let i = 1; i < 1.65 * hz; ++i) env.tick(1/hz, 1000 + i * 1000/hz);
  // A 50+ ms gap after the last frame must not change the event's grade.
  env.release(2700);
  assert.equal(S.relTap, 0);
  // The tap settles and sends the ball, while he still has it in his hand.
  assert.equal(S.st, 'runup');
  assert.equal(sent.length, 1);
  env.release(2900);
  assert.equal(S.relTap, 0);
  env.tick(1/hz, 3000);
  assert.equal(S.st, 'flight');
  assert.equal(nodes['.b3-speed'].textContent, '118 km/h');
  assert.equal(F.speedKmh(S.d), S.bowled.speed);
  // Letting go shows that same ball: made once, sent once.
  assert.equal(made.length, 1);
  assert.equal(made[0].e, 0);
  assert.equal(sent.length, 1);
}
// The 2D highlights are off until the person turns them on, and his choice is kept.
for (const [kept, want] of [[null, 'off'], ['all', 'all'], ['key', 'key']]) {
  const HL = vm.runInNewContext(read('highlight') + '\nHL', {localStorage:{getItem:() => kept}, HK:{}, BP});
  assert.equal(HL.level(), want);
}
// No tap: the ball is made and sent as it leaves his hand.
S.bowled = S.settled = S.relTap = null; made.length = sent.length = 0;
env.letGo();
assert.equal(made[0].e, null);
assert.equal(sent.length, 1);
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
  let unmounted = 0, polls = 0, replayed = 0, offered = 0, landed, finish;
  const ctx = {CAP, toast:noop, HL:{idle:noop}, poll:()=>polls++, nextBall:noop, qBall:()=>offered++,
    $:()=>({classList:{remove:noop}}), capRender:s=>{landed = s;},
    BAT3D:{unmount:()=>unmounted++, result:(e,done)=>{
      assert.equal(e.n,7); replayed++; finish = done;
    }}};
  vm.runInNewContext('let B3_FAILED = false;\n' +
    captain.slice(captain.indexOf('function pitchLost('),captain.indexOf('function b3Ready(')) +
    captain.slice(captain.indexOf('function b3Known('),captain.indexOf('/* bowl the ball in 3D')) +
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
  // the result known at contact, the next question still on its way: seen first, then waited for, and not replayed
  const told = CAP.b3 = {q:ball,st:'wait'};
  landed = null;
  ctx.b3Show(told,event);
  assert.equal(replayed,2);
  finish(); assert.equal(polls,1); assert.equal(landed,null); assert.equal(told.st,'done');
  CAP.answered = 4; CAP.sentAt = 0;
  assert.equal(reply(4),true);                         // an old poll: passed over
  const next = {id:5,match_key:q.match_key,since:[{...event,shot:{}}]};
  assert.equal(ctx.b3Intercept({captain:{pending:next}},next),false);
  assert.equal(next.since.length,0); assert.equal(CAP.b3,null);
  // the next question comes while it is shown; or the answer never reached the server: he is asked again
  CAP.b3 = {q:ball,st:'wait'}; ctx.b3Show(CAP.b3,event); reply(5); finish();
  assert.equal(landed.captain.pending.id,5); assert.equal(CAP.b3,null);
  CAP.b3 = {q:ball,st:'wait'}; ctx.b3Show(CAP.b3,event); finish();
  CAP.answered = 3; assert.equal(reply(4),false); assert.equal(CAP.b3,null);
  assert.equal(CAP.qid,null); CAP.qid = 4; unmounted = 0;
  // the shot's key and the timing's step, as engine/match.py (ready_key) and ballmodel.py (q_step) have them
  const ready = {base:{n:7,runs:0}, balls:[{runs:1},{runs:4},{runs:6},{extra:'w'},{wicket:'stumped'}],
    of:{wide:3,'loft|middle||':Array.from({length:41},(_,i)=>i<35?0:i<40?1:2),'ground|miss|out|':4,'leave|||0':{0:0,24:1}}};
  const known = a => ctx.b3Known({ready},{wide:false,...a});
  assert.equal(known({intent:'loft',contact:'middle',feet:'out',q:.724}).runs,1);
  assert.equal(known({intent:'loft',contact:'middle',feet:'in',q:.725}).runs,4);
  assert.equal(known({intent:'loft',contact:'middle',q:1}).runs,6);
  assert.equal(known({intent:'ground',contact:'miss',feet:'out',q:0}).wicket,'stumped');
  assert.equal(known({intent:'leave',lbw:false,feet:'in',q:.2}).runs,4);
  assert.equal(known({intent:'leave',lbw:false,q:.2,wide:true}).extra,'w');
  assert.equal(known({intent:'block',contact:'edge',q:0}),null);
  assert.equal(ctx.b3Known({},{wide:false,intent:'leave',q:.2}),null);
  // An interim question must keep the original ball pending. Only the
  // final scorebook event should start playback or advance the captain.
  const referral={id:5,kind:'drs',match_key:ball.match_key,delivery_n:ball.delivery_n};
  let choose, choice;
  ctx.BAT3D.requestReview=(question,send)=>{assert.equal(question,referral);choose=send;};
  ctx.capSend=answer=>{choice=answer;};
  CAP.b3={q:ball,st:'wait'};
  assert.equal(ctx.b3Intercept({captain:{pending:referral}},referral),true);
  assert.equal(CAP.b3.q,ball);
  assert.equal(CAP.b3.st,'wait');
  choose(true,'marginal');
  assert.equal(choice.review,true);
  assert.equal(choice.pad,'marginal');
  reply(6);
  assert.equal(CAP.b3.st,'show');
  finish();
  assert.equal(CAP.b3,null);
  CAP.q=ball;CAP.qid=ball.id;
  CAP.b3 = {q:ball,st:'wait'};
  ctx.pitchLost();
  assert.equal(offered,0); // already sent
  CAP.b3 = {q:ball,st:'bowl'};
  ctx.pitchLost();
  assert.equal(offered,1);
  assert.equal(unmounted,2);
}
// the polling round a 3D ball: a match that ends on it waits for it to be seen; a ball with no result yet is asked
// for quickly, for 1.2 s only (and never faster in a two-player match)
async function polling() {
  const [captain, run] = ['captain','run'].map(f => read(f).replace(/\r\n/g,'\n'));
  let results = 0, wait = null, st = {status:'done'};
  const CAP = {b3:{st:'show'}, sentAt:Date.now()};
  const ctx = {CAP, MD:{played:noop}, Date, PRE:{}, LIVE_AWAY:false, two:false, mpOn:()=>ctx.two, mpPoll:noop, api:async()=>st,
    clearTimeout:noop, setTimeout:(f,ms)=>{wait = ms;}, livePill:noop, showView:noop, capRender:noop,
    seenFlush:async()=>{}, showResults:()=>results++, showError:noop, $:()=>({style:{}})};
  vm.runInNewContext('let POLL_T = null;\n' + captain.slice(captain.indexOf('const b3Waiting ='),captain.indexOf('/* what this shot makes')) +
    run.slice(run.indexOf('async function poll()'),run.indexOf('\n}\n',run.indexOf('async function poll()')) + 3) +
    'globalThis.poll = poll; globalThis.b3Waiting = b3Waiting;',ctx);
  await ctx.poll(); assert.equal(results,0); assert.equal(wait,300);
  CAP.b3.st = 'done'; await ctx.poll(); assert.equal(results,1);
  st = {status:'running', captain:{pending:null}};
  CAP.b3 = {st:'wait'}; await ctx.poll(); assert.equal(wait,15);
  CAP.sentAt = Date.now() - 600; await ctx.poll(); assert.equal(wait,15);
  CAP.sentAt = Date.now() - 1300; await ctx.poll(); assert.equal(wait,200);
  CAP.sentAt = Date.now(); assert.equal(ctx.b3Waiting(),true);
  ctx.two = true; assert.equal(ctx.b3Waiting(),false); ctx.two = false;
  CAP.b3 = null; await ctx.poll(); assert.equal(wait,200);
  st = {status:'running', captain:{pending:{id:1}}}; await ctx.poll(); assert.equal(wait,700);
}
async function retry() {
  const src = read('app');
  let attempts = 0;
  const button = {}, hero = {querySelector:()=>button};
  const MD = vm.runInNewContext(read('matchday') + '\nMD', {document:{title:''}});
  const context = {MD, esc:String, $:()=>hero, init:async()=>{
    if (++attempts === 1) throw Error('offline');
  }};
  vm.runInNewContext(src.slice(src.indexOf('async function startUI()'),src.lastIndexOf('startUI();')),context);
  await context.startUI();
  assert.match(hero.innerHTML,/Retry/);
  button.onclick();
  assert.match(hero.innerHTML,/md-ball.*Loading teams/s);
  assert.equal(attempts,2);
}
responses();
Promise.all([seam(),retry(),polling()]).catch(err => { console.error(err); process.exitCode = 1; });
