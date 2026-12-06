/* Strokes for the 3D batting view (docs/engine_overnight.md, step 2). Cricket games show a real cricket shot for each
   ball: Cricket Red picks one of 22 strokes from the swipe and the ball, Cricket 07 picks the foot from the length,
   Real Cricket sells 650 of them. Here the swipe still says only where (the angle), how (along the ground or lofted,
   or a tap to defend) and when; this file picks the stroke that a batter would play to that ball in that direction,
   and gives its shape:
     - hit: the blade's direction at contact (from the hands to the toe), so a cut or a pull meets the ball with a
       flat bat and a drive with a straight one (bat3d.js: strike puts the sweet spot on the ball along it);
     - fin: the follow-through, two poses of the hands and the blade after contact (the check-drive held up at the
       target, the high finish of a lofted drive, the bat wrapped round the shoulder after a pull, low on the off side
       after a cut); 'hold' keeps the bat where it met the ball (defence, a glance);
     - feet: how the feet move once he has picked it (back and across for a cut, the front foot opened for a pull, down
       on one knee for a sweep, the front leg cleared for a slog), added to the stride the length gives.
   Positions and directions are in the batter's own frame, for a right-hander: [along, off, up], along towards the
   bowler, off to the off side, up; metres from his feet. A left-hander mirrors off. No three.js here: plain arrays,
   so the choice can be tested in node. */
'use strict';

const B3SHOT = (() => {
  const S = {
    // name: words shown after the ball; foot: the stride ('front' from the length unless short, 'back' always back)
    fwdDef:   {name: 'Forward defence', hit: [-0.2, 0, -1], fin: 'hold'},
    backDef:  {name: 'Back-foot defence', foot: 'back', hit: [-0.12, 0, -1], fin: 'hold'},
    straight: {name: 'Straight drive', hit: [-0.04, 0, -1], fin: [[0.12, [0.48, 0.24, 1.12], [0.62, 0.05, 0.78]], [0.4, [0.42, 0.16, 1.4], [0.3, -0.05, 0.95]]]},
    cover:    {name: 'Cover drive', hit: [-0.04, 0.22, -1], fin: [[0.12, [0.44, 0.46, 1.08], [0.5, 0.48, 0.7]], [0.42, [0.3, 0.26, 1.46], [0.02, -0.2, 1]]],
      feet: {front: [0.05, 0.08]}},
    square:   {name: 'Square drive', hit: [0.05, 0.4, -0.95], fin: [[0.12, [0.3, 0.6, 1.0], [0.25, 0.85, 0.45]], [0.42, [0.2, 0.32, 1.42], [-0.1, -0.1, 1]]],
      feet: {front: [0, 0.12]}},
    onDrive:  {name: 'On drive', hit: [-0.04, -0.15, -1], fin: [[0.12, [0.44, 0.02, 1.1], [0.5, -0.35, 0.75]], [0.42, [0.3, -0.04, 1.45], [0.1, -0.4, 0.9]]],
      feet: {front: [0, -0.05]}},
    flick:    {name: 'Flick off the pads', hit: [-0.06, -0.3, -1], fin: [[0.12, [0.32, -0.08, 1.04], [0.35, -0.85, 0.1]], [0.4, [0.2, -0.18, 1.26], [-0.1, -0.75, 0.65]]],
      feet: {front: [0, 0.06]}},
    glance:   {name: 'Leg glance', hit: [-0.12, -0.25, -1], fin: [[0.14, [0.16, -0.04, 0.98], [-0.32, -0.45, -0.85]], [0.4, [0.16, -0.04, 1.0], [-0.32, -0.45, -0.85]]]},
    glide:    {name: 'Late cut', hit: [0.08, 0.6, -0.8], fin: [[0.12, [0.12, 0.56, 0.88], [-0.4, 0.5, -0.75]], [0.4, [0.12, 0.54, 0.92], [-0.4, 0.5, -0.75]]],
      feet: {back: [0, 0.12]}},
    cut:      {name: 'Cut', foot: 'back', hit: [0.45, 0.8, -0.35], fin: [[0.12, [0.22, 0.82, 0.92], [0.18, 0.8, -0.55]], [0.4, [0.06, 0.66, 1.05], [-0.55, 0.5, -0.66]]],
      feet: {back: [0.06, 0.26]}},
    punch:    {name: 'Back-foot punch', foot: 'back', hit: [-0.06, 0.12, -1], fin: [[0.12, [0.36, 0.3, 1.2], [0.4, 0.2, 0.9]], [0.4, [0.32, 0.26, 1.32], [0.3, 0.1, 0.95]]],
      feet: {back: [0.06, 0.1]}},
    pull:     {name: 'Pull', foot: 'back', hit: [0.35, 0.93, 0.05], fin: [[0.12, [0.16, -0.24, 1.26], [-0.2, -0.95, 0.2]], [0.42, [-0.1, -0.34, 1.46], [-0.85, -0.2, 0.5]]],
      feet: {back: [-0.18, 0.1], front: [0.04, -0.16]}},
    hook:     {name: 'Hook', foot: 'back', hit: [0.2, 0.9, 0.35], fin: [[0.12, [0.1, -0.3, 1.46], [-0.3, -0.9, 0.45]], [0.42, [-0.15, -0.26, 1.62], [-0.8, 0, 0.6]]],
      feet: {back: [-0.22, 0.12], front: [0.04, -0.2]}},
    sweep:    {name: 'Sweep', hit: [0.55, 0.82, -0.15], kneel: true, fin: [[0.12, [0.22, -0.2, 0.56], [-0.3, -0.95, -0.05]], [0.42, [0.02, -0.34, 0.66], [-0.75, -0.6, 0.15]]],
      feet: {front: [0.22, 0.12], back: [-0.12, 0.08]}},
    slogSweep: {name: 'Slog sweep', hit: [0.4, 0.86, 0.15], kneel: true, fin: [[0.12, [0.16, -0.24, 0.78], [-0.3, -0.9, 0.3]], [0.42, [-0.1, -0.24, 1.22], [-0.8, -0.2, 0.55]]],
      feet: {front: [0.2, 0.08], back: [-0.1, 0.06]}},
    loftDrive: {name: 'Lofted drive', hit: [0, 0, -1], fin: [[0.12, [0.42, 0.12, 1.36], [0.6, 0, 0.8]], [0.42, [0, -0.1, 1.72], [-0.75, -0.25, 0.6]]]},
    loftCover: {name: 'Lofted cover drive', hit: [0, 0.22, -1], fin: [[0.12, [0.4, 0.4, 1.32], [0.5, 0.45, 0.75]], [0.42, [0.02, 0.05, 1.7], [-0.7, -0.3, 0.62]]],
      feet: {front: [0.05, 0.08]}},
    slog:     {name: 'Slog over midwicket', hit: [0.25, 0.6, -0.7], fin: [[0.12, [0.2, -0.26, 1.22], [-0.1, -0.9, 0.4]], [0.42, [-0.1, -0.2, 1.62], [-0.8, -0.1, 0.6]]],
      feet: {front: [0, -0.24]}},
    upper:    {name: 'Upper cut', foot: 'back', hit: [0.2, 0.75, 0.25], fin: [[0.12, [0.06, 0.6, 1.5], [-0.4, 0.6, 0.65]], [0.4, [-0.05, 0.5, 1.6], [-0.7, 0.3, 0.65]]],
      feet: {back: [0.04, 0.2]}},
  };

  /* the stroke for a ball and a swipe. d: the delivery (len: yorker / full / good / short, spin, lineAtBat: off side
     + in metres, ft: a full toss); sh: {intent: block / ground / loft, angle: degrees from straight, + to the off
     side for this batter}. Leaves have no stroke. */
  function choose(d, sh) {
    if (!sh || sh.intent === 'leave') return null;
    const short = d.len === 'short' && !d.ft, a = sh.angle || 0, loft = sh.intent === 'loft';
    if (sh.intent === 'block') return short ? 'backDef' : 'fwdDef';
    if (short) {
      if (a > 125) return 'glide';
      if (a > 55) return loft ? 'upper' : 'cut';
      if (a < -125) return 'glance';
      if (a < -25) return loft ? 'hook' : 'pull';
      return loft ? (a < 0 ? 'hook' : 'loftDrive') : 'punch';
    }
    // a spinner's ball, pitched up or on a length, played square or fine on the leg side: swept
    if (d.spin && !d.ft && (d.len === 'good' || d.len === 'full') && a < -55) return loft ? 'slogSweep' : 'sweep';
    if (a > 125) return 'glide';
    if (a < -125) return 'glance';
    if (loft) {
      if (a < -30) return 'slog';
      if (a > 30) return 'loftCover';
      return 'loftDrive';
    }
    if (a > 80) return (d.lineAtBat || 0) > 0.28 ? 'cut' : 'square';
    if (a > 22) return 'cover';
    if (a >= -14) return 'straight';
    if (a >= -50) return (d.lineAtBat || 0) < -0.02 ? 'flick' : 'onDrive';
    return 'flick';
  }
  return {S, choose};
})();
if (typeof module !== 'undefined') module.exports = B3SHOT;
