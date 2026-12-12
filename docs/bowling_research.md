# Bowling yourself: how games do it, and what fits this one (research, 2026-12-12)

The person bats in 3D (webui/bat3d.js); when his side bowls he picks the bowler and a plan on 9 bars and the engine
rolls each ball (engine/situation.py: with_aggression). This is the research for letting him bowl the ball himself.
Eight research passes ran in parallel (console games, mobile games, management sims, baseball and other "deliver a
ball" games, the computer batter, the physics, players' opinions, unusual designs), checked and added to here, and
the game's own tracking tables were used to test the claims that matter most.

Sources are uneven: few developers document their systems, many review pages refused automated reading, and much of
what is known about the commercial games comes from forums and reviews. What is uncertain is marked.

## 1. What the research found

### 1.1 What players say (the strongest signal)

- **Bowling is the part people skip.** On the forums and Steam for Cricket 22 and 24, the most common complaint is
  that bowling is dull, so people simulate their bowling innings. One player found it dull after 500 overs; another
  called it among the worst gaming experiences they had had.
- **Plans don't seem to matter; wickets feel scripted.** Players say the game decides when a wicket falls, whatever
  they bowl. Once they suspect scripting, they stop trying.
- **One or two balls do all the work**: outswingers plus the odd bouncer (Cricket 22).
- **Controls**: separate pace and spin schemes are called convoluted (Cricket 24); Don Bradman Cricket 17's
  *simpler* controls were its best-reviewed bowling change ("no longer a drag").
- **Meters are the repetitive part** ("dull", "geared more towards batting": Cricket 07; "a mere move-the-target
  mini-game": Ashes 2009).
- **Skipping is wanted but not at the cost of control**: Cricket 26's skip option was praised; players still want to
  choose the bowler and the field while skipping.

### 1.2 How games take the input

| Family | How it works | Games | Notes |
|---|---|---|---|
| Aim only | Put a marker where it should pitch; no timing | MLB The Show *Classic*; Ashes 2009's reticule | Quick and clear; no skill in the delivery itself |
| Marker + one tap on a meter | Place the marker, then stop a moving bar in a zone; red is a no-ball, a miss sprays the ball | Cricket League, Brian Lara 2007, Cricket Red, WCC3 (*Ball Merit*) | The touch standard; easy to learn; players say it gets boring at higher levels |
| Two-press meter | Power, then accuracy (golf's three-click) | MLB *Meter*, Cricket 07 | Rote once learned; kept as an accessibility option in golf and baseball |
| Shrinking target | Tap when a pulsing circle is smallest | MLB *Pulse* | One tap; little depth |
| Run-up rhythm | Time the jump and the release in the bowler's own action | Cricket 24, Don Bradman 14 | Feels most like bowling; called the hardest part; length control disputed |
| Length buttons + aftertouch | A button per length, a stick nudge fuller or shorter | Cricket 22/24 | Fast; players say the nudge does little |
| Gesture | Trace a shape at the right speed; a live trail shows how well | MLB *Pinpoint* (rated on gesture, timing, direction); Big Hit Baseball (swipe curve = break) | Highest skill ceiling, liked by good players; hard to learn; short arcs work on touch, long traces do not |
| Motion | Swing the controller or phone | iB Cricket, Wii, Kinect | Natural feel; the reviewer's natural action bowled too many bouncers; unusable on a keyboard |

Baseball's lesson: The Show offers five interfaces and lets each player choose; its accuracy combines the input's
grade with the pitcher's own control rating and the pitch's, so a poor bowler is still poor with a perfect input.

### 1.3 How games decide what the ball does

- **Physics and an AI batter** (the console games): the ball flies, the computer batter reacts and swings. No
  developer documents it. The complaints are about this layer: batters "throwing the bat" at good balls (too many
  bowled and lbw, too few edges in Cricket 24), the same shot to the same ball, poor footwork, edges breaking in a
  patch. It is costly to tune, and its faults show.
- **Tables rolled on ratings** (Cricket Captain): a plan per over (line, length, aggression in bars, field), rolled
  from ratings, form and conditions. Players value the field and the rotation; they are unsure the plan changes
  results ("T20 feels like a coin flip").
- **Probability conditioned on the delivery** (industry and research, not games): CricViz's *Expected Wickets*
  takes line, length, speed, swing, seam and spin per ball; Opta's next-ball predictor; a 2026 IPL ball-tracking
  study of wicket rates by length.
- **Mind games**: MLB's *Guess Pitch* (the batter guesses the type and zone; a right guess helps), the Armchair
  Cricket card game (both commit a card, then reveal), Japan's Gachinko Pro Yakyuu (built entirely on guessing).

### 1.4 The real numbers (what an honest model must give)

From the game's own tracking tables (webui/hawkeye_data.js: the length behind each outcome, turned round by Bayes
over a typical outcome mix), per ball:

| | Yorker | Full | Good | Short |
|---|---|---|---|---|
| T20 pace: wicket | 4.7% | 5.3% | 4.7% | 3.8% |
| T20 pace: runs a ball | 1.46 | 1.55 | **1.18** | 1.31 |
| T20 pace: dots | 24% | 27% | **42%** | 35% |
| T20 spin: wicket | 2.9% | 4.5% | 5.0% | 4.1% |
| T20 spin: runs a ball | 1.75 | 1.56 | **1.15** | 1.53 |
| Test pace: wicket | 3.1% | 2.5% | 1.9% | 1.6% |
| Test pace: runs a ball | 0.75 | 0.80 | **0.36** | 0.56 |

These are associations, not causes (yorkers are bowled at the death, to batters already swinging), but they agree
with the outside sources: the IPL study (wicket rate per ball 4.2–6.6% across lengths, "fairly flat"), and Hawk-Eye
Test data in The Cricket Monthly (good length averages 22.6, full 31.4, back of a length 40.1, short 47.4; about 70%
of wickets from edges and misses; good length beats the bat about 14% of the time).

**What it means for the design:** the length you bowl changes the runs a lot and the wicket chance a little. A
bowler takes wickets by pressure, not one magic ball. A game where one delivery has a big wicket chance is wrong,
and it is exactly what players exploit ("yorker spam"). This is the case for letting the engine keep the wicket rate
honest and the delivery tilt it, as batting already works.

The physics the view needs already exists (webui/ballphys.js: swing, seam, drift, turn, bounce; hawkeye.js: speeds
and lengths by bowler). Measured figures found: most Test balls swing under 1.5 degrees; an off-spinner about 24
rev/s; drift of 1–10 cm in still air; seamers average 7 m ± 0.5 m. Not found: turn in degrees, slower-ball speed
loss, no-ball rates; those stay as the game has them.

## 2. The approaches, rated for this game

What fits here: the engine decides and the input tilts the odds (design B, as batting); touch and keys; a phone; a
match lasts minutes (Key moments); the multiplayer mode already has both sides choosing at once.

Score 1 (poor) to 5 (best). **Fun**: is it engaging across a spell? **Fit**: does it work with the engine deciding?
**Touch**: on a phone and on keys. **Pace**: time per ball. **Honest**: wicket rates stay real, no exploit.
**PvP**: fair between two people. **Build**: how cheap (5 = cheapest).

### How you give the ball

| | Approach | Fun | Fit | Touch | Pace | Honest | PvP | Build | Total |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Plan, then release in the run-up**: pick the ball and drag the marker; the bowler runs in; tap (or Space) as he jumps, and the error scatters the marker (your accuracy, times his) | 4 | 5 | 5 | 4 | 5 | 4 | 4 | **31** |
| 2 | Marker + a sweeping meter (the mobile standard) | 3 | 5 | 5 | 4 | 4 | 4 | 5 | **30** |
| 3 | **Swipe the ball**: the swipe's direction is the line, its length the length, its bend the swing or turn, its speed the pace; graded like Pinpoint | 5 | 4 | 4 | 5 | 4 | 4 | 3 | **29** |
| 4 | Aim only (no timing; the bowler's rating gives the error) | 2 | 5 | 5 | 5 | 4 | 3 | 5 | **29** |
| 5 | Choose from a menu each ball, no placing (card-like) | 2 | 5 | 5 | 5 | 4 | 5 | 5 | **31** but dull |
| 6 | Run-up rhythm, jump and release (Big Ant) | 4 | 4 | 3 | 3 | 4 | 3 | 2 | **23** |
| 7 | Two-press meter (power, accuracy) | 2 | 5 | 4 | 3 | 4 | 4 | 5 | **27** |
| 8 | Motion (phone swung) | 3 | 4 | 1 | 3 | 3 | 1 | 2 | **17** |

(5 scores well on paper because it is cheap and fair, but it is what players call dull; it belongs as the
simplest control setting, not the game.)

### How the ball's result is decided

| | Approach | Fun | Fit | Honest | Build | Notes |
|---|---|---|---|---|---|---|
| A | **The engine, given the delivery** (Bayes, as contact): the tracking tables give P(length, line \| outcome); the ball actually bowled tilts the odds; the computer batter then plays the stroke that shows it (b3shots.js, the batting animations) | 4 | 5 | 5 | 4 | Keeps every calibrated rate; the plan visibly matters in runs and dots; no exploit can beat the data |
| B | Physics and an AI batter (the console way) | 4 | 1 | 2 | 1 | Throws away the engine; the commercial games' weakest part |
| C | The plan bars only (today) | 2 | 5 | 5 | 5 | Already there; stays as the quick setting |

### When you bowl

| | Approach | Notes |
|---|---|---|
| i | **Key moments** (as batting): you bowl the first over, the death and the balls that matter; the rest at your plan bars, which you can change | Answers "bowling is a chore"; matches the game's own default mode |
| ii | Every ball | An option for those who want it |
| iii | Skip with control | Skip to the next over or wicket chance, keeping the bowler, field and plan |

### Extras worth having

| | Idea | Rating | Notes |
|---|---|---|---|
| a | **Setting a batter up**: the batter carries what he has seen this over (four outswingers lean him across); the next different ball gains (a small factor on the miss/edge odds, kept honest by the engine) | High | Players' top wish ("bowl to a plan"); nobody has shipped it |
| b | Bowler's control and tiredness widen the scatter; the confidence circle shown | High | Baseball's lesson: the bowler matters, not just the thumb |
| c | Over the wicket or round, wide of the crease or close | Medium | Cheap; changes the line's angle (ballphys already has the release point) |
| d | Hidden choice in the two-player mode: the bowler commits the ball; the batter may guess a length before it for a small gain if right | Medium | Mind game (Guess Pitch); the multiplayer already asks both at once |
| e | The over's pitch map and beehive afterwards | High, cheap | Both charts exist; show the over just bowled |
| f | No-balls and wides from a bad release | Medium | Only from a clearly bad release (players call random ones unfair) |

## 3. Recommendation

1. **The result: A (the engine, given the delivery).** It is how batting already works, it keeps the game's
   calibration, and it is the honest answer to the players' biggest complaints (scripted wickets, one-ball spam). It
   needs a line table beside the length one (the build script's data has it; the raw files are downloaded again
   when the tables are rebuilt).
2. **The input: 1 (plan, then release in the run-up)** as the default, with **3 (swipe the ball)** as the expert
   setting and **4 (aim only)** as the easy one, as baseball does. 1 is quick (a drag, a tap), works on keys (arrows
   move the marker, Space releases), and its scatter makes a good bowler matter.
3. **When: Key moments**, every ball as an option, and skip with the bowler and field kept.
4. **First extras: e (the over's pitch map) and b (the bowler's control in the scatter); then a (setting a batter
   up).**
5. **The view**: the camera behind the bowler (the TV view exists), the computer batter playing the stroke the
   engine's result needs, with the fielding that already follows the ball.

What it would take, roughly: the line table and the engine's `delivery` given a bowled ball (Python, tested like
contact); the bowling input and the computer batter's stroke in the 3D view; the plan and Key moments flow in
captain.js; then the extras. Batting's code (the stroke book, the bodies, the fielding after the ball) does most of
the showing already.

## Sources

Read in full or in part:
- Cricket 24 controls: https://realsport101.com/article/cricket-24-controls-guide
- Don Bradman Cricket 14 bowling: https://www.planetcricket.org/forums/threads/bowling-guide.89045/page-23
- Ashes 2009 preview discussion: https://www.planetcricket.org/forums/goto/post?id=1488060
- Cricket 24 review: https://sportskeeda.com/esports/cricket-24-review-a-swing-miss ; https://www.videogamer.com/reviews/cricket-24-review/
- Why cricket games don't work: https://www.thedailystar.net/shout/overclock/why-cricket-games-dont-work-1442587
- WCC3 guide: https://www.levelwinner.com/world-cricket-championship-3-beginners-guide-tips-cheats-strategies-to-win-more-matches/
- Cricket League guide: https://gamingonphone.com/guides/cricket-league-beginners-guide-tips-and-strategies
- Cricket Red: https://www.crazygames.com/game/cricket-red
- MLB The Show pitching manual: https://manuals.theshow.com/en-us/23/xbox-xs/pitching-controls.html
- Pinpoint grading: https://apptrigger.com/2021/03/13/mlb-show-21-pinpoint-pitching/ ; https://theshow.com/?p=1969
- iB Cricket review: https://hookedgamers.com/pc/ib_cricket/review/article-2421.html
- International Cricket and Test Match board games: https://en.wikipedia.org/wiki/International_Cricket_(board_game) ; https://en.wikipedia.org/wiki/Test_Match_(board_game)
- Cricket Captain: https://www.wisden.com/cricket-news/cricket-captain-2023-bazball-goes-digital ; https://www.childishthings.com/forum/forum/current-and-future-games/cricket-captain-2024/83211-batting-bowling-strategies ; https://www.childishthings.com/forum/forum/current-and-future-games/cricket-captain-2023/81153-cc23-review
- Wicket rates by length (IPL tracking): https://nhsjs.com/2026/does-good-length-outside-off-really-work-a-ball-tracking-study-of-wickets-in-the-ipl/
- CricViz models: https://cricviz.com/cricviz-develops-new-batting-and-bowling-metrics-for-the-world-cup/ ; https://cricviz.com/an-english-length/
- Hawk-Eye lengths in Tests: https://www.thecricketmonthly.com/story/1154076/what-is-the-best-length-to-bowl-in-tests
- Spin physics: https://swingdoctor.substack.com/p/the-science-of-drift-and-dip ; https://www.theconversation.com/could-the-physics-of-spin-bowling-turn-the-ashes-around-16116
- Fast-bowling workload: https://www.lboro.ac.uk/research/spotlights/fast-bowling/

From search results only (pages refused or not read): Steam and PlanetCricket threads on Cricket 22/24 bowling,
GameSpot and Stevivor reviews (Cricket 07, Don Bradman 17), Press Start (Cricket 19, Bradman 17), Dawn (Cricket 26's
skip), Operation Sports and Push Square (MLB interfaces), MLB Guess Pitch (GameSpot), Armchair Cricket.
