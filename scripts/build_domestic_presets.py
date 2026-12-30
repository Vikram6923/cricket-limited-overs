"""Syed Mushtaq Ali Trophy seasons from Cricsheet: squads, real groups, format and venues per season.

    python scripts/build_domestic_presets.py      -> data/domestic_seasons.json

Real seasons are the ones Cricsheet covers well enough to rebuild (2015-16, 2017-18 to 2021-22, 2026-27). For each: the groups as played (read from the matches' event group),
that season's format (FORMATS below, checked against the knockout matches in the data), the group-stage and
knockout venues, and each state's squad = every rated player who played for it that season, most appearances
first. A state with fewer than 11 is topped up with its rated players from the nearest seasons and flagged.

Listed seasons (LISTED: 2016-17, and 2022-23 to 2024-25, of which Cricsheet has a third of the matches or fewer) have the
squads Wikipedia listed at the time (data/raw_stats/state_squads.json, scripts/fetch_state_squads.py) and the men of the
matches Cricsheet has. A listed man is found among the rated players by his article, his date of birth or his name in
the same state (Finder); one who never played in a match of the data has no rating and is left out. A side short of
FULL men gets those who were in the state both before and after the season, then those of the nearest seasons.

"2025-26" has the real groups and format (Wikipedia; Cricsheet has no matches from it):
squads are each rated player's latest state in the data, if he played SMAT in 2022-23 or later or any T20 match
(league or international) since ACTIVE_SINCE, most recent first, from the matches up to that season. (Cricsheet has only a third of SMAT from 2022-23
on, so a domestic-only player can look inactive; both tests together miss fewer.) A state below 11 is filled with
its most recent other players. Transfers since a player's last SMAT match and players with no data are missing,
so it is flagged "latest".
"""
from __future__ import annotations

import json
import re
import sys
import unicodedata
import zipfile
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from build_league_presets import season_of  # noqa: E402
from engine.leagues import LEAGUES, zip_name  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "domestic_seasons.json"
CODE = "sma"
MIN_XI = 11
ACTIVE_SINCE = "2023-07-01"          # "latest" squads: played a T20 anywhere since then
NAMES = {"Himachal": "Himachal Pradesh", "Hyderabad (India)": "Hyderabad", "Keralam": "Kerala"}   # one name per state

# Each real season's format. Groups come from the data; these say what followed (checked against its knockouts).
FORMATS = {
    "2015-16": {"knockout": "super_league", "advance": 2},        # 4 groups -> Super League 4 + 4 -> final
    "2017-18": {"knockout": "super_league", "advance": 2},        # 5 zones -> Super League 5 + 5 -> final
    "2018-19": {"knockout": "super_league", "advance": 2},        # 5 groups -> Super League 5 + 5 -> final
    "2019-20": {"knockout": "super_league_semis", "advance": 2},  # 5 groups -> Super League 5 + 5 -> semis
    # 5 Elite groups + Plate: 5 winners, the 2 best runners-up and the Plate winner -> quarter-finals
    "2020-21": {"knockout": "qf", "advance": 2, "plate": {"knockout": "none", "advance": 1}},
    # 5 Elite groups + Plate: winners straight to the quarter-finals; 5 runners-up + the Plate winner play 3
    # preliminary quarter-finals
    "2021-22": {"knockout": "pre_qf", "advance": 2, "plate": {"knockout": "none", "advance": 1}},
    # 4 Elite groups of 8 -> top 2 to a Super League of two groups of 4 -> final; a Plate of 6 with its own final
    "2026-27": {"knockout": "super_league", "advance": 2, "plate": {"knockout": "final", "advance": 0}},
}
# Real winner and runner-up (Wikipedia; Cricsheet lacks the 2017-18 final).
REAL = {"2015-16": ("Uttar Pradesh", "Baroda"), "2017-18": ("Delhi", "Rajasthan"),
        "2018-19": ("Karnataka", "Maharashtra"), "2019-20": ("Karnataka", "Tamil Nadu"),
        "2020-21": ("Tamil Nadu", "Baroda"), "2021-22": ("Tamil Nadu", "Karnataka"),
        "2025-26": ("Jharkhand", "Haryana")}         # a season not here: from the final in the data
# 2025-26 (Wikipedia): 4 Elite groups of 8 -> top 2 to a Super League of two groups of 4 -> final; Plate of 6,
# top 2 play the Plate final.
LATEST = {
    "season": "2025-26", "year": 2025,
    "groups": {
        "A": ["Mumbai", "Vidarbha", "Andhra", "Kerala", "Railways", "Assam", "Chhattisgarh", "Odisha"],
        "B": ["Madhya Pradesh", "Uttar Pradesh", "Chandigarh", "Jammu & Kashmir", "Hyderabad", "Maharashtra", "Goa",
              "Bihar"],
        "C": ["Baroda", "Bengal", "Gujarat", "Punjab", "Haryana", "Himachal Pradesh", "Services", "Puducherry"],
        "D": ["Delhi", "Saurashtra", "Rajasthan", "Jharkhand", "Karnataka", "Tamil Nadu", "Uttarakhand", "Tripura"],
    },
    "plate": ["Manipur", "Mizoram", "Meghalaya", "Nagaland", "Sikkim", "Arunachal Pradesh"],
    "format": {"knockout": "super_league", "advance": 2, "plate": {"knockout": "final", "advance": 0}},
}

# Seasons whose squads are Wikipedia's lists, with the groups as played (Wikipedia; Cricsheet's group labels agree where it
# has matches). 2022-23 to 2024-25 had no Plate: 5 groups, winners to the quarter-finals, the next five through 3 preliminary ones
# (2022-23) or the best of them straight through too. The engine has 10 sides go on; in 2022-23 the best third-placed one did as well.
LISTED = {
    "2016-17": {"year": 2017, "real": None, "knockout": "super_league", "advance": 2,
                "note": "In life the states only played in their zones, and five zone teams then met for the trophy (East won it). Here the first two "
                        "of every zone play the Super League, as a year later.",
                "groups": {"Central Zone": ["Chhattisgarh", "Madhya Pradesh", "Railways", "Rajasthan", "Uttar Pradesh", "Vidarbha"],
                           "East Zone": ["Assam", "Bengal", "Jharkhand", "Odisha", "Tripura"],
                           "North Zone": ["Delhi", "Haryana", "Himachal Pradesh", "Jammu & Kashmir", "Punjab", "Services"],
                           "South Zone": ["Andhra", "Goa", "Hyderabad", "Karnataka", "Kerala", "Tamil Nadu"],
                           "West Zone": ["Baroda", "Gujarat", "Maharashtra", "Mumbai", "Saurashtra"]}},
    "2022-23": {"year": 2022, "real": ("Mumbai", "Himachal Pradesh"), "knockout": "pre_qf", "advance": 2, "groups": {
        "A": ["Assam", "Madhya Pradesh", "Mizoram", "Mumbai", "Railways", "Rajasthan", "Uttarakhand", "Vidarbha"],
        "B": ["Delhi", "Goa", "Hyderabad", "Manipur", "Puducherry", "Punjab", "Tripura", "Uttar Pradesh"],
        "C": ["Arunachal Pradesh", "Haryana", "Jammu & Kashmir", "Karnataka", "Kerala", "Maharashtra", "Meghalaya", "Services"],
        "D": ["Andhra", "Baroda", "Bihar", "Gujarat", "Himachal Pradesh", "Nagaland", "Saurashtra"],
        "E": ["Bengal", "Chandigarh", "Chhattisgarh", "Jharkhand", "Odisha", "Sikkim", "Tamil Nadu"]}},
    "2023-24": {"year": 2023, "real": ("Punjab", "Baroda"), "knockout": "pre_qf", "advance": 2, "groups": {
        "A": ["Baroda", "Chhattisgarh", "Haryana", "Hyderabad", "Jammu & Kashmir", "Meghalaya", "Mizoram", "Mumbai"],
        "B": ["Assam", "Bihar", "Chandigarh", "Himachal Pradesh", "Kerala", "Odisha", "Services", "Sikkim"],
        "C": ["Andhra", "Arunachal Pradesh", "Goa", "Gujarat", "Manipur", "Punjab", "Railways", "Saurashtra"],
        "D": ["Bengal", "Jharkhand", "Maharashtra", "Puducherry", "Rajasthan", "Uttarakhand", "Vidarbha"],
        "E": ["Delhi", "Karnataka", "Madhya Pradesh", "Nagaland", "Tamil Nadu", "Tripura", "Uttar Pradesh"]}},
    "2024-25": {"year": 2024, "real": ("Mumbai", "Madhya Pradesh"), "knockout": "pre_qf", "advance": 2, "groups": {
        "A": ["Bengal", "Bihar", "Hyderabad", "Madhya Pradesh", "Meghalaya", "Mizoram", "Punjab", "Rajasthan"],
        "B": ["Baroda", "Gujarat", "Karnataka", "Saurashtra", "Sikkim", "Tamil Nadu", "Tripura", "Uttarakhand"],
        "C": ["Arunachal Pradesh", "Delhi", "Haryana", "Himachal Pradesh", "Jammu & Kashmir", "Jharkhand", "Manipur", "Uttar Pradesh"],
        "D": ["Assam", "Chandigarh", "Chhattisgarh", "Odisha", "Puducherry", "Railways", "Vidarbha"],
        "E": ["Andhra", "Goa", "Kerala", "Maharashtra", "Mumbai", "Nagaland", "Services"]}},
}
FULL = 15                            # men a listed season's side should have


def load_matches() -> list[dict]:
    path = ROOT / "data" / "raw" / zip_name(CODE)
    with zipfile.ZipFile(path) as zf:
        games = [json.loads(zf.read(n))["info"] for n in zf.namelist() if n.endswith(".json")]
    games = [i for i in games if i.get("gender") == "male"]
    for i in games:
        i["teams"] = [NAMES.get(t, t) for t in i["teams"]]
        i["players"] = {NAMES.get(t, t): v for t, v in i["players"].items()}
        i["_season"] = season_of(i["dates"][0], LEAGUES[CODE].start)
    return sorted(games, key=lambda i: i["dates"][0])


def appearances(games: list[dict], rated: set) -> dict:
    """season -> team -> Counter of rated players' appearances."""
    out: dict = defaultdict(lambda: defaultdict(Counter))
    for i in games:
        reg = i["registry"]["people"]
        for team, names in i["players"].items():
            for n in names:
                if reg.get(n) in rated:
                    out[i["_season"]][team][reg[n]] += 1
    return out


def squad(apps: dict, season: str, team: str, seasons: list[str]) -> tuple[list[str], int]:
    """The season's players; topped up to 11 from the nearest seasons (returns how many were added)."""
    ids = [p for p, _ in apps[season][team].most_common()]
    added = 0
    if len(ids) < MIN_XI:
        k = seasons.index(season)
        for d in sorted(range(len(seasons)), key=lambda j: (abs(j - k), j)):
            for p, _ in apps[seasons[d]][team].most_common():
                if len(ids) >= MIN_XI:
                    break
                if p not in ids:
                    ids.append(p)
                    added += 1
    return ids, added


def venue_lists(games: list[dict]) -> tuple[list[str], list[str]]:
    group = Counter(i.get("venue", "") for i in games if not i.get("event", {}).get("stage"))
    ko = Counter(i.get("venue", "") for i in games if i.get("event", {}).get("stage"))
    return [v for v, _ in group.most_common() if v], [v for v, _ in ko.most_common() if v]


def real_season(season: str, games: list[dict], apps: dict, seasons: list[str]) -> dict:
    fmt = FORMATS[season]
    labelled: dict = defaultdict(set)
    for i in games:
        e = i.get("event", {})
        if e.get("group") and not e.get("stage"):
            for t in i["teams"]:
                labelled[e["group"]].add(t)
    plate_label = next((g for g in labelled if "plate" in g.lower()), None)
    if any(g.startswith("Elite") for g in labelled):         # "A" and "B" are then the Super League's
        labelled = {g: v for g, v in labelled.items() if g.startswith("Elite") or g == plate_label}
    elite = {g: sorted(v) for g, v in sorted(labelled.items()) if g != plate_label}
    teams = []
    for t in sorted({t for v in labelled.values() for t in v}):
        ids, added = squad(apps, season, t, seasons)
        teams.append({"name": t, "players": ids, "short": len(ids) < MIN_XI, "topped_up": added})
    venues, ko_venues = venue_lists(games)
    plate = None
    if plate_label:
        plate = {**fmt["plate"], "teams": sorted(labelled[plate_label]), "group_name": plate_label}
    w, r = REAL.get(season) or real_final(games)
    return {"season": season, "year": int(max(i["dates"][0] for i in games)[:4]), "squads": "real",
            "format": {"groups": elite, "advance": fmt["advance"], "knockout": fmt["knockout"], "win_points": 4,
                       "plate": plate},
            "teams": teams, "venues": venues, "knockout_venues": ko_venues, "impact_player": False,
            "real": {"winner": w, "runner_up": r}, "matches_in_data": len(games)}


def real_final(games: list[dict]) -> tuple[str, str]:
    """Winner and runner-up of the final in the data."""
    i = next(i for i in games if i.get("event", {}).get("stage") == "Final")
    o = i["outcome"]
    w = NAMES.get(o.get("winner") or o["eliminator"], o.get("winner") or o.get("eliminator"))
    return w, next(t for t in i["teams"] if t != w)


@lru_cache(maxsize=None)
def words(name: str) -> tuple:
    return tuple(re.findall(r"[a-z]+", unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()))


def same_name(listed: str, known: str) -> bool:
    """Is "Mohammed Shami Ahmed" "Mohammed Shami", or "Venkatesh Iyer" "VR Iyer"? Every whole word of the known name is in
    the other, and its initials do not speak against the first name."""
    a, b = words(listed), words(known)
    if not a or not b:
        return False
    whole = [w for w in b if len(w) > 3 or w == b[-1]]
    if not all(w in a for w in whole):
        return False
    first = next((w for w in b if w not in whole), None)
    rest = [w for w in a if w not in whole]
    return first is None or not rest or any(w[0] in first or w == first for w in rest)


COMMON = {"singh", "kumar", "khan", "sharma", "patel", "yadav", "das"}       # too many men have them to tell one by


class Finder:
    """The rated player a man of Wikipedia's lists is."""

    def __init__(self, rated: dict, apps: dict):
        raw = lambda f: json.loads((ROOT / "data" / "raw_stats" / f).read_text(encoding="utf-8"))
        styles, details, births = raw("styles.json"), raw("player_details.json"), raw("birth_dates.json")
        self.states: dict = defaultdict(set)
        for teams in apps.values():
            for st, men in teams.items():
                for pid in men:
                    self.states[pid].add(st)
        self.names, self.born, self.article = {}, {}, {}
        for pid, r in rated.items():
            if pid not in self.states and r.get("team") != "India":
                continue
            s, d = styles.get(pid) or {}, details.get(pid) or {}
            self.names[pid] = [n for n in (r["name"], d.get("name")) if n]
            self.born[pid] = births.get(pid) or d.get("dob") or s.get("dob") or r.get("dob")
            for t in (s.get("wiki_title"), d.get("title")):
                if t:
                    self.article.setdefault(t, pid)

    @staticmethod
    def shares(a: str, b: str) -> bool:
        """Have two names a word in common, and more than "Singh" if their first letters differ?"""
        both = {w for w in words(a) if len(w) > 2} & set(words(b))
        return bool(both - COMMON) or bool(both) and words(a)[0][0] == words(b)[0][0]

    def find(self, name: str, born: str | None, article: str | None, state: str) -> str | None:
        ok = lambda p: not born or not self.born[p] or abs(int(born[:4]) - int(self.born[p][:4])) <= 1
        if article in self.article and ok(self.article[article]):
            return self.article[article]
        if born:
            got = [p for p, d in self.born.items() if d == born and any(self.shares(name, n) for n in self.names[p])]
            if len(got) == 1:
                return got[0]
            got = [p for p, ns in self.names.items() if state in self.states[p] and any(words(n) == words(name) for n in ns)]
            if len(got) == 1 and not set(words(name)) & COMMON:      # a slip in one of the two dates
                return got[0]
        got = [p for p, ns in self.names.items() if ok(p) and any(same_name(name, n) for n in ns)]
        here = [p for p in got if state in self.states[p]]
        if len(here) == 1:
            return here[0]
        full = [p for p in got if not here and any(words(name) == words(n) for n in self.names[p])]
        return full[0] if len(full) == 1 and len(words(name)) > 1 and max(map(len, words(name)[:1])) > 2 else None


def listed_season(season: str, lists: dict, finder: Finder, games: list[dict], apps: dict, seasons: list[str]) -> dict:
    """A season with the squads Wikipedia listed, and the men of its matches in the data."""
    f = LISTED[season]
    own = [i for i in games if i["_season"] == season]
    names = [t for g in f["groups"].values() for t in g]
    squads = {t: [p for p, _ in apps.get(season, {}).get(t, Counter()).most_common()] for t in names}
    played = {p: t for t in names for p in squads[t]}
    real = {t: len(squads[t]) for t in names}
    near = sorted(seasons, key=lambda s: abs(int(s[:4]) - int(season[:4])))
    where: dict = defaultdict(list)
    lost = 0
    for t in names:
        for man in lists[season].get(t, []):
            pid = finder.find(*man, t)
            lost += pid is None
            if pid and pid not in played and t not in where[pid]:
                where[pid].append(t)
    for pid, ts in where.items():              # an old list still has a man who left: where he played nearest to the season
        t = ts[0] if len(ts) == 1 else next((t for s in near for t in ts if pid in apps[s][t]), ts[0])
        squads[t].append(pid)
        played[pid] = t
    listed = {t: len(squads[t]) for t in names}
    for t in names:
        before, after = ({p for s in seasons for p in apps[s][t] if (s < season) == b and s != season} for b in (True, False))
        fill = [p for s in near for p, _ in apps[s][t].most_common() if p not in played]
        fill = list(dict.fromkeys(fill))
        for n, men in ((FULL, [p for p in fill if p in before and p in after]), (MIN_XI + 2, fill)):
            for p in men:
                if len(squads[t]) < n and p not in played:
                    squads[t].append(p)
                    played[p] = t
    venues, ko_venues = venue_lists(own)
    if not venues:                             # no matches in the data: the grounds of the season before
        s = max(x for x in seasons if x < season)
        venues, ko_venues = venue_lists([i for i in games if i["_season"] == s])
    print(f"{season}: {sum(real.values())} men from matches, {sum(listed.values()) - sum(real.values())} more from the lists ({lost} listed men have no rating), "
          f"{sum(map(len, squads.values())) - sum(listed.values())} from the seasons around it")
    w = f["real"]
    return {"season": season, "year": f["year"], "squads": "listed",
            "format": {"groups": f["groups"], "advance": f["advance"], "knockout": f["knockout"], "win_points": 4, "plate": None},
            "teams": [{"name": t, "players": squads[t], "short": len(squads[t]) < MIN_XI, "topped_up": len(squads[t]) - listed[t]} for t in sorted(names)],
            "venues": venues, "knockout_venues": ko_venues or venues, "impact_player": False,
            "real": {"winner": w[0], "runner_up": w[1]} if w else None, **({"note": f["note"]} if f.get("note") else {}), "matches_in_data": len(own)}


def last_t20() -> dict:
    """player -> date of his last T20 match anywhere (internationals and leagues, from the raw stats)."""
    out: dict = {}
    for f in ("players_t20.json", "players_t20_league.json"):
        for pid, r in json.loads((ROOT / "data" / "raw_stats" / f).read_text(encoding="utf-8")).items():
            if r.get("last") and r["last"] > out.get(pid, ""):
                out[pid] = r["last"]
    return out


def latest_season(games: list[dict], rated: set, seasons: list[str]) -> dict:
    last: dict = {}                                   # player -> (date, team, season)
    apps = Counter()
    for i in games:
        reg = i["registry"]["people"]
        for team, names in i["players"].items():
            for n in names:
                pid = reg.get(n)
                if pid in rated:
                    last[pid] = (i["dates"][0], team, i["_season"])
                    apps[pid] += 1
    by_team: dict = defaultdict(list)
    for pid, (date, team, season) in last.items():
        by_team[team].append((season, date, apps[pid], pid))
    active = {pid for pid, d in last_t20().items() if d >= ACTIVE_SINCE}
    recent = [s for s in seasons if s >= "2022-23"]
    names = [t for g in LATEST["groups"].values() for t in g] + LATEST["plate"]
    teams = []
    for t in names:
        rows = sorted(by_team.get(t, []), key=lambda x: (x[1], x[2]), reverse=True)
        ids = [r[3] for r in rows if r[0] in recent or r[3] in active]
        fill = [r[3] for r in rows if r[3] not in ids][:max(MIN_XI - len(ids), 0)]
        teams.append({"name": t, "players": ids + fill, "short": len(ids) + len(fill) < MIN_XI,
                      "topped_up": len(fill)})
    venues, ko_venues = venue_lists([i for i in games if i["_season"] in recent])
    w, r = REAL[LATEST["season"]]
    fmt = LATEST["format"]
    return {"season": LATEST["season"], "year": LATEST["year"], "squads": "latest",
            "format": {"groups": LATEST["groups"], "advance": fmt["advance"], "knockout": fmt["knockout"],
                       "win_points": 4, "plate": {**fmt["plate"], "teams": LATEST["plate"], "group_name": "Plate"}},
            "teams": teams, "venues": venues, "knockout_venues": ko_venues, "impact_player": False,
            "real": {"winner": w, "runner_up": r}, "matches_in_data": 0}


def main() -> int:
    players = json.loads((ROOT / "data" / "ratings_t20.json").read_text(encoding="utf-8"))["players"]
    rated = set(players)
    games = load_matches()
    apps = appearances(games, rated)
    seasons = sorted({i["_season"] for i in games})
    out = [latest_season([i for i in games if i["_season"] <= LATEST["season"]], rated, seasons)]
    for s in FORMATS:
        out.append(real_season(s, [i for i in games if i["_season"] == s], apps, seasons))
    lists = json.loads((ROOT / "data" / "raw_stats" / "state_squads.json").read_text(encoding="utf-8"))
    finder = Finder(players, apps)
    out += [listed_season(s, lists, finder, games, apps, seasons) for s in LISTED]
    out.sort(key=lambda s: s["season"], reverse=True)
    data = {CODE: {"label": "Syed Mushtaq Ali Trophy", "short": "SMAT", "seasons": out}}
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    for s in out:
        n = len(s["teams"])
        short = [t["name"] for t in s["teams"] if t["short"]]
        topped = [f"{t['name']} +{t['topped_up']}" for t in s["teams"] if t["topped_up"]]
        sizes = sorted(len(t["players"]) for t in s["teams"])
        print(f"{s['season']}: {n} teams, squads {sizes[0]}-{sizes[-1]} (median {sizes[n // 2]}), "
              f"{s['format']['knockout']}, groups {[len(v) for v in s['format']['groups'].values()]}"
              f"{' + Plate ' + str(len(s['format']['plate']['teams'])) if s['format']['plate'] else ''}"
              f"{'; under 11: ' + ', '.join(short) if short else ''}"
              f"{'; topped up: ' + ', '.join(topped) if topped else ''}")
    print(f"wrote {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
