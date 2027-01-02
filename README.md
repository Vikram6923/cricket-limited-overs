# Cricket simulator (ODI, T20 and Test matches)

A ball-by-ball simulator for **One-Day Internationals (50 overs)**, **Twenty20 (20 overs)** and **Test matches**
(five days, two innings a side), with players rated from real ball-by-ball data. Pick any XIs from about 10,700 rated players (internationals since ~2002, ODI players back
to 1971, eleven franchise leagues, India's Syed Mushtaq Ali Trophy, and the County Championship, Sheffield Shield
and Plunket Shield). Play them in any era's conditions and get a
full scorecard, a match report, charts (run worm, Manhattan, win probability, partnerships, wagon wheel, pitch
map, beehive, pace) and a player of the match. Rain with DLS targets and the IPL Impact Player rule are modelled.

The engine is a plain Python library: no prompts, no global state, and a seed makes every match reproducible. It
is checked against reality by replaying ~1,500 real matches with their real line-ups (see
[Does it look like real cricket?](#does-it-look-like-real-cricket)).

This project grew out of **Jamie's ([Jamee999](https://github.com/Jamee999)) Test-match cricket simulator,
[github.com/Jamee999/cricket](https://github.com/Jamee999/cricket)**. Its match engine was the template for this one,
and its historical, draft and league modes inspired the modes here. See [Credits](#data-credits-and-licences).

> **Status:** the data pipeline, player ratings, match engine (calibrated), series/tournament runners and a
> browser UI with historical teams, league seasons, a fantasy draft, rain/DLS and the Impact Player rule are built.
> See [Roadmap](#roadmap).
>
> **Test matches** can be played from the home screen's Play button, as a Match / Series, a Classic Series (any
> nation and years since 1877, e.g. West Indies 1980-85 v Australia 1999-2003) or a Two players game, in the
> browser or from Python: declarations, the follow-on,
> rain, home advantage, about 3,270 rated Test cricketers. They are calibrated against the 473 real Tests of
> 2015-26 (28 of 32 targets met; it draws too often), and Tests of every decade since 1900 score as that decade
> did. A Test can last three to six days or be timeless, can be a day-night Test, and players get hurt. Results come with Test records and a win / draw / loss
> chart. You can captain a side: the toss, the XI, declarations, the follow-on, the new ball, the bowling, the
> nightwatchman and the batting and bowling bars, with the win / draw / loss chances beside the big calls
> ([`docs/test_design.md`](docs/test_design.md), plan: [`docs/test_match_plan.md`](docs/test_match_plan.md)).

## Quick start

Python 3.10+.

```bash
pip install -r requirements.txt
```

### In the browser

```bash
python web_ui.py
```

This opens **http://localhost:5070** (use `--port` to change it, `--no-browser` to not open a tab). It works
offline. By default only this computer can open it. To play from another device on the same Wi-Fi, start it with
`python web_ui.py --lan`: it prints the address to use (e.g. `http://192.168.1.23:5070`). Windows Firewall must allow
Python on that network. There is no login, so anyone on the same network can use it; don't use `--lan` on public
Wi-Fi.

**The first visit** opens with a 3D batting tutorial that fills the page: four practice balls, about a minute. The
first ball stops at the bat and waits to be hit, then you time one, block one and hit a six with *Loft*; a missed ball
says whether you were early or late, and can be tried again or left. *Skip* is there throughout, also while the 3D
loads. It shows once in each browser (not to someone who has used the site before, who opens a friend's room link,
or whose browser has no 3D), and *Batting tutorial* on the home page opens it again.

After that the page opens on a home screen with one way in: two team badges (tap one to pick a nation, a franchise or your
own team), T20 / ODI and **Play**. Play means you captain the left team, ball by ball: a pre-match card shows the
suggested XI (Change XI lets you pick it after the toss), the match length and you call the toss; if you win you
choose to bat or bowl. **Key moments** (the default, about 5 minutes for a T20) has you play the first over, the
6 balls after each wicket and the last 3 overs of each innings, and the rest plays on with a one-line summary over
the field ("Wicket · 0.6–10.2: 85/1 · Jaiswal 43*, Kohli 0*"); **Every ball** plays them all. You set the bars
each ball you play and pick the bowler for those overs; the computer picks the XI, the next batter and the
Impact Player. When it ends, the result screen shows the last balls first (*Continue* opens the match centre). In your first match four short tips point at the bars, *Next ball*, *Sim over* and *More* (one more
on the first bowler sheet). Every other screen has first-visit tips too, 2–4 each, one at a time next to what they
name: home (the teams, Play, the four doors, the tab bar), the pre-match card (length, XI, toss), setup screens
(How it works, Start, More options), Two players (Host / Join, then the code, the seats and I'm ready in the room),
the draft room (whose pick, suggestions, the pool, Auto-pick), the auction room while you bid (the stage, purses,
letting the computer bid, the tabs), results (the tabs, Save this run), the career dashboard and the team builder.
A tip goes on *Got it* or when you tap what it points at; *Skip tips* turns them all off. Each browser remembers
the tips it has seen (in its own storage, not by IP address or account), so on a hosted site every friend's phone
or laptop gets them once; *Show tips again* (home page, or *More* in a match) brings them all back. *Just simulate
the result* plays the match without you. Under it, a Continue row shows the one
thing in progress (a live match you left, or a career), and four doors lead to everything else: Play a friend,
Seasons & careers, Auction & draft, and a What-if sandbox (match or series, tournaments, classic sides, team
builder). Full stats also shows the old grid of every mode. Teams carry their colours and short codes everywhere;
results fit the run: a single match opens on its match centre, a series on a scoreboard (records and *Best players*
from 3 matches up), a tournament on a champion banner, points table with a form guide, and a knockout bracket.
Each match has a match centre (summary, HTML scorecard, ball by ball, charts) whose summary leads with the player
of the match, four stat tiles and the win-probability chart, then two sentences of the report (*Read more*) and a
key-moments timeline (OUT, 50, big over, turning point; partnerships and new batters in Full stats). The result
is the headline, with the format and conditions under it; the replay code sits behind *Run details* (i) in Full
stats. The live screen is built for a
phone first: a TV-style score bug with the win bar, the field where every ball plays, this over and one line for
each batter and the bowler, your striker's bars, and *Next ball*, *Sim over* and *More* at the bottom, all on one
screen without scrolling (on a desktop the field sits on the left). Who bowls, who goes in next, the Impact Player
and the result open as sheets over it, with the suggestion first; *More* holds Sim to the next wicket / end of the
innings / end of the match, the length (Key moments / Every ball), the highlights level, *My decisions*, the full
scorecard, Show tips again and Stop. The rest of the site
also works on a phone, with a tab bar at the bottom. The browser's Back (a phone's Back button or swipe) is one step
back in the game: it closes a sheet or a question, then goes up a screen, and leaves the site only from the home
screen. On a phone, *Add to Home Screen* (*Install app* in some browsers) gives it an icon and a window of its own; it
still needs the computer it runs on. The pages stand on the game's own stadium: under lights for a
T20, by day for an ODI, with a white sight screen for a Test, in the two sides' colours. A ball into the stumps marks
a wait, a run in progress rolls a ball up the pitch, milestones are called out on the live screen and the winner gets
confetti ([docs/ui_match_day.md](docs/ui_match_day.md)); all of it stands still if the device asks for less motion. A **Simple / Full stats** switch in the top bar
decides how much you see: Simple (the default) keeps the screens to scores, names and plain words; Full stats adds
the model's numbers (expected economy and strike rate, how settled a batter is, the replay code, the MVP formula).
Each setup screen shows at most four choices (the teams, how many matches as 1 / 3 / 5 / 7 chips, a tournament's
format as named presets, and which side you captain); the format, *Era & grounds*, venues, rain, the replay code
and the decisions you make yourself are under **More options**, which remembers whether you left it open. The
format and *Era & grounds* follow the teams you pick (two ODI sides play ODI conditions, two IPL franchises IPL
conditions in their own year) until you change them yourself; venues are a tick list you can search by ground or
country, so they work on a phone too. *Pitch* sets the surface for every match (good, flat, hard, green, dry or slow);
left on Automatic it follows the ground and the day. The prepared surfaces are set by hand, not fitted from data. A quick
match offers the stadium and the pitch just before the toss. Modes:

- **Match / Series:** two saved teams play one match or a series of up to 7.
- **Two players:** you against a friend on another device on the same Wi-Fi (the host runs `python web_ui.py --lan`).
  The mode opens on two buttons, *Host a game* and *Join with a code*. The host chooses how you get teams (pick a
  team each, draft or auction) and how many matches, and opens a room; the room shows its 4-letter code big, with
  *Copy link* and *Share*. Your friend opens the link and types a name, or taps *Join with a code* and types the
  code and a name; names show on the seats. Each player picks their own team (a saved team or a nation from any era) and the decisions they make, then
  both press Ready. Each captains a side: toss, XI, bowlers, next batter, and ball by ball the aggression bars, the
  batting side for its batters and the fielding side for its bowler, both choosing at once; after each ball both
  see what the other chose. Either player can skip to the end of the innings or match (the computer plays their
  side at normal bars) and take their decisions back later. Optional time per ball (10 or 20 seconds). If a
  player loses contact for a minute the other can hand that side to the computer; reopening the page rejoins.
  A third device that joins watches the score. Play a single match or a best of 3 / 5 series (it stops once
  decided, with a result screen for both players between matches); the room keeps a head-to-head record across
  rematches. Or **draft squads against each other**: the host sets the player-pool years, you take turns in a
  snake draft (15 players each, each on your own device), then play your squads - as a match / series, or with
  2, 4 or 6 computer teams drafting too, as a league with a final or semi-finals. Or **buy squads at an auction**:
  a real league season (each of you takes a franchise, the computer runs the others, optional retentions and
  Right to Match) or players from a span of years (with 0, 2, 4 or 6 computer teams); you both bid live, each on
  your own device with your own wishlist, advice and "bid for me" skips; when you both raise at the same price the
  first paddle up wins the bid. Then the host's choice: the league with the computer teams (a real season: double
  round robin and playoffs) or a match / series between the two of you. Design: `docs/multiplayer_design.md`.
- **Tournament:** pick teams; single or double round robin, one league or two groups, then semi-finals, IPL-style
  playoffs, a final or none.
- **Home grounds (Tournament, Classic Tournament, League Season):** each side plays half its league games at its
  primary home ground: a nation's most-used ground in its home series (Eden Gardens for India's T20s, the SCG for
  Australia), a franchise's most-used ground that season (Wankhede, Chepauk, ...). The ground brings its own
  conditions (high or low scoring, pace or spin); there is no home advantage beyond that. Knockouts and sides
  without a home (draft teams) use the chosen venues or neutral conditions.
- **Classic Series / Classic Tournament:** a nation over a range of years (ODIs from 1971, T20Is from 2005), e.g.
  Australia 2003-07 v India 2021-24. The squad is the period's 20 most-capped players (15 / 25 / everyone also
  offered), rated on those years, and batting where they batted then. Ratings for those years are either blended
  with the player's career (default; the most accurate) or based on those years only (closer to what he did then,
  noisier).
- **League Season:** any season of eleven franchise leagues (IPL 2008-27, BBL, PSL, CPL, SA20, ILT20, BPL, LPL,
  MLC, T20 Blast, Super Smash) with the real squads (everyone who played for each franchise that season), that
  season's overseas limit (taken from the real XIs: IPL 4, BBL 3, ...), a double round robin and IPL-style
  playoffs. IPL games from 2023 use the Impact Player rule. IPL 2027 has the squads as they stood after the
  auction of December 2026 (`data/announced_squads.json`), less the newcomers who have no T20 record in the data;
  its conditions are those of 2026.
- **Mushtaq Ali Trophy** (Seasons & careers): India's domestic T20 with its 38 state sides. A real season's groups
  and format, 4 points a win, then that season's knockouts (Super League, quarter-finals or preliminary
  quarter-finals) and, in most seasons from 2020-21, the Plate with promotion and relegation. Every season from 2015-16:
  squads from the matches for 2015-16, 2017-18 to 2021-22 and 2026-27; from Wikipedia's lists of the time and what matches the
  data has for 2016-17 and 2022-23 to 2024-25 (a man who never played in a match of the data is left out, and small states are
  filled up from the seasons around); 2025-26 uses each player's latest state in the data. Captain any state or just watch. To run one
  state for years, start a Career and pick the Mushtaq Ali Trophy (below).
- **First-class season** (Seasons & careers): four-day cricket at home. England's County Championship (2014-2019,
  2022-2026: two divisions, sides going up and down), Australia's Sheffield Shield (2017-18 to 2025-26: a
  five-day final between the top two) or New Zealand's Plunket Shield (2012-13 to 2025-26). A real season's sides,
  squads, home grounds and, where Cricsheet has them all, fixtures; points for a win and a draw plus bonus points
  for first-innings runs and wickets as that competition gives them; that competition's own conditions. Captain
  any side with the Test decisions (declarations, follow-on, new ball, nightwatchman, the bars) or just watch.
  Details: [`docs/first_class_design.md`](docs/first_class_design.md).
- **Play as one player (a match, a series, a tournament, a league or Mushtaq Ali Trophy season; T20, ODI and Test):** pick
  your side, then *Play as* one of its players. You play only his balls: the ones he faces, in 3D or with the bars, and the
  ones he bowls. The computer captains, and tells you before each ball what it wants of him and why ("3 down. Bat
  through to over 12, then go."). Under More: every ball of his, his *Key moments* (the start of an innings or spell,
  after a wicket, near a milestone, the last overs), or *Only when it matters*. A No. 4 in a T20 is asked about 33, 18
  or 7 times a match; in a Test, about 160, 55 or 25 times, with plans for the new ball, stumps, the draw and a
  declaration (`engine/test_one_player.py`). The balls you leave are played at his own rating (`engine/one_player.py`).
- **Your own players (Teams > Your own players):** make a player: his name, one of eleven types (opener to left-arm
  spinner), hands, how good he is, one strength, 20 points over ten skills, and his face and kit in 3D. He then heads
  *Play as* for any side in a match, series, tournament or league season. A skill of 0 to 100 is the engine's own
  rating written another way (50: the middle state player, about 70: the middle IPL player, 88 and up: the best in the
  world), so a made player plays like the real one with the same numbers (`engine/growth.py`, `tests/test_growth.py`).
- **A career as one player (Careers > Start a player's career):** make a 16-year-old and be only him, from the local
  league of his state to the state side, the IPL and India. A year is training, local cricket, the state trials (and
  Under-19 or Under-23 cricket), the Mushtaq Ali Trophy, the IPL auction, India's tours, and the IPL, with the same players, squads,
  auctions and results as a state career with the IPL alongside. You bat and bowl his balls, or simulate a match or the
  rest of a competition; you can stop after any match. He is picked by the same selection model as everybody, on what
  teams *believe* of him: an ordinary man of his age at first, then what his record says, with his last matches and
  his captain's trust adding a little. The selection card shows his place among the men of his kind, who is just
  ahead and what would help most. From his first state place a second card shows all year how near he is to India in T20,
  ODI and Test cricket: his place in the queue, who is ahead and by how much, and whether he would be picked today. Before each tour
  the squads of 15 are named on a day of their own, with the reason he is in or out, and the trials say whom he
  had to be better than. A man who has just moved to another state is safe at his first trials there. Doing what the captain asks earns trust, whatever comes of it. How he grows, how good
  the made-up men of the local and Under-19 sides are, and how many careers reach each level are assumptions
  (`engine/growth.py`, `engine/pathway.py`, `engine/player_career.py`; `scripts/career_targets.py` measures the last).
  You choose how hard it is when you make him: Realistic, Easier (he starts better and has more in him) or Future
  star. Only he changes: the matches, the sides and the selectors are the same. Played by the computer, about a third of
  realistic players and two thirds of the easier ones reach the IPL by 26.
  The local league has eight sides with real names (`engine/local_sides.py`): districts of his state in India, club
  sides in Australia, England and New Zealand's cities, districts in Pakistan, Sri Lanka and Bangladesh, towns and
  suburbs in South Africa, parishes and regions in the West Indies.
  He bats where his batting puts him: at first where a man of his kind usually does, and higher, up to No. 3, once the
  selectors clearly think him a better batter than somebody there (`climb` in `engine/captain.py`; a finisher stays down the order).
  In Tests and first-class matches he bowls as much as his bowling deserves (`red_ball` in `engine/growth.py`): a batting
  all-rounder about 11 overs a match when he is ordinary and 20 to 25 when he is among the best, by when he counts as a
  main bowler and not a part-timer. Matches already played stay as they were.
  Below the state side he plays all three formats too: his local league in T20, a one-day cup and a two-day league (first
  innings of 80 overs at most; a draw goes to the side that led), then the state's Under-19 side (T20, one-day, four-day)
  and its Under-23 side (one-day, four-day). At the trials the state picks each format by itself, and his
  results in a format count for it: a man can be in the Ranji side and not in the T20 one. The bar is the same in each for a
  batter or an all-rounder; a bowler is set against the side's bowlers as they are in that format, with bars that let him in
  about as often as a batter of his level (`BOWL_HOME`). India looks at him
  in a format he plays for his state: a Ranji man can win a Test cap without a T20 side. The career page adds his figures up as T20, List A, first-class, and local and youth cricket.
  India's year is about as full as the real one: four tours, home and away, of Tests, ODIs and T20s against different
  countries (about 10 Tests, 17 ODIs and 18 T20s, besides the World Cups; `engine/tours.py`, whose dates are
  assumptions). His country comes first: he misses his state's matches on the days he is away with India, and plays them
  when he is left out or free. So do the other men of its squads, in every state: their places go to others on those days.
  He may rest from a series, and a man who is only cover may play at home instead. The
  other countries' sides move on every year too: men age, retire and make room for new ones (`engine/nations.py`).
  He can also start in a season that is over, among the players, squads and national sides of then (Kohli was 27 in 2015): an
  Indian in any from 2015-16, the first with state squads in the data; others in any from 2015-16 that their league was played in
  (New Zealand from 2017-18, Sri Lanka from 2019-20, South Africa from 2022-23). The men who really came to his states or
  league, to the IPL and to other countries' sides later come in their own year, until the data ends in 2026; sides change their
  names, join and (in the IPL) go when they really did, and Indian seasons without a Plate are played without one. What happens
  is played, not copied, and how good a man is comes from his whole career, so a star of 2025 may be picked before his time.
  An all-rounder is compared with the other all-rounders, with the batters on his batting alone and with the bowlers on
  his bowling alone (as if he bowled as much as they do), and any of the three can win him a place at the trials, on the
  IPL auction's list or as India's cover; the screens show all three. Captains do the same: if his batting and bowling together
  do not get him into the eleven, his batting alone may. A man of 18 or more who spends a season on the bench of his state (at
  most one match in five, when he was fit and at home) is asked for by a side that would play him, if there is one.
  A career begun before the tours finishes its season as it was and has the tours from the next.
  A state man also plays the one-day trophy (16 states, his own among them), and India plays an ODI World Cup
  every fourth year, with a squad picked for one-day cricket. Most state players have no one-day
  record in the data; theirs is estimated from T20 (`engine/stand_in.py`).
  Then comes the Ranji Trophy, four days a match (his group of eight states, semi-finals and a final, on India's
  Test grounds; the real one has more groups). India's Test squad is its own. Ratings in the long game are estimated in the same way.
  A man with enough matches, trust and a certain place can be asked to captain his state, his IPL side or India: then
  the toss, the XI, the order and the bowlers are his too, and he is judged by results.
  From 30, at the end of a season, a man the leagues abroad want can leave Indian cricket for them (Indians who still
  play at home may not play there): then up to three leagues a year, of MLC, LPL, CPL, SA20, ILT20, BBL and BPL, may
  sign him as an overseas player, and his state, the IPL and India go on without him (`engine/abroad.py`; the sides
  are those of each league's last season in the data and do not age).
  He need not be Indian. A man from Australia, Bangladesh, England, New Zealand, Pakistan, South Africa, Sri Lanka or the
  West Indies plays for a side of his country's own league (BBL, BPL, T20 Blast, Super Smash, PSL, SA20, LPL, CPL)
  where the Indian has his state, then for his country in all three formats; he is an overseas player in the IPL (not a
  Pakistani) and may play in the leagues abroad whenever his own is not on. His world is `engine/home_league.py`: it
  starts from the league's last season in the data and keeps its squads from year to year, without the real drafts.
  He has his country's one-day cup and first-class competition too (One-Day Cup and Sheffield Shield, County Championship,
  Ford Trophy and Plunket Shield, Quaid-e-Azam Trophy, 4-Day Series, National Cricket League, Super50 Cup and West Indies
  Championship; Sri Lanka's four-day league is made up). The counties and New Zealand's provinces are the same sides in
  every format; elsewhere the men of a franchise play for the side it belongs to (the Sixers' and the Thunder's for New
  South Wales), an assumption, and a short squad is filled with made-up men. Where two franchises share a side its extra men
  go to the smaller ones, and an Australian plays for the state he really played for in the Sheffield Shield. An English man
  plays the counties of his division, as it was in 2026, once each. Money is shown in his country's currency, at fixed rates
  (`engine/currency.py`, assumed; US dollars in the West Indies).
  Selectors count the matches a man has played by now, not his whole career in the data, so a start in 2017 does not hold
  a young player back with experience the others had not got yet.
  In the field the catches that come to him are his to hold, in every match played as one man (`engine/fielding.py`): a
  ring closes on the hands and he presses as they meet; the level of the 3D view sets how close is close enough. The
  data knows no dropped catches, so he also gets a few chances the engine did not count: a man who holds 80% (an
  assumption) takes as many catches as the engine would have given him. "My catches" can be left to the computer.
  Around the cricket there is a small life (`engine/life.py`): a few decisions each season out of 36, each with a
  cost and an effect, none twice within two seasons but the offer to a man on the bench; injuries; goals from the coach and one of your own; a friend and
  a rival who are players of the same world; and money for a coach, a physio or a bat maker. The level and skills on
  the page are the ones he plays at: past his best they fall with the age curves of real careers, and the page says by
  how much; what a decision teaches him shrinks from 31 and is next to nothing from 35 (assumed). From 26 he can retire
  (at the latest at 41, or when nobody has a place for him): one page then rates the career and shows its place in the
  records, and another player can start in the same world the year after. `tests/test_life.py` checks all this.
  The plan is in [`docs/player_career_plan.md`](docs/player_career_plan.md).
  *Best players* on his page keeps the player of the series, the top five and his own place for every competition of three
  matches or more, and sets any two players side by side. The scorecards of his own matches stay for the season being
  played and the one before it.
- **Captain a team (every mode except Team Builder):** pick one side and make its calls in its matches while the computer
  plays everything else: the toss, the XI in batting order with the keeper (and the 5 Impact substitutes), the
  bowler for every over, the next batter at every wicket, and when to use the Impact Player. Each screen shows a
  live scorecard (score, chase, win probability, both cards, recent overs) and marks what the computer would do,
  with its Impact Player suggestion and how many runs it is worth. Any type of decision can be left to the
  computer, play can be skipped to the end of the innings, the match or the season, and obvious calls (one
  possible bowler, the last batter) are not asked. League Season and Auction pick the team in their own form; Series, Tournament, Classic and Draft (your drafted
  team) in the "Captain a team" box under the conditions. Built on a generic controller (`engine/control.py`).
  - **Captaining a Test** (the home screen's Play button with Test chosen, Match / Series and Classic Series
    with format Test, and Two players, where each person captains a side). The same screen, with the day, the
    session, the overs left and three chances (win, draw, loss) in the score bar. You set the bars before an
    over, not a ball, and choose how far to play on: the next over, the next key moment (the first over of an
    innings or a session, the over after a wicket, the new ball, the last hour), the next wicket, or the end of
    the session, the day or the innings. Your calls: the toss and the XI; **declare** (asked at the start of a
    session once real captains would, whenever the computer's captain would, and from a Declare button beside
    the bars or under More, after any ball when you play ball by ball); **the follow-on**; **the new ball**; the bowler at each change (with a Change bowler button in
    between); the next batter and **the nightwatchman**. Declarations and the follow-on show the chances either
    way from the win / draw / loss table. In a Test the batting bars trade time, not runs: over 60 Tests each,
    India scored 2.98 an over at bar 1 and 4.21 at bar 9 with 29 to 31 runs a wicket throughout. Your bowlers
    have a workload limit (a spell no longer than 98% of real spells of that kind: 10 overs for a quick, 26
    for a spinner), because the data shows no tiredness in the rates and nothing else would stop two men
    bowling all day. The other side is the fitted captain, or a weaker one (Average, Easy).
  - **Ball by ball with aggression bars (League Season and Career, Cricket Captain style):** set each batter's
    aggression and each bowler's plan on 9 bars and play a ball, an over, to the next wicket or to the end of the
    innings (only the striker's bars show; a chip opens the non-striker's, and a toast says when the strike
    changes), with a settled meter for each batter (Full stats; Simple marks a new batter NEW) and the projected score or chase. Bar 5 is how real sides play
    that situation (the engine as calibrated); the bars run Block, Defend, Careful, Steady, Normal, Positive, Attack,
    Hit out, Slog. The trade-off comes from real ball-by-ball data: across match
    situations, how fours, sixes and dots move with the scoring rate, and how far each bar reaches (the range real
    sides show, plus one bar beyond it at each end). Each bar's wicket cost is set so that bar 5 is best on
    average, so the right setting depends on the moment: going hard pays when a wicket is cheap and costs when it
    is dear. See [docs/match_play_design.md](docs/match_play_design.md).
  - **Highlights:** on that screen the balls since your last pause replay as a 2D ball tracker in a field that
    is always there. They are off by default: the field goes straight to where the ball went and what came of it.
    *More* turns them on (every ball, fast: about 0.8 s, and the full replay for a four, a six or a wicket; or only
    wickets and boundaries). The outcome shows big in the field (a dot, the runs, FOUR, SIX, OUT!), a
    boundary flashes the batting side's colour and a wicket shakes the field; reduced motion is respected. The
    last ball of an over plays before the bowler sheet opens. The ball's path on a top-down ground with the field, fielders chasing, runners, flying
    bails, the catcher's name, and a side-on strip for the length. The engine decides what happened; the direction,
    length and field are drawn by rules (Cricsheet records none of them), and the field follows the phase and your
    bowling plan.
  - **Play shots (3D batting, a first version):** the 🏏 *Play shots* chip beside the bars turns ball by ball
    into batting in a 3D view (three.js). The bowler runs in, you face the ball and play it: swipe or drag
    (mouse) in the direction you want to hit it, tap to block, leave it alone to leave it; on a keyboard ←, ↑, →
    hit, Space blocks, L or Shift lofts (or the *Loft* button). Your timing (ms early or late, against a window that
    is wider for a settled batter and for spin) and your direction against the line of the ball make a shot
    quality from -1 to +1. The engine still decides each ball: what you tried sets that ball's bars (leave 1,
    block 2, along the ground 5, lofted 8) and the quality tilts the odds. In a T20's middle overs a perfectly timed
    big hit goes for four or six about three times in four and a mistimed one about one time in ten, caught more
    often; a ball hit along the ground hardly ever goes for six; typical timing gives what it always did. The engine
    works out the coming ball for every shot while the bowler runs in, so the result is there as bat meets ball,
    even on a slow connection. Where the
    ball met the bat comes from the swipe too: late takes the outside edge, early the inside, playing across the
    line the leading edge, a ball that seams or turns late can find the edge of a good swing, and far enough out
    you miss. The engine then rolls the ball given that (an edge is far likelier to be caught behind, a miss scores
    nothing off the bat), worked out so that contacts at the rate the engine itself implies give its fitted
    results exactly. The ball then flies with drag, swing, bounce and roll to show what the engine decided, with
    the field from your plan.
    The deliveries follow real ranges: the new ball swings as much as Test ball tracking shows, less as it ages,
    and quick bowlers get reverse swing late in an innings; bowlers release at their own height and some overs
    come round the wicket. Spinners really spin the ball: it drifts, dips and turns off the pitch by its spin,
    and wrist spinners mix in the googly, top-spinner and flipper (a chip after the ball names it and the turn).
    Each match has a pitch from the engine's conditions (good, flat, hard, green, dry or slow; it wears as the
    match goes on) and the ground's outfield is fast or slow; both are shown under the score. Fielders chase,
    dive, catch and throw at their own speed, and the batters run, so a two is a ball the deep fielder reaches
    late and a run-out is a throw that beats the batter. The people wear a skinned body in their team's colours
    (MakeHuman, CC0; see Credits) over joints moved by code: the bowler runs in, bounds,
    lands side-on and bowls with his hand at the ball's release point, then follows through off the pitch; the
    batter keeps both hands on the bat, strides forward to a full ball and back to a short one and watches the
    ball; fielders walk in, run, dive, catch and throw, the keeper rises to take it, the non-striker backs up.
    A fielder who dives gets up off his front the way a real player does, from motion capture (CMU; see Credits).
    Where the game's owner has added a free bowling pack (below), the bowlers bowl with captured actions: a fast
    bowler's, a medium-pacer's, an off-spinner's and a leg-spinner's, for each arm. Everywhere else, the hosted site
    included, each of those kinds has its own coded run-up, gather, stride and follow-through.
    Lengths, lines and speeds come from Hawk-Eye ball tracking by format, phase and kind of bowler (yorkers and
    slower balls and full tosses at the death, a quick's own pace kept from ball to ball), and the highlights send
    fours, sixes and singles where real ones go (see Credits). A wide is a ball you see go wide: the 3D view draws
    it at the bowler's rate, behind your legs or past the guideline, and the engine takes its call.
    The bat and the crowd are real recordings (club
    matches and big crowds; docs/sound.md), the rest is made in the page (M mutes), a commentator calls the big moments without giving the result away (docs/commentary_design.md; 391 recorded lines in computer-made voices, with different calls for the kind of ball, the stop and the catch, and a dry word on a wicket now and then; words on screen if you like), phones vibrate on contact, a good shot freezes for an instant, and after each
    ball you are told your timing in ms. *Measure my timing* under *?* sets the time offset for a laggy screen
    by having you swipe to a beat (or set it by hand); until then it allows for the screen's own delay, worked out
    from how fast the view is drawing, so a slow phone's first match is fair too. *Show the pitching spot* helps a beginner read the length,
    and *Graphics* there has four settings: Auto, Sharp, Balanced and Fast. Auto (the default) watches its own frame
    rate while a ball is in play and moves one step down or up between balls; a computer starts it at Sharp, a phone
    at Balanced. Sharp draws at up to one and a half times the screen's pixels with finer sun shadows, Balanced one
    for one, and Fast leaves out the sun's shadow map. Two extras, off by default, work with Sharp and Auto: soft
    shade where things meet (ambient occlusion) and a glow round the brightest lights (`webui/b3fx.js`, one extra
    pass over the picture for both). Before the first ball
    the view compiles all its shaders (*Getting the ground ready…*), so that ball does not freeze for a
    couple of seconds as it starts. Players are drawn with as many triangles as their size on the screen
    needs, in five steps, the farthest in one piece, and the server sends the page's files compressed (a first visit is about 5.5 MB).
    Each shot is a real cricket stroke picked from the ball and your swipe, as Cricket 07 and the mobile games do
    it (webui/b3shots.js): forward and back-foot defence, the straight, cover, square and on drives, the flick,
    glance, late cut, cut, back-foot punch, pull, hook, sweep and slog sweep against spin, the lofted drives, the
    slog and the upper cut, each with its own bat path, follow-through and footwork (down on one knee for a sweep),
    and named after the ball. Behind you are the improvised strokes, riskier and each wanting its own ball: the
    scoop over the keeper, the paddle sweep, the ramp over the slips, the reverse sweep, the helicopter to a yorker
    and, with room made, the inside-out drive over cover. Your feet are yours if you want them: as the bowler runs
    in, W, S, E, A, D (or the footwork buttons, off until you turn them on in the 3D settings) take you forward, back,
    down the pitch (the earlier, the further, up to 1.5 m: a spinner's length ball becomes a half-volley, but miss it
    and you can be stumped) or across to either side; left alone, the length picks the foot. The arrows give eight
    directions (two together for a
    diagonal, down for behind). Your swipe leaves a streak on the screen. ⛶ (or F) fills the screen (landscape on
    a phone) with the score at the top, and a tap between balls (or *▶ Bowl*) bowls the next one. *Level* (Easy,
    Normal, Hard) widens or narrows the timing window; 🎥 (or C) switches to the TV camera behind the bowler, with
    the swipe turned to match. Sixes, fours and wickets are replayed side-on in slow motion (a tap skips; it can be
    turned off). *Practise in the nets* (under *?*) bowls balls that do not count, from pace, left-arm swing,
    off-spin or leg-spin as you pick, with a chart of every ball's timing, the runs and the average, then takes you
    back to the match ball. The ground is drawn as on television: bold mowing stripes, the fielding circle, real
    turf, cracks in the pitch and grain in the pads' leather and the bat's willow (photographed surfaces,
    compressed for the graphics card), a real afternoon sky with clouds whose light falls on the players, a crowd (drawn person by person: faces, caps, arms in the air) that jumps up for a boundary or a wicket, and a willow bat.
    The players wear their team's kit, painted on their bodies' shirts and trousers (the collar and cuffs in its
    second colour, darker side panels, names and numbers on the backs, a badge on the chest, a stripe down the
    trousers), batting and keeping gloves with a cuff in the team's colour, padded fingers and a leather palm,
    helmets in the team's colour (modelled in Blender: a shell with ear guards and a peak, padded inside, and a
    steel grille), caps with six panels and a curved bill, the umpire's wide-brimmed hat with its band, pads
    with rounded canes, knee rolls, a lining and straps, LED stumps with domed tops and bails shaped like real ones,
    and a bat with a flat face, a spine down its back and a ribbed grip. The fielding side is its real XI: the keeper is its keeper and
    the fielders are its players, each with his name and number on his back. Every player looks the same in every
    match (his appearance record, `engine/look.py`: skin and hair, height, build, face, beard, sunglasses, gear
    and bowling action, made from his id and, broadly, his nation; one set in `data/looks.json` wins, ready for a
    player creator), so a tall fast bowler stays tall. There are six head shapes, five of them from real head
    scans (see Credits), and close up a face moves: the jaw opens with effort or an appeal, the brows lift, a
    wicket or a boundary brings a smile or a frown once it is announced. Sleeves, shirt and trousers pull and
    fold with the arms and knees. Caps and helmets are fitted to
    each player's head (taller bodies carry the head higher, and a bigger skull gets a bigger cap) with the hair
    tucked under them; about half the players have stubble or a beard, and a third of those without a helmet wear
    sunglasses by day. Between balls nobody is a statue: fielders wait hands on hips or behind the back and
    shift their weight. A fielder runs in, bends down to a ground ball (or drops a knee behind it) and has it in
    his hand until he throws: underarm from close in, flat from the middle distance, a full throw from the deep.
    Catches are taken high with both hands or one-handed at full stretch, and he gets up off a dive with the ball.
    The keeper or bowler at the stumps takes the throw; the keeper moves across to a ball's line, dives for a wide
    edge, closes his gloves round the ball, and sweeps the bails off for a stumping (or throws, standing back). At a wicket the bowler, keeper, catcher (with the ball) and close fielders celebrate, the umpire gives the finger
    (and signals fours, sixes, wides and no balls), the batter drops his head and walks off; an lbw shout has the
    bowler turned to the umpire, arms up. Between balls *Tracking* (or T) shows the last ball as ball tracking draws
    it, on the empty pitch: its speed, where it pitched, what it met (pad, bat, edge or nothing) and whether it would
    have hit the stumps. Each batter has his own way of tapping the bat and picks it up as he reads
    the ball; his fingers grip the handle, and after a big shot the bottom hand comes off. The ramp opens the bat's
    face to the slips, the reverse sweep turns it over, and the helicopter goes right round over his head. Batters
    pick up speed from standing as they set off, glance at each other, carry the bat, stretch it to the crease
    and turn for the next run; one run out dives full length. A sweep goes down on one knee. Fast, medium,
    finger-spin and wrist-spin bowlers each have their own run-up and wrist action. The bowler runs on bent over after the release; the batter relaxes once his stroke is over, the bat
    down and out of his stride, and the non-striker gets back in his ground; a bowler who beats the bat by a whisker
    puts his hands on his head; the slips crouch low as the bowler arrives; the keeper lobs a ball he has gathered on to a slip. The camera keeps a square cut in the picture. At night each player throws four faint shadows from the floodlight towers. Against spin the camera
    rises to see over the keeper, who stands up to the stumps; the sightscreen is panelled.
    Not yet in a Test or with two players. See
    [docs/physics_play_research.md](docs/physics_play_research.md) and
    [docs/engine_overnight.md](docs/engine_overnight.md) (how other cricket games do it).
  - **Bowl yourself (3D bowling, a first version):** when your side bowls, the 🎯 *Bowl yourself* chip beside the
    plan bars (off until you turn it on) puts you at the bowler's end. Drag on the pitch (or the arrow keys) to
    put the marker where the ball should pitch: its colour and word say the length (yorker, full, good length,
    short) and the line. Pick the ball (keys 1-6): a quick's stock ball, outswinger, inswinger, slower ball,
    bouncer and yorker; a medium-pacer's cutters; a finger spinner's arm ball, top-spinner, flat and flighted ones;
    a wrist spinner's googly and flipper. *▶ Bowl* (or Space) starts the run-up; tap (or Space) as the meter's dot
    crosses its green mark, his front foot landing. On time the ball lands near the marker; off it, further away
    (a bowler's control, from his real wides and economy, and a long spell widen it too); very late, his foot may
    be over (a no-ball). Not tapping is a middling release; *Easy* has none. The engine still decides each ball:
    where yours pitched and passed the stumps tilts the odds as it did for real bowlers who bowled there
    (Hawk-Eye tracking: full and straight takes wickets and goes for runs, a good length outside off is hard to
    score from), the umpire calls the wide from where it passed, and the same length over and over is read (a
    yorker every ball loses its surprise). Bowled as real bowlers bowl, it gives the engine's own rates. The
    computer's batter then plays the stroke that shows the result: a cover drive for four, a thin edge to the
    keeper, beaten and bowled. The marks on the pitch are this over's balls (grey a dot, blue runs, green a
    boundary, red a wicket). A pale band along the marker shows how far his balls spread (two in three land
    inside it): wider for a wayward bowler, one tiring in a long spell, or one rattled after being hit; narrower for
    a confident one after good balls. *Controls: Swipe* (in *?*), for experts: as he runs in, one swipe up the screen bowls it,
    its length the length, where it ends the line, a bend the swing, a slow one the slower ball; a wobbly swipe is a
    worse release. Batters remember the over: after two or three of the same length, the ball that changes it
    beats the bat a little more often (bowled, lbw, caught behind); bowling the same ball over and over gains nothing.
    In a two-player match the bowler can bowl in 3D too; the batter picks this ball's intent (Leave, Block, Ground,
    Loft) and the length he expects. Read the bowler right and he is beaten less often; guess wrong and a little more.
    Both see afterwards what was bowled and what was expected.
  - **The score, as on TV**, in the 3D view: a bar with both batters' runs and balls, the target or partnership, the
    bowler's figures and this over is up at all times. When a batter is out a card shows his score (a duck walks past
    if he made none), and each over ends with a summary. The 2D field shows the cards too. Now and then a small
    panel shows the chase, the partnership, the bowlers or, in a series, league or career, the season so far
    ("412 runs this season"). On a wide screen the bar also shows the run rate and the rate required. A round map shows where the fielders are.
  - **Umpire reviews (DRS)** in the 3D view, against the computer: when an lbw or caught-behind decision goes against
    you, review it or accept it before the ball is scored. Ball tracking or a simulated edge trace then shows the
    answer. You have two reviews an innings (three in a Test) and keep one that overturns the decision or comes back
    as umpire's call; the score bar shows how many are left. The ball is played out, appeal and umpire's call included,
    before you are asked, and you can watch it again side on or end on, freeze it, and see where it pitched or whether
    there was a faint sound near the bat (the pad can make one too).
  - **Celebrations** in the 3D view: the picture cuts to the players for a fifty (bat raised, a glove touch), a hundred (helmet
    off, bat and helmet raised to the stands, his partner's pat on the shoulder), a 50 or 100 partnership (gloves, then
    both bats up), five wickets (the ball held up to both sides, the others clapping), a hat-trick and the win. During
    play the bowler, keeper and close fielders appeal, the batters acknowledge each other after a run, and a fielder
    beaten to the rope shows it; after a four or six the non-striker raises a glove, and the boundary boards show FOUR,
    SIX or WICKET as the crowd rises from the side the ball went. A tap moves on; a switch turns the shots off. See
    [docs/celebrations.md](docs/celebrations.md). A rain break brings a shower over the ground before play goes on.
  - **Stadiums**: each country has its own style of stand, roof, colours and mowing pattern, and 18 grounds have a
    layout of their own (some smaller New Zealand grounds share one), among them Lord's, the MCG, the SCG, Adelaide, Newlands, Galle, Dharamsala, Hagley Oval and Ahmedabad:
    grass banks, trees, hills, pavilions and a scoreboard that shows the score. They are drawn for the game, not
    measured from the real grounds. A match with no named ground is played at the made-up Meridian Park.
  - **Around the ground**: hills, streets, a skyline, water or parkland to suit each of those layouts, with team
    benches, photographers and ground staff behind the boards. *Ground view* in the ? panel looks round it between balls.
  - **Breaks in play** in the 3D view: the players walk off for lunch, tea and stumps, the umpires check the light, a
    hurt player is helped off, an Impact Player comes on, the new ball is handed over, and between innings the
    pitch is rolled and the crease painted again. Each lasts a few seconds; tap to skip it.
  - **Rain** in the 3D view: the sky darkens over the last three overs before it, a few drops fall in the last, and
    umbrellas go up in the open stands. When play stops the players hurry off and the ground staff run a sheet out
    over the pitch, with the rain splashing on the wet ground and on the camera's lens.
  - **Light and weather**: the sun moves, the shadows turn and the floodlights come on as the match goes on (or choose
    daylight or night in the ? panel). One wind moves the clouds and the flags; after rain the outfield is damp, and
    the ball rolls less far across it, until it dries. The pitch and the ball wear as the overs pass.
  - **Boundary sizes**: nearly 100 grounds have ropes of their own, most of them estimates from published ground guides
    (`engine/boundaries.py`). On a ball you bat or bowl yourself the distance in the direction of the hit can turn a
    four into a six, a six into a four or a catch, or the other way. Simulated balls are not changed by it.
  - **The ground**: a painted wall with its rail and gates under the stands, boundary boards that stay readable
    under lights, and sun shadows for every player by day, on phones' Fast graphics too. At night the crowd shows under the lights. See [docs/bowling_plan.md](docs/bowling_plan.md).
  - **Running and fielding** in the 3D view: feet stay planted as batters brake and turn at the crease and as the keeper
    moves across, a run-out is a quick pick-up and throw at every length of run, and a batter who is out walks off
    from the shot he played.
    How the players' movement was checked against films is in [docs/movement_checks.md](docs/movement_checks.md), how fast
    the view is, and what more speed would cost, in [docs/graphics_speed.md](docs/graphics_speed.md).
  - **Full screen**: choosing the next batter or bowler, declaring, skipping ahead and the end of the match all
    happen over the 3D view, without leaving it.
  - **Tests in 3D**: against the computer, *Play shots* and *Bowl yourself* beside the bars go down to the balls of an
    innings, in whites, with the red ball, a white sight screen and a pitch that wears by the day. *Over by over*
    goes back to the bars.
  - **Opponent captains: Expert / Average / Easy.** Expert is the engine's own best calls. Weaker computer
    captains sometimes make another call (bowler, next batter, a swap in the XI, the toss, the Impact Player
    moment), the less costly ones more often, so their mistakes are plausible. Measured over 900 IPL 2024 games:
    an expert side wins 51% against Expert, 56% against Average, 66% against Easy.
  - **Captaincy report:** every call you make is valued in runs against the computer's call, with the engine's
    own numbers (bowlers: this over plus the best way to bowl the rest; batters: the order still to come and the
    balls each can expect; XI: batting by slot plus the best overs the side can bowl). The results summary shows
    the total by decision type (and in wins), each match lists the calls where you differed. Toss and Impact
    Player calls are listed without a value.
- **Fantasy Draft:** you and computer teams draft 15-man squads in snake order from the player pool of chosen
  years (full-member internationals, optionally franchise leagues), then play a league with knockouts.
- **Auction:** an IPL-style auction, then a league. Players: everyone from a real league season (with its
  franchises, conditions and home grounds) or a range of years (as in the draft, with an optional home nation for
  overseas limits). IPL rules: Rs 120 crore purse, squads of 18-25 with at most 8 overseas, players in sets
  (marquee, then capped and uncapped batters, all-rounders, keepers, fast bowlers, spinners) at base prices,
  standard bid steps, an accelerated round for the unsold. **Retentions** before the auction: up to 6 players from
  the previous season's squad (or your last auction), 5 capped at Rs 18 / 14 / 11 / 18 / 14 crore and 2 uncapped
  at 4 crore; every unused slot is a **Right to Match** card (the buyer gets one final raise, then the old team
  matches or not). Bid live for your team (bid, pass, or bid up to a limit), or let the computer bid for you to
  the end of the set or the auction; every call shows what the computer would bid and why. Computer teams value a
  player by what he adds to their best XI in runs per match (the engine's own ratings), at the market rate for the
  money left. With a real season's players they know only what could be known before it: each player's record up
  to the year before, so a debutant with no record (Suryavanshi in 2025) is valued as an unknown newcomer with a
  small scouting hint, not on the seasons he has yet to play; the matches still use his full rating. **What you
  see** (season pools): realistic (default), each player's numbers as the teams know them, or hindsight, his real
  career numbers; either way an amber *unknown* / *little seen* tag marks a player the teams have barely seen play.
  Then the squads play a league, and you can captain your team.
- **Career:** a franchise league season after season, from a real season's squads (any of the 11 leagues). You
  run one franchise (or watch). Between seasons players age (age curves fitted from real careers), retire (the
  real chance at each age) or leave after going unsold twice, and draw a new season's form once the auction is
  over (no team bids knowing it); newcomers arrive: the
  players who really debuted in the league that year, then, once the real seasons run out, made-up youngsters
  copied from real debutants' rating profiles. A **mega auction** (retentions, Right to Match) every 1-5 seasons
  (3 by default, as the IPL) and **mini auctions** in between (keep players at their contract prices or release
  them). Computer teams bid, retain and release on what they can know before the season, while matches use how
  good each player really is: a player's real record before he joined the career, then what the career's own
  seasons showed of him (his matches in the league, and his cricket elsewhere drawn from his level), so a
  youngster who shines in your career gets noticed and a star who flops in it loses his value. **What you see**
  is set when the career starts: realistic (default) shows you the same in auctions, squads and the captain's
  player cards in matches; hindsight shows how good each player really is (careers saved before this setting
  keep hindsight). Play each
  season, captaining your side if you like; the career page keeps the honours (champions, your
  finish, most runs and wickets, MVP, each season's full results), the trophy count, career records across all
  seasons and every squad with ages and current ratings. Careers are kept in `results/careers/` and can be
  reopened at any time.
- **State career** (Career, league "Mushtaq Ali Trophy"): one of the 38 states season after season, from a real
  season with a Plate (2020-21, 2021-22, 2025-26 or 2026-27), keeping that season's format. The Plate winner goes up, the
  lowest Elite side goes down, and next season's Elite groups are dealt by finishing position. There is no auction:
  a state's squad carries over. Players age, find form and retire as in franchise career; the real 2021-22,
  2025-26 and 2026-27 seasons bring their debutants and the players who really changed state; seasons in between get about
  3 made-up newcomers per state (copies of real SMAT debutants, named from the state's own players) and a dozen
  uncapped players changing state. Squads stay between 16 and 22 (the least valuable players over 23 leave). The
  career page shows the season's groups, honours with who went up and down, your state's finish, squads and
  records.
- **IPL alongside a state career** (tick "Play the IPL alongside" when you start one; on by default): after each
  Trophy season the computer holds the IPL auction and plays the IPL season (a few seconds), with the same players,
  ageing and retiring together. The first IPL season after your start uses its real squads; then the season's real
  debutants and the best uncapped Trophy performers (by MVP points, Plate points discounted) join the auction pool,
  and past the real seasons the Trophy is where all the new Indian players come from. The IPL follows the real
  league while the data lasts (Gujarat and Lucknow join in 2022, mega auctions in 2022 and 2025, then every three
  years). The news says which of your players were noticed, who bought them and for how much, and how they did;
  squads show each player's IPL team, contract and IPL figures; the honours have each IPL champion with its full
  results. A player with an IPL contract is never dropped by his state. You don't run a franchise in this mode.
- **Saved runs:** "Save this run" on the results page keeps a run (any mode) under a name in `results/saved/`,
  so the next run doesn't overwrite it; the Saved runs mode lists them to open (the full results page), rename or
  delete. A saved league (an auction league or a League Season) of the same league can be retained from in a later
  auction, so a franchise can carry its squad from one auction season to the next.
- **Team Builder:** search the ~7,800 rated players, pick 11-15 (with more than 11 the captain picks the XI for
  each match) and save the team. Ten preset national squads are included.

For every run choose the format, the year and whose conditions to play in (full-member internationals or a league),
optionally venues, a replay code (the seed) and whether rain can interrupt play (on by default). The results page has a summary
(points tables with net run rate, knockouts, top performers, records), every match (Previous / Next, match report,
rain notes, run worm, Manhattan, win-probability and partnership charts, a wagon wheel by batter, a pitch map by
bowler with its average and top speed, a beehive (where each ball passed the stumps, how high) by batter and
each bowler's pace (in a match you captain, the balls you watched as you saw them: played in 3D or drawn by the
highlights, the last balls of a match too),
scorecard and innings log), sortable batting and bowling tables, *Best players* (points: official and balanced, and
any two players side by side: who won more matches for his side, batting, bowling, and the points a man owes to wins he
did not play in) and, after a draft or an auction, the squads (with prices). Saved teams go in `data/teams.json` (not in git).

### Hosting it for friends

`python web_ui.py --public` runs it as a website that several people can use at once. Each browser is its own
visitor (a cookie): its own simulation, draft, auction, saved teams, saved runs and careers, kept in
`results/visitors/<id>/`. Any number of two-player rooms can run at once, and the room shows the site's link to
send to the other player. Without `--public` nothing changes: one user, the folders above.

- **Password:** set `SITE_PASSWORD` and the browser asks for it once (any user name). Use one on the open internet.
- **Load:** at most `MAX_JOBS` simulations run at once (default 6), one for each visitor, rooms included; the next
  person is asked to try again in a minute. A tournament, draft or auction league may have up to 500 matches. It is one Python process, so they share one CPU core: a full IPL season takes about 8 s alone, longer
  when others are running. Memory: about 300 MB.
- **Housekeeping:** a run nobody has looked at for 15 minutes is stopped, idle rooms close after 3 hours, and a
  visitor's folder is deleted 30 days after their last visit. Each visitor keeps up to 100 teams, 30 saved runs and
  10 careers.
- **Usage:** the site counts the browsers that open it (device, system, country), the days they came, and the matches
  simulated and captained, in `results/usage.db`. Unlike visitors' folders this is never deleted. Set
  `STATS_PASSWORD` (a long one of your own, not the friends' password) and open `/stats` to see the totals; the button
  there leaves your own browsers out. No names, cookies or IP addresses are kept: different IP addresses are counted
  by a keyed hash (the key is `results/usage.key`; don't give it away with the database). Countries come from
  Cloudflare's `CF-IPCountry` header. The first start also counts what is still in the visitors' folders.
- **Caching:** each script's address holds its version, so a browser (and Cloudflare in front of the site) keeps it
  until it changes. With `SITE_PASSWORD` set only the visitor's own browser does.
- **Link previews:** a link to the site sent in a chat shows a title, a line and a picture (`webui/icons/share.png`).
  With `SITE_PASSWORD` set, chat apps cannot read the page, so they show the bare link.
- **One process only.** Runs in progress live in memory, so don't run several copies behind a load balancer, and
  don't use hosts that pause or multiply the app between requests (serverless platforms such as Cloud Run or
  Vercel).

It listens on `$PORT` (or `--port`) on all addresses; `--host 127.0.0.1` keeps it to this computer, for a tunnel.
It needs HTTPS in front of it (a tunnel or a proxy); it serves plain HTTP itself, with `waitress`.

**On your own server with Docker** (the `Dockerfile` and `docker-compose.yml` here):

```bash
SITE_PASSWORD='choose-one' docker compose up -d --build
```

(or put `SITE_PASSWORD=...` in a `.env` file next to `docker-compose.yml`; git ignores it). This runs it as an
unprivileged user in one container, reachable only from that computer on
`http://127.0.0.1:5070`, with a 768 MB memory cap and the visitors' folders in a Docker volume (they survive
restarts and upgrades). `STATS_PASSWORD` goes in the same `.env`. To put it on the internet, point a
[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) at
it: give it its own hostname (e.g. `cricket.example.com`), not a path under another site, because the page calls
`/api/...` from the root. In the tunnel's `config.yml`, before the final 404 rule:

```yaml
  - hostname: cricket.example.com
    service: http://localhost:5070
```

then `cloudflared tunnel route dns <tunnel> cricket.example.com` and restart cloudflared. To upgrade:
`git pull && docker compose up -d --build`.

**Moving to another server.** Everything worth keeping is in the volume. Keep the hostname: visitors' cookies belong
to it, and without them they lose their saved runs and careers. Clone into a folder of the same name (it names the
volume), copy `.env`, stop the old container and pack the volume; then on the new server make the empty volume, unpack
into it (this keeps the dates, which decide when a folder is deleted, and the owner), start, and point the tunnel there:

```bash
docker compose stop          # old server, as root, in the project's folder
tar czf cricket.tgz -C "$(docker volume inspect -f '{{.Mountpoint}}' cricket_cricket-results)" .
docker compose up --no-start --build          # new server, with cricket.tgz copied there
tar xzpf cricket.tgz --numeric-owner -C "$(docker volume inspect -f '{{.Mountpoint}}' cricket_cricket-results)"
docker compose up -d
```

The same `tar czf` line, without the stop, is a backup.

**Without a server:** run `python web_ui.py --public --host 127.0.0.1` on your computer and
`cloudflared tunnel --url http://localhost:5070`, which prints a temporary `https://….trycloudflare.com` link. It
works while your computer is on.

**On a hosting service:** anything that runs a Dockerfile as one always-on instance with about 512 MB works,
e.g. Fly.io (a shared-cpu-1x machine with 512 MB; turn off auto-stop and run one machine: `fly deploy --ha=false`)
or Render (a paid instance: the free one has 0.1 CPU, which makes drafts and seasons slow, and sleeps when idle).
Without a volume, saved runs are lost when the service restarts.

### From Python

```python
from engine import simulate_match, scorecard_text, match_report
from engine.data import search

print(search("t20", "Kohli"))   # [('ba607b88', 'V Kohli', 'India'), ...]  (Cricsheet id, name, team)

def ids(names, fmt="t20"):
    return [next(pid for pid, name, team in search(fmt, n) if name == n) for n in names]

india = {"name": "India", "players": ids([
    "Rohit Sharma", "Shubman Gill", "V Kohli", "SA Yadav", "HH Pandya", "RR Pant",
    "RA Jadeja", "AR Patel", "Kuldeep Yadav", "JJ Bumrah", "Arshdeep Singh"])}
australia = {"name": "Australia", "players": ids([
    "TM Head", "MR Marsh", "JP Inglis", "GJ Maxwell", "MP Stoinis", "TH David",
    "MS Wade", "PJ Cummins", "MA Starc", "A Zampa", "JR Hazlewood"])}

card = simulate_match(india, australia, fmt="t20", comp="t20i_full", year=2024,
                      venue="Wankhede Stadium, Mumbai", seed=1)
print(scorecard_text(card))     # full text scorecard
print(match_report(card))       # short narrative report
```

`card` is a JSON-ready dict with batting and bowling cards, fall of wickets, partnerships, over-by-over runs and
win probability (for worm and Manhattan charts), events (milestones, wickets, big overs, hat-tricks), the turning
point, an impact score per player, the player of the match and the result.

Useful options:

| Argument | Meaning |
|---|---|
| `fmt` | `"t20"` or `"odi"` |
| `comp`, `year` | whose conditions to play in: `"t20i_full"` / `"odi_full"` (full-member internationals) or a league (`"ipl"`, `"bbl"`, `"psl"`, `"cpl"`, `"sat"`, `"ilt"`, `"bpl"`, `"lpl"`, `"mlc"`, `"ntb"`, `"ssm"`) |
| `venue` | ground name; known grounds have a fitted scoring factor |
| `seed` | makes the match reproducible |
| team `"squad": [ids]` | give 12+ players and let the captain pick a balanced XI |
| team `"order"`, `"keeper"`, `"captain"` | override the batting order, keeper and captain |
| team `"years": [2007, 2011]` | rate the players on those years (and use their batting slots of then) |
| team `"years_mode"` | `"blend"` (default: shrunk toward the career) or `"only"` (those years alone) |
| team `"overseas"`, `"max_overseas"` | league overseas players and the limit per XI (IPL 4, BBL 3) |
| `rain_on` | rain interruptions for the host country, with DLS targets (default off in the library) |
| `impact_player` | IPL Impact Player rule (default: on for IPL from 2023) |

**Picking the XI from a squad.** With more than 11 players the captain picks the XI for each match. Skill is
each player's expected runs value per match from his ratings (batting weighted by the balls his position faces,
bowling by the overs he bowls); how selectors trade that against keeping, team balance (4-6 specialist bowlers),
spin-friendly venues and experience is learned from every real full-member XI since 2003/2006
(`engine/selection.py`, `python -m engine.fit.fit_selection`). Each match the ratings are redrawn within their
uncertainty, so clear leaders always play and close calls rotate. Same seed, same XI.

**Impact Player (IPL 2023 onwards).** The engine uses the substitute *rationally* instead of copying how teams
use it (`engine/impact.py`). Every decision compares, in runs, what the side gains by using it now with what waiting
is worth. The XI is chosen after the toss with the substitute plan in mind (for example, start with an extra bowler
and bring in a batter only if wickets fall early). A batter can come in at any wicket, valued against the chance of
a later collapse taken from real innings in the same position; a bowler or all-rounder can come in at the end of
any over (often for a bowler who has bowled out); otherwise the swap is made at the innings break. The scorecard
marks the two players with ↑ in and ↓ out, and both are credited with the appearance.

**Rain and DLS.** With rain on, a match is interrupted as often as real matches in the host country are (from
Cricsheet: about a quarter of ODIs in Sri Lanka and the West Indies, a fifth in England, under a tenth in India,
Pakistan and Australia), replaying a real match's pattern: overs lost before the start, the first innings ended
early, the chase reduced, or play stopped for good. Targets and par scores use the DLS Standard Edition formulas
with a resource table in the Duckworth-Lewis form: how resources fall with overs is fitted to what a side scores in
a shortened innings, the cost of wickets to real innings. The targets come out close to the official table's (a
20-over ODI chase: 56.6% of the resources, as in the official table) and are fair: a chase revised by DLS is won about
as often as a normal one. A chase needs 20 overs (ODI) or 5 (T20) for a result. Bowler quotas shrink with the
innings; the powerplay is scaled, and the last overs are death overs however short the innings (`engine/rain.py`).

Historical teams and drafts from Python:

```python
from engine.history import historical_team
from engine.draft import Draft

aus = historical_team("odi", "Australia", 2003, 2007)    # {"name", "squad", "years"}
ind = historical_team("odi", "India", 2011, 2011)
card = simulate_match(aus, ind, fmt="odi", comp="odi_full", year=2011, seed=1)

d = Draft("t20", 2015, 2025, ["London", "Mumbai", "Sydney", "Cape Town"], user=None, seed=1)
d.run_cpu()                                              # computer drafts every team
teams = d.team_specs()                                   # ready for play_tournament
```

Teams from different eras can meet. Ratings are relative to each player's own era, so the 2007 Australians can play
the 2023 Indians under 2023 conditions, or under 2007 conditions.

## Test matches

In the browser: on the home screen choose **Test** under the two teams and press Play to captain a Test at
once (your side at home). Or choose **Match / Series** or **Classic Series** and press **Test** in the Format
chips at the top of the options: the two teams change to the same nations' Test sides, and the team lists show
only sides that can play the format. Choose 1, 2, 3 or 5 Tests and where the series is played:
the first side's country, the second's, or neutral grounds. The host's grounds are used in turn, with its weather,
and the home side gets the edge real home sides have. The results show the series score with draws, each match's
four innings, a day-by-day strip (lunch, tea, stumps), the lead over the match, and Test batting and bowling
tables.

**Tests in other modes.** The Format chips offer Test in a **Tournament** and a **Classic Tournament** (a league
of Tests with a World Test Championship table: 12 points a win, 6 a tie, 4 a draw, ordered by the share of points
won; each league Test is at the first-named side's home; a drawn knockout goes to the side ahead on first
innings, else to the higher-placed side), in a **Fantasy draft** (squads of 15 from the Test players of the
years you choose, then a league of Tests) and in an **Auction** from a range of years. The **World Test
Championship** mode plays a cycle: every side plays six series, three at home and three away (fewer with under
seven sides), of 1, 2, 3 or 5 Tests, and the top two meet in a final at Lord's. A **League season** has its own
Format choice under More options: T20 as the season was played, or the same squads, fixtures and playoffs as ODIs
or Tests, in international conditions of that year. The season's overseas limit holds in every XI (the Test XI
picker leaves out the weakest overseas player until it does). In Tests a side plays its home Tests at its own
ground when that is a Test ground, otherwise round the country's Test grounds, and neither side has the home edge,
since both are from the league's country. The Mushtaq Ali Trophy is a T20 competition: there the chips do not
offer Test.

**A Test career.** Under Career choose **Test cricket (the Test nations)**, a starting year from 2005 and your
nation. Each season every nation plays every other (home and away, or once), the table is the Championship's
and the top two play a final. Players age on curves fitted from real Test careers, retire at the real rate for
their age, and are followed by the players who really made their debuts (made-up players once the real years run
out). There is no auction. Starting one takes about 20 seconds. Retirement goes by age alone, so a great player
can retire as early as an ordinary one.

**Length of a Test, day-night Tests.** A Match / Series, a Classic Series and a two-player room can set a Test
to three, four, five or six days, or timeless (played to a finish, nobody declares; left drawn if it is still
going after ten days), and can make it a day-night Test: with the pink ball wickets fall about a fifth faster
and the scoring rate is unchanged, as in the 25 day-night Tests played to 2025. On the last day the captains
shake hands in the last hour (15 overs) when no result is possible.

**Batting with the tail.** With seven or more wickets down a batter left with a tailender farms the strike as
real sides do: he turns down singles early in the over, takes one off the fourth or fifth ball and hits out,
scoring about a quarter faster and getting out about half again as often, while the tailender faces less and
lasts longer. With the last man in the batter takes 55% of the strike (57% in real Tests; 46% before this). When
you captain, a **Farm** chip beside the bars turns it off for your side ("Just bat").

**Injuries.** A batter retires hurt about once in 20 Tests and a fielder goes off for good about once in 25, the
rates in the real scorecards. Most take no further part: the side bats a man short, or, from 2019 and when it has
a squad to choose from, a like-for-like replacement comes in (three times in four, as in real Tests).

**Earlier eras.** A Test of a year before 2001 uses that decade's scoring and its length of day: the 1950s
bowled about 113 six-ball overs a day, the 1980s 87. Sides of each decade from the 1900s to the 1990s score
within 3% of that decade's real runs per wicket and run rate in 9 of 10 decades, and draw about as often as
those Tests really did (1950s: 31% real, 33% simulated).

**Opponent captains in a Test.** Expert / Average / Easy apply to Tests too. A weaker captain sometimes gives
the over to the wrong bowler and misjudges a declaration or the follow-on. Measured over 1,500 Tests between
two identical sides, for three different sides, the expert captain's share (wins plus half the draws) was 50
to 54% against Average and 58 to 64% against Easy.

**Two players:** host a room with Format set to Test. Each person picks a Test side (a saved team or a nation
from any era), the host chooses one Test or a series of 2, 3 or 5 and where it is played (neutral grounds, the
host player's country or the guest's). Every Test of a series is played, unless the host sets the series to
stop once it is decided. Each person makes their own side's calls; both
choose their XI at the same time, and both see the result at the same time. The host can also choose a draft
or an auction of Test players, the length of a Test and day or day-night Tests.

**Default Test teams:** nine "… Test 2025" squads come with the program. If your saved-teams file was made
before they existed, they are added to it the next time the teams are loaded (once: one you delete stays
deleted). A nation's side named for another format ("India T20 2024" in a Test) is refused before the run
starts, with the players that have no record in that format and the side to choose instead.

**IPL sides in ODIs and Tests:** a franchise (or your own team) can play any format. A player with no record in
it is rated from another format he played: an ODI from his T20 record, a Test from his ODI record or else his
T20 one (engine/stand_in.py), using his ball-by-ball record ahead of a thin one known only from career totals. The
estimate is learned from the players rated in both formats, so it keeps his place among players of his role but
pulls him toward average, more for Tests, and XI selection treats it as uncertain. His first-class record (for a
Test) or List A record (for an ODI), where his Wikipedia infobox shows one, sharpens it: a good first-class batting
average means fewer dismissals, a tight first-class economy fewer runs conceded, and his overs a match come from his
domestic ones. How much weight these get is learned from Test players' domestic records with their Tests taken out,
and a domestic measure is used only where it predicts players it wasn't fitted on better than the estimate without
it: first-class average and economy for Tests, List A average and economy for ODIs, but not domestic strike rates.
Every estimate also gets a small correction for the player's home country (a Bangladeshi bowler takes fewer Test
wickets than his T20 record suggests, an Indian or South African one more), which predicts better out of sample too. The set-up screen marks those players with a * and says how many there are and
whose domestic records were used. When you captain a side and pick its XI, their lines show what their estimate
comes to ("est. bat avg 34.1, SR 52.5"), what it is estimated from, and their first-class or List A record. Only
a side with a player rated in no format at all is refused.

Every Test also shows **Win, draw or loss**: the chance of each result after every over, in three bands. It
comes from a table made by playing 20,000 Tests between equal sides, so it knows the score, the wickets and the
time left but not which side is stronger. The same table gives each player's impact (how much he moved his
side's chances, which with runs and wickets picks the player of the match and of the series) and the turning
point (the session that moved the match most towards the winner). A series of three Tests or more lists Test
records: hundreds, doubles and triples, carrying the bat, a hundred in each innings, best match bowling,
ten-wicket matches, hat-tricks, the best partnership for each wicket, the highest successful chases.

```python
from engine import history, match_report
from engine.test_series import play_test_series

wi = history.historical_team("test", "West Indies", 1980, 1985)
aus = history.historical_team("test", "Australia", 1999, 2003)
res = play_test_series(wi, aus, n=5, year=1984, seed=1)        # in the West Indies; host="Australia" / "neutral"
print(res["result"])                                           # e.g. "West Indies 1980-85 won the series 2-1"
print(match_report(res["matches"][0]))                         # the first Test, day by day
```

A single Test: `simulate_match(a, b, fmt="test", year=2024, venue="Lord's", seed=1)`.

## Series and tournaments

```bash
python -m engine.tournament examples/t20_world_cup_style.json --out results/wc
python -m engine.tournament examples/odi_series_india_australia.json --out results/series
```

This prints the points tables (with net run rate), knockout results, winner, player of the series and top performers.
It writes `summary.json` (tables, knockouts, batting / bowling / fielding stats, records, MVP rankings) plus
`matches/NNN.json` and `NNN.txt` (full and text scorecard) for every match. Players in the config can be given by
name or Cricsheet ID, and a 12+ player `squad` lets the captain pick the XI.

From Python:

```python
from engine.tournament import play_series, play_tournament, save
res = play_tournament(teams, fmt="t20", comp="t20i_full", year=2024,
                      groups=2, knockout="semis", seed=1)   # or knockout="ipl" / "final" / "none"
save(res, "results/my_cup")
```

- **League stage:** single or double round robin (`rounds`), optionally in groups.
- **Knockouts:** semi-finals (1v4, 2v3; with two groups A1vB2, B1vA2), IPL-style playoffs (Qualifier 1,
  Eliminator, Qualifier 2, Final), a final, or none. For India's domestic cups also `"qf"` (quarter-finals 1v8,
  4v5, 2v7, 3v6), `"pre_qf"` (the lowest seeds play preliminary quarter-finals for the last places),
  `"super_league"` (the qualifiers play two round-robin groups, the winners meet in the final) and
  `"super_league_semis"`. Qualifiers from several groups
  are seeded by group position, then points and NRR, and group-mates are kept apart where possible. `advance` can
  differ per group (a list), `win_points=4` gives India's 4 points a win, and `plate={"teams": [...]}` plays a
  second division in the same run (its own league and final; `advance` sends its top sides into the knockouts)
  and reports the promoted and relegated sides.
- **Points table:** ordered by points, then wins, then net run rate (as ICC events and the IPL do); net run rate
  by the ICC method (a side bowled out is charged its full quota of overs; super
  overs don't count; in a DLS match the side batting first is credited with the par score in the chase's overs;
  no-results earn a point each and are left out). With `rain=True`, knockouts get a reserve day, after which the
  higher-placed side goes through. "Higher-placed" is the side's qualifying rank, not the order the two sides are
  named in, so a tied or washed-out final goes to the side that finished higher in the league.
- **Winning runs:** a chase ends at the winning run, as the Laws say (Law 16.6): a two off the last ball when one
  is needed counts one, a boundary counts in full, and a wide or no-ball that settles it ends it with its penalty run.
- **Records:** highest and lowest totals, top scores, best figures, fastest 50s and 100s, biggest and narrowest wins,
  super overs.
- **MVP rankings:**
  - *official*: win probability added; it also picks the player of the series;
  - the player of the match: the balanced score below plus win probability added converted into runs (a whole win
    is worth about 150 runs in a T20, from the chase win model), so a match-winning 70 beats a 6 off 3 balls;
  - *balanced*: runs + 25 per wicket + 5 per catch/stumping + 25 per team win, plus strike-rate and economy
    bonuses.

## How it works

1. **Data** (matches to 21 December 2026): [Cricsheet](https://cricsheet.org) ball-by-ball files for ODIs, T20Is, Tests, eleven T20 leagues, the
   Syed Mushtaq Ali Trophy (India's domestic T20) and three first-class competitions (County Championship,
   Sheffield Shield, Plunket Shield: they rate Test players' and county players' long-format skills together), plus Wikipedia/Wikidata for batting hand, bowling type, and career
   totals of Afghanistan players (Cricsheet withholds Afghanistan matches) and of ODI players from before Cricsheet
   (1971-2002). Pre-2002 strike rates come from
   Wikipedia's match summaries (top scorers' runs and balls in about 1,600 pre-2002 ODIs), corrected for the
   top-scorer bias measured on 2003-12 matches where Cricsheet has the truth.
2. **Ratings**: every player gets batting and bowling indexes for runs, dismissals, dots, fours and sixes, overall
   and by phase (powerplay / middle / death). They are fitted with three things:
   - **opponent adjustment**: runs against weak attacks count for less;
   - **shrinkage**: small samples are pulled toward the player's role and team, so a debut 98* doesn't make a star;
   - **era adjustment**: everyone is rated against their contemporaries.

   They are checked by predicting 2024-26 from data up to 2023.
3. **Engine**: every delivery's outcome comes from baseline × batter × bowler, adjusted by the match situation. The
   situation effects are learned from real matches, not hand-tuned:
   - settling in (new batters score slowly);
   - intent when setting a total or chasing (a DLS-style par / pressure model);
   - batting hand v bowling type;
   - venue, and the day's pitch (internationals);
   - pace v spin: each ground's edge for spinners over seamers, plus the day's (a turner one day, a green top the
     next), fitted from how spinners and seamers did against expectation in every real match since 2012.

   Captains plan the whole bowling innings from each bowler's real usage (bowling more of whichever type the pitch
   helps) and react during it: a bowler going for more than expected loses overs and a wicket-taker can be kept
   on, as much as real captains do (fitted on every over since 2015), pick XIs from squads (learned from real
   selections), choose batting orders from position history, and make toss decisions at real rates. Ties go to
   super overs. Rain, DLS and the Impact Player are described above.

Design and decisions: [`docs/engine_design.md`](docs/engine_design.md). Calibration log:
[`docs/engine_progress.md`](docs/engine_progress.md).

## Does it look like real cricket?

`python -m engine.calibrate` re-plays real matches (484 full-member T20Is 2021-26, 355 IPL games 2022-26, 732
full-member ODIs 2015-26) with the real XIs, batting orders, toss, venue and year. It then compares the simulated
results with what happened:

| First innings | Real T20I | Sim | Real IPL | Sim | Real ODI | Sim |
|---|---|---|---|---|---|---|
| Average total | 168.8 | 167.5 | 186.3 | 187.4 | 267.5 | 266.4 |
| Spread (SD) | 37.7 | 38.8 | 35.2 | 34.4 | 69.7 | 70.8 |
| Wickets | 6.74 | 6.77 | 6.28 | 6.40 | 8.08 | 8.07 |
| Powerplay / death run rate | 8.01 / 9.94 | 8.03 / 9.99 | 9.08 / 11.04 | 9.13 / 11.11 | 4.87 / 7.95 | 4.77 / 7.75 |

Known gaps: too many all-out innings (T20I 17% v 12.6%) and too few ODI hundreds (-13%). Details are in
[`docs/engine_progress.md`](docs/engine_progress.md).

Test matches (`python -m engine.calibrate --suite test`: the 473 Tests between full members of 2015-26, each
replayed 8 times):

| | Real | Sim |
|---|---|---|
| Runs per wicket / run rate | 30.8 / 3.31 | 30.8 / 3.34 |
| First-innings total, mean / spread (SD) | 332 / 137 | 330 / 142 |
| Won by an innings / by runs / by wickets | 18.6 / 42.3 / 26.0% | 17.6 / 37.3 / 26.8% |
| Draws | 13.1% | 18.2% |
| Home wins | 53.4% | 51.3% |
| Over in 3 days or fewer / on day 4 / went to day 5 | 19.7 / 33.4 / 46.9% | 24.0 / 32.5 / 43.5% |
| Declarations / hundreds / five-fors per match | 0.54 / 1.73 / 1.30 | 0.54 / 1.66 / 1.08 |
| Spin's share of overs | 40.5% | 38.9% |

29 of the plan's 32 targets are met. Known gaps: too many draws (and so too few wins by runs), because real
sides finish more Tests on the last day; too few five-fors. Details are in
[`docs/test_design.md`](docs/test_design.md) ("Phase 3").

First-class matches (`python -m engine.calibrate --suite fc`: all 2,056 County Championship, Sheffield Shield and
Plunket Shield matches on Cricsheet, 2012-26, each replayed twice) meet 27 of the same 32 targets: runs per wicket
31.3 v 31.4, draws 36.2% v 37.0%. Known gaps: no home edge (home sides win 32.7% v 36.6%), first innings 4% high,
chases of 200-299 won too rarely. Details: [`docs/first_class_design.md`](docs/first_class_design.md).

## Rebuilding the data

The repository includes the derived data (ratings and fitted tables) so the engine works straight after cloning.
To rebuild everything from scratch, for example each season:

```bash
python scripts/fetch_cricsheet.py      # downloads Cricsheet zips into data/raw/ (cached; --refresh to update)
python scripts/build_raw_stats.py      # per-player raw stats with phase splits (ODI, T20, leagues, Tests)
python scripts/build_afghanistan.py    # Afghanistan players from Wikipedia (Cricsheet withholds their matches)
python scripts/fetch_styles.py         # batting hand, bowling type, domestic records from Wikipedia (cached, ~10 min first time)
python scripts/fetch_details.py        # the same facts for everybody else in the newest squads, by Cricinfo number (~4 min)
python scripts/apply_details.py        # puts them into the ratings without fitting them again
python scripts/build_pre2002.py        # pre-2002 ODI players' career totals from Wikipedia lists
python scripts/fetch_wiki_matches.py   # ODI match summaries (top scorers' runs and balls), cached
python scripts/build_pre_tests.py      # Test career totals since 1877 and the era table; needs the old Test
                                       #   simulator's folder beside this one (--source), see Credits
python scripts/build_ratings.py        # player ratings -> data/ratings_{odi,t20,test}.json (+ _years, _comps),
                                       #   batting positions -> data/engine/positions_{odi,t20,test}.json
python scripts/build_league_presets.py # every season of 11 leagues (+ home grounds) -> data/league_seasons.json
python scripts/build_home_grounds.py   # national sides' home grounds -> data/home_grounds.json
python scripts/fetch_state_squads.py   # state squads of 2016-17 and 2022-23 to 2024-25 from old versions of Wikipedia's pages (~8 min first time)
python scripts/build_domestic_presets.py # Mushtaq Ali Trophy seasons -> data/domestic_seasons.json
python scripts/build_first_class_presets.py # County Championship, Sheffield and Plunket Shield seasons -> data/first_class_seasons.json
python scripts/build_surfaces.py       # the 3D view's real sky and the relief on the pitch, grass, pads and bat -> webui/b3tex/ (Poly Haven's CC0 assets; needs Node)
blender -b --factory-startup --python scripts/build_gear.py  # the 3D view's helmet, cap, umpire's hat, bat, pads, stumps and bails -> webui/b3gear.bin (modelled from numbers; Blender 5.x, the portable zip will do)
python scripts/build_body.py           # the 3D view's people -> webui/b3model.bin + webui/b3tex/ (MakeHuman's CC0 assets, downloaded by hand into data/raw/makehuman/)
python scripts/build_stadium_textures.py # the 3D view's trees and spectators -> webui/b3tex/canopy.webp and supporters.webp (drawn by the script; needs NumPy, OpenCV and Pillow)
python scripts/fit_heads.py            # five players' head shapes from real head scans -> webui/b3heads.bin (HSRD-100 scans, downloaded by hand into data/raw/heads/; needs NumPy and SciPy)
python scripts/fetch_mocap.py          # free motion capture for fielding and running (65 CMU clips, ~25 MB) -> data/raw/mocap/cmu/
blender -b --factory-startup --python scripts/fbx_to_bvh.py  # the bowling pack's FBX -> data/raw/mocap/unity_bowling/bvh/ (only with the pack: see Credits)
python scripts/build_moves.py          # the motion-capture moves the 3D view plays (after the lines above) -> webui/b3moves.json, and webui/b3bowl.json with the pack
python scripts/build_icons.py          # the app icons, the link preview picture and the web manifest -> webui/icons/, webui/app.webmanifest (needs Playwright)
python scripts/build_hawkeye.py        # ball-tracking tables for the 3D view and highlights -> webui/hawkeye_data.js (downloads ~145 MB into data/raw/hawkeye/ first)
python -m engine.fit.fit_basics        # dismissal mix, run splits, extras, free hit (Tests: add "test")
python -m engine.fit.probe_test        # Test data probes (cell sizes and raw rates; docs/test_design.md)
python -m engine.fit.fit_test_situation # Tests: settling in, pitch wear, ball age, innings x wickets x lead
python -m engine.fit.fit_test_captain  # Tests: declarations, follow-on, bowling spells, toss (after the line above)
python -m engine.fit.fit_test_aggression  # Tests: the runs-v-risk curve a person's bars move along (after fit_test_situation)
python -m engine.fit.fit_test_tail     # Tests: batting with the tail, by ball of the over (after fit_test_situation)
python -m engine.fit.fit_test_conditions # Tests: hosts, overs lost in a day, home edge, spin edge by ground
python -m engine.fit.fit_test_venues   # Tests: venue factors and the pitch of the day (replays; after the line above)
python scripts/build_home_grounds.py   # home grounds, and each host's Test grounds (after fit_test_conditions)
python scripts/build_test_presets.py   # the preset Test squads ("India Test 2025" ...) into the saved-team lists
python -m engine.fit.fit_wdl           # Tests: the win / draw / loss table (20,000 simulated Tests, minutes; redo after any Test recalibration)
python -m engine.fit.fit_situation     # settling in, intent, par, win probability, matchups
python -m engine.fit.fit_toss          # toss decisions
python -m engine.fit.fit_venues        # venue factors and pitch variation (~25 min: replays every real match)
python -m engine.fit.fit_selection     # XI selection model
python -m engine.fit.fit_impact        # Impact Player tables (balls still to come, real wicket timelines)
python -m engine.fit.fit_rain          # rain profiles by host country
python -m engine.fit.fit_dls           # DLS resources (after the other fits: it replays shortened matches)
python -m engine.fit.fit_spin          # pace v spin edge by venue and day
python -m engine.fit.fit_reactive      # reactive bowling changes
python -m engine.fit.fit_career        # career mode: age curves, season form, retirements
python -m engine.fit.fit_depth         # T20 batting depth still to come, a trend that extrapolates (after fit_situation)
python -m engine.calibrate             # compare simulated v real
python -m engine.calibrate --suite test # the same for Test matches (targets and gates of the plan)
python -m engine.calibrate --suite fc  # the same for first-class matches (County, Sheffield and Plunket Shield)
python tests/run_all.py                # every test script, as many at a time as memory allows; -j 1: one by one
python tests/run_all.py --changed      # only the scripts that changes since origin/main can affect
python tests/test_golden.py            # 63 fixed matches still play exactly as recorded (--write: record them again)
python tests/test_golden_tests.py      # the same for 26 fixed Tests
python tests/test_test_data.py         # Test ratings: players of every era load and rate sensibly
python tests/test_test_engine.py       # Test matches: laws and bookkeeping, every result type, seeds
python tests/test_test_calibration.py  # Test matches: 200 fixed Tests inside wide bands, weather, home edge
python tests/test_test_series.py       # Test series: result, host and grounds, stats, report, a run through the server
python tests/test_test_records.py      # Test records; win / draw / loss chances, impact, turning point, rankings
python tests/test_test_control.py      # captaining a Test: each decision, the bars, the pace, the report, the server
python tests/test_test_two_players.py  # two people captain a Test, a Test room on the server, default Test teams, error messages
python tests/test_test_tournament.py   # Test tournaments, the World Test Championship, weaker Test captains, Test drafts and auctions
python tests/test_test_eras.py         # era factors, Test matchups, the computer's new ball, the learned Test XI
python tests/test_test_career.py       # the Test career and its server routes
python tests/test_test_conditions.py   # length of a Test, timeless and day-night Tests, the last hour, injuries
python tests/test_test_tail.py         # batting with the tail: farming the strike, a person's switch
python tests/test_engine.py            # laws and bookkeeping invariants
python tests/test_tournament.py        # points, net run rate, stats totals, knockout structure
python tests/test_domestic.py          # Mushtaq Ali Trophy seasons are complete and play through
python tests/test_first_class.py       # first-class seasons: points, bonus points, fixtures, every season, the server
python tests/test_state_career.py      # state career: promotion, relegation, squads, the IPL alongside, the server
python tests/test_selection.py         # also test_history.py, test_draft.py
python tests/test_shots.py             # shots played in 3D: intent sets the bars, quality moves the odds, contact (middle/edge/miss) conditions the ball; calibration kept
python tests/test_ready.py             # the ball worked out in the run-up for every shot is the ball the engine then scores
python tests/test_ballphys.py          # the 3D view's ball physics against published numbers (swing, bounce, spin, pitches, running), where the bat met the ball, its people (IK, no skating feet, the bowler's release) and the tracking tables (lengths, speeds, wagon wheel) and the strokes picked for a ball and a swipe; matches the page's copy
python tests/test_regressions.py       # the winning run, no-ball before wide, knockout tie-breaks, team saves, one answer per question
python tests/test_show.py              # the 3D view's score bar and cards against the scorecards of whole matches
python tests/test_usage.py             # the hosted site's usage counts: who is counted, matches captained, the owner's page
python tests/test_tutorial.py          # the first-visit 3D tutorial: when it opens, every practice ball is a fair one, what each lesson accepts (needs Node)
python tests/test_live_play.py         # the live 3D screen without a GPU: ball numbering, timing taps, quality steps, quick start
python tests/test_arms.py              # 3D poses: no arm inside the chest or the shoulders, in strokes, stances and fielding
python tests/test_season_book.py       # the players' numbers so far in a series, season or career
python tests/test_boundaries.py        # boundary sizes: the engine and the page agree on every hit
python tests/test_daylight.py          # the light, the wear and the drying ground follow the match (needs Node)
python tests/test_grounds.py           # every ground has its country, a chosen pitch reaches the match and the 3D view
python tests/test_drs.py               # reviews: when one is offered, how many are kept, and never another ball of the match changed
python tests/test_test_balls.py        # a Test played ball by ball by the person
python tests/test_animation.py         # 3D poses: the bat meets the ball, the bowler's release, fielders' runs and pickups, running between the wickets
python tests/test_run_outs.py          # 3D run-outs and singles: a real pick-up and throw every time, nobody standing about with the ball (needs Node)
```

Optional checks: `python scripts/validate_ratings.py` (out-of-sample test of the ratings) and
`python scripts/verify_players.py` (raw stats v Wikipedia career figures).

## Rust port

The engine is ported to Rust so it can run in phone apps and in the browser without Python
(`docs/rust_rewrite_plan.md`). Python stays the reference: for the same seed the Rust engine has to play the same
match, ball by ball, checked against the golden file. Done so far: the workspace (phase 0); Python's `random`
module and number rules (`round`, `//`, `%`, `sum`, `max`), reproduced bit for bit against 14 million draws that
Python wrote (phase 1); the data: the ratings, the engine tables and `data.player` with stand-ins and
year-range ratings, every one of 150,392 players identical to Python's (phase 2); every T20 and ODI the
computer plays (fixed XIs or squads, rain and DLS, the Impact Player, weaker captains), identical to Python's ball
by ball (phases 3a and 3b); and series and tournaments with points tables and knockouts, so all 63 golden matches
are identical, 6-17 times faster than Python (phase 4); and competitions in full: every knockout format, the Plate,
statistics and records, historical teams, the text scorecard and match report (phase 5); and captaining: every
question a person is asked and every answer, ball by ball, one side or both (phase 6); and Test matches: series,
tournaments, the World Test Championship and captaining them (phase 7); and first-class seasons, drafts, auctions and
careers in leagues, state cricket and Tests (phase 8). A career as one player ran 3.7 times as
fast as in Python when measured (single matches 8-18 times): scorecards are shared, not copied, and the saved career is
written directly. It matches the engine of the `main` commit named in
`rust/SYNCED_WITH`: also Tests ball by ball, a declaration after any ball, super overs fitted to real ones,
every shot's result worked out while the bowler runs in, umpire reviews, and playing as one player: in a match, with a
player of your own, and for a career, with a full international year and a start in any season from 2015-16, in nine
countries; and a match's own pitch, and boundaries of each ground's own for what is batted or bowled by hand. To build it
you need Rust (https://rustup.rs) and, on Windows, the Visual Studio Build Tools' C++ workload:

```
cd rust
cargo build --release
cargo test
target/release/cricket version
```

`python scripts/rust_vectors.py` rewrites the test vectors from Python (about 5 minutes).
`python scripts/rust_players.py` builds every player in both engines and compares them (`--quick`: rated players
only; about 4 minutes in full), and `python scripts/rust_bench_load.py` compares load time and memory.
`target/release/cricket play` plays matches (one JSON spec a line on stdin, one card a line out), and
`cricket series` / `cricket tournament` take `play_series` / `play_tournament`'s arguments as a JSON line,
`cricket run examples/t20_world_cup_style.json` plays a config file;
`python scripts/rust_captain.py` has made-up people captain in both engines and compares every question and result;
`python scripts/rust_manage.py` does the same for drafts, auctions and careers, with a team or as one player;
`python scripts/trace_diff.py` plays the ported golden matches in both engines and shows the first ball where
they differ (`python scripts/rust_tests.py` for Tests), `python tests/test_golden_rust.py` checks the Rust build against the golden files, and
`python scripts/rust_bench_match.py` compares match speed. The engine uses
the pure-Rust `libm` maths library by default (the same results on every device); `cargo test -p cricket-core
--no-default-features --features sysmath` uses the system's, as Python does.

### The website without a server (phase 9)

Everything but two-player rooms runs in the browser alone: matches, series, tournaments, seasons, the classic modes,
drafts, auctions and careers, played, captained or lived as one player. Your own players, teams, results, careers and
the match or auction that is on are kept there. Two players still need the Python server.

```
rustup target add wasm32-unknown-unknown      once
python scripts/build_web.py                   writes dist/web: serve that folder from a site's root
python scripts/serve_web.py                   to try it: http://localhost:8077
```

After the first visit it works without a network, and a new build fetches only the files that changed (it is used once
the site's open pages are closed). Browsers allow that on https and on `localhost` only.

To try it on a phone on the same Wi-Fi: `python scripts/serve_web.py --lan`, and open the address it prints; other
devices on that Wi-Fi can open it too while it runs.

Without the WebAssembly target, `python scripts/build_web.py --no-wasm` and `python scripts/offline_bridge.py` try the
same pages with the engine as a process on this computer. `python scripts/rust_app.py` compares every answer the pages
get with the Python server's.

### The Android app

`android/` puts that website in an app: a WebView and the site's files, no network, no permission but vibration. It builds,
and plays on Android Studio's simulated phone; **it has not been on a real phone yet**, and the 3D view has not been seen in it.
It needs [Android Studio](https://developer.android.com/studio) (standard setup).

1. `python scripts/build_web.py`: the app takes `dist/web` as it is.
2. In Android Studio: Open, choose the `android` folder, and let it fetch what the project asks for.
3. Press Run, with the simulated phone or a real one: USB debugging on (Settings > About phone: tap Build number seven
   times; then Developer options).

Without Android Studio's window: `gradlew assembleDebug` in `android/`, with `JAVA_HOME` at Android Studio's `jbr` folder and
`ANDROID_HOME` at the SDK; the app is `android/app/build/outputs/apk/debug/app-debug.apk` (26 MB).

After a change to the game, do 1 and Run again: the pages, the engine and the data are only in `webui/`, `rust/` and `data/`.
`python tests/test_android.py` checks what can be checked without Android's tools.

### For the app stores

`docs/store/guide.md` says what stands in the way of a release on Google Play and the App Store, what has been done about it and the steps;
`docs/store/listing.md` has the texts. Two switches of the build are for the stores:

```
python scripts/build_web.py --names made-up      made-up clubs and leagues, altered player names (scripts/app_names.py)
python scripts/build_web.py --no-share-alike     without the CC BY-SA recordings and strokes (for the App Store)
```

With altered names you can still tell who a player is meant to be: V Kohli is V Kohri. In the apps and on the website without a server,
*Player names* on the home page lets you call any player what you like; the names stay on the device (`webui/offline/names.js`).

A release build of the Android app refuses a site with real names. Privacy and credits are in the app under "About" on the home page,
from `webui/privacy.html` and `webui/credits.html`. `python tests/test_app_names.py` checks the names.

### The iPhone app

`ios/` is its twin for the iPhone (iOS 16.4 or newer): the same website in a web view, no network and no permission. **Only a Mac
can build it**, so GitHub's Macs do (`.github/workflows/ios.yml`), whenever `ios/` changes: they build the site and the app, start
it in a simulated iPhone and check that its engine answers. The run's page on GitHub then has `iphone-app` to download: a picture of
that phone, and `LimitedOvers.ipa` for a real one. It is unsigned, and an iPhone takes only signed apps: sign it with your own
Apple account when you install it (with a free account it has to be installed again after seven days). With a Mac and a paid
Apple developer account it goes by cable or by TestFlight, step by step in [`ios/README.md`](ios/README.md); build the site first.

`python tests/test_iphone.py` checks what can be checked without a Mac.

## Project layout

```
engine/            match engine (library)
  match.py         match / innings state machine, scorecard, super overs, win probability
  scorebook.py     one innings' scorecard (batting cards, bowling figures, wickets, partnerships), any format
  ballmodel.py     per-delivery outcome model
  captain.py       XI selection, batting order, bowling plan, toss
  situation.py     settling in, intent, par, matchups, win probability
  ballphys.py      the 3D view's ball physics in Python, a twin of webui/ballphys.js, for tests
  drs.py           umpire reviews on balls the person plays in 3D
  boundaries.py    how far the ropes are at each ground, and what that does to a ball played by hand
  conditions.py    venue factor, pitch of the day, prepared pitches, each ground's country
  periods.py       ratings for a year range
  selection.py     XI selection learned from real XIs
  impact.py        IPL Impact Player decisions
  rain.py          rain interruptions and DLS
  control.py       manual captaincy (a person makes one side's decisions)
  judge.py         captaincy decisions valued in runs: the captaincy report and weaker computer captains
  history.py       historical (nation + years) teams
  draft.py         fantasy draft
  auction.py       IPL-style auction with retentions and Right to Match (and mini auctions)
  career.py        career mode: a league over many seasons (ageing, retirements, newcomers, auctions)
  belief.py        what teams believe a player is worth before a season (his record up to then), apart from his rating
  state_career.py  state career: a Mushtaq Ali Trophy state over many seasons (Elite, Plate, no auction)
  growth.py        made players: skills, ratings from skills, growth with age, what teams believe of them
  tours.py         the international year of a career as one player: who tours whom, when, how many matches
  nations.py       the national sides of such a career: they age, retire and find new men each year
  life.py          the life around it: decisions, injuries, goals, people, money
  currency.py      money in a career as one player, in his country's currency
  abroad.py        the leagues abroad in a career as one player: who signs him, for which side
  fielding.py      catches for a man who plays as one player: which come to him, and what a drop costs
  home_league.py   the world of a player who is not Indian: his country's league in place of the states
  player_career.py a career as one player inside a state career: the year, selection, trust, auction, India
  local_sides.py   the names of the local sides below each state or league side, in nine countries
  pathway.py       made-up district and Under-19 sides
  ipl_link.py      the IPL played by the computer alongside a state career, sharing its players
  first_class.py   County Championship, Sheffield and Plunket Shield seasons: bonus points, divisions, the final
  render.py        text scorecard and match report
  test_match.py    Test matches: days and sessions, two innings a side, follow-on, results
  test_captain.py  Test captaincy: declarations, follow-on, bowling spells, nightwatchman
  test_control.py  a person captains a Test: the questions, the bars, key moments, the captaincy report
  test_situation.py  Test situation tables: settling in, pitch wear, ball age, lead, the last innings, batting with the tail
  test_conditions.py  Test conditions: the host of a ground, overs lost in a day, the home edge
  test_calibrate.py  replay real Tests and compare, with the plan's gates
  test_series.py   Test series: host, grounds in turn, the result with draws, Test statistics
  test_tournament.py  Test tournaments (the Test points table, a drawn knockout) and the World Test Championship
  test_value.py    what a Test player is worth, for the draft and the auction
  test_report.py   a Test's report by days and its day-by-day strip
  test_records.py  Test records over a set of matches
  test_wdl.py      win / draw / loss chances from the state of a Test; the turning point
  tournament.py    series and tournaments: points tables, NRR, knockouts, stats, records, MVP
  calibrate.py     replay real matches and compare
  fit/             scripts that learn the engine's tables from Cricsheet
web_ui.py          starts the browser UI's server (--lan, --public, --jobs N: processes for league matches)
server/            the Flask server by mode: core.py (app, visitors, storage), runs.py (the job that plays a run),
                   draft.py, auction.py, rooms.py (two players), careers.py, saved.py, usage.py (the hosted site's counts)
webui/             the page: index.html, style.css, one script per screen (base, home, setup, draft, run, results,
                   matchcentre, stats, builder, app) and per room (captain, auction, career, two players),
                   teams.js (team colours, badges); matchday.js / .css (the stadium behind the pages, loaders, milestones, confetti;
                   its pictures are in ground/); hawkeye.js (draws from the ball-tracking tables in
                   hawkeye_data.js: lengths, lines, speeds, wagon wheels); shotcharts.js (the match centre's wagon
                   wheel and pitch map, drawn from each innings' deliveries and the tracking tables); ballphys.js (ball flight, bounce, roll, pitches, running and
                   fielding), bat3d.js (the 3D batting view, Play shots, its replays and nets, and
                   Bowl yourself), b3ball.js (its ball: from the bowler, or from where you aimed), b3cpu.js
                   (the computer's batter when you bowl), b3flow.js (its states), b3show.js (its score bar and TV cards), b3talk.js (its commentary: the lines and any recordings are in talk/), b3scene.js (its
                   celebration shots), b3arms.js (keeps arms out of the chest),
                   b3shots.js (its strokes: which one for a ball and a swipe, and its shape), b3body.js (its people: joints, IK, the
                   run cycle, the bowling action, the batter's stance and stride, and the skinned body from
                   b3model.bin) and b3sound.js (its sounds: recordings
                   in sounds/, and some made with WebAudio), with three.js kept in vendor/three; no scripts or fonts loaded
                   from the internet
scripts/           data pipeline: download, raw stats, Afghanistan, pre-2002 players, Test career totals,
                   styles, ratings, league presets, validation
data/              ratings_*.json (+ ratings_*_years.json for year ranges), engine/*.json (fitted tables), raw_stats/ (derived),
                   teams_default.json (preset squads);
                   raw/ and cache/ are rebuilt locally and not in git
docs/              design document and calibration/progress log
examples/          tournament and series configs
tests/             engine, tournament, mode and server tests; run_all.py runs them all (also on every push,
                   .github/workflows/tests.yml, with the Rust tests and the WebAssembly build)
rust/              the Rust port of the engine (see "Rust port" above): cricket-core (the engine;
                   pyrand.rs = Python's random, py.rs = Python's number rules, data.rs = ratings and
                   data.player, tables.rs = the engine tables, match.rs and the modules it uses = a
                   limited-overs match, control.rs + decisions.rs = a person captaining, ready.rs = a ball for every shot), cricket-app (the server's calls for a page
                   without one), cricket-wasm (that for a web worker), cricket-cli (the `cricket` command),
                   SYNCED_WITH (the main commit it matches)
```

## Roadmap

- [x] Data pipeline, raw stats with phase splits, verification against real careers
- [x] Ratings with opponent adjustment, shrinkage and era adjustment
- [x] Match engine (Tier 0-2 of the design), calibrated against real matches
- [x] Series and league/tournament runners (points table with net run rate, knockouts, stats, records, MVP)
- [x] Browser UI (Flask, works offline): single match, series, World Cup / IPL-style tournaments, team builder,
      results pages with match reports, stats tables, records and MVP race
- [x] Historical teams (ratings for a year range), fantasy draft, worm / Manhattan / win-probability charts
- [x] Pre-2002 ODI players from Wikipedia career totals (ODI classic teams from 1971); strike rates from match
      summaries
- [x] League seasons (every season of 11 leagues) with overseas limits; IPL Impact Player rule
- [x] Pace v spin pitches; reactive bowling changes
- [x] Rain interruptions and DLS; partnership charts
- [x] Captain a team in any mode (toss, XI, bowlers, batters, Impact Player)
- [x] Test matches: data, ratings, the match engine, its calibration, series, the results pages, records,
      the win / draw / loss chart and captaincy ([`docs/test_match_plan.md`](docs/test_match_plan.md)).
      Two-player Tests, Tests from the home page's Play button, Test tournaments, the World Test Championship,
      Test drafts and auctions, and weaker computer captains for Tests are in.
      Still to come: Tests in the careers
- [x] IPL-style auction with retentions and Right to Match, then a league; saved runs
- [x] Career mode: a franchise league season after season, with ageing, retirements, newcomers and auctions
- [x] State career: a Mushtaq Ali Trophy state season after season, Elite and Plate with promotion and relegation
- [x] First-class seasons: County Championship, Sheffield Shield, Plunket Shield, rated with the Tests
- [x] Teams' belief apart from true rating: auctions and squad decisions use only what was known before the season;
      in a career the teams learn from its own seasons; you see what they know (realistic) or the real ratings
- [x] The IPL alongside a state career: the best uncapped Trophy players reach the IPL auction
- [x] UI redesign: home launcher, team colours and badges, match centre with HTML scorecards, broadcast-style
      live screen, phone layout
- [x] UI simplification phase 1: Simple / Full stats switch, More options folds, plain words
- [x] UI simplification phase 2: home with one Play button (you captain, ball by ball), pre-match card and coin
      toss, Continue, four doors; a single match opens on its match centre
- [x] UI simplification phase 3: phone-first live screen (score bug, permanent field, striker's bars, action bar),
      every ball plays fast, decision sheets (bowler, next batter, Impact Player, result), XI with Use this XI
- [x] UI simplification phase 4: setup screens with at most four choices (the rest under More options), venues as
      a searchable tick list, Era & grounds from the teams; Two players opens on Host / Join, joining is code +
      name + Join, and the room shows the code big with Copy link and Share
- [x] UI simplification phase 5: results fit the run (one match: the match centre only; 2 matches: no records
      or Best players), the result as the headline with the replay code behind Run details (Full), a shorter
      match summary (tiles, win chart, 2-sentence report) and a key-moments timeline with short lines
- [x] UI simplification phase 6: Key moments match length (the engine's `until: "key"` pause plays on between
      the first over, the 6 balls after a wicket and the last 3 overs; a summary line after each stretch) and
      three coach marks in the first captained match, plus one on the bowler sheet
- [x] Match-day look: the stadium behind home, set-up and results, cricket loaders, a mown 2D field, milestones,
      partnership and last overs on the live screen (docs/ui_match_day.md)
- [x] Inner pages: a podium for the best players, tables, results, careers and auction lists that fit a phone
      (docs/ui_match_day.md)
- [x] Set-up forms: two sides face to face, team tiles, a start bar that says what is played; the two-player room
      as a fixture and a card for each season of a career (docs/ui_match_day.md)
- [x] First-visit tips on every screen (home, pre-match, setup, Two players and the room, draft and auction rooms,
      results, career, team builder) and a fourth match tip on *More*; Skip tips turns all off, Show tips again
      (home or More) resets them, per browser
- [x] Two players on two devices (same Wi-Fi): one bats, one bowls, ball by ball; single match or best of 3 / 5;
  a draft against each other (optionally with computer teams and a league); a live auction against each other
  and the computer franchises, then a league or a series
- [x] Play shots, a first version: bat ball by ball in a 3D view by swipe, mouse or keys; the shot's intent and
      quality steer the engine, and the ball's flight shows its answer
- [x] Bowl yourself, a first version: aim, pick the ball and time the release in 3D; where it pitched and
      passed tilts the engine by the tracking data, honestly (docs/bowling_plan.md)
- [ ] Play shots, better physics: the eight-step plan in section 9 of the research doc (steps 1 to 6: real swing
      ranges, spin, pitches and outfields, fielders and running, edges and misses from where the bat met the ball,
      and feel, done; 7, people in motion, a first version done (jointed figures moved by code); 8, lengths, lines,
      speeds and wagon wheels from Hawk-Eye tracking, done); strokes, full screen, levels, replays, the TV camera
      and the nets done (docs/engine_overnight.md)
- [ ] Later: match settings panel (overs, toss, pitch), player-v-player matchups, an international career world

## Data, credits and licences

Five player profiles use adapted facial contours from Digital Reality Lab (2025), [HSRD-100: 100 High-Quality 3D Human Scans Dataset](https://huggingface.co/datasets/digitalrealitylab/HSRD-100), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The game blends smoothed, re-aligned surface and normal offsets with its existing animated faces: `scripts/fit_heads.py` makes `webui/b3heads.bin` from captures HSR0023-Body-017, HSR0040-Body-004, HSR0042-Body-045, HSR0081-Body-014 and HSR0161-Body-007. The players' faces are blends, not likenesses of the people scanned, and no endorsement is implied.

Featured player faces incorporate [Infinite, 3D Head Scan](https://sketchfab.com/3d-models/head-lee-perry-smith-4d07eb2030db4406bc7eee971d1d3a97) by Lee Perry-Smith / Infinite-Realities, licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The [Three.js sample files](https://github.com/mrdoob/three.js/tree/dev/examples/models/gltf/LeePerrySmith) supplied the geometry, colour and normal maps. The game remaps the scan to its own animation mesh, masks the closed eyes and blends pigmentation with player-specific skin. Body and facial proportions also use the [Blender Studio Human Base Meshes](https://www.blender.org/download/demo-files/) library, CC0.

- Ball-by-ball data: [Cricsheet](https://cricsheet.org). Cricsheet's data is made available under the Open Data
  Commons Attribution License; check cricsheet.org for the current terms. Thanks to Cricsheet for an outstanding
  free resource. Cricsheet currently withholds matches involving the Afghanistan men's team; those players are
  rated from franchise-league data and Wikipedia career totals.
- Player attributes, Afghanistan and pre-2002 career totals, and pre-2002 match summaries:
  [Wikipedia](https://en.wikipedia.org) (CC BY-SA) and [Wikidata](https://www.wikidata.org) (CC0).
- **Original simulator: Jamie ([Jamee999](https://github.com/Jamee999)),
  [Test match cricket simulator](https://github.com/Jamee999/cricket).** This project began as a limited-overs
  rebuild of that program. Its match engine (`callcricketnew.py`) was the template for `engine/`. These ideas were
  carried over and then rewritten and refitted to Cricsheet data:
  - the match, innings, over and ball flow, and the batting and bowling objects for each player
  - the dismissal mix, the extras handling and the pitch factors
  - the match report narrative and the player-of-the-match pick
  - the milestone and partnership log

  The Classic Series and Classic Tournament modes follow its `historical.py` and `historicalleague.py`. Fantasy Draft
  follows its `draft.py`, and Team Builder follows its `custom.py`. Thanks to Jamie for the original program. Jamie's
  code is not included in this repository. That repository has no licence file, so its terms are Jamie's to set.
- **Test career totals and the Test era table** (`data/raw_stats/test_careers.json`, `years_test_pre.json`): made
  by `scripts/build_pre_tests.py` from the data files of that Test simulator (one row of career figures per Test
  cricketer since 1877, and runs per wicket and per over by year). Jamie collected them from ESPNcricinfo's public
  statistics; this project's owner has kept his copy up to date and corrected it against Wikipedia and Cricsheet.
  They rate the Test cricketers Cricsheet's ball-by-ball data does not reach.

- **3D view: [three.js](https://threejs.org)** (r187, MIT licence, © three.js authors), kept unchanged in
  `webui/vendor/three/` with its licence file, and its loaders (KTX2, with its Basis Universal transcoder, Apache-2.0, and HDR) from the same release in
  `webui/vendor/three/addons/`, changed only to import three.js from there. The ball physics (`webui/ballphys.js`) is this project's own, with
  numbers from published research on ball flight, swing and bounce (see the research doc).
- **3D sky and surfaces: [Poly Haven](https://polyhaven.com)** (CC0): the day sky is *Kloofendal 48d Partly
  Cloudy (Pure Sky)* by Greg Zaal and Jarod Guest; the relief on the pitch, pads and bat is from *Dry Ground 01*,
  *Leather White* and *Fine Grained Wood* by Rob Tuytel, and on the grass from *Leafy Grass* by Charlotte
  Baglioni. `scripts/build_surfaces.py` downloads them and encodes them to KTX2 (the sky to JPEG) in `webui/b3tex/` with
  [Basis Universal](https://github.com/BinomialLLC/basis_universal)'s encoder (Apache-2.0; run at build time
  only, not shipped).
- **3D gear: [Blender](https://www.blender.org)** (GPL; run at build time only, not shipped): the helmet, cap,
  umpire's hat, bat, pads, stumps and bails in `webui/b3gear.bin` are this project's own, modelled from numbers in
  `scripts/build_gear.py` (no downloaded model).
- **3D people: [MakeHuman](http://www.makehumancommunity.org)** (CC0): the base mesh, shape targets and
  game-engine skeleton from [MPFB 2](https://github.com/makehumancommunity/mpfb2), and the skins, eyes, brows,
  lashes, hair, kit and shoes from MakeHuman's CC0 system assets, packed into `webui/b3model.bin` and
  `webui/b3tex/` by `scripts/build_body.py`. The striker and bowler use a finer version of the same mesh with a
  fitted match kit (`webui/athletes.bin`, `webui/b3tailor.bin`, made in Blender by `scripts/build_athletes.py` and
  `scripts/build_tailoring.py`, then fitted by `scripts/fit_anatomy.py`), and their faces (`webui/b3tex/face_*.jpg`) are crops of the same CC0 skins.
  Thanks to the MakeHuman community for releasing them free.
- **Motion capture: [CMU Graphics Lab Motion Capture Database](http://mocap.cs.cmu.edu)**, in Bruce Hahne's BVH
  conversion ([mirror](https://github.com/meshula/cmu-mocap)), for fielding, running and celebrations: runs, stops, turns,
  dives, get-ups, throws, catches, walks and a roar. CMU allows it in research and commercial products, but not direct resale of the data. The data used in this project was
  obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217. The clips and what
  each is used for are listed in `scripts/fetch_mocap.py`; the raw files stay in `data/raw/mocap/` (git-ignored).
- **Batting strokes: club-cricket videos by [Acabashi](https://commons.wikimedia.org/wiki/User:Acabashi)** on
  Wikimedia Commons ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)). Nine strokes (cover drive,
  leg glance, forward defence, straight drive, square drive, cut, pull, hook and the leave) were tracked from nine
  of these videos with RTMW3D-X, then filtered and fitted to the game's batter by `scripts/build_batting_capture.py`.
  The other strokes are adapted from those nine. Each clip's source video is listed in `webui/b3capture.js`.
  Because the motion is derived from CC BY-SA footage, **`webui/b3capture.js` is licensed CC BY-SA 4.0, not MIT.**
  The videos themselves stay in `data/raw/mocap/` (git-ignored). Thanks to Acabashi for releasing them.
- **Appeals:** the lead-arm traces in `webui/b3appeal.json` are derived from Acabashi's
  [North London v Acton caught-behind clip](https://commons.wikimedia.org/wiki/File:North_London_CC_v_Acton_CC_at_Crouch_End,_Haringey,_London,_England_Video_3.webm)
  and [Hatfield Heath LBW clip](https://commons.wikimedia.org/wiki/File:Hatfield_Heath_CC_v_Potter_Street_%26_Church_Langley_CC_Video_3_LBW_appeal.webm).
  Footage © Acabashi. The clips were hand-tracked and retargeted, and the derived data is licensed
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). See [capture notes](docs/celebrations.md).
- **Bat and crowd sounds**, cut, cleaned and mixed by `scripts/build_sounds.py` from recordings on Wikimedia Commons: the
  bat from ten films of club cricket by [Acabashi](https://commons.wikimedia.org/wiki/User:Acabashi)
  ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)); the crowd from
  [Football, Austria v Sweden](https://commons.wikimedia.org/wiki/File:WWS_FootballAustriavs.Sweden.ogg) by Work With Sounds / Torsten Nilsson
  ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), [India v Pakistan, 30 March 2011](https://commons.wikimedia.org/wiki/File:2011-03-30_-_India_v_Pakistan.ogv)
  by Veronica Lee ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)), and applause by thore and an "ohhh" by starlite (public domain).
  Each file and what it is used for is in `docs/sound.md`. **The files in `webui/sounds/` are licensed CC BY-SA 4.0, not MIT.**
- **Bowling actions: "Cricket Bowling Animations"** by Hamza Khan, a free pack on the Unity Asset Store (eight
  actions: fast, medium, finger and wrist spin, both arms). For local review, acquire it on your Unity account,
  copy its folder to `data/raw/mocap/unity_bowling/`, and run the two lines above (Blender, then
  `build_moves.py`). The resulting `webui/b3bowl.json` is git-ignored. The standard Docker build excludes the
  file and `--public` does not serve it. Hosted play uses the original procedural actions for both bowling arms.
  Exclude `webui/b3bowl.json` from any separate app bundle that copies this directory. The
  [Standard Unity Asset Store EULA](https://unity.com/legal/as-terms) permits qualifying embedded use, subject
  to the applicable licence and seat requirements. Unity's [FAQ](https://assetstore.unity.com/browse/eula-faq)
  distinguishes that from making the animation available separately.
- **Ball tracking: [HawkeyeStats](https://github.com/alittlefitness/HawkeyeStats)** by alittlefitness: men's
  Tests, ODIs and the IPL, tidied from the ICC match centre's Hawk-Eye feed (release speed, where the ball pitched,
  where it passed the stumps, where the shot went). The repository has no licence and the tracking belongs to
  Hawk-Eye and the ICC, so only small aggregate tables are kept (`webui/hawkeye_data.js`, made by
  `scripts/build_hawkeye.py`: length, line and speed mixes and wagon wheels); the per-ball files are downloaded
  into `data/raw/hawkeye/`, which git ignores, and are never published.

Code licence: [MIT](LICENSE), except `webui/b3capture.js` and `webui/sounds/` (CC BY-SA 4.0, see above). Data keeps the licences of its sources above.

This is a fan project. It is not affiliated with the ICC, any board, league or team.
