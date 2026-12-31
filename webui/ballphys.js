/* Ball physics for the 3D batting view (webui/bat3d.js, docs/physics_play_research.md). No graphics here.
   Presentation only: the engine (engine/ballmodel.py) decides what happens to each ball; this works out a flight
   that looks right for it, and the delivery the person faces.

   World, in metres: y up; the striker's stumps at the origin, the bowler's at z = -20.12 (the ball comes towards
   +z); +x is the right of the screen for a camera behind the striker, so the off side of a right-hander. A field
   angle is in degrees from straight back past the bowler, positive towards the batter's off side.

   Flight: gravity, drag ½ρC_D A v², a sideways swing force ½ρC_S A v² (C_S signed: + moves the ball to +x) and,
   for a spinning ball, the Magnus force ½ρC_L A v² along ω × v, fixed 2 ms steps (a bounce is put at the
   moment the ball reaches the ground, inside its step, so where it pitches does not hang on the step). Bounce (Cross's grip-or-slide
   model): restitution e for the vertical speed; the bottom of the ball slides on the pitch at the ball's speed
   plus its spin (v + ω × r), and friction either stops that slide (the ball grips and rolls off: it keeps 5/7 of
   its speed if it had no spin) or, when the friction μ(1 + e)v_n is not enough, slows it by that much. The same
   push changes the spin. So side spin turns the ball, topspin hurries it on, backspin holds it back; a seam bowler's
   seam adds a small sideways kick on top.
   Spin ω is in rad/s: ω_x > 0 is topspin (dips in the air), ω_z > 0 turns the ball to -x off the pitch and ω_y > 0
   makes it drift to +x in the air (ω along the flight, z, makes no force: rifle spin).
   Numbers (research doc, section 3): C_D ≈ 0.45 (below the drag crisis), swing C_S up to ~0.3, pitch e ≈ 0.55-0.63
   and friction ≈ 0.35 (fitted to Hawk-Eye bounces). On the outfield the ball rolls and slows by grass friction
   (decel, m/s², per ground: section 9.8).
   Also here: the pitch and the ground for a match (ground), and people running and fielding (runDist, runTime,
   intercept: section 9.8), so the Python twin (engine/ballphys.py) can test them too. */
'use strict';

const BP = (() => {
  const G = 9.81, RHO = 1.2, MASS = 0.16, RADIUS = 0.036, AREA = Math.PI * RADIUS * RADIUS;
  const K_DRAG = 0.5 * RHO * 0.45 * AREA / MASS;  // drag: deceleration = K_DRAG v² (per metre)
  const KS = 0.5 * RHO * AREA / MASS;             // swing: acceleration = KS C_S v²
  const DT = 0.002;
  const PITCH_LEN = 20.12, CREASE = 1.22, STUMP_W = 0.2286, STUMP_H = 0.711;
  const WICKET_H = STUMP_H + 0.0127;                // the top of the bails: no more than 12.7 mm above the stumps (Law 8)
  const ROPE = 65, CENTRE_Z = -PITCH_LEN / 2;     // boundary radius around the middle of the pitch
  const ROLL_DECEL = 2.2;                         // m/s² on the outfield
  const D2R = Math.PI / 180;
  const ALPHA = 0.4;                              // moment of inertia / (m R²): a solid ball
  /* lift coefficient against the spin parameter S = Rω/v. There is little cricket data at bowling spin rates (the
     wind-tunnel work stops at 15 rev/s and finds reverse Magnus at low speed); this is a baseball-shaped curve
     taken about half as strong, so drift and dip stay modest. An assumption, not a fit. */
  const CL = S => 0.8 * S / (1 + 2.5 * S);

  /* integrate from p0 with velocity v0 until stop(state) or maxT; samples every step: {t, p:[x,y,z], v:[...]}.
     opt: cs (swing coefficient), spin ([ω_x, ω_y, ω_z] rad/s), turn (sideways m/s added at the first bounce: the
     seam), e, mu, roll (roll on the ground when the bounces die down), decel (the outfield's rolling friction, m/s²),
     drag (false: none, for a throw aimed as a plain parabola), stop(s). Samples carry the spin as w when there is
     one. every: n keeps only each n-th sample and the last (the same steps are taken; .tb on the list is when it first
     landed): for trying many strokes, where making and dropping thousands of samples was most of the time. */
  function fly(p0, v0, opt = {}) {
    const e = opt.e ?? 0.55, mu = opt.mu ?? 0.35, cs = opt.cs || 0, maxT = opt.maxT ?? 8;
    const KD = opt.drag === false ? 0 : K_DRAG, DEC = opt.decel ?? ROLL_DECEL;
    let p = [...p0], v = [...v0], t = 0, bounces = 0, rolling = false;
    let dt = DT;                                          // shorter for the one step after a bounce (below)
    const w = opt.spin ? [...opt.spin] : null;
    const sample = ev => { const s = {t, p: [...p], v: [...v], ev, bounces}; if (w) s.w = [...w]; return s; };
    // Trial angles in deliver() need just the first impact, never an entire flight.
    const probe = opt.firstBounceOnly;
    const out = probe ? null : [sample(null)], every = opt.every || 1;
    let n = 0, kept = true, landed = null;
    while (t < maxT) {
      const sp = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);      // (Math.hypot is several times slower, and this runs thousands of times a ball)
      if (rolling) {
        const h = Math.sqrt(v[0] * v[0] + v[2] * v[2]);
        if (h < 0.05) { v = [0, 0, 0]; t += dt; out.push(sample('stop')); kept = true; break; }
        const k = Math.max(0, h - (DEC + KD * h * h) * dt) / h;
        v[0] *= k; v[2] *= k;
      } else {
        let mx = 0, my = 0, mz = 0;                       // Magnus: KS C_L v² (ω × v) / (|ω| |v|)
        if (w) {
          const wm = Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
          if (wm > 1 && sp > 1) {
            const k = KS * CL(RADIUS * wm / sp) * sp / wm;
            mx = k * (w[1] * v[2] - w[2] * v[1]); my = k * (w[2] * v[0] - w[0] * v[2]); mz = k * (w[0] * v[1] - w[1] * v[0]);
          }
        }
        v[0] += (-KD * sp * v[0] + (bounces ? 0 : KS * cs * sp * sp) + mx) * dt;
        v[1] += (-KD * sp * v[1] - G + my) * dt;
        v[2] += (-KD * sp * v[2] + mz) * dt;
      }
      let ev = null;
      if (!rolling && p[1] + v[1] * dt < RADIUS && v[1] < 0) {
        // it reaches the ground part way through the step: bounce at that moment and place (the sample is taken
        // there, off the 2 ms grid), then the next step makes up the rest of this one, so the grid is kept
        const f = Math.min(1, Math.max(0, (p[1] - RADIUS) / -(v[1] * dt)));
        p = [p[0] + v[0] * dt * f, RADIUS, p[2] + v[2] * dt * f];
        t += dt * f;
        dt *= 1 - f;
        if (dt < 1e-9) dt = DT;                                // it landed at the end of the step: nothing to make up
        const vn = -v[1], en = bounces ? Math.min(e, 0.45) : e;  // the outfield is softer than the pitch
        v[1] = en * vn;
        // the bottom of the ball slides at v + ω × (0, -R, 0); friction grips it (stops the slide) or slows it
        const ux = v[0] + (w ? RADIUS * w[2] : 0), uz = v[2] - (w ? RADIUS * w[0] : 0), u = Math.hypot(ux, uz);
        if (u > 1e-9) {
          const J = Math.min(mu * (1 + en) * vn, u * ALPHA / (1 + ALPHA));
          const jx = J * ux / u, jz = J * uz / u;
          v[0] -= jx; v[2] -= jz;
          if (w) { w[0] += jz / (ALPHA * RADIUS); w[2] -= jx / (ALPHA * RADIUS); }
        }
        if (!bounces && opt.turn) v[0] += opt.turn;
        bounces++;
        ev = bounces === 1 ? 'bounce' : 'bounce2';
        if (opt.roll !== false && v[1] < 0.8) { rolling = true; v[1] = 0; }
      } else {
        p[0] += v[0] * dt; p[1] += v[1] * dt; p[2] += v[2] * dt;
        t += dt;
        dt = DT;
      }
      if (probe) {
        if (ev) return sample(ev);
        if (p[2] > 3) return null;
        continue;
      }
      if (landed === null && ev === 'bounce') landed = t;
      kept = ++n % every === 0;
      if (!kept && !opt.stop) continue;
      const s = sample(ev);
      if (kept) out.push(s);
      if (opt.stop && opt.stop(s)) break;
    }
    if (!kept) out.push(sample(null));
    if (every > 1) out.tb = landed ?? out[out.length - 1].t;
    return out;
  }

  /* where a sample list is at time t (linear between steps) */
  function at(path, t) {
    if (t <= path[0].t) return path[0];
    const last = path[path.length - 1];
    if (t >= last.t) return last;
    let i = Math.min(path.length - 2, Math.floor(t / DT));
    while (i > 0 && path[i].t > t) i--;
    while (i < path.length - 2 && path[i + 1].t < t) i++;
    const a = path[i], b = path[i + 1], k = (t - a.t) / ((b.t - a.t) || 1);
    return {t, p: a.p.map((x, j) => x + (b.p[j] - x) * k), v: a.v, ev: null};
  }
  /* the first sample where f(s) holds */
  const first = (path, f) => path.find(f) || null;
  /* where the path first gets to z (linear between the samples either side), or null if it never does */
  function crossing(path, z) {
    const i = path.findIndex(s => s.p[2] >= z);
    if (i < 0) return null;
    if (i === 0) return path[0];
    const a = path[i - 1], b = path[i], k = (z - a.p[2]) / ((b.p[2] - a.p[2]) || 1);
    const s = {...b, t: a.t + (b.t - a.t) * k, p: a.p.map((x, j) => x + (b.p[j] - x) * k), ev: null};
    s.p[2] = z;
    return s;
  }

  /* a field angle (degrees, + = off side) as a unit vector on the ground, for a right (1) or left (-1) hander */
  const dir = (a, hand) => [Math.sin(a * D2R) * hand, 0, -Math.cos(a * D2R)];
  // Same frame as engine.ballphys.Oval. Distances are measured from the
  // middle of the pitch, but batting rays start at the actual contact.
  function oval([left,right,straight]=[ROPE,ROPE,ROPE]) {
    const cx=(right-left)/2, rx=(right+left)/2, rz=straight/Math.sqrt(1-(cx/rx)**2);
    const norm=(x,z,inset=0)=>((x-cx)/(rx-inset))**2+((z-CENTRE_Z)/(rz-inset))**2;
    const inside=(p,inset=0)=>norm(p[0],p[2],inset)<1;
    function toRope(p,a,hand=1){
      const ray=dir(a,hand), x=(p[0]-cx)/rx, z=(p[2]-CENTRE_Z)/rz;
      const u=ray[0]/rx, v=ray[2]/rz, b=x*u+z*v, d=u*u+v*v;
      return (Math.sqrt(Math.max(0,b*b+d*(1-x*x-z*z)))-b)/d;
    }
    return {left,right,straight,cx,rx,rz,norm,inside,toRope};
  }
  const standard=oval(), toRope=standard.toRope;

  /* a delivery: release point, speed (m/s), where it pitches (x, z), swing, spin (w) and seam (turn). Aims by
     shooting (drag, swing and spin included): the elevation by bisection (higher pitches further up), then the aim
     sideways, three times. The searches fly only to the bounce; after the first, the elevation is searched near
     the last answer (d.el, d.az: a guess from an earlier aim at nearly the same spot), falling back to the whole
     range if the answer is not inside. Returns el and az too. */
  function deliver(d) {
    const p0 = [d.relX, d.relY, -PITCH_LEN + CREASE + 0.5];
    const opt = (stop) => ({cs: d.cs, spin: d.w, turn: d.turn, e: d.e, mu: d.mu, roll: false, stop});
    const vel = (el, az) => [d.speed * Math.cos(el) * Math.sin(az), d.speed * Math.sin(el), d.speed * Math.cos(el) * Math.cos(az)];
    const run = (el, az) => fly(p0, vel(el, az), opt(s => s.p[2] > 3 || s.bounces >= 2));
    const trial = {...opt(null), firstBounceOnly: true};
    const toBounce = (el, az) => fly(p0, vel(el, az), trial);
    const search = (az, lo, hi, n) => {
      let el = 0, b = null;
      for (let i = 0; i < n; i++) {
        el = (lo + hi) / 2;
        b = toBounce(el, az);
        if (!b || b.p[2] > d.pitchZ) hi = el; else lo = el;
      }
      return {el, b, lo, hi};
    };
    let az = d.az ?? Math.atan2(d.pitchX - p0[0], d.pitchZ - p0[2]), el = d.el ?? 0;
    for (let k = 0; k < 3; k++) {
      let r = null;
      if (k > 0 || d.el !== undefined) {
        r = search(az, el - 0.03, el + 0.03, 16);
        if (Math.abs(r.el - (el - 0.03)) < 1e-4 || Math.abs(r.el - (el + 0.03)) < 1e-4) r = null;   // not bracketed
      }
      if (!r) r = search(az, -0.6, 0.35, 24);
      el = r.el;
      if (!r.b) break;
      az += (d.pitchX - r.b.p[0]) / (Math.abs(r.b.p[2] - p0[2]) || 1);
    }
    const path = run(el, az);
    const bounce = first(path, s => s.ev === 'bounce');
    const stumps = crossing(path, 0);
    const hits = !!(stumps && Math.abs(stumps.p[0]) < STUMP_W / 2 + RADIUS && stumps.p[1] < WICKET_H + RADIUS);
    return {path, p0, bounce, stumps, hits, el, az};
  }

  /* the launch speed (bisection) for a shot from p0 at field angle a and elevation el (degrees) so that `reach`
     (a function of the path) comes out at `want` metres */
  function solve(p0, a, hand, elDeg, want, reach, opt = {}) {
    let lo = 2, hi = 60, best = null;
    const u = dir(a, hand), el = elDeg * D2R;
    for (let i = 0; i < 22; i++) {
      const s = (lo + hi) / 2;
      const v0 = [u[0] * s * Math.cos(el), s * Math.sin(el), u[2] * s * Math.cos(el)];
      const path = fly(p0, v0, {e: 0.4, mu: 0.4, ...opt});
      const r = reach(path);
      best = {path, speed: s};
      if (r < want) lo = s; else hi = s;
    }
    return best;
  }
  const flat = (p, q) => Math.hypot(p[0] - q[0], p[2] - q[2]);
  /* a hit along the ground that would stop `dist` metres away (o: more fly options, such as the outfield's decel) */
  const groundShot = (p0, a, hand, dist, elDeg = 4, o = {}) =>
    solve(p0, a, hand, elDeg, dist, path => flat(path[path.length - 1].p, p0), {maxT: 12, ...o});
  /* a hit in the air that first comes down (to height h) `dist` metres away */
  const airShot = (p0, a, hand, dist, elDeg = 32, h = RADIUS, o = {}) =>
    solve(p0, a, hand, elDeg, dist, path => {
      const top = path.reduce((m, s, i) => (s.p[1] > path[m].p[1] ? i : m), 0);
      const land = path.slice(top).find(s => s.p[1] <= h) || path[path.length - 1];
      return flat(land.p, p0);
    }, {maxT: 10, ...o});

  /* Swing for a pace delivery (research doc, section 9). The size |C_S| comes from Test ball tracking, by the
     ball's age in overs: first over |C_S| < 0.1 for 44% of balls, 0.1-0.3 for 41%, over 0.3 for 15%; 40-80 overs
     old 53%, 43%, 4%; blended in between (k = 0 new, 1 old at 50 overs). Then the speed: conventional swing below a critical
     speed, reverse above it, and the switch is sudden (within about 5% of the speed; Grimshaw et al. 2024). A new
     ball needs about 85-100 mph to reverse (here 43 m/s, about 155 km/h: the top of the range, as new white balls
     swing conventionally even from the quickest bowlers); a worn one much less (32 m/s); reverse
     grows from a third of the conventional size on a new ball to 0.8 on an old one. wear scales how fast the ball
     ages (a dry, abrasive square wears it sooner). way: +1 for a seam set to swing towards +x conventionally.
     r: a random function giving numbers in [0, 1). Returns {cs, size, reverse (0-1), k}. */
  function swing(r, speed, age, way, wear = 1) {
    const k = Math.min(1, Math.max(0, Math.pow(Math.max(0, age) / 50, 1.5) * wear));
    const p0 = 0.44 + 0.09 * k, p1 = 0.41 + 0.02 * k;
    const u = r();
    const size = u < p0 ? 0.1 * r() : u < p0 + p1 ? 0.1 + 0.2 * r() : 0.3 + 0.15 * r();
    const vc = 43 - 11 * k + (r() - 0.5) * 2;               // balls differ a little
    const x = Math.min(1, Math.max(0, ((speed - vc) / (0.025 * vc) + 1) / 2));
    const rev = x * x * (3 - 2 * x);                        // 0 conventional, 1 reverse (a smooth step 5% wide)
    const f = 1 - rev * (1 + (0.33 + 0.47 * k));
    return {cs: way * size * f, size, reverse: rev, k};
  }

  /* ---- the pitch and the ground (research doc, 9.8) ----
     A pitch's character, as multipliers on the bounce's e and μ (pace and spin alike), on the seam's sideways kick,
     and the spread of e from ball to ball (sd, log scale, before wear). A dry pitch grips: friction is about 30%
     higher on thin grass than on dense (ECB pitch research); dry, compact pitches are quicker than damp ones
     (Howard). The sizes are set by hand, not fitted. */
  const PITCHES = {
    good: {e: 1, mu: 1, seam: 1, sd: 0.03, word: 'good, even'},
    flat: {e: 1, mu: 0.92, seam: 0.6, sd: 0.02, word: 'flat, true'},
    hard: {e: 1.08, mu: 0.95, seam: 1.1, sd: 0.035, word: 'hard, bouncy'},
    green: {e: 0.97, mu: 0.88, seam: 1.6, sd: 0.045, word: 'green, seaming'},
    dry: {e: 0.95, mu: 1.15, seam: 0.8, sd: 0.05, word: 'dry, turning'},
    slow: {e: 0.9, mu: 1.08, seam: 0.8, sd: 0.04, word: 'slow, low'},
  };
  /* The match's pitch and outfield from the engine's conditions (the question's state.ground: venue and day's
     factors and spin's edge), read the way the engine words them in its match report (engine/conditions.py:
     pitch_report, spin_report), so the look and the numbers agree. Without them (an older server) the pitch is
     drawn from u1. The outfield: a high-scoring ground is a fast one (decel 2.2 / runs factor³, 1.5-3.2 m/s²);
     an unknown ground draws it from u2. u1, u2: numbers in [0, 1) seeded by the venue. */
  function ground(c, u1, u2) {
    let kind = 'good';
    if (c && Object.prototype.hasOwnProperty.call(PITCHES,c.pitch_kind)) kind = c.pitch_kind;
    else if (c && c.pitch_runs != null) {
      const cr = (c.venue_runs ?? 1) * c.pitch_runs, cw = (c.venue_wkt ?? 1) * (c.pitch_wkt ?? 1);
      const s = c.spin_edge || {runs: 0, wkt: 0};
      if (s.wkt > 0.2 || s.wkt - s.runs > 0.25) kind = 'dry';                                // "it turned"
      else if (s.wkt < -0.2 || s.wkt - s.runs < -0.25) kind = cw >= 1 ? 'green' : 'hard';   // "it helped the seamers"
      else if (cr > 1.04) kind = 'flat';                                                    // a (good) batting pitch
      else if (cr < 0.92 && cw > 1.05) kind = 'green';                                      // difficult for batting
      else if (cr < 0.96) kind = 'slow';                                                    // slow, low-scoring
      else if (cw > 1.06) kind = 'hard';                                                    // lively
    } else {
      let x = u1;
      for (const [k, w] of [['good', 0.4], ['flat', 0.2], ['hard', 0.12], ['green', 0.1], ['dry', 0.12], ['slow', 0.06]]) {
        if (x < w) { kind = k; break; }
        x -= w;
      }
    }
    const vr = c && c.venue_known && c.venue_runs ? c.venue_runs : null;
    const decel = vr ? Math.min(3.2, Math.max(1.5, ROLL_DECEL * Math.pow(vr, -3))) : 1.7 + 1.1 * u2;
    return {kind, ...PITCHES[kind], decel, outfield: decel < 1.9 ? 'fast' : decel > 2.6 ? 'slow' : 'average'};
  }
  /* one ball on that pitch, worn by wear (0 new, 1 a fifth-day pitch): bounce varies more (up to about ±22% on a worn
     pitch: Howard) and it grips more, a dry one most. z: a standard normal number for this ball. */
  function pitchBall(g, wear, z) {
    const sd = g.sd + 0.06 * wear;
    return {e: g.e * Math.exp(Math.max(-2.5, Math.min(2.5, z)) * sd),
      mu: g.mu * (1 + (g.kind === 'dry' ? 0.25 : 0.12) * wear), seam: g.seam};
  }

  /* ---- people running (research doc, 9.8) ----
     From a standing start the speed rises as v(t) = vmax (1 - e^(-t/τ)) after a reaction time. Fielders: τ 0.45 s,
     vmax about 7.4 m/s: 5 m in 1.07 s and 10 m in 1.87 s (Lockie et al. 2014, cricketers' sprints). Batters with
     pads and a bat: vmax 6.6 m/s, τ 0.55 s, a run of 17.68 m in 3.2 s (elite singles take 3.1-3.5 s). The reaction
     time (0.2-0.3 s) is a guess: no cricket figure was found. */
  const FIELDER = {react: 0.25, vmax: 7.4, tau: 0.45, reach: 0.8, dive: 2.0};
  const BATTER = {react: 0, vmax: 6.6, tau: 0.55};
  const runDist = (t, f) => {
    const s = t - (f.react || 0);
    return s <= 0 ? 0 : f.vmax * (s - f.tau * (1 - Math.exp(-s / f.tau)));
  };
  function runTime(d, f) {
    let lo = f.react || 0, hi = lo + d / f.vmax + f.tau + 1;
    if (d <= 0) return lo;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (runDist(m, f) < d) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }
  const inField = (p,field=standard) => field.inside(p,.3);
  /* Where a fielder f (x, z, react, vmax, tau, reach, dive) first gets to a ball on `path` (t from the hit): the
     first sample, at or below height h, that he can reach standing (within reach of where he has run to), or
     diving (within dive) when that is a quarter of a second sooner. Only inside the rope; a ball that has stopped
     is reached when he gets there. Every step-th sample; none after tMax (someone else has it by then). Returns {t, i, p, v, d, dive} or null. */
  function intercept(path, f, opt = {}) {
    const h = opt.h ?? 1.0, step = opt.step || 5, reach = f.reach ?? 0.8, dv = f.dive ?? 2.0, tMax = opt.tMax ?? Infinity;
    let stand = null, dive = null, last = null;
    for (let i = 0; i < path.length; i += step) {
      const s = path[i];
      if (s.t > tMax) { last = null; break; }
      if (!inField(s.p,opt.field)) { last = null; break; }
      last = s;
      if (s.p[1] > h) continue;
      const dx = s.p[0] - f.x, dz = s.p[2] - f.z, d = Math.sqrt(dx * dx + dz * dz), r = runDist(s.t, f);
      if (!dive && r >= d - dv) dive = {t: s.t, i, p: s.p, v: s.v, d};
      if (r >= d - reach) { stand = {t: s.t, i, p: s.p, v: s.v, d}; break; }
    }
    const end = path[path.length - 1];
    if (!stand && last && end.ev === 'stop' && inField(end.p,opt.field) && end.t <= tMax) {
      const d = Math.hypot(end.p[0] - f.x, end.p[2] - f.z);
      stand = {t: Math.max(end.t, runTime(d - reach, f)), i: path.length - 1, p: end.p, v: end.v, d};
    }
    if (dive && (!stand || dive.t < stand.t - 0.25)) return {...dive, dive: true};
    return stand ? {...stand, dive: false} : null;
  }

  return {fly, at, first, dir, oval, standard, toRope, deliver, groundShot, airShot, flat, swing, ground, pitchBall, PITCHES,
    runDist, runTime, intercept, inField, FIELDER, BATTER,
    crossing, PITCH_LEN, CREASE, STUMP_W, STUMP_H, WICKET_H, ROPE, CENTRE_Z, RADIUS, DT, ROLL_DECEL};
})();
