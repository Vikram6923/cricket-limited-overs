# How fast the 3D view is, and what more speed would cost

Measured on one laptop (Intel Iris Xe graphics, 12 threads, Chrome), 23 and 24 December 2026. No real phone has been
tried. Every number is from the same delivery played frame by frame; times are milliseconds a frame.

## Taking one thing out at a time

Each row leaves one thing out, with the camera moving (when it is still the stadium is drawn once and kept). "Changed"
is how much of the picture a person could see change (the crowd's swaying alone is 1 to 1.6%).

| Left out | Sharp: processor | Sharp: card | Sharp: changed | Fast: processor | Fast: card | Fast: changed |
|---|---|---|---|---|---|---|
| nothing (the whole frame) | 4.7 | 7.6 | - | 5.3 | 3.7 | - |
| the crowd | -1.0 | -0.5 | 9% | -0.7 | ? | 9% |
| shadows | -0.3 | -1.0 | 3% | -1.1 | 0 | 1% |
| the grass's relief and blades | 0 | 0 | 3% | -0.8 | 0 | 2% |
| a quarter of the pixels | -0.3 | -3.0 | 9% | -0.2 | -1.1 | 16% |
| half of the pixels | 0 | -4.7 | 16% | -1.6 | -1.9 | 26% |
| the players' finest bodies | 0 | -1.4 | 2% | -2.1 | ? | 3% |
| light from the sky | 0 | -0.5 | 64% | -0.5 | -0.2 | 66% |
| the whole stadium | -1.2 | -2.3 | 39% | -1.3 | -1.1 | 39% |
| every player | -3.1 | -1.9 | 2% | -3.8 | -1.2 | 4% |

The processor's times move by about 0.8 from one run to the next, so a difference under that says nothing. `?`: the
card's timer gave a value that cannot be right.

What it says:

- No single effect is expensive any more. Everything that saves more than a millisecond is something people look at:
  the pixels, the stadium, the players.
- On the processor the players are two thirds of the frame. They are already posed once a frame, skipped when out of
  the shot, and drawn simpler when small. What is left is fewer players: moving the far ones less often was tried and
  saved nothing (below).
- On the card it is the number of pixels, so the graphics level and the screen decide it.

This is evidence that the cheap savings are used up, not a proof that nothing can be found: a different renderer, or a
change to three.js itself, was not tried.

## What others have measured

- [PlayCanvas](https://developer.playcanvas.com/user-manual/optimization/guidelines/) gives 100 to 200 draws a frame as
  a rough target for weaker phones, and warns about drawing at a phone's full pixel density. Ours: about 60 to 90 at
  Fast, 110 to 125 at Sharp.
- [Unity](https://unity.com/blog/games/optimize-your-mobile-game-performance-tips-on-profiling-memory-and-code-architecture-from)
  advises using about 65% of the frame on a phone, because of heat: about 11 ms for 60 frames a second, 22 ms for 30.
- [A three.js developer](https://discourse.threejs.org/t/webgpurenderer-2x-slower-cpu-and-5-10x-slower-first-frame-than-webglrenderer-on-many-mesh-scenes-r183-same-on-both-backends/91904)
  found three.js's WebGPU renderer about twice as slow on the processor as the WebGL one we use, with thousands of
  meshes. One person's measurement; ours has far fewer meshes.
- [Another](https://discourse.threejs.org/t/optimization-of-large-amounts-100-1000-of-skinned-meshes-cpu-bottlenecks/58196)
  found the bones about three quarters of the work with many moving people, that rewriting the matrix code in Rust did
  not help, and that moving people every fourth frame was usable while every twelfth looked choppy.

## Things that look like savings and are not

- **Fewer draws is not always faster.** Drawing the batter's two pads as one instanced pair took nine draws off, and
  sending the frame went from 8 to 17 ms: writing a vertex or instance buffer the card is still using makes the browser
  wait for it. Anything that changes every frame goes in a small texture instead (`streamed` in `webui/bat3d.js`).
- **One material on two kinds of mesh** (skinned and rigid, instanced and plain) makes three.js check its shader again
  at every change from one to the other. Each kind has its own copy.
- **Moving the far fielders every other frame** (those under 45 pixels tall who are standing) saved nothing that could
  be measured at Fast: 8.3 ms a frame before, 9.0 after, two rounds in turn. Only one or two of them are ever in the
  shot at once, so there is little to save. Not kept.
- **A median hides stalls.** The slowdown above barely showed in the first medians, but was plain in the mean. Compare the mean, over the same
  balls, old and new in turn in one browser, with nothing else running.

## Frame by frame, against the version of 23 December

The same ball four times in each, in turn, on 24 December; milliseconds a frame, frames not held to the screen's rate.

| Level | Mean: before, now | Typical (median): before, now | Card: before, now | Draws: before, now |
|---|---|---|---|---|
| Effects | 19.7, 19.3 | 15.9, 13.2 | 13.7, 13.9 | 148, 136 |
| Sharp | 14.0, 13.5 | 12.3, 11.1 | 8.8, 9.2 | 134, 122 |
| Balanced | 10.4, 10.0 | 10.1, 9.8 | 4.0, 4.3 | 97, 91 |
| Fast | 9.5, 9.5 | 9.3, 9.2 | 3.6, 3.7 | 78, 72 |

After the large gains of 23 December a night of further work took off 0 to 4% on average, with more done for the
picture and the movement in the same time. That it has levelled off is the best evidence we have that much more would
have to come out of the picture: fewer pixels, fewer people or a simpler ground.

## The waits, rather than the frames

A player notices one long stop more than a millisecond a frame, and there was more to gain here.

| | Committed version | Now |
|---|---|---|
| From choosing the bowler to being able to bowl, a live match, new browser (s) | 14.1, 17.1 | 11.4, 11.8 |
| The page standing still just after that (s) | 4.2, 5.8 | 0, 0.2 |
| The first change between day and night: longest frame (ms) | about 1,500 | 18 |
| Working out where the ball goes, at the hit: mean and worst (ms) | 31, 48 | 15, 29 |

- **Making the shaders beforehand missed some.** three.js finds what is in the scene. It does not find the shadow
  versions, the depth behind the stadium's kept picture, or the kit put on when someone is far away, so each was made
  in the first over with the page waiting. `warmUnseen` hands it stand-ins for them.
- **Made is not the same as ready.** The driver finishes a shader when something is first drawn with it. `firstDraws`
  draws everything once, a few things at a time, in one pixel. `cardDone` asks the card whether it has finished, now
  and then, where sending the next thing would make the page wait for it.
- **Pictures are sent four at a time** while the shaders are being made, not all in the first frame.
- **The search for a stroke that fits the result** flew up to sixteen balls in 2 ms steps and kept every point of each
  to look at one in eight. It now keeps those only, and works out lengths with a square root and not `Math.hypot`,
  which is several times slower. Twelve shots compared: every path and every fielder's run the same.

## If a phone turns out too slow

In this order, the least visible first: the players' finest bodies only for the batter and the bowler; fewer pixels
while the camera moves; no shadows from the stands.
