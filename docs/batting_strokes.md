# Batting strokes: what the research says, and how the 3D batter plays them

No cricket motion capture is free (the paid packs are about $70 and $120), so the strokes in the 3D view
(`webui/b3shots.js`, played by `batPose` and `batFeet` in `webui/bat3d.js`) are made by hand. This note gathers what
coaching texts and biomechanics studies say about each stroke, as phases and numbers, and says how each one is
built from it. Right-handed batter throughout; a left-hander mirrors.

## Sources

- Penn and Spratford (2012), "Are current coaching recommendations for cricket batting technique supported by
  biomechanical research?", Sports Biomechanics 11(3) 311-323. A review of Stretch et al. 1998, Elliott et al.
  1993, Stuelcken et al. 2005 and Taliep et al. 2007 against the coaching manuals (Bradman, Australian Cricket
  Board, Woolmer). Most of the numbers below are from its tables.
- Noorbhai and Noakes (2019), the lateral backlift (S Afr J Sports Med, PMC9924531).
- Ahmad et al. (2017), "Kinematics of the pull shot of the Malaysian national cricket batsmen", IJPHY 4(1).
  18 batters, ball machine, 3D video.
- Peploe, McErlain-Naylor, Harland and King (2019), range hitting, Human Movement Science 63; McErlain-Naylor et
  al. (2022), "Hitting for six", The Sport and Exercise Scientist 71.
- Coaching pages: the Cricinfo coaching series (pull, hook, square cut, straight, off, on and lofted drives, both
  defences, backlift), Cricket for India "Art of Batting" II and III, Sikana (square cut, late cut, leg glance),
  Playo and Pitchvision (sweep), itsonlycricket (pull), Wikipedia "Batting (cricket)".

## The numbers

| What | Value | Source |
|---|---|---|
| Stride starts | 0.38 s (Stuelcken) to 0.58 s (Stretch) before impact | review |
| Stride length, drive | 0.35 ± 0.22 m (match-like) to 0.68 ± 0.36 m | review |
| Front foot down (heel strike) | 0.13 s before impact, front knee 149 ± 11° | Stuelcken via review |
| Front knee at impact | off drive 140-147°, on drive 162°, forward defence 156° | review, table II |
| Bat to the ground at impact | drives 68-78° (handle ahead of the toe), forward defence 63° | review, table II |
| Bat at the top of the backlift | 138-139° to the ground, drives | Elliott via review |
| Toe of the bat lifted | 0.74 m in the drive, 0.65 m in the forward defence | Stretch via review |
| Downswing starts | 0.3-0.4 s before the ball reaches the bat (drives) | Stretch 2000 via review |
| Peak bat speed | about 0.02-0.06 s before impact; 11.8-21 m/s at the bat's centre, 16 m/s at the toe | review |
| Head over the feet | skilled batters' heads 0.16 m ahead of the base of support (0.09 m less skilled) | Taliep via review |
| Front foot to the ball | 0.27 m to the leg side of the ball at impact (off drive) | Stuelcken via review |
| On drive | met 0.40 m in front of the front ankle; the head 0.26 m behind the ball | Elliott via review |
| Backlift wrists | the bottom wrist cocks more (69°) than the top (41°): the bat is levered, not lifted | Stuelcken via review |
| Lateral backlift | face to gully or point, toe vector 45-80° from vertical; 75% of international batters | Noorbhai |
| Pull, downswing | 0.30 s from the top of a high backlift; whole swing 0.58 s; back-foot stride 0.24 s | Ahmad |
| Pull, stride | 44% of the batter's height | Ahmad |
| Pull, contact | arms nearly straight, the bat between 45° and 90° (the face kept over the ball) | Ahmad |
| Power hitting | bat speed from hip-shoulder separation at the start of the downswing, the front elbow straightening (by 30 ± 12° in men) and the wrists uncocking | Peploe, McErlain-Naylor |

## Every stroke: the common shape

1. **Stance and trigger.** The weight is even, the head is over the feet or a little ahead, and a small trigger
   step back and across is taken as the bowler lets go.
2. **Backlift.** As the ball is released, the bat is levered up by the bottom hand, out to the side: the toe goes
   up towards second slip or gully, with the face open, and the wrists stay near the body. It is one movement, not
   lift, hold, swing. Attacking strokes lift higher than defensive ones, and the pull, hook and cut lift highest.
3. **Stride.** It starts about 0.4-0.5 s before impact. Forward to a full ball, the front foot lands about 0.13 s
   before impact, just inside the line of the ball, with the knee bent to 140-160° and the head going over it.
   Back and across to a short one, in about a quarter of a second.
4. **Downswing.** It starts 0.3-0.4 s before impact, and the bat speeds up into the ball. Its peak speed comes
   just before impact.
5. **Contact.** For a drive, the bat is just short of vertical with the handle ahead of the toe, under the eyes.
   For the cross-bat strokes, the bat is near flat, the arms are extended, and the ball is met in front of the body.
6. **Follow-through.** Full and high for a lofted shot. Checked at the target for a drive along the ground. The
   wrists rolled over for a pull or a cut. None for defence.

## Stroke by stroke

| Stroke | Backlift (top) | Downswing (path, time) | Contact | Follow-through | Feet and body |
|---|---|---|---|---|---|
| Forward defence | low, the bat angled to the slips | short, vertical, 0.25 s, slowing into it | bat beside the front pad, angled down, handle well forward | none: soft hands, the bat stays there | long stride to the pitch, knee bent, the head over the ball, back heel up |
| Back-foot defence | short; front elbow high | vertical, 0.25 s, close to the body | under the eyes, handle forward | none | back foot back and across in front of the stumps, weight on it, side-on, the head over the ball |
| Straight drive | high, lateral | vertical arc down the line of the ball, 0.32 s | full face, just short of vertical | checked up at the bowler, or over the shoulder | stride to the pitch, toe to the bowler, front knee bent 147°, back heel up |
| Cover drive | high, lateral | vertical arc, the plane turned to cover | face to cover | up, over the front shoulder | front foot and toe towards cover |
| On drive | high, from the slips | arc from slips to mid-on | 0.4 m in front of the front foot, the knee straighter (162°), the head behind the ball | checked below the shoulder | toe towards mid-on, both feet pointing down the pitch |
| Square drive | high | half-flat, to point | bat near flat, knees bent, low | out to point, then up | front foot across, crouched |
| Flick | normal | as an on drive | the face closed by the wrists late | round to the leg side | front foot inside the line |
| Leg glance | to first slip | short, down beside the pad, 0.22 s | the face turned to fine leg, the pace of the ball used | the wrists keep rolling, then hold | short step, the head and shoulder leaning over it |
| Back-foot punch | short | vertical, 0.24 s, firm | full face, on top of the bounce | short, checked | back and across, up on the toes |
| Square cut | high, over the back shoulder | from high to low, the arms extending, 0.26 s | at arm's length in front, the face rolled over the ball | over the front shoulder, the wrists rolled | back foot back and across towards off stump, toe to point, the weight into it |
| Late cut | over the back shoulder | short and snappy, 0.18 s, late | beside or behind the body, the face opened to third man | a short dab, held | back foot outside off |
| Upper cut | high | flat, rising | the face open, above the shoulder | up over the off side | back and across, leaning back |
| Pull | high | from high, down behind, then flat across the line from off to leg, 0.30 s | in front of the body, arms nearly straight, chest to waist height | the wrists rolled over, the bat round the front shoulder | back foot back and inside the line, the body square on, a pivot on the back foot, the weight from back to front |
| Hook | high, near the shoulder | flat and higher, 0.28 s | above the chest | round the head | quick back foot inside the line, a full pivot |
| Sweep | high | down and across the line, near the ground, 0.30 s | at arm's length in front of the front pad, the bat near flat | round to the leg side, low | long front stride, the front knee bent deep, the back knee down (or just off the ground), the head outside the front knee |
| Slog sweep | higher | fuller and rising | in front of the pad | high over the leg side | as the sweep, the front leg wide of leg stump |
| Lofted drive | the highest | vertical, long, 0.34 s; the front elbow straightens and the wrists uncock | further in front of the front toe | full, high, over the front shoulder | stride (or the batter skips down), the head still; the weight must not fall back |
| Slog over midwicket | very high | big flat arc to the leg side, 0.32 s | in front, the bat at about 45° | full, round the back of the neck | the front leg cleared to the leg side |

Where the sources disagree, the shape takes one of them:

- The pull's height: knee to stomach (Cricinfo) against waist to shoulder (itsonlycricket). The ball decides that
  here.
- The back-foot defence's toe: parallel to the crease (Cricinfo) against to extra cover (Cricket for India). The
  3D batter turns it a little.
- The sweep's back knee: on the ground (most coaches) against just off it (Pitchvision). He kneels.
- The backlift: straight (taught by 83% of coaches) against lateral (75% of international batters). He lifts it
  laterally.

## How the 3D batter plays them

- The game knows the stroke only when the person swipes, which is 0.08 s before the bat meets the ball. Until
  then the batter does what a real one does before he has picked his shot:
  - the trigger;
  - a lateral backlift as the ball is released;
  - a stride whose direction comes from the length (forward to a full ball, back to a short one).
- **The downswing starts at the touch.** The finger going down to play (inside the last 0.3 s) is the batter
  committing, so the hands start down and the blade turns from up behind him towards back down the pitch: the first
  part every stroke's downswing shares (`bat3d.js`: `preAt`). Live downswings are about 0.15 s, not 0.08.
- At the swipe, the bat swings from where it is through the stroke's own mid-swing position to the ball, then
  through the stroke's follow-through.
- **In the replay** the stroke is known from the start, so it is played whole, at the researched times:
  - the stroke's own top of the backlift, set 0.25 s before its downswing;
  - the downswing, over the stroke's `ds` seconds, through its mid-swing position, speeding up into the ball;
  - the stroke's footwork, coming in with the stride rather than at the swipe.
- `b3shots.js` gives each stroke:
  - `top`: the hands and the blade at the top of the backlift;
  - `via`: the blade at mid-swing, and how far the hands' path bows away from a straight line there;
  - `ds`: the downswing's length in seconds;
  - as before, `hit` (the blade at contact), `fin` (two follow-through poses) and `feet`.
- **The stride now follows the numbers:**
  - forward: it starts 0.5 s before contact, and the front foot is down 0.13 s before;
  - back: a quarter of a second, ending 0.2 s before contact.
- **The pull and the hook pivot.** The back foot turns open as the body swivels, and the weight goes from the back
  foot to the front through the stroke.
- **The blade never goes through him** (`bat3d.js`: `setBat`, `bladeClear`). Once he is posed, the blade is checked
  against his body. The body is modelled as capsules round the legs (with the pads), the hips, the trunk, the
  shoulders and the head; the blade as points from its shoulders to the toe, each 3.2 cm thick.
  - Where the blade would pass through him, it turns about the hands just far enough to clear. Where it is in him
    right below the hands, which turning can't move, the hands slide out too.
  - He is then posed again round the moved bat, and the check runs a second time, because his trunk follows the
    hands.
  - The move is limited to 20 degrees of turn and 8 cm of slide from where the stroke puts the bat. Without the
    limit, a blade wedged between the front pad and his body was pushed from one into the other until it lay flat
    over his head (seen in a live forward defence). A blade brushing the pad is the lesser fault.
  - The correction grows and fades with the overlap, so the bat brushes past the pad instead of jumping.
  - It works on every frame, live and in the replay. As he relaxes after the stroke the hands may slide further
    (up to 22 cm), since the bat is only coming down in front of him.
  - **Running with the bat** (`carryClear`): his arm swings the carried bat into his thigh and shin, so it is
    turned out about the hand, away from the leg, up to 35 degrees. The non-striker's bat too. Live: was about
    4 cm into the shin, now none.
  - **Playing round the pad** (`padFix`): on a ball on his pads the blade comes down where his front pad is, and
    the 20-degree turn can't clear it. Posed at contact, any leg the blade is in is moved sideways away from it
    (a thigh up by his hip moves both feet, so his hips go too), up to 25 cm, there by contact. Each stance is
    scored against all of him after the clearance, because moving his feet can bring his hips into his hands,
    and a moved stance is kept only for a gain of 2 cm or more. Only on a hit: a miss keeps its stride, because
    the lbw reads the pads. Live, front-pad overlaps of about 10 cm came down to about 3 cm.
  - **Balls into his body** (a flick or an on drive off his hips, or a miss there): he meets the ball level with
    his hips rather than out in front, and the bat sat up to 14 cm into his hips or trunk around contact. Four
    changes, each measured live over the same eight balls (the nets bowl the same sequence after a reload):
    - *Making room* (`B3BODY.batter`, `room`): his hips go back from the handle and the top half of the blade, up
      to 15 cm, the trunk as leaned and rolled. Always on it helped the misses and hurt clean hits (the hips moved
      into the blade on the other side), so `setBat` poses him with and without it on every frame and blends
      towards whichever leaves the bat clearer, over a tenth of a second.
    - *A miss passes on the clear side* (`strike`): a miss is shown 17 cm beside the ball; close to his body, on
      whichever side the blade is not in him. It is a miss either way, by as much.
    - *The flick's follow-through* goes round in front of him towards midwicket (the blade was flat across his
      belly just after contact).
    - *Relaxing* (`setBat`): the bat comes down in front of where his feet are (from where he stood at the crease, a
      long stride put it in his hips), and the hands come round in front of him, not across through him.
    - Worst per ball, cm, before and after: flick middle 3.0 / 0; flick miss 10.9 / 6.1; straight miss 0.5 / 0.5;
      cover 0.6 / 0.6; flick edge 14.1 / 10.9; pull miss (relaxing) 13.8 / 5.3; square 3.6 / 4.6; on drive miss
      11.4 / 4.0. A mean of 7.2 came down to 4.0.
    - Tried and not kept: a larger turn limit (30 to 40 degrees) only moved the overlap up the blade to the hands;
      the hip room on every frame (see above).
    - *In time after contact* (`setBat`): the worst of what was left was in the follow-through's first frames,
      where the play runs slowed just after contact and the room, timed by the play's clock, had barely begun.
      Now it is timed by the screen (20 a second, the old 10 once he relaxes), stays a tenth of a second once
      wanted (only while it does not make it worse), and is not dropped as the flight hands over to the
      follow-through. Another eight balls, cm, before and after: straight drive 11.1 / 0; edged flick 9.0 / 2.3;
      punch 3.0 / 0.4; cut 6.5 / 6.2; and eight more unchanged (they are while he relaxes, or a cut whose blade
      goes the other way round him).
    - **What is left:** a cut or a pull with the blade across his trunk for a frame (about 6 cm), and the bat in his
      hips while he relaxes after some pulls (6 to 12 cm).
  - **The last frames of the downswing.** Live, the stroke is picked at the swipe, 0.08 to 0.1 s before contact, and
    the bat came down from the backlift in that time. Two things put most of the movement in the last frames:
    - the blade's direction was a straight blend of directions pointing nearly opposite ways (up behind him, down
      at the ball), made unit length after, which turns slowly at first and fast at the end (an on drive 14, 14,
      18, 39, 68 degrees a frame). It now turns along the sphere (slerps through the same mid-swing direction);
    - the timing, u^1.7 from rest, fits a whole 0.28 s downswing (a replay, kept) but in 0.08 s put twice the
      average speed into the last frame. Live it now starts at half the average and ends at 1.45 times.
    - The toe, m/s, the last five frames before contact, before and after: lofted drive 10, 13, 20, 41, 60 / 7,
      13, 22, 39, 50; straight drive ... 32, 60 / 9, 15, 26, 43, 51; cover 9, 14, 22, 35, 42 (after). The bat still
      speeds up into the ball, without the snap.
  - Measured over all 19 strokes, right- and left-handed, posed with the ball where each stroke meets it:
    - before: up to 15 cm inside the body, for as many as 40 frames of a 1.4 s stroke (both defences and the glance
      sat in the front pad);
    - after: none in most strokes.
  - Live, in the nets (the stroke picked 0.08 s before contact, from the generic backlift):
    - before: 2 to 12 cm;
    - after: mostly under 4 cm, at the top of the blade by the hands. Up to 10 cm for a frame or two where a ball
      right on the pads is driven or flicked and the 20-degree limit stops the blade clearing the front thigh pad.
  - The two sweeps' backlift now goes out to the off side rather than up past his head (he is down on one knee
    under it). The slog sweep meets the ball with the toe slightly down, as the sweep does.
  - The slog sweep's follow-through swings the hands round in front of him (0.4 m out) rather than across his
    chest. Posed, it went from 13.6 cm into his trunk just after contact to 6.6 cm, now in the downswing.
