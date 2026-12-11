/* The computer's batter, when the person bowls (docs/bowling_plan.md 6.3). The engine has already rolled the ball
   (given where it pitched and passed); he must play the stroke that shows that result. From the result and the
   ball this picks what he does:
     - intent: leave, block, along the ground or lofted (a leave for some dots outside off; a block for most dots;
       ground for 1 to 4; lofted for a six and a catch in the deep);
     - angle: where it went (hawkeye.js: shotAngle, the real wagon wheel for those runs off that length), so the
       stroke book (b3shots.js: choose) picks a cricket stroke for that ball in that direction;
     - contact: where it met the bat, as the batting view shows it: an edge for a catch behind (thin) or a thick
       one for some fours, a miss for bowled, lbw, stumped and some dots, the middle otherwise; the shares are the
       engine's own (ballmodel.py: CONTACT_GIVEN, CONTACT_KIND);
     - timing: when he swings, in timing windows from perfect (late for an outside edge, early for an inside one
       and for most misses); a leave holds the bat high;
     - feet: down the pitch to a spinner when he was stumped (and now and then when he hit one far), back to a short
       one (the length's own foot otherwise).
   Pure (no three.js, no page): seeded by the ball, so a replay plays the same, and tested in node
   (tests/test_bowl3d.py). Needs HK (hawkeye.js) and B3SHOT (b3shots.js). */
'use strict';

const B3CPU = (() => {
  const rngOf = seed => {                         // mulberry32, as b3ball.js
    let a = 0;
    for (const ch of String(seed)) a = Math.imul(a ^ ch.charCodeAt(0), 2654435761) >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0; let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const pick = (r, w) => { let u = r() * Object.values(w).reduce((a, b) => a + b, 0); for (const k in w) { u -= w[k]; if (u <= 0) return k; } return Object.keys(w)[0]; };

  /* where the ball went for these runs, degrees from straight (+ off side): the wagon wheel for the runs and the
     length; a little rule without the tables */
  function angleFor(fmt, runs, len, r) {
    const a = typeof HK !== 'undefined' ? HK.shotAngle(fmt, runs, len, r) : null;
    return a ?? (r() - 0.5) * 220;
  }

  /* e: the engine's ball (a ball_log record: runs, extra, extra_runs, wicket, fielder_role); d: the delivery
     (b3ball.js: makeDelivery); q: the question. Returns {intent, angle, contact, edge, thick, dt, fw, stroke, why} */
  function shotFor(d, e, q) {
    const r = rngOf(`cpu|${d.seed}|${e.n ?? ''}`);
    const fmt = (q.state && q.state.format) || 't20';
    const w = e.wicket, runs = e.runs || 0, len = d.ft ? 'full' : d.len;
    const lineOff = d.lineAtBat ?? d.line ?? 0;          // + outside his off stump
    let intent = 'ground', angle = 0, contact = 'middle', edge = null, thick = true, dt = (r() - 0.5) * 0.5, fw = null, why = '';
    const out = (adv) => ({kind: 'out', adv});
    if (e.extra === 'w') {                             // a wide: let it go (or a swish at it, not reaching)
      intent = 'leave'; contact = null; why = 'wide';
    } else if (w === 'bowled') {
      // beaten (most) or an inside edge on (a third): CONTACT_KIND
      intent = d.len === 'short' ? 'ground' : r() < 0.4 ? 'block' : 'ground';
      if (r() < 0.37) { contact = 'edge'; edge = 'inside'; dt = -1.3 - 0.2 * r(); thick = true; angle = d.ideal || 0; }
      else { contact = 'miss'; dt = (r() < 0.5 ? -1 : 1) * (2.1 + 0.4 * r()); angle = d.ideal || 0; }
      why = 'bowled';
    } else if (w === 'lbw') {
      // missed it, struck in front: playing across the line, or no shot to one coming back in
      intent = r() < 0.25 && lineOff > 0.05 ? 'leave' : 'ground';
      contact = 'miss'; dt = 2.2 + 0.3 * r(); angle = intent === 'leave' ? 0 : -40 - 30 * r();
      why = 'lbw';
    } else if (w === 'stumped') {
      intent = r() < 0.5 ? 'loft' : 'ground'; contact = 'miss'; dt = 2.2 + 0.3 * r(); angle = -20 + 40 * r();
      fw = out(1.0 + 0.5 * r()); why = 'stumped';
    } else if (w === 'caught_keeper') {
      intent = r() < 0.5 ? 'block' : 'ground'; contact = 'edge'; edge = 'outside'; thick = false;
      dt = 1.25 + 0.2 * r(); angle = 25 + 40 * r(); why = 'caught behind';
    } else if (w === 'caught_bowler') {
      intent = 'ground'; contact = r() < 0.35 ? 'edge' : 'middle'; edge = contact === 'edge' ? 'leading' : null;
      dt = contact === 'edge' ? -0.6 : -0.9 - 0.3 * r(); angle = -10 + 20 * r(); why = 'caught and bowled';
    } else if (w === 'caught_fielder') {
      if (r() < 0.3) {                                 // off the edge: slips, gully, a leading edge
        contact = 'edge'; edge = r() < 0.75 ? 'outside' : 'leading'; thick = edge === 'leading' || r() < 0.5;
        dt = edge === 'outside' ? 1.2 + 0.2 * r() : -0.4; angle = 30 + 40 * r(); intent = 'ground';
      } else {                                          // a mistimed hit (most catches): lofted, often in the deep
        intent = 'loft'; contact = 'middle'; dt = (r() < 0.5 ? -1 : 1) * (0.7 + 0.25 * r());
        angle = angleFor(fmt, r() < 0.55 ? 6 : 4, len, r);
      }
      why = 'caught';
    } else if (w === 'hit_wicket') {
      intent = 'ground'; contact = 'middle'; fw = {kind: 'back'}; angle = -60 + 30 * r(); why = 'hit wicket';
    } else if (e.extra === 'b' || e.extra === 'lb') {   // past the bat: a bye beats bat and keeper, a leg bye the pad
      intent = e.extra === 'lb' && r() < 0.5 ? 'ground' : r() < 0.4 ? 'leave' : 'block';
      contact = intent === 'leave' ? null : 'miss'; dt = 2.2; angle = -50; why = 'byes';
    } else if (runs === 0 && w !== 'run_out') {
      // a dot (CONTACT_GIVEN "0"): left alone outside off, blocked, beaten, edged short, or hit to a fielder
      const leave = lineOff > 0.18 && !d.hits && len !== 'yorker' && r() < 0.55;
      if (leave) { intent = 'leave'; contact = null; why = 'left'; }
      else {
        const c = pick(r, {middle: 0.59, edge: 0.11, miss: 0.30});
        // (a yorker is dug out: blocked, not driven to a fielder)
        contact = c; intent = c === 'middle' && len !== 'yorker' && r() < 0.45 ? 'ground' : 'block';
        if (c === 'miss') { dt = (lineOff > 0.1 ? 1 : -1) * (2.1 + 0.4 * r()); intent = r() < 0.5 ? 'ground' : 'block'; }
        if (c === 'edge') { edge = r() < 0.7 ? 'outside' : 'inside'; thick = true; dt = edge === 'outside' ? 1.1 : -1.1; }
        angle = intent === 'ground' ? angleFor(fmt, 1, len, r) : d.ideal || 0;
        why = c === 'miss' ? 'beaten' : c === 'edge' ? 'edged' : intent === 'block' ? 'defended' : 'to a fielder';
      }
    } else {
      // runs off the bat (and a run out going for them)
      const rc = w === 'run_out' ? Math.max(1, runs || 1) : runs;
      angle = angleFor(fmt, rc, len, r);
      intent = rc === 6 ? 'loft' : rc === 4 && r() < 0.3 ? 'loft' : 'ground';
      const edgeShare = {1: 0.14, 2: 0.14, 3: 0.12, 4: 0.12, 6: 0.02}[rc] ?? 0.1;
      if (r() < edgeShare) {                            // a thick edge running away (fine on the off side or leg)
        contact = 'edge'; thick = true; edge = r() < 0.7 ? 'outside' : 'inside';
        dt = edge === 'outside' ? 1.05 : -1.05;
      } else dt = (r() - 0.5) * (rc >= 4 ? 0.4 : 0.9);
      // down the pitch to a spinner for some big hits
      if (d.spin && rc >= 4 && (len === 'good' || len === 'full') && r() < 0.35) fw = out(0.8 + 0.6 * r());
      why = `${runs}`;
    }
    if (!fw && d.len === 'short' && !d.ft && intent !== 'leave') fw = {kind: 'back'};
    const shot = {intent, angle, contact, edge, thick, dt, fw, why};
    shot.stroke = typeof B3SHOT !== 'undefined' && intent !== 'leave'
      ? B3SHOT.choose(d, {intent, angle, feet: fw ? fw.kind : null}) : null;
    return shot;
  }
  return {shotFor, angleFor};
})();
if (typeof module !== 'undefined') module.exports = B3CPU;
