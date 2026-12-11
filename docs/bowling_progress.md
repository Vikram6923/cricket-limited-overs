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

(none yet)

## Steps

| Step | Status | Commit | Checked |
|---|---|---|---|
| 0. Branch, plan docs, this file | in progress | | |
| 1. Data: line and length tables | pending | | |
| 2. Engine: ball_of, bowled, delivery(ball=) | pending | | |
| 3. The ball from the aim (b3ball.js) | pending | | |
| 4. The computer's batter (b3cpu.js) | pending | | |
| 5. The bowling view | pending | | |
| 6. The page (captain.js) | pending | | |
| 7. The over's pitch map, How to bowl | pending | | |
| 8. Control, tiredness, confidence | pending | | |
| 9. Swipe the ball | pending | | |
| 10. Setting a batter up | pending | | |
| 11. Two players | pending | | |
| After: play, polish, extras, celebrations, rain, graphics | pending | | |

## Known problems

(none yet)

## Next action

Commit the plan docs and this file; then step 1: read scripts/build_hawkeye.py and the raw CSV columns.
