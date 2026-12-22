'use strict';
/* webui/offline/worker.js in Node (tests/test_offline_web.py): `cricket app` is the engine, memory the browser's
   storage. Prints "ok" and what it checked, or fails. */
const {spawn} = require('child_process'), fs = require('fs'), path = require('path'), vm = require('vm'), readline = require('readline');
const assert = require('assert');
const [, , exe, data] = process.argv;

let crash = false, engines = 0, child = null;
async function openEngine() {
  engines++;
  if (child) child.kill();
  child = spawn(exe, ['app', '--data', data]);
  const lines = readline.createInterface({input: child.stdout})[Symbol.asyncIterator]();
  return {async message(m) {
    if (crash && JSON.parse(m).op === 'work') { crash = false; throw new Error('index out of bounds'); }
    child.stdin.write(m + '\n');
    return (await lines.next()).value;
  }};
}
const waiting = new Map();
const world = vm.createContext({openEngine, importScripts() {}, setTimeout, console, Date, Math, JSON, Map, Promise,
  postMessage: r => { waiting.get(r.id)(r); waiting.delete(r.id); }});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'webui', 'offline', 'worker.js'), 'utf8'), world);
let n = 0;
const ask = (url, body) => new Promise(ok => {
  waiting.set(++n, r => ok([r.status, JSON.parse(r.body)]));
  world.onmessage({data: {id: n, url, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body)}});
});
const run = {mode: 'series', fmt: 't20', comp: 't20i_full', year: 2024, team1: 'India T20 2024', team2: 'Australia T20 2024', matches: 3, seed: '5'};
const over = async () => { for (;;) { const [, st] = await ask('/api/status'); if (st.status !== 'running') return st; await new Promise(r => setTimeout(r, 5)); } };

(async () => {
  assert.strictEqual((await ask('/api/status'))[1].status, 'idle');
  // calls made together are answered in turn
  const [meta, teams, none] = await Promise.all([ask('/api/meta?quick=1'), ask('/api/teams'), ask('/api/results')]);
  assert.ok(meta[1].teams.length && teams[1].length === meta[1].teams.length && none[0] === 404);
  // a run to its end, its results, a scorecard, and a saved copy
  assert.strictEqual((await ask('/api/run', run))[0], 200);
  assert.strictEqual((await ask('/api/run', run))[0], 409);
  const st = await over();
  assert.deepStrictEqual([st.status, st.done], ['done', 3]);
  const [, res] = await ask('/api/results');
  assert.strictEqual(res.fixtures.length, 3);
  assert.ok((await ask('/api/match/2'))[1].card.innings.length >= 2);
  assert.strictEqual((await ask('/api/saved', {name: 'Mine'}))[1].saved.length, 1);
  assert.deepStrictEqual((await ask('/api/results?run=Mine'))[1], res);
  // a crash: an error to whoever asks next, a new engine, and nothing kept is lost
  crash = true;
  await ask('/api/run', {...run, seed: '6'});
  while (crash) await new Promise(r => setTimeout(r, 5));
  const after = (await ask('/api/status'))[1];
  assert.strictEqual(after.status, 'idle');
  assert.strictEqual(engines, 2);
  assert.deepStrictEqual((await ask('/api/results'))[1], res);
  assert.strictEqual((await ask('/api/meta?quick=1'))[1].saved.length, 1);
  assert.strictEqual((await ask('/api/run', {...run, matches: 1}))[0], 200);
  assert.strictEqual((await over()).status, 'done');
  // a Test, with its day-by-day strip
  assert.strictEqual((await ask('/api/run', {...run, fmt: 'test', comp: 'test_full', year: 2025, matches: 1, length: '4',
    team1: 'India Test 2025', team2: 'Australia Test 2025'}))[0], 200);
  assert.strictEqual((await over()).status, 'done');
  const test = (await ask('/api/match/1'))[1];
  assert.ok(test.card.days.length <= 4 && test.strip.length && test.report.includes('Day 1:'));
  console.log('ok: calls in turn, a run, its results, a saved copy, a crash, a Test');
  child.kill();
  process.exit(0);
})().catch(e => { console.error(e); if (child) child.kill(); process.exit(1); });
