"""Bowling yourself (docs/bowling_plan.md, section 9: the engine tests). A ball the person bowled is rolled given
where it pitched and passed (engine/ballmodel.py: bowled, Bayes on the tracking table data/engine/delivery_*.json):

  - the answer is checked (situation.ball_of): junk refused, numbers clamped, the record small;
  - Bayes is honest, exactly: over the cells the engine's own balls fall in, the outcomes and dismissal kinds are the
    engine's (every format, phase, pace and spin), and in whole matches bowling as real bowlers do gives the
    engine's runs, wickets, dots and boundaries within sampling error over 20,000 balls (T20 and ODI);
  - the plan matters: a good length concedes fewer runs than full balls, and short ones more (not at the death);
  - no exploit: nothing aimed every ball with a typical bowler's scatter takes wickets at more than 1.3 times the
    engine's rate (unless it costs a fifth more runs: a gamble) or concedes under 0.7 times its runs (ballmodel
    REPEAT: a repeated length loses its surprise);
  - the random numbers: the same draws are made per ball (a ball with no tilt is the engine's ball, so a match
    with every ball in a cell of factor 1 plays out the same), and a match replays the same;
  - the wide is called from where the ball passed; a no-ball comes only when the page says he overstepped;
  - setting a batter up (step 10): neutral over real overs, a well-planned over gains a little, repeating one ball
    gains nothing, and a planned over gains only a little;
  - the guessing game (two players, step 11): a fixed guess averages 1 against real bowling, a right guess is
    beaten less, a wrong one more.
"""
from __future__ import annotations

import json
import math
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import simulate_match  # noqa: E402
from engine.ballmodel import BallModel, ball_cell, delivery_table  # noqa: E402
from engine.control import Controller  # noqa: E402
from engine.situation import ball_of  # noqa: E402
from test_aggression import GAMES, TEAMS  # noqa: E402
from test_engine import check_card  # noqa: E402

PROBS = {"t20": {"W": 0.05, "RO": 0.004, "6": 0.05, "4": 0.1, "0": 0.33, "1": 0.37, "2": 0.091, "3": 0.005},
         "odi": {"W": 0.03, "RO": 0.003, "6": 0.01, "4": 0.08, "0": 0.5, "1": 0.32, "2": 0.052, "3": 0.005},
         "test": {"W": 0.018, "RO": 0.001, "6": 0.003, "4": 0.06, "0": 0.75, "1": 0.13, "2": 0.03, "3": 0.008}}
RUNS = lambda p: sum(int(k) * v for k, v in p.items() if k.isdigit())  # noqa: E731
SD_LEN, SD_LINE = 0.55, 0.12          # the 3D view's scatter for a typical bowler (b3ball.js; plan 4.2)


def model(fmt: str) -> BallModel:
    return BallModel(json.loads((ROOT / "data" / "engine" / f"basics_{fmt}.json").read_text(encoding="utf-8")))


def band(T: dict, kind: str, li: int) -> tuple[float, float]:
    """the pitching distances of a length band at the reference speed (where the bands are the cuts)"""
    a, b, c = T["cuts"][kind]
    return [(-1.5, 0.249), (0.25, a), (a, b), (b, c), (c, c + 4.0)][li]


def draw_real(T: dict, kind: str, ph: str, rng: random.Random, p_wide: float) -> dict:
    """a ball as real bowlers bowl them: wide at the bowler's rate, passing where wides pass; else a cell from the
    tracking table's shares, and a spot in it (the line from where legal balls pass, within the cell's lines)"""
    sp = T["ref"][kind] * 3.6
    W = T["wide"][kind]
    lo, hi, step = T["wide_edges"]
    edges = [lo + i * step for i in range(len(W["wide"]) + 1)]
    if rng.random() < p_wide:
        i = rng.choices(range(len(W["wide"])), W["wide"])[0]
        return {"kind": "stock", "y": 6.0, "line": rng.uniform(edges[i], edges[i + 1]), "speed": sp}
    marg = T["marg"][kind][ph if ph in T["marg"][kind] else "all"]
    c = rng.choices(range(len(marg)), marg)[0]
    nl = len(T["line_names"])
    li, lj = divmod(c, nl)
    y = rng.uniform(*band(T, kind, li))
    lines = [-1.6] + T["lines"] + [1.6]
    bins = [i for i in range(len(W["legal"])) if lines[lj] <= (edges[i] + edges[i + 1]) / 2 < lines[lj + 1]]
    i = rng.choices(bins, [W["legal"][j] for j in bins])[0]
    line = min(max(rng.uniform(edges[i], edges[i + 1]), lines[lj] + 1e-6), lines[lj + 1] - 1e-6)
    return {"kind": "stock", "y": y, "line": line, "speed": sp}


class Bowls(Controller):
    """Ball by ball, every ball: when bowling, bowls `how(q)` (a ball dict, or None for the plan bars); records
    the balls sent back."""

    def __init__(self, team, how):
        super().__init__(team, {"ball"})
        self.how, self.balls, self.sent = how, [], 0

    def decide(self, q):
        self.balls += q["since"]
        ans = {"until": None}
        if q["side"] == "bowl":
            b = self.how(q)
            if b is not None:
                ans["ball"] = b
                self.sent += 1
        return ans


def checks() -> None:
    assert ball_of(None) is None and ball_of({"kind": "beamer", "y": 5, "line": 0, "speed": 130}) is None
    assert ball_of({"kind": "stock", "y": "x", "line": 0, "speed": 130}) is None
    assert ball_of({"kind": "stock", "y": 5, "line": float("nan"), "speed": 130}) is None
    b = ball_of({"kind": "yorker", "y": 99, "line": -7, "speed": 400, "q": 3, "nb": 1, "junk": "x" * 1000,
                 "aim": {"y": 1, "line": "z"}})
    assert b == {"kind": "yorker", "y": 25.0, "line": -2.0, "speed": 170, "q": 1.0, "nb": False, "spin": False}, b
    b = ball_of({"kind": "googly", "y": 4.123456, "line": 0.1, "speed": 85, "nb": True, "spin": True,
                 "aim": {"y": 4, "line": 0.05}})
    assert b["y"] == 4.123 and b["nb"] is True and b["spin"] is True and b["aim"] == {"y": 4.0, "line": 0.05}
    assert len(json.dumps(b)) < 200
    T = delivery_table("t20")
    # the cells: a full toss under 0.25 m; the bands scale with the speed (a slower ball is fuller for its spot)
    assert ball_cell(T, "pace", {"y": 0.1, "line": 0.0, "speed": 140}) == 0 * 5 + 2
    assert ball_cell(T, "pace", {"y": 7.0, "line": 0.2, "speed": 133.2}) == 3 * 5 + 3
    assert ball_cell(T, "pace", {"y": 7.0, "line": 0.2, "speed": 105}) == 4 * 5 + 3
    assert ball_cell(T, "pace", {"y": 7.0, "line": -0.5, "speed": 133.2}) == 3 * 5 + 0
    assert ball_cell(T, "pace", {"y": 7.0, "line": 0.9, "speed": 133.2}) == 3 * 5 + 4


def exact() -> None:
    """Bayes on the cell: weighted by how often the engine's own balls fall in each cell, the tilted balls are the
    engine's ball, outcome by outcome and dismissal kind by kind."""
    for fmt, p in PROBS.items():
        m, T = model(fmt), delivery_table(fmt)
        for ph in m.b["dismissal"]:
            for kind in ("pace", "spin"):
                mix = m.mix(ph, kind)
                bb0 = BallModel.bowled_ball({"y": 6, "line": 0.1, "speed": 120}, fmt, kind, ph)
                got = []
                for c in range(len(bb0["marg"])):
                    # (the cell alone: setting up, g, is a tilt of its own, neutral over real overs: setting_up)
                    q, mx, pc = BallModel.bowled(p, mix, {**bb0, "cell": c, "g": 1.0})
                    got.append((bb0["marg"][c] * pc, q, mx))
                assert math.isclose(sum(g[0] for g in got), 1.0, abs_tol=1e-9), (fmt, ph, kind)
                for k in p:
                    assert math.isclose(sum(g[0] * g[1][k] for g in got), p[k], abs_tol=1e-9), (fmt, ph, kind, k)
                tot = sum(mix.values())
                for d in mix:
                    v = sum(g[0] * g[1]["W"] * g[2][d] for g in got) / p["W"]
                    assert math.isclose(v, mix[d] / tot, abs_tol=1e-9), (fmt, ph, kind, d)
    assert T and BallModel.bowled_ball(None, "t20", "pace", "middle") is None


def tally(ctl: Bowls, team: str) -> dict:
    """the balls bowled by `team` (its person's), from what was sent back"""
    t = {"balls": 0, "legal": 0, "runs": 0, "wkts": 0, "dots": 0, "fours": 0, "sixes": 0, "wides": 0, "nb": 0}
    for x in ctl.balls:
        if x["batting"] == team:
            continue
        t["balls"] += 1
        legal = x["extra"] not in ("w", "nb")
        t["legal"] += legal
        t["runs"] += x["runs"] + x["extra_runs"]
        t["wkts"] += bool(x["wicket"]) and x["wicket"] != "run_out"
        t["dots"] += legal and x["runs"] == 0 and not x["extra_runs"]
        t["fours"] += x["runs"] == 4
        t["sixes"] += x["runs"] == 6
        t["wides"] += x["extra"] == "w"
        t["nb"] += x["extra"] == "nb"
    return t


def real_bowler(fmt: str, seed: int):
    T, rng = delivery_table(fmt), random.Random(seed)

    def how(q):
        kind = q["bowler"].get("type") or "pace"
        return draw_real(T, kind if kind in ("pace", "spin") else "pace", q["phase"], rng, q["bowler"]["p_wide"])
    return how


def one_match(job: tuple) -> dict:
    """one match, both sides bowling every ball by hand as real bowlers do (or both at the plan bars)"""
    fmt, seed, by_hand = job
    a, b, comp, year = GAMES[fmt]
    ca = Bowls(a, real_bowler(fmt, 1000 + seed) if by_hand else lambda q: None)
    cb = Bowls(b, real_bowler(fmt, 2000 + seed) if by_hand else lambda q: None)
    card = simulate_match(TEAMS[a], TEAMS[b], fmt, comp, year, seed=seed, control={a: ca, b: cb})
    check_card(card, fmt)
    tot: dict = {}
    for ctl, team in ((ca, a), (cb, b)):
        for k, v in tally(ctl, team).items():
            tot[k] = tot.get(k, 0) + v
    return tot


def season(fmt: str, by_hand: bool, seeds: range, pool) -> dict:
    tot: dict = {}
    for t in pool.map(one_match, [(fmt, s, by_hand) for s in seeds]):
        for k, v in t.items():
            tot[k] = tot.get(k, 0) + v
    return tot


def honest(full: bool = False) -> None:
    """Whole matches, 20,000 balls or more a format (full: python tests/test_bowling.py --full, about 5 minutes,
    run whenever the engine's side changes): both sides bowling as real bowlers do (cells and wides from the
    tracking tables) against the plan bars at 5, the same seeds. Runs, wickets, dots, boundaries and wides a ball
    agree within three standard errors. Without full, a third of it (about 7,000 balls a format), so that
    tests/run_all.py stays a few minutes; the same check at a wider standard error. (Matches in parallel.)"""
    import os
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor(max_workers=max(1, min(4, (os.cpu_count() or 2) - 1))) as pool:
        for fmt, n in (("t20", 92), ("odi", 38)):
            n, least = (n, 20000) if full else (n // 3, 6000)
            eng, me = season(fmt, False, range(n), pool), season(fmt, True, range(n), pool)
            assert me["balls"] >= least and eng["balls"] >= least, (fmt, me["balls"], eng["balls"])
            out = {}
            for k, sd in (("runs", 1.7), ("wkts", None), ("dots", None), ("fours", None), ("sixes", None),
                          ("wides", None)):
                a, b = eng[k] / eng["balls"], me[k] / me["balls"]
                # a count's sd per ball (binomial), runs from their spread
                s = sd if sd else math.sqrt(a * (1 - a))
                se = s * math.sqrt(1 / eng["balls"] + 1 / me["balls"])
                out[k] = (round(a, 4), round(b, 4), round((b - a) / se, 1))
                assert abs(b - a) < 3 * se, (fmt, k, out[k])
            assert me["nb"] == 0, me                        # never overstepped: no no-balls
            print(fmt, "honest over", me["balls"], "balls: engine, bowled, z", out)


def aimed(T, kind, y, line, rng):
    sl = SD_LEN * (0.7 if kind == "spin" else 1.0)
    return {"kind": "stock", "y": y + rng.gauss(0, sl), "line": line + rng.gauss(0, SD_LINE),
            "speed": T["ref"][kind] * 3.6}


AIMS = {"pace": {"yorker": 1.0, "full": 3.8, "good": 6.8, "short": 10.0},
        "spin": {"yorker": 0.8, "full": 2.6, "good": 4.8, "short": 7.0}}
LINES = {"leg": -0.2, "stumps": 0.0, "off": 0.22, "wide": 0.55}


def per_aim(fmt: str, kind: str, ph: str, rng: random.Random, n: int = 300) -> dict:
    """the factor on wickets and on runs a ball, aimed at each length and line every ball for an over and a
    half to the same batter (the repeated length shrinking what helps the bowler, as in a match)"""
    m, T, p = model(fmt), delivery_table(fmt), PROBS[fmt]
    mix = m.mix(ph, kind)
    out = {}
    for ln, y in AIMS[kind].items():
        for lw, line in LINES.items():
            w = r = 0.0
            for i in range(n):
                seen = []
                for _ in range(9):
                    bb = BallModel.bowled_ball(aimed(T, kind, y, line, rng), fmt, kind, ph, seen)
                    seen.append(bb["len"])
                q, _, _ = BallModel.bowled(p, mix, bb)
                w, r = w + q["W"], r + RUNS(q)
            out[(ln, lw)] = (w / n / p["W"], r / n / RUNS(p))
    return out


def plan_and_exploit() -> None:
    rng = random.Random(3)
    worst = {}
    for fmt in ("t20", "odi"):
        for kind in ("pace", "spin"):
            for ph in ("powerplay", "middle", "death"):
                f = per_aim(fmt, kind, ph, rng)
                # no exploit: no aim takes wickets at 1.3 times the engine's rate or keeps the runs under 0.7
                hi = max(f.items(), key=lambda x: x[1][0])
                lo = min(f.items(), key=lambda x: x[1][1])
                worst[(fmt, kind, ph)] = (hi[0], round(hi[1][0], 2), lo[0], round(lo[1][1], 2))
                # (a ball that takes more and costs as much more, the full ball at the stumps in an ODI powerplay,
                # is a gamble, not an exploit)
                assert all(w < 1.3 or r > 1.2 for w, r in f.values()) and lo[1][1] > 0.7, (fmt, kind, ph, worst)
                # the plan matters: a good length outside off concedes fewer runs than full there, and fewer
                # than short except at the death (where back of a length and bouncers do well: the IPL's own)
                g, fl, sh = f[("good", "off")], f[("full", "off")], f[("short", "off")]
                assert g[1] < fl[1] - 0.08 and (ph == "death" or g[1] < sh[1]), (fmt, kind, ph, g, fl, sh)
    print("no exploit: the best aim for wickets and for runs", worst)


PLANS = {"three good, a yorker": ["good", "good", "good", "yorker", "good", "good"],
         "two short, a full one": ["short", "short", "full", "short", "short", "full"],
         "good, then a bouncer": ["good", "good", "good", "short", "good", "yorker"]}


def setting_up() -> None:
    """Step 10: the set-up factor g averages 1 over real overs (a seed the normaliser did not use), lifts the ball
    that changes the length after a run, never lifts a repeated one, and no plan of an over is an exploit."""
    nl = 5
    for fmt in ("t20", "odi", "test"):
        T = delivery_table(fmt)
        for kind in ("pace", "spin"):
            for ph in T["marg"][kind]:
                marg = T["marg"][kind][ph]
                z = BallModel.setup_z(fmt, kind, ph, marg, nl)
                rng, tot, n = random.Random(99), 0.0, 0
                for _ in range(6000):
                    over = rng.choices(range(len(marg)), weights=marg, k=6)
                    for i in range(1, 6):
                        tot, n = tot + BallModel.setup_raw(over[:i], over[i], nl) / z, n + 1
                assert abs(tot / n - 1) < 0.004, (fmt, kind, ph, tot / n)
    good, yorker = 2 * nl + 2, 0 * nl + 2                     # (a good length and a yorker, at the stumps)
    raw = BallModel.setup_raw
    assert raw([good, good, good], yorker, nl) == 1 + 0.12 and raw([good, good], yorker, nl) == 1 + 0.06
    assert raw([good], yorker, nl) == 1.0 and raw([good] * 5, good, nl) == 1.0
    assert raw([good, good + 1, good], good - 2 if good % nl >= 2 else good + 2, nl) > 1   # two bands across
    assert raw([yorker, good, good], good, nl) == 1.0         # (the same length again: no surprise)
    # in the model: the yorker after three good balls takes more wickets than the same yorker first up
    p, m = PROBS["t20"], model("t20")
    mix = m.mix("death", "pace")
    T = delivery_table("t20")
    ball = lambda y: {"kind": "stock", "y": y, "line": 0.0, "speed": T["ref"]["pace"] * 3.6}  # noqa: E731
    cold = BallModel.bowled_ball(ball(1.0), "t20", "pace", "death", [], [])
    set_ = BallModel.bowled_ball(ball(1.0), "t20", "pace", "death", [], [good] * 3)
    (q0, k0, _), (q1, k1, _) = BallModel.bowled(p, mix, cold), BallModel.bowled(p, mix, set_)
    wy0, wy1 = q0["W"], q1["W"]
    assert 1.02 < wy1 / wy0 < 1.13 and q1["0"] > q0["0"], (wy0, wy1)
    assert k1["bowled"] > k0["bowled"] and k1["caught_fielder"] < k0["caught_fielder"], (k0, k1)   # (beaten, not hit)
    # a planned over (a typical bowler's scatter, an over and a half to one batter) gains a little from being
    # planned: the same balls, scored with and without the set-up factor; and nothing planned is cheap in runs.
    # (Section 9's bound is for one spot aimed every ball, plan_and_exploit; three good balls and a yorker at the
    # death already takes about 1.30 times the engine's wickets with no set-up at all, at 0.98 of its runs.)
    rng, out = random.Random(5), {}
    for fmt in ("t20", "odi"):
        m, T, p = model(fmt), delivery_table(fmt), PROBS[fmt]
        for kind in ("pace", "spin"):
            for ph in ("powerplay", "middle", "death"):
                mix = m.mix(ph, kind)
                for name, plan in PLANS.items():
                    w = w0 = r = 0.0
                    n = 200
                    for _ in range(n):
                        seen, over = [], []
                        for i in range(9):
                            if i == 6:
                                over = []
                            bb = BallModel.bowled_ball(aimed(T, kind, AIMS[kind][plan[i % 6]], 0.0, rng), fmt, kind, ph,
                                                       seen, over)
                            seen.append(bb["len"])
                            over.append(bb["cell"])
                            if i >= 3:
                                q, _, _ = BallModel.bowled(p, mix, bb)
                                q0, _, _ = BallModel.bowled(p, mix, {**bb, "g": 1.0})
                                w, w0, r = w + q["W"] / 6, w0 + q0["W"] / 6, r + RUNS(q) / 6
                    gain, fw, fr = w / w0, w / n / p["W"], r / n / RUNS(p)
                    out[(fmt, kind, ph, name)] = (round(gain, 3), round(fw, 2), round(fr, 2))
                    assert 0.99 < gain < 1.03 and fr > 0.7, (fmt, kind, ph, name, gain, fw, fr)
    best = max(out.items(), key=lambda x: x[1][0])
    print("setting up: neutral over real overs; the yorker after three good balls x%.3f wickets; the plan that gains "
          "most" % (wy1 / wy0), best, "; the most wickets", max(out.items(), key=lambda x: x[1][1]))


def guessing() -> None:
    """Step 11: the batter's guess of the length. Against balls bowled as the data has them, any fixed guess
    leaves the beaten outcomes' factor at 1 on average (exact, over the cells); a right guess is beaten less."""
    from engine.ballmodel import GUESS_LENS
    nl = 5
    for fmt in ("t20", "odi", "test"):
        T = delivery_table(fmt)
        for kind in ("pace", "spin"):
            for ph, marg in T["marg"][kind].items():
                for guess in GUESS_LENS:
                    tot = 0.0
                    for cell, share in enumerate(marg):
                        if share <= 0:
                            continue
                        li, lj = divmod(cell, nl)
                        a, b, c = T["cuts"][kind]       # a ball in this cell: pitched mid-band, at the reference pace
                        ball = {"kind": "stock", "y": [0.1, a / 2, (a + b) / 2, (b + c) / 2, c + 2][li],
                                "line": [-0.5, -0.2, 0.0, 0.22, 0.5][lj], "speed": T["ref"][kind] * 3.6}
                        bb = BallModel.bowled_ball(ball, fmt, kind, ph, [], [], guess)
                        bb0 = BallModel.bowled_ball(ball, fmt, kind, ph, [], [], None)
                        assert bb["cell"] == cell, (cell, bb["cell"])
                        tot += share * bb["g"] / bb0["g"]
                    assert abs(tot / sum(marg) - 1) < 1e-3, (fmt, kind, ph, guess, tot)
    # in the model: a good length at the stumps, guessed right, wrong, not guessed
    p, m, T = PROBS["t20"], model("t20"), delivery_table("t20")
    mix = m.mix("middle", "pace")
    ball = {"kind": "stock", "y": 6.8, "line": 0.0, "speed": T["ref"]["pace"] * 3.6}
    q = {gs: BallModel.bowled(p, mix, BallModel.bowled_ball(ball, "t20", "pace", "middle", [], [], gs))[0]
         for gs in ("good", "short", None)}
    assert q["good"]["W"] < q[None]["W"] < q["short"]["W"], q
    assert RUNS(q["good"]) > RUNS(q[None]) > RUNS(q["short"]), q
    print("guessing: right %.2f, wrong %.2f of the wickets with no guess" % (q["good"]["W"] / q[None]["W"],
                                                                         q["short"]["W"] / q[None]["W"]))


def same_draws() -> None:
    """Hand-bowled balls in cells with no tilt (a factor of 1), the wide called at the engine's own rate, are the
    engine's balls: same seed, same match, so the draws per ball are the same. (No no-balls on either side for
    this: by hand a no-ball is his foot, not a random number.) And a match with every ball bowled by hand replays
    the same."""
    from engine import ballmodel
    a, b, comp, year = GAMES["t20"]
    orig = ballmodel.BallModel.__dict__["bowled"]               # the staticmethods themselves, to put back
    orig_wide = ballmodel.BallModel.__dict__["wide_given"]
    orig_del = ballmodel.BallModel.delivery
    try:
        ballmodel.BallModel.bowled = staticmethod(lambda probs, mix, bb: (probs, mix, 1.0))
        ballmodel.BallModel.wide_given = staticmethod(lambda bb, pw: pw)
        ballmodel.BallModel.delivery = lambda self, rng, base, *a, **k: orig_del(self, rng, {**base, "noball": 0.0},
                                                                                 *a, **k)
        for seed in range(4):
            plain = simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=seed)
            ctl = Bowls(a, lambda q: {"kind": "stock", "y": 6.5, "line": 0.15, "speed": 132})
            mine = simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=seed, control={a: ctl})
            assert ctl.sent > 100
            assert json.dumps(plain["innings"]) == json.dumps(mine["innings"]), seed
    finally:
        ballmodel.BallModel.bowled, ballmodel.BallModel.wide_given = orig, orig_wide
        ballmodel.BallModel.delivery = orig_del
    # the wide engine is told to roll at w / (1 + w): the wide share among balls with no no-ball; as delivery() would
    one, two = [], []
    for out in (one, two):
        rng = random.Random(5)
        ctl = Bowls(a, lambda q: draw_real(delivery_table("t20"), "pace", q["phase"], rng, q["bowler"]["p_wide"]))
        out.append(simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=9, control={a: ctl}))
        out.append(ctl.balls)
    assert json.dumps(one[0]["innings"]) == json.dumps(two[0]["innings"])
    mine = [x for x in one[1] if x["batting"] != a]
    assert mine and all(x["bowled"] and x["bowled"]["kind"] == "stock" for x in mine), mine[:1]


def wides_and_no_balls() -> None:
    """Where the ball passed calls the wide, as umpires called the tracked balls: at the stumps or in the corridor,
    never; more often the wider it is, down the leg side sooner than outside off. A no-ball only when he overstepped, and then the next ball is a free hit."""
    T = delivery_table("t20")
    for kind in ("pace", "spin"):
        bb = BallModel.bowled_ball({"y": 6, "line": 0.0, "speed": 120}, "t20", kind, "middle")
        p = lambda line: BallModel.wide_given({**bb, "line": line}, 0.03)  # noqa: E731
        # (the tracking's own calls: the batter often moved across, so a ball a metre wide is called half the time)
        assert p(0.0) < 0.01 and p(0.25) < 0.01 and p(0.7) < 0.03 < 0.3 < p(1.3) and p(-0.95) > 0.2, (kind, p(1.3))
        assert p(1.5) > p(1.1) > p(0.9) > p(0.6), kind
    a, b, comp, year = GAMES["t20"]
    ctl = Bowls(a, lambda q: {"kind": "stock", "y": 6.5, "line": 0.15, "speed": 132, "nb": q["ball"] == 3 and not q["free_hit"]})
    simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=2, control={a: ctl})
    mine = [x for x in ctl.balls if x["batting"] != a]
    nbs = [i for i, x in enumerate(mine) if x["extra"] == "nb"]
    assert nbs and all(mine[i]["bowled"]["nb"] for i in nbs)
    assert all(mine[i + 1]["free_hit"] for i in nbs if i + 1 < len(mine) and mine[i + 1]["innings"] == mine[i]["innings"])
    assert sum(x["extra"] == "w" for x in mine) <= 2        # on the corridor: only the odd one (over his head)
    assert T


def main() -> None:
    checks()
    exact()
    wides_and_no_balls()
    same_draws()
    plan_and_exploit()
    setting_up()
    guessing()
    honest("--full" in sys.argv)
    print("bowling tests passed")


def test_bowling():
    main()


if __name__ == "__main__":
    main()
