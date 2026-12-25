"""Shots the person plays (webui/bat3d.js, docs/physics_play_research.md): a shot's intent sets that ball's bars and
its quality moves the odds; a neutral shot is the engine unchanged; a shot lasts one ball; junk is ignored. Where the
ball met the bat (middle, edge, miss: design C, section 9.9; or a miss that ball tracking would give out lbw,
pad_out: 9.16) conditions the ball, and averaged over the contacts the engine itself implies it is the engine
exactly. Only a pad_out ball can be lbw."""
from __future__ import annotations

import json
import math
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import simulate_match  # noqa: E402
from engine.ballmodel import CONTACTS, BallModel  # noqa: E402
from engine.control import Controller  # noqa: E402
from engine.data import basics, baseline, player, resolve  # noqa: E402
from engine.situation import SHOT_BARS, Situation, shot_of  # noqa: E402
from test_aggression import GAMES, TEAMS, play  # noqa: E402
from test_engine import check_card  # noqa: E402


class Shots(Controller):
    """Ball by ball, every ball: plays `shot` when batting (and sends it when bowling too, where it must be
    ignored); records the balls sent back for the highlights."""

    def __init__(self, team, shot):
        super().__init__(team, {"ball"})
        self.shot, self.balls, self.asked = shot, [], 0

    def decide(self, q):
        self.balls += q["since"]
        self.asked += 1
        ans = {"until": None, "shot": self.shot}
        if q["side"] == "bat":
            ans["bat"] = {q["striker"]["id"]: 5, q["non_striker"]["id"]: 5}
        return ans


def main() -> None:
    # the checks on an answer
    assert shot_of(None) is None and shot_of({"intent": "smash", "q": 1}) is None
    assert shot_of({"intent": "loft", "q": "x"}) is None and shot_of({"intent": "loft", "q": float("nan")}) is None
    assert shot_of({"intent": "loft", "q": 7})["q"] == 1.0 and shot_of({"intent": "block"})["q"] == 0.0
    assert shot_of({"intent": "ground", "q": 0.2, "angle": 400})["angle"] == 40.0
    assert "angle" not in shot_of({"intent": "ground", "q": 0.2, "angle": "left"})
    assert shot_of({"intent": "ground", "q": 0.2, "contact": "edge"})["contact"] == "edge"
    assert "contact" not in shot_of({"intent": "ground", "contact": "thick"})
    assert "contact" not in shot_of({"intent": "leave", "contact": "miss"})          # a leave never touches the bat
    assert shot_of({"intent": "leave", "contact": "pad_out"})["contact"] == "pad_out"    # but can be hit in line
    assert shot_of({"intent": "leave", "lbw": False})["lbw"] is False and "lbw" not in shot_of({"intent": "leave", "lbw": 0})

    assert shot_of({"intent": "leave", "wide": True})["wide"] is True and "wide" not in shot_of({"intent": "leave", "wide": 1})

    contact_given()
    timing_counts()
    feet_given()
    contact_matches()
    leave_alone()
    wides_follow()

    # the multipliers: 0 changes nothing, better shots score more and get out less
    sit = Situation("t20", GAMES["t20"][2], GAMES["t20"][3])
    base = sit.multipliers(1, 60, 2, 80, None, 20)
    assert sit.with_shot(base, 0.0) is base
    good, bad = sit.with_shot(base, 1.0), sit.with_shot(base, -1.0)
    for m in ("four", "six", "runs"):
        assert bad[m] < base.get(m, 1.0) < good[m], m
    assert good["wkt"] < base["wkt"] < bad["wkt"]
    assert math.isclose(good["wkt"] * bad["wkt"], base["wkt"] ** 2)

    # a neutral ground shot (5 bars, q = 0) every ball is the engine as calibrated, ball for ball; the balls sent
    # back carry the shot
    for fmt in GAMES:
        for seed in range(4):
            c = Shots(GAMES[fmt][0], {"intent": "ground", "q": 0, "angle": 30})
            card = play(fmt, seed, c)
            assert json.dumps(play(fmt, seed)["innings"]) == json.dumps(card["innings"]), (fmt, seed)
            mine = [b for b in c.balls if b["batting"] == GAMES[fmt][0]]
            assert mine and all(b["shot"] == {"intent": "ground", "q": 0.0, "angle": 30.0} and b["bars"] == 5
                                for b in mine), mine[:2]
            assert all(b["shot"] is None for b in c.balls if b["batting"] != GAMES[fmt][0])   # bowling: ignored

    # each intent is its bars; random shots keep the laws
    for intent, bars in SHOT_BARS.items():
        c = Shots(GAMES["t20"][0], {"intent": intent, "q": 0.3})
        card = play("t20", 1, c)
        check_card(card, "t20")
        assert all(b["bars"] == bars for b in c.balls if b["batting"] == GAMES["t20"][0]), intent

    # good shots score faster and lose fewer wickets than bad ones (same seeds, batting first)
    a, b, comp, year = GAMES["t20"]
    rate, wk = {}, {}
    for q in (-1.0, 1.0):
        r = bl = w = 0
        for seed in range(40):
            card = simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=seed,
                                  control={a: Shots(a, {"intent": "ground", "q": q})}, toss=a, decision="bat")
            r += card["innings"][0]["runs"]
            bl += card["innings"][0]["balls"]
            w += card["innings"][0]["wickets"]
        rate[q], wk[q] = 6 * r / bl, w / 40
    assert rate[1.0] > rate[-1.0] + 1 and wk[1.0] < wk[-1.0] - 2, (rate, wk)
    print("shot tests passed: run rate", {k: round(v, 2) for k, v in rate.items()},
          "wickets", {k: round(v, 1) for k, v in wk.items()})


def contact_given() -> None:
    """Bayes on where it met the bat: for every format, phase and type of bowler the contacts' balls, weighted by
    how often the engine implies each contact, are the engine's ball; and each contact looks like itself."""
    probs = {"t20": {"W": 0.05, "RO": 0.004, "6": 0.05, "4": 0.1, "0": 0.33, "1": 0.37, "2": 0.091, "3": 0.005},
             "odi": {"W": 0.03, "RO": 0.003, "6": 0.01, "4": 0.08, "0": 0.5, "1": 0.32, "2": 0.052, "3": 0.005},
             "test": {"W": 0.018, "RO": 0.001, "6": 0.003, "4": 0.06, "0": 0.75, "1": 0.13, "2": 0.03, "3": 0.008}}
    for fmt, p in probs.items():
        m = BallModel(json.loads((ROOT / "data" / "engine" / f"basics_{fmt}.json").read_text(encoding="utf-8")))
        for phase in m.b["dismissal"]:
            for bt in ("pace", "spin"):
                mix = m.mix(phase, bt)
                got = {c: m.given(p, mix, c) for c in CONTACTS}
                assert math.isclose(sum(g[2] for g in got.values()), 1.0)
                for k in p:
                    assert math.isclose(sum(g[2] * g[0][k] for g in got.values()), p[k], abs_tol=1e-12), (fmt, phase, k)
                tot = sum(mix.values())
                for d in mix:
                    assert math.isclose(sum(g[2] * g[0]["W"] * g[1][d] for g in got.values()) / p["W"], mix[d] / tot,
                                        abs_tol=1e-9), (fmt, phase, d)
                mid, edge, miss, pad = (got[c][0] for c in CONTACTS)
                for x in (miss, pad):           # nothing off the bat
                    assert x["4"] == x["6"] == x["1"] == x["RO"] == 0 and x["0"] > 0.5
                assert edge["W"] > 2 * p["W"] > mid["W"] * 2 and mid["6"] > p["6"] > edge["6"]
                assert got["edge"][1]["caught_keeper"] > mix["caught_keeper"] / tot
                assert set(k for k, v in got["miss"][1].items() if v) <= {"bowled", "stumped"}
                if mix.get("lbw"):              # only lbw off a pad_out ball, one in three to one in ten
                    assert set(k for k, v in got["pad_out"][1].items() if v) == {"lbw"}
                    assert 0.05 < pad["W"] < 0.6, (fmt, phase, bt, pad["W"])       # 9-35%
                    share = got["pad_out"][2] / (got["miss"][2] + got["pad_out"][2])
                    assert 0.1 < share < 0.25, (fmt, phase, bt, share)     # of the missed balls (16% measured in 3D)
                if fmt == "t20":                # false shots about one ball in four, a wicket every 4.5-5.5 of them
                    false = got["edge"][2] + got["miss"][2] + got["pad_out"][2]
                    assert 0.2 < false < 0.28 and 4.5 < false / p["W"] < 5.5, (phase, bt, false)


def timing_counts() -> None:
    """How well a middled ball was timed (ballmodel.py: TIMED): a perfect big hit is seldom a dot or a single, a ball
    along the ground hardly ever a six, a mistimed big hit is caught more and rarely clears the rope; each step of
    timing is worth more than the one below; and typical timing is worth what it was with the old slopes."""
    from engine.ballmodel import Q_STEPS, q_step, step_q
    from engine.data import FORMATS, baseline
    from engine.situation import SHOT_SLOPES
    assert [q_step(step_q(i)) for i in range(2 * Q_STEPS + 1)] == list(range(2 * Q_STEPS + 1))
    one = {k: 1.0 for k in ("wkt", "four", "six", "dot", "runs")}
    for fmt, cost in (("t20", 6.5), ("odi", 13.0)):              # about what a wicket costs in runs
        comp = FORMATS[fmt]["intl"]
        m = BallModel(json.loads((ROOT / "data" / "engine" / f"basics_{fmt}.json").read_text(encoding="utf-8")))
        sit, b = Situation(fmt, comp, 2024), baseline(fmt, comp, 2024)["middle"]

        def ball(intent, q, old=False):
            s = sit.with_aggression(dict(one), "middle", SHOT_BARS[intent], 5)
            if old:
                s = {k: v * math.exp(SHOT_SLOPES.get(k, 0.0) * q) for k, v in s.items()}
            p = m.given(m.legal_probs(b, one, one, 1.0, s, False, "middle"), m.mix("middle", "pace"), "middle")[0]
            return p if old else m.timed(p, intent, q, "middle")

        worth = lambda p: sum(int(k) * v for k, v in p.items() if k.isdigit()) - cost * (p["W"] + p["RO"])  # noqa: E731
        for intent in ("ground", "loft"):
            row = [worth(ball(intent, step_q(i))) for i in range(q_step(-0.1), q_step(0.8) + 1)]
            assert all(y >= x - 1e-9 for x, y in zip(row, row[1:])), (fmt, intent, row)
            typical = (0.3, 0.4, 0.5, 0.6, 0.7)
            new, was = (sum(worth(ball(intent, q, o)) for q in typical) / 5 for o in (False, True))
            assert abs(new - was) < 0.25, (fmt, intent, new, was)
            assert math.isclose(sum(ball(intent, 0.75).values()), 1.0)
        best, poor = ball("loft", 0.75), ball("loft", 0.1)
        assert best["0"] + best["1"] < (0.2 if fmt == "t20" else 0.35), best
        assert best["4"] + best["6"] > 0.6 > 0.15 > poor["4"] + poor["6"], (best, poor)
        assert poor["W"] > 1.25 * best["W"], (best, poor)
        assert all(ball("ground", step_q(i))["6"] < 0.02 for i in range(2 * Q_STEPS + 1))
        assert m.timed(poor, "ground", 0.5, "edge")["6"] < 0.01 and m.timed(poor, "loft", 0.9, "edge") == poor


class Contacts(Shots):
    """Plays a ground shot, timed as a typical one is, that always meets the bat the same way."""

    def __init__(self, team, contact):
        super().__init__(team, {"intent": "ground", "q": 0.5, "contact": contact})


def feet_given() -> None:
    """Where his feet were (webui/bat3d.js: his footwork) on a missed ball: down the pitch, a stumping is far more
    likely and the ball more often a wicket; in his crease, hardly ever stumped; with room made, bowled more. The
    feet change only a miss (off the bat they say nothing), and the answer keeps them only with a contact."""
    m = BallModel(json.loads((ROOT / "data" / "engine" / "basics_t20.json").read_text(encoding="utf-8")))
    p = {"W": 0.05, "RO": 0.004, "6": 0.05, "4": 0.1, "0": 0.33, "1": 0.37, "2": 0.091, "3": 0.005}
    mix = m.mix("middle", "spin")
    base, inn, out, leg = (m.given(p, mix, "miss", f) for f in (None, "in", "out", "leg"))
    assert out[0]["W"] > 1.4 * base[0]["W"] > 1.4 * inn[0]["W"], (base[0]["W"], inn[0]["W"], out[0]["W"])
    assert out[1]["stumped"] > 0.5 > base[1]["stumped"] > inn[1]["stumped"], (out[1], base[1], inn[1])
    assert leg[0]["W"] * leg[1]["bowled"] > 1.3 * inn[0]["W"] * inn[1]["bowled"]               # bowled more often
    assert m.given(p, mix, "middle", "out") == m.given(p, mix, "middle")
    assert shot_of({"intent": "loft", "q": 0.1, "contact": "miss", "feet": "out"})["feet"] == "out"
    assert "feet" not in shot_of({"intent": "loft", "q": 0.1, "feet": "out"})                  # no contact: no feet
    assert "feet" not in shot_of({"intent": "loft", "q": 0.1, "contact": "miss", "feet": "up"})  # junk


def contact_matches() -> None:
    """Whole matches: a batting side that always misses scores nothing off the bat and is out only bowled or
    stumped (struck in line, pad_out, only lbw); one that always edges is caught behind far more; middling every
    ball scores fastest and loses fewest; with a contact, a match still replays the same. Left alone with lbw
    False, no ball is lbw."""
    a, b, comp, year = GAMES["t20"]
    rate, wk, kinds, bat_runs = {}, {}, {}, {}
    for c in CONTACTS:
        r = bl = w = br = 0
        kk = {}
        for seed in range(12):
            ctl = Contacts(a, c)
            card = simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=seed, control={a: ctl}, toss=a,
                                  decision="bat")
            inn = card["innings"][0]
            r, bl, w = r + inn["runs"], bl + inn["balls"], w + inn["wickets"]
            for x in ctl.balls:
                if x["batting"] == a:
                    br += x["runs"]
                    if x["wicket"]:
                        kk[x["wicket"]] = kk.get(x["wicket"], 0) + 1
        rate[c], wk[c], kinds[c], bat_runs[c] = 6 * r / bl, w / 12, kk, br
    assert bat_runs["miss"] == 0 and set(kinds["miss"]) <= {"bowled", "stumped"}, kinds["miss"]
    assert bat_runs["pad_out"] == 0 and set(kinds["pad_out"]) == {"lbw"}, kinds["pad_out"]
    for seed in range(12):
        ctl = Shots(a, {"intent": "leave", "q": 0.0, "lbw": False})
        simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=seed, control={a: ctl}, toss=a, decision="bat")
        assert not any(x["wicket"] == "lbw" for x in ctl.balls if x["batting"] == a), seed
    assert kinds["edge"].get("caught_keeper", 0) > 3 * kinds["middle"].get("caught_keeper", 0), kinds
    assert rate["middle"] > rate["edge"] > rate["miss"] and wk["middle"] < wk["edge"], (rate, wk)
    ctl1, ctl2 = Contacts(a, "edge"), Contacts(a, "edge")
    one = simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=3, control={a: ctl1}, toss=a, decision="bat")
    two = simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=3, control={a: ctl2}, toss=a, decision="bat")
    assert json.dumps(one["innings"]) == json.dumps(two["innings"])
    print("contact: run rate", {k: round(v, 2) for k, v in rate.items()}, "wickets", {k: round(v, 1) for k, v in wk.items()})


def leave_alone() -> None:
    """A ball left alone: never a run off the bat, a catch, a run out or a leg bye. Tracked and missing the stumps it
    is never out; going on to hit them it is bowled, but not off a free hit; with nothing said, now and then."""
    a, b, comp, year = GAMES["t20"]
    n, outs = 0, {}
    for name, shot in (("missing", {"q": 0.2, "lbw": False, "wide": False}), ("hitting", {"q": -1.0, "lbw": False, "wide": False}),
                       ("in front", {"q": 0.2, "contact": "pad_out", "wide": False}), ("unseen", {"q": 0.0})):
        got, free = {}, 0
        for seed in range(40 if name == "hitting" else 10):
            ctl = Shots(a, {"intent": "leave", **shot})
            simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=seed, control={a: ctl}, toss=a, decision="bat")
            for x in ctl.balls:
                if x["batting"] != a or not x.get("shot"):
                    continue
                n += 1
                assert x["runs"] == 0 and x["extra"] != "lb" and x.get("bye_kind") != "lb", x
                if name == "hitting" and not x["wicket"]:
                    assert x["free_hit"] or x["extra"] == "nb", x
                    free += 1
                k = x["wicket"] or "in"
                got[k] = got.get(k, 0) + 1
        outs[name] = got
    assert set(outs["missing"]) == {"in"}, outs
    assert outs["hitting"].get("bowled") and set(outs["hitting"]) <= {"bowled", "in"}, outs
    assert set(outs["in front"]) == {"lbw", "in"} and set(outs["unseen"]) <= {"bowled", "lbw", "in"}, outs
    # and the odds themselves, over many balls at one point: 10,000 leaves, not a run off the bat
    m, r = BallModel(basics("t20")), random.Random(5)
    base, (p, q) = baseline("t20", comp, year)["middle"], (player("t20", resolve("t20", x)) for x in ("V Kohli", "MA Starc"))
    for _ in range(10000):
        o = m.delivery(r, base, p, q, "middle", "pace", intent="leave", wide=False, lbw=False, q=0.2)
        assert not o.bat_runs and not o.wicket and o.extra in ("", "b", "nb"), o
    print(f"leave: {n} balls left, no run off the bat; out:", outs)


class Wides(Shots):
    """Says each ball's wide the way the 3D view does: at the p_wide the question sends (or never, with p=0)."""

    def __init__(self, team, seed, never=False):
        super().__init__(team, {"intent": "ground", "q": 0.0})
        self.r, self.never, self.p = __import__("random").Random(seed), never, []

    def decide(self, q):
        ans = super().decide(q)
        if q["side"] == "bat":
            self.p.append(q["bowler"]["p_wide"])
            ans["shot"] = {**self.shot, "wide": (not self.never) and self.r.random() < q["bowler"]["p_wide"]}
        return ans


def wides_follow() -> None:
    """The wide the 3D view says is the wide: told never, a side faces none (no-balls still come); told at the
    question's p_wide, wides come at about the engine's own rate."""
    a, b, comp, year = GAMES["t20"]
    count = {"engine": [0, 0], "never": [0, 0], "told": [0, 0]}      # wides, no-balls
    for seed in range(16):
        base = Shots(a, {"intent": "ground", "q": 0.0})
        simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=seed, control={a: base}, toss=a, decision="bat")
        for key, ctl in (("engine", base), ("never", Wides(a, seed, True)), ("told", Wides(a, seed))):
            if key != "engine":
                simulate_match(TEAMS[a], TEAMS[b], "t20", comp, year, seed=seed, control={a: ctl}, toss=a, decision="bat")
            for x in ctl.balls:
                if x["batting"] == a:
                    count[key][0] += x["extra"] == "w"
                    count[key][1] += x["extra"] == "nb"
    assert count["never"][0] == 0 and count["never"][1] > 0, count
    assert 0.6 * count["engine"][0] <= count["told"][0] <= 1.5 * count["engine"][0], count
    print("wides: engine", count["engine"], "told never", count["never"], "told at p_wide", count["told"])


def test_shots():
    main()


if __name__ == "__main__":
    main()
