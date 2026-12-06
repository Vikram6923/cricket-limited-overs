/* Draws from the ball-tracking tables (hawkeye_data.js, made by scripts/build_hawkeye.py from HawkeyeStats: the
   ICC's Hawk-Eye feed for men's Tests, ODIs and the IPL; docs/physics_play_research.md, 9.11). Used by bat3d.js
   (the delivery the person faces) and highlight.js (length, speed and shot direction). Presentation only.
   r: a random function giving numbers in [0, 1) (seeded by the caller, so a replay draws the same).
   Lengths are metres in front of the striker's stumps; lines metres off middle stump at the stumps, off side
   positive for that batter; angles degrees from straight back past the bowler, positive to the off side. Without
   the tables (an old page) every call returns null and the callers keep their own rules. */
'use strict';

const HK = (() => {
  const D = typeof HAWK_DATA !== 'undefined' ? HAWK_DATA : (typeof require !== 'undefined' ? (() => { try { return require('./hawkeye_data.js'); } catch (e) { return null; } })() : null);
  const WORDS = ['yorker', 'full', 'good', 'short'];

  /* the table a game format reads: T20s and leagues the IPL's, first-class the Tests' */
  const fmtKey = f => (/test|first|fc/.test(String(f || '').toLowerCase()) ? 'test' : /odi|list|50/.test(String(f || '').toLowerCase()) ? 'odi' : 't20');
  /* a bowling kind (the game's words: fast, medium fast, off spin, left arm orthodox, leg spin, left arm wrist ...) */
  function cls(kind) {
    const k = String(kind || '').toLowerCase();
    if (/leg spin|wrist|googly|chinaman|unorthodox/.test(k)) return 'wrist';
    if (/spin|orthodox|break|slow/.test(k)) return 'finger';
    return 'pace';
  }
  /* the phase a table is split by: the game's for T20 and ODI; a Test by the ball's age (a new ball at 80 overs) */
  function phaseKey(fmt, phase, over) {
    if (fmtKey(fmt) !== 'test') return ['powerplay', 'middle', 'death'].includes(phase) ? phase : 'middle';
    const age = ((over || 1) - 1) % 80;
    return age < 20 ? 'new' : age < 60 ? 'middle' : 'old';
  }
  /* a value from counts h over bins [lo, hi, step]: a bin by its share, then evenly inside it */
  function draw(h, edges, r) {
    if (!h) return null;
    const tot = h.reduce((a, b) => a + b, 0);
    if (!tot) return null;
    let u = r() * tot, i = 0;
    for (; i < h.length - 1; i++) { u -= h[i]; if (u < 0) break; }
    return edges[0] + (i + r()) * edges[2];
  }
  const get = (o, ...ks) => ks.reduce((x, k) => (x && x[k] !== undefined ? x[k] : null), o);

  /* where a ball pitches (m in front of the stumps) */
  const length = (fmt, kind, phase, over, r) =>
    D && draw(get(D.len, fmtKey(fmt), cls(kind), phaseKey(fmt, phase, over)), D.lenEdges, r);
  /* the length in words: bands by the time from the bounce to the bat, so they scale with the ball's speed
     (build_hawkeye.py: CUTS, metres at the reference speed REF) */
  function word(y, spin, speed) {
    const k = spin ? 'spin' : 'pace', c = (D && D.cuts[k]) || (spin ? [1.5, 4.0, 6.0] : [2.0, 5.5, 8.0]);
    const ref = (D && D.ref && D.ref[k]) || (spin ? 23.5 : 37), x = speed ? y * ref / speed : y;
    return x < c[0] ? 'yorker' : x < c[1] ? 'full' : x < c[2] ? 'good' : 'short';
  }
  /* where it passes the stumps, for a ball of that length */
  const line = (fmt, kind, len, r) => D && draw(get(D.line, fmtKey(fmt), cls(kind), len), D.lineEdges, r);
  /* where a wide passed the stumps (m, off side positive): most go down the leg side */
  const wideLine = (fmt, kind, r) => D && D.wide && draw(get(D.wide, fmtKey(fmt), cls(kind) === 'pace' ? 'pace' : 'spin'), D.wideEdges, r);
  /* a bowler's own average speed (m/s): the quantile u of the bowlers of his class, so a bowler keeps his speed
     from ball to ball when u is drawn from his name. band: the share of bowlers his kind covers (a "fast" bowler
     is in the top 15% of the seamers, a "medium" one in the slowest 30%) */
  const BANDS = {fast: [0.85, 1], 'fast medium': [0.55, 0.85], 'medium fast': [0.3, 0.55], medium: [0.03, 0.3]};
  function bowlerSpeed(fmt, kind, u) {
    const q = D && get(D.speedQ, fmtKey(fmt), cls(kind));
    if (!q) return null;
    const k = String(kind || '').toLowerCase().replace(/^(right|left)[- ]arm /, '').trim();
    const b = cls(kind) === 'pace' ? BANDS[k] || BANDS.medium : [0.03, 0.97];
    const x = (b[0] + (b[1] - b[0]) * u) * (q.length - 1), i = Math.min(q.length - 2, Math.floor(x));
    return q[i] + (q[i + 1] - q[i]) * (x - i);
  }
  /* one ball against the bowler's average (m/s: the slower balls are the long tail below) */
  const speedDelta = (fmt, kind, phase, over, r) =>
    D && draw(get(D.speedR, fmtKey(fmt), cls(kind), phaseKey(fmt, phase, over)), D.resEdges, r);
  /* runs as the wagon wheel's classes */
  const runClass = runs => (runs === 0 ? '0' : runs === 1 ? '1' : runs === 2 || runs === 3 ? '23' : runs === 4 ? '4' : runs >= 6 ? '6' : null);
  /* where a shot for `runs` went (degrees), off a ball of length len (a word) */
  function shotAngle(fmt, runs, len, r) {
    const w = D && get(D.wheel, fmtKey(fmt), runClass(runs));
    if (!w) return null;
    const lg = len === 'yorker' ? 'full' : len;
    return draw(w[lg] || w.good || Object.values(w)[0], D.angEdges, r);
  }
  /* how far it went, as a share of the way to the rope (between the quartiles) */
  function reach(fmt, runs, r) {
    const q = D && get(D.reach, fmtKey(fmt), runClass(runs));
    return q ? q[0] + (q[2] - q[0]) * r() : null;
  }
  /* the length behind an outcome: runs (0-6) or a dismissal (bowled, lbw, caught, stumped, run) */
  function lenFor(fmt, spin, outcome, r) {
    const key = typeof outcome === 'number' ? runClass(outcome) : outcome;
    const h = D && get(D.lenBy, fmtKey(fmt), spin ? 'spin' : 'pace', key);
    if (!h) return null;
    let u = r() * h.reduce((a, b) => a + b, 0);
    for (let i = 0; i < 4; i++) { u -= h[i]; if (u < 0) return WORDS[i]; }
    return WORDS[3];
  }

  return {ok: !!D, fmtKey, cls, phaseKey, draw, length, word, line, wideLine, bowlerSpeed, speedDelta, shotAngle, reach, lenFor, runClass};
})();
if (typeof module !== 'undefined') module.exports = HK;
