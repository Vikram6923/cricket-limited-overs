/* Run by test_talk.py with whole matches on stdin: webui/b3talk.js over every ball. Nothing said gives the result away
   before it is seen or says something that did not happen, quiet balls are often left alone, no line comes back until the
   others of its kind have been used, and a wicket cuts short whatever is being said. */
'use strict';
const assert = require('node:assert/strict');
const LINES = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'webui', 'talk', 'lines.json'), 'utf8'));
const store = new Map(), spoken = [], cut = [];
global.localStorage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v))};
global.window = global;
global.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
global.speechSynthesis = {getVoices: () => [{lang: 'en-US', name: 'Google US English'}, {lang: 'en-GB', name: 'Google UK English Female'}, {lang: 'en-GB', name: 'Google UK English Male'}, {lang: 'hi-IN', name: 'x'}],
  speak: u => spoken.push(u), cancel: () => cut.push(spoken.at(-1) && spoken.at(-1).text)};
let sound = true, hushed = 0;
global.SND = {isOn: () => sound, hush: () => hushed++, volume: () => 90, speech: () => null};
const S = require('../webui/b3show.js'), K = require('../webui/b3talk.js');
const games = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// The century gag belongs to the dismissed batter's score, never the ball's runs.
const dismissal = (runs, balls, roll = 0) =>
  K.expert({wicket: 'run_out', runs: 2}, null, {runs, balls}, () => roll);
for (const [runs, key] of [[0, 'x.jduck'], [1, 'x.jone'], [2, 'x.jtwo'], [49, 'x.jfortynine'], [99, 'x.jninetynine']]) {
  assert.equal(dismissal(runs, 5), key);
  assert.notEqual(dismissal(runs, 5, 0.99), key);
}
assert.equal(dismissal(0, 1), 'x.jgolden');
assert.equal(dismissal(3, 2), 'x.jrun');
assert.equal(K.expert({runs: 2}, null, null, () => 0), null);
assert.equal(K.expert({runs: 4}, 'edge', null, () => 0), 'x.jedge');
assert.equal(K.expert({runs: 6}, 'middle', null, () => 0), 'x.jsix');

const call = opts => K.ball({e: {}, kind: 'block', sayT: 1.5, ...opts}, () => 0).at(-1);
for (const len of ['yorker', 'short', 'full'])
  assert.equal(call({delivery: {len}}).key, 'dot.' + len);
assert.equal(call({delivery: {spin: true}}).key, 'dot.spin');
assert.equal(call({delivery: {slower: true}}).key, 'dot.slower');
assert.equal(call({delivery: {ft: true, len: 'full'}}).key, 'dot.block');
for (const [move, key] of [[{dive: {}}, 'dot.dive'], [{dive: {slide: true}}, 'dot.slide'], [{barrier: true}, 'dot.barrier']]) {
  const stop = call({pickup: {pickT: 2, ...move}});
  assert.equal(stop.key, key);
  assert.ok(stop.t >= 2);
}
assert.equal(call({e: {wicket: 'caught_fielder'}, divingCatch: true}).key, 'out.leap');
assert.equal(call({e: {wicket: 'caught_keeper'}}).key, 'out.gloves');
assert.equal(call({e: {wicket: 'caught_keeper'}, slip: true}).key, 'out.slip');
const situation = {legal: 6, bowler: {balls: 0}, on: {runs: 10, balls: 5}};
assert.equal(K.before({}, situation, null, () => 0, true), 'new.spin');
assert.equal(K.before({free_hit: true}, situation), 'free.hit');
assert.equal(K.before({}, {...situation, legal: 7, bowler: {balls: 1}}, null, () => 0, true), 'run.spin');
const exchange = (runs, kind) => {
  const rolls = [0.9, 0];
  return K.expert({runs}, kind, null, () => rolls.shift());
};
assert.equal(exchange(4, 'middle'), 'x.chatfour');
assert.equal(exchange(6, 'middle'), 'x.chatsix');
assert.equal(exchange(4, 'edge'), 'x.chatedge');

const count = {}, tally = (k, n = 1) => { count[k] = (count[k] || 0) + n; };
const NEUTRAL = /^(go|st)\.|^(edge|air|appeal|noball)$/;
const pick = a => a[Math.floor(rnd() * a.length)];
for (const g of games) {
  const balls = new Map(g.balls.map(e => [`${e.innings}|${e.n}`, e]));
  let told = null, last = null;
  for (const q of g.asked) {
    const m = S.model(q), e = balls.get(`${q.state.innings}|${q.delivery_n}`);
    told = K.follow(told, q.state.innings, m);
    if (m.legal) assert.equal(told.e, last, 'the ball before is known in every innings');
    const b = K.before(q, m, told, rnd);
    if (b) {
      assert.ok(LINES[b], b); tally('before'); tally(b);
      if (/^start/.test(b)) assert.equal(m.legal, 0);
      if (b === 'new.bat') { assert.equal(m.on.balls, 0); assert.ok(!told.pair.includes(m.on.name), 'an opener is not a new batter'); }
      if (b === 'over.final') assert.ok(m.left === 6 && m.target);
      if (b === 'hat.on') assert.ok(m.bowler.streak >= 2);
      if (/^chase/.test(b)) assert.ok(m.target && m.left);
    }
    const w = e.wicket, x = !!e.extra;
    const kind = w === 'lbw' || w === 'stumped' || e.extra === 'w' || e.extra === 'b' ? null : e.extra === 'lb' ? 'pad' : w === 'caught_keeper' ? 'edge' : e.runs ? pick(['middle', 'middle', 'middle', 'edge']) : pick(['middle', 'block', 'edge', null]);
    const high = e.runs === 6 || w === 'caught_fielder' && rnd() < 0.8 || !!kind && e.runs === 4 && rnd() < 0.2, sayT = e.runs === 6 ? 3.4 : w === 'caught_keeper' ? 0.4 : 0.5 + 2.5 * rnd();
    const c = {e, m, kind, shot: {intent: kind || w || x ? 'ground' : pick(['ground', 'leave']), stroke: pick(['cover', 'pull', 'cut', 'sweep', 'reverse', 'scoop', 'onDrive'])}, ang: 360 * rnd() - 180, high, sayT, appealT: w === 'lbw' ? 0.3 : undefined};
    const said = K.ball(c, rnd);
    tally('balls'); if (!said.length) tally('silent'); if (!e.runs && !w && !x) { tally('dots'); if (!said.length) tally('silent dots'); }
    for (const s of said) {
      assert.ok(LINES[s.key], s.key); tally(s.key);
      if (NEUTRAL.test(s.key)) continue;
      if (/^out\./.test(s.key)) { assert.ok(w && s.t >= sayT, `${s.key} ${JSON.stringify(e)}`); continue; }
      if (/^six/.test(s.key)) { assert.ok(e.runs === 6 && s.t >= sayT); continue; }
      if (/^four/.test(s.key)) { assert.ok(e.runs === 4 && s.t >= sayT); continue; }
      assert.ok(!w, s.key);
      if (/^(dot\.|beaten)/.test(s.key)) assert.ok(!e.runs && !x, s.key);
      if (s.key === 'wide') assert.equal(e.extra, 'w');
      if (s.key === 'one' || s.key === 'two') assert.equal(e.runs, s.key === 'one' ? 1 : 2);
    }
    if (w || e.runs === 6 || e.runs === 4) assert.ok(said.some(s => s.pri >= 2 && !NEUTRAL.test(s.key)), 'a wicket and a boundary are always called');
    const n = S.after(m, e), him = n.out === 'off' ? n.off : n.on, ex = K.expert(e, kind, n.out ? him : null, rnd);
    if (ex) { assert.ok(LINES[ex], ex); assert.equal(LINES[ex].mood, 'expert'); if (ex === 'x.duck') assert.equal(him.runs, 0); }
    for (const cd of S.moments(m, e)) {
      const y = K.card(cd, n, rnd() < 0.3, rnd);
      if (y) { assert.ok(LINES[y.key], y.key); tally(y.key); if (y.key === 'allout') assert.equal(n.wkts, 10); }
      else assert.ok(cd.kind === 'out' || cd.kind === 'over', cd.kind);
    }
    told = K.seen(told, e, n); last = e;
  }
}
// overs played out of sight: the last ball seen is not the one before this
const m1 = S.model(games[0].asked[0]), t1 = K.seen(K.follow(null, 1, m1), {runs: 4}, {runs: 4, legal: 1});
assert.equal(K.follow(t1, 1, {...m1, runs: 4, legal: 1}).e.runs, 4);
assert.equal(K.follow(t1, 1, {...m1, runs: 11, legal: 6}).e, null); assert.deepEqual(K.follow(t1, 1, {...m1, runs: 11, legal: 6}).pair, t1.pair);
// a six and a catch in the deep begin alike
const at = (e, sayT) => K.ball({e, m: null, kind: 'middle', shot: {stroke: 'loftDrive'}, high: true, ang: 0, sayT}, () => 0.9)[0];
assert.deepEqual(at({runs: 6}, 3), at({runs: 0, wicket: 'caught_fielder'}, 3));
assert.equal(K.region(0), 'go.straight'); assert.equal(K.region(45), 'go.cover'); assert.equal(K.region(-60), 'go.midwicket'); assert.equal(K.region(170), 'go.third'); assert.equal(K.region(-170), 'go.fine');
assert.ok(count['silent dots'] / count.dots > 0.2 && count['silent dots'] / count.dots < 0.5, JSON.stringify(count));
assert.ok(count.before / count.balls > 0.35 && count.before / count.balls < 0.65, `${count.before} of ${count.balls}`);

// no line twice until all of its kind are used, and not the same one across the join
K.use(LINES);
for (const key of ['six', 'run.pace', 'out.hitwicket']) {
  const n = LINES[key].lines.length, got = Array.from({length: 4 * n}, () => K.line(key, rnd));
  for (let i = 0; i < n; i++) assert.equal(new Set(got.slice(0, n)).size, n, key);
  got.forEach((t, i) => i && assert.notEqual(t, got[i - 1]));
}
// recorded lines only, once there are any
const one = LINES.six.lines[2];
K.use(LINES, {[one]: [0, 10, 1]}); assert.equal(K.line('six', rnd), one); assert.equal(K.line('four', rnd), null);
// two callers: an innings each; a kind one of them has little of, both call
const L6 = LINES.six.lines, F = LINES.four.lines, who = {};
L6.slice(0, 6).forEach((t, i) => who[t] = i < 3 ? [0, 10, 1] : [0, 10, 1, 1]); F.slice(0, 5).forEach((t, i) => who[t] = i < 4 ? [0, 10, 1] : [0, 10, 1, 1]);
K.use(LINES, who);
for (const n of [1, 2, 3]) {
  K.innings(n); const got = Array.from({length: 9}, () => K.line('six', rnd)), fours = new Set(Array.from({length: 12}, () => K.line('four', rnd)));
  assert.ok(got.every(t => (who[t][3] || 0) === (n - 1) % 2)); assert.equal(new Set(got).size, 3); assert.equal(fours.size, n % 2 ? 4 : 5);
}
K.innings(1);

(async () => {
  K.use(LINES);
  K.say('run.pace', 0); assert.equal(spoken.length, 1);
  assert.equal(spoken[0].voice.name, 'Google UK English Male');            // an English voice, a man's
  assert.ok(hushed);
  K.say('run.last', 0); assert.equal(spoken.length, 1);                     // already speaking: nothing to add
  K.say('six', 3); assert.equal(spoken.length, 2); assert.equal(cut.at(-1), spoken[0].text);     // cut short
  K.say('one', 1); assert.equal(spoken.length, 2);
  K.say('x.six', 1, 3); assert.equal(spoken.length, 2);                      // the expert waits for him to finish
  K.stop();
  // a voice that has not started in time is stopped: the picture has moved on
  K.say('one', 1); const n = cut.length; await new Promise(r => setTimeout(r, 1000)); assert.equal(cut.length, n + 1); spoken.pop();
  let shown = []; K.onShow(t => shown.push(t)); K.setWords(true); sound = false;
  K.say('four', 2); assert.equal(spoken.length, 2); assert.equal(shown.length, 1);   // sound off: the words only
  K.setWords(false); K.stop(); K.say('four', 2); assert.equal(shown.length, 1);
  sound = true; K.set(false); K.say('six', 3); assert.equal(spoken.length, 2);
  // a line of the same weight waits for the end of a short one
  // until it is known whether there are recordings, nothing: not a word in the device's voice first
  let come; const wait = new Promise(r => come = r);
  global.fetch = f => wait.then(() => ({ok: true, json: async () => (/clips/.test(f) ? {clips: {}} : LINES)}));
  K.set(true); const before = spoken.length; K.say('six', 3); assert.equal(spoken.length, before);
  come(); await new Promise(r => setTimeout(r, 50)); assert.equal(spoken.at(-1).text, 'Hello.'); assert.equal(spoken.at(-1).volume, 0);
  global.fetch = undefined;
  K.use({a: {mood: 'calm', lines: ['Hm.']}, b: {mood: 'calm', lines: ['Yes.']}});
  K.say('a', 1); spoken.at(-1).onstart(); K.say('b', 1); assert.equal(spoken.at(-1).text, 'Hm.');
  await new Promise(r => setTimeout(r, 1300)); assert.equal(spoken.at(-1).text, 'Yes.');
  // a kind with nothing recorded yet cuts nobody short
  K.stop(); K.use({a: {mood: 'big', lines: ['Six!']}, b: {mood: 'big', lines: []}}); K.say('a', 1); const k = cut.length; K.say('b', 3); assert.equal(cut.length, k);
  console.log(`talk.js: ok, ${count.balls} balls, a word before ${Math.round(100 * count.before / count.balls)}%, ${Math.round(100 * count['silent dots'] / count.dots)}% of dots in silence, ${Object.keys(LINES).filter(k => !count[k] && !/^x\./.test(k)).join(' ') || 'every kind'} not met`);
})().catch(e => { console.error(e); process.exit(1); });
