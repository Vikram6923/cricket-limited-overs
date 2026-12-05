"""Domestic first-class seasons (engine/first_class.py, data/first_class_seasons.json): the County Championship,
the Sheffield Shield and the Plunket Shield. Their points and bonus points, the fixtures, every preset season, a
season played through, and the web mode.

    python tests/test_first_class.py          (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine.first_class import (bonus_points, competitions, fc_table, fixtures, match_total,  # noqa: E402
                                play_first_class, round_robin, rules, season)
from engine.leagues import FIRST_CLASS, competition  # noqa: E402

RATINGS = json.loads((ROOT / "data" / "ratings_test.json").read_text(encoding="utf-8"))


def _inn(team, other, runs, wkts, log):
    return {"team": team, "bowling_team": other, "runs": runs, "wickets": wkts,
            "overs_log": [{"over": o, "total": t, "wickets": w} for o, t, w in log]}


def test_bonus_points_count_the_first_innings_up_to_the_over_limit():
    """County Championship 2025: 250-450 runs and 3, 6, 9 wickets in the first 110 overs; a side's second
    innings earns nothing, and runs after the 110th over don't count."""
    r = rules("cch", 2025)
    card = {"teams": ["A", "B"], "innings": [
        _inn("A", "B", 520, 7, [(100, 380, 4), (110, 410, 5), (130, 520, 7)]),    # 410/5 at 110 overs: 4 bat
        _inn("B", "A", 180, 10, [(60, 180, 10)]),                                  # all out: 0 bat, A 3 bowl
        _inn("B", "A", 300, 10, [(90, 300, 10)])],                                 # follow-on: nothing
        "result": {"type": "win", "winner": "A", "loser": "B"}}
    assert bonus_points(card, r) == {"A": [4.0, 3.0], "B": [0.0, 1.0]}
    t = fc_table([card], ["A", "B"], r)
    assert [(x["team"], x["points"]) for x in t] == [("A", 23.0), ("B", 1.0)]
    # before 2024 the batting points began at 200
    assert bonus_points(card, rules("cch", 2023))["A"][0] == 5.0
    # the Sheffield Shield: 0.01 a run over 200 and 0.1 a wicket in the first 100 overs
    s = rules("ssh", 2024)
    assert bonus_points(card, s) == {"A": [1.8, 1.0], "B": [0.0, 0.4]}
    assert s["final"] == {"days": 5, "draw": "bonus"} and rules("pks", 2024)["final"] is None


def test_a_draw_is_worth_what_the_season_gives():
    card = {"teams": ["A", "B"], "innings": [], "result": {"type": "draw"}}
    assert [x["points"] for x in fc_table([card], ["A", "B"], rules("cch", 2019))] == [5.0, 5.0]
    assert [x["points"] for x in fc_table([card], ["A", "B"], rules("cch", 2022))] == [8.0, 8.0]
    assert [x["points"] for x in fc_table([card], ["A", "B"], rules("pks", 2022))] == [0.0, 0.0]


def test_round_robin_gives_every_side_its_games():
    for n, g in ((6, 10), (6, 8), (8, 14), (9, 16), (10, 14)):
        names = [f"T{i}" for i in range(n)]
        games = Counter(t for rnd in round_robin(names, g) for f in rnd for t in f)
        assert set(games.values()) == {g}, (n, g, games)
        pairs = Counter(frozenset(f) for rnd in round_robin(names, g) for f in rnd)
        assert len(pairs) == n * (n - 1) // 2, "everyone meets everyone at least once"


def test_every_preset_season_is_playable():
    assert set(competitions()) == set(FIRST_CLASS) == {"cch", "ssh", "pks"}
    assert competition("cch").side_level and competition("ipl") is not None
    for comp, c in competitions().items():
        for s in c["seasons"]:
            s = season(comp, s["season"])
            names = [t["name"] for t in s["teams"]]
            assert sorted(names) == sorted(n for d in s["divisions"].values() for n in d), (comp, s["season"])
            for t in s["teams"]:
                assert len(t["players"]) >= 11 and all(p in RATINGS["players"] for p in t["players"]), \
                    (comp, s["season"], t["name"])
                assert t["grounds"], (comp, s["season"], t["name"])
            for d in s["divisions"]:
                games = Counter(x for f in fixtures(s, d) for x in f)
                assert set(games.values()) == {s["games"][d]}, (comp, s["season"], d, games)
            assert s["real"]["champion"] in names, (comp, s["season"])
            if "data_top" in s["real"] and not rules(comp, s["year"])["final"]:
                assert s["real"]["data_top"] == s["real"]["champion"], (comp, s["season"])
    cch = competitions()["cch"]["seasons"]
    assert len(cch) == 11 and all(s["up"] and s["down"] for s in cch)
    s22 = season("cch", "2022")
    assert s22["real"]["promoted"] == ["Middlesex", "Nottinghamshire"] and len(s22["divisions"]["Division One"]) == 10


def test_first_class_players_are_rated_with_the_tests():
    """Players with no Test are rated from county and state cricket, against their side's level; the Test
    players keep the Tests' scale (an average Test player is 1.0)."""
    meta = RATINGS["meta"]
    assert {"cch", "ssh", "pks"} <= set(RATINGS["baselines"])
    fc_only = [p for p in RATINGS["players"].values() if p.get("team", "").startswith("league:cch:")]
    assert len(fc_only) > 500
    assert "league:ssh:Victoria" in meta["team_levels"]["wkt"]["bat"]


def test_a_season_plays_through():
    for comp, name in (("ssh", "2023-24"), ("pks", "2022-23")):
        s = season(comp, name)
        res = play_first_class(s, seed=2)
        assert len(res["matches"]) == match_total(s)
        assert all(c["scheduled_days"] == 4 for c in res["matches"] if c["stage"] != "Final")
        assert all(c["competition"] == comp for c in res["matches"])
        homes = {t["name"]: set(t["grounds"]) for t in s["teams"]}
        assert all(c["venue"] in homes[c["teams"][0]] for c in res["matches"] if c["stage"] != "Final")
        if comp == "ssh":
            final = res["matches"][-1]
            assert final["stage"] == "Final" and final["scheduled_days"] == 5 and final["result"]["winner"]
            top2 = [r["team"] for r in res["tables"]["Sheffield Shield"][:2]]
            assert sorted(final["teams"]) == sorted(top2) and res["winner"] == final["result"]["winner"]
        else:
            assert not res["knockouts"] and res["winner"] == res["tables"]["Plunket Shield"][0]["team"]


def test_divisions_promotion_and_relegation():
    s = season("cch", "2017")
    res = play_first_class(s, seed=5)
    d1, d2 = res["tables"]["Division One"], res["tables"]["Division Two"]
    assert len(d1) == 8 and len(d2) == 10 and res["winner"] == d1[0]["team"]
    fc = res["first_class"]
    assert fc["promoted"] == [r["team"] for r in d2[:2]] and fc["relegated"] == [r["team"] for r in d1[-2:]]
    assert all(r["played"] == 14 for r in d1 + d2)


def test_web_mode():
    import tempfile
    import time
    import web_ui
    web_ui.LAST = Path(tempfile.mkdtemp()) / "last"      # don't touch the user's last results
    c = web_ui.app.test_client()
    meta = c.get("/api/meta").get_json()
    cups = {x["id"]: x for x in meta["first_class"]}
    assert set(cups) == {"cch", "ssh", "pks"}
    s = next(x for x in cups["pks"]["seasons"] if x["season"] == "2024-25")
    assert s["matches"] == 24 and not s["final"]
    assert any(x["id"] == "cch" for x in meta["formats"]["test"]["competitions"])
    assert c.post("/api/run", json={"mode": "firstclass", "cup": "pks", "season": "2024-25",
                                    "captain": "Nowhere"}).status_code == 400
    assert c.post("/api/run", json={"mode": "firstclass", "cup": "pks", "season": "1999"}).status_code == 400
    assert c.post("/api/run", json={"mode": "firstclass", "cup": "pks", "season": "2024-25",
                                    "seed": "4"}).status_code == 200
    for _ in range(240):
        st = c.get("/api/status").get_json()
        if st["status"] != "running":
            break
        time.sleep(0.5)
    assert st["status"] == "done" and st["done"] == 24
    r = c.get("/api/results").get_json()
    assert r["mode"] == "firstclass" and r["competition"] == "pks" and r["format"] == "test"
    assert r["first_class"]["season"] == "2024-25" and list(r["tables"]) == ["Plunket Shield"]
    assert r["first_class"]["real"]["champion"] == "Northern Districts"


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok  {name}")
