# Sourcing believable cricket movement

> The local fielding clips and bowling pack have since been integrated. See [validation results](animation_validation.md) for the tested coverage and the left-arm medium substitution.

**Decision** — Spend $0 first. Use the movement data already in this checkout to improve how a fielder brakes. For specialist actions, compare a real cricket performance with the existing animation before paying for a library. Keep control of the bat, ball, hands, feet and event timing in the game.

The side-by-side movement study described below was a one-off page, removed since. [Read the contact and timing measurements](animation_realism_review.md)

## What I could test directly

The [fetch manifest](../scripts/fetch_mocap.py) lists 54 local Carnegie Mellon University recordings. I converted all 54 with the project's [motion builder](../scripts/build_moves.py) in memory and checked for finite values. Only one trimmed get-up is present in the bundled animation JSON. The optional Unity bowling data is absent. Several local recordings have names involving catches, but the objects include keys, wallets and an American football. They do not establish cricket technique.

The preview contained seven examples, calculated with [the actual player rig](../webui/b3body.js) and saved as projected joint animations. In each pair, the left figure follows the recorded horizontal pelvis path using the project's gait and ready stance. Speed and heading come from the path over a four-frame interval, with the ready stance below 0.3 m/s. The right figure plays the recording with the game's inverse kinematics. Both use the same limb lengths. The comparison isolates body movement. It does not include the match controller, skins, gloves, ball or bat. A clip's start and end can differ, so expect a reset when playback loops.

| Preview | Evidence and recommended use |
| --- | --- |
| Quick stop · 127_05 | Pause at **1.03 s**. The recorded hips are at 62.3 cm versus 83.2 cm for the game gait. Across the whole clip the vertical ranges are 30.2 and 13.1 cm. The deeper bend and lean provide a useful lead-in to gathering a ball. |
| Walk into a run · 127_04 | Take the first push-off and acceleration. Trim the initial wait so the fielder can react on time. |
| Sprint · 127_07 | Inspect heel recovery and arm swing. Fit the stride to the chase path before looping it. |
| Side step · 127_13 and running turn · 127_15 | Inspect shoulder orientation relative to travel. These suit outfield pursuit. A keeper still needs a low shuffle with gloves ready. |
| Brake and restart · 127_19 | At 0.87 s the captured hips are about 21 cm lower. A useful reference for planting before changing direction. |
| Jump and recover · 127_21 | The captured pelvis peaks at 1.19 m. Use the launch and landing as references. The gait baseline has no jump, and neither figure is trying to catch a ball. |

[CMU's usage statement](https://mocap.cs.cmu.edu/) allows incorporation in commercial products and excludes direct resale of the data, including conversions. The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217. BVH conversion by Bruce Hahne.

## Online sources worth evaluating

USD prices are displayed listings at review time, before any checkout adjustments. These are seller claims. I have not purchased, inspected the paid files or established their artistic quality. “Motion capture” below means the supplier explicitly describes it that way. A playable FBX file alone says nothing about the quality of the performance.

### 1. Free bowling baseline with an existing importer

[Hamza Khan's eight bowling actions on Unity](https://assetstore.unity.com/packages/3d/animations/cricket-bowling-animations-pack-8-cricket-bowling-animations-281523) were listed free, under the Standard Unity Asset Store EULA, with an Extension Asset designation. The [project README](../README.md) describes the account and export workflow. The existing [Blender converter](../scripts/fbx_to_bvh.py) and builder already map the expected actions. No Unity migration is needed.

**Caveat** — Previous project work identifies these as keyframed, documents sliding feet and substitutes a mirrored right-arm action for a defective left-arm medium delivery. The converter already applies foot locking. Test one fast delivery side-on and end-on before relying on the rest. Check the actual crease position, release gap, hand velocity and follow-through. The current audit deliberately excludes this pack. A new purchase of unrelated clips will not activate this importer automatically.

### 2. Smallest clearly described cricket capture test

[Krikey Cricket Sports India](https://www.krikey.ai/3d-motion-capture-animations-library/cricket-sports-india) lists a **$18** bundle. The individual [bowling](https://www.krikey.ai/3d-motion-capture-animations-library/cricket-sports-india/cricket-bowling), [batting](https://www.krikey.ai/3d-motion-capture-animations-library/cricket-sports-india/cricket-hit) and [catching](https://www.krikey.ai/3d-motion-capture-animations-library/cricket-sports-india/cricket-catch) pages describe studio capture at 30 fps for 3, 4 and 5 seconds respectively. Bowling and catching each displayed **$6**. The listings describe a humanoid rig and in-place loops.

**Verdict** — Preview the bowler first. At 30 fps a 100 ms arm action spans only three frame intervals. Interpolation can smooth playback but cannot recover missing wrist detail. Check that the elbow actually comes over, the release can be located, the feet behave on a moving root and the follow-through survives trimming. The bundle includes unrelated motions and inconsistent clip counts in its copy. The named batting motion does not establish a full repertoire or tracked bat. Confirm the actual deliverables and commercial web terms before buying.

### 3. Best breadth for the quoted price if a sample passes

[Sportsactionsteam's Cricket Animations on CGTrader](https://www.cgtrader.com/3d-models/sports/game/cricket-action-animations) displayed **$70**, FBX and Unity files. The seller names drives, pull, hook, cuts, sweeps, defence, leaves, pace, spin, dives, pickups, catches, throws and stumpings. The seller links [demo one](https://youtu.be/ohIbmQ-Gbq8) and [demo two](https://youtu.be/0nNJpsQZEhw).

**Verdict** — The most promising broad FBX lead for the price. Capture method, native rate, clean action separation, bat transforms and event timing are unconfirmed. Ask for a sample with the skeletal motion and equipment tracks before committing. Its licence needs particular attention for browser distribution.

### 4. Broadest verified list of individually selectable actions

[Player Motion's cricket package](https://playermotion.games/packages/cricket) lists **176 moves for $149**. That includes 16 fast-bowling, 13 spin, 16 keeper, 14 catch, 13 ground-ball and seven throw/wicket actions. The count also includes officials and celebrations. Its [collection page](https://playermotion.games/collections/cricket-animations) explicitly describes scripted animation, adjustable root motion, FBX/GLB, mirroring and 24/30/60 fps export.

**Verdict** — Useful for filling specific gaps, particularly a keeper take or a two-stage return. Preview individual actions first. Exporting at 60 fps does not demonstrate captured motion. The licence makes unprotected reusable downloads a poor fit.

### 5. Other leads and reasons to hold

| Source | What I could verify | Decision |
| --- | --- | --- |
| [Animium batting](https://animium.com/2020/09/cricket-batting-motion-capture) and [run-in throw](https://animium.com/2020/09/cricket-ball-throw-motion-capture) | Pages showed $1.50 and $1, BVH/FBX options and membership language. The latter is described as a throw resembling bowling. | Cheap experiment once usage and membership terms are clear. Do not trust the throw as a bowling reference. |
| [Voxel Vision on Fab](https://www.fab.com/listings/f102b4cb-f89d-4f0f-9879-c4f70af3c073) | Left/right batting idles, shots, runs, stops and pivots. Unity and Unreal packages listed. [Seller's preview](https://www.youtube.com/watch?v=yjC1x7r7fYI). | Ask whether the package includes editable FBX and bat tracks. Numbered left/right clips can overstate technical variety. |
| [MotionDezire Cricket Anim Set](https://assetstore.unity.com/packages/3d/animations/cricket-anim-set-304728) | A [third-party tracker](https://asset-prices.xamin.it/asset/cricket-anim-set-304728) showed $120, while the official page returned unavailable during this review. | Exclude from the buying plan until availability is confirmed. |
| [Cricket Strokes Dataset](https://arpane4c5.github.io/CricketStrokesDataset.html) | Video research resource. | Useful for studying categories. A dataset of footage does not provide cleared, retargetable game animation. |

I did not verify any complete free cricket-specific motion-capture library with clear commercial browser-game rights. That leaves a practical combination of general movement, individually tested cricket actions and custom capture.

## Browser distribution changes the decision

The loader in [bat3d.js](../webui/bat3d.js) fetches separate motion JSON files. Ignoring a file in Git keeps it out of the source tree but does not prevent a browser from retrieving it. Treat the following as procurement checks. Keep raw commercial files private and confirm the proposed runtime delivery with the supplier if the licence leaves doubt.

- [Unity's EULA](https://unity.com/legal/as-terms) sets conditions for embedded use and separate terms for extension assets. Check the exact designation, seat coverage and whether the planned converted runtime data qualifies.
- [CGTrader's terms](https://www.cgtrader.com/pages/terms-and-conditions) require reasonable steps to protect incorporated products. Its [licence guide](https://help.cgtrader.com/hc/en-us/articles/360015124437-Royalty-Free-License) explains the retrieval restriction.
- [Player Motion's licence](https://playermotion.games/license) expressly restricts extracting reusable animation files and specifies a studio tier above a revenue or funding threshold. [Fab's Standard License summary](https://www.fab.com/eula) distinguishes incorporated projects from standalone assets.
- Krikey advertises commercial use. I did not verify specific terms for exposing converted motion as a separate web resource. Avoid relying on a marketing badge alone.

**Question for any seller before purchase**

> We ship a commercial Three.js cricket game. Our browser downloads a compact, game-specific set of joint targets derived from your animation. Can we distribute it this way if we keep the original FBX, BVH and editable sources private? Can you provide a sample or a side-on, uninterrupted preview at normal and quarter speed? Please confirm native frame rate, capture method, moving versus stationary root, skeleton and rest pose, separate bat track, contact markers, and whether left-handed variations are mirrored.

## When original capture is worth it

**For specialist batting, this would be my preferred long-term route.** One experienced local cricketer using a real bat can give a coherent stance, backlift, footwork and recovery across several shots. For bowling, use someone who genuinely bowls each required style. Get explicit rights to record, convert, edit and distribute the performance in the intended game.

- **Low-cost trial.** [Rokoko Vision](https://www.rokoko.com/products/vision) offers video-to-motion conversion and FBX/BVH export. Use original or cleared footage. Test one drive with hands and bat visible. A single view can lose depth when wrists overlap, so inspect it from a second view before using it.
- **More control.** [FreeMoCap's camera guide](https://docs.freemocap.org/tutorials/hardware/) specifies two or more cameras for 3D and recommends three for better results. Its [Blender workflow](https://docs.freemocap.org/tutorials/blender/) supports FBX/BVH. Use synchronized views, a calibrated floor, bright light and, where equipment supports it, 60–120 fps for fast events. Test a short recording for blur and occlusion before shooting a library.
- **Dedicated capture.** [Target3D describes capturing cricketers for The Hundred](https://www.target3d.co.uk/post/behind-the-scenes-mixed-reality-cricketing-avatars-for-the-hundred). [Volmosys describes separate skeleton, bat and ball tracking](https://volmosys.com/cricket/). These are workflow references, not downloads. Ask a studio for an athlete, calibrated prop tracking, cleaned skeletal takes and usage rights, with pricing by quote.

**First shoot** — Record two clean takes each of forward defence, cover drive, pull, cut, fast delivery, spin delivery, low scoop into throw, chest catch, lateral catch and keeper shuffle into gather. Include a neutral reference pose, full feet and a second of movement before and after each action. Track the bat as a rigid object using the handle, toe and a point off the long axis. Two points alone cannot resolve face roll. Record hand closure and ball departure as separate events. Keep the gameplay ball simulated.

## Getting an external action into this game

1. **Inspect the original** in Blender. Check dimensions, axes, rest pose, native sampling, ground, left/right orientation, root translation and equipment tracks. Identify foot plants, gather, release, bat impact and recovery in the source before resampling.
2. **Convert using a rig map.** The existing [FBX converter](../scripts/fbx_to_bvh.py) expects the bowling pack's file layout. [build_moves.py](../scripts/build_moves.py) expects particular joint names, including hand index joints. New humanoid rigs need mapping and a fallback for missing fingers. Preserve the bat and wrist rotations in extra tracks. The current pose layout carries hand and elbow positions but no independent bat orientation.
3. **Constrain the action around the event.** For a drive, keep the blade anchored to the chosen contact while the legs clear it. For bowling, fit the front foot and moving release hand together. For fielding, fit the final steps, close the hands around the ball and start the return at the actual throwing palm. Scale the preparation and recovery more than the few frames around impact.
4. **Keep controls and results stable.** The current on-time input can arrive only 80 ms before impact. Let the batter load before the choice, then blend to a compatible stroke. Reuse the same event pose in replay. Preserve score, timing windows, spin and arrival times.
5. **Prove the result.** Show the same seeded delivery in the old and new versions at normal and quarter speed from side-on and end-on. Test the visible skin and pads. Extend [the existing diagnostic](../scripts/audit_animation.mjs) to actually select the new clip. Its current bowling test intentionally uses the procedural fallback.

### Pass criteria for a first playable trial

| Trial | Suggested acceptance check |
| --- | --- |
| Quick stop → pickup → throw | Foot stays planted within 2 cm during support. Palm meets the ball within 3 cm. Throw starts within 2 cm of that palm. No post-gather snap. |
| One cover drive across several lines | Contact on the intended face, both hands on the grip, no obvious bat or pad intersection. Repeat mirrored and with a deliberate miss. |
| One full pace action | No knee jump or wrist pause at release, hand within 1 cm of launch, legal foot position according to match logic, continuous follow-through. |
| All three | Same result at 30, 60 and 120 Hz, clean slow replay and no new dropped frames on a representative phone. Review silhouette, balance, head tracking and recovery with a cricketer. |

**Buying decision** — Test a free local stop, then a single bowling action. Only buy a larger library after one representative delivery or pickup looks better on the actual skinned player and its distribution terms fit. If the imported action still needs nearly every frame rebuilt, spend the next effort on original capture.
