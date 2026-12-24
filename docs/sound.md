# Sound in the 3D view

The bat and the crowd are recordings. `scripts/build_sounds.py` cuts them out of free films and sound files on Wikimedia
Commons into `webui/sounds/` (about 600 KB, fetched after the first tap); `webui/b3sound.js` plays them. Until they have
arrived, or without them, the sounds made with WebAudio play as before. The pad, the bounce, footsteps and the stumps
are still made: no clean recording of them was found.

## What was wrong

Measured on the sounds as the browser plays them, against six middled shots in films:

| | falls to a tenth in | where its energy is |
|---|---|---|
| real middled shots | 4-7 ms | 400-1600 Hz, one knock |
| the made middle, before | 79-95 ms | 100-800 Hz, ringing on like a drum |
| the recorded middle now | 6-14 ms | 100-1600 Hz |
| the real edge | 13 ms | 800-3200 Hz: thinner and higher |

The crowd was filtered noise, which is a hiss: no voices, no shouts.

## Which knock is the bat

A film of a match has claps, gloves, feet and bat taps in it. Each knock used here was checked against the frames before
it: the ball reaches the bat and the bat goes through it 0.1-0.25 s before the knock (the sound comes 40-80 m to the
camera). Many loud knocks failed (applause after a four, a bat tapped on the pitch) and are not used.

Only **one clean edge** was found, in a film titled as one (caught behind; the glove is heard 0.11 s later). So every edge
in the game is that one, at a pitch between its own and 28% higher.

A knock has the background of the half second before it taken out of it, starts within 2 ms, and ends before the next
noise in the film. `hits.wav` is not an MP3 because MP3 smears an attack this short.

## How they are played

- Middle: one of six, never the same twice running. The better the timing the louder and brighter: real harder hits have
  more high notes. A little of the blade's thump is added, which a camera at the boundary does not hear.
- Block: one of five, softer and duller. Edge: thinner, quieter than a good hit.
- Crowd, from two sides and a moment apart so that it is wide: a steady murmur; a cheer and applause for a four; a rising
  noise while a ball is in the air, the same for a six and a high catch, so it does not give the result away; a roar for a
  six or a wicket, often with the trumpets of a World Cup crowd; applause for a fifty; an "ooh" at an edge that got away, and
  at some of the balls that beat the bat. A new noise takes over from the last.

## Sources

Each was cut, cleaned and mixed, so `webui/sounds/` is CC BY-SA 4.0.

| Recording | By | Licence | Used for |
|---|---|---|---|
| [Aythorpe Roding CC v Terling CC, Essex, England Video 4 bowler hit for six.webm](https://commons.wikimedia.org/wiki/File:Aythorpe_Roding_CC_v_Terling_CC%2C_Essex%2C_England_Video_4_bowler_hit_for_six.webm) | Acabashi | CC BY-SA 4.0 | middle at 3.083 s |
| [Old Markonians CC v Bucks Cricket select XI at Bayford, Herts, England 199.webm](https://commons.wikimedia.org/wiki/File:Old_Markonians_CC_v_Bucks_Cricket_select_XI_at_Bayford%2C_Herts%2C_England_199.webm) | Acabashi | CC BY-SA 4.0 | middle at 23.551 s; middle at 52.464 s; block at 124.899 s |
| [Willingale CC v Willow Herbs Mountnessing CC at Willingale, Essex 080.webm](https://commons.wikimedia.org/wiki/File:Willingale_CC_v_Willow_Herbs_Mountnessing_CC_at_Willingale%2C_Essex_080.webm) | Acabashi | CC BY-SA 4.0 | middle at 1.664 s |
| [Epping Foresters CC v High Beach CC at Epping, Essex, England 085.webm](https://commons.wikimedia.org/wiki/File:Epping_Foresters_CC_v_High_Beach_CC_at_Epping%2C_Essex%2C_England_085.webm) | Acabashi | CC BY-SA 4.0 | middle at 3.788 s |
| [Hatfield Heath CC v Potter Street & Church Langley CC Video 4 pull shot.webm](https://commons.wikimedia.org/wiki/File:Hatfield_Heath_CC_v_Potter_Street_%26_Church_Langley_CC_Video_4_pull_shot.webm) | Acabashi | CC BY-SA 4.0 | middle at 4.487 s |
| [Bohemians CC v Pimlico Strollers CC at Crouch End, London, England 58.webm](https://commons.wikimedia.org/wiki/File:Bohemians_CC_v_Pimlico_Strollers_CC_at_Crouch_End%2C_London%2C_England_58.webm) | Acabashi | CC BY-SA 4.0 | block at 3.618 s |
| [Crouch End CC v North London CC at Crouch End, Haringey London Video 1.webm](https://commons.wikimedia.org/wiki/File:Crouch_End_CC_v_North_London_CC_at_Crouch_End%2C_Haringey_London_Video_1.webm) | Acabashi | CC BY-SA 4.0 | block at 32.859 s |
| [Crouch End CC v London Maccabi Vale CC at Crouch End, Haringey, London 03.webm](https://commons.wikimedia.org/wiki/File:Crouch_End_CC_v_London_Maccabi_Vale_CC_at_Crouch_End%2C_Haringey%2C_London_03.webm) | Acabashi | CC BY-SA 4.0 | block at 4.813 s |
| [North Middlesex CC v Tetherdown Trundlers CC at Crouch End, Haringey, London 056.webm](https://commons.wikimedia.org/wiki/File:North_Middlesex_CC_v_Tetherdown_Trundlers_CC_at_Crouch_End%2C_Haringey%2C_London_056.webm) | Acabashi | CC BY-SA 4.0 | block at 9.684 s |
| [North London CC v Acton CC at Crouch End, Haringey, London, England Video 3.webm](https://commons.wikimedia.org/wiki/File:North_London_CC_v_Acton_CC_at_Crouch_End%2C_Haringey%2C_London%2C_England_Video_3.webm) | Acabashi | CC BY-SA 4.0 | edge at 22.371 s |
| [WWS FootballAustriavs.Sweden.ogg](https://commons.wikimedia.org/wiki/File:WWS_FootballAustriavs.Sweden.ogg) | Work With Sounds / Torsten Nilsson | CC BY 4.0 | murmur, 24.5-37 s; roar, 58.25-67.2 s; cheer, 130.45-136.4 s; cheer, 126.1-130.3 s; rise, 48.4-52.9 s |
| [2011-03-30 - India v Pakistan.ogv](https://commons.wikimedia.org/wiki/File:2011-03-30_-_India_v_Pakistan.ogv) | Veronica Lee | CC BY 3.0 | horns, 1.0-10.0 s |
| [Applause i.ogg](https://commons.wikimedia.org/wiki/File:Applause_i.ogg) | thore | public domain | clap, 0.9-10.4 s |
| [Applause ii.ogg](https://commons.wikimedia.org/wiki/File:Applause_ii.ogg) | thore | public domain | clap, 1.5-10.2 s |
| [Ohhh ahhh.ogg](https://commons.wikimedia.org/wiki/File:Ohhh_ahhh.ogg) | starlite | public domain | ooh (layered 36 times) |

Not used: Freesound (its robots.txt turns this kind of tool away) and Pixabay (its licence bars passing sounds on by
themselves, which a public repository does).

`tests/test_sounds.py` checks the files, the credits and the player.
