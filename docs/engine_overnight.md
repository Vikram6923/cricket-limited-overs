# The 3D batting view: how other cricket games do it, and an overnight round of improvements (2026-12-06/07)

Status: **done** for this round (one commit; not pushed).

## Morning report

Everything from the plan below is in, checked in the browser (desktop and a phone-sized screen), and the two test
files pass. What is new in the 3D batting view:

1. **Real strokes** (webui/b3shots.js). The swipe still says only where, how and when; the view now picks the
   cricket shot a batter would play to that ball in that direction, from 19: forward and back-foot defence, the
   straight, cover, square and on drives, the flick, the glance, the late cut, the cut, the back-foot punch, the
   pull, the hook, the sweep and slog sweep (spinners only), the lofted straight and cover drives, the slog over
   midwicket and the upper cut. Each has its own blade angle at contact, a two-pose follow-through and footwork
   (back and across for a cut, the front leg cleared for a slog, down on one knee for a sweep). Its name is shown
   after the ball. A front-foot stroke now puts the head over the ball.
2. **Full screen** (⛶ or F): the view fills the screen, landscape on a phone, with the score at the top; between
   balls a tap on the view or *▶ Bowl* bowls the next one.
3. **Levels**: Easy / Normal / Hard scale the timing window (x1.5 / 1 / 0.7); the batter's rating still counts.
4. **Replays** of sixes, fours and wickets (not an lbw, which has its ball tracking): side-on, slow motion through
   the stroke, then after the ball; a tap or Space skips. Can be turned off under *?*.
5. **The TV camera** (🎥 or C): high behind the bowler's arm, zoomed in, following the ball after the hit; the
   swipe is turned to match (down the screen is straight back past the bowler).
6. **A swipe streak**: a white line follows your finger or mouse and fades.
7. **Nets** (*Practise in the nets* under *?*): practice balls that do not count, from pace, left-arm swing,
   off-spin or leg-spin as you pick, judged exactly as in the match; a timing chart shows every ball (early to
   the left, late to the right, green middled, amber edged, red missed) with the runs, the outs and your average
   timing. *Leave* goes back to the match ball as it was; the match's own *Next ball* leaves too.
8. **Graphics** (asked for during the night): the outfield as on television (bold mowing stripes along the
   pitch, the fielding circle painted in dashes, a bump-mapped grain in the turf), image-based light from the sky
   and the grass on the players and their kit, softer sun shadows, a lens vignette, a willow bat with stickers,
   and the crowd jumping up while it roars for a boundary or a wicket.
9. **Fixes found in play**: the camera and trail no longer chase a ball that only went through to the keeper; in
   the full-window mode the view ignored every key (a fixed element has no offsetParent), so Space fell through
   to the page and bowled the match ball; on a phone the hint sat over the buttons.

How to see it: run the web UI, start a T20 or ODI and bat with *Play shots* on; open *?* in the view for the
level, replays, nets and the rest.

Not done, or worth knowing:
- No full innings was played through the match flow: the bug hunt was 60+ practice balls in the nets (no errors,
  no stuck states) plus single match balls, so the server side of a match was barely exercised.
- The nets' outcomes are made in the page from the contact and the shot (a rough guide), not by the engine.
- Stroke poses are a first pass: the sweep's back knee does not quite touch the ground, and an early shot meets
  the ball well out in front (true to the timing, but it looks stretched).
- Not checked on a real phone (only a phone-sized browser window), so full screen and landscape lock on iOS and
  Android are untested.

## 1. What other cricket games do (research)

How much could be found: the studios behind these games have published almost nothing on how they work inside, so
most of this comes from manuals, store pages, reviews, forums and guides. Several review sites refused automated
reading (Medium, techpp, The Cricketer, UX Planet, GameFAQs: HTTP 403), so some claims rest on search summaries of
those pages.

### EA Sports Cricket 07 (HB Studios, 2006), and its browser port

- **The "decompiled" Cricket 07** is [Dhaiwat10/cricket07-browser](https://github.com/Dhaiwat10/cricket07-browser)
  (MIT): a *static recompilation*, not a decompilation. Ghidra lists the functions, a script turns each x86 function
  into C (about 31,500 functions and 1.3 million instructions), and that is compiled to WebAssembly, with
  Direct3D 8 rebuilt on WebGPU. The result is machine-made C with no names, so it does not explain how the game
  plays, and the game's own files (EA's copyright) are not in it. The forks
  ([R0nit-Mathur/cricket07](https://github.com/R0nit-Mathur/cricket07), "The Micky Edit";
  [01ananto/cricket07-NewLook](https://github.com/01ananto/cricket07-NewLook)) change rosters and kits only
  (`game/Data/data.gob` holds the player and squad records). Nothing in them names a batting, physics or AI
  function. **What can be learnt from it is engineering, not gameplay:**
  - deterministic lockstep netplay (`host/sched.c`, `host/netplay.c`, ported from a Rugby 06 browser port);
  - Hor+ widescreen (wider screens see more at the sides, not less at the top and bottom);
  - touch steering the menu cursor;
  - each translated function checked against a CPU emulator on random inputs (`tests/difftest.py`).
  Using the port itself as a front end is the separate, parked idea in the project's notes (it needs a copy of the
  game).
- **The controls, from reviews and the developer diary**
  ([GamesRadar](https://www.gamesradar.com/cricket-07-swings-in),
  [Hexus](https://hexus.net/gaming/features/ps2/6696-ea-sports-cricket-07-pc-ps2/?page=2),
  [Worthplaying diary](https://worthplaying.com/article/2006/11/2/news/37478-cricket-07-ps2pc-developer-diary-1)):
  - The "Century Stick": the **left stick picks the foot** (front or back), and the **right stick plays the
    shot**: its direction is where the ball goes, and the timing of the flick is judged.
  - By default **the game chooses the foot** from the length. Manual footwork is an advanced option.
  - **Lofted shots and charging down the pitch** are held on the triggers, as modifiers.
  - A **timing gauge** after each shot shows how well, or how badly, it was timed. Reviewers singled it out as
    the fix for older games where nobody could tell why a shot went wrong.
  - On PC, the 2005 game used W + an arrow for a back-foot shot and S + an arrow for front foot; a tap hits
    softer and a longer press harder ([manual](https://manualmachine.com/gamespc/cricket2005pcgamecontrols/1119298-user-manual)).

### Big Ant (Don Bradman Cricket 14, Cricket 19, 22, 24, 26)

- Batting is **footwork + shot choice + timing**. "Full 360 shot delivery with no shot markers", and "realistic
  edges and ball movement off players" ([Wikipedia](https://en.wikipedia.org/wiki/Don_Bradman_Cricket_14)).
- Footwork in the wrong direction is overridden and shown as poor footwork while the right shot is still played
  ([Big Ant board](https://board.bigant.com/t/front-foot-vs-back-foot/1167)).
- **Confidence changes the windows**: low confidence gives smaller timing zones and a wider cone of where the
  ball goes; high confidence the reverse ([PlanetCricket](https://planetcricket.org/forums/threads/cricket-24-general-discussion.120478/page-809)).
- A **post-shot analysis**: timing, direction and the type of shot
  ([Sportskeeda preview](https://sportskeeda.com/esports/cricket-24-ps5-preview-a-full-toss-ball-can-six)).
- Cricket 22 brought arcade-style bowling with **after-touch** (steering the ball after release), and direct-hit
  fielding ([Wikipedia](https://en.wikipedia.org/wiki/Cricket_22)).

### Codemasters, Brian Lara International Cricket 2005 / 2007

- TV-style coverage throughout, with ball tracking shown; difficulty from "Slog" to "Test", which makes both
  batting and bowling harder ([Wikipedia](https://en.wikipedia.org/wiki/Brian_Lara_International_Cricket_2005)).

### Real Cricket (Nautilus Mobile; Krafton India publishes it since 2025)

- **650+ "motion-tuned" shots** in Real Cricket Swipe (500+ in Real Cricket 24), sorted into normal, Gold and
  Platinum shots; 20+ tunable gameplay settings (batting aggression, strike rate, bowling speed, swing, spin,
  fielding accuracy, running) ([App Store](https://apps.apple.com/app/id6738698616)).
- Swipe batting: direction and timing in one gesture; joystick optional. The studio is ex-Gameloft.
- In the same family (Dream Cricket 2024): **swipe where you want it to go**, a **timing indicator** by the pitch
  map, and **Grounded / Lofted buttons** under it; a six needs a well-timed lofted shot
  ([guide](https://gamingonphone.com/guides/dream-cricket-2024-beginners-guide-and-tips)).

### Stick Cricket (Stick Sports, Flash 2004; Stick Cricket 2, Live, Clash)

- **Choose a side (left or right) and time it**; that is all. "Simple to play but difficult to master"; later
  versions added a timing bar ([App Store](https://apps.apple.com/app/id6444344271),
  [techpp review](https://techpp.com/2015/03/31/stick-cricket-2-review/)).
- Side-on 2D stick men; a quick ball-to-ball rhythm; sixes come with "unrealistic frequency", and that is the fun.
  Stick Cricket Live is the 3D one and kept the high scores.

### Browser games (CrazyGames)

- **Cricket Red** ([page](https://www.crazygames.com/game/cricket-red)):
  - **touching down is the timing** ("touch as the ball arrives"); a touch without moving is a safe push;
  - **swipe direction is where it goes; a short swipe keeps it down, a long one lofts it**;
  - **the game picks the stroke** for the ball (22 strokes: drives, pulls, cuts, sweeps, ramps, lofts);
  - keys: arrows aim, W defend, S attack, D loft, Ctrl/Q back foot, Shift/E sweep or ramp, L leave;
  - bowling: tap a spot, release on a meter (early = short, late = full, too late = no-ball);
  - running is your own call (Run / Hold / Cancel); 13 net drills with a timing chart; Easy to Legend.
- **Cricket Superstar League**: drag left or right, nothing else (59k votes, 8.6).

### What they agree on

1. **One gesture: where, and when.** Direction picks where the ball goes, timing decides how well. Stick Cricket
   gets away with two directions.
2. **The game picks the stroke and the foot** from the length and line by default (Cricket 07, Cricket Red),
   with manual footwork for experts. What the player sees is a *real cricket shot* each time: a cover drive, a
   pull, a cut. That variety is what Real Cricket sells (650 shots).
3. **Loft is a separate choice** (a trigger, a button, or a long swipe).
4. **Tell the player why** after each ball: early or late by how much, foot, direction (Cricket 07's gauge, Big
   Ant's analysis).
5. **Skill sets the windows**: confidence (Big Ant), batter rating, difficulty level (BLIC, Cricket Red).
6. **TV presentation**: replays of the big moments, ball tracking, a broadcast camera.
7. **A place to practise** (nets, drills, a timing chart).

## 2. Where our view stands against that

Already there (docs/physics_play_research.md, sections 8-9): direction + timing in one swipe, a loft toggle (L /
Shift), tap to block, a timing meter and words after each ball, edges and misses from where the bat met the ball,
windows set by the batter's rating and how settled he is, ball tracking for lbw, real ball physics, skinned bodies,
night games, sound, a lag calibration.

Missing, by what the games above show matters:

| Gap | Seen in | Size |
|---|---|---|
| **One generic swing for every shot**: the bat lerps from the backlift to the ball and on along the aim, so a pull, a cut and a drive look alike | Real Cricket, Cricket Red, every console game | medium |
| **The view is small** inside the page (about 400 px wide on a laptop); no full screen, no landscape | every mobile game is full screen | small |
| **No replay** of a six, a four or a wicket | BLIC, Big Ant, Real Cricket | medium |
| **No difficulty**: the window is set by the batter only | BLIC, Cricket Red, Real Cricket | small |
| **One camera** (behind the batter) | Big Ant, Real Cricket offer the broadcast view | medium |
| **No nets** to practise timing | Cricket Red, Big Ant | medium-large |
| Trail and the far camera on a ball that only went through to the keeper | (found in play) | small |

## 3. Plan for the night

Each step is checked in the browser before the next; all of it goes into one commit at the end, as the project
asks.

1. Fixes from play (the keeper's take drawn as a big hit, others found on the way).
2. **Strokes**: a small library of real shots picked from the length, line, direction and intent (forward defence,
   back-foot defence, drives straight / cover / on, the cut, the pull, the flick off the pads, the sweep against
   spin, the late cut / glance, the leave with the bat up, lofted versions with a high finish). Each has its own
   backlift, path to the ball and follow-through; the feet follow the stroke.
3. **Full screen**: a button (and F) that makes the view fill the screen, landscape on a phone.
4. **Difficulty**: Easy / Normal / Hard, scaling the timing window (and the pitching-spot aid on Easy).
5. **Replays** of sixes, fours and wickets from a side-on and a bowler's-end camera, in slow motion; a tap skips.
6. **Broadcast camera** as an option (behind the bowler), with the swipe mapped through the camera.
7. **Nets**, if time allows.

## Night log

- 23:49 Started. Research done (above); the view played in the browser.
- Strokes: the library and the choice (b3shots.js), the bat's path to the ball along the stroke's blade, the
  follow-through keyframes, the feet; checked side-on for the pull, cut, cover drive and lofted drive.
- Full screen, the score in the view, tap to bowl, levels.
- Replays (side-on, slow motion, then after the ball); the first frame showed a stale pose (fixed); the chips
  hid the action (hidden during a replay).
- The TV camera: first too close (the umpire and the non-striker in the way), moved back to 68 m behind the
  stumps at 11 m up with a narrow lens; the swipe mapped through it.
- The swipe streak.
- Answered the questions, paused; carried on when told to.
- Nets with the timing chart; leaving mid-ball waits for the ball to finish.
- Poses: the sweep goes down on one knee (longer stride, back toe up, knee towards the turf); front-foot strokes
  lean over the ball.
- Graphics, as asked during the night: outfield, image-based light, shadows, vignette, bat, crowd.
- Bug hunt: 60 random nets balls over the four kinds of bowler, no errors or stuck states; found and fixed keys
  being ignored in the full-window mode, and the phone layout.
