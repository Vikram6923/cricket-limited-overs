# Bowling yourself, in 3D: the plan (2026-12-12)

The research is docs/bowling_research.md. This is how to build it: what the person does, what the engine does with
it, what the 3D view shows, the order of the work, how each part is tested, and what is left to decide.

Nothing here is built yet.

---

## 1. Goal, and what it must not do

**Goal.** When the person's side bowls, he can bowl the ball himself in the 3D view, as he bats now: choose the ball,
aim it, release it, and watch the computer's batter play it, with the result the engine's.

**It must:**
1. **Keep the engine's numbers honest.** The engine is calibrated (runs, wickets, extras by phase and format). Over
   a match, a person who bowls as real bowlers do gets the engine's rates; one who bowls better (more good lengths,
   fewer half-volleys) gets what real bowlers get for that, from the tracking data, and no more.
2. **Make the plan visibly matter.** The players' biggest complaint is that wickets feel scripted and plans make no
   difference. The length and line he bowls must move runs and dots clearly, and wickets a little (as they really do,
   research 1.4).
3. **Leave no ball that always works.** No single delivery may be an exploit (the "yorker spam" complaint). The data
   already makes this true for lengths; variations must not break it (section 4.5).
4. **Be quick.** Two inputs a ball (aim, release), about 4 seconds, and Key moments so a T20 innings asks him for
   about 40 balls, not 120.
5. **Work on a phone and on keys**, like batting.
6. **Play the same with or without a person watching**: the same random numbers are drawn whether the ball was
   bowled in 3D or by the plan bars (as batting does: engine/ballmodel.py, delivery).

**Not in the first version** (section 10): bowling in two-player matches, bowling in Tests, swiping the ball, setting
a batter up across an over. Each comes after, in its own step.

---

## 2. How it fits what exists

Batting today (design B: the engine decides, the shot tilts the odds):

```
server asks "ball" (side bat)  ->  page: BAT3D.bowl(q)  ->  he swipes  ->  shot {intent, q, contact, feet, ...}
   ->  CAP.send({shot})  ->  engine: shot_of() -> bars from intent, odds x shot quality, Bayes on contact
   ->  delivery() rolls the ball  ->  ball_log record (shot inside)  ->  page: BAT3D.result(ev) shows it
```

Bowling uses the same path, with a **bowled ball** in place of the shot:

```
server asks "ball" (side bowl)  ->  page: BAT3D.bowlYourself(q)  ->  he aims, releases  ->  the ball as bowled
   {kind, len, line, speed, ...}  ->  CAP.send({ball})  ->  engine: ball_of() -> odds x Bayes on (length, line)
   ->  delivery() rolls it  ->  ball_log record (ball inside)  ->  page: the computer's batter plays the result
```

What already exists and is reused:

| Need | Already there |
|---|---|
| The ball's flight, swing, seam, drift, turn, bounce | webui/ballphys.js, webui/b3ball.js (makeDelivery) |
| Real lengths, lines, speeds by bowler kind | webui/hawkeye.js and its tables |
| The length behind each outcome | hawkeye_data.js `lenBy` (research 1.4) |
| The bowler's run-up and action, the batter's strokes | webui/b3body.js, webui/b3shots.js |
| The play after the ball (fielders, throws, catches, the result shown) | bat3d.js: plan, startPost |
| A camera behind the bowler | bat3d.js: the TV camera (setCam) |
| Ball tracking, the pitch map, the beehive | bat3d.js: track; webui/shotcharts.js |
| The states and what the person may do in each | webui/b3flow.js |
| Key moments, "play on" to the over, wicket, innings | engine/match.py: ball_turn, key_moment |
| Plan bars per bowler (the quick setting) | engine/situation.py: with_aggression |

---

## 3. What the person does

### 3.1 One ball

1. **Between balls (state `aim`)** the camera is behind the bowler's arm, a little high, looking down the pitch. A
   marker sits on the pitch where his last ball was aimed (the first ball: a good length on off stump for a seamer,
   a little fuller for a spinner).
2. **Choose the ball** from a row of up to six buttons for this bowler (section 4.4), keys 1–6. The stock ball is
   chosen to start with.
3. **Aim**: drag the marker on the pitch (touch or mouse), or the arrow keys (each press 0.25 m along, 0.05 m
   across; Shift for finer). The marker shows the length band it is in (Yorker, Full, Good, Short, Bouncer) and,
   faintly, where the ball would go on to (a line to the stumps).
4. **Bowl**: tap *Bowl* (or Space). He runs in (state `runup`, the run-up we already animate, about 1.5–2 s).
5. **Release**: a ring closes in on the marker as he gathers; tap (or Space) as it meets the marker's circle, at his
   jump. On time, the ball goes close to the marker; early or late, it scatters (section 4.2). No tap at all: the
   ball is bowled with a middling release, so nothing is lost by a missed tap but some accuracy.
6. **The ball** (state `flight`): the computer's batter plays it. The engine's answer is back before the ball arrives
   (it is sent at the release, 0.4–0.9 s before the bat), so his stroke is the one the result needs (section 6).
7. **After** (`post`, `replay`, `hold`): the play, as when batting, and a chip: "Good length, 0.2 m outside off,
   138 km/h · dot". A tap moves on.

Keys in full: 1–6 the ball; arrows aim; Space bowls, then releases; R over or round the wicket; C camera; T ball
tracking of the last ball; Esc back to the plan bars for the rest of the over.

### 3.2 The three control settings (as baseball offers several pitching interfaces)

| Setting | Aim | Release | For |
|---|---|---|---|
| **Easy** | Drag the marker | None: the bowler's own control scatters it | Learning, or a phone held in one hand |
| **Normal** (default) | Drag the marker | The closing ring, one tap | Most people |
| **Swipe** (later, step 9) | One swipe from the bowler's end: direction is the line, length the length, a bend the swing or turn, speed the pace | Graded on the swipe's shape and speed | Players who want depth |

### 3.3 When he bowls

- **Key moments** (the default, as for batting): he bowls the first over of the innings, the death overs (the last
  KEY_LAST_OVERS), the balls just after a wicket and a super over; the rest are played at his plan bars. The
  same rule as batting (`key_moment`), so a T20 innings asks for about 40 balls.
- **Every ball**: an option.
- **Play on** (the existing "until" choices): to the end of the over, to the next wicket, to the end of the innings,
  at the plan bars. The bowler change, the field and the plan stay his to choose at each over.
- **Plan bars stay**: in a ball he plays on (not bowled by hand), the plan bars do what they do today.

### 3.4 What he sees during and after

- During the run-up: the marker, the ring, the bowler's name and figures, the batter's name and score.
- After each ball: the chip (above). After each over: the over's pitch map, each ball coloured by its result (the
  pitch map exists in the match centre: draw it in the view for six balls). This is the cheap, high-value extra
  from the research (extra e).
- In *How to bowl* (the ? panel, as *How to bat*): the controls, the lengths, and one line of what the data says:
  "A good length concedes about a third fewer runs than a full one; wickets come from building pressure."

---

## 4. The ball as bowled

### 4.1 What the page sends

```
ball: {
  kind:    "stock" | "outswing" | "inswing" | "offcut" | "legcut" | "slower" | "bouncer" | "yorker"
           | "offbreak" | "legbreak" | "arm" | "googly" | "top" | "flat" | "flight",
  len:     "yorker" | "full" | "good" | "short",      // where it actually pitched, as hawkeye.js names it
  y:       metres from the batter's stumps where it pitched (a full toss: < 0.25)
  line:    metres across where it passed the stumps, + to the batter's off side
  speed:   km/h at release
  q:       the release's grade, -1..1 (for the chip and the bowler's confidence, section 4.6)
  wide:    true if it passed outside the wide line (decided by where it went, not rolled)
  nb:      true if he overstepped (section 4.3)
  aim:     {y, line} where he aimed (kept for the over's pitch map and the "set up" model, step 10)
}
```

As with `shot`, the server trusts nothing it is sent: engine/situation.py gets a `ball_of()` (as `shot_of()`) that
clamps every number, rejects unknown kinds, and keeps the record small.

### 4.2 From aim to where it goes: the scatter

The ball pitches at the marker plus an error drawn from a 2D normal distribution (length error larger than line
error, as real bowlers' spreads are):

- **sd_len = 0.55 m × k, sd_line = 0.12 m × k**, where k = (the bowler's control) × (the release) × (tiredness):
  - **the bowler's control**: from his figures in the engine. His extras rate and his economy against his kind's
    average give a factor from 0.75 (a metronome) to 1.35 (wayward). A part-timer sprays it.
  - **the release**: on time 0.7; at the edge of the window 1.0; a miss 1.6 (Normal). Easy: 1.0 always.
  - **tiredness** (extra b): 1.0 for the first 3 overs of a spell, then +4% an over for a quick, +1% for a spinner,
    shown as a bar by his name.
- **Checked against the data**: with no input skill (k = 1, aim at a good length), the spread of lengths must match
  the tracking tables' spread for that kind of bowler (seamers in Tests: 7 m ± 0.5 m; research 1.4). The constants
  are fitted so that it does (a test, section 9).

### 4.3 Wides and no-balls

- **Wide**: decided by where the ball went (past the wide line, or the bouncer rule), sent as `wide`. The engine's
  `delivery(wide=...)` already takes a decided wide. A person aiming well will bowl fewer wides than the engine's
  rate; one spraying it, more. That is the honest consequence.
- **No-ball**: only from a clearly bad release (a tap much too late, "overstepped"), at a rate chosen so that a
  middling bowler bowls the engine's rate (about one in 150 in a T20). Never at random from a good release: players
  call random no-balls unfair. A free hit follows, as now.

### 4.4 The balls each bowler has

From his kind (the engine's `bowl_kind`) and his arm. Each is a set of physics settings in b3ball.js, most of which
makeDelivery already draws at random today:

| Bowler | Balls (keys 1–6) | Physics |
|---|---|---|
| Fast, fast-medium | stock, outswing, inswing, slower, bouncer, yorker | swing ±1–1.5 degrees (late), speed −15% for the slower ball, the bouncer and yorker are aims (they set the marker's length and add effort: +3% speed) |
| Medium | stock, outswing, inswing, offcut, legcut, slower | cutters: seam movement off the pitch, −10% speed |
| Off spin, left-arm orthodox | stock (off break), arm ball, top spinner, flat, flight, (doosra for some) | turn by pitch and wear (exists); arm ball goes on with the arm; flight: slower, more drift and dip, more turn; flat: faster, less turn |
| Leg spin | leg break, googly, top spinner, flipper, flat, flight | googly turns the other way (exists) |

Over or round the wicket (R) and, for a quick, wide of the crease or close (a second press of R): the release
point moves, so the angle into the batter changes. The release point already exists in makeDelivery (relX).

### 4.5 What the engine does with it (the heart)

The engine already rolls a ball from its odds `probs` (dot, 1, 2, 3, 4, 6, wicket, run-out) and, for batting, turns
them round by Bayes given where the ball met the bat (`given`: P(outcome | contact) ∝ P(outcome) × P(contact |
outcome)). Bowling does the same with **where the ball pitched and passed**:

```
P(outcome | length, line) ∝ P(outcome) × P(length, line | outcome) / P(length, line)
```

- `P(outcome)` is the engine's own odds for this ball (batter, bowler, phase, situation, plan bars at 5 when
  bowled by hand: the delivery is the plan).
- `P(length, line | outcome)` comes from the ball-tracking data: the share of each outcome's balls in each length and
  line cell, by format and by pace or spin. For length alone it exists (`lenBy`, research 1.4). The line needs a
  new table (step 1).
- The dismissal kinds are turned round the same way (a full ball on the stumps: more bowled and lbw; a good length
  outside off: more caught behind), from the same table split by kind (it is: bowled, caught, lbw, stumped).

Why this is honest: averaged over the balls real bowlers bowl, the factor is 1 (that is what Bayes guarantees), so a
person who bowls like the data gets the engine's rates. One who bowls more good lengths gets fewer runs and more
dots, by exactly as much as real good lengths do. No ball can be better than the data says that ball is.

**The variations** (slower balls, googlies, cutters) have no outcome data in the tables. They change where and how
the ball arrives (which the length and line already capture) and, beyond that, have a **neutral** effect on the
odds, except through surprise (step 10): a slower ball after five quick ones beats the bat more; the sixth slower
ball in a row does not. This keeps them from being an exploit.

**Free hit**: the engine already handles it; the person's ball is rolled with the free hit's odds.

**What the person cannot do**: choose the result. He chooses the ball; the engine rolls. A perfect ball can go for
four, as it does.

### 4.6 The bowler's confidence (optional, step 8)

From the release grades and the results of his last balls (a dot after a good release up, a six down), shown as a
small arc: higher confidence narrows the scatter a little (×0.9 at full). MLB The Show does this; players find it
fairer than hidden randomness.

---

## 5. Engine and server changes

1. **engine/situation.py**: `ball_of(ans)` (as `shot_of`): validates and clamps the bowled ball; None if absent.
2. **engine/ballmodel.py**:
   - `DELIVERY_GIVEN`: the tracking table, loaded from `data/engine/delivery_<fmt>.json` (step 1).
   - `bowled(probs, mix, ball, fmt, kind)`: the Bayes step above, returning the new odds and dismissal mix, as
     `given` does. Missing cells (a rare line and length) fall back to the length alone, then to no change.
   - `delivery(..., ball=None)`: when a bowled ball is given, odds and mix go through `bowled`; the wide is decided by
     `ball["wide"]`; the no-ball by `ball["nb"]`. **The same random numbers are drawn** (as with `contact`), so the
     match plays the same however each ball was decided.
3. **engine/match.py**:
   - `ball_turn`: for the bowling side, read `ans["ball"]` into `self.balls[team]` (as `self.shots`), for one ball.
   - The ball's question for the bowling side gets what the view needs, as the batting side's does: the batter's
     hand and look, the field (its eleven, with the keeper), the bowler's control factor, his spell so far (overs,
     for tiredness), and the striker's `sr` and `settled` (so the computer's batter can play to his form).
   - `log_ball`: the record keeps `ball` (as it keeps `shot`), for the highlights and the charts.
4. **server**: nothing new; the answer already carries any keys (`take` passes them to the engine).
5. **Key moments**: `key_moment` is already per innings, so it serves both sides.

---

## 6. The 3D view when he bowls

### 6.1 States (webui/b3flow.js)

Two new states, and the table grows:

| State | May go to | May do |
|---|---|---|
| `aim` (new) | `runup` | `aim`, `kind`, `side` (over/round), `camera`, `next` |
| `runup` | `flight` | `release` (bowling) or `feet` (batting) |
| `flight` | `wait`, `post` | `shot` (batting only) |

Which side he is on is part of the ball (`S.mode = 'bat' | 'bowl'`); the table's "may do" depends on it (a `can`
that takes the mode). Everything after the release (flight, wait, post, replay, hold, track) is shared.

### 6.2 The delivery

`makeDelivery(q, ball)`: when `ball` is given, the length, line, speed and kind come from it instead of being drawn
from the tables; everything else (the pitch, the wear, the swing's physics, the bounce, the release point) as today.
The function already takes the line and length as numbers internally, so this is a narrow change.

### 6.3 The computer's batter

He must play the stroke that shows the engine's result. Most of this exists:

1. **His footwork and stroke**: from the result and the ball. The runs and where they went (HK.shotAngle draws a
   direction for the runs and the length, as the highlights do) give an angle; `B3SHOT.choose(d, {intent, angle})`
   picks the stroke for that ball and direction (a cut to a short wide one, a drive to a full one). The intent: a
   leave for a dot outside off (some of the time), a block for most dots, ground for 1–4, loft for a six or a catch
   in the deep.
2. **Where it met the bat**: from the result, as the batting view already shows it: an edge for a catch behind or
   a thick edge for four; a miss for bowled, lbw, stumped and some dots; the middle otherwise.
3. **His timing**: the stroke is timed to meet the ball (contact at the ball's arrival); a miss swings a little
   early or late; a leave holds the bat high.
4. **His feet**: a spinner's ball he was stumped off: he was down the pitch (the footwork exists).

The play after it (the fielders, the throw, the catch, the bails, the umpire) is the batting view's, unchanged: it
already shows a result that came from the engine.

### 6.4 The camera

- During `aim` and `runup`: behind the bowler, above his arm, the pitch and the marker in view (the TV camera, moved
  closer for aiming).
- In `flight`: the TV camera (behind the bowler's arm), as broadcast.
- After: the same follow camera as batting.
- C switches to behind the batter, for those who prefer it.

### 6.5 On a phone

The ball buttons in a row at the bottom; the marker dragged with one finger anywhere on the pitch (the drag starts
anywhere: the marker moves by the finger's movement, not to the finger, so a thumb does not hide it); *Bowl* and the
release tap anywhere outside the buttons. Tested at 375×812 as batting was.

---

## 7. The page (captain.js)

- `b3Can(q)` today allows the 3D view only for `side === 'bat'`; it becomes either side, with its own preference
  (*Bowl yourself*, on by default, remembered as *Play shots* is).
- `b3Ball` gets a bowling twin: `BAT3D.bowlYourself($('hl-box'), q, ball => CAP.send(until, {ball}))`. The answer's
  interception (`b3Intercept`) is the same, keyed on `ev.ball` as well as `ev.shot`.
- The plan bars stay on screen for the balls he does not bowl by hand.
- The bowler sheet at each over is unchanged.

---

## 8. Two-player matches (later, step 11)

Batting in 3D is off in two-player matches today (the timing would have to be judged on the server). Bowling is
easier: the bowled ball is decided at the release, entirely on the bowler's page, and sent; nothing about it needs
timing against the other player. So the first two-player 3D mode could be **one person bowls in 3D, the other
watches it come and chooses only an intent** (or, later, bats in 3D against the replayed ball). The hidden-choice idea
from the research (the batter guesses a length before the ball for a small gain if right) fits here, because both
sides already answer each ball at once and neither sees the other's answer until it is bowled (`ball_turn`).

---

## 9. Testing and checking

### Unit tests (node, as tests/test_judge.py)
- **The scatter**: with a neutral input, the spread of pitched lengths matches the tracking tables' for each kind
  (KS distance under a set bound); the line spread too; better control, narrower; tiredness, wider.
- **The ball as sent**: its length word agrees with HK.word; a ball past the wide line is `wide`; a good release is
  never a no-ball.
- **The computer's batter**: for each result (dot, 1, 4, 6, each dismissal) and each length, the stroke chosen is a
  real cricket stroke for that ball (no pull to a yorker), and the contact matches (no middled lbw).
- **The states**: `aim` reached only between balls; a release only in the run-up; batting keys do nothing when
  bowling and the reverse.

### Engine tests (Python, as tests/test_shots.py)
- **Bayes is honest**: bowling balls drawn from the tracking tables' own distribution gives the engine's rates
  (runs per over, wickets per over, dots, boundaries) within sampling error over 20,000 balls, for T20 and ODI, pace
  and spin.
- **The plan matters**: all good length on off stump concedes 20–30% fewer runs a ball than all full balls and
  takes about the same wickets (the data's own numbers: research 1.4). All short: more runs, fewer wickets.
- **No exploit**: no single (kind, length, line) cell, bowled every ball, takes wickets more than 1.3 times the
  engine's rate or concedes less than 0.7 times its runs.
- **Same random numbers**: a match with every ball bowled by hand to the place the tables would draw plays out
  identically to one played by the plan bars, given the same seed (as for batting).
- **ball_of** rejects junk, clamps numbers, keeps the record small.

### In the browser (as batting was checked)
- Bowl a full over of each ball kind for a quick and a spinner; every state reached, no move outside the table
  (`bat3dFlow().bad` empty), no console errors.
- The computer's batter's strokes look right for each result (frame by frame, as the new strokes were).
- A phone's view (375×812): the buttons, the drag, the release tap.
- Timing: a hand-bowled over takes under 30 seconds end to end.

### Play-testing targets
After a T20 innings bowled by hand at Key moments: the runs conceded within the engine's usual spread for that
attack; the person able to say which balls worked. If a ball turns out to always work, the test in "No exploit" is
extended to catch it and the cause fixed.

---

## 10. The order of the work

Each step ends in something that runs and is tested, and is committed on its own branch as the person asks.

| Step | What | Where | Done when |
|---|---|---|---|
| **1** | **The data**: the line and length table by outcome (and by dismissal kind), by format, pace or spin; the bowlers' spreads of length and line | scripts/build_hawkeye.py → data/engine/delivery_*.json, hawkeye_data.js | Tables built; spreads printed and checked against research 1.4 |
| **2** | **The engine**: `ball_of`, `bowled` (Bayes), `delivery(ball=)`, `ball_turn` reads it, `log_ball` keeps it | engine/ | The engine tests in section 9 pass |
| **3** | **The ball from the aim**: makeDelivery(q, ball), the scatter, the kinds' physics, wides and no-balls | webui/b3ball.js | Unit tests pass (spreads match) |
| **4** | **The computer's batter**: result → intent, angle, stroke, contact, feet | new webui/b3cpu.js (pure, testable), bat3d.js | Unit tests; strokes checked frame by frame |
| **5** | **The bowling view**: `aim` state, camera, marker, ball buttons, ring and release, keys, phone layout | bat3d.js, b3flow.js, style.css | An over bowled in the browser, every state, no errors |
| **6** | **The page**: *Bowl yourself* toggle, captain.js flow, Key moments for the bowling side, the chip | webui/captain.js | A T20 innings bowled at Key moments end to end |
| **7** | **The over's pitch map** in the view, and *How to bowl* | bat3d.js, shotcharts.js | Shown after each over |
| **8** | **The bowler's control, tiredness and confidence** in the scatter, shown | b3ball.js, bat3d.js, engine question | Tests: tired and wayward bowlers spray it more |
| **9** | **Swipe the ball** (the expert setting) | bat3d.js | Grading tested; a setting in the ? panel |
| **10** | **Setting a batter up**: the batter remembers the over; a change of length, line, pace or kind after a run of the same beats the bat a little more | engine/ballmodel.py (a small factor on the miss and edge odds, averaging 1 over a real over's variety) | Tested: neutral on real overs; a well-planned over gains a little; repeating one ball gains nothing |
| **11** | **Two players**: one bowls in 3D, the other watches and chooses an intent; the guessing game | multiplayer | Both sides tested in a room |

Steps 1–7 are the first version (bowl a ball, see it played, honest results). 8–11 make it deep.

Rough size: steps 1–2 a day; 3–4 a day or two; 5–6 two or three days (the view is the biggest part); 7–8 a day;
9–11 a few days each.

---

## 11. Risks, and what is done about them

| Risk | What is done |
|---|---|
| The tracking data is from the ICC feed and the IPL; T20 is IPL only | Same as batting today; the engine's own rates stay the base, the data only tilts them |
| The raw data must be downloaded again to build the line table (data/raw/hawkeye is not kept) | The build script downloads it; the person is asked before it is run (step 1) |
| Associations, not causes (yorkers are bowled at the death) | The Bayes factor is taken within phase where the data allows (powerplay, middle, death), so the death's own yorker rates do not leak into the middle overs |
| Bowling becomes a chore (the research's top complaint) | Key moments by default; two inputs a ball; Easy setting; play on with the plan bars at any time |
| The computer's batter looks wrong for a result (a cover drive for a ball down leg) | The stroke is chosen by the same stroke book as batting, from the ball and the result's direction; checked frame by frame |
| A ball kind becomes an exploit | Variations neutral except through surprise; the "no exploit" test |
| Phone layout crowded (buttons, marker, release) | The release is a tap anywhere; the ball buttons hide during the run-up |
| The run-up is long when bowling many balls | The run-up shortens (×0.7) after the first ball of an over, as TV cuts it; a setting to skip it |

---

## 12. Decisions for the person

1. **Default control setting**: Normal (aim and a release tap) as recommended, or Easy (aim only)?
2. **When he bowls by default**: Key moments (as batting), or every ball?
3. **The run-up**: full each ball, or shortened after the first ball of an over?
4. **Step 1's download**: may the build script fetch the raw tracking files again (the same public source the game
   already credits) to build the line table? Without it, the first version can use length only (it exists now) and
   add the line later.
5. **Order after the first version**: the bowler's control and tiredness (8) first, or setting a batter up (10)?
