# Phase 2 batting in live play

The game now loads `webui/b3capture.js` before `bat3d.js`. It contains about 15 KB of motion data. The model runs offline. The browser needs no Python installation or extra service.

## Review the change

Open `data/raw/mocap/batting_study/phase2.html`. Select **Previous game** or **Phase 1 study** on the left. The right panel always uses the game’s new pose solver. Choose **Live input** for the shared guard before the swipe or **Replay** for a stroke known in advance. The ball exit is illustrative. The MP4 and GIF use the previous game on the left and live timing on both sides.

Start in side view at −760 ms, then step through −320 to −120 ms. The bat starts lower and picks up as the ball approaches. The simulation still has a single guard until it knows which shot was played. The initial grip and the hidden part of the lift are estimates. Replay can use the earlier part of each individual capture.

## Motion and eligibility

The game uses three [Phase 1](phase1_batting.md) clips. The exporter tests projections of a fixed-length blade against wood colour and contrast on both sides of its shaft. It scores a continuous path through the visible frames, rejects weak evidence and interpolates hidden parts. The initial part of the cover drive and glance is obscured by the pads. Their low guard is inferred. The bat face and depth remain less certain than the projected shaft.

The selected tracks supply grip, blade direction, torso rotation and elbow movement. The game retains its footwork, arm IK and solved strike. The renderer adjusts the front pad and the outgoing hand path to allow space for the bat. The game mirrors right-handed takes for left-handed batters.

The three replacements apply to middled, front-foot ground strokes or blocks without a manual footwork override. The ball must reach the bat 1.62–2.05 m in front of the stumps. The supported height range is 0.12–0.59 m for cover and 0.12–0.49 m for defence and glance. The supported line runs from 0.40 m leg side to 0.42 m off side. Glances require at least 0.10 m leg side. Other deliveries use the existing stroke book after the common pickup. If the data script is unavailable the original pickup also remains available.

## Validation

| Stroke | Left-handed cases | Right-handed cases | Reference mesh error |
|---|---:|---:|---:|
| Cover drive | 12 | 14 | 0.295 mm |
| Leg glance | 3 | 4 | 0.364 mm |
| Forward defence | 22 | 23 | 0.299 mm |

The three reference deliveries run at 25, 30, 60, 120 and 240 Hz in live and replay timing. The 78 eligible cases from the broader seed sweep run at 60 Hz in both modes. The test compares the strike transform with the previous game and checks hand separation, body capsules, helmet clearance and angular speed. It also checks the selection fallback for edges, misses, lofts and explicit footwork. It does not prove accuracy against an instrumented player or rule out all collisions between frames. Left-handed glances have the smallest sample.

## Higher-speed references

The shipped tracks still use the 25 fps originals. [Quintic’s sample library](https://www.quinticsports.com/sample-videos/) lists a 200 fps batting recording and a 500 fps front view. The local one-point digitisation sample plays at 50 fps and shows the transition from a low guard to a raised bat. File playback rate alone does not establish the original camera rate. A [backlift study](https://pmc.ncbi.nlm.nih.gov/articles/PMC12626433/) reports 250–255 fps video. I could not verify downloadable, game-reusable high-speed originals for the three strokes. None of those references is included in the game.

## Reproduce

Run from the repository root. The generated game asset and the viewer checks can be used without model weights.

```powershell
node scripts/build_cover_demo.mjs --phase2 --check
node scripts/build_cover_demo.mjs --phase2
$env:PYTHONPATH='data/raw/mocap/batting_study/tools'
python scripts/render_hybrid.py --phase2 --all
python scripts/export_phase1.py --phase2
python scripts/render_hybrid.py --phase2 --pickup
python scripts/export_phase1.py --phase2 --pickup
```

To regenerate the asset, first follow the Phase 1 instructions for original footage and RTMW3D-X detections. Run `python scripts/build_batting_capture.py` before rebuilding the viewer. The comparison frames are written to the ignored study directory.

## Credits

The captures and comparisons adapt Acabashi’s [cover drive](https://commons.wikimedia.org/wiki/File:Aythorpe_Roding_CC_v_Terling_CC,_Essex,_England_Video_2_batsman_hits_cover_drives.webm), [leg glance](https://commons.wikimedia.org/wiki/File:High_Beach_CC_v_Woodford_Wells_CC_at_High_Beach,_Essex,_England_leg_glance_shot_for_two_runs_1.webm) and [forward defensive push](https://commons.wikimedia.org/wiki/File:Hatfield_Heath_CC_v_Potter_Street_%26_Church_Langley_CC_Video_5_forward_defensive_on_side_push_shot.webm) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Changes include cropping, body and blade estimation, filtering, retargeting and playback speed. Keep the source links, attribution, changes and licence with the motion data and comparison media.
