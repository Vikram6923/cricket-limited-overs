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
| Out | name, how, runs (balls), fours, sixes, strike rate, partnership, bowler | he walks off, the fielders together behind him; from 50 up he lifts his bat | 3 |
| Out for none | the same, as DUCK or GOLDEN DUCK (first ball) | the same, and our own duck walks along the card | 3.4 |
| Fifty | balls, fours, sixes, strike rate | bat to the dressing room and round the ground, then gloves with his partner | 4.4 |
| 100, 150, 200 ... | the same | helmet off in one hand, bat in the other, then one of four ways by his name: looks to the sky, kisses the helmet's badge, leaps and punches the air, arms held wide; his partner's arm round him | 6 |
| Partnership 50, 100 ... | runs, balls, each batter's share | they meet and touch gloves; from 100 both bats go up | 3.6 / 4.4 |
| Five wickets | figures, overs, economy | he holds the ball up to the crowd, the others clap | 4.6 |
| Hat-trick | the same | he runs with his arms wide, the others after him | 5 |
| Match won | by how much | the pair meet, arms up; or the fielding side as for a hat-trick | 5 |
| End of an over | the balls, both batters, the bowler | none | 2.2 |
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
