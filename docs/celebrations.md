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
| Fifty | balls, fours, sixes, strike rate | bat up to the dressing room, down as he turns, up again to the rest of the ground, then gloves with his partner | 4.4 |
| 100, 150, 200 ... | the same | helmet off in one hand, bat in the other, then one of four ways by his name: looks to the sky with a hand on the badge, points to someone up there, leaps and punches the air, a roar with the arms thrown up (captured); then his partner's arm round him | 6 |
| Partnership 50, 100 ... | runs, balls, each batter's share | they walk to each other, touch gloves and have a word; from 100 both bats go up | 3.6 / 4.4 |
| Five wickets | figures, overs, economy | he holds the ball up to the crowd, the others clap | 4.6 |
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

- the five wickets and the hundred partnership have two parts: ball or bats up to one stand, down as they turn, up again
  to the other side. The others clap with their elbows down and palms together (`clap`, `flat`).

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
