/* Highlights for ball-by-ball play (docs/match_play_design.md): a top-down ground with the field, the ball's
   path, runners, flying stumps, and a side-on strip showing the length. The engine decides what happened (runs,
   extras, the wicket and the catcher: Match.log_ball); Cricsheet records no shot direction, field or length, so
   those are drawn here, seeded by the ball so a replay looks the same: the length behind each outcome, the speed
   and where the shot went come from ball tracking (hawkeye.js: Hawk-Eye's wagon wheels and lengths by format), the
   field from rules (the phase, the bowling plan), and a boundary goes through a gap in it. Presentation only. */
'use strict';

const HL = (() => {
  const C = {x: 160, y: 160}, R = 150, RING = 64;
  const BAT = {x: 160, y: 192}, BOWL_END = {x: 160, y: 128};
  // where a fielder stands: the angle, how far to the rope (0-1), or for a close catcher ('c') how far from the bat.
  // Slips for a spinner stand up by the keeper ("near")
  const POS = {
    slip: [150, 'c', 30], 'second slip': [141, 'c', 32], 'third slip': [133, 'c', 33], gully: [115, 'c', 44], 'near slip': [150, 'c', 8.5], 'leg slip': [-150, 'c', 10],
    'short leg': [-62, 'c', 8], 'silly point': [66, 'c', 8.5], point: [92, 0.4], 'backward point': [106, 0.42], cover: [58, 0.42], 'extra cover': [42, 0.45], 'short cover': [48, 0.28],
    'mid-off': [18, 0.44], 'mid-on': [-18, 0.44], midwicket: [-58, 0.42], 'short midwicket': [-46, 0.28], 'square leg': [-95, 0.4], 'backward square leg': [-114, 0.42],
    'short fine leg': [-150, 0.36], 'short third man': [140, 0.4], 'third man': [140, 0.93], 'deep backward point': [113, 0.93], 'deep point': [95, 0.93], 'deep cover': [60, 0.93],
    'deep extra cover': [42, 0.93], 'long-off': [14, 0.94], 'long-on': [-14, 0.94], 'cow corner': [-36, 0.94], 'deep midwicket': [-55, 0.93], 'deep square leg': [-92, 0.93],
    'deep backward square': [-112, 0.93], 'fine leg': [-150, 0.93]};
  /* The fields, by phase, what the bowling side is after (its bars) and pace or spin: a few usual ones for each, nine
     men besides the keeper and the bowler. Every one keeps the rules (tests/test_ballphys.py checks them all): at most
     two deep in the powerplay and five after it (four in the middle overs of an ODI: keepRules), five on the leg side,
     two of them behind square. */
  const sets = (...xs) => xs.map(x => x.split(', '));
  const FIELDS = {
    powerplay: {
      attack: {pace: sets('slip, gully, point, cover, mid-off, mid-on, midwicket, third man, fine leg', 'slip, second slip, point, cover, mid-off, mid-on, square leg, third man, fine leg',
        'slip, second slip, backward point, cover, mid-off, mid-on, midwicket, short fine leg, deep square leg', 'slip, gully, cover, mid-off, mid-on, midwicket, backward square leg, deep point, fine leg'),
      spin: sets('near slip, point, cover, mid-off, mid-on, midwicket, short fine leg, long-on, deep square leg', 'near slip, short leg, point, cover, mid-off, midwicket, square leg, long-on, deep midwicket',
        'near slip, backward point, extra cover, mid-off, mid-on, short midwicket, short fine leg, deep cover, deep midwicket')},
      normal: {pace: sets('slip, point, cover, mid-off, mid-on, midwicket, square leg, third man, fine leg', 'backward point, cover, extra cover, mid-off, mid-on, midwicket, square leg, third man, fine leg',
        'slip, backward point, cover, mid-off, mid-on, midwicket, short fine leg, third man, deep square leg', 'point, extra cover, mid-off, mid-on, midwicket, short fine leg, short third man, deep point, deep square leg',
        'point, cover, mid-off, mid-on, midwicket, backward square leg, short third man, deep cover, fine leg'),
      spin: sets('point, cover, mid-off, mid-on, midwicket, short fine leg, short third man, long-on, deep midwicket', 'near slip, backward point, extra cover, mid-off, mid-on, midwicket, short fine leg, long-on, deep square leg',
        'point, extra cover, mid-off, mid-on, short midwicket, square leg, short third man, deep cover, deep midwicket')},
      contain: {pace: sets('point, cover, mid-off, mid-on, midwicket, square leg, short fine leg, deep point, deep square leg', 'backward point, extra cover, mid-off, mid-on, midwicket, short fine leg, short third man, deep cover, deep midwicket',
        'point, cover, mid-off, mid-on, midwicket, short fine leg, short third man, deep backward point, deep square leg'),
      spin: sets('point, cover, mid-off, mid-on, square leg, short fine leg, short third man, long-on, deep midwicket', 'backward point, extra cover, mid-off, mid-on, midwicket, short fine leg, short third man, deep cover, deep square leg')}},
    middle: {
      attack: {pace: sets('slip, point, cover, mid-off, mid-on, midwicket, square leg, long-on, deep midwicket', 'slip, gully, point, cover, mid-off, mid-on, midwicket, deep square leg, fine leg',
        'slip, backward point, cover, mid-off, mid-on, short midwicket, square leg, third man, deep square leg', 'slip, short cover, point, mid-off, mid-on, midwicket, deep point, deep square leg, fine leg'),
      spin: sets('near slip, point, cover, mid-off, mid-on, midwicket, square leg, long-on, deep midwicket', 'near slip, short leg, point, cover, mid-off, midwicket, long-on, deep midwicket, deep cover',
        'near slip, silly point, point, extra cover, mid-off, midwicket, short fine leg, long-on, deep square leg', 'near slip, leg slip, point, cover, mid-off, mid-on, long-on, deep midwicket, deep cover')},
      normal: {pace: sets('point, cover, mid-off, mid-on, midwicket, short fine leg, long-on, deep midwicket, deep point', 'backward point, cover, mid-off, mid-on, midwicket, short third man, deep square leg, fine leg, deep cover',
        'point, extra cover, mid-off, mid-on, midwicket, short fine leg, third man, deep midwicket, deep backward point', 'point, cover, mid-off, mid-on, square leg, short third man, deep cover, deep square leg, long-on',
        'backward point, extra cover, mid-off, midwicket, short fine leg, third man, long-on, deep square leg, deep cover'),
      spin: sets('point, cover, mid-off, midwicket, short fine leg, long-on, deep midwicket, deep square leg, deep cover', 'near slip, backward point, extra cover, midwicket, short fine leg, long-off, long-on, deep midwicket, deep point',
        'point, cover, mid-on, short fine leg, short third man, long-off, deep midwicket, deep square leg, deep cover', 'point, extra cover, midwicket, square leg, short third man, long-off, long-on, deep midwicket, deep cover')},
      contain: {pace: sets('point, cover, mid-on, short third man, long-off, long-on, deep midwicket, deep square leg, deep point', 'backward point, extra cover, midwicket, short fine leg, long-off, long-on, deep midwicket, deep square leg, deep cover',
        'point, cover, mid-off, midwicket, third man, long-on, deep midwicket, deep square leg, deep backward point'),
      spin: sets('point, cover, midwicket, short fine leg, long-off, long-on, deep midwicket, deep square leg, deep cover', 'backward point, extra cover, short fine leg, short third man, long-off, long-on, cow corner, deep square leg, deep point',
        'point, cover, midwicket, short third man, long-off, long-on, deep midwicket, deep backward square, deep extra cover')}},
    death: {
      attack: {pace: sets('slip, point, cover, mid-off, short fine leg, long-on, deep midwicket, deep square leg, third man', 'slip, backward point, cover, mid-off, midwicket, long-on, deep square leg, fine leg, deep point',
        'point, short cover, mid-off, short midwicket, short fine leg, long-off, long-on, deep midwicket, deep point'),
      spin: sets('near slip, point, cover, mid-off, short fine leg, long-on, deep midwicket, deep square leg, deep cover', 'near slip, point, extra cover, midwicket, short fine leg, long-off, long-on, deep midwicket, deep cover')},
      normal: {pace: sets('point, short third man, short fine leg, cover, long-off, long-on, deep midwicket, deep square leg, deep point', 'backward point, extra cover, midwicket, short fine leg, third man, long-off, long-on, deep square leg, deep cover',
        'point, cover, mid-off, short fine leg, third man, long-on, deep midwicket, deep square leg, deep cover', 'point, extra cover, midwicket, short third man, long-off, long-on, deep midwicket, fine leg, deep backward point'),
      spin: sets('point, cover, short third man, short fine leg, long-off, long-on, deep midwicket, deep square leg, deep cover', 'backward point, extra cover, midwicket, short fine leg, long-off, long-on, cow corner, deep square leg, deep point')},
      contain: {pace: sets('short third man, short fine leg, mid-on, cover, long-off, long-on, deep midwicket, deep square leg, deep point', 'backward point, short third man, extra cover, midwicket, long-off, long-on, cow corner, deep square leg, deep backward point',
        'point, cover, short fine leg, midwicket, third man, long-off, long-on, deep midwicket, deep cover'),
      spin: sets('point, cover, short fine leg, midwicket, long-off, long-on, deep midwicket, deep square leg, deep cover', 'backward point, extra cover, short third man, short fine leg, long-off, long-on, cow corner, deep square leg, deep extra cover')}},
    test: {
      attack: {pace: sets('slip, second slip, third slip, gully, point, cover, mid-off, mid-on, fine leg', 'slip, second slip, gully, short leg, point, mid-off, mid-on, square leg, fine leg', 'slip, second slip, gully, cover, mid-off, mid-on, midwicket, square leg, fine leg'),
      spin: sets('near slip, short leg, silly point, point, cover, mid-off, mid-on, midwicket, deep square leg', 'near slip, short leg, leg slip, point, cover, mid-off, mid-on, short midwicket, long-on', 'near slip, silly point, backward point, extra cover, mid-off, mid-on, midwicket, square leg, deep midwicket')},
      normal: {pace: sets('slip, second slip, gully, point, cover, mid-off, mid-on, midwicket, fine leg', 'slip, second slip, point, cover, mid-off, mid-on, midwicket, square leg, fine leg', 'slip, gully, backward point, extra cover, mid-off, mid-on, square leg, third man, fine leg'),
      spin: sets('near slip, short leg, point, cover, mid-off, mid-on, midwicket, square leg, deep midwicket', 'near slip, backward point, extra cover, mid-off, mid-on, midwicket, square leg, long-on, deep square leg', 'near slip, silly point, point, cover, mid-off, mid-on, midwicket, deep midwicket, deep point')},
      contain: {pace: sets('slip, point, cover, mid-off, mid-on, midwicket, deep point, deep square leg, fine leg', 'backward point, extra cover, mid-off, mid-on, midwicket, square leg, third man, deep square leg, deep cover'),
      spin: sets('near slip, point, cover, mid-off, midwicket, long-on, deep midwicket, deep square leg, deep cover', 'point, extra cover, mid-off, mid-on, midwicket, short fine leg, long-off, deep midwicket, deep point')}}};
  const RING_OF = {'third man': 'short third man', 'deep backward point': 'backward point', 'deep point': 'point', 'deep cover': 'cover', 'deep extra cover': 'extra cover', 'long-off': 'mid-off', 'long-on': 'mid-on',
    'cow corner': 'short midwicket', 'deep midwicket': 'midwicket', 'deep square leg': 'square leg', 'deep backward square': 'backward square leg', 'fine leg': 'short fine leg'};
  const isDeep = n => POS[n][1] >= 0.9;
  /* no more than `max` men deep: the ones who would not leave a man on top of another come in to the ring */
  function keepRules(names, max) {
    const out = [...names];
    while (out.filter(isDeep).length > max) {
      const i = out.findIndex(n => isDeep(n) && !out.includes(RING_OF[n]));
      if (i < 0) break;
      out[i] = RING_OF[out[i]];
    }
    return out;
  }
  const LEN_X = {yorker: 292, full: 258, good: 214, short: 160};      // bounce point on the side strip
  const LEN_H = {yorker: 4, full: 18, good: 30, short: 46};           // height reaching the batter
  const LEN_ZB = {yorker: 0.95, full: 0.82, good: 0.66, short: 0.45};  // bounce point, top-down
  const LEN_WORD = {yorker: 'yorker', full: 'full', good: 'good length', short: 'short'};

  let token = 0, fmtNow = 't20';            // the match's format (play / idle say it): which tracking tables
  const level = () => { try { return localStorage.getItem('hlLevel') || 'all'; } catch (e) { return 'all'; } };   // every ball, fast
  const still = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  const setLevel = v => { try { localStorage.setItem('hlLevel', v); } catch (e) { /* private window */ } };
  const keyBall = e => e.wicket || e.runs === 4 || e.runs === 6;

  function rng(seed) {                       // mulberry32
    let a = 0;
    for (const ch of seed) a = Math.imul(a ^ ch.charCodeAt(0), 2654435761) >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0; let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pick = (r, xs) => xs[Math.floor(r() * xs.length)];
  const between = (r, a, b) => a + (b - a) * r();
  const lerp = (a, b, k) => a + (b - a) * k;
  const lerpP = (p, q, k) => ({x: lerp(p.x, q.x, k), y: lerp(p.y, q.y, k)});

  // geometry: angle 0 = straight back past the bowler, positive = off side (to the right for a right-hander)
  function unit(a, hand) { const h = hand === 'left' ? -1 : 1, r = a * Math.PI / 180; return {x: Math.sin(r) * h, y: -Math.cos(r)}; }
  function rope(a, hand) {
    const u = unit(a, hand), dx = BAT.x - C.x, dy = BAT.y - C.y;
    const b = dx * u.x + dy * u.y, c = dx * dx + dy * dy - R * R;
    return -b + Math.sqrt(b * b - c);
  }
  function at(a, frac, hand, px) {
    const u = unit(a, hand), t = px !== undefined ? px : rope(a, hand) * frac;
    return {x: BAT.x + u.x * t, y: BAT.y + u.y * t};
  }
  const angDist = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

  /* the field for a ball: one of the usual ones for the phase, the plan and the kind of bowling. A bowler has his own
     for each hand and keeps it through his spell, now and then changed for an over; a new batter gets a man round the
     bat (fresh). The men stand a little differently each over (a few degrees, a few metres). */
  function fieldFor(e) {
    const plan = e.plan <= 3 ? 'contain' : e.plan >= 7 ? 'attack' : 'normal', fmt = e.fmt || fmtNow, test = fmt === 'test';
    const phase = test ? 'test' : FIELDS[e.phase] ? e.phase : 'middle', list = FIELDS[phase][plan][e.bowl_type === 'spin' ? 'spin' : 'pace'];
    const his = rng(`field|${e.innings}|${phase}|${plan}|${e.bowler || e.bowl_type}|${e.hand}`), now = rng(`field|${e.innings}|${e.over}|${e.hand}`);
    let i = Math.floor(his() * list.length);
    if (now() < 0.3) i = Math.floor(now() * list.length);
    let names = keepRules(list[i], phase === 'powerplay' ? 2 : phase === 'middle' && fmt === 'odi' ? 4 : 5);
    const slip = e.bowl_type === 'spin' ? 'near slip' : 'slip';
    if (e.fresh && plan !== 'contain' && phase !== 'death' && !names.includes(slip)) {
      const j = names.findIndex(n => /^(extra cover|short third man|cover|mid-off)$/.test(n));
      if (j >= 0) names = names.map((n, k) => (k === j ? slip : n));
    }
    return names;
  }
  /* where he stands; key: a small shift of his own for the over (none for a man round the bat) */
  function place(name, hand, key) {
    const p = POS[name];
    if (p[1] === 'c') return at(p[0], 0, hand, p[2]);
    const r = key ? rng(`${key}|${name}`) : () => 0.5;
    return at(p[0] + between(r, -5, 5), Math.min(0.955, p[1] * between(r, 0.96, 1.04)), hand);
  }

  // what the ball did, from what the engine says happened
  function plan(e) {
    const r = rng(`${e.innings}|${e.over}|${e.ball}|${e.batter_id}|${e.n}`);
    const hand = e.hand, spin = e.bowl_type === 'spin', fmt = e.fmt || fmtNow;
    const lenOf = (outcome, rule) => (HK.ok && HK.lenFor(fmt, spin, outcome, r)) || pick(r, rule);
    // where a shot for these runs goes (tracking), tried a few times for the one furthest from the deep fielders
    const wheel = (runs, len, n, rule) => {
      if (!HK.ok) return rule();
      let best = null, bd = -1;
      for (let k = 0; k < n; k++) {
        const a = HK.shotAngle(fmt, runs, len, r);
        if (a === null) return rule();
        const d = Math.min(...field.filter(f => f.deep).map(f => angDist(a, f.a)), 999);
        if (d > bd) { bd = d; best = a; }
      }
      return best;
    };
    const spot = `at|${e.innings}|${e.over}|${hand}`;
    const field = fieldFor(e).map(n => ({name: n, a: POS[n][0], deep: isDeep(n), p: place(n, hand, spot)}));
    const keeper = {x: BAT.x, y: BAT.y + 22};
    const s = {hand, field, keeper, len: 'good', line: 0, shot: null, label: '', color: 'var(--text)', runs: e.runs,
      ran: e.ran || 0, stumps: false, catcher: null, chaser: null, speed: spin ? Math.round(between(r, 80, 95)) : Math.round(between(r, 126, 148))};
    const kind = e.bowl_kind || e.bowl_type, mean = HK.ok && HK.bowlerSpeed(fmt, kind, rng(`bowler|${e.bowler || kind}`)());
    if (mean) s.speed = Math.round(3.6 * Math.max(spin ? 17 : 24, mean + (HK.speedDelta(fmt, kind, e.phase, e.over, r) || 0)));
    const gapAngle = (lo, hi) => {                     // the angle in [lo, hi] furthest from any deep fielder
      let best = lo, bd = -1;
      for (let k = 0; k < 12; k++) {
        const a = between(r, lo, hi);
        const d = Math.min(...field.filter(f => f.deep).map(f => angDist(a, f.a)), 999);
        if (d > bd) { bd = d; best = a; }
      }
      return best;
    };
    const nearest = (p, deepOnly) => field.filter(f => !deepOnly || f.deep)
      .reduce((m, f) => (Math.hypot(f.p.x - p.x, f.p.y - p.y) < Math.hypot(m.p.x - p.x, m.p.y - p.y) ? f : m));
    const w = e.wicket;
    if (e.extra === 'w') {
      s.len = pick(r, ['good', 'full', 'short']); s.line = pick(r, [1, 1, -1]);
      s.shot = {to: {x: keeper.x + s.line * 26 * (hand === 'left' ? -1 : 1), y: keeper.y}, h: 0, kind: 'wide'};
      s.label = 'WIDE'; s.color = 'var(--amber)';
      return s;
    }
    if (w === 'bowled' || w === 'hit_wicket') {
      s.len = lenOf('bowled', spin ? ['full', 'good'] : ['yorker', 'yorker', 'full', 'good']);
      s.shot = {to: {x: BAT.x, y: BAT.y + 9}, h: 0, kind: 'stumps'}; s.stumps = true;
      s.label = w === 'bowled' ? 'BOWLED' : 'HIT WICKET'; s.color = 'var(--red)';
    } else if (w === 'lbw') {
      s.len = lenOf('lbw', spin ? ['full', 'good'] : ['yorker', 'full', 'full']);
      s.shot = {to: {x: BAT.x + 4, y: BAT.y - 3}, h: 0, kind: 'pad'}; s.label = 'LBW'; s.color = 'var(--red)';
    } else if (w === 'stumped') {
      s.len = lenOf('stumped', ['full', 'good']);
      s.shot = {to: keeper, h: 0, kind: 'keeper'}; s.stumps = true; s.charge = true;
      s.label = 'STUMPED'; s.color = 'var(--red)';
    } else if (w === 'caught_keeper') {
      s.len = lenOf('caught', ['good', 'good', 'short']);
      s.catcher = {name: e.fielder, p: e.fielder_role === 'keeper' ? keeper : place(spin ? 'near slip' : 'slip', hand)};
      s.shot = {to: s.catcher.p, h: 6, kind: 'edge'}; s.label = 'CAUGHT BEHIND'; s.color = 'var(--red)';
    } else if (w === 'caught_bowler') {
      s.len = lenOf('caught', ['full', 'good']);
      s.catcher = {name: e.fielder, p: {x: BOWL_END.x + 6, y: BOWL_END.y + 6}};
      s.shot = {to: s.catcher.p, h: 10, kind: 'air'}; s.label = 'CAUGHT AND BOWLED'; s.color = 'var(--red)';
    } else if (w === 'caught_fielder') {
      s.len = lenOf('caught', ['short', 'good', 'good', 'full']);
      const deep = field.filter(f => f.deep), ring = field.filter(f => !f.deep);
      const f = (deep.length && (e.phase === 'death' || r() < 0.6)) ? pick(r, deep) : pick(r, ring);
      s.catcher = {name: e.fielder, p: f.p, pos: f.name};
      s.shot = {to: f.p, h: f.deep ? 60 : 16, kind: 'air'}; s.label = 'CAUGHT'; s.color = 'var(--red)';
    } else if (w === 'run_out') {
      s.len = lenOf('run', ['good', 'full']);
      const f = pick(r, field.filter(x => !x.deep));
      s.shot = {to: lerpP(BAT, f.p, 0.8), h: 0, kind: 'ground'}; s.chaser = f;
      s.throwTo = e.out_end === 'striker' ? {x: BAT.x, y: BAT.y + 8} : {x: BOWL_END.x, y: BOWL_END.y - 8};
      s.label = 'RUN OUT'; s.color = 'var(--red)'; s.runout = e.out_end;
    } else if (e.runs === 6) {
      s.len = lenOf(6, ['short', 'full', 'full', 'good']);
      const a = wheel(6, s.len, 3, () => (s.len === 'short' ? gapAngle(-110, -60) : gapAngle(-50, 45)));
      s.shot = {to: at(a, 1.14, hand), h: 95, kind: 'air'}; s.label = 'SIX'; s.color = 'var(--green)';
    } else if (e.runs === 4) {
      s.len = lenOf(4, ['short', 'full', 'good']);
      const a = wheel(4, s.len, 3, () => (s.len === 'short' ? (r() < 0.5 ? gapAngle(70, 120) : gapAngle(-110, -70))
        : s.len === 'full' ? (r() < 0.5 ? gapAngle(10, 70) : gapAngle(-70, -10)) : gapAngle(-150, 150)));
      const to = at(a, 1.0, hand);
      s.shot = {to, h: 0, kind: 'ground'}; s.chaser = nearest(to, true);
      s.label = 'FOUR'; s.color = 'var(--blue)';
    } else if (e.runs > 0) {
      s.len = lenOf(e.runs, ['good', 'full', 'short']);
      const frac = (HK.ok && HK.reach(fmt, e.runs, r)) || {1: 0.42, 2: 0.74, 3: 0.9}[e.runs] || 0.42;
      const a = wheel(e.runs, s.len, 1, () => between(r, -150, 150)), to = at(a, Math.min(0.95, frac), hand);
      s.shot = {to, h: e.runs >= 2 ? 0 : 0, kind: 'ground'}; s.chaser = nearest(to, e.runs >= 2);
      s.label = `${e.runs} RUN${e.runs > 1 ? 'S' : ''}`; s.color = 'var(--text)';
    } else if (e.extra === 'b' || e.extra === 'lb') {
      s.len = pick(r, ['good', 'full']);
      const to = at(e.extra === 'lb' ? -150 : 175, e.extra_runs >= 4 ? 1.0 : 0.6, hand);
      s.shot = {to, h: 0, kind: 'ground'}; s.chaser = nearest(to, false);
      s.label = `${e.extra_runs} ${e.extra === 'lb' ? 'LEG BYE' : 'BYE'}${e.extra_runs > 1 ? 'S' : ''}`; s.color = 'var(--muted)';
    } else {
      s.len = lenOf(0, ['good', 'good', 'full', 'short']);
      if (!spin && r() < 0.3) { s.shot = {to: keeper, h: 0, kind: 'keeper'}; s.label = 'LEFT ALONE'; }
      else {
        // pushed towards a fielder in the ring: the one nearest where dot-ball shots go (tracking), else any
        const ring = field.filter(x => !x.deep), a = HK.ok ? HK.shotAngle(fmt, 0, s.len, r) : null;
        const f = a === null ? pick(r, ring) : ring.reduce((m, x) => (angDist(x.a, a) < angDist(m.a, a) ? x : m));
        s.shot = {to: lerpP(BAT, f.p, 0.92), h: 0, kind: 'ground'}; s.label = 'DOT BALL';
      }
      s.color = 'var(--muted)';
    }
    if (e.extra === 'nb') { s.label = `NO BALL${e.runs ? ' · ' + s.label : ''}`; s.color = 'var(--amber)'; }
    return s;
  }

  // ------------------------------------------------------------------ drawing
  const NS = 'http://www.w3.org/2000/svg';
  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function stumpsAt(g, x, y) { const s = el('g', {}, g); for (const dx of [-3, 0, 3]) el('line', {x1: x + dx, y1: y, x2: x + dx, y2: y - 7, stroke: '#e9dfc0', 'stroke-width': 1.6}, s); return s; }

  function build(box, e, s) {
    box.innerHTML = `<div class="hl-head"><span class="full-only">${e.batter ? `${esc(e.bowler)} to ${esc(e.batter)}` : ''}</span><span class="hl-count"></span></div>
      <div class="hl-stage"><svg class="hl-ground" viewBox="-12 -12 344 344"></svg><div class="hl-tint"></div><div class="hl-flash"></div></div>
      <svg class="hl-strip" viewBox="0 0 320 64"></svg>
      <div class="hl-foot"></div>`;
    const svg = box.querySelector('.hl-ground');
    // the outfield: mown in bands, lighter in the middle, a rope round it
    const defs = el('defs', {}, svg), clip = el('clipPath', {id: 'hl-cut'}, defs), lit = el('radialGradient', {id: 'hl-lit'}, defs);
    el('circle', {cx: C.x, cy: C.y, r: R}, clip);
    el('stop', {offset: 0, 'stop-color': '#fff', 'stop-opacity': 0.12}, lit); el('stop', {offset: 1, 'stop-color': '#000', 'stop-opacity': 0.28}, lit);
    el('circle', {cx: C.x, cy: C.y, r: R + 5, fill: '#0c2417'}, svg);
    el('circle', {cx: C.x, cy: C.y, r: R, fill: '#1b5a34'}, svg);
    const mown = el('g', {'clip-path': 'url(#hl-cut)'}, svg);
    for (let i = 0, w = R / 7; i < 14; i += 2) el('rect', {x: C.x - R + i * w, y: C.y - R, width: w, height: 2 * R, fill: '#22693e'}, mown);
    el('circle', {cx: C.x, cy: C.y, r: R, fill: 'url(#hl-lit)', stroke: '#e9efe9', 'stroke-width': 2}, svg);
    el('circle', {cx: C.x, cy: C.y, r: RING, fill: 'none', stroke: 'rgba(255,255,255,.55)', 'stroke-dasharray': '3 5'}, svg);
    el('rect', {x: 152, y: 124, width: 16, height: 72, rx: 2, fill: '#c2a574'}, svg);
    stumpsAt(svg, BAT.x, BAT.y + 10); const farStumps = stumpsAt(svg, BOWL_END.x, BOWL_END.y - 2);
    const fl = el('g', {}, svg), fielders = {};
    for (const f of s.field) {
      fielders[f.name] = el('circle', {cx: f.p.x, cy: f.p.y, r: 4.5, fill: '#c9d1d9'}, fl);
    }
    const keeper = el('circle', {cx: s.keeper.x, cy: s.keeper.y, r: 4.5, fill: '#c9d1d9'}, fl);
    const bowler = el('circle', {cx: BOWL_END.x + 7, cy: BOWL_END.y - 26, r: 5, fill: '#e3b341'}, svg);
    const striker = el('circle', {cx: BAT.x - 8, cy: BAT.y, r: 5, fill: '#4c8dff'}, svg);
    const nonStr = el('circle', {cx: BOWL_END.x + 9, cy: BOWL_END.y + 2, r: 5, fill: '#4c8dff'}, svg);
    const trail = el('path', {d: '', fill: 'none', stroke: '#e3b341', 'stroke-width': 1.6, 'stroke-dasharray': '3 4', opacity: 0.85}, svg);
    const ball = el('circle', {cx: BOWL_END.x, cy: BOWL_END.y, r: 3.2, fill: '#ffffff'}, svg);
    const tag = el('text', {x: 0, y: 0, fill: '#e6edf3', 'font-size': 11, 'text-anchor': 'middle', opacity: 0}, svg);
    const bails = el('g', {opacity: 0}, svg);
    for (const dx of [-4, 4]) el('line', {x1: BAT.x + dx - 2, y1: BAT.y + 2, x2: BAT.x + dx + 2, y2: BAT.y + 2, stroke: '#e9dfc0', 'stroke-width': 1.6}, bails);
    // side-on strip: release, bounce at the length, on to the batter
    const st = box.querySelector('.hl-strip');
    el('line', {x1: 10, y1: 54, x2: 310, y2: 54, stroke: '#8a7650', 'stroke-width': 3}, st);
    for (const x of [16, 304]) el('line', {x1: x, y1: 54, x2: x, y2: 36, stroke: '#e9dfc0', 'stroke-width': 2}, st);
    const bx = LEN_X[s.len], hEnd = 54 - LEN_H[s.len];
    el('path', {d: `M24 18 Q ${(24 + bx) / 2} ${s.len === 'short' ? 30 : 22} ${bx} 53 Q ${(bx + 300) / 2} ${hEnd - 6} 300 ${hEnd}`,
      fill: 'none', stroke: '#e3b341', 'stroke-width': 1.5, 'stroke-dasharray': '3 4'}, st);
    el('circle', {cx: bx, cy: 53, r: 2.6, fill: '#ffffff'}, st);
    el('text', {x: 10, y: 12, fill: '#8b949e', 'font-size': 11, class: 'full-only'}, st).textContent =
      `${LEN_WORD[s.len]} · ${s.speed} km/h ${e.bowl_kind || e.bowl_type}`;
    return {svg, ball, trail, striker, nonStr, bowler, fielders, keeper, tag, bails, farStumps, box,
      flash: box.querySelector('.hl-flash'), tint: box.querySelector('.hl-tint'), foot: box.querySelector('.hl-foot')};
  }

  function animate(d, e, s, myToken, fast, onLand) {
    return new Promise(done => {
      const T_RUN = fast ? 110 : 450, T_DEL = fast ? 260 : 520, T_SHOT = fast ? 300 : s.shot.kind === 'air' && s.shot.h > 50 ? 1300 : 1000,
        T_HOLD = fast ? 120 : 1100;
      const zb = LEN_ZB[s.len], lineX = BAT.x + (s.shot.kind === 'wide' ? 0 : 0);
      const to = s.shot.to, ctrl = {x: (BAT.x + to.x) / 2, y: (BAT.y + to.y) / 2 - (s.shot.h || 0)};
      const chaser = s.chaser ? d.fielders[s.chaser.name] : null;
      const chase0 = s.chaser ? {...s.chaser.p} : null;
      const t0 = performance.now();
      let path = '';
      const runner = (k) => {           // batters running: swap ends `ran` times over the shot
        const n = s.ran;
        if (!n) return;
        const legs = Math.min(n * k, n), leg = Math.floor(legs), frac = legs - leg;
        const A = {x: BAT.x - 8, y: BAT.y}, B = {x: BOWL_END.x + 9, y: BOWL_END.y + 2};
        let p1 = leg % 2 ? B : A, q1 = leg % 2 ? A : B;
        if (leg >= n) { p1 = n % 2 ? B : A; q1 = p1; }
        const s1 = lerpP(p1, q1, leg >= n ? 0 : frac), s2 = lerpP(q1, p1, leg >= n ? 0 : frac);
        if (s.runout && leg === n - 1 && frac > 0.6) {                     // the batter run out stops short
          const stop = (s.runout === 'striker' ? s2 : s1);
          Object.assign(stop, lerpP(s.runout === 'striker' ? q1 : p1, s.runout === 'striker' ? p1 : q1, 0.35));
        }
        d.striker.setAttribute('cx', s1.x.toFixed(1)); d.striker.setAttribute('cy', s1.y.toFixed(1));
        d.nonStr.setAttribute('cx', s2.x.toFixed(1)); d.nonStr.setAttribute('cy', s2.y.toFixed(1));
      };
      function frame(now) {
        if (myToken !== token) return done(false);
        const t = now - t0;
        if (t < T_RUN) {
          d.bowler.setAttribute('cy', (BOWL_END.y - 26 + 22 * t / T_RUN).toFixed(1));
        } else if (t < T_RUN + T_DEL) {
          const k = (t - T_RUN) / T_DEL;
          let p = lerpP(BOWL_END, {x: s.shot.kind === 'wide' ? to.x : lineX, y: BAT.y - 2}, k);
          d.ball.setAttribute('cx', p.x.toFixed(1)); d.ball.setAttribute('cy', p.y.toFixed(1));
          d.ball.setAttribute('r', (k < zb ? 3.2 + 1.2 * Math.sin(Math.PI * k / zb) : 3.2).toFixed(1));
          if (s.charge) d.striker.setAttribute('cy', (BAT.y - 10 * k).toFixed(1));
        } else if (t < T_RUN + T_DEL + T_SHOT) {
          const k = (t - T_RUN - T_DEL) / T_SHOT;
          const kk = s.shot.kind === 'ground' ? 1 - (1 - k) * (1 - k) : k;   // a ground shot slows down
          const from = {x: BAT.x, y: BAT.y - 2};
          const p = {x: (1 - kk) ** 2 * from.x + 2 * (1 - kk) * kk * ctrl.x + kk * kk * to.x,
                     y: (1 - kk) ** 2 * from.y + 2 * (1 - kk) * kk * ctrl.y + kk * kk * to.y};
          d.ball.setAttribute('cx', p.x.toFixed(1)); d.ball.setAttribute('cy', p.y.toFixed(1));
          d.ball.setAttribute('r', (3.2 + (s.shot.h > 20 ? 4 * Math.sin(Math.PI * kk) : 0)).toFixed(1));
          if (!['stumps', 'pad', 'keeper', 'wide'].includes(s.shot.kind)) {
            path += `${path ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)} `;
            d.trail.setAttribute('d', path);
          }
          if (chaser) {
            const c = lerpP(chase0, to, Math.min(1, k * (s.label === 'FOUR' ? 0.55 : 1)));
            chaser.setAttribute('cx', c.x.toFixed(1)); chaser.setAttribute('cy', c.y.toFixed(1));
          }
          runner(k);
          if (s.throwTo && k > 0.75) {          // run out: the throw
            const q = lerpP(to, s.throwTo, (k - 0.75) / 0.25);
            d.ball.setAttribute('cx', q.x.toFixed(1)); d.ball.setAttribute('cy', q.y.toFixed(1));
          }
          if (s.stumps && k > 0.15) {           // stumps and bails fly
            const j = Math.min(1, (k - 0.15) / 0.5);
            d.bails.setAttribute('opacity', 1);
            d.bails.setAttribute('transform', `translate(${(10 * j).toFixed(1)} ${(-14 * j + 18 * j * j).toFixed(1)}) rotate(${(200 * j).toFixed(0)} ${BAT.x} ${BAT.y})`);
          }
        } else if (t < T_RUN + T_DEL + T_SHOT + T_HOLD) {
          if (!d.flash.innerHTML) land(d, e, s, onLand);
        } else {
          if (!d.flash.innerHTML) land(d, e, s, onLand);   // a late frame (tab in the background) still lands the ball
          return done(true);
        }
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });
  }

  /* what the field says when the ball lands: a dot, the runs, FOUR, SIX, OUT! (with how), an extra */
  function word(e, s) {
    if (e.wicket) return `OUT!<small>${esc(s.label)}</small>`;
    if (e.extra === 'w') return 'WIDE';
    if (e.extra === 'nb') return `NO BALL${e.runs ? `<small>${e.runs === 4 ? 'FOUR' : e.runs === 6 ? 'SIX' : e.runs}</small>` : ''}`;
    if (e.runs === 4) return 'FOUR';
    if (e.runs === 6) return 'SIX';
    if (e.runs > 0) return String(e.runs);
    if (e.extra === 'b' || e.extra === 'lb') return `<span class="sm">${esc(s.label)}</span>`;
    return '<i class="dotb"></i>';
  }
  function land(d, e, s, onLand) {
    d.flash.innerHTML = word(e, s); d.flash.style.color = s.color; d.flash.classList.add('on');
    d.flash.classList.toggle('dot', !e.wicket && !e.extra && !e.runs);
    if ((e.runs === 4 || e.runs === 6) && !e.wicket && typeof tcol === 'function' && e.batting) {
      d.tint.style.background = `radial-gradient(circle at 50% 45%, ${tcol(e.batting).hi}, transparent 70%)`;
      d.tint.classList.remove('go'); void d.tint.offsetWidth; d.tint.classList.add('go');
    }
    if (e.wicket && !still()) { d.box.classList.remove('shake'); void d.box.offsetWidth; d.box.classList.add('shake'); }
    if (s.catcher && s.catcher.name) {
      d.tag.textContent = s.catcher.name + (s.catcher.pos ? ` (${s.catcher.pos})` : '');
      d.tag.setAttribute('x', Math.min(290, Math.max(30, s.catcher.p.x)).toFixed(0));
      d.tag.setAttribute('y', (s.catcher.p.y < 30 ? s.catcher.p.y + 18 : s.catcher.p.y - 9).toFixed(0));
      d.tag.setAttribute('opacity', 1);
    }
    if (onLand) onLand(e);
  }
  /* the last frame at once (reduced motion, Off, a skipped replay) */
  function final(d, e, s, onLand) {
    const to = s.shot.to;
    d.ball.setAttribute('cx', to.x.toFixed(1)); d.ball.setAttribute('cy', to.y.toFixed(1));
    if (s.stumps) d.bails.setAttribute('opacity', 1);
    if (s.ran % 2) {
      d.striker.setAttribute('cx', BOWL_END.x + 9); d.striker.setAttribute('cy', BOWL_END.y + 2);
      d.nonStr.setAttribute('cx', BAT.x - 8); d.nonStr.setAttribute('cy', BAT.y);
    }
    land(d, e, s, onLand);
  }

  function footText(e) {
    if (e.wicket) return `${esc(e.out || '')} ${esc(e.how || e.wicket)} · ${esc(e.score)}`;
    const extra = e.extra === 'w' ? `wide${e.extra_runs > 1 ? ` (${e.extra_runs})` : ''}` : e.extra === 'nb' ? `no-ball${e.byes ? ` and ${e.byes} ${e.bye_kind === 'lb' ? 'leg bye' : 'bye'}${e.byes > 1 ? 's' : ''}` : ''}, free hit next`
      : e.extra === 'b' || e.extra === 'lb' ? `${e.extra_runs} ${e.extra === 'lb' ? 'leg bye' : 'bye'}${e.extra_runs > 1 ? 's' : ''}` : '';
    const runs = e.runs ? `${e.runs} run${e.runs > 1 ? 's' : ''}` : extra ? '' : 'no run';
    return [runs, extra].filter(Boolean).join(', ') + ` · ${esc(e.score)}${e.free_hit ? ' · free hit' : ''}`;
  }

  /* The field box is permanent: between balls it shows the ground and the field (idle), and a new ball plays in
     it. Which balls play: "Every ball" plays the one or two new balls of a single delivery (fast unless it's a 4, 6
     or wicket) and only the 4s, 6s and wickets of a longer stretch (a Sim); "Wickets and boundaries" plays those;
     "Off" shows the last ball's outcome without moving. `opt.onLand(e)` runs when the last ball lands (the score
     ticks then), at once when nothing plays. A newer call stops this one. */
  /* what the highlights show of each ball (the match centre's wagon wheel and pitch map keep it: engine/scorebook.py,
     take_seen): the speed and the length, and for runs off the bat where the shot went, as a field angle and a share of the way to
     the rope. Every ball handed to play() is reported, shown or skipped: plan() draws the same for it either way. */
  let watchFn = null;
  function watch(f) { watchFn = f; }
  function report(evs) {
    if (!watchFn) return;
    for (const e of evs) {
      if (!e || e.n === undefined || !e.batter_id) continue;
      try {
        const s = plan(e), rec = {inn: e.innings, n: e.n, bat: e.batter_id, src: 'hl', word: s.len, spd: s.speed};
        if (e.runs > 0 && !e.wicket && s.shot && s.shot.to) {
          const h = e.hand === 'left' ? -1 : 1, dx = s.shot.to.x - BAT.x, dy = s.shot.to.y - BAT.y;
          const a = Math.atan2(dx * h, -dy) * 180 / Math.PI;
          rec.ang = Math.round(a * 10) / 10;
          rec.reach = Math.round(Math.min(1.2, Math.hypot(dx, dy) / rope(a, e.hand)) * 100) / 100;
        }
        watchFn(rec);
      } catch (err) { /* presentation only */ }
    }
  }
  async function play(events, box, opt = {}) {
    const my = ++token;
    if (opt.fmt) fmtNow = opt.fmt;
    report(events || []);
    if (!box) return;
    const lv = level(), evs = events || [];
    const list = lv === 'off' ? [] : evs.filter(e => keyBall(e) || (lv === 'all' && evs.length <= 2));
    const last = evs[evs.length - 1];
    if (!list.length) {
      if (last) { const s = plan(last), d = build(box, last, s); d.foot.textContent = footText(last); final(d, last, s, null); }
      else idle(box, opt.next || {});
      if (opt.onLand) opt.onLand(last || null);
      return;
    }
    for (let i = 0; i < list.length; i++) {
      const e = list[i], s = plan(e), d = build(box, e, s), lastOne = i === list.length - 1;
      const cb = lastOne ? opt.onLand : null;
      box.querySelector('.hl-count').innerHTML = list.length > 1 ? `${i + 1} of ${list.length} · <a href="#" class="hl-skip">skip</a>` : '';
      const sk = box.querySelector('.hl-skip');
      if (sk) sk.onclick = ev => {
        ev.preventDefault(); token++;
        const z = list[list.length - 1], zs = plan(z), zd = build(box, z, zs); zd.foot.textContent = footText(z); final(zd, z, zs, opt.onLand);
      };
      d.foot.textContent = footText(e);
      if (still()) {
        final(d, e, s, cb);
        if (!lastOne) await new Promise(r => setTimeout(r, 700));
        if (my !== token) return;
        continue;
      }
      if (!(await animate(d, e, s, my, !keyBall(e), cb))) return;
    }
  }
  /* the ground with nothing moving: the field for the coming ball (phase, plan, the striker's hand) */
  function idle(box, n) {
    token++;
    if (n.fmt) fmtNow = n.fmt;
    const e = {innings: 0, over: 0, ball: 0, n: 0, batter_id: '', phase: n.phase || 'powerplay', plan: n.plan || 5,
      hand: n.hand || 'right', bowl_type: n.bowl_type || 'pace', bowler: n.bowler || '', batter: n.batter || '', runs: 0};
    const s = plan(e), d = build(box, e, s);
    d.ball.setAttribute('visibility', 'hidden'); d.trail.setAttribute('d', '');
    d.foot.textContent = n.foot || '';
    box.querySelector('.hl-strip').style.visibility = 'hidden';
  }
  function stop() { token++; }
  const OPTIONS = [['off', 'Off'], ['key', 'Wickets and boundaries'], ['all', 'Every ball']];
  function selectHTML() {
    const v = level();
    return `<label class="hl-level">Highlights <select id="hl-level">${OPTIONS.map(([k, t]) =>
      `<option value="${k}" ${k === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  }
  /* the same choice as a segmented control (the More sheet) */
  function segHTML() {
    const v = level();
    return `<div class="seg hl-seg">${[['all', 'Every ball'], ['key', 'Wickets &amp; boundaries'], ['off', 'Off']].map(([k, t]) =>
      `<button data-h="${k}" class="${k === v ? 'on' : ''}">${t}</button>`).join('')}</div>`;
  }
  return {FIELDS, POS, keepRules, fieldFor, play, stop, plan, level, setLevel, selectHTML, segHTML, idle, watch};
})();
