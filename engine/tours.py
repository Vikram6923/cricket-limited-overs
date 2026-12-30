"""A nation's international year, in a career as one player (engine/player_career.py): four tours a season, at home and away,
each with Tests, one-day matches and T20s, and the days they take.

Countries host when it is their season (HOSTS), and go round the hosts in turn, so India tours England, the West Indies and Sri
Lanka in the summers and Australia, South Africa and New Zealand in the winters. How much a nation plays is what it really
played in 2015-25 (WORK: Tests, one-day matches and T20s a year, the World Cups included; 2020 and 2021 left out). A series
between two of the BIG three is five Tests, another two or three.

A season has days, counted from 1 June. A man on a tour misses the matches of his state (DOMESTIC) played on those days.
ASSUMED: the days, the turns, the days a match takes (DAYS_EACH), and Afghanistan's year."""
from __future__ import annotations

from .nations import NATIONS, NO_TESTS

TOURS = {"tour1": (10, 75), "tour2": (100, 160), "tour3": (166, 226), "tour4": (230, 287)}
CUP_WINTER = {"tour3": (164, 208), "tour4": (212, 247)}          # in the winter of a World Cup, which comes after them
ORDER = {"tour1": ("test", "odi", "t20"), "tour2": ("t20", "odi", "test"), "tour3": ("odi", "t20", "test"), "tour4": ("test", "odi", "t20")}
HOSTS = {"tour1": ("England", "West Indies", "Sri Lanka"), "tour2": ("India", "Pakistan", "Bangladesh", "England", "Sri Lanka", "Afghanistan"),
         "tour3": ("Australia", "South Africa", "New Zealand"),
         "tour4": ("India", "Australia", "South Africa", "New Zealand", "Pakistan", "Bangladesh", "West Indies", "Afghanistan")}
WORK = {"India": (10.3, 20.7, 19.7), "England": (13.0, 18.1, 12.1), "Australia": (11.2, 17.3, 12.1), "South Africa": (8.9, 17.0, 12.0),
        "New Zealand": (8.1, 19.2, 14.7), "Pakistan": (7.3, 17.0, 17.1), "Sri Lanka": (8.9, 18.8, 13.2), "West Indies": (8.2, 17.0, 14.7),
        "Bangladesh": (6.3, 13.9, 13.9), "Afghanistan": (0, 14.0, 13.0)}
CUPS = {"odi": 2.5, "t20": 2.5}  # of these a year at World Cups: ten matches every fourth year, five every second
APART = {"India", "Pakistan"}    # they meet only at World Cups
BIG = ("India", "Australia", "England")
DAYS_EACH, BETWEEN = {"test": 8, "odi": 3, "t20": 2.5}, 5        # days a match takes, and between two series
# the days of a country's T20 competition, its one-day one and its first-class one (which may have two parts)
DOMESTIC = {
    "India": {"state": ((177, 200),), "oneday": ((206, 231),), "ranji": ((136, 171), (235, 272))},
    "England": {"state": ((35, 75),), "oneday": ((62, 90),), "ranji": ((0, 38), (92, 118))},
    "Australia": {"state": ((195, 236),), "oneday": ((110, 170),), "ranji": ((125, 180), (240, 290))},
    "New Zealand": {"state": ((207, 245),), "oneday": ((170, 225),), "ranji": ((140, 185), (255, 300))},
    "South Africa": {"oneday": ((115, 150),), "ranji": ((150, 200), (260, 300))},          # its league and Pakistan's stop the internationals
    "Pakistan": {"oneday": ((160, 190),), "ranji": ((125, 185),)},
    "Bangladesh": {"state": ((205, 235),), "oneday": ((270, 300),), "ranji": ((135, 185),)},
    "Sri Lanka": {"state": ((30, 60),), "oneday": ((160, 190),), "ranji": ((235, 285),)},
    "West Indies": {"state": ((75, 111),), "oneday": ((140, 165),), "ranji": ((225, 290),)}}
ABROAD = {"away_summer": (15, 45), "away_autumn": (75, 111), "away_winter": (200, 245)}      # the leagues abroad


def cup(year: int) -> str | None:
    """The World Cup at the end of a season's winter. The T20 one of 2020 was held a year late."""
    return "odi" if (year + 1) % 4 == 3 else "t20" if (year + 1) % 2 == 0 or year + 1 == 2021 else None


def _opponents(nation: str, year: int, turn: int) -> dict:
    """tour -> (opponent, is it at home), everybody at most once a year."""
    out, used = {}, {nation}
    for i, t in enumerate(TOURS):                   # the tours first: only a host can be toured
        if nation not in HOSTS[t]:
            row = [n for n in HOSTS[t] if n not in used and {n, nation} != APART]
            out[t] = (row[(year + turn + i) % len(row)], False)
            used.add(out[t][0])
    others = [n for n in NATIONS if n != nation and {n, nation} != APART]
    at = 2 * year + turn
    for t in TOURS:
        if t not in out:
            n = next(others[(at + j) % len(others)] for j in range(len(others)) if others[(at + j) % len(others)] not in used)
            out[t], at = (n, True), at + 1
            used.add(n)
    return out


def _sizes(natural: dict, want: float, least: int, most: int) -> dict:
    """Matches a tour, from the usual length of its series to as many a year as the nation plays."""
    got = dict(natural)
    while got and sum(got.values()) > want + 1:
        t = max(got, key=lambda t: (got[t], t))
        if got[t] > least:
            got[t] -= 1
        elif sum(got.values()) - least >= want - 1:
            del got[t]
        else:
            break
    while got and sum(got.values()) < want - .5 and min(got.values()) < most:
        t = min(got, key=lambda t: (got[t], t))
        got[t] += 1
    return got


def plan(nation: str, year: int, turn: int = 0) -> dict:
    """The season's tours: tour -> {"opp", "home", "legs": [{"fmt", "n", "from", "to"}]}, the legs in the order they are played."""
    with_, wc = _opponents(nation, year, turn), cup(year)
    want = dict(zip(("test", "odi", "t20"), WORK[nation]))
    for f in CUPS:                                  # more of the format of the next World Cup, fewer of the other
        want[f] = (want[f] - CUPS[f]) * (1.0 if wc is None else 1.15 if wc == f else 0.85)
    tests = {t: 5 if opp in BIG and nation in BIG else 3 if (year + i) % 2 else 2 for i, (t, (opp, _)) in enumerate(sorted(with_.items()))
             if opp not in NO_TESTS and nation not in NO_TESTS}
    if wc and "tour4" in tests:                     # a short one: the World Cup is next
        tests["tour4"] = 2
    n = {"test": _sizes(tests, want["test"], 2, 5), **{f: _sizes(dict.fromkeys(TOURS, 3), want[f], 3, 5) for f in CUPS}}
    out = {}
    for t, days in TOURS.items():
        a, b = CUP_WINTER.get(t, days) if wc else days
        legs = [(f, n[f][t]) for f in ORDER[t] if t in n[f]]
        need = sum(DAYS_EACH[f] * k for f, k in legs) + BETWEEN * (len(legs) - 1)
        scale, at, rows = min(1.0, (b - a) / max(1, need)), float(a), []
        for f, k in legs:
            end = at + DAYS_EACH[f] * k * scale
            rows.append({"fmt": f, "n": k, "from": round(at, 1), "to": round(end, 1)})
            at = end + BETWEEN * scale
        out[t] = {"opp": with_[t][0], "home": with_[t][1], "legs": rows}
    return out


def day_of(nation: str, comp: str, part: float) -> float | None:
    """The day on which this part (0 to 1) of a domestic competition has been played; None if it stops the internationals."""
    spans = DOMESTIC[nation].get(comp)
    if not spans:
        return None
    left = part * sum(b - a for a, b in spans)
    for a, b in spans:
        if left <= b - a:
            return a + left
        left -= b - a
    return float(spans[-1][1])
