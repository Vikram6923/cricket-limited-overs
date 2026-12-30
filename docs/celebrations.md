# Scores, cards and celebrations in the 3D view

What the 3D view shows of the score, and how the players mark a moment. The logic and the cards are in
`webui/b3show.js`, the shots of the players in `webui/b3scene.js`, both started from `webui/bat3d.js` (tvReady,
tvLand, showStart). Nothing here decides anything: it is read from the question's state and the ball's record.

## The score bar

Always up, in play, in replays, in celebrations and in full screen (not in the nets): the side's score and overs, both
batters with runs (balls), the striker marked, the target or the partnership, the bowler's figures and this over. It
moves on when the ball's result is on the screen, not before.

## The moments

| Moment | Card | What the players do | Seconds |
|---|---|---|---|
| Out | name, how, runs (balls), fours, sixes, strike rate, partnership, bowler | he walks off, head down, his bat trailing (a captured walk), looking up at the screen for a moment, the fielders together behind him; from 50 up he lifts his bat | 3 |
| Out for none | the same, as DUCK or GOLDEN DUCK (first ball) | the same, and our own duck walks along the card | 3.4 |
| Fifty | balls, fours, sixes, strike rate | a short bat salute towards the dressing room, then one glove touch with his partner | 4.4 |
| 100, 150, 200 ... | the same | the helmet comes off, then the bat and helmet go up as the batter turns to the stands. The name controls details such as looking skyward or an early flourish. The partner gives him a brief shoulder pat | 6 |
| Partnership 50, 100 ... | runs, balls, each batter's share | they approach, touch gloves and exchange a nod. At 100 and above they step apart, turn to the stands and raise their bats a beat apart | 3.6 / 4.4 |
| Five wickets | figures, overs, economy | he slows to raise the match ball, lowers it through the turn and salutes the second stand as teammates arrive and applaud | 4.6 |
| Hat-trick | the same | he runs with his arms out or one flung up, the others run in and the group closes round him | 5 |
| Match won | by how much | the pair meet, arms up; or the fielding side as for a hat-trick | 5 |
| A Test lost with an innings to spare | "by an innings and N runs" | the fielding side as for a win | 5 |
| End of an over (the last of a Test's day: "Stumps, day 2") | the balls, both batters, the bowler | none | 2.2 |
| End of an innings | the total | none | 2.8 |

Two on one ball are shown one after the other. A tap or Space goes on to the next. Lines with no pause: the side's own
50, 100 ...; a batter near a mark; a bowler on a hat-trick or with four wickets; a new batter. Settings: "Celebration
shots" turns the shots off (the cards stay), "Reduce camera motion" does too. The 2D field shows the cards alone.

## Sources

- What a score bar holds and which moments get a card: https://sportsmedia7.com/guides/cricket-scoreboard-graphics-overlays
  and https://wasp3d.com/blogs/cricket-live-score-overlays/
- Few things, the main one first, legible on a phone: https://www.sportsvideo.org/2026/06/09/designing-the-modern-scorebug-how-broadcast-graphics-teams-are-rethinking-the-most-important-element-on-screen/
- What players of cricket games ask for (marks, five-fors, hat-tricks, and variety): https://board.bigant.com/t/celebrations-batting-bowling-fielding/124
- The ball held up for five wickets: https://en.wikipedia.org/wiki/Five-wicket_haul
- The duck on television: https://en.wikipedia.org/wiki/Daddles (ours is our own drawing)

## The people between the gestures (2026-12-24)

The first version looked wrong beside real footage: both feet flat and level, both arms doing the same thing, and
turns made on the spot. Compared side by side with celebrations watched on YouTube (watched only, nothing taken from
them), these were changed in `webui/b3scene.js`:

- weight on one leg, a sway and a breath, never the same pose left and right; feet stay planted and step round in a
  turn;
- an arm swings to where it is sent, a little past it, and settles; a change of what a man does is blended over a
  quarter of a second;
- walks and the roar are motion capture (CMU clips 91_14, 142_08 and 79_69: `scripts/fetch_mocap.py`,
  `scripts/build_moves.py` LOOPS), the walks made to close so that they loop without a jump;
- each moment has two or three camera cuts, the second closer or from the other side.

- for five wickets the bowler salutes both sides with the ball. The others clap with their elbows down and palms
  together (`clap`, `flat`).

## Captured milestone and live reactions

The [CMU Graphics Lab Motion Capture Database](https://mocap.cs.cmu.edu/) allows use in commercial products and
prohibits direct resale of the data. The BVH downloads use Bruce Hahne's conversion. Source IDs and trim times
are recorded in `scripts/fetch_mocap.py`, `scripts/build_moves.py` and the generated motion bundle.

| Source | Game use |
|---|---|
| `141_16`, Wave Hello | Captured arm lift for the bat salute. The rig adds the hold, release and bat orientation. |
| `20_12` and `21_12`, paired low-five | Both performers' arm motions for milestones, with a shared contact clock and wrist alignment for batting gloves. The live acknowledgment borrows the reaches with the batters still at their respective ends. |
| `19_10`, acted exchange | Two trimmed gestures for appeals, supporting wicket reactions and frustration after a conceded boundary. Only the selected arms are retargeted, so the live stance, running and ball handling stay in control. |
| `18_10`, other performer in the acted exchange | A forward-facing appeal for caught behind, with the bowler leading the slip cordon. |
| `20_11`, high-five approach | Fallback arm lift for a five-for and the raised-arm hat-trick variant. |
| `80_43`, happy | The final burst of applause for teammates arriving at the five-for celebration. |

Cricket footage and reporting informed the staging, including the [bat salute at fifty](https://www.cricket.com.au/news/3294871/maxwell-reveals-story-behind-fifty-celebration)
and [helmet removal before a century salute](https://www.wisden.com/amp/series/icc-mens-cricket-world-cup-2023-24/cricket-news/atch-rohit-sharma-hilariously-mimics-shreyas-iyer-ind-vs-nz).
The [PlayerMotion cricket pack](https://playermotion.games/animations/cricket/category/celebrations-and-appeals)
lists specific cricket animations and requires paid downloads. The integrated data comes from general-purpose human
capture, with cricket-specific bat, helmet and glove positioning applied in the game.

Each milestone was triggered through gameplay (two completed runs) in the real WebGL scene, with the bat grip and the
glove touch measured and the helmet checked to be back on for the next ball. The measured gap between wrist joints at glove contact was 18 cm, with no measured bat-handle drift. For the four
handedness combinations at a hundred partnership, the closest distance between a blade centreline and the other
batter's helmet mount was 49 cm in the sampled frames.

## Bowling milestones and appeals

Cricket Australia's [James Anderson five-for](https://www.youtube.com/watch?v=XRviyt1lioA) and
[Nathan Lyon appeal](https://www.cricket.com.au/videos/3231844/vijay-survives-big-lbw-appeal)
are visual references. [Glenn McGrath explains the match-ball salute](https://www.abac.org.au/wp-content/uploads/2020/01/3-20-Determination-30-January-2020.pdf#page=4).

`webui/b3appeal.json` contains video-derived poses licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
Footage © Acabashi. The source videos are [North London v Acton, caught behind](https://commons.wikimedia.org/wiki/File:North_London_CC_v_Acton_CC_at_Crouch_End,_Haringey,_London,_England_Video_3.webm)
and [Hatfield Heath v Potter Street and Church Langley, LBW appeal](https://commons.wikimedia.org/wiki/File:Hatfield_Heath_CC_v_Potter_Street_%26_Church_Langley_CC_Video_3_LBW_appeal.webm).
The same creator's public Flickr players made the clips viewable. The shoulder, elbow and wrist were marked every
0.1 seconds in the visible frames. The bundle preserves the pixel measurements and trim start, and maps those points
to shoulder-relative poses with estimated depth. It uses the caught-behind lift from 22.7–23.6 seconds and the LBW
lift from 4.7–5.1 seconds. The other arm, gaze, feet and keeper glove contact retain the game's pose controls.

The five-for reuses the club bowler's captured caught-behind arm lift with an in-game match-ball grip. A freely
reusable video of the ball raise on an actual fifth wicket was not located.

The caught-behind shout starts after the catch and the stumping shout starts when the bails come off. The brief pause
before the verdict is presentation timing. Ball paths, glove takes and dismissal outcomes use the same match events.
When the keeper is holding or gathering the ball, he looks to the umpire while his gloves continue their existing pose.
Caught-behind and standard LBW replays cut to the bowler after showing the catch or pad contact. The dedicated
ball-tracking sequence takes precedence when available for LBW. Stumping retains the earlier retargeted capture.

Checked in play: the five-for with both bowling arms, the match-ball grip, the raised-arm hat-trick, the order of catch
or stumping, appeal and decision, and the caught-behind replay.
The ball centre reached 21 cm and 20 cm above the bowler's head joint in the right- and left-arm fixtures,
with no measurable drift in hand space. Both dismissal fixtures made it through replay and returned to ready.

Both video-derived appeals were run through gameplay and standard replay, and the adapted five-for with both bowling arms.
In the sampled WebGL frames, the caught-behind wrist peaked 39 cm above the shoulder and the LBW wrist peaked
18 cm above it. Live and replay peaks differed by less than 1 cm. The five-for ball stayed fixed relative to the
hand for both arms.

## Panels

One small panel an over at the most, up while the ball waits to be bowled (`b3show.js`: panel). A new batter, a bowler
into the attack, the chase, where the innings is heading, the stand, the bowlers so far, the last four overs, the
striker's innings; in a Test the day (overs left, the ball's age, the new ball) and the chances of a win, a draw and a
loss. Settings can turn them off. When you bowl they come up on the right, clear of the list of balls; in a low view they
shrink to a title and a line, and in the lowest there are none (`play.css`, last section).

In a run of more than one match (series, league, tournament, career) `engine/season_book.py` adds each player's numbers
so far: "This season 412 runs, average 51.5" when he comes in, a season panel, and the season's wickets for a bowler. A
career adds the runs and wickets of the seasons before. The line before a ball says when he is close to the next hundred
runs of the season or the next thousand of the career. It decides nothing in the engine.

## Checks

`python tests/test_show.py` plays 12 T20s, 4 ODIs and 6 Tests ball by ball and compares every score, card and panel with
the engine's scorebook. `python tests/test_season_book.py` checks the season numbers.
