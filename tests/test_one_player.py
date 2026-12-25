"""Playing as one man of a side (engine/one_player.py): only his balls are asked, the computer does the rest, and the
balls he leaves to the engine are the ones it would have played."""
from __future__ import annotations

import random
import sys
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import simulate_match  # noqa: E402
from engine.one_player import OneMan, his_match  # noqa: E402
from test_control import ipl_teams  # noqa: E402
from test_engine import check_card  # noqa: E402


class Me(OneMan):
    """Answers with the bars left alone (None), or through `play`; keeps the questions."""

    def __init__(self, team, player, until="ball", play=None, **kw):
        super().__init__(team, player, **kw)
        self.until, self.play, self.asked = until, play, []

    def decide(self, q):
        self.asked.append(q)
        assert q["kind"] == "ball", q["kind"]
        me = q["striker"] if q["side"] == "bat" else q["bowler"]
        assert me["id"] == self.player and q["you"]["id"] == self.player
        lo, hi = q["you"]["plan"]["bars"]
        assert 1 <= lo <= hi <= 9 and q["you"]["plan"]["text"]
        return {"until": self.until, **(self.play(q) if self.play else {})}


@lru_cache(maxsize=None)
def without(seed: int, season: str = "2022") -> dict:
    """The match with nobody playing it."""
    a, b = ipl_teams(season)
    return simulate_match(a, b, fmt="t20", comp="ipl", year=int(season), seed=seed)


def scores(card):
    return [(i["runs"], i["wickets"], i["balls"], [(b["id"], b["runs"], b["balls"]) for b in i["batting"]])
            for i in card["innings"]]


def test_only_his_balls_and_nothing_else_changes():
    a, b = ipl_teams("2022")                          # no Impact Player
    n_bat = n_bowl = 0
    for seed in range(8):
        auto = without(seed)
        for i in (0, 3, 6, 10):
            pid = auto["xi"][a["name"]][i]["id"]
            me = Me(a["name"], pid)
            c = simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=seed, control={a["name"]: me})
            assert scores(c) == scores(auto), (seed, i)
            assert "captaincy" not in c
            bat = [q for q in me.asked if q["side"] == "bat"]
            bowl = [q for q in me.asked if q["side"] == "bowl"]
            row = next(x for x in (r for inn in c["innings"] for r in inn["batting"]) if x["id"] == pid)
            assert len(bat) >= row["balls"], "a ball of his was not asked"
            fig = next((w for inn in c["innings"] for w in inn["bowling"] if w["id"] == pid), None)
            assert len(bowl) == (fig["balls"] + fig["wides"] + fig["noballs"] if fig else 0) or fig["wides"]
            mine = his_match(c, pid)
            assert sum(x["runs"] for x in mine["bat"]) == row["runs"] and len(mine["bowl"]) == bool(fig)
            n_bat += len(bat)
            n_bowl += len(bowl)
    assert n_bat > 200 and n_bowl > 80, (n_bat, n_bowl)


def test_paces_ask_less_and_play_the_same():
    a, b = ipl_teams("2022")
    n = {}
    for until in ("ball", "key", "big"):
        n[until] = 0
        for seed in range(12):
            auto = without(seed)
            me = Me(a["name"], auto["xi"][a["name"]][3]["id"], until)
            c = simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=seed, control={a["name"]: me})
            assert scores(c) == scores(auto)
            n[until] += len(me.asked)
    assert n["ball"] > 1.2 * n["key"] and n["key"] > 1.3 * n["big"] > 0, n
    print("questions a match, No. 4:", {k: round(v / 12, 1) for k, v in n.items()})


def test_he_is_in_the_side():
    """A single match chosen to play as him: he is in the XI, for one man of it, and the overseas limit holds."""
    a, b = ipl_teams("2024")
    moved = 0
    for pid in a["squad"][:22]:
        me = Me(a["name"], pid)
        c = simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=5, control={a["name"]: me})
        check_card(c)
        auto = without(5, "2024")
        xi, was = ({p["id"] for p in x["xi"][a["name"]]} for x in (c, auto))
        subs = (c["impact_player"].get(a["name"]) or {}) if c.get("impact_player") else {}
        assert pid in xi or pid in (subs.get("in_id"), subs.get("out_id")), pid
        assert len(xi) == 11 and len(xi & set(a["overseas"])) <= a["max_overseas"]
        moved += pid not in was
    assert moved >= 5, moved
    me = Me(a["name"], a["squad"][-1], sure=False)    # a career: he has to be picked
    c = simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=5, control={a["name"]: me})
    assert scores(c) == scores(auto)


def test_his_answers_count():
    """What he plays is what happens: slogging every ball scores faster than blocking every ball."""
    a, b = ipl_teams("2022")
    sr = {}
    for bars in (1, 9):
        runs = balls = 0
        for seed in range(25):
            pid = without(seed)["xi"][a["name"]][0]["id"]
            me = Me(a["name"], pid, play=lambda q: {"bat": {q["striker"]["id"]: bars}} if q["side"] == "bat" else {})
            c = simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=seed, control={a["name"]: me})
            row = next(x for inn in c["innings"] for x in inn["batting"] if x["id"] == pid)
            runs, balls = runs + row["runs"], balls + row["balls"]
        sr[bars] = 100 * runs / balls
    assert sr[9] > sr[1] + 12, sr


def test_what_he_was_told():
    a, b = ipl_teams("2022")
    ids, sides = set(), set()
    for seed in range(12):
        pid = random.Random(seed).choice(a["squad"])
        me = Me(a["name"], pid, "big")
        simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=seed, control={a["name"]: me})
        for t in me.told:
            ids.add(t["id"])
            sides.add(t["side"])
            assert not any(ch in t["text"] for ch in "{}"), t["text"]
    assert sides == {"bat", "bowl"} and len(ids) >= 5, (ids, sides)


# ------------------------------------------------------------------ a Test (engine/test_one_player.py)
@lru_cache(maxsize=None)
def a_test(seed: int) -> dict:
    return simulate_match(*test_sides(), fmt="test", year=2023, seed=seed)


def test_sides():
    from test_test_engine import AUS, IND, team
    return team("India", IND), team("Australia", AUS)


def test_a_test_as_one_man():
    """Only his own balls are asked, all of them, and the match is the one that would have been played."""
    a, b = test_sides()
    n, ids = {}, set()
    for seed in range(4):
        auto = a_test(seed)
        for i in (0, 4, 9):
            pid = auto["xi"]["India"][i]["id"]
            for until in ("ball", "key", "big"):
                me = Me("India", pid, until)
                c = simulate_match(a, b, fmt="test", year=2023, seed=seed, control={"India": me})
                assert scores(c) == scores(auto) and "captaincy" not in c, (seed, i, until)
                n[until] = n.get(until, 0) + len(me.asked)
                ids |= {t["id"] for t in me.told}
                assert not any(ch in t["text"] for t in me.told for ch in "{}")
                if until == "ball":
                    mine = his_match(c, pid)
                    assert len(me.asked) >= sum(x["balls"] for x in mine["bat"] + mine["bowl"]) > 0
                    assert not any(q["can_change"] or q["can_declare"] for q in me.asked)
                    assert len({x["innings"] for x in mine["bat"]}) == len(mine["bat"]) <= 2
    assert n["ball"] > 2 * n["key"] and n["key"] > 1.3 * n["big"] > 0 and len(ids) >= 6, (n, ids)
    print("questions a Test:", {k: round(v / 12) for k, v in n.items()}, sorted(ids))


def test_how_far_he_plays_on():
    """"session", "day", "wicket", "over": the next question comes after it."""
    a, b = test_sides()
    pid = a_test(0)["xi"]["India"][0]["id"]
    for until, at in (("over", lambda q: (q["innings"], q["over"])), ("wicket", lambda q: (q["innings"], q["state"]["wkts"])),
                      ("session", lambda q: (q["state"]["day"], q["state"]["session"])), ("day", lambda q: q["state"]["day"]),
                      ("innings", lambda q: q["innings"])):
        me = Me("India", pid, until)
        simulate_match(a, b, fmt="test", year=2023, seed=0, control={"India": me})
        seen = [at(q) for q in me.asked]
        assert seen and len(set(seen)) == len(seen), (until, seen)


def test_a_test_series_match_by_match():
    """Stopped before every match and taken up again, a series and a tournament are the ones played in one go."""
    from engine.tournament import play_series, play_tournament

    class Stop(Exception):
        pass
    a, b = test_sides()
    c = {**b, "name": "Visitors"}
    for fn, args in ((play_series, {"team_a": a, "team_b": b, "n": 3}), (play_tournament, {"teams": [a, b, c], "knockout": "final", "match_kw": {"days": 4}})):
        whole = fn(**args, fmt="test", year=2023, seed=7)
        cards, res = {}, None

        def before(m):
            if len(cards) > n:
                raise Stop
        while res is None:
            n = len(cards)
            try:
                res = fn(**args, fmt="test", year=2023, seed=7, played=cards, before=before,
                         on_match=lambda card: cards.__setitem__(card["match_no"], card))
            except Stop:
                assert len(cards) == n + 1
        assert [scores(x) for x in res["matches"]] == [scores(x) for x in whole["matches"]] and res["winner"] == whole["winner"]


if __name__ == "__main__":
    for name, f in list(globals().items()):
        if name.startswith("test_"):
            f()
            print("ok  ", name)
