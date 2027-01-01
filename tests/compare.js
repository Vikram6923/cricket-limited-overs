// webui/stats.js: two players side by side - who is better at what, a win he missed, a man who did not bowl, an old saved run
const vm = require('node:vm');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const context = vm.createContext({console, esc: s => String(s), dn: t => t, avatar: () => ''});
vm.runInContext(fs.readFileSync('webui/stats.js', 'utf8') + '\nthis.cmp = (d, a, b) => cmpTable(d, a, b);', context);
const row = (id, o) => ({id, name: id.toUpperCase(), team: 'T', runs: 0, wickets: 0, catches: 1, matches: 4, wins: 3, pom: 0, win_pts: 75, ...o});
const a = row('a', {impact: 1.5, balanced: 400}), b = row('b', {impact: 0.5, balanced: 420, matches: 3, wins: 2});
const d = {mvp: {official: [a, b], balanced: [b, a]},
  batting: [{id: 'a', team: 'T', runs: 300, average: 75, strike_rate: 150, hs: '100*', hundreds: 1, fifties: 2}, {id: 'b', team: 'T', runs: 90, average: 30, strike_rate: 160, hs: '45', hundreds: 0, fifties: 0}],
  bowling: [{id: 'b', team: 'T', wickets: 7, average: 20, economy: 8.5, best: '4/20'}]};
const line = (html, label) => html.match(new RegExp(`<tr>((?!</tr>).)*>${label.replace(/[().]/g, '\\$&')}</th>.*?</tr>`))[0].replace(/<b>/g, '*').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
let html = context.cmp(d, 'a|T', 'b|T');
assert.equal(line(html, 'Impact (wins added)'), '*+1.50 Impact (wins added) +0.50');
assert.equal(line(html, 'Points'), '400 Points *420');
assert.equal(line(html, '… without wins he missed'), '*400 … without wins he missed 395');
assert.equal(line(html, 'Highest score'), '*100* Highest score 45');
assert.equal(line(html, 'Best'), '– Best 4/20');
assert.match(html, /B's points include 25 for a win he did not play in/);
assert.ok(!/A's points include/.test(html));
// fewer runs an over is better
d.bowling.push({id: 'a', team: 'T', wickets: 2, average: 40, economy: 7.25, best: '1/9'});
assert.equal(line(context.cmp(d, 'a|T', 'b|T'), 'Economy'), '*7.25 Economy 8.50');
// a run saved before the matches of each player were counted: the lines that need them are left out
for (const r of [a, b]) for (const k of ['matches', 'wins', 'pom']) delete r[k];
html = context.cmp(d, 'a|T', 'b|T');
assert.ok(!/without wins|NaN|undefined|did not play/.test(html), html);
assert.equal(context.cmp(d, 'a|T', 'z|T'), '');
// a man who never bowled took no wickets
d.bowling.pop();
assert.equal(line(context.cmp(d, 'a|T', 'b|T'), 'Wickets'), '0 Wickets *7');
