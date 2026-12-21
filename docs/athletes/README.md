# Match athletes

Open [the viewer](index.html) in Chrome. The day and night pairs compare the Phase 2 renderer with the same renderer using the Blender kit. The ordinary gameplay and Fast views use the normal distance rules. Other cameras move in close and enable the inspected player's highest mesh detail. Release and drive use a separate seeded on-drive delivery. The drive shows the follow-through. The bowler and striker in this review use generic player records, with COAST and SUMMIT as sample shirt lettering.

## Asset workflow

[The Blender file](match-kit.blend) is an editable rest-pose inspection scene. The Match fit shape key changes the source geometry. Separate coloured meshes provide trim. Browser code supplies the skeleton, animations, team colours, face textures, bat artwork and lettering. The two Blender figures share the base mesh and use different material overrides. Their appearance in Blender will differ from the game.

Run the following from the project root with Blender 5.2 and Python with Playwright and Chrome available.

```text
blender --background --factory-startup --python-exit-code 1 --python scripts/build_athletes.py
python scripts/benchmark_graphics.py before --athletes
python scripts/benchmark_graphics.py after --athletes
python scripts/benchmark_graphics.py before --athletes --action
python scripts/benchmark_graphics.py after --athletes --action
python scripts/benchmark_graphics.py before --athletes --play
python scripts/benchmark_graphics.py after --athletes --play
python scripts/benchmark_graphics.py after --athletes --fit
python scripts/report_graphics.py --athletes
```

The procedural builder reads b3model.bin and b3gear.bin. It overwrites match-kit.blend and webui/athletes.bin. Save hand edits to a separate copy. Regenerate after any source topology change. The runtime restores the original kit when the optional binary is missing. Body positions and normal deltas pass through the existing shape mixer. Wrist and shoe trim inherit weights from the surface and share each player's skeleton. Smaller trim is hidden at a distance.

## Measurement scope

The baseline disables the athlete module. Both versions use the same Phase 2 venue, frame stepping, 1080 × 640 canvas and default post-processing settings. Each preset runs ten scripted deliveries that alternate day and night. They include pace and spin, defensive, grounded and lofted strokes, and fixed local scoring responses. The driver advances one 1/60-second simulation step per browser animation frame. Frame times include the run-up, flight and the first 70 post-contact frames where available. Results measure rendered frame throughput on this PC. They exclude startup, server delays and long match sessions. The script checks the stroke, contact classification and stage lengths across runs. The separate fit exercise checks custom builds and left/right handedness. It does not certify every possible pose against clipping.
