"""A career as one player outside India: the leagues abroad (engine/abroad.py) and men of other countries, whose own
league takes the place of the states (engine/home_league.py).

    python tests/test_player_abroad.py"""
from __future__ import annotations

import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from engine import abroad, growth  # noqa: E402
from engine import player_career as PC  # noqa: E402
from test_player_career import again, make  # noqa: E402


def leagues_abroad() -> str:
    """An old hand leaves for the leagues abroad: he is one of a side's overseas men, never more than it may have, his
    pay is counted once, India's seasons go on without him, and he cannot come back."""
    from engine import abroad
    c = make("fast", 3, start=80, ceiling=85, age=31, at_state=True)
    assert not abroad.may_go(c)                     # nobody has heard of him
    c.scouted(4000)
    c.totals.update(state={"m": 40}, ipl={"m": 80})        # selectors count experience
    c.ipl.squads[c.ipl.franchises[0]][PC.ME] = 200
    c.step = PC.STEPS.index("end")
    while c.todo()["kind"] == "event":
        c.answer({"choice": 1})
    assert c.todo()["report"]["may_go"]
    c.answer({"abroad": True})
    assert c.abroad and not c.in_state() and not c.team() and not c.eligible(), c.team()
    legs, paid, where = {}, 0, set()
    while c.key() != "end":
        t = c.todo()
        if t["kind"] != "comp":
            c.answer({"choice": 0})
            continue
        if t["comp"] != "abroad":
            assert t["team"] is None, t
            c.play({}, matches=None)
            continue
        d = dict(abroad.deal(c))
        where.add(d["league"])
        paid += d["pay"]
        cards, done = {}, False
        while not done:
            done = c.play(cards)
            c = again(c)
        legs[d["league"]] = sum(PC.ME in {p["id"] for p in x["xi"][d["team"]]} for x in cards.values() if d["team"] in x["teams"])
        side = next(s for s in abroad.sides()[d["league"]] if s["franchise"] == d["team"])
        away = (set(side["overseas"]) - {d["out"]}) | {PC.ME}
        for x in cards.values():
            if d["team"] in x["teams"]:
                xi = {p["id"] for p in x["xi"][d["team"]]}
                assert len(xi & away) <= side["max_overseas"] and d["out"] not in xi
    assert legs and sum(legs.values()) == c.totals["abroad"]["m"] >= 15, (legs, c.totals.get("abroad"))
    assert c.life["earned"] >= paid > 0 and {"state", "ipl"} <= {h["comp"] for h in c.history if not h["team"]}
    year = c.year
    while c.year == year:
        c.answer({"choice": 0})
    assert c.life["stuck"] == 0 and c.abroad and PC.ME not in {p for s in c.world.squads.values() for p in s}
    json.dumps(c.view())
    return f"abroad: {legs}, paid {paid} lakh"


def side_names() -> str:
    """The leagues abroad play under the franchises' own names; a deal saved with the season in the name goes on with it."""
    for lg, teams in abroad.sides().items():
        for t in teams:
            for name in (t["franchise"], t["name"]):
                d = {"league": lg, "team": name, "out": t["overseas"][0], "pay": 1}
                got = abroad.squad(d)
                assert len(got) == len(t["players"]) - 1 and abroad._name(t, d) == name, (lg, name)
                assert all(abroad._name(x, d) == x["franchise" if name == t["franchise"] else "name"] for x in teams), (lg, name)
    return "names of the sides abroad"


def one_county() -> str:
    """No side is in a league season twice under two names (Warwickshire and Birmingham Bears, 2026), and the builder
    makes one of such a pair, under the name it has most."""
    from engine.auction import league_data
    from scripts.build_league_presets import one_name
    n = 0
    for lg, d in league_data().items():
        for s in d["seasons"]:
            sides = [(t["franchise"], set(t["players"])) for t in s["teams"]]
            for i, (a, x) in enumerate(sides):
                for b, y in sides[i + 1:]:
                    assert len(x & y) <= 3, (lg, s["season"], a, b, len(x & y))        # a few men change sides in a season
            n += 1
    assert len(league_data()["ntb"]["seasons"][0]["teams"]) == 18
    games = [{"players": {"A": [1], "C": [2]}, "_swaps": {}}, {"players": {"B": [3], "C": [4]}, "_swaps": {"B": (3, 5)}},
             {"players": {"C": [6], "B": [7]}, "_swaps": {}}]
    one_name(games, ("A", "B"))
    assert [sorted(g["players"]) for g in games] == [["B", "C"]] * 3 and games[0]["players"]["B"] == [1] and games[1]["_swaps"] == {"B": (3, 5)}
    return f"one county: {n} league seasons, no side twice"


def local_sides() -> str:
    """Eight different real names below every side of every country and every Indian state, a career that uses those of
    his own side, and new ones when he moves; a career saved with the old names goes on with them."""
    from engine import home_league as H
    from engine import local_sides as L
    sides = [("India", s) for s in make("fast", 3).world.franchises] + [(n, s) for n in H.HOME for s in H.sides(n)]
    for n, s in sides:
        names = L.clubs(n, s)
        assert len(set(names)) == 8 and names != L.OTHER and all(x == x.strip() and x for x in names), (n, s, names)
    assert L.clubs("Pakistan", "A new side") == L.OTHER and L.league("Goa", "Goa") == "Taluka League"
    c = make("fast", 4)
    assert tuple(c.clubs) == L.clubs("India", "Kerala") and c.club in c.clubs and c.labels["district"] == "District League"
    c.move("Goa")
    assert tuple(c.clubs) == L.clubs("India", "Goa") and c.club in c.clubs and c.labels["district"] == "Taluka League"
    d = json.loads(json.dumps(c.to_json()))
    d["club"] = L.OTHER[list(d["clubs"]).index(d["club"])]
    d["clubs"] = dict(zip(L.OTHER, d["clubs"].values()))
    old = PC.PlayerCareer.from_json(d)
    for x in (c, old):
        while x.todo()["kind"] != "comp":
            x.answer({"choice": 0})
        x.play({}, matches=None)
    assert tuple(old.clubs) == L.OTHER and old.totals["district"]["m"] == c.totals["district"]["m"] >= 5
    json.dumps(c.view())
    return f"local sides: {len(sides)} sides, eight real names each"


def other_worlds() -> str:
    """The world of every other nation, years on: full sides, the overseas men replaced and never too many, the
    newcomers of the right country, and a national squad to pick."""
    from engine import home_league as H
    for n in H.HOME:
        w = H.HomeLeague(n, seed=3)
        c = PC.PlayerCareer(growth.create("Sam Test", "opener", seed=3, nation=n), w.franchises[0], seed=3, nation=n, world=w)
        for _ in range(6):
            w.advance()
        c = again(c)
        w = c.world
        assert type(w) is H.HomeLeague and w.year == 2031 and c.foreign
        away = set(w.away)
        for t in w.franchises:
            sq = w.squads[t]
            assert len(sq) >= 16 and sum(p in away for p in sq) >= w.want[t], (n, t, len(sq))
            assert all(w.players[p]["nation"] == n for p in sq if p.startswith("hx") and p not in away)
        assert len(c.india()) == 15 and all(w.players[r["id"]]["nation"] == n for r in c.india())
        assert {"oneday", "ranji"} <= set(c.steps()) and ("ipl" in c.steps()) == (n != "Pakistan")
    return f"other worlds: {len(H.HOME)} countries, 6 years on"


def foreigner(n: str) -> str:
    """A season of a man who is not Indian: a local man in his own league, an overseas one in the IPL, and he plays for
    his country."""
    from engine import home_league as H
    side = H.sides(n)[0]
    c = PC.PlayerCareer(growth.create("Sam Test", "opener", seed=4, start=86, ceiling=90, nation=n), side, seed=4, age=22, at_state=True, nation=n)
    c.scouted(3000)
    c.ipl.squads[c.ipl.franchises[0]][PC.ME] = 100
    c.step = PC.STEPS.index("camp")
    seen = {}
    while c.key() != "end":
        t = c.todo()
        if t["kind"] != "comp":
            c.answer({"choice": 0})
            continue
        cards, team = {}, t["team"]
        c.play(cards, matches=None)
        seen[t["comp"]] = team
        if t["comp"] in ("state", "ipl"):
            away = set(c.world.away) if t["comp"] == "state" else {p for p, r in c.world.players.items() if r["overseas"]}
            most = c.world.max_overseas if t["comp"] == "state" else 4
            assert (PC.ME in away) == (t["comp"] == "ipl")
            for x in cards.values():
                for s in x["xi"].values():
                    assert len({p["id"] for p in s} & away) <= most, (t["comp"], x["match_no"])
        c = again(c)
    assert seen["state"] == side and seen["ipl"] == c.ipl.franchises[0], seen
    assert c.totals["state"]["m"] >= 6 and c.totals["ipl"]["m"] >= 6 and c.view()["comps"]["state"] == c.world.league_label
    assert set(PC.FOR_INDIA) & set(seen) and all(seen[k] == n for k in PC.FOR_INDIA if k in seen), seen
    return f"{n}: " + ", ".join(f"{k} {v['m']}" for k, v in c.totals.items() if "|" not in k)


def longer(n: str) -> str:
    """One-day and first-class cricket in his country: every side has a team, he plays for the right one, and the parts
    of the year are as long as they said."""
    from engine import home_league as H
    side = H.sides(n)[0]
    c = PC.PlayerCareer(growth.create("A B", "fast", seed=2, start=74, ceiling=80, nation=n), side, seed=2, age=22, at_state=True, nation=n)
    for s in H.sides(n):
        assert n in ("England", "New Zealand") or H.plays_for(n, s) != s, (n, s)
    got = {}
    for k in ("oneday", "ranji"):
        c.step, c.event = PC.STEPS.index(k), None
        assert c.applies(k)
        c._open(k)
        ev, cards = c.event, {}
        fmt = PC.FORMAT[k]
        assert c.card()["side"] == H.plays_for(n, side), "the card is about the side of this part of the year"
        c.totals.setdefault("state", {})["m"] = 90                    # T20s are no experience of longer cricket
        assert c.experience(PC.ME, fmt) == growth.SCHOOL
        del c.totals["state"]
        for sp in c._args()[1]["teams"]:
            assert len(sp["squad"]) >= 11 and any(p.keeper for p in sp["squad"]), (n, sp["name"])
        while c.key() == k:
            if c.todo()["kind"] == "comp":
                c.play(cards, matches=3)
            else:
                c.answer({"choice": 0})
        h = c.history[-1]
        assert len(cards) == ev["total"] and h["team"] == H.plays_for(n, side) and h["champion"] in ev["teams"], (n, k, len(cards), ev["total"], h)
        assert h["m"] >= 1, (n, k, h)
        got[k] = h["m"]
    b = {x["name"]: x["m"] for x in c.books()}
    assert b == {"List A": got["oneday"], "First-class": got["ranji"]}, b
    if n == "England":
        assert "Division" in c.history[-1]["label"]
    return f"longer cricket: {n}, {H.plays_for(n, side)}, {got['oneday']} one-day and {got['ranji']} four-day matches"


def main() -> None:
    with ProcessPoolExecutor(4) as ex:
        for j in [ex.submit(side_names), ex.submit(one_county), ex.submit(local_sides), ex.submit(leagues_abroad), ex.submit(other_worlds), ex.submit(foreigner, "Australia"), ex.submit(foreigner, "England"), *(ex.submit(longer, n) for n in PC.home_league.HOME)]:
            print(j.result())
    print("All checks passed.")


if __name__ == "__main__":
    main()
