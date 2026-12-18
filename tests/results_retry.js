const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = require('node:fs').readFileSync('webui/results.js', 'utf8');
const retry = {}, body = {querySelector: () => retry};
let calls = 0, drawn = [], resolveOld;
const context = vm.createContext({
  $: () => body, esc: String, MC: null,
  drawMatchCentre: () => drawn.push(context.MC.c),
  api: async () => {
    if (++calls === 1) throw new Error('offline');
    if (calls === 3) return new Promise(resolve => { resolveOld = resolve; });
    return {card: calls};
  }
});
vm.runInContext(source, context);
const run = code => vm.runInContext(code, context);
(async () => {
  run('R = {fixtures: [{match_no: 1}, {match_no: 2}]}');
  await run('showMatch(0)');
  assert.match(body.innerHTML, /Retry/);
  await retry.onclick();
  assert.deepEqual(drawn, [2]);
  const old = run('showMatch(1)');
  await run('MCACHE = {}; showMatch(1)');
  resolveOld({card: 3});
  await old;
  assert.deepEqual(drawn, [2, 4]);
})().catch(e => { console.error(e); process.exitCode = 1; });
