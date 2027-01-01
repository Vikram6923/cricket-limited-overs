"""A career as one player (engine/player_career.py): a season stopped after every match and loaded again is the season
played in one go, he is picked on what he is believed to be, a good man climbs and a poor one does not, the world's
books stay in order, and the web routes play, simulate and keep his matches.

    python tests/test_player_career.py"""
from __future__ import annotations

import copy
import json
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engine import growth  # noqa: E402
from engine import player_career as PC  # noqa: E402


def make(kind="fast", seed=5, **kw):
    age, at, season = kw.pop("age", 16), kw.pop("at_state", False), kw.pop("season", None)
    nation, state = kw.pop("nation", "India"), kw.pop("state", "Kerala")
    return PC.PlayerCareer(growth.create("Arjun Test", kind, seed=seed, nation=nation, **kw), state, season=season, seed=seed, age=age, at_state=at, nation=nation)


def again(c):
    return PC.PlayerCareer.from_json(json.loads(json.dumps(c.to_json())))


def to_matches(c):
    """Trains and decides (the first answer) until there is a match to play."""
    while c.todo()["kind"] != "comp":
        c.answer({"choice": 0})
    return c


def resume() -> str:
    """Stopped and loaded after every match = played in one go; a card kept without its career is counted once."""
    a = to_matches(make())
    a.play({}, matches=None)
    b, cards, n, over = to_matches(make()), {}, 0, False
    while not over:
        b, cards = again(b), {int(k): v for k, v in json.loads(json.dumps(cards)).items()}
        if n == 2:                             # the program stopped after the card was written, before the career was
            before = again(b)
            b.play(cards)
            b = before
            n += 1
            continue
        over = b.play(cards)
        n += 1
    assert a.log == b.log and len(a.log) >= 7, (len(a.log), len(b.log))
    assert a.totals == b.totals and a.key() == b.key() == "district_od"
    t = a.totals["district"]
    assert t["m"] == len(a.log) and t["won"] == sum(r["won"] for r in a.log), t
    days = [r["no"] for r in a.log]
    assert max(y - x for x, y in zip(days, days[1:])) <= 12, days      # his matches are spread over the league
    return f"resume: {n} stops, the same {len(a.log)} matches"


def untouched() -> None:
    """The real league seasons are read once and shared by every career (auction.league_data): none may change them."""
    from engine import auction
    assert auction.league_data() == json.loads((auction.DATA / "league_seasons.json").read_text(encoding="utf-8"))


def seasons(task) -> tuple:
    """Two seasons from the state squad of a man of this level."""
    lvl, seed = task
    c = make("middle", seed, start=lvl, ceiling=95 if lvl > 60 else 30, age=20, at_state=True)
    benched, start = 0, c.world.year
    while c.world.year < start + 2:
        t = c.todo()
        assert t["kind"] in ("train", "info", "comp", "event"), t
        if t["kind"] != "comp":
            c.answer({"effort": "normal", "choice": 0})
            continue
        c.play({}, matches=None)
        benched += sum(h["of"] - h["m"] for h in c.history[-1:])
        c = again(c)
        json.dumps(c.view())
    w = c.world
    for s in list(w.squads) :                  # nobody is in two states, and he is still in the world
        assert len(w.squads[s]) >= 11, (s, len(w.squads[s]))
    where = [s for s in w.squads if PC.ME in w.squads[s]]
    assert len(where) <= 1 and w.players[PC.ME]["retired"] is None
    assert len(w.history) == 2 and len(c.ipl.history) == 2
    in_ipl = [t for t in c.ipl.franchises if PC.ME in c.ipl.squads[t]]
    assert len(in_ipl) <= 1
    untouched()
    return lvl, seed, len(where), len(in_ipl), benched, sum(c.totals.get(k, {}).get("m", 0) for k in ("state", "ipl")), "ipl" in c.flags


def prices(k: int) -> tuple:
    """What teams pay for a real uncapped player and for the created one when they believe exactly the same of both
    (his twin), over a dozen auctions: (his name, average price, the twin's, was the twin's lot kept)."""
    c = make("middle", 1, start=60, age=22, at_state=True, season="2025-26")     # the real newcomers of IPL 2027 are for sale
    w, ip = c.world, c.ipl
    ip.phase = "advance"
    ip.advance(w._noticed())
    ip.free[PC.ME] = 0
    ids = [p for p in ip.free if p != PC.ME and not w.players[p]["overseas"] and not ip.capped(p)]
    seen = ip.seen_player
    real = sorted(ids, key=lambda p: -c.value(seen(p)))[k]
    twin = copy.copy(seen(real))
    twin.id, twin.name = PC.ME, "Twin"
    ip.seen_player = lambda pid, *a, **kw: twin if pid == PC.ME else seen(pid, *a, **kw)
    w.players[PC.ME]["born"] = w.players[real]["born"]
    got = [ip.auction(seed=s, watch=PC.ME) for s in range(12)]
    untouched()
    return (w.players[real]["name"], sum(a.lots[real].price or 0 for a in got) / 12, sum(a.lots[PC.ME].price or 0 for a in got) / 12,
            all(a.watched for a in got))


def one_day() -> str:
    """One-day cricket: a man is himself in it (a real one-day record where there is one), what is thought of him goes
    with him, and a very good man plays the state trophy, India's series and is counted apart from T20."""
    from engine.belief import level
    from engine.data import player, ratings
    c = make("opener", 3, start=88, ceiling=95, age=22, at_state=True)
    w = c.world
    c.rec["obs"] = {"bat": [4000, 5600, 4000 * 1.3, 90, 180, 1400, 1500, 500, 400, 250, 180, 7000]}      # they have seen it all
    known = next(p for p, r in w.players.items() if r["src"] in ratings("odi")["players"] and p != PC.ME)
    p, src = c.in_format(known), player("odi", w.players[known]["src"])
    f = w.factors(known)["bat"]["runs"]
    assert abs(p.bat["middle"]["runs"] - src.bat["middle"]["runs"] * f) < 1e-9
    a = level(w.engine_player(known), "bat")["runs"], level(w.seen_player(known), "bat")["runs"]
    b = level(c.in_format(known), "bat")["runs"], level(c.in_format(known, "odi", True), "bat")["runs"]
    assert abs(a[1] / a[0] - b[1] / b[0]) < 1e-6, (a, b)
    guess = next(p for p in w.squads[c.state] if p != PC.ME and w.players[p]["src"] not in ratings("odi")["players"])
    assert c.in_format(guess).estimated_from == "t20"
    for n, ids in PC.pathway.odi_squads().items():
        assert len(ids) >= 14 and any(player("odi", i).keeper for i in ids), n
    squad = c.india("odi")
    assert len({r["id"] for r in squad}) == 15 and any(r["group"] == "wk" for r in squad)
    cup = (c.year + 1) % 4 == 3                      # a World Cup in his first winter
    while c.key() != "spring":
        c.answer({"choice": 0}) if c.todo()["kind"] != "comp" else c.play({}, matches=None)
    overs = max(b[2] for r in c.log if PC.FORMAT.get(r["c"]) == "odi" for b in r["bowl"] or [[0, 0, 0]])
    m = {k: c.totals.get(k, {}).get("m", 0) for k in PC.FORMAT}
    assert m["oneday"] + m["odis"] >= 4 and overs <= 60 and any(x[1] > 40 for r in c.log if PC.FORMAT.get(r["c"]) == "odi" for x in r["bat"]), (m, overs)
    comps = {h["comp"] for h in c.history}
    assert "odis" in comps and c.picked["india_odi"] and ("odiwc" in comps) == (cup and PC.ME in c.picked["india_odi"]), comps
    return f"one-day: {m['oneday']} state matches, {m['odis']} for India"


def long_game() -> str:
    """The Ranji Trophy and India's Tests: a man is himself in them, plays both innings, stops after every match, and is
    marked on the scale of the other formats."""
    from engine.data import player, ratings
    c = make("opener", 3, start=95, ceiling=97, age=22, at_state=True)
    w = c.world
    c.rec["obs"] = {"bat": [4000, 5600, 4000 * 1.3, 90, 180, 1400, 1500, 500, 400, 250, 180, 7000]}
    known = next(p for p, r in w.players.items() if r["src"] in ratings("test")["players"] and p != PC.ME)
    p, src = c.in_format(known, "test"), player("test", w.players[known]["src"])
    assert abs(p.bat["all"]["runs"] - src.bat["all"]["runs"] * w.factors(known)["bat"]["runs"]) < 1e-9
    for n, ids in PC.pathway.test_squads().items():
        assert len(ids) == 15 and any(player("test", i).keeper for i in ids), n
    flags, team, mine = dict(c.flags), c.team, c.world.squads[c.state].pop(PC.ME, None)      # only the four-day side has him
    c.team, c.flags["place"] = (lambda: None), {"odi": None, "test": "state"}
    looked = {f: PC.ME in {r["id"] for r in c.indians(f)} for f in PC.FORMATS}
    c.flags["place"] = {"odi": "u23", "test": None}
    none = [f for f in PC.FORMATS if PC.ME in {r["id"] for r in c.indians(f)}]
    c.flags, c.team = flags, team
    if mine is not None:
        c.world.squads[c.state][PC.ME] = mine
    assert looked == {"t20": False, "odi": False, "test": True} and not none, (looked, none)
    squad = c.india("test")
    assert len({r["id"] for r in squad}) == 15 and sum(r["group"] == "bowl" for r in squad) >= 4
    c.totals["ipl"] = {"m": 80}                     # selectors count experience: he has some
    c.step = PC.STEPS.index("tour4")                # straight to them: the rest of the year is tested elsewhere
    c.event = None
    stops = 0
    while c.key() != "spring":
        t = c.todo()
        if t["kind"] != "comp":
            c.answer({"choice": 0})
        elif t["comp"] in ("ranji", "tests"):
            cards, done = {}, False
            while not done:
                done = c.play(cards)
                stops += 1
                if not done and t["comp"] == "ranji":
                    assert {"drawn", "nrr"} <= set(c.event["table"][0]) and len(c.event["table"]) == PC.RANJI
        else:
            c.play({}, matches=None)
    long = [r for r in c.log if r["c"] in ("ranji", "tests")]
    m = {k: c.totals.get(k, {}).get("m", 0) for k in ("ranji", "tests")}
    assert m["ranji"] >= 3 and m["tests"] >= 1 and stops >= 5 and any(len(r["bat"]) == 2 for r in long), (m, stops)
    assert all(-25 <= r["mark"] <= 40 for r in long) and sum(abs(r["mark"]) == 40 for r in long) <= len(long) / 2
    assert any(x[1] > 120 for r in long for x in r["bat"]) and c.picked["india_test"]
    return f"long game: {m['ranji']} Ranji matches, {m['tests']} Tests, {c.totals['ranji']['runs']} runs"


def red_ball(_=None) -> str:
    """How much he bowls in Tests and four-day matches follows his bowling, and a good one is a main bowler. Only he, and
    only there: T20s, one-dayers, other made-up men and a made player's ordinary matches are as they were."""
    from engine import growth
    from engine.test_captain import bowling_value, group

    def at(kind, skill, fmt="test"):
        c = make(kind)
        for s in growth.BOWL:
            c.me["skills"][s] = skill
        return c, c.in_format(PC.ME, fmt)

    rows = [at("bat_ar", s)[1] for s in (40, 50, 60, 70, 80, 90, 97)]
    overs = [p.bowl_overs_per_match for p in rows]
    assert overs == sorted(overs) and abs(overs[1] - 11) < 0.5 and 20 <= overs[-2] <= 25, overs
    assert group(rows[1]) == "part" and group(rows[-2]) == rows[-2].bowl_type, [group(p) for p in rows]
    assert rows[1].bowl_pull == 1 and rows[-2].bowl_pull == growth.RED_PULL["bat_ar"]
    for kind in growth.TYPES:
        c, best = at(kind, 90)
        r = c.world.players[PC.ME]
        plain = growth.engine_player(c.me, "test", c.world.age(PC.ME), r["form"])
        if not growth.TYPES[kind].get("bowls"):
            assert best.bowl_overs_per_match == plain.bowl_overs_per_match and best.bowl_role == plain.bowl_role, kind
            continue
        assert plain.bowl_overs_per_match < best.bowl_overs_per_match <= growth.RED_MOST[best.bowl_type], kind
        assert bowling_value(best) == bowling_value(plain), kind                  # as good as he was, only used more
        for fmt in ("t20", "odi"):
            p, q = c.in_format(PC.ME, fmt), growth.engine_player(c.me, fmt)
            assert (p.bowl_overs_per_match, p.bowl_role) == (q.bowl_overs_per_match, q.bowl_role), (kind, fmt)
    c, _p = at("bat_ar", 90)
    plain = growth.engine_player(c.me, "test")
    assert round(plain.bowl_overs_per_match, 6) == 11 and group(plain) == "part"   # what ordinary matches use
    twin = "x-twin"
    c.world.players[twin] = {**c.world.players[PC.ME], "made": c.me}
    p = c.in_format(twin, "test")
    assert (p.bowl_overs_per_match, p.bowl_role, p.bowl_pull) == (plain.bowl_overs_per_match, plain.bowl_role, 1)
    p = again(c).in_format(PC.ME, "test")                                          # nothing of it is in the save
    assert p.bowl_overs_per_match == c.in_format(PC.ME, "test").bowl_overs_per_match
    return "red ball: a batting all-rounder's overs " + ", ".join(f"{x:.0f}" for x in overs)


def every_format(_=None) -> str:
    """A boy of 16 plays all three formats: local, then Under-19 and Under-23 where he is picked; the state picks each
    format by itself; his figures add up; the rest of the year is news; a career saved before all this goes on."""
    c = make("opener", 8, start=34, ceiling=60)
    seen, trials = {}, []
    while c.age < 18:
        t = c.todo()
        if t["kind"] == "comp":
            k, cards, over = t["comp"], {}, False
            if k == "district_long" and c.age == 16:       # match by match, loaded again each time
                while not over:
                    over = (c := again(c)).play(cards)
            else:
                c.play(cards, matches=None)
            h = c.history[-1]
            assert len(cards) == t["total"], (k, len(cards), t["total"])
            if h["team"]:
                seen.setdefault(k, []).append((h["m"], h["of"], cards))
            else:
                assert any(h["label"] in n["text"] for n in c.news[-3:]), "one line of news"
            continue
        if t["kind"] == "info":
            assert t["step"] != "auction" or c.eligible() or c.team(), "nothing for him there yet"
            if t["step"] == "trials":
                trials.append(t["report"]["places"])
        json.dumps(c.view())
        c.answer({"choice": 0})
    assert {"district", "district_od", "district_long", "u19_od", "u19_long"} <= set(seen), set(seen)
    long = [x for _, _, cards in seen["district_long"] for x in cards.values()]
    assert all(x["scheduled_days"] == 2 and all(len(i["overs"]) <= PC.FIRST_OVERS for i in x["innings"][:2]) for x in long)
    assert sum(bool(x["result"].get("winner")) for x in long) >= 0.6 * len(long), "a two-day match is won on first innings, unless it rains"
    assert all(m == of >= 4 for m, of, _ in seen["district_od"]) and trials and all(len(p) == 3 for p in trials)
    b = {x["name"]: x for x in c.books()}
    assert set(b) == {"Local and youth"} and b["Local and youth"]["m"] == sum(v["m"] for k, v in c.totals.items() if "|" not in k)
    # his results in a format move him in its queue, and only there
    log, c.log = c.log, [{**r, "mark": 12.0 if PC.FORMAT.get(r["c"]) == "test" else -4.0} for r in c.log]
    up = c.level_in("test"), c.level_in("odi")
    c.log = [{**r, "mark": 0.0} for r in log]
    flat = c.level_in("test"), c.level_in("odi")
    c.log = log
    assert flat[0] + 2 < up[0] <= flat[0] + PC.RECORD_MAX + .1 and up[1] < flat[1], (up, flat)
    # a man may be wanted for four days and not for T20, and the state's sides are picked so
    c.flags["place"] = {"odi": None, "test": "state"}
    assert not c.in_state() and c.any_state() and PC.ME in c.squad_of(c.state, "test") and PC.ME not in c.squad_of(c.state, "odi")
    assert c.applies("ranji") and not c.applies("oneday") and not c.applies("district_long")
    # saved as version 1, at the auction
    old = json.loads(json.dumps(make().to_json()))
    old.update(version=1, step=PC.STEPS_1.index("auction"))
    d = PC.PlayerCareer.from_json(old)
    assert d.key() == "auction" and not d.applies("district_long") and d.version == PC.VERSION
    d.flags["formats_from"] -= 1
    assert d.applies("district_long")
    return "every format: " + ", ".join(f"{k} {sum(x[0] for x in v)}" for k, v in seen.items())


def three_ways(_=None) -> str:
    """An all-rounder may win a place as a batter or a bowler alone: at the trials and as India's cover."""
    from types import SimpleNamespace as P
    c = make("bat_ar", 8, start=62, age=22, at_state=True)
    row = lambda i, g, bat, bowl, overs=0.0, kind="pace", v=None: {"id": i, "name": i, "group": g, "parts": (bat, bowl), "value": bat + bowl if v is None else v,
                                                                  "p": P(id=i, bowl_overs_per_match=overs, bowl_type=kind if overs else None)}
    him = row(PC.ME, "ar", 3.0, -6.0, 2.0)                       # a fine batter whose bowling hides it
    others = [row("a1", "ar", 1, 1, 2), row("a2", "ar", 2, 2, 2), *(row(f"b{i}", "bat", i, 0) for i in range(4)), *(row(f"w{i}", "bowl", -3, i, 4) for i in range(4))]
    way, ok = c.best_way([him, *others], him)
    assert ok and way["group"] == "bat" and way["at"] == 0 and way["value"] == 3.0, way
    assert {w["group"]: w["at"] + 1 for w in c.ways([him, *others], him)} == {"ar": 3, "bat": 1, "bowl": 5}
    assert next(w for w in c.ways([him, *others], him) if w["group"] == "bowl")["value"] == -12, "judged as if he bowled as much as they do"
    poor = row(PC.ME, "ar", 0.5, -6.0, 2.0)
    assert not c.good_enough([poor, *others], poor)
    fair = row(PC.ME, "ar", 0.5, -6.0, 2.0)                      # better than the weakest batter: enough to stay one, not to become one
    assert not c.best_way([fair, *others], fair, True)[1] and c.best_way([fair, *others], fair, True, held="bat")[1]
    batter = row(PC.ME, "bat", 3.0, 0)
    assert [w["group"] for w in c.ways([batter, *others], batter)] == ["bat"], "a batter stands in one queue"
    # India's cover: the XI is given; he is the best batter left, then the best fast bowler left, then neither
    xi = [row("k", "wk", 5, 0), *(row(f"x{i}", "bat", 9, 0) for i in range(6)), *(row(f"y{i}", "bowl", 0, 9, 4) for i in range(4))]
    left = [row("k2", "wk", 1, 0), row("b", "bat", 2, 0), row("f", "bowl", 0, 2, 4), row("s", "bowl", 0, 1, 4, "spin")]
    c.pick = lambda men, fmt=PC.FMT: [r["p"] for r in xi]
    for me, want in ((him, "bat"), (row(PC.ME, "ar", -5, 1.5, 2.0), "bowl"), (poor, None), (row(PC.ME, "ar", -5, 1.5, 2.0, "spin"), "bowl")):
        squad = c.india(PC.FMT, sorted([*xi, *left, me], key=lambda r: -r["value"]))
        got = next((r for r in squad if r["id"] == PC.ME), None)
        assert len({r["id"] for r in squad}) == 15 and (got and got["as"]) == want and (not got or got["group"] == "ar"), (want, got)
        assert me["p"].bowl_type != "spin" or "f" in {r["id"] for r in squad}, "a spinner does not take the fast bowler's place"
    del c.pick
    # the trials say where he stands in each queue
    t = c._trials()
    assert all(p["group"] and len(p["ways"]) >= 1 for p in t["places"]), t
    json.dumps(c.view())
    return "three ways: an all-rounder gets in on his batting or his bowling alone"


def selection(_=None) -> str:
    """How near he is to his country's side is shown all year and is what the selectors do; the squads are named on a day of
    their own; a draw is no defeat for a captain; a man who has just moved is safe at his first trials."""
    from types import SimpleNamespace
    c = make("bat_ar", 8, start=62, age=22, at_state=True)
    card = c.india_card()
    assert [r["fmt"] for r in card["rows"]] == ["T20", "ODI", "Test"] and all(r["looked"] for r in card["rows"]), card
    json.dumps(c.view())
    for f in PC.FORMATS:
        q, names = c.india_queue(f), [r["id"] for r in c.india(f)]
        rows = c.all_indians(f)
        ways = {PC.ROLE_WORDS[w["group"]]: w for w in c.ways(rows, next(x for x in rows if x["id"] == PC.ME))}
        assert set(ways) == {"all-rounders", "batters", "bowlers"} == {q["group"], *(w["group"] for w in q["ways"])}, q
        assert all(ways[w["group"]]["at"] + 1 == w["rank"] and len(ways[w["group"]]["men"]) == w["of"] for w in (q, *q["ways"])) and q["in"] == (PC.ME in names) and len(set(names)) == 15, q
        assert all(a["gap"] >= 0 for a in q["ahead"]), q
    boy = make("bat_ar", 8)
    assert boy.india_card() is None and not any(k in boy.steps() for k in PC.PICKS) and not any(boy.applies(k) for k in PC.PICKS)
    # the day: one for each format, before the matches, with the squad that then plays; reading it changes nothing else
    for k, first in PC.PICKS.items():
        d = again(c)
        d.step, d.life["event"] = PC.STEPS.index(k), None
        if d.applies(k):
            r, life = d.todo()["report"], copy.deepcopy(d.life)
            fmt = PC.FORMAT.get(first, PC.FMT)
            ids = d.picked[d._india_key(fmt)]
            assert [m["me"] for m in r["squad"]] == [i == PC.ME for i in ids] and r["in"] == (PC.ME in ids) == d._select(PC.CUP_OF[k]), r
            assert sum(m["xi"] for m in r["squad"]) == 11 and d.life == life and again(d).todo()["report"] == r
            if not r["in"]:
                assert any(n["text"].startswith("Not in India's") for n in d.news)
    assert c.applies("pick_odi") and not c.applies("pick_t20"), "a good all-rounder is on the list, and it is the winter of the ODI World Cup"
    # saved before there were such days
    old = {**json.loads(json.dumps(c.to_json())), "version": 2, "step": PC.STEPS_2.index("series")}
    assert PC.PlayerCareer.from_json(old).key() == "series"
    # the captain's trust
    got = {}
    for winner in ("Kerala", "Goa", None):
        d = again(c)
        d.life["leads"], d.trust = ["state"], 50.0
        d.event = {"comp": "ranji", "team": "Kerala", "seen": [], "mine": [], "next": None}
        real, PC.his_match = PC.his_match, lambda *_: {"bat": [], "bowl": [], "catches": 0}
        try:
            d._after({"match_no": 1, "xi": {"Kerala": [{"id": PC.ME}]}, "result": {"winner": winner, "text": ""}, "teams": ["Kerala", "Goa"], "stage": "League"},
                     SimpleNamespace(told=[]))
        except KeyError as e:
            raise AssertionError(f"the card needs {e}") from e
        finally:
            PC.his_match = real
        got[winner] = d.log[-1]["trust"]
    assert got["Kerala"] == 2 and got["Goa"] == -1.8 and got[None] == 0, got
    # he moves: a poor man keeps his place once, and once only
    d = make("bat_ar", 8, start=30, age=22, at_state=True)
    d.move("Goa")
    assert d.in_state() and d.place("odi") == "state"
    first = d._trials()
    assert first["in"] and all(p["place"] == "state" for p in first["places"]) and "just joined" in first["text"], first
    second = d._trials()
    assert not second["in"] and not d.in_state(), second
    p = second["places"][0]
    assert p["bar"]["gap"] > 0 and p["bar"]["name"] and "bar" not in first["places"][0], p
    return f"selection: shown as it is done; trust of a captain {got}; safe at his first trials after a move"


def difficulty(_=None) -> str:
    """The realistic career is the one of before; an easier one starts higher and can become more; it is kept in a save."""
    old = growth.create("Arjun Test", "fast", seed=5)
    assert old == growth.create("Arjun Test", "fast", seed=5, difficulty="real") and "difficulty" not in old
    lvl, top = {}, {}
    for d in growth.DIFFICULTY:
        men = [growth.create("A B", "middle", seed=s, difficulty=d) for s in range(400)]
        lvl[d], top[d] = growth.overall(men[0]), sorted(m["ceiling"] for m in men)
    assert lvl["real"] < lvl["easy"] < lvl["star"] < 50, lvl          # still a boy of 16 in a local side
    assert all(top["real"][q] < top["easy"][q] < top["star"][q] for q in (40, 200)), "more in him, for the unlucky too"
    c = again(make("middle", 3, difficulty="star"))
    assert c.view()["difficulty"] == "star" and make("middle", 3).view()["difficulty"] == "real"
    try:
        growth.create("A B", "middle", difficulty="nonsense")
    except ValueError:
        pass
    else:
        raise AssertionError("an unknown difficulty")
    return f"difficulty: level at 16 {({k: round(v) for k, v in lvl.items()})}, middle limit {({k: round(v[200]) for k, v in top.items()})}"


def web() -> str:
    import web_ui
    web_ui.LOCAL.root = Path(tempfile.mkdtemp())
    c = web_ui.app.test_client()
    post = lambda u, b: (lambda r: (r.status_code, r.get_json()))(c.post(u, json=b))
    assert post("/api/pc/new", {"name": "", "type": "opener", "state": "Kerala"})[0] == 400
    assert post("/api/pc/new", {"name": "Arjun Test", "type": "opener", "state": "Nowhere"})[0] == 400
    assert post("/api/pc/new", {"name": "Arjun Test", "type": "opener", "state": "Kerala", "difficulty": "nonsense"})[0] == 400
    code, e = post("/api/pc/new", {"name": "Arjun Test", "type": "opener", "state": "Kerala", "seed": "8", "difficulty": "easy"})
    assert code == 200 and e["state"]["difficulty"] == "easy", e
    assert post("/api/pc/delete", {"id": e["id"]})[0] == 200
    code, d = post("/api/pc/new", {"name": "Arjun Test", "type": "opener", "state": "Kerala", "seed": "8", "points": {"power": 5}, "skip": True})
    assert code == 200 and d["state"]["age"] == 16, d           # no skipping before a career has got there
    code, f = post("/api/pc/new", {"name": "Sam Test", "type": "fast", "nation": "Australia", "state": "Perth Scorchers"})
    assert code == 200 and f["state"]["nation"] == "Australia" and f["state"]["look"]["face"].endswith("@Australia"), f
    assert post("/api/pc/new", {"name": "Sam Test", "type": "fast", "nation": "Australia", "state": "Kerala"})[0] == 400
    assert post("/api/pc/delete", {"id": f["id"]})[0] == 200
    pid = d["id"]
    decided = 0
    def decide(d):                              # answers the decisions that come up
        nonlocal decided
        while d["state"]["todo"]["kind"] == "event":
            assert post("/api/pc/answer", {"id": pid, "choice": 99})[0] == 400
            code, d = post("/api/pc/answer", {"id": pid, "choice": 0})
            assert code == 200 and d["did"]["said"], d
            decided += 1
        return d
    decide(d)
    assert post("/api/pc/staff", {"id": pid, "who": "coach"})[0] == 400       # no money yet
    assert post("/api/pc/play", {"id": pid, "how": "sim"})[0] == 400          # training comes first
    assert post("/api/pc/answer", {"id": pid, "focus": "nonsense"})[0] == 400
    code, d = post("/api/pc/answer", {"id": pid, "focus": "power", "effort": "hard"})
    assert code == 200, d
    assert decide(d)["state"]["todo"]["next"]["opp"], d
    asked, t0 = {}, time.time()
    for how in ("play", "sim", "rest"):
        assert post("/api/pc/play", {"id": pid, "how": how})[0] == 200
        asked[how] = 0
        while True:
            s = c.get("/api/status").get_json()
            if s["status"] != "running":
                break
            assert time.time() - t0 < 90, "too long"
            q = (s.get("captain") or {}).get("pending")
            if q:
                asked[how] += 1
                assert q["kind"] == "ball" and q["you"]["id"] == PC.ME
                post("/api/decide", {"id": q["id"], "choice": None})
            else:
                time.sleep(0.01)
        assert s["status"] == "done" and s["player_career"] == pid, s
        d = c.get("/api/pc?id=" + pid).get_json()["state"]
        if how == "play":
            assert len(d["log"]) == 1 and d["todo"]["step"] == "district"
    assert asked["play"] and not asked["sim"] and not asked["rest"], asked
    assert d["todo"]["step"] == "district_od" and len(d["log"]) >= 7
    r = c.get(f"/api/pc/card?id={pid}&comp=district&no={d['log'][0]['no']}").get_json()
    assert "Arjun Test" in json.dumps(r["card"]["xi"])
    # the best players of the competition that is over are kept, and worked out again from its matches if they are not
    aw = c.get(f"/api/pc/awards?id={pid}").get_json()["awards"]
    assert len(aw) == 1 and aw[0]["comp"] == "district" and aw[0]["m"], aw
    best = c.get(f"/api/pc/awards?id={pid}&n={aw[0]['n']}").get_json()
    assert best["mvp"]["official"][0]["rank"] == 1 and any(r["id"] == PC.ME for r in best["mvp"]["balanced"]), best["mvp"]
    for f in web_ui.LOCAL.root.rglob("awards/*.gz"):
        f.unlink()
    assert c.get(f"/api/pc/awards?id={pid}").get_json()["awards"] == aw
    assert c.get(f"/api/pc/awards?id={pid}&n={aw[0]['n']}").get_json() == best
    assert c.get(f"/api/pc/awards?id={pid}&n=99").status_code == 404 and c.get(f"/api/pc/awards?id={pid}&n=x").status_code == 404
    # his own scorecards stay when the next competition is on, this season and the one after it; the other matches go
    got = {r["no"] for r in d["log"] if r["c"] == "district"}
    cards = next(web_ui.LOCAL.root.rglob("cards/*-district"))
    assert len(list(cards.glob("*.gz"))) > len(got)
    assert post("/api/pc/play", {"id": pid, "how": "sim"})[0] == 200
    while c.get("/api/status").get_json()["status"] == "running":
        assert time.time() - t0 < 120, "too long"
        time.sleep(0.05)
    assert {int(f.name[:4]) for f in cards.glob("*.gz")} == got
    for no in got:
        assert "Arjun Test" in json.dumps(c.get(f"/api/pc/card?id={pid}&comp=district&no={no}&season={d['season']}").get_json()["card"]["xi"])
    assert len(c.get(f"/api/pc/awards?id={pid}").get_json()["awards"]) == 1
    from server import player_career as S
    him = S.load_player(pid, web_ui.LOCAL)
    for later, kept in ((1, True), (2, False)):
        him.world.year += 1
        S._tidy(him, cards.parent / "now")
        assert cards.exists() == kept, later
    assert [x["id"] for x in c.get("/api/pc").get_json()["careers"]] == [pid]
    assert not c.get("/api/careers").get_json()                  # the league careers do not list it
    assert c.get("/api/pc?id=../x").status_code == 404
    assert post("/api/pc/delete", {"id": pid})[1]["careers"] == []
    untouched()
    return f"web: {asked['play']} balls asked in the match he played"


def place() -> str:
    """He bats where his batting puts him, from No. 3 down; a poor one, a finisher and everybody else where they usually do. His
    place in the order is no part of how he is picked."""
    from engine import captain, test_captain
    from engine.data import baseline, player
    from engine.selection import value_parts
    out = []
    for fmt, order in (("t20", captain.batting_order), ("odi", captain.batting_order), ("test", test_captain.batting_order)):
        base = baseline(fmt, {"t20": "t20i_full", "odi": "odi", "test": "test"}[fmt], 2024)
        others = [player(fmt, pid) for pid in ("740742ef", "b17e2f24", "4a8a2e3b", "919a3be2", "ba607b88", "dbe50b21", "fe93fd9d", "2e171977", "462411b3", "495d42a5")]
        for skill, want in ((95, 3), (30, None)):
            rec = growth.create("Arjun Test", "bat_ar", seed=5)
            rec["skills"] = {k: float(skill) for k in rec["skills"]}
            me = growth.engine_player(rec, fmt)
            side = [*others, me]
            usual = order(side)
            was = value_parts(me, fmt, base) if fmt != "test" else None
            me.climbs = (fmt, base)
            got = order(side)
            assert [p for p in got if p is not me] == [p for p in usual if p is not me], fmt
            assert got.index(me) + 1 == (want or usual.index(me) + 1) and usual.index(me) + 1 > 3, (fmt, skill, got.index(me) + 1)
            assert was is None or was == value_parts(me, fmt, base)
        out.append(f"{fmt} {usual.index(me) + 1} to 3")
    for kind in ("bat_ar", "finisher"):
        c = to_matches(make(kind))
        c._args()
        assert c._live and all(bool(p.climbs) == (kind == "bat_ar") for p in c._live), kind
    return "place in the order of a very good batter: " + ", ".join(out)


def small_things() -> str:
    """A first hundred is not a first fifty as well, a captain keeps his IPL side when it is renamed, and from 30 only what
    still does something in training is offered."""
    def row(r):
        return {"c": "odis", "s": "2026-27", "won": True, "pom": False, "ct": 0, "opp": "England", "team": "India", "bat": [[r, 90, 1, 4, 1]], "bowl": []}
    c = make("opener")
    said = lambda: [n["text"] for n in c.news if "first" in n["text"]]
    for r in (119, 56):
        c._count(row(r))
    assert len(said()) == 1 and "first hundred" in said()[0], said()
    c = make("opener")
    for r in (56, 119):
        c._count(row(r))
    assert ["fifty" in t for t in said()] == [True, False], said()
    c.life.update(leads=["ipl"], lead_team="Kings XI Punjab")
    c.trust = 80.0
    c.team = lambda: "Punjab Kings"
    c._leads_check()
    assert c.life["leads"] == ["ipl"] and c.life["lead_team"] == "Punjab Kings"
    c.team = lambda: "Mumbai Indians"
    c._leads_check()
    assert not c.life["leads"]
    del c.team
    young = {f["id"] for f in c.view()["training"]["focus"]}
    old = {f["id"] for f in make("opener", age=31, at_state=True).view()["training"]["focus"]}
    assert "power" in young and old == {"all", "fitness"}, (young, old)
    return "a first hundred, a renamed side, training at 31"


def main() -> None:
    with ProcessPoolExecutor(5) as ex:
        jobs = [ex.submit(resume), ex.submit(web), ex.submit(one_day), ex.submit(long_game), ex.submit(red_ball), ex.submit(every_format), ex.submit(selection), ex.submit(three_ways),
                ex.submit(difficulty), ex.submit(place), ex.submit(small_things)]
        got = [ex.submit(seasons, t) for t in ((74, 1), (74, 2), (30, 3))]
        cost = [ex.submit(prices, k) for k in (0, 2)]
        for j in jobs:
            print(j.result())
        for j in cost:
            name, a, b, kept = j.result()
            print(f"prices: {name} {a:.0f} lakh, a created player seen as his equal {b:.0f}")
            assert kept and abs(a - b) <= max(60, 0.3 * max(a, b)), (name, a, b)
        rows = [g.result() for g in got]
    for r in rows:
        print("level %d (seed %d): state squad %d, IPL squad %d, left out %d times, %d matches of state and IPL, bought %s" % r)
    assert all(r[2] and r[6] and r[5] >= 14 for r in rows if r[0] == 74), rows        # a good man plays, and is bought
    assert not any(r[6] for r in rows if r[0] == 30), rows                            # a poor one is not
    assert all(r[4] >= 3 or not r[2] for r in rows if r[0] == 30), rows               # nor does he keep his place
    print("All checks passed.")


if __name__ == "__main__":
    main()
