"""Playing abroad in a career as one player: the franchise leagues of other countries.

An Indian who still plays in India may not play in them (the board's rule), so going is a decision for the end of a
season and for good (a man of another country simply goes, when his own league is not on): he leaves his state, the IPL and India, whose seasons go on without him. From then on up to three
leagues a year (WINDOWS) may sign him as one of a side's overseas men, in the place of the weakest of them of his kind,
if he is thought better than that man and than ENTRY of those the league has.

The sides are those of each league's last season in the data, and do not age. The T20
Blast is left out (18 counties, hardly any overseas men in the data), and the PSL, where no Indian plays. ASSUMED: the
capitals here; the pay is a rough middle of what the leagues are known to pay."""
from __future__ import annotations

from functools import lru_cache

from . import life
from .auction import league_data
from .data import baseline, player as rated_player
from .leagues import LEAGUES
from .state_career import ME

FMT = "t20"
AGE = 30                         # he may go from this age
MATCHES = 25                     # and after this many for his state and in the IPL: they must have heard of him
ENTRY = 0.3
WINDOWS = {"away_summer": ("mlc", "lpl"), "away_autumn": ("cpl",), "away_winter": ("sat", "ilt", "bbl", "bpl")}
PAY = {"mlc": 120, "lpl": 40, "cpl": 80, "sat": 130, "ilt": 150, "bbl": 120, "bpl": 50}         # lakh a season


@lru_cache(maxsize=1)
def sides() -> dict:
    """league -> its last season's teams."""
    data = league_data()
    return {k: data[k]["seasons"][0]["teams"] for ks in WINDOWS.values() for k in ks}


def _name(t: dict, d: dict | None = None) -> str:
    """A side's name: the franchise's ("St Lucia Kings"), without the season of the data. d: what he has signed for; in a
    career saved before the names were plain it has the season in it ("St Lucia Kings 2026"), and then all of its league are called so until it is over."""
    old = d and any(d["team"] == x["name"] != x.get("franchise") for x in sides()[d["league"]])
    return t["name"] if old else t.get("franchise") or t["name"]


# where the home league is played: a man cannot be in two places
BUSY = {"bbl": "away_winter", "sat": "away_winter", "bpl": "away_winter", "ssm": "away_winter", "ntb": "away_summer", "lpl": "away_summer",
        "cpl": "away_autumn"}


def known(c) -> bool:
    return sum(c.totals.get(k, {}).get("m", 0) for k in ("state", "ipl")) >= MATCHES


def windows(c) -> list[str]:
    """The parts of the year in which he may be in a league abroad. Only India keeps its players at home."""
    if c.foreign:
        return [w for w in WINDOWS if w != BUSY.get(c.world.league)] if known(c) else []
    return list(WINDOWS) if c.abroad else []


def offers(c, window: str) -> list[dict]:
    """The leagues of this part of the year that would sign him, the best paid first:
    {"league", "team", "out": the man whose place he takes, "pay"}."""
    me, got = c.rows([ME])[0], []
    for lg in WINDOWS[window]:
        men = {_name(t): [r for r in c.rows([rated_player(FMT, p) for p in t["overseas"]]) if r["group"] == me["group"]]
               for t in sides()[lg]}
        vals = sorted(r["value"] for rows in men.values() for r in rows)
        if not vals or me["value"] <= vals[int(len(vals) * ENTRY)]:
            continue
        team, last = min(((t, rows[-1]) for t, rows in men.items() if rows), key=lambda x: (x[1]["value"], x[0]))
        if me["value"] > last["value"]:
            got.append({"league": lg, "team": team, "out": last["id"], "pay": PAY[lg]})
    return sorted(got, key=lambda o: -o["pay"])


def may_go(c) -> bool:
    return not c.foreign and not c.abroad and c.age >= AGE and known(c) and any(offers(c, w) for w in WINDOWS)


def go(c) -> None:
    """He leaves Indian cricket."""
    if not may_go(c):
        raise ValueError("No league abroad would sign you now.")
    c.world.squads[c.state].pop(ME, None)
    for sq in c.ipl.squads.values():
        sq.pop(ME, None)
    c.ipl.free.pop(ME, None)
    c.life.update(leads=[], lead_team=None, rival=None)
    c.trust, c.owe = 55.0, 0
    c.mark("abroad", "Leaves Indian cricket to play in the leagues abroad.")


def sign(c, window: str) -> bool:
    """A part of the year with leagues in it: does one of them sign him? Asked once (PlayerCareer._select)."""
    got = offers(c, window) if window in windows(c) and not c.busy(window) else []
    if not got:
        return False
    deal = c.picked[window] = got[0]
    c.life["stuck"] = -1                       # the new year adds one: he had a place
    c.owe = 1
    life.pay(c, deal["pay"], "contract")
    c.say(f"Signs for {deal['team']} in the {LEAGUES[deal['league']].label}.")
    c.mark(f"abroad_{deal['league']}", f"A first season in the {LEAGUES[deal['league']].label}.")
    return True


def deal(c) -> dict | None:
    """What he has signed for in this part of the year."""
    return c.picked.get(c.key()) if c.key() in WINDOWS else None


def event(c, d: dict) -> dict:
    n = len(sides()[d["league"]])
    return {"comp": "abroad", "team": d["team"], "total": n * (n - 1) + 4, "league": d["league"],
            "label": f"{LEAGUES[d['league']].label} {c.year + (c.key() == 'away_winter')}"}


def squad(d: dict) -> list:
    """The others of his side."""
    t = next(t for t in sides()[d["league"]] if _name(t, d) == d["team"])
    return [rated_player(FMT, p) for p in t["players"] if p != d["out"]]


def base(c, d: dict) -> dict:
    return baseline(FMT, d["league"], c.world.cond_year())


def args(c, d: dict, me) -> dict:
    """play_tournament's arguments: everybody twice, then the play-offs, as in the app's league seasons."""
    specs, homes = [], {}
    for t in sides()[d["league"]]:
        name = _name(t, d)
        mine = name == d["team"]
        out = {d["out"]} if mine else set()
        specs.append({"name": name, "squad": [rated_player(FMT, p) for p in t["players"] if p not in out] + ([me] if mine else []),
                      "overseas": [p for p in t["overseas"] if p not in out] + ([ME] if mine else []), "max_overseas": t["max_overseas"]})
        if t.get("home_venue"):
            homes[name] = t["home_venue"]
    return {"teams": specs, "fmt": FMT, "comp": d["league"], "year": c.world.cond_year(), "rounds": 2, "knockout": "ipl", "home_venues": homes}
