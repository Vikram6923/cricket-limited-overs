# Cricket simulator UI and 3D review

## What to change first

Keep the team-first home screen, the broadcast score strip and the existing Three.js engine. The most valuable change is to make each delivery easy to understand from selection through replay. A bowler should see one speed, know when to release, and be able to review exactly the ball they just bowled. A batter should know how to start, what happened, and what to try next.

These are recommendations for the next iteration. The six fixes from the [earlier review](project_review_580f8ba.md) are separate.

| Order | Change | Why it matters | Acceptance test |
| --- | --- | --- | --- |
| 1 | Give each rendered ball one identity and one set of facts | I saw two speeds for one ball and an old trajectory under new names | The HUD, feedback, tracking and saved ball agree after a change of innings, a skip and an overstep |
| 2 | Keep the pitch, contact point and release instruction visible | In landscape the bottom of the pitch fell below the screen. The bowling hint disappears on narrow canvases | At 844 × 390 and 390 × 844 a novice can start, aim and release without scrolling or opening Help |
| 3 | Make startup and first 3D load explain themselves | The first screen looked empty while the server prepared metadata | An immediate loading state, a usable fallback, and a retry that keeps the selected sides |
| 4 | Make sheets, selectors and scorecards keyboard-operable | Tab moved behind the bowler picker | Complete a match setup, select a bowler and inspect both innings without a pointer |
| 5 | Protect delivery timing under load | The renderer can switch quality inside flight. Flight and run-up use different clocks | Repeat the same input trace at 30, 60 and 120 Hz and inspect the outcome and timing feedback |
| 6 | Improve ball visibility, seam rotation and contact poses | These are the visual cues a player uses to read a ball | Compare fixed replays from both cameras before investing in more expensive effects |

## How I tested

I ran the Flask app locally with a temporary visitor directory. I used the in-app browser to inspect the home screen, simulate a T20, compare the results summary and both detail settings, enter an every-ball match, bat, open tracking, skip the innings, select a bowler, enable manual bowling and watch the release and outcome. I used desktop and phone-sized viewports, including 1280 × 720, 390 × 844 and 844 × 390. Browser resizing tests layout. A physical phone is still needed for touch accuracy, GPU timing, thermal behavior and vibration. I did not test a networked two-player session or conduct a formal accessibility audit.

## 1. Interface

### Home and startup

The two large team badges and one prominent Play button give the screen a clear starting point. The quick simulation link provides a useful second route. Retain the dark palette and team colors. Use the existing green action color for the next decision and keep yellow for suggestions, highlights and specific game events.

The biggest first impression problem happens before the badges appear. I saw navigation, an empty rounded strip and “Show tips again”. [Home initialization](../webui/home.js#L294) waits on [the metadata endpoint](../server/runs.py#L302), which builds competitions, venues, historic seasons, player estimates and career lists. In a fresh Flask test client with gzip enabled I measured 8.615 s for the first request and 0.136 s each for the next two. The response was 27,409 compressed bytes. These are single-machine samples taken during the test suite, not production latency estimates. In a separate fresh process the three competition calls took about 1.16 s combined and [team estimates](../server/runs.py#L286) took 1.91 s. Those timings belong to a different run and should not be added to the first sample.

After the suite finished I repeated the metadata test in a new process. The first request took **2.797 s** and the next three took 29, 29 and 25 ms. The response size stayed the same. Cold server work deserves attention even on localhost.

1. Render the home structure immediately. Reserve space for the badges and show “Loading teams…” in a status region. On failure, offer Retry within the same layout. [The current startup catch](../webui/app.js#L52) replaces the page.
2. Profile ten cold and ten warm launches. Move optional season catalogs and cross-format estimates off the quick-play path if the profile confirms the delay. Preserve estimates when opening squad selection and take care with teams whose players lack format data.
3. The HTML references 33 local scripts totaling 943,806 bytes before compression and 319,679 bytes when gzipped individually at level 6. The 3D view already loads Three.js and models dynamically. Defer more mode-specific code only after measuring parse and initialization time. Preserve the offline setup and shared script dependencies.
4. When the user enters Every ball, prepare 3D assets and show “Preparing the pitch…” until the first complete frame. I saw the stadium above a flat blue area before the pitch and players appeared. Keep “Use 2D” available. Avoid fetching the full stadium for instant simulations.

This follows the [Nielsen Norman Group guidance on system status](https://media.nngroup.com/media/articles/attachments/Heuristic_1_A4_compressed.pdf) and gives the user a way forward when startup fails.

### From toss to first ball

The coin toss works well as a brief transition. Above it, “Length” can mean overs or match duration. Use “How often you play” with one short explanation under the selected option. The Key moments explanation is currently in a tooltip, which is hard to discover on touch. Keep the selected captain visible after the introductory tip goes away.

In the live view I saw equally prominent green **Bowl** and **Next ball** buttons while batting. [Both start the same action](../webui/captain.js#L512). The first partly covers the batter in the ready pose. Reserve a single primary action per state, with a larger invisible pitch tap area for experienced players. On desktop, the lower right column has space for timing feedback and last-ball detail.

| State | Primary control | Instruction or secondary action |
| --- | --- | --- |
| Facing a ball | Face ball | Swipe to play · Tap to defend |
| Choosing a delivery | Start run-up | Drag the marker to aim · Pick a variation |
| Approaching the crease | Tap to release | Show the release window and a distinct center tick |
| After contact | Next ball | Last ball, timing, line, result and Tracking |
| Waiting on another player | Waiting for batter | Show the actual decision deadline when available |

Show the final timing verdict until the next action. For example, “Late by 42 ms · Inside edge · 1 run” separates user input from the engine's result. Use feedback supported by the recorded ball. Offer Nets and timing calibration directly after repeated misses. Both are already implemented in [the help panel](../webui/bat3d.js#L760). The [Xbox input](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/107/) and [difficulty guidance](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/108) support alternate inputs and adjustable challenge.

### Phone and landscape layouts

* **Portrait.** At 390 × 844, the captain view fit, but the approach label and non-striker selector truncated. The format buttons measured 32 CSS px high, footwork 30, the 3D toggle 26 and the simulation link 21. Aim for 44 px hit areas on frequent touch actions. A small visual control can have a larger hit area. The [WCAG 2.2 minimum](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum) is 24 CSS px with exceptions including spacing. Height alone does not establish a failure.
* **Landscape.** On rotation to 844 × 390 the top bar, score and gaps occupied roughly the first 195 px. The crease and action controls were below the viewport. [Mount-time scrolling](../webui/bat3d.js#L2023) cannot handle every later resize. Use a compact layout based on available height, a single-line score and a narrow control rail beside the pitch. Size the live surface to the dynamic viewport minus safe areas. Keep exit, score and release visible together.
* **Bowling.** The [instruction is hidden below 820 px of canvas width](../webui/style.css#L1322), including the desktop split view I used. I got “No release” after the meter passed. Show “Tap when the dot reaches the line” just above the meter on the first few deliveries. Use a center tick and shape in addition to green. Provide a practice ball and retain the existing swipe option.
* **Results.** The score and winning team are easy to find. The final Charts label and second innings selector were clipped on mobile. [The tabs hide their scrollbar](../webui/style.css#L244). Use equal columns for two innings with abbreviated team names, scroll the selected tab into view and show a fade at the edge when more tabs exist. Keep batter and runs pinned when extra stats need horizontal scrolling.

### Keyboard and assistive technology

* Opening the bowler sheet left focus on “Choose the bowler”. Pressing Tab focused “More” behind the dim layer. Centralize dialog behavior in [openSheet and closeSheet](../webui/home.js#L91). Give it a title, move focus inside after content is mounted, contain Tab, support Escape, and restore focus to the opener or next decision. Consider native modal dialog behavior. Verify the same sequence for team, batter and scorecard sheets. See the [W3C modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).
* [The table helper](../webui/base.js#L117) puts click handlers on headers and rows. Use a real sort button inside each sortable header, aria-sort on the active header and a visible match link or button in clickable rows. Restore focus after rebuilding a table. [Match tabs](../webui/matchcentre.js#L35) should expose selection and follow the [W3C tabs pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/).
* [Approach bars](../webui/captain.js#L499) have names and a radio group but ordinary button children with visual selection. Implement radio semantics, arrow keys and one tab stop per group. Give the canvas a mode-specific description. During bowling the accessibility tree still announced “Batting view: swipe at the ball to play a shot”. Announce one concise outcome per completed delivery, never per frame.
* Offer a reduced-motion preference for coin flips, camera sweeps, pulsing prompts and celebrations. Keep essential flight timing unchanged. Use a readable backing behind text over grass or crowd textures. See [Xbox text display](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/101) and [contrast guidance](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/102).

## 2. Three-dimensional play

### Keep the architecture, tighten the handoff

The division of responsibility suits a statistical cricket simulator. [B3BALL](../webui/b3ball.js#L230) generates seeded deliveries, [BP](../webui/ballphys.js#L1) computes trajectories and [the Python model](../engine/ballmodel.py#L233) samples the official outcome. [The visual planner](../webui/bat3d.js#L3711) then finds a plausible path through the field consistent with that outcome. The result can be reproduced without rendering thousands of animations during a tournament.

This distinction matters in the interface. A flight reconstructed for a simulated ball is different from a delivery the player actually faced. Keep the [recorded observations](../webui/bat3d.js#L3696) for played balls. In charts and tracking, distinguish recorded play, reconstruction and projection. Do not imply that the renderer independently adjudicated a wicket. Instrument how often the planner moves a fielder to fit a result. Review those clips first when improving realism.

### Two additional bugs reproduced in live play

**A. Speed changes within one delivery.** I saw 143 km/h at the top and “Stock, 138 km/h” in the result. [Ready](../webui/bat3d.js#L2103) creates a placeholder flight for a manually bowled ball. [tick](../webui/bat3d.js#L2267) captures it in a local variable. [letGo](../webui/bat3d.js#L1723) replaces S.d with the actual delivery, but the next HUD call uses the captured variable. [Result feedback](../webui/bat3d.js#L3261) reads the replacement. Use the released delivery for the HUD, feedback, tracking and stored speed. Keep one conversion from m/s to km/h and round only at the display boundary. Force a slower ball in a test and assert every display agrees.

**B. Tracking survived an innings change.** I faced Hazlewood at 132 km/h, opened tracking, skipped the rest of India's innings and selected Bumrah to Warner. At 0.0, before Bumrah had bowled, Tracking replayed the earlier 132 km/h path under the new heading. [finish](../webui/bat3d.js#L2246) retains the flight and projection. [Ready](../webui/bat3d.js#L2112) clears marks on over changes but enables tracking whenever the old object exists. [Tracking](../webui/bat3d.js#L3587) reuses it without restoring the old participants.

Keep a compact completed-delivery record containing match identity, innings, event sequence, bowler, batter, speed, path and projection. Use the event sequence because wides and no-balls can repeat a legal ball number. Invalidate the shortcut on a new match, new innings, skipped deliveries and Nets transitions. If the product intentionally retains older balls, label the action “Last played ball” and show its own names and over. Test strike changes, repeated extras, a new match with the same seed and delayed multiplayer responses.

### Measured cost of preparing a release

I ran Node 24.18.1 with the [bowling test fixtures](../tests/test_bowl3d.py#L15). For each variation I discarded 50 warm-ups, then sampled 300 seeded questions with indices 50–349, no release tap, line 0.1 m and length 7 m for pace or 4.6 m for spin. For each I generated the preview, generated the bowled instruction and timed only B3BALL.makeDelivery(question, instruction). The table uses the run after the full suite finished.

| Delivery | Preview and final rounded speeds differed | Median absolute difference | Median CPU elapsed | 95th percentile | Median path samples |
| --- | ---: | ---: | ---: | ---: | ---: |
| Right-arm fast, stock | 276/300 | 4 km/h | 2.58 ms | 4.44 ms | 316 |
| Right-arm fast, slower | 299/300 | 21 km/h | 3.19 ms | 5.40 ms | 372 |
| Right-arm off spin, offbreak | 278/300 | 4 km/h | 5.98 ms | 10.80 ms | 470 |

The two speeds should differ internally. The defect is exposing the preview after release. These samples compare data sources, so they are not a measurement of how many players saw the error. These are elapsed JavaScript timings, excluding Three.js, GPU work, painting, networking and the subsequent fielding search. With tests competing for CPU the same offbreak p95 reached 40.64 ms. Avoid inferring a phone frame rate from either run.

At 60 Hz a frame is about 16.7 ms, including browser work. [web.dev explains the rendering budget](https://web.dev/articles/rendering-performance). The offbreak calculation alone used roughly 65% of that interval at p95 on this machine. Profile [the iterative aiming search](../webui/ballphys.js#L143) first. It repeatedly integrates to the bounce. Prototype a path-free intermediate solver that returns only the landing state. Build the detailed trajectory once after convergence. Compare pitch, line, time of contact, stump intersection and seed stability before accepting it. Retain the current 2 ms integration and within-step bounce treatment as a reference. A worker is worth evaluating only if scheduling and transfer costs still permit timely release.

### Frame pacing and input fairness

The current implementation already includes shader warm-up, a capped pixel ratio, adaptive graphics, a 25-second idle limit and user timing calibration. Those are worth preserving.

* [Quality selection](../webui/bat3d.js#L1045) lowers a persistent tier after a slow 40-frame median and applies it straight away. This can resize targets during the run-up or flight. Queue changes for the next ready state. Track p95 and worst frame near release as well as the median. Separate Auto from a deliberate Fast choice. Restore one tier only after several consistently fast overs. [Unreal's dynamic resolution design](https://dev.epicgames.com/documentation/en-us/unreal-engine/dynamic-resolution-in-unreal-engine) is a useful reference for measuring pressure against a budget. In this renderer start with a smaller drawing buffer before disabling every effect, as suggested in [MDN's WebGL guidance](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices).
* [The active loop](../webui/bat3d.js#L2253) caps the simulation step at 50 ms while flight derives time from a wall-clock timestamp. A hidden tab can resume past contact. Single-player should pause, clear partial gestures and rebase animation timestamps. Multiplayer must respect the server's clock and fetch the latest question before accepting input. Test tab switches during run-up, flight, result wait and tracking. Browsers commonly suspend animation callbacks in background tabs. See [MDN Page Visibility](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API).
* [Batting timing](../webui/bat3d.js#L36) estimates display delay or uses calibration. [The release meter](../webui/bat3d.js#L1688) scores a tap against run-up time. Measure perceived release bias independently before sharing an offset. Replaying timestamped gestures at several refresh rates should yield the same grade within a defined tolerance. Compare taps and swipes separately.
* Extend the existing [debug frame tools](../webui/bat3d.js#L4123) with a local per-delivery summary of release CPU time, simulation wait, animation frame p50/p95, longest frame, draw calls, triangles, textures, geometry counts and active tier. Aggregate across all passes by disabling automatic renderer.info resets and resetting once per frame. [Three.js renderer documentation](https://threejs.org/docs/pages/WebGLRenderer) describes this behavior. Distinguish CPU frame intervals from measured GPU time.

### Visual realism and camera direction

1. **Read the delivery.** The dark sight screen, striped outfield and contrasting kits make the ends distinct. Keep the bowler's hand, bounce and expected contact area unobstructed. Research on [elite batters' gaze](https://journals.plos.org/plosone/article?id=10.1371%2Fjournal.pone.0058289) motivates testing those landmarks. It does not establish a game-camera prescription. Compare the two cameras with slow spin, yorkers and short pace in day and night conditions. Measure whether users can correctly identify line and length.
2. **Make the seam reflect the bowler.** [The display sphere](../webui/bat3d.js#L879) uses 1.9 times the physical radius. [placeBall](../webui/bat3d.js#L2688) rotates it from displacement as though rolling, including in flight. The physics already has angular velocity. Use the simulated spin vector to orient the seam through the air and update spin at bounce. Precompute or sample orientation by flight time so a slow replay and live frame agree. Retain a visibility aid in gameplay and evaluate a physical-size ball in close tracking views. Never change collision radius to solve a visibility issue.
3. **Check contact before adding detail.** [B3BODY](../webui/b3body.js#L43) already uses two-bone inverse kinematics, and the batter's hands follow the handle. Sample fixed frames at release, bounce, contact and follow-through. Track wrist-to-grip distance, planted-foot drift, bat-to-ball gap at stated contact and knee penetration. Check left-handers, back-foot cuts, sweeps, defensive strokes, keeper takes and diving catches. Preserve the live input window when adjusting replay poses.
4. **Use the cameras for distinct jobs.** Keep the batting camera steady through contact. Use broadcast cuts after the shot and a side-on close-up for replay. The current tracking panel can cover the wicket area on portrait screens. Anchor it to a free corner or put the final verdict in a strip below the stumps. During the ready state keep the center of the pitch clear.

### Reliability and code ownership

* [The capability check](../webui/bat3d.js#L58) accepts WebGL 1, but the [bundled renderer](../webui/vendor/three/three.module.js#L15885) requires WebGL 2. Use the matching [Three.js capability check](https://threejs.org/docs/pages/WebGL.html) and keep [the 2D fallback](../webui/captain.js#L631). Handle initialization failure as well as absence. Reset a failed [loading promise](../webui/bat3d.js#L84) before an explicit retry.
* [Context replacement](../webui/bat3d.js#L2028) removes the canvas and disposes the renderer. Review ownership of the [resize observer](../webui/bat3d.js#L954), [fullscreen listener](../webui/bat3d.js#L1849), post-processing targets and late texture promises. Use a teardown routine for permanent replacement and a separate lightweight unmount for reuse. Check memory across repeated mount, creator and restore cycles before diagnosing a leak. [Three.js disposal guidance](https://threejs.org/manual/pages/how-to-dispose-of-objects.html) explains why shared resources need distinct treatment.
* Extract the completed-delivery record and HUD first. Next isolate renderer lifetime and quality management, then extract the fielding planner as a pure function of outcome, field and trajectory. Keep [B3FLOW](../webui/b3flow.js#L33) as the transition contract. Fail automated scenarios on unexpected transitions while keeping release builds recoverable. This lets you test stale replies and animation changes independently.

## Suggested release checks

| Scenario | Pass condition |
| --- | --- |
| Fresh launch with a slow or failed metadata response | Layout is understandable, Retry works, no duplicate match starts |
| Phone portrait → landscape during ready and flight | Controls stay reachable, no extra delivery, aim still maps to the pitch |
| Six-ball practice over with pace and spin | One release speed per ball, actionable feedback, selectable tracking with correct names |
| Simulate an innings after manually playing a ball | No old trajectory labeled as the new pair |
| Hidden tab, delayed reply and lost context | No duplicate decision, clock respected, resume or fallback offered |
| Keyboard-only team selection, bowler sheet and results | Focus remains visible, no interaction behind dialogs, both innings reachable |
| Thirty overs on a real lower-end Android phone, iPhone and integrated-GPU laptop | Record frame-time percentiles, quality changes, memory trend and input bias per device. Compare against the same seeds and camera path before and after each optimization |
