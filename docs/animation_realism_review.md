# Making the 3D cricket players feel real

> This review records the baseline before the fixes. See [validation results](animation_validation.md) for the current measurements and remaining limitations.

**Recommendation** — Keep the current Three.js rig. Start with three moments a player can judge immediately, even on a phone. A middled drive must visibly meet the bat. The bowler's hand must travel through release. A diving fielder must actually reach the ball before getting up. Fix those before spending time on a larger animation library.

This is a review of the current working tree. No match logic or animation code was changed. The [offline measurement script](../scripts/audit_animation.mjs) runs the existing pose functions against the supplied gear. The numbers describe controlled examples, not the frequency of problems in matches.

## What the engine already does well

- [b3body.js](../webui/b3body.js) separates the joint rig, two-bone inverse kinematics (IK), gait, sampled motion and the final skinned player. This lets the engine reposition a hand or plant a foot while retaining different player appearances.
- [b3shots.js](../webui/b3shots.js) supplies 25 authored stroke profiles. [Batting strokes](batting_strokes.md) already describes timing, footwork and technique. The engine can make a specific cricketing choice before it animates that choice.
- [bat3d.js](../webui/bat3d.js) already has the delivery path, the judged outcome, event times and replay machinery. Use those as constraints. The renderer should never turn an edge into a middle or change a run-out to accommodate a pose.
- The local capture file contains a get-up clip. The optional `b3bowl.json` was absent here. All bowling results below concern the procedural action. The optional action has a separate crease correction in `fitBowler` and needs its own tests.

## What modern games demonstrate

| Published evidence | What to borrow here |
| --- | --- |
| Big Ant's [Cricket 26 February notes](https://board.bigant.com/t/extended-patch-notes-3-feb/4684) describe work on batting animation, fielder handedness, backing up and boundary movement. Its [June notes](https://board.bigant.com/t/extended-patch-notes-25-june/4899) cover throw speed and close reactions. | Give each return an appropriate hand, preparation time, release and receiver. Show a second fielder anticipating a miss. A believable play involves people away from the ball too. |
| [Krafton describes Real Cricket](https://krafton.in/games/real-cricket/) as having more than 650 batting animations and captured catching and fielding. [Nextwave shows professional cricket motion capture for WCC3](https://www.youtube.com/watch?v=o9lbQ_02vSw). | Use reference performances for timing, balance and recovery. First add contrast within the most common actions. The advertised count says little about whether any individual hit connects. |
| Epic documents [motion warping](https://dev.epicgames.com/documentation/en-us/unreal-engine/motion-warping-in-unreal-engine) to align movement to a target during a selected interval and [pose warping](https://dev.epicgames.com/documentation/en-us/unreal-engine/pose-warping-in-unreal-engine) for orientation and stride. | Adapt the idea in JavaScript. Adjust a fielder's last two steps to meet a catch at a specified place and time. Keep the planted foot fixed while the upper body turns. |

The game sources document features and development priorities. They do not disclose a proprietary animation solver. The techniques and thresholds below are engineering proposals for this project.

## 1. Batting — keep the blade on the ball

### Evidence at the instant of impact

I ran 144 deliberately on-time shots on 36 seeds per batting hand and delivery type, mixing ground, loft and block. All were judged `middle`. The sample covered 14 profiles. For each, I transformed the ball centre into the standard bat's local frame, measured the nearest point on every blade triangle and subtracted the ball radius. An overlap counts as zero gap.

| Measurement | Live | Replay |
| --- | ---: | ---: |
| Gaps over 5 cm with the intended `strike()` pose | 0 / 144 | 0 / 144 |
| Gaps over 5 cm after posing and clearance | **49 / 144** | **55 / 144** |
| Final visible gap, median / 95th percentile / max | 1.4 / 16.7 / 23.0 cm | 2.0 / 15.9 / 22.9 cm |
| Final gap at physical radius, 95th percentile | 20.0 cm | 19.2 cm |
| Movement of the blade point 59 cm from the grip during correction, median | 11.9 cm | 12.3 cm |
| Larger hand-to-grip error, 95th percentile | 9.8 cm | 7.8 cm |
| Peak speed of that blade point during downswing, median across shots | 46.1 m/s | 21.8 m/s |

The displayed ball already uses **1.9 times** the physical radius near the batter. All 144 intended poses touched or overlapped that sphere. The problem appears in the subsequent adjustment. A good first reproduction is seed 15, left-handed straight drive against pace, with **23 cm** of daylight at contact. The issue also appears in blocks (16 of 48 live examples), so changing only power hitting would miss it.

**Where it happens.** In [bat3d.js](../webui/bat3d.js), `strike` (~3274) computes the intended position. `padFix` (~3226) can adjust foot targets by up to 25 cm. `setBat → clearPose` (~2919–2973) can then turn the bat by 20° about the hands and slide it by 8 cm. A 20° rotation alone moves a point 59 cm down the bat by about 20.5 cm. The final pass scores clearance without requiring that the blade still meet the ball. `placeBat` also aligns one axis, leaving no independently authored roll of the bat face.

### Changes in order

1. **Solve contact once per shot.** Use the existing impact coordinates from `meet` in [b3ball.js](../webui/b3ball.js) to select a point on the face or edge of the chosen blade. Give each stroke a face angle and roll. Map the local point to the physical ball surface, using the face normal and ball radius. Back out the grip position from that transform. Keep the larger display radius solely for visibility.
2. **Keep that point fixed during clearance.** Rotate around the contact point, refit both hands, and try small pelvis, shoulder and stride adjustments. Reject unreachable wrists and large pad penetrations. If a pose is impossible, try another compatible stance within the same stroke family. Never move the ball or rejudge the input. Use a small precomputed blade proxy in play and exact mesh checks offline.
3. **Ease into the solution.** Blend from a neutral preparation into the solved shot. Distribute correction across the final part of the downswing and the start of the follow-through so there is no single corrected frame. Plan foot movement before planting. Allow heel lift and toe pivot after planting, with the support point fixed. Store the contact transform, foot plants and wrist targets on the shot for replay.
4. **Keep live input responsive.** `batPose` (~3166) typically has 80 ms after an on-time swipe. Replay often uses about 280 ms. The measured speed includes clearance motion and is a diagnostic for snapping, not a real-world bat-speed estimate. Use the existing line and length anticipation to begin a reversible load and lower the hands before commitment. Let input choose the final swing plane and roll. Avoid revealing the judged result early. Keep the input window unchanged. At contact the front ankle differed by up to 11.3 cm between live and replay, so share that pose even when replay shows a fuller preparation.

### Give the strokes different body mechanics

`B3BODY.batter` (~470) largely derives pelvis and trunk turn from hand position. Introduce a few independent curves in the existing stroke profiles. [Peploe and colleagues](https://pubmed.ncbi.nlm.nih.gov/30500770/) associated pelvis–thorax separation at downswing onset, lead-elbow extension and wrist uncocking with maximum bat speed in a range-hitting task. Use these as controls for powerful shots. The study does not establish one ideal pose for every stroke.

| Shot | What a viewer should see |
| --- | --- |
| Forward defence | Head settles over a bent front knee, top hand leads, bottom hand softens and the bat stops close to the pad. |
| Cover drive | Front foot takes the load, chest follows the hips, front elbow extends and the bat travels along the intended line before wrapping. |
| Pull versus cut | A pull rotates around the back hip with a horizontal swing. A cut creates space, waits longer, then extends the hands square. |
| Sweep versus slog sweep | A low, stable base and head over the line for the sweep. More separation, extension and a higher finish for the slog sweep. |
| Edge, miss and leave | Respect the edge side, preserve daylight on a miss and withdraw hands deliberately on a leave. Begin the batter's reaction only after the ball passes. |

## 2. Bowling — carry momentum through the crease

I evaluated 24 procedural combinations across both arms, pace and spin, two release heights per type, and run-up updates at 30, 60 and 120 Hz. At each transition I compared world joint positions 10 microseconds before and after it with no extra gait advance. These are instantaneous pose discontinuities, not normal distances travelled in one frame.

| Boundary in [b3body.js](../webui/b3body.js) | Larger ankle jump, median / max | Bowling hand jump, median | Head jump, median |
| --- | ---: | ---: | ---: |
| Run-up into bound | **43.1 / 80.2 cm** | 33.4 cm | 10.1 cm |
| Back-foot contact | **33.0 / 36.8 cm** | 0.6 cm | 0.6 cm |
| Delivery into running follow-through at +200 ms | 15.3 / 24.8 cm | **26.9 cm** | 10.8 cm |

**Keep two successes.** The hand reached the release coordinate and the front ankle stayed on its target from front-foot contact to release, both within the diagnostic's rounding precision. A release-position test alone misses the following problems.

- **Final strides.** `gait` accumulates phase from frame time. `bowl` (~380) switches to a prescribed bound irrespective of which foot is supporting the run. Work backwards from back-foot contact, fit the last two strides to the remaining distance and arrive at take-off on the correct leg. Blend the airborne limbs from their actual position and velocity. Preserve the support foot until toe-off.
- **Front knee pops at back-foot landing.** The bound's front ankle ends 0.10 m above its base height because the sine term returns to zero. The next branch begins at +0.42 m. Share one endpoint and tangent for that leg across the two branches. Keep the back foot on its mark. This is the smallest isolated fix to try first.
- **Release looks like a pause.** The median hand speeds in the 5 ms immediately before and after release were **0.34 → 0.96 m/s** for pace and **0.26 → 0.82 m/s** for spin. The arm curve eases into its endpoint and the hand is blended towards a stationary `D.rel` over ±60 ms. The combination suppresses motion exactly when the arm should be travelling through. Fit the arm arc and shoulder position in advance, then apply a smooth positional offset that preserves a nonzero forward tangent at release. Validate the direction and speed curve against side-on reference footage. Hand and ball speed need not be equal.
- **Follow-through.** The switch at +200 ms resets gait phase and replaces the arm target. Continue the arm across the torso, absorb weight on the next step, then blend to a jog using that landing foot. Restore upright posture gradually as speed falls.
- **Ball and sound.** The main ball mesh is hidden during the run-up. For close views, show the same ball in the bowling grip, with a short finger opening and continuous seam orientation into flight. In [bat3d.js](../webui/bat3d.js), `footfalls` relies on `bowlEvents`, which returns no markers for the procedural path. Fall back to `KIND.tBF` and `KIND.tFF` for footsteps. Keep the gameplay timing meter independent.

### Distinguish actions by more than speed

The procedural path has two main presets. Build a small set of original actions with variation in approach cadence, gather height, chest orientation, non-bowling-arm pull, release side and recovery. Keep a player's action consistent across a spell. Save the chosen variant for replay.

- **Fast and seam.** Model the sequence from run-up through front-leg braking, trunk flexion and a later arm rotation. [Research on elite fast bowlers](https://pubmed.ncbi.nlm.nih.gov/22813926/) links these features with release speed. Vary the degree of knee flexion and alignment by action.
- **Finger spin.** Give the bowler a distinct pivot, shoulder turn, brushing fingers and balanced step across. [Elite finger-spin research](https://pubmed.ncbi.nlm.nih.gov/29741468/) associates spin with pelvis–shoulder separation and shoulder orientation.
- **Wrist spin.** Author a separate coiled wrist, forearm turn and follow-through. Use the delivery's existing spin vector to check that the release reads correctly. Avoid an exaggerated advance signal that gives away variations.
- **Close-ups.** The current `grip` is largely set when the player is constructed. Drive finger curl and wrist orientation from load, release, gather and relaxation events. Validate the visible palm as well as the logical hand target after `wear`.

## 3. Fielding — make the ball stay with the player

### What the hand actually reaches

These are controlled 4 m approaches, not a sample of match outcomes. The pickup is a low ball with a straight return. The catch descends to 1.4 m. The script exercises `move` using the offsets and timing rules from `fieldIt` and `caught_fielder` in [bat3d.js](../webui/bat3d.js).

| Measurement | Standing | Diving |
| --- | ---: | ---: |
| Right hand to ground ball at pickup | 34.8 cm | 32.3 cm |
| Right hand to planned throw origin at release | **52.4 cm** | **153.0 cm** |
| Last held position to planned throw origin, sampled at 120 Hz | 58.3 cm | 161.6 cm |
| Two-hand midpoint to catch centre | **0 cm** | **169.8 cm** |

**Diving catch.** The standing catcher puts the hands 6 cm either side of the ball. For the dive, the catch planner (~4160) stops the player 1.5 m short and starts the dive 250 ms before the catch. The dive in `move` (~2684) reaches the ground after 220 ms, so the get-up sequence begins **30 ms before the scheduled catch**. It overrides the reaching pose. A horizontal ground dive also cannot reliably meet a chest-high target. The closest hand was 170.7 cm away. Moving the animation by 30 ms alone will not solve the height mismatch.

**Ground return.** `fieldIt` (~4032) stops the root 0.5 m or 1.7 m short. `move` targets the right hand and `ballInHand` attaches the ball 80 ms after pickup. Meanwhile `backTo` (~3997) has planned the throw from 1.5 m directly above the pickup point. After a dive, get-up overrides much of the throwing wind-up until about 50 ms before release. An 850 ms dive-to-return budget can force a rushed recovery. These measurements compare the hand with the planned origin, not screen pixels or the exact first rendered flight frame.

### A better fielding sequence

1. **Approach.** Use the current intercept time. Predict a reachable hand position from the last two steps, braking distance, hip height and available turn. Preserve approach speed for a running pickup. Turn the head first and begin aligning the shoulders before stopping. `move` currently caps distance at the destination and can set a new heading in one update.
2. **Choose the action by height and time.** Use a long barrier for a routine low stop, one-handed scoop on the move, two hands for a chest catch, reverse cup overhead, or a lateral leap for a wide high chance. For a low dive, extend through contact, absorb the landing on forearms and torso, secure the ball, then recover. Keep the hands free to track the ball during any lower-body clip.
3. **Give the ball one owner at a time.** Transition from flight to one palm or the midpoint of two hands at gather. Cushion the ball by moving the hands towards the chest. Transfer explicitly to the throwing hand if needed. Carry that owner through the celebration. `wicketCheer` currently tries to rediscover the holder from right-hand proximity. Avoid a second guess after a known catch.
4. **Throw from the hand.** Add a fielding hand preference to the player record with a deterministic fallback. `throwArm` already accepts either side. Pass the selection through pickup, hold, release and replay. Sample the solved palm at the planned release during precomputation. For the current drag-free return, set velocity to `(target − palm − 0.5 × gravity × T²) / T`, where gravity points down and T is the remaining flight time. Keep the arrival event fixed. If implausible, choose an earlier compact throw, knee throw or underarm flick within the available time. Flag impossible combinations for review.
5. **Receive and back up.** The receiver should get to the correct side of the stumps, give with the ball and complete the take or break. Send the nearest available supporting fielder beyond the target. Near the rope, shorten the stride, lower the centre of mass and direct the stop inward. Preserve the engine's boundary decision.

### Keeper and close fielders

`people` (~2581) moves the keeper laterally by interpolating the root for 400 ms while calling `stand`. It also changes crouch at a timing threshold. This can read as sliding and popping even when the gloves reach the ball. [An ODI keeper study](https://journals.sagepub.com/doi/10.1177/1747954118786849) identified lateral steps, shuffles, runs to the stumps, receiving returns and underarm throws as frequent actions.

Give this role a dedicated split step, push-off, shuffle, plant and soft gather. Stay low longer for spin, use a deeper lateral step for pace and keep the head over the moving gloves. For an edge, separate the initial read from the change of direction after contact. Slips can load together and react with small, seeded differences. Show the bowler turning to watch the return and the non-striker checking the partner before committing to another run.

## 4. Implementation order and acceptance tests

These are proposed engineering targets for the project. They are not published biomechanics standards.

| Order | Deliverable | Verify before moving on |
| --- | --- | --- |
| 1 | Bat contact anchored through clearance, shared live and replay pose | Zero middles over 5 cm visible gap in the 144 cases. Aim for ≤1 cm physical surface error at the 95th percentile and ≤2 cm hand-to-grip error. Also measure penetration, preserve misses and edge side, and check pad clearance. |
| 2 | Continuous bound, release and recovery | Under 1 cm instantaneous joint jumps across phase boundaries. Preserve ≤1 cm release error and ≤2 cm support-foot drift. Plot speed through release to detect a dead stop. Verify at 30, 60 and 120 Hz and after a skipped frame. |
| 3 | Reachable catches, possession and return from the palm | Aim for ≤3 cm from the catch centre to the two-hand midpoint or designated palm and ≤2 cm between release and flight origin. No get-up before landing. Test both throwing hands, low/high catches, direct hits and returns to both ends. |
| 4 | Distinct strokes, bowling actions and keeper footwork | Compare defence, drive, cut, pull, sweep, pace, finger spin and wrist spin in silhouette. Check heel, toe and head paths in side and end-on views. Review the whole field at normal speed. |
| 5 | Targeted reference capture and player variation | Record or license only actions still weak in comparison. Start with fast delivery, lateral diving catch, pickup into throw and keeper shuffle. Tag foot strikes, release, impact, gather and recovery. Confirm the procedural fallback passes with the pack absent. |

**Production approach.** Save a compact plan of event times, world targets, planted-foot intervals and the chosen action alongside each shot or chase. Sample it from simulation time in both live play and replay. Apply a base pose, adjust stride and heading, solve the torso and limbs against contacts, then apply grip and gaze before skinning. Put detailed hand and finger work on the players near the camera. Precompute once where possible. Avoid searching blade triangles or a large clip library for every player every frame. Profile on a phone before adding more full-body solves.

**Visual review.** Save matched side-on and bowler-end takes at normal speed and quarter speed with a fixed camera. Overlay bat face, physical ball, visible ball, wrists, planted toes, ball owner and event time. Scrub through the last 100 ms before and after each contact. Look for a planted foot sliding, a shoulder popping, hands crossing a pad, an airborne ball changing direction before contact, or two fielders reacting in perfect synchrony. Repeat with the skin and equipment visible. The joint rig alone cannot establish final glove, sleeve or pad clearance.

## Reproducing the review

From the repository root with Node 24 and the project's Python environment, run

```sh
node scripts/audit_animation.mjs
python -u tests/run_all.py skeleton gear ballphys bowl3d live_play
```

The script reads the production functions into a temporary in-memory context and prints JSON. It intentionally uses the bundled get-up motion and procedural bowling. It needs no server or GPU. It does not write to the game or change saved matches. All five existing test scripts passed on the reviewed checkout. The diagnostic reports measurements independently of those tests and does not yet enforce the proposed thresholds.

**Limits.** This is a mathematical review of key poses, not a recorded play session. Batting uses default gear, automatic feet, a right-arm pace or off-spin delivery, and an ideal input. Samples are taken at the judged instant with approximately 120 Hz downswing sampling. A zero gap includes overlap and does not prove contact on the correct face. A nonzero gap does not rule out intersection at another instant. Replay uses the replay branch of the pose code rather than the entire replay controller. Fielding uses simplified approach and ball paths. The audit excludes alternative blades, user footwork, the optional captured bowling pack, visible skin deformation, camera occlusion and device performance. Expand coverage to these, plus late and early inputs and the remaining stroke profiles, before treating the thresholds as release criteria.
