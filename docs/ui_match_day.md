# The match-day look (December 2026)

The browser UI was clear but plain: flat dark cards on every page. This pass gives it the feel of a ground on match
day and keeps the pages, the navigation and how anything is played as they were.

## The rules it follows

1. **One thing to do first.** Each page has one large green button; everything else is quieter. The home page is the
   stage for *Play*.
2. **Colour means something.** Team colours show who (the wash on each half of the home page, the edge of a squad on
   the draft board, the confetti); green is "go", blue / purple / red are a four, a six and a wicket everywhere.
3. **Every press answers.** Buttons and cards give a little when pressed; a wait longer than a moment shows what it is
   for, and a run shows its real progress.
4. **Motion is short and explains.** Entrances last about 0.4 s or less, only position, size and opacity move, and
   nothing has to be sat through. With *reduce motion* set on the device all of it stands still.
5. **Depth stays where it was.** No menu moved. Football Manager 26 was widely criticised for hiding known screens
   behind a new layout; the new look sits on the old structure.

Read for this: Unity's [game UI basics](https://unity.com/blog/video-game-ui-ux-basics), Outlook Respawn on
[menus, HUDs and feedback](https://respawn.outlookindia.com/gaming/gaming-guides/ui-and-ux-in-games-building-menus-huds-and-feedback-systems),
PC Gamer's [FM26 review](https://www.pcgamer.com/games/sports/football-manager-26-review), Sports Video Group on the
[modern scorebug](https://www.sportsvideo.org/2026/06/09/designing-the-modern-scorebug-how-broadcast-graphics-teams-are-rethinking-the-most-important-element-on-screen/).

## What was built

In `webui/matchday.css` and `webui/matchday.js` (`MD`), with short calls from the screens' own scripts; the set-up forms
and the two-player room are drawn by `webui/fixture.js` from the form fields, which stay as they were.

| Where | What |
|---|---|
| Home | The game's own stadium behind the two sides: under lights for a T20, an afternoon for an ODI, a white sight screen for a Test. Team colours wash in from each side; cameras flash in the stands. |
| Waiting | A ball runs in, pitches and takes middle stump (first load, a run in progress). Short waits show a turning cricket ball. |
| A run in progress | The bar is a pitch the ball rolls up, with cricket facts and tips below. |
| Pre-match | Both badges come in over the ground; the coin has a milled edge and is thrown up and caught. |
| Live, 2D field | A mown outfield with a rope. Fifties, hundreds, five wickets and ducks are called out. With room to spare, the partnership and the last overs stand under the bars. |
| Results | The winner's colours in confetti, once, over a result just played (not for a captain who lost). |
| Best players | The top three of a series on a podium in their teams' colours, above the full table. |
| Tables | The column that sets the order is lit. On a phone a team is its badge, so that runs, wickets, net run rate and points fit; the player's name stays put while the numbers scroll. |
| Results on a phone | A one-line header above every tab but Summary; tabs that run off the edge fade there, and the chosen one is brought into sight. |
| Careers | A header on the ground in your team's colours. What to do next comes first; news, honours, titles and records appear once there are any. Starting one shows what is being gathered and counts the seconds. |
| Auction, team builder, bowlers | Retention and release lists fit a phone; *Look* is quieter than *Add*; a bowler who has not bowled says so. |
| Setting up a match | The two sides face each other on the ground in their colours; a press on one opens the team sheet, and picking the other side's team swaps them. Classic series shows its two eras the same way. |
| Choosing teams | Tiles with badges instead of a tick list (*Nations*, *Franchises* and *Clear* tick many at once), showing only the sides of the format chosen. First-class sides and draft teams are picked the same way. |
| The start bar | Says what will be played, in every form: "Australia v India · 3 ODIs · you captain Australia". |
| Two players | The room is a fixture, each half with its player, team and *Ready*. Waiting for the other captain shows the ball and stumps and what they are doing; on the live screen the bars dim until it is your turn. |
| A career's honours | A card for each season: how yours ended, the final, the best players. Your own side's news comes first; the latest three careers are listed, the rest on asking. |
| Nothing here yet | An unused scoreboard, what will be here and how to get it (Saved, Careers). |
| An error | A rain cloud over the plain-words message. |
| The browser tab | The live score, for a match left in the background. |

The three pictures in `webui/ground/` (about 150 KB each) are taken from the project's own 3D view with the players
left out. The next one loads before the old one fades, and the others are fetched early unless the browser is saving data.
