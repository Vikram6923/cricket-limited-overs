"""Squads of the Indian states in the seasons Cricsheet covers thinly, from English Wikipedia.

A state side's article has a table of its squad that is kept up to date during the season, and Wikipedia keeps every old
version: the version of the day a Mushtaq Ali Trophy ended has the squad of that season. The squads of 2016-17 (when the states played a
tournament by zones) are all on one page.

Writes  data/raw_stats/state_squads.json   {season: {state: [[name, date (or year) of birth or null, article or null], ...]}}
        (scripts/build_domestic_presets.py matches the names to the players of the ratings)

    python scripts/fetch_state_squads.py
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import wikiutil as W

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data" / "raw" / "state_squads"
OUT = ROOT / "data" / "raw_stats" / "state_squads.json"
API = "https://en.wikipedia.org/w/api.php"
DAYS = {"2022-23": "2022-11-20", "2023-24": "2023-11-20", "2024-25": "2024-12-20"}      # after the Trophy's final
ZONES = "2016–17 Inter State Twenty-20 Tournament"
STATES = ("Andhra", "Arunachal Pradesh", "Assam", "Baroda", "Bengal", "Bihar", "Chandigarh", "Chhattisgarh", "Delhi", "Goa", "Gujarat", "Haryana",
          "Himachal Pradesh", "Hyderabad", "Jammu & Kashmir", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya",
          "Mizoram", "Mumbai", "Nagaland", "Odisha", "Puducherry", "Punjab", "Railways", "Rajasthan", "Saurashtra", "Services", "Sikkim", "Tamil Nadu",
          "Tripura", "Uttar Pradesh", "Uttarakhand", "Vidarbha")
TITLES = {"Punjab": "Punjab cricket team (India)", "Jammu & Kashmir": "Jammu and Kashmir cricket team"}
BORN = re.compile(r"\{\{\s*birth date(?: and age)?[^}]*?\|\s*(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})", re.I)
YEAR = re.compile(r"\|\s*Born (\d{4})\.")                  # Bengal's table of 2023-24
LINK = re.compile(r"\[\[([^\]|#]+)(?:\|([^\]]*))?\]\]")


def version(title: str, day: str) -> str:
    """The article's text as it was at the end of a day."""
    path = CACHE / f"{re.sub(r'[^A-Za-z0-9]+', '_', title)}_{day}.json"
    if not path.exists():
        got = W._get(API, {"action": "query", "prop": "revisions", "titles": title, "rvstart": f"{day}T23:59:59Z", "rvdir": "older", "rvlimit": 1,
                           "rvprop": "content|timestamp", "rvslots": "main", "redirects": 1, "format": "json", "formatversion": 2})
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(got["query"]["pages"][0], ensure_ascii=False), encoding="utf-8")
        W.time.sleep(W.PAUSE)
    page = json.loads(path.read_text(encoding="utf-8"))
    return page["revisions"][0]["slots"]["main"]["content"] if page.get("revisions") else ""


def man(cell: str) -> tuple[str, str | None]:
    """(name, article) of a table's first cell or a list's line."""
    cell = re.sub(r"<ref[^>]*/>|<ref.*?</ref>|<!--.*?-->", "", cell, flags=re.S).replace("'''", "").replace("''", "")
    m = LINK.search(cell)
    name = (m.group(2) or m.group(1)) if m else re.sub(r"\(.*?\)|\{\{.*?\}\}|<[^>]*>", "", cell.split("|")[-1])
    return re.sub(r"\s*\(.*?\)", "", name).strip(" *|\n"), m.group(1).strip() if m else None


def table(text: str) -> list[list]:
    """The men of the squad tables of a state's article: rows with a name first and a date of birth."""
    out = []
    for row in re.split(r"\n\s*\|-", text):
        born = BORN.search(row) or YEAR.search(row)
        if not born:
            continue
        name, article = man(row[:born.start()].split("||")[0].strip().lstrip("|").split("\n")[0])
        if name and [name, article] not in [[r[0], r[2]] for r in out]:
            out.append([name, "-".join(f"{int(x):02d}" for x in born.groups()), article])
    return out


def zones(text: str) -> dict:
    """state -> its men, from the page with a table a zone: a heading a state, then a cell with a list a state."""
    out = {}
    for tab in re.findall(r"===\s*Squads\s*===\s*\{\|(.*?)\n\|\}", text, re.S):
        head, *cells = re.split(r"\n\|(?!-)", tab)
        names = [n.replace(" cricket team", "").replace(" (India)", "").replace("Jammu and Kashmir", "Jammu & Kashmir") for n, _ in LINK.findall(head)]
        lists = [c for c in cells if "*" in c]
        assert len(names) == len(lists), (names, len(lists))
        for n, c in zip(names, lists):
            out[n] = [[name, None, article] for name, article in (man(x) for x in c.split("\n") if x.strip().startswith("*")) if name]
    return out


def main() -> None:
    out = {"2016-17": zones(W.wiki_wikitext(ZONES))}
    for season, day in DAYS.items():
        out[season] = {s: table(version(TITLES.get(s, f"{s} cricket team"), day)) for s in STATES}
    for season, teams in out.items():
        print(season, sum(map(len, teams.values())), "men;", "short:", {s: len(v) for s, v in teams.items() if len(v) < 14}, flush=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
