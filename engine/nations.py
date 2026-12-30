"""The national sides a career as one player meets (engine/player_career.py): they age, retire and are renewed.

Each nation has a pool of the men who play for it, one record a man for all the formats he plays. It starts from the
men who have really played for it lately (START), so no one long retired is in it. Every year a man may retire (the
Test career's rates, engine/test_career.py), one whom no squad has wanted for IDLE years leaves, and newcomers come in:
made-up men, each a copy of a real man who began for the nation since COPY_FROM, at the age he began and in the
formats he played, as many a year as really began in the last RATE_YEARS years. He is as good as the man copied, moved by
the same age curves as everybody.

A career may start in a year that is over (data): then the pool is the men who played for the nation at that time, and
until the data's last year its newcomers are the men who really began for it, each in his own year.

A squad is picked when it is asked for: 15 men, the XI the engine's own selection would choose, then cover. It is
picked on what the men have done, without this year's form, which nobody knows yet.

ASSUMED (no data): IDLE, POOL, OLDEST. There are no ball-by-ball internationals of Afghanistan in the data, so it starts
from its ready-made T20 side, and its newcomers are copies of that. tests/test_player_tours.py checks what all this leads to."""
from __future__ import annotations

import math
import random
import zlib
from functools import lru_cache

from . import career, history, pathway, test_career, test_selection, test_value
from .data import METRICS, _keepers, baseline, player as rated_player, ratings, scale_indexes
from .periods import load_years
from .selection import choose, value_parts

FORMATS = ("t20", "odi", "test")
NATIONS = ("India", "Australia", "England", "South Africa", "Pakistan", "New Zealand", "West Indies", "Sri Lanka", "Bangladesh", "Afghanistan")
NO_TESTS = ("Afghanistan",)      # too few of its Test men are in the data
SQUAD = 15
START = 2                        # the pool at the start: men with a match for the nation in this many last years ...
YOUNG, VETERAN, LATELY = 32, 38, 3       # ... in the last one, unless he is younger than this; from this age, that many in it
COPY_FROM, RATE_YEARS = 2012, 5
IDLE, OLDEST, SAFE = 3, 41, 30   # SAFE: before this age nobody retires (one who is not good enough is not picked)
POOL = 60                        # the most men a nation has at a time
PACE_BOWLERS, KEEPERS = 3, 2       # the least a squad, and a pool in each format, has
EXPERIENCE = {"t20": 11, "odi": 11, "test": 7}       # matches a year in a squad is worth to a man


@lru_cache(maxsize=1)
def last_year() -> int:
    return max(history.last_year(f) for f in FORMATS)


@lru_cache(maxsize=None)
def _debuts(nation: str) -> tuple:
    """(player, his first year for the nation in any format, the formats he has played for it and is rated in)."""
    first, fmts = {}, {}
    for f in FORMATS:
        if f == "test" and nation in NO_TESTS:
            continue
        rated = ratings(f)["players"]
        for pid, by in history._intl_years(f).items():
            ys = [y for y, teams in by.items() if teams.get(nation)]
            if ys:
                first[pid] = min(first.get(pid, 9999), min(ys))
                if pid in rated:
                    fmts.setdefault(pid, []).append(f)
    if nation == "Afghanistan":
        rows, out = load_years("t20"), []
        for pid in pathway.t20_squads()[nation]:
            ys = career.rated_years(rows, pid)
            out.append((pid, ys[0] if ys else last_year() - 5, ("t20", "odi")))
        return tuple(out)
    return tuple(sorted((pid, first[pid], tuple(fs)) for pid, fs in fmts.items()))


@lru_cache(maxsize=None)
def _profile(pid: str, first: int) -> tuple[int, dict]:
    """(year of birth, format -> his typical log age factor per side and metric) of a real man."""
    born = test_career._births().get(pid) or first - test_career.tables()["debut_age"]
    return born, {f: career.age_ref(load_years(f), pid, born, _tables(f)) for f in FORMATS}


def _tables(fmt: str) -> dict:
    return test_career.tables() if fmt == "test" else career.tables()


def debut_rate(nation: str) -> float:
    """Men who really began for the nation, a year."""
    if nation == "Afghanistan":
        return 2.0
    hi = last_year()
    return sum(hi - RATE_YEARS < y <= hi for _, y, _ in _debuts(nation)) / RATE_YEARS


@lru_cache(maxsize=None)
def base(fmt: str) -> dict:
    return baseline(fmt, {"t20": "t20i_full", "odi": "odi", "test": "test"}[fmt], history.last_year(fmt))


def value(p, fmt: str) -> float:
    return sum(test_value.value_parts(p, base(fmt)) if fmt == "test" else value_parts(p, fmt, base(fmt)))


def pick(men: list, fmt: str) -> list:
    """A squad of 15 from engine players: the XI, then a keeper, a batter, a fast bowler, and the best bowler (fast if short of
    them)."""
    from .player_career import group_of
    order = sorted(men, key=lambda p: -value(p, fmt))
    xi = {p.id for p in (test_selection.choose(men, base(fmt)) if fmt == "test" else choose(men, fmt, base(fmt))) or order[:11]}
    out = [p for p in order if p.id in xi]
    fast = lambda p: group_of(p, fmt) == "bowl" and p.bowl_type != "spin"
    short = sum(map(fast, out)) < PACE_BOWLERS
    for ok in (lambda p: p.keeper, lambda p: group_of(p, fmt) == "bat", fast, fast if short else lambda p: group_of(p, fmt) == "bowl"):
        left = [p for p in order if p not in out]
        out += [next((p for p in left if ok(p)), None) or left[0]] if left else []
    return out[:SQUAD]


class Nations:
    KEYS = ("seed", "year", "players", "squads", "data")

    def __init__(self, seed: int, year: int, now: int | None = None, data: int | None = None):
        """The sides as they are in the last year of the data, called `year`, then as many years on as it takes to be at `now`.
        data: as they were in that year instead."""
        self.seed, self.year, self.players, self.squads, self.data = seed, year, {}, {}, data
        hi = data or last_year()
        for n in NATIONS:
            for pid, first, fmts in _debuts(n):
                if first > hi and (n != "Afghanistan" or year - _profile(pid, first)[0] < 18):
                    continue
                got = [f for f in fmts if n == "Afghanistan" or self._plays(pid, n, f, hi, year)]
                if got:
                    self._add(pid, pid, ratings(got[0])["players"].get(pid, {}).get("name") or rated_player(got[0], pid).name, n, first, got, _profile(pid, first)[0])
        self._draw()
        for _ in range((now or year) - year):
            self.advance()

    @staticmethod
    def _plays(pid: str, nation: str, fmt: str, hi: int, year: int) -> bool:
        """Did he play for the nation then? An older man must have gone on doing so from that year."""
        by = {y: teams.get(nation, 0) for y, teams in (history._intl_years(fmt).get(pid) or {}).items()}
        age = year - _profile(pid, hi)[0]
        return sum(n for y, n in by.items() if y >= hi) >= (LATELY if age >= VETERAN else 0.1) and any(n for y, n in by.items() if y <= hi) \
            or age < YOUNG and any(by.get(y) for y in range(hi - START + 1, hi + 1))

    def _rng(self, *key) -> random.Random:
        return random.Random(zlib.crc32("|".join(map(str, (self.seed, "nations") + key)).encode()))

    def _add(self, pid: str, src: str, name: str, nation: str, first: int, fmts, born: int) -> None:
        self.players[pid] = {"src": src, "first": first, "name": name, "nation": nation, "born": born, "fmts": list(fmts), "form": {}, "caps": {}, "last": self.year}

    def _draw(self) -> None:
        dr = {f: _tables(f)["drift"] for f in FORMATS}
        for pid, r in self.players.items():
            rng = self._rng("form", self.year, pid)
            r["form"] = {f: {s: {m: round(rng.gauss(0.0, dr[f][s][m]["sigma"]), 4) for m in ("runs", "wkt")} for s in ("bat", "bowl")} for f in r["fmts"]}
        self.squads = {}

    def age(self, pid: str) -> int:
        return self.year - self.players[pid]["born"]

    def pool(self, nation: str, fmt: str | None = None) -> list[str]:
        return [p for p, r in self.players.items() if r["nation"] == nation and (fmt is None or fmt in r["fmts"])]

    def player(self, pid: str, fmt: str, form: bool = True):
        """The man in a match of the format this year: his rating, moved by his age and (form) by the form he is in."""
        r = self.players[pid]
        p, t, ref = rated_player(fmt, r["src"]), _tables(fmt), _profile(r["src"], r["first"])[1][fmt]
        p.id, p.name = pid, r["name"]
        p.caps = (0 if pid != r["src"] else p.caps if not self.data else self._played(pid, fmt)) + r["caps"].get(fmt, 0)
        f = lambda s, m: 1 + r["form"].get(fmt, {}).get(s, {}).get(m, 0.0) if form else 1.0
        scale_indexes(p, {s: {m: math.exp(career.log_f(s, m, self.age(pid), t) - ref[s][m]) * f(s, m) for m in METRICS} for s in ("bat", "bowl")})
        return p

    def _played(self, pid: str, fmt: str) -> int:
        """His matches before the career began."""
        return round(sum(sum(teams.values()) for y, teams in (history._intl_years(fmt).get(pid) or {}).items() if y <= self.data))

    def squad(self, nation: str, fmt: str) -> list[str]:
        """The nation's squad of this year: the same men whenever it is asked for."""
        key = f"{nation}|{fmt}"
        if key not in self.squads:
            men = [self.player(p, fmt, False) for p in self.pool(nation, fmt)]
            if len(men) < 11 or not any(p.keeper for p in men):      # a nation short of men for a format: its men of the others
                men += [self.player(p, fmt, False) for p in self.pool(nation) if fmt not in self.players[p]["fmts"]]
            self.squads[key] = [p.id for p in pick(men, fmt)]
        return self.squads[key]

    def side(self, nation: str, fmt: str) -> list:
        return [self.player(p, fmt) for p in self.squad(nation, fmt)]

    # ---------------------------------------------------------------- a year passes
    def advance(self) -> None:
        for n in NATIONS:
            for f in FORMATS:
                if f != "test" or n not in NO_TESTS:
                    for pid in self.squad(n, f):
                        r = self.players[pid]
                        r["last"], r["caps"][f] = self.year, r["caps"].get(f, 0) + EXPERIENCE[f]
        self.year += 1
        hz = test_career.tables()["retire"]
        for pid in list(self.players):
            a = self.age(pid)
            if a >= OLDEST or self.year - self.players[pid]["last"] > IDLE or a >= SAFE and self._rng("retire", self.year, pid).random() < hz.get(str(a), 0.0):
                del self.players[pid]
        for n in NATIONS:
            self._newcomers(n)
        self._draw()

    def _newcomers(self, nation: str) -> None:
        real = bool(self.data) and self.year <= last_year() and nation != "Afghanistan"
        if real:                               # the men who really began this year
            for pid, first, fmts in _debuts(nation):
                if first == self.year and pid not in self.players:
                    self._add(pid, pid, ratings(fmts[0])["players"][pid]["name"], nation, first, fmts, _profile(pid, first)[0])
        men = [d for d in _debuts(nation) if d[1] >= (COPY_FROM if nation != "Afghanistan" else 0)]
        rng, rate, here = self._rng("new", self.year, nation), debut_rate(nation), self.pool(nation)
        names = [self.players[p]["name"] for p in here if " " in self.players[p]["name"]] + list(pathway.nation_names(nation))
        taken = {r["name"] for r in self.players.values()} | {rated["name"] for f in FORMATS for rated in ratings(f)["players"].values()}
        short = [f for f in FORMATS if (f != "test" or nation not in NO_TESTS) and sum(self.players[p]["src"] in _keepers(f) and self.age(p) < 35 for p in self.pool(nation, f)) < KEEPERS]
        for k in range(max(bool(short), 0 if real else min(POOL - len(here), int(rate) + (rng.random() < rate - int(rate))))):
            keep = [d for d in men if short[0] in d[2] and d[0] in _keepers(short[0])] if k == 0 and short else []
            src, first, fmts = rng.choice(keep or men)
            born = self.year - max(18, min(33, first - _profile(src, first)[0]))
            self._add(f"n{self.year}-{NATIONS.index(nation)}{k:02d}", src, pathway.name(rng, names, taken), nation, first, fmts, born)

    # ---------------------------------------------------------------- storage
    def to_json(self) -> dict:
        return {k: getattr(self, k) for k in self.KEYS}

    @classmethod
    def from_json(cls, d: dict) -> "Nations":
        n = cls.__new__(cls)
        for k in cls.KEYS:
            setattr(n, k, d.get(k))
        return n
