# Player career: one player, from district cricket to India (plan, 2026-12-26)

You create a player, control only him, and take him from district trials to the state side, the IPL, India and a
farewell. This is a plan. Nothing here is built.

Marks used below: **[measured]** = checked in this repository today; **[assumed]** = my number, to be tuned in
testing; **[source n]** = from the research, listed in section 15.

---

## 1. The short version

- **The career:** start at 16 in district cricket, then state Under-19, the Mushtaq Ali Trophy, the IPL, India.
  Up to about 25 seasons. T20 first, one-day cricket second, Tests last.
- **The match:** you play only his balls. The rest is simulated in moments and shown as a short summary. A T20
  should take 5 to 8 minutes, not an hour.
- **Getting picked is the game.** Selectors use the same rules for you as for everyone else, on what they have seen
  you do. The screen always says where you stand and why.
- **We are not starting from zero.** The state trophy, the IPL auction fed by it, ageing, retirement, "what the
  teams know about a player", 3D batting and bowling, and the looks editor all exist. What is missing: control of
  one player, a player with his own skills, the levels below state cricket, growth, and the career screens.
- **Nine steps, one commit each.** After step 4 there is a complete small career to play (district to state). We
  should stop there and judge whether it is fun before building the rest.

---

## 2. What other games do, and what we take

| Game | What it does | What we take |
|---|---|---|
| Don Bradman Cricket 14 | A 16-year-old rookie, up to 20 years, any role. You control one man; the rest is simulated and a match can take half an hour or less. Reviewers praised the tension of having one innings [1, 2, 3] | The whole shape: one wicket matters, the rest goes by |
| Same game, complaints | A bare structure, no feeling of belonging to a team, no penalty for playing badly, practice not worth doing [2, 4] | Dropping is real; team-mates are named and remembered; practice matters but is quick |
| Cricket 24 | Forum players say it is repetitive, feels scripted, has unrealistic selection, and that the player reaches the 90s without training [5, 6] | Slow honest growth; selection by visible rules; no scripted results |
| Cricket 26 | Starts at grade level with a choice of skills; its big new mode is a separate manager career [7, 8] | Starting low is expected. We already have the manager career |
| MLB The Show 26 | High school, college, then professional. Goals you choose, harder ones paying more. You can simulate stretches and it stops for a close game, a milestone or a streak [9, 10] | "Play on until something matters", with your own stop rules; chosen goals |
| EA FC 26 | Origin stories, 13 player types that set the growth path, a manager rating that decides your place [11, 12] | Player types; a visible standing with the captain |
| Same game, complaints | Forum posts: rating falls while injured or when there are no fixtures; objectives that make no sense, like a bicycle-kick goal [13] | Standing never falls without a match; objectives come from the match situation |
| NHL 26 | Begins at the World Juniors and leads to the draft; fewer, better conversations than before [14, 15] | The Under-19 World Cup as the first big stage; few conversations |
| New Star Soccer | One 16-year-old from the lowest league, played only through key moments; life off the pitch. Its maker cut a big player database to get there [16, 17] | Key moments as the default pace; keep life off the field small |
| NBA 2K, College Football 27 | Criticised for selling progress for money [18, 19] | Nothing is ever sold, and no grind is added |

**Limits of this research.** Much of it is reviews and forum posts, so it shows loud opinions, not a survey. Two EA
forum threads and one MLB page refused to open; I have the FC complaints only from search extracts. No page gave
exact growth or promotion formulas, so all of ours are our own. I did not find useful pages on Real Cricket or WCC.

**Five rules for the design**
1. Every match is about your moments; nothing else waits for you.
2. Selection is explainable. If you are left out, the game says who was picked and why.
3. Results are never scripted. The engine's odds decide, as now.
4. Failure is playable: dropped, unsold and injured are chapters, not the end.
5. Growth is slow enough that reaching the IPL means something, with a pace setting for people in a hurry.

---

## 3. The ladder

| Level | Age | Cricket | Data |
|---|---|---|---|
| 1. District | 16+ | District T20 league, 8 teams, 7 matches and a final | Made-up teams and players |
| 2. State Under-19 | to 19 | State U19 T20 cup, about 6 matches and knockouts | Made-up, using the 38 real state names |
| 2b. India Under-19 | to 19 | Under-19 World Cup, every second year | Made-up |
| 3. State | any | Mushtaq Ali Trophy, Elite and Plate, 38 states | **Real, exists** |
| 4. IPL | any | Auction, then the season | **Real, exists**, already linked to level 3 |
| 5. India | any | T20I series, T20 World Cup | T20I match engine exists; the calendar and selection are new |
| Later | | Vijay Hazare Trophy and ODIs; Ranji Trophy and Tests | See section 11 |

- **It is not a straight line.** A great Under-19 can be bought by an IPL side before he is a state regular; a
  dropped player goes back to district cricket and can return. If he is not picked at 19 he still plays district
  cricket and can be called up at any age.
- **Real pathway:** state age-group cricket, then domestic cricket, is how India finds players, with the under-16
  Vijay Merchant Trophy as the first pool [20]. The real U19 cups are one-day (Vinoo Mankad) and four-day (Cooch
  Behar) [21, 22]. Ours is T20 in version 1: a deliberate simplification. Under-16 and Under-23 are left out.
- **IPL age rule:** reports from the 2022 auction say an uncapped Indian needed to be 19, or to have played a
  first-class or one-day state match [23]. Version 1: 19, or a state debut. I could not confirm the current rule.
- **Who starts where:** pick a state. A Plate state is easier to get into and is noticed less (the state career
  already discounts Plate performances for IPL scouts **[measured]**). This is the career's first real choice.

### A year

| Months | What happens |
|---|---|
| June to September | Training block; district league |
| October | State trials and squads; U19 cup |
| November, December | Mushtaq Ali Trophy; IPL auction |
| January, February | India series; Under-19 World Cup in its years |
| March to May | IPL |
| End of season | Awards, growth, contracts, ageing, retirements |

---

## 4. Creating him

Four short screens, with a "quick start" that fills everything in.

1. **Who:** name, state, birthday, batting hand, bowling arm.
2. **What:** opener, middle order, finisher, keeper-batter, batting all-rounder, bowling all-rounder, fast bowler,
   swing bowler, off-spinner, leg-spinner, left-arm spinner.
3. **How:** a fixed number of points over the skills below, and one **strength** (for example "strong against spin",
   "death bowler", "calm in a chase"). Strengths are small and must be things the engine can really express.
4. **Look:** the existing player creator (face, body, hair, shirt number) opened on him.

**Skills, and what each one is in the engine**

| Skill shown (0 to 100) | Engine number |
|---|---|
| Batting: Defence | wicket index, all phases |
| Batting: Rotation | dot-ball and runs indexes, middle overs |
| Batting: Power | four and six indexes |
| Batting: Powerplay, Death | the same indexes in those phases |
| Bowling: Accuracy | runs index, wides, no-balls, and how far the ball strays in 3D |
| Bowling: Threat | wicket index |
| Bowling: Powerplay, Death | the same indexes in those phases |
| Fitness | injury chance, and how tiredness grows |

There is no fielding skill in version 1: the engine has no per-player fielding quality, so a number would be a lie.

**One rating scale for everyone.** 0 to 100 is only a way to show the engine's indexes, so your 62 and a state
player's 62 mean the same. The anchors come from today's squads **[measured, T20 ratings, mean of the phases]**:

| | Lower tenth | Middle | Top tenth |
|---|---|---|---|
| State batter, runs index | 0.75 | 0.92 | 1.08 |
| IPL batter, runs index | 0.90 | 1.07 | 1.24 |
| State specialist bowler, runs index (lower is better) | 1.19 | 1.10 | 0.98 |
| IPL specialist bowler, runs index | 1.07 | 1.00 | 0.91 |

So state to IPL is about a 16% step in runs for a middle batter. District and Under-19 standards have no data. I
propose the middle district batter at about 0.72 and the middle Under-19 state batter at about 0.82 **[assumed]**.

---

## 5. A match

**You get asked only when it is you.**

| Situation | You | The game |
|---|---|---|
| Your team bats, you are not in | One screen: score, pitch, who is in, what the captain wants | Plays to your entry in moments |
| You are on strike | Play the ball in 3D, or with the aggression bars | |
| You are at the other end | Nothing | Plays that ball |
| You are out | One line on how, and what it means | Plays to the end |
| You are given an over | Bowl it in 3D, or with the plan bar | |
| Somebody else bowls | Nothing in version 1 | Plays that over |

- **Pace, changeable at any time:** Every ball · **Key moments** (default) · Only when it matters · Simulate. For one
  player, key moments are new: his first 6 balls, the last 3 overs, a wicket just fallen, a milestone near, and a
  close finish. The existing Key moments rule is for a whole team, so this needs its own.
- **Simulated balls use his own rating**, so skipping is neither a cheat nor a punishment. EA's game is said to give
  less growth when you simulate [12]; ours gives the same.
- **The captain's plan:** one sentence with a reason ("Two down early. Bat through to the 12th."), from the
  situation model that already exists. Following it earns trust even if you fail; ignoring it and succeeding earns
  form but less trust.
- **He is not the captain.** The computer picks the XI, the order and the bowlers. Captaincy can come late in a
  career (section 11), using the captaincy screens that exist.
- **Time:** a ball takes 5 to 12 seconds in 3D, less with skipping **[measured earlier]**. 15 key balls batting and
  12 bowling is about 3 to 5 minutes. A full year at the top (about 35 matches) is then 3 hours played, or under an
  hour with only the big matches. **[estimate]**

**Fix first: the leave.** A ball left alone in 3D can now score, even a four or a six: the engine prices a leave as
the most defensive shot, not as no shot. In six simulated innings of leaves 57% of balls scored. For a man trying to
survive at district level this would be the best tactic in the game.

---

## 6. Getting picked

Everything here uses what teams **believe**, never his true rating. `engine/belief.py` already does this: a record,
shrunk towards an ordinary newcomer, plus a small scouting hint. One good innings moves it a little; a good season
moves it a lot.

**Selection score** = belief (existing) + recent form + trust, then the XI from the existing selection model.
- *Recent form*: the last 8 matches, worth at most a few runs a match **[assumed]**.
- *Trust*: 0 to 100 with this captain. Up for following the plan, playing when it matters and staying fit; down for
  ignoring plans. It can only break near-ties, so a friendly captain cannot carry a poor player.
- No score changes in a week without a match.

**The selection card**, on the home screen at all times (invented example):

> **Karnataka squad, middle order: you are 5th of 7, and 4 are picked.**
> Ahead of you: R. Smaran. Teams see him as worth 1.8 runs a match more.
> What helps most: runs against spin. They have seen only 41 balls of you there.

| Move up to | Needs |
|---|---|
| State Under-19 | District trials: top of his role in the district |
| India Under-19 | Best in his role of the state U19 players |
| State squad | Better, as believed, than the state's last man in; squads are 16 to 22 **[measured]** |
| IPL auction pool | Among the uncapped players noticed at the Trophy (exists) |
| IPL contract | A franchise bids. He can go **unsold** |
| IPL XI | Better, as believed, than the men in his role |
| India | Top of his role among Indians, by IPL and state form |

**Protection from dead ends.** A district place is always his. Nobody is dropped after one match: at least 3 in a
row for a newcomer, unless injured **[assumed]**. After two seasons stuck, he is offered a choice such as moving to
a weaker state.

---

## 7. Growth

His level = **skill he has built** x **age** x **season form**.

- **Age and form** exist, fitted from real careers. But the fitted ages are 19 to 39 and the curve is flat below 19
  **[measured]**. A 16-year-old would not grow at all, so growth from 16 to about 23 is new, and assumed.
- **Avoid counting youth twice.** The fitted curve already includes ordinary improvement: about 11% in batting runs
  between 19 and 25 **[measured]**. What training adds comes on top, so its size is set by the target below.
- **Potential** is a range, not a promise: "Ceiling: state regular to IPL regular". It narrows as he plays, and a
  hidden part never shows. Beating better opposition moves the ceiling up a little.
- **Points come from** playing time at a level above his own (most), training (some), and results (little, because
  results already bring selection). This stops the good getting better only because they are good.
- **Training** is one decision per block, about 4 a year: pick a focus, how hard, and rest or play. Hard work raises
  injury risk. An optional **nets** session in 3D (12 balls) gives feedback, and only a small bonus so nobody feels
  forced to do it.
- **No points for shot types**, so nobody blocks for bonuses.
- **Injuries:** real absence, a slow return, never below what he can regain. The Test engine has injury numbers;
  white-ball ones are assumed.

**The person's own skill counts too.** 3D batting is balanced so that typical timing is worth what the rating says.
A very good player at the keyboard therefore beats his rating, is noticed sooner, and climbs faster. That is right,
but it must not break the game, so three difficulty levels change only how forgiving the timing is, and the best
possible play is measured in testing.

**Target for a typical career [assumed]**, checked by simulating thousands of computer-played careers:

| Reaches | Share of created players, normal pace |
|---|---|
| A state squad | about 70%, usually at 19 to 22 |
| The IPL | about 35%, usually at 21 to 25 |
| India | about 10% |
| An all-time great | under 1% |

**Measured in whole careers (December 2026), the computer playing him, by 26:** 32 realistic careers, and 12 at each of
the two easier levels a player can choose when he makes him (`growth.DIFFICULTY`: a higher start and a higher limit).
With so few careers a share can be 10 to 28 points off.

| Reaches | Realistic | Easier | Future star |
|---|---|---|---|
| A state squad (middle age) | 91% (20) | 100% (19) | 100% (18) |
| The IPL | 34% | 67% | 75% |
| India, in any format | 41% | 50% | 83% |

India comes four times as often as the target above, which was set for T20 alone, before one-day matches and Tests.
In T20 it was 4 of the 16 careers where the format was noted. The quick model used to miss this: it left out what raises
his limit during a career (about 7 points by 26, most of it from the coach's advice on technique), his form and trust in
the selectors' eyes, and India's other formats.

These are game numbers. In real life almost nobody from district cricket plays in the IPL. "Realistic" and "Fast"
pace settings move them.

---

## 8. Life around the cricket

Small, and always linked to the cricket. New Star Soccer shows it can work, and also that it can become a second
game, so version 1 keeps four things:

- **People:** a captain, a coach, one rival for his place, one friend who came up with him. The rival and the friend
  are real players in the simulation, with real careers of their own.
- **Goals:** one from the coach for the season, one he picks. Harder goals give more standing. Always possible in the
  matches he will actually get.
- **Decisions:** about 6 to 10 a season, each with a clear cost: play through a sore back, move states, which IPL
  side to hope for, rest or play a league.
- **Money:** match fees and contracts shown as a measure of the career, spent only on a personal coach, a physio or
  a bat maker. No shops, no casino.

**News** is written from what happened (first fifty, dropped, bought for Rs 1.2 crore), as in the state career now.
**The end:** he chooses to retire, or no team picks him. A career page then shows his record, his best innings, his
place among his state's and the league's records, and a rating of the career. He can then start again in the same
world, as a coach's son or a stranger.

---

## 9. Screens

1. **New player** (section 4), opened from Seasons & careers as a new door: *Be one player*.
2. **Home:** next match and one big button; the selection card; form (last 8); goals; news. On a phone it is one column.
3. **Training block:** three choices and a button.
4. **Match:** the present match page with other people's controls hidden, and an "until you are in" card.
5. **After the match:** what he did, what it changed (form, trust, selection place), each with its reason.
6. **Auction night:** the existing auction room, watching his own lot come up.
7. **Season review** and **Career page:** numbers by level and season, honours, story.

---

## 10. How it is built

**New files:** `engine/player_career.py` (the career), `engine/growth.py` (skills, training, potential),
`engine/pathway.py` (district and U19 teams, made-up players, calendars), `engine/one_player.py` (his controller and
key moments), `server/player_career.py`, `webui/playercareer.js`, and tests for each.

**Reused as it is:** match engine, 3D batting and bowling, auction, tournament runner, commentary, results.

| Part | Change |
|---|---|
| `engine/control.py`, `engine/match.py` | Controllers attach to a **team** and "ball" is asked for both batters **[measured]**. Add one test before asking: is this ball his? With no such controller nothing may change: the golden test must stay identical |
| `engine/test_control.py`, `test_balls.py` | The same for Tests, only in step 9 |
| `engine/career.py` | A third kind of player record beside "real" and "made-up": **created**, with his own skill numbers instead of a copied profile. `_player`, `seen_player` and `profile` read a source player's id, so all three need a branch |
| `engine/state_career.py`, `engine/ipl_link.py` | He is put in the squads and pools; the computer runs every team. A state must not drop or keep him by a special rule |
| `engine/look.py` | His look is stored in the career's own file, not in the shared `data/looks.json`. So it also works on the public site, which refuses changes to that file |
| `server/careers.py` | A new kind, "player". A season is played a match at a time, so the save must happen after **every match**, not after every season as now |

**The save** (`results/careers/<id>/career.json`): kind, version, the world (a state career with its IPL), him
(skills, potential, look, trust, goals, injuries, money), the calendar position, a match log and the story. A version
number from the first day, so old saves can be upgraded.

**Speed:** the full state season (141 matches) simulates in about 10 seconds on this laptop **[measured]**. The
matches he is not in can run in the background while he plays. On the public site, which limits how many simulations run at
once, a state season between his matches would hold up other visitors: there, other matches are simulated round
by round.

**The Rust version** (phone app and offline site) is a separate copy of the engine. It gets this mode only after the
Python one is settled, or every change is made twice.

---

## 11. The steps

Each is one commit with its tests, and leaves the game working.

| # | Step | Finished when | Size |
|---|---|---|---|
| 1 | **Leave fix.** A ball left alone scores only byes, wides or leg byes | No bat runs from a leave in 10,000 balls; other shots unchanged | Small |
| 2 | **Play as one player**, in any single T20 or ODI: pick a man, play only his balls. Useful by itself | A T20 as a No. 4 takes under 8 minutes; golden test identical; simulated balls give his rated numbers | Medium |
| 3 | **Create him:** skills, types, rating scale, look saved with him. Usable in single matches | A 62 made by hand plays like a real 62 over 5,000 simulated matches | Medium |
| 4 | **First career:** district, Under-19, state. Selection card, form, trust, growth, training, home screen, save after each match | Five seasons played by hand; 2,000 simulated careers near the targets | **Large** |
| | **Stop. You play it. We change what is not fun before going on.** | | |
| 5 | **IPL:** noticed, auction night, contracts, unsold, released, fighting for one of 11 places | Prices for him match equal real players | Medium |
| 6 | **India:** Under-19 World Cup, T20I series, World Cup, selection | India's XI looks sensible over 20 seasons | Large |
| 7 | **Life and story:** rival, friend, goals, decisions, injuries, money, news, season review | No event repeats within 2 seasons; every one has a real effect | Medium |
| 8 | **The end and the long run:** retirement, career page, records, difficulty and pace settings, phone and public site | 25 seasons without an error or a slow save | Medium |
| 9 | **More cricket**, each its own project: ODIs and the Vijay Hazare Trophy; Ranji and Tests; captaincy; playing abroad; fielding moments | | Large each |

**Why Tests and one-day cricket come late.** Of the 700 players in the current state squads, all have a T20 rating,
but only 86 have a one-day and 62 a Test or first-class one; the rest would be estimated from T20 **[measured]**.
Ranji and Vijay Hazare seasons are not in our data. They can be made, but they would be the weakest part.

**Fielding.** Catching and throwing by hand is a new game inside the 3D view, for an average of perhaps one catch a
match. I recommend waiting until the rest is good.

**Built since (December 2026):** all of step 9, in a first form. Fielding is catches only, taken by timing a press on a
closing ring, not a game inside the 3D view; throwing, run-outs and stumpings stay the engine's. Men of eight other
countries can have a career too. What is assumed and left out is in the README, "A career as one player".

**The international year (29 December 2026).** India's one series a format each winter became four tours a year, home and
away, with about as many matches as India really plays; his country comes before his state, and he may rest. The other
countries' sides age, retire and find new men. `engine/tours.py`, `engine/nations.py`.

---

## 12. Testing

- **Unchanged without the mode:** the golden test after every engine step.
- **Fair simulation:** the same player with all balls simulated by the career and by the normal engine gives the same
  average and strike rate.
- **No shortcut:** scripts play 1,000 innings each of always leave, always block, always loft, perfect timing and
  random timing. None but perfect timing may beat the rating by more than a set margin.
- **Balance:** thousands of computer-played careers, on every processor core but one, reported against section 7.
  District matches are cheap, so this should take minutes.
- **Selection makes sense:** nobody believed clearly worse is picked ahead of him because he is the user, or the
  other way round.
- **Saves:** close the browser and restart the server at every stage; the career goes on from the last match.
- **By hand:** in the browser on a desktop and a phone size, one full season at each level.

---

## 13. Risks

| Risk | What we do |
|---|---|
| It gets repetitive, the main complaint about Cricket 24 | The step 4 stop. Few matches at low levels; key moments; the season can be simulated to the next thing that matters |
| District cricket is dull and feels fake | One season there is enough for a good player; the district side has names, a ground and a rival who comes with him |
| Hard to tell bad luck from bad play | Every ball already says how well it was timed; the match review compares runs made with runs expected |
| One low score is normal in T20, and one-innings careers feel cruel | Selection uses beliefs over many matches; trust rewards doing the job asked |
| Great hands make it too easy | Difficulty levels; the perfect-timing test |
| Real players' names in a story | The rival and friend may be real, but no invented quotes, scandals or private lives for them. Those only for made-up people |
| Growth numbers are guesses | They are all in one file, marked assumed, and tuned against section 7 |
| It is too big and never finishes | Steps 1 to 3 are useful alone; step 4 is a complete small game |

---

## 14. Decisions for you

| # | Question | My recommendation |
|---|---|---|
| 1 | Where does he start? | **District at 16.** "Skip to state" offered for a second career |
| 2 | Which cricket first? | **T20 only** until step 8. The IPL is there and our data is best |
| 3 | Indians only? | **Yes at first.** Only India has the full ladder in our data |
| 4 | How hard is it to reach the IPL? | **About 1 in 3 careers** at normal pace |
| 5 | Can the career really fail? | **Yes:** dropped, unsold, released. But never game over before he retires |
| 6 | Life off the field? | **Small**, as in section 8 |

If you agree with all six, only the go-ahead is needed.

---

## 15. Sources

Read in full unless noted.

1. Don Bradman Cricket 14: https://en.wikipedia.org/wiki/Don_Bradman_Cricket_14
2. Batsman's career review, player forum (first page): https://www.planetcricket.org/forums/goto/post?id=2732828
3. Review, player forum (first page): https://planetcricket.org/forums/goto/post?id=2735505
4. IndianVideoGamer review: https://indianvideogamer.com/?p=23723
5. Cricket 26 wishlist, Big Ant forum (first page): https://board.bigant.com/t/cricket-26-wishlist/3576
6. Cricket 24 discussion: https://planetcricket.org/forums/goto/post?id=3628929
7. Cricket 26 review, Illawarra Mercury (search extract only): https://www.illawarramercury.com.au/story/9126873/new-video-game-cricket-26-review-is-the-game-marvellous/
8. Cricket 26 review, Stevivor (search extract only): https://stevivor.com/reviews/cricket-26-review/
9. MLB The Show 26, Road to the Show: https://theshow.com/news/mlb-the-show-26-fielding-feedback-rtts/
10. MLB The Show 26, Smart Sim interview: https://www.aol.com/lifestyle/discover-mlb-show-26s-smart-160000038.html
11. EA FC 26 career notes (player part read as a summary): https://www.ea.com/en/games/ea-sports-fc/fc-26/news/pitch-notes-fc26-career-mode-deep-dive
12. FC 26 player career guide: https://www.fifplay.com/fc-26-player-career-guide/ (manager rating: EA's help page, search extract only: https://help.ea.com/en/articles/ea-sports-fc/career-mode/)
13. FC forum complaints (search extracts only): https://forums.ea.com/discussions/fc-26-general-discussion-en/manager-goals-and-transfer-logic-in-player-career-mode-is-completely-broken/13531895
14. NHL 26, Best Buy (search extract only): https://blog.bestbuy.ca/video-games/nhl-26-review
15. NHL 26, Shacknews (search extract only): https://www.shacknews.com/article/145950/nhl-26-review-score
16. New Star Soccer: https://en.wikipedia.org/wiki/New_Star_Soccer
17. The story of New Star Soccer: https://thesetpieces.com/?p=1077
18. NBA 2K25 review (search extract only): https://www.ginx.tv/en/review-32
19. College Football 27: https://kotaku.com/ea-college-football-27-26-microtransactions-xp-dynasty-road-glory-2000714120
20. How India's U19 champions were scouted (2022): https://www.thequint.com/sports/cricket/how-indias-under-19-world-cup-champions-were-scouted
21. Vinoo Mankad Trophy: https://en.wikipedia.org/wiki/Vinoo_Mankad_Trophy
22. Cooch Behar Trophy: https://en.wikipedia.org/wiki/Cooch_Behar_Trophy
23. IPL 2022 auction, U19 players not eligible (search extract only): https://thebridge.in/cricket/ipl-auction-list-9-india-u19-players-ineligible-29171

The BCCI's own 2026-27 season document refused to open, so the calendar in section 3 is approximate.
