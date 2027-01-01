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

from engine import abroad, growth, life  # noqa: E402
from engine import player_career as PC  # noqa: E402
from engine.data import batter_only  # noqa: E402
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


def on_batting() -> str:
    """A batter who bowls badly is picked on his batting when that gets him in, and on both when they do; what he bowls
    never costs him the place a man who does not bowl would have. The other men are picked as before."""
    got = {}
    for bat, state in [(b, s) for b in range(36, 80, 6) for s in ("Hobart Hurricanes", "Perth Scorchers")]:
        c = make("bat_ar", 5, start=50, ceiling=90, age=22, at_state=True, state=state, nation="Australia")
        c.me["skills"].update({k: float(bat) for k in growth.BAT} | {k: 34.0 for k in growth.BOWL})
        c.trust = 50.0
        c.totals["state"] = {"m": 40}
        c.scouted(4000)                        # his selectors know what he is
        for fmt in PC.FORMATS:
            men = c._side_with_me(c.state, fmt)
            me = next(p for p in men if p.id == PC.ME)
            assert me.or_bat and not any(p.or_bat for p in men if p is not me)
            new = {p.id for p in c.pick(men, fmt)}
            i = men.index(me)
            alone = {p.id for p in c.pick([*men[:i], batter_only(me), *men[i + 1:]], fmt)}
            me.or_bat = False
            old = {p.id for p in c.pick(men, fmt)}
            assert new == (old if PC.ME in old or PC.ME not in alone else alone), (bat, fmt)
            got[fmt] = got.get(fmt, 0) + (PC.ME in new and PC.ME not in old)
    assert all(got.values()) and sum(got.values()) >= 4, got
    assert not make("middle", 5, at_state=True).all_round and not make("fast", 5, at_state=True).all_round
    return f"on batting: places won by it, of 16 a format: {got}"


def bench() -> str:
    """A season on the bench of a strong side: a side that would play him asks for him, and he plays there."""
    def benched():
        c = make("bat_ar", 5, start=57, ceiling=64, age=19, at_state=True, state="Sydney Sixers", nation="Australia")
        c.step, c.life["last"] = PC.STEPS.index("summer"), "before"
        c.history += [{"season": "before", "comp": k, "m": m, "of": n, "bench": n - m} for k, m, n in (("state", 1, 14), ("oneday", 0, 6), ("ranji", 0, 5))]
        return c
    c = benched()
    assert c.benched() == (1, 25) and c.on_bench()
    to, fmts = c.taker()
    assert to != c.state and len(fmts) > len(c._would_play(c.state)), (to, fmts)
    life.new_step(c, "summer")
    assert c.life["event"] == "bench_move" and to in life.view(c)["text"], c.life["event"]
    c.life["at"] = [c.year, "summer"]
    stay = again(c)
    stay.answer({"choice": 1})
    assert stay.state == "Sydney Sixers" and stay.in_state()
    life.new_step(stay, "trials")
    assert stay.life["event"] != "bench_move"                # asked once a year
    c.answer({"choice": 0})
    assert c.state == to and c.in_state() and PC.ME not in c.world.squads["Sydney Sixers"] and c.trust <= PC.NEW_TRUST
    # who is not asked: a man who played, one who was hurt or away for most of it, a boy, a man with no place, an old save
    for change in (lambda x: x.history[-3].update(m=8, bench=6), lambda x: [h.update(bench=1) for h in x.history[-3:]],
                   lambda x: x.rec.update(born=x.year - 16), lambda x: x.world.squads[x.state].pop(PC.ME), lambda x: x.life.pop("last")):
        x = benched()
        change(x)
        assert not x.on_bench(), x.benched()
    return f"bench: {to} ask for him, for {', '.join(fmts)}"


def bowlers_bar(nation: str = "West Indies") -> str:
    """A bowler gets into a side's squads about as often as a batter of his level, and is judged in each format against its
    bowlers in that format; a poor one does not get in, and one who was in goes when he is no longer good enough."""
    got, first = {}, PC.home_league.sides(nation)[0]
    for kind, level in (("middle", 58), ("fast", 58), ("fast", 36)):
        c = make(kind, 5, start=level, ceiling=level + 3, age=21, at_state=True, state=first, nation=nation)
        c.trust = 55.0
        c.scouted(3000)
        c.totals["state"] = {"m": 10}
        n = dict.fromkeys(PC.FORMATS, 0)
        for s in c.world.franchises:
            c.world.squads[c.state].pop(PC.ME, None)
            c.state = s
            for f in PC.FORMATS:
                rows = c.rows([*[p for p in c.locals(s) if p != PC.ME], PC.ME]) if f == "t20" else c.trial_rows(f)
                mine = next(r for r in rows if r["id"] == PC.ME)
                n[f] += c.best_way(rows, mine, **c._entry(mine, f))[1]
                if kind == "fast" and f != "t20":      # the same men, on the format's own scale
                    other = next(r for r in rows if r["group"] == "bowl" and r["id"] != PC.ME)
                    assert other["value"] == c.rows([other["id"]], f)[0]["value"]
        got[kind, level] = n
    sides = len(c.world.franchises)
    assert all(abs(got["fast", 58][f] - got["middle", 58][f]) <= sides * .6 for f in PC.FORMATS), got
    assert all(got["fast", 58][f] >= sides * .4 for f in PC.FORMATS), got
    assert got["fast", 36]["t20"] == got["fast", 36]["odi"] == 0 and got["fast", 36]["test"] <= sides / 2, got
    way = lambda v, **k: c.best_way([{"id": PC.ME, "name": "he", "group": "bowl", "value": v},
                                     *({"id": str(i), "name": str(i), "group": "bowl", "value": i} for i in range(10))], {"id": PC.ME, "name": "he", "group": "bowl", "value": v}, **k)[1]
    assert way(0.5, entry=0.0) and not way(5.5, entry=.65) and way(6.5, entry=.65)
    assert way(4.5, already=True, entry=.65, stay=.4) and not way(3.0, already=True, entry=.65, stay=.4)
    return f"bowlers' bar, of {sides} sides in the {nation}: {got}"


def real_sides() -> str:
    """One-day and four-day sides outside India: none has twice the men of another because two T20 sides share it, an Australian
    plays for his real state, and who plays for whom is kept."""
    out = []
    for nation, first in (("Australia", "Sydney Sixers"), ("West Indies", ""), ("Bangladesh", "")):
        names = PC.home_league.sides(nation)
        c = make("middle", 5, age=20, at_state=True, state=first if first in names else names[0], nation=nation)
        sides = {s: c.men_of(s, "odi") for s in {PC.home_league.plays_for(nation, f) for f in c.world.franchises}}
        men = [p for m in sides.values() for p in m]
        assert sorted(men) == sorted(p for f in c.world.franchises for p in c.locals(f) if p != PC.ME)      # everybody once
        n = [len(m) for m in sides.values()]
        assert max(n) <= len(men) / len(n) + 5, (nation, n)
        d = again(c)
        assert all(d.men_of(s, "test") == m for s, m in sides.items())
        was = d.flags["sides"].copy()
        d._long_sides()
        assert d.flags["sides"] == was
        d.flags.pop("sides")                   # an old save: as it was until its next season
        assert len(d.men_of(PC.home_league.plays_for(nation, d.state), "odi")) >= len(c.men_of(PC.home_league.plays_for(nation, c.state), "odi"))
        out.append(f"{nation} {min(n)}-{max(n)}")
    c = make("middle", 5, age=20, at_state=True, state="Sydney Sixers", nation="Australia", season="2017-18")
    who = {c.world.players[p]["name"]: s for s in ("New South Wales", "Queensland", "Tasmania", "Victoria", "South Australia", "Western Australia") for p in c.men_of(s, "test")}
    assert (who["SPD Smith"], who["UT Khawaja"], who["TD Paine"]) == ("New South Wales", "Queensland", "Tasmania"), who
    assert make("middle", 5, age=20, at_state=True).flags.get("sides") is None
    return f"real sides: {', '.join(out)} men a side"


def experience() -> str:
    """A man's experience is what he has played by now, not what he will have played; it grows with the years."""
    c = make("middle", 5, age=20, at_state=True, state="Sydney Sixers", nation="Australia", season="2017-18")
    cummins = next(p for p, r in c.world.players.items() if r["name"] == "PJ Cummins")
    now = {f: c.matches_of(cummins, f) for f in PC.FORMATS}
    whole = {f: PC.rated_player(f, cummins).caps for f in PC.FORMATS}
    assert all(0 < now[f] < whole[f] for f in now), (now, whole)
    row = next(r for r in c.rows([cummins, PC.ME]) if r["id"] == cummins)
    assert row["p"].caps == now["t20"]
    c.step = PC.STEPS.index("state")
    c._open("state")
    squad = next(s for s in c._args()[1]["teams"] if any(p.id == cummins for p in s["squad"]))["squad"]
    assert next(p for p in squad if p.id == cummins).caps == now["t20"]
    rec = {**c.world.players[cummins], "made_up": True, "joined": c.year - 3}       # a made-up man copied from him
    c.world.players["copy"] = {**rec, "id": "copy"}
    assert c.matches_of("copy") == growth.SCHOOL + 3 * PC.SEASON["t20"] and c.experience("copy", "odi") == growth.SCHOOL
    return f"experience: Cummins in 2017 {now}, in the end {whole}"


def overseas_limit() -> str:
    """The selection card keeps to the league's limit on overseas men, as the matches do."""
    c = make("middle", 5, start=60, ceiling=70, age=22, at_state=True, state="Sydney Sixers", nation="Australia", season="2017-18")
    men = c._side_with_me(c.state, "t20")
    most = c._limit(c.state, men)
    assert most == c.world.max_overseas and sum(p.overseas for p in men) > most
    assert sum(p.overseas for p in c.pick(men, "t20", most)) <= most
    return "overseas limit: kept on the card"


def money() -> str:
    """Money is shown in the currency of his country; what it is worth is the same everywhere."""
    from engine.currency import CURRENCY, cash
    assert set(CURRENCY) == {"India", *PC.home_league.HOME}
    assert (cash(25), cash(.2), cash(633), cash(0)) == ("₹25 lakh", "₹20,000", "₹6.33 crore", "₹0")
    assert (cash(25, "Australia"), cash(633, "England"), cash(25, "Pakistan"), cash(4, "West Indies")) == ("A$43,900", "£565,000", "PKR 80.6 lakh", "US$4,600")
    for nation in PC.home_league.HOME:
        c = make("bat_ar", 5, age=20, at_state=True, state=PC.home_league.sides(nation)[0], nation=nation)
        sign = CURRENCY[nation][0]
        assert c.view()["currency"]["sign"] == sign
        for e in life.EVENTS:
            if e["id"] in ("kit", "sponsor", "league_offer"):
                words = json.dumps([[*o[:2], o[3]] for o in e["options"](c)], ensure_ascii=False)
                assert sign in words and "₹" not in words, words
        assert c.life["coach"] not in life.COACHES and c.life["captain"] not in life.CAPTAINS
    return f"money: {len(CURRENCY)} currencies"


def main() -> None:
    with ProcessPoolExecutor(4) as ex:
        for j in [ex.submit(on_batting), ex.submit(bench), *map(ex.submit, (bowlers_bar, real_sides, experience, overseas_limit, money)), ex.submit(side_names), ex.submit(one_county), ex.submit(local_sides), ex.submit(leagues_abroad), ex.submit(other_worlds), ex.submit(foreigner, "Australia"), ex.submit(foreigner, "England"), *(ex.submit(longer, n) for n in PC.home_league.HOME)]:
            print(j.result())
    print("All checks passed.")


if __name__ == "__main__":
    main()
