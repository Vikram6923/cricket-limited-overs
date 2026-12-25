"""Domestic first-class seasons: the County Championship, the Sheffield Shield and the Plunket Shield.

    from engine.first_class import season, play_first_class
    res = play_first_class(season("cch", "2025"), seed=1)

A season (data/first_class_seasons.json, scripts/build_first_class_presets.py) carries its real divisions, squads
(everyone who played for the side that season), home grounds and fixtures. Every match is a four-day game
(engine/test_match.py) in the competition's own conditions (its baseline in data/ratings_test.json) and the home
country's weather, with no home edge (both sides are from that country). What the competitions do differently:

- points (RULES): a win, a draw and a tie are worth what that competition and year give, plus bonus points for
  the first innings of each side up to a number of overs (County Championship and Plunket Shield 110, Sheffield
  Shield 100): batting points at run thresholds (the Sheffield Shield: 0.01 a run over 200) and bowling points at
  wicket thresholds (the Sheffield Shield: 0.1 a wicket). Bonus points are won whatever the result;
- the table is ordered by points, then wins, then the runs-per-wicket ratio (engine/test_tournament.py);
- the County Championship has two divisions: the top of Division One are champions, and the season's real
  number of sides go up from Division Two and down from Division One;
- the Sheffield Shield ends with a five-day final between the top two, at the home of the side on top; a drawn
  final goes to the side with more first-innings bonus points in it (from 2018-19; before, and when those are
  level, to the side on top);
- the Plunket Shield has no final: the top of the table wins it.

Sources for the rules: https://www.ecb.co.uk/news/846404/how-does-the-county-championship-scoring-system-work,
https://wisden.com/series/county-championship-2025/cricket-news/explained-how-does-the-county-championship-points-system-work,
https://www.cricket.com.au/news/3295450 (drawn Shield final), https://en.wikipedia.org/wiki/Plunket_Shield.
"""
from __future__ import annotations

import json
from collections import Counter
from functools import lru_cache
from pathlib import Path

from .leagues import FIRST_CLASS
from .test_series import summary_card
from .test_tournament import TestRunner
from .tournament import team_spec

ROOT = Path(__file__).resolve().parent.parent
PATH = ROOT / "data" / "first_class_seasons.json"
FMT = "test"
DAY_OVERS = 96                  # the minimum day's overs in all three competitions


def rules(comp: str, year: int) -> dict:
    """The points and match length of a competition in a season's year.

    bat: run thresholds worth one batting point each, or {"per_run": p, "over": r}; bowl: wicket thresholds worth
    one bowling point each, or {"per_wkt": p}; overs: the first-innings overs the bonus points count."""
    if comp == "cch":
        return {"win": 16, "draw": 5 if year <= 2019 or year == 2023 else 8, "tie": 8, "overs": 110,
                "bat": [200, 250, 300, 350, 400] if year <= 2022 else [250, 300, 350, 400, 450],
                "bowl": [3, 6, 9], "days": 4, "final": None}
    if comp == "ssh":
        return {"win": 6, "draw": 1, "tie": 3, "overs": 100, "bat": {"per_run": 0.01, "over": 200},
                "bowl": {"per_wkt": 0.1}, "days": 4,
                "final": {"days": 5, "draw": "bonus" if year >= 2018 else "placed"}}
    if comp == "pks":
        return {"win": 12, "draw": 0, "tie": 6, "overs": 110, "bat": [200, 250, 300, 350],
                "bowl": [3, 5, 7, 9], "days": 4, "final": None}
    raise ValueError(f"not a first-class competition: {comp!r} (have {sorted(FIRST_CLASS)})")


@lru_cache(maxsize=1)
def competitions() -> dict:
    return json.loads(PATH.read_text(encoding="utf-8")) if PATH.exists() else {}


def season(comp: str, name: str | None = None) -> dict | None:
    """One season (the newest if name is None), with the competition's code and label."""
    c = competitions().get(comp)
    if not c:
        return None
    s = next((x for x in c["seasons"] if x["season"] == name), None) if name else c["seasons"][0]
    return {**s, "comp": comp, "label": c["label"]} if s else None


# ------------------------------------------------------------------------------------------------- points

def _at(inn: dict, overs: int) -> tuple[int, int]:
    """(runs, wickets) of an innings at the end of `overs` overs, or at its end if that came first."""
    runs = wkts = 0
    for o in inn.get("overs_log") or []:
        if o["over"] > overs:
            break
        runs, wkts = o["total"], o["wickets"]
    else:
        return inn["runs"], inn["wickets"]
    return runs, wkts


def bonus_points(card: dict, r: dict) -> dict:
    """{side: [batting points, bowling points]} from the two first innings (r: rules())."""
    out = {t: [0.0, 0.0] for t in card["teams"]}
    seen = set()
    for inn in card["innings"]:
        if inn["team"] in seen:
            continue
        seen.add(inn["team"])
        runs, wkts = _at(inn, r["overs"])
        b = r["bat"]
        bat = (max(runs - b["over"], 0) * b["per_run"]) if isinstance(b, dict) else sum(runs >= x for x in b)
        w = r["bowl"]
        bowl = wkts * w["per_wkt"] if isinstance(w, dict) else sum(wkts >= x for x in w)
        out[inn["team"]][0] += round(bat, 2)
        out[inn["bowling_team"]][1] += round(bowl, 2)
    return out


def fc_table(cards: list[dict], teams: list[str], r: dict) -> list[dict]:
    """A division's table: played, won, lost, drawn, tied, batting and bowling points, points; "nrr" holds the
    runs-per-wicket ratio (the last tie-break), as in engine/test_tournament.test_table."""
    rows = {t: {"team": t, "played": 0, "won": 0, "lost": 0, "drawn": 0, "tied": 0, "no_result": 0,
                "bat_pts": 0.0, "bowl_pts": 0.0, "points": 0.0,
                "runs_for": 0, "wkts_for": 0, "runs_against": 0, "wkts_against": 0} for t in teams}
    for c in cards:
        if not all(n in rows for n in c["teams"]):
            continue
        for inn in c["innings"]:
            rows[inn["team"]]["runs_for"] += inn["runs"]
            rows[inn["team"]]["wkts_for"] += inn["wickets"]
            rows[inn["bowling_team"]]["runs_against"] += inn["runs"]
            rows[inn["bowling_team"]]["wkts_against"] += inn["wickets"]
        for t, (bat, bowl) in bonus_points(c, r).items():
            rows[t]["bat_pts"] += bat
            rows[t]["bowl_pts"] += bowl
            rows[t]["points"] += bat + bowl
        res = c["result"]
        for n in c["teams"]:
            rows[n]["played"] += 1
        if res.get("type") == "win":
            rows[res["winner"]]["won"] += 1
            rows[res["winner"]]["points"] += r["win"]
            rows[res["loser"]]["lost"] += 1
        else:
            k = "tied" if res.get("type") == "tie" else "drawn"
            for n in c["teams"]:
                rows[n][k] += 1
                rows[n]["points"] += r["tie" if k == "tied" else "draw"]
    out = []
    for x in rows.values():
        f = x["runs_for"] / max(x["wkts_for"], 1)
        a = x["runs_against"] / max(x["wkts_against"], 1)
        x["nrr"] = round(f / a, 3) if a else 0.0
        for k in ("bat_pts", "bowl_pts", "points"):
            x[k] = round(x[k], 2)
        x["for"] = f"{x['runs_for']}/{x['wkts_for']}"
        x["against"] = f"{x['runs_against']}/{x['wkts_against']}"
        out.append(x)
    out.sort(key=lambda x: (-x["points"], -x["won"], -x["nrr"], x["team"]))
    for i, x in enumerate(out, 1):
        x["pos"] = i
    return out


# ------------------------------------------------------------------------------------------------- fixtures

def round_robin(names: list[str], games: int) -> list[list[tuple[str, str]]]:
    """Rounds of (home, away) in which every side plays `games` matches: everyone once (the circle method), then
    return matches with home and away swapped, round by round, until each side has its games. With an odd
    number of sides one side rests each round."""
    sides = list(names) + ([None] if len(names) % 2 else [])
    n = len(sides)
    first = []
    for r in range(n - 1):
        pairs = []
        for i in range(n // 2):
            a, b = sides[i], sides[n - 1 - i]
            if a is not None and b is not None:
                pairs.append((a, b) if (r + i) % 2 == 0 else (b, a))
        first.append(pairs)
        sides = [sides[0]] + [sides[-1]] + sides[1:-1]
    rounds = list(first)
    played = Counter(t for rnd in first for p in rnd for t in p)
    for rnd in first:
        if all(played[t] >= games for t in names):
            break
        back = [(b, a) for a, b in rnd if played[a] < games and played[b] < games]
        for a, b in back:
            played[a] += 1
            played[b] += 1
        if back:
            rounds.append(back)
    return rounds


def fixtures(s: dict, division: str) -> list[tuple[str, str]]:
    """(home, away) of a division in the order played: the season's real fixtures where the data has them all,
    otherwise a round robin of its real number of games a side."""
    real = (s.get("fixtures") or {}).get(division)
    if real:
        return [tuple(f) for f in real]
    names = s["divisions"][division]
    return [f for rnd in round_robin(names, s["games"][division]) for f in rnd]


def match_total(s: dict) -> int:
    """How many matches a season plays (for progress bars)."""
    n = sum(len(fixtures(s, d)) for d in s["divisions"])
    return n + (1 if rules(s["comp"], s["year"])["final"] else 0)


# ------------------------------------------------------------------------------------------------- playing

class FirstClassRunner(TestRunner):
    """A season's matches: at the home side's grounds in rotation, in the home country's weather."""

    def __init__(self, s: dict, seed, control=None, skill=None, match_kw=None):
        super().__init__(s["comp"], s["year"], seed, None, None, None, control, skill, match_kw)
        self.grounds = {t["name"]: t.get("grounds") or [] for t in s["teams"]}
        self.country = FIRST_CLASS[s["comp"]].home

    def ground(self, home: dict, knockout: bool) -> tuple:
        pool = self.grounds.get(home["name"]) or []
        if not pool:
            return None, self.country
        k = self.hosted[home["name"]]
        self.hosted[home["name"]] += 1
        return pool[k % len(pool)], self.country


def play_first_class(s: dict, seed: int | None = None, on_match=None, control: dict | None = None,
                     skill: dict | None = None, **kw) -> dict:
    """Play a season (season()). kw goes to every match (engine/test_match.py: day_night ...). The result has the
    shape of a tournament's (engine/tournament.py), with a table per division and the final as the knockouts (the
    Sheffield Shield); "first_class" has the rules, "promoted" and "relegated" (the County Championship) and the
    real season's outcome."""
    comp, year = s["comp"], s["year"]
    r = rules(comp, year)
    by_name = {}
    for t in s["teams"]:
        sp = team_spec(FMT, {"name": t["name"], "squad": t["players"]})
        sp["nation"] = t["name"]                    # no home edge: both sides are the host country's
        by_name[t["name"]] = sp
    run = FirstClassRunner(s, seed, control, skill, {"days": r["days"], "day_overs": DAY_OVERS, **kw})
    run.on_match = on_match
    divs = list(s["divisions"])
    lists = {d: fixtures(s, d) for d in divs}
    # the divisions play side by side, a round of each in turn, as a real season's calendar does
    order, i = [], 0
    while any(i < len(f) for f in lists.values()):
        for d in divs:
            if i < len(lists[d]):
                order.append((d, lists[d][i]))
        i += 1
    for d, (h, a) in order:
        run.play(by_name[h], by_name[a], d)
    tables = {d: fc_table([c for c in run.cards if c["stage"] == d], s["divisions"][d], r) for d in divs}
    top = tables[divs[0]]
    knockouts = []
    winner, runner_up = top[0]["team"], top[1]["team"] if len(top) > 1 else None
    if r["final"]:
        f1, f2 = top[0]["team"], top[1]["team"]
        run.match_kw["days"] = r["final"]["days"]
        c = run.play(by_name[f1], by_name[f2], "Final")
        res = c["result"]
        if not res.get("winner"):
            w, why = f1, "as the side on top of the table"
            if r["final"]["draw"] == "bonus":
                bp = {t: sum(v) for t, v in bonus_points(c, r).items()}
                if bp[f1] != bp[f2]:
                    w = max(bp, key=bp.get)
                    why = f"on first-innings bonus points ({bp[w]:g} to {bp[f2 if w == f1 else f1]:g})"
            c["result"] = {**res, "winner": w, "loser": f2 if w == f1 else f1, "by": res["type"],
                           "text": f"{res['text']} - {w} win the Shield {why}"}
        c["knockout"] = True
        winner, runner_up = c["result"]["winner"], c["result"]["loser"]
        knockouts.append({"stage": "Final", "match_no": c["match_no"], "teams": [f1, f2], "winner": winner,
                          "result": c["result"]["text"]})
    promoted = relegated = []
    if len(divs) > 1:
        relegated = [x["team"] for x in tables[divs[0]][len(tables[divs[0]]) - s.get("down", 0):]] \
            if s.get("down") else []
        promoted = [x["team"] for x in tables[divs[1]][:s.get("up", 0)]]
    stats = run.stats(run.cards)
    return {"kind": "tournament", "format": FMT, "competition": comp, "year": year, "seed": run.seed,
            "season": s["season"], "label": s.get("label") or FIRST_CLASS[comp].label,
            "settings": {"rounds": 2, "groups": {d: list(s["divisions"][d]) for d in divs},
                         "knockout": "final" if r["final"] else "none", "win_points": r["win"], "advance": None},
            "first_class": {"cup": comp, "season": s["season"], "rules": r, "divisions": divs,
                            "promoted": promoted, "relegated": relegated, "real": s.get("real") or {}},
            "teams": [n for d in divs for n in s["divisions"][d]], "tables": tables, "knockouts": knockouts,
            "super_league": {},
            "winner": winner, "runner_up": runner_up,
            "player_of_series": stats["mvp"]["official"][0] if stats["mvp"]["official"] else None,
            "fixtures": [summary_card(x) for x in run.cards], "matches": run.cards, **stats}


def real_table(s: dict, cards: list[dict]) -> dict:
    """Helper for the presets script: tables of real matches (cards in the engine's shape)."""
    r = rules(s["comp"], s["year"])
    return {d: fc_table([c for c in cards if c.get("stage") == d], names, r) for d, names in s["divisions"].items()}

