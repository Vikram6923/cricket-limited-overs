"""Per-delivery outcome model (design section 4).

    rate_m = baseline[comp][year][phase][m] x batter phase index x bowler phase index x situation_m

The legal-ball distribution is built so that every fitted index is honoured at once: P(wicket), P(run-out),
P(four), P(six) come straight from their rates; P(dot) matches the dot rate (dots in the data include wicket balls);
the remaining mass goes to 1/2/3 with a mean chosen so that expected runs off the bat match the runs rate.
"""
from __future__ import annotations

import json
import math
import random
from dataclasses import dataclass, field
from pathlib import Path

DISMISSALS = ("bowled", "lbw", "caught_fielder", "caught_keeper", "caught_bowler", "stumped", "hit_wicket")
NO_SITUATION = {}

# Where a played ball met the bat (webui/bat3d.js works it out from the swipe and the ball: design C,
# docs/physics_play_research.md 9.9): off the middle, off an edge, or missed. Given that, the ball is rolled from
# P(outcome | contact) = P(outcome) P(contact | outcome) / P(contact), with P(contact | outcome) below: of the
# balls that went for four, the share that came off an edge, and so on. So when contacts come at the rate the
# engine itself implies (P(contact) = sum over outcomes), the balls are exactly the engine's on average; a better
# player middles more and gets out less. The same random numbers are drawn either way.
# The shares are judgement, set so that false shots (edges and misses) come about once in four balls in a T20
# and a wicket about every five false shots (CricViz-based counts: 5.6 in T20Is, 7.7 in ODIs, 10.1 in Tests).
# "pad_out" is a miss that ball tracking would give out lbw (bat3d.js: track; research doc 9.16): it struck the
# batter, did not pitch outside leg, hit him in line (or outside off with no shot) and would go on to hit the
# stumps. Only such a ball can be an lbw, and it is one about a third of the time (the rest are not given, or not
# appealed); a plain miss can be bowled or stumped but never lbw. Its share of the dot balls (PAD_OUT) is set so
# that the engine implies it for about 16% of missed balls, as often as the 3D view's deliveries do it when the
# batter misses them (measured: 13% from pace, 22% from spin).
PAD_OUT = 0.036
CONTACTS = ("middle", "edge", "miss", "pad_out")
CONTACT_GIVEN = {                              # outcome -> P(contact | outcome); runs off the bat need the bat
    "0": {"middle": 0.59, "edge": 0.11, "miss": 0.30 - PAD_OUT, "pad_out": PAD_OUT},
    "1": {"middle": 0.86, "edge": 0.14}, "2": {"middle": 0.86, "edge": 0.14}, "3": {"middle": 0.88, "edge": 0.12},
    "4": {"middle": 0.88, "edge": 0.12}, "6": {"middle": 0.98, "edge": 0.02}, "RO": {"middle": 0.9, "edge": 0.1},
}
CONTACT_KIND = {                               # dismissal -> P(contact | dismissal)
    "bowled": {"middle": 0.05, "edge": 0.35, "miss": 0.6},       # played on off an inside edge, or beaten
    "lbw": {"pad_out": 1.0},
    "caught_fielder": {"middle": 0.7, "edge": 0.3},              # slips, gully and leading edges; the rest mishits
    "caught_keeper": {"middle": 0.08, "edge": 0.92},             # gloved down the leg side counts as middle
    "caught_bowler": {"middle": 0.65, "edge": 0.35},
    "stumped": {"miss": 1.0},
    "hit_wicket": {"middle": 1.0},
}
# Where the batter's feet were when he played it (webui/bat3d.js: his footwork): out of his ground down the pitch, in
# it, or moved across to the off side or away to leg. Only a played ball says (None: the engine as fitted). A miss
# down the pitch can be stumped four times as readily as the engine's average miss; one in his crease hardly ever
# (an overbalance, a foot dragged); a miss after making room exposes the stumps (bowled half as often again).
FEET = ("in", "out", "leg", "off")
FEET_KIND = {"in": {"stumped": 0.2}, "out": {"stumped": 4.0}, "leg": {"stumped": 0.4, "bowled": 1.5}, "off": {"stumped": 0.4}}

# How well a ball off the middle was timed (a shot's quality q, webui/b3ball.js: judge) and whether it was hit along
# the ground or in the air: each outcome's odds, given the middle, are multiplied by e^(TIMED + slope x how far q is
# from TIMED_MID) and made to add up to 1 again. A typical middled shot is about 0.5, the best timing alone 0.75, a
# mistimed one 0.1-0.3. Above the middle the reward grows faster than in line (the power), so it is the nearly
# perfect ball that flies; below it a big hit is caught more and rarely clears the rope. A ball hit along the ground
# does not go for six (AIR_SHARE of the engine's sixes stay, a mistake in the air; the rest are fours) and gets
# out less for it. The size is judgement (there is no data on how people swipe), set so that a typical player (three
# swipes in four within 0.7 of the window: b3ball.js, meet) makes of either shot what he did before, runs against
# wickets: only better or worse timing changes what it is worth. Only a played ball says where it met the bat, so
# simulated matches never come here. Blocks keep the slopes in situation.py; a ball left alone has its own odds (left).
TIMED = {"ground": {"W": -0.6, "4": 0.38, "0": -0.15},
         "loft": {"W": -0.18, "4": 0.05, "6": 0.15, "0": -0.3, "1": -0.1}}
TIMED_UP = {"ground": {"W": -0.5, "0": -0.9, "1": -0.5, "4": 0.55},
            "loft": {"W": -0.7, "0": -1.6, "1": -1.8, "2": -0.5, "3": -0.5, "4": 0.2, "6": 0.8}}
TIMED_DOWN = {"ground": {"W": 0.4, "0": 0.35, "4": -0.6, "6": -0.6},
              "loft": {"W": 0.3, "0": 0.3, "1": 0.1, "4": -0.5, "6": -0.7}}
TIMED_MID, TIMED_UNIT, TIMED_POWER, TIMED_MOST = 0.5, 0.25, 1.5, (1.3, 2.5)
AIR_SHARE = {"ground": 0.05, "block": 0.05}
Q_STEPS = 20                                    # q counts in steps of 1/20, so every step can be worked out beforehand


def q_step(q: float) -> int:
    """The step of a shot's quality, 0 (q = -1) to 2 x Q_STEPS (q = 1). The page finds it the same way
    (webui/captain.js: b3Known)."""
    return int(math.floor(q * Q_STEPS + Q_STEPS + 0.5))


def step_q(i: int) -> float:
    return (i - Q_STEPS) / Q_STEPS


# A ball the person bowled (webui/bat3d.js, docs/bowling_plan.md 4.5): where it pitched and where it passed the
# stumps put it in a cell of length and line (data/engine/delivery_<fmt>.json, scripts/build_hawkeye.py: five
# lengths by five lines), and the ball is rolled from P(outcome | cell) = P(outcome) P(cell | outcome) / P(cell),
# P(cell | outcome) from ball tracking. Averaged over the cells real bowlers hit, the factor is 1, so a person who
# bowls like them gets the engine's rates; one who bowls more good lengths gets what good lengths really get, and
# no ball can do better than the data says it does. The dismissal kinds turn the same way (a full ball at the
# stumps: more bowled and lbw). A run out and a hit wicket say nothing about the ball (the cell's share of all
# balls). The wide is called by Bayes too, from where it passed (DELIVERY "wide"), at the engine's own wide rate.
DELIVERY_DIR = Path(__file__).resolve().parent.parent / "data" / "engine"
_DELIVERY: dict = {}
BALL_OUT = {"0": "0", "1": "1", "2": "23", "3": "23", "4": "4", "6": "6"}
# The data's factor for a cell was measured at the rate real bowlers bowl that length: a yorker is 4% of a T20
# seamer's balls and works partly because it is a surprise. A batter who has just had the same length over and over
# expects it, so a length bowled to him at more than REPEAT_TOL times its share of real balls (over his last
# REPEAT_N hand-bowled balls, REPEAT_K pseudo-balls of the real mix added) has what helps the bowler shrunk towards
# nothing: factor^s, s = REPEAT_TOL x share / his rate (what hurts the bowler stays: a half-volley expected is no
# harder to hit). The first yorker has its full effect, the sixth in a row a seventh of it; a seamer bowling a good
# length every ball keeps seven tenths of its edge, a spinner (whose stock ball it is) all of it. Set so that no
# ball aimed every ball takes wickets at 1.3 times the engine's rate (tests/test_bowling.py; docs/bowling_plan.md
# 4.5, "no exploit"; the other half of setting a batter up, step 10). Judgement: there is no data on repeated balls.
REPEAT_TOL, REPEAT_N, REPEAT_K = 2.0, 12, 4.0
# Setting a batter up (docs/bowling_plan.md step 10; research: a batter "gets set" to a length, and the ball that
# changes it after a run beats him: the bouncer after the full ones, the yorker after the back of a length). In an
# over, a ball whose length differs from a run of SETUP_RUN or more of the same length just bowled to him (or one
# two line bands from the run's line) has its factor on a wicket and a dot raised by 1 + SETUP_G x (the run, past
# its first ball, up to 2) / 2: x1.06 after two of a kind, x1.12 after three or more, on what comes of beating
# the bat (the plan's "miss and edge odds"): a dot, bowled, lbw, caught behind. Every factor is divided by
# its mean over real overs (balls drawn as the tracking data has them, so a real over's variety is in it), which
# makes it average 1 over real bowling: the balls that set nothing up lose a little (about 1%) of what the planned
# ones gain, so the engine's rates stand and repeating one ball gains nothing. The size is judgement: no data
# measures it; it stays small next to a cell's own tilt (a yorker's wicket factor is about 2). Only length and
# line count: the data has no kinds or speeds to keep a change of pace honest against.
SETUP_G, SETUP_RUN, SETUP_MC = 0.12, 2, 20000
BEATEN = ("bowled", "lbw", "caught_keeper")
# The guessing game (two players, docs/bowling_plan.md step 11): the batter may say which length he expects. Right,
# what comes of beating the bat (as setting up: a dot, bowled, lbw, caught behind) is GUESS_G less likely; wrong, it
# is more likely by GUESS_G x p / (1 - p), p the guessed length's share of real balls (its share in the tracking
# data, this format, kind and phase), so a guess averages 1 against a bowler who bowls as real bowlers do, whatever
# he guesses: guessing the commonest length every ball gains nothing, reading the bowler does. A yorker guess
# covers the full toss too. The size is judgement (no data on what batters expect).
GUESS_G = 0.15
GUESS_LENS = {"yorker": (0, 1), "full": (2,), "good": (3,), "short": (4,)}
_SETUP_Z: dict = {}
BALL_KIND = {"bowled": "bowled", "lbw": "lbw", "caught_fielder": "caught", "caught_keeper": "caught",
             "caught_bowler": "caught", "stumped": "stumped"}


def delivery_table(fmt: str) -> dict | None:
    """The tracking table for bowled balls (None if it was not built for this format)."""
    if fmt not in _DELIVERY:
        p = DELIVERY_DIR / f"delivery_{fmt}.json"
        T = json.loads(p.read_text(encoding="utf-8")) if p.exists() else None
        if T:                                # stored rounded: each share list made to add up to 1 again, so the
            norm = lambda v: [x / s for x in v] if (s := sum(v)) > 0 else v  # noqa: E731   factor averages 1
            for kind in T["cells"]:
                T["marg"][kind] = {ph: norm(v) for ph, v in T["marg"][kind].items()}
                T["cells"][kind] = {ph: {o: norm(v) for o, v in d.items()} for ph, d in T["cells"][kind].items()}
        _DELIVERY[fmt] = T
    return _DELIVERY[fmt]


def ball_cell(T: dict, kind: str, ball: dict) -> int:
    """The cell (length x line) a bowled ball falls in, as the table names them: its length by the time from the
    bounce to the bat (the pitching point scaled by the speed, as build_hawkeye.word), and where it passed."""
    y, line = ball["y"], ball["line"]
    if y < 0.25:
        li = 0
    else:
        sp = min(max(ball["speed"] / 3.6, 15.0), 46.0)
        x = y * T["ref"][kind] / sp
        a, b, c = T["cuts"][kind]
        li = 1 if x < a else 2 if x < b else 3 if x < c else 4
    lj = sum(1 for e in T["lines"] if line >= e)
    return li * len(T["line_names"]) + lj


@dataclass(slots=True)
class Outcome:
    legal: bool                 # counts as one of the six balls of the over
    faced: bool                 # counts as a ball faced by the striker (everything except wides)
    bat_runs: int = 0
    extra: str = ""             # "" | "w" | "nb" | "b" | "lb"
    extra_runs: int = 0         # runs credited as extras (a no-ball's penalty run, wides, byes, leg byes)
    wicket: str = ""            # "" | one of DISMISSALS | "run_out"
    non_striker_out: bool = False
    ran: int = 0                # runs physically run (decides the change of strike)
    byes: int = 0               # on a no-ball only: byes / leg byes run as well (included in extra_runs)
    bye_kind: str = ""          # "b" | "lb" for those
    # Position within the sampled scoring band. Reuse the draw for the
    # distance of a directed hit without advancing the match RNG.
    fraction: float = field(default=0.5, repr=False, compare=False)
    direction: float | None = field(default=None, repr=False, compare=False)


def winning_delivery(o: Outcome, needed: int) -> Outcome:
    """End play at the winning penalty or completed run, before scoring or replay logging."""
    if o.bat_runs + o.extra_runs < needed:
        return o
    penalty = int(o.extra in ("w", "nb"))
    if penalty == needed:
        return Outcome(legal=False, faced=o.faced, extra=o.extra, extra_runs=1)
    if not o.ran:  # boundary allowance stands in full
        return o
    runs = needed - penalty
    if o.bat_runs:
        return Outcome(o.legal, o.faced, bat_runs=runs, extra=o.extra, extra_runs=penalty, ran=runs)
    return Outcome(o.legal, o.faced, extra=o.extra, extra_runs=needed, ran=runs,
                   byes=runs if o.byes else 0, bye_kind=o.bye_kind)


def _pick(rng: random.Random, dist: dict) -> str:
    return _sample(rng, dist)[0]


def _sample(rng: random.Random, dist: dict) -> tuple[str, float]:
    """Sample a band and retain the uniform position within that band."""
    u = rng.random()
    acc = 0.0
    last = None
    for k, p in dist.items():
        acc += p
        last = k
        if u < acc:
            return k, 1 - (acc - u) / p
    return last, 1.0


class BallModel:
    def __init__(self, basics: dict):
        self.b = basics
        self.free_hit = basics.get("free_hit", {})
        self.no_ball = basics.get("no_ball", {})
        self.wide_runs = {int(k): v for k, v in basics["wide_runs"].items()}
        self.ro_ns = basics["run_out"]["non_striker_share"]
        self.ro_runs = {int(k): v for k, v in basics["run_out"]["runs_completed"].items()}

    # ------------------------------------------------------------------ probabilities
    def legal_probs(self, base: dict, bat: dict, bowl: dict, other_out: float, sit: dict,
                    free_hit, phase: str) -> dict:
        """Probabilities of a legal ball's outcomes: W, RO, 6, 4, 0, 1, 2, 3.
        free_hit: False, True (the ball after a no-ball) or "nb" (the no-ball itself): no bowler's wicket, and
        the scoring rates that go with each."""
        g = sit.get
        rw = base["wkt"] * bat["wkt"] * bowl["wkt"] * g("wkt", 1.0)
        rro = base["other_out"] * other_out * g("run_out", 1.0)
        r4 = base["four"] * bat["four"] * bowl["four"] * g("four", 1.0)
        r6 = base["six"] * bat["six"] * bowl["six"] * g("six", 1.0)
        rdot = base["dot"] * bat["dot"] * bowl["dot"] * g("dot", 1.0)
        rruns = base["runs"] * bat["runs"] * bowl["runs"] * g("runs", 1.0)
        if free_hit:
            if free_hit == "nb":
                fh = self.no_ball.get(phase) or {"runs": 1.0, "four": 1.0, "six": 1.0, "dot": 1.0}
            else:
                fh = self.free_hit.get(phase) or {"runs": 1.5, "four": 1.4, "six": 2.5, "dot": 0.7}
            rw = 0.0
            r4 *= fh["four"]
            r6 *= fh["six"]
            rdot *= fh["dot"]
            rruns *= fh["runs"]
        p_w = min(rw, 0.45)
        p_ro = min(rro, 0.05)
        p4 = min(r4, 0.45)
        p6 = min(r6, 0.35)
        if p4 + p6 > 0.7:
            s = 0.7 / (p4 + p6)
            p4, p6 = p4 * s, p6 * s
        p_dot = max(rdot - p_w - p_ro, 0.01)
        rest = 1.0 - p_w - p_ro - p4 - p6
        p_dot = min(p_dot, rest - 0.01)
        p123 = rest - p_dot
        need = rruns - 4 * p4 - 6 * p6
        mu = need / p123 if p123 > 0 else 1.0
        if mu < 1.0 or mu > 2.0:
            # can't honour both the dot rate and the runs rate: honour runs, move the difference into dots
            mu = min(max(mu, 1.0), 2.0)
            p123 = min(max(need / mu, 0.01), rest - 0.01)
            p_dot = rest - p123
        split = self.b["run_split"][phase]
        s3 = split.get("3", 0.01)
        p2_share = min(max(mu - 1.0 - 2 * s3, 0.0), 1.0 - s3)
        p1_share = 1.0 - p2_share - s3
        return {"W": p_w, "RO": p_ro, "6": p6, "4": p4, "0": p_dot,
                "1": p123 * p1_share, "2": p123 * p2_share, "3": p123 * s3}

    # ------------------------------------------------------------------ sampling
    def delivery(self, rng: random.Random, base: dict, striker, bowler, phase: str, bowl_type: str,
                 sit: dict = NO_SITUATION, free_hit: bool = False, contact: str | None = None,
                 wide: bool | None = None, lbw: bool | None = None, feet: str | None = None,
                 ball: dict | None = None, intent: str | None = None, q: float = 0.0,
                 memo: dict | None = None) -> Outcome:
        """One ball. contact: where a played ball met the bat (CONTACTS), or None for the engine as fitted.
        wide: whether the ball the person faced in 3D was a wide (webui/bat3d.js draws it at p_wide below, so the
        rate is the engine's), or None to roll it here. lbw: False for a ball left alone that ball tracking would
        not give out (it cannot be lbw: the wicket, if one falls, is another kind). feet: where the batter's feet were
        (FEET), with a contact. ball: a ball the person bowled, as `bowled_ball` prepares it: the wide is called
        from where it passed, a no-ball is his overstep, and the outcome is rolled given its cell. intent, q: the
        shot played and how well it was timed (TIMED), with a contact. memo: a dict kept over many shots at this one
        ball (match.py: ready_balls), so the odds that a shot's timing does not touch are worked out once.
        The same random numbers are drawn either way."""
        w = base["wide"] * bowler.wide * sit.get("wide", 1.0)
        nb = base["noball"] * bowler.noball
        tot = 1.0 + w + nb
        u = rng.random()
        no_ball = None
        if ball is not None:                 # bowled by hand: the wide by where it went, the no-ball by his foot
            no_ball = ball["nb"]  # an overstep takes precedence over a wide line
            wide = not no_ball and u < self.wide_given(ball, w / (1.0 + w))
        if wide is False and no_ball is None:   # decided in 3D: not a wide; a no-ball keeps its own rate
            w, tot = 0.0, 1.0 + nb
        if wide or (wide is None and u < w / tot):
            runs = _pick(rng, self.wide_runs)
            return Outcome(legal=False, faced=False, extra="w", extra_runs=runs, ran=max(runs - 1, 0) % 4)
        bat, bwl = striker.bat[phase], bowler.bowl[phase]
        nb_ = no_ball if no_ball is not None else u < (w + nb) / tot
        given = None                         # the odds, the kinds of dismissal and the byes' share, before the timing
        if memo is not None and ball is None:
            key = (intent, contact, feet, lbw, None if contact and intent in TIMED else q)      # (a leave keeps its q: left)
            given = memo.get(key)
        if given is None:
            probs = self.legal_probs(base, bat, bwl, striker.other_out, sit, "nb" if nb_ else free_hit, phase)
            given = self._given(probs, phase, bowl_type, contact, lbw, feet, ball)
            if intent == "leave" and not contact:
                given = self.left(given, q, lbw)
            if memo is not None and ball is None:
                memo[key] = given
        if nb_:
            # no-ball: the batter plays it, can't be out except run out; one extra run; next ball is a free hit.
            # Byes and leg byes run off it count as well as the penalty run.
            o = self._legal(rng, given, phase, self.no_ball.get(phase), contact, intent, q)
            o.legal = False
            if o.extra:
                o.byes, o.bye_kind = o.extra_runs, o.extra
            o.extra = "nb"
            o.extra_runs = 1 + o.byes
            return o
        return self._legal(rng, given, phase, None, contact, intent, q)

    # ------------------------------------------------------------------ a ball the person bowled
    @staticmethod
    def bowled_ball(ball: dict, fmt: str, bowl_type: str | None, phase: str, seen: list | None = None,
                    over: list | None = None, guess: str | None = None) -> dict | None:
        """A bowled ball (situation.ball_of) made ready for delivery(): the table for the format, pace or spin, the
        phase's shares (all phases where the table has no such phase), the ball's cell and how much of its tilt
        stands (s), from the lengths of the batter's last hand-bowled balls (seen: their length indices, oldest
        first). over: the cells bowled to him earlier in this over (setting him up: g, SETUP_G). None if there is
        no table (the ball is then rolled as the engine has it). guess: the length the batter said he expects
        (two players; GUESS_G)."""
        T = delivery_table(fmt)
        if not T or not ball:
            return None
        kind = bowl_type if bowl_type in ("pace", "spin") else ("spin" if ball.get("spin") else "pace")
        cells, marg = T["cells"][kind], T["marg"][kind]
        ph = phase if phase in cells else "all"
        cell = ball_cell(T, kind, ball)
        nl = len(T["line_names"])
        li = cell // nl
        share = sum(marg[ph][li * nl:(li + 1) * nl])
        last = (seen or [])[-REPEAT_N:]
        rate = (last.count(li) + REPEAT_K * share) / (len(last) + REPEAT_K)
        s = min(1.0, REPEAT_TOL * share / rate) if rate > 0 else 1.0
        g = BallModel.setup_raw(over or [], cell, nl) / BallModel.setup_z(fmt, kind, ph, marg[ph], nl)
        if guess in GUESS_LENS:
            lens = GUESS_LENS[guess]
            p = min(sum(sum(marg[ph][i * nl:(i + 1) * nl]) for i in lens), 0.95)
            g *= (1.0 - GUESS_G) if li in lens else 1.0 + GUESS_G * p / (1.0 - p)
        return {"cell": cell, "len": li, "s": round(s, 4), "g": round(g, 4), "line": ball["line"], "nb": bool(ball.get("nb")),
                "lik": cells[ph], "marg": marg[ph], "wide": T["wide"][kind], "wide_edges": T["wide_edges"]}

    @staticmethod
    def setup_raw(before: list, cell: int, nl: int) -> float:
        """The set-up factor before normalising: before, the cells bowled to this batter earlier in this over
        (oldest first); cell, this ball's."""
        if len(before) < SETUP_RUN:
            return 1.0
        li, lj = divmod(cell, nl)
        run_l, r = before[-1] // nl, 0
        lines = []
        for c in reversed(before):
            if c // nl != run_l:
                break
            r, lines = r + 1, lines + [c % nl]
        if r < SETUP_RUN:
            return 1.0
        changed = li != run_l or abs(lj - sum(lines) / len(lines)) >= 2
        return 1.0 + SETUP_G * min(r - 1, 2) / 2 if changed else 1.0

    @staticmethod
    def setup_z(fmt: str, kind: str, ph: str, marg: list, nl: int) -> float:
        """The set-up factor's mean over real overs: six balls drawn from the data's cells (a fixed seed, so it is
        the same number every run), the factor of each ball after the first."""
        key = (fmt, kind, ph)
        if key not in _SETUP_Z:
            rng = random.Random(10)
            cells, tot, n = list(range(len(marg))), 0.0, 0
            for _ in range(SETUP_MC // 5):
                over = rng.choices(cells, weights=marg, k=6)
                for i in range(1, 6):
                    tot, n = tot + BallModel.setup_raw(over[:i], over[i], nl), n + 1
            _SETUP_Z[key] = tot / n
        return _SETUP_Z[key]

    @staticmethod
    def wide_given(bb: dict, pw: float) -> float:
        """The chance a ball that passed the stumps where this one did is called wide: P(wide) P(line | wide) /
        P(line), with the engine's chance of a wide for this bowler as P(wide)."""
        lo, hi, step = bb["wide_edges"]
        i = min(max(int((bb["line"] - lo) / step), 0), len(bb["wide"]["wide"]) - 1)
        a, b = pw * bb["wide"]["wide"][i], (1.0 - pw) * bb["wide"]["legal"][i]
        return a / (a + b) if a + b > 0 else pw

    @staticmethod
    def bowled(probs: dict, mix: dict, bb: dict) -> tuple[dict, dict, float]:
        """The ball's outcomes and the dismissal kinds given its cell (Bayes, as `given`), and P(cell) / P(cell over
        real balls) for this ball as the engine has it (1 on average over the cells real balls fall in). Keys keep
        their order, so a pick reads the same way."""
        c, lik, m, s = bb["cell"], bb["lik"], bb["marg"][bb["cell"]], bb.get("s", 1.0)
        if m <= 0:                           # a cell no real ball fell in: nothing to go on
            return probs, mix, 0.0
        # the likelihoods as factors against the cell's share of all balls; for a repeated length (s < 1) only what
        # helps the bowler (more wickets and dots, fewer runs) is shrunk: expecting it, the batter loses less to it,
        # and never does worse against a bad ball for having seen it before
        kind_lik = {d: (lik[BALL_KIND[d]][c] / m if d in BALL_KIND else 1.0) for d in mix}
        tot = sum(mix.values()) or 1.0

        def factor(k: str) -> float:
            if k == "W":
                f = sum(v * kind_lik[d] for d, v in mix.items()) / tot
            elif k in BALL_OUT:
                f = lik[BALL_OUT[k]][c] / m
            else:
                return 1.0
            helps = f > 1.0 if k in ("W", "0") else f < 1.0
            return f ** s if helps else f
        # set up (or not) by the balls before it in the over: the ball that beats the bat, a dot (the play and
        # miss), bowled, lbw or caught behind off the edge (BEATEN), is g times as likely; the other kinds stand
        g = bb.get("g", 1.0)
        if g != 1.0:
            kind_lik = {d: f * (g if d in BEATEN else 1.0) for d, f in kind_lik.items()}
        L = {k: factor(k) for k in probs}
        if "0" in L:
            L["0"] *= g
        if s < 1.0:
            kind_lik = {d: f ** s for d, f in kind_lik.items()}
        joint = {k: p * L[k] for k, p in probs.items()}
        pc = sum(joint.values())
        kinds = {d: v * kind_lik[d] for d, v in mix.items()}
        sk = sum(kinds.values())
        return ({k: v / pc for k, v in joint.items()} if pc > 0 else probs,
                {d: v / sk for d, v in kinds.items()} if sk > 0 else mix, pc)

    @staticmethod
    def p_wide(base: dict, bowler, sit: dict = NO_SITUATION) -> float:
        """The chance this ball is a wide, as delivery() draws it (sent to the 3D view with each ball)."""
        w = base["wide"] * bowler.wide * sit.get("wide", 1.0)
        return w / (1.0 + w + base["noball"] * bowler.noball)

    def mix(self, phase: str, bowl_type: str) -> dict:
        """The dismissal kinds' shares for the phase and type of bowler."""
        return self.b["dismissal"][phase].get(bowl_type) or self.b["dismissal"][phase]["unknown"]

    @staticmethod
    def given(probs: dict, mix: dict, contact: str, feet: str | None = None) -> tuple[dict, dict, float]:
        """The ball's outcomes and the dismissal kinds given where it met the bat (Bayes, CONTACT_GIVEN), and
        P(contact) for this ball as the engine has it. Keys keep their order, so a pick reads the same way.
        feet (FEET): where his feet were, which makes a stumping (or a bowled) more or less likely (FEET_KIND)."""
        tot = sum(mix.values()) or 1.0                 # the shares as stored add up to 1 only to rounding
        fk = FEET_KIND.get(feet, {})
        ck = lambda d: CONTACT_KIND.get(d, {}).get(contact, 0.0) * fk.get(d, 1.0)  # noqa: E731
        lik = {k: (sum(m * ck(d) for d, m in mix.items()) / tot if k == "W"
                   else CONTACT_GIVEN[k].get(contact, 0.0)) for k in probs}
        joint = {k: p * lik[k] for k, p in probs.items()}
        pc = sum(joint.values())
        kinds = {d: m * ck(d) for d, m in mix.items()}
        sk = sum(kinds.values())
        return ({k: v / pc for k, v in joint.items()} if pc > 0 else probs,
                {d: v / sk for d, v in kinds.items()} if sk > 0 else mix, pc)

    @staticmethod
    def timed(probs: dict, intent: str | None, q: float, contact: str) -> dict:
        """The odds of a ball that met the bat, given the shot and its timing (TIMED). Keys keep their order."""
        air = AIR_SHARE.get(intent)
        if air is not None and probs.get("6"):
            probs = {**probs, "6": probs["6"] * air, "4": probs["4"] + probs["6"] * (1.0 - air)}
        if contact != "middle" or intent not in TIMED:
            return probs
        x = (step_q(q_step(q)) - TIMED_MID) / TIMED_UNIT
        t = TIMED_UP[intent] if x > 0 else TIMED_DOWN[intent]
        x = min(x ** TIMED_POWER, TIMED_MOST[0]) if x > 0 else min(-x, TIMED_MOST[1])
        out = {k: p * math.exp(TIMED[intent].get(k, 0.0) + t.get(k, 0.0) * x) for k, p in probs.items()}
        s = sum(out.values())
        return {k: p / s for k, p in out.items()} if s > 0 else probs

    @staticmethod
    def left(given: tuple, q: float, lbw: bool | None) -> tuple[dict, dict, float]:
        """The odds of a ball left alone that ball tracking would not give out lbw, or about which nothing is known
        but that it was left. It never touches the bat, so it brings no runs off it, no catch and no run out: a dot,
        byes, or the stumps. q = -1: the 3D view's ball goes on to hit them, and it does (not off a no-ball or a free
        hit). lbw False: it was tracked and misses. Otherwise (a leave called without seeing the ball: two players)
        the engine's own chance of bowled or lbw."""
        probs, mix, _ = given
        hit = {d: (m if d in ("bowled", "lbw") else 0.0) for d, m in mix.items()}
        s, tot = sum(hit.values()), sum(mix.values()) or 1.0
        if q <= -1.0:
            w, hit = float(probs["W"] > 0), {"bowled": 1.0}
        elif lbw is False or s <= 0:
            w = 0.0
        else:
            w = probs["W"] * s / tot
            hit = {d: m / s for d, m in hit.items()}
        return ({k: w if k == "W" else 1.0 - w if k == "0" else 0.0 for k in probs}, hit,
                CONTACT_GIVEN["0"]["miss"] + CONTACT_GIVEN["0"]["pad_out"])

    def _given(self, probs: dict, phase: str, bowl_type: str, contact: str | None, lbw: bool | None,
               feet: str | None, ball: dict | None) -> tuple[dict, dict, float]:
        """The outcomes' odds and the dismissal kinds, given how the ball was bowled and where it met the bat, and the
        share of balls the byes come from."""
        mix = self.mix(phase, bowl_type)
        if lbw is False and mix.get("lbw"):
            mix = {d: (0.0 if d == "lbw" else m) for d, m in mix.items()}
        if ball is not None:                 # where it was bowled first, then (two people) where it met the bat
            probs, mix, _ = self.bowled(probs, mix, ball)
        miss_share = 1.0
        if contact:
            probs, mix, _ = self.given(probs, mix, contact, feet)
            miss_share = CONTACT_GIVEN["0"]["miss"] + CONTACT_GIVEN["0"]["pad_out"]
        return probs, mix, miss_share

    def _legal(self, rng: random.Random, given: tuple, phase: str, nb: dict | None = None,
               contact: str | None = None, intent: str | None = None, q: float = 0.0) -> Outcome:
        probs, mix, miss_share = given
        if contact:
            probs = self.timed(probs, intent, q, contact)
        k, fraction = _sample(rng, probs)
        if k == "W":
            return Outcome(legal=True, faced=True, wicket=_pick(rng, mix))
        if k == "RO":
            runs = _pick(rng, self.ro_runs)
            return Outcome(legal=True, faced=True, bat_runs=runs, wicket="run_out",
                           non_striker_out=rng.random() < self.ro_ns, ran=runs)
        r = int(k)
        if r == 0:
            bys = self.b["byes"][phase]
            p_lb, p_b = (nb["p_legbye"], nb["p_bye"]) if nb and "p_bye" in nb else (bys["p_legbye"], bys["p_bye"])
            if intent == "leave":          # no shot offered: no leg byes (Law 23.2); one that hits the pad is no bye
                p_lb, p_b = 0.0, 0.0 if contact else p_b / miss_share
            elif contact:                  # byes and leg byes go past the bat: all of them on a missed ball (one
                # that hit the pad is a leg bye, never a bye)
                p_lb, p_b = ((p_lb / miss_share, p_b / miss_share) if contact == "miss"
                             else (p_lb / miss_share, 0.0) if contact == "pad_out" else (0.0, 0.0))
            v = rng.random()
            if v < p_lb:
                runs = int(_pick(rng, bys["legbye_runs"]))
                return Outcome(legal=True, faced=True, extra="lb", extra_runs=runs, ran=runs if runs != 4 else 0)
            if v < p_lb + p_b:
                runs = int(_pick(rng, bys["bye_runs"]))
                return Outcome(legal=True, faced=True, extra="b", extra_runs=runs, ran=runs if runs != 4 else 0)
            return Outcome(legal=True, faced=True)
        return Outcome(legal=True, faced=True, bat_runs=r, ran=r if r < 4 else 0, fraction=fraction)
