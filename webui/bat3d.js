/* Play shots yourself, in 3D (docs/physics_play_research.md, design B: the engine decides, the shot tilts the odds,
   the physics shows it). The person faces the ball from behind the striker and swipes at it (finger or mouse; keys
   too). How well the swipe is timed and aimed becomes a shot quality q in [-1, 1] and an intent (leave, block,
   ground, loft), and where the ball met the bat (off the middle, an edge, or missed: meet, design C); captain.js
   sends them with the ball's answer; the engine sets that ball's bars from the intent, moves the odds by q
   (engine/situation.py: SHOT_BARS, with_shot) and rolls the ball given the contact (engine/ballmodel.py). This
   file then shows what the engine decided, with a flight worked out to fit it (webui/ballphys.js).

   The delivery (line, length, pace, swing, turn, release) is drawn here from the bowler's kind, the phase (the
   length, line and pace from Hawk-Eye tracking: hawkeye.js), the ball's age (swing: ballphys.js) and the pitch (the engine's conditions for the match, worn by the innings),
   seeded by the question, so it is the same on a replay of the page; the engine does not see it. After the bat,
   the fielders chase with a reaction time, a sprinter's acceleration and a dive, and throw; the ball's path is
   chosen so that the fielder who would really get there makes the engine's result happen (plan; section 9.8).
   The people (joints, IK, the run cycle, the bowling action, the batter's stance and stride): b3body.js.
   Sounds: b3sound.js. Three.js (MIT) is vendored in webui/vendor/three and loaded only when this view is first
   opened. */
'use strict';

const BAT3D = (() => {
  let T = null, loading = null, S = null;
  const OFFSET_KEY = 'bat3d.offset', LOFT_KEY = 'bat3d.loft';
  const LEAD = 0.08;                 // s from the swipe to the bat meeting the ball
  const SLOW = 0.07;                 // the time scale at contact while the engine's answer is on its way
  const TRAIL_N = 160, TRAIL_LIFE = 1.4, TRAIL_GAP = 0.35;   // a struck ball's trail: points kept, s for each to fade, m between points
  const LEN_WORD = {yorker: 'Yorker', full: 'Full', good: 'Good length', short: 'Short'};
  const lsGetN = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : +v; } catch (e) { return d; } };
  const lsPut = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) { /* private window */ } };

  /* asked once, and the test context let go at once: a browser keeps about 16 WebGL contexts and drops the oldest
     past that, which was the view's own (asked before every ball, it went blank, the wrap's blue showing) */
  let canGL;
  function supported() {
    if (canGL === undefined) {
      try {
        const c = document.createElement('canvas'), gl = c.getContext('webgl2') || c.getContext('webgl');
        canGL = !!gl;
        if (gl) { const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }
      } catch (e) { canGL = false; }
    }
    return canGL;
  }
  function load() {
    // three.js, and the people's body (b3model.bin: research doc 9.13); without the body they are the shaped figures.
    // The motion-capture moves (b3moves.json) and bowling actions (b3bowl.json, only where the game's owner has
    // added the pack: see the README) too: without them the moves are the coded ones.
    const json = u => fetch(u).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (!loading) loading = Promise.all([import('/ui/vendor/three/three.module.js'),
      fetch('/ui/b3model.bin').then(r => (r.ok ? r.arrayBuffer() : null)).catch(() => null),
      json('/ui/b3moves.json'), json('/ui/b3bowl.json')]).then(([m, body, mv, bw]) => {
      T = m; B3BODY.init(m); B3BODY.moves(mv, bw);
      if (body) try { return B3BODY.model(body).ready; } catch (e) { /* the shaped figures, then */ }
    });
    return loading;
  }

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
    // the moment the bat should meet it: front foot unless it is short; a yorker at the bounce
    d.zc = len === 'short' ? -0.85 : ft ? -1.4 : Math.max(pitchZ, -1.85);   // a full toss: met in the air, in front
    const c = BP.first(f.path, s => s.p[2] >= d.zc) || f.path[f.path.length - 1];
    d.tc = c.t; d.contact = c;
    // when it reaches the front pad (back pad, for a short one): a swing that has not started by then is no shot
    d.padT = Math.max(c.t, (BP.first(f.path, s => s.p[2] >= d.zc - 0.05) || c).t);
    d.lineAtBat = c.p[0] * hand;                                 // off side positive
    // the shot that suits it (field angle): short = cut or pull; otherwise with the line, straighter when full
    const lo = d.lineAtBat;
    d.ideal = len === 'short' ? (lo > 0.06 ? 85 : -75)
      : clamp(lo >= 0 ? 8 + 150 * lo : 8 + 420 * lo, -110, 100) * (len === 'yorker' ? 0.6 : 1);
    return d;
  }

  /* how well the shot was played: timing against the bat meeting the ball, direction against the ball's line */
  function judge(d, shot, q) {
    const fmt = (q.state && q.state.format) || 't20';
    const sr = q.striker.sr || (fmt === 'odi' ? 85 : 130), par = fmt === 'odi' ? 85 : 130;
    const W = 75 * (0.85 + 0.3 * (q.striker.settled || 0)) * clamp(Math.sqrt(sr / par), 0.8, 1.25) * (d.spin ? 1.25 : 1);
    if (shot.intent === 'leave') return {q: d.hits ? -1 : 0.2, err: null, W, dirOk: null};
    const err = (shot.t + LEAD - d.tc) * 1000 - lsGetN(OFFSET_KEY, 0);
    const a = Math.abs(err);
    const t = a <= W ? 1 - a / W : -Math.min(1, (a - W) / (2 * W));
    if (shot.intent === 'block') return {q: clamp(0.8 * t - 0.1, -1, 1), err, W, dirOk: null};
    const dd = clamp(1 - Math.max(0, angDist(shot.angle, d.ideal) - 35) / 55, -1, 1);
    let raw = 0.65 * t + 0.35 * dd;
    if (shot.intent === 'loft' && d.len === 'yorker') raw -= 0.35;
    return {q: clamp(raw - 0.25, -1, 1), err, W, dirOk: dd > 0.5};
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
    const uA = block ? 0 : -1.2 * Math.sign(da) * Math.max(0, Math.abs(da) - 30);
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

  /* ------------------------------------------------------------------ the scene */
  // Geometries and materials are made once and shared: the people are rebuilt for every ball, so nothing new is
  // allocated after the first few balls. Materials are physically based (MeshStandardMaterial) under ACES tone
  // mapping; the sun casts real shadows near the pitch when graphics are Sharp (blob shadows elsewhere, and in Fast).
  const GEO = {}, MAT = {};
  const geo = (k, f) => GEO[k] || (GEO[k] = f());
  function mat(c, o = {}) {
    const k = c + JSON.stringify(o, (key, v) => (v && v.isTexture ? v.uuid : v));
    // cloth's sheen (the soft rim light on fabric), a helmet's clear coat and a weaker shine (GROUND) need the
    // physical material
    const M = o.sheen || o.clearcoat || o.specularIntensity !== undefined ? T.MeshPhysicalMaterial : T.MeshStandardMaterial;
    return MAT[k] || (MAT[k] = new M({color: c, roughness: 0.8, metalness: 0, ...o}));
  }
  const CLOTH = {sheen: 0.4, sheenRoughness: 0.7, sheenColor: '#ffffff'};
  /* fine grain for the grass close to the camera (a bump map, repeated every 1.5 m): blades catch the light */
  function grassBump() {
    const t = canvasTex(256, 256, (g, w, h) => {
      const r = rng('blades'); g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 2600; i++) { const v = 90 + Math.floor(r() * 120); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(r() * w, r() * h, 1, 2 + r() * 4); }
    }, {repeat: [1, 1]});
    t.colorSpace = T.NoColorSpace;
    return t;
  }
  let ANISO = 4;
  function canvasTex(w, h, draw, o = {}) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace; t.anisotropy = ANISO;
    if (o.repeat) { t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(...o.repeat); }
    return t;
  }
  function speckle(g, w, h, amt, r) {               // per-pixel grain, so a surface is not a flat colour up close
    const im = g.getImageData(0, 0, w, h), px = im.data;
    for (let i = 0; i < px.length; i += 4) { const n = (r() - 0.5) * amt; px[i] += n; px[i + 1] += n; px[i + 2] += n * 0.6; }
    g.putImageData(im, 0, 0);
  }
  function blotches(g, w, h, n, size, cols, alpha, r) {
    for (let i = 0; i < n; i++) {
      const x = r() * w, y = r() * h, s = size * (0.4 + r());
      const gr = g.createRadialGradient(x, y, 0, x, y, s);
      gr.addColorStop(0, cols[Math.floor(r() * cols.length)]); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = alpha * (0.5 + r()); g.fillStyle = gr; g.fillRect(x - s, y - s, 2 * s, 2 * s);
    }
    g.globalAlpha = 1;
  }
  /* the outfield: mowing stripes across the ground (and fainter ones along it), the square a shade paler, grain */
  function grassTex(R) {
    return canvasTex(1024, 1024, (g, w, h) => {
      const r = rng('grass'), px = w / (2 * R);              // canvas pixels per metre
      const cx = x => w / 2 + x * px, cz = z => h / 2 + (z - BP.CENTRE_Z) * px;   // canvas top = the bowler's end
      g.fillStyle = '#4c9a40'; g.fillRect(0, 0, w, h);
      const band = 5.2 * px;
      for (let i = 0; i * band < h; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,230,0.07)' : 'rgba(0,30,0,0.08)'; g.fillRect(0, i * band, w, band); }
      for (let i = 0; i * band * 2 < w; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,230,0.025)' : 'rgba(0,30,0,0.03)'; g.fillRect(i * band * 2, 0, band * 2, h); }
      g.fillStyle = 'rgba(210,220,140,0.10)'; g.fillRect(cx(-13), cz(-28), 26 * px, 34 * px);       // the square
      blotches(g, w, h, 420, 22, ['rgba(30,70,20,0.5)', 'rgba(170,190,90,0.4)'], 0.18, r);
      blotches(g, w, h, 18, 10, ['rgba(150,140,80,0.6)'], 0.25, r);                                   // worn patches
      speckle(g, w, h, 22, r);
    });
  }
  /* the pitch, 3.05 m x 24 m: tan with grain, a grassier edge, cracks, and the scuffed areas where the batter
     takes guard and the bowler lands. Its look follows its character (ballphys.js: ground): green with grass, pale
     and cracked when dry, darker when slow; more cracks and scuffs as it wears. */
  const PITCH_LOOK = {
    good: {mid: '#d2bd8a', side: '#c8b47f', grass: 0.35, cracks: 26},
    flat: {mid: '#dac792', side: '#cdb984', grass: 0.25, cracks: 14},
    hard: {mid: '#cdb27b', side: '#c0a670', grass: 0.3, cracks: 22},
    green: {mid: '#b3b779', side: '#a6ad6e', grass: 0.9, cracks: 8},
    dry: {mid: '#e0cf9f', side: '#d4c08e', grass: 0.12, cracks: 70},
    slow: {mid: '#bea777', side: '#b39c6c', grass: 0.3, cracks: 34},
  };
  function pitchTex(kind = 'good', wear = 0) {
    const L = PITCH_LOOK[kind] || PITCH_LOOK.good;
    return canvasTex(256, 2048, (g, w, h) => {
      const r = rng('pitch|' + kind), px = w / 3.05, py = h / 24;
      const cx = x => w / 2 + x * px, cz = z => (12 - (BP.CENTRE_Z - z)) * py;
      const lg = g.createLinearGradient(0, 0, w, 0);
      lg.addColorStop(0, '#9fae6c'); lg.addColorStop(0.12, L.side); lg.addColorStop(0.5, L.mid); lg.addColorStop(0.88, L.side); lg.addColorStop(1, '#9fae6c');
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
      blotches(g, w, h, 260, 16, ['rgba(120,100,60,0.5)', 'rgba(235,225,190,0.5)', `rgba(110,150,70,${L.grass})`], 0.22, r);
      if (L.grass > 0.5) blotches(g, w, h, 500, 9, ['rgba(90,140,60,0.55)', 'rgba(120,160,80,0.5)'], 0.3, r);       // a green top
      const scuff = (x, z, sx, sz, n) => {
        for (let i = 0; i < n; i++) {
          const X = cx(x + (r() - 0.5) * sx), Z = cz(z + (r() - 0.5) * sz), s = 3 + r() * 9;
          g.fillStyle = r() < 0.6 ? 'rgba(110,85,50,0.30)' : 'rgba(240,230,200,0.35)';
          g.beginPath(); g.ellipse(X, Z, s, s * 1.4, r() * 3, 0, Math.PI * 2); g.fill();
        }
      };
      const n = 1 + 1.5 * wear;
      scuff(0, -1.1, 0.9, 0.7, 120 * n); scuff(0, -BP.PITCH_LEN + 1.1, 0.9, 0.7, 120 * n);        // guard marks
      scuff(-0.45, -BP.PITCH_LEN + 2.2, 0.5, 1.6, 90 * n); scuff(0.45, -2.2, 0.5, 1.6, 90 * n);      // bowlers' landing
      if (wear > 0.3) { scuff(0.75, -3.2, 0.6, 1.8, 140 * wear); scuff(-0.75, -BP.PITCH_LEN + 3.2, 0.6, 1.8, 140 * wear); }   // the rough
      g.lineWidth = 1;
      g.strokeStyle = kind === 'dry' ? 'rgba(85,65,40,0.45)' : 'rgba(95,75,45,0.35)';
      for (let i = 0; i < L.cracks * (1 + wear); i++) {
        let x = w * (0.2 + 0.6 * r()), y = r() * h, a = (r() - 0.5) * 1.2; g.beginPath(); g.moveTo(x, y);
        for (let k = 0; k < 5; k++) { a += (r() - 0.5) * 0.7; x += Math.sin(a) * 9; y += Math.cos(a) * 9; g.lineTo(x, y); }
        g.stroke();
      }
      speckle(g, w, h, 26, r);
    });
  }
  /* the sky: zenith blue to a pale horizon, soft clouds (an equirectangular map on a big sphere) */
  function skyTex() {
    return canvasTex(1024, 512, (g, w, h) => {
      const lg = g.createLinearGradient(0, 0, 0, h);
      lg.addColorStop(0, '#2f6db8'); lg.addColorStop(0.32, '#6fa4d8'); lg.addColorStop(0.49, '#d3e6f4'); lg.addColorStop(1, '#d3e6f4');
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
      const r = rng('sky');
      for (let c = 0; c < 26; c++) {
        const x0 = r() * w, y0 = h * (0.2 + r() * 0.24), n = 5 + Math.floor(r() * 7);
        for (let i = 0; i < n; i++) {
          const x = x0 + (r() - 0.5) * 90, y = y0 + (r() - 0.5) * 14, s = 14 + r() * 26;
          const gr = g.createRadialGradient(x, y, 0, x, y, s);
          gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = gr; g.fillRect(x - s, y - s, 2 * s, 2 * s);
        }
      }
    });
  }
  /* the light all round (image-based lighting): a small HDR picture of everything a point on the field sees, the sky
     overhead, the stands round the horizon and the grass below, by day or under the floodlights (four bright lamps
     about 23 degrees up, so a helmet or the ball shows them). three.js blurs it (PMREM) into the soft light from every
     direction and the reflections in glossy things; the hemisphere light was a crude stand-in for this. The sun is
     not in it (the sun's own light does that, with its shadows). Laid out as three.js reads an equirectangular map:
     row 0 is straight down, u = 0.5 looks along +x. */
  function envMap(night) {
    const W = 256, H = 128, px = new Float32Array(W * H * 4);
    const floods = [0, 1, 2, 3].map(k => { const a = (45 + 90 * k) * D2R, rr = BP.ROPE + 70; return new T.Vector3(Math.sin(a) * rr, 60, -Math.cos(a) * rr).normalize(); });
    const d = new T.Vector3(), mix = (a, b, k) => a.map((x, i) => x + (b[i] - x) * k);
    for (let j = 0; j < H; j++) {
      const el = ((j + 0.5) / H - 0.5) * Math.PI, y = Math.sin(el), c = Math.cos(el);
      for (let i = 0; i < W; i++) {
        const az = ((i + 0.5) / W - 0.5) * 2 * Math.PI; d.set(Math.cos(az) * c, y, Math.sin(az) * c);
        let col;
        if (y < 0) col = night ? [0.02, 0.05, 0.018] : [0.06, 0.13, 0.04];                       // the lit grass
        else if (el < 15 * D2R) col = night ? [0.012, 0.013, 0.018] : mix([0.10, 0.10, 0.11], [0.22, 0.24, 0.27], el / (15 * D2R));   // the stands
        else { const k = (el - 15 * D2R) / (75 * D2R);                                            // the sky
          col = night ? mix([0.03, 0.04, 0.07], [0.002, 0.003, 0.008], Math.sqrt(k)) : mix([0.80, 0.85, 0.90], [0.45, 0.58, 0.82], Math.sqrt(k)); }
        if (night) for (const f of floods) { const a = d.angleTo(f); if (a < 0.09) col = col.map(x => x + 40 * (1 - a / 0.09) ** 2); }
        px.set([col[0], col[1], col[2], 1], 4 * (j * W + i));
      }
    }
    const t = new T.DataTexture(px, W, H, T.RGBAFormat, T.FloatType);
    t.mapping = T.EquirectangularReflectionMapping; t.colorSpace = T.LinearSRGBColorSpace; t.needsUpdate = true;
    return t;
  }
  /* the night sky: near black overhead, a glow low down where the city and the floodlights light the haze (the
     stars are points, nightStars: on the sky's texture they would be blurred blobs) */
  function skyNightTex() {
    return canvasTex(1024, 512, (g, w, h) => {
      const lg = g.createLinearGradient(0, 0, 0, h);
      lg.addColorStop(0, '#020309'); lg.addColorStop(0.3, '#050a1a'); lg.addColorStop(0.43, '#111b33'); lg.addColorStop(0.49, '#2c3650'); lg.addColorStop(1, '#2c3650');
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
    });
  }
  /* stars: sharp points a pixel or two across, fainter towards the glow of the horizon */
  function nightStars() {
    const r = rng('stars'), n = 700, pos = new Float32Array(3 * n), col = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const el = Math.asin(0.12 + 0.88 * r()), az = r() * 2 * Math.PI, b = (0.25 + 0.75 * r()) * Math.min(1, (el - 0.1) / 0.5);
      pos.set([580 * Math.cos(el) * Math.sin(az), 580 * Math.sin(el), BP.CENTRE_Z + 580 * Math.cos(el) * Math.cos(az)], 3 * i);
      col.set([b * 0.92, b * 0.95, b], 3 * i);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('color', new T.BufferAttribute(col, 3));
    const pts = new T.Points(g, new T.PointsMaterial({size: 1.6, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false, toneMapped: false}));
    pts.frustumCulled = false; pts.visible = false; pts.renderOrder = 1;          // after the sky, which writes no depth
    return pts;
  }
  /* a soft round glow (a floodlight's bank of lamps seen through the haze) */
  function glowTex() {
    return canvasTex(128, 128, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      gr.addColorStop(0, 'rgba(255,255,250,1)'); gr.addColorStop(0.12, 'rgba(255,250,230,0.9)'); gr.addColorStop(0.35, 'rgba(255,240,200,0.28)'); gr.addColorStop(1, 'rgba(255,235,190,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    });
  }
  /* across the trail: a white-hot core, a warm glow, soft edges (the ribbon's v runs 0 to 1 across it) */
  function trailTex() {
    const t = canvasTex(4, 64, (g, w, h) => {
      const lg = g.createLinearGradient(0, 0, 0, h);
      const st = [[0, 'rgba(255,120,20,0)'], [0.14, 'rgba(255,130,25,0.3)'], [0.32, 'rgba(255,170,50,0.8)'], [0.43, 'rgba(255,235,170,1)'], [0.5, 'rgba(255,255,255,1)']];
      for (const [o, c] of st) { lg.addColorStop(o, c); lg.addColorStop(1 - o, c); }
      g.fillStyle = lg; g.fillRect(0, 0, w, h);
    });
    t.anisotropy = 1;
    return t;
  }
  /* rows of spectators: seats, then people (a head and shoulders each) in a spread of shirt colours */
  function crowdTex() {
    return canvasTex(1024, 256, (g, w, h) => {
      const r = rng('crowd'), rows = 14, rh = h / rows;
      const shirts = ['#9c4a4a', '#b89a52', '#3d5f99', '#c9c9c4', '#4f8a58', '#6f5690', '#b57240', '#2b2f3a', '#3f8794', '#2f3a52', '#c9c9c4', '#2b2f3a'];
      const skins = ['#e2b896', '#c99470', '#a5714c', '#7d4e33', '#563622'];
      const aisle = 256, aw = 14;
      for (let row = 0; row < rows; row++) {
        const y = row * rh;
        g.fillStyle = row % 2 ? '#2f3642' : '#2b313c'; g.fillRect(0, y, w, rh);
        g.fillStyle = '#20252d'; g.fillRect(0, y + rh - 2, w, 2);
        for (let x = 2; x < w; x += 6 + r() * 3) {
          if (x % aisle < aw + 2 || r() < 0.16) continue;                    // the steps, an empty seat
          g.fillStyle = shirts[Math.floor(r() * shirts.length)]; g.fillRect(x, y + rh * 0.45, 5, rh * 0.5);
          g.fillStyle = skins[Math.floor(r() * skins.length)]; g.beginPath(); g.arc(x + 2.5, y + rh * 0.33, 2.1, 0, Math.PI * 2); g.fill();
        }
      }
      for (let x = 0; x < w; x += aisle) { g.fillStyle = '#6d737c'; g.fillRect(x, 0, aw, h); g.fillStyle = 'rgba(0,0,0,0.25)'; for (let y = 0; y < h; y += rh / 2) g.fillRect(x, y, aw, 1); }
      speckle(g, w, h, 14, r);
    }, {repeat: [16, 1]});
  }
  /* the boundary boards: coloured panels with made-up words (no real sponsors) */
  function boardTex() {
    return canvasTex(1024, 64, (g, w, h) => {
      const panels = [['#0f3d91', '#fff', 'FOUR'], ['#f2c230', '#13213a', 'CRICKET'], ['#c62f3a', '#fff', 'SIX'], ['#13213a', '#9fe36a', 'LIMITED OVERS'],
        ['#1f8a4c', '#fff', 'HOWZAT'], ['#ffffff', '#c62f3a', 'PLAY SHOTS']];
      const pw = w / panels.length;
      panels.forEach(([bg, fg, txt], i) => {
        g.fillStyle = bg; g.fillRect(i * pw, 0, pw, h);
        g.fillStyle = fg; g.font = 'bold 34px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(txt, i * pw + pw / 2, h / 2 + 2, pw - 16);
      });
    });
  }
  function ballTex() {                                   // a white ball with its seam
    return canvasTex(256, 128, (g, w, h) => {
      g.fillStyle = '#f7f7f2'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#8f8f86'; g.fillRect(0, h / 2 - 5, w, 10);
      g.fillStyle = '#d0d0c6'; for (let x = 0; x < w; x += 6) { g.fillRect(x, h / 2 - 9, 3, 3); g.fillRect(x, h / 2 + 6, 3, 3); }
    });
  }
  /* LED stumps and bails, as in the professional game (the Zing wicket): a dark plastic stump with a frosted
     top that holds the lights, and frosted bails. Unlit until the wicket is broken; then the bails and the tops of
     the stumps flash red (zingStep), as the real ones do within a thousandth of a second of a bail coming off.
     Each end has its own lit material, so only the broken one flashes. */
  const LED_TOP = 0.2, LED_OFF = '#e9e6e0', LED_ON = '#3a0606';
  function stumpSet(z) {
    const g = new T.Group(), bails = [];
    const body = mat('#26292f', {roughness: 0.35, metalness: 0.1});
    const led = new T.MeshStandardMaterial({color: LED_OFF, roughness: 0.3, metalness: 0, emissive: '#ff1a10', emissiveIntensity: 0});
    const sg = geo('stump', () => new T.CylinderGeometry(0.019, 0.019, BP.STUMP_H - LED_TOP, 14));
    const tg = geo('stumpTop', () => new T.CylinderGeometry(0.019, 0.019, LED_TOP, 14));
    for (const x of [-0.095, 0, 0.095]) {
      const s = new T.Mesh(sg, body); s.castShadow = true;
      s.position.set(x, (BP.STUMP_H - LED_TOP) / 2, z); g.add(s);
      const t = new T.Mesh(tg, led); t.castShadow = true;
      t.position.set(x, BP.STUMP_H - LED_TOP / 2, z); g.add(t);
    }
    const bg = geo('bail', () => new T.CylinderGeometry(0.011, 0.011, 0.11, 10));
    for (const x of [-0.048, 0.048]) {
      const b = new T.Mesh(bg, led); b.castShadow = true;
      b.rotation.z = Math.PI / 2; b.position.set(x, BP.STUMP_H + 0.012, z); g.add(b); bails.push(b);
    }
    // a red glow round the top of the stumps while they flash (most of it seen at night)
    const glow = new T.Sprite(new T.SpriteMaterial({map: glowTex(), color: '#ff2a1a', blending: T.AdditiveBlending, depthWrite: false, fog: false, transparent: true, opacity: 0}));
    glow.scale.set(1.1, 1.1, 1); glow.position.set(0, BP.STUMP_H - 0.08, z); glow.renderOrder = 2; g.add(glow);
    return {g, bails, led, glow, litT: null};
  }
  /* broken wickets flash: on and off three times a second, for as long as the ball's play is shown */
  function zingStep(dt) {
    for (const set of [S.near, S.far]) {
      if (set.litT === null) continue;
      set.litT += dt;
      const on = Math.floor(set.litT * 6) % 2 === 0;
      set.led.color.set(on ? LED_ON : LED_OFF);              // lit, the frosted plastic is all red light
      set.led.emissiveIntensity = on ? (S.night ? 1.6 : 2.2) : 0.15;
      if (set.led.toneMapped === on) { set.led.toneMapped = !on; set.led.needsUpdate = true; }
      set.glow.material.opacity = on ? (S.night ? 0.85 : 0.45) : 0;
    }
  }
  function zingOff() {
    for (const set of [S.near, S.far]) { set.litT = null; set.led.color.set(LED_OFF); set.led.emissiveIntensity = 0; if (!set.led.toneMapped) { set.led.toneMapped = true; set.led.needsUpdate = true; } set.glow.material.opacity = 0; }
  }
  const SKINS = ['#f1c7a5', '#e0ac85', '#c68c63', '#a96f4a', '#8a5536', '#5e3a24'];
  /* a figure with joints (b3body.js poses it): a pelvis (it turns) with the legs on hip joints (thigh; knee: shin,
     pad; ankle: shoe), a spine (it leans, twists and bends) with the shaped torso, the neck, a head (it turns to the
     ball) with a helmet, cap or hat, and the arms on shoulder joints (sleeve; elbow: forearm; hand: glove or hand).
     The sizes are b3body.js's L. Feet at the origin, facing +z, the left side towards +x. */
  function person(shirt, opt = {}) {
    const f = B3BODY.rig(), {g, pelvis, spine, head} = f;
    // his skin's tone, and his look on the body (b3body.js: look; the same each time for the same seed): the skin's
    // picture tinted to the tone, the hair's colour, the shape of his body and face; the umpires older
    const tone = opt.skin || SKINS[Math.floor(rng(opt.seed || shirt)() * SKINS.length)];
    const lk = B3BODY.look(rng(String(opt.seed || shirt) + ':look'), tone, {old: opt.hat ? 0.3 : undefined});
    if (opt.helmet || opt.cap || opt.hat) lk.keys['hair-flat'] = 1;   // the hair pressed down under it
    const skin = lk.skin ? (MAT['skin' + tone] || (MAT['skin' + tone] = new T.MeshStandardMaterial({map: lk.skin, color: lk.tint, roughness: 0.6})))
      : mat(tone, {roughness: 0.65});
    const cloth = mat(shirt), legs = mat(opt.legs || shirt), shoe = mat('#f2f2f2', {roughness: 0.55});
    const put = (parent, gm, m, x, y, z) => { const o = new T.Mesh(gm, m); o.position.set(x, y, z); o.castShadow = true; parent.add(o); return o; };
    // the body (b3body.js: dress), coloured for the kit; the shaped figure's own parts only without it
    // trousers in the team's colour a shade darker than the shirt, so the kit does not read as one piece
    const dark = c => '#' + new T.Color(c).multiplyScalar(0.78).getHexString();
    const glove = opt.gloves ? mat(opt.gloves, {roughness: 0.7}) : null;
    // the shirt and trousers have the kit's folds and seams (b3body.js: kit); the shoes are the body's own
    const fold = B3BODY.kit();
    const body = B3BODY.dress(f, {shirt: mat(shirt, {roughness: 0.75, ...CLOTH, ...fold}), trousers: mat(opt.legs && opt.legs !== shirt ? opt.legs : dark(shirt), {roughness: 0.85, ...CLOTH, ...fold}), skin,
      hand: glove || skin}, lk);
    // gloved hands are the body's own hands in the glove's colour, a little bigger (a keeper's much bigger)
    if (body && glove) for (const b of f.body.bones) if (/^hand_[lr]$/.test(b.name)) b.scale.setScalar(opt.keeper ? 1.35 : 1.15);
    // the fingers: round the bat's handle for the batters, half closed in the keeper's gloves and on the ball in the
    // bowler's hand, at rest for everyone else
    if (body) B3BODY.grip(f, opt.grip ?? (opt.keeper ? 0.6 : opt.gloves ? 1 : 0.5), opt.grip ?? (opt.gloves && !opt.keeper ? 1.2 : 0.4));
    const part = body ? () => null : put;
    part(pelvis, geo('hips', () => new T.CapsuleGeometry(0.115, 0.1, 4, 12)), legs, 0, 0.02, 0)?.rotation.set(0, 0, Math.PI / 2);
    for (const k of ['L', 'R']) {
      part(f['hip' + k], geo('thigh', () => new T.CapsuleGeometry(0.078, 0.3, 4, 12)), legs, 0, -0.22, 0);
      const knee = f['knee' + k];
      part(knee, geo('shin', () => new T.CapsuleGeometry(0.06, 0.32, 4, 12)), legs, 0, -0.215, 0);
      if (opt.pads) {
        const pad = put(knee, geo('pad', () => new T.CapsuleGeometry(0.088, 0.38, 4, 12)), mat('#f6f6f2', {roughness: 0.6}), 0, -0.12, 0.045);
        pad.scale.z = 0.72;
        put(knee, geo('knee', () => new T.SphereGeometry(0.075, 12, 8)), mat('#f6f6f2', {roughness: 0.6}), 0, 0, 0.085);
      }
      part(f['ankle' + k], geo('shoe', () => new T.BoxGeometry(0.11, 0.07, 0.26)), shoe, 0, -0.035, 0.045);
    }
    const torso = part(spine, geo('torso', () => new T.LatheGeometry([[0, 0], [0.13, 0], [0.142, 0.08], [0.138, 0.2], [0.165, 0.34], [0.185, 0.44],
      [0.15, 0.51], [0.06, 0.55], [0, 0.55]].map(([x, y]) => new T.Vector2(x, y)), 18)), cloth, 0, 0.01, 0);
    if (torso) torso.scale.z = 0.7;
    part(spine, geo('neck', () => new T.CylinderGeometry(0.045, 0.05, 0.1, 10)), skin, 0, 0.6, 0);
    part(head, geo('head', () => new T.SphereGeometry(0.1, 20, 14)), skin, 0, 0, 0)?.scale.set(0.92, 1.05, 0.98);
    // what is on the head, fitted to the body's skull (b3body.js: headGroup; origin at the middle of the skull,
    // +z the way the face looks); on the old round head without the body
    const hg = (body && B3BODY.headGroup(f)) || head;
    const rim = (gm, m, x, y, z, rx = 0, sx = 1, sy = 1, sz = 1) => { const o = put(hg, gm, m, x, y, z); o.rotation.x = rx; o.scale.set(sx, sy, sz); return o; };
    if (opt.helmet) {
      // a batting helmet: the shell over the crown and down the back of the head, tilted so its front edge is above
      // the eyes; ear guards down to the jaw; the peak over the eyes; a grille of three bars in front of the face
      // (eyes, mouth, chin) with a bar down the middle and one each side into the ear guards
      const hm = mat(opt.helmet, {roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.12, side: T.DoubleSide}), metal = mat('#9aa3ad', {roughness: 0.3, metalness: 0.7});
      rim(geo('shell', () => new T.SphereGeometry(0.118, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.57)), hm, 0, 0.005, -0.008, -0.4, 0.93, 0.92, 1);
      for (const s of [1, -1]) {
        const ear = geo('ear' + s, () => new T.SphereGeometry(0.118, 10, 6, s > 0 ? Math.PI - 0.6 : -0.3, 0.9, Math.PI * 0.42, Math.PI * 0.3));
        rim(ear, hm, 0, 0.005, -0.008, 0, 0.93, 0.92, 1);
        rim(geo('strut', () => new T.CylinderGeometry(0.005, 0.005, 0.1, 6)), metal, s * 0.105, -0.07, -0.02);
      }
      rim(geo('peak', () => new T.CylinderGeometry(0.17, 0.17, 0.007, 24, 1, false, -Math.PI / 2, Math.PI)), hm, 0, 0.026, 0, 0.14, 0.66, 1, 1);
      for (const [y, r] of [[-0.045, 0.15], [-0.085, 0.145], [-0.12, 0.13]])
        rim(geo('grille' + r, () => new T.TorusGeometry(r, 0.005, 5, 20, Math.PI)), metal, 0, y, -0.02, Math.PI / 2, 0.75, 1, 1);
      rim(geo('bar', () => new T.CylinderGeometry(0.005, 0.005, 0.08, 6)), metal, 0, -0.083, 0.118, 0.26);
    } else if (opt.hat) {
      // the umpire's wide-brimmed hat, the brim at the forehead
      const hm = mat(opt.hat);
      rim(geo('brim', () => new T.CylinderGeometry(0.19, 0.19, 0.01, 28)), hm, 0, 0.025, -0.005, 0.05);
      rim(geo('crown', () => new T.CylinderGeometry(0.1, 0.108, 0.1, 22)), hm, 0, 0.075, -0.005, 0.05, 1, 1, 1.05);
    } else if (opt.cap) {
      // a cap: the crown over the top of the head, its front edge on the forehead, and the bill over the eyes
      const hm = mat(opt.cap, {side: T.DoubleSide});
      rim(geo('cap', () => new T.SphereGeometry(0.106, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2)), hm, 0, 0.004, -0.008, -0.2, 0.9, 0.9, 1.04);
      rim(geo('visor', () => new T.CylinderGeometry(0.165, 0.165, 0.008, 20, 1, false, -Math.PI / 2, Math.PI)), hm, 0, 0.02, 0, 0.15, 0.6, 1, 1);
    }
    for (const k of ['L', 'R']) {
      part(f['sh' + k], geo('upper', () => new T.CapsuleGeometry(0.046, 0.16, 4, 10)), skin, 0, -0.17, 0);
      part(f['sh' + k], geo('sleeve', () => new T.CapsuleGeometry(0.058, 0.13, 4, 10)), cloth, 0, -0.1, 0);
      part(f['el' + k], geo('forearm', () => new T.CapsuleGeometry(0.044, 0.18, 4, 10)), skin, 0, -0.13, 0);
      if (glove) part(f['h' + k], geo(opt.keeper ? 'kglove' : 'glove', () => opt.keeper ? new T.SphereGeometry(0.075, 12, 8) : new T.BoxGeometry(0.085, 0.11, 0.08)), glove, 0, -0.02, 0);
      else part(f['h' + k], geo('hand', () => new T.SphereGeometry(0.045, 10, 8)), skin, 0, -0.01, 0);
    }
    const blob = new T.Mesh(geo('blob', () => new T.CircleGeometry(0.34, 20)),
      MAT.blob || (MAT.blob = new T.MeshBasicMaterial({color: 0, transparent: true, opacity: 0.28, depthWrite: false})));
    blob.rotation.x = -Math.PI / 2; blob.position.y = 0.006; g.add(blob);
    return Object.assign(f, {blob});
  }
  /* the bat: a willow blade with rounded edges, shoulders and toe (extruded), a splice and a rubber grip; the group's
     origin is at the hands, the blade along -y */
  function makeBat(grip) {
    const blade = geo('blade', () => {
      const s = new T.Shape(), w = 0.054, top = -0.2, toe = -0.75, rr = 0.016;
      s.moveTo(-0.016, top + 0.02); s.quadraticCurveTo(-w, top + 0.01, -w, top - 0.04);
      s.lineTo(-w, toe + rr); s.quadraticCurveTo(-w, toe, -w + rr, toe); s.lineTo(w - rr, toe); s.quadraticCurveTo(w, toe, w, toe + rr);
      s.lineTo(w, top - 0.04); s.quadraticCurveTo(w, top + 0.01, 0.016, top + 0.02); s.lineTo(-0.016, top + 0.02);
      const gm = new T.ExtrudeGeometry(s, {depth: 0.026, bevelEnabled: true, bevelThickness: 0.009, bevelSize: 0.006, bevelSegments: 3, curveSegments: 8});
      gm.translate(0, 0, -0.013); return gm;
    });
    const g = new T.Group();
    const b = new T.Mesh(blade, mat('#e8cf9a', {roughness: 0.55})); b.castShadow = true;
    const sp = new T.Mesh(geo('splice', () => new T.CylinderGeometry(0.019, 0.022, 0.06, 10)), mat('#d9bd86', {roughness: 0.55})); sp.position.y = -0.2;
    const hd = new T.Mesh(geo('grip', () => new T.CylinderGeometry(0.018, 0.018, 0.27, 12)), mat(grip, {roughness: 0.9})); hd.position.y = -0.05; hd.castShadow = true;
    g.add(b, sp, hd);
    return g;
  }

  const GFX_KEY = 'bat3d.gfx', AID_KEY = 'bat3d.aid', NIGHT_KEY = 'bat3d.night';
  const HORIZON = '#d3e6f4', NIGHT_BG = '#060912', NIGHT_FOG = '#141c2e';
  const ENV_DAY = 0.5, ENV_NIGHT = 0.5, HEMI_DAY = 0.3, HEMI_NIGHT = 0.1;   // the light all round (envMap) and its top-up
  // grass and the pitch shine less than the default (4%): seen low down, at a grazing angle, a rough surface would
  // reflect the bright sky as a pale haze over the whole field
  const GROUND = {specularIntensity: 0.25};
  const SHADOW_BOX = 22;                          // metres each side of the middle of the pitch the sun's shadows cover
  const inShadow = (x, z) => Math.abs(x) < SHADOW_BOX - 3 && Math.abs(z - BP.CENTRE_Z) < SHADOW_BOX - 3;

  function build() {
    const wrap = document.createElement('div'); wrap.className = 'b3-wrap';
    wrap.innerHTML = `<canvas class="b3-canvas" aria-label="Batting view: swipe at the ball to play a shot"></canvas>
      <div class="b3-top"><span><span class="b3-who"></span><span class="b3-pitch"></span></span><span class="b3-speed"></span></div>
      <div class="b3-flash"></div><div class="b3-fb"></div>
      <div class="b3-hk" hidden></div>
      <div class="b3-hint"></div>
      <div class="b3-ctl"><button class="b3-loft" type="button" aria-pressed="false" title="Loft: hit it in the air (L)">Loft</button>
        <button class="b3-night" type="button" aria-pressed="false" title="Night: under the floodlights (N)"></button>
        <button class="b3-snd" type="button" aria-pressed="true" title="Sound and vibration (M)"></button>
        <button class="b3-help" type="button" title="How to bat">?</button></div>
      <div class="b3-cal" hidden>
        <b>Measure your timing</b>
        <p>Swipe (or press <kbd>↑</kbd>) as the ball crosses the line, as you would at a real ball. Ten goes.</p>
        <div class="b3-cal-track"><i class="b3-cal-line"></i><i class="b3-cal-dot"></i></div>
        <p class="b3-cal-out muted small"></p>
        <button class="btn sec sm b3-cal-x" type="button">Close</button></div>
      <div class="b3-panel" hidden>
        <b>Batting</b>
        <p><b>Swipe</b> across the ball as it reaches you, in the direction you want to hit it: up is straight back past the bowler, right and left go square. A mouse drag works the same.</p>
        <p><b>Tap</b> to defend. <b>Don’t touch</b> to leave it (not if it is hitting the stumps). <b>Loft</b> hits it in the air: more sixes, more catches.</p>
        <p>Keys: <kbd>←</kbd> <kbd>↑</kbd> <kbd>→</kbd> to hit, <kbd>Space</kbd> to defend, <kbd>L</kbd> for loft, <kbd>N</kbd> for night.</p>
        <p>Timing matters most, then playing with the line. Your batter’s rating and how settled they are widen the timing window.</p>
        <p>Late takes the outside edge, early the inside edge, playing across the line the leading edge; well out, you miss it. A ball that seams or turns late can find the edge of a good swing.</p>
        <label class="b3-off">Timing offset <input type="range" min="-150" max="150" step="5"> <span></span></label>
        <p class="muted small">If your shots are always called early or late, move this (a phone’s screen can lag), or let it be measured: <button class="btn sec sm b3-cal-go" type="button">Measure my timing</button></p>
        <label class="b3-opt b3-aid"><input type="checkbox"> Show where the ball will pitch (to learn lengths)</label>
        <label class="b3-opt b3-sndc"><input type="checkbox"> Sound and vibration</label>
        <label class="b3-opt b3-nightc"><input type="checkbox"> Night match under the floodlights</label>
        <label class="b3-gfx"><input type="checkbox"> Sharp graphics (shadows, full resolution)</label>
        <p class="muted small">Turn it off if the ball stutters on a slow phone or laptop.</p>
        <button class="btn sec sm b3-close" type="button">Close</button></div>`;
    const canvas = wrap.querySelector('canvas');
    const renderer = new T.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'});
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    // PCF filtered over a disc (sun.shadow.radius): three.js r186 took PCFSoftShadowMap out, and asking for it now
    // gives a warning and the plain, hard-edged PCF
    renderer.shadowMap.type = T.PCFShadowMap;
    ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const scene = new T.Scene();
    const pmrem = new T.PMREMGenerator(renderer);
    const env = {day: pmrem.fromEquirectangular(envMap(false)).texture, night: pmrem.fromEquirectangular(envMap(true)).texture};
    pmrem.dispose();
    scene.background = new T.Color(HORIZON);
    scene.fog = new T.Fog(HORIZON, 60, 430);              // a little haze: the stands sit back
    const camera = new T.PerspectiveCamera(40, 1, 0.1, 1000);

    // light: a sky and ground fill, and a low afternoon sun from behind the bowler's left that casts the shadows
    const hemi = new T.HemisphereLight('#dceeff', '#47703a', 1.15); scene.add(hemi);
    const sun = new T.DirectionalLight('#fff1d4', 2.7);
    sun.position.set(-38, 62, BP.CENTRE_Z - 34); sun.target.position.set(0, 0, BP.CENTRE_Z); scene.add(sun, sun.target);
    Object.assign(sun.shadow.camera, {left: -SHADOW_BOX, right: SHADOW_BOX, top: SHADOW_BOX, bottom: -SHADOW_BOX, near: 20, far: 160});
    sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.025;
    sun.shadow.radius = 2.5;                              // texels (about 2 cm each): a soft edge, as under a real sun

    const skyD = skyTex(), sky = new T.Mesh(new T.SphereGeometry(600, 48, 24), new T.MeshBasicMaterial({map: skyD, side: T.BackSide, fog: false, depthWrite: false}));
    sky.position.z = BP.CENTRE_Z; scene.add(sky);
    const stars = nightStars(); scene.add(stars);

    const R = BP.ROPE + 14;
    const gb = grassBump(); gb.repeat.set(2 * R / 1.5, 2 * R / 1.5);
    const ground = new T.Mesh(new T.CircleGeometry(R, 96), mat('#ffffff', {map: grassTex(R), roughness: 0.95, bumpMap: gb, bumpScale: 0.6, ...GROUND}));
    ground.rotation.x = -Math.PI / 2; ground.position.z = BP.CENTRE_Z; ground.receiveShadow = true; scene.add(ground);
    const pitch = new T.Mesh(new T.PlaneGeometry(3.05, 24), new T.MeshPhysicalMaterial({color: '#ffffff', map: pitchTex(), roughness: 0.9, metalness: 0, bumpScale: 1.2, ...GROUND, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1}));
    pitch.rotation.x = -Math.PI / 2; pitch.position.set(0, 0.003, BP.CENTRE_Z); pitch.receiveShadow = true; scene.add(pitch);
    const white = mat('#f4f4f0', {roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2});
    const line = (w, d, x, z) => { const l = new T.Mesh(new T.PlaneGeometry(w, d), white); l.rotation.x = -Math.PI / 2; l.position.set(x, 0.006, z); l.receiveShadow = true; scene.add(l); };
    for (const z0 of [0, -BP.PITCH_LEN]) {
      const s = z0 === 0 ? 1 : -1;
      line(3.66, 0.05, 0, z0 - s * BP.CREASE); line(2.64, 0.05, 0, z0);       // popping and bowling creases
      for (const x of [-1.32, 1.32]) line(0.05, 2.44, x, z0);                 // return creases
      for (const x of [-0.89, 0.89]) line(0.04, 1.6, x, z0 - s * 0.6);        // the wide guidelines
    }
    const rope = new T.Mesh(new T.TorusGeometry(BP.ROPE, 0.12, 8, 200), mat('#f3f3f3', {roughness: 0.6}));
    rope.rotation.x = Math.PI / 2; rope.position.set(0, 0.1, BP.CENTRE_Z); scene.add(rope);
    const bt = boardTex(); bt.wrapS = T.RepeatWrapping; bt.repeat.set(-14, 1);                // seen from inside: mirrored back
    const boardM = new T.MeshStandardMaterial({color: '#ffffff', map: bt, side: T.BackSide, roughness: 0.5, metalness: 0, emissive: '#ffffff', emissiveMap: bt, emissiveIntensity: 0.25});
    const boards = new T.Mesh(new T.CylinderGeometry(BP.ROPE + 3.5, BP.ROPE + 3.5, 0.9, 160, 1, true), boardM);
    boards.position.set(0, 0.45, BP.CENTRE_Z); scene.add(boards);

    // the stands: a concrete wall, a lower and an upper tier of spectators, a roof, four floodlight towers
    const lathe = (pts, m, segs = 120) => { const o = new T.Mesh(new T.LatheGeometry(pts.map(([x, y]) => new T.Vector2(x, y)), segs), m); o.position.z = BP.CENTRE_Z; scene.add(o); return o; };
    // (their own materials: at night the stands are darkened, the light falls on the field)
    const concrete = new T.MeshStandardMaterial({color: '#8d939c', side: T.DoubleSide, roughness: 0.9, metalness: 0});
    const people = new T.MeshStandardMaterial({color: '#ffffff', map: crowdTex(), side: T.DoubleSide, roughness: 0.95, metalness: 0});
    lathe([[R + 0.5, 0], [R + 0.5, 2.2], [R + 2, 2.2]], concrete);
    lathe([[R + 2, 2.2], [R + 24, 12.5]], people);
    const tierM = new T.MeshStandardMaterial({color: '#5c636e', side: T.DoubleSide, roughness: 0.9, metalness: 0});
    lathe([[R + 24, 12.5], [R + 24, 15], [R + 25, 15]], tierM);
    lathe([[R + 24.05, 13.4], [R + 24.05, 14.1]], mat('#1d6fc4', {side: T.DoubleSide, emissive: '#2a86e6', emissiveIntensity: 0.7}));  // a light ribbon
    lathe([[R + 25, 15], [R + 44, 25]], people);
    lathe([[R + 44, 25], [R + 44, 27]], concrete);
    const roofM = new T.MeshStandardMaterial({color: '#e9ecef', side: T.DoubleSide, roughness: 0.5, metalness: 0.2});
    lathe([[R + 36, 30], [R + 50, 33]], roofM);
    const steel = mat('#bfc5cc', {roughness: 0.4, metalness: 0.6});
    const lamp = new T.MeshStandardMaterial({color: '#fffbe8', roughness: 0.8, metalness: 0, emissive: '#fff6d0', emissiveIntensity: 1.3});
    // at night each tower is a light: the one behind the bowler's left casts the shadows (the sun's light, moved),
    // the other three fill without shadows, so a player has the soft shadows all round of a floodlit ground
    const glowM = new T.SpriteMaterial({map: glowTex(), blending: T.AdditiveBlending, depthWrite: false, fog: false, transparent: true});
    const towers = [], fills = [], glows = [];
    for (let k = 0; k < 4; k++) {
      const a = (45 + 90 * k) * D2R, rr = R + 56, x = Math.sin(a) * rr, z = BP.CENTRE_Z - Math.cos(a) * rr;
      const pole = new T.Mesh(new T.CylinderGeometry(0.7, 1.1, 58, 10), steel); pole.position.set(x, 29, z); scene.add(pole);
      const head = new T.Mesh(new T.BoxGeometry(12, 7, 0.8), lamp); head.position.set(x, 60, z);
      head.lookAt(0, 10, BP.CENTRE_Z); scene.add(head);
      const gl = new T.Sprite(glowM); gl.scale.set(46, 46, 1); gl.position.copy(head.position).lerp(new T.Vector3(0, 10, BP.CENTRE_Z), 0.02);
      gl.visible = false; gl.renderOrder = 1; scene.add(gl); glows.push(gl);
      const dir = new T.Vector3(x, 60, z - BP.CENTRE_Z).normalize().multiplyScalar(90);
      towers.push(dir.add(new T.Vector3(0, 0, BP.CENTRE_Z)));
      if (k !== 3) {                                  // k = 3 is behind the bowler's left, where the sun is
        const f = new T.DirectionalLight('#eef3ff', 0); f.position.copy(towers[k]); f.target.position.set(0, 0, BP.CENTRE_Z);
        scene.add(f, f.target); fills.push(f);
      }
    }
    const screenM = new T.Mesh(new T.BoxGeometry(15, 6.5, 0.3), mat('#20242b', {roughness: 0.95}));     // white ball: a dark sight screen
    screenM.position.set(0, 3.5, BP.CENTRE_Z - BP.ROPE - 6); scene.add(screenM);
    const frame = new T.Mesh(new T.BoxGeometry(15.4, 0.25, 0.35), mat('#c9ced6', {roughness: 0.5, metalness: 0.4}));
    frame.position.set(0, 6.8, BP.CENTRE_Z - BP.ROPE - 6); scene.add(frame);
    const near = stumpSet(0), far = stumpSet(-BP.PITCH_LEN); scene.add(near.g, far.g);

    const ballM = new T.Mesh(new T.SphereGeometry(BP.RADIUS * 1.9, 24, 16), mat('#ffffff', {map: ballTex(), roughness: 0.35, emissive: '#2a2a2a'}));
    ballM.castShadow = true; scene.add(ballM);
    const ballSh = new T.Mesh(new T.CircleGeometry(0.075, 16), new T.MeshBasicMaterial({color: 0, transparent: true, opacity: 0.4, depthWrite: false}));
    ballSh.rotation.x = -Math.PI / 2; scene.add(ballSh);
    const puff = new T.Mesh(new T.CircleGeometry(0.16, 16), new T.MeshBasicMaterial({color: '#e9dcae', transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4}));
    puff.rotation.x = -Math.PI / 2; puff.position.y = 0.008; scene.add(puff);
    // dust kicked up where the ball lands (a few specks thrown up and out), and the marks it leaves for the over
    const dustG = new T.BufferGeometry(); dustG.setAttribute('position', new T.BufferAttribute(new Float32Array(3 * 18), 3));
    const dust = new T.Points(dustG, new T.PointsMaterial({color: '#d9c79a', size: 0.045, transparent: true, opacity: 0, depthWrite: false}));
    dust.frustumCulled = false; scene.add(dust);
    // the learning aid: a ring where the ball will pitch (off unless chosen)
    // (seen from behind the batter the pitch is very foreshortened, so it is a filled spot with a bold rim)
    const aidM = o => new T.MeshBasicMaterial({color: '#ffe14a', transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, ...o});
    const aid = new T.Group();
    aid.add(new T.Mesh(new T.CircleGeometry(0.2, 28), aidM({opacity: 0.45})), new T.Mesh(new T.RingGeometry(0.2, 0.3, 28), aidM({opacity: 0.95})));
    for (const m of aid.children) m.rotation.x = -Math.PI / 2;
    aid.position.y = 0.01; aid.visible = false; scene.add(aid);
    // the trail a struck ball leaves on its way out (trailStep): a ribbon turned to the camera, a few pixels wide
    // however far the ball is, fading behind it
    const trG = new T.BufferGeometry(), trIdx = [];
    trG.setAttribute('position', new T.BufferAttribute(new Float32Array(TRAIL_N * 6), 3));
    trG.setAttribute('color', new T.BufferAttribute(new Float32Array(TRAIL_N * 8), 4));
    for (let i = 0; i < TRAIL_N - 1; i++) trIdx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    trG.setIndex(trIdx);
    const trUV = new Float32Array(TRAIL_N * 4);
    for (let i = 0; i < TRAIL_N; i++) { trUV[4 * i] = trUV[4 * i + 2] = i / (TRAIL_N - 1); trUV[4 * i + 1] = 0; trUV[4 * i + 3] = 1; }
    trG.setAttribute('uv', new T.BufferAttribute(trUV, 2));
    const trail = new T.Mesh(trG, new T.MeshBasicMaterial({map: trailTex(), vertexColors: true, transparent: true, depthWrite: false, fog: false, side: T.DoubleSide, toneMapped: false}));
    trail.frustumCulled = false; trail.visible = false; trail.renderOrder = 2; scene.add(trail);
    // the ball-tracking replay after an lbw (hkStart): the ball's path and where it would have gone, the line of the
    // stumps down the pitch, marks where it pitched and hit him, the wicket zone
    const hkG = new T.Group(); hkG.visible = false; scene.add(hkG);
    const hkM = o => new T.MeshBasicMaterial({transparent: true, depthWrite: false, fog: false, toneMapped: false, side: T.DoubleSide, ...o});
    const lane = new T.Mesh(new T.PlaneGeometry(BP.STUMP_W, BP.PITCH_LEN), hkM({color: '#9cc7ff', opacity: 0.22, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3}));
    lane.rotation.x = -Math.PI / 2; lane.position.set(0, 0.006, -BP.PITCH_LEN / 2);
    const zone = new T.Mesh(new T.BoxGeometry(BP.STUMP_W, ZONE_TOP, 0.03), hkM({color: '#e5484d', opacity: 0.25}));
    zone.position.set(0, ZONE_TOP / 2, 0);
    const zoneEdge = new T.LineSegments(new T.EdgesGeometry(zone.geometry), new T.LineBasicMaterial({color: '#ffffff', transparent: true, opacity: 0.8, fog: false, toneMapped: false}));
    zoneEdge.position.copy(zone.position);
    const pitchMk = new T.Mesh(new T.CircleGeometry(0.06, 24), hkM({color: '#e5484d', opacity: 0.95, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4}));
    pitchMk.rotation.x = -Math.PI / 2;
    const impMk = new T.Mesh(new T.RingGeometry(0.045, 0.075, 28), hkM({color: '#e5484d', opacity: 0.95}));
    const hkBall = new T.Mesh(new T.SphereGeometry(BP.RADIUS, 16, 12), new T.MeshBasicMaterial({color: '#ffffff', fog: false, toneMapped: false}));
    const pathM = hkM({color: '#ff5a48', opacity: 0.92}), predM = hkM({color: '#ffb3a8', opacity: 0.55});
    hkG.add(lane, zone, zoneEdge, pitchMk, impMk, hkBall);
    const hkObj = {g: hkG, lane, zone, zoneEdge, pitchMk, impMk, ball: hkBall, pathM, predM, path: null, pred: null};

    const lit = {env, hemi, sky, skyD, stars, boardM, lamp, stands: [[people, '#ffffff', '#5d6578'], [concrete, '#8d939c', '#3e434d'], [tierM, '#5c636e', '#2b2f37'], [roofM, '#e9ecef', '#4a505c']], glows, fills, sunDay: sun.position.clone(), flood: towers[3]};
    S = {wrap, canvas, renderer, scene, camera, sun, lit, hkObj, night: lsGetN(NIGHT_KEY, 1) === 1, near, far, ballM, ballSh, puff, dust, aid, trail, trailPts: [], pitchM: pitch, scuffs: [], figs: {}, bat: null, raf: 0, last: 0, st: 'idle',
      look: new T.Vector3(0, 0.8, -14), camPos: new T.Vector3(0, 2.3, 5.8), loft: lsGetN(LOFT_KEY, 0) === 1, hi: lsGetN(GFX_KEY, 1) === 1,
      aidOn: lsGetN(AID_KEY, 0) === 1};
    const ro = new ResizeObserver(() => resize()); ro.observe(wrap);
    // if the GPU drops the context anyway (a driver reset, a sleeping laptop), three.js rebuilds it when the browser
    // gives it back; draw again then, or between balls the screen stays empty until the next one is bowled
    canvas.addEventListener('webglcontextrestored', () => { if (S) applyGfx(); render(); });
    wireInput();
    wirePanel();
    applyGfx();
    applyNight();
  }
  /* Sharp: shadows from the sun and the screen's full pixel density (up to 2x); Fast: blob shadows, 1x */
  function applyGfx() {
    S.renderer.setPixelRatio(S.hi ? Math.min(devicePixelRatio || 1, 2) : 1);
    S.renderer.shadowMap.enabled = S.hi; S.sun.castShadow = S.hi;
    S.scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
    blobs();
    resize();
  }
  /* day, or a night match under the floodlights: a dark sky with stars, the four towers lit (a glow each) and
     lighting the ground from all round, the boards brighter; the trail adds light at night (it glows), by day it
     is laid over the sky */
  function applyNight() {
    const n = S.night, L = S.lit, sc = S.scene;
    sc.background.set(n ? NIGHT_BG : HORIZON);
    sc.fog.color.set(n ? NIGHT_FOG : HORIZON); sc.fog.near = n ? 90 : 60; sc.fog.far = n ? 700 : 430;
    L.sky.material.map = n ? (L.skyN || (L.skyN = skyNightTex())) : L.skyD; L.sky.material.needsUpdate = true;
    // the light all round now comes from the environment map; the hemisphere light only tops it up a little
    sc.environment = n ? L.env.night : L.env.day; sc.environmentIntensity = n ? ENV_NIGHT : ENV_DAY;
    L.hemi.color.set(n ? '#7f8fb3' : '#dceeff'); L.hemi.groundColor.set(n ? '#1f3320' : '#47703a'); L.hemi.intensity = n ? HEMI_NIGHT : HEMI_DAY;
    S.sun.color.set(n ? '#f1f5ff' : '#fff1d4'); S.sun.intensity = n ? 1.9 : 2.7; S.sun.position.copy(n ? L.flood : L.sunDay);
    for (const f of L.fills) f.intensity = n ? 0.85 : 0;
    L.lamp.emissiveIntensity = n ? 4 : 1.3; L.boardM.emissiveIntensity = n ? 0.85 : 0.25;
    for (const g of L.glows) g.visible = n;
    L.stars.visible = n;
    for (const [m, day, nt] of L.stands) m.color.set(n ? nt : day);
    S.trail.material.blending = n ? T.AdditiveBlending : T.NormalBlending; S.trail.material.needsUpdate = true;
    S.renderer.toneMappingExposure = n ? 1.1 : 1.05;
    const b = S.wrap.querySelector('.b3-night');
    b.textContent = n ? '\u{1F319}' : '\u{2600}\u{FE0F}'; b.classList.toggle('on', n); b.setAttribute('aria-pressed', n ? 'true' : 'false');
    S.wrap.querySelector('.b3-nightc input').checked = n;
    if (S.st === 'idle' || S.st === 'ready') render();
  }
  function setNight(on) { S.night = on; lsPut(NIGHT_KEY, on ? 1 : 0); applyNight(); }
  function blobs() {
    for (const k in S.figs) { const f = S.figs[k], p = f.g.position; f.blob.visible = !(S.hi && inShadow(p.x, p.z)); }
  }

  function resize() {
    if (!S) return;
    const w = S.wrap.clientWidth || 300, h = S.wrap.clientHeight || 300;
    S.renderer.setSize(w, h, false);
    S.camera.aspect = w / h; S.camera.fov = w / h < 0.9 ? 52 : 40;
    S.camera.updateProjectionMatrix();
    if (S.st === 'idle' || S.st === 'ready') render();
  }
  const render = () => {
    for (const k in S.figs) B3BODY.wear(S.figs[k]);          // the bodies onto the posed joints
    S.renderer.render(S.scene, S.camera);
  };

  /* the people for this ball: batter (from the question), bowler, non-striker, keeper, fielders from the field the
     2D view would show (HL.plan: phase and the bowler's plan), converted to metres. The last ball's people and bat
     are taken out first. */
  function cast(q, d) {
    for (const k in S.figs) { S.scene.remove(S.figs[k].g); if (S.figs[k].body) S.figs[k].body.mesh.skeleton.dispose(); }   // its bone texture
    if (S.bat) S.scene.remove(S.bat);
    if (S.nsBat) S.scene.remove(S.nsBat);
    S.figs = {};
    const add = (k, f, x, z, face) => { f.g.position.set(x, 0, z); f.g.rotation.y = face; S.scene.add(f.g); S.figs[k] = f; return f; };
    const h = d.hand;
    const batCol = (typeof tcol === 'function' && tcol(q.team).c) || '#2f6fdf';
    const opp = (typeof CAP !== 'undefined' && (CAP.teams || []).find(t => t && t !== q.team)) || '';
    const bowlCol = (typeof tcol === 'function' && opp && tcol(opp).c) || '#d6a640';
    const kit = (seed, o) => ({seed, legs: o.legs, ...o});
    add('bat', person(batCol, kit(q.striker.name, {pads: true, gloves: '#f4f4f4', helmet: '#1b2a4a', legs: batCol})), -0.42 * h, -1.05, h * Math.PI / 2);
    S.bat = makeBat('#1d1f24'); S.scene.add(S.bat);

    // the non-striker backs up as the bowler runs in (from 0.5 m to 1.6 m out of his ground), bat in hand
    add('ns', person(batCol, kit(q.non_striker && q.non_striker.name, {pads: true, gloves: '#f4f4f4', helmet: '#1b2a4a', legs: batCol})), 1.1 * h, -BP.PITCH_LEN + 1.6, 0);
    S.nsBat = makeBat('#1d1f24'); S.scene.add(S.nsBat);
    // the umpire stands a little to the other side from where the bowler runs past him
    add('ump', person('#f2f2f2', {seed: 'ump' + q.over, hat: '#f2f2f2', legs: '#23262b'}), -(Math.sign(d.relX) || 1) * 0.32, -BP.PITCH_LEN - 2.3, 0);
    // the bowler: sized and placed so that his hand is at the release point at the release (b3body.js)
    add('bowl', person(bowlCol, {seed: q.bowler && q.bowler.name, cap: bowlCol, grip: 0.65}), d.relX, -BP.PITCH_LEN - 14, 0);
    S.bowlD = {rel: new T.Vector3(...d.path[0].p), arm: d.arm, spin: d.spin, wrist: d.wrist, fast: d.fast, crease: -BP.PITCH_LEN + BP.CREASE};
    B3BODY.fitBowler(S.figs.bowl, S.bowlD);
    // the keeper: well back for pace (behind the camera), up at the stumps for spin, crouched and wide of the
    // camera's line so he does not hide the ball
    const kz = d.spin ? 0.9 : 12, kx = d.spin ? 0.75 * h : 0.35 * h;
    add('keep', person(bowlCol, {seed: 'keeper' + opp, pads: true, keeper: true, gloves: '#f0f0f0', helmet: d.spin ? '#1b2a4a' : null, cap: d.spin ? null : bowlCol}), kx, kz, Math.PI);
    S.keeper = new T.Vector3(kx, 0.6, kz - 0.3);
    const e = {innings: 0, over: q.over, ball: q.ball, n: 0, batter_id: q.striker.id, phase: q.phase,
      plan: (q.bowler && q.bowler.bars) || 5, hand: h < 0 ? 'left' : 'right', bowl_type: d.spin ? 'spin' : 'pace', runs: 0};
    const K = 65 / 150;
    S.field = HL.plan(e).field.map(f => {
      const x = (f.p.x - 160) * K, z = -1.05 + (f.p.y - 192) * K;
      const fg = add('f_' + f.name, person(bowlCol, {seed: f.name + opp, cap: bowlCol}), x, z, Math.atan2(-x, -1.05 - z));
      // in front of square they walk in with the bowler, 1.5 m (the ring) or 2.5 m (the deep), and are set at the release
      const home = new T.Vector3(x, 0, z), inn = new T.Vector3(-x, 0, -1.05 - z).normalize().multiplyScalar(z < -2 ? (f.deep ? 2.5 : 1.5) : 0);
      return {name: f.name, deep: f.deep, a: f.a, home, walk: home.clone().sub(inn), fig: fg, prof: athlete(f.name + opp, f.deep)};
    });
    // the bowler and the keeper field too (and take the returns at their ends)
    S.bowlerF = {name: 'bowler', fig: S.figs.bowl, prof: {...athlete('bowler' + (q.bowler && q.bowler.name), false), react: 0.3}};
    S.keeperF = {name: 'keeper', fig: S.figs.keep, prof: {...athlete('keeper' + opp, false), react: 0.2, dive: 2.3}};
    blobs();
  }
  /* a fielder's legs and arm (ballphys.js: FIELDER): reaction 0.18-0.25 s in the ring (walking in), 0.24-0.3 s in
     the deep, top speed 6.9-7.9 m/s, a dive of 1.8-2.2 m, and a throw of 24-31 m/s (elite cricketers throw about
     30 m/s, 110 km/h, from the stretch: section 9.8) */
  function athlete(seed, deep) {
    const r = rng('athlete|' + seed);
    return {...BP.FIELDER, react: deep ? U(r, 0.24, 0.3) : U(r, 0.18, 0.25), vmax: U(r, 6.9, 7.9), dive: U(r, 1.8, 2.2), thr: U(r, 24, 31)};
  }

  /* ------------------------------------------------------------------ input */
  function wireInput() {
    const c = S.canvas;
    c.addEventListener('pointerdown', ev => {
      SND.wake();
      if (S.st !== 'flight' || S.shot) return;
      c.setPointerCapture(ev.pointerId);
      S.ptr = {x: ev.clientX, y: ev.clientY, t: ev.timeStamp, id: ev.pointerId};
      ev.preventDefault();
    });
    c.addEventListener('pointermove', ev => {
      const p = S.ptr;
      if (!p || p.id !== ev.pointerId || S.shot) return;
      const dx = ev.clientX - p.x, dy = ev.clientY - p.y;
      if (Math.hypot(dx, dy) < 22) return;
      S.ptr = null;
      const sa = Math.atan2(dx, -dy) / D2R;                    // screen: 0 up, + right
      played({intent: S.loft ? 'loft' : 'ground', angle: sa * S.d.hand, at: ev.timeStamp});
    });
    c.addEventListener('pointerup', ev => {
      const p = S.ptr;
      if (!p || p.id !== ev.pointerId) return;
      S.ptr = null;
      if (!S.shot) played({intent: 'block', at: p.t});
    });
    c.addEventListener('pointercancel', () => { S.ptr = null; });
    S.wrap.querySelector('.b3-loft').onclick = () => setLoft(!S.loft);
    S.keys = ev => {
      if (!S || !S.wrap.isConnected || !S.wrap.offsetParent || /INPUT|SELECT|TEXTAREA/.test(ev.target.tagName)) return false;
      if (S.calKey) return S.calKey(ev);
      SND.wake();
      if (ev.key === 'l' || ev.key === 'L') { setLoft(!S.loft); return true; }
      if (ev.key === 'm' || ev.key === 'M') { setSound(!SND.isOn()); return true; }
      if (ev.key === 'n' || ev.key === 'N') { setNight(!S.night); return true; }
      if (S.st === 'post' || S.st === 'hold') {
        if (ev.key === ' ' || ev.key === 'Enter') { finish(); return true; }
        return false;
      }
      if (S.st !== 'flight' || S.shot) return S.st === 'runup' || S.st === 'flight';
      const loft = S.loft || ev.shiftKey;
      const a = {ArrowUp: 0, ArrowLeft: -55, ArrowRight: 55}[ev.key];
      if (a !== undefined) { played({intent: loft ? 'loft' : 'ground', angle: a * S.d.hand, at: ev.timeStamp}); return true; }
      if (ev.key === ' ' || ev.key === 'Enter') { played({intent: 'block', at: ev.timeStamp}); return true; }
      return false;
    };
    S.wrap.addEventListener('click', ev => { if ((S.st === 'post' || S.st === 'hold') && ev.target === c) finish(); });
  }
  function setLoft(on) {
    S.loft = on; lsPut(LOFT_KEY, on ? 1 : 0);
    const b = S.wrap.querySelector('.b3-loft'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function wirePanel() {
    const pn = S.wrap.querySelector('.b3-panel'), rg = pn.querySelector('input'), out = pn.querySelector('.b3-off span');
    const show = () => { out.textContent = `${rg.value > 0 ? '+' : ''}${rg.value} ms`; };
    rg.value = lsGetN(OFFSET_KEY, 0); show();
    rg.oninput = () => { lsPut(OFFSET_KEY, rg.value); show(); };
    S.wrap.querySelector('.b3-help').onclick = () => { pn.hidden = !pn.hidden; };
    pn.querySelector('.b3-close').onclick = () => { pn.hidden = true; };
    const gx = pn.querySelector('.b3-gfx input');
    gx.checked = S.hi;
    gx.onchange = () => { S.hi = gx.checked; lsPut(GFX_KEY, S.hi ? 1 : 0); applyGfx(); };
    const ai = pn.querySelector('.b3-aid input');
    ai.checked = S.aidOn;
    ai.onchange = () => { S.aidOn = ai.checked; lsPut(AID_KEY, S.aidOn ? 1 : 0); };
    const sc = pn.querySelector('.b3-sndc input');
    sc.onchange = () => setSound(sc.checked);
    S.wrap.querySelector('.b3-snd').onclick = () => setSound(!SND.isOn());
    S.wrap.querySelector('.b3-night').onclick = () => setNight(!S.night);
    pn.querySelector('.b3-nightc input').onchange = ev => setNight(ev.target.checked);
    pn.querySelector('.b3-cal-go').onclick = () => { pn.hidden = true; calibrate(v => { rg.value = v; lsPut(OFFSET_KEY, v); show(); }); };
    setLoft(S.loft);
    setSound(SND.isOn());
  }
  function setSound(on) {
    SND.set(on);
    const b = S.wrap.querySelector('.b3-snd');
    b.textContent = on ? '\u{1F50A}' : '\u{1F507}'; b.setAttribute('aria-pressed', on ? 'true' : 'false');
    S.wrap.querySelector('.b3-sndc input').checked = on;
    if (on && S.st !== 'idle') SND.ambient(true);
  }

  /* Measure the timing offset (research doc, 9.8): a ball crosses a line every 0.9 s; the person swipes as it
     crosses, read the same way as a shot (the moment the swipe has moved 22 px, or the key). The screen's and the
     touch's lag, and the person's own habit, show up as how late (or early) the swipes come: the median of the
     last eight goes into the offset, as the rhythm games do it. Swipes more than a third of a second out are left
     out. */
  function calibrate(done) {
    const box = S.wrap.querySelector('.b3-cal'), dot = box.querySelector('.b3-cal-dot'), out = box.querySelector('.b3-cal-out');
    const P = 0.9, errs = [];
    let t0 = performance.now() + 600, raf = 0, ptr = null, over = false;
    box.hidden = false; out.textContent = '0 of 10';
    const stop = () => { cancelAnimationFrame(raf); box.hidden = true; box.onpointerdown = box.onpointermove = box.onpointerup = null; S.calKey = null; };
    const frame = now => {
      const k = ((now - t0) / 1000 / P) % 1;
      dot.style.left = `${(now < t0 ? 0 : k) * 100}%`;
      if (!over) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const hit = at => {
      if (over) return;
      const n = Math.round(((at - t0) / 1000 - P / 2) / P);            // the nearest crossing
      const e = (at - t0) - (n * P + P / 2) * 1000;
      if (Math.abs(e) < 333) errs.push(e);
      out.textContent = `${errs.length} of 10 · that one ${Math.abs(e) < 15 ? 'on the line' : `${Math.round(Math.abs(e))} ms ${e < 0 ? 'early' : 'late'}`}`;
      if (errs.length >= 10) {
        over = true;
        const m = errs.slice(2).sort((a, b) => a - b), med = (m[3] + m[4]) / 2;
        const v = clamp(Math.round(med / 5) * 5, -150, 150);
        out.textContent = `Your swipes come ${Math.abs(v)} ms ${v < 0 ? 'early' : 'late'} on this screen: the timing offset is now ${v > 0 ? '+' : ''}${v} ms.`;
        done(v);
        setTimeout(stop, 2600);
      }
    };
    box.onpointerdown = ev => { if (ev.target.closest('button')) return; ptr = {x: ev.clientX, y: ev.clientY, t: ev.timeStamp}; };
    box.onpointermove = ev => { if (ptr && Math.hypot(ev.clientX - ptr.x, ev.clientY - ptr.y) >= 22) { ptr = null; hit(ev.timeStamp); } };
    box.onpointerup = () => { if (ptr) { hit(ptr.t); ptr = null; } };
    S.calKey = ev => { if (/^Arrow|^ $/.test(ev.key)) { hit(ev.timeStamp); return true; } if (ev.key === 'Escape') { stop(); return true; } return false; };
    box.querySelector('.b3-cal-x').onclick = () => { over = true; stop(); };
  }

  /* Ball tracking for lbw (research doc, 9.16), as the ICC's DRS playing conditions judge it:
     - pitching: where the centre of the ball lands against the line of the stumps (their outer edges, 22.86 cm
       apart): in line, outside off, or outside leg (never out). No umpire's call here.
     - impact: where it first meets the batter's leg, against the same line: in line (the centre inside), umpire's
       call (only part of the ball inside), or outside. Outside off is not out if a shot was offered, out if not.
     - wickets: the ball's own path on through the batter to the stumps (the zone to the top of the bails, since
       2021): hitting (the centre inside), umpire's call (only part of it), or missing. Hitting becomes umpire's call
       when the impact is 3 m or more from the stumps, or more than 2.5 m out and within 40 cm of where it pitched.
     The legs are the batter's own (shin and lower thigh on each side, a pad's width round them), so a ball that
     passes outside them, or between, is no lbw at all. out: whether the umpire could give it (umpire's call goes
     with his decision). */
  const ZONE_X = BP.STUMP_W / 2, ZONE_TOP = BP.WICKET_H, PAD = 0.075;
  function track(d, offered) {
    const f = S.figs.bat, R = BP.RADIUS;
    // the legs as they are when the ball gets to him: posed at that moment (the stride made), then put back
    const keep = [S.st, S.simT];
    S.st = 'flight'; S.simT = d.padT; batPose();
    f.g.updateMatrixWorld(true);
    const W = k => f[k].getWorldPosition(new T.Vector3());
    const segs = [];
    for (const side of ['L', 'R']) { const a = W('ankle' + side), k = W('knee' + side), hp = W('hip' + side); segs.push(new T.Line3(a, k), new T.Line3(k, k.clone().lerp(hp, 0.6))); }
    [S.st, S.simT] = keep; batPose();
    const z0 = BP.first(d.path, x => x.p[2] >= -3), z1 = BP.first(d.path, x => x.p[2] >= 0.3);
    if (!z0) return {pad: false, out: false};
    const ball = new T.Vector3(), c = new T.Vector3();
    let imp = null;
    for (let t = z0.t; t <= (z1 ? z1.t : z0.t + 0.4) && !imp; t += 0.001) {
      const st = BP.at(d.path, t);
      ball.set(...st.p);
      for (const sg of segs) if (sg.closestPointToPoint(ball, true, c).distanceTo(ball) < R + PAD) { imp = {t, p: st.p.slice()}; break; }
    }
    const side = x => (x * d.hand > 0 ? 'OFF' : 'LEG');
    const b = d.bounce && (!imp || d.bounce.t < imp.t) ? d.bounce : null;
    const pitch = !b ? {v: 'FULL TOSS', p: null} : {p: b.p.slice(), v: Math.abs(b.p[0]) <= ZONE_X ? 'IN LINE' : side(b.p[0]) === 'OFF' ? 'OUTSIDE OFF' : 'OUTSIDE LEG'};
    if (!imp) return {pad: false, out: false, pitch};
    const ix = Math.abs(imp.p[0]);
    const impact = {p: imp.p, t: imp.t, v: ix <= ZONE_X ? 'IN LINE' : ix <= ZONE_X + R ? "UMPIRE'S CALL" : 'OUTSIDE', side: side(imp.p[0])};
    const sp = d.stumpsAt && d.stumpsAt.p, dist = -imp.p[2];
    let wv = 'MISSING';
    if (sp) {
      const dx = Math.abs(sp[0]) - ZONE_X, dy = sp[1] - ZONE_TOP;
      wv = dx <= 0 && dy <= 0 ? 'HITTING' : dx <= R && dy <= R && Math.hypot(Math.max(0, dx), Math.max(0, dy)) <= R ? "UMPIRE'S CALL" : 'MISSING';
      const pitchGap = b ? Math.hypot(imp.p[0] - b.p[0], imp.p[2] - b.p[2]) : Infinity;
      if (wv === 'HITTING' && (dist >= 3 || (dist > 2.5 && pitchGap < 0.4))) wv = "UMPIRE'S CALL";
    }
    const wickets = {p: sp ? sp.slice() : null, v: wv};
    const impOk = impact.v !== 'OUTSIDE' || (impact.side === 'OFF' && !offered);
    const out = pitch.v !== 'OUTSIDE LEG' && impOk && wv !== 'MISSING';
    return {pad: true, out, pitch, impact, wickets, dist, offered};
  }

  /* the person played (or left) the ball: judge it and send it at once */
  function played(sh) {
    if (S.shot) return;
    const t = sh.at !== undefined ? (sh.at - S.t0) / 1000 : S.simT;
    const shot = {intent: sh.intent, angle: sh.angle, t};
    if (shot.intent === 'block' || shot.intent === 'leave') shot.angle = S.d.ideal;
    const j = judge(S.d, shot, S.q);
    shot.q = j.q; shot.err = j.err; shot.W = j.W; shot.dirOk = j.dirOk;
    S.shot = shot;
    // the bat meets the ball when the swing arrives: a little early or late moves the contact (not past the stumps);
    // a leave lets it go on from where it is
    const d = S.d, late = (d.stumpsAt ? d.stumpsAt.t : d.tc + 0.06) - 0.015;
    S.tcEff = shot.intent === 'leave' ? Math.max(d.tc, S.simT) : clamp(t + LEAD, d.tc - 0.04, Math.max(d.tc, late));
    S.contact = BP.at(d.path, S.tcEff);
    // where it met the bat (design C): the engine rolls the ball given it. Off the toe or high on the bat is
    // still the middle, but a worse one
    const m = meet(d, shot, S.q, S.tcEff);
    shot.meet = m; shot.contact = m ? m.cls : null;
    // missed: the ball gets to the front pad before a late bat does, so what follows (an lbw, a leg bye, through to
    // the keeper) starts there, not with the ball already past his legs
    if (m && m.cls === 'miss' && d.padT < S.tcEff) { S.tcEff = Math.max(d.padT, S.simT); S.contact = BP.at(d.path, S.tcEff); }
    if (m && m.cls === 'middle' && Math.abs(m.v) > 110) shot.q = clamp(shot.q - 0.3 * Math.min(1, (Math.abs(m.v) - 110) / 150), -1, 1);
    S.wrap.querySelector('.b3-hint').textContent = '';
    // a wide is not a wide once he gets bat on it
    const wide = !!d.wide && !(shot.contact === 'middle' || shot.contact === 'edge');
    // past the bat (missed or left): would ball tracking give it out lbw? The engine can only give an lbw that it
    // would (contact "pad_out"); a left ball that it would not cannot be lbw (lbw: false)
    S.track = null;
    let more = {};
    if (!wide && (shot.contact === 'miss' || shot.intent === 'leave')) {
      S.track = track(d, shot.intent !== 'leave');
      if (S.track.out) more = {contact: 'pad_out'};             // (here it stays a miss: the bat did not touch it)
      else if (shot.intent === 'leave') more = {lbw: false};
    }
    if (S.onShot) S.onShot({intent: shot.intent, q: Math.round(shot.q * 1000) / 1000, angle: Math.round(shot.angle * 10) / 10,
      ...(shot.contact ? {contact: shot.contact} : {}), ...more, ...(S.q.bowler && S.q.bowler.p_wide !== undefined ? {wide} : {})});
  }

  /* ------------------------------------------------------------------ playing a ball */
  async function mount(box) {
    if (!supported()) throw new Error('This browser cannot draw 3D (WebGL is off).');
    await load();
    // a context the browser dropped and would not give back (the white page with Chrome's sad face): start again on
    // a fresh canvas (the shapes and materials are kept; the people are cast again for the ball)
    if (S && S.renderer.getContext().isContextLost()) {
      cancelAnimationFrame(S.raf); S.wrap.remove(); S.renderer.dispose(); S = null;
    }
    if (!S) build();
    if (S.wrap.parentNode !== box) { box.innerHTML = ''; box.appendChild(S.wrap); }
    resize();
  }
  function hud(q, d, speed) {
    const sur = n => String(n || '').trim().split(/\s+/).pop();
    S.wrap.querySelector('.b3-who').textContent = `${sur(q.bowler.name)} to ${sur(q.striker.name)}${d.round ? ', round the wicket' : ''}`;
    S.wrap.querySelector('.b3-speed').textContent = speed ? `${Math.round(d.speed * 3.6)} km/h` : '';
    const G = d.ground;
    S.wrap.querySelector('.b3-pitch').textContent = `Pitch: ${G.word}${d.wear >= 0.3 ? ', wearing' : ''}${G.outfield !== 'average' ? ` · ${G.outfield} outfield` : ''}`;
  }
  /* the pitch's look for this match (and its wear, in steps) */
  function dressPitch(d) {
    const key = `${d.ground.kind}|${Math.round(d.wear * 4)}`;
    if (S.pitchKey === key) return;
    S.pitchKey = key;
    const m = S.pitchM.material, old = m.map;
    // the same picture is the bump map: cracks and scuffs (darker) sit a little lower than the surface round them
    m.map = m.bumpMap = pitchTex(d.ground.kind, Math.round(d.wear * 4) / 4); m.needsUpdate = true;
    if (old) old.dispose();
  }
  /* the marks balls leave on the pitch, kept for the over */
  function scuff(p, v) {
    const g = geo('scuff', () => new T.CircleGeometry(0.07, 14));
    const m = MAT.scuff || (MAT.scuff = new T.MeshBasicMaterial({color: '#7a6340', transparent: true, opacity: 0.32, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3}));
    const o = new T.Mesh(g, m);
    o.rotation.x = -Math.PI / 2; o.rotation.z = -Math.atan2(v[0], v[2]); o.scale.set(0.8, 1.9, 1);
    o.position.set(p[0], 0.007, p[2]); S.scene.add(o); S.scuffs.push(o);
    while (S.scuffs.length > 8) S.scene.remove(S.scuffs.shift());
  }
  function clearScuffs() { for (const o of S.scuffs) S.scene.remove(o); S.scuffs = []; }
  /* dust thrown up where the ball lands */
  function dustBurst(p, v, power) {
    const a = S.dust.geometry.attributes.position, r = rng(`dust|${p[0]}|${p[2]}`), n = a.count, sp = Math.hypot(v[0], v[2]);
    S.dustV = [];
    for (let i = 0; i < n; i++) {
      a.setXYZ(i, p[0], 0.02, p[2]);
      S.dustV.push([(v[0] / sp) * U(r, 0.5, 1.6) * power + U(r, -0.6, 0.6), U(r, 0.4, 1.4) * power, (v[2] / sp) * U(r, 0.5, 1.6) * power + U(r, -0.5, 0.5)]);
    }
    a.needsUpdate = true; S.dustT = 0; S.dust.material.opacity = 0.8;
  }
  function dustStep(dt) {
    if (S.dustT === undefined || S.dustT > 0.7) return;
    S.dustT += dt;
    const a = S.dust.geometry.attributes.position;
    for (let i = 0; i < a.count; i++) {
      const v = S.dustV[i]; v[1] -= 3 * dt;
      a.setXYZ(i, a.getX(i) + v[0] * dt, Math.max(0.01, a.getY(i) + v[1] * dt), a.getZ(i) + v[2] * dt);
    }
    a.needsUpdate = true; S.dust.material.opacity = 0.8 * Math.max(0, 1 - S.dustT / 0.7);
  }
  /* the scene for the coming ball, nothing moving (between balls) */
  async function ready(box, q) {
    await mount(box);
    const d = makeDelivery(q);
    S.q = q; S.d = d; S.shot = null; S.st = 'ready'; S.res = null; S.batRun = false;
    S.runup = d.spin ? 1.05 : 1.5;
    cancelAnimationFrame(S.raf);
    const over = `${q.match_key}|${q.state && q.state.innings}|${q.over}`;
    if (S.scuffOver !== over) { clearScuffs(); S.scuffOver = over; }
    dressPitch(d);
    cast(q, d);
    resetScene();
    hud(q, d, false);
    flash('');
    S.wrap.querySelector('.b3-fb').innerHTML = '';
    S.wrap.querySelector('.b3-hint').textContent = 'Swipe at the ball as it reaches you · tap to defend';
    people(0, -S.runup);
    pose(0);
    render();
  }
  function resetScene() {
    for (const b of [...S.near.bails, ...S.far.bails]) { b.position.y = BP.STUMP_H + 0.012; b.rotation.set(0, 0, Math.PI / 2); b.userData.v = null; b.position.z = b.parent === S.near.g ? 0 : -BP.PITCH_LEN; }
    S.near.bails[0].position.x = S.far.bails[0].position.x = -0.048; S.near.bails[1].position.x = S.far.bails[1].position.x = 0.048;
    S.puff.material.opacity = 0;
    S.camPos.set(0.62 * S.d.hand, 2.75, 5.8); S.look.set(0.1 * S.d.hand, 0.7, -14);   // off the batter's line: the length spot shows past him
    S.camera.position.copy(S.camPos); S.camera.lookAt(S.look);
    S.ballM.visible = false; S.ballSh.visible = false; S.lastBall = null;
    S.dust.material.opacity = 0; S.dustT = undefined; S.aid.visible = false;
    S.bounced = false; S.stopT = 0; S.shake = null;
    S.trailPts = []; S.trailOn = 0; S.trailPrev = null; S.trail.visible = false;
    zingOff();
    hkStop();
  }
  /* the trail: a point every TRAIL_GAP m from the moment the ball leaves the bat, the newest always on the ball,
     so it comes out of the ball and is smooth whatever the frame rate. Shown once the ball is 5 m from the bat (a
     block dying at his feet has none), stopped when the ball is stopped or fielded (so not on the throw back); each
     point fades over TRAIL_LIFE. Drawn after the camera has moved: a ribbon turned to the camera, about 14 px wide
     at the ball wherever it is (a core in a warm glow, trailTex) and thinning to nothing at the tail. At night the
     core is white-hot and glows (added light); by day white is lost on the pale sky, so it is tinted a deep orange. */
  function trailStep(dt) {
    const b = S.ballM.position, pts = S.trailPts, prev = S.trailPrev;
    const v = prev && dt > 0 ? b.distanceTo(prev) / dt : 0;
    S.trailPrev = b.clone();
    for (const q of pts) q.age += dt;
    while (pts.length > 1 && pts[0].age > TRAIL_LIFE) pts.shift();
    if (S.trailOn === 0 && Math.hypot(b.x, b.z + 1) > 5 && v > 6) S.trailOn = 1;
    else if (S.trailOn === 1 && v < 3) S.trailOn = 2;
    if (S.trailOn < 2 && v > 6 && S.ballM.visible) {
      const head = pts[pts.length - 1];
      if (!head || pts.length < 2 || pts[pts.length - 2].p.distanceTo(head.p) >= TRAIL_GAP) pts.push({p: b.clone(), age: 0});
      else { head.p.copy(b); head.age = 0; }                   // the newest point rides on the ball until the gap is made
      if (pts.length > TRAIL_N) pts.shift();
    }
    if (S.trailOn === 2 && pts.length && pts[pts.length - 1].age > TRAIL_LIFE) pts.length = 0;
    const n = pts.length, tr = S.trail;
    tr.visible = S.trailOn > 0 && n >= 2;
    if (!tr.visible) return;
    const P = tr.geometry.attributes.position, C = tr.geometry.attributes.color, cam = S.camera.position;
    const perPx = 2 * Math.tan(S.camera.fov * D2R / 2) / Math.max(1, S.canvas.clientHeight);
    const tan = new T.Vector3(), view = new T.Vector3(), side = new T.Vector3();
    const night = S.night;
    for (let i = 0; i < n; i++) {
      const p = pts[i].p, life = Math.max(0, 1 - pts[i].age / TRAIL_LIFE), k = i / (n - 1);
      tan.subVectors(pts[Math.min(n - 1, i + 1)].p, pts[Math.max(0, i - 1)].p);
      view.subVectors(cam, p);
      side.crossVectors(tan, view);
      if (side.lengthSq() < 1e-12) side.set(1, 0, 0);
      const fade = Math.pow(life, 1.3) * Math.sqrt(k);              // older and further back: thinner and fainter
      side.normalize().multiplyScalar(view.length() * perPx * 7 * (0.15 + 0.85 * fade));
      P.setXYZ(2 * i, p.x + side.x, p.y + side.y, p.z + side.z);
      P.setXYZ(2 * i + 1, p.x - side.x, p.y - side.y, p.z - side.z);
      const g = night ? 1 : 0.42, bl = night ? 1 : 0.08, a = Math.min(1, 1.15 * fade);
      C.setXYZW(2 * i, 1, g, bl, a); C.setXYZW(2 * i + 1, 1, g, bl, a);
    }
    P.needsUpdate = C.needsUpdate = true;
    tr.geometry.setDrawRange(0, (n - 1) * 6);
  }
  /* bowl it: the run-up, release, flight; `onShot(shot)` as soon as the person plays (or leaves it) */
  async function bowl(box, q, onShot) {
    if (!S || S.q !== q) await ready(box, q);
    S.onShot = onShot; S.shot = null; S.res = null; S.post = null;
    S.runup = S.d.spin ? 1.05 : 1.5;
    S.st = 'runup'; S.realT = 0; S.simT = 0; S.scale = 1; S.waitFrom = 0;
    S.wrap.querySelector('.b3-hint').textContent = '';
    SND.wake(); SND.ambient(true);
    if (S.aidOn && S.d.bounce) { S.aid.position.set(S.d.bounce.p[0], 0.01, S.d.bounce.p[2]); S.aid.visible = true; }
    S.last = performance.now();
    loop();
  }
  /* the engine's answer for this ball (a ball_log record): show it, then done() */
  function result(e, done) {
    if (!S) { done(); return; }
    S.res = e; S.done = done;
    if (S.st === 'wait' || (S.shot && S.simT >= S.tcEff)) startPost();
  }
  function finish() {
    if (!S || !S.done) return;
    const d = S.done; S.done = null; S.st = 'ready';
    cancelAnimationFrame(S.raf);
    d();
  }

  function loop() {
    cancelAnimationFrame(S.raf);
    const frame = now => {
      if (S.paused) { render(); S.raf = requestAnimationFrame(frame); return; }      // debug: driven by bat3dStep
      const dt = Math.min(0.05, (now - S.last) / 1000); S.last = now;
      tick(dt, now);
      render();
      if (S.st !== 'ready' && S.st !== 'idle') S.raf = requestAnimationFrame(frame);
    };
    S.raf = requestAnimationFrame(frame);
  }

  function tick(dt, now) {
    const d = S.d;
    if (S.st === 'runup') {
      S.realT += dt;
      const k = Math.min(1, S.realT / S.runup);
      people(dt, Math.min(0, S.realT - S.runup));
      pose(0.15 + 0.85 * Math.max(0, (k - 0.6) / 0.4) * 0.4);
      if (k >= 1) {
        S.st = 'flight'; S.simT = 0; S.t0 = now; S.ballM.visible = S.ballSh.visible = true;
        hud(S.q, d, true);
      }
      return;
    }
    if (S.st === 'flight' || S.st === 'wait') {
      if (S.st === 'flight') S.simT = (now - S.t0) / 1000;      // real time: the swipe's timestamp is too
      const s = BP.at(d.path, S.simT);
      placeBall(s.p);
      const b = d.bounce;
      if (b && S.simT >= b.t && S.simT - b.t < 0.6) { S.puff.position.set(b.p[0], 0.008, b.p[2]); S.puff.material.opacity = 0.7 * (1 - (S.simT - b.t) / 0.6); S.puff.scale.setScalar(1 + 3 * (S.simT - b.t)); }
      // the bounce: heard, a puff of dust, a mark left on the pitch (reading the length: section 9.2)
      if (b && !S.bounced && S.simT >= b.t) {
        S.bounced = true;
        const i = d.path.indexOf(b), vin = d.path[Math.max(0, i - 1)].v;
        SND.bounce(clamp(-vin[1] / 7, 0.35, 1));
        dustBurst(b.p, b.v, clamp(Math.hypot(...b.v) / 30, 0.4, 1.2));
        scuff(b.p, b.v);
        S.aid.visible = false;
      }
      dustStep(dt);
      people(S.st === 'wait' ? dt * SLOW : dt, S.simT);
      batPose();
      if (!S.shot && S.simT > d.padT + 0.03) played({intent: 'leave', at: undefined});   // too late: it is on him
      if (S.st === 'flight' && S.shot && S.simT >= S.tcEff) {
        if (S.res) startPost();
        else { S.st = 'wait'; S.waitFrom = now; S.simT = S.tcEff; }
      }
      if (S.st === 'wait') {
        S.simT = Math.min(S.tcEff + 0.03, S.simT + dt * SLOW);
        if (now - S.waitFrom > 9000) { S.st = 'ready'; if (S.onAbort) S.onAbort(); }
      }
      return;
    }
    if (S.st === 'post' || S.st === 'hold') {
      dustStep(dt);
      if (S.stopT > 0) { S.stopT -= dt; followCam(dt); return; }        // the hit stop: a beat held at contact
      S.scale = Math.min(1, S.scale + dt * 2.5);
      S.postT += dt * S.scale;
      const P = S.post;
      if (P.path) { const s = BP.at(P.path, S.postT); placeBall(s.p); }
      for (const ev of P.events) if (!ev.done && S.postT >= ev.t) { ev.done = true; ev.fn(); }
      if (!S.said && S.postT >= P.sayT) { S.said = true; flash(P.label, P.color); if (P.onSay) P.onSay(); }
      const busyF = new Set(P.moves.filter(m => S.postT >= m.t0).map(m => m.f));
      people(dt * S.scale, S.tcEff + S.postT, busyF);
      for (const m of P.moves) move(m, dt * S.scale);
      placeNsBat();
      flyBails(dt);
      zingStep(dt);
      batPose();
      if (S.hk) hkStep(); else followCam(dt);
      if (!S.hk) trailStep(dt * S.scale);
      if (S.st === 'post' && S.postT >= P.end) { S.st = 'hold'; S.holdT = 0; }
      if (S.st === 'hold') { S.holdT += dt; if (S.holdT > 1.1) finish(); }
    }
  }

  /* everyone but the batter, each frame (b3body.js): the bowler by tau, the time from his release (run-up, bound,
     delivery stride, follow-through), the non-striker backing up, the umpire, the keeper crouched and rising to take
     it, the fielders walking in and set at the release, all watching the ball. skip: the people who are moving
     after the hit (move) */
  function people(dt, tau, skip = new Set()) {
    const d = S.d, F = S.figs, ball = S.ballM.visible ? S.ballM.position : null;
    const look = ball || new T.Vector3(S.bowlD.rel.x, 1.9, F.bowl.g.position.z + 0.5);
    if (!skip.has(F.bowl)) B3BODY.bowl(F.bowl, tau, S.bowlD, dt);
    B3BODY.stand(F.ump, {hands: 'front', crouch: tau > -0.3 && tau < d.tc + 0.4 ? 0.14 : 0.02, look});
    if (!skip.has(F.ns)) {                     // backs up in the last 0.9 s before the release
      const ns = F.ns, z1 = -BP.PITCH_LEN + 1.6, k = clamp((tau + 0.9) / 0.9, 0, 1);
      ns.g.position.z = z1 - 1.1 * (1 - k); ns.moving = k > 0 && k < 1;
      if (ns.moving) B3BODY.gait(ns, dt, 1.1 / 0.9, {carry: d.hand > 0 ? 'R' : 'L', look});
      else B3BODY.stand(ns, {crouch: 0.08, look});
      placeNsBat();
    }
    if (!skip.has(F.keep)) {                   // up for the take as the ball comes past the bat; gloves to it
      const kf = F.keep, kp = kf.g.position, rise = d.spin ? (d.bounce && tau > d.bounce.t ? 1 : 0) : tau > d.tc - 0.12 ? 1 : 0;
      const near = ball && S.st !== 'runup' && Math.abs(ball.z - kp.z) < 3.5 && ball.z < kp.z + 0.6;
      const crouch = S.st === 'post' || S.st === 'hold' ? 0.2 : rise ? (d.spin ? 0.45 : 0.3) : (d.spin ? 0.95 : 0.55);
      B3BODY.stand(kf, {crouch, look, hands: 'keeper', ...(near ? {handL: ball.clone().add(new T.Vector3(-0.06, 0, 0.05)), handR: ball.clone().add(new T.Vector3(0.06, 0, 0.05))} : {})});
    }
    for (const fl of S.field) {
      const fg = fl.fig;
      if (skip.has(fg)) continue;
      const k = clamp(1 + tau / S.runup, 0, 1), walking = k > 0 && k < 1 && fl.walk.distanceToSquared(fl.home) > 0.01;
      if (tau <= 0) fg.g.position.copy(fl.walk.clone().lerp(fl.home, k));
      if (walking) B3BODY.gait(fg, dt, fl.walk.distanceTo(fl.home) / S.runup, {look});
      else B3BODY.stand(fg, tau < 0 && k < 0.85 ? {look} : {crouch: 0.28, hands: 'ready', look});
    }
  }
  /* the non-striker's bat: grounded in front of him, or carried as he runs */
  function placeNsBat() {
    const f = S.figs.ns, hk = S.d.hand > 0 ? 'R' : 'L', hand = f['h' + hk].getWorldPosition(new T.Vector3());
    const fw = new T.Vector3(Math.sin(f.g.rotation.y), 0, Math.cos(f.g.rotation.y));
    const dy = f.moving ? -0.86 : clamp(-(hand.y - 0.03) / 0.76, -1, -0.45);
    placeBat(S.nsBat, hand, fw.multiplyScalar(Math.sqrt(1 - dy * dy)).setY(dy));
  }

  /* one person moving after the hit: along a line, with his own legs (a run profile: ballphys.js) or in a set time,
     running (b3body.js: gait, at the speed he is going) turned the way he runs; then set and facing the ball (or
     where he throws). A dive lays him out towards the ball and he gets up again; the hands go up for a catch and to
     the ball as it comes; the throwing arm winds up and comes through. */
  function move(m, dt) {
    const t = S.postT;
    if (t < m.t0) return;
    const f = m.f, g = f.g, L = Math.hypot(m.to.x - m.from.x, m.to.z - m.from.z);
    const dist = tt => m.prof ? Math.min(L, BP.runDist(Math.max(0, tt - m.t0), m.prof)) : L * clamp((tt - m.t0) / ((m.t1 - m.t0) || 1), 0, 1);
    const s = dist(t), k = L > 1e-6 ? s / L : 1, v = (s - dist(t - 0.05)) / 0.05;
    const bat = f === S.figs.bat || f === S.figs.ns, look = S.ballM.position;
    if (f === S.figs.bat) S.batRun = true;
    g.position.set(lerp(m.from.x, m.to.x, k), 0, lerp(m.from.z, m.to.z, k));
    g.rotation.set(0, g.rotation.y, 0);
    f.moving = k < 1 && v > 0.3;
    if (m.turn && t >= m.turn.t - REACH && t < m.turn.t + m.turn.d) { turnAt(m, f, t, dt, v, look); return; }
    if (f.moving) {
      g.rotation.y = Math.atan2(m.to.x - m.from.x, m.to.z - m.from.z);
      B3BODY.gait(f, dt, v, {look, carry: bat ? (S.d.hand > 0 ? 'R' : 'L') : undefined});
    } else {
      const at = t >= (m.throwT ?? Infinity) - 0.5 && m.aim ? m.aim : m.look === 'ball' ? look : null;
      if (at && Math.hypot(at.x - g.position.x, at.z - g.position.z) > 0.3) g.rotation.y = Math.atan2(at.x - g.position.x, at.z - g.position.z);
      const catching = m.catchT !== undefined && t > m.catchT - 0.7 && t < m.catchT + 0.5;
      const reach = catching && look.distanceTo(g.position.clone().setY(1.3)) < 1.6;
      B3BODY.stand(f, {crouch: bat ? 0.05 : catching ? 0.08 : 0.25, hands: bat ? undefined : catching ? 'up' : 'ready', look,
        ...(reach ? {handL: look.clone().add(new T.Vector3(0.06, 0, 0)), handR: look.clone().add(new T.Vector3(-0.06, 0, 0))} : {})});
    }
    if (m.throwT !== undefined && t > m.throwT - 0.3 && t < m.throwT + 0.45) B3BODY.throwArm(f, t - m.throwT, 'R');
    if (m.dive && t >= m.dive.t) {
      // laid out towards the ball in 0.22 s; then, with the motion capture, he gets up off his front as a real
      // player does (CMU's face-down get-up, sped up to the time he has: from landing to dive.up + 0.35 s), his
      // pelvis where the dive put it; without it the figure is tipped back up. He lands from the dive into the
      // get-up's first pose over LAND s (the pose he landed in, kept at the last frame of the dive, blended into
      // it: b3body.js blend), lying there for HOLD s before he pushes up, so the switch is not a jump
      const LAND = 0.2, HOLD = 0.15;
      const tl = m.dive.t + 0.22, te = m.dive.up + 0.35, mocap = B3BODY.hasMove('getup') && te - tl > 0.3 + HOLD;
      const down = clamp((t - m.dive.t) / 0.22, 0, 1), up = clamp((t - m.dive.up) / 0.35, 0, 1), k3 = down * (1 - up);
      g.rotation.order = 'YXZ';
      if (mocap && t >= tl && t < te) {
        if (!m.landed) { m.landYaw = g.rotation.y; m.landed = g.position.clone().add(new T.Vector3(Math.sin(g.rotation.y), 0, Math.cos(g.rotation.y)).multiplyScalar(0.93)); }
        g.position.copy(m.landed); g.rotation.x = 0; g.rotation.y = m.landYaw;
        B3BODY.play(f, 'getup', Math.max(0, t - tl - HOLD) / (te - tl - HOLD) * B3BODY.moveTime('getup'));
        if (m.lay) { const k = clamp((t - tl) / LAND, 0, 1); B3BODY.blend(f, m.lay, k * k * (3 - 2 * k)); }
      } else if (!mocap || t < tl) {
        if (k3 > 0.05) B3BODY.stand(f, {hands: 'up', look, lean: 0.1, spread: 0.1});
        g.rotation.x = (mocap ? Math.PI / 2 : 1.35) * k3; g.position.y = 0.1 * Math.sin(Math.PI * down) * (1 - up);
        if (mocap) m.lay = B3BODY.grab(f, m.lay);
      } else { g.rotation.x = 0; g.position.y = 0; }
    }
  }
  /* a batter turning for another run: over the last REACH s he gets low and reaches the bat out for the crease,
     still running (the run's own timing, so when the run is made does not change); then in the turn's time he
     grounds the bat over the line and pivots round, crouched, to face the side the ball went (to see it), and is
     facing back down the pitch as the next run starts. The bat stays on the ground while he is not running
     (batPose, placeNsBat). */
  const REACH = 0.15;
  function turnAt(m, f, t, dt, v, look) {
    const g = f.g, hk = S.d.hand > 0 ? 'R' : 'L', side = hk === 'L' ? 1 : -1, L = B3BODY.L;
    const head = Math.atan2(m.to.x - m.from.x, m.to.z - m.from.z);
    if (m.turn.sign === undefined) {                    // towards the ball: its side of him as he arrives
      const lat = (look.x - g.position.x) * Math.cos(head) - (look.z - g.position.z) * Math.sin(head);
      m.turn.sign = lat >= 0 ? 1 : -1;
    }
    f.moving = false;
    if (t < m.turn.t) {
      const w = (t - (m.turn.t - REACH)) / REACH;
      g.rotation.y = head;
      B3BODY.gait(f, dt, Math.max(v, 3), {look, carry: hk, lean: 0.45 * w});
      const hand = g.localToWorld(new T.Vector3(side * 0.26, lerp(0.8, 0.5, w), lerp(0.2, 0.62, w)));
      B3BODY.ik2(f['sh' + hk], f['el' + hk], hand, new T.Vector3(side * 0.5, -0.2, -1).applyQuaternion(g.quaternion), L.upper, L.fore);
      g.updateMatrixWorld(true);
      return;
    }
    const u = clamp((t - m.turn.t) / m.turn.d, 0, 1), s = u * u * (3 - 2 * u);
    g.rotation.y = head + m.turn.sign * Math.PI * s;
    g.updateMatrixWorld(true);
    // the bat hand stays down on the crease he reached for while he turns about it
    if (!m.turn.at) m.turn.at = g.localToWorld(new T.Vector3(side * 0.26, 0.5, 0.62));
    B3BODY.stand(f, {crouch: lerp(0.5, 0.2, s), lean: lerp(0.6, 0.15, s), spread: 0.24, look, ['hand' + hk]: m.turn.at.clone().lerp(g.localToWorld(new T.Vector3(side * 0.2, 0.75, 0.25)), s)});
  }
  function placeBall(p) {
    S.ballM.position.set(p[0], p[1], p[2]);
    S.ballSh.position.set(p[0], 0.005, p[2]);
    S.ballSh.material.opacity = clamp(0.45 - p[1] * 0.04, 0.08, 0.45);
    S.ballSh.visible = S.ballM.visible && !(S.hi && inShadow(p[0], p[2]));      // the sun draws it near the pitch
    const lp = S.lastBall;                                                       // roll the seam with the flight
    if (lp) { const dz = p[2] - lp[2], dx = p[0] - lp[0]; S.ballM.rotation.x += dz / (BP.RADIUS * 1.9); S.ballM.rotation.z -= dx / (BP.RADIUS * 1.9); }
    S.lastBall = [...p];
  }

  /* the bat: stance, backlift as the ball is bowled, then the stroke (aimed along the shot); the batter's body goes
     with it (b3body.js: both hands on the handle, the feet where batFeet puts them, the eyes on the ball) */
  const rest = () => S.figs.bat.g.position.clone().setY(0).add(new T.Vector3(0.32 * S.d.hand, 1.0, -0.1));
  function pose(lift) {
    const dirv = new T.Vector3(0, -1, 0.1).lerp(new T.Vector3(0, 0.85, 0.45), lift).normalize();
    setBat(rest(), dirv);
  }
  function placeBat(obj, pos, dirv) {
    obj.position.copy(pos);
    obj.quaternion.setFromUnitVectors(new T.Vector3(0, -1, 0), dirv.clone().normalize());
  }
  function setBat(pos, dirv) {
    placeBat(S.bat, pos, dirv);
    const dn = dirv.clone().normalize(), look = S.ballM.visible ? S.ballM.position : S.figs.bowl.g.position.clone().setY(1.9);
    B3BODY.batter(S.figs.bat, {top: pos.clone().addScaledVector(dn, -0.03), bot: pos.clone().addScaledVector(dn, 0.09),
      front: S.d.hand > 0 ? 'L' : 'R', look, ...batFeet()});
  }
  /* the batter's feet (world, at the ankle): the stance; a small trigger step back and across as the bowler lets go;
     then the stride, forward towards the pitch of the ball (the front foot just inside the line, down just before
     the bat meets it) or back and across to a short one. A leave strides less. */
  const FRONT_IN = 0.14;                  // m: the front ankle inside the line of the ball, so the pad is just behind the bat (lbw: track)
  function batFeet() {
    const d = S.d, h = d.hand, g = S.figs.bat.g.position, A = B3BODY.L.ankle;
    const t = S.st === 'post' || S.st === 'hold' ? S.tcEff + S.postT : S.st === 'runup' ? S.realT - S.runup : S.st === 'ready' || S.st === 'idle' ? -1 : S.simT;
    const sm = k => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
    const front = new T.Vector3(g.x + 0.02 * h, A, -1.29), back = new T.Vector3(g.x, A, -0.85);
    const trig = sm((t - 0.05) / 0.2);
    back.x += 0.08 * h * trig; back.z += 0.03 * trig;
    let yawFront = 0.45 * h, yawBack = 0, weight = 0.45, crouch = 0.06;
    if (t > 0) {
      const ts = Math.max(0.15, d.tc - 0.42), te = Math.max(ts + 0.1, d.tc - 0.05), k = clamp((t - ts) / (te - ts), 0, 1), e = sm(k);
      const lift = 0.07 * Math.sin(Math.PI * k), cx = d.contact.p[0], leave = S.shot && S.shot.intent === 'leave';
      if (d.len !== 'short') {
        const to = new T.Vector3(clamp((cx - FRONT_IN * h) * h, -0.55, 0.35) * h, A, clamp(d.zc + 0.08, -2.05, -1.4));
        if (leave) to.lerp(front, 0.55);
        front.lerp(to, e); front.y += lift;
        back.lerp(new T.Vector3(back.x + 0.04 * h, A, back.z - 0.14), e);     // the back foot is pulled after it
        yawFront = lerp(0.45, 0.8, e) * h; weight = lerp(0.45, 0.72, e);
      } else {
        const to = new T.Vector3(clamp((cx - 0.36 * h) * h, -0.6, 0.4) * h, A, -0.68);
        if (leave) to.lerp(back, 0.5);
        back.lerp(to, e); back.y += lift;
        front.lerp(front.clone().add(new T.Vector3(0.06 * h, 0, 0.12)), 0.7 * e);
        yawBack = -0.2 * h * e; weight = lerp(0.45, 0.28, e);
      }
      crouch = 0.06 + 0.05 * e;
    }
    return {frontFoot: front, backFoot: back, yawFront, yawBack, weight, crouch};
  }
  function batPose() {
    const d = S.d, sh = S.shot;
    if (S.batRun) {                                              // running: the bat carried in the bottom hand
      const f = S.figs.bat, hand = f[d.hand > 0 ? 'hR' : 'hL'].getWorldPosition(new T.Vector3());
      const dy = f.moving ? -0.86 : clamp(-(hand.y - 0.03) / 0.76, -1, -0.45), fw = Math.sqrt(1 - dy * dy);
      placeBat(S.bat, hand, new T.Vector3(Math.sin(f.g.rotation.y) * fw, dy, Math.cos(f.g.rotation.y) * fw));
      return;
    }
    if (!sh) { pose(S.st === 'flight' ? Math.min(1, 0.4 + S.simT * 2) : 0.4); return; }
    const u = BP.dir(sh.angle, d.hand), h = d.hand;
    const t = (S.st === 'post' || S.st === 'hold') ? S.tcEff + S.postT : S.simT;
    const k = t - sh.t;                                         // since the swipe
    if (sh.intent === 'leave') { setBat(rest().add(new T.Vector3(0, 0.25, 0.05)), new T.Vector3(0, 0.9, 0.35)); return; }
    const hit = strike(sh, sh.intent === 'block' ? new T.Vector3(0, -1, -0.25) : new T.Vector3(u[0] * 0.25, -1, u[2] * 0.25));
    const at = hit.at;
    // the swing arrives when the ball does (a late swipe is a hurried one; meet() has judged it)
    const dur = Math.max(0.012, S.tcEff - sh.t);
    if (sh.intent === 'block') {
      const kk = clamp(k / dur, 0, 1);
      setBat(rest().lerp(at, kk), new T.Vector3(0, 0.85, 0.45).lerp(hit.dir, kk));
      return;
    }
    const back = new T.Vector3(0, 0.85, 0.45), down = hit.dir;
    const through = new T.Vector3(u[0] * 0.8, sh.intent === 'loft' ? 0.9 : 0.45, u[2] * 0.8);
    if (k < dur) setBat(rest().lerp(at, clamp(k / dur, 0, 1)), back.clone().lerp(down, clamp(k / dur, 0, 1)));
    else setBat(at.clone().add(new T.Vector3(u[0] * 0.2, 0.1, u[2] * 0.2).multiplyScalar(clamp((k - dur) / 0.25, 0, 1))),
      down.clone().lerp(through, clamp((k - dur) / 0.25, 0, 1)));
    void h;
  }

  /* the hands and the blade's direction at contact, so that the ball meets the blade where meet() says: the
     sweet spot is 0.59 m down the blade from the hands, the ball u across and v along from it (a miss passes
     beside or over); a high ball is met with a flatter bat, the hands no higher than 1.45 m */
  function strike(sh, dir0) {
    if (sh.hit) return sh.hit;
    const h = S.d.hand, m = sh.meet || {u: 0, v: 0}, ball = new T.Vector3(...S.contact.p);
    let dir = dir0.clone().normalize();
    // a miss is shown plainly missed: from behind the batter a bat 9 cm off the ball looks like a hit, so it passes
    // at least 17 cm beside it (or, kept low, a hand's width over it)
    const miss = m.cls === 'miss', su = miss && m.v >= TOE ? Math.sign(m.u || 1) * Math.max(Math.abs(m.u), 170) : m.u;
    const sv = miss && m.v < TOE ? Math.min(m.v, -330) : m.v;
    const spot = ball.clone().add(new T.Vector3(-su / 1000 * h, 0, 0.05)).addScaledVector(dir, sv / 1000);
    let at = spot.clone().addScaledVector(dir, -0.59);
    if (at.y > 1.45) {
      const dy = spot.y - 1.45, flat = Math.sqrt(Math.max(0, 0.59 * 0.59 - dy * dy));
      dir = new T.Vector3(h * flat * 0.95, dy, -flat * 0.3).normalize();
      at = spot.clone().addScaledVector(dir, -0.59);
    }
    sh.hit = {at, dir};
    return sh.hit;
  }

  function flyBails(dt) {
    for (const b of [...S.near.bails, ...S.far.bails]) {
      const v = b.userData.v;
      if (!v) continue;
      v[1] -= 9.81 * dt;
      b.position.x += v[0] * dt; b.position.y += v[1] * dt; b.position.z += v[2] * dt;
      b.rotation.x += dt * 14; b.rotation.y += dt * 9;
      if (b.position.y < 0.012) { b.position.y = 0.012; b.userData.v = null; }
    }
  }
  const knock = (set, power = 1) => () => {
    for (const [i, b] of set.bails.entries()) b.userData.v = [(i ? 1.2 : -1.2) * power, 3 * power, (set === S.near ? 2 : -2) * power];
    set.litT = 0;
    SND.stumps(); SND.crowd(1, 2.4);
    if (set === S.near) S.shake = {t: 0, dur: 0.18, amp: 0.025};
  };

  function followCam(dt) {
    const b = S.ballM.position, far = Math.hypot(b.x, b.z + 1);
    const k = 1 - Math.exp(-dt * 2.2);
    if (far > 6) {
      S.camPos.lerp(new T.Vector3(b.x * 0.25, 4 + far * 0.32, 7 + far * 0.12), k);
      S.look.lerp(new T.Vector3(b.x, b.y * 0.8, b.z), 1 - Math.exp(-dt * 4));
    } else S.look.lerp(new T.Vector3(b.x * 0.5, 0.8, Math.min(-6, b.z - 6)), k);
    S.camera.position.copy(S.camPos);
    const sk = S.shake;                                   // a short nudge: a six, the stumps flying
    if (sk) {
      sk.t += dt;
      const f = Math.max(0, 1 - sk.t / sk.dur) * sk.amp;
      S.camera.position.x += f * Math.sin(sk.t * 71); S.camera.position.y += f * Math.sin(sk.t * 53 + 1.3);
      if (sk.t >= sk.dur) S.shake = null;
    }
    S.camera.lookAt(S.look);
  }

  function flash(text, color) {
    const f = S.wrap.querySelector('.b3-flash');
    f.textContent = text; f.style.color = color || '#fff'; f.classList.toggle('on', !!text);
  }
  function feedback() {
    const sh = S.shot, fb = S.wrap.querySelector('.b3-fb');
    if (!sh) { fb.innerHTML = ''; return; }
    const bits = [`<span>${S.d.ft ? 'Full toss' : LEN_WORD[S.d.len]}</span>`];
    if (S.d.slower) bits.push('<span>Slower ball</span>');
    const sw = S.d.sw;
    if (sw && Math.abs(sw.cs) >= 0.1)
      bits.push(`<span>${sw.reverse > 0.5 ? 'Reverse swing' : 'Swung'} ${sw.cs * S.d.hand > 0 ? 'away' : 'in'}</span>`);
    const tu = S.d.turned || 0, way = tu > 0 ? 'away' : 'in';
    if (S.d.ball) bits.push(`<span>${S.d.ball}${Math.abs(tu) >= 1 ? `, turned ${way} ${Math.abs(tu).toFixed(0)}°` : ''}</span>`);
    else if (Math.abs(tu) >= 0.6) bits.push(`<span>Seamed ${way}</span>`);
    const bo = S.d.pb.e / S.d.ground.e;                  // this ball against the pitch's usual bounce
    if (bo < 0.93) bits.push('<span>Kept low</span>'); else if (bo > 1.07) bits.push('<span>Climbed</span>');
    if (sh.intent === 'leave') bits.push(`<span>${S.d.hits ? 'Left it: it was hitting the stumps' : 'Left alone'}</span>`);
    else {
      // the timing in words, and a meter: the window (green) and where the swipe came (step 6)
      const a = Math.abs(sh.err), ms = Math.round(a), side = sh.err < 0 ? 'early' : 'late';
      const x = clamp(50 + 25 * sh.err / sh.W, 3, 97), win = 25;
      const meter = `<i class="b3-tm"><i class="b3-tm-win" style="left:${50 - win}%;width:${2 * win}%"></i><i class="b3-tm-mid"></i><i class="b3-tm-dot" style="left:${x}%"></i></i>`;
      bits.push(a <= sh.W / 3 ? `<span class="ok">Perfect${ms >= 10 ? `, ${ms} ms ${side}` : ''}${meter}</span>`
        : a <= sh.W ? `<span class="ok">Good, ${ms} ms ${side}${meter}</span>`
          : `<span class="bad">${side === 'early' ? 'Early' : 'Late'} by ${ms} ms${meter}</span>`);
      if (sh.dirOk !== null) bits.push(sh.dirOk ? '<span class="ok">With the line</span>' : '<span class="bad">Against the line</span>');
      // where it met the bat (design C)
      const m = sh.meet;
      if (m) {
        const EDGE = {outside: 'outside edge', inside: 'inside edge', leading: 'leading edge', top: 'off the gloves'};
        bits.push(m.cls === 'miss' ? `<span class="bad">${m.v < TOE ? 'Kept low, under the bat' : `Beaten, by ${Math.max(1, Math.round((Math.abs(m.u) - MISS) / 10))} cm`}</span>`
          : m.cls === 'edge' ? `<span class="bad">${m.edge === 'top' ? 'Off the gloves' : `${m.thick ? 'Thick' : 'Thin'} ${EDGE[m.edge]}`}</span>`
            : Math.abs(m.v) > 110 ? `<span>${m.v < 0 ? 'Off the toe' : 'High on the bat'}</span>` : '<span class="ok">Middled</span>');
        if (Math.abs(m.uM) >= 20 && m.cls !== 'middle') bits.push(`<span>It moved late, ${Math.round(Math.abs(m.moved) * 100)} cm</span>`);
      }
    }
    bits.push(`<span class="muted">shot ${sh.q > 0 ? '+' : ''}${sh.q.toFixed(2)}</span>`);
    fb.innerHTML = bits.join('');
  }

  /* ------------------------------------------------------------------ the ball-tracking replay (lbw) */
  /* After an lbw the play is shown again as ball tracking draws it (research doc 9.16): the people go, the line of
     the stumps is marked down the pitch, and from behind the bowler the ball's path is drawn from his hand to the
     pad, marking where it pitched and where it hit; then, from near the stumps, where it would have gone on to,
     into the wicket zone. Three panels answer as the path gets there: PITCHING, IMPACT, WICKETS, red where it
     goes with out, green where it saves him, amber for umpire's call. Starts at postT r0. */
  const HK_RED = '#e5484d', HK_GRN = '#30a46c', HK_AMB = '#f5a524';
  const hkCol = (k, tr) => {
    if (k === 'pitch') return tr.pitch.v === 'OUTSIDE LEG' ? HK_GRN : tr.pitch.v === 'FULL TOSS' ? null : HK_RED;
    if (k === 'impact') return tr.impact.v === 'IN LINE' ? HK_RED : tr.impact.v === "UMPIRE'S CALL" ? HK_AMB : (tr.impact.side === 'OFF' && !tr.offered ? HK_RED : HK_GRN);
    return tr.wickets.v === 'HITTING' ? HK_RED : tr.wickets.v === "UMPIRE'S CALL" ? HK_AMB : HK_GRN;
  };
  function hkTube(d, t0, t1, n) {
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push(new T.Vector3(...BP.at(d.path, lerp(t0, t1, i / n)).p));
    return new T.TubeGeometry(new T.CatmullRomCurve3(pts), 90, BP.RADIUS * 0.85, 10, false);
  }
  function hkStart(tr, r0) {
    const d = S.d, H = S.hkObj;
    hkStop();
    const tEnd = tr.wickets.p && d.stumpsAt ? d.stumpsAt.t + (tr.wickets.v === 'MISSING' ? 0.03 : 0) : tr.impact.t + 0.08;
    H.path = new T.Mesh(hkTube(d, 0, tr.impact.t, 70), H.pathM);
    H.pred = new T.Mesh(hkTube(d, tr.impact.t, tEnd, 20), H.predM);
    H.path.renderOrder = H.pred.renderOrder = 3;
    H.path.geometry.setDrawRange(0, 0); H.pred.geometry.setDrawRange(0, 0);
    H.g.add(H.path, H.pred);
    const c = hkCol('pitch', tr) || '#c9d1d9';
    H.pitchMk.material.color.set(c); H.pitchMk.visible = false;
    if (tr.pitch.p) H.pitchMk.position.set(tr.pitch.p[0], 0.008, tr.pitch.p[2]);
    H.impMk.material.color.set(hkCol('impact', tr)); H.impMk.position.set(...tr.impact.p).add(new T.Vector3(0, 0, -0.04)); H.impMk.visible = false;
    H.zone.material.color.set(hkCol('wickets', tr)); H.zone.material.opacity = 0.12;
    H.ball.visible = false;
    H.g.visible = true;
    // the people, the bats and the real ball go: the replay is drawn on the empty pitch
    for (const k in S.figs) S.figs[k].g.visible = false;
    for (const b of [S.bat, S.nsBat]) if (b) b.visible = false;
    S.ballM.visible = S.ballSh.visible = false; S.trail.visible = false; S.trailOn = 2;
    S.hk = {tr, r0, fb: tr.pitch.p ? clamp(d.bounce.t / tr.impact.t, 0, 1) : -1, fov0: S.camera.fov, shown: {}};
    const pn = S.wrap.querySelector('.b3-hk');
    pn.innerHTML = `<b>Ball tracking</b>
      <div data-k="pitch"><span>Pitching</span><i></i></div>
      <div data-k="impact"><span>Impact</span><i></i></div>
      <div data-k="wickets"><span>Wickets</span><i></i></div>
      <p class="b3-hk-note"></p>`;
    pn.hidden = false;
    flash('');
    S.wrap.querySelector('.b3-fb').innerHTML = '';
  }
  function hkShow(k) {
    const h = S.hk, tr = h.tr;
    if (h.shown[k]) return;
    h.shown[k] = true;
    const row = S.wrap.querySelector(`.b3-hk [data-k="${k}"]`), c = hkCol(k, tr), v = tr[k].v;
    row.querySelector('i').textContent = k === 'impact' && v === 'OUTSIDE' ? `OUTSIDE ${tr.impact.side}` : v;
    row.querySelector('i').style.background = c || '#59616d';
    row.classList.add('on');
    if (k === 'impact') S.wrap.querySelector('.b3-hk-note').textContent = `Hit ${tr.dist.toFixed(1)} m in front of the stumps${tr.offered ? '' : ', no shot offered'}`;
  }
  function hkStep() {
    const h = S.hk, H = S.hkObj, d = S.d, r = S.postT - h.r0, hand = d.hand;
    const sm = k => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
    // the camera: from high behind the bowler, zoomed in down the pitch; then low, near the stumps
    const A = {p: new T.Vector3(0.25 * hand, 4.2, -24.5), l: new T.Vector3(0, 0.25, -4), fov: 15};
    const B = {p: new T.Vector3(0.7 * hand, 0.8, -3.9), l: new T.Vector3(0, 0.38, -0.2), fov: 30};
    const m = sm((r - 1.95) / 0.6);
    S.camera.position.copy(A.p).lerp(B.p, m);
    S.camera.fov = lerp(A.fov, B.fov, m); S.camera.updateProjectionMatrix();
    S.camera.lookAt(A.l.clone().lerp(B.l, m));
    // the path to the pad, then where it would have gone
    const ka = clamp((r - 0.25) / 1.6, 0, 1), kp = clamp((r - 2.55) / 0.85, 0, 1);
    const tri = g => g.index.count / 90;               // indices per tube segment
    H.path.geometry.setDrawRange(0, Math.floor(ka * 90) * tri(H.path.geometry));
    H.pred.geometry.setDrawRange(0, Math.floor(kp * 90) * tri(H.pred.geometry));
    const tip = kp > 0 ? BP.at(d.path, lerp(h.tr.impact.t, d.stumpsAt ? d.stumpsAt.t : h.tr.impact.t, kp)).p : BP.at(d.path, ka * h.tr.impact.t).p;
    H.ball.position.set(...tip); H.ball.visible = ka > 0;
    if (h.fb >= 0 && ka >= h.fb) { H.pitchMk.visible = true; hkShow('pitch'); }
    if (h.fb < 0 && ka >= 0.5) hkShow('pitch');
    if (ka >= 1) { H.impMk.visible = true; hkShow('impact'); }
    if (kp >= 1) { hkShow('wickets'); H.zone.material.opacity = 0.3 + 0.12 * Math.sin(r * 9); }
  }
  function hkStop() {
    const H = S.hkObj;
    if (!H) return;
    for (const k of ['path', 'pred']) if (H[k]) { H.g.remove(H[k]); H[k].geometry.dispose(); H[k] = null; }
    H.g.visible = false;
    S.wrap.querySelector('.b3-hk').hidden = true;
    if (S.hk) { S.camera.fov = S.hk.fov0; S.camera.updateProjectionMatrix(); }
    S.hk = null;
  }

  /* ------------------------------------------------------------------ what happened after contact */
  function startPost() {
    if (S.st === 'post' || S.st === 'hold') return;
    S.st = 'post'; S.postT = 0; S.scale = SLOW; S.batRun = false;
    if (!S.shot) played({intent: 'leave', at: undefined});
    const e = S.res || {runs: 0};
    S.post = plan(e);
    // the result is not given away while the ball is still going: its word comes up when it is settled (P.sayT:
    // over the rope, in the catcher's hands, the stumps broken, the runs made, the umpire's finger), and nothing
    // at the contact tells a six from a catch (the hit stop is for the timing, not the result). A no-ball is called
    // at once, as the umpire does.
    const P = S.post;
    P.sayT = Math.max(0, P.sayT ?? P.end - 0.3);
    P.end = Math.max(P.end, P.sayT + 0.7);
    S.said = false;
    flash(P.nb ? 'NO BALL' : '', '#f0b44a');
    feedback();
    // the contact (step 6): the sound of what the bat did, and a beat held on a ball off the middle
    const k = contactKind(e), q = S.shot.q;
    if (k) SND.bat(k, clamp(0.4 + 0.6 * q, 0.3, 1));
    if (k === 'middle' && q >= 0.45) S.stopT = 0.075;
  }
  /* what the bat (or pad) did, for the sound: middle, edge, block, pad, or nothing (left, beaten, a wide) */
  function contactKind(e) {
    const sh = S.shot, w = e.wicket;
    if (w === 'lbw') return null;                         // the pad is heard when the ball gets there (plan)
    if (e.extra === 'lb') return 'pad';
    if (e.extra === 'w' || e.extra === 'b' || sh.intent === 'leave') return null;
    if (sh.contact) return sh.contact === 'miss' ? null : sh.contact === 'edge' ? 'edge' : sh.intent === 'block' ? 'block' : 'middle';
    if (w === 'caught_keeper') return 'edge';
    if (w === 'bowled') return sh.q < 0 && S.d.hits ? null : 'edge';     // beaten, or an inside edge on
    if (w === 'stumped') return null;
    if (sh.intent === 'block') return 'block';
    if (sh.q < -0.1 && !e.runs && !w) return null;                        // beaten
    return sh.q < 0 && e.runs < 4 ? 'edge' : 'middle';
  }

  /* the flight after the bat, chosen to fit the engine's outcome e (a ball_log record). After the bat the field
     makes the result happen (section 9.8): the ball's path is picked, near where the person aimed, so that the
     fielder who would really get there first (his reaction, a sprinter's acceleration, his dive: ballphys.js)
     stops it and his throw comes back in time for the runs the engine gave and no more; a four beats every dive; a
     catch comes down where the catcher can get to in the ball's hang time; a run-out is a throw that beats the
     batter. If no path fits, the fielder is put by the ball as before. */
  function plan(e) {
    const d = S.d, sh = S.shot, h = d.hand, G = d.ground, dec = {decel: G.decel};
    const C = S.contact.p, vIn = S.contact.v, tc = S.tcEff;
    const P = {path: null, events: [], moves: [], end: 2.2, label: '', color: '#fff'};
    const rest = d.path.filter(s => s.t >= tc).map(s => ({...s, t: s.t - tc}));
    const through = (z = S.keeper.z) => {                 // the ball goes on past the bat to the keeper
      const cut = rest.findIndex(s => s.p[2] >= z);
      let p = cut > 0 ? rest.slice(0, cut + 1) : rest;
      if (!p.length || p[p.length - 1].p[2] < z - 0.5) {      // the delivery's path ends at its second bounce: carry on
        const L = p.length ? p[p.length - 1] : {t: 0, p: C, v: vIn};
        p = p.concat(BP.fly(L.p, L.v, {roll: true, stop: s => s.p[2] >= z, maxT: 2, ...dec}).slice(1).map(s => ({...s, t: s.t + L.t})));
      }
      return p;
    };
    const toward = (to, speed) => {                      // a throw or deflection from C to a point, as a lob
      const dx = to[0] - C[0], dz = to[2] - C[2], dist = Math.hypot(dx, dz), tt = Math.max(0.25, dist / speed);
      return BP.fly(C, [dx / tt, (to[1] - C[1]) / tt + 0.5 * 9.81 * tt, dz / tt], {roll: false, drag: false, stop: s => s.t >= tt, maxT: tt + 0.01});
    };
    const fieldAngle = p => Math.atan2(p.x * h, -(p.z + 1.05)) / D2R;
    const byAngle = (a, deep) => S.field.filter(f => deep === undefined || f.deep === deep)
      .reduce((m, f) => (!m || angDist(fieldAngle(f.home), a) < angDist(fieldAngle(m.home), a) ? f : m), null);
    const nearestTo = (p, deep) => S.field.filter(f => deep === undefined || f.deep === deep)
      .reduce((m, f) => (!m || f.home.distanceTo(p) < m.home.distanceTo(p) ? f : m), null);
    const run = (f, to, t0, t1) => P.moves.push({f: f.fig, from: f.fig.g.position.clone(), to, t0, t1});
    // a fielder (or batter) running with his own legs (ballphys.js: runDist), facing the ball when he gets there
    const chase = (f, to, o = {}) => P.moves.push({f: f.fig, from: f.fig.g.position.clone(), to: to.clone().setY(0), t0: 0, prof: f.prof, look: 'ball', ...o});
    const cheer = (t, level, dur) => P.events.push({t, fn: () => SND.crowd(level, dur)});
    // off an edge the ball goes where the edge sends it, not where he aimed: an outside edge fine on the off side
    // (a thin one to the keeper and slips, a thick one squarer, to gully and third man), an inside edge fine on
    // the leg side, a leading edge up in front of square on the off side, off the gloves anywhere behind
    const m = sh.meet, edged = m && m.cls === 'edge', rd = rng(`deflect|${d.seed}`)();
    const edgeAng = !edged ? null : m.edge === 'outside' ? (m.thick ? 118 + 30 * rd : 158 + 14 * rd)
      : m.edge === 'inside' ? -(m.thick ? 120 + 30 * rd : 156 + 16 * rd) : m.edge === 'leading' ? 25 + 55 * rd : (rd < 0.5 ? -1 : 1) * (150 + 50 * rd);
    const ang = edged ? edgeAng : sh.angle + (1 - Math.max(0, sh.q)) * 12 * (Math.sin(d.tc * 997) > 0 ? 1 : -1);
    const missed = sh.contact ? sh.contact === 'miss' : sh.intent === 'leave' || sh.q < -0.1;
    const w = e.wicket;
    const nb = e.extra === 'nb';
    P.nb = nb;
    const say = (l, c, t) => { P.label = (nb ? 'NO BALL · ' : '') + l; P.color = nb ? '#f0b44a' : c; if (t !== undefined) P.sayT = t; };
    const endT = () => P.path[P.path.length - 1].t;

    // ---- the field: who gets to a ball hit along the ground, and when his throw comes back
    const fielders = keeper => [...S.field, S.bowlerF, ...(keeper ? [S.keeperF] : [])]
      .map(f => ({...f.prof, x: f.fig.g.position.x, z: f.fig.g.position.z, f}));
    const rolls = {};
    // a ball hit at speed s and elevation el (degrees: 4 along the ground, 14-16 chipped over the ring), straight
    // ahead (+z) from the bat: one path per speed and elevation, turned to each angle (the ground is flat, so only
    // the direction changes). tb: when it first lands.
    const roll = (s, el = 4) => {
      const k = `${s}|${el}`;
      if (!rolls[k]) {
        const p = BP.fly([0, C[1], 0], [0, s * Math.sin(el * D2R), s * Math.cos(el * D2R)], {e: 0.4, mu: 0.4, maxT: 12, ...dec});
        p.tb = (p.find(x => x.ev === 'bounce') || p[p.length - 1]).t;
        rolls[k] = p;
      }
      return rolls[k];
    };
    const aim = (path, a, every = 1) => {
      const u = BP.dir(a, h), out = [];
      const put = s => out.push({t: s.t, p: [C[0] + u[0] * s.p[2], s.p[1], C[2] + u[2] * s.p[2]], v: [u[0] * s.v[2], s.v[1], u[2] * s.v[2]], ev: s.ev});
      for (let i = 0; i < path.length; i += every) put(path[i]);
      if ((path.length - 1) % every) put(path[path.length - 1]);
      return out;
    };
    const firstTo = (pth, Fs) => {
      let best = null;
      for (const x of Fs) {
        const hit = BP.intercept(pth, x, {step: 1, tMax: best ? best.hit.t : Infinity});
        if (!hit || (x.f === S.keeperF && hit.d > 12) || (x.f === S.bowlerF && hit.d > 18)) continue;   // they stay near their stumps
        if (!best || hit.t < best.hit.t) best = {x, hit};
      }
      return best;
    };
    // the return: gathered (longer after a dive, or when he ran it down from behind and must stop and turn),
    // thrown to the stumps at end z; a short one is lobbed, a long one is a distance throw (slower than his best)
    const backTo = (x, hit, endZ, direct) => {
      const v = hit.v || [0, 0, 0], away = (hit.p[0] - x.x) * v[0] + (hit.p[2] - x.z) * v[2] > 0 && Math.hypot(v[0], v[2]) > 2;
      const tG = hit.t + (hit.dive ? 0.85 : away ? 1.0 : 0.35);
      const from = [hit.p[0], 1.5, hit.p[2]];
      const to = direct ? [0, 0.4, endZ] : [0, 0.9, endZ === 0 ? 0.6 : endZ - 0.6];
      const dist = Math.hypot(to[0] - from[0], to[2] - from[2]);
      const tt = Math.max(0.2, dist / (x.thr * (dist < 12 ? 0.55 : dist < 25 ? 0.8 : dist > 40 ? 0.85 : 1)));
      return {tG, from, to, tt, tR: tG + tt};
    };
    const angles = (a0, span) => { const out = [a0]; for (let k = 4; k <= span; k += 4) out.push(a0 + k, a0 - k); return out; };
    // a chip someone could take in the air (between knee and a jump, before it lands) would be a catch: not this
    const catchable = (pth, tb, Fs) => {
      const air = pth.filter(x => x.t < tb);
      return Fs.some(x => { const hit = BP.intercept(air, x, {step: 1, h: 2.6}); return hit && hit.p[1] > 0.5; });
    };
    // the first angle (nearest the aim) with a stroke that ok() accepts; ok returns a score (lower is better) or
    // null. Strokes: along the ground, or chipped over the ring (the person's choice of loft goes first)
    const els = edged ? (m.edge === 'leading' || m.edge === 'top' ? [14, 4] : [4, 14]) : sh.intent === 'loft' ? [15, 4] : [4, 14];
    const search = (a0, speeds, ok, Fs, span = 44, elsUse = els) => {
      for (const a of angles(a0, span)) {
        let best = null;
        for (const [j, el] of elsUse.entries()) {
          for (const s of speeds) {
            const raw = roll(s, el), pth = aim(raw, a, 8), c = {a, s, el, pth, got: firstTo(pth, Fs)};
            let sc = ok(c);
            if (sc === null || (el > 6 && catchable(pth, raw.tb, Fs))) continue;
            sc += 0.3 * j;
            if (!best || sc < best.sc) best = {...c, sc};
          }
        }
        if (best) return best;
      }
      return null;
    };
    // show a ball fielded: the path to the fielder, held, thrown; he runs (or dives) to it and throws; the
    // keeper or the bowler comes to the stumps to take it
    const fieldIt = (best, endZ, direct) => {
      const full = aim(roll(best.s, best.el), best.a), {x, hit} = best.got;
      const cut = full.findIndex(q => q.t >= hit.t);
      const r = backTo(x, hit, endZ, direct);
      const hold = {p: r.from, v: [0, 0, 0], ev: null};
      const thr = BP.fly(r.from, [(r.to[0] - r.from[0]) / r.tt, (r.to[1] - r.from[1]) / r.tt + 0.5 * 9.81 * r.tt, (r.to[2] - r.from[2]) / r.tt],
        {roll: false, drag: false, stop: q => q.t >= r.tt, maxT: r.tt + 0.01});
      P.path = full.slice(0, cut < 0 ? full.length : cut + 1).concat([{...hold, t: hit.t + 0.08}, {...hold, t: r.tG}], thr.slice(1).map(q => ({...q, t: q.t + r.tG})));
      const home = new T.Vector3(x.x, 0, x.z), bp = new T.Vector3(hit.p[0], 0, hit.p[2]), gap = home.distanceTo(bp);
      const to = gap > 1e-3 ? home.clone().lerp(bp, Math.max(0, gap - (hit.dive ? 1.7 : 0.5)) / gap) : home;
      chase(x.f, to, {dive: hit.dive ? {t: hit.t - 0.22, up: r.tG - 0.4} : null, throwT: r.tG, aim: new T.Vector3(r.to[0], 0, r.to[2])});
      const taker = endZ === 0 ? S.keeperF : S.bowlerF;
      if (taker !== x.f) chase(taker, new T.Vector3(endZ === 0 ? 0.3 * h : -0.35 * h, 0, endZ === 0 ? 0.85 : endZ - 0.85), {t0: 0.1});
      return r;
    };
    // a ball that beats the field: whoever came closest chases it, and dives if it was near
    const chaseMiss = (pth, Fs) => {
      let best = null;
      for (const x of Fs) {
        for (let i = 0; i < pth.length; i += 5) {
          const s = pth[i];
          if (!BP.inField(s.p)) break;
          if (s.p[1] > 1.2) continue;
          const miss = Math.hypot(s.p[0] - x.x, s.p[2] - x.z) - BP.runDist(s.t, x);
          if (!best || miss < best.miss) best = {x, s, miss};
        }
      }
      if (!best || best.miss > 12) return;
      const {x, s} = best, home = new T.Vector3(x.x, 0, x.z), bp = new T.Vector3(s.p[0], 0, s.p[2]);
      const dive = best.miss < x.dive + 1.2;
      chase(x.f, dive ? home.clone().lerp(bp, Math.max(0, home.distanceTo(bp) - 1.6) / home.distanceTo(bp)) : bp,
        {dive: dive ? {t: s.t - 0.2, up: s.t + 1.2} : null});
    };
    // the batters' running: each run 17.5 m (ballphys.js: BATTER), turning 0.2 s at the end; they start ts after
    // the hit. Returns when the last run is made.
    const bt = S.figs.bat.g, ns = S.figs.ns.g, RUN = Math.abs(ns.position.z - bt.position.z), TURN = 0.2;
    const leg = BP.runTime(RUN, BP.BATTER), madeBy = (k, ts) => ts + k * leg + Math.max(0, k - 1) * TURN;
    const runBetween = (n, ts = 0.3) => {
      const z0 = bt.position.z, z1 = ns.position.z;
      for (let i = 0; i < n; i++) {
        const a = i % 2 ? z1 : z0, b = i % 2 ? z0 : z1, t0 = ts + i * (leg + TURN);
        const turn = i < n - 1 ? {t: t0 + leg, d: TURN} : undefined;            // another run after this one
        P.moves.push({f: S.figs.bat, from: new T.Vector3(bt.position.x, 0, a), to: new T.Vector3(bt.position.x, 0, b), t0, prof: BP.BATTER, turn});
        P.moves.push({f: S.figs.ns, from: new T.Vector3(ns.position.x, 0, b), to: new T.Vector3(ns.position.x, 0, a), t0, prof: BP.BATTER, turn: turn && {...turn}});
      }
      return n ? madeBy(n, ts) : 0;
    };

    if (e.extra === 'w') {
      P.path = through(); say(e.extra_runs > 1 ? `WIDE + ${e.extra_runs - 1}` : 'WIDE', '#f0b44a', 0.35); P.end = 1.6;
      return P;
    }
    if (w === 'bowled') {
      if (missed && d.hits) P.path = through(0.02);
      else if (missed) P.path = toward([clamp(d.stumpsAt ? d.stumpsAt.p[0] : 0, -0.09, 0.09), 0.45, 0.01], Math.hypot(...vIn) * 0.9);   // it did a little more
      else P.path = toward([0, 0.35, 0.01], 9);               // an inside edge onto the stumps, or played on
      P.events.push({t: P.path[P.path.length - 1].t, fn: knock(S.near, 1.2)});
      say('BOWLED', '#ff5d5d', endT()); P.end = 2.2; return P;
    }
    if (w === 'hit_wicket') {
      P.path = through(); P.events.push({t: 0.05, fn: knock(S.near, 0.6)}); say('HIT WICKET', '#ff5d5d', 0.1); return P;
    }
    if (w === 'lbw') {
      // the ball goes on past the bat (it missed) on its own line until it strikes the pad where ball tracking
      // says (track), then drops off it; the appeal; then the tracking replay (hkStart), and the decision. Without
      // a tracked impact (an lbw the engine gave without the 3D view's say), the old way: at the front knee.
      const tr = S.track && S.track.pad ? S.track : track(d, sh.intent !== 'leave');
      let tp, hitP, on;
      if (tr.pad) {
        tp = Math.max(0.02, tr.impact.t - tc); hitP = tr.impact.p.slice();
        on = rest.filter(s => s.t < tp);
      } else {
        const f = S.figs.bat, kn = ['kneeL', 'kneeR'].map(k => f[k].getWorldPosition(new T.Vector3())).sort((a, b) => a.z - b.z)[0];
        const padZ = Math.max(C[2] + 0.05, kn.z + 0.08), th = through(padZ), last = th[th.length - 1];
        tp = last.t; hitP = [last.p[0], clamp(last.p[1], 0.12, 0.62), padZ]; on = th.slice(0, -1);
      }
      P.path = on.concat([{t: tp, p: hitP, v: [0, 0, 0]}],
        BP.fly(hitP, [0.4 * h * (hitP[0] * h > 0 ? 1 : -1), 0.6, -2.2], {stop: s => s.t > 1.2}).slice(1).map(s => ({...s, t: s.t + tp})));
      P.events.push({t: tp, fn: () => SND.bat('pad', 1)});
      cheer(tp + 0.1, 0.75, 1.6);                                     // the appeal
      if (tr.pad && tr.out) {
        const r0 = tp + 1.1;
        P.events.push({t: r0, fn: () => hkStart(tr, r0)});
        cheer(r0 + 3.7, 1, 2.4);
        say('LBW', '#ff5d5d', r0 + 3.7); P.end = r0 + 5; return P;
      }
      cheer(tp + 0.7, 1, 2.4);
      say('LBW', '#ff5d5d', tp + 0.7); P.end = tp + 1.6; return P;
    }
    if (w === 'stumped') {
      P.path = through(S.keeper.z);
      run({fig: S.figs.bat}, new T.Vector3(S.figs.bat.g.position.x, 0, -2.9), 0, 0.3);
      P.events.push({t: P.path[P.path.length - 1].t + 0.15, fn: knock(S.near, 0.8)});
      say('STUMPED', '#ff5d5d', endT() + 0.15); return P;
    }
    if (w === 'caught_keeper') {
      const k = e.fielder_role === 'keeper' ? S.keeper.toArray() : (byAngle(150) || {home: S.keeper}).home.toArray().map((v, i) => i === 1 ? 0.9 : v);
      P.path = toward(k, Math.hypot(...vIn) * 0.75);
      cheer(P.path[P.path.length - 1].t, 1, 2.6);
      say('CAUGHT BEHIND', '#ff5d5d', endT()); P.end = P.path[P.path.length - 1].t + 0.8; return P;
    }
    if (w === 'caught_bowler') {
      const bp = S.figs.bowl.g.position;
      P.path = toward([bp.x, 1.3, bp.z + 0.4], 18); cheer(P.path[P.path.length - 1].t, 1, 2.6);
      say('CAUGHT & BOWLED', '#ff5d5d', endT()); return P;
    }
    if (w === 'caught_fielder') {
      // the catcher: a fielder near where the shot went (deep for a lofted one, if one is near); else the nearest
      const near = S.field.filter(x => angDist(fieldAngle(x.home), ang) < 50);
      const f = (sh.intent === 'loft' && near.some(x => x.deep) ? near.filter(x => x.deep) : near).reduce((m, x) =>
        (!m || angDist(fieldAngle(x.home), ang) < angDist(fieldAngle(m.home), ang) ? x : m), null) || byAngle(ang) || S.field[0];
      // where it comes down: on the shot's line, at the point nearest him, if he can get there in the ball's hang
      // time; else as far towards it as he can. If it takes all his time, he dives for it.
      const home = f.fig.g.position.clone().setY(0), u = BP.dir(ang, h), el = f.deep ? 42 : 20;
      const along = Math.max(8, (home.x - C[0]) * u[0] + (home.z - C[2]) * u[2]);
      let to = new T.Vector3(C[0] + u[0] * along, 0, C[2] + u[2] * along), path = null, tl = 0, dive = false;
      for (let it = 0; it < 3; it++) {
        const s = BP.airShot(C, fieldAngle(to), h, Math.hypot(to.x - C[0], to.z - C[2]), el, 1.4, dec);
        const top = s.path.reduce((m, x, i) => (x.p[1] > s.path[m].p[1] ? i : m), 0);
        const land = top + s.path.slice(top).findIndex(x => x.p[1] <= 1.4);
        path = s.path.slice(0, Math.max(land, top + 1) + 1); tl = path[path.length - 1].t;
        const want = home.distanceTo(to), can = BP.runDist(tl - 0.15, f.prof);
        if (can >= want) { dive = want > 3 && BP.runTime(want, f.prof) > tl - 0.3; break; }
        to = home.clone().lerp(to, Math.max(0, can) * 0.97 / want);
        dive = true;
      }
      const gap = home.distanceTo(to), stand = gap > 1e-3 ? home.clone().lerp(to, Math.max(0, gap - (dive ? 1.5 : 0.25)) / gap) : home;
      chase(f, stand, {catchT: tl, dive: dive ? {t: tl - 0.25, up: tl + 0.9} : null});
      cheer(tl, 1, 2.8);
      say(`CAUGHT${e.fielder ? ' · ' + String(e.fielder).split(/\s+/).pop() : ''}`, '#ff5d5d', tl); P.path = path; P.end = tl + 0.9; return P;
    }
    // the runs: along the ground (or lofted into the deep), to a gap for a boundary, to a fielder otherwise
    const ropeAt = a => BP.toRope(C, a, h);
    const gap = (a0, span) => {
      let best = a0, bd = -1;
      for (let k = -5; k <= 5; k++) {
        const a = a0 + k * span / 5;
        const dd = Math.min(...S.field.filter(f => f.deep).map(f => angDist(a, fieldAngle(f.home))), 99);
        if (dd > bd + 4) { bd = dd; best = a; }
      }
      return best;
    };
    const runs = e.extra === 'b' || e.extra === 'lb' ? (e.ran || 0) : e.runs;
    if (e.runs === 6) {
      const a = ang, dist = ropeAt(a) + 6 + 10 * Math.max(0, sh.q);
      const s = BP.airShot(C, a, h, dist, 38, BP.RADIUS, dec);
      P.path = s.path.filter(x => x.t < 6);
      const near = byAngle(a, true), u = BP.dir(a, h), R = ropeAt(a) - 1;
      if (near) chase(near, new T.Vector3(C[0] + u[0] * R, 0, C[2] + u[2] * R), {t0: 0.1});
      const over = P.path.findIndex(x => !BP.inField(x.p)), tOver = over > 0 ? P.path[over].t : endT();
      cheer(0.6, 0.45, 1.5); cheer(tOver, 0.95, 3);
      P.onSay = () => { S.shake = {t: 0, dur: 0.3, amp: 0.05}; };
      say('SIX', '#3ee08f', tOver); P.end = Math.min(5, Math.max(endT(), tOver + 0.6)); return P;
    }
    const Fs = fielders(e.extra !== 'b');                  // a bye: the keeper missed it
    const base = e.extra === 'lb' ? -150 : e.extra === 'b' ? 175 : ang;
    if (e.runs === 4) {
      // along the ground: the hardest-looking angle near the aim that no fielder (nor his dive) reaches before the rope
      if (sh.intent !== 'loft' || edged) {
        const want = 24 + 10 * Math.max(0, sh.q);
        const best = search(ang, [20, 23, 26, 30, 34, 38], c => (c.got ? null : Math.abs(c.s - want)), Fs, 44, [4]);
        if (best) {
          const full = aim(roll(best.s, 4), best.a), cross = full.findIndex(x => !BP.inField(x.p));
          P.path = full.slice(0, cross > 0 ? Math.min(full.length, cross + 40) : full.length);
          chaseMiss(P.path, Fs);
          const tx = cross > 0 ? full[cross].t : P.path[P.path.length - 1].t;
          cheer(tx, 0.6, 2.2);
          say('FOUR', '#58a6ff', tx); P.end = P.path[P.path.length - 1].t + 0.4; return P;
        }
      }
      const a = gap(ang, 14), R = ropeAt(a);              // a gap near where the person aimed
      const s = sh.intent === 'loft' ? BP.airShot(C, a, h, R * 0.82, 26, BP.RADIUS, dec) : BP.groundShot(C, a, h, R + 22, 4, dec);
      const cross = s.path.findIndex(x => BP.flat(x.p, C) >= R + 2);
      P.path = s.path.slice(0, cross > 0 ? cross : s.path.length);
      chaseMiss(P.path, Fs);
      cheer(P.path[P.path.length - 1].t - 0.2, 0.6, 2.2);
      say('FOUR', '#58a6ff', endT() - 0.1); P.end = P.path[P.path.length - 1].t + 0.3; return P;
    }
    const SPEEDS = [7, 8.5, 10, 12, 14.5, 17, 20, 23.5, 27, 31];
    const THREE_SPEEDS = [13, 14, 15, 16, 17, 18, 19, 20, 21.5, 23, 25];      // dying before the rope
    if (w === 'run_out') {
      // they go for run ran + 1, starting 0.15-0.9 s after the hit (a late call is a hesitant start); the batter
      // who is out is short of his ground when the throw hits: about 1.3 m for a close one, up to 6 m for a bad call
      const i = e.ran || 0, strikerToFar = i % 2 === 0, outStriker = e.out_end === 'striker';
      const endZ = outStriker === strikerToFar ? -BP.PITCH_LEN : 0, close = BP.runTime(RUN - 1.3, BP.BATTER);
      const startOf = c => {
        const tR = backTo(c.got.x, c.got.hit, endZ, true).tR, ts = clamp(tR - close - i * (leg + TURN), 0.15, 0.9);
        return {ts, short: RUN - BP.runDist(tR - ts - i * (leg + TURN), BP.BATTER)};
      };
      const best = search(base, SPEEDS, c => {
        if (!c.got || Math.hypot(c.got.hit.p[0], c.got.hit.p[2] - endZ) > (i ? 75 : 35)) return null;   // the first run: from the ring
        const {ts, short} = startOf(c);
        return short >= 0.4 && short <= 6 ? Math.abs(short - 1.3) / 3 + Math.abs(ts - 0.35) : null;
      }, Fs);
      if (best) {
        const ts = startOf(best).ts, r = fieldIt(best, endZ, true);
        P.events.push({t: r.tR, fn: knock(endZ === 0 ? S.near : S.far, 0.8)});
        runBetween(i + 1, ts);
        say('RUN OUT', '#ff5d5d', r.tR); P.end = r.tR + 0.8; return P;
      }
    } else if (runs > 0) {
      // fielded late enough for the runs they ran and not one more: the throw comes back between run n being made
      // (less half a second: a close call) and run n + 1 (less 0.4 s: they would not risk it)
      // a third run is a long chase to the rope: a closer call, finer speeds and a wider search
      const n = Math.min(3, runs), lo = madeBy(n, 0.3) - (n === 3 ? 1.2 : 0.5), hi = madeBy(n + 1, 0.3) - 0.4, mid = (lo + hi) / 2;
      const endOf = c => (c.got.hit.p[2] < -14 && c.got.x.f !== S.bowlerF ? -BP.PITCH_LEN : 0);   // the nearer end, with someone there
      const best = search(base, n === 3 ? THREE_SPEEDS : SPEEDS, c => {
        if (!c.got) return null;
        const r = backTo(c.got.x, c.got.hit, endOf(c), false);
        return r.tR >= lo && r.tR <= hi ? Math.abs(r.tR - mid) : null;
      }, Fs, n === 3 ? 64 : 44);
      if (best) {
        const r = fieldIt(best, endOf(best), false), tr = runBetween(n, 0.3);
        say(e.extra === 'b' || e.extra === 'lb' ? `${e.extra_runs} ${e.extra === 'lb' ? 'LEG BYE' : 'BYE'}${e.extra_runs > 1 ? 'S' : ''}` : `${runs} RUN${runs > 1 ? 'S' : ''}`, '#ffffff', tr);
        P.end = Math.min(14, Math.max(r.tR, tr) + 0.4); return P;
      }
    }
    if (w === 'run_out' || runs > 0) {                       // nothing fitted: the old way, a fielder put by the ball
      const a = base;
      const frac = w === 'run_out' ? 0.35 : {1: 0.36, 2: 0.66, 3: 0.86}[Math.min(3, runs)] || 0.36;
      const dist = ropeAt(a) * frac;
      const s = BP.groundShot(C, a, h, dist * 1.25, 4, dec);
      const stopAt = s.path.findIndex(x => BP.flat(x.p, C) >= dist);
      const hit = s.path.slice(0, stopAt > 0 ? stopAt : s.path.length);
      const end = hit[hit.length - 1], ep = new T.Vector3(...end.p).setY(0);
      const f = nearestTo(ep) || S.field[0];
      run(f, ep.clone(), 0.15, end.t);
      const iOut = e.ran || 0, outFar = (e.out_end === 'striker') === (iOut % 2 === 0);
      const target = w === 'run_out' && outFar ? [0, 0.5, -BP.PITCH_LEN] : w === 'run_out' ? [0, 0.5, 0] : [S.keeper.x, 0.9, Math.min(S.keeper.z, 1.2)];
      const dx = target[0] - end.p[0], dz = target[2] - end.p[2], tt = Math.max(0.5, Math.hypot(dx, dz) / 26);
      const thr = BP.fly([end.p[0], 1.6, end.p[2]], [dx / tt, (target[1] - 1.6) / tt + 0.5 * 9.81 * tt, dz / tt], {roll: false, drag: false, stop: x => x.t >= tt, maxT: tt + 0.01});
      P.path = hit.concat(thr.map(x => ({...x, t: x.t + end.t + 0.35})));
      const tEnd = P.path[P.path.length - 1].t;
      if (w === 'run_out') {
        P.events.push({t: tEnd, fn: knock(outFar ? S.far : S.near, 0.8)});
        runBetween(iOut + 1);
        say('RUN OUT', '#ff5d5d', tEnd); P.end = tEnd + 0.5;
      } else {
        const tr = runBetween(e.ran || runs);
        say(e.extra === 'b' || e.extra === 'lb' ? `${e.extra_runs} ${e.extra === 'lb' ? 'LEG BYE' : 'BYE'}${e.extra_runs > 1 ? 'S' : ''}` : `${runs} RUN${runs > 1 ? 'S' : ''}`, '#ffffff', tr);
        P.end = Math.min(14, Math.max(tEnd, tr) + 0.2);
      }
      return P;
    }
    // a dot ball: left, beaten, defended, or hit to a fielder who is on it before a run is on
    if (sh.intent === 'leave') { P.path = through(); say('LEFT ALONE', '#c9d1d9', Math.min(1, endT())); P.end = 1.5; return P; }
    if (missed) { P.path = through(); say('BEATEN', '#c9d1d9', Math.min(1, endT())); P.end = 1.5; return P; }
    // no run is on when it is gathered quickly and back before he would be halfway: the ball in his hands within
    // 1.6 s, and a keeper standing back only takes one that comes to him (he does not run 10 m in for it while the
    // batters stand and watch)
    if (sh.intent !== 'block') {
      const want = 9 + 12 * Math.max(0, sh.q), cap = madeBy(1, 0.3) - 1.4;
      const best = search(ang, [7, 9, 11, 13.5, 16, 19, 23], c => {
        if (!c.got || (c.got.x.f === S.keeperF && c.got.hit.d > 3)) return null;
        const r = backTo(c.got.x, c.got.hit, 0, false);
        return r.tG <= 1.6 && r.tR <= cap ? Math.abs(c.s - want) : null;
      }, Fs);
      if (best) {
        const r = fieldIt(best, best.got.hit.p[2] < -14 && best.got.x.f !== S.bowlerF ? -BP.PITCH_LEN : 0, false);
        say('DOT BALL', '#c9d1d9', r.tG); P.end = Math.min(5, r.tR + 0.3); return P;
      }
    }
    if (sh.intent !== 'block') {
      // nothing fitted: straight at the ring fielder nearest the shot, who stops it where he stands
      const f = byAngle(ang, false) || S.field[0], fp = f.fig.g.position, a = fieldAngle(fp), dist = Math.hypot(fp.x - C[0], fp.z - C[2]);
      // firm enough to be with him in about a second (a slow roller to a man 25 m away is a single)
      const s = BP.groundShot(C, a, h, Math.max(dist * 2.4, dist + 25), 4, dec), at = s.path.findIndex(x => BP.flat(x.p, C) >= dist - 0.5);
      const got = s.path.slice(0, at > 0 ? at + 1 : s.path.length), last = got[got.length - 1];
      P.path = got.concat([{t: last.t + 0.6, p: [last.p[0], 0.9, last.p[2]], v: [0, 0, 0]}]);
      chase(f, new T.Vector3(last.p[0], 0, last.p[2]).lerp(fp.clone().setY(0), 0.6), {t0: 0});
      say('DOT BALL', '#c9d1d9', last.t + 0.3); P.end = Math.min(3.2, last.t + 1); return P;
    }
    const a = !edged ? d.ideal : ang;
    const s = BP.groundShot(C, a, h, 3 + 4 * Math.abs(Math.sin(d.tc * 31)), 4, dec);
    P.path = s.path.filter(x => x.t < 3);
    const ep = new T.Vector3(...P.path[P.path.length - 1].p).setY(0);
    const f = [...S.field.filter(x => !x.deep), S.bowlerF].reduce((m, x) => (!m || x.fig.g.position.distanceTo(ep) < m.fig.g.position.distanceTo(ep) ? x : m), null);
    if (f && f.fig.g.position.distanceTo(ep) < 25) chase(f, ep, {t0: 0.2});
    say('DEFENDED', '#c9d1d9', Math.min(1, endT())); P.end = Math.min(2.6, P.path[P.path.length - 1].t + 0.5);
    return P;
  }

  /* hands the box back to the 2D view */
  function unmount() {
    if (!S) return;
    SND.ambient(false);
    cancelAnimationFrame(S.raf); S.st = 'idle'; S.done = null; S.onShot = null;
    if (S.wrap.parentNode) S.wrap.parentNode.removeChild(S.wrap);
  }
  const busy = () => !!S && (S.st === 'runup' || S.st === 'flight' || S.st === 'wait' || S.st === 'post' || S.st === 'hold');
  const onKey = ev => !!(S && S.keys && S.keys(ev));
  const onAbort = fn => { if (S) S.onAbort = fn; };
  if (/[?&]debug(&|=|$)/.test(location.search)) {            // for looking around from the console, and for driving it
    window.bat3d = () => S;
    window.bat3dPause = on => { S.paused = on; };                              // without animation frames (a hidden page gets none)
    window.bat3dStep = (ms = 16) => { const now = S.last + ms; const dt = Math.min(0.05, ms / 1000); S.last = now; tick(dt, now); render(); return S.st; };
    window.bat3dPlay = (intent, angle = 0) => played({intent, angle: angle * S.d.hand, at: S.last});
    window.bat3dTrack = (offered = true) => track(S.d, offered);
  }

  return {supported, ready, bowl, result, unmount, busy, onKey, onAbort, makeDelivery, judge, meet};
})();
