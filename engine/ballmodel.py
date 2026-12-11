"""Per-delivery outcome model (design section 4).

    rate_m = baseline[comp][year][phase][m] x batter phase index x bowler phase index x situation_m

The legal-ball distribution is built so that every fitted index is honoured at once: P(wicket), P(run-out),
P(four), P(six) come straight from their rates; P(dot) matches the dot rate (dots in the data include wicket balls);
the remaining mass goes to 1/2/3 with a mean chosen so that expected runs off the bat match the runs rate.
"""
from __future__ import annotations

import random
from dataclasses import dataclass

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


def _pick(rng: random.Random, dist: dict) -> str:
    u = rng.random()
    acc = 0.0
    last = None
    for k, p in dist.items():
        acc += p
        last = k
        if u < acc:
            return k
    return last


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
                 wide: bool | None = None, lbw: bool | None = None, feet: str | None = None) -> Outcome:
        """One ball. contact: where a played ball met the bat (CONTACTS), or None for the engine as fitted.
        wide: whether the ball the person faced in 3D was a wide (webui/bat3d.js draws it at p_wide below, so the
        rate is the engine's), or None to roll it here. lbw: False for a ball left alone that ball tracking would
        not give out (it cannot be lbw: the wicket, if one falls, is another kind). feet: where the batter's feet were
        (FEET), with a contact. The same random numbers are drawn either way."""
        w = base["wide"] * bowler.wide * sit.get("wide", 1.0)
        nb = base["noball"] * bowler.noball
        tot = 1.0 + w + nb
        u = rng.random()
        if wide is False:                    # decided in 3D: not a wide; a no-ball keeps its own rate
            w, tot = 0.0, 1.0 + nb
        if wide or (wide is None and u < w / tot):
            runs = _pick(rng, self.wide_runs)
            return Outcome(legal=False, faced=False, extra="w", extra_runs=runs, ran=max(runs - 1, 0) % 4)
        bat, bwl = striker.bat[phase], bowler.bowl[phase]
        if u < (w + nb) / tot:
            # no-ball: the batter plays it, can't be out except run out; one extra run; next ball is a free hit.
            # Byes and leg byes run off it count as well as the penalty run.
            probs = self.legal_probs(base, bat, bwl, striker.other_out, sit, "nb", phase)
            o = self._legal(rng, probs, phase, bowl_type, self.no_ball.get(phase), contact, lbw, feet)
            o.legal = False
            if o.extra:
                o.byes, o.bye_kind = o.extra_runs, o.extra
            o.extra = "nb"
            o.extra_runs = 1 + o.byes
            return o
        probs = self.legal_probs(base, bat, bwl, striker.other_out, sit, free_hit, phase)
        return self._legal(rng, probs, phase, bowl_type, None, contact, lbw, feet)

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

    def _legal(self, rng: random.Random, probs: dict, phase: str, bowl_type: str, nb: dict | None = None,
               contact: str | None = None, lbw: bool | None = None, feet: str | None = None) -> Outcome:
        mix = self.mix(phase, bowl_type)
        if lbw is False and mix.get("lbw"):
            mix = {d: (0.0 if d == "lbw" else m) for d, m in mix.items()}
        miss_share = 1.0
        if contact:
            probs, mix, _ = self.given(probs, mix, contact, feet)
            miss_share = CONTACT_GIVEN["0"]["miss"] + CONTACT_GIVEN["0"]["pad_out"]
        k = _pick(rng, probs)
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
            if contact:                    # byes and leg byes go past the bat: all of them on a missed ball (one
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
        return Outcome(legal=True, faced=True, bat_runs=r, ran=r if r < 4 else 0)
