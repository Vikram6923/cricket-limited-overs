"""The international year of a career as one player: the other national sides age and stay as strong (engine/nations.py), a
nation plays as much as it really does (engine/tours.py), his country comes before his state, he may rest, he can become
its captain, and a career saved before all this goes on.

    python tests/test_player_tours.py"""
from __future__ import annotations

import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from statistics import mean

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from engine import life, nations as N, tours as T  # noqa: E402
from engine import player_career as PC  # noqa: E402
from engine.state_career import _presets  # noqa: E402
from engine.tournament import play_tournament  # noqa: E402
from test_player_career import again, make, to_matches  # noqa: E402

SEEN = {"bat": [4000, 8000, 4000 * 1.3, 90, 180, 1400, 1500, 500, 400, 250, 180, 7000]}      # selectors have seen it all


def star(step: str, seed: int = 3, **kw):
    """A man India picks in every format, with the experience its captain wants, at a step of the year."""
    c = make("opener", seed, start=93, ceiling=97, age=25, at_state=True, **kw)
    c.rec["obs"] = json.loads(json.dumps(SEEN))
    none = dict.fromkeys(("won", "pom", "inns", "no", "runs", "balls", "fours", "sixes", "f50", "f100", "hs", "overs", "conc", "w", "w4", "w5", "ct"), 0)
    c.totals.update({k: {**none, "m": m, "hs_no": False, "best": [0, 0]} for k, m in (("ipl", 80), ("tests", 40), ("odis", 60), ("series", 60))})
    c.life["count"] = life.MOST                # no decisions: they are tested elsewhere
    c.step = PC.STEPS.index(step)
    return c


def sides_age(seed: int) -> str:
    """Nobody plays on past the age for it, the squads are full, with a keeper, and as strong and as old in 25 years as today."""
    def look(w):
        rows = {}
        for f in N.FORMATS:
            got = []
            for n in N.NATIONS:
                if f == "test" and n in N.NO_TESTS:
                    continue
                men = w.side(n, f)
                ids = w.squad(n, f)
                assert len(men) >= 14 and len(set(ids)) == len(ids) and any(p.keeper for p in men), (w.year, n, f, len(men))
                assert max(map(w.age, ids)) <= (N.OLDEST if w.year == 2026 else N.OLDEST - 1) and min(map(w.age, ids)) >= 15, (w.year, n, f)
                got += [(mean(sorted((N.value(w.player(p, f, False), f) for p in ids), reverse=True)[:11]), mean(map(w.age, ids)))]
            rows[f] = mean(v for v, _ in got), mean(a for _, a in got)
        return rows
    w = N.Nations(seed, 2026)
    names = {w.players[p]["name"] for f in N.FORMATS for p in w.squad("Australia", f)}
    assert "DA Warner" not in names and "UT Khawaja" not in names and "TM Head" in names, names      # today's men, not those of 2024
    start, later = look(w), []
    for y in range(1, 26):
        w.advance()
        if y % 5 == 0:
            later.append(look(w))
        if y == 12:                            # stored and loaded, it goes on the same
            x = N.Nations.from_json(json.loads(json.dumps(w.to_json())))
            x.advance()
            again_ = x.players
        if y == 13:
            assert again_ == w.players
    for f in N.FORMATS:
        v, a = mean(r[f][0] for r in later), mean(r[f][1] for r in later)
        assert abs(v - start[f][0]) <= {"t20": 0.8, "odi": 1.5, "test": 3.0}[f] and abs(a - start[f][1]) <= 1.5, (f, start[f], v, a)
    new = {p for n in N.NATIONS for p in w.squad(n, "t20")}
    assert all(p.startswith("n") for p in new), "after 25 years they are all new men"
    return f"sides age: {({f: [round(x, 1) for x in start[f]] for f in N.FORMATS})}, later {({f: [round(x, 1) for x in later[-1][f]] for f in N.FORMATS})}"


def calendar() -> str:
    """About as many matches a year as each nation really plays; tours go where it is the season; no series overlap."""
    out = {}
    for n in T.WORK:
        got = {f: [] for f in PC.FORMATS}
        for y in range(2026, 2050):
            p = T.plan(n, y, 7)
            opp = [d["opp"] for d in p.values()]
            assert len(set(opp)) == len(p) == 4 and n not in opp and all({n, o} != T.APART for o in opp), (n, y, opp)
            end = -1.0
            for t, d in p.items():
                assert (n if d["home"] else d["opp"]) in T.HOSTS[t] and d["legs"], (n, y, t)
                for x in d["legs"]:
                    assert end < x["from"] < x["to"] and 2 <= x["n"] <= 5 and (x["fmt"] != "test" or not {n, d["opp"]} & set(N.NO_TESTS)), (n, y, t, x)
                    end = x["to"]
            for f in got:
                got[f].append(sum(x["n"] for d in p.values() for x in d["legs"] if x["fmt"] == f))
        for f, want in zip(("test", "odi", "t20"), T.WORK[n]):
            assert abs(mean(got[f]) + T.CUPS.get(f, 0) - want) <= 2, (n, f, mean(got[f]), want)
        out[n] = [round(mean(got[f])) for f in ("test", "odi", "t20")]
    return f"calendar: Tests, one-day matches and T20s a year before World Cups: {out}"


def first_india() -> str:
    """He plays for India, misses his state's matches on those days and no others, and the competitions go
    on. Stopped and loaded after every match it is the same."""
    c = star("tour3")
    d = again(c)
    kept = {}
    while c.key() != "u19_long" and c.key() not in PC.PICKS and c.key() != "spring":
        t = c.todo()
        assert (t["kind"], t["step"]) == (d.todo()["kind"], d.key()), (t, d.key())
        if t["kind"] != "comp":
            c.answer({"choice": 0}), d.answer({"choice": 0})
            continue
        cards, mine, ev = {}, {}, c.event
        c.play(cards, matches=None)
        over = False
        while not over:                        # the other one stops after each of his matches
            over = d.play(mine)
            d, mine = again(d), {int(k): v for k, v in json.loads(json.dumps(mine)).items()}
        assert [x["result"]["text"] for x in cards.values()] == [x["result"]["text"] for x in mine.values()]
        if ev["comp"] in ("state", "oneday", "ranji") and ev["team"]:
            assert len(cards) == ev["total"]
            for r in ev["mine"]:
                away = c._day_away(T.day_of("India", ev["comp"], (r["no"] - .5) / ev["total"]))
                assert bool(r.get("away")) == away == (not r["in"]) or r.get("hurt"), (r, away)
            kept[ev["comp"]] = sum(r["in"] for r in ev["mine"]), len(ev["mine"])
        elif ev.get("leg"):
            assert len(cards) == ev["total"] and {ev["teams"][0], ev["teams"][1]} == set(cards[1]["teams"]) and all(r["leg"] == ev["leg"] for r in ev["mine"])
    assert c.totals == d.totals and c.log == d.log
    s = c.world.season_label
    n = {k: c.totals.get(f"{k}|{s}", {}).get("m", 0) for k in ("tests", "odis", "series")}
    assert sum(n.values()) >= 8 and any(a < b for a, b in kept.values()), (n, kept)
    json.dumps(c.view())
    return f"India first: {n} in half a year; of his state's matches he played {kept or 'none'}"


def choices() -> str:
    """He rests from a series and plays nothing in those days; a man who is only cover may go home to play instead."""
    c = star("tour3")
    r = c.todo()["report"]
    assert r["in"] and [x["id"] for x in r["legs"]] == [x["fmt"] for x in c.tour("tour3")["legs"]] and all(x["in"] and x["why"] and len(x["squad"]) == 15 for x in r["legs"]), r["legs"]
    trust, risk = c.trust, c.life["risk"]
    legs = c.picked["tours"]["tour3"]["legs"]
    legs[1]["xi"], legs[0]["xi"] = False, True
    c.answer({"rest": [legs[0]["fmt"], legs[1]["fmt"], "nonsense"]})
    assert legs[0].get("rest") and legs[1].get("home") and c.trust == trust - 1 and c.life["risk"] < risk
    assert c.key() == f"tour3_{legs[2]['fmt']}", c.key()
    mid = [(x["from"] + x["to"]) / 2 for x in legs]
    assert [c._day_away(x) for x in mid] == [True, False, True]
    # cover gets the last match of a one-day or T20 series, if he has had none
    c.event = {"comp": "odis", "leg": "tour3_odi", "total": 3, "mine": [{"in": False}] * 2}
    c.owe = 0
    assert c.owed()
    c.event["mine"] = [{"in": False}, {"in": True}]
    assert not c.owed()
    c.event = None
    # an injured man is not in the XI, however short of men of his kind the side is
    d = star("state")
    d.life["injury"] = {"what": "a side strain", "left": 99, "of": 99}
    d.world.squads[d.state] = dict([(PC.ME, 0), *[(p, 0) for p in d.world.squads[d.state] if p != PC.ME][:11]])
    d.play({}, matches=2)
    assert all(not x["in"] and x["hurt"] for x in d.event["mine"]) and len(d.event["mine"]) == 2
    return "choices: rest, cover sent home, a match for everybody, the injured stay out"


def unfit() -> str:
    """A man out for most of a series is not picked for it, is told so, and rests while it is played; out for a match of
    it he is picked, as before."""
    long, short = star("tour1"), star("tour1")
    fit = star("tour1").tour("tour1")
    assert all(leg["in"] for leg in fit["legs"]), fit
    life.hurt(long, "a stress fracture", 19)
    life.hurt(short, "a sore back", 1)
    assert [x["in"] for x in short.tour("tour1")["legs"]] == [True] * len(fit["legs"])
    legs = again(long).tour("tour1")["legs"]
    assert not legs[0]["in"] and "injured (a stress fracture)" in legs[0]["why"]["why"] and not any(m["me"] for m in legs[0]["why"]["squad"]), legs[0]
    long.tour("tour1")
    said = [n["text"] for n in long.news]
    assert f"Not fit for India's {PC.INDIA_WORDS[legs[0]['fmt']]} squad to play {fit['opp']}: a stress fracture." in said, said[-4:]
    assert not any("Dropped" in t or "Not in" in t for t in said), said[-4:]
    long = again(long)
    long.answer({})                            # he reads it, and the year goes on
    long.todo()
    out = sum(leg["n"] + 2 for leg in legs if not leg["in"])
    assert out and (long.life["injury"] or {"left": 0})["left"] <= max(0, 19 - out), (out, long.life["injury"])
    west = make("opener", 3, nation="West Indies", state="Barbados Tridents")
    assert west.nations == "West Indies'" and long.nations == "India's"
    row = {"rank": 6, "of": 39, "group": "bowlers", "n": 6}
    assert long._not_in("t20", {**row, "balance": True}).endswith("6th of 39 bowlers, but they wanted another balance of the side.")
    assert long._not_in("t20", {**row, "rank": 7, "balance": False}).endswith("7th of 39 bowlers, and it has 6.")
    return f"unfit: out of {sum(not x['in'] for x in legs)} of {len(legs)} series, {out} matches of rest"


def captain() -> str:
    """India's captaincy can be offered and is lost when he is out of all its squads."""
    c = star("tour1")
    c.trust = 90
    assert not c.may_lead("india")             # no squad is named yet
    while c.key() != "tour2":
        c.answer({"choice": 0}) if c.todo()["kind"] != "comp" else c.play({}, matches=None)
        c.trust, c.life["injury"] = 90, None
    assert c.may_lead("india")
    for s in range(12):                        # a decision comes up in most parts of the year; this is the first in line
        c.seed += 1
        c.life.update(count=0, seen={}, leads=[])
        life.new_step(c, "tour2")
        if c.life["event"]:
            break
    assert c.life["event"] == "lead_india", c.life["event"]
    life.answer(c, 0)
    assert c.life["leads"] == ["india"] and not c.may_lead("india")
    c.life["count"] = life.MOST
    c.report = None
    while c.todo()["kind"] != "comp":
        c.answer({"choice": 0})
    assert c.todo()["leads"], "he is the captain in the series"
    c.event, c.picked = None, {"india": [], "india_odi": [], "india_test": []}
    c._new_year()
    assert c.life["leads"] == [] and any("No longer captain of India" in n["text"] for n in c.news)
    return "captain: offered, taken, and lost with his place"


def old_save() -> str:
    """A career saved in a year with one series a format finishes that year as it was, and has tours from the next."""
    old = {**json.loads(json.dumps(star("ranji").to_json())), "version": 3, "step": PC.STEPS_3.index("tests")}
    del old["nations"]
    c = PC.PlayerCareer.from_json(old)
    assert c.key() == "tests" and not c.touring and c.version == PC.VERSION and not set(PC.LEGS) & set(c.steps()) and "tests" in c.steps()
    assert c.todo()["comp"] == "tests" and c.event["total"] == 3 and not c.event.get("leg")
    c.play({}, matches=None)
    year = c.year
    c.step, c.event = PC.STEPS.index("end"), None
    while c.year == year:
        c.answer({"choice": 0})
    assert c.touring and c.sides().year == c.year
    while c.key() != "tour1_test" and c.key() != "trials":
        c.answer({"choice": 0}) if c.todo()["kind"] != "comp" else c.play({}, matches=None)
    assert c.picked["tours"]["tour1"]["legs"] and "tour1" in c.steps() and "tests" not in c.steps()
    fresh = {**old, "step": 0}
    assert PC.PlayerCareer.from_json(fresh).touring, "a year that has not begun has them at once"
    return "old save: one more year as it was, then tours"


def past(season: str) -> str:
    """A career can start in a year that is over: the men of that time in every side, those who really came later in their
    own year and nobody before it, and no man who had stopped."""
    year = int(season[:4])
    c = make("opener", 3, season=season)
    w, name = c.world, lambda ids, players: {players[p]["name"] for p in ids}
    assert c.year == year and c.ipl.season_label == str(year + 1) and len(c.ipl.franchises) == (8 if year == 2020 else 10)
    assert len(w.franchises) == 38 and all(13 <= len(s) <= 30 for s in w.squads.values()), {k: len(s) for k, s in w.squads.items()}
    assert len([p for s in w.squads.values() for p in s]) == len({p for s in w.squads.values() for p in s}), "a man is in one state only"
    alive = {r["name"]: r for r in w.players.values()}
    assert {"V Kohli", "RG Sharma", "CA Pujara", "JJ Bumrah", "Kuldeep Yadav", "MA Agarwal"} <= set(alive) and "V Suryavanshi" not in alive
    assert year - alive["V Kohli"]["born"] == year - 1988 and all(alive[n]["nation"] == "India" for n in ("CA Pujara", "MA Agarwal"))
    assert {"V Kohli", "RG Sharma", "CA Pujara", "MA Agarwal"} <= {r["name"] for r in c.all_indians("test")} and "V Kohli" in {r["name"] for r in c.india("test")}
    s = c.sides()
    assert s.data == s.year == year
    for n, f, there, never in (("Australia", "test", {"SPD Smith", "DA Warner", "PJ Cummins"}, {"MJ Clarke", "S Konstas"}), ("England", "test", {"JE Root", "BA Stokes"}, {"AN Cook", "HC Brook"}),
                               ("New Zealand", "test", {"KS Williamson"}, {"BB McCullum", "W O'Rourke"}), ("South Africa", "test", {"Q de Kock"}, {"HM Amla", "AB de Villiers"})):
        got = name(s.squad(n, f), s.players)
        assert there <= got and not never & name(s.pool(n), s.players), (n, got)
    for n in N.NATIONS:
        for f in N.FORMATS:
            if f != "test" or n not in N.NO_TESTS:
                assert len(s.side(n, f)) >= (12 if n == "Afghanistan" else 15) and any(p.keeper for p in s.side(n, f)), (n, f)
    smith = next(p for p, r in s.players.items() if r["name"] == "SPD Smith")
    assert 50 < s.player(smith, "test").caps < 90, "his matches up to then"
    for y in range(year + 1, 2030):            # the real newcomers while there are any, then made-up ones
        s.advance()
        new = [r for p, r in s.players.items() if r["first"] == y and p == r["src"]]
        assert bool(new) == (y <= N.last_year()) and all(p != r["src"] or r["first"] <= y or r["nation"] == "Afghanistan" for p, r in s.players.items()), y
        if y == 2023:
            assert "HC Brook" in name(s.pool("England"), s.players)
    assert again(c).sides().data == year
    # a Test man is not dropped by his state for his T20s, and he stops like everybody
    puj = next(p for p, r in w.players.items() if r["name"] == "CA Pujara")
    w.squads["Saurashtra"].update({p: 0 for p in w.squads["Mumbai"]})
    w._trim()
    assert puj in w.squads["Saurashtra"] and len(w.squads["Saurashtra"]) <= 23
    for bad in ({"season": "2014-15"}, {"season": season, "nation": "South Africa"}):
        try:
            PC.PlayerCareer(c.me, "Kerala", **bad)
        except ValueError:
            continue
        raise AssertionError(bad)
    return f"past: {season}, with {sum(r['name'] in ('V Kohli', 'RG Sharma') for r in w.players.values())} of Kohli and Rohit, and the national sides of then"


def listed(year: int) -> str:
    """The seasons whose squads are the lists of the time can be started in too, and lead into the real one after them."""
    season = f"{year}-{year - 1999}"
    c = make("opener", 3, season=season)
    w, s = c.world, c.sides()
    assert c.year == year and c.ipl.season_label == str(year + 1) and len(c.ipl.franchises) == 10 and s.data == year
    ids = [p for q in w.squads.values() for p in q]
    size = [len(q) for q in w.squads.values()]
    assert len(w.franchises) == 38 and len(ids) == len(set(ids)) and min(size) >= 13 and max(size) <= 30, sorted(size)
    assert {"V Kohli", "RG Sharma", "JJ Bumrah"} <= {r["name"] for r in w.players.values()}
    young = [w.players[p]["name"] for p in ids if w.age(p) < 13]          # V Suryavanshi was 13 when Bihar picked him
    assert not young, young
    assert len(w.plate) == (6 if year == 2025 else 0) and (year == 2025 or w.match_total() == 135)
    for n in N.NATIONS:
        assert len(s.side(n, "t20")) >= 12, n
    c = to_matches(again(c))
    assert c.year == year
    w.squads["Goa"] = dict(list(w.squads["Goa"].items())[:9])
    w.year, w.season_label = 2026, "2026-27"
    w._real_season(_presets()["2026-27"])
    assert all(len(s) >= 13 for s in w.squads.values()), "a real season leaves no side short"
    return f"listed: {season}, {len(ids)} state players, {min(size)}-{max(size)} a side"


def year_on(c) -> list[str]:
    """The world a year later, as if the season had been played."""
    w = c.world
    news = w.ipl_auction() if w.season_no else []      # the first IPL is played with its real squads
    w.phase = c.ipl.phase = "advance"
    w.advance()
    return news + w.news


def early() -> str:
    """From the first season there are squads for: no Plate, states join, IPL sides come and go, until 2020 brings the Plate."""
    assert PC.starts() == [f"{y}-{y - 1999}" for y in range(2026, 2014, -1)]
    c = make("opener", 3, season="2015-16")
    w, seen, told = c.world, {}, []
    assert "V Sehwag" in {w.players[p]["name"] for s in w.squads.values() for p in s} and c.sides().data == 2015
    c.ipl.squads["Gujarat Lions"][PC.ME] = 0
    res = play_tournament(w.specs(), **w.play_args())
    h = w.record(res)
    assert len(res["matches"]) == w.match_total() == 91 and h["champion"] in w.franchises and not h["promoted"] and not h["relegated"], h
    while w.year < 2021:
        told += year_on(c)
        seen[w.year] = len(w.franchises), len(w.plate), len(c.ipl.franchises)
        assert sorted(w.elite() + w.plate) == w.franchises == sorted(w.squads), w.year
        assert min(map(len, w.squads.values())) >= 13, w.year
        if w.year == 2018:
            assert {"Chennai Super Kings", "Rajasthan Royals"} <= set(c.ipl.franchises) and not {"Gujarat Lions", "Rising Pune Supergiant"} & set(c.ipl.franchises)
    assert seen == {2016: (28, 0, 8), 2017: (28, 0, 8), 2018: (37, 0, 8), 2019: (38, 0, 8), 2020: (38, 8, 8), 2021: (38, 8, 8)}, seen
    assert any("Chandigarh" in x and x.startswith("New in") for x in told) and any("are gone" in x for x in told), told
    json.dumps(c.view())
    return f"early: 2015-16, then (states, in the Plate, IPL sides) {seen}"


def country(nation: str, first: str, side: str, later: str, man: str, new: str) -> str:
    """The other countries' leagues can be started in years ago too: the men of then, the real new ones in their years, and a side
    that was sold goes on under its new name."""
    assert PC.starts(nation)[0] == "2025-26" and PC.starts(nation)[-1] == first, PC.starts(nation)
    year = int(first[:4])
    c = make("opener", 3, nation=nation, season=first, state=side, at_state=True)
    w = c.world
    here = lambda: {w.players[p]["name"] for s in w.squads.values() for p in s}
    assert w.season_label == first and c.sides().data == year and man in here() and new not in here(), here()
    assert man in {r["name"] for r in c.all_indians("test")}
    ids = [p for s in w.squads.values() for p in s]
    assert len(ids) == len(set(ids)) and min(map(len, w.squads.values())) >= 12
    c = to_matches(again(c))
    w = c.world
    while w.year < 2027:
        for q in (c.ipl, w):
            q.phase = "advance"
        c._new_year()
        assert c.state in w.franchises and len(w.franchises) <= 18 and all(13 <= len(s) <= 40 for s in w.squads.values()), (w.year, c.state, {k: len(v) for k, v in w.squads.items()})
        assert w.groups == {"League": w.franchises} and set(w.want) == set(w.squads) == set(w.franchises)
        real = [p for s in w.squads.values() for p in s if w.players[p]["joined"] == w.year and not w.players[p]["made_up"]]
        assert bool(real) == (w.year <= 2025), (w.year, len(real))
    assert c.state == later and new in {r["name"] for r in w.players.values()}, c.state
    return f"country: {nation} from {first}, {side} became {c.state}"


def teammates() -> str:
    """The other internationals miss their states' matches too, on the days of their country's series and on no others."""
    c = make("bat_ar", 5, start=30, ceiling=31, age=18, at_state=True, state="Sydney Sixers", nation="Australia")
    c.life["count"], c.step = life.MOST, PC.STEPS.index("oneday")
    to_matches(c)
    cards = {}
    c.play(cards, matches=4)
    ev = c.event
    assert ev["gone"] and all(a <= b and PC.ME not in ids for a, b, ids in ev["gone"]), ev["gone"]
    missed = played = 0
    for no, card in cards.items():
        away, day = c.men_away(no), T.day_of("Australia", "oneday", (no - .5) / ev["total"])
        assert away == {i for a, b, ids in ev["gone"] if a <= day <= b for i in ids}
        xi = {p["id"] for ps in card["xi"].values() for p in ps}
        assert not away & xi, (no, away & xi)
        missed += len(away)
        played += len(xi & {i for *_, ids in ev["gone"] for i in ids})
    assert missed and played, (missed, played)
    d = again(c)                               # kept with the career; a competition begun before this goes on as it was
    assert d.event["gone"] == ev["gone"]
    d.event.pop("gone")
    assert d.men_away(1) == set() and d.card()["away"] == []
    # a side left short keeps the least of them, and never more than it needs
    sp = d._state_side("New South Wales", "odi")
    sp["squad"] = [p for p in sp["squad"] if p.id != PC.ME][:13]
    d.event["gone"] = [[0, 999, [p.id for p in sp["squad"][:5]]]]
    d._send_away([sp], 1)
    assert sum(not p.unavailable for p in sp["squad"]) == 11
    return f"teammates: {missed} absences in {len(cards)} one-day matches, {played} places when they were home"


def main() -> None:
    with ProcessPoolExecutor(4) as ex:
        for j in [ex.submit(sides_age, 1), ex.submit(sides_age, 2), *(ex.submit(past, s) for s in ("2020-21", "2021-22")), *(ex.submit(listed, y) for y in (2022, 2023, 2024, 2025)), ex.submit(early),
                  ex.submit(country, "West Indies", "2015-16", "Barbados Tridents", "Barbados Tridents", "JO Holder", "JNT Seales"),
                  ex.submit(country, "Pakistan", "2015-16", "Karachi Kings", "Karachi Kings", "Azhar Ali", "Shaheen Shah Afridi"),
                  ex.submit(country, "England", "2015-16", "Durham", "Durham", "BA Stokes", "HC Brook"), *map(ex.submit, (teammates, first_india, calendar, choices, unfit, captain, old_save))]:
            print(j.result())
    print("All checks passed.")


if __name__ == "__main__":
    main()
