"""Catches for a man who plays as one player: the ball comes to him and he has to hold it (webui/captain.js: qCatch).

The data has no dropped catches and no figure for how well a man fields, so neither has the engine: a wicket "caught"
is a catch already held. A person who can drop one would therefore only ever cost his side wickets. To keep the game
fair he also gets chances the engine did not count, on balls it gave as nothing out: so many that a man who holds HOLD
of what comes to him takes as many catches as the engine would have given him. Better hands than that gain wickets,
worse ones lose them.

HOLD is an assumption, not measured. Which chances are the extra ones is never told: the question looks the same.
A chance left to the computer (no answer) is what the engine had made of the ball. The extra chances and what a drop
costs are drawn from a stream of their own, so a match in which he is asked nothing plays as it would without him.
"""
from __future__ import annotations

import random

from .ballmodel import Outcome, winning_delivery
from .scorebook import how_out

HOLD = 0.8                                  # the share of chances held that neither helps nor harms his side
PLAIN = 0.75                                # the share of balls an extra chance can come on (field), measured: T20 0.73, Tests 0.79
DROP_RUNS = ((0, 0.4), (1, 0.5), (2, 0.1))  # what the batters run when it goes down (an assumption)
CATCHES = ("caught_fielder", "caught_keeper")


def his(inn, desk, bowler) -> str | None:
    """The id of the one man of the bowling side who is asked for his catches; None: nobody, or he is bowling."""
    ctl = desk.control.get(inn.bowl.name) if desk.control else None
    pid = getattr(ctl, "player", None)
    if pid is None or pid == bowler.id or not any(p.id == pid for p in inn.bowl.players):
        return None
    if played_on(desk, inn):
        return None
    return pid if desk.manual(inn.bowl, "catch", inn) else None


def played_on(desk, inn) -> bool:
    """Has he asked to play on past this ball for longer than an over or a wicket (to the end of the innings, or of a
    Test's session or day)? The computer then takes his catches as well."""
    paces, c = getattr(desk, "man_pace", None), getattr(desk.m, "clock", None) if hasattr(desk, "m") else None
    if paces is None:
        pc = desk.pace.get(inn.bowl.name)
        return bool(pc and pc["until"] == "innings" and pc["inn"] == inn.number)
    pc = paces.get(inn.bowl.name)
    now = {"innings": inn.number, "session": (c.day, c.session), "day": c.day}
    return bool(pc and pc["until"] in now and now[pc["until"]] == pc["at"])


def extra_chance(m, inn, bowler, ph: str, base: dict, keeper: bool) -> float:
    """The probability that a ball the engine gave as not out was a chance to him."""
    mix = m.model.mix(ph, bowler.bowl_type or "unknown")
    share = mix.get("caught_keeper", 0.0) if keeper else mix.get("caught_fielder", 0.0) / max(1, len(inn.bowl.players) - 2)
    p = base["wkt"] * inn.striker.p.bat[ph]["wkt"] * bowler.bowl[ph]["wkt"] * share
    return p * (1 / HOLD - 1) / PLAIN


def field(m, desk, inn, bowler, ph: str, base: dict, o):
    """The ball's outcome after his hands: `o` itself unless a chance came to him. desk: who asks (the match itself,
    or a Test's engine/test_control.py Desk). Call it between the roll and the booking, then `tell` after it."""
    pid = his(inn, desk, bowler)
    if pid is None:
        return o
    keeper = inn.bowl.keeper is not None and inn.bowl.keeper.id == pid
    rng = random.Random(f"{m.key}|{inn.number}|{len(inn.deliveries)}|catch")
    if o.wicket in CATCHES:
        from .match import Ahead
        if how_out(o.wicket, inn.bowl, bowler, Ahead(m.rng))["fielder_id"] != pid:      # the man the booking will draw
            return o
    elif o.wicket or o.extra or not o.faced or o.bat_runs > 2 or getattr(inn, "free_hit", False) \
            or rng.random() >= extra_chance(m, inn, bowler, ph, base, keeper):
        return o
    st = inn.striker
    ans = desk.ask(inn.bowl, "catch", {"keeper": keeper, "batter": {"name": st.p.name, "runs": st.runs, "balls": st.balls},
                                       "bowler": {"name": bowler.name}, "flight": round(rng.uniform(1.3, 2.4), 2),
                                       "default": None}, inn)
    if not isinstance(ans, dict) or not isinstance(ans.get("held"), bool):
        return o
    if ans["held"]:
        if o.wicket:
            return o
        inn.caught_by = pid
        return Outcome(legal=True, faced=True, wicket="caught_keeper" if keeper else "caught_fielder")
    me = next(p for p in inn.bowl.players if p.id == pid)
    inn.dropped = {"text": f"{me.name} drops {st.p.name} on {st.runs} (b {bowler.name})", "player_id": pid}
    if not o.wicket:
        return o
    n = rng.choices([r for r, _ in DROP_RUNS], [w for _, w in DROP_RUNS])[0]
    o = Outcome(legal=True, faced=True, bat_runs=n, ran=n)
    return winning_delivery(o, inn.target - inn.runs) if inn.target is not None else o


def tell(inn) -> None:
    """After the ball is booked: a dropped catch goes in the match's events."""
    d, inn.dropped = getattr(inn, "dropped", None), None
    if d:
        inn.event(d["text"], "dropped", player_id=d["player_id"])
