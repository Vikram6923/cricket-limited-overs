/* Strokes for the 3D batting view (docs/engine_overnight.md, step 2). Cricket games show a real cricket shot for each
   ball: Cricket Red picks one of 22 strokes from the swipe and the ball, Cricket 07 picks the foot from the length,
   Real Cricket sells 650 of them. Here the swipe still says only where (the angle), how (along the ground or lofted,
   or a tap to defend) and when; this file picks the stroke that a batter would play to that ball in that direction,
   and gives its shape:
     - top: the hands and the blade at the top of the backlift (the pull, hook and cut lift highest, defence least;
       the toe goes out to the slips or gully: the lateral backlift of most international batters);
     - via: the swing halfway down, the blade's direction there (a drive's bat points back down the pitch, a pull's
       or a cut's out to the off side) and how far the hands' path bows from a straight line;
     - ds: the downswing's length, s (0.3 s for a pull, 0.32 for a drive, 0.18 for a late cut);
     - hit: the blade's direction at contact (from the hands to the toe), so a cut or a pull meets the ball with a
       flat bat and a drive with a straight one (bat3d.js: strike puts the sweet spot on the ball along it);
     - fin: the follow-through, two poses of the hands and the blade after contact (the check-drive held up at the
       target, the high finish of a lofted drive, the bat wrapped round the shoulder after a pull, low on the off side
       after a cut); 'hold' keeps the bat where it met the ball (defence, a glance);
     - feet: how the feet move once he has picked it (back and across for a cut, the front foot opened for a pull, down
       on one knee for a sweep, the front leg cleared for a slog), added to the stride the length gives.
   The phases and numbers they come from are in docs/batting_strokes.md.
   Positions and directions are in the batter's own frame, for a right-hander: [along, off, up], along towards the
   bowler, off to the off side, up; metres from his feet. A left-hander mirrors off. No three.js here: plain arrays,
   so the choice can be tested in node. */
'use strict';

const B3SHOT = (() => {
  const S = {
    // name: words shown after the ball; foot: the stride ('front' from the length unless short, 'back' always back)
    fwdDef:   {name: 'Forward defence',
      top: [[0.04, 0.3, 1.08], [-0.55, 0.3, 0.4]], via: [[-0.04, 0, -0.02], [-0.55, 0.15, -0.65]], ds: 0.25, hit: [-0.2, 0, -1], fin: 'hold'},
    backDef:  {name: 'Back-foot defence',
      top: [[0, 0.28, 1.16], [-0.5, 0.3, 0.45]], via: [[-0.03, 0, -0.02], [-0.5, 0.12, -0.7]], ds: 0.25, foot: 'back', hit: [-0.12, 0, -1], fin: 'hold'},
    straight: {name: 'Straight drive',
      top: [[-0.06, 0.28, 1.24], [-0.6, 0.42, 0.68]], via: [[-0.1, 0.02, -0.05], [-0.92, 0.25, -0.15]], ds: 0.32, hit: [-0.04, 0, -1], fin: [[0.12, [0.48, 0.24, 1.12], [0.62, 0.05, 0.78]], [0.4, [0.42, 0.16, 1.4], [0.3, -0.05, 0.95]]]},
    cover:    {name: 'Cover drive',
      top: [[-0.06, 0.3, 1.24], [-0.55, 0.45, 0.7]], via: [[-0.1, 0.04, -0.05], [-0.85, 0.42, -0.2]], ds: 0.32, hit: [-0.04, 0.22, -1], fin: [[0.12, [0.44, 0.46, 1.08], [0.5, 0.48, 0.7]], [0.42, [0.3, 0.26, 1.46], [0.02, -0.2, 1]]],
      feet: {front: [0.05, 0.08]}},
    square:   {name: 'Square drive',
      top: [[-0.05, 0.32, 1.26], [-0.5, 0.5, 0.7]], via: [[-0.06, 0.08, -0.02], [-0.45, 0.85, 0.15]], ds: 0.3, hit: [0.05, 0.4, -0.95], fin: [[0.12, [0.3, 0.6, 1.0], [0.25, 0.85, 0.45]], [0.42, [0.2, 0.32, 1.42], [-0.1, -0.1, 1]]],
      feet: {front: [0, 0.12]}},
    onDrive:  {name: 'On drive',
      top: [[-0.06, 0.28, 1.24], [-0.6, 0.45, 0.66]], via: [[-0.1, 0, -0.05], [-0.85, 0.45, -0.12]], ds: 0.32, hit: [-0.04, -0.15, -1], fin: [[0.12, [0.44, 0.02, 1.1], [0.5, -0.35, 0.75]], [0.42, [0.3, -0.04, 1.45], [0.1, -0.4, 0.9]]],
      feet: {front: [0, -0.05]}},
    flick:    {name: 'Flick off the pads',
      top: [[-0.04, 0.28, 1.2], [-0.58, 0.42, 0.62]], via: [[-0.08, 0, -0.04], [-0.85, 0.42, -0.25]], ds: 0.28, hit: [-0.06, -0.3, -1], fin: [[0.12, [0.44, -0.1, 1.04], [0.72, -0.68, 0.05]], [0.4, [0.2, -0.18, 1.26], [-0.1, -0.75, 0.65]]],
      feet: {front: [0, 0.06]}},
    glance:   {name: 'Leg glance',
      top: [[0.02, 0.3, 1.12], [-0.55, 0.32, 0.48]], via: [[-0.04, 0, -0.02], [-0.55, 0.18, -0.62]], ds: 0.22, hit: [-0.12, -0.25, -1], fin: [[0.14, [0.16, -0.04, 0.98], [-0.32, -0.45, -0.85]], [0.4, [0.16, -0.04, 1.0], [-0.32, -0.45, -0.85]]]},
    glide:    {name: 'Late cut',
      top: [[-0.05, 0.32, 1.26], [-0.3, 0.5, 0.8]], via: [[0, 0.06, 0.02], [-0.1, 0.82, 0.3]], ds: 0.18, hit: [0.08, 0.6, -0.8], fin: [[0.12, [0.12, 0.56, 0.88], [-0.4, 0.5, -0.75]], [0.4, [0.12, 0.54, 0.92], [-0.4, 0.5, -0.75]]],
      feet: {back: [0, 0.12]}},
    cut:      {name: 'Cut',
      top: [[-0.05, 0.34, 1.34], [-0.35, 0.55, 0.75]], via: [[0.04, 0.1, 0.06], [0, 0.85, 0.5]], ds: 0.26, foot: 'back', hit: [0.45, 0.8, -0.35], fin: [[0.12, [0.22, 0.82, 0.92], [0.18, 0.8, -0.55]], [0.4, [0.06, 0.66, 1.05], [-0.55, 0.5, -0.66]]],
      feet: {back: [0.06, 0.26]}},
    punch:    {name: 'Back-foot punch',
      top: [[0, 0.3, 1.2], [-0.5, 0.4, 0.6]], via: [[-0.05, 0.02, -0.02], [-0.75, 0.25, -0.5]], ds: 0.24, foot: 'back', hit: [-0.06, 0.12, -1], fin: [[0.12, [0.36, 0.3, 1.2], [0.4, 0.2, 0.9]], [0.4, [0.32, 0.26, 1.32], [0.3, 0.1, 0.95]]],
      feet: {back: [0.06, 0.1]}},
    pull:     {name: 'Pull',
      top: [[-0.05, 0.28, 1.3], [-0.45, 0.4, 0.8]], via: [[-0.14, 0.06, -0.06], [-0.6, 0.75, 0.1]], ds: 0.3, foot: 'back', hit: [0.32, 0.93, -0.12], fin: [[0.12, [0.16, -0.24, 1.26], [-0.2, -0.95, 0.2]], [0.42, [-0.1, -0.34, 1.46], [-0.85, -0.2, 0.5]]],
      feet: {back: [-0.18, 0.1], front: [0.04, -0.16]}},
    hook:     {name: 'Hook',
      top: [[-0.05, 0.26, 1.36], [-0.4, 0.35, 0.85]], via: [[-0.12, 0.06, -0.02], [-0.55, 0.72, 0.4]], ds: 0.28, foot: 'back', hit: [0.2, 0.9, 0.35], fin: [[0.12, [0.1, -0.3, 1.46], [-0.3, -0.9, 0.45]], [0.42, [-0.15, -0.26, 1.62], [-0.8, 0, 0.6]]],
      feet: {back: [-0.22, 0.12], front: [0.04, -0.2]}},
    sweep:    {name: 'Sweep',
      top: [[0, 0.38, 1.0], [-0.45, 0.75, 0.45]], via: [[0.02, 0.08, 0], [0, 0.85, 0.35]], ds: 0.3, hit: [0.55, 0.82, -0.15], kneel: true, fin: [[0.12, [0.22, -0.2, 0.56], [-0.3, -0.95, -0.05]], [0.42, [0.02, -0.34, 0.66], [-0.75, -0.6, 0.15]]],
      feet: {front: [0.22, 0.12], back: [-0.12, 0.08]}},
    slogSweep: {name: 'Slog sweep',
      top: [[-0.05, 0.38, 1.12], [-0.5, 0.7, 0.5]], via: [[-0.02, 0.08, 0], [-0.2, 0.85, 0.4]], ds: 0.32, hit: [0.5, 0.84, -0.15], kneel: true, fin: [[0.12, [0.4, -0.12, 0.82], [-0.1, -0.95, 0.3]], [0.42, [-0.1, -0.24, 1.22], [-0.8, -0.2, 0.55]]],
      feet: {front: [0.2, 0.08], back: [-0.1, 0.06]}},
    loftDrive: {name: 'Lofted drive',
      top: [[-0.1, 0.28, 1.36], [-0.6, 0.4, 0.7]], via: [[-0.12, 0.02, -0.07], [-0.9, 0.3, -0.1]], ds: 0.34, hit: [0, 0, -1], fin: [[0.12, [0.42, 0.12, 1.36], [0.6, 0, 0.8]], [0.42, [0, -0.1, 1.72], [-0.75, -0.25, 0.6]]]},
    loftCover: {name: 'Lofted cover drive',
      top: [[-0.1, 0.3, 1.36], [-0.55, 0.45, 0.7]], via: [[-0.12, 0.04, -0.07], [-0.85, 0.42, -0.15]], ds: 0.34, hit: [0, 0.22, -1], fin: [[0.12, [0.4, 0.4, 1.32], [0.5, 0.45, 0.75]], [0.42, [0.02, 0.05, 1.7], [-0.7, -0.3, 0.62]]],
      feet: {front: [0.05, 0.08]}},
    slog:     {name: 'Slog over midwicket',
      top: [[-0.1, 0.3, 1.4], [-0.5, 0.4, 0.78]], via: [[-0.12, 0.06, -0.05], [-0.75, 0.55, -0.1]], ds: 0.32, hit: [0.25, 0.6, -0.7], fin: [[0.12, [0.2, -0.26, 1.22], [-0.1, -0.9, 0.4]], [0.42, [-0.1, -0.2, 1.62], [-0.8, -0.1, 0.6]]],
      feet: {front: [0, -0.24]}},
    upper:    {name: 'Upper cut',
      top: [[-0.05, 0.32, 1.34], [-0.4, 0.5, 0.75]], via: [[0, 0.08, 0.04], [-0.2, 0.9, 0.2]], ds: 0.24, foot: 'back', hit: [0.2, 0.75, 0.25], fin: [[0.12, [0.06, 0.6, 1.5], [-0.4, 0.6, 0.65]], [0.4, [-0.05, 0.5, 1.6], [-0.7, 0.3, 0.65]]],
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
