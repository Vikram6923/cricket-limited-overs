"""Batting hand, bowling style, date of birth and full name of the players in the newest squads that
scripts/fetch_styles.py left without (it takes only men with enough matches, and only those Wikidata links).

A player is looked up by his ESPNcricinfo number (Cricsheet's register), never by name, so a namesake cannot slip in:
  1. Wikidata: the number -> item, English article, date of birth (only dates known to the day)
  2. English Wikipedia: articles with an {{Infobox cricketer}} that carry the number (a pattern search, 40 at a time)
  3. the squad tables of state, county, province and franchise articles, for men without an article of their own: here
     the name decides, within the one team he plays for, and only when it fits one man on each side.
Where Wikidata and the infobox give different dates of birth, the infobox's counts if his first match fits it.

Reads   data/raw/people.csv (or --people), data/raw_stats/styles.json, data/ratings_*.json, the squad files
Writes  data/raw_stats/player_details.json   {cricsheet_id: {name, dob, bat_hand, bowl, source, title}}
        (scripts/apply_details.py puts them into styles.json and the ratings)

    python scripts/fetch_details.py
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import time
from pathlib import Path

import requests

import wikiutil as W
from fetch_styles import SPARQL, classify_batting, classify_bowling

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CACHE = DATA / "raw" / "details"
SEASONS = 2                      # the newest seasons of each league whose squads are looked up
IDS_A_SEARCH = 40
# men whose Cricinfo number in Cricsheet's register is a woman cricketer's: N Sharma (Middlesex) is not Neha Sharma,
# S Ravikumar (Costa Rica) not Sharina Ravikumar. Nothing found by the number is theirs.
NOT_HIS_NUMBER = {"764f35d8", "5597338d"}


def read(name: str):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def squads() -> dict[str, set[str]]:
    """team -> the players of its newest squads."""
    out: dict[str, set[str]] = {}
    for f in ("league_seasons.json", "domestic_seasons.json", "first_class_seasons.json"):
        for d in read(f).values():
            for s in d["seasons"][:SEASONS]:
                for t in s.get("teams") or []:
                    out.setdefault(t.get("franchise") or t["name"], set()).update(t.get("players") or [])
    for t in read("teams_default.json"):
        out.setdefault(t["name"], set()).update(p["id"] for p in t["players"] if p.get("id"))
    return out


def known(pid: str, styles: dict, ratings: dict) -> dict:
    if pid in NOT_HIS_NUMBER:
        return {"dob": None, "bat_hand": None, "bowl": None, "bowls": True}
    s, rows = styles.get(pid) or {}, [r[pid] for r in ratings.values() if pid in r]
    first = lambda k: next((r[k] for r in rows if r.get(k)), None)
    return {"dob": s.get("dob") or first("dob"), "bat_hand": s.get("bat_hand") or first("bat_hand"),
            "bowl": (s.get("bowl") or {}).get("type") or first("bowl_type"),
            "bowls": any(((r.get("bowl") or {}).get("balls") or 0) >= 30 for r in rows)}


def cached(name: str, make):
    p = CACHE / f"{name}.json"
    if not p.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(make(), ensure_ascii=False), encoding="utf-8")
    return json.loads(p.read_text(encoding="utf-8"))


def wikidata(ids: list[str]) -> list[dict]:
    q = ("SELECT ?cid ?item ?article ?dob WHERE { VALUES ?cid { " + " ".join(f'"{c}"' for c in ids) + " } ?item wdt:P2697 ?cid . "
         "OPTIONAL { ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> . } "
         "OPTIONAL { ?item p:P569/psv:P569 ?n . ?n wikibase:timeValue ?dob ; wikibase:timePrecision 11 . } }")
    r = requests.post(SPARQL, data={"query": q, "format": "json"}, headers=W.HEADERS, timeout=120)
    r.raise_for_status()
    time.sleep(2)
    return [{k: v["value"] for k, v in b.items()} for b in r.json()["results"]["bindings"]]


def titles_with(ids: list[str]) -> list[str]:
    d = W._get(W.API, {"action": "query", "list": "search", "srlimit": 200, "format": "json", "formatversion": 2, "srnamespace": 0,
                       "srsearch": 'hastemplate:"Infobox cricketer" insource:/(' + "|".join(ids) + ")/"})
    if d.get("error") or d.get("warnings"):
        raise RuntimeError(str(d.get("error") or d["warnings"])[:200])
    return [x["title"] for x in d["query"]["search"]]


def cricinfo_ids(text: str) -> set[str]:
    """The Cricinfo numbers of the man a page is about: from the infobox's source line and the Cricinfo templates."""
    box = W.infobox_fields(text)
    out = set(re.findall(r"cricinfo\.com/[^\s|\]}]*?[/-](\d{3,8})(?:\.html|[/?#\s|\]}]|$)", box.get("source", "") + " " + box.get("url", "")))
    for m in re.finditer(r"\{\{\s*(?:espn ?)?cricinfo\s*\|([^{}]*)\}\}", text, re.I):
        out |= set(re.findall(r"(?:^|\||=)\s*(\d{3,8})\s*(?=\||$)", m.group(1)))
    return {c for c in out if not re.fullmatch(r"(?:19|20)\d\d", c)}       # a year in an old address is no number


def birth(text: str | None) -> str | None:
    """{{birth date and age|2001|9|18|df=yes}} or "18 September 2001" -> 2001-09-18."""
    m = re.search(r"\{\{\s*(?:birth[^|{}]*|bda|dob)\|([^{}]*)\}\}", text or "", re.I)
    if m:
        n = [x.strip() for x in m.group(1).split("|") if x.strip().isdigit()]
        if len(n) >= 3 and 1800 < int(n[0]) < 2020 and 1 <= int(n[1]) <= 12 and 1 <= int(n[2]) <= 31:
            return f"{int(n[0])}-{int(n[1]):02}-{int(n[2]):02}"
    t = W.clean(re.sub(r"\{\{[^{}]*\}\}", " ", text or ""))
    for pat, order in ((r"(\d{1,2})(?:st|nd|rd|th)? ([A-Z][a-z]+),? (\d{4})", (3, 2, 1)), (r"([A-Z][a-z]+) (\d{1,2}),? (\d{4})", (3, 1, 2))):
        m = re.search(pat, t)
        if m:
            y, mo, d = (m.group(i) for i in order)
            k = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
            if mo[:3].lower() in k:
                return f"{y}-{k.index(mo[:3].lower()) + 1:02}-{int(d):02}"
    return None


def bare(title: str) -> str:
    return re.sub(r"\s*\([^)]*\)$", "", title)


def from_page(title: str, text: str) -> dict:
    box = W.infobox_fields(text)
    return {"title": title, "name": bare(title), "dob": birth(box.get("birth_date")), "bat_hand": classify_batting(W.clean(box.get("batting"))),
            "bowl": classify_bowling(W.clean(re.sub(r"<br\s*/?>", "; ", box.get("bowling", "")))), "bowling_text": W.clean(box.get("bowling")) or None}


TEAM_PAGE = {"Auckland Aces": "Auckland cricket team", "Wellington Firebirds": "Wellington cricket team", "Central Stags": "Central Districts cricket team",
             "Otago Volts": "Otago cricket team", "Canterbury Kings": "Canterbury cricket team", "Canterbury": "Canterbury cricket team",
             "Northern Districts": "Northern Districts men's cricket team", "Northern Brave": "Northern Districts men's cricket team",
             "Puducherry": "Puducherry cricket team", "Jammu & Kashmir": "Jammu and Kashmir cricket team"}


def team_titles(team: str) -> list[str]:
    t = re.sub(r" (?:T20|ODI|Test)? ?\d{4}(?:-\d\d)?$", "", team)
    return list(dict.fromkeys([TEAM_PAGE.get(t, f"{t} cricket team"), f"{t} County Cricket Club", t]))


def squad_rows(text: str) -> list[dict]:
    """The rows of every squad table (one with a batting style column) of a team's article."""
    out = []
    for tab in re.findall(r"\{\|(.*?)\n\|\}", text, re.S):
        head, rows = None, re.split(r"\n\|-[^\n]*", tab)
        for row in rows:
            if head is None:
                cells = [W.clean(re.sub(r"^[^|\[{]*\|(?!\|)", "", c)) for c in re.split(r"\n!|!!", "\n" + row.strip())[1:]]
                low = [c.lower() for c in cells]
                if any("bat" in c for c in low) and any(c in ("name", "player", "players") for c in low):
                    col = lambda *w: next((i for i, c in enumerate(low) if any(x in c for x in w)), None)
                    head = {"name": col("name", "player"), "dob": col("birth", "born"), "bat": col("bat"), "bowl": col("bowl"), "n": len(low)}
                continue
            cells = re.split(r"\n[|!]|\|\|(?![^{]*\}\})", "\n" + row.strip())[1:]
            if len(cells) == 1 or len(cells) < head["n"] - 1:         # a heading inside the table, or a short row
                continue
            get = lambda k: cells[head[k]] if head[k] is not None and head[k] < len(cells) else ""
            hand = classify_batting(W.clean(get("bat")))
            raw = get("name")
            m = re.search(r"\[\[([^|\]]*)(?:\|([^\]]*))?\]\]", raw) or re.search(r"\{\{\s*sortname\|([^|}]*)\|([^|}]*)", raw, re.I)
            name = (f"{m.group(1)} {m.group(2)}" if m and "sortname" in raw.lower() else W.clean(m.group(2) or m.group(1)) if m else W.clean(re.sub(r"^[^|]*\|", "", raw)))
            name = re.sub(r"\s*\([^)]*\)|[*†‡]", "", name).strip()
            if hand and name:
                out.append({"name": name, "dob": birth(get("dob")), "bat_hand": hand, "bowling_text": W.clean(get("bowl")) or None,
                            "bowl": classify_bowling(W.clean(get("bowl")))})
    return out


def fits(ours: str, theirs: str) -> bool:
    """Cricsheet's "PR Veer" or "Prashant Veer" and an article's "Prashant Veer": the same surname, and first names or
    initials that agree."""
    plain = lambda x: [w for w in re.sub(r"[^a-z ]", "", x.lower().replace("-", " ").replace("’", "'")).split() if w]
    a, b = plain(ours), plain(theirs)
    if not a or not b or a[-1] != b[-1]:
        return False
    if len(a) == 1 or len(b) == 1:
        return a == b
    first = ours.split()[0]
    return b[0][0] == first[0].lower() if first.isupper() and len(first) <= 4 else a[0] == b[0]


def from_tables(teams: dict, want: dict, names: dict, dob_of) -> dict:
    page = W.pages(sorted({t for team in teams for t in team_titles(team)}))
    out: dict[str, dict] = {}
    clash = set()
    for team, men in teams.items():
        rows = [{**r, "title": t} for t in team_titles(team) for r in squad_rows(W.wikitext_of(page.get(t)))]
        for r in {(r["name"], r["dob"]): r for r in rows}.values():
            hits = [i for i in men if fits(names.get(i, ""), r["name"])]
            twins = {x["name"] for x in rows if hits and fits(names[hits[0]], x["name"])}
            if len(hits) != 1 or len(twins) != 1 or hits[0] not in want:
                continue
            i, d = hits[0], dob_of(hits[0])
            if d and r["dob"] and d != r["dob"]:                 # another man of that name, or a slip: leave it
                clash.add((names[i], d, r["dob"]))
                continue
            if i in out and out[i]["bat_hand"] != r["bat_hand"]:
                clash.add((names[i], "two hands"))
                out[i] = {**out[i], "bat_hand": None}
                continue
            out.setdefault(i, {**r, "source": "wikipedia squad table"})
    print(f"squad tables: {len(out)} men; left alone {len(clash)}: {sorted(map(str, clash))[:12]}")
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--people", default=str(DATA / "raw" / "people.csv"))
    a = ap.parse_args(argv)
    styles, ratings = read("raw_stats/styles.json"), {f: read(f"ratings_{f}.json")["players"] for f in ("t20", "odi", "test")}
    people = {r["identifier"]: r for r in csv.DictReader(open(a.people, encoding="utf-8"))}
    want = {}
    for pid in sorted(set().union(*squads().values())):
        k = known(pid, styles, ratings)
        if k["dob"] and k["bat_hand"] and (k["bowl"] or not k["bowls"]):
            continue
        ids = [v for c, v in (people.get(pid) or {}).items() if c.startswith("key_cricinfo") and v]
        if pid in NOT_HIS_NUMBER:
            want[pid] = []
        elif ids:
            want[pid] = ids
    ids = sorted({c for v in want.values() for c in v})
    print(f"{len(want)} players to look up", flush=True)

    wd: dict[str, dict] = {}
    for r in cached("wikidata", lambda: wikidata(ids)):
        w = wd.setdefault(r["cid"], {"items": set(), "titles": set(), "dobs": set()})
        w["items"].add(r["item"])
        if r.get("article"):
            w["titles"].add(requests.utils.unquote(r["article"].rsplit("/wiki/", 1)[1]).replace("_", " "))
        if r.get("dob"):
            w["dobs"].add(r["dob"][:10])
    left = [c for c in ids if not (wd.get(c) or {}).get("titles")]
    found = []
    for i in range(0, len(left), IDS_A_SEARCH):
        found += cached(f"search_{left[i]}_{len(left)}", lambda: titles_with(left[i:i + IDS_A_SEARCH]))
    titles = sorted({t for w in wd.values() for t in w["titles"]} | set(found))
    print(f"{len(titles)} articles to read", flush=True)
    page = {t: W.wikitext_of(p) for t, p in W.pages(titles).items()}
    by_id: dict[str, set[str]] = {}
    for t, text in page.items():
        for c in cricinfo_ids(text):
            by_id.setdefault(c, set()).add(t)

    out, odd = {}, []
    for pid, cs in want.items():
        linked = {t for c in cs for t in (wd.get(c) or {}).get("titles", ())}
        says = {t for c in cs for t in by_id.get(c, ())}
        use = says or linked                                  # the page names his number; else Wikidata links it
        rec = {}
        if len(use) == 1:
            t = next(iter(use))
            text = page.get(t, "")
            other = cricinfo_ids(text)
            if other and not other & set(cs):
                odd.append((pid, t, sorted(other), cs))         # the page is about somebody else
            elif W.infobox_fields(text):                        # (some titles lead to a list of a side's players)
                rec = {**from_page(t, text), "source": "wikipedia" if says else "wikipedia via wikidata"}
        elif use:
            odd.append((pid, sorted(use), "two pages", cs))
        dobs = {d for c in cs for d in (wd.get(c) or {}).get("dobs", ())}
        if len(dobs) == 1:
            d = next(iter(dobs))
            if rec.get("dob") and rec["dob"] != d:
                rec["dob_wikidata"] = d
            rec["dob"] = rec.get("dob") or d
            rec.setdefault("source", "wikidata")
        if rec:
            out[pid] = rec
    names = {i: next((r[i]["name"] for r in ratings.values() if i in r), "") for i in set().union(*squads().values())}
    lacks = lambda i: not out.get(i, {}).get("bat_hand") or not (out[i].get("bowl") or {}).get("type") or not out[i].get("dob")
    teams = {t: m for t, m in squads().items() if any(i in want and lacks(i) for i in m)}
    for i, r in from_tables(teams, want, names, lambda i: out.get(i, {}).get("dob") or known(i, styles, ratings)["dob"]).items():
        o = out.setdefault(i, {})
        had = {k for k in ("name", "dob", "bat_hand", "bowl", "bowling_text", "title") if (o.get(k) if k != "bowl" else (o.get(k) or {}).get("type"))}
        for k in ("name", "dob", "bat_hand", "bowl", "bowling_text", "title"):
            if k not in had:
                o[k] = r[k]
        o["source"] = " + ".join(x for x in (o.get("source"), r["source"]) if x)
    for pid, r in out.items():
        r["cricinfo_id"] = want[pid][0] if want[pid] else None
    kept = DATA / "raw_stats" / "player_details.json"       # what an earlier run found stays
    before = json.loads(kept.read_text(encoding="utf-8")) if kept.exists() else {}
    kept.write_text(json.dumps(dict(sorted({**before, **out}.items())), indent=1, ensure_ascii=False), encoding="utf-8")
    n = lambda f: sum(bool(f(r)) for r in out.values())
    print(f"player_details.json: {len(out)} of {len(want)}: hand {n(lambda r: r.get('bat_hand'))}, bowling {n(lambda r: (r.get('bowl') or {}).get('type'))}, "
          f"date of birth {n(lambda r: r.get('dob'))}; two dates {n(lambda r: r.get('dob_wikidata'))}; not used {len(odd)}: {odd[:12]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
