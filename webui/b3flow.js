/* The 3D batting view's states, in one table (bat3d.js keeps the current one in S.st). A ball goes
     ready -> runup -> flight -> (wait) -> post -> (replay) -> hold -> ready
   wait: played, the engine's answer not back yet; post: the ball after the shot (the run, the throw, the catch); replay:
   the play again in slow motion; hold: a beat on the result; track: ball tracking of the last ball, between balls;
   idle: not on screen. Each state lists the states it may go to, and what the person may do in it: the key, tap and
   swipe handlers ask (can) instead of each keeping its own list, so a key pressed at the wrong moment does nothing.
     - shot: play (or defend) the ball; feet: move the feet (setFeet has its own timing on top);
     - next: bowl the next ball; track / untrack: start or stop ball tracking; skip: on to the end of the ball;
     - camera: change the camera (not while a ball is being shown).
   Going back to ready (a new ball, a ball given up, the nets left) or to idle (the view put away) is allowed from
   anywhere; anything else not in the table is a mistake, reported (go) and counted (bad). No three.js here, so it
   can be tested in node. */
'use strict';

const B3FLOW = (() => {
  const FLOW = {
    idle:   {to: [], can: ['camera']},
    ready:  {to: ['runup', 'track'], can: ['next', 'track', 'camera']},
    runup:  {to: ['flight'], can: ['feet']},
    flight: {to: ['wait', 'post'], can: ['feet', 'shot']},
    wait:   {to: ['post'], can: []},
    post:   {to: ['hold', 'replay'], can: ['skip']},
    hold:   {to: [], can: ['skip', 'camera']},
    replay: {to: ['hold'], can: ['skip']},
    track:  {to: [], can: ['untrack']},
  };
  const ANYWHERE = ['ready', 'idle'];
  const allowed = (from, to) => from === to || ANYWHERE.includes(to) || !!(FLOW[from] && FLOW[from].to.includes(to));
  const can = (st, act) => !!(FLOW[st] && FLOW[st].can.includes(act));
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
      can: act => can(obj[key], act),
      is: (...sts) => sts.includes(obj[key]),
    };
    return m;
  }
  return {FLOW, ANYWHERE, allowed, can, machine};
})();
if (typeof module !== 'undefined') module.exports = B3FLOW;
