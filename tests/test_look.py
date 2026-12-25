"""Tests for the players' appearance records (engine/look.py) and their trip to the 3D view in each ball's question.

    python tests/test_look.py          (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

from engine import look as L  # noqa: E402
from engine import simulate_match  # noqa: E402
from engine.control import Controller  # noqa: E402
from engine.data import Player, player, ratings  # noqa: E402
from test_control import ipl_teams  # noqa: E402

SHAKIB = "7dc35884"


def test_record_is_whole_and_fixed():
    p = player("t20", SHAKIB)
    a = L.look(p)
    L._made.cache_clear()                                 # made again, not remembered
    b = L.look(p)
    assert a == b                                         # the same every time
    b["keys"]["muscle"] = b["kit"]["number"] = -1         # what a caller does to his copy stays there
    assert L.look(p) == a
    assert a["v"] == L.VERSION and a["skin"] in L.SKINS and a["hair"].startswith("#")
    assert 1.62 <= a["height"] <= 1.98 and 0 <= a["beard"] <= 0.9 and isinstance(a["shades"], bool)
    assert set(a["gear"]) == set(L.GEAR) == {"helmet", "bat", "gloves", "pads", "arm_guard", "blade"}
    assert set(a["bones"]) == set(L.BONES) and all(L.BONES[k][0] <= v <= L.BONES[k][1] for k, v in a["bones"].items())
    assert a["kit"]["name"] == "Hasan" and 1 <= a["kit"]["number"] <= 99
    assert a["bat_style"] == "left" and a["bowl_action"] == "bowl_L_orthodox"   # left-handed, left-arm orthodox
    keys = a["keys"]
    assert all(k in keys for k in ("muscle", "old", "african", "asian", "caucasian", *L.FACE))
    assert sum(k in keys for k in L.HEADS) == 1
    json.dumps(a)                                         # plain JSON for any front end


def test_differs_between_players_and_follows_nation():
    pl = ratings("t20")["players"]
    ids = [pid for pid in pl if L.nation(pid) == "West Indies"][:60]
    looks = [L.look(player("t20", pid)) for pid in ids]
    assert len({json.dumps(x["keys"], sort_keys=True) for x in looks}) == len(looks)
    dark = sum(L.SKINS.index(x["skin"]) >= 3 for x in looks) / len(looks)
    assert dark > 0.6, dark                                # weights, not a rule: most, not all


def test_gear_variants():
    # every made record's gear is one of GEAR's ids, each drawn about as often as its weight says
    pl = ratings("t20")["players"]
    looks = [L.look(player("t20", pid)) for pid in list(pl)[:600]]
    for part, ids in L.GEAR.items():
        n = {k: sum(x["gear"][part] == k for x in looks) / len(looks) for k in ids}
        assert set(x["gear"][part] for x in looks) == set(ids), (part, n)
        for k, (_, w) in ids.items():
            assert abs(n[k] - w) < 0.07, (part, k, n[k], w)
    # its own stream: what was made before the variants (the keys, the tones) is as it was
    p = player("t20", SHAKIB)
    assert L.made(p)["gear"] == L.gear(p.id) and "std" in L.GEAR["bat"]


def test_bones_and_kit():
    # pace bowlers' shoulders a little broader on average; every number 1 to 99 drawn; each on its own stream
    pl = ratings("t20")["players"]
    ps = [player("t20", pid) for pid in list(pl)[:600]]
    sh = lambda t: [L.bones(p)["clavicle"] for p in ps if (p.bowl_type == "pace") == t]
    pace, rest = sh(True), sh(False)
    assert sum(pace) / len(pace) > sum(rest) / len(rest) + 0.01
    assert len({L.kit(p)["number"] for p in ps}) > 90


def test_clean():
    c = L.clean({"height": 3, "keys": {"jaw": -5, "nope": 1}, "bones": {"Head": 2, "thigh": 1.2},
                 "gear": {"bat": "gold", "boots": "x"}, "kit": {"number": 7, "name": " Dhoni "}, "hair": "#A1B2C3",
                 "shades": 1, "colour": "x"})
    assert c == {"height": 2.05, "keys": {"jaw": -1.0}, "bones": {"Head": 1.06}, "gear": {"bat": "gold"},
                 "kit": {"number": 7, "name": "Dhoni"}, "hair": "#a1b2c3", "shades": True}   # limb bones dropped
    for bad in ({"skin": "red"}, {"height": "tall"}, {"gear": {"bat": "gm"}}, {"kit": {"number": 1000}},
                {"kit": {"name": "x" * 15}}, {"bat_style": "both"}, {"bowl_action": "bowl_R_doosra"}, []):
        try:
            L.clean(bad)
        except ValueError:
            continue
        raise AssertionError(bad)


def test_look_api():
    import web_ui
    app, cl = web_ui.app, web_ui.app.test_client()
    with tempfile.TemporaryDirectory() as tmp:
        old, multi = L.STORE, app.config.get("MULTI")
        L.STORE = Path(tmp) / "looks.json"
        L._stored.cache_clear()
        try:
            app.config["MULTI"] = False
            g = cl.get(f"/api/look/{SHAKIB}").get_json()
            assert g["editable"] and g["own"] is None and g["look"] == g["made"] and "bones" in g["options"]
            assert cl.post(f"/api/look/{SHAKIB}", json={"look": {"gear": {"bat": "gm"}}}).status_code == 400
            r = cl.post(f"/api/look/{SHAKIB}", json={"look": {"kit": {"number": 75}}}).get_json()
            assert r["own"] == {"kit": {"number": 75}}
            assert L.look(player("t20", SHAKIB))["kit"] == {"number": 75, "name": "Hasan"}
            assert cl.post(f"/api/look/{SHAKIB}/reset").status_code == 200 and L.own(SHAKIB) is None
            app.config["MULTI"] = True                    # a public site: one file for everyone, so no saving
            assert not cl.get(f"/api/look/{SHAKIB}").get_json()["editable"]
            assert cl.post(f"/api/look/{SHAKIB}", json={"look": {"kit": {"number": 9}}}).status_code == 403
            assert cl.post(f"/api/look/{SHAKIB}/reset").status_code == 403 and L.own(SHAKIB) is None
        finally:
            app.config["MULTI"] = multi
            L.STORE = old
            L._stored.cache_clear()


def test_bowl_actions():
    def p(t, k, a):
        return Player(id="x", name="x", bowl_type=t, bowl_kind=k, bowl_arm=a)
    assert L.bowl_action(p("pace", "fast_medium", "right")) == "bowl_R_fast"
    assert L.bowl_action(p("pace", "medium_fast", "left")) == "bowl_L_medium"
    assert L.bowl_action(p("spin", "leg_spin", "right")) == "bowl_R_leg"
    assert L.bowl_action(p("spin", "left_arm_wrist", "left")) == "bowl_L_wrist"
    assert L.bowl_action(p("spin", "off_spin", "right")) == "bowl_R_off"
    assert L.bowl_action(p(None, None, None)) is None


def test_saved_record_wins_over_the_made_one():
    p = player("t20", SHAKIB)
    with tempfile.TemporaryDirectory() as tmp:
        old = L.STORE
        L.STORE = Path(tmp) / "looks.json"
        L._stored.cache_clear()
        try:
            L.save(p.id, {"height": 1.73, "beard": 0.9, "keys": {"muscle": 0.1}, "gear": {"bat": "gm"}})
            a = L.look(p)
            assert a["height"] == 1.73 and a["beard"] == 0.9 and a["keys"]["muscle"] == 0.1
            assert a["keys"]["jaw"] == L.made(p)["keys"]["jaw"]          # what it does not set stays made
            assert a["gear"]["bat"] == "gm" and a["gear"]["helmet"] == L.made(p)["gear"]["helmet"]
        finally:
            L.STORE = old
            L._stored.cache_clear()


def test_ball_question_carries_looks_and_the_fielding_xi():
    a, b = ipl_teams()

    class Batter(Controller):
        def __init__(self, team):
            super().__init__(team, {"ball"})
            self.q = []

        def decide(self, q):
            if q["kind"] == "ball":
                self.q.append(q)
            return {q["side"]: {}, "until": "innings"}

    c = Batter(a["name"])
    simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=5, control={a["name"]: c}, toss="a", decision="bat")
    q = next(x for x in c.q if x["side"] == "bat")
    for k in ("striker", "non_striker", "bowler"):
        assert q[k]["look"]["v"] == L.VERSION
    field = q["field"]
    assert len(field) == 10 and sum(f["keeper"] for f in field) == 1
    assert q["bowler"]["id"] not in {f["id"] for f in field}
    assert all(f["look"]["v"] == L.VERSION and f["name"] for f in field)
    qb = next((x for x in c.q if x["side"] == "bowl"), None)
    # bowling it in 3D (docs/bowling_plan.md) needs the fielders too: the asker's own ten, the bowler not among them
    assert qb is None or (len(qb["field"]) == 10 and qb["bowler"]["id"] not in {f["id"] for f in qb["field"]})


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok  {name}")
