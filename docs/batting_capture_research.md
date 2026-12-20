# Batting from real movement

## Hybrid comparison

Run `node scripts/build_cover_demo.mjs --hybrid` and open `data/raw/mocap/batting_study/hybrid.html`. Select a shot, pause on Contact, then switch between the side view and bowler's end. The left panel uses the game's replay. The right panel blends estimates from the footage with shot-specific swing paths and the same game's contact transform. This is a replay experiment. It leaves live matches unchanged.

| Source by Acabashi | Estimated impact, zero-based | Pose frames retained | Weak wrist estimates among those retained |
| --- | ---: | ---: | ---: |
| [Second cover drive](https://commons.wikimedia.org/wiki/File:Aythorpe_Roding_CC_v_Terling_CC,_Essex,_England_Video_2_batsman_hits_cover_drives.webm) | 453 | 32 of 32 | 0 |
| [Left-handed pull 1](https://commons.wikimedia.org/wiki/File:North_London_CC_v_Acton_CC_at_Crouch_End,_Haringey,_London,_England_Video_1.webm) | 106 | 22 of 32 | 7 |
| [Left-handed pull 2](https://commons.wikimedia.org/wiki/File:North_London_CC_v_Acton_CC_at_Crouch_End,_Haringey,_London,_England_Video_2.webm) | 294 | 21 of 32 | 6 |

The [adapted motion data](../scripts/hybrid_motion.json) are distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Changes include cropping, pose and blade detection, filtering, removing occlusions and retargeting. Source videos and model weights stay outside the game.

The [extractor](../scripts/track_hybrid.py) uses the same MediaPipe environment as the first drive below. Save the originals as `drive.webm`, `pull1.webm` and `pull2.webm` in the study directory. Run `python scripts/track_hybrid.py` for inference or add `--cached` to reuse the same clips' landmark arrays. The crops, impact frames and last valid frames were selected by inspection. Wrist estimates below 0.25 mean smoothed visibility count as weak. A wood-colour search estimates the bat's projected direction. It can mistake skin and equipment for the blade.

The [hybrid solver](../scripts/hybrid_pose.js) uses hip travel, hip height, head position, ankle spacing, elbow separation, glove position and blade direction. Wrist visibility and available frames control the blend. The two rear views lose the gloves at the critical part of the stroke. The first video also shows the detector switching to the keeper. The last reliable body pose guides the procedural recovery. Neither run selection nor the actual run is captured. The reconstructed pulls share the same swing template. The second drive's short, checked finish is distinct from the first drive's high follow-through.

Each row stores horizontal pelvis travel, pelvis height above ankle level, head and grip offsets from pelvis, shoulder span, horizontal and vertical ankle differences, elbow height difference, wrist visibility and two weighted projected blade components. Distances use normalized crop pixels. Time is measured from 19 frames before impact at 25 Hz.

### Validation

* `node scripts/build_cover_demo.mjs --hybrid --check` checks three deterministic deliveries per track at 25, 30, 60, 120 and 240 Hz. It tests both grips, front ankle drift after planting, blade clearance against body proxies, bat-to-head distance, elbow speed, bat rotation and contact against the actual blade triangles. The largest physical surface error was 0.693 mm. This measures contact alignment within the game.
* `python scripts/render_hybrid.py --all` uses Playwright with Chrome, NumPy and OpenCV. It checks four views, controls, console errors and the presence of each blue-shirted player in the exported frames. It writes 63 JPEG frames per clip under the study directory. The first pull uses the bowler's end for export. The other shots use the side view.
* The preview uses an illustrative outgoing ball path. The tests cover ideal middle contacts, default gear and a single player build. They do not establish reconstruction accuracy, readiness for other footage, performance on mobile, or live handling of mistimed shots.

## Three-way cover drive comparison

The left panel uses the existing replay, the centre uses the hand trace and the right uses the automated track. The default build reads [cover_auto.json](../scripts/cover_auto.json), so viewing or rebuilding the demo requires no ML dependencies. Both adapted tracks use [Acabashi's original footage](https://commons.wikimedia.org/wiki/File:Aythorpe_Roding_CC_v_Terling_CC,_Essex,_England_Video_2_batsman_hits_cover_drives.webm) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

To extract again, use a Python environment with MediaPipe 1.5.0, NumPy, SciPy and OpenCV. Put the original 1920 × 1080 WebM in `data/raw/mocap/batting_study/drive.webm` and the [Google Pose Landmarker Heavy model](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task) in the same directory as `heavy.task`. Run `python scripts/track_cover.py` from the project root to regenerate the JSON. On this machine the local dependencies are in `data/raw/mocap/batting_study/mp`. Set `$env:PYTHONPATH='data/raw/mocap/batting_study/mp'` in PowerShell to use them. The optional `--cached` flag uses the saved pose detections from the last run on this clip.

The extractor reads the original frames directly. It combines up to four successful cropped or reflected detections, smooths the body landmarks and estimates the grip from both hands. A separate OpenCV pass looks for narrow wood-coloured regions extending from the grip. A straight-drive angle prior helps where the bat overlaps other objects. Frame 60 lacked a pose and was interpolated. The low blade scores at the start make the opening bat angle especially uncertain.

The selected camera region, frame range, impact timing, stride scaling, knee and elbow constraints, depth estimates and helmet clearance adjustments are specific to this demonstration. The automated pass does not read the hand trace. Both tracks share the retargeting code and contact solver. Check the backlift and rear heel in the side view, then inspect the hands from the bowler's end. The overlay labels refer to the motion source, not a measure of capture accuracy.

## Build and inspect

Run `node scripts/build_cover_demo.mjs` from the project root and open `data/raw/mocap/batting_study/cover.html`. The generated page includes Three.js, the player model, gear and textures. It runs offline. Use `--check` for numerical checks alone. No video file, new runtime package or match changes are needed.

The centre panel uses the manual track in [cover_demo.js](../scripts/cover_demo.js). Changes include cropping for measurement, selecting key poses, estimating missing coordinates, retargeting and aligning impact to a simulated delivery.

The first shot shows a clearer front-foot stride than the second. The manual track uses 20 manually selected poses from zero-based frames 48–79 of the 25 fps original. Frame 67 is the nearest visible impact estimate. At this rate frames are 40 ms apart. The source cannot establish exact impact time, depth or blade roll. The positions are interpolated, the stance is scaled to the game rig and limb bends are solved with inverse kinematics. Each footage-based panel preserves the existing replay's solved bat transform at contact. Its submillimetre contact error measures the game solution, not the accuracy of the digitization.

All three panels use deterministic right-handed delivery 50 from the animation audit, the game's incoming trajectory and a shared illustrative exit along the aim. The left panel calls the production replay pose function. Scrubbing resets the history-dependent clearance smoothing so playback is repeatable. The comparison stops during the finish. It does not test transition to running, other deliveries or live input timing.

The offline checks cover both grips, planted front ankle, impact against the blade triangles, body clearance proxies, helmet distance and motion between samples at 25, 30, 60, 120 and 240 Hz. Verify the reverse and bowler's-end views before extending this to more shots. The primary uncertainty is how much the bat travels across the body after contact.

## Research plan

Start with one anonymous cover drive. Compare two takes from the same camera and pick the one with the clearest front foot and bat. Preserve the existing game's contact solver. It already passes the [controlled contact checks](animation_validation.md). Only expand the shot library once the same movement looks convincing from the bowler's end and square of the wicket.

## Shortlist

These are source-page findings. Camera stability, visible player size, frame rate, blur and occlusion still need a frame-by-frame check. Full video resolution can be misleading if the batter occupies a small part of the image.

| Candidate | Reason to inspect | Reuse decision |
| --- | --- | --- |
| [Aythorpe Roding v Terling](https://commons.wikimedia.org/wiki/File:Aythorpe_Roding_CC_v_Terling_CC,_Essex,_England_Video_2_batsman_hits_cover_drives.webm) | Two consecutive first XI T20 cover drives in 33 seconds, 1080p. Compare plant, downswing and finish. | First pilot. Club level. Acabashi, CC BY-SA 4.0. |
| [North London v Acton, run](https://commons.wikimedia.org/wiki/File:North_London_CC_v_Acton_CC_at_Crouch_End,_Haringey,_London,_England_Video_1.webm) and [no run](https://commons.wikimedia.org/wiki/File:North_London_CC_v_Acton_CC_at_Crouch_End,_Haringey,_London,_England_Video_2.webm) | Two gentle left-handed pulls with different recoveries. Look for where the batter commits to running. | Second pilot. Club level. Acabashi, CC BY-SA 4.0. |
| [International ODI batting](https://commons.wikimedia.org/wiki/File:Eoin_Morgan_batting,_July_2011.ogv) | 47 seconds at 720p against Sri Lanka. Professional timing reference. | Nev1. Check the exact licence option before adapting. |
| [Cricket Australia pull and hook](https://www.cricket.com.au/videos/2933066/marsh-masterclass-pull-and-hook) and [R66T Academy drive drills](https://www.youtube.com/watch?v=Z7i7Ija3BEc) | Compare pull technique and full two-handed drives. Exclude one-handed drills from the game. | Viewing references. No game reuse permission verified. |
| [UJ-AQA-CricketVision release](https://github.com/dvanderhaar/uj-aqa-cricketvision/blob/main/Dataset%20Attributes.md) | Release notes list 8,182 international strokes with handedness, body-part scores and three phases. Useful for choosing examples. | No clearance verified for distributing motion derived from the broadcast clips. |
| [Animium](https://animium.com/2020/09/cricket-batting-motion-capture) and [Krikey](https://www.krikey.ai/3d-motion-capture-animations-library/cricket-sports-india) | Front step/defence BVH and studio FBX respectively. Animium lists a membership requirement. Krikey advertises $18 and gives inconsistent clip counts. | Before buying, request a sample, bat and wrist tracks, actual capture rate and permission to ship recoverable animation data in a browser. |

For the club footage, preserve the author, source link, licence and change history. If distributing an adaptation under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), publish the adaptation under compatible terms. Keep any such asset separate and documented. Check the intended release terms before bundling. Use generic in-game players.

## Measured pilot with real bat labels

I checked the [Train Matricx annotation file](https://huggingface.co/datasets/trainmatricx/cricket-bat-keypoint-detection) locally. Its MIT-labelled coordinates cover the top and base of the handle, middle of the blade and toe in a fixed-camera net session. The [source footage by Gokuldham Nar](https://www.pexels.com/video/dynamic-cricket-practice-session-outdoors-32928952/) has separate terms. I used only the published labels. [Pexels limits automated extraction and ML use](https://help.pexels.com/hc/en-us/articles/900005880463-What-are-the-Terms-and-Conditions). Do not assume that the annotation licence covers processing the video.

Run `python scripts/audit_batting_track.py` locally, or pass a path to the dataset's `annotations.coco.json` on another checkout. The raw inputs are ignored by Git.

* There are 177 labelled frames spanning source indices 0 through 183. Preserve the original timestamps. Renumbering the labels would speed up the swing.
* Frame 100 is missing. Frames 110 through 115 are also missing. Between 109 and 116 the toe moves 789.8 pixels in the 1080-pixel-wide image. A straight line across that interval could cut across the swing arc.
* Handle-to-toe distance projects to 217.1–674.6 pixels with a median of 632.6. The bat is rigid. Treat the apparent shortening as a depth or annotation problem. Never scale the game bat to match.
* Four points along the centreline can't tell us which way the face points around that axis. Track both blade edges in clear frames and flag ambiguous intervals. There is no body skeleton or labelled impact time in these data.

## Conversion and acceptance

1. Screen the cover drives at native timestamps. Require uninterrupted footage from stance to recovery, both feet, a readable grip and a distinct blade around impact. Record the last pre-impact and first post-impact frame. Reject an uncertain hit rather than inventing a contact time.
2. Use [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/python) offline for the initial body track. Retain confidence values. Fit the pelvis path separately against the crease and planted shoes. A single view gives estimated depth. If it fails, record the same take from two synchronized, calibrated cameras and use [Pose2Sim](https://github.com/perfanalytics/pose2sim) for triangulation. Two separate deliveries cannot be triangulated together.
3. Track the bat independently. Solve one rigid bat with two grip points and fixed limb lengths. Mark the plant, downswing, impact and finish by hand. Smooth each phase separately so the swing keeps its speed through contact.
4. Export the pelvis, torso, head and limb targets in the local coordinate system used by [build_moves.py](../scripts/build_moves.py), with an additional bat orientation and event track. Retarget to the player's size. Let the [match controller](../webui/bat3d.js) adjust the final reach for line and length. Keep miss and edge outcomes intact.
5. Compare the recorded and rendered stroke at normal speed and quarter speed. Check foot slide, grip separation, face angle, pad clipping and whether the finish flows into running. Re-run `node scripts/audit_animation.mjs` and add off-centre contacts and misses before enabling a clip in matches.

If the match camera is too distant, the best fallback is one consenting adult club batter, two stationary phones at 60–120 fps in daylight, one square and one oblique, with a sync clap, calibration target and three takes per shot. Keep the entire bat arc in both views. Obtain permission for game distribution. Capture defence, straight drive, cover drive and pull first.
