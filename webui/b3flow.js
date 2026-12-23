/* The 3D batting view's states, in one table (bat3d.js keeps the current one in S.st). A ball goes
     ready -> runup -> flight -> (wait) -> post -> (replay) -> hold -> ready
   wait: played, the engine's answer not back yet; post: the ball after the shot (the run, the throw, the catch); replay:
   the play again in slow motion; hold: a beat on the result; track: ball tracking of the last ball, between balls;
   idle: not on screen. Each state lists the states it may go to, and what the person may do in it: the key, tap and
   swipe handlers ask (can) instead of each keeping its own list, so a key pressed at the wrong moment does nothing.
     - shot: play (or defend) the ball; feet: move the feet (setFeet has its own timing on top);
     - next: bowl the next ball; track / untrack: start or stop ball tracking; skip: on to the end of the ball;
     - camera: change the camera (not while a ball is being shown);
     - aim: move the marker and pick the ball (bowling); release: the tap that lets the ball go (bowling).
   The view is batting or bowling (obj.mode, 'bat' by default): shot and feet are the batter's, aim and release the
   bowler's, so the other's are never allowed (docs/bowling_plan.md 6.1: the same states, a different person).
   Going back to ready (a new ball, a ball given up, the nets left) or to idle (the view put away) is allowed from
   anywhere; anything else not in the table is a mistake, reported (go) and counted (bad). No three.js here, so it
   can be tested in node. */
'use strict';

const B3FLOW = (() => {
  const FLOW = {
    idle:   {to: [], can: ['camera']},
    ready:  {to: ['runup', 'track'], can: ['next', 'track', 'camera', 'aim']},
    runup:  {to: ['flight'], can: ['feet', 'release']},
    flight: {to: ['wait', 'post'], can: ['feet', 'shot']},
    wait:   {to: ['post'], can: []},
    post:   {to: ['hold', 'replay'], can: ['skip']},
    hold:   {to: [], can: ['skip', 'camera']},
    replay: {to: ['hold'], can: ['skip']},
    track:  {to: [], can: ['untrack']},
  };
  const ANYWHERE = ['ready', 'idle'];
  const allowed = (from, to) => from === to || ANYWHERE.includes(to) || !!(FLOW[from] && FLOW[from].to.includes(to));
  const MODE = {shot: 'bat', feet: 'bat', aim: 'bowl', release: 'bowl'};     // whose an action is
  const can = (st, act, mode = 'bat') => !!(FLOW[st] && FLOW[st].can.includes(act)) && (!MODE[act] || MODE[act] === mode);
  /* a machine over an object's field (the view's S.st): go(to) moves it (a move not in the table is still made, so
     the game goes on, but warned of and kept in bad); asIf(st, fn) runs fn with the field set to st for the while
     (posing the players as they were at a moment, for a replay or the lbw's legs), not a move */
  function machine(obj, key = 'st') {
    const m = {
      bad: [],
      go(to) {
        if (!FLOW[to]) throw new Error(`no such state: ${to}`);
        const from = obj[key];
        if (!allowed(from, to)) { m.bad.push(`${from}>${to}`); if (typeof console !== 'undefined') console.warn(`bat3d: ${from} -> ${to} is not in the table`); }
        obj[key] = to;
      },
      asIf(st, fn) {
        const keep = obj[key];
        obj[key] = st;
        try { return fn(); } finally { obj[key] = keep; }
      },
      can: act => can(obj[key], act, obj.mode || 'bat'),
      is: (...sts) => sts.includes(obj[key]),
    };
    return m;
  }
  // Legal ball numbers repeat on extras. The scorebook sequence counts every delivery.
  const speedKmh = d => Math.round(d.speed * 36) / 10;
  function completed(q, e, d, tr, verdict) {
    if (!e || !tr || !d || q.nets || e.innings !== q.state.innings || e.n !== q.delivery_n) return null;
    return {match: q.match_key, innings: e.innings, n: e.n, bowler: e.bowler, batter: e.batter,
      over: e.over, ball: e.ball, speed: speedKmh(d), verdict, tr, d};
  }
  function previous(last, q) {
    return last && !q.nets && last.match === q.match_key && last.innings === q.state.innings &&
      last.n + 1 === q.delivery_n ? last : null;
  }
  function frameStats(times) {
    const sorted = [...times].sort((a, b) => a - b);
    const at = p => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] || 0;
    return {frames: times.length, p50: at(.5), p95: at(.95), worst: at(1)};
  }
  // At most one change between deliveries. A bad over must not permanently
  // switch off the user's preference, and recovery takes 18 smooth balls
  // (`need`: fewer on the way up to a level that has not yet been too much).
  function quality(level, good, stats, need = 18) {
    if (stats.frames < 40) return {level, good};
    if (stats.p50 > 22 || stats.p95 > 42) return {level: Math.max(-1, level - 1), good: 0};
    const next = stats.p95 < 20 && stats.worst < 45 ? good + 1 : 0;
    return next >= need ? {level: Math.min(3, level + 1), good: 0} : {level, good: next};
  }
  return {FLOW, ANYWHERE, MODE, allowed, can, machine, speedKmh, completed, previous, frameStats, quality};
})();
if (typeof module !== 'undefined') module.exports = B3FLOW;
