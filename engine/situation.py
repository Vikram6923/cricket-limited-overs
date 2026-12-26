"""Situational multipliers for the ball model (design T1-1 resources/par, T1-2 intent, T1-3 settling in).

Tables are learned by engine/fit/fit_situation.py as observed / ratings-predicted over real balls, so they are
mean-preserving: over the mix of situations in real cricket they multiply to 1.
"""
from __future__ import annotations

import bisect
import math
import json
from functools import lru_cache

from .ballmodel import CONTACTS, FEET, q_step, step_q
from .data import DATA, FORMATS


@lru_cache(maxsize=None)
def tables(fmt: str) -> dict:
    return json.loads((DATA / "engine" / f"situation_{fmt}.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=None)
def super_over_table() -> dict:
    return json.loads((DATA / "engine" / "super_over.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=None)
def depth_table(fmt: str) -> dict | None:
    p = DATA / "engine" / f"depth_{fmt}.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


@lru_cache(maxsize=None)
def aggression_table(fmt: str) -> dict | None:
    p = DATA / "engine" / f"aggression_{fmt}.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


NORMAL_BARS = 5   # the middle of the 9-bar dials: the engine's own intent (what real sides do)

# A shot the person played (webui/bat3d.js, docs/physics_play_research.md): what they tried sets the ball's bars,
# how well they played it moves the odds. The bars come from the fitted aggression dials; the quality slopes are a
# first guess, not fitted (there is no data on how people swipe yet): q = +1, a perfect shot, takes a wicket
# chance of e^-0.9 = 0.41 times and boundaries 1.8 times; q = -1 the reverse; q = 0 is the bars unchanged.
# A shot may also say where the ball met the bat (contact: middle, edge, miss; engine/ballmodel.py,
# CONTACT_GIVEN). Then the ball is rolled given that, and q counts only off the middle: an edge or a miss is
# already the bad part of a poor shot. For a ground shot or a big hit off the middle the timing counts there
# (ballmodel.py: TIMED), and not by these slopes, which stay for blocks and shots with no contact said. A ball left alone
# scores nothing off the bat, whatever its bars (ballmodel.py: left).
SHOT_BARS = {"leave": 1, "block": 2, "ground": 5, "loft": 8}
GUESSES = ("yorker", "full", "good", "short")      # the lengths a batter can say he expects (two players, step 11)
SHOT_SLOPES = {"wkt": -0.9, "four": 0.6, "six": 0.6, "runs": 0.3, "dot": -0.35}


def shot_q(shot: dict) -> float:
    """The quality that moves the odds by SHOT_SLOPES: a block off the middle, or any shot with no contact said."""
    c = shot.get("contact")
    if c is None:
        return shot["q"]
    return step_q(q_step(shot["q"])) if c == "middle" and shot["intent"] == "block" else 0.0


def shot_of(ans) -> dict | None:
    """A shot from an answer ({"intent", "q", ...}), checked; None if absent or malformed."""
    if not isinstance(ans, dict) or ans.get("intent") not in SHOT_BARS:
        return None
    try:
        q = float(ans.get("q", 0.0))
    except (TypeError, ValueError):
        return None
    if not math.isfinite(q):
        return None
    out = {"intent": ans["intent"], "q": round(min(1.0, max(-1.0, q)), 3)}
    c = ans.get("contact")
    if c in CONTACTS and (ans["intent"] != "leave" or c == "pad_out"):   # a leave never touches the bat, but can
        out["contact"] = c                                               # be struck on the pad in line
    if ans.get("lbw") is False and out.get("contact") != "pad_out":     # ball tracking would not give it out
        out["lbw"] = False
    if out.get("contact") and ans.get("feet") in FEET:                  # where his feet were (a stumping needs out)
        out["feet"] = ans["feet"]
    if isinstance(ans.get("wide"), bool):                               # the 3D view's ball was (not) a wide
        out["wide"] = ans["wide"]
    if ans.get("guess") in GUESSES:                  # two players: the length the batter expects (ballmodel GUESS_G)
        out["guess"] = ans["guess"]
    try:
        a = float(ans.get("angle"))
        if math.isfinite(a):
            out["angle"] = round(((a + 180.0) % 360.0) - 180.0, 1)   # degrees, 0 = straight, + = off side
    except (TypeError, ValueError):
        pass
    return out


# A ball the person bowled (webui/bat3d.js, docs/bowling_plan.md 4.1): what he bowled, where it pitched (y, metres
# in front of the batter's stumps; under 0.25 a full toss), where it passed the stumps (line, + to the batter's off
# side), its speed (km/h), how well he let it go (q), whether he overstepped (nb) and where he aimed. The engine
# rolls it given where it went (engine/ballmodel.py: bowled); none of the numbers is trusted.
BALL_KINDS = ("stock", "outswing", "inswing", "offcut", "legcut", "slower", "bouncer", "yorker", "offbreak",
              "legbreak", "arm", "googly", "top", "flipper", "doosra", "carrom", "flat", "flight")


def _num(v, lo: float, hi: float, nd: int = 3) -> float | None:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return round(min(hi, max(lo, x)), nd) if math.isfinite(x) else None


def ball_of(ans) -> dict | None:
    """A bowled ball from an answer ({"kind", "y", "line", "speed", ...}), checked and clamped; None if absent or
    malformed. Only what the engine and the record need is kept."""
    if not isinstance(ans, dict) or ans.get("kind") not in BALL_KINDS:
        return None
    y, line, speed = _num(ans.get("y"), -3.0, 25.0), _num(ans.get("line"), -2.0, 2.0), _num(ans.get("speed"), 40, 170, 1)
    if y is None or line is None or speed is None:
        return None
    out = {"kind": ans["kind"], "y": y, "line": line, "speed": speed, "q": _num(ans.get("q"), -1.0, 1.0) or 0.0,
           "nb": ans.get("nb") is True, "spin": ans.get("spin") is True}
    aim = ans.get("aim")
    if isinstance(aim, dict):
        ay, al = _num(aim.get("y"), -3.0, 25.0), _num(aim.get("line"), -2.0, 2.0)
        if ay is not None and al is not None:
            out["aim"] = {"y": ay, "line": al}
    return out


def bat_quality(p, tail: float) -> float:
    """A player's batting average index (runs / dismissals, middle overs) as fit_depth.py measures it."""
    b = p.bat.get("middle") if p.rated_bat else None
    return min(3.0, b["runs"] / b["wkt"]) if b and b.get("wkt") else tail


class Situation:
    def __init__(self, fmt: str, comp: str, year: int):
        t = tables(fmt)
        self.fmt = fmt
        self.t = t
        self.metrics = t["metrics"]
        self.N = FORMATS[fmt]["overs"] * 6
        self.overs = FORMATS[fmt]["overs"]
        self.scale = self._scale(t["scale"], comp, year, fmt)
        self._cache: dict = {}

    @staticmethod
    def _scale(table: dict, comp: str, year: int, fmt: str) -> float:
        """Expected first-innings total for an average side in this competition and year (par at the start)."""
        def lookup(c):
            ys = [(int(k.split("|")[1]), v) for k, v in table.items() if k.split("|")[0] == c]
            if not ys:
                return None
            return min(ys, key=lambda yv: abs(yv[0] - year))[1]
        for c in (comp, comp.replace("_full", ""), FORMATS[fmt]["intl"], FORMATS[fmt]["intl"].replace("_full", "")):
            v = lookup(c)
            if v:
                return v
        return 170.0 if fmt == "t20" else 270.0

    def par_frac(self, legal: int, wk: int) -> float:
        par = self.t["par"]
        o = min(legal // 6, self.overs - 1)
        w = min(wk, 9)
        a = par[o][w]
        b = par[o + 1][w] if o + 1 < self.overs else 0.0
        return a + (b - a) * ((legal % 6) / 6)

    def par_runs(self, legal: int, wk: int) -> float:
        """Runs an average side would still add from this state (resources x expected total)."""
        return self.par_frac(legal, wk) * self.scale

    def pressure(self, legal: int, wk: int, need: int, k: float = 1.0) -> float:
        """Runs needed / par runs to come; k scales par in a shortened innings (Innings.par_k)."""
        p = self.par_runs(legal, wk) * k
        return need / p if p > 1 else 9.0

    def multipliers(self, innings: int, legal: int, wk: int, runs: int, target: int | None,
                    faced: int, k: float = 1.0) -> dict:
        t = self.t
        s = bisect.bisect_left(t["settle_edges"], faced)
        bl = bisect.bisect_left(t["balls_left_edges"], self.N - legal)
        w = bisect.bisect_left(t["wkt_edges"], wk)
        if innings == 1 or target is None:
            key = (s, 1, bl, w)
        else:
            p = bisect.bisect_left(t["press_edges"], self.pressure(legal, wk, target - runs, k))
            key = (s, 2, bl, w, p)
        m = self._cache.get(key)
        if m is None:
            st = t["state1"][bl][w] if len(key) == 4 else t["state2"][bl][w][key[4]]
            se = t["settle"][s]
            m = {name: se[j] * st[j] for j, name in enumerate(self.metrics)}
            self._cache[key] = m
        return m

    def super_over(self, legal: int, runs: int, target: int | None) -> dict:
        """Metric multipliers for a ball of a super over (engine/fit/fit_super_over.py). The tables of multipliers()
        know full innings, where six balls from the start is no hurry at all."""
        t = super_over_table()
        g = None if target is None else bisect.bisect_left(t["need_edges"], (target - runs) / max(6 - legal, 1))
        m = self._cache.get(("super over", g))           # (kept: what is laid over it is cached by the dict's id)
        if m is None:
            scale = t["odi_scale"] if self.fmt == "odi" else {}
            m = {k: v * scale.get(k, 1.0) for k, v in (t["first"] if g is None else t["chase"][g]).items()}
            self._cache["super over", g] = m
        return m

    def with_depth(self, mult: dict, innings: int, wk: int, depth: float) -> dict:
        """x the batting-depth trend (engine/fit/fit_depth.py): how a side with more (or less) batting still to
        come than usual at this many wickets down bats, extrapolated beyond real line-ups. depth = sum of the batting average indexes of the
        players yet to bat."""
        d = depth_table(self.fmt)
        if not d:
            return mult
        g = bisect.bisect_left(d["wgroups"], wk)
        x = round(depth - d["mean_depth"][str(min(wk, 9))], 1)
        key = (id(mult), "depth", innings, g, x)
        out = self._cache.get(key)
        if out is None:
            tr = d["trend"].get(str(innings), {}).get(str(g))
            if tr:
                cap = d["cap"]
                f = {m: math.exp(min(cap, max(-cap, t["a"] + t["b"] * x))) for m, t in tr.items()}
                out = {m: v * f.get(m, 1.0) for m, v in mult.items()}
            else:
                out = mult
            self._cache[key] = out
        return out

    def with_aggression(self, mult: dict, phase: str, bat_bars: int, bowl_bars: int) -> dict:
        """x the aggression dials (engine/fit/fit_aggression.py, docs/match_play_design.md), 1-9 bars, 5 = as
        real sides play this situation (the engine as calibrated).
        Batting: d = step x (bars - 5) moves the runs rate by e^d and every other rate by e^(slope x d); the
        wicket slope makes bar 5 the batters' best on average (the runs from a little more intent pay for the
        wickets it costs), so far from 5 costs, at a rate that depends on how dear a wicket is just now.
        Bowling plan: d = step x bowl_share x (bars - 5) moves the runs rate by e^d (and fours, sixes, dots with
        it) and the wicket rate by e^(c d), c = the batting wicket slope x (1 - edge) when attacking, (1 + edge)
        when containing: an attacking plan takes wickets at a little below what its runs cost on average, a
        containing one saves runs at a little below what the lost wickets are worth, so bar 5 is the bowler's best
        on average and each plan pays in its moment (attack when a wicket is dear, contain when it's cheap).
        The edges (bowl_edge for attack, contain_edge) are fitted by simulation; Cricsheet has no line, length or
        field data (an assumption)."""
        if bat_bars == NORMAL_BARS and bowl_bars == NORMAL_BARS:
            return mult
        a = aggression_table(self.fmt)
        if not a:
            return mult
        key = (id(mult), "aggr", phase, bat_bars, bowl_bars)
        out = self._cache.get(key)
        if out is None:
            r = a["phases"][phase]
            sl, step = r["slope"], r["step"]
            db = step * (bat_bars - NORMAL_BARS)
            dw = step * a["bowl_share"] * (bowl_bars - NORMAL_BARS)
            m_ = a.get("bowl_edge", 0.0) if dw > 0 else a.get("contain_edge", a.get("bowl_edge", 0.0))
            c = sl["wkt"] * (1.0 - m_ if dw > 0 else 1.0 + m_)    # wickets per unit of runs: attack below par, contain above
            lr = db + dw                                           # log runs multiplier
            f = {"runs": math.exp(lr)}
            for m, b in sl.items():
                if m == "wkt":
                    f[m] = math.exp(b * db + c * dw)
                elif m == "run_out":
                    f[m] = math.exp(b * db)             # the bowler's plan doesn't run batters out
                else:
                    f[m] = math.exp(b * lr)
            out = {m: mult.get(m, 1.0) * f.get(m, 1.0) for m in set(mult) | set(f)}
            self._cache[key] = out
        return out

    @staticmethod
    def with_shot(mult: dict, q: float) -> dict:
        """x how well a played shot was timed and aimed (SHOT_SLOPES), q in [-1, 1]; 0 leaves `mult` as it is."""
        if not q:
            return mult
        out = dict(mult)
        for m, b in SHOT_SLOPES.items():
            out[m] = out.get(m, 1.0) * math.exp(b * q)
        return out

    def settled(self, balls: int) -> float:
        """How settled a batter is, 0-1: where his scoring rate stands between his first ball and fully set
        (the fitted settling-in curve, design T1-3)."""
        t = self.t
        r = [row[self.metrics.index("runs")] for row in t["settle"]]
        x = max(r[:bisect.bisect_left(t["settle_edges"], balls) + 1])    # set stays set
        lo, hi = r[0], max(r)
        return 1.0 if hi <= lo else min(1.0, max(0.0, (x - lo) / (hi - lo)))

    PACE = {"fast", "fast_medium", "medium_fast", "medium"}

    def with_matchup(self, mult: dict, hand: str | None, kind: str | None) -> dict:
        """Situation multipliers x batting-hand / bowling-kind matchup (design T2-1). Cached."""
        if not hand or not kind:
            return mult
        k = "pace" if kind in self.PACE else kind
        key = (id(mult), hand, k)
        out = self._cache.get(key)
        if out is None:
            mu = (self.t.get("matchup") or {}).get(hand, {}).get(k)
            out = {m: v * mu.get(m, 1.0) for m, v in mult.items()} if mu else mult
            if mu:
                for m, v in mu.items():
                    out.setdefault(m, v)
            self._cache[key] = out
        return out

    def win_prob_chase(self, legal: int, wk: int, need: int, k: float = 1.0) -> float:
        """Chance the chasing side wins from here (design T1-8): logistic in log(pressure), fitted by maximum
        likelihood on real chases (fit_situation.py: win_model)."""
        if need <= 0:
            return 1.0
        if wk >= 10 or legal >= self.N:
            return 0.0
        m = self.t["win_model"]
        p = max(self.pressure(legal, wk, need, k), 1e-3)
        res = max(self.par_frac(legal, wk) * k, 0.01)
        z = m["a"] + m["k0"] * math.log(p) / (res ** m["g"])
        return 1.0 / (1.0 + math.exp(min(max(z, -30.0), 30.0)))

    def win_prob_first(self, legal: int, wk: int, runs: int, k: float = 1.0, start: int = 0) -> float:
        """Chance the side batting first wins, from its projected total (runs + par still to come), against a
        chase of the same length (starting `start` balls into the full-innings table)."""
        projected = runs + self.par_runs(legal, wk) * k
        return 1.0 - self.win_prob_chase(start, 0, int(round(projected)) + 1, k)
