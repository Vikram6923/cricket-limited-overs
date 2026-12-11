# Bowling in 3D: progress (overnight, from 2026-12-12)

The plan is docs/bowling_plan.md (steps in its section 10); the research is docs/bowling_research.md. Branch
`bowling`, from batting-footwork-shots (62fdbea). Pushed to origin after each commit. When resumed: read this
file and `git log --oneline -15`, then do the **Next action**.

## Morning summary

(written at the end)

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
| 5. The bowling view | done | | three overs bowled by script (every ball kind, releases on time, late, none): right strokes, no bad states, no errors; phone 375x812 laid out; camera reworked (build log 9.23) |
| 6. The page (captain.js) | done | | Bowl yourself chip (off by default), {ball} sent, the result shown before the page moves on |
| 7. The over's pitch map, How to bowl | done | | marks on the pitch while aiming; How to bowl in the ? panel; README |
| 8. Control, tiredness, confidence | done | (with 5-7) | spread band and words in the view; tests: wayward, tired, rattled spray it more |
| 9. Swipe the ball | done | (this commit) | swipeBall graded in node; a swiped outswinger in the browser; Controls setting in ? |
| 10. Setting a batter up | pending | | |
| 11. Two players | pending | | |
| After: play, polish, extras, celebrations, rain, graphics | pending | | |

## Known problems

- The bowler's captured action (webui/b3bowl.json, git-ignored, from the motion-capture pack) is in neither this
  worktree nor the main checkout: he bowls with the built-in action. Build it with scripts/build_moves.py where the
  pack is (README) to see the real one.
- The over's marks on the pitch are kept by the page: a reload in the middle of an over loses the earlier balls'
  marks (the engine does not keep where a ball pitched).
- An lbw the engine gives can, rarely, be for a ball ball tracking would show missing (the Bayes cell is where it
  passed the stumps; the tracking replay is the 3D path). Not seen yet in play.

## Next action

Step 10: setting a batter up (plan section 4.7 and step 10): in engine/ballmodel.py a small factor on the miss and
edge odds after a change of length, line, pace or kind following a run of the same, averaging 1 over a real over's
variety; tests: neutral on real overs, a well-planned over gains a little, repeating one ball gains nothing. Then
step 11 (two players).
