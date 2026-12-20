# Cricket animation validation

The [original review](animation_realism_review.md) measured the baseline. These checks cover controlled poses and transitions. They do not estimate the frequency of errors across matches.

| Check | Baseline | After integration |
| --- | --- | --- |
| Visible gap over 5 cm on 144 middled shots, live | 49 | 0 |
| Same shots in replay | 55 | 0 |
| Maximum front ankle difference between live and replay | 11.28 cm | 0 cm |
| Median larger ankle jump at the procedural delivery transition, 24 cases | 43.06 cm | 0.007 cm |
| Standing and diving ground pickups, hand distance from target | — | 5 mm and 0 mm |
| Hand distance from planned return origin at release | 52.4 cm and 153 cm | 0 cm in both cases |

The batting sample uses default gear, automatic footwork, both hands, pace and spin, and 14 shot profiles. The largest absolute separation or penetration between the physical ball surface and blade was about 1.1 mm. The visible ball is larger than its physical radius. Test edges, misses and custom gear separately.

## What runs locally

Fielders use CMU 127_04, 127_07 and 127_05 for starting, running and braking, plus 140_01 for getting up. The game still solves the reach, pickup and throw for the actual ball position. The pickup checks use a four-metre approach.

The optional Unity pack supplies keyframed motion. All eight delivery slots were exercised. Left-arm medium mirrors right-arm medium because the supplied left-arm action lacks an overarm release. The visible ball leaves the hand and blends into the simulated trajectory over 80 ms. Check both endpoints and watch the intervening arc in slow motion.

The generated `webui/b3bowl.json` is ignored by Git. Other checkouts need their own local build using the [setup instructions](../README.md). Without it the procedural action runs.

## Repeat the checks

Run `node scripts/audit_animation.mjs` from the project root and inspect the pack section to confirm which assets were available. Run `python -u tests/run_all.py animation ballphys skeleton live_play bowl3d gear saved_data regressions golden public -j 4` for the focused regression suite.

Browser checks covered a fast delivery, flick, diving stop and return, plus left-arm orthodox spin, a lofted cover catch and replay. Mobile frame times and the full range of shot profiles remain unverified.
