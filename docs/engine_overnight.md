# The 3D batting view: how other cricket games do it, and an overnight round of improvements (2026-12-06/07)

Status: **done** (round one and round two are one commit each, on this branch; neither is pushed).

**On main** (2026-12-07): both rounds were brought onto main, which by then dressed the players in MakeHuman
bodies (their own clothes, shoes, eyes, brows and hair) and lit them from an environment map. So on main:

- The painted kit (item 1) is redone for the MakeHuman shirt and trousers (bat3d.js: shirtMat, legsMat), measured
  on that body at rest: the team's accent in a ring round the collar and on the cuffs (the sleeve ends square to
  the arm), darker side panels, the name over the number on the back, the badge on the left of the chest, and a
  stripe down the outside of each trouser leg, on top of the kit's own folds and seams. The body's own seams
  stay, so there is no sublimated pattern, rim light or crease shade of the old shader.
- The painted faces, blinking, studded boots and painted gloves (items 2, 3 in part, 32) are left out: the
  MakeHuman body has real eyes, brows, lashes, hair and shoes, and its eyes have no lid to close. Gloves are the
  body's hands in white, a little bigger.
- main's lighting (the environment map, the hemisphere and night levels) is kept over round one's.
- The bowler runs in and bowls with the captured actions from main; the wicket celebration and the lbw appeal now
  come in over 0.3 s from his captured follow-through instead of jumping to it.
- At the end of a run the batter reaches his bat out (round two) and then, still or turning for another run,
  keeps it grounded (main).

## Proper bats and balls, with variants (2026-12-11)

- **The bat** (`scripts/build_gear.py`, `webui/b3gear.bin`) has four shapes, a new gear option `blade` in the look
  (`engine/look.py`). It comes last in the table, so every existing player keeps the gear he had, and the creator
  lists it.
  - `std`: a low-to-mid middle and big edges (3.9 cm);
  - `low`: the middle near the toe, for driving;
  - `high`: the middle higher up, for back-foot play;
  - `classic`: thinner edges (2.9 cm) and a gentler spine.
- **Every blade** has:
  - a spine ridge down the back;
  - shoulders that round and slope into the handle;
  - a toe rounded at its corners;
  - the splice (the cane let into the face in a V) drawn on the face, with the sticker band moved down under it.
- `tests/test_gear.py` holds every shape to Law 5: 10.8 cm wide, 6.7 cm deep, edges at most 4 cm. It also checks
  that the middles fall in order (low, then std, then high) and that the classic blade's edges are thinner.
- **The ball** (`webui/bat3d.js`: `ballTex`, `ballFor`) takes its colour from the match: red for a Test, pink for
  one under lights, white for one-day and T20 games. The 3D view is only used in limited-overs matches, so white is
  what shows today.
  - The leather is in four quarters, with the main seam raised round the middle and three rows of stitches on each
    side, in cream thread on red and black on pink.
  - A quarter seam runs across each half, turned a quarter round from the other, and there is a gold maker's stamp
    with no brand name.
  - It wears with the overs it has had: one ball from each end in an ODI, a new one after 80 overs in a Test, a
    used one in the nets. The lacquer goes, the leather darkens and scuffs, the stamp wears off, and one side stays
    shinier.
  - It is still drawn 1.9 times its real size, so it can be followed in flight.

## Phones, tablets and odd sizes: the creator and the 3D view checked (2026-12-10)

Checked with Playwright (Chromium) on emulated devices: each a fresh context with its size, pixel ratio, touch and
a phone's or iPad's user agent (Playwright's own device list was not reachable from its scripts). Sizes: 280x653
(a folded Galaxy Fold), 360x640, 375x667 (iPhone SE), 390x844, 412x915 (Pixel 7), 640x360, 740x360, 844x390 and
932x430 (phones on their side), 768x1024 and 834x1194 (iPads upright), 1024x768 and 1024x1366, 1280x720, 1366x768,
1920x1080 and 2560x1080. On each: no page scrolling sideways, nothing off screen or under something else, touch
swipes (sent through the DevTools protocol), the bowl button tapped, full screen in and out, and the phone turned
round while full screen. An iPhone and an iPad were also tried with the Fullscreen API taken away, as on iOS.
**Not a real phone**: no iOS Safari or real Android browser, no real orientation lock, no notch or home bar.

Found and fixed:
- **The header made tablets zoom out.** From 761 to about 860 px wide (an iPad mini upright is 768) the header's
  logo, five tabs, the live match's pill and Simple / Full stats did not fit, and a phone or tablet browser then
  lays the whole page out wider and shrinks it. Now the logo keeps only its icon there, the gaps close up, and if
  it is still too wide the tabs scroll, never the page. Checked on every main page from 761 to 1100 px.
- **The player list at 280 px** scrolled the page sideways: the Teams page's columns were `1fr`, which grows to
  fit the table; now `minmax(0, 1fr)`.
- **The creator on a phone** had Save between the picture and the form (off screen while editing), the picture
  scrolled away, 70 px sliders and cut-off gear names. Now on a narrow screen the picture is a strip held under the
  header and Save / Back held above the tab bar; and wherever the form column is narrow (a container query, so a
  phone either way up and a tablet's side column too) each slider and list is a full-width row under its name.
  Bigger sliders, lists and swatches on any touch screen.
- **A phone on its side** keeps two columns in the creator, the left one (picture, buttons) sized to stay in view,
  and on the smallest (640x360) the tab bar is hidden on that page; there the left column still overflows by
  about 58 px and scrolls on its own.
- **Swiping on the creator's picture** no longer traps the page: up and down scrolls, sideways turns him
  (`touch-action: pan-y`, was `none`).
- **The 3D view's hint** ("Swipe at the ball...") ran under the six buttons whenever the view was under about
  800 px wide (a phone, an iPad's two-column match page): it was placed for two buttons. The view is now a
  container: narrower than 820 px the hint goes above the buttons and Bowl above the hint; at 360 px the buttons
  close up so all six fit (at 266 px Loft was cut off).
- **The 3D view on a phone on its side** opened with its bottom, where Bowl and the buttons are, below the fold
  (the header and the scoreboard above it). When it opens on a short screen partly cut off, it scrolls into view.

Seen and left: the view's resolution drops to 1x in full screen on some sizes; that is its own quality step for
slow frames (the headless browser renders in software), not the layout. At 280 px the approach panel's name and
chips are squeezed to a few letters. The tip bubbles are as they were.

## Stage 1's gaps: a player creator, bone scales, the kit, arm guards (2026-12-10)

**The player creator.** The Teams page's player list has a **Look** button on each row. It opens a page with a
3D preview of him (his own renderer, lit like the match; drag to turn him; Batting / Fielding / Bare head, Body /
Face) beside a form of every field of his record: skin, height, build and ancestry keys, the bone scales, the face
keys and head shape, hair, beard and sunglasses, the name and number on his back, each piece of gear, how he bats
and his bowling action. The preview follows each change; **Save** keeps only what differs from his made record in
data/looks.json (every match from then on dresses him so); **Back to his made look** forgets it.
API: `GET /api/look/<id>` (made, own, together, and the options with their ranges), `POST /api/look/<id>`
(checked by `look.clean`, which holds numbers to their ranges and refuses a wrong value), `POST
/api/look/<id>/reset`. A public site refuses the two POSTs: the file is one for everyone.

**Two new record fields** (record version 2, each on its own random stream so nothing made before moves):
- `bones`: the shoulders' width (`clavicle`, 0.92-1.08, a fast bowler a little broader) and the head's size
  (`Head`, 0.94-1.06). **Limb lengths are left out on purpose**: the rig's IK (b3body.js, `L`) solves every arm
  and leg with fixed lengths, so a longer thigh bone would leave the foot off the ground or the hands off the
  handle. The shoulders move the IK's start (the arm still reaches); the head scales round its own bone, with the
  helmet or cap on it.
- `kit`: his shirt number (1-99 from his id) and the name on his back (his surname); the shirt painter reads them.

**Arm guards** (b3gear.bin, Blender): a moulded plate over the front forearm (the left arm of
a right-hander) with two straps, skinned to the forearm, about a quarter of batters wearing one. The plate is fitted
row by row to the body's triangles sampled 21 points each, at 72 angles round a straight middle line, then 2 mm
out: the forearm's section is a turned, flattened shape a box or an ellipse cut into, and its vertices are too
sparse to fit to alone (skin showed through in patches until this).

**Skinned gear follows his shape.** Each skinned vertex (gloves and guards) now carries its nearest body vertex,
and `B3BODY.fitGear` moves it by as much as his shape keys moved that vertex, so a muscular forearm or a bigger
hand does not come through. Each fitted copy is disposed with the figure (`B3BODY.undress`); the geometry count
held steady over balls in a match.

**Skipped, as not worth it at this camera:** a thigh guard (worn under the trousers), boots' studs (never seen from
the batting camera) and glove stitching (under a pixel there; the leather-grain trial showed the same).

Checked in the browser: Shakib Al Hasan's look edited (a plain bat, his name and 75 on the back, broader shoulders,
an arm guard on his right forearm as a left-hander), saved, read back, reset; the face view in a cap and sunglasses;
then a match batting with every player's gear fitted and no console errors. The gear build repeats byte for byte.

## Stage 1: gear variants in the appearance record (2026-12-10)

The record's gear ids were all `std`. `engine/look.py` now has `GEAR`: each part's variants by name, with a
description and how often a made record has each. The ids are words, not colours, so another engine can map the
same id to its own model or texture. A front end draws an id it does not know as `std`.

- **Bat**: `std` (black and red stickers, a black grip), `navy` (navy and gold), `green` (green and lime), `red`
  (red and black), `gold` (black and gold), `plain` (bare willow, a narrow maker's band, a cream grip). The
  view's `BATS` holds the stickers' panel and accent colours and the grip. The striker's and non-striker's bats
  come from their records; each design's picture is made once.
- **Gloves**: `std` (the cuff in the side's colour, a white band), `black` (a black cuff), `white` (a white cuff,
  the band in the side's colour). The keeper's gloves follow his record too.
- **Pads**: the straps grey (`std`), `black`, or in the side's colour (`team`).
- **Helmet**: a steel grille (`std`) or a black one (`black`). The shell stays in the side's colour.
- Made records draw their gear from the player's id on a separate random stream, so the rest of every record
  (shape keys, tones, height) is unchanged. A set record (`data/looks.json`) can give any of the ids.
- Seen in the preview: Sharma had the green bat, black cuffs and a black grille, Jaiswal all `std`. No console
  errors. The preview server has to be restarted to pick up Python changes.
- Tests: `tests/test_look.py` checks that every id is drawn, each at about its weight over 600 players.

## The gloves smooth-shaded, and leather grain tried (2026-12-10)

- **Bright slivers between the fingers**: close up, thin white triangles lit up in the creases between a batter's
  finger rolls. The build split the normals wherever two faces met at more than 50 degrees, which suits the hard
  gear (the helmet's peak, the bat's edges) but not soft leather. In a crease a single thin triangle got its own
  flat normal, faced the light, and shone while its neighbours were in shade. Skinned parts (the gloves) are now
  smooth all over; the hard gear keeps the split. The gloves lose about 500 vertices each.
  A handful of tiny triangles (1 to 8 square mm, 16 to 28 in a part) now face against their smoothed normals.
  They sit in the folds at the base of the hand, out of the light.
- **Leather grain on the gloves, tried and dropped**: the gloves were unwrapped in Blender (smart projection, the
  islands scaled to metres) and given the pads' leather relief every 8 cm. On white leather in this light the
  grain could not be seen, even at five times the pads' strength, where the islands' seams began to streak
  instead. It cost 180 KB and 45% more glove vertices (the seams), so it is not kept. Stitching or the rolls'
  shape would do more for them than grain.
- **Seen, left**: where the bottom hand's wrist is bent round the handle, the glove meets the cuff's open end and
  a jagged edge of the dark lining shows. It is visible from half a metre, not from the game's cameras.

## Small checks after the gloves (2026-12-10)

- **What the gloves cost**: measured in a normal Chrome window (Playwright, the laptop's Iris Xe, 954 x 740 canvas
  at 2x), drawing one frame over and over with the glove meshes shown and hidden, alternated over 10 to 12 rounds,
  the GPU made to finish each batch. With every effect on: 74.2 ms with gloves, 73.7 without (inside the noise).
  The plain picture: about 2 ms more with them (49.5 to 51.0 against 47.8 to 48.9 over several runs). Without
  their shadows they cost nothing, but leaving out their shadow does not save it reliably either (the runs moved
  about as much as the difference), so nothing changed. The glove geometry itself is cheap.
- **test_multiplayer**: could not make it fail. It passed twice with all 12 cores kept busy (259 and 279 s), 12 times
  at once with PYTHONHASHSEED 0 to 11, and in two more full runs. Its server tests redirect web_ui.LAST to a temp
  folder and write nothing else shared that I could find. Left alone: run_all.py prints a failing script's whole
  output, so the next failure will say where.
- **Seams in the gloves**: the body file splits a vertex where its picture has a seam. In the glove each copy was
  pushed out along its own normal, opening hairline cracks along the seams (about 220 split vertices a glove).
  They are welded before padding now (`remove_doubles`).
- **The keeper's hands**: standing between balls he used the umpire's `front` pose (wrists 10 cm apart), which
  pressed his big gloves into each other. Now he has `kfront`, his wrists 17 cm apart, and his crouch (`keeper`)
  is widened the same way. The "hole" seen from above his clasped gloves was the hollow of a half-closed fist
  (the palm inside, as on a real hand). The web is now level with the backs of the thumb and finger, not 6 mm
  under them.
- **The bowler's feet heard**: the delivery stride's moments in b3bowl.json (`ev`) are now read by the view.
  `B3BODY.bowlEvents` gives them in seconds from the release. On a live ball `footfalls` in bat3d.js plays
  `SND.step` (a low thud, new in b3sound.js) as the back foot lands, then the front foot harder; a spinner's are
  softer. In the preview they fired 0.22 and 0.02 s before the release (the clip says 0.24 and 0.06; a frame or two
  late at the pane's frame rate).
- Tests: test_ballphys's page check also asks each captured action where its feet are at the moments. Every foot is
  at least 3.8 cm up 1/30 s before its moment and at most 1.7 cm off the ground 1/60 s after.

## Stage 1: the keeper's gloves modelled too (2026-12-10)

The keeper's gloves were his hands painted and made 35% bigger. Now `build_gear.py` makes `kglove...` parts the
same way as the batters' gloves, with its own padding (`PADDING`):

- **Thicker**: 5 mm everywhere, with lower rolls on top (5 to 8 mm over the backs of the fingers, so the padding of
  neighbouring fingers meets, as on a mitt), an 8 mm pad on the back of the hand and 3 mm more on the palm side.
  The palm and the web are a darker leather in the view.
- **The web**: leather between the thumb (its middle and last sections) and the index finger (its first two), on
  the palm side of the bones and sagging a little towards the palm, 3 mm thick. Each vertex is skinned to the thumb
  bone at its place and the finger bone at its place, blended across, so the web stretches when the hand opens.
- **The cuff**: as the batters' cuff, 11 mm out from the skin instead of 8.
- **Fixes to both gloves, seen in the preview**: the pads now start 1 cm past the wrist and are full 4.5 cm on,
  so the glove goes inside its cuff instead of pushing through it. The white band is the last centimetre before
  the wrist, where it shows. The cuff ends 9 mm past the wrist instead of 14. And the hand bones are no longer
  scaled for modelled gloves (they were 1.05, and 1.1 for the keeper), which swelled the glove's wrist into the cuff;
  the gloves' own padding gives their size.
- **Left as it is** (fixed the same day, see above): with the keeper's hands clasped at rest, a centimetre of one
  glove's palm shows through the other where the two press together.
- The file is 1178 KB (the keeper's gloves add about 250 KB); three builds give the same bytes.
- Tests: `tests/test_gear.py` checks the keeper's parts as it does the batters' gloves. It also checks they are
  bigger every way, and that the web is there and skinned to a thumb bone and an index bone at once.

## Stage 1: batting gloves modelled in Blender (2026-12-10)

The batters' gloves were the body's own hands in white, 15% bigger, with rolls and a cuff painted on
(GLOVE_FS). Now `scripts/build_gear.py` models them, and they are the first gear that bends: skinned to the
body's own hand and finger bones rather than hung on one joint.

- **How**: the glove is the body's hands (b3model.bin's hand region, read in Blender) pushed out along their
  normals, each vertex keeping its bone weights (as vertex groups). That's 2.5 mm of leather everywhere. On the back
  of each finger and thumb section a roll rises 6 to 11 mm in the section's middle and falls to a groove at each
  joint; the back of the hand gets a 7 mm pad. The palm side (faces turned more than 0.35 from the back of the hand)
  is its own part, a grey leather. So the fingers curl round the handle with `B3BODY.grip` and there is no seam at
  a knuckle.
- **Cuff**: a tube on the forearm's axis from 8 cm up it to just past the wrist, fitted row by row round the body
  there (8 mm out, never narrower towards the elbow), a little squarer than an ellipse and rolled in at the ends,
  4 mm thick with a dark lining and a white band at the wrist; each vertex skinned like the body's nearest one.
  Fitted first round the wrist and palm together, it came out flat and the forearm showed through its sides.
- **Cost**: Subdivision on the hand gave 38k triangles a figure and looked the same close up, so it is off
  (`GLOVE_SUB`); the gloves are about 14k triangles a figure (the hands 6.4k, the cuffs 7.7k) on the striker and
  the non-striker. b3gear.bin is now 927 KB, and three builds give the same bytes.
- **Format**: a skinned part carries `jw` in the header: per vertex the body's bone indices u8 x4 and weights u8 x4.
  bat3d.js reads them as skinIndex and skinWeight and binds each glove part as a SkinnedMesh to the figure's own
  skeleton. The body's hands are then not drawn (an invisible material for the hand region) and the hand bones are
  scaled 1.05 instead of 1.15 (later 1, see above). Without the parts (an older file), the painted gloves are used as before.
- **Not changed**: the keeper's gloves are still his hands, painted and 35% bigger (a keeper's glove has webbing and
  is a different shape).
- Seen in the preview pane: the top hand's cuff and rolls round the handle, the bottom hand from in front and below,
  the non-striker's at rest. No console errors.
- Tests: `tests/test_gear.py` also reads the weights. Every glove vertex is on its own side's hand, finger or
  forearm bones with weights summing to 255. The glove stays at least 1.5 mm clear of the skin still drawn (wrist
  and forearm) and the lining 2 mm clear.

## Stage 1: a standard skeleton, and the bowling actions' moments (2026-12-10)

Stage 1 asks for one skeleton naming scheme and clips with tagged moments, so that bodies and moves made once can go
to Unity or Unreal later. `engine/skeleton.py` writes it down; `python -m engine.skeleton` prints it as JSON.

- **The standard is what the body already has**: MakeHuman's game-engine rig names its 53 bones as the Unreal
  Engine 4 mannequin does (`pelvis`, `spine_01..03`, `thigh_l`, `index_02_r`, ..., the head spelt `Head`). The
  module gives each bone's parent (checked against `webui/b3model.bin`), its Unity Humanoid name (HumanBodyBones)
  and its Mixamo name, and Unreal's IK Retargeter chains (UE5's mannequin has five spine and two neck bones;
  Unreal retargets between them by chain).
- **What a clip frame is**: the clips are the poses of the view's fifteen IK joints, not bones; `CLIP_FIELDS`
  names the bone each of a frame's fields belongs to (the ankle is `foot_l`'s place, the hand `index_01_l`'s,
  in the chest's frame).
- **Moments**: `scripts/build_moves.py` now tags each bowling action with `ev`: back-foot contact, front-foot
  contact and release, in seconds from its first frame. A foot lands when its ankle comes within 2.5 cm of its
  lowest. Pace: back foot 0.24 s and front foot 0.06 s before the release; spin: 0.50 s and 0.15 to 0.26 s. The
  frames themselves are unchanged (same bytes), and the view does not use `ev` yet.
- **Building from a worktree**: `--raw DIR` reads the mocap downloads from another checkout's `data/raw/mocap`.
- Tests: `tests/test_skeleton.py` (the bones against the body file, each other rig's names used once, the chains
  down the skeleton, the frame's fields as the layout; with the pack added, the moments in order and of a
  delivery stride's length).

## Stage 1: pads, stumps and bails modelled in Blender too (2026-12-08)

`scripts/build_gear.py` now also models the pads and the wicket; `webui/b3gear.bin` is 693 KB (the pads are most
of the new 320 KB). bat3d.js uses each only when the file has it.

- **Pads** (batting and keeping, on the knee joint as `padGeo` was): the same outline, but the seven canes down the
  shin and the three rolls across the knee are rounded (highest in the middle, a groove where two meet, blending
  into each other over the knee instead of switching), and the pad has thickness (Solidify, 1.2 cm, the inside and
  edge a cream lining). Rows are close over the knee rolls and wider down the shin. Three straps round the back of
  the calf. UVs round the leg and down it in metres, for the leather's relief as before; the grooves are now shade
  from the geometry, not vertex colours.
- **Stumps**: 71.1 cm, 3.8 cm across, the light-up top 20 cm domed over and chamfered where it meets the body.
- **Bails**: 10.95 cm, a barrel between two collars and spigots, in place of a plain rod; they still fly off along
  the same paths.
- Tests: `tests/test_gear.py` also checks the pads' length, their inside clear of the shin and the straps behind,
  and the stumps and bails to the Laws' sizes.

## Stage 1: gear modelled in Blender (2026-12-08)

The helmet, cap, umpire's hat and bat were spheres, cylinders and an extruded outline made in bat3d.js. Now
they are modelled in Blender 5.2 (the portable zip, no install) by a script, `scripts/build_gear.py`, from numbers
only, so they are the project's own: `blender -b --factory-startup --python scripts/build_gear.py`.

- **How**: each piece is a surface from formulas (bmesh), then Blender's modifiers: Solidify for thickness (its
  inside and edge on a second material: the helmet's padding, the cap's lining) and Subdivision Surface for
  smooth curves; the grille's bars are curves with a round bevel. The script applies the modifiers, splits
  the result by material, keeps Blender's corner normals (sharp over 50 degrees) and writes `webui/b3gear.bin`
  (374 KB): positions as int16, normals as int8, the blade's UVs as float32, uint16 triangles, after a JSON
  header. bat3d.js reads it beside the bodies (`gearParts`); without the file the old shapes are used.
- **Helmet**: the shell's inside is the head ellipsoid the view fits it to (B3BODY.headFit; 1.5% bigger since
  Subdivision pulls a surface in), following it over the crown and hanging straight down at the sides and
  back: just above the eyes in front, down to the jaw over the ears (the ear guards standing out a little), to
  the nape behind, with a ridge over the top. A peak at the front edge's height sloping and curving down, and a
  grille of three bars round the face, three down them and one down each side into the ear guards.
- **Cap**: six panels (the cloth dips along each seam), a button, the crown down to the forehead in front and
  lower behind, a curved bill; the lining a shade darker than the cap. Without Subdivision (a finer grid):
  round the crown's top point it gave slightly different triangles from one build to the next.
- **Umpire's hat**: a crown narrowing upwards and rounding over with a crease, a brim 38 cm across drooping at
  its edge, and a dark band.
- **Bat**: the blade 10.8 cm wide (the Laws' limit) and 55 cm long, a cage of seven cross-sections smoothed by
  Subdivision: the face almost flat (towards -z, which faces the bowler at the stance: `placeBat` turns the
  blade the least way from straight down), the spine deepest a third of the way up (6.4 cm), shallow at the
  shoulders and toe; the shoulders slope into an oval cane, and a ribbed rubber grip rounded over at the top.
  Its UVs are the face's x and y in metres, so the willow picture and stickers map as before (on both sides).
- **Fitted as before**: the helmet and cap scale about the middle of their ellipsoid by headFit (and the hair
  under them is cut as before); the hat is not fitted.
- **Same every build**: Blender's own UV sphere and its default triangulation gave a different triangle order
  from run to run; with fixed quad splits and every piece from the script's surfaces, three builds give the
  same bytes.
- Tests: `tests/test_gear.py` (reads the file as the view does; the helmet's inside clears the head ellipsoid,
  over the crown and down to the jaw; the cap and hat sit on the head; the blade within the Laws' width and depth,
  its face forward and spine behind).

## Stage 1: players' appearance records (2026-12-08)

Stage 1 of the graphics plan asks for a versioned JSON appearance record per player, kept with the Python
player, that any front end can read. `engine/look.py`:

- **The record** (v1): skin tone, hair colour, height in metres, MakeHuman shape keys by name (build, age,
  ancestry, the face's 17 two-sided keys, one head shape), beard, sunglasses, gear ids (`std` for now: helmet,
  bat, gloves, pads) and action ids (batting style, the bowling action by `b3bowl.json`'s names). Names, not
  engine data, so Unity or Unreal could read the same record.
- **Made, not stored**: a player without a set record gets one made from his id (sha256-seeded, so it never
  changes) and his nation: international side from the ratings, else his league's country (a weaker guess,
  half way to anyone). Skin tones are drawn from broad weights per region (60 West Indies players: 85% in the
  three darker tones); heights about 1.78 m give or take 6, fast bowlers 5 cm taller, keepers 3 cm shorter. The
  real heights are not in the data.
- **Set records** live in `data/looks.json` (git-ignored, like saved teams), keyed by player id, and override
  only the fields they give; `save()` writes one. That is the player creator's hook.
- **To the view**: each ball's question carries the striker's, non-striker's and bowler's records, and when
  batting the fielding side's other ten (`field`: id, name, keeper, record). The 3D view dresses from them: the
  tone, hair and keys go to `B3BODY.look` in place of the drawn ones, the beard in the hair's colour, and the
  figure is scaled to the height from what its keys made (`B3BODY.stature`, within 0.9 to 1.12). The keeper and
  fielders are the real players, names and numbers on their backs; without `field` (the nets, older saves) they
  are made up by position as before. The bowler's size still comes from fitting his release point.
- Tests: `tests/test_look.py`.

## Loose ends after Stage 0 (2026-12-08)

- **Head gear sat low on tall players.** The shape keys that make a body taller carry its head up to 6 cm higher,
  but the skeleton is the same for everyone, so a cap, helmet or hat hung on the head bone at the file's skull
  sat over the eyes. b3body.js's `skull(f)` now moves the anchor by as much as the player's eyes moved, and
  `headFit` grows a cap or helmet for a bigger skull (most fit at 1.0, the largest seen at 1.024).
- **Hair through caps**: the hair is drawn only below the cap's or hat's lower edge (`capHair`, a plane in the
  skull's frame), so a fuller hairstyle no longer pokes through the crown.
- **Faces**: stubble or a beard on about half the players (painted on the skin from its rest position: chin,
  jaw, a cheek line from the mouth's corner to the sideburn, a moustache, soft at every edge), and sunglasses
  on a third of those without a helmet, by day.
- **Gloves**: the MakeHuman hands in the glove's colour carry a cuff in the team's colour with a white band at
  the wrist, padded rolls across the fingers and a leather palm.
- **Clothes two-sided**: with the arms up (the bowler's hands on his head after a near miss) the shirt opened at
  the armpit and showed the ground through it.
- **Phone size** (375 x 812): the 3D view, its controls and the replay fit; nothing to change.

## Stage 0's last two: a real sky and KTX2 surfaces (2026-12-08)

`scripts/build_surfaces.py` downloads CC0 Poly Haven assets and writes `webui/b3tex/` (about 1.4 MB in all):

- **The sky**: *Kloofendal 48d Partly Cloudy (Pure Sky)*, 2k HDR. Its sun is 48 degrees up, ours 51, so the
  picture is only turned (a whole number of columns) to put its sun at our sun's bearing. Two outputs: the
  picture behind the stands (`sky_day.ktx2`, 189 KB, exposed to a clear afternoon blue) and a 256 x 128 linear
  HDR (`sky_env.hdr`) with the sun's disc clipped out and scaled to the strength the drawn sky had, which
  `envMap` uses for everything 15 degrees and more above the horizon (the stands and grass below stay drawn).
  So the light all round changes colour and shape, not strength. Night keeps its drawn sky and stars.
- **The surfaces' relief**: tiling normal maps (UASTC with RDO, mipmapped) and roughness maps (ETC1S) for the
  grass (*Leafy Grass*, every 1.5 m, in place of the canvas bump), the pitch (*Dry Ground 01*, every metre), the
  pads (*Leather White*; the pads gained UVs in metres) and the bat (*Fine Grained Wood*). The colours stay ours
  (stripes, wear, cracks, stickers). The grass gains the most: crisp blades at the batter's feet where the
  canvas bump was a blur; the pitch a finer grain; the pads and bat a little, close up.
- **Encoder**: KTX-Software's installer needs administrator rights, so the build runs Basis Universal's own
  encoder (`basisu_st.wasm`, v2.50, WASI) under Node (`scripts/wasi_run.mjs`); toktx is used instead if it is on
  the PATH. Only ETC1S and UASTC LDR 4x4 are used: three.js r187's transcoder reads both.
- **Loading**: three.js r187's KTX2Loader (with its Basis transcoder, 585 KB, and zstd) and HDRLoader, vendored.
  The textures load beside the bodies; the first ball waits for them (5 s at most) before dressing the players
  and the warm-up, so the shaders are compiled with them. On this laptop the GPU takes them as BC7, and the
  first ball was ready in 3.7 to 6.6 s (it was about 5 s before: the bodies dominate).

Not done: WebGPURenderer (it would bring TRAA and cascaded shadows, but means porting the custom shaders).

## Stage 0 finished: post-processing and shader warm-up (2026-12-07)

Stage 0 of the plan in `reports/Cricket game graphics and engine choice.md` (fix the web view) had the shadows,
the environment light and the surface grain; this adds the rest that runs in WebGL (bat3d.js: fxBuild, warmUp).

- **Pipeline** (Sharp graphics only): the scene into a 4x multisampled half-float buffer, GTAO ambient
  occlusion at half resolution, Unreal bloom, then three.js's OutputPass (ACES tone mapping, sRGB) with a colour
  grade added to the end of its shader in place of a LUT (a gentle S-curve, a little more saturation, warm light
  and cool shade by day, cooler at night). The add-ons are three.js r187's own, in `webui/vendor/three/addons/`.
- **AO kept cheap**: its normals pass draws the scene again, and the 14 MakeHuman bodies are about 440k of the
  scene's 485k triangles, so it leaves out players more than 25 m from the camera (at that distance the shade
  under a fielder's arms is a pixel), anything see-through, and the sun's shadow map (already drawn that frame).
- **Bloom** only above a high threshold (1.4 by day, 1.3 at night, in linear light), so the floodlights, the lit
  stumps and the sun on white kit glow but the white boards at night do not flare.
- **No temporal AA**: three.js's WebGL TAA only averages a picture that stays still (its TRAA is WebGPU only),
  and this view is always moving; the 4x MSAA smooths the edges instead.
- **Quality steps down by itself** (fxWatch): 3, everything at full pixel density; 2, everything at one pixel
  per CSS pixel; 1, without the AO; 0, the plain picture as before. While a ball is in play, if the median frame
  over 60 frames is over 22 ms it drops a step and remembers it (localStorage `bat3d.fxq`). Measured in the app's
  preview pane on this laptop (2.25x screen, built-in graphics): plain 60 frames a second; level 3, 20 to 30;
  level 2, 30 to 60; so it settles at 2 or 1 here. The pane's timings are noisy; a normal browser window should do
  better.
- **Warm-up**: before the first ball every material's shader is compiled (`compileAsync`, the hidden parts
  shown for it, into the post-processing's buffer), behind a *Getting the ground ready…* line. From a fresh
  load the first ball's first frame took 2.5 s without it and 0.23 s with it; getting the ball ready took about
  the same time either way (about 5 s, mostly loading the bodies).

Not done from Stage 0 then: KTX2 PBR textures, a real HDR sky (both done the next day, above), and WebGPURenderer
(it would bring TRAA and cascaded shadows, but means porting the custom shaders).

## Morning report

**Round two, in short** (1 am to 10 am; items 1 to 38 under *Round two* below, each checked in the browser):
the players got kit that looks like kit (painted collars, sleeves, names, numbers and badges; cloth that hangs
loose; studded boots; modelled pads, gloves and helmets), faces, and varied heights. They now behave like
cricketers between and after the balls: fielders wait hands on hips, pick a ground ball up and keep it in hand
until they throw; the keeper or bowler takes the throw; the keeper moves across to the line, stays down for a
low one and gathers it; at a wicket the bowler, keeper, catcher and close fielders celebrate, the umpire gives it
(and signals fours, sixes, wides and no balls), and the batter drops his head and walks off; an lbw shout is on
screen; batters slide their bats in; the sweep goes down on one knee; the backlift is one movement; the
non-striker stands clear of the bowler; the bowler follows through; the batter relaxes after the ball instead of
freezing in his finish, and the non-striker gets back in; a bowler beaten by a whisker has his hands on his head;
the slips crouch low; the keeper tosses the ball on to a slip;
everyone blinks. Around them: a camera that keeps a square cut in the picture, floodlight shadows at night, a camera over the keeper for
spin, a panelled sightscreen, and a crowd drawn person by person. One bug was found and fixed: a ball
could be offered (and bowled) twice when a status poll crossed the answer (item 36). A T20 innings was batted
through the match flow in the 3D view with no errors, and the test files pass. Nothing is pushed; round one and round two are one
commit each.

Round one: everything from the plan below is in, checked in the browser (desktop and a phone-sized screen), and the two test
files pass. What is new in the 3D batting view:

1. **Real strokes** (webui/b3shots.js). The swipe still says only where, how and when; the view now picks the
   cricket shot a batter would play to that ball in that direction, from 19: forward and back-foot defence, the
   straight, cover, square and on drives, the flick, the glance, the late cut, the cut, the back-foot punch, the
   pull, the hook, the sweep and slog sweep (spinners only), the lofted straight and cover drives, the slog over
   midwicket and the upper cut. Each has its own blade angle at contact, a two-pose follow-through and footwork
   (back and across for a cut, the front leg cleared for a slog, down on one knee for a sweep). Its name is shown
   after the ball. A front-foot stroke now puts the head over the ball.
2. **Full screen** (⛶ or F): the view fills the screen, landscape on a phone, with the score at the top; between
   balls a tap on the view or *▶ Bowl* bowls the next one.
3. **Levels**: Easy / Normal / Hard scale the timing window (x1.5 / 1 / 0.7); the batter's rating still counts.
4. **Replays** of sixes, fours and wickets (not an lbw, which has its ball tracking): side-on, slow motion through
   the stroke, then after the ball; a tap or Space skips. Can be turned off under *?*.
5. **The TV camera** (🎥 or C): high behind the bowler's arm, zoomed in, following the ball after the hit; the
   swipe is turned to match (down the screen is straight back past the bowler).
6. **A swipe streak**: a white line follows your finger or mouse and fades.
7. **Nets** (*Practise in the nets* under *?*): practice balls that do not count, from pace, left-arm swing,
   off-spin or leg-spin as you pick, judged exactly as in the match; a timing chart shows every ball (early to
   the left, late to the right, green middled, amber edged, red missed) with the runs, the outs and your average
   timing. *Leave* goes back to the match ball as it was; the match's own *Next ball* leaves too.
8. **Graphics** (asked for during the night): the outfield as on television (bold mowing stripes along the
   pitch, the fielding circle painted in dashes, a bump-mapped grain in the turf), image-based light from the sky
   and the grass on the players and their kit, softer sun shadows, a lens vignette, a willow bat with stickers,
   and the crowd jumping up while it roars for a boundary or a wicket.
9. **Fixes found in play**: the camera and trail no longer chase a ball that only went through to the keeper; in
   the full-window mode the view ignored every key (a fixed element has no offsetParent), so Space fell through
   to the page and bowled the match ball; on a phone the hint sat over the buttons.

How to see it: run the web UI, start a T20 or ODI and bat with *Play shots* on; open *?* in the view for the
level, replays, nets and the rest.

Not done, or worth knowing:
- Round one played no full innings through the match flow (60+ practice balls in the nets, single match balls).
  Round two did: a T20 innings batted ball by ball in the 3D view, 52 balls faced by our batter (the engine plays
  the others) to 126/9 in 19.2 overs, then the page moved on to the second innings' bowler; no errors, no stuck
  states; plus about 120 more match balls in shorter runs.
- The nets' outcomes are made in the page from the contact and the shot (a rough guide), not by the engine.
- Stroke poses are a first pass: an early shot meets the ball well out in front (true to the timing, but it looks
  stretched). (The sweep's knee now touches the ground: round two, item 21.)
- Not checked on a real phone (only a phone-sized browser window), so full screen and landscape lock on iOS and
  Android are untested.

## Round two (asked at 1 am: keep going all night; the players still looked mid)

What changed in the 3D batting view:

1. **The players' kit is painted on, per pixel** (bat3d.js: kitMat). The free body model's shirt, trousers and
   skin met in ragged zig-zags at the collar, the sleeves and the waist. One material now covers all three and
   draws clean lines from where each pixel sits on the body at rest: a collar with a V at the front (just under the
   shirt's own top edge, so its ragged edge is painted as skin), sleeves cut at the upper arm, the shirt tucked in.
   On that: the team's accent on the collar, the cuffs and along the shoulders, darker side panels and a faint
   sublimated pattern, the **name and number on the back**, a **badge** with the team's short name on the chest, a
   stripe down the trousers, soft shade in the creases, and a rim of light round the edge, as a TV backlight gives.
2. **Faces**: eyes with whites, an iris and a pupil (they were dark hollows), arched eyebrows, lips, hair; a beard
   or stubble on about half the players and sunglasses on about a third of the fielders; skin tones and hair
   colours vary by player.
3. **Batting pads** are modelled (they were two white capsules): vertical canes down the shin, a knee roll of
   three bolsters, wings at the sides, a flare over the foot, darker grooves, straps round the back; the keeper's
   are shorter. **Gloves** have a cuff in the team's colour with a white band, padded finger rolls and a leather
   palm. **Helmets** are in the team's colour (a dark shade of a dark kit, the accent of a light one).
4. **The sweep** goes lower: the hips drop and the back foot comes in, up on its toes (where the stride left it
   the leg could only stretch out straight). Measured later, the knee still stayed about 30 cm up; item 21 puts it
   on the turf.
5. **An early shot** is met with the front foot: the stride now goes to where the bat actually meets the ball
   (further down the pitch when early) and lands just before it, so the batter no longer stretches his arms out to
   it (a miss keeps its stride, as lbw reads the legs). Skin has a warm scatter term (wrap lighting) so it reads
   less like plastic.
6. **Night** is floodlit properly: the field brighter, the stands still dark.
7. **The camera after the hit** turns to the ball slowly while it is near the middle of the picture and faster as
   it nears the edge (players of Big Ant's games complain of a camera that snaps to the ball; one that lags lets a
   fast ball out of the frame). Measured over big hits: the ball stays in the TV camera's frame throughout and
   leaves the batter's camera only briefly for shots behind the wicket.
8. **Between balls** the batter is no longer a statue: the bat rests by his back foot, he taps it twice every
   few seconds and breathes (a light loop, about 24 frames a second while the view is on screen, stopped after
   25 s to spare a phone's battery).
9. **A full innings** was played through the match flow by a script (random swipes and timing, about 25 balls to
   all out for 89): no page errors, no stuck states, the second innings started as it should. (A script that
   bowled without waiting for the engine's answer got 409s from the server: the driver's fault, not the game's;
   a person's taps are guarded.)
10. **Floodlight shadows**: at night each player casts the four-way star of shadows a floodlit ground gives, one
    real shadow from the brightest tower and three long faint ones, one away from each of the others.
11. **The fielders, keeper and umpire are not statues either** between balls: hands on the hips, behind the back
    or clasped in front, each swaying his weight at his own pace; the keeper stands up between balls and sinks into
    his crouch as the bowler runs in.
12. **The kit reads as cloth**: the free body has moulded muscles (a six-pack showed through every shirt, worst on
    the umpire's white one). Where the shirt and trousers are, the surface now stands a centimetre or two off the
    body and is shaded as a smooth tube round the torso, each leg and each arm, so the muscles only show softly.
13. **Shoes**: the body's feet have bare toes, which read as white socks. Each ankle now wears a modelled cricket
    shoe (a flat grey sole, dark studs under the front, an upper rising to the ankle, a flash down the side in the
    team's colour) and the body's own feet are hidden.
14. **Wickets are celebrated**: the bowler, the keeper and the catcher throw both arms up and bounce on their
    knees from the moment the word comes up; the catcher keeps the ball in his hand instead of leaving it in the
    air where he caught it; the batter who is out drops his head to the turf in front of him.
15. **Against spin the keeper no longer hides the batter**: standing up to the stumps he was five metres in front
    of the batter's camera on the same side (worse once he stood up between balls). The camera now sits a little
    higher to a spinner and he stays half-crouched between balls.
16. **The sight screen** was a flat black slab that read as a hole in the stand: now ten dark grey panels with
    seams in a steel frame (still dark, as for a white ball).
17. **The fielders are not all one height** (about 1.65 to 1.86 m, fixed per player); the batter, bowler and
    keeper keep the measured size, which the bat and the ball are fitted to.
18. **The lbw appeal is on screen**: from the pad until the decision (through the ball-tracking replay) the
    bowler turns round to the umpire with both arms up and the keeper goes up with him; they had stood still.
19. **The umpire signals**: the finger for an out he gives (not for bowled or hit wicket), both arms up for a six,
    an arm waved across for a four, both arms out for a wide, one for a no ball.
20. **Fielders pick the ball up**: a ground ball fielded without a dive has the fielder bend down to it (even off
    the run), his throwing hand to the ball, and the ball stays in that hand until he lets it go; before, it sat on
    the grass beside him until the throw.
21. **The sweep goes down on one knee for real**: the back foot now comes in behind its own hip, the way the knee
    bends, so the back knee rests on the turf (6 cm, the joint's centre) with the shin along the ground, in the
    sweep and the slog sweep; before, the foot went out to the side, the leg splayed and the knee stayed 30 cm up.
22. **The keeper takes the ball**: in the last half second he moves across to its line (up to 1.4 m), stays down
    for one that comes through low (his gloves could not get below the knee once he had risen), and once it
    reaches him it is in his gloves, gathered up to his waist; before, he stood where he was and the ball stopped
    on the grass in front of him, or passed a metre wide.
23. **The batters slide their bats in**: over the last 1.8 m of each run the carrying arm reaches forward and
    down, he leans in, and the bat's toe slides along the turf over the crease; before, it stayed carried at his
    side all the way.
24. **The throw is taken**: the keeper or bowler who comes to the stumps puts his hands up to the throw as it
    comes and then has the ball in his hand; before, the ball stopped in the air by him.
25. **The out batter walks off**: once his head has dropped he turns and walks towards the leg side, bat in his
    bottom hand, until the next ball (not on a run out, nor if he had set off for a run, nor under the ball
    tracking). With replays on it is a few steps, before the replay and after it.
26. **The backlift is one movement**: as the bowler runs in the batter goes on tapping, then picks the bat up
    smoothly over the last 0.9 s; before, it sat half up through the run-up, rose further and then dropped back a
    little at the release.
27. **The close fielders celebrate a wicket too**: every free fielder within 30 m of the bowler throws his arms
    up, a beat later the further away he is; the deep ones carry on.
28. **The crowd is people up close**: the stands' picture is redrawn at twice the resolution and true to size (28
    rows of 0.85 m, people about 45 cm across; before, 14 rows of 1.7 m and figures 17 cm wide, coloured blocks
    in the replays and the TV camera): rounded shoulders lit from above, faces with hair, caps and sun hats,
    children, an arm or both raised here and there, empty seats. Still one texture, no extra draw calls.
29. **The non-striker stands on the far side**: away from where the bowler runs in, past the umpire, as at a
    real crease; he was placed by the batter's hand, on the bowler's side half the time, so the bowler ran in
    right by him (plain in the TV camera).
30. **The bowler follows through**: he runs on about 3.4 m after the release (it was 2.2 m), bent forward over
    the front leg and straightening up over a second and a half, with the bowling arm held across the body to
    0.75 s and then eased back into the running swing (it used to snap there). Half a second after a quick
    ball he was already upright and walking.
31. **The batter relaxes after the ball**: once the stroke's finish is over (or half a second after a leave) and
    he is not running, the bat comes down in front of him, toe to the turf, and he stands up out of his stride
    over 0.7 s: the back foot steps up, the front one comes back a little, a sweeper gets up off his knee. He
    used to stay frozen in the finish of a play-and-miss for the whole of the hold. The replays keep the stroke
    as it was.
32. **Everyone blinks**: every 2 to 6 s, the upper lid (the skin a shade darker) down over the eye and up again in
    0.16 s, and at rest it now just covers the top of the iris instead of leaving a white rim above it. Each
    figure has its own eye material for this (one shader program for all; the old ones are let go each ball).
33. **The camera keeps the ball in the picture**: a square cut or a flick crosses 30 degrees of the view in the
    first 0.15 s, quicker than the camera's easing turns, and was out of the picture for a quarter to a third of
    a second (measured: 9 to 24 frames of each such hit). Now, once the ball is 80% of the way to an edge, the
    camera is pulled round towards it just enough to hold it there; a ball going behind the camera (past the
    batter to the keeper) is left. Measured again: no frames out of the picture; the fastest turn is about
    320 degrees a second, for the square cut.
34. **The non-striker gets back in**: when there is no run he backpedals the 1.1 m he backed up, from 0.9 s
    after the ball reaches the bat, so the hold ends with him behind his crease instead of out of his ground.
35. **Beaten by a whisker, the bowler's hands go to his head**: a miss by under 15 cm has him put both hands on
    his head from a quarter of a second after the ball passes the bat, for about a second and a half.
36. **Bug: a ball could be bowled twice** (found in a full-innings run: the server answered 409, "That decision
    has already been made", and the same ball id was played again). A status poll that left before our answer
    reached the server could bring the question just answered back, and the page offered it again. The page
    now remembers the last question the server accepted and passes over it for 10 s (ids start again in a new
    match, hence the limit). Checked by feeding the page a stale status: passed over, then shown once the limit
    is up.
37. **The slips and close catchers go down**: slip, gully, short leg and silly point crouch low with their hands
    cupped in front of the knees as the bowler reaches the crease (the rest of the field keeps its light ready
    crouch); they all had the same half-crouch before.
38. **The keeper tosses it on**: a second after he gathers a ball that came through (no wicket, no appeal) he
    lobs it to the nearest slip, gully, point or short leg within 20 m, who keeps it in hand; his gloves follow
    it for a moment as it leaves them. With no close fielder he keeps it.

Tried and dropped: one level of subdivision of the close players' bodies (each triangle into four, the new points
lifted onto the curved surface) rounds the shoulders a little but adds about 270,000 triangles a frame with the
shadows; not worth it on a phone.

Research for round two (a Haiku agent, public pages): little hard data. Cricket League shows a five-zone timing
bar (too early, ok, good, perfect, too late), WCC3 a meter with good / perfect; our view already has a timing
word with a meter. Real Cricket advertises 650 to 700 shots and motion-captured fielding; no studio describes how
it picks the foot or blends strokes. The Big Ant forum's complaint about the camera snapping is item 6.

A second, longer search (about 50 searches, for free models, animations, motion capture, code and techniques)
found that **no free, openly licensed cricket player, kit, bat or stadium model, and no cricket motion capture,
exists**: the kit and the motion have to be made in code, as here, or bought. Leads worth keeping:
- Freesound 141250, an 8.5-minute crowd recording from a T20 match, CC0 (https://freesound.org/s/141250): a real
  crowd bed under our synthesised sounds (not downloaded; needs your OK to add a sound file).
- Quaternius's Universal Animation Library (CC0, https://quaternius.itch.io/universal-animation-library-2): run,
  idle and fielding clips for the body we already use, if the fielders are ever animated from clips.
- Mixamo clips may ship inside a game but not as raw files in a public repository; LAFAN1, AMASS, CMU and the
  Bandai Namco set are research or non-commercial only.
- A sketchfab cricket stadium (CC BY 4.0, about 400k triangles: too heavy for a phone as it is).
- Techniques: one instanced draw call for a crowd of individual figures (three.js forum), N8AO for ambient
  occlusion with a phone preset, and the wrap-lighting trick for skin (done).

Not done in round two: the bodies are still the low-poly model (only the paint is new); the faces do not change
expression and the eyes do not move (they only blink); not checked on a real phone. Ideas left for you to
decide: a short streak behind a fast delivery (easier to see on a phone, less like television); the CC0 crowd
recording (Freesound 141250) needs your OK to add a sound file; the batters meeting mid-pitch after a boundary
would need a longer hold than a boundary has now.

## 1. What other cricket games do (research)

How much could be found: the studios behind these games have published almost nothing on how they work inside, so
most of this comes from manuals, store pages, reviews, forums and guides. Several review sites refused automated
reading (Medium, techpp, The Cricketer, UX Planet, GameFAQs: HTTP 403), so some claims rest on search summaries of
those pages.

### EA Sports Cricket 07 (HB Studios, 2006), and its browser port

- **The "decompiled" Cricket 07** is [Dhaiwat10/cricket07-browser](https://github.com/Dhaiwat10/cricket07-browser)
  (MIT): a *static recompilation*, not a decompilation. Ghidra lists the functions, a script turns each x86 function
  into C (about 31,500 functions and 1.3 million instructions), and that is compiled to WebAssembly, with
  Direct3D 8 rebuilt on WebGPU. The result is machine-made C with no names, so it does not explain how the game
  plays, and the game's own files (EA's copyright) are not in it. The forks
  ([R0nit-Mathur/cricket07](https://github.com/R0nit-Mathur/cricket07), "The Micky Edit";
  [01ananto/cricket07-NewLook](https://github.com/01ananto/cricket07-NewLook)) change rosters and kits only
  (`game/Data/data.gob` holds the player and squad records). Nothing in them names a batting, physics or AI
  function. **What can be learnt from it is engineering, not gameplay:**
  - deterministic lockstep netplay (`host/sched.c`, `host/netplay.c`, ported from a Rugby 06 browser port);
  - Hor+ widescreen (wider screens see more at the sides, not less at the top and bottom);
  - touch steering the menu cursor;
  - each translated function checked against a CPU emulator on random inputs (`tests/difftest.py`).
  Using the port itself as a front end is the separate, parked idea in the project's notes (it needs a copy of the
  game).
- **The controls, from reviews and the developer diary**
  ([GamesRadar](https://www.gamesradar.com/cricket-07-swings-in),
  [Hexus](https://hexus.net/gaming/features/ps2/6696-ea-sports-cricket-07-pc-ps2/?page=2),
  [Worthplaying diary](https://worthplaying.com/article/2006/11/2/news/37478-cricket-07-ps2pc-developer-diary-1)):
  - The "Century Stick": the **left stick picks the foot** (front or back), and the **right stick plays the
    shot**: its direction is where the ball goes, and the timing of the flick is judged.
  - By default **the game chooses the foot** from the length. Manual footwork is an advanced option.
  - **Lofted shots and charging down the pitch** are held on the triggers, as modifiers.
  - A **timing gauge** after each shot shows how well, or how badly, it was timed. Reviewers singled it out as
    the fix for older games where nobody could tell why a shot went wrong.
  - On PC, the 2005 game used W + an arrow for a back-foot shot and S + an arrow for front foot; a tap hits
    softer and a longer press harder ([manual](https://manualmachine.com/gamespc/cricket2005pcgamecontrols/1119298-user-manual)).

### Big Ant (Don Bradman Cricket 14, Cricket 19, 22, 24, 26)

- Batting is **footwork + shot choice + timing**. "Full 360 shot delivery with no shot markers", and "realistic
  edges and ball movement off players" ([Wikipedia](https://en.wikipedia.org/wiki/Don_Bradman_Cricket_14)).
- Footwork in the wrong direction is overridden and shown as poor footwork while the right shot is still played
  ([Big Ant board](https://board.bigant.com/t/front-foot-vs-back-foot/1167)).
- **Confidence changes the windows**: low confidence gives smaller timing zones and a wider cone of where the
  ball goes; high confidence the reverse ([PlanetCricket](https://planetcricket.org/forums/threads/cricket-24-general-discussion.120478/page-809)).
- A **post-shot analysis**: timing, direction and the type of shot
  ([Sportskeeda preview](https://sportskeeda.com/esports/cricket-24-ps5-preview-a-full-toss-ball-can-six)).
- Cricket 22 brought arcade-style bowling with **after-touch** (steering the ball after release), and direct-hit
  fielding ([Wikipedia](https://en.wikipedia.org/wiki/Cricket_22)).

### Codemasters, Brian Lara International Cricket 2005 / 2007

- TV-style coverage throughout, with ball tracking shown; difficulty from "Slog" to "Test", which makes both
  batting and bowling harder ([Wikipedia](https://en.wikipedia.org/wiki/Brian_Lara_International_Cricket_2005)).

### Real Cricket (Nautilus Mobile; Krafton India publishes it since 2025)

- **650+ "motion-tuned" shots** in Real Cricket Swipe (500+ in Real Cricket 24), sorted into normal, Gold and
  Platinum shots; 20+ tunable gameplay settings (batting aggression, strike rate, bowling speed, swing, spin,
  fielding accuracy, running) ([App Store](https://apps.apple.com/app/id6738698616)).
- Swipe batting: direction and timing in one gesture; joystick optional. The studio is ex-Gameloft.
- In the same family (Dream Cricket 2024): **swipe where you want it to go**, a **timing indicator** by the pitch
  map, and **Grounded / Lofted buttons** under it; a six needs a well-timed lofted shot
  ([guide](https://gamingonphone.com/guides/dream-cricket-2024-beginners-guide-and-tips)).

### Stick Cricket (Stick Sports, Flash 2004; Stick Cricket 2, Live, Clash)

- **Choose a side (left or right) and time it**; that is all. "Simple to play but difficult to master"; later
  versions added a timing bar ([App Store](https://apps.apple.com/app/id6444344271),
  [techpp review](https://techpp.com/2015/03/31/stick-cricket-2-review/)).
- Side-on 2D stick men; a quick ball-to-ball rhythm; sixes come with "unrealistic frequency", and that is the fun.
  Stick Cricket Live is the 3D one and kept the high scores.

### Browser games (CrazyGames)

- **Cricket Red** ([page](https://www.crazygames.com/game/cricket-red)):
  - **touching down is the timing** ("touch as the ball arrives"); a touch without moving is a safe push;
  - **swipe direction is where it goes; a short swipe keeps it down, a long one lofts it**;
  - **the game picks the stroke** for the ball (22 strokes: drives, pulls, cuts, sweeps, ramps, lofts);
  - keys: arrows aim, W defend, S attack, D loft, Ctrl/Q back foot, Shift/E sweep or ramp, L leave;
  - bowling: tap a spot, release on a meter (early = short, late = full, too late = no-ball);
  - running is your own call (Run / Hold / Cancel); 13 net drills with a timing chart; Easy to Legend.
- **Cricket Superstar League**: drag left or right, nothing else (59k votes, 8.6).

### What they agree on

1. **One gesture: where, and when.** Direction picks where the ball goes, timing decides how well. Stick Cricket
   gets away with two directions.
2. **The game picks the stroke and the foot** from the length and line by default (Cricket 07, Cricket Red),
   with manual footwork for experts. What the player sees is a *real cricket shot* each time: a cover drive, a
   pull, a cut. That variety is what Real Cricket sells (650 shots).
3. **Loft is a separate choice** (a trigger, a button, or a long swipe).
4. **Tell the player why** after each ball: early or late by how much, foot, direction (Cricket 07's gauge, Big
   Ant's analysis).
5. **Skill sets the windows**: confidence (Big Ant), batter rating, difficulty level (BLIC, Cricket Red).
6. **TV presentation**: replays of the big moments, ball tracking, a broadcast camera.
7. **A place to practise** (nets, drills, a timing chart).

## 2. Where our view stands against that

Already there (docs/physics_play_research.md, sections 8-9): direction + timing in one swipe, a loft toggle (L /
Shift), tap to block, a timing meter and words after each ball, edges and misses from where the bat met the ball,
windows set by the batter's rating and how settled he is, ball tracking for lbw, real ball physics, skinned bodies,
night games, sound, a lag calibration.

Missing, by what the games above show matters:

| Gap | Seen in | Size |
|---|---|---|
| **One generic swing for every shot**: the bat lerps from the backlift to the ball and on along the aim, so a pull, a cut and a drive look alike | Real Cricket, Cricket Red, every console game | medium |
| **The view is small** inside the page (about 400 px wide on a laptop); no full screen, no landscape | every mobile game is full screen | small |
| **No replay** of a six, a four or a wicket | BLIC, Big Ant, Real Cricket | medium |
| **No difficulty**: the window is set by the batter only | BLIC, Cricket Red, Real Cricket | small |
| **One camera** (behind the batter) | Big Ant, Real Cricket offer the broadcast view | medium |
| **No nets** to practise timing | Cricket Red, Big Ant | medium-large |
| Trail and the far camera on a ball that only went through to the keeper | (found in play) | small |

## 3. Plan for the night

Each step is checked in the browser before the next; all of it goes into one commit at the end, as the project
asks.

1. Fixes from play (the keeper's take drawn as a big hit, others found on the way).
2. **Strokes**: a small library of real shots picked from the length, line, direction and intent (forward defence,
   back-foot defence, drives straight / cover / on, the cut, the pull, the flick off the pads, the sweep against
   spin, the late cut / glance, the leave with the bat up, lofted versions with a high finish). Each has its own
   backlift, path to the ball and follow-through; the feet follow the stroke.
3. **Full screen**: a button (and F) that makes the view fill the screen, landscape on a phone.
4. **Difficulty**: Easy / Normal / Hard, scaling the timing window (and the pitching-spot aid on Easy).
5. **Replays** of sixes, fours and wickets from a side-on and a bowler's-end camera, in slow motion; a tap skips.
6. **Broadcast camera** as an option (behind the bowler), with the swipe mapped through the camera.
7. **Nets**, if time allows.

## Night log

- 23:49 Started. Research done (above); the view played in the browser.
- Strokes: the library and the choice (b3shots.js), the bat's path to the ball along the stroke's blade, the
  follow-through keyframes, the feet; checked side-on for the pull, cut, cover drive and lofted drive.
- Full screen, the score in the view, tap to bowl, levels.
- Replays (side-on, slow motion, then after the ball); the first frame showed a stale pose (fixed); the chips
  hid the action (hidden during a replay).
- The TV camera: first too close (the umpire and the non-striker in the way), moved back to 68 m behind the
  stumps at 11 m up with a narrow lens; the swipe mapped through it.
- The swipe streak.
- Answered the questions, paused; carried on when told to.
- Nets with the timing chart; leaving mid-ball waits for the ball to finish.
- Poses: the sweep goes down on one knee (longer stride, back toe up, knee towards the turf); front-foot strokes
  lean over the ball.
- Graphics, as asked during the night: outfield, image-based light, shadows, vignette, bat, crowd.
- Bug hunt: 60 random nets balls over the four kinds of bowler, no errors or stuck states; found and fixed keys
  being ignored in the full-window mode, and the phone layout.
- Round two (from 1 am): a full innings through the match flow by script (clean); the players: kit shader
  (clean collar and cuffs, trims, names and numbers, badges, stripes, rim light), pads, team helmets, faces
  (eyes, brows, lips, beards, sunglasses); the sweep's knee down; brighter floodlit night; the camera's look rate.
