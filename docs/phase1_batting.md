# Phase 1 batting captures

Open `data/raw/mocap/batting_study/phase1.html` locally in Chrome. Choose a shot, pause at contact and change cameras. The replay is on the left. The right panel retargets RTMW3D-X observations to the same rig. The MP4 runs through all nine pairs at quarter speed. The GIF groups them in threes at half speed.

This is an offline motion library. Live matches retain the existing animations. Each right-handed capture is fitted to one reproducible delivery. Before using these tracks in matches, test variable line, length, timing, handedness, misses, transitions, stump clearance and actual outgoing ball physics. The viewer illustrates ball exit and tracks the original ball path for the leave.

## Sources and review

All clips are by Acabashi on Wikimedia Commons. The extracted motion and rendered comparisons are adaptations under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Keep the credit, source links, licence and change information with redistributed adaptations. The model weights and originals stay local.

The event is the visually selected frame nearest contact or passage, indexed from zero. All originals are 1920 × 1080 at 25 fps except the 30 fps hook. Weak wrist counts retained frames where either wrist's model score falls below 0.4. This review flag is independent of the interpolation threshold. A high score can still belong to the wrong player.

| Action and footage | Event | Weak wrist | Mesh error at strike | Review |
|---|---:|---:|---:|---|
| [Cover drive](https://commons.wikimedia.org/wiki/File:Aythorpe_Roding_CC_v_Terling_CC,_Essex,_England_Video_2_batsman_hits_cover_drives.webm) | 67 | 0/32 | 0.295 mm | Best first candidate. The bat is partly hidden in the backlift. |
| [Straight drive](https://commons.wikimedia.org/wiki/File:Hatfield_Heath_CC_v_Potter_Street_%26_Church_Langley_CC_Video_6_straight_drive_for_four.webm) | 58 | 10/32 | 0.427 mm | Rear view obscures hands during the transition. |
| [Square drive](https://commons.wikimedia.org/wiki/File:High_Beach_CC_v_Woodford_Wells_CC_at_High_Beach,_Essex,_England_off_drive_square_drive_and_cut_shots_1.webm) | 590 | 2/32 | 0.569 mm | Second stroke in the sequence. End-on view limits stride and depth accuracy. |
| [Leg glance](https://commons.wikimedia.org/wiki/File:High_Beach_CC_v_Woodford_Wells_CC_at_High_Beach,_Essex,_England_leg_glance_shot_for_two_runs_1.webm) | 280 | 0/32 | 0.364 mm | Clear hand movement. Stance adjusted for pad clearance. |
| [Forward defence](https://commons.wikimedia.org/wiki/File:Hatfield_Heath_CC_v_Potter_Street_%26_Church_Langley_CC_Video_5_forward_defensive_on_side_push_shot.webm) | 62 | 2/32 | 0.299 mm | Defensive push. The hidden downswing uses interpolated blade direction. |
| [Leave](https://commons.wikimedia.org/wiki/File:Hatfield_Heath_CC_v_Potter_Street_%26_Church_Langley_CC_Video_1_batting_leave.webm) | 113 | 1/24 | Pass | Bowler crosses the batter. Hold from +160 ms. |
| [Pull](https://commons.wikimedia.org/wiki/File:Hatfield_Heath_CC_v_Potter_Street_%26_Church_Langley_CC_Video_2_pull_shot_four_runs.webm) | 99 | 2/24 | 0.468 mm | Hands disappear behind the bowler. Last blade direction estimated from wrist velocity. Hold from +160 ms. |
| [Hook](https://commons.wikimedia.org/wiki/File:Bohemians_CC_v_Pimlico_Strollers_CC_at_Crouch_End,_London,_England_66_Hook_shot_dead_ball_signal.webm) | 89 | 2/38 | 0.757 mm | Low cross-bat stroke in a dead-ball sequence. Replace for a high bouncer. |
| [Cut](https://commons.wikimedia.org/wiki/File:High_Beach_CC_v_Woodford_Wells_CC_at_High_Beach,_Essex,_England_cut_shot_1.webm) | 40 | 2/32 | 0.297 mm | Low, reaching cut. Held blade direction in part of the recovery. |

## Method and limits

The extractor uses the existing hash-checked RTMW3D-X ONNX export, one calibrated crop per frame. It retains 294 raw detections in nine local NumPy files and 278 source poses in `scripts/phase1_motion.json`. A separate image search follows wood-coloured rays from the estimated grip. Scores record ray contrast, not blade accuracy. Selected occluded intervals use a held direction, interpolation or wrist velocity. Monocular depth, camera azimuth and event timing are estimates. Playback interpolation adds no observed frames.

The retargeter smooths observations, reconstructs torso angles, uses the measured stance change, locks the front ankle and solves the arms onto a rigid handle. It transports orientation along the blade path to prevent sudden roll near vertical. The game provides an impact constraint. The pull and hook rotate around the ball while preserving its blade-local coordinates. This solver does not blend in the previous hybrid movement templates. Bat face roll away from impact, head gaze, elbow poles, foot orientation and hidden depth remain inferred.

The mesh metric is the absolute difference between ball radius and nearest triangle distance at the constrained instant. It tests game alignment. It cannot establish accuracy against the real player. Sampled tests at 25, 30, 60, 120 and 240 Hz cover finite values, grip reach, planted ankle drift, blade clearance against body capsules, head distance, toe height, elbow speed, bat rotation and the leave. Peak bat speed was 29.56 rad/s or less and peak elbow speed was below 10.39 m/s. These checks do not resolve between-sample collisions or verify the complete skinned mesh.

## Rebuild

For the offline viewer only, use Node with the project assets and the checked-in JSON format. No inference dependencies are needed.

```powershell
node scripts/build_cover_demo.mjs --phase1 --check
node scripts/build_cover_demo.mjs --phase1
```

For regeneration see [the benchmark](pose_benchmark.md) for the model and local dependency layout. Use Python with NumPy, OpenCV, SciPy and ONNX Runtime. Browser export uses Playwright, Chrome, Pillow and FFmpeg. The two Python paths below match this workspace.

```powershell
python scripts/fetch_batting.py
$env:PYTHONPATH='data/raw/mocap/batting_study/ort'
python scripts/phase1_extract.py
python scripts/phase1_tracks.py
node scripts/build_cover_demo.mjs --phase1
$env:PYTHONPATH='data/raw/mocap/batting_study/tools'
python scripts/render_hybrid.py --phase1 --all
python scripts/export_phase1.py
```

The browser run exercises camera, time, speed and playback controls and checks both players are visible across 63 frames per shot. The generated viewer embeds the renderer, textures, rig, gear and motion, and can be opened without a server.
