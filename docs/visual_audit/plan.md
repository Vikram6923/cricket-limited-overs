# Cricket graphics rebuild

[Open the interactive audit](index.html) · [Match view](game.jpg) · [Ground](ground.jpg) · [Player](player.jpg) · [Equipment](blade.jpg) · [Ball](ball.jpg)

## Decision

Keep the simulation, match flow, camera controls, rig interface, player customisation and browser delivery. Keep the existing Three.js r187 WebGL renderer for the first production scene. Replace the visible stadium and turf, build actual cricket clothing and footwear, rework equipment and lighting, and separate the rendering code from the match controller in stages. Leave motion tracks, stroke selection and ball physics untouched.

Aim for a convincing televised international match. From the batting camera the eye should find the bowler, ball and crease first. In a replay, a moving highlight should distinguish leather from nylon, varnished willow, rubber and metal. An aerial frame should identify the venue from its roofline and pitch square even with the advertising removed.

**First milestone** — one original venue end, one batter, one bowler, one equipment set and an identical delivery in daylight and under lights. Build the lower-cost preset first. Compare it with today's Sharp and Fast from the same camera. Do not commission a full roster or multiple grounds until this scene passes.

## What the current game costs

Headless Chrome with ANGLE reporting Intel Iris Xe, Direct3D 11. A local Flask game, debug controls, seed audit50, right-handed striker, T20 over 8. Canvas 1080 × 640, pixel ratio 1. Each setting starts another run-up. After 20 warm-up frames the probe advanced the game by 12 ms per animation callback for 70 samples. Measurements are wall-clock intervals between callback starts. They include scheduling and any GPU backpressure. They are not isolated GPU timings or full-match frame rates. Background work and shader warm-up can affect these short runs.

| Run-up view | Median ms | 95th percentile ms | Median draws | Submitted triangles |
|---|---:|---:|---:|---:|
| Day Fast | 16.4 | 20.5 | 129 | 239,785 |
| Day Sharp | 42.0 | 59.4 | 322 | 608,207 |
| Night Fast | 16.6 | 17.8 | 117 | 238,477 |
| Night Sharp | 39.2 | 48.6 | 311 | 613,724 |

A second night run separated the existing levels. Each row includes the earlier features.

| Tier | Median ms | p95 ms | Draws | Triangles |
|---|---:|---:|---:|---:|
| Fast | 16.6 | 17.2 | 117 | 238,477 |
| Dynamic shadows | 19.5 | 26.8 | 221 | 477,815 |
| Composer, multisampling, bloom and grade | 29.9 | 40.4 | 235 | 477,829 |
| Screen-space ambient occlusion | 38.7 | 56.7 | 311 | 613,724 |
| Sharp with native density option | 38.1 | 47.4 | 311 | 613,724 |

At pixel ratio 1 the last two levels have the same resolution. Their spread illustrates timing variability. The jump at the composer stage includes several effects. Profile each before attributing it to bloom. The shadow tier nearly doubles geometry work. The AO tier draws additional scene geometry for normals and depth. Focus on both repeated draws and full-screen work. See [run data](sample.json), [tier data](tiers.json) and [Three.js renderer counters](https://threejs.org/docs/pages/WebGLRenderer).

### Where to save geometry first

A separate Fast night inspection counted visible geometry through the main camera. The renderer reported 238,477 triangles. [Object groups](primary.json) are approximate submissions by material group, not timing estimates. Attachments include equipment under the player group and exclude the separately held bat.

| Asset | Triangles | Draws | Action |
|---|---:|---:|---|
| Striker body | 25,297 | 8 | Save detail for the visible silhouette and skin |
| Striker attachments | 51,692 | 14 | Bake invisible lining and small grooves, consolidate materials |
| Non-striker body | 6,453 | 5 | Keep the existing distance selection |
| Non-striker attachments | 51,692 | 14 | First priority. Replace with a single simplified equipment set at this size |
| Held bat | 10,464 | 3 | Preserve the impact profile and bake fine ridges |
| Each of four visible bowling or fielding attachment groups | 6,004 | 2 | Replace full cap and lining at distance |
| Umpire attachments | 9,120 | 2 | Reduce the brim and crown and bake the band |

The two batting equipment sets alone account for about 43% of Fast triangle submissions. A target of 6,000 triangles for the non-striker's equipment would remove about 45,700 from this view before shadow savings. It will not translate linearly into frame time. [Body detail selection](../../webui/b3body.js) preserves the skeleton and attachments when the body changes detail. Extend the same projected-size policy to those attachments and their shadows. Keep hysteresis around thresholds so equipment never flickers between versions.

## What to rebuild

### Players, faces and kit

[Inspect the shirt and helmet](kit.jpg). The [body builder](../../scripts/build_body.py) groups the underlying MakeHuman body by regions. Changing texture resolution cannot make a sleeve hang away from the arm. Keep the CC0 base as a fitting mannequin. Model separate jersey and trouser shells in Blender, with a collar opening, shoulder panels, cuffs, waist volume and hems over shoes. Remove fully hidden body faces from exported variants. Transfer weights, verify every existing shape key and preserve joint names, hand anchors, height and the player creator.

* Create a near player with readable face planes, ears, eyelids, eye highlights, brows, hairline, beard masks and distinct neck and forearm skin. Calibrate several skin tones under both lighting rigs. Use original or licensed likenesses. Start with three noticeably different builds and test extremes, including wicketkeeping crouches.
* Use team colour masks with separate small crest, number and name decals. Bake seams and broad folds into normals and occlusion. Add limited pose-driven wrinkle masks later only if elbows or hips still look flat. Keep gameplay motion unchanged. Give boots shaped soles, toe caps, laces and contrasting tread.
* Use projected-size tiers. As initial budgets, try 45–60k triangles including equipment for the visible striker, 12–18k for mid-distance players and 2–5k for small fielders. Use a separate inspection mesh only in the creator and tight replay. Collapse hidden face and hair groups under helmets at distance. Check silhouette and kit identity at 40, 100 and 300 pixels tall.

Big Ant documents [photogrammetry for player visuals](https://board.bigant.com/t/extended-patch-notes-23-april/4814). The practical lesson here is consistency of anatomy and materials across views. The [Madden cloth research](https://blog.siggraph.org/2022/03/hut-hut-hike-real-time-machine-learning-cloth-simulation-in-madden-nfl-21.html/) demonstrates the visual role of deformation and wrinkles. A fitted garment and baked folds are the lower-cost first step.

### Bat, ball, wickets and protective equipment

* **Bat.** Retain the four blade profiles, grip origin, dimensions and collision reference in [the gear builder](../../scripts/build_gear.py). The current [paint generator](../../webui/b3paint.js) uses a 128 × 512 face image. Replace it with an authored UV layout, continuous fine grain across face, spine and edges, cane splice, edge tape, toe guard, varnish variation, compression marks and an original decal family. Try a 512 × 2048 shared atlas with mipmaps. Use bevel geometry only where it affects the outline. Aim for 2–4k visible gameplay triangles. Keep the existing impact surface tests.
* **Ball.** Preserve white, red and pink variants and existing wear state. Sculpt the proud seam, recesses and six stitch rows into a high-resolution source, bake normal and roughness maps, and use a small seam ridge only in close views. Show a polished hemisphere, dull leather and irregular impacts. At gameplay size prioritise contrast and temporal stability. Avoid glowing white highlights. The current mesh radius starts at 1.9 times the physics radius and flight scaling changes it further. Keep the existing readability assist during evaluation. Prototype a bounded minimum projected diameter for play and physical scale for inspection. Check apparent bat contact, catches, LBW and stump clearance before any change.
* **Helmet and gloves.** Add a rolled shell edge, vents, chin strap, fasteners and grille mounts, with broad highlights on the shell and smaller ones on steel. Use separate palm leather, finger padding and ribbed cuffs. Flatten interior surfaces at distance. Retain the keeper's distinct gloves.
* **Pads and wickets.** The current pads have deep grooves but little material variation. Add piping, woven straps, knee reinforcement, ankle cut-outs and faint soil at the bottom. Give stumps turned edges, finish variation, readable original graphics and a frosted LED insert. Keep wicket break timing.

### Ground and pitch

[Current wide view](ground.jpg). The outfield is a circle and the pitch a 3.05 m × 24 m rendered plane. A texture covers the pitch, with seeded clusters of marks near each crease. The most visible problem is the transition from bright striped turf into a lone tan rectangle.

1. Build a wider maintained square with neighbouring strips at different preparation stages, slightly irregular edges, painted creases with worn margins, footmarks, landing areas and thin grass along the edge. Keep the playable wicket and all fielding coordinates fixed.
2. Use three scales of detail. Broad colour and drainage variation should survive the aerial view. Mid-scale mowing direction should affect light response more than base colour. Near-scale blades, soil pores and shoe cuts should disappear into mipmaps without shimmer. Reduce the alternating band contrast and the repeated circular smudges.
3. Use the existing pitch kind and wear values to drive a stable material mask. Localise new damage to actual foot and bounce areas. Preserve the ball physics. Use sparse short grass geometry only at low camera angles within a few metres, with a hard instance cap and fade. Keep the pitch free of tall blades.
4. Add segmented boundary cushions, varied seam orientation, a maintained runoff strip and perimeter service details without moving the scoring boundary.

The [Grounds Management Association guidance](https://toolkit.thegma.org.uk/cricket/monthly-maintenance/cricket-in-season/maintaining-the-square/mowing-the-square/) informs the square treatment. [Sucker Punch's grass presentation](https://www.gdcvault.com/play/1027033/Advanced-Graphics-Summit-Procedural-Grass) is useful for selective blade detail. A cricket surface needs much shorter grass and a much smaller geometry budget.

### Stadium and crowd

The current stadium uses revolved surfaces, repeated crowd artwork, four simple light towers and a prominent horizontal ribbon. The same visual rhythm runs around the entire ground. [Cricket 24's official description](https://store.steampowered.com/app/2358260/Cricket_24/) highlights venue variety. Establish one memorable venue before scaling to more.

* Block out a distinct pavilion end with balcony, glazed hospitality rooms and a long cantilevered roof. Give the opposite end a lower stand and scoreboard, plus open corners, light trusses and a restrained skyline. Keep both sight screens clear for the batting and bowling cameras. Test white, red and pink ball contrast in each direction.
* Build reusable stand bays with aisles, vomitories, rails, service doors, seat blocks, camera platforms, stairs and roof supports. Bake static occlusion into lightmaps or vertex colours. Combine by section and material, so camera culling can discard entire stands. Do not merge the full stadium into a single always-visible mesh.
* Use inexpensive painted depth and occupancy masks for upper tiers. Use varied spectator cards or very low-detail instanced people for visible lower sections. Add gaps, team-colour clusters and irregular spacing. Reserve detailed spectators for close establishing shots. Keep transparent overdraw low and disable individual spectator shadows. [Brownmonster's implementation notes](https://brownmonster.co.uk/blog/2025/010_spectators/index.html) show how to vary a crowd while sharing draw calls.
* Add a restrained family of original perimeter graphics. Dim the LED boards at night, darken concourses and keep the brightest background detail away from release. Later venue variants can swap the pavilion, roof, seating colours, skyline, light towers and turf treatment while reusing the same infrastructure.

### Light and camera

Keep one dominant shadow direction for day, with sky fill, pale pitch bounce and cooler roof shadows. At night, use broad overlapping light pools, restrained highlights and believable falloff into the upper stands. Keep one dynamic shadow source plus contact shadows. Bake structural shading. Test lower-resolution shadow proxies for the players and restrict shadow coverage to the active area.

Lock exposure during a delivery. Audit sRGB base colour, linear normal and roughness data and final output conversion against the [Three.js colour guide](https://threejs.org/manual/pages/color-management.html). Keep the basic grade consistent across tiers. Test a lightweight colour correction before adding a half-float framebuffer. No full-frame motion blur or depth of field during a delivery. Let replays carry selective detail. Retain the current batting camera and swipe geometry during visual comparisons.

## Engineering direction

The main opportunity is to separate asset production from drawing. Use Blender as source, validate units, material slots, rig, attachment transforms, bounds, normals, UVs and licensing in the build. Export a compact runtime package. Try glTF/GLB on one stand and one bat first. The existing body and gear binaries already support custom fitting and morphs. Keep them until a replacement passes parity and load-time tests. Retain local offline loading and existing fallback meshes. [GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html) supports Meshopt and KTX2 integration. [KTX2Loader](https://threejs.org/docs/pages/KTX2Loader.html) selects an available compressed GPU format. Track decoded memory as well as file size.

Isolate venue construction, equipment detail, player materials, lighting and quality policy behind small modules called by [bat3d.js](../../webui/bat3d.js). Keep match logic, collision, replay state and the pose solver independent. Reuse current shader warm-up and [between-ball quality changes](../../webui/b3flow.js). Avoid material recompilation on ordinary uniform changes. Track texture residency over an innings, especially the ball wear cache, uniforms and pitch variants. Dispose unused assets on venue changes.

**Renderer decision.** The [Three.js WebGPU migration guide](https://threejs.org/manual/pages/webgpurenderer) requires porting custom shaders and material patches to node materials. This project already customises shaders and the post-processing stack. Keep WebGL for the production comparison. If the optimised scene misses the target, profile whether it is simulation, submission, fill rate or framebuffer traffic. Only prototype WebGPU for a demonstrated renderer bottleneck. A native-engine rewrite would need a separate product decision about installation, browser support and offline delivery. It would still require the same art work.

## Performance contract

These are proposed gates for development, not measured promises. Browser performance varies with power mode, resolution and drivers. The [EA Sports FC PC settings](https://www.ea.com/ko/games/ea-sports-fc/fc-26/news/pitch-notes-fc26-pc-deep-dive) illustrate separate controls for cloth, grass, crowd and render scale. Keep the public selector simple, with those costs independently tunable under Auto.

| Target | Live play | Starting limits to test |
|---|---|---|
| Fast, integrated graphics | 60 Hz target at 1080 × 640, median ≤17 ms, p95 ≤21 ms | 130 draws, 220k submitted triangles, no AO or full-scene bloom |
| Balanced, integrated graphics | 60 Hz target, stable 30 Hz fallback, p95 ≤35 ms at fallback | 180 draws, 350k triangles, simplified shadows and baked contact |
| Sharp, stronger GPU | 60 Hz target at 1920 × 1080, p95 ≤21 ms | Start with 260 draws and 500k triangles, add effects only if measured headroom remains |
| Mobile | Stable 30 Hz minimum on an agreed physical device, p95 ≤36 ms after warm-up | Cap canvas pixels, 1× initial pixel ratio, reduced crowd, no heavy composer |

Counts include repeat passes. Use timing as the deciding metric. Begin with a 128 MiB target for resident texture data on the low tier and 256 MiB on desktop, measured separately from render targets, geometry and CPU copies. Keep the initial playable 3D download under 12 MiB as a trial target, excluding shared engine code. Load optional close-up assets after first play. Record startup and first-ball stalls separately. See [MDN WebGL guidance](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices) for batching and memory budgets.

Test three runs of at least 30 seeded balls per preset, with real frame progression. Include a boundary chase, spin, wicket, close catch, replay, mobile rotation, creator changes, red ball, night and rain. Log median, p95, p99, frames over 50 ms, input-to-visible response and resource growth. Measure CPU and GPU separately using [timer queries where supported](https://developer.mozilla.org/en-US/docs/Web/API/EXT_disjoint_timer_query). Check missing textures, shader compilation, offline startup and context recovery. A slow device should lower crowd detail, resolution and extra passes between balls before removing player identity or ball contrast.

## Delivery order and exit criteria

| Phase | Deliverable | Promote when |
|---|---|---|
| 0 · Baseline | Replayable shots, fixed cameras, asset and pass counters | Captures repeat at the same point in the delivery and controls remain responsive |
| 1 · Recover performance | Equipment detail tiers, shadow proxies, fewer material groups, cheaper grade, independent bloom and AO switches | Match the current Fast timing with no obvious popping. Record the saved budget |
| 2 · Establish the look | One venue end, square, turf and daylight/night lighting with one newly dressed striker and bowler | Side-by-side views show a clearer ball, distinct clothing and recognisable ground at gameplay size |
| 3 · Finish the athletes | Player builds, faces, hair, full kit, bat, ball, gloves, pads, keeper, umpire and wickets | No exposed skin through kit, loose equipment or contact regression across the existing pose tests |
| 4 · Complete the venue | Remaining stands, crowd tiers, scoreboard, boundary and second lighting pass | No conspicuous repeating sections, excess shimmer or distracting light behind the bowler |
| 5 · Ship and scale | Device matrix, long sessions, offline checks, optional high-detail replay and second venue | Meet performance gates on target hardware, preserve saved players and standard gameplay tests |

No new 3D assets have been imported. The audit is a plan and a baseline. All images show the existing game. The close-up views move the diagnostic camera and use direct rendering, so assess final colour and shadows in the main match views. The test uses generic player records and does not represent every customised kit.
