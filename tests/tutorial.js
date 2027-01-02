'use strict';
// The first-visit 3D tutorial (webui/tutorial.js) without a page: when it opens, that each of its balls is a fair one
// to learn on, what each lesson accepts and says, and how a lesson's ball is slowed or held (bat3d.js: lessonTime).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync('webui/' + file + '.js', 'utf8');

const kept = {};
const c = vm.createContext({console, URLSearchParams, location: {search: ''}, document: {addEventListener() {}},
  BAT3D: {supported: () => c.gl}, gl: true, lsGet: k => kept[k] ?? null, lsSet: (k, v) => { kept[k] = v; }, matchMedia: () => ({matches: c.touch}), touch: true});
vm.runInContext(['hawkeye_data', 'hawkeye', 'ballphys', 'b3shots', 'b3ball', 'tutorial'].map(read).join('\n')
  + '\nObject.assign(globalThis, {B3BALL, B3SHOT, LESSONS, TUT_KEY})', c);
const {B3BALL: B, B3SHOT, LESSONS, tutBall, tutRuns, tutJudge, tutWords, tutorialDue} = c;

/* when it opens by itself */
const store = (items = {}) => { const m = new Map(Object.entries(items)); return {getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), key: i => [...m.keys()][i], get length() { return m.size; }}; };
const first = store({'lo.detail': 'simple', other: '1'});
assert.equal(tutorialDue(first, ''), true, 'a first visit (base.js has already stored the detail level)');
assert.equal(first.getItem(c.TUT_KEY), 'open');
first.setItem('lo.tip.home', '0');
assert.equal(tutorialDue(first, ''), true, 'the page was closed in the middle of it');
for (const was of ['done', 'skipped']) assert.equal(tutorialDue(store({[c.TUT_KEY]: was}), ''), false, was);
for (const k of ['lo.tip.home', 'lo.tips.off', 'lo.play3d', 'bat3d.level']) assert.equal(tutorialDue(store({[k]: '1'}), ''), false, 'someone who has been here: ' + k);
assert.equal(tutorialDue(store(), '?join=ABCD'), false, 'a friend’s room comes first');
assert.equal(tutorialDue(null, ''), false, 'storage blocked: it would come back on every visit');
assert.equal(tutorialDue({...store(), setItem() { throw new Error('full'); }}, ''), false);
c.gl = false; assert.equal(tutorialDue(store(), ''), false, 'no WebGL'); c.gl = true;

/* every ball: legal, and hit by anyone within 60% of the (easy) window and 30 degrees either side of straight */
B.setTiming({offset: () => 0, level: () => 'easy'});
const LEAD = B.LEAD;
function play(d, q, intent, x, angle) {
  const W = B.judge(d, {intent: 'block', t: d.tc}, q).W;
  const shot = {intent, angle: intent === 'block' ? d.ideal : angle, t: d.tc - LEAD + x * W / 1000, fw: null, feet: null};
  shot.stroke = B3SHOT.choose(d, shot);
  const j = B.judge(d, shot, q);
  Object.assign(shot, {q: j.q, err: j.err, W: j.W});
  const m = B.meet(d, shot, q, d.tc);
  shot.contact = m && m.cls;
  return shot;
}
const w = tutWords();
LESSONS.forEach((L, i) => {
  assert.ok(L.balls.length >= 3, L.key);
  L.balls.forEach((id, n) => {
    const q = tutBall(i, n), d = B.makeDelivery(q), at = `${L.key} ${id}`;
    assert.equal(q.id, 'tutorial-' + id);
    assert.ok(!d.wide && !d.ft && /good|full/.test(d.len), at + ' is a fair ball');
    assert.ok(d.tc > 0.6, at + ' gives time to see it');
    if (L.key === 'defend') assert.ok(d.hits, at + ' is hitting the stumps, as the card says');
    if (L.key === 'time') assert.ok(!d.hits, at + ' does not bowl a beginner who misses');
    const intent = {defend: 'block', six: 'loft'}[L.key] || 'ground';
    // (the ball that waits is always met on time)
    for (const x of L.lesson.hold ? [0, 0.15] : [-0.6, -0.3, 0, 0.3, 0.6]) for (const a of [-30, -15, 0, 15, 30]) {
      const shot = play(d, q, intent, x, a), e = tutRuns(L.key, {runs: 0}, shot), v = tutJudge(L.key, shot, e, w);
      assert.ok(v.ok, `${at}: ${x} of the window, ${a} degrees: ${shot.contact}, ${v.line}`);
    }
    const late = play(d, q, intent, 2.5, 0), early = play(d, q, intent, -2.5, 0);
    assert.equal(tutJudge(L.key, late, {runs: 0}, w).ok, false, at + ' much too late');
    assert.match(tutJudge(L.key, early, {runs: 0}, w).line, /Too early/);
    assert.match(tutJudge(L.key, late, {runs: 0, wicket: 'bowled'}, w).line, /^Bowled\. Too late/);
  });
});

/* what each lesson accepts: the right kind of shot, and a word on the wrong one */
const shot = (intent, contact = 'middle', q = 0.6) => ({intent, contact, q, err: 10, W: 170});
const ok = (key, s, e = {runs: 1}) => tutJudge(key, s, tutRuns(key, e, s), w);
assert.equal(tutRuns('hit', {runs: 0}, shot('ground')).runs, 4);
assert.equal(tutRuns('six', {runs: 4}, shot('loft')).runs, 6);
assert.ok(tutRuns('six', {runs: 4}, shot('loft')).distance >= 72);
assert.equal(tutRuns('six', {runs: 4}, shot('ground')).runs, 4, 'no six along the ground');
assert.match(ok('hit', shot('block')).line, /That was a block/);
assert.match(ok('defend', shot('ground')).line, /big swing/);
assert.match(ok('six', shot('ground')).line, /Turn on Loft/);
assert.match(ok('six', shot('loft', 'middle', -0.5), {runs: 0, wicket: 'caught_fielder'}).line, /^Caught/);
assert.match(ok('time', {intent: 'leave'}, {runs: 0}).line, /You let it go. Swipe/);
assert.equal(ok('time', shot('ground', 'pad_out'), {runs: 0, wicket: 'lbw'}).ok, false);
for (const s of [{}, {intent: 'leave'}]) assert.equal(ok('hit', s, {runs: 0}).ok, false);

/* the words: a finger or a mouse, and straight is down the screen in the TV view */
assert.match(LESSONS[0].say(w), /^Swipe up/);
c.touch = false; kept['bat3d.cam'] = '1';
assert.match(LESSONS[0].say(tutWords()), /^Drag down/);
assert.match(LESSONS[2].say(tutWords()), /Click once/);

/* the ball's clock: held at the bat until it is played, or slowed, with the swipe timed by the same clock */
const src = read('bat3d'), cut = name => { const a = src.indexOf('  function ' + name + '('); return src.slice(a, src.indexOf('\n  }', a) + 4); };
const S = {d: {tc: 0.7}, t0: 1000, simT: 0}, env = vm.createContext({S, LEAD});
vm.runInContext(cut('lessonTime'), env);
let held = 0;
for (let now = 1000; now <= 5992; now += 16) { S.simT = (now - S.t0) / 1000; env.lessonTime({hold: true, onHold: () => held++}, 0.016, now); }
assert.ok(Math.abs(S.simT - (0.7 - LEAD)) < 1e-9, 'it waits where a swipe is on time');
assert.ok(Math.abs((5992 - S.t0) / 1000 - S.simT) < 1e-9);
assert.equal(held, 1, 'told once');
Object.assign(S, {t0: 1000, simT: 0});
for (let now = 1016; now <= 1800; now += 16) { S.simT = (now - S.t0) / 1000; env.lessonTime({pace: 0.75}, 0.016, now); }
assert.ok(Math.abs(S.simT - 0.75 * 0.8) < 1e-6, 'three quarters of its speed: ' + S.simT);
console.log('tutorial: ok');
