# UI and 3D implementation and validation

This records the implementation following the [UI and 3D review](ui_and_3d_review.md). The earlier [project review](project_review_580f8ba.md) covers a separate set of six fixes.

## What changed

1. **Delivery consistency.** The server supplies the zero-based delivery log index on the pending question. Tracking binds the match, innings, sequence, participants, released speed, path and projection together. The log counts extras even when the legal ball number repeats. A skip, change of innings, practice session or new match invalidates the shortcut. The last-ball strip and tracking use the same over notation. Late polls cannot replace a more recent pending result during playback.
2. **Interface.** Startup shows progress and Retry. Quick start defers cross-format rating estimates until setup. The pitch loads behind a progress screen with a 2D option. The match has one primary play action, a visible bowling instruction, a release marker with a centre line and persistent last-ball feedback. A short landscape screen uses a separate control column. Sheets contain keyboard focus. Scorecard tabs, innings, variations, approach controls and sortable tables support the keyboard.
3. **3D play.** The visible ball scales with distance while the physics radius remains unchanged. Angular velocity before and after the bounce drives the seam from elapsed flight time. Defensive follow-through and low pickups ease into their poses. Tracking identifies the projection. The charts count 3D deliveries, highlights and reconstructed balls separately.
4. **Timing and rendering.** The run-up and taps use timestamps. Single-player pauses on a hidden tab and rebases the clock on return. A live remote decision is refreshed against the server. The trajectory solver stops trial flights at the first bounce. Auto graphics changes one tier between deliveries and requires 18 smooth deliveries to move up. Fast and Sharp are manual overrides. Lost rendering contexts fall back to 2D, preserving submitted decisions.
5. **Presentation and practice.** Replay uses a contact-centred side camera with playback speed and release speed. Milestones and wins have distinct treatments. A tied final wicket cannot trigger a bowling win. Volume is persistent, crowd ambience dips on impact, and reduced motion suppresses automatic replays and camera shake. Three consecutive missed strokes reveal practice and timing shortcuts. Nets isolates its play control and score from the match.

## Test results

The full run of `python tests/run_all.py` passed **38 of 38 scripts** in 361 seconds. After further UI and recovery adjustments, the following targeted run passed **10 of 10** in 66 seconds.

```text
python tests/run_all.py live_play regressions bowl3d ballphys judge skeleton public control multiplayer golden
```

All 33 top-level UI scripts parsed in Node. The [live-play tests](../tests/live_play.js) use simulated events, a small DOM stand-in, and the bundled Three.js math library. They cover a substituted release speed, identical tap grades at 30, 60 and 120 Hz, a dropped frame, visibility changes, out-of-order results, context-loss handling before and after submission, retry, quality thresholds, ties, milestones, seam orientation and first-bounce accuracy. The [Python wrapper](../tests/test_live_play.py) also checks that only the quick metadata route omits estimates.

### In-app browser

The local server used temporary visitor storage. I checked 390 × 844, 844 × 390 and 1280 × 720 viewports.

| Check | Observed result |
| --- | --- |
| Bat, open tracking, simulate the innings, select Bumrah | The first-innings 127 km/h ball was unavailable in the new innings. |
| Bowl a slower ball | HUD, feedback, tracking and the last-ball strip agreed at 118 km/h. |
| Rotate between landscape and portrait in Nets | Six balls across pace, swing, off-spin and leg-spin included one practice wicket. The match stayed at 0/0 after 0.0 overs. |
| Return to the match and rotate during the delivery | The score advanced once. Tracking and the strip both reported 0.1 at 137 km/h. |
| Keyboard | Tab and Shift+Tab stayed inside the bowler picker. Escape returned from More. Arrow keys changed approach and variation, selected the scorecard and changed innings. End reached Charts in an instant simulation. |
| Graphics and sound | Switched between 2D and 3D before scoring a ball. Opened settings, changed volume and restored it. No browser errors or warnings appeared in the checked logs. |

## Local performance samples

In fresh Python processes with a Flask test client and gzip, the quick metadata endpoint had a median first request of **2.93 s** and median second request of **40.5 ms** over ten runs. The full endpoint had a median first request of **3.75 s** over three runs. The responses were 26,909 and 27,409 compressed bytes, respectively. The quick route still builds competition and season data. These samples exclude interpreter startup, browser parsing and rendering.

The solver benchmark used the review's Node fixture, with 50 warm-ups and 300 measured deliveries per variation. Times cover final delivery generation only. A separate comparison against the original solver checked every path sample and speed for another 150 seeds per variation. **All 450 matched exactly.**

| Variation | Earlier median | Current median | Earlier p95 | Current p95 |
| --- | ---: | ---: | ---: | ---: |
| Stock pace | 2.58 ms | 2.17 ms | 4.44 ms | 4.94 ms |
| Slower ball | 3.19 ms | 1.76 ms | 5.40 ms | 3.48 ms |
| Offbreak | 5.98 ms | 3.53 ms | 10.80 ms | 7.37 ms |

The stock pace p95 increased in this sample. CPU load varied between runs. These are indicative local timings. They do not measure GPU throughput or establish a frame-rate guarantee.

## Remaining validation

Open the local game with `?debug` and inspect `bat3dFlow().metrics` after a delivery. The values include frame intervals, peak draw calls and triangles, texture and geometry counts, tier, release and planning time, server response delay, and catch adjustment and fallback counts. Frame intervals include scheduling delays. The counters do not measure GPU execution time.

Physical-device touch latency, vibration, thermal behaviour, sustained frame pacing, audio balance, a forced GPU reset and live two-device play remain unverified. The automated timing check exercises release taps. It does not establish perceptual equivalence for swipes. The fielding planner remains part of the renderer. Its fallback counts can help select clips for a future frame-by-frame joint, bat and foot contact audit.
