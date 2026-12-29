/* Run by test_show.py with whole matches on stdin: b3show.js against the engine's scorebook. Then the rarer moments
   (a hat-trick, ducks, a super over, the last ball) made up by hand. */
'use strict';
const assert = require('node:assert/strict');
const S = require('../webui/b3show.js');
const games = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const seen = {};
const count = k => { seen[k] = (seen[k] || 0) + 1; };

// Overs are base six. A wide changes both rates without using a delivery.
const chaseBar=S.model({state:{batting:'Home',overs_done:'12.3',runs:103,target:179,balls_left:45},
  striker:{name:'A'},bowler:{name:'B'}});
assert.match(S.bar(chaseBar),/CRR <b>8\.24<\/b>.*RRR <b>10\.13<\/b>/);
assert.match(S.bar(S.after(chaseBar,{extra:'w',extra_runs:1,runs:0})),/CRR <b>8\.32<\/b>.*RRR <b>10\.00<\/b>/);
assert.doesNotMatch(S.bar({...chaseBar,legal:0,left:0}),/CRR|RRR|Infinity|NaN/);
assert.doesNotMatch(S.bar({...chaseBar,runs:179}),/RRR/);

for (const g of games) {
  const ball = new Map(g.balls.map(e => [`${e.innings}|${e.n}`, e]));
  const got = {out: [], mark: [], stand: [], five: []};
  let checked = 0;
  g.asked.forEach((q, i) => {
    const m = S.model(q), e = ball.get(`${q.state.innings}|${q.delivery_n}`), next = g.asked[i + 1];
    assert.ok(S.bar(m).includes(`${q.state.runs}/${q.state.wkts}`));
    const pn = S.panel(q);
    if (pn) { count('panel ' + pn.kind); assert.ok(!/undefined|NaN|null|Infinity/.test(S.panelHTML(pn)), S.panelHTML(pn)); }
    assert.ok(e, 'every ball asked about is told');
    const n = S.after(m, e), t = q.state.innings;
    for (const c of S.moments(m, e)) {
      count(c.kind);
      assert.ok(S.card(c).includes('tv-card') && S.cardText(c));
      assert.ok(!/undefined|NaN|null/.test(S.card(c)), S.card(c));
      if (c.kind === 'out') got.out.push([t, c.name, c.runs, c.balls, c.stats[0][0], c.stats[1][0], c.sub]);
      if (c.kind === 'mark') got.mark.push([t, c.name, c.mark]);
      if (c.kind === 'stand') got.stand.push([t, c.mark]);
      if (c.kind === 'five' || c.kind === 'hat' && /five/.test(c.sub)) got.five.push([t, c.name]);
      if (c.kind === 'innings') assert.equal(c.big, `${g.innings[t - 1].runs}/${g.innings[t - 1].wickets}`);
      if (c.kind === 'win') {
        const r = g.result, won = c.win === 'bat' ? q.state.batting : q.state.bowling;
        if (!c.win) assert.equal(r.type, 'tie');
        else if (g.test) { assert.equal(won, r.winner); assert.ok(r.text.includes(c.sub.replace(/, .*left$/, '')), `${c.sub} / ${r.text}`); }
        else { assert.equal(won, r.winner); assert.match(c.sub, new RegExp(`^by ${r.margin} ${r.by === 'runs' ? 'run' : 'wicket'}`)); }
      }
      if (c.kind === 'stand' && c.split.length) assert.ok(c.split[0][1] + c.split[1][1] <= c.total);
    }
    // stumps is called only at the end of a day (a day the rain ended early is known only with the next question)
    if (g.test && next && S.moments(m, e).some(c => c.stumps)) { count('stumps'); assert.notEqual(next.state.day, q.state.day); }
    if (!next || next.state.innings !== t) return;
    const k = S.model(next);
    checked++;
    const same = ['runs', 'wkts', 'legal', 'left'].concat(e.wicket ? [] : ['stand']);
    for (const f of same) assert.deepEqual(n[f], k[f], `${f} after ${JSON.stringify(e)}`);
    const swap = n.legal > m.legal && n.legal % 6 === 0, on = swap ? n.off : n.on, off = swap ? n.on : n.off;
    if (!e.wicket) { assert.deepEqual(on, k.on, JSON.stringify(e)); assert.deepEqual(off, k.off); }
    else {                                                        // whoever stayed in has his score still
      const stay = n.out === 'on' ? n.off : n.on;
      assert.deepEqual([k.on, k.off].find(p => p.name === stay.name), stay, JSON.stringify(e));
    }
    if (k.bowler.name === m.bowler.name) {
      for (const f of ['runs', 'wkts', 'balls', 'streak']) assert.equal(n.bowler[f], k.bowler[f], `${f} after ${JSON.stringify(e)}`);
      if (n.legal % 6) assert.deepEqual(n.over, k.over);
    }
  });
  assert.ok(checked > 100);
  // the whole card: everyone out, every fifty and five-for
  const near = (a, b, what) => assert.equal(a.length, b.length, what);
  const outs = g.innings.flatMap((x, t) => x.batting.filter(b => b.out).map(b => [t + 1, b.name, b.runs, b.balls, b.fours, b.sixes, b.dismissal]));
  near(got.out, outs, 'out');
  for (const o of got.out) assert.ok(outs.some(x => JSON.stringify(x) === JSON.stringify(o)), JSON.stringify(o));
  const marks = g.innings.flatMap((x, t) => x.batting.flatMap(b => [50, 100, 150, 200].filter(k => b.runs >= k).map(k => [t + 1, b.name, k])));
  near(got.mark, marks, 'marks');
  const fives = g.innings.flatMap((x, t) => x.bowling.filter(b => b.wickets >= 5).map(b => [t + 1, b.name]));
  near(got.five, fives, 'fives');
}

// by hand
const base = (o = {}) => ({state: {batting: 'India', bowling: 'Australia', innings: 2, runs: 96, wkts: 2, overs_done: '18.5', max_overs: 20, target: 100, balls_left: 7,
  over_runs: 6, partnership: {runs: 10, balls: 9, split: [['A One', 6], ['B Two', 4]]}, bowlers: [{name: 'C Bowl', overs: '2.5', runs: 20, wkts: 2, streak: 2}], ...o.state},
  striker: {name: 'A One', runs: 0, balls: 0, ...o.on}, non_striker: {name: 'B Two', runs: 4, balls: 5}, bowler: {name: 'C Bowl'}, this_over: ['1', '.']});
const kinds = (q, e) => S.moments(S.model(q), e).map(c => c.kind + (c.win ? ':' + c.win : ''));
const W = {runs: 0, wicket: 'bowled', out: 'A One', how: 'b Bowl', sym: 'W'};
assert.deepEqual(kinds(base(), {runs: 4}), ['win:bat']);
assert.deepEqual(kinds(base(), W), ['out', 'hat', 'over']);
assert.equal(S.moments(S.model(base()), W)[0].big, 'GOLDEN DUCK');
assert.equal(S.moments(S.model(base({on: {balls: 6}})), W)[0].big, 'DUCK');
assert.equal(S.moments(S.model(base({on: {balls: 6}})), {...W, wicket: 'run_out'}).some(c => c.kind === 'hat'), false);
assert.deepEqual(kinds(base({state: {wkts: 9, bowlers: []}}), W), ['out', 'win:bowl']);
assert.deepEqual(kinds(base({state: {balls_left: 1}}), {runs: 1}), ['win:bowl']);
assert.deepEqual(kinds(base({state: {balls_left: 1, runs: 98}}), {runs: 1}), ['win']);                 // a tie
assert.deepEqual(kinds(base({state: {balls_left: 1}}), {runs: 0, extra: 'w', extra_runs: 1, sym: 'wd'}), []);  // to bowl again
assert.deepEqual(kinds(base({state: {super_over: true, wkts: 1, bowlers: []}}), W), ['out', 'win:bowl']);
assert.deepEqual(kinds(base({on: {runs: 97}, state: {target: 300, partnership: {runs: 98, balls: 60}}}), {runs: 4}), ['mark', 'stand', 'over']);
assert.match(S.note(base({on: {runs: 49, balls: 30}, state: {bowlers: []}})), /1 run from a fifty/);
assert.match(S.note(base()), /hat-trick/);
{ // the 2D field: one ball since the last question; and after a stretch, the man out with the state's score for him
  const before = {...base(), kind: 'ball', match_key: 'm', delivery_n: 9}, e = {...W, innings: 2, n: 9, score: '96/3'};
  assert.equal(S.lastCard(before, {match_key: 'm', state: before.state}, [e]).kind, 'out');
  const later = {match_key: 'm', state: {...before.state, batters: [{name: 'A One', runs: 31, balls: 20, fours: 3, sixes: 1, out: true, how: 'b Bowl'}]}};
  assert.equal(S.lastCard(before, later, [{runs: 1}, e]).runs, 31);
  assert.equal(S.lastCard(before, later, [{runs: 1}, {runs: 4}]), null);
  assert.equal(S.lastCard(null, later, []), null);
}
{ // a Test: beaten by an innings; the last over of a day; the panels with a season behind them
  const t = {format: 'test', day: 3, session: 3, left_today: 1, left: 181, ball_age: 12, new_ball_in: 68, margin: 'trail by 40', wdl: [.1, .3, .6], target: null, max_overs: null, balls_left: null, innings: 3, lead: -40};
  const lost = S.moments(S.model(base({state: {...t, wkts: 9, bowlers: []}})), {...W, extra_runs: 0});
  assert.deepEqual([lost[1].kind, lost[1].win, lost[1].sub], ['win', 'bowl', 'by an innings and 40 runs']);
  assert.deepEqual(kinds(base({state: {...t, lead: 0, wkts: 9, bowlers: []}}), W), ['out', 'innings']);
  assert.equal(S.moments(S.model(base({state: t})), {runs: 1}).find(c => c.kind === 'over').name, 'Stumps, day 3');
  const row = {matches: 6, inns: 6, runs: 412, outs: 4, hs: 93, fifties: 3, hundreds: 0, wkts: 9, conceded: 200, five_w: 0, label: 'This season'};
  const so_far = {striker: {...row, career: {matches: 80, runs: 2980, wkts: 4}}, bowler: row}, got = new Set();
  for (let o = 1; o < 40; o++) {
    const p = S.panel({...base({on: {runs: 7, balls: 9}, state: {...t, overs_done: `${o}.0`, recent: []}}), so_far});
    if (p) { got.add(p.kind); assert.ok(!/undefined|NaN|null|Infinity/.test(S.panelHTML(p)), S.panelHTML(p)); }
  }
  for (const k of ['day', 'chances', 'season']) assert.ok(got.has(k), k);
  assert.match(S.panelHTML(S.panel({...base({state: {bowlers: []}}), so_far})), /412 runs/);
  assert.match(S.note({...base({on: {runs: 15, balls: 9}, state: {bowlers: []}}), so_far}), /5 runs from 3,000/);
}
assert.equal(S.model({kind: 'toss', state: {}}), null);
assert.equal(S.bar(null), '');
assert.ok(!S.card(S.moments(S.model(base()), {...W, out: '<b>x', how: '<img>'})[0]).includes('<img>'));
for (const k of ['out', 'mark', 'stand', 'over', 'innings', 'win']) assert.ok(seen[k], `no ${k} seen`);
console.log('moments seen', JSON.stringify(seen));
