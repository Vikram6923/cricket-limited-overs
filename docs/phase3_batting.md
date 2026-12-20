# Batting motion and review

The stroke book has 25 named strokes. Leaving the ball is a separate action.
The 22 strokes left after Phase 2 include five of the six actions in this batch.

| Availability | Actions | Origin |
| --- | --- | --- |
| Phase 2 gameplay | Cover drive, leg glance, forward defence | Three individual takes |
| New gameplay | Straight drive, square drive, cut, pull, hook, leave | Six individual takes |
| Adapted gameplay | On drive, lofted straight drive | Straight drive |
| Adapted gameplay | Flick, lofted cover drive | Leg glance and cover drive respectively |
| Adapted gameplay | Back-foot defence, punch, inside-out | Forward defence, straight drive and cover drive respectively |
| Adapted gameplay | Glide, upper cut, ramp, reverse sweep | Cut |
| Adapted gameplay | Sweep, standing slog | Pull |
| Adapted gameplay | Slog sweep, helicopter | Hook |
| Adapted gameplay | Paddle, scoop | Leg glance |

## Scope

The source list, individual links and earlier measurements are in
[the footage inventory](batting_footage.csv), [Phase 1](phase1_batting.md)
and [Phase 2](phase2_batting.md). Motion is adapted from Acabashi's footage
under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
The export uses RTMW3D-X joint estimates with image-based shaft tracking,
contact correction and inverse kinematics. The footage is 25 or 30 fps.
Sampling at 120 Hz tests the solver and cannot recover missing source frames.
Single-view depth remains estimated. The hook was recorded lower than the
game delivery. Pull and leave recovery after occlusion are estimates.

The match selects tracks by contact quality, footwork, line, height and
intent in `captureFor`. The first four adapted strokes require a middled
front-foot shot without a manual footwork override, height 0.23–0.55 m,
line within 0.43 m and contact 1.62–2.00 m in front of the stumps.
The next 13 use individual contact ranges in `windows`. They transfer grip
excursion, torso and elbow motion from the existing takes. Each uses a
stroke-specific blade path and hand displacement around the solved impact.
These are estimates, particularly for wrist rotation on the reverse sweep
and helicopter. There are still only nine recordings including the leave.
The inside-out transfer requires a shuffle to leg. Other manual footwork,
off-centre contact and unsupported delivery geometry use the stroke book.
The leave requires room
outside off. Live input uses a shared pickup until the stroke is known.
Replay has time to show the whole action. Left-handed actions are mirrored.

## Reproduce

Run from the project root. Only the first command needs local source footage
and raw tracking data. The browser checks need Chrome and Python Playwright.
The movie export uses FFmpeg.

```powershell
python scripts/build_batting_capture.py
node scripts/build_cover_demo.mjs --phase3
node scripts/build_cover_demo.mjs --transfers
python scripts/render_hybrid.py --phase3 --all
python scripts/export_phase1.py --phase3
python scripts/render_hybrid.py --transfers
python scripts/export_phase1.py --transfers
python scripts/check_match_transfers.py
python tests/run_all.py animation
```

The offline viewers and movie are in `data/raw/mocap/batting_study`.
The previous-game panel selects the three-track library with the current
solver. The transfer viewer switches off retargeting on the left. Both use
identical seeded deliveries. Outgoing ball flight is illustrative.

The six-action check samples from 760 ms before impact through 1.25 s after
at 120 Hz for both hands, live and replay. It checks the bat transform at
impact, blade contact or leave clearance, body overlap, grip, angular speed,
hand speed, head clearance and toe height. The transfer check enforces the
same pose limits on all 17 adaptations, with left-handed cases for the
latest 13. The optional Chrome check starts the local game server and uses
the debug controls to play the right-handed cases through the live renderer
and replay. It observes track reads separately from the shared pickup.
The tests use selected deliveries. They do not measure frequency across
matches or guarantee the same clearances at every timing offset.
