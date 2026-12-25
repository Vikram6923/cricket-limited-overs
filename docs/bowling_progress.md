# Bowling in 3D: progress (overnight, from 2026-12-12)

The plan is docs/bowling_plan.md (steps in its section 10); the research is docs/bowling_research.md. Branch
`bowling`, from batting-footwork-shots (62fdbea). Pushed to origin after each commit. When resumed: read this
file and `git log --oneline -15`, then do the **Next action**.

## Morning summary

**All 11 steps of the plan are built, tested, committed and pushed on `bowling`** (no PR, nothing merged).

What you can do now: in a match, turn on the 🎯 *Bowl yourself* chip beside the bowler's plan (off until you turn it
on). Drag the marker on the pitch (or the arrows), pick the ball (1-6), press Bowl and tap as the dot crosses the
mark. The engine decides the outcome from where the ball pitched and passed (Bayes on the Hawk-Eye cells, honest
over 20,000 balls), and the computer's batter plays a stroke that fits it. *How to bowl* and *Controls: Swipe* are in
the ? panel. In a two-player match the bowler can do the same while the batter picks an intent and guesses the
length.

| Step | Commit | What |
|---|---|---|
| 1-2 | cabad86 | line x length tables from ball tracking; the engine rolls a bowled ball by Bayes on its cell; wides from where it passed; REPEAT anti-exploit |
| 3-4 | d9a38d1 | the ball from the aim (scatter by control, release, tiredness); the computer batter (b3cpu.js) |
| 5-8 | 735e8a1 | the bowling view, camera, marker, kinds, release meter, the page chip, over marks, How to bowl, the spread band (control, tiredness, confidence); fixed an old "TOE is not defined" crash on a missed ball |
| 9 | ef31c65 | swipe bowling (expert setting) |
| 10 | c2bcde9 | setting a batter up (a change of length after a run beats the bat a little more; neutral over real overs) |
| 11 | c2bcde9, 35c4425 | two players: bowler in 3D, batter's intent and length guess (neutral for any fixed guess) |
| polish | e9cdb89 | Space skips on when bowling; celebrations for fifties, hundreds and the win; rain over the ground |

Checked: run_all 36 of 36 before each commit; `python tests/test_bowling.py --full` after the last engine change
(T20 22,054 and ODI 20,432 balls, every rate inside 3 SE); overs bowled in the browser for pace and wrist spin,
both camera sizes, 375x812; a two-tab two-player room.

**Needs your decision** (details under Known problems): mixed overs (three good balls and a yorker) take 1.30-1.38x
the engine's wickets at the death, past the 1.3 "no exploit" bound that single aims keep. This was there before
step 10. I did not change the engine overnight.

Uncertain or unfinished: the sizes of the set-up (x1.12) and guess (15%) effects and of confidence (x0.9-1.1) are
judgement, with no data behind them; the bowler's captured action (b3bowl.json) is not in this checkout, so he bowls
with the built-in action. The overnight polish list (below, under Next action): playing it, celebrations and rain
done; animation and graphics only partly (a stroke stepped through; the one new effect measured free), as nothing
there measured as broken or slow.

## Decisions (agreed before the night)

- Section 12 defaults: Normal controls (aim + a release tap); Key moments; the run-up shortened (x0.7) after the
  first ball of an over; the Hawk-Eye raw files may be downloaded again; step 8 (control, tiredness) before
  step 10 (setting a batter up).
- Push `bowling` after each commit; never main, never force, never merge, no PR.
- Dev server for checks: "web-ui-test" (port 5071).
- Tests format: bowling in 3D stays off in Tests (plan section 1); only checked that nothing breaks.
- Plan corrections: (a) the "same random numbers" test checks the same number of draws per ball (the match stays
  on the same random stream) and that a factor of 1 gives the identical result, not identical results overall;
  (b) no tap at the release = a middling release (k 1.0); a tap clearly early or late = 1.6; (c) the Bayes step by
  phase where the data has the over, else without phase (written down below); (d) tiredness and a wayward
  bowler widen the scatter only; the calibration point is an average bowler early in a spell.
- Two players (step 11): one bowls in 3D, the other watches and picks an intent (and may guess a length).

## Decisions made during the night

- **Setting a batter up (step 10) moves only what comes of beating the bat**: a dot, bowled, lbw, caught behind
  (the plan's "miss and edge odds"), x1.06 after two of a length, x1.12 after three or more, normalised to 1 over
  real overs; only length and line count (the data has no kinds or speeds to keep a change of pace honest).
- **The guessing game (step 11) is neutral against real bowling for any fixed guess**: right, beaten 15% less;
  wrong, more by 0.15 x p/(1-p). The batter in a two-player match does not face the ball in 3D (both choose at
  once, so the ball is unknown); he picks an intent and may guess the length.
- **Bowling controls: Normal is the default, Swipe in the ? panel** (step 9).

- **The wide is called by the engine, not the page** (plan 4.3 said the page decides). The page sends where the ball
  passed; the engine calls it by Bayes from where tracked wides and legal balls passed, at its own wide rate for
  the bowler, with the ball's first random number. Safer (the server trusts nothing) and honest: umpires in the
  data call a ball 1.2 m outside off wide about half the time (the batter had often moved across).
- **Cells of length x line**: 5 lengths (full toss, yorker, full, good, short) x 5 lines (wide leg, legs, stumps,
  corridor, wide off). Each cell's outcome rates are shrunk towards the overall rate by 200 pseudo-balls (rare
  cells had noise factors up to 13x), each phase towards all phases.
- **No exploit needed more than the data** (plan 4.5): real yorkers at the stumps take 1.5-3x the wickets, measured
  at the rate real bowlers bowl them (0.5-4% of balls). So a length bowled to the same batter at more than 2x its
  real share (over his last 12 hand-bowled balls) has what helps the bowler shrunk (engine/ballmodel.py REPEAT);
  what hurts him stays. This is the anti-repetition half of step 10, brought forward. With it, no aim (with a
  typical scatter) takes wickets at 1.3x the engine's rate unless it also costs 20% more runs (a gamble).
- **Plan test adjusted**: "short concedes more than good" does not hold at the T20 death in the IPL data (back of a
  length does well there), so that check skips the death.
- **Same random numbers** (plan 9): tested as planned in the agreed form: a hand-bowled ball with no tilt and the
  wide at the engine's rate gives the identical match (no no-balls on either side for that check).
- **The 20,000-ball honesty test is `python tests/test_bowling.py --full`** (5 minutes on 4 cores); run_all runs a
  third of it (about 7,000 balls a format, 2 minutes), else every check before a commit took 10 minutes. The full
  run passed (T20 22,033 balls, ODI 20,597; every rate inside 3 standard errors; build log 9.21) and is to be run
  again whenever the engine's side changes.
- **The bowling question now carries the fielders** (q.field for both sides): the 3D view needs them at the
  bowler's end too. tests/test_look.py said otherwise and was changed.
- **Bowl yourself is off until turned on** (its own setting, lo.bowl3d), unlike Play shots: bowling every ball by
  hand takes longer than setting the bars, and a captain who only sets plans should not meet it unasked.
- **The release mark is the front foot landing, 0.3 s before the ball is let go**, the window 0.12 s (x the
  level; Easy has no release). The ball must be drawn at the release, so a tap after it counts as no tap.

## Steps

| Step | Status | Commit | Checked |
|---|---|---|---|
| 0. Branch, plan docs, this file | done | e13092f | |
| 1. Data: line and length tables | done | cabad86 | delivery_*.json built; hawkeye_data.js byte-identical; Test pace median length 7.21 m |
| 2. Engine: ball_of, bowled, delivery(ball=) | done | cabad86 | exact Bayes, wides, no-balls, same draws, no exploit; honest over 20k balls a format (--full); run_all 36/36 (test_look updated) |
| 3. The ball from the aim (b3ball.js) | done | d9a38d1 | tests/test_bowl3d.py: scatter, strays, no-balls, speeds, swing/cut/turn signs |
| 4. The computer's batter (b3cpu.js) | done | d9a38d1 | tests/test_bowl3d.py: a real stroke for the ball, contact as the result needs, dots a mix |
| 5. The bowling view | done | 735e8a1 | three overs bowled by script (every ball kind, releases on time, late, none): right strokes, no bad states, no errors; phone 375x812 laid out; camera reworked (build log 9.23) |
| 6. The page (captain.js) | done | 735e8a1 | Bowl yourself chip (off by default), {ball} sent, the result shown before the page moves on |
| 7. The over's pitch map, How to bowl | done | 735e8a1 | marks on the pitch while aiming; How to bowl in the ? panel; README |
| 8. Control, tiredness, confidence | done | 735e8a1 | spread band and words in the view; tests: wayward, tired, rattled spray it more |
| 9. Swipe the ball | done | ef31c65 | swipeBall graded in node; a swiped outswinger in the browser; Controls setting in ? |
| 10. Setting a batter up | done | c2bcde9 | g on dot/bowled/lbw/caught behind after a run; neutral over real overs (test); planned overs gain 1-3% |
| 11. Two players | done | c2bcde9 (engine), 35c4425 (page) | bowler in 3D, batter intent + guess (GUESS_G, neutral); test_multiplayer + two-tab browser check |
| After: play, polish, extras, celebrations, rain, graphics | pending | | |

## After the merge (decided 2026-12-12; done on branch bat3d-split, build log 9.33)

A refactor of webui/bat3d.js (4,606 lines), on its own branch from main once this one is merged, not here:
- the texture painters (grass, pitch, crowd, boards, wall, ball, bat: seed in, canvas out, no scene) into a
  module of their own;
- the bowling sums (the aim, the cell a ball lands in, the over's marks) into b3ball.js beside the batting ones,
  tested from Python as tests/test_judge.py does for batting.
The rest shares the one scene object and stays (build log 9.19). Run all tests and check the view in the browser.

## Known problems

- **The ODI fours rate is the closest to the honesty bound**: the full run after steps 10-11 (T20 22,054 balls, ODI
  20,432) passed every rate inside 3 standard errors, but ODI fours sat at z -2.9 (-2.6 before step 10). Real
  bowling drawn ball by ball gets slightly fewer fours than the engine in ODIs; worth a look if it ever fails.

- **Mixed overs beat the "no exploit" bound: accepted (Vikram, 2026-12-12).** Section 9's bound is for one spot
  aimed every ball and holds (best: a good length at the stumps, 1.23x wickets). Three good balls and a yorker at
  the stumps take 1.30x the engine's wickets in a T20 death over (0.98x runs) and 1.38x in an ODI death over (0.85x
  runs), since REPEAT counts lengths, not plans (true before step 10, which adds 1-3%). Decision: keep it, as good
  death bowling that real death specialists also get wickets from. The engine is unchanged; a cap on plans (a
  KL-style REPEAT over the batter's recent cell mix) stays an option if it ever plays as too easy.

- The bowler's captured action (webui/b3bowl.json, git-ignored, from the motion-capture pack) is in neither this
  worktree nor the main checkout: he bowls with the built-in action. Build it with scripts/build_moves.py where the
  pack is (README) to see the real one.
- The over's marks on the pitch are kept by the page: a reload in the middle of an over loses the earlier balls'
  marks (the engine does not keep where a ball pitched).
- An lbw the engine gives can, rarely, be for a ball ball tracking would show missing (the Bayes cell is where it
  passed the stumps; the tracking replay is the 3D path). Not seen yet in play.

## Next action

Overnight polish list (after steps 1-11):

- [x] Play it: a T20 chase bowled in the browser (pace and spin, the TV camera, a wicket and its replay). Found
  and fixed: Space did not skip on after the ball in bowl mode (build log 9.28).
- [x] Celebrations: fifties, hundreds, 150s, 200s and the win in 3D (build log 9.29); wickets had them already.
- [x] Rain: a shower in the 3D view after a rain break, measured free (build log 9.30).
- [~] Animation: a computer late cut stepped through with bat3dAt from the side (before, at and after contact):
  the body and bat move through the stroke without a broken pose. bat3dAt does not move the ball, so ball-on-bat
  timing cannot be judged that way; the celebrations were checked by numbers (hands and bat heights), not frames.
- [~] Graphics: the one new effect (rain) measured before and after and made free (build log 9.30). No other
  graphics changes tonight: nothing measured as slow, and each change risks the phones. At 375x812 (this laptop's GPU, so an upper
  bound on a phone's smoothness, not a phone measurement) the bowling view held 16.7 ms median, 16.8 ms 95th
  percentile while aiming, through a ball, and under the rain. A real phone is still to be tried.
- [x] Graphics, a second pass (asked for on 2026-12-12): the wall under the stands textured, the white board that
  blew out at night recoloured, sun shadows by day in Fast; measured free (build log 9.31).
- [x] Graphics, the batting view (2026-12-12): the nets opened while bowling now dress the sides right; the crowd
  shows at night (build log 9.32).

Done for the night (e9cdb89). If more time: frame-by-frame checks of more computer strokes from the bowler's camera,
(the mixed-overs bound is decided: accepted, see Known problems).

## After the plan (2026-12-24, not committed)

How everyone moves was checked against films and frame by frame: [movement_checks.md](movement_checks.md). How fast the view
is: [graphics_speed.md](graphics_speed.md).

- **Camera**: closer and lower behind the bowler, narrowing while you aim and easing out in the run-up, so the batter is
  about twice as large on a phone; the umpire no longer hides the pitch (`bat3d.js`: BOWL_POS, bowlLens).
- **Field map**: a small round map of the fielders, batting and bowling (`mapDraw`; setting "Field map"). When you bowl it
  is a button: Defend, Normal, Attack, the same plan as the bars, and the fielders move to it.
- **Tests**: *Bowl yourself* works in a Test (docs/test_design.md).
- **Small phones**: the list of balls ran off the top of a very low picture; it is two columns there now.
- **Loading** (`bat3d.js`: warmUp, render): everyone in the middle has his near and far shaders made before the first ball.
  They were made in the first run-up, which stood still for 0.5-0.9 s. The empty ground is no longer drawn first: opening
  the 3D view took about 5 s instead of 6 on this laptop, 10 s instead of 13 the first time in a new browser.
