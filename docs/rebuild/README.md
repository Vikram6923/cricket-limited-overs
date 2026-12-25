# Rebuilt match players

Open [the comparison](index.html) locally. Day and Night switch the lights. Wipe puts a movable divider over the same pose. The Gameplay and Fast views use the normal camera and normal detail thresholds. The other views move the camera and select maximum geometry for the inspected player. Release and Drive are sampled from a second, seeded on-drive delivery.

## Scope

The striker and bowler in the match use the rebuilt surfaces. They retain the character creator's body proportions, the Phase 3 equipment and the original animation skeleton. Other fielders, the non-striker, umpire, player creator preview, distant silhouettes and shadow meshes remain on the lighter assets. The demo uses generated players and sample lettering.

[The editable Blender scene](tailoring.blend) contains the rest geometry and UVs with vertex groups on the three rebuilt surfaces. Use Material Preview for the packed textures. Runtime code supplies the skeleton, team lettering, fabric panels, cap, helmet, other equipment and lights. The procedural build overwrites this file. Keep hand edits in a separate copy.

## Source and deformation

The Blender builder reads the project's CC0 MakeHuman mesh and kit, the previous match fit and the local MakeHuman system skin assets. It refines each triangle into four, joins UV seams for smoothing, reshapes the face and arms, and cuts the jersey and trousers as separate surfaces. It stores corner and edge references along with sculpted displacement and rest normals. The renderer interpolates the original player shape and the strongest four normalised joint weights. The existing bones still drive the hands, head, feet, bat and all animation clips. Motion data, collision logic and scoring are unchanged.

The full player uses 86,148 triangles. The intermediate player uses 48,045, retaining the detailed jersey and using the sculpted cage corners for face and trousers. The original player used 31,677 before distance reduction. These counts exclude gear and repeat passes. At long range the original reduced geometry is reused. The optional geometry file occupies about 916 KiB. The face maps are 512 × 512 crops of the original 2048 × 2048 MakeHuman source textures.

## Reproduce

From the project root, use Blender 5.2, Chrome, Playwright and the project's Python environment. Source assets must be present locally to regenerate the Blender files. Running the game only needs the exported assets.

```text
blender --background --factory-startup --python-exit-code 1 --python scripts/build_tailoring.py
blender --background --factory-startup --python-exit-code 1 --python scripts/export_anatomy.py
python scripts/fit_anatomy.py
python scripts/benchmark_graphics.py before --rebuild
python scripts/benchmark_graphics.py after --rebuild
python scripts/benchmark_graphics.py before --rebuild --action
python scripts/benchmark_graphics.py after --rebuild --action
python scripts/benchmark_graphics.py before --rebuild --play
python scripts/benchmark_graphics.py after --rebuild --play
python scripts/benchmark_graphics.py after --rebuild --paired
python scripts/benchmark_graphics.py after --rebuild --fit
python scripts/report_graphics.py --rebuild
```

`build_tailoring.py` writes the unfitted mesh to `data/raw/anatomy/b3tailor.bin`. `export_anatomy.py` extracts the Studio bind surfaces and the face scan, which must be in `data/raw`, and `fit_anatomy.py` fits the mesh to them and writes the shipped `webui/b3tailor.bin`.

The separate tests switch off the rebuild for the previous version. The paired test keeps both paths in a single renderer and switches which mesh is drawn between deliveries. Each preset uses ten deliveries alternating day and night. The first version in each pair alternates. JavaScript steps the simulation by 1/60 second per browser animation frame. Tests use local score responses, stop after the first 70 post-contact frames, and exclude asset loading. The report verifies the seed, stroke, contact classification, lighting and frame counts. Standalone runs and paired runs can vary with system load. Neither reproduces a full match, mobile GPU, network delay or long-term thermal behaviour.
