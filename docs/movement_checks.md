# How the players move: checked against films and against numbers (24 December 2026)

Two ways of finding faults, used in turn: watching films of real cricket beside our own pictures, and going through a
ball frame by frame for anyone whose head, hips, hands or feet move faster than a person can.

## Films watched

From [Wikimedia Commons](https://commons.wikimedia.org/wiki/Category:Videos_of_cricket), in the browser; none was
downloaded and no movement was taken from them. They were used to see what is right, as a coach would.

| Film | What it showed | What was changed |
|---|---|---|
| Ben Stokes bowling, 2012 | the bowler runs on for more than a second after letting go | ours stopped dead in a tenth of a second (the captures end there): he now leaves the capture, runs on and slows |
| Graham Onions bowling, 2012 | the ring walks in with the bowler; the keeper stands well back | ours did this already |
| Club matches (Aythorpe Roding, Hatfield Heath, High Beach, North Middlesex) | batters come up out of a drive and look; the non-striker holds his ground until the ball is let go; the grass is yellower than ours | the batter rises with his back foot dragged up; the non-striker waits, then walks; the outfield a little yellower by day (red was two thirds of green, in the films about four fifths) |
| "This is wicket-keeping", "This is fielding" | a full squat close up; the arms and the gloves low and together | our keeper sat half way down to the quicks: he now goes lower, thighs nearly level, gloves between his knees, and comes up as the ball arrives |

## Jumps found by the numbers

Speeds in metres a second. A sprinter's head moves at about 8; a hand in a hard swing at 15 to 20, the bat much more.

| What | Before | Now |
|---|---|---|
| the bowler as the ball is hit: moved 1.4 m and turned round in one frame | 82 | 9 |
| the front foot as the shot is pressed: 39 cm in one frame | 23 | 3 to 9 |
| the fast bowler in the air before he lands | up to 17 | 8 |
| his hips through the run-up | 4 to 17 | 7 to 12 |
| the batter when no shot is played: straight to the end of leaving the ball | 28 | the bat goes up over a third of a second |
| the non-striker from standing to walking, and back | 33 (his feet) | over a quarter of a second |
| the keeper as the ball goes dead | 1.4 m in one frame | walks |
| a dive, his head (bowler, slip, keeper, short fine leg) | 20 to 25, begun 0.36 s before the ball | at most 17, begun 0.46 s before it, from bent knees |
| the keeper's gloves at a ball going past him, even over his head | 58 to 65 | they stay down for one out of reach, under 32 for any other |
| a hurried shot that misses: he threw himself up to 0.8 m, past the ball | 25 to 27 | 16 to 22: the bat gets as far as the time allows and misses |
| one scoop: the bat changed sides of him in one frame as he got up | 38 | it goes round in front of him |
| after a scoop: the bat whipped from straight up to straight down in three frames, his body after it | 20 | 10: it comes over in front of him as he gets up |
| a fielder diving at a ball he cannot reach: put the last 0.7 m in one frame | 43 | he lands where his run got him |
| mid-off and mid-on as the run-up starts: 1.5 m back in one frame, every ball | 90 | they wait where their walk in starts |

The fielders and the non-striker now go from one thing to the next (waiting, walking in, set) over a quarter of a
second (`changesTo`, `changing` in `webui/bat3d.js`).

Last, a watcher in real matches played by the browser: anyone in the picture whose head moves more than 0.42 m between two
frames. In the version of 23 December it caught the bowler's jump and the two fielders in every over. Now, over about
50,000 looks at a player (a T20 batting, a T20 bowling, a Test), it caught one: the bowler running, in one slow
frame. A further T20 then caught the scoop in the table above, so rarer strokes may still hide something.

The dives, the gloves and the hurried shots were found last, by trying shots behind the wicket. After the fix, 56
balls not used in making it gave eight movements a little over the limits (15 for a head, 32 for a hand): slips and
the bowler diving at 16, a fielder's hand at 33, the batter's hips at 15 once, and the batter's head at 18 to 21 in
three scoops and glides pressed as late as they can be, when he has 0.08 s to get down to the ball. Those last are the
fastest left.

## Looks

- Shoulders slope down to the sleeve; they had looked padded.
- The thin trims on the shirts and the trousers were drawn as "on the line or not", so on everyone but the nearest player
  they broke up into dots that crawled as he moved. Each now covers as much of a pixel as it should.
- The far crowd is softer, and its back rows darker.

## Two traps in our own checking

The watcher first found nothing at all, in the old version either: the page has a variable with the name it used, so its
list was never filled. Try a check on something known to be wrong before believing that all is well.

For half an hour the browser seemed to crash after half a minute of play, in the committed version too. It was the
time limit on the check (`timeout 55` in Git Bash ends the browser as well, and that is reported as a crash). A crash report named
a thread that had been told to exit. Give such a check more time than it needs, or none.

## Phase 10 follow-up — steady running

The shared sprint and controlled approach loops now sample poses by the recorded distance travelled, scaled to the player's height. The pelvis keeps the capture's side-to-side weight shift while the runner follows the existing match path. This applies to batters between wickets and fielders chasing the ball.

In the default-scale rig, median horizontal motion of low ankles per metre of root travel fell from **0.282 to 0.044 m/m** in the sprint loop and **0.111 to 0.024 m/m** in the controlled approach. The sprint's 95th percentile fell from 0.407 to 0.266 m/m. The controlled approach's 95th percentile rose from 0.158 to 0.187 m/m, so its worst remaining motion still needs work. Low ankle height is a proxy for support and includes part of heel lift and landing.

Run `node scripts/audit_foot_plant.mjs` to reproduce the measurements across three rig scales and verify that a backwards seek returns the same feet.

## Phase 10 follow-up — braking, pivots and keeping

The lower-body solver keeps a world-space boot target through the last braking step and the crease pivot. Both legs of the run use the same pivot contact. Fielders use the same constraint on the forward boot as a chase ends. The wicketkeeper alternates an outside step and an inside recovery step, and presents the gloves at the collection plane before giving with the ball. These features use the existing run, chase and delivery clocks.

| Controlled check | Baseline | Updated |
| --- | ---: | ---: |
| Maximum support-boot drift, batting turn | 36.5 cm | 0.0 cm at audit precision |
| Maximum support-boot drift, final running brake | 33.2 cm | 0.0 cm at audit precision |
| Maximum support-boot drift, keeper shuffle | 45.5 cm | 0.0 cm at audit precision |
| Keeper glove midpoint gap at the collection plane | Up to 18.2 cm | 0.0 cm at audit precision |

The keeper sample covers pace and spin, both lateral directions, and shifts of 0.42 m and 1.4 m. The maximum sampled wrist speed was 6.73 m/s and a backwards seek returned the same positions. In the paired batting cases the runner turned 74.8 degrees while the planted boot held its position and orientation. The supported boot also held position in the sampled fielder braking window. These measurements describe the selected support windows. Foot lift-off and touchdown, dive landings and unusually wide or high takes remain separate motions.

To reproduce the comparison, run `node scripts/audit_animation.mjs` and `node scripts/audit_animation.mjs --baseline 4fcffa3`.

## Follow-up — run-outs, the keeper and one-frame jumps

**A run-out waited for its throw.** On a third run in two of three cases no way of fielding the ball fitted, and the
stand-in was a fielder who held it for 4 to 5 seconds. The search now covers the slower balls and the wider angles a
third run needs, and when nothing fits exactly it takes the real pick-up nearest in time. The second cause was the
keeper: standing up to the stumps he "fielded" everything at 0.06 s, since his dive reaches the bat. He now takes only
what passes within 0.8 m of him.

| 1,008 run-outs planned for each | Before: no real fielding | Now | Longest wait with the ball, before | Now |
| --- | ---: | ---: | ---: | ---: |
| on the first run | 179 | 0 | 5.0 s (over all three) | 1.7 s |
| on the second | 259 | 0 | | 1.8 s |
| on the third | 679 | 0 | | 3.4 s (half under 1.0 s) |

Ordinary singles had the same fault with the keeper up (95 of 504 before, 0 now); twos went from 131 to 0 and threes
from 252 to 8. A two or three with no exact fit used to be back at the stumps after 4.5 s, while the batters ran on until
the tenth second: it is now the longest real chase there is, though in some threes the throw is still up to 3 s early. Planning a third-run run-out takes 40 to 60 ms (once 212).
`python tests/test_run_outs.py` plans 240 run-outs, and ones to threes, without a browser and fails on the code before this.

**Jumps from one frame to the next**, found by watching every head, hip, hand and foot over 52 balls (limits 15 m/s for
the head and hips, 32 m/s for hands and feet): 383 before, 79 now, and the fastest 165 m/s before, 40 now. The causes:

- the keeper started his take from the line of the ball, not from where he stood;
- a keeper up at the stumps dived at 0 s after a ball already past him;
- a batter who is out, or drawn down the pitch and stumped, went from his shot to his walk in one frame (now 0.95 s and
  0.55 s; the bat too);
- at the end of every run the free arm flipped over: it was close to half a turn from rest, where a blend of rotations
  can go either way round. His hand and elbow are blended as places instead.

Most of what is left is a hand at 33 to 36 m/s, just over the limit. The batter's untwisting after a full-blooded sweep
is still quick.
