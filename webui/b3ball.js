/* The ball, and how a shot at it is judged, for the 3D batting view (bat3d.js), without the scene: no three.js, no
   page, so it runs, and is tested, in node (tests/test_ballphys.py, tests/test_judge.js).
     - makeDelivery(q): the ball for a question from the engine: line, length, pace, swing, turn, its path
       (ballphys.js), drawn from the bowler's kind, the phase (hawkeye.js), the ball's age and the pitch, seeded by
       the question; contactAt(d, fw) where it meets the bat, for his footwork (none: where the length puts him).
     - judge(d, shot, q): the shot's quality and timing from when and where he swung (and the stroke: b3shots.js);
       meet(d, shot, q, tc): where the ball met the bat (the middle, an edge, a miss).
   The level (how wide the timing window is) and the timing offset (ms) are the page's: setTiming gives them; by
   default Normal and 0. Needs BP (ballphys.js) and HK (hawkeye.js); B3SHOT (b3shots.js) if a shot has a stroke. */
'use strict';

const B3BALL = (() => {
  /* how hard: the timing window times this (Cricket Red, BLIC and Real Cricket all have levels; docs/engine_overnight.md) */
  const LEVELS = {easy: {w: 1.5, word: 'Easy'}, normal: {w: 1, word: 'Normal'}, hard: {w: 0.7, word: 'Hard'}};
  const LEAD = 0.08;                 // s from the swipe to the bat meeting the ball
  let TIMING = {offset: () => 0, level: () => 'normal'};
  const setTiming = t => { TIMING = {...TIMING, ...t}; };

  function rng(seed) {                       // mulberry32, as highlight.js
    let a = 0;
    for (const ch of String(seed)) a = Math.imul(a ^ ch.charCodeAt(0), 2654435761) >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0; let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const U = (r, a, b) => a + (b - a) * r();
  const pickW = (r, w) => { let u = r() * Object.values(w).reduce((a, b) => a + b, 0); for (const k in w) { u -= w[k]; if (u <= 0) return k; } return Object.keys(w)[0]; };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const lerp = (a, b, k) => a + (b - a) * k;
  const angDist = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const D2R = Math.PI / 180;

  /* ------------------------------------------------------------------ the delivery */
  /* the match's pitch and outfield (ballphys.js: ground): from the engine's conditions, else drawn for the match
     (the pitch) and the ground (the outfield) */
  function groundOf(q) {
    const st = q.state || {};
    return BP.ground(st.ground, rng(`pitch|${q.match_key || ''}`)(), rng(`outfield|${st.venue || q.match_key || ''}`)());
  }
  /* how worn the pitch is: a little in the second innings, and by the over; in a Test, by the day (0 to 1 on day 5) */
  function wearOf(q) {
    const st = q.state || {};
    const day = st.day ? (st.day - 1) / 4 : (st.innings || 1) > 1 ? 0.12 : 0;
    return clamp(day + 0.08 * Math.min(1, (q.over || 1) / 50), 0, 1);
  }
  function makeDelivery(q) {
    const seed = `${q.match_key || ''}|${q.state && q.state.innings}|${q.over}.${q.ball}|${q.id}`;
    const r = rng(seed);
    const kind = String(q.bowler.kind || '').toLowerCase();
    const spin = /spin|orthodox|wrist|break|googly|slow/.test(kind);
    const leftArm = q.bowler.arm === 'left' || /left arm/.test(kind);
    const hand = (q.striker.hand || q.hand || 'right') === 'left' ? -1 : 1;
    const ph = q.phase || 'middle';
    const fmt = (q.state && q.state.format) || 't20';
    const name = (q.bowler && q.bowler.name) || kind;
    const me = rng(`bowler|${name}`), match = rng(`square|${q.match_key || ''}`);
    // the length, the line and the pace from ball tracking (hawkeye.js: real deliveries by format, phase and the
    // bowler's kind); the rules below are kept for a page without the tables
    let len, pitchZ, speed, line = null, slower = false, ft = false;
    const yT = HK.length(fmt, kind, ph, q.over, r);
    if (yT !== null) {
      // a full toss: the tables' first bin holds the balls that would have pitched within 0.25 m of the stumps or
      // past them (2.3% in a T20, 1% in an ODI). It is aimed at a spot behind the stumps, so it reaches the bat on
      // the full, mostly below the knee as real ones are: tracked, they would have landed a median 0.7 m behind
      // the stumps, 0.2 m in front to 2.4 m behind (research doc, 9.12)
      ft = yT < 0.25;
      const y = ft ? 0.25 - 2.85 * Math.pow(rng(`ftoss|${seed}`)(), 1.6) : clamp(yT, 0.85, 13.5);
      pitchZ = -y;
      // the bowler's own pace (drawn from his name, so it holds ball to ball), then this ball's (slower balls too)
      const dv = HK.speedDelta(fmt, kind, ph, q.over, r) ?? 0;
      speed = HK.bowlerSpeed(fmt, kind, me()) + dv;
      slower = !spin && dv < -4.5;
      speed = spin ? clamp(speed, 17, 30) : clamp(speed, 24, 44);
      len = ft ? 'full' : HK.word(y, spin, speed);            // by the time from the bounce to the bat
      line = clamp(HK.line(fmt, kind, len, r) ?? 0.1, -0.45, 0.75);
    } else {
      len = pickW(r, spin ? {yorker: 4, full: 34, good: 52, short: 10}
        : ph === 'death' ? {yorker: 30, full: 22, good: 26, short: 22}
        : ph === 'powerplay' ? {yorker: 5, full: 30, good: 45, short: 20} : {yorker: 8, full: 24, good: 43, short: 25});
      const Z = spin ? {yorker: [-1.5, -0.9], full: [-3.2, -2.0], good: [-5.0, -3.3], short: [-7.0, -5.6]}
        : {yorker: [-1.6, -0.9], full: [-4.4, -2.4], good: [-8.0, -5.6], short: [-11.5, -8.6]};
      pitchZ = U(r, ...Z[len]);
      speed = spin ? U(r, 21.5, 25) : /^fast$/.test(kind) ? U(r, 38.5, 41.5) : /fast medium/.test(kind) ? U(r, 36, 39)
        : /medium fast/.test(kind) ? U(r, 34, 37) : U(r, 31, 34.5);
    }
    // the ball's age in overs: one ball in a T20; two new balls, one from each end, in an ODI (each does half)
    const age = Math.max(0, ((q.over || 1) - 1 + (q.ball || 0) / 6) / (fmt === 'odi' ? 2 : 1));
    let turn = 0, cs = 0, sw = null, w = null, ball = null, turnEst = 0, wrist = false;
    const arm = leftArm ? -1 : 1;
    if (spin) {
      // spin (ballphys.js): a rate in rev/s and an axis made of topspin, side spin (turns it off the pitch) and a
      // tilt (drift in the air, the other way to the turn). Finger spinners turn it away from the bowling arm's
      // side (a right-arm off-break turns into a right-hander), wrist spinners the other way, and each has its
      // other balls: the arm ball (backspin, goes on with the arm), the googly (a wrist spinner's ball that turns
      // the finger spinner's way), the top-spinner (dips and bounces) and the flipper (backspin: skids on low).
      // The rates are the measured 25-38 rev/s; the mixes are a guess.
      wrist = /leg spin|wrist|googly/.test(kind) || (!/off spin|orthodox|finger/.test(kind) && me() < 0.4);
      const stock = (wrist ? 1 : -1) * arm;               // the direction (x) the stock ball turns
      const v = wrist ? pickW(r, {'Leg-break': 68, 'Googly': 15, 'Top-spinner': 10, 'Flipper': 7})
        : pickW(r, {[arm > 0 ? 'Off-break' : 'Left-arm spin']: 82, 'Arm ball': 18});
      ball = v === 'Leg-break' && arm < 0 ? 'Left-arm wrist spin' : v;
      const A = {'Googly': [0.55, 0.7, 0.3, -1, 28, 37], 'Top-spinner': [0.95, 0.15, 0.1, 1, 28, 37],
        'Flipper': [-0.85, 0.3, 0.1, 1, 22, 30], 'Arm ball': [-0.6, 0.1, 0.2, -1, 15, 22]}[v]
        || (wrist ? [0.6, 0.65, 0.35, 1, 28, 37] : [0.45, 0.75, 0.35, 1, 24, 32]);
      const way = stock * A[3];
      const fr = [A[0] + U(r, -0.1, 0.1), A[1] + U(r, -0.1, 0.1), A[2] + U(r, -0.08, 0.08)];
      const m = Math.hypot(...fr), rate = U(r, A[4], A[5]) * 2 * Math.PI / m;
      w = [fr[0] * rate, -way * fr[2] * rate, -way * fr[1] * rate];
      if (v === 'Flipper' || v === 'Arm ball') speed += U(r, 1, 2);
      if (v === 'Arm ball') cs = -way * U(r, 0.04, 0.1);      // held across the seam: it goes on, a touch away
      else cs = U(r, -0.02, 0.02);
      turnEst = way * 0.9 * fr[1] / m;
    } else {
      // the seam bowler's backspin, about 8-13 rev/s (it holds the seam up and lifts the ball a little)
      w = [-U(r, 8, 13) * 2 * Math.PI, U(r, -4, 4), U(r, -4, 4)];
      // seam movement: more off a new ball
      turn = U(r, -0.45, 0.45) * (1.3 - 0.55 * Math.min(1, age / 30));
      // swing (ballphys.js: swing): a bowler has a stock ball (away from a right-hander for most right-armers,
      // into him for most left-armers) and bowls it 7 times in 10; the square wears the ball at its own rate
      const away = me() < (leftArm ? 0.4 : 0.6);
      const out = r() < 0.7 ? away : !away;
      sw = BP.swing(r, speed, age, (out ? 1 : -1) * hand, U(match, 0.5, 1.2));
      cs = sw.cs;
      turnEst = turn;
    }
    // the line where it passes the stumps, off side positive for this batter, then the spot that gives it
    if (line === null) {
      line = clamp(0.1 + 0.13 * (r() + r() + r() - 1.5) * 1.6, -0.3, 0.55);
      if (len === 'yorker' && ph === 'death' && r() < 0.35) line = U(r, 0.35, 0.6);   // a wide yorker
    }
    // a wide, at the engine's rate for this bowler (the question's p_wide), so the call goes with where the ball went:
    // the engine is told which (played: shot.wide). Where it goes is from tracking (63% down the leg side in a T20),
    // pushed past the line a wide is called at: behind the batter's legs, or past the guideline outside off
    const pw = (q.bowler && q.bowler.p_wide) || 0, rw = rng(`wide|${seed}`);
    const wide = pw > 0 && rw() < pw;
    if (wide) {
      const x = HK.wideLine(fmt, kind, rw) ?? (rw() < 0.63 ? -0.9 : 1.05);
      line = x > 0 ? clamp(x, 0.98, 1.35) : clamp(x, -1.15, -0.85);
    }
    // the release: quick bowlers let go at about 2 m (taller ones higher), spinners a little lower; over the
    // wicket the hand is just off the stumps, round the wicket wider on the other side. Round is chosen for the
    // over, mostly when the arm and the batter's hand differ (a right-armer to a left-hander)
    const ov = rng(`round|${q.match_key || ''}|${q.state && q.state.innings}|${q.over}|${name}|${hand}`);
    const across = (leftArm ? -1 : 1) !== hand;
    const round = ov() < (across ? (spin ? 0.7 : 0.45) : (spin ? 0.1 : 0.08));
    const relX = arm * (round ? -U(me, 0.65, 0.9) : (spin ? U(me, 0.2, 0.3) : U(me, 0.3, 0.45)));
    const relY = spin ? U(me, 1.8, 1.95) : U(me, 1.9, 2.12);
    // the spot that gives that line: on the straight line from the hand to it (so round the wicket comes in at an
    // angle), less the turn after the bounce; ballphys aims for the spot with the swing included
    const zr = -BP.PITCH_LEN + BP.CREASE + 0.5, after = Math.abs(pitchZ) / (speed * 0.8);
    // the pitch: this ball's bounce (some keep low, some climb, more as it wears) and grip, and the seam's bite
    const G = groundOf(q), wear = wearOf(q), rb = rng(`bounce|${seed}`);
    const pb = BP.pitchBall(G, wear, Math.sqrt(-2 * Math.log(1 - rb())) * Math.cos(2 * Math.PI * rb()));
    turn *= pb.seam;
    const pitchX = relX + (line * hand - relX) * (pitchZ - zr) / -zr - (spin ? turnEst : turn) * after;
    // which action he bowls with (b3body.js): a fast bowler's or a medium-pacer's; a wrist or a finger spinner's
    const fast = !spin && /fast/.test(kind) && !/medium fast/.test(kind);
    const d = {seed, len, spin, wrist, fast, speed, cs, turn, w, ball, pitchX, pitchZ, relX, relY, round, sw, age, ground: G, pb, wear,
      e: (spin ? 0.52 : 0.56) * pb.e, mu: (spin ? 0.42 : 0.33) * pb.mu, hand, line, arm, slower, ft, wide};
    let f = BP.deliver(d);
    // a swinging or turning ball keeps moving after the bounce: the bowler starts it wider so it arrives on the line
    for (let i = 0; i < 3 && f.stumps && Math.abs(line * hand - f.stumps.p[0]) > 0.01; i++) {
      d.pitchX += (line * hand - f.stumps.p[0]) * (pitchZ - zr) / -zr;
      d.el = f.el; d.az = f.az;
      f = BP.deliver(d);
    }
    d.path = f.path; d.bounce = f.bounce; d.hits = f.hits; d.stumpsAt = f.stumps;
    // how much it turned off the pitch (degrees, + to the batter's off side)
    const bi = f.path.indexOf(f.bounce);
    if (bi > 0) {
      const ang = v => Math.atan2(v[0], v[2]) * 180 / Math.PI;
      d.turned = (ang(f.bounce.v) - ang(f.path[bi - 1].v)) * hand;
    }
    contactAt(d, null);
    return d;
  }
  /* where and when the bat should meet the ball, for the footwork he chose (fw: {kind, adv}, or null: the length
     picks it, front foot unless it is short). Forward, at the pitch of the ball (a yorker at the bounce) or 1.85 m
     out; back, 0.85 m out; forward to a short one, 1.45 m out, higher. Down the pitch (out) he meets it adv m further
     on, before it has done much off the pitch (a good length becomes a half-volley or a full toss). Across (off) or
     away to leg (leg), 0.3 m, the ball's line is that much further to leg or off of him. Run again when he moves. */
  const SHUFFLE = 0.3;
  function contactAt(d, fw) {
    const k = fw && fw.kind, short = d.len === 'short';
    const fwd = k === 'front' || k === 'out' ? true : k === 'back' ? false : !short;
    d.zc = k === 'out' ? -1.85 - fw.adv : !fwd ? -0.85 : short ? -1.45 : d.ft ? -1.4 : Math.max(d.pitchZ, -1.85);   // a full toss: met in the air, in front
    const c = BP.first(d.path, s => s.p[2] >= d.zc) || d.path[d.path.length - 1];
    d.tc = c.t; d.contact = c;
    // when it reaches the front pad (back pad, for a short one): a swing that has not started by then is no shot
    d.padT = Math.max(c.t, (BP.first(d.path, s => s.p[2] >= d.zc - 0.05) || c).t);
    d.lineAtBat = c.p[0] * d.hand - (k === 'off' ? SHUFFLE : k === 'leg' ? -SHUFFLE : 0);   // off side positive, from where he is
    // the shot that suits it (field angle): short = cut or pull; otherwise with the line, straighter when full
    const lo = d.lineAtBat;
    d.ideal = short && k !== 'out' ? (lo > 0.06 ? 85 : -75)
      : clamp(lo >= 0 ? 8 + 150 * lo : 8 + 420 * lo, -110, 100) * (d.len === 'yorker' ? 0.6 : 1);
  }
  /* how the footwork suits the ball, added to the shot's quality: forward to a bouncer or back to a yorker is the
     wrong foot; down the pitch to a spinner smothers the turn and makes a length ball a full one, to a quick it is a
     gamble, to a short one a mistake */
  function feetFit(d, fw) {
    const k = fw && fw.kind;
    if (!k || k === 'leg' || k === 'off') return 0;
    const L = d.len;
    if (k === 'front') return L === 'short' && !d.ft ? -0.25 : 0.03;
    if (k === 'back') return L === 'yorker' ? -0.35 : L === 'full' && !d.ft ? -0.2 : L === 'good' ? (d.spin ? 0.02 : -0.05) : 0.05;
    return (L === 'short' && !d.ft ? -0.4 : 0) + (d.spin ? 0.12 : -0.12) + (fw.adv < 0.8 ? -0.05 : 0);   // out
  }

  /* the stroke's own measure of the ball (b3shots.js: suit), and whether it is an improvised one; none without a stroke */
  const strokeSuit = (d, shot) => shot.stroke && typeof B3SHOT !== 'undefined' ? B3SHOT.suit(d, shot.stroke, shot) : null;
  const strokeHard = shot => !!(shot.stroke && typeof B3SHOT !== 'undefined' && (B3SHOT.S[shot.stroke] || {}).hard);
  /* how well the shot was played: timing against the bat meeting the ball, direction against the ball's line */
  function judge(d, shot, q) {
    const fmt = (q.state && q.state.format) || 't20';
    const sr = q.striker.sr || (fmt === 'odi' ? 85 : 130), par = fmt === 'odi' ? 85 : 130;
    const W = 75 * (0.85 + 0.3 * (q.striker.settled || 0)) * clamp(Math.sqrt(sr / par), 0.8, 1.25) * (d.spin ? 1.25 : 1)
      * LEVELS[TIMING.level()].w;
    if (shot.intent === 'leave') return {q: d.hits ? -1 : 0.2, err: null, W, dirOk: null};
    const err = (shot.t + LEAD - d.tc) * 1000 - TIMING.offset();
    const a = Math.abs(err);
    const t = a <= W ? 1 - a / W : -Math.min(1, (a - W) / (2 * W));
    const ff = feetFit(d, shot.fw);
    if (shot.intent === 'block') return {q: clamp(0.8 * t - 0.1 + ff, -1, 1), err, W, dirOk: null};
    // an improvised stroke (scoop, ramp, paddle, reverse sweep...) is judged by how the ball suits it, not by its
    // direction against the line (a scoop goes fine whatever the line), and is riskier: less room in the timing
    const su = strokeSuit(d, shot), hard = strokeHard(shot);
    const dd = su !== null ? su : clamp(1 - Math.max(0, angDist(shot.angle, d.ideal) - 35) / 55, -1, 1);
    const th = hard ? (a <= 0.8 * W ? 1 - a / (0.8 * W) : -Math.min(1, (a - 0.8 * W) / (1.6 * W))) : t;
    let raw = 0.65 * th + 0.35 * dd + ff - (hard ? 0.06 : 0);
    if (shot.intent === 'loft' && d.len === 'yorker' && shot.stroke !== 'helicopter' && shot.stroke !== 'scoop') raw -= 0.35;
    return {q: clamp(raw - 0.25, -1, 1), err, W: hard ? 0.8 * W : W, dirOk: dd > 0.5};
  }

  /* where the ball met the bat (design C, research doc 9.9). The blade is 108 mm wide (the law's limit) with its
     sweet spot about 160 mm from the toe. u: how far across the face from its middle line the ball's centre came,
     in mm, + towards the off-side edge; v: how far along the blade from the sweet spot, + towards the handle.
       - Timing moves it across: late, the bat has not come round, so the ball is out towards the outside edge;
         early, in towards the inside edge. Inside the window 24 mm per window's width (still the middle); past it
         the bat is off the ball's line and it grows 90 mm per window: 1.2 windows out is an edge, 1.75 a miss.
         The window is the batter's (judge), so a better or more settled batter has more room.
       - Playing across the line puts it on the outside half with the face closing (a leading edge); playing too
         square to a straight ball, the inside half: 1.2 mm per degree past 30 degrees off the ball's line.
       - Late movement: how far the seam or the turn moved it off the pitch before it reached the bat. The batter
         allows for most of it: all but a quarter of the seam, all but an eighth of the turn (he sees the spin),
         a little more when settled; a spinner's turn only over the last READ m (going back gives him time to
         watch it: research doc 9.11).
       - The bounce: a ball that climbed or kept low meets the bat higher or lower than the pitch's usual would
         (half of it allowed for).
     Off the middle |u| <= 40, an edge to 90 (thick to 70, thin beyond), past that a miss; under the toe (v below
     -190) a miss, above the shoulder (v over 360) the gloves or the shoulder of the bat, an edge.
     Tuned so that a typical player (three swipes in four within 0.7 of the window, one in four within two windows,
     the aim 25 degrees either way) middles 76% of balls, edges 13% and misses 11%: what the engine itself implies
     for a T20 (engine/ballmodel.py, CONTACT_GIVEN). */
  const MID = 40, THIN = 66, MISS = 90, TOE = -190, TOP = 360, READ = 2.5;
  function meet(d, shot, q, tc) {
    if (shot.intent === 'leave') return null;
    const rc = rng(`contact|${d.seed}`), gz = () => Math.sqrt(-2 * Math.log(1 - rc())) * Math.cos(2 * Math.PI * rc());
    const block = shot.intent === 'block';
    const x = (shot.err || 0) / shot.W, ax = Math.abs(x);
    const uT = (block ? 0.75 : 1) * Math.sign(x) * (ax <= 1 ? 24 * ax : 24 + 90 * (ax - 1));
    const da = ((shot.angle - d.ideal + 540) % 360) - 180;           // + aimed more to the off side than the ball wants
    // (an improvised stroke has its own direction: off a ball that does not suit it, it takes the outside half)
    const su = block ? null : strokeSuit(d, shot);
    const uA = block ? 0 : su !== null ? 70 * Math.max(0, 0.3 - su) : -1.2 * Math.sign(da) * Math.max(0, Math.abs(da) - 30);
    const at = BP.at(d.path, tc), after = d.bounce && d.bounce.t < tc ? Math.abs(at.p[2] - d.bounce.p[2]) : 0;
    // a spinner's turn is watched: what can still be misread is the turn over the last READ m (going back to a short
    // one gives him longer to see it, not more to misjudge). The seam's movement counts in full.
    const moved = Math.sin((d.turned || 0) * D2R) * (d.spin ? Math.min(after, READ) : after);   // off side +
    const unread = (d.spin ? 0.12 : 0.25) * (1.2 - 0.4 * ((q.striker && q.striker.settled) || 0));
    const uM = 1000 * unread * moved;
    const u = uT + uA + uM + 6 * gz();
    let v = 25 * gz();
    if (d.bounce && d.bounce.t < tc) v += 500 * d.bounce.v[1] * (1 - d.ground.e / d.pb.e) * (tc - d.bounce.t);
    const au = Math.abs(u);
    let cls = 'middle', edge = null;
    if (au > MISS || v < TOE) cls = 'miss';
    else if (v > TOP) { cls = 'edge'; edge = 'top'; }
    else if (au > MID) { cls = 'edge'; edge = u < 0 ? 'inside' : uA > Math.max(uT, uM, 0) ? 'leading' : 'outside'; }
    return {cls, edge, thick: au < THIN, u, v, uT, uA, uM, moved};
  }

  return {rng, U, pickW, clamp, lerp, angDist, D2R, LEVELS, LEAD, setTiming, groundOf, wearOf, makeDelivery, contactAt, feetFit, judge, meet};
})();
if (typeof module !== 'undefined') module.exports = B3BALL;
