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
