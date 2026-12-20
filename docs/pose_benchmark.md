# Cover drive pose benchmark

**Result.** Start with RTMW3D-X for this drive if the priority is hand placement and the crop can follow the striker. Keep MediaPipe as a baseline for new clips. ViTPose was closest on hip position and lead ankle horizontal placement. The evidence comes from one drive and a subjective reference.

## Measurements

The existing manual trace has 20 poses. Frame 60 was omitted from the common comparison because MediaPipe returned no pose there. It is interpolated only in the game animation. The numbers below are median absolute distances for the other 19 poses in the trace's coordinate system, where 1 pixel is 1.5 source pixels. The head proxy is the ear midpoint against the traced helmet, and hip position uses the pelvis midpoint. The wrists column compares their midpoint with the traced grip, so it includes anatomical offset. The solved grip uses smoothing and fingertip information where available. The ankle column measures only horizontal position. None of these numbers measure ground-truth 3D error.

| Final crop | Head | Hips | Wrists | Grip | Worst grip | Lead ankle |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| MediaPipe Heavy | 6.18 | 6.89 | 12.48 | 5.45 | 13.22 | 4.31 |
| RTMW3D-X | 5.70 | 7.61 | 9.15 | 3.77 | 9.17 | 2.42 |
| ViTPose Base | 5.65 | 4.78 | 11.29 | 8.72 | 13.61 | 1.77 |

With fixed crops, RTMW3D had a 3.79 median grip discrepancy but a 70.73 maximum and a 65.97 maximum head discrepancy. Several joints jumped towards a background player. Recentring each new model's input on its own first-pass shoulder midpoint reduced these outliers. ViTPose's fixed crop had a 7.54 median grip gap and 13.11 maximum, slightly better than its second pass. Both new estimators are shown with recentered crops for consistency. MediaPipe retained its own detector. The manual reference never selects the person or provides animation data.

The comparison applies the same wider glove clearance correction and lead-leg reach limit to all three models. Before correction RTMW3D's rendered peak elbow speed exceeded 16 m/s and ViTPose showed about 4.8 mm of lead-foot drift. After correction, sampling at 25, 30, 60, 120 and 240 Hz gave peak elbow speeds up to 11.49 m/s, no measurable planted-foot drift or grip separation and 0.295 mm of contact surface error. The unrigged landmark video shows the detections without these corrections. The differences at impact are small because the game aligns the blade to the ball for every model.

## What the models can tell us

The source is [Acabashi's Aythorpe Roding v Terling video 2](https://commons.wikimedia.org/wiki/File:Aythorpe_Roding_CC_v_Terling_CC,_Essex,_England_Video_2_batsman_hits_cover_drives.webm), frames 48–79 inclusive, indexed from zero. The motion tracks and cropped, annotated video are adaptations under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Changes include cropping, pose estimation, smoothing, depth reconstruction, retargeting and slowing playback. Keep this credit with the adaptations.

The experiment uses the first right-handed drive and the original comparison's ideal delivery 50. The three panels differ in landmark input. All receive the same bat colour search, interpolation, hand constraints, contact anchor at source frame 67, player mesh and camera. There is no hybrid shot template. No model directly observes the bat's roll. At 25 fps there are 40 ms between observations. Contact is a game constraint and cannot validate motion capture.

| Model | What it supplies | Consequence for cricket |
| --- | --- | --- |
| [MediaPipe Pose Landmarker Heavy](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/python) | Body landmarks, including wrist and finger proxies, visibility and relative depth | Existing baseline. It detects the player inside the crop, and can return no pose. |
| [RTMW3D-X](https://arxiv.org/abs/2407.08634) | Monocular whole-body predictions. This export returns 133 sets of horizontal, vertical and depth coordinate scores. | Index fingertips improve the estimate of where gloves meet. Hidden joints can be assigned to a second person. Depth here is an estimate relative to the pelvis. |
| [ViTPose Base Simple](https://arxiv.org/abs/2204.12484) | A transformer with 17 body heatmaps in this export | Tests 2D joint localization. No fingertips or depth. The grip uses wrists and the shared rig supplies the missing depth. This panel is a 3D reconstruction from 2D tracking. |

The two new models are top-down estimators. They return a skeleton even when it is misplaced. A complete set of coordinates is not evidence of 100% correct detections. Preprocessing uses four views with horizontal reflection and two horizontal offsets. Anatomical sides are swapped back before taking medians. The existing MediaPipe pipeline retries additional views after a miss. Native input sizes, landmark sets and confidence values differ. This compares usable pipelines, not identical network architectures.

## Other approaches reviewed, not run

* [WHAM](https://arxiv.org/abs/2312.07531) reconstructs motion over video and refines the world trajectory using contact. It is worth testing on a full stride into a run where the current rig locks the foot by construction. Foot contact gives no direct measurement of the bat.
* [GVHMR](https://arxiv.org/abs/2409.06662) models the relation of gravity and camera direction to recover world motion. It is a better fit for following a batter during a camera pan than this short, nearly fixed shot.
* [SAM 3D Body](https://arxiv.org/abs/2602.15989) estimates a mesh from a single image and accepts prompts. A useful follow-up would be prompting ambiguous frames with the striker's box or known joints. A sequence still needs identity and temporal checks.
* [SportsPose](https://arxiv.org/abs/2304.01865) and [AthletePose3D](https://arxiv.org/abs/2503.07499) motivate separate evaluation of fast athletic motion. Matching key poses is weaker evidence than matching timing, velocity and contacts. A synchronized second view would make a better depth test than another round of fitting to this single angle.

## Reproduction

The included tracks can be checked with `node scripts/build_cover_demo.mjs --models --check`. Omit `--check` to build `data/raw/mocap/batting_study/models.html`. The default first-drive comparison and the separate hybrid lab have their own build modes.

The [benchmark script](../scripts/benchmark_pose.py) uses the Python setup in [the batting study](batting_capture_research.md) and ONNX Runtime 1.23.2 on CPU. Put these weights beside `drive.webm` and `heavy.task`. The script checks the SHA-256 digests. The model files stay out of the game bundle.

* Save the [RTMW3D-X export](https://huggingface.co/Soykaf/RTMW3D-x/blob/a4f0d54c52ee44ee4e1dda1936d714490c6234d2/onnx/rtmw3d-x_8xb64_cocktail14-384x288-b0a0eab7_20240626.onnx) as `rtmw.onnx`. Coordinate decoding follows [RTMLib](https://github.com/Tau-J/rtmlib), with the pelvis as the common depth origin.
* Save the [ViTPose Base Simple FP32 export](https://huggingface.co/onnx-community/vitpose-base-simple/blob/bbebbddd612af2728539103dd5b903a4f5a2da4c/onnx/model.onnx) as `vit.onnx`. Use its [RGB normalization and input size](https://huggingface.co/onnx-community/vitpose-base-simple/blob/main/preprocessor_config.json).

The HTML contains generated tracks only. Research use here does not establish redistribution rights for any model weights.

Run these commands from the repository root with the dependencies installed. On the test machine the local Python paths are `data/raw/mocap/batting_study/ort` and `data/raw/mocap/batting_study/mp`. Add `data/raw/mocap/batting_study/tools` for Playwright. Run the two inference stages in order. The second stage reuses the original MediaPipe results. Add `--cached` to either Python benchmark command to reuse its detections.

```sh
python scripts/benchmark_pose.py
python scripts/benchmark_pose.py --recenter
python scripts/pose_overlay.py
node scripts/build_cover_demo.mjs --models
python scripts/render_hybrid.py --models --all
```

The final two commands build the interactive viewer and exercise the browser controls in Chrome. The overlay script exports 32 PNGs at source timestamps. The game comparison exports 63 JPEGs at 20 ms intervals. To view both at quarter speed use 6.25 and 12.5 fps respectively. The source 25 Hz frame rate limits the temporal detail in both.
