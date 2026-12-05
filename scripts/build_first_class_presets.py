"""Real seasons of the County Championship, Sheffield Shield and Plunket Shield, for engine/first_class.py.

Reads   data/raw/first_class/{cch,ssh,pks}_json.zip, data/ratings_test.json
Writes  data/first_class_seasons.json

Per season: the divisions as played (the County Championship's Division One and Two come from Cricsheet's group),
games a side, the real fixtures where Cricsheet has every match of a division (else engine/first_class.py plays a
round robin of the real number of games), each side's squad (every rated player who played for it that season,
most appearances first) and home grounds (the grounds it hosted matches at that season; a ground's host is the
side that plays there most often over all seasons), how many sides go up and down (from the next season's
divisions), and the real outcome: the champions (and runners-up) as published, checked against a table
computed from the data with the engine's points rules where the data is complete.

    python scripts/build_first_class_presets.py
"""
from __future__ import annotations

import argparse
import json
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from engine.first_class import fc_table, rules  # noqa: E402
from engine.leagues import FIRST_CLASS, fc_zip_name  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "first_class_seasons.json"

# Seasons offered. 2020 had no Championship (the Bob Willis Trophy) and 2021 was played in three conference
# groups before the divisions; the newest Shield seasons on Cricsheet are still being played.
SEASONS = {"cch": ["2014", "2015", "2016", "2017", "2018", "2019", "2022", "2023", "2024", "2025", "2026"],
           "ssh": [f"{y}-{(y + 1) % 100:02d}" for y in range(2017, 2026)],
           "pks": [f"{y}-{(y + 1) % 100:02d}" for y in range(2012, 2026)]}
DIVISION = {"1": "Division One", "2": "Division Two"}

# Published champions (runners-up), from Wikipedia (the competitions' pages, read 2026-12-05) and the
# County Championship's season pages; the presets check them against the data's own table where it is complete.
CHAMPIONS = {
    "cch": {"2014": "Yorkshire", "2015": "Yorkshire", "2016": "Middlesex", "2017": "Essex", "2018": "Surrey",
            "2019": "Essex", "2022": "Surrey", "2023": "Surrey", "2024": "Surrey", "2025": "Nottinghamshire",
            "2026": "Warwickshire"},
    "ssh": {"2017-18": ("Queensland", "Tasmania"), "2018-19": ("Victoria", "New South Wales"),
            "2019-20": ("New South Wales", "Victoria"), "2020-21": ("Queensland", "New South Wales"),
            "2021-22": ("Western Australia", "Victoria"), "2022-23": ("Western Australia", "Victoria"),
            "2023-24": ("Western Australia", "Tasmania"), "2024-25": ("South Australia", "Queensland"),
            "2025-26": ("South Australia", "Victoria")},
    # Wikipedia names the associations; Cricsheet uses the teams' names of the time
    "pks": {"2012-13": ("Central Districts", "Otago"), "2013-14": ("Canterbury", "Otago"),
            "2014-15": ("Canterbury", "Auckland"), "2015-16": ("Auckland", "Canterbury"),
            "2016-17": ("Canterbury", "Northern Districts"), "2017-18": ("Central Districts", "Wellington"),
            "2018-19": ("Central Districts", "Canterbury"), "2019-20": ("Wellington", "Central Districts"),
            "2020-21": ("Canterbury", "Northern Districts"), "2021-22": ("Auckland", "Canterbury"),
            "2022-23": ("Central Districts", "Canterbury"), "2023-24": ("Wellington", "Northern Districts"),
            "2024-25": ("Northern Districts", "Wellington"), "2025-26": ("Canterbury", "Otago")},
}
PKS_NAMES = {"Central Districts": "Central Stags", "Otago": "Otago Volts", "Auckland": "Auckland Aces",
             "Wellington": "Wellington Firebirds", "Canterbury": "Canterbury", "Northern Districts": "Northern Districts"}
# 2019's sides going up and down were set for a ten-side Division One in 2020 (three up, one down); the 2026
# season has no next season yet: the 2025 numbers.
UP_DOWN = {("cch", "2019"): (3, 1)}


def games(comp: str, season: str) -> int:
    if comp == "cch":
        return 16 if season <= "2016" else 14
    if comp == "pks":
        return 10 if season <= "2019-20" else 8
    return 10


def season_label(comp: str, raw: str) -> str:
    return raw if comp == "cch" else raw.replace("/", "-")[:5] + raw.replace("/", "-")[-2:]


def card_of(m: dict) -> dict:
    """A Cricsheet match as the engine's card, as far as the points table needs it."""
    info = m["info"]
    t1, t2 = info["teams"]
    inns = []
    for inn in m.get("innings", []):
        if inn.get("super_over"):
            continue
        team = inn["team"]
        runs = wkts = 0
        log = []
        for ov in inn.get("overs", []):
            for d in ov["deliveries"]:
                runs += d["runs"]["total"]
                wkts += sum(1 for w in d.get("wickets", []) if w["kind"] not in ("retired hurt", "retired not out"))
            log.append({"over": ov["over"] + 1, "total": runs, "wickets": wkts})
        inns.append({"team": team, "bowling_team": t2 if team == t1 else t1, "runs": runs, "wickets": wkts,
                     "overs_log": log})
    o = info.get("outcome", {})
    if o.get("winner"):
        res = {"type": "win", "winner": o["winner"], "loser": t2 if o["winner"] == t1 else t1}
    else:
        res = {"type": "tie" if o.get("result") == "tie" else "draw"}
    return {"teams": [t1, t2], "innings": inns, "result": res}


def build(ratings_path: Path) -> dict:
    rated = set(json.loads(ratings_path.read_text(encoding="utf-8"))["players"])
    out = {}
    for comp, lg in FIRST_CLASS.items():
        matches = []
        with zipfile.ZipFile(RAW / fc_zip_name(comp)) as z:
            for n in sorted(z.namelist()):
                if n.endswith(".json"):
                    m = json.loads(z.read(n).decode("utf-8"))
                    if m["info"].get("gender") == "male":
                        matches.append(m)
        # a ground's host: the side that plays there most often, over every season
        at = defaultdict(Counter)
        for m in matches:
            for t in m["info"]["teams"]:
                at[m["info"]["venue"]][t] += 1
        host = {v: c.most_common(1)[0][0] for v, c in at.items()}
        by_season = defaultdict(list)
        for m in matches:
            by_season[season_label(comp, str(m["info"]["season"]))].append(m)
        div_of = {}                                   # season -> side -> division
        for sname, ms in by_season.items():
            for m in ms:
                g = str((m["info"].get("event") or {}).get("group") or "")
                for t in m["info"]["teams"]:
                    if comp == "cch" and g in DIVISION:
                        div_of.setdefault(sname, {})[t] = DIVISION[g]
                    elif comp != "cch":
                        div_of.setdefault(sname, {})[t] = lg.label
        seasons = []
        for sname in SEASONS[comp]:
            ms = sorted(by_season.get(sname, []), key=lambda m: m["info"]["dates"][0])
            if not ms:
                continue
            divs = defaultdict(list)
            for t, d in sorted(div_of[sname].items()):
                divs[d].append(t)
            div_names = [d for d in (list(DIVISION.values()) if comp == "cch" else [lg.label]) if d in divs]
            league = [m for m in ms if (m["info"].get("event") or {}).get("stage") != "Final"]
            g = {d: games(comp, sname) for d in div_names}
            fixtures, homes, apps = {}, defaultdict(Counter), defaultdict(Counter)
            cards = []
            for m in ms:
                info = m["info"]
                t1, t2 = info["teams"]
                h = host.get(info["venue"])
                home = h if h in (t1, t2) else t1
                homes[home][info["venue"]] += 1
                for t, names in info["players"].items():
                    for nm in names:
                        apps[t][info["registry"]["people"][nm]] += 1
            for d in div_names:
                dm = [m for m in league if div_of[sname].get(m["info"]["teams"][0]) == d]
                if len(dm) == len(divs[d]) * g[d] // 2:
                    fixtures[d] = []
                    for m in dm:
                        t1, t2 = m["info"]["teams"]
                        h = host.get(m["info"]["venue"])
                        fixtures[d].append([h, t2 if h == t1 else t1] if h in (t1, t2) else [t1, t2])
                for m in dm:
                    c = card_of(m)
                    c["stage"] = d
                    cards.append(c)
            complete = {d: d in fixtures for d in div_names}
            year = int(sname[:4])
            teams = []
            for t in sorted(div_of[sname]):
                squad = [p for p, _ in apps[t].most_common() if p in rated]
                grounds = [v for v, _ in homes[t].most_common()] or \
                          [v for v, c in at.items() if host[v] == t][:3]
                teams.append({"name": t, "players": squad, "grounds": grounds})
            s = {"season": sname, "year": year, "divisions": {d: divs[d] for d in div_names}, "games": g,
                 "fixtures": fixtures, "complete": complete, "teams": teams}
            # the real outcome, and a table from the data with the engine's rules where the data is complete
            s_r = rules(comp, year)
            tables = {d: fc_table([c for c in cards if c["stage"] == d], divs[d], s_r) for d in div_names}
            real = {}
            ch = CHAMPIONS[comp].get(sname)
            if isinstance(ch, tuple):
                ch, ru = ch
                if comp == "pks":
                    ch, ru = PKS_NAMES.get(ch, ch), PKS_NAMES.get(ru, ru)
                real["runner_up"] = ru
            real["champion"] = ch
            final = [m for m in ms if (m["info"].get("event") or {}).get("stage") == "Final"]
            if final:
                o = final[0]["info"].get("outcome", {})
                real["final"] = {"teams": final[0]["info"]["teams"], "winner": o.get("winner"),
                                 "result": "won" if o.get("winner") else o.get("result")}
            if complete[div_names[0]]:
                real["data_top"] = tables[div_names[0]][0]["team"]
            s["real"] = real
            seasons.append(s)
        # up and down: from the next season's divisions
        for i, s in enumerate(seasons):
            if comp != "cch":
                continue
            ud = UP_DOWN.get((comp, s["season"]))
            nxt = seasons[i + 1] if i + 1 < len(seasons) else None
            if not ud and nxt and int(nxt["season"]) == int(s["season"]) + 1:
                d1, d2 = set(s["divisions"]["Division One"]), set(s["divisions"]["Division Two"])
                n1, n2 = set(nxt["divisions"]["Division One"]), set(nxt["divisions"]["Division Two"])
                s["real"]["promoted"] = sorted(d2 & n1)
                s["real"]["relegated"] = sorted(d1 & n2)
                ud = (len(d2 & n1), len(d1 & n2))
            s["up"], s["down"] = ud or (seasons[i - 1]["up"], seasons[i - 1]["down"])
        out[comp] = {"label": lg.label, "long": lg.long, "seasons": list(reversed(seasons))}
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ratings", type=Path, default=ROOT / "data" / "ratings_test.json")
    args = ap.parse_args(argv)
    out = build(args.ratings)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=None, separators=(",", ":")), encoding="utf-8")
    for comp, c in out.items():
        for s in c["seasons"]:
            sizes = {t["name"]: len(t["players"]) for t in s["teams"]}
            r = s["real"]
            check = "" if "data_top" not in r else ("  data agrees" if r["data_top"] == r["champion"] else
                                                     f"  DATA TOP {r['data_top']}")
            print(f"{comp} {s['season']}: {len(s['teams'])} sides, squads {min(sizes.values())}-{max(sizes.values())},"
                  f" real fixtures {sum(s['complete'].values())}/{len(s['complete'])}, up {s.get('up')} down "
                  f"{s.get('down')} {r.get('promoted', '')} {r.get('relegated', '')}; champion {r['champion']}{check}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
