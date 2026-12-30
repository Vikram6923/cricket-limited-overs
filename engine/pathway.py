"""The cricket below the state side, and the national sides, for a career as one player (engine/player_career.py).

There is no data on district or age-group cricket, so these sides are made up, though the names of the district ones
are real (engine/local_sides.py): each man is a created player
(engine/growth.py) with a level drawn around the standard of the cricket, named from the real players of his state
or nation. The standards are ASSUMED: an ordinary district man about 27 of 100, an Under-19 state side about 37, an
Under-23 one about 43, an Under-19 national side about 50 (a middle state player is 50, by measurement).

The district clubs are kept from year to year (their men grow, leave and are replaced), so that a club mate of 16 is
still there at 20. Under-19 sides are made for each season."""
from __future__ import annotations

import json
import random
from functools import lru_cache

from . import growth, local_sides
from .data import DATA, Player, ratings

# a side of 13: enough of every kind for any XI
SIDE = ("opener", "opener", "middle", "middle", "finisher", "keeper", "bat_ar", "bowl_ar", "fast", "swing", "off", "leg",
        "left_arm")
MORE = ("middle", "fast")                       # a squad of 15
DISTRICT, U19_STATE, U23_STATE, U19_NATION = (27, 6.5), (37, 6.0), (43, 6.0), (50, 5.5)      # level: mean and spread
U19_NATIONS = {"India": 2, "Australia": 1, "England": 0, "Pakistan": 0, "South Africa": -1, "Bangladesh": -2,
               "New Zealand": -3, "Sri Lanka": -3, "West Indies": -3, "Afghanistan": -3}
SIDES = {"t20": ("India", "Australia", "England", "South Africa", "Pakistan", "New Zealand", "West Indies", "Afghanistan"),
         "test": ("India", "Australia", "England", "South Africa", "Pakistan", "New Zealand", "West Indies", "Sri Lanka", "Bangladesh")}
SIDES["odi"] = SIDES["t20"]
T20_SIDES = ("Australia", "England", "South Africa", "Pakistan", "New Zealand", "West Indies", "Afghanistan")


@lru_cache(maxsize=1)
def t20_squads() -> dict:
    """nation -> the ids of its real T20 squad of 2024 (the ready-made teams): India's opponents. They do not age: only for a year
    begun before the national sides moved on (engine/nations.py)."""
    out = {}
    for t in json.loads((DATA / "teams_default.json").read_text(encoding="utf-8")):
        if t["name"].endswith(" T20 2024"):
            out[t["name"][:-9]] = [p["id"] for p in t["players"]]
    return out


ODI_YEARS = 3                                   # a one-day player of a nation: ODIs in its last three years of data


@lru_cache(maxsize=1)
def odi_squads() -> dict:
    """nation -> 15 of its players of the last ODI_YEARS years: the XI the engine would pick, then the next best. They
    do not age either."""
    from .data import baseline, player
    from .periods import load_years
    from .selection import choose, value_parts
    rows, rec = load_years("odi"), ratings("odi")["players"]
    last = max(int(y) for side in ("bat", "bowl") for r in rows[side].values() for y in r)
    base, out = baseline("odi", "odi", last), {}
    for n in SIDES["odi"]:
        ids = [p for p, r in rec.items() if r.get("team") == n
               and any(int(y) > last - ODI_YEARS for side in ("bat", "bowl") for y in rows[side].get(p) or {})]
        ids = ids if len(ids) >= 15 else t20_squads()[n]         # Afghanistan: no ball-by-ball ODIs in the data
        men = sorted((player("odi", p) for p in ids), key=lambda p: -sum(value_parts(p, "odi", base)))[:30]
        if not any(p.keeper for p in men):
            men += [p for p in (player("odi", i) for i in ids) if p.keeper][:1]
        xi = [p.id for p in choose(men, "odi", base) or men[:11]]
        out[n] = xi + [p.id for p in men if p.id not in xi][:15 - len(xi)]
    return out


TEST_SIDES = ("Australia", "England", "South Africa", "Pakistan", "New Zealand", "West Indies", "Sri Lanka", "Bangladesh")


@lru_cache(maxsize=1)
def test_squads() -> dict:
    """nation -> its Test squad of today (the "Test 2025" sides of data/teams_default.json). They do not age either (squads())."""
    rows = {t["name"]: t for t in json.loads((DATA / "teams_default.json").read_text(encoding="utf-8"))}
    return {n: [p["id"] for p in rows[f"{n} Test 2025"]["players"]] for n in SIDES["test"]}


test_squads.__test__ = False


@lru_cache(maxsize=None)
def nation_names(nation: str) -> tuple:
    return tuple(sorted(r["name"] for r in ratings("t20")["players"].values()
                        if r.get("team") == nation and " " in r["name"]))


def name(rng: random.Random, pool, taken: set) -> str:
    """A first name of one man of the pool and the last name of another, not a name already in use."""
    n = ""
    for _ in range(50):
        n = f"{rng.choice(pool).split(' ')[0]} {rng.choice(pool).split(' ')[-1]}"
        if n not in taken:
            break
    taken.add(n)
    return n


def man(rng: random.Random, kind: str, pool, taken: set, level: float, age: int, year: int, pid: str,
        nation: str = "India", ceiling: float | None = None) -> dict:
    """A made-up player: his created record, with his id and year of birth."""
    rec = growth.create(name(rng, pool, taken), kind, "left" if rng.random() < .28 else "right",
                        "left" if rng.random() < .22 else "right", start=max(12.0, level),
                        ceiling=ceiling if ceiling is not None else level + 1, nation=nation, face=rng.randrange(10 ** 6),
                        bowl_kind=rng.choice(growth.PACE_KINDS + growth.SPIN[:2]))
    return {**rec, "id": pid, "born": year - age}


def side(rng: random.Random, pool, standard: tuple, year: int, pid: str, ages: tuple = (16, 19), n: int = 13,
         nation: str = "India", taken: set | None = None) -> list[dict]:
    kinds = (SIDE + MORE)[:n]
    taken = taken if taken is not None else set()
    return [man(rng, k, pool, taken, min(rng.gauss(*standard), standard[0] + 14), rng.randint(*ages), year, f"{pid}{i:02d}",
                nation) for i, k in enumerate(kinds)]


def players(recs: list[dict], year: int, fmt: str = "t20") -> list[Player]:
    return [growth.engine_player(r, fmt, age=year - r["born"], pid=r["id"], look=r.get("look")) for r in recs]


# ------------------------------------------------------------------------------------------------ district cricket

LEAVE_AT, TOO_GOOD = 33, 46                     # a district man stops at this age, or leaves for the state side


def opponents(nation: str, fmt: str) -> list[str]:
    """The national sides this nation plays: seven for a T20 or one-day World Cup, eight in Tests."""
    return [n for n in SIDES[fmt] if n != nation][:8 if fmt == "test" else 7]


def district(rng: random.Random, pool, year: int, nation: str = "India", side: str = "") -> dict:
    """The local sides below a state or league side, as a career finds them: club -> its men."""
    out, taken = {}, set()
    for c, club in enumerate(local_sides.clubs(nation, side)):
        out[club] = [
            man(rng, k, pool, taken, min(rng.gauss(*DISTRICT), TOO_GOOD - 2), rng.randint(17, 30), year, f"d{c}-{year}-{i:02d}",
                nation)
            for i, k in enumerate(SIDE)]
    return out


def district_year(clubs: dict, rng: random.Random, pool, year: int, keep: tuple = (), nation: str = "India") -> list[dict]:
    """A year passes in the district: the men grow, the old and the best leave, boys of 16 and 17 come in. keep:
    ids that stay whatever happens. Returns the men who left for better cricket."""
    gone, taken = [], {m["name"] for ms in clubs.values() for m in ms}
    for c, (club, men) in enumerate(clubs.items()):
        for i, m in enumerate(men):
            age = year - m["born"]
            growth.grow(m, age - 1, 1.0)
            lvl = growth.overall(m)
            if m["id"] in keep or (age < LEAVE_AT and lvl < TOO_GOOD and rng.random() > .06):
                continue
            if lvl >= TOO_GOOD:
                gone.append(m)
            start = rng.gauss(growth.START - 1, 4)
            men[i] = man(rng, m["type"], pool, taken, start, rng.randint(16, 17), year, f"d{c}-{year}-{i:02d}", nation,
                         ceiling=max(start + 1, rng.gauss(36, 8)))
    return gone
