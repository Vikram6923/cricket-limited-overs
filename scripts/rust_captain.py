"""A person captaining, Python v Rust: made-up people answer every question the Python engine asks (valid and invalid
choices, aggression bars, shots and balls played by hand, decisions handed over and taken back, skips), the Rust engine
gets the same answers, and every question and every result must be the same, key by key and in order. In the "one_..."
cases the person is one man of the side, not its captain (engine/one_player.py).

    python scripts/rust_captain.py [--cli PATH] [--n 8] [--from 0] [--procs 6] [--only NAME]

--n: seeds a case. The cases are below; "computer" people answer nothing, which must also give the computer's match
(but for the Impact Player's timing: tests/test_control.py). Give it a build with the system's maths, as Python's:

    cargo build --no-default-features --features sysmath --target-dir target/sys      (in rust/)
"""
from __future__ import annotations

import argparse
import copy
import json
import random
import subprocess
import sys
import time
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

from engine.conditions import prepared_pitch  # noqa: E402
from engine import simulate_match  # noqa: E402
from engine.control import KINDS, Controller  # noqa: E402
from engine.judge import season_report  # noqa: E402
from engine import first_class  # noqa: E402
from engine.one_player import OneMan  # noqa: E402
from engine.test_series import play_test_series  # noqa: E402
from engine.test_tournament import play_wtc  # noqa: E402
from engine.tournament import play_series, play_tournament  # noqa: E402

EXE = ROOT / "rust" / "target" / "release" / ("cricket.exe" if sys.platform == "win32" else "cricket")
LO_KINDS = ["toss", "xi", "bowler", "batter", "impact", "result", "ball"]
TEST_KINDS = [k for k in KINDS if k != "impact"]


class Person(Controller):
    """Answers like someone at the screen (control.WaitingController.answer without the threads); every question and
    answer goes to the shared `log` in the order asked."""

    def __init__(self, team, manual, log, seed, style):
        super().__init__(team, None if manual is None else set(manual))
        self.log, self.rng, self.style = log, random.Random(seed), style
        self.ready_balls = str(seed).endswith("|0")    # (the first person of a case)
        self.kinds = TEST_KINDS if manual is not None and "declare" in manual else LO_KINDS

    def post(self, q):
        self._at = len(self.log)
        self._posted = q
        self.log.append([copy.deepcopy({"context": self.context, "q": q}), None])

    def decide(self, q):
        self.post(q)
        return self.wait()

    def wait(self):
        q, a = self._posted, {}
        if self.style != "computer":
            a = getattr(self, self.style)(q)
        a = json.loads(json.dumps(a))
        self.log[self._at][1] = a
        for k, v in (a.get("auto") or {}).items():
            if k in KINDS:
                (self.manual_kinds.discard if v else self.manual_kinds.add)(k)
        s = self.skip
        if q.get("kind") == "result" and s and s["scope"] != "all" and s["match"] == q.get("match_key"):
            self.skip = None
        if a.get("skip") in ("innings", "match", "all"):
            self.skip = {"scope": a["skip"], "match": q.get("match_key"), "innings": q.get("innings")}
        return a.get("choice")

    # -------------------------------------------------------------------------------------------------- styles

    def wild(self, q):
        """Any answer the screen could send and some it could not."""
        r = self.rng
        a = {"choice": self.choice(q)}
        if r.random() < 0.01:
            a["auto"] = {r.choice(self.kinds + ["nonsense"]): r.random() < 0.5 for _ in range(2)}
        if r.random() < (0.002 if q["kind"] == "ball" else 0.02):
            a["skip"] = r.choice(["innings", "innings", "match", "nowhere"])
        if r.random() < 0.0003:
            a["skip"] = "all"
        return a

    def key(self, q):
        """Key moments: the start, the end and after a wicket."""
        c = self.choice(q)
        if q["kind"] == "ball" and isinstance(c, dict):
            c["until"] = "key"
        return {"choice": c}

    def hand(self, q):
        """Every ball bowled by hand, every ball played."""
        return {"choice": self.ball(q, 1.0) if q["kind"] == "ball" else self.choice(q) if q["kind"] == "drs" else None}

    def choice(self, q):
        r, k = self.rng, q["kind"]
        if r.random() < 0.15:
            return None
        if k == "toss":
            return r.choice(["bat", "bowl", "field"])
        if k == "xi":
            if r.random() < 0.3:
                return dict(q["default"])
            opts = list(q["options"])
            r.shuffle(opts)
            xi, away = [], 0
            for p in opts:
                if len(xi) < 11 and (q["max_overseas"] is None or not p["overseas"] or away < q["max_overseas"]
                                     or r.random() < 0.02):
                    xi.append(p["id"])
                    away += bool(p["overseas"])
            if r.random() < 0.05:
                xi[0] = xi[1]
            rest = [p["id"] for p in opts if p["id"] not in xi]
            return {"xi": xi, "keeper": r.choice(xi + rest[:1]), "subs": rest[:q["n_subs"] + 1] + xi[:1]}
        imp, sub = q.get("impact"), None
        if imp and imp["ins"] and imp["outs"] and r.random() < 0.3:
            sub = {"out": r.choice(imp["outs"])["id"], "in": r.choice(imp["ins"])["id"]}
            if r.random() < 0.3:
                sub = dict(imp["suggestion"] or sub)
            if r.random() < 0.2:
                sub["for"] = r.choice(["bat", "bowl", ""])
                sub["gain"] = r.choice([1, 2.345, "1.5"])
        if k in ("bowler", "batter"):
            who = r.choice(q["options"])["id"] if r.random() < 0.95 else "nobody"
            return {k: who, "impact": sub, "seen": self.seen(q)}
        if k == "impact":
            return sub or {}
        if k == "ball":
            return self.ball(q, 0.3)
        if k in ("declare", "follow_on"):          # (seldom: innings and matches of some length)
            return r.random() < (0.02 if k == "declare" else 0.5)
        if k == "new_ball":
            return r.choice([True, True, False, "take", 1])
        if k == "drs":
            return {"review": r.choice([True, True, True, False, 1]), "pad": r.choice(["missing", "hitting", "no_pad", "marginal", None]), "seen": self.seen(q)}
        if k == "nightwatchman":
            return r.random() < 0.5
        return {"seen": self.seen(q)}

    def seen(self, q):
        """What the person was shown of the balls in this question."""
        r, out = self.rng, []
        for e in q.get("since") or []:
            if r.random() < 0.5:
                out.append({"src": r.choice(["3d", "hl", "tv"]), "inn": e["innings"], "n": e["n"],
                            "bat": e["batter_id"], "ang": r.uniform(-200, 200), "len": r.choice([4, 4.123, None]),
                            "line": r.uniform(-4, 4), "spd": 131, "word": r.choice(["good", "wide"])})
        return out

    def test_ball(self, q):
        """The bars of a Test, asked before an over, and from there often down to the balls."""
        r, a = self.rng, {}
        ids = [q["striker"]["id"], q["non_striker"]["id"]] if q["side"] == "bat" else [q["bowler"]["id"]]
        if r.random() < 0.7:
            a[q["side"]] = {i: r.choice([1, 2, 3, 4, 5, 6, 7, 8, 9, 12, "7", 3.9, "x"]) for i in ids}
        a["until"] = r.choice(["over"] * 8 + ["key"] * 6 + ["wicket", "session", "day", "innings", None, "soon"]
                              + ["balls"] * 8)
        if r.random() < 0.02:
            a["declare"] = True
        if r.random() < 0.1:
            a["change"] = True
        if r.random() < 0.3:
            a["seen"] = self.seen(q)
        return a

    def ball(self, q, by_hand):
        r, a, test = self.rng, {}, q["state"]["format"] == "test"
        if q.get("unit") == "over":
            return self.test_ball(q)
        ids = [q["striker"]["id"], q["non_striker"]["id"]] if q["side"] == "bat" else [q["bowler"]["id"]]
        if r.random() < 0.7:
            a[q["side"]] = {i: r.choice([1, 2, 3, 4, 5, 6, 7, 8, 9, 12, "7", 3.9, "x"]) for i in ids}
        a["until"] = "ball" if by_hand == 1.0 else r.choice(["ball"] * 12 + ["over", "wicket", "innings", None])
        if test:                                   # ball by ball in a Test: on to the end of the over, back to the bars ...
            if r.random() < (0.02 if by_hand == 1.0 else 0.1):
                a["until"] = r.choice(["over", "wicket", "key", "overs", "overs", "session", "day", "balls", "innings"])
            if r.random() < 0.02:
                a["declare"] = True
            if r.random() < 0.05:
                a["change"] = True
        if r.random() < 0.3:
            a["seen"] = self.seen(q)
        if r.random() < 0.7:                       # umpire reviews, as the 3D view asks for them (engine/drs.py)
            a["drs"], a["pad"] = r.choice([True, True, True, 1]), r.choice(["marginal", "missing", "missing", "hitting", None, None])
        if r.random() >= by_hand:
            return a
        if q["side"] == "bat":
            shot = {"intent": r.choice(["leave", "block", "ground", "ground", "loft", "hook"]),
                    "q": r.choice([0, r.uniform(-1.2, 1.2), None, "0.5"])}
            if r.random() < 0.6:
                shot["contact"] = r.choice(["middle", "middle", "edge", "miss", "pad_out"])
                shot["feet"] = r.choice(["in", "out", "leg", "off", "up", None])
            if r.random() < 0.3:
                shot["lbw"] = r.random() < 0.5
            if r.random() < 0.3:
                shot["wide"] = r.random() < 0.1
            if r.random() < 0.6:
                shot["guess"] = r.choice(["yorker", "full", "good", "short", "wide"])
            if r.random() < 0.7:
                shot["angle"] = r.choice([r.uniform(-400, 400), r.uniform(-180, 180)])
            a["shot"] = shot
        else:
            spin = q["bowler"]["type"] == "spin"
            b = {"kind": r.choice(["offbreak", "googly"] if spin else ["stock", "outswing", "yorker", "beamer"]),
                 "y": r.choice([0.1, 0.8, 3.5, 6.5, 6.5, 9.5]) * (0.7 if spin else 1.0) + r.gauss(0, 0.5),
                 "line": r.gauss(0.1, 0.4), "speed": r.choice([90.0 if spin else 135.0, 138.46, 30, 171, "101.25"]),
                 "q": r.uniform(-1, 1), "nb": r.random() < 0.02, "spin": spin}
            if r.random() < 0.3:
                b["aim"] = {"y": 6, "line": 0.1}
            if r.random() < 0.02:
                del b["line"]
            a["ball"] = b
        return a


class One(OneMan, Person):
    """The same people, each as one man of a side."""

    def ball(self, q, by_hand):
        a = super().ball(q, by_hand)
        if self.rng.random() < 0.3:
            a["until"] = self.rng.choice(["key", "big", "big"])
        return a


def one_man(squads: dict, test: dict) -> dict:
    """One man of a side: his balls only. The last thing in his line: who he is, and whether he is sure to be picked."""
    t20, odi, imp, four = squads["t20"], squads["odi"], squads["imp"], squads["four"]
    man = lambda side, i, sure=True: {"player": side["squad"][i], "sure": sure}  # noqa: E731
    mine = {"ball", "catch"}
    on = lambda a, i, j, m, st: [(a["team_a"]["name"], m, st, man(a["team_a"], i)), (a["team_b"]["name"], m, st, man(a["team_b"], j))]  # noqa: E731
    ta, tb = test["team_a"], test["team_b"]
    return {
        "one_t20": ("match", t20, on(t20, 0, 3, mine, "wild")),
        "one_t20_last": ("match", t20, on(t20, -1, -2, None, "wild")),
        "one_t20_hand": ("match", t20, on(t20, 5, 6, mine, "hand")),
        "one_t20_key": ("match", t20, on(t20, 1, 8, mine, "key")),
        "one_t20_computer": ("match", t20, on(t20, 2, 7, mine, "computer")),
        "one_t20_picked": ("match", t20, [(t20["team_a"]["name"], mine, "wild", man(t20["team_a"], -1, False))]),
        "one_and_captain": ("match", t20, [(t20["team_a"]["name"], mine, "wild", man(t20["team_a"], 4)), (t20["team_b"]["name"], LO_KINDS, "wild")]),
        "one_ipl": ("match", imp, on(imp, -1, 2, mine, "wild")),
        "one_ipl_more": ("match", imp, on(imp, 9, -3, mine, "wild")),
        "one_odi": ("match", odi, on(odi, 0, -1, mine, "wild")),
        "one_odi_key": ("match", odi, on(odi, 7, 4, mine, "key")),
        "one_series": ("series", dict(t20, n=3), [(t20["team_a"]["name"], mine | {"result"}, "wild", man(t20["team_a"], 6))]),
        "one_cup": ("tournament", dict(teams=four, fmt="t20", comp="t20i_full", year=2024, knockout="final"),
                    [(four[1]["name"], mine | {"result"}, "wild", man(four[1], 0))]),
        "one_test": ("match", test, on(test, 0, -1, mine, "wild")),
        "one_test_key": ("match", test, on(test, 4, 5, mine, "key")),
        "one_test_hand": ("match", test, [(tb["name"], mine, "hand", man(tb, 8))]),
        "one_test_series": ("series", dict(team_a=ta, team_b=tb, fmt="test", year=2025, n=2), [(ta["name"], mine | {"result"}, "wild", man(ta, 3))]),
    }


def cases() -> dict:
    """name -> (call, arguments, the captained sides [(team, decisions, style)])"""
    from trace_diff import specs
    import test_tournament as TT
    from tests.test_golden import _ipl, _presets
    P, sides = _presets(), TT._sides
    squad = {n: {"name": n, "squad": P[n]} for n in P}
    ind, aus = squad["India T20 2024"], squad["Australia T20 2024"]
    io, ao = squad["India ODI 2023"], squad["Australia ODI 2023"]
    ipl = _ipl(2024)
    t20 = dict(team_a=ind, team_b=aus, fmt="t20", comp="t20i_full", year=2024)
    odi = dict(team_a=io, team_b=ao, fmt="odi", comp="odi_full", year=2023)
    imp = dict(team_a=ipl[0], team_b=ipl[1], fmt="t20", comp="ipl", year=2024)
    rain = {k: v for k, v in specs("t20i_rain")[0].items() if k != "seed"}
    xi = dict(team_a={"name": "Ind", "players": P["India T20 2024"][:11]},
              team_b={"name": "Eng", "players": P["England T20 2024"][:11]}, fmt="t20", comp="t20i_full", year=2024)
    odi_rain, twice = ({k: v for k, v in specs(c)[0].items() if k != "seed"} for c in ("odi_rain", "same_men"))
    small = dict(fmt="t20", comp="t20i_full", year=2024, knockout="final", rain=True)
    four = [squad[n] for n in ("India T20 2024", "Australia T20 2024", "England T20 2024", "Pakistan T20 2024")]
    both = lambda a, m, s: [(a["team_a"]["name"], m, s), (a["team_b"]["name"], m, s)]  # noqa: E731
    no_ball = ["toss", "xi", "bowler", "batter", "result"]
    return {
        "t20_computer": ("match", t20, both(t20, LO_KINDS, "computer")),
        "ipl_computer": ("match", imp, both(imp, LO_KINDS, "computer")),
        "odi_computer": ("match", odi, both(odi, LO_KINDS, "computer")),
        "t20_wild": ("match", t20, both(t20, LO_KINDS, "wild")),
        "t20_one_side": ("match", t20, [(aus["name"], None, "wild")]),
        "t20_hand": ("match", t20, both(t20, ["ball"], "hand")),
        "t20_key": ("match", t20, both(t20, LO_KINDS, "key")),
        "t20_reviews": ("match", t20, [(ind["name"], ["ball"], "hand")]),
        "t20_reviews_away": ("match", t20, [(aus["name"], ["ball"], "hand")]),
        "xi_reviews": ("match", xi, [("Ind", LO_KINDS, "hand")]),
        "t20_ropes": ("match", dict(t20, venue="Eden Park, Auckland"), both(t20, ["ball"], "hand")),
        "t20_ropes_bat": ("match", dict(t20, venue="Eden Park, Auckland", pitch=prepared_pitch("green")), [(ind["name"], LO_KINDS, "hand")]),
        "odi_ropes": ("match", dict(odi, venue="Adelaide Oval", pitch=prepared_pitch("dry")), [(ao["name"], ["ball"], "hand")]),
        "odi_rain_wild": ("match", odi_rain, both(odi_rain, LO_KINDS, "wild")),
        "same_men": ("match", twice, [(twice["team_a"]["name"], LO_KINDS, "wild")]),
        "ipl_wild": ("match", imp, both(imp, LO_KINDS, "wild")),
        "ipl_captain": ("match", imp, both(imp, None, "wild")),
        "ipl_impact_only": ("match", imp, both(imp, ["impact"], "wild")),
        "ipl_no_impact": ("match", imp, both(imp, no_ball, "wild")),
        "ipl_key": ("match", imp, both(imp, LO_KINDS, "key")),
        "odi_wild": ("match", odi, both(odi, LO_KINDS, "wild")),
        "odi_hand": ("match", odi, [(io["name"], LO_KINDS, "hand")]),
        "rain_wild": ("match", rain, both(rain, LO_KINDS, "wild")),
        "xi_wild": ("match", xi, both(xi, LO_KINDS, "wild")),
        "weaker_wild": ("match", dict(imp, skill={ipl[0]["name"]: "easy"}), [(ipl[1]["name"], LO_KINDS, "wild")]),
        "odi_weaker": ("match", dict(odi, skill={io["name"]: "easy", ao["name"]: "average"}), []),
        "ipl_weaker": ("match", dict(imp, skill={ipl[0]["name"]: "average", ipl[1]["name"]: "easy"}), []),
        "odi_weaker_wild": ("match", dict(odi, skill={io["name"]: "average"}), [(ao["name"], LO_KINDS, "wild")]),
        "series": ("series", dict(odi, n=3, best_of=True), both(odi, None, "wild")),
        "series_t20": ("series", dict(t20, n=3, rain=True), [(ind["name"], LO_KINDS, "wild")]),
        "tournament": ("tournament", dict(small, teams=four), [(ind["name"], None, "wild")]),
        "league": ("tournament", dict(teams=ipl[:4], fmt="t20", comp="ipl", year=2024, knockout="ipl"),
                   [(ipl[0]["name"], None, "wild"), (ipl[1]["name"], None, "wild")]),
        "plate": ("tournament", dict(teams=sides(6), fmt="t20", knockout="semis",
                                     plate={"teams": sides(3, " (P)"), "knockout": "final", "advance": 2}),
                  [(sides(6)[0]["name"], None, "wild")]),
        **(tests := test_cases()),
        **one_man({"t20": t20, "odi": odi, "imp": imp, "four": four}, tests["test_wild"][1]),
    }


def test_cases() -> dict:
    """The Tests: matches, series, tournaments and Championships, captained and not."""
    from tests.test_golden_tests import specs
    s = specs()
    home = {k: v for k, v in s["squads_home"][1].items() if k != "seed"}
    inj = {k: v for k, v in s["injuries"][0].items() if k != "seed"}
    dn = {k: v for k, v in s["day_night"][0].items() if k != "seed"}
    old = {k: v for k, v in s["timeless"][0].items() if k != "seed"}
    weak = {k: v for k, v in s["follow_on"][2].items() if k != "seed"}
    a, b = home["team_a"], home["team_b"]
    c, d = inj["team_a"], inj["team_b"]
    both = lambda x, m, st: [(x["team_a"]["name"], m, st), (x["team_b"]["name"], m, st)]  # noqa: E731
    rubber = dict(team_a=a, team_b=b, fmt="test", year=2025)
    cup = dict(teams=[a, b, c, d], fmt="test", year=2025)
    champs = dict(teams=[a, b, c, d], year=2025)
    return {
        "test_computer": ("match", home, both(home, TEST_KINDS, "computer")),
        "test_wild": ("match", home, both(home, TEST_KINDS, "wild")),
        "test_injuries": ("match", inj, both(inj, TEST_KINDS, "wild")),
        "test_captain": ("match", inj, [(d["name"], None, "wild")]),
        "test_hand": ("match", dn, both(dn, ["ball"], "hand")),
        "test_balls": ("match", home, [(a["name"], TEST_KINDS, "hand")]),        # one person: down to the balls
        "test_balls_wild": ("match", inj, [(c["name"], TEST_KINDS, "wild")]),
        "test_ropes": ("match", dict(home, venue="Adelaide Oval", pitch=prepared_pitch("slow")), [(b["name"], ["ball"], "hand")]),
        "test_key": ("match", dn, both(dn, TEST_KINDS, "key")),
        "test_timeless": ("match", old, both(old, TEST_KINDS, "wild")),
        "test_weaker": ("match", dict(home, skill={a["name"]: "easy"}), [(b["name"], TEST_KINDS, "wild")]),
        "test_calls": ("match", weak, both(weak, ["declare", "follow_on", "new_ball", "nightwatchman"], "wild")),
        "test_series": ("series", dict(rubber, n=2, host="neutral"), both(rubber, None, "wild")),
        "test_series_auto": ("series", dict(rubber, n=5, best_of=True, skill={a["name"]: "easy"}), []),
        "test_series_away": ("series", dict(rubber, n=3, host=b["name"], days=4, day_night=True), []),
        "test_series_venue": ("series", dict(rubber, n=1, venues=["Lord's"]), [(a["name"], None, "wild")]),
        "test_cup": ("tournament", dict(cup, knockout="final"), [(a["name"], None, "wild")]),
        "test_cup_semis": ("tournament", dict(cup, knockout="semis", match_kw={"days": 3}, rounds=2), []),
        "test_plate": ("tournament", dict(cup, knockout="final", teams=[a, b, c], plate={
            "teams": [d, s["host"][0]["team_a"]], "knockout": "final", "advance": 1}), []),
        **{f"first_class_{c}_{y}": ("firstclass", {"season": first_class.season(c, y)}, [(t, None, "wild")] if t else [])
           for c, y, t in (("ssh", "2025-26", "Victoria"), ("ssh", "2017-18", None), ("pks", "2024-25", "Otago"),
                           ("pks", "2013-14", None), ("cch", "2024", None))},
        "test_wtc": ("wtc", dict(champs, tests=1), [(c["name"], None, "wild")]),
        "test_wtc_full": ("wtc", dict(champs, tests=2, home_series=3, final_venue=None, days=4), []),
    }


def play(call: str, args: dict, control: dict | None) -> dict:
    if call == "match":
        kw = {k: v for k, v in args.items() if k not in ("team_a", "team_b")}
        return simulate_match(args["team_a"], args["team_b"], control=control, **kw)
    if call == "wtc":
        return play_wtc(**args, control=control)
    if call == "firstclass":
        season, rest = args["season"], {k: v for k, v in args.items() if k != "season"}
        return first_class.play_first_class(season, **rest, control=control)
    if args["fmt"] == "test" and call == "series":
        return play_test_series(**{k: v for k, v in args.items() if k != "fmt"}, control=control)
    return (play_series if call == "series" else play_tournament)(**args, control=control)


def where(a, b, path="") -> str:
    """The first place two JSON values differ."""
    if type(a) is type(b) and isinstance(a, dict):
        if list(a) != list(b):
            return f"{path}: keys {list(a)} v {list(b)}"
        return next((w for k in a if (w := where(a[k], b[k], f"{path}.{k}"))), "")
    if type(a) is type(b) and isinstance(a, list):
        if len(a) != len(b):
            return f"{path}: {len(a)} v {len(b)} items"
        return next((w for i, (x, y) in enumerate(zip(a, b)) if (w := where(x, y, f"{path}[{i}]"))), "")
    return "" if json.dumps(a) == json.dumps(b) else f"{path}: {json.dumps(a)[:200]} v {json.dumps(b)[:200]}"


def compare(job) -> tuple:
    """One case with a few seeds: (name, runs, questions by kind, what differs)."""
    exe, name, seeds = job
    call, args, people = cases()[name]
    lines, want, counts = [], [], Counter()
    for seed in seeds:
        a = dict(args, seed=seed)
        log: list = []
        control: dict = {t: One(t, one[0]["player"], m, one[0]["sure"], log=log, seed=f"{seed}|{i}", style=style) if one else
                         Person(t, m, log, f"{seed}|{i}", style) for i, (t, m, style, *one) in enumerate(people)}
        result = json.loads(json.dumps(play(call, a, control)))
        if call != "match":
            result = {"reports": [json.loads(json.dumps(season_report(result["matches"], t))) for t in control],
                      "result": result}
        else:
            result = {"result": result}
        result["last"] = {t: json.loads(json.dumps(c.last_balls)) for t, c in control.items()}
        want.append((seed, [json.loads(json.dumps(q)) for q, _ in log], result))
        counts.update(q["q"]["kind"] for q, _ in log)
        counts["ball by ball in a Test"] += sum(bool(q["q"].get("by_ball")) for q, _ in log)
        counts["declared part-way through an over"] += sum(
            bool(q["q"].get("can_declare") and q["q"].get("this_over") and ((x or {}).get("choice") or {}).get("declare"))
            for q, x in log if q["q"].get("by_ball"))
        counts["every shot's ball ready"] += sum("ready" in q["q"] for q, _ in log)
        spec = {t: {**({} if m is None else {"manual": sorted(m)}), "ready": control[t].ready_balls, **(one[0] if one else {})}
                for t, m, _, *one in people}
        lines.append(json.dumps({"call": call, "args": dict(a, control=spec), "answers": [x for _, x in log]}))
    run = subprocess.run([exe, "captain", "--data", str(ROOT / "data")], input="\n".join(lines) + "\n",
                         capture_output=True, text=True, encoding="utf-8")
    bad = [] if run.returncode == 0 else [f"{name}: {run.stderr[-400:]}"]
    got = iter(json.loads(x) for x in run.stdout.splitlines())
    for seed, questions, result in want if not bad else []:
        asked, res = [], None
        for x in got:
            if "result" in x:
                res = x
                break
            asked.append(x)
        diff = next((f"question {i} ({q['q']['kind']}, {q['q']['team']}) {w}"
                     for i, (q, g) in enumerate(zip(questions, asked)) if (w := where(q, g))), "")
        if not diff and len(asked) != len(questions):
            diff = f"{len(questions)} questions v {len(asked)}"
        diff = diff or where(result, res, "end")
        if diff:
            bad.append(f"{name} seed {seed}: {diff}")
        if name in ("t20_computer", "odi_computer", "test_computer"):   # (with the Impact Player, Python's two differ in its timing)
            alone = json.loads(json.dumps(play(call, dict(args, seed=seed), None)))
            if alone != {k: v for k, v in res["result"].items() if k != "captaincy"}:
                bad.append(f"{name} seed {seed}: not the match the computer plays alone")
    return name, len(want), counts, bad


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cli", default=str(EXE))
    ap.add_argument("--n", type=int, default=8)
    ap.add_argument("--from", dest="start", type=int, default=0)
    ap.add_argument("--procs", type=int, default=6)
    ap.add_argument("--only")
    o = ap.parse_args()
    t, jobs = time.time(), []
    for name, (call, _, _) in cases().items():
        if o.only and o.only not in name:
            continue
        n = max(1, o.n // 4) if call != "match" else o.n
        seeds = list(range(o.start, o.start + n))
        size = 1 if call != "match" else 4
        jobs += [(str(Path(o.cli).resolve()), name, seeds[i:i + size]) for i in range(0, n, size)]
    runs, total, bad = Counter(), Counter(), []
    with ProcessPoolExecutor(o.procs) as ex:
        for name, n, counts, b in ex.map(compare, jobs):
            runs[name] += n
            total += counts
            bad += b
    for b in bad:
        print(b)
    kinds = ", ".join(f"{k} {v}" for k, v in total.most_common())
    asked = sum(v for k, v in total.items() if " " not in k)
    print(f"{sum(runs.values()) - len(bad)} of {sum(runs.values())} runs identical ({len(runs)} cases); "
          f"questions compared: {asked} ({kinds}); {time.time() - t:.0f} s")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
