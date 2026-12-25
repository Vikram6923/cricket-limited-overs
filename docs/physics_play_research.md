# Playing the ball yourself (swipe / mouse): research (2026-12-06)

Status: **design B chosen, a first version built in Three.js 3D, batting only** (2026-12-06). Section 8 is the
build log; sections 1-7 are the research as written before it; section 9 is a second round of research and the
plan for improving the physics.

The question: the simulation is good; can people *play* a ball (bat or bowl with a swipe, the mouse or keys)
instead of only setting the bars? What physics would that need, and is there open-source code to use?

## 1. Short answer

- **You do not need a general physics engine for the ball.** A cricket ball in flight is one point mass with
  drag, a sideways swing force and spin, then one bounce off the pitch. That is ~150 lines of our own code at a
  fixed 2 ms step, with published numbers (section 3). General engines (Rapier, cannon-es, Jolt, Havok) are made
  for stacks of colliding boxes; they do not model swing or seam, and the fast, small ball against a thin bat is
  exactly the case they handle worst (tunnelling, needing continuous collision detection).
- **Keep the calibrated engine as the judge.** Let the swipe decide *how well the ball was played*, turn that into
  multipliers the ball model already takes (the same route as the bars, `Situation.with_aggression`), let
  `BallModel` roll the outcome, then let the physics *show* it. That keeps 1,500-match calibration, seeds,
  replays and multiplayer. If physics decides the runs instead, every rating stops mattering except through the
  timing window, and scores stop looking like real cricket.
- **The costly part is not physics, it is drawing people.** A 3D view needs batters, bowlers and fielders that
  move. That is why section 7 of `match_play_design.md` chose a 2D tracker. Two cheap ways round it are in
  section 4.
- **No open-source cricket game is worth building on.** The best code found is small, recent, and either has no
  licence or a licence that forbids reuse (section 5). Three.js (MIT) for drawing plus our own ball physics is
  the practical stack.
- **A data find on the way:** a public CSV of Hawk-Eye tracking (ball speed, where it pitched, where it passed the
  stumps, and *where the shot went*) for Tests, ODIs and the IPL to about 2021. It could replace the invented
  lengths and shot directions in `highlight.js`. It has no licence; the data belongs to Hawk-Eye and the ICC
  (section 5).

## 2. Three ways to do it

| | A. Physics decides | B. Engine decides, input tilts, physics shows | C. Geometry decides contact, engine decides runs |
|---|---|---|---|
| What the swipe does | swings a bat; the ball goes where the collision sends it; fielders catch or not | gives a "shot quality" (timing, direction against the line, loft against the length) that moves the outcome odds | the bat goes where the swipe says; the real ball path decides middle / edge / miss; runs off a middle and catches off an edge come from the engine |
| Calibration | lost; needs a new fielding and running model | kept: an average player at "5 bars" gets the real rates | mostly kept (edges and misses become skill; runs stay calibrated) |
| Ratings matter by | timing window only | the engine's indices, as now, plus skill | both |
| Replays, seeds, two players | hard (floating point, frame rate) | as now: the input is one more number in the log | input plus seed; fine |
| Work | largest | smallest | medium |
| Like | arcade apps (Cricket Red, Smash games) | Cricket Captain with a button | `swing-lab`'s challenge mode (section 5) |

**Recommendation: B first, built so it can grow into C.** B is a weekend-to-two-weeks job on top of what exists;
C adds the "I nicked it because I was late" feeling that makes batting games fun.

### How B would plug in

1. Before the ball, the server already knows the bowler, the batter, the phase and the bars. It also picks (seeded)
   the **delivery**: line, length, pace, swing, from the bowler's type (later: from Hawk-Eye, section 5).
2. The page bowls that delivery with the ball physics, so the person sees it coming and can read the length.
3. The person swipes (or drags with the mouse, or arrow + space). We measure: **timing error** (ms from ideal
   contact), **direction** (swipe angle against where the ball is: driving a short ball wide of off is bad),
   **loft** (swipe length or speed: short = along the ground, long = in the air, as Cricket Red does).
4. Those become a **shot quality** q and an **intent** (attack / defend, ground / air). q maps to multipliers on
   W, 4, 6, dot, runs, exactly as the bars do, fitted so an average human player reproduces the 5-bar rates and
   a perfect one is roughly a 9-bar batter who gets out less. Intent replaces the bars for that ball.
5. `BallModel.delivery` rolls the outcome as now (no change to the dice; tested to replay the same).
6. The physics **solves backwards** for the ball's path to show that outcome: a four is hit at a gap to the rope,
   a catch goes to the fielder, bowled hits the stumps. The engine decides; the animation fits it.

Network: a ball takes ~0.4-0.9 s from hand to bat. The server can send that ball's outcome *table* (the
probabilities for each q band) with the delivery, so the page resolves the shot instantly and posts back the
input; the server re-rolls from the same seed and input to check it (needed for two-player games anyway).

Bowling works the same way the other round: pick a spot on the pitch (a marker), then a timing or accuracy meter
for the release; the scatter around the spot is the skill, and line and length feed the bowling side of the
multipliers.

## 3. Ball physics: what the model needs, with numbers

All of this is a fixed-step integrator (2 ms, RK4 or semi-implicit Euler), runs in the page, and can have a
Python twin for tests.

| Piece | Model | Typical values | Source |
|---|---|---|---|
| Mass, size | 156-163 g, 71-72 mm diameter (men's) | — | Laws of Cricket |
| Drag | F = ½ρC_D A v² | C_D ≈ 0.5 below the drag crisis, 0.25-0.3 above; some models use a constant 0.45-0.62 | Achenbach 1974, Mehta 2005 via swing-lab; IAS Sadhana paper; MATLAB model |
| Swing | side force coefficient by seam angle and speed | peak C_S ≈ 0.3 near 108 km/h, new ball, 20° seam; reverse above ~140 km/h; reverse weaker (0.1-0.2) | Bentley et al. 1982, Mehta 2005 |
| Spin (drift, dip) | Magnus force | Nathan's baseball fit is the usual stand-in | swing-lab |
| Bounce | vertical coefficient of restitution + Coulomb friction (fast balls slide, slow ones grip) | e ≈ 0.5-0.7; one fit to 6,420 Hawk-Eye balls gives 0.631 with friction ≈ 0.35 | Cross (Sydney); grip-lab |
| Seam off the pitch | more friction across the seam than along it | estimate | swing-lab |
| Bat on ball | 1-D momentum + "apparent COR" of the bat; swing speed matters more than ball speed (10% faster swing ≈ 7.5% faster ball) | ACOR from pendulum tests | Cross; Manchester and UTS sweet-spot papers |
| Pitch "character" | restitution, friction, deformation | — | Carré, James et al., *Predicting the playing character of cricket pitches* |

For B we only need flight and bounce to *look* right, because the engine decides. For C the bat contact needs a
proper sweet spot and edge model (distance from the middle of the bat at contact).

What a general engine would add, and when: flying stumps and bails, a ball rolling into the rope, a fielder's
dive. All of these can be scripted. If we ever want them simulated, **cannon-es** (MIT, ~75 KB gzipped, plain
JS) is enough for stumps and bails; **Rapier** (Apache-2.0, the strongest web engine, deterministic builds, CCD)
costs ~1.65 MB gzipped in its single-file build, which is a lot for a phone page that works offline.

## 4. Drawing it

| Option | Cost | Fits the project? |
|---|---|---|
| **Keep the 2D SVG and add a batter's-eye strip.** The ball comes down the strip towards the person (getting bigger), pitches, and they swipe. Top-down field shows where it went (exists). | smallest | yes: no new library, phone-first, offline |
| **2D side-on canvas** (Stick Cricket's look): stick or flat figures, the ball's arc and bounce visible | small | yes |
| **3D with Three.js** (MIT, vendored like `swing-lab` does, no build step): broadcast camera behind the bowler, ball, pitch, stumps; figures as simple shapes or a CC0 mesh posed by code | medium to large (the people) | yes, ~130 KB gzipped for the core module plus the code; works offline if vendored |
| Unity or Godot game | large | no: a second codebase and language, big web downloads, the Python engine would have to be ported or called over the network |

Three.js is the clear choice if we go 3D: MIT, maintained (pushed 2026-12-05), ~120k stars, no build needed with
an import map. Babylon.js (Apache-2.0) is also good but much bigger and built round Havok. PlayCanvas and Phaser
are full game frameworks we would be fighting against the existing page.

`swing-lab` shows the 3D people problem can be solved without motion capture: an IK pose solver with a footstep
model, on a CC0 MakeHuman body. That is weeks of work, not days.

## 5. Code and data found

**Engines (all maintained, permissive):**

| Library | Licence | Size (gzipped, measured) | Use |
|---|---|---|---|
| three.js 0.187 | MIT | `three.module.js` 129 KB + `three.core.js` 290 KB unminified (less minified) | drawing in 3D |
| cannon-es 0.20 | MIT | 75 KB | stumps, bails, if simulated |
| Rapier 0.21 (`rapier3d-compat`) | Apache-2.0 | 1.65 MB | full rigid-body physics; overkill here |
| JoltPhysics.js | MIT | large (WASM) | big simulations; overkill |
| matter-js, planck.js | MIT | small | 2D engines; not needed for one ball |

**Cricket projects on GitHub** (searched by name, physics, Three.js, Unity, Godot). None is a base to build on:

| Repo | What | Licence | Verdict |
|---|---|---|---|
| [dipendave/swing-lab](https://github.com/dipendave/swing-lab) | Three.js swing simulator: boundary-layer aerodynamics, bounce with friction, a batter who commits 0.22 s before contact, edges decided by geometry, runs and catches by tables. Vendored Three.js, no build. Closest to what we want. | **none** (all rights reserved) | read for ideas and its calibration targets; do not copy code |
| [ShantanuTaro/grip-lab](https://github.com/ShantanuTaro/grip-lab) | 3D delivery viewer; bounce fitted to Hawk-Eye from 214 Tests (e = 0.631) | PolyForm Strict (no reuse) | numbers only, with credit |
| [cincoutprabu/PitchView](https://github.com/cincoutprabu/PitchView) | old Three.js bowling sim with Physijs | MIT | too old (Physijs is dead) |
| [Dwitee/mobile-cricket](https://github.com/Dwitee/mobile-cricket) | Unity C# bat and ball physics | MIT | Unity, last change 2020 |
| [edwin336/cricket-ball-flight-matlab](https://github.com/edwin336/cricket-ball-flight-matlab) | MATLAB flight to bounce: drag, swing, seam angle | MIT | equations are reusable |
| [msk4862/stick-ckricket-2d](https://github.com/msk4862/stick-ckricket-2d) | Unity 2D stick cricket | GPL-3.0 | GPL, Unity |

**Data:** [alittlefitness/HawkeyeStats](https://github.com/alittlefitness/HawkeyeStats): CSVs (men's Tests 68 MB,
ODIs 56 MB, IPL 20 MB, plus women's) tidied from the ICC match-centre feed. Per ball: speed, PitchX/Y (where it
bounced), StumpsX/Y (where it passed the stumps), FieldX/Y (where the shot went, in some matches). No licence; the
tracking belongs to Hawk-Eye and the ICC. It could give: real length and line mixes by bowler type and era, real
shot directions by run value (a wagon wheel for `highlight.js`), and the delivery picker in section 2. Safe way to
use it, as grip-lab does: fit small aggregate tables from it locally, ship only the tables, credit the source, and
never ship the raw CSV. Worth asking the user before relying on it, as with any data source in the README's
credits section.

## 6. Input: what other games do, and what to copy

- **Real Cricket Swipe** (2025): swipe direction and timing decide the shot; a joystick option too; claims 650+
  shots including LOFT and SPECIAL.
- **World Cricket Championship**: a UX review says swipe batting (direction *and* timing in one gesture, while
  also thinking about strategy) overloads players, and the bowling controls overwhelm them.
- **Cricket Red**: short swipe = along the ground, long swipe = over the top.
- **Boundary Bashers**: a slider moves the batter, then a swipe in one of three directions.
- **Pitch Perfect Cricket**: hit inside a glowing timing zone.
- **Cricket All Stars**: tap a direction; the game plays the stroke from timing and the line.
- **EA Cricket 07**: two sticks for foot, shot, direction, power and timing.
- **MLB The Show** splits *where* (a cursor over the plate) from *when* (timing), and lets players choose an
  interface that only needs one of them. Guessing the pitch type right widens both windows.

What to copy:
- **One gesture, one decision at first.** Timing plus direction in a swipe; loft from swipe length. Keep foot and
  shot type automatic (from the length), with an "advanced" setting later.
- **Several interfaces**, like MLB The Show: *Tap* (timing only, direction automatic), *Swipe* (timing and
  direction), *Advanced* (adds loft and foot). Mouse drag and keyboard (arrow + space) use the same code via
  Pointer Events.
- **Ratings set the window.** A better batter gets a wider timing window; a faster bowler leaves less time; a
  good spinner's turn shifts the ideal direction. So a great player is still easier to play well with.
- **Calibrate the device delay.** Phones add touch-to-screen delay that varies by device (Chrome says touch input
  arrives at 60-120 Hz; one report of ~300 ms on a phone). Rhythm games fix this with a one-off "tap on the beat"
  screen that measures each device's offset; we should do the same, and judge timing against the animation clock,
  not `setTimeout`.
- **Fit into Key moments.** Only the balls the person plays are swiped; the rest simulate as now.

## 7. Decisions for the user

1. **Which design?** A (physics decides), **B (engine decides, recommended)**, or C (geometry decides contact).
2. **2D or 3D?** The batter's-eye strip in the existing SVG (fast), a side-on canvas, or Three.js 3D (weeks, most
   of it the people).
3. **Batting only first, or bowling too?**
4. **Use the HawkeyeStats data** (aggregate tables only, credited)? It is the only open source of line, length
   and shot direction found.

## 8. Build log: the first version (2026-12-06)

Decided: **B, Three.js 3D, batting first.** HawkeyeStats data not used (deliveries are drawn by rules).

**Engine** (`engine/situation.py`, `engine/match.py`). An answer may carry `shot: {intent, q, angle}`. `shot_of`
checks it (intent one of leave, block, ground, loft; q clamped to [-1, 1]; angle wrapped to ±180°). It lasts one
ball and only counts for the batting side. The intent sets that ball's bars (`SHOT_BARS`: leave 1, block 2,
ground 5, loft 8) through the fitted aggression dials; then `Situation.with_shot` multiplies wickets by
e^(-0.9 q), fours and sixes by e^(0.6 q), runs by e^(0.3 q) and dots by e^(-0.35 q). The random stream is
untouched, so ground with q = 0 is the calibrated engine ball for ball (`tests/test_shots.py` checks this for T20
and ODI, and that over 40 T20 innings q = +1 scores faster and loses fewer wickets than q = -1). Logged balls
carry the shot. The question's batter gains `hand`.

**Ball physics** (`webui/ballphys.js`, no graphics). Section 3's model: drag C_D 0.45, signed swing C_S, 2 ms
steps; bounce with restitution and Coulomb friction capped at rolling (5/7), plus a sideways kick at the first
bounce for spin or seam; rolling on the outfield at 2.2 m/s²; a 65 m rope round the middle of the pitch.
`deliver` aims a delivery at a pitching point by shooting (bisection on elevation, then three sideways
corrections). `groundShot` / `airShot` find the launch speed that stops, or first lands, at a given distance.
Checked: a 137 km/h ball reaches the stumps in 0.55 s, an 83 km/h spinner in 0.89 s.
Later: a bounce is put at the moment the ball reaches the ground inside its step, and where it passes the
stumps is found between two steps, so neither hangs on the step (they moved by up to 8 cm before; a step ten
times finer now agrees to 3 mm). An outfield bounce's friction goes with its softer restitution (at most 0.45).
The wicket is the stumps to the top of the bails (12.7 mm above them, `WICKET_H`) for both bowled and tracking.

**The view** (`webui/bat3d.js`, three.js r187 vendored in `webui/vendor/three/`, loaded only when the mode is
on). A ground, pitch, stumps, sight screen and stand; the batter, non-striker, umpire, bowler, keeper and the
fielders of the 2D field plan as simple figures. Each delivery is drawn from a seed (match, innings, ball): length
by phase and bowler kind, speed by kind, swing in the powerplay, turn by spin type (a googly sometimes), wide
yorkers at the death.

**Input and timing.** Pointer events with `event.timeStamp`: a drag of 22 px or more is a shot in that direction
(up the screen = straight), a tap is a block, no touch is a leave. Keys: ←, ↑, → hit, Space blocks, L or Shift
lofts. Contact is 80 ms after the swipe; the error is measured against the moment the ball reaches the hitting
point. The window is 75 ms, times 0.85-1.15 by how settled the batter is, times 0.8-1.25 by the batter's strike
rate against par (square root), and times 1.25 against spin. A per-browser timing offset (±150 ms) fixes screen lag.

**Quality** (`judge`). Leave: -1 if it would hit the stumps, else +0.2. Block: 0.8 × timing - 0.1. A shot:
0.65 × timing + 0.35 × direction - 0.25, where direction scores the angle against the natural one for that line
and length (35° free, nothing beyond 90°); lofting a yorker costs 0.35.

**Showing the answer.** At contact the view drops to slow motion until the engine's answer arrives (it comes back
through the usual polling, 120-400 ms). Then each outcome gets a flight: bowled (or an inside edge on), lbw,
stumped, caught by the keeper, the bowler or the fielder nearest the shot (deep for a loft), six over the rope, a
four through the nearest gap, runs and byes with a fielder's stop and throw and the batters running, run out,
wide, no-ball, hit wicket, and dots (left, beaten, defended). A label and chips for length, timing, line and shot
quality follow, then the next ball.

**Graphics, second pass.** Physically based materials under ACES tone mapping; a low sun that casts real shadows
(2048 map) over the 44 m round the pitch, blob shadows beyond it; procedural textures (mown outfield with a paler
square, a pitch with grain, cracks and the scuffed guard and landing areas, a sky with clouds, spectators with
steps between sections, made-up board panels, a seamed white ball that rolls in flight); a two-tier bowl with a
roof, four floodlight towers and haze. People have shaped torsos, thighs and shins, shoes, gloves, pads with knee
rolls, helmets with grilles, caps and the umpire's hat; the bat is an extruded blade with shoulders and toe.
Geometries and materials are shared, so rebuilding the people each ball allocates nothing new. *Sharp graphics*
(under *?*) turns the shadows and the 2x resolution off on a slow device: on the test laptop a frame took about
4.7 ms Sharp and 2.2 ms Fast. Fixed: every ball left its bat in the scene in its last pose (the bat was added per
ball and never taken out), so old swings piled up on screen.

**Not yet / known gaps.**
- Wides and no-balls were decided after the swipe, so the ball was not drawn wide. (Wides are drawn since 9.12; no-balls still are not.)
- The last ball of a single match may not animate: the match ends before another question arrives.
- A leave (bars 1) can still bring runs; it is shown as a shot.
- The slopes and the centre of q (0.25) are guesses; they should be fitted to how people actually play.
- Not in Tests, not with two players; batting only (bowling would set the delivery and its line).
- Debug: `?debug` in the URL exposes `bat3dPause`, `bat3dStep(ms)` and `bat3dPlay(intent, angle)`.

## 9. Improving the physics: research, round two, and a plan (2026-12-06)

The question: the first version works and looks good; what would make the ball, the bat and the field behave
more like cricket, and in what order? This is a plan to work through over several sessions, not one change.

### 9.1 What the current model gets right, and wrong (measured with `ballphys.js` against the sources)

| Check | Ours | Real | Verdict |
|---|---|---|---|
| Time to the stumps, 139 km/h ball, good length | 0.54 s | ~0.5-0.55 s | good |
| Speed kept in the air, release to the bounce | 93% | — | plausible |
| Speed kept through the bounce (pace) | 87% | 85-92.5%, mean 88% (English turf, 2005 study) | good |
| Bounce height at the stumps, good length | 0.69 m | stumps 0.71 m; Bumrah's arrive ~5 cm above the average pacer's | good |
| Swing for C_S 0.3 at 85 mph | 36 cm over 12.4 m (= 53 cm over 15 m) | 52 cm over 15 m (Grimshaw et al. 2024 worked example) | **the force law matches** |
| How much balls swing | new ball C_S 0.03-0.15, else 0-0.07 | Test tracking, first over (6,982 balls): \|C_S\| < 0.1 for 44%, 0.1-0.3 for 41%, > 0.3 for 15%; old ball (40-80 overs): 53%, 43%, 4% | **2-3x too little** |
| Swing against speed | same at every speed | conventional swing (C_S 0.25-0.35) up to a critical speed; above it a sudden switch to reverse, about a third as strong (new ball, around 85-100 mph); an old ball switches lower, and a ball worn on both sides reverses at -0.1 to -0.3 | missing |
| Spin | a fixed sideways kick at the bounce | measured spin rates 27-39 rev/s (1,600-2,300 rpm); Magnus drift is small (~1 cm at 1,400 rpm without wind) but dip changes the length; the turn depends on spin, the pitch's friction and how the ball grips or slides | crude |
| Backspin and topspin off the pitch | none | backspin cuts forward speed more than vertical: skid and lower, flatter bounce (the "tennis ball" effect behind Bumrah's skid); topspin kicks up | missing |
| Pitch | one pitch everywhere | bounce height varies up to 22.8% on a worn pitch (Howard, Cambridge); hard, green and dusty pitches differ in restitution and friction | missing |
| Outfield | 2.2 m/s² everywhere | fast and slow outfields differ a lot (grass length 15 mm vs longer); no published coefficient found | missing |
| Seam movement | ±0.45 m/s at the bounce | Bumrah has a higher share of balls seaming more than 0.5° than other quicks | about right |

So flight, drag, bounce and timing are already right. The gaps are in **what varies**: swing by speed and ball
age, spin as spin, the pitch, the outfield.

### 9.2 What was found this round

- **Swing** (Grimshaw, Briggs and Atkins, *Flow* 2024, the newest review; Mehta 1983/2000/2005).
  - The swing force is ½ρ C_S A v². Treating C_S as constant over the flight fits ball-tracking data, so
    "late swing" is just the sideways drift growing with the square of time, which we already get.
  - C_S depends on Reynolds number (speed), seam angle (peak near 20°; 15° gives 0.36 and 30° gives 0.31 in one
    test), the ball's wear and how steady the seam stays. A wobbling seam swings less, which is why most balls
    swing a little and few swing a lot.
  - The switch to reverse is sudden (within 5% of speed). A new ball needs about 85-100 mph to reverse; an old
    ball needs less, and it reverses harder.
  - Mehta's rule of thumb for the most swing: released at 15-30 m/s, seam at 20°, about 11 rev/s backspin.
- **Spin.** Elite spinners reach 34-39 rev/s. Magnus drift alone is about a centimetre, and crosswind swamps it.
  The visible effects are dip (a ball with topspin lands shorter than it looks) and the turn off the pitch.
  Cross's bounce work gives the model for that turn: the ball grips (rolls) or slides. Below about 20° to the
  surface it may still be sliding when it leaves the pitch, and backspin widens that range. Friction then trades
  spin for sideways and forward speed.
- **Release.** Fast bowlers release at about 2.0 m (ours 2.2) and, like Bumrah, some release further forward,
  about 50 cm. Release height and backspin set how flat the ball comes in.
- **Bat and ball.** Post-impact ball speed comes mostly from bat speed (Peploe et al.); 15% more bat inertia
  gives only 1% more ball speed. Within ±2 cm across and ±4.5 cm along the sweet spot, the ball loses less than
  6% of its speed (Loughborough). A vibration node sits about 22.5 cm from the toe. Batted-ball speed works like
  baseball's: v_out = q·v_ball + (1 + q)·v_bat, where q is the collision efficiency that falls away from the
  sweet spot. No cricket figures for launch angle or exit speed were found. IPL sixes measured by tracking reach
  102-108 m at the top end in 2024 (the record is 125 m), which bounds exit speed at roughly 40-45 m/s.
- **Batting perception** (Land and McLeod 2000; Mann et al. 2013).
  - Batters watch the release, jump their eyes ahead to where the ball will bounce, then track it for 0.1-0.2 s
    after the bounce. Better batters make that first jump sooner.
  - The best batters make a second predictive jump to the point of contact.
  - So the bounce is the moment that matters on screen: a clear bounce point (shadow meeting the ball, a dust
    puff) is how a player reads the length.
- **Feel** (game-feel literature). The three strongest cues for impact are a short hit stop (3-5 frames), sound
  in step with the hit, and camera motion, used sparingly (a 0.1-0.3 s shake at most). Primary feedback says
  whether you did it right; secondary feedback adds character.
- **Timing loop.** Gaffer on Games' "Fix your timestep": step the physics at a fixed dt, then draw a blend of
  the last two states. It is repeatable on one machine. JavaScript's `Math.sin` and `Math.exp` are not required to
  give the same last bit in every browser, so a replay check across devices must use the Python twin or our own
  functions.
- **People.** Quaternius's *Universal Animation Library* 1 and 2 are CC0 glTF animations on one humanoid rig:
  locomotion including jog and sprint, more than 250 clips in all. They have no cricket actions. Three.js ships
  `CCDIKSolver`; a two-bone analytic IK is the usual choice for arms and legs (both hands on the bat, feet on
  the ground). A bowling action and batting strokes would be authored by us as keyframes plus IK.

### 9.3 The plan

Each step is one request and one commit, ships on its own, and keeps the rule from section 1: **the engine
decides, the physics shows.** Steps 1-4 change only what is drawn. Step 5 is the one that touches the engine
(design C).

**Step 1. Deliveries from real ranges (small).**
- Swing: draw C_S from the Test distributions by ball age (new: overs 1-10, old: 40+, a blend between).
- Swing against speed: make C_S a function of speed. Conventional below a critical speed, a sudden switch to
  reverse at about a third of the strength above it, and the critical speed lower for an old ball.
- Reverse swing then turns up by itself at the death in ODIs and from quick bowlers late in an innings.
- Release height about 2.0 m for quick bowlers, varied by bowler, with over and round the wicket. The angle
  across the batter follows.
- Seam movement by ball age.
- Check with a small table in the doc: swing in cm against the tracking distribution.

**Step 2. Spin as spin (medium).**
- Give the ball a spin vector (rate 25-38 rev/s by bowler type, and an axis).
- In the air: Magnus dip and drift. A small side force for drift; dip makes flight show.
- At the bounce: replace the fixed kick with Cross's grip-or-slide bounce, in 3D with the spin. Turn and bounce
  then come from spin and pitch friction.
- Backspin skids through low; topspin kicks up.
- A wrist spinner's top-spinner, googly and flipper then fall out of one model.
- Update `ballphys.js` and add a Python twin of the integrator with tests: time to stumps, speed through the
  bounce at 85-92%, the swing table from step 1.

**Step 3. Pitch and ground character (small).**
- A pitch per match, seeded from the venue: hard and bouncy, green (more seam), flat, dusty (more grip and turn,
  lower).
- It wears over the innings and, in Tests, over the days: bounce varies more and grip rises.
- Outfield speed per ground (fast or slow), so a ball that the engine says stopped in the deep looks right on that
  ground.
- Shown in the info chips ("Pitch: dry, turning"). The engine's pitch effects, where they exist, choose it, so
  the look and the numbers agree.

**Step 4. Fielders who chase, and batters who run (medium).**
- A fielder model: reaction time (~0.2-0.3 s), acceleration to a top speed of ~7-8 m/s, a dive reach, and
  throwing at 25-35 m/s with a flat arc. The throw speeds are a guess; no cricket figure was found.
- An intercept solver: for the engine's outcome, pick the fielder who would really get there and a ball path
  they meet. Two runs means a ball the deep fielder reaches late; a four means one that beats the dive.
- Catches that drop out of the sky into hands at a catchable height, and run-outs from a real throw.
- This replaces the current scripted "nearest fielder" paths and fixes the oddest-looking balls.

**Step 5. Contact decides middle, edge or miss (design C, larger).**
- Model the bat as a swept blade. The swipe sets when the bat comes down, its line and the face angle; the
  engine's ratings still set how wide the window is.
- At contact, find where the ball meets the blade: distance from the sweet spot (along and across) and from the
  edges.
  - Middle: the ball goes out at v = q·v_ball + (1 + q)·v_bat, with q falling away from the sweet spot.
  - Edge: the ball deflects by the geometry; an inside edge can go onto the stumps or pad.
  - Miss: the ball goes past or hits the stumps.
- The engine change: the contact class (middle, thick edge, thin edge, miss) and its quality become the shot's
  q and an edge flag. The edge flag moves the catch-behind and bowled odds in `with_shot`.
- Fitted, as before, so an average contact mix reproduces the 5-bar rates. Runs and wickets stay calibrated,
  but a late swipe now *looks* late: you see the nick.

**Step 6. Feel and reading the ball (small to medium, can go any time).**
- Impact: a hit stop of 3-5 frames on a middled shot and a short camera nudge on a six.
- Sound: a synthesized bat crack (WebAudio, no files) that differs for middle, edge and block, plus a crowd swell.
  Haptics with `navigator.vibrate` on Android.
- Reading the length: a clearer bounce point (shadow meeting the ball, a dust puff, a faint scuff left behind).
  An optional "show the pitching spot" aid for beginners, off by default.
- Timing feedback in words ("early by 40 ms", "perfect") and a one-off tap-to-the-beat screen that measures the
  device's lag, instead of the hand-set offset.

**Step 7. People in motion (largest; optional).**
- Swap the shaped figures for one CC0 rigged humanoid (Quaternius). Its jog and sprint for running and
  fielding, and authored keyframes plus two-bone IK for the bowling action and the strokes.
- The bowler's run-up and action are timed to the release.
- The bat stays in both hands through the swing.
- This is the step section 4 warned about: weeks, not days. It should wait until steps 1-5 settle what the
  bodies need to do.

**Step 8. Calibrate with tracking data (needs the user's yes).**
- If the HawkeyeStats CSVs are approved (aggregate tables only, credited, never shipped raw), fit:
  - lengths, lines and speeds by bowler type and era;
  - the C_S distribution by over;
  - the speed through the bounce;
  - shot directions by runs (a wagon wheel).
- These replace the hand-set ranges from steps 1-3.

### 9.4 Order and size

| Step | Size | Touches the engine? | What the player sees |
|---|---|---|---|
| 1 Deliveries from real ranges (**done**, 9.5) | 1 session | no | the new ball swings; reverse at the death |
| 2 Spin as spin (**done**, 9.6) | 1-2 sessions | no | flight, dip, skid, real turn |
| 3 Pitch and ground (**done**, 9.8) | 1 session | no (reads venue) | each ground plays differently |
| 4 Fielders and running (**done**, 9.8) | 2 sessions | no | believable chases, catches, run-outs |
| 5 Contact and edges (**done**, 9.9) | 2-3 sessions | yes (`with_shot`, fitted) | you see the nick when you're late |
| 6 Feel (**done**, 9.8) | 1 session | no | the hit feels like a hit |
| 7 People in motion (**first version done**, 9.10) | weeks | no | real bowling and batting actions |
| 8 Tracking data (**done**, 9.11) | 1-2 sessions | no | real lengths, lines, wagon wheels |

Suggested order: **1 → 2 → 6 → 3 → 4 → 5**, then 7 and 8 when wanted. Steps 1 and 2 are the physics
proper and are cheap; 6 is the biggest jump in fun for its size; 5 is the biggest change in how it plays, and
it needs the others so that what you see is worth believing.

### 9.5 Build log: step 1, deliveries from real ranges (2026-12-06)

- **Swing** (`ballphys.js: swing`). The size of C_S is drawn from the Test tracking bins by the ball's age; the
  age is the over in a T20 and half of it in an ODI (two new balls, one from each end). A new ball blends into an
  old one by k = (age / 50)^1.5 × wear, where wear (0.5-1.2, seeded by the match) says how abrasive the square
  is. Speed decides the direction: conventional below a critical speed of 43 m/s (new ball, about 155 km/h, the
  top of the review's 85-100 mph range, since new white balls swing conventionally even for the quickest)
  falling to 32 m/s (old), reverse above it, over a smooth step 5% of the speed wide. Reverse is a third of the
  conventional size on a new ball and 0.8 of it on an old one. These thresholds are read from the review's
  wind-tunnel ranges; they are not fitted. (Revised in step 2: first set at 41 m/s and age / 40, which gave
  reverse swing to some new-ball overs and to 41% of balls at an ODI's death once real bowler kinds were
  sampled.)
- **Who swings it which way.** Each bowler has a stock ball: away from a right-hander for 60% of right-armers,
  into him for 60% of left-armers. They bowl it 7 balls in 10 and the other way the rest.
- **Seam movement** off the pitch is 1.3 times the old size for a new ball, falling to 0.75 by 30 overs.
- **Release.** Quick bowlers let go at 1.9-2.12 m and spinners at 1.8-1.95 m, set per bowler. An over is bowled
  round the wicket 45% of the time (spinners 70%) when the arm and the batter's hand differ, and 8% (spinners
  10%) when they match. Round the wicket the hand is 0.65-0.9 m wide on the other side of the stumps.
- **Aim.** The spot the ball pitches on now lies on the line from the hand to where the ball should pass the
  stumps, so round the wicket comes in at an angle. Two corrections then allow for swing and turn after the
  bounce, so the ball arrives on its line (median miss 0.1 cm, 95% within 0.7 cm). Before, a swinging ball kept
  drifting after the bounce and passed the stumps well wide of its line.
- **On screen.** "round the wicket" in the bowler line, and a chip after the ball: *Swung away*, *Swung in*,
  *Reverse swing in* (for |C_S| ≥ 0.1).

Checked with 600 deliveries from quick bowlers at each point (`node`, the page's own `makeDelivery`; the real
mix of kinds: fast, fast-medium twice, medium-fast, medium; one in five left-arm). Final numbers, after step 2:

| | \|C_S\| < 0.1 / 0.1-0.3 / > 0.3 | Reverse | Swing at the bounce, median / 90th percentile |
|---|---|---|---|
| Test tracking, first over | 44% / 41% / 15% | — | — |
| T20 or ODI, over 1 | 43% / 43% / 14% | 0% | 14 / 45 cm |
| T20, over 12 | 46% / 39% / 15% | 1% | 13 / 49 cm |
| T20, over 19 | 48% / 39% / 12% | 5% | 13 / 54 cm |
| ODI, over 25 | 43% / 41% / 16% | 1% | 16 / 53 cm |
| ODI, over 48 | 49% / 39% / 12% | 10% | 13 / 51 cm |
| Test tracking, 40-80 overs | 53% / 43% / 4% | — | — |

It was checked in the browser too: swing chips for left- and right-handers point the right way, and there were
no console errors.

### 9.6 Build log: step 2, spin as spin (2026-12-06)

- **Spin in the physics** (`ballphys.js`, and its Python twin `engine/ballphys.py`). The ball carries a spin
  vector ω.
  - In the air: a Magnus force ½ρC_L A v² along ω × v. Topspin dips, backspin holds the ball up, and a tilted
    axis drifts it sideways; spin along the line of flight does nothing.
  - C_L = 0.8 S / (1 + 2.5 S), with S = Rω/v. This is an assumption: the only cricket wind-tunnel data stops at
    15 rev/s and finds reverse Magnus at low speed. So this is a baseball-shaped curve taken about half as
    strong, giving 10 cm of drift for a stock off-break.
- **The bounce is Cross's grip-or-slide model.**
  - The bottom of the ball slides at v + ω × r. Friction μ(1 + e)v_n either stops the slide, where the ball
    grips (2/7 of the slide for a solid ball), or slows it by that much.
  - The push changes the spin as well. Side spin becomes turn, topspin hurries the ball on, and backspin is
    turned into topspin.
  - With no spin this is exactly the old rule (friction capped at rolling, 5/7 of the speed kept), so seam bowling
    did not change. A pace ball now picks up topspin at the bounce, which dips it about 4 cm by the stumps.
- **Spinners** (`bat3d.js: makeDelivery`).
  - Finger spinners: off-break or left-arm stock ball 82%, arm ball 18%.
  - Wrist spinners: leg-break 68%, googly 15%, top-spinner 10%, flipper 7%. The mixes are guesses.
  - Each ball type has an axis: a topspin share, a side-spin share and a tilt, each ±0.1 at random. The rate is
    24-32 rev/s for finger spin and 28-37 rev/s for wrist spin, matching the measured 25-38 rev/s.
  - The arm ball (15-22 rev/s, mostly backspin) and the flipper come 1-2 m/s quicker.
  - The old fixed sideways kick is gone for spinners. Seam bowlers keep theirs (the seam), and they now bowl with
    8-13 rev/s backspin.
- **Which way.** Finger spin turns away from the bowling arm's side, so a right-arm off-break turns into a
  right-hander; wrist spin turns the other way; the googly reverses it. Drift goes against the turn. The bowling
  arm now comes from the ratings (`bowl_arm`, newly on `engine.data.Player` and in the question's `bowler.arm`).
  Before, the arm was looked for in the kind's name, which never has it, so every left-armer was bowled as a
  right-armer.
- **On screen.** After a spinner's ball, a chip names it and the turn: *Googly, turned away 4°*. A seamer's ball
  that moved 0.6° or more off the seam gets *Seamed in* or *Seamed away*.
- **Aim.** The spot is first guessed from the expected turn, then corrected up to three times, so the ball
  arrives on its line. Each correction re-aims starting from the last answer (a narrow bisection that falls back
  to the full range), which made a delivery cheaper than before step 1: 5-11 ms in `node` and 9-23 ms in the
  page on the test laptop, once per ball.

What it gives (500 balls of each kind, middle overs, `node`):

| Ball | Turn off the pitch, median / 90th percentile | Notes |
|---|---|---|
| Off-break, left-arm stock | 3.4-3.5° / 4.1-4.2° | drifts about 10 cm the other way first |
| Leg-break, left-arm wrist stock | 3.8-3.9° / 4.6-4.7° | |
| Googly | 4.1-4.2° / 4.8°, the other way | |
| Top-spinner | 1.0° | comes down about 2.5° steeper |
| Flipper | 0.7° | quicker, and 5 cm lower at the stumps |
| Arm ball | 0.2°, with the arm | |
| Seam, quick bowlers | 0.4-0.5° / 0.8-0.9° | as before |

A spinner keeps about 80% of its speed through the bounce, a quick 87-89% (in the measured 85-92.5%). The turn is
plausible against what is shown on television (3-4° typical); a ripper of 8-10° needs a dusty pitch, which is
step 3.

**Tests** (`tests/test_ballphys.py`, in the suite):
- the time to the stumps, the bounce speed and the 52 cm swing example;
- the Test tracking swing spread for a new and an old ball, and that reverse swing comes in where it should and
  at the right size;
- each spin ball turns, drifts, dips or skids the way it should;
- if `node` is installed, the page's copy is run on three deliveries and a swing draw and must agree with the
  Python one to 1e-9.

### 9.8 Build log: steps 6, 3 and 4, feel, the pitch, fielders and running (2026-12-06)

**Step 6, feel** (`bat3d.js`, and the new `webui/b3sound.js`).
- **Hit stop.** A middled shot (q ≥ 0.45) or a boundary freezes the ball for 75 ms, 4-5 frames, just after the
  bat. A six nudges the camera for 0.3 s (5 cm, dying away).
- **Sound, with no files.** WebAudio builds every sound from filtered noise and short tones:
  - the bat: a bright crack off the middle (louder the better the shot), a thin click off an edge, a dead knock
    for a block, and a dull thud off the pad;
  - the ball landing on the pitch, the stumps and bails, a low crowd murmur under the whole view, and a crowd
    swell with clapping for a boundary or a wicket.
  Browsers start audio only after a tap or key, so the first press wakes it. A compressor stops a six from
  clipping.
- **Haptics.** `navigator.vibrate` on Android: 28 ms off the middle, shorter for a block or edge, a pattern for
  the stumps. Chrome refuses it before the first tap, so it waits for one.
- **Reading the length.**
  - At the bounce: a dust puff, and a scuff mark left on the pitch for the rest of the over.
  - "Show the pitching spot", off by default, in the help panel: a yellow spot with a rim where the ball will land,
    shown as the bowler runs in and gone when it lands.
  - The camera now sits a little higher and wider (0.62 m off the stumps, 2.75 m up) so the length shows past
    the batter's head.
- **Timing in words.** After each ball: *Perfect, 12 ms early*, *Good, 35 ms late* or *Early by 90 ms*, with a
  small meter showing the window and where the swing fell.
- **Measuring the lag.** "Measure my timing" in the help panel opens a screen where a dot crosses a line every
  0.9 s; you swipe (or press a key) as it crosses. It reads the swipe the same way a shot does, at the moment it
  has moved 22 px.
  - It takes the median of the last 8 of 10 presses, leaves out any more than 333 ms off, rounds to 5 ms, and sets
    the offset.
  - A median is what rhythm games use (Rhythm Quest, OutFox), since one stray press moves it little.
  - Checked by sending presses 40 ms late: it set +45.

**Step 3, the pitch and the ground** (`ballphys.js: PITCHES, ground, pitchBall`, twinned in `engine/ballphys.py`).
- **A pitch per match, from the engine's own conditions.** The server now sends them with each question
  (`state.ground`: the venue and pitch factors and the spin edge, from `engine/match.py`). They are read with the
  same thresholds as the engine's pitch report, so the pitch you see agrees with the one the engine scores on:
  - a spin edge for wickets → **dry, turning**;
  - a seam edge → **green, seaming** (in seam-friendly conditions) or **hard, bouncy**;
  - a high-scoring pitch → **flat, true**; a low-scoring one → **green** or **slow, low**;
  - otherwise **good, even**.
  Without conditions (an old server), the match seed draws one.
- **How each plays.** Each kind scales the bounce (e), the grip (μ) and the seam, and has a ball-to-ball spread of
  bounce:

  | Pitch | Bounce | Grip | Seam | Spread (sd) |
  |---|---|---|---|---|
  | good | 1 | 1 | 1 | 3% |
  | flat | 1 | 0.92 | 0.6 | 2% |
  | hard | 1.08 | 0.95 | 1.1 | 3.5% |
  | green | 0.97 | 0.88 | 1.6 | 4.5% |
  | dry | 0.95 | 1.15 | 0.8 | 5% |
  | slow | 0.9 | 1.08 | 0.8 | 4% |

  Drier, thinner-grassed pitches grip more (about 30% more friction on thin grass than dense, from an ECB-related
  summary) and Howard's Cambridge work found bounce varying by up to 22.8%; these set the ends of the ranges.
  The multipliers themselves are judgement.
- **Wear.** It goes from 0 to 1: in a one-day match a little in the second innings and over the overs; in a Test,
  by the day (day 5 is fully worn). Wear widens the bounce spread by 6 points and adds 12% grip (25% on a dry
  pitch). A worn dry pitch's bounce varies about ±22% at two sd.
- **What it gives** (`engine/ballphys.py`, the same off-break and the same pace ball on each pitch):
  - an off-break turns 3.2° on a green pitch, 3.4° on a flat one, 3.7° on a good one, 4.35° on a dry one and 5.3°
    on a worn dry one;
  - a pace ball arrives at the stumps 0.64 m up on a hard pitch, 0.58 m on a good one and 0.50 m on a slow one;
  - it keeps 87-90% of its speed through the bounce (84% on a worn dry pitch), inside the measured 85-92.5%.
  After the ball, a chip says *Kept low* or *Climbed* when the bounce was 7% off the pitch's usual.
- **The look.** Each kind has its own colour and grass (green and stripy, pale and cracked, brown and bare), and
  the texture gets more scuffs, cracks and rough as wear goes up.
- **Outfield.** The ball rolling on grass slows at a rate set by how the ground scores: 2.2 × venue_runs⁻³ m/s²,
  kept within 1.5-3.2 (no measured cricket figure was found; outfield grass is cut to about 15 mm). A 15 m/s push
  runs 40 m on a fast outfield (1.6), 33 m on an average one (2.2) and 28 m on a slow one (3.0). Over 1.9 is
  shown as slow, under it fast.
- **On screen.** Under the score: *Pitch: dry, turning, wearing · fast outfield*.

**Step 4, fielders who chase and batters who run** (`ballphys.js: FIELDER, BATTER, runTime, intercept`;
`bat3d.js: plan, move`).
- **Running.** Speed builds as v(t) = v_max (1 − e^(−t/τ)) after a reaction time.
  - A fielder (v_max 7.4 m/s, τ 0.45 s) covers 5 m in 1.09 s and 10 m in 1.79 s from standing; Lockie and
    colleagues measured 1.07 and 1.87 s.
  - Each fielder is a little different, seeded from his name: reaction 0.18-0.25 s in the ring and 0.24-0.3 s in
    the deep (who is watching from further away), top speed 6.9-7.9 m/s, a dive of 1.8-2.2 m, and a throw of
    24-31 m/s. Elite throws were measured at about 30 m/s (over 107 km/h).
  - A batter with a bat (v_max 6.6, τ 0.55, away 0.3 s after the hit) makes a single in 3.5 s and two in 6.9 s.
    Elite singles are 3.1-3.5 s and the Run-2 test about 6.1 s for a quick runner.
- **The intercept.** For a ball path and a fielder: the first point (no higher than he can take it) that he can
  reach standing, or by diving when that is at least 0.25 s sooner. A ball that has stopped is his whenever he
  gets there. Nothing past the rope.
- **Picking the path backwards from the engine's outcome** (`plan`).
  - It tries a family of ground balls (4°) and chips (14-16°) at a range of speeds, swung through angles around
    the shot's line, and keeps the first one that tells the engine's story:
    - a **dot**: a ring fielder stops it, standing or diving;
    - **n runs**: the fielder who really gets there first, his gather (longer after a dive or when chasing from
      behind), and his throw to the end with someone at it come back between the batters making n runs and
      nearly making n + 1;
    - a **four along the ground**: no one can get there. The nearest still chases it, or dives, and misses;
    - a **run-out**: a throw that beats the batter on that run, short of his ground by 0.4-6 m.
  - A chip that a fielder could catch is not used for a run.
  - When nothing fits, the old placement is used. This happens for some threes (about 1 in 3) and a run-out on
    the third run.
- **Catches.** The catcher runs to the point on the ball's line nearest him, as far as he can get in the time
  it hangs. He dives if it takes nearly all of that time. The arms come up as it arrives. A six's nearest deep
  fielder chases towards the rope.
- **Moves.** Every person now moves with that running model: facing the way he runs, then the ball, then the end
  he throws to. A dive tips him over and he gets up; a throw winds his arm.
- **Limits.**
  - The keeper chases only 12 m and the bowler 18 m.
  - The search takes 10-340 ms (a three is the slowest). It runs at contact, under the slow motion and the hit
    stop, so it is not seen on this laptop; a slow phone may show a short hitch.
  - Tests don't use Play shots yet, so the day-by-day wear is built but not reached in play.

**Tests** (`tests/test_ballphys.py`, in the suite):
- the conditions → pitch mapping;
- the bounce spread growing with wear;
- each pitch turning, bouncing and keeping its speed the way the table says;
- a fast outfield letting a ball run further than a slow one;
- run times against Lockie's figures and the elite single and two;
- fielding a slow push standing (8 m across);
- a 26 m/s drive from 22 m: taken standing 3 m wide, by a dive 4 m wide, past him 5 m wide;
- the page's copies of `ground`, `pitchBall`, `fly` with an outfield and `intercept`, which must agree with Python.

### 9.9 Build log: step 5, where the ball met the bat (design C) (2026-12-06)

The swipe now decides whether the bat met the ball off the middle, off an edge, or not at all. The engine then
rolls that ball knowing it. Before, a late swipe only nudged the odds, and the flight afterwards was made to fit.

**Where it met the bat** (`bat3d.js: meet`). The blade is 108 mm wide, the law's limit, with its sweet spot about
160 mm from the toe. The model gives the ball's centre an offset u across the face, + towards the off-side edge,
and v along the blade from the sweet spot.
- **Timing.** Late, the bat has not come round, so the ball is out towards the outside edge; early, it is in
  towards the inside edge.
  - Inside the batter's timing window, each window-width of error moves it 24 mm, so it stays on the middle.
  - Past the window the bat is off the ball's line, and each further window adds 90 mm. So 1.2 windows out is an
    edge and 1.75 a miss.
  - The window is the batter's own (wider when settled, for a quicker scorer, against spin), so ratings still set
    how much room there is.
- **Aim.** Playing across the line puts the ball on the outside half with the face closing: a leading edge.
  Playing too square to a straight ball puts it on the inside half. Either way it is 1.2 mm per degree past 30°
  off the ball's line.
- **Late movement.** This is the seam or turn off the pitch, times the distance from the bounce to the bat. The
  batter allows for all but a quarter of the seam and all but an eighth of the turn (he can see the spin), a little
  more when settled. A ball that seams away takes the outside edge of a bat that was on line, and one that nips
  back goes through the gate.
- **Bounce.** A ball that climbs or keeps low, against the pitch's usual (9.8), meets the bat higher or lower. Half
  of that is allowed for. Under the toe is a miss; above the shoulder of the blade it is the gloves (an edge).
- **Classes.**

  | Offset | Result |
  |---|---|
  | \|u\| up to 40 mm | off the middle (up the blade or near the toe, a weaker shot) |
  | 40-66 mm | a thick edge |
  | 66-90 mm | a thin edge |
  | beyond 90 mm | a miss |

  An edge is an outside, inside or leading edge, or off the gloves.
- **Tuning.** A "typical player" was taken as three swipes in four within 0.7 of the window, one in four within
  two windows, and the aim 25° either way. On 600 deliveries from the real delivery code that player middles 74-76%
  of balls, edges 13-15% and misses 11%, which is the mix the engine implies for a T20 (below). Other players:

  | Player | Middle | Edge | Miss |
  |---|---|---|---|
  | sharper (within 0.5 windows, the rest 1.5) | 84-86% | 7-12% | 5-7% |
  | wilder (within 1 window, the rest 2.5) | 59-62% | 19-22% | 19-20% |
  | perfect timing | 97% | 3% (late movement) | 0% |
  | blocking | 79% | 13% | 8% |

**The engine rolls the ball given the contact** (`engine/ballmodel.py: CONTACT_GIVEN, given`). This is Bayes:

P(outcome | contact) = P(outcome) · P(contact | outcome) / P(contact)

- The table gives P(contact | outcome): of the balls that went for four, the share that came off an edge, and so
  on.

  | Outcome | Middle | Edge | Miss |
  |---|---|---|---|
  | dot | 59% | 11% | 30% |
  | 1 or 2 | 86% | 14% | |
  | 3 or 4 | 88% | 12% | |
  | 6 | 98% | 2% | |
  | run out | 90% | 10% | |

- Each kind of wicket has its own split:
  - bowled: 5% middle (played on), 35% edge, 60% beaten;
  - lbw: all beaten;
  - caught in the field: 30% edges (slips, gully, leading edges), the rest mishits;
  - caught behind: 92% edges, 8% gloved down the leg side;
  - caught and bowled: 35% edges (leading);
  - stumped: all beaten;
  - hit wicket: off the middle.
- Byes and leg byes happen only on a missed ball.
- Nothing can come off the bat on a miss, so a beaten ball is a dot, a wicket (bowled, lbw, stumped) or a bye.
- **Why the calibration holds.** P(contact) is worked out for each ball from the engine's own outcome
  probabilities, so averaging the three conditional balls by P(contact) gives back the engine's ball exactly. That
  holds for every phase, type of bowler and situation, and for the dismissal mix too. A player whose contacts come
  at that rate gets the fitted engine; one who middles more scores faster and gets out less.
- **Same random numbers.** The same number of random draws are taken, so a match still replays the same.
- **The q slopes now count only off the middle.** An edge or a miss is already the bad part of a poor shot.
- **Old pages.** A shot without a contact (an old page) is the engine as before, ball for ball.
- **What it implies** (typical probabilities for each format, the data's dismissal mixes):
  - **T20:** about 76% middle, 13% edge, 11% miss. False shots come one ball in four, with a wicket every 4.8-4.9
    of them; CricViz-based counts give 5.6 for T20Is.
  - **ODI:** 71%, 13%, 16%, with a wicket every 9.6 false shots; the real figure is 7.7. One table serves both
    formats, and ODI dots include more defended and left balls.
  - **How often each contact gets you out (T20):** off an edge 11-15% of the time, beaten 7-15% (more against
    spin: lbw and stumped), off the middle about 3%.
  - These shares are judgement, set against those counts. The published figure for Tests is about one false shot
    in 6.4-7.2 balls for top-order batters, and a dismissal every 10.1 false shots.

**On screen.**
- **The bat.** It is placed so the ball meets the blade where the model says: on the face, on the edge, or 9 cm
  or more beside it for a miss. The swing is timed to arrive with the ball, so a late swipe is a hurried jab.
- **Off an edge,** the ball goes where the edge sends it, not where you aimed:
  - a thin outside edge fine on the off side (keeper, slips, third man), a thick one squarer (gully);
  - an inside edge fine on the leg side, or onto the stumps;
  - a leading edge up in front of square on the off side (caught and bowled, cover);
  - off the gloves, behind.
- **A miss** goes through to the keeper, or onto the pad or stumps.
- **Sound and hit stop.** The sound is the click of an edge or nothing. Only a ball off the middle gets the hit
  stop.
- **After the ball** the words say where it met the bat: *Middled*, *Off the toe*, *Thin outside edge*, *Leading
  edge*, *Beaten, by 3 cm*, *Kept low, under the bat*. When the ball's late movement did it, they also say *It
  moved late, 16 cm*.

**Limits.**
- A swipe so late that the ball is past the stumps is still drawn as the bat coming down after it: correct, but
  the ball jumps back a few centimetres when the result starts (as before).
- The engine can say bowled on a miss that would have missed the stumps (about 0.5% of balls). Then the ball is
  drawn doing a little more, onto the stumps.
- The typical player is an assumption. Nobody's real swipes have been measured; a first playtest would show
  whether people middle more or less than this.

**Tests.**
- `tests/test_shots.py` (in the suite):
  - the contact is read and checked, and a leave never carries one;
  - for every format, phase and type of bowler, the three contacts' balls weighted by P(contact) give back the
    engine's ball and its dismissal mix to 1e-12;
  - a miss scores nothing off the bat; an edge is caught behind far more;
  - the T20 false-shot rate and false shots per wicket are in range;
  - whole matches: a side that always misses scores no runs off the bat and is out only bowled, lbw or stumped;
    one that always edges is caught behind over three times as often as one that middles; middling scores fastest;
    a match with contacts replays the same.
- `tests/test_ballphys.py`: the page's `meet` is run in node on 600 deliveries:
  - the typical player's mix;
  - perfect timing middles over 92%;
  - late by 1.5 windows takes the outside edge, early the inside;
  - 2.5 windows late misses;
  - well across the line gives the leading edge;
  - a climbing ball meets the bat higher, and one that keeps low, lower.

### 9.10 Build log: step 7, people in motion (a first version) (2026-12-06)

The plan said to swap the figures for a CC0 rigged model (Quaternius) with authored clips. That needs a download
the user has not approved, and the clips have no cricket actions anyway. This version keeps the shaped figures but
gives them joints and moves them with code. A model can still be added later on the same skeleton.

**The skeleton** (`webui/b3body.js: rig`, which `bat3d.js: person` hangs the meshes on):
- a pelvis that turns;
- hips, knees and ankles: thigh 0.44 m, shin 0.43 m, ankle 0.07 m;
- a spine that leans, twists and bends to the side;
- a head that turns to the ball;
- shoulders, elbows and hands: upper arm 0.29 m, forearm 0.27 m.

**Two-bone IK** (`ik2`, analytic: the law of cosines, with the joint bent towards a pole):
- feet go where they are put, flat on the ground;
- hands go where they are needed;
- a point out of reach is reached for.

On top of the IK, each kind of person is posed every frame.

**The batter** (`batter`, with `bat3d.js: batFeet`):
- Both hands stay on the handle all the time: the top hand at the top of the grip, the bottom hand 12 cm below it.
- The shoulders turn, lean and bend towards the hands. If the hands are still too far away, the hips move towards
  them and the knees take it.
- Feet:
  - the stance, then a small trigger step back and across as the bowler lets go;
  - to a full or good-length ball, the front foot strides towards the pitch of the ball, just inside its line, and
    lands just before the bat meets it;
  - to a short ball, the back foot goes back and across;
  - a leave strides less;
  - in a long stride the back heel lifts and the toe drags.
- The eyes follow the ball.
- Running, the bat is carried in the bottom hand.

**The bowler** (`bowl`, `bowlerAt`, `fitBowler`):

| Time from release | Pace | Spin |
|---|---|---|
| Run-up speed | 6.2 m/s | 3.4 m/s |
| Bound starts | -0.42 s | -0.32 s |
| Back foot lands | -0.20 s | -0.16 s |
| Front foot lands | -0.06 s | -0.05 s |
| Stride | 1.1 m | 0.7 m |

- The run-up is the run cycle.
- In the bound he rises, turns side-on with the front knee high, and coils the bowling arm back.
- The delivery stride: the hips drop, open, and the shoulders turn past them. The arm speeds up over the top: about
  15 rad/s at the release.
- The follow-through: the arm comes down across the body, and he runs on at half his speed, slowing over 1.4 s and
  peeling off the pitch to the side his arm came from.
- `fitBowler` sizes him (0.94-1.15) and places him so that his hand is at this ball's release point at the moment
  of release. The release point comes from step 1: height, over or round the wicket.
- The front foot lands with the heel about 9 cm behind the popping crease, so no drawn no-balls.
- The umpire stands a little to the side away from the bowler's run.

**The run cycle** (`gait`), from the speed:
- cadence 1.6 + 0.37·v steps a second;
- time on the ground 60% of the cycle when walking, falling to 25% at a sprint;
- stride so that a foot on the ground moves backwards exactly as fast as the body moves forwards, so it does not
  skate;
- heel kick, bob, lean and arm swing grow with speed.

These are standard figures for walking and sprinting (about 1.8 steps a second at a walk, about 4.4 at a sprint),
not cricket measurements.

**Everyone else** (`people`, `move`):
- The non-striker backs up 1.1 m in the last 0.9 s before the release, bat grounded, then carried when he runs.
- The keeper:
  - crouches (a squat up at the stumps for spin);
  - rises as the ball passes the bat (or bounces, for spin);
  - puts his gloves to the ball as it comes.
- Fielders in front of square walk in with the bowler: 1.5 m in the ring, 2.5 m in the deep. They arrive at their
  places at the release and set in a crouch, hands ready.
- After the hit, the people step 4 sends run with the run cycle at the speed their run profile gives. Then they:
  - face the ball;
  - put their hands up for a catch and to the ball as it arrives;
  - dive;
  - throw (wound back, then whipped over to let go just in front of the head).

**Cost.** Posing all 15 people takes about 0.8 ms a frame on this laptop.

**Limits.**
- The bodies are still capsules, and the actions are code, not motion capture. They read right from the batting
  view but are stiff close up. (The capsules are replaced by a skinned body in 9.13; the actions are still code.)
- Strokes are one family: a drive, a cut and a pull differ by where the bat and feet go, not by authored
  technique (no sweeps, no reverse, no ramp).
- The fielders' throws are overarm only, with no underarm flicks or throws on the run.
- The run-up has no gather or jump variation between bowlers beyond the size fit; every pace bowler runs the same.

**Tests.** `tests/test_ballphys.py` runs `b3body.js` in node with the vendored three.js:
- the IK reaches 300 random points to under a micrometre, with the joint on the pole's side;
- standing and crouching feet are exactly where they were put;
- at 1.3, 3.5, 5.5 and 7.5 m/s a planted foot slips under 0.15 m/s (worst 0.08), and is down 60% of the time
  walking and 25% sprinting;
- for 16 bowlers (both arms; pace and spin; over and round; short and tall releases), the hand is at the release
  point at the release, the front foot is on the ground with its heel behind the crease, and the whole action is
  finite;
- both hands are within 2 cm of the handle in the stance, backlift, drive, cut and pull, for right- and
  left-handers.

### 9.11 Build log: step 8, lengths, lines, speeds and wagon wheels from tracking data (2026-12-06)

The user approved the HawkeyeStats data (Q2). The three men's files (Tests 68 MB, ODIs 56 MB, IPL 20 MB) are
downloaded into `data/raw/hawkeye/`, which git ignores. `scripts/build_hawkeye.py` turns them into small aggregate
tables, `webui/hawkeye_data.js` (22 KB, counts only, never a ball's row), and `webui/hawkeye.js` draws from them.
The README credits the source.

**What is in the files.** Per ball: the release speed, where it pitched (`pitchY`, metres in front of the
striker's stumps), where it passed the stumps (`stumpsX`, negative to a right-hander's off side) and, in some
matches, where the shot went (`fieldX/fieldY`, a 0-96 picture of the ground, with 5,5 and 0,0 meaning none).

| | Tests | ODIs | IPL (for T20) |
|---|---|---|---|
| matches | 317 | 822 | 628 |
| balls with tracking | 364,566 | 233,839 | 135,950 |
| shots with a direction | 340,526 | 229,072 | 112,339 |
| full tosses | 0.2% | 1.0% | 2.3% |

**Reading the field picture.** The boundary is a circle fitted to where fours ended: centre (50.5, 47.4), radius
44.6. Fours then end at 0.99 of the way to the rope and sixes at 1.05, which checks the fit. The striker stands
half a pitch short of the centre. Off side is to the left for a right-hander: wide balls cut for four end there.
Straight is up, where most sixes go.

A bowler's style left blank (most of the ODI file's early matches) is taken from his other balls. The 70,000 balls
still without one are left out.

**The tables:**
- **Length:** where the ball pitches, in 0.25 m bins, by format, bowler class (pace, finger spin, wrist spin)
  and phase. T20 and ODI use the game's phases. A Test uses the ball's age: new under 20 overs, middle to 60,
  old after, with a new ball at 80.
- **Line:** where it passes the stumps, off side positive for that batter, in 0.05 m bins, by format, class and
  length.
- **Wides** (added in 9.12): where they passed the stumps, by pace and spin.
- **Speed:** each bowler's own average (bowlers with 60 or more tracked balls), as quantiles over bowlers. Then
  one ball against its bowler's average, in 0.5 m/s bins by phase, so slower balls appear as a tail. Spin balls
  more than 5 m/s off the bowler's average are dropped as tracking errors.
- **Wagon wheel:** where shots went, in 10° bins by format, runs (0, 1, 2-3, 4, 6) and length. Also how far they
  went, as a share of the way to the rope.
- **Length behind each outcome:** runs, bowled, lbw, caught, stumped and run out, for the highlights.

**Length in words.** The game's words (yorker, full, good, short) decide front or back foot, so they are now set
by the time from the bounce to the bat: metres at a reference speed, scaled by the ball's speed.
- Pace: 2, 5.5 and 8 m at 37 m/s, about 0.07, 0.2 and 0.3 s.
- Spin: 1.5, 4 and 6 m at 23.5 m/s, the same times.

Fixed metres made 45% of T20 spin "short", because T20 spinners bowl about 2 m/s quicker than Test ones.

**In the 3D view** (`bat3d.js: makeDelivery`):
- The length, the line and the speed are drawn from the tables; the old rules stay as the fallback for a page
  without them.
- A bowler's speed holds from ball to ball: it is the quantile his name draws within his kind's share of the
  seamers (fast: top 15%; fast medium: 55-85%; medium fast: 30-55%; medium: 3-30%). Each ball then draws its
  own difference from that average.
- A pace ball more than 4.5 m/s under the bowler's average is a slower ball, named in the chip after the ball.
- A full toss was still drawn as a yorker here (the game could not show one yet; drawn since 9.12).

Results (`tests/test_ballphys.py`):
- A T20 seamer at the death bowls 18% yorkers and 14% slower balls; in the powerplay, under 6% yorkers and more
  short balls.
- A Test off spinner pitches a median 4.3 m out.
- A "fast" ODI bowler averages 37-41 m/s; a "medium" one 30-35.5.

**In the highlights** (`highlight.js: plan`):
- The length behind each outcome is drawn from the tracking.
- The speed shown is the bowler's own plus this ball's difference.
- Fours and sixes take three angles from the wagon wheel and keep the one furthest from the deep fielders, so
  they still find a gap. Singles and twos take one angle and a distance between the quartiles. A dot goes to the
  ring fielder nearest a drawn angle.
- Against a T20 right-hander: 52% of fours and 34% of sixes go to the off side; real sixes are mostly straight
  or to the leg side.

**A contact fix this exposed.** With real lengths, the typical player's mix failed its check: 20.5% edged against
an upper bound of 19%.
- The cause was short spin balls, edged 42% of the time even in the old mix. `meet` multiplied the turn the
  batter misreads (an eighth of it) by the whole distance from the bounce to the bat. That is about 5 m when he
  goes back, which turns 12% of the turn into an edge.
- Going back gives him longer to watch the turn, so a spinner's misread turn now counts over the last 2.5 m only
  (`READ`, about an eighth of a second). The seam still counts in full.
- On 3000 balls the typical player now middles 73.2%, edges 15.2% and misses 11.6%. The old hand-set
  deliveries, with the same fix, give 73.6 / 14.7 / 11.7, so step 5's calibration holds.
- Measured on 3000 balls instead of the test's 600, both are a little off the 76 / 13 / 11 the comment in `meet`
  aims for: the first tuning's sample was small. Left as it is, within the test's bounds.

**What the data cannot give.** It has no path between release and the pitch, so swing sizes are not fitted (they
stay from step 1's published distribution). It has no speed after the bounce either, so the bounce model is
unchanged (9.8). Both are dropped from the step 8 list.

**Tests.** `page_tracking` in `tests/test_ballphys.py`:
- every table is present and each histogram sums to its total;
- the file stays under 40 KB (aggregates only);
- the death and powerplay mixes, spin length and speed bands above hold;
- every drawn delivery pitches within 8 cm of its spot and passes the stumps within 2 cm of its line, with no
  NaN;
- the highlights' fours, sixes and singles fall on the expected sides, a seamer's lbw is rarely short, and speeds
  stay between 65 and 160 km/h.

### 9.12 Fixes from play: lbw, wides, the keeper, full tosses and the bat's sound (2026-12-06)

The user reported four problems:
- a ball that looked like it hit the bat was given lbw;
- a straight ball was called a wide;
- the keeper (or a fielder) seemed to take the ball when a run was on;
- the bat sounded wrong.

They also asked for full tosses.

**Lbw after the bat.** The engine gives lbw only when `meet` says the ball missed (`CONTACT_KIND`), so the outcome
was right but the replay was wrong in three ways.
- **The path:** the replay sent the ball to the contact point, where the bat is, and from there to the pad, so it
  was seen hitting the bat first. Now it goes on along its own line until it reaches the front knee, drops off
  the pad, and the pad is heard then.
- **The bat:** a miss passed only 9 cm from the ball, which looks like a hit from behind the batter. A miss is now
  drawn at least 17 cm beside the ball, or well over it when it kept low.
- **The timing:** a late swing put the "contact" after the ball had passed the batter's legs, so nothing could be
  shown hitting the pad. Now:
  - when a missed swing comes later than the ball reaching the pad, the replay starts at the pad;
  - a swing that has not started 30 ms after the ball reaches the front pad (the back pad for a short ball) is no
    shot. Before, the game waited until 0.22 s after the ideal moment, by when the ball was past the stumps.

**Wides.** The engine rolled each wide on its own, so the call had nothing to do with where the 3D ball went.
- **The engine's chance:** each ball's question now carries the bowler's chance of a wide (`p_wide`,
  `BallModel.p_wide`).
- **The 3D view draws it:** it draws the wide itself at that chance and says which in the shot (`wide`), and the
  engine takes it instead of rolling. The same random numbers are drawn, and no-balls keep their rate.
- **Where wides go:** the line comes from where tracked wides went (`wide` table: 63% down the leg side in a T20),
  pushed past where a wide is called. Down the leg side it passes 0.85 m or more off middle, behind the legs;
  outside off, 0.98 m or more, past the guideline.
- **Bat on it:** a wide the batter gets bat on is not a wide.
- **Check:** over 40 matches, wides as the view said them were 188 against the engine's own 176, with 167
  expected from the chances sent: within chance (`tests/test_shots.py: wides_follow`).

**The keeper and missed runs.** A dot ball had to be fielded with the throw back only 0.6 s before a single would
be completed, so a keeper standing 12 m back could run in for a slow edge while the batters stood still.
- A dot must now be in the fielder's hands within 1.6 s and back with 1.4 s to spare.
- A keeper standing back takes it only if it comes within 3 m of him.
- When no path fits, the ball goes firmly at the nearest ring fielder, who has it in about a second (before, a
  slow 2.2 s roll).

**Full tosses.** The tracking's balls that would have landed within 0.25 m of the stumps, or past them, reach a
batter at the crease on the full:
- 2.3% of T20 balls, 1% of ODI balls, 0.2% of Test balls; about 8% at a T20 death;
- they would have landed a median 0.7 m behind the stumps (0.2 m in front to 2.4 m behind), and passed the stumps
  a median 16 cm high, 44 cm at the 95th percentile;
- 1.2% were waist-high no-balls.

They had been drawn as yorkers. Now they are aimed at a spot behind the stumps, so they reach the bat in the air,
0.3 to 0.65 m high. They are met in front of the crease and named "Full toss" in the note. For timing and the
ideal shot they count as full balls.

**The bat's sound.** The old sound was a bright high-passed snap over tones sliding down in pitch: more a clap and
a "pew" than wood. It is now a short knock:
- a click with its energy below about 4 kHz (the ball is on the face for about a millisecond; a harder hit is
  brighter);
- the blade ringing at fixed modes near 180, 585, 1180 and 1830 Hz, dying in 10-45 ms;
- a dull thump from the ball.

Those are measured modes of wooden bats (Russell, Acoustics Today 2017). No cricket bat's spectrum was found, and
no CC0 recording: the closest found is CC BY 4.0.

### 9.13 Build log: skinned bodies (2026-12-06)

The capsule people are replaced by one real body, worn over the same joints. The user approved the download.

**Source.** Quaternius's *Universal Base Characters* (free "Standard" pack, quaternius.itch.io), CC0 (the pack's
`License.txt`). The male base body is used: 1.81 m, T-pose, skinned to a 65-bone humanoid skeleton with the Unreal
mannequin's bone names. The pack's companion *Universal Animation Library* (43 clips on the same skeleton, also
CC0) was downloaded too but is not used yet. Both zips (123 MB and 15 MB, mostly textures) are kept in
`data/raw/quaternius/`, which git ignores.

**The file.** `scripts/build_body.py` reads the glTF and writes `webui/b3model.bin` (232 KB):
- 7,837 vertices and 13,334 triangles, the body plus its eyes;
- positions as int16 in the model's box, normals as int8, four bone weights per vertex as bytes summing to 255;
- the skeleton (names, parents, bind pose, inverse bind matrices) in a small JSON header.

Textures, hair and UVs are dropped. Each triangle goes into a group by the bone its corners follow most, so the
body can be dressed in a kit with flat colours:
- shirt: spine, clavicles, upper arms;
- trousers: pelvis, thighs, calves;
- skin: head, neck, forearms;
- shoes: feet;
- eyes;
- hands: skin, or the glove's colour for the batters and the keeper.

**Wearing it.** `bat3d.js` fetches the file with three.js. If the file is missing or fails, the capsules are
drawn as before. `b3body.js` gives each person a `SkinnedMesh` (`dress`), and before each frame (`wear`) sets the
mapped bones from the rig's own joints, which are still posed by code (9.10):
- **Rotation.** Each mapped bone's world rotation is its joint's world rotation times a fixed offset found once
  from the bind pose. For the limbs the offset makes the bone point down the limb with the knee bending forward
  and the elbow back. The spine, feet and head take the joint's frame directly.
- **Position.** The pelvis, hips, knees, ankles, shoulders and elbows are put on the rig's joints, so the body
  bends where the capsules did. The feet sit 1.6 cm up so the soles meet the ground, and the hand bone sits 7 cm
  short of the grip point, so the hands close round the handle.
- **Scale.** The body is scaled to each person's height.
- **Kit.** The trousers are a shade darker than the shirt in the team's colour. Gloves are the body's own hands
  in white, 15% bigger for a batter and 35% for the keeper. The pads are still the old shapes, worn over the body.
- **On the head.** The helmet, cap and umpire's hat hang on `headGroup(f)`: a frame on the body's Head bone, in the
  model's own metres with its origin at the middle of the skull (measured in `b3model.bin`). A child of the bone
  with the bone's inverse bind as its transform moves exactly as the skin does. (At first they hung on the rig's
  head joint, sized for the old round head, so on the new body the helmet sat about 10 cm off, over one side of
  the face; fixed after play.)
  - The helmet: a shell over the crown and down the back of the head, tilted so its front edge is above the eyes;
    ear guards to the jaw; the peak; a grille of three bars (eyes, mouth, chin) with a bar down the middle and one
    each side.
  - The cap: a crown with its front edge on the forehead, and the bill. The umpire's hat: a wide brim at the
    forehead and a flat crown.
- **Fingers.** `grip(f, c)` curls each finger's three joints towards the palm (the thumb folds over them):
  - 1 is a fist round the handle, for the batters;
  - 0.65 holds the ball in the bowler's hand;
  - 0.6 half closes the keeper's gloves;
  - 0.5, a hand at rest, for everyone else.

  The fingers are set once. `wear()` does not move them.
- **Cost.** Only the mapped bones and their parents are computed: about 0.5 ms a frame for all 14 people on this
  laptop.

**Limits.**
- The fingers keep one curl: a fielder's hand does not open to take a catch or close round the ball after it.
- One body for everyone, scaled by height; no build or face differences.
- The actions are still code. The animation library could replace the run cycle and the dives later, but its
  clips would need retargeting to these joints and blending with the code that keeps the feet planted.

**Tests.** The body checks in `tests/test_ballphys.py` load `b3model.bin` in node:
- the worn joints match the rig's to under 0.1 mm, and the wrists are within 7 cm of the grip;
- no skinned vertex is NaN;
- a standing body is 1.7 to 1.9 m tall (1.82) with both soles within 3 cm of the ground;
- in a drive both knees bend forward (17 cm);
- a bowler runs through the whole action and a fielder runs at 7 m/s without errors;
- the hands are a group of their own, and the fingers close: the middle fingertip is 21 cm from the hand bone
  open, 18 at rest and 10 in a fist;
- the head frame holds: standing and with the head turned in a drive, the skinned eyes are where it says (7 cm in
  front of its origin, 1.6 below), to 4 mm.

### 9.14 Fixes from play: the blank screen, and a trail on big hits (2026-12-06)

**The blank screen.** Now and then the view went pale blue (the wrap's own background), or white with Chrome's
sad face, and stayed so.
- **Cause.** `supported()` made a new canvas and a WebGL context before every ball to see if 3D works, and never
  let it go. A browser keeps about 16 contexts and drops the oldest past that, which was the view's own. Between
  balls nothing redrew, so the canvas stayed empty. Reproduced in the page: 24 balls lost the view's context once.
- **Fix.**
  - It is asked once, and the test context is let go at once (`WEBGL_lose_context`). Now 40 balls lose nothing.
  - If the GPU drops the context anyway (a driver reset, a laptop asleep), the view draws again as soon as the
    browser gives it back.
  - If the browser will not give it back, the next ball builds the view again on a fresh canvas. Shapes and
    materials are kept. Checked by forcing a loss.

**A trail on big hits.** A struck ball leaves a yellow trail, so a boundary can be followed into the deep and the
stands.
- It is a ribbon turned to the camera, about 8 pixels wide at the ball however far away it is, fading over 1.2 s
  behind it.
- It shows once the ball is 5 m from the bat and going quickly, so a block has none.
- It stops when the ball slows to a stop or is fielded, so the throw back has none.
- Seen in the page on a six against the sky and a four along the grass.

### 9.15 From play: night matches, a better trail, 3D on by default, no 2D replay after a ball (2026-12-06)

**Night.** A moon/sun button in the view (or N, or a box in the ? panel) turns on a night match under the
floodlights. It is remembered (`bat3d.night`).
- The sky is near black, with a glow low down where the lights light the haze, and stars drawn as sharp points
  (as part of the sky's picture they were blurred blobs).
- The four towers glow. The one behind the bowler's left casts the shadows (the sun's light, moved to the tower),
  and the other three fill without shadows, as on a floodlit ground. The fill lights are always in the scene, at
  zero by day, so switching does not rebuild every shader.
- The stands are darkened and the boards brighter, so the light falls on the field.

**The trail, made again.** The first one was a flat yellow band of points taken each frame, which started 5 m from
the bat.
- It now has a point every 0.35 m from the moment the ball leaves the bat. The newest point rides on the ball, so
  the trail comes out of the ball and stays smooth whatever the frame rate. It still shows only once the ball is
  5 m out.
- Across it there is a soft profile: a hot core in a warm glow, with soft edges. It is about 14 px wide at the ball
  and thins to nothing at the tail; each point fades over 1.4 s.
- At night it adds light (white-hot, it glows). By day white is lost on the pale sky, so it is tinted deep orange.

**3D on by default.** Play shots is now on unless the person turns it off. The setting has a new key
(`lo.play3d`), so an old "off" saved while it was opt-in does not stick. If 3D fails, it is off until the page is
loaded again, not for good.

**No 2D replay after a 3D ball.** Sometimes the 2D highlight played after the person's own ball.
- **Cause.** The page polls the status every 0.7 s. A poll already on its way when the shot was sent could come
  back with the question just played. The page took it for the answer: it found no ball of the person's in it and
  replayed that question's last ball in 2D (or showed an older ball again).
- **Fix.** A status with the question just played is passed over while the 3D ball is waiting or showing.
- **Checked.** In a real match with status replies slowed by 0.45 s, a stale reply came in 3 times in 4 balls. Each
  was passed over, and no 2D replay played.
- Key moments still plays the balls between the person's in 2D, as it should.

### 9.16 From play: ball tracking for lbw, LED stumps, no spoilers, night by default (2026-12-06)

**The rules, researched.** The rules come from ball tracking under the ICC's DRS playing conditions. The ECB's DRS
2025 document refused automated reading, so these rest on secondary accounts of those conditions:
[cricket.com.au](https://www.cricket.com.au/news/3319658/umpires-call-explained-why-is-that-not-out-lbw-cricket-law-drs-decision-review-system-pitching-outside-leg-impact-in-line)
(2022), [Wisden](https://www.wisden.com/series/england-in-india-2023-24/cricket-news/explained-where-exactly-the-ball-has-to-land-to-be-pitching-in-line)
(2024) and [Wikipedia](https://en.wikipedia.org/wiki/Decision_Review_System).
- **The line of the stumps** is the outer edges of the stumps (22.86 cm), from one set to the other.
- **Pitching.** Judged by the centre of the ball: in line, outside off, or outside leg. Outside leg is never out,
  and there is no umpire's call here.
- **Impact** is where the ball first meets the batter. If the centre is inside the line, it is in line. If only part
  of the ball is inside, it is umpire's call. If none of it is, it is outside. The sources say nothing on outside
  off; this uses the Law (36): outside off is not out if he offered a shot, and can be out if he did not.
- **Wickets.** The zone runs up to the top of the bails (since April 2021). If the centre is inside, it is hitting;
  if only part of the ball is, umpire's call; otherwise missing.
- **Distance.** Impact 3 m or more from the stumps turns hitting into umpire's call. So does impact more than 2.5 m
  out and within 40 cm of where the ball pitched (only cricket.com.au gives the 2.5 m part).
- **Colours.** The sources do not give the broadcast colours. Here it is red where a panel goes with out, green
  where it saves the batter, and amber for umpire's call. It is labelled "Ball tracking", not a brand.

**The judgement** (`bat3d.js: track`).
- **The batter's legs.** His own shins and lower thighs are used, posed at the moment the ball reaches him (the
  stride made), with a pad's width round them. A ball that goes outside his legs, or between them, is no lbw.
- **Where it would have gone.** The ball's own path through the batter to the stumps is the prediction.
- **Out.** It is out when it did not pitch outside leg, the impact is in line or umpire's call (or outside off with
  no shot), and the wickets are hitting or umpire's call. Umpire's call goes with the umpire's out.

**A stride fix it needed.** The batter's front foot used to stride 28 cm inside the line of the ball, so a straight
ball from pace passed his pads: no pace lbw was possible. The front ankle is now 14 cm inside the line
(`FRONT_IN`), so the pad is just behind the bat, as in a real forward stride.
- **Measured** over 240 deliveries: 13% of balls from pace and 22% from spin would be out lbw by tracking if missed.
- **Left alone:** about the same, more from spin.

**The engine agrees with it.** The engine still decides each ball. A missed ball is now one of two contacts:
- **`miss`** can be bowled or stumped, but never lbw.
- **`pad_out`** is a miss that tracking says is out. It can only be an lbw or a dot (or a leg bye).
- **`PAD_OUT`** = 0.036 of the dot balls, out of the old 0.30 for a miss. The engine then implies a pad_out for 13-16%
  of missed balls, against 16% measured in 3D. So averaged over the contacts the ball is still exactly the engine's,
  as with the other contacts (`tests/test_shots.py: contact_given`).
- **How often it is given.** A pad_out ball is given lbw 15-35% of the time in a T20 (the rest are not given or not
  appealed).
- **A ball left alone** that tracking would give out goes as `pad_out`. One that it would not give goes with
  `lbw: false`, and then it cannot be lbw (the lbw share goes to the other kinds).

**The replay** (`hkStart`). After an lbw the ball strikes the pad where tracking says, there is the appeal, and then:
- The people go, and the line of the stumps is marked down the pitch.
- From high behind the bowler, the path is drawn from his hand to the pad, with a mark where it pitched and a ring
  where it hit him.
- Then, from low near the stumps, the light part shows where it would have gone, into the wicket zone.
- Three panels fill in as the path gets there, with "Hit 1.1 m in front of the stumps" (and "no shot offered" for a
  leave). Then the word LBW comes up. It takes about 5 s; a tap skips it.

**LED stumps.** The stumps and bails are now the lit kind used in the professional game (the Zing wicket): dark
stumps with frosted tops, and frosted bails.
- When the wicket is broken, the bails and the tops of the stumps flash red three times a second, with a red glow
  (strongest at night).
- Only the end that was broken lights.

**No spoilers.** The result's word used to come up the moment the bat met the ball, so a six or a catch was known
while the ball was still in the air. Now each result has its moment (`P.sayT`):
- **Six:** as it clears the rope. **Four:** as it crosses it.
- **Catch:** in the catcher's hands.
- **Bowled, stumped, run out:** when the stumps are broken.
- **Runs:** when the last run is made. **Dot:** when it is gathered.
- **Lbw:** after the replay.
- A no-ball is still called at once.
- The hit stop and the camera shake no longer tell a four or a six: the hit stop is for timing only, and the shake
  comes with the six.
- Checked: SIX came at 3.15 s, as the ball left the field; a catch at 3.8 s, as it was taken.

**Night by default.** A night match is now the default (`bat3d.night`), and the moon/sun button still turns it off.

**Not yet.**
- Tracking is shown only for an lbw that is given, not for a not-out pad hit.
- There are no reviews.
- A ball left alone is still unconditioned apart from lbw, so it can come out caught behind.

### 9.17 From play: lag on a phone (2026-12-11)

Reported: too laggy on a phone. Measured in a 375 x 812 phone view (2x screen) on the test laptop, the GPU's own time
for one frame (`EXT_disjoint_timer_query_webgl2`):

| | before | after |
|---|---|---|
| Sharp, level 3 (what a phone started on) | 18.6 ms | 11.3 ms |
| Fast (what a phone starts on now) | 2.9 ms | 1.5 ms |

So a phone went from 18.6 ms to 1.5 ms of this laptop's GPU, about 12 times less; a phone's GPU is several times
slower than the laptop's, which is why Sharp at 2x ran far below the screen's rate. And every new ball stopped the
page for about 2.3 s (on the laptop; longer on a phone) while the players were made: now about 50 ms. Causes and fixes:
- **Phones started on Sharp at full density** (4x MSAA in a half-float buffer, ambient occlusion, bloom, 2048
  shadows). A touch screen under 600 px on its short side now starts on Fast; Sharp is one tick under *?*.
- **The step-down got stuck at its slowest.** Level 0 went back to the full pixel density (four times level 1's
  pixels) with the sun's shadows, and the watcher stopped there (`!S.fxQ`). Each level now costs less than the one
  above (0 is 1x), and from 0 it turns Sharp off. It decides on 40 frames, not 60.
- **No player was ever culled.** The skinned bodies, gloves and arm guards had `frustumCulled = false` (their bind
  pose bounds do not follow the bones), so all fourteen were drawn in every pass, the shadow pass too, on screen or
  not. They now carry a 2.5 m ball round the figure (`cullRound`).
- **Every player at full detail** (31,677 triangles), a fielder 40 m off as much as the batter. A far body
  (`b3body.js`: `lowIndex`, `detail`): the base body's vertices gathered in 2.5 cm cubes, one vertex standing for
  each, the triangles left kept, the eyes, brows and lashes dropped: about 6,600 triangles, over the same vertices,
  so every player's shaped body uses it as it is (only a smaller index). A second skinned mesh on the same skeleton,
  worn under 110 drawn pixels tall (back to the full one over 130). From behind the batter that is everyone but the
  batter, the keeper and the slip; 345,000 triangles a frame become 185,000. Forced onto the batter close up it
  still reads as him (no holes, no spikes).
- **Making the players cost 2.3 s a ball.** `mat()` keyed its cache with `JSON.stringify`, which calls a texture's
  own `toJSON` before the replacer sees it: the kit's normal map was encoded as a data URL (about 180 ms) for every
  player, every ball, only to find a material already made. The key is now built by hand (`optKey`).
- **The swipe streak's drop-shadow filter** was redrawn over the canvas on every finger move, while the shot is
  timed: now a wider, fainter stroke under the line.

Then a second round, at no visible cost (the same phone view; GPU timer, and the CPU's time to hand a frame to the
GPU with the GPU drained first, old and new alternated):

| | before | after |
|---|---|---|
| Sharp at 2x: GPU | 14.7 ms | 9.0 ms |
| Sharp at 2x: CPU | 13.6 ms | 10.0 ms |
| Fast: CPU (draws 164 to 142 in the TV view; more from behind the batter) | 5.5 ms | 5.0 ms |

- **At 2x, 2x MSAA and the soft shading at a quarter of the drawn size** (`fxSize`), in place of 4x and a half:
  the picture is already four pixels a screen pixel. 11.1 ms became 8.6 ms on its own.
- **A bug from the first round: far players had lost their caps.** The cap, helmet, hat and sunglasses hang on the
  body's bones, which are children of the full body; hiding that (`visible = false`) hid them too. The full body is
  now put on a layer no camera draws (`HIDE_LAYER`), which leaves its children drawn.
- **A third level, under 45 px tall: the far body in one piece** (`flatMat`). Six draws a player became one; each
  part takes its colour from its material times its picture's mean (the body file's), with the cloth's sheen on the
  shirt and trousers only. Close up (forced on at 400 px) it lacks the trims and the folds, as it should; its shirt
  measured within a few levels of the textured one (sRGB 31,66,125 against 32,71,133). The shader is compiled in
  the warm-up with the rest.
- **The blob and floodlight shadows as two batches of instances** (`shadowBatch`): 4 meshes a player, 112 triangles
  in all, were up to 56 draws; now 2. The same picture: 0 pixels differ.

Per frame the CPU now mostly goes on handing the players' remaining draws to the GPU (about 25 us each on the
laptop). Left: a pause of about 110 ms as a ball ends (the page redrawing the scoreboard, the players made again for
the next ball), on a still screen; nothing stops the page while a ball is bowled, played or replayed.

Then a third look, to see what was left (2026-12-11), measured over a whole ball stepped a frame at a time in the
phone's view (Fast; laptop CPU, a phone's is some 3 to 5 times slower):

| a frame's CPU | ms | the most removing it all could save |
|---|---|---|
| handing the draws to the GPU (about 140) | 2.8 | the players' 99 draws are most of it; merging each player's kit into his body is the one lever left, about 1 ms at best |
| posing the players (`stand`, `gait`, the batter, the bowler) | 1.4 | posing far fielders at half the rate: 0.5 ms, and they would move at 30 a second |
| skinning (`wear`) | 0.5 | |
| the rest of the game | 1.0 | |
| garbage: 60 KB a frame, a minor collection every 3 s or so | | about 1 ms once in 3 s |

Between balls the view draws at 24 a second, only while it is on screen, and stops after 25 s; it was measured at
0 frames once stopped. Two things were found and done:

- **The server compressed nothing.** A first visit fetched 10.0 MB as it lies on disk (three.js 2.2 MB, the body
  and kit models 4 MB). The page's files, the models and the JSON answers now go gzipped (`_gzip` in
  server/core.py), the pictures and GPU textures as they are, already compressed: the same first visit measured
  5.5 MB. Each file's gzip is made once and kept by its ETag; a browser that has it is told "not modified" as before;
  a partial (206) answer is left alone. The bytes unpack to the file exactly (checked file by file).
- **24 still meshes as 4** (`merged`): the 12 crease lines, the four floodlight poles and their four heads, the
  sight screen's frame. Rendered both ways on one frame from three cameras: 0 bytes differ.

### 9.18 From play: footwork, and more strokes (2026-12-12)

The person asked: footwork was chosen for them, the keyboard had three directions, there was no stepping out or
moving across, and too few strokes (the upper cut existed; no scoop).

- **Footwork** (bat3d.js: `setFeet`, `batMove`, `contactAt`). Once a ball, from the run-in until the ball is nearly
  on him: forward, back, down the pitch, or 0.3 m across to either side. Left alone, the length picks the foot as
  before. Down the pitch goes 0.5 m plus up to 1 m more for starting earlier (1.5 m from 0.75 s before contact);
  started in the last 0.35 s it is only a stride forward. He goes in a chassé (front foot, back foot up behind it,
  front foot again), done 0.12 s before contact; the figure goes with him, so the bat, the stroke and a run start
  from where he is. The ball is met where his feet took him: down the pitch adv m further on, earlier (a 1.5 m
  charge to a 148 km/h ball: 0.452 to 0.406 s), before the pitch has done much; across, the ball's line to him
  moves 0.3 m, which changes what suits it. The quality takes the footwork's fit (`feetFit`): forward to a bouncer
  -0.25, back to a yorker -0.35, down the pitch +0.12 to a spinner, -0.12 to a quick, -0.4 to a short one.
- **The engine**: the shot says where his feet were (`feet`: in, out, leg, off; engine/ballmodel.py, FEET_KIND).
  On a miss, a stumping is 4 times as likely as the engine's average miss down the pitch and 0.2 times in his
  crease; with room made, bowled 1.5 times. A T20 spinner, middle overs: P(wicket | miss) 6.4% as fitted, 4.8% in
  his crease, 12.0% down the pitch (two thirds of them stumped). Well down the pitch (1 m or more) he is not
  given lbw.
- **Strokes** (b3shots.js): the scoop, paddle sweep, ramp, reverse sweep, inside-out drive and helicopter, 23 in
  all. The improvised ones (`hard`) are judged by how the ball suits them (`suit`: the scoop wants a full ball on
  the stumps or legs, the ramp a short one on or outside off, the reverse sweep a spinner's), not by their direction
  against the line, with a fifth less room in the timing. Their poses were looked at frame by frame.
- **Keys**: the arrows give eight directions (the second key within 45 ms; the shot is timed from the first),
  down being behind him; W, S, E, A and D the footwork. On a phone, a pad on the left of the view, shown until
  the shot.

Checked in the browser: a charge, a tap on the pad, the keys, each new stroke posed; the stroke and footwork tests
(tests/test_ballphys.py) and the stumping odds (tests/test_shots.py: feet_given).

### 9.19 The view's code: states, modules, and the screen's delay (2026-12-12)

From the review of the 3D view (three points it made, done now):

- **One table of states** (webui/b3flow.js). The view's nine states (idle, ready, runup, flight, wait, post,
  replay, hold, track) are in one table: what each may go to, and what the person may do in it (shot, feet, next,
  track, untrack, skip, camera). Every change of state goes through it (`S.flow.go`), and a move not in the table
  is warned of and kept (`S.flow.bad`, `bat3dFlow()` under ?debug); the key, tap and swipe handlers ask it
  (`S.flow.can`) instead of each keeping its own list of states, so a key pressed at the wrong moment does
  nothing. Posing the players as they were at an earlier moment (the replay, the lbw's legs, a frame looked at)
  sets the state only for the while (`asIf`), not as a move. Played through every state in the browser (a replay
  and the tracking included): no move outside the table.
- **The ball and its judging on their own** (webui/b3ball.js): the delivery, where his feet take the contact, the
  shot's quality and timing (`judge`) and where the ball met the bat (`meet`), with no three.js and no page; the
  level and the timing offset are given to it (`setTiming`). bat3d.js is 300 lines shorter. They are tested
  directly now (tests/test_judge.py): the same question draws the same ball; a perfect shot 0.75, a window late
  0.10, three windows late -0.55, 90 degrees across the line 0.40; Easy and Hard widen and narrow the window 1.5
  and 0.7 times; the offset moves when 'on time' is; on time and straight, 98% of 60 balls middled, 2.5 windows
  late all missed; charging a spinner meets it earlier and over a metre further up; the scoop judged by the ball,
  not its line; and the states' table.
  The rest of bat3d.js (the scene, the people, the play after the ball, the replay and tracking, the nets) shares
  the one scene object throughout, so splitting it further would move code without making any of it testable; left
  as it is.
- **The screen's own delay.** A ball drawn at a frame's time reaches the eye a frame or two later. Until the person
  sets the offset or measures it (*Measure my timing*), it is now 1.5 frames at the rate the view is really drawing
  (the median of the last 60 frames, in play): 25 ms at 60 frames a second, 50 at 30, between 10 and 60 ms. So the
  first match on a slow phone is as fair as on a fast laptop. The panel shows it as "(automatic)", and once set, a
  *Back to automatic* button. A measured offset already holds this delay (the calibration's dot is drawn the same
  way), so it replaces it rather than adding to it.

### 9.20 Bowling, step 1: where the balls went for each outcome (2026-12-12)

Bowling yourself (docs/bowling_plan.md) rolls the ball the person bowled by Bayes on where it pitched and passed,
as batting rolls on where the ball met the bat. That needs, for each outcome, the share of its balls in each cell
of length and line. scripts/build_hawkeye.py now writes it (data/engine/delivery_<fmt>.json, 20 KB each) from the
same HawkeyeStats files, downloaded again (the raw files are not kept):

- **Cells**: five lengths (a full toss, pitching under 0.25 m from the stumps; then the yorker, full, good and short
  bands the 3D view already uses, scaled by the ball's speed) by five lines where it passed the stumps, off side +
  for that batter: wide down leg (under -0.3 m), at the legs (-0.3 to -0.12), at the stumps (within 0.12: the
  stumps are 0.23 m wide), the corridor (0.12 to 0.35) and wide of it. Coarse on purpose: the T20 file has 849
  balls a pace bowler was bowled off, 34 to a cell.
- **Outcomes**: 0, 1, 2 or 3, 4, 6, and the dismissals the bowler takes (bowled, lbw, caught, stumped), plus run
  outs; by pace and spin, by phase and for all phases. A sparse cell is drawn towards the shares of all balls (50
  pseudo-balls: no evidence, no tilt), and each phase towards all phases.
- **Wides**: where wides and legal balls passed the stumps, 0.1 m bins from -1.6 to 1.6 m: the engine calls a wide
  by Bayes from them and its own wide rate for the bowler.
- **Spreads**: for each bowler with 300 tracked balls, a robust sd of where his balls pitched and passed (the
  median bowler). T20 pace: length 2.46 m over all his balls, 0.88 m within the good length; line 0.32 m (0.31 on a
  good length). Test pace: a median length of 7.21 m (the research's "7 m"), sd 1.72 m, 0.83 m on a good length.
  The line's spread is mostly where the bowler chose to bowl (outside off, at the stumps), not his error.

What the cells say, T20 pace (the factor P(cell | outcome) / P(cell), by length then by line):

| | full toss | yorker | full | good | short | wide leg | legs | stumps | corridor | wide off |
|---|---|---|---|---|---|---|---|---|---|---|
| four | 1.40 | 0.79 | 1.27 | 0.88 | 0.98 | 1.28 | 0.95 | 0.75 | 0.82 | 1.32 |
| bowled | 0.98 | 2.49 | 1.53 | 1.15 | 0.53 | 0.38 | 0.74 | 2.33 | 0.74 | 0.36 |
| lbw | 1.35 | 1.93 | 1.49 | 1.35 | 0.43 | 0.17 | 1.15 | 2.87 | 0.34 | 0.17 |
| caught | 1.00 | 0.40 | 1.01 | 0.96 | 1.09 | 1.23 | 0.90 | 0.76 | 0.97 | 1.21 |

Bowled and lbw come at the stumps and full; catches from wide balls and short ones; fours off full tosses and
width. The rebuilt webui/hawkeye_data.js is byte for byte the one committed, so the downloaded files are the same.

### 9.21 Bowling, step 2: the engine rolls a ball the person bowled (2026-12-12)

- **The answer** (engine/situation.py: `ball_of`): the kind of ball, where it pitched (y, m in front of the
  stumps), where it passed (line), its speed, the release's grade, whether he overstepped, where he aimed. Unknown
  kinds and non-numbers are refused, every number clamped, the record about 150 bytes.
- **Bayes on the cell** (engine/ballmodel.py: `bowled`): the engine's odds for the ball (the plan bars at 5: the
  ball is the plan), each outcome times P(cell | outcome) / P(cell), and the dismissal kinds the same way. Run outs
  and hit wickets say nothing about the ball. Exact: over the cells the engine's own balls fall in, the outcomes
  and kinds are the engine's to 1e-9 (every format, phase, pace and spin: tests/test_bowling.py).
- **The wide** is called from where the ball passed: the engine's wide rate for the bowler as the prior, where
  tracked wides and legal balls passed as the likelihood. On the stumps or in the corridor, never; 1.3 m outside
  off, 30-60%; a metre down the leg side, 20-40% (tracked batters often moved across). The **no-ball** is his foot:
  only when the page says he overstepped. The same random numbers per ball: with no tilt and the wide at the
  engine's rate, a match bowled by hand is the engine's match, ball for ball.
- **Repeated lengths** (`REPEAT`): the cells were measured at the rate real bowlers bowl them, and a yorker works
  partly as a surprise. Aimed at the stumps with a typical bowler's scatter, a yorker every ball took 1.5 (T20) to 2
  (ODI) times the wicket rate: the "yorker spam" the research warned of. So a length bowled to the same batter at
  more than twice its share of real balls (his last 12 balls by hand, 4 pseudo-balls of the real mix) has what
  helps the bowler raised to a power s = 2 x share / his rate: the first yorker has all its effect, the sixth in a
  row a seventh; a seamer's good length every ball keeps 0.7 of its edge, a spinner's (60% of real spin) all of
  it. What hurts the bowler is never shrunk.

Measured (tests/test_bowling.py), aiming every ball at a spot for an over and a half with a typical scatter (0.55
m along, 0.12 m across), the factor on wickets and on runs a ball against the engine's:

| | most wickets (aim, factor) | fewest runs (aim, factor) | good length outside off: runs, against full there |
|---|---|---|---|
| T20 pace, powerplay | full at the stumps 1.09 | good outside off 0.86 | 0.86 against 1.14 |
| T20 pace, death | full at the stumps 1.27 | short at the stumps 0.92 | 0.98 against 1.11 |
| T20 spin, middle | good at the stumps 1.22 | good at the stumps 0.82 | 0.87 against 1.16 |
| ODI pace, powerplay | full at the stumps 1.29 (and 1.35 the runs) | good outside off 0.73 | 0.74 against 1.29 |
| ODI spin, middle | good at the stumps 1.15 | good at the stumps 0.74 | 0.84 against 1.17 |

So the plan shows in the runs (a good length 10-40% cheaper than full), the wickets move less, and nothing beats
the engine by more than 1.3 times. And whole matches with both sides bowling every ball by hand as real bowlers do
(cells and wides drawn from the tables), against the plan bars, over 20,000 balls a format (`--full`; a third of
it in the everyday run):

| | runs a ball | wickets | dots | fours | sixes | wides |
|---|---|---|---|---|---|---|
| T20, 22,033 balls: engine / bowled (z) | 1.560 / 1.547 (-0.8) | 0.0513 / 0.0511 (-0.1) | 0.335 / 0.337 (0.5) | 0.129 / 0.128 (-0.5) | 0.082 / 0.081 (-0.4) | 0.034 / 0.033 (-0.7) |
| ODI, 20,597 balls | 0.972 / 0.950 (-1.3) | 0.0280 / 0.0286 (0.4) | 0.501 / 0.508 (1.5) | 0.094 / 0.086 (-2.6) | 0.024 / 0.026 (1.0) | 0.025 / 0.025 (0.1) |

All inside three standard errors. The ODI's fours are the nearest (2.6): bowled as the tracking has it, a little
fewer than the engine's; not enough to call, and the runs a ball are within 1.3.

### 9.22 Bowling, steps 3 and 4: the ball from the aim, and the computer's batter (2026-12-12)

- **The ball** (webui/b3ball.js: `bowlBall`): from where he aimed, the ball he picked and his release. The scatter is
  0.55 m along the pitch and 0.12 m across at k = 1 (the tracking's own spread of a bowler's good-length balls is
  0.6-0.9 m, which holds his changes of length too), 0.7 of that along for a spinner; k = his control (from his
  wide and economy ratings, 0.75-1.35) x the release x tiredness. The release: on time (a quarter of the window)
  0.7, at the window's edge 1.0, no tap 1.0, two windows off 1.6. Now and then a ball gets away altogether (STRAY:
  twice his wide rate x the release squared) and goes where real wides went. A no-ball only from a tap well late.
  The speed is his own (hawkeye.js: bowlerSpeed), a slower ball about 15% off, a cutter 10%, the effort ball 3% on;
  a spinner's flat one 8% quicker, flighted 8% slower. `makeDelivery(q, bowled)` then makes the 3D ball pitch and
  pass the stumps where it was drawn, swinging, cutting and turning as the kind says.
- **The batter** (webui/b3cpu.js: `shotFor`): the engine's outcome comes first; he plays the stroke that shows
  it: a leave for a wide and for some dots outside off; for bowled a miss or an inside edge on (37%, the engine's
  CONTACT_KIND share); for lbw a miss in front; caught behind a thin outside edge; caught in the field mostly a
  mistimed loft, some edges; stumped a miss down the pitch; runs along the ground to where those runs go off that
  length (the wagon wheel: HK.shotAngle), a six lofted, 12-14% of singles to fours off a thick edge. The stroke
  is the batting view's own stroke book for that ball and direction; the swing time is in timing windows from
  perfect, late for an outside edge, early for an inside one.

Measured (tests/test_bowl3d.py, 6,000 balls a case): aimed at 7 m with a neutral release, lengths spread 0.546 m
and lines 0.120 m, 97.7% of balls good length, 5.5% strays; on time 0.38 m, 3% strays; a missed release 0.87 m,
15% strays, 7.9% no-balls (very late taps only). Speeds for a 142 km/h quick: slower ball 121, yorker 146; a finger
spinner flat 103, stock 95, flighted 87. Swing 0.13 m both ways, cutters 0.54 m both ways, a leg-break turns
3.0 degrees away and the googly 3.2 back. The batter: no back-foot stroke to a full ball, no drive to a short one,
no middled lbw, a caught-behind always a thin outside edge, the dots a mix (left, blocked, beaten, edged), at least
six different strokes for fours.

### 9.23 Bowling, steps 5 to 7: the view from the bowler's end, the page, the over's marks (2026-12-12)

- **The states** (b3flow.js): the same table; the view is batting or bowling (`S.mode`), and each action belongs to
  one of them: shot and feet the batter's, aim (between balls) and release (in the run-up) the bowler's. Tested
  in tests/test_judge.py: neither can do the other's.
- **The camera**: first 9.5 m behind the bowler's stumps at 2.6 m, as a player would stand: the umpire and the
  non-striker were a wall in front of the pitch and the marker, 25 px of ring 22 m away, was lost (screenshots).
  Now 24 m back, 4.6 m up, a 16.5-degree lens (25 on a phone), a little to the far side from his run-up: as
  television's end-on camera, nearer; the umpire and non-striker small, the bowler at his mark at the edge of the
  picture, the whole pitch in the middle. After the hit it rises and turns to the ball. The marker is 0.9 m across
  with a 2 m line along the pitch (the pitch is foreshortened about 1 in 9 from there), drawn without the tone
  curve and fog, which had washed it out.
- **The release**: the meter's mark is the front foot landing, 0.3 s before the ball leaves the hand; the
  window 0.12 s. The ball is drawn at the release (so a tap after it counts as none) and sent at once with where
  it really pitched and passed the stumps (after its swing and turn), so the engine's answer is usually back
  before the batter must swing; while it is not, the ball slows as it comes, as the batting view slows at contact.
- **The batter** gets his stroke from b3cpu.js when the answer comes, his feet moved if it says so (down the pitch,
  back), the swing started (`S.ptrT`) a tenth of a second before it, and where it met the bat from the result.
  The rest is the batting view's own: the field, the run, the replay, the umpire.
- **The page**: the chip *Bowl yourself*, its own setting, off by default; the answer carries `{ball}`; the 3D
  view shows the engine's ball before the page moves on, as for a played shot.
- **The over's marks**: each ball's pitch spot, coloured by its result, shown while he aims (kept for the over).

Checked in the browser (T20, India bowling, Bumrah and Pandya): three overs bowled by script with every ball, aims
moved, releases on time, late and not at all: dots, singles, a four, sixes (replayed), every stroke fitting its
result (cover drive, flick, late cut, lofted drive, forward defence), no bad state moves, no page errors; at
375x812 the balls in two columns at the bottom left and Bowl at the bottom right, off the pitch. The bowler's
captured action (b3bowl.json, from the motion-capture pack) is not in this checkout, so he bowls with the built-in
one (as the batting view does here).

Found on the way: since 62fdbea bat3d.js read `MISS` and `TOE` (where a miss starts, where the toe is), which only
b3ball.js defines inside its own scope, so a missed ball threw in the view (`strike`: "TOE is not defined") as soon
as it was posed: in the nets a swing well late, and every beaten ball when bowling. b3ball.js exports them now;
checked in the nets (a late swing: a miss, no error) and in the bowling over.

### 9.24 Bowling, step 8: his control, tiredness and confidence, shown (2026-12-12)

The scatter's k before the release (his control x tiredness x confidence) is drawn on the pitch as a pale band
along the marker, one standard deviation each way (two balls in three pitch inside it: Bumrah's +-0.4 m, a
part-timer's +-0.7 m), and said under the aim: the spread, *fresh* or *tiring* (past three overs in a spell), and
*confident* or *rattled*. Confidence (plan 4.6) runs from -1 to 1 for each bowler through the match: each ball adds
a fifth of its release grade, and 0.3 for a wicket, 0.1 for a dot, -0.2 for a four, -0.3 for a six or a wide, the
older balls fading by 0.8 a ball; full confidence narrows his scatter to x0.9, none widens it to x1.1 (small next
to the release, 0.7-1.6). Tested (tests/test_bowl3d.py): a metronome's lengths spread less than an average
bowler's and a wayward one's more; eight overs into a spell 1.15 times more; confident less than rattled, along
and across.

### 9.25 Bowling, step 9: swipe the ball (2026-12-12)

The expert setting (plan 3.2; research: MLB's Pinpoint pitching, Big Hit Baseball's swipe curve), chosen under
*Controls* in the ? panel. As he runs in, one swipe up the screen replaces the tap (b3ball.js: `swipeBall`, pure):
its length on the screen is the length (a tenth of the height is too short to count; 0.12 a bouncer at 13.5 m,
0.42 a seamer's 7 m, 0.72 a yorker at 0.7 m; a spinner's two thirds of that), where it ends across from where it
began the line (a fifth of the height 0.4 m; the camera faces the batter, so the screen's right is a
right-hander's leg side), a bend past 6% of its length the swing (bowed out to leg and back: the outswinger), a
swipe over 0.45 s the slower ball. Its timing is where the finger lifts, against the same mark; its wobble (the
turning a single bend does not need) adds up to 1.5 windows to the release's error. Tested: a straight swipe of
0.42 is a stock ball at 7.0 m on the stumps with no penalty; 0.2 across is 0.4 m to leg (to off for a
left-hander); bowed either way the two swings (reversed for a left-hander) with no penalty for a clean bend; a
slow one the slower ball; a zigzag penalised; a bouncer or a spinner's ball keeps its kind; too short or downwards,
no swipe. In the browser (scripted pointer events): a 0.6 swipe bowed to the right, lifted 0.07 s late, was an
outswinger, full (3.5 m), "Good, late".

### 9.26 Bowling, step 10: setting a batter up (2026-12-12)

The batter remembers the over (engine/ballmodel.py, `setup_raw`, `setup_z`; engine/match.py keeps the over's
cells by batter). A ball whose length differs from a run of two or more of the same length just bowled to him in
this over (or lands two line bands from the run's line) makes what comes of beating the bat more likely: the dot
(the play and miss) and bowled, lbw and caught behind, x1.06 after two of a kind, x1.12 after three or more
(SETUP_G 0.12, judgement: no data measures it). Every factor is divided by its mean over real overs (six balls
drawn from the tracking table's cells, a fixed seed; 1.011 to 1.016 by format, kind and phase), so over real
bowling it averages 1 and the engine's rates stand; the balls that set nothing up lose that 1-1.5%.

Measured (tests/test_bowling.py, `setting_up`): the mean over real overs on a fresh seed is within 0.004 of 1 for
every format, kind and phase; a yorker at the death after three good balls takes 1.06 times the wickets of the same
yorker first up, and more of them bowled, fewer caught in the field; a repeated length is never lifted. Planned
overs, scored with and without the factor on the same balls: the gain is 1-3% (the most, two short and a full one
in an ODI powerplay, 1.01 on wickets).

Found on the way (not step 10's): the "no exploit" bound (section 9: one spot aimed every ball, under 1.3 times
the engine's wickets) holds, but a mixed over does better than any single aim before setting up adds anything:
three good balls and a yorker at the stumps takes 1.30 times the engine's wickets in a T20 death over (0.98 of its
runs) and 1.38 times in an ODI death over (0.85 of its runs), against 1.23 for a good length every ball. Each
yorker keeps its full first-ball factor because the REPEAT rule counts lengths, not plans. Left for a decision
(docs/bowling_progress.md).

### 9.27 Bowling, step 11: two players, one bowls in 3D, the other reads him (2026-12-12)

In a two-player match (docs/multiplayer_design.md) the bowling seat may now *Bowl yourself* in 3D; the batting
seat cannot face it in 3D, since both choose at once and the ball is not known until both have. Instead the batter
chooses this ball's intent (Leave, Block, Ground, Loft: it sets the striker's bars for the ball, as a shot played in
3D does) and, with an intent, the length he expects (Yorker, Full, Good, Short). The guessing game (engine/
ballmodel.py GUESS_G 0.15, judgement): a right guess makes what comes of beating the bat (a dot, bowled, lbw, caught
behind) 15% less likely; a wrong one more likely by 0.15 x p / (1 - p), p the guessed length's share of real balls,
so any fixed guess averages 1 against real bowling (tested exactly over the cells, every format, kind, phase and
guess) and only reading the bowler pays: right, 0.96 of the wickets with no guess; wrong, 1.03 (a T20 good length
at the stumps, middle overs). The bowled ball waits for the batter's choice in slow motion, saying so, up to the
shot clock or a minute (BAT3D.waitFor; alone it is 9 s). After the ball the batter's screen says what was bowled
and whether he read it ("Bumrah bowled Bouncer, short length, 140 km/h · Warner expected short, read it"); the
bowler's 3D result says what the batter expected ("He expected a good length: read it").

Checked: tests/test_multiplayer.py (one side bowls every ball by hand, the other plays an intent and a guess: three
T20s keep the laws, the balls and guesses are logged, the intents set the bars); in the browser, a room with the
host on localhost and the guest on 127.0.0.1: the host bowled a stock ball, a yorker, a bouncer and an outswinger
in 3D, each waiting 2-4 s for the guest; the guest's guesses and intents reached the log, the reveal showed on both
sides; no errors, no bad states; the guest's rows at 375x812 sit above the action bar on one line each (the bars
panel grows; the field keeps 327 px). Found on the way: the server must be restarted after an engine change (the
first try ran the old shot_of, which dropped the guess). A hidden tab's 2D replay never lands, so a player's tab
must be in front, as it would be.

### 9.7 Open questions for the user

1. ~~Go towards design C (step 5)?~~ Built (9.9). The engine change keeps its calibration exactly when the
   contacts come at the rate it implies.
2. ~~Use the HawkeyeStats tracking data for step 8?~~ Approved and built (9.11): aggregate tables only,
   credited, the raw files kept out of git.
3. ~~Sound on by default?~~ Built on by default, with a mute button (M) and a setting in the help panel; both
   are remembered. Say if it should start muted instead.
4. ~~Is a CC0 humanoid with authored actions (step 7) wanted?~~ A first version without one is built (9.10):
   the figures have joints and are moved by code. A rigged model (a download to approve) could go on the same
   skeleton later. Approved and built (9.13): the Quaternius body is worn over those joints; its animation
   clips are downloaded but not used yet.

## Sources

- Bodies (9.13): Quaternius, Universal Base Characters and Universal Animation Library (CC0),
  https://quaternius.com, https://quaternius.itch.io/universal-base-characters

- Wooden bat modes (9.12): D. Russell, Acoustics Today, Winter 2017,
  https://www.acs.psu.edu/drussell/bats/papers/AcousticsToday_Winter2017_Russell.pdf
- Rapier CCD: https://rapier.rs/docs/user_guides/rust/rigid_body_ccd/
- Web physics engine comparisons: https://threejsresources.com/guides/physics,
  https://developer.playcanvas.com/user-manual/physics/ammo-alternatives/,
  https://www.mysimulator.uk/content/references/physics-engines-comparison.html
- Cricket ball trajectory: https://www.ias.ac.in/article/fulltext/sadh/050/0075,
  https://journals.sagepub.com/doi/10.3233/ATDE251039
- Bounce and pitches: https://www.physics.sydney.edu.au/~cross/cricket.html,
  https://www.researchgate.net/publication/225873716_Predicting_the_playing_character_of_cricket_pitches
- Bat and ball: https://www.mub.eps.manchester.ac.uk/wp-content/uploads/sites/86/2021/11/What-is-the-sweet-spot-on-a-bat-and-how-is-it-found.pdf,
  https://opus.lib.uts.edu.au/handle/10453/18468, https://link.springer.com/article/10.1007/s12283-012-0087-6
- Repos: https://github.com/dipendave/swing-lab, https://github.com/ShantanuTaro/grip-lab,
  https://github.com/alittlefitness/HawkeyeStats, https://github.com/cincoutprabu/PitchView,
  https://github.com/Dwitee/mobile-cricket, https://github.com/edwin336/cricket-ball-flight-matlab,
  https://github.com/msk4862/stick-ckricket-2d
- Input: https://apps.apple.com/us/app/id6738698616 (Real Cricket Swipe),
  https://uxplanet.org/diving-deep-into-the-ux-of-world-cricket-championship-d9d6237db341,
  https://www.crazygames.com/game/cricket-red, https://krypton29.itch.io/boundary-bashers,
  https://www.crazygames.com/game/pitch-perfect-cricket,
  https://nazzal5448.github.io/cricket-all-stars-game/blog/cricket-all-stars-batting-tips.html,
  https://primagames.com/gaming/how-to-improve-hitting-timing-in-mlb-the-show-24
- Touch timing: https://developer.chrome.com/blog/aligning-input-events.md.txt,
  https://rsms.me/projects/pointer-latency/, https://www.lexaloffle.com/bbs/?tid=46460
- Round two (section 9). Swing: https://doi.org/10.1017/flo.2024.4 (Grimshaw, Briggs and Atkins, *Flow* 2024),
  https://www.nature.com/articles/303787a0.pdf (Bentley, Varty, Proudlove and Mehta 1982),
  https://ntrs.nasa.gov/citations/20000112958 (Mehta 2000),
  https://resolve.cambridge.org/core/journals/journal-of-fluid-mechanics/article/role-of-the-seam-in-the-swing-of-a-cricket-ball/0F15CAC8EA461EEA9581F75CD7622BC9
- Spin: https://people.eng.unimelb.edu.au/imarusic/proceedings/18/287%20-%20Liow.pdf,
  https://ojs.ub.uni-konstanz.de/cpa/article/view/5268/4842,
  https://theconversation.com/could-the-physics-of-spin-bowling-turn-the-ashes-around-16116
- Bounce: https://www.physics.usyd.edu.au/~cross/BOUNCE.htm, https://physicstoday.aip.org/article/61/9/84/413456,
  https://www-geo.eng.cam.ac.uk/sites/default/files/howard.pdf, https://arxiv.org/pdf/1701.04438
- Release and skid: https://africa.espn.com/cricket/story/_/id/45785074/how-bumrah-does-does
- Bat: https://dspace.lboro.ac.uk/2134/27175, https://www.acs.psu.edu/drussell/bats/bat-regulate.html,
  https://link.springer.com/article/10.1007/s12283-021-00349-y
- Sixes: https://www.thenationalnews.com/sport/cricket/2024/04/05/biggest-sixes-ipl-2024/,
  https://www.crictracker.com/longest-sixes-in-ipl-history
- Perception: https://www.nature.com/articles/nn1200_1340, https://pmc.ncbi.nlm.nih.gov/articles/PMC3596397
- Outfield: https://en.wikipedia.org/wiki/Outfield, https://resources.thegma.org.uk/node/922
- Fielding: https://www.jssm.org/jssm-13-128.xml-Fulltext
- Feel and timing: https://medium.com/@dvdfu/practical-juicing-for-game-devs-efe9b06c246b,
  https://gafferongames.com/post/fix_your_timestep/
- Steps 6, 3 and 4 (section 9.8). Sprints: https://www.jssm.org/jssm-13-128.xml-Fulltext (Lockie et al. 2014).
  Running between wickets: https://www.topendsports.com/testing/tests/run-2-cricket.htm,
  https://www.topendsports.com/testing/tests/run-a-three.htm,
  https://www.audible.com.au/podcast/3-Times-Every-Batter-MUST-Know-When-Running-Between-Wickets/B0F7LT3LZH.
  Throwing: https://vuir.vu.edu.au/33408/1/Talukdar_Cronin_Zois_Sharp_2014_JSCR.pdf,
  https://researchportal.murdoch.edu.au/esploro/outputs/graduate/Determinants-of-throwing-speed-in-elite/991005542162807891.
  Pitches: https://www.slideshare.net/slideshow/pitch-properties-and-performance-315/2437500,
  https://www-geo.eng.cam.ac.uk/sites/default/files/howard.pdf, https://www.nzc.nz/media/10250/pitch-prep_p4_digital.pdf.
  Lag measurement: https://ddrkirby.com/rhythm-quest/devlog/10.html,
  https://www.patreon.com/ProjectOutFox/posts/engine-chronicle-165778378
- Step 5 (section 9.9). False shots: https://www.espncricinfo.com/ci/content/story/1274773.html,
  https://africa.espn.com/cricket/story/_/id/39108772/luck-got-do-control-review-world-cup,
  https://danweston.substack.com/p/false-shots-and-expected-wickets, https://cricketingview.substack.com/p/control-faq.
  The bat: https://en.wikipedia.org/wiki/Sweet_spot_(sports),
  https://www.thecricketmonthly.com/story/1292892/have-sweet-spots-on-bats-really-got-bigger,
  https://www.imperial.ac.uk/news/173488/imperial-research-designs-bowls-over-mcc/
- People: https://quaternius.com/packs/universalanimationlibrary.html,
  https://quaternius.com/packs/universalanimationlibrary2.html, https://threejs.org/docs/pages/CCDIKSolver.html.md

### 9.28 Bowling, the first polish pass: playing it (2026-12-12)

A T20 chase bowled by script in the browser (every ball: random kinds, aims moved, releases near the mark):
dots, singles, a two, a four (replayed), a wide left alone, and Head bowled playing a cover drive and missing;
the wicket's replay and pause ran, the TV camera (C) worked in bowl mode, no errors, no bad state moves.

A ball takes 5-12 s from Bowl to the next aim: run-up 1.5 s, flight 0.5-0.7 s, then the fielding and running
("post") 1.7-7.8 s, the pause 1.1-1.2 s, and 6.5 s more for a boundary's replay. That is the batting view's own
pace, but in bowl mode Space did not skip it: the bowling keys came first and had no skip, so only a tap on the
view moved on. Space and Enter now skip as when batting (from the fielding to the next ball in 0.47 s, measured);
How to bowl says so.

### 9.29 Celebrations: a fifty, a hundred, the win (2026-12-12)

Wickets already had theirs (wicketCheer: the bowler, keeper and close fielders up, the batter walking off). Now
the 3D view (batting or bowling) also marks, from the question's state before the ball and the result
(`celebOf`): the striker passing 50, 100, 150 or 200 (not if he was out on the ball), and the win: the chase
reaching its target, the last wicket, or the last ball bowled short of it. In the pause after such a ball
(`celebrate`, 3.0 s instead of 1.1; Space skips it): the word in gold ("FIFTY · WARNER", "AUSTRALIA WIN"), the
crowd up, and the camera turning to the striker (or the bowler, for the fielding side's win). The striker raises
his bat: at the crease the bat goes up and his hands, which hold it, follow; if he ran, his body goes up first and
the bat with his hand. The other batter cheers a batting win; the bowler, the keeper and the fielders a bowling
one, as for a wicket.

Checked in the browser by giving the page's copy of the question a striker on 49 or 99, a target one run away, or
one ball left 30 short (nothing sent to the server): "FIFTY · WARNER" and "HUNDRED · MARSH" (after a single, the
bat at 1.97 m with his hand), "AUSTRALIA WIN" off a four (the bat at 1.95 m, the other batter's hands at 1.89 m),
"INDIA WIN" (the bowler's hands at 2.04 m, the fielders' at 1.87-2.00 m); no errors, no bad state moves.

### 9.30 Rain in the 3D view (2026-12-12)

engine/rain.py decides when rain comes and what it costs (overs lost, DLS targets) and the page lists it ("☂ ...");
the 3D view showed nothing. Now, when the match's rain list has grown since the last ball, the next ball opens
under a shower: about 1,600 streaks falling at 9 m/s (light rain's drops, 2-4 mm, fall at 8-9 m/s: Gunn and Kinzer
1949) in a 40 m box that moves with the camera, the light 30% greyer (tone-mapping exposure), "RAIN" over the
ground, fading in over 0.8 s and clearing over 1.2 s, 5 s in all; then play. bat3dRain(text) shows it from the
console (?debug).

Frame time (rAF intervals, 2-2.5 s windows, this laptop, two runs each): first version, the drops moved on the CPU
and the buffer sent every frame: median 16.7 ms, 95th percentile 33.4 ms (dropped frames). Now the drops are drawn
twice, 18 m apart, and the whole set slides down and wraps, so nothing is uploaded per frame: median 16.7 ms, 95th
percentile 16.8 ms with rain against 16.9 ms without.

### 9.31 Graphics: the wall under the stands, a board that blew out, sun shadows in Fast (2026-12-12)

Looked at the view from the bowler's end, Sharp and Fast, day and night, at the pane's size and full screen; three
things looked wrong:

- **The "PLAY SHOTS" board blew out at night**: the only white panel of the boundary boards, lit (emissive 0.85)
  and under the floodlights it went over the glow's threshold (1.3) and became a white blur with no words. It is
  orange now, white letters, like the other panels.
- **The wall under the stands was a flat grey band** (2.2 m high, all round the ground, in every view). It has a
  texture now (`wallTex`, one 32 m stretch repeated): painted panels 2 m wide with their seams, darker and scuffed
  at the foot, a steel rail with its posts along the top, a barred gate into the stand, and the concrete walkway
  above with its joints and the front row's shade. Under lights it darkens with the stands.
- **Players in Fast graphics (what phones start on) stood on round blobs only** by day, so they looked pasted on.
  Each now has a sun shadow too: the floodlights' fading strip (already drawn as one batch with the blobs), turned
  away from the sun and as long as a 1.8 m man's at its height (1.8 x 51 m / 62 m = 1.5 m, drawn a third longer
  as the strip fades before its end), darker than a floodlight's (0.75 against 0.45). The same goes for players
  away from the pitch in Sharp, where the sun's real shadows do not reach. Side by side with Sharp's real shadow
  of the umpire, the two point the same way and reach about as far.

GPU time a frame (`EXT_disjoint_timer_query_webgl2`, the bowler's view at the pane's size, 470 x 506, day; ten
rounds each, old and new alternated in the same page by taking the wall's texture and the sun shadows off and on;
medians): Fast 4.70 ms old, 4.27 ms new; Sharp 9.71 ms old, 9.27 ms new. Within this laptop's noise: no cost.
Checked at 375 x 812 too (Fast); no errors, no bad state moves.

Also seen: in a hidden browser pane, timers still run but animation frames come slowly or not at all, and the
automatic step-down (fxWatch) can take a test page down to Fast, remembered in the browser. That is the test
setup, not a player's: a backgrounded tab gets no frames at all, and stalls over 250 ms are already ignored.

### 9.32 Graphics: the batting view (2026-12-12)

The batting view (from behind the batter, here in the nets) looked at in Sharp and Fast, day and night, at
1024 x 700 and at 375 x 812, in a separate headless browser (the app's own pane was not drawing frames, so its
screenshots were stale). Most of it held up: the pitch, the creases, the players, the sight screen, the boards and
the new wall. Two things were wrong:

- **The nets opened while bowling dressed the sides the wrong way round**: Warner batted in India's blue and the
  fielders wore Australia's yellow. The kits followed the view's mode (bowling or batting), and the nets are a
  batting view built on the bowling side's question. They now follow the question's side: the match's striker in
  his own team's colours.
- **At night the stands were a black band**: the towers face the field, and the crowd, lit only by the night sky,
  read 72 of 255 even for a white shirt; the ground looked empty. The crowd now shows its own colours at a fifth of
  their brightness (emissive 0.22 from the crowd's texture, at night only): a full, coloured stand, still darker
  than the field, and under the glow's threshold.

GPU time a frame for the crowd's light (night, the bowler's view at the pane's size, eight rounds alternated,
medians): Fast 2.74 ms old, 2.65 ms new; Sharp 14.58 ms old, 15.01 ms new, inside the several milliseconds Sharp
swings by between rounds on this laptop. No errors, no bad state moves.

### 9.33 The view's code: the painted textures and the bowling sums out of bat3d.js (2026-12-12)

Planned at the bowling branch's merge (docs/bowling_progress.md, After the merge). bat3d.js went from 4,606 lines
to 4,226; nothing it draws or does changed.

- **webui/b3paint.js** (new, 385 lines): the painted textures, each a picture drawn on a canvas from a seed and its
  arguments and handed to three.js, none touching the scene: the grass and the blades' bump, the pitch by its
  character and wear (PITCH_LOOK), the day and night skies, a floodlight's glow, the struck ball's trail, the crowd,
  the wall under the stands, the boundary boards, the ball's leather (BALL_KINDS), a shirt's name, number and badge,
  the bat's stickers (BATS). Moved as they were. three.js comes from `B3PAINT.init(T)` as it does for b3body.js,
  the anisotropy from `setAniso` once the renderer knows it. (Not named b3tex.js: webui/b3tex/ already holds the
  compressed surface textures.)
- **webui/b3ball.js** gains the bowling sums that were left in the view, beside the batting ones and bowlBall: the
  release meter's timings and its error and word (`REL_LEAD`, `REL_W`, `REL_SPAN`, `relErr`, `relWord`), the
  bowler's confidence after a ball (`confNext`) and its factor (`confK`), the scatter's k before the release
  (`formK`), and the record the engine is told of a ball he bowled (`bowledRecord`: where it really pitched and
  passed his stumps). The view keeps what shows them.
- **tests/test_bowl3d.py** tests those directly: the tap on the mark is 0 windows, a window late 1; the words at
  each error; a wicket after a perfect release +0.5, a six -0.3, a run out nothing, older balls fading x0.8,
  capped at -1 and 1; confidence 1, 0, -1 give x0.9, x1, x1.1; formK is control x tiredness x confidence, the
  control capped at 1.5; the record's length is where the ball pitched (the aim's for a full toss) and its line
  where it passed the stumps, off side positive for a left-hander too.

The rest of bat3d.js shares the one scene object and stays (9.19). Checked: run_all; in the browser, an over bowled
by hand (the release words, the records sent, the confidence after each ball, the over's marks) and both views by
day and night (every painted texture there), no errors, no bad state moves.

### 9.34 Timing counts for more, and no wait at the bat (2026-12-22)

Asked for by the user: matches felt slow just as the ball reached the bat (the nets did not), and a huge shot could
bring one run.

- **The wait.** The bat meets the ball 80 ms after the swipe, but the page waited 120 ms after sending the shot before
  it asked for the result, so every match ball stood at the bat in slow motion: about 70 ms on the test laptop,
  about 290 ms with 100 ms added to each request. The nets work their result out on the page, so they never waited.
- **The ball worked out in the run-up** (`engine/match.py`: `ready_balls`). With each batting question the engine sends
  what the coming ball will be for every shot he could play (intent, contact, feet, left or not, a wide, and the
  timing in steps of 1/20), rolled with a copy of the match's random stream. The page looks the shot up at contact
  (`webui/captain.js`: `b3Known`); the shot still goes to the server, where the same numbers roll it, so what is
  shown is what is scored. The same `roll` does both. About 4 kB a question. Only for one person against the
  computer, and only when the browser runs the match (`Controller.ready_balls`): never in a two-player match, where
  a page could read it. A match that ends on the ball lets it finish before the results open.
- **Where it cannot be known beforehand** (a ball he bowls himself) the page asks at once, then every 15 ms for half a
  second, then at the usual pace.
- **Timing** (`engine/ballmodel.py`: `TIMED`). For a ground shot or a big hit off the middle, how well it was timed now
  tilts each outcome directly, in place of the slopes of section 8 (which stay for blocks and leaves). A typical
  middled shot scores q 0.5, the best timing alone 0.75, a mistimed one 0.1-0.3. A T20 ball in the middle overs,
  average players, percent:

  | Shot | q | Out | Dot | 1 | 2-3 | 4 | 6 |
  |---|---|---|---|---|---|---|---|
  | Big hit | 0.75 | 6 | 4 | 13 | 3 | 27 | 46 |
  | Big hit | 0.5 | 7 | 13 | 50 | 4 | 14 | 13 |
  | Big hit | 0.1 | 11 | 20 | 56 | 3 | 6 | 4 |
  | Ground | 0.75 | 2 | 10 | 33 | 8 | 47 | 0 |
  | Ground | 0.5 | 2 | 21 | 47 | 7 | 23 | 0 |
  | Ground | 0.1 | 3 | 36 | 45 | 7 | 9 | 0 |

- **The balance.** The size is judgement. It is set so that a typical player (section 9.9's: three swipes in four within
  0.7 of the window) makes of either shot what he made before, runs against wickets, in the middle overs of a T20;
  better timing earns more and worse less. Simulated matches never say where the ball met the bat, so they are
  unchanged (`tests/test_golden.py`).
- **Tests.** `tests/test_ready.py` (the foretold ball is the logged ball, every field, over whole matches; it moves
  nothing), `timing_counts` in `tests/test_shots.py`, and the page's side in `tests/live_play.js`.
- **Not done.** The picture for a big hit that brings one run (a high ball falling short of the deep fielder) is still
  the old one.
