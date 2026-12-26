"""The players' own facts (scripts/fetch_details.py, apply_details.py): infoboxes and squad tables are read right, a
squad table's name fits one man only, only blanks are filled, and the data the game ships is whole: every man of the
newest IPL squads has a batting hand and a date of birth, and nobody in a squad has an impossible age.

    python tests/test_player_details.py"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "scripts")]
import apply_details as A  # noqa: E402
import fetch_details as D  # noqa: E402


def reading() -> None:
    page = """{{Infobox cricketer
| birth_date = {{birth date and age|df=yes|1992|8|7}}
| batting = Left-handed
| bowling = Slow [[left-arm orthodox]]
| source = https://www.espncricinfo.com/ci/content/player/447261.html Cricinfo
}} Seen in 2017. {{cite web|url=https://www.espncricinfo.com/cricketers/somebody-else-999999}}"""
    r = D.from_page("A Man (cricketer)", page)
    assert (r["name"], r["dob"], r["bat_hand"], r["bowl"]["kind"]) == ("A Man", "1992-08-07", "left", "left_arm_orthodox"), r
    assert D.cricinfo_ids(page) == {"447261"}, "his own number, not one from a reference"
    assert D.birth("7 August 1992 (age 34)") == D.birth("August 7, 1992") == "1992-08-07" and D.birth("1992") is None
    table = """{| class="wikitable"
! Name !! Birth date !! Batting style !! Bowling style !! Notes
|-
! colspan="5" | Batters
|-
| [[Prashant Veer]] || {{birth date and age|2005|11|24|df=yes}} || Left-handed || Slow left-arm orthodox ||
|-
| Somebody New || {{birth date and age|2004|1|2|df=yes}} || Right-handed || ||
|}"""
    rows = D.squad_rows(table)
    assert [(x["name"], x["dob"], x["bat_hand"], x["bowl"]["type"]) for x in rows] == [
        ("Prashant Veer", "2005-11-24", "left", "spin"), ("Somebody New", "2004-01-02", "right", None)], rows
    assert D.fits("PR Veer", "Prashant Veer") and D.fits("Prashant Veer", "Prashant Veer") and not D.fits("AR Veer", "Prashant Veer")
    assert not D.fits("Prashant Veer", "Pratham Veer") and not D.fits("PR Veer", "Prashant Rana")


def filling() -> None:
    none = {"type": None, "kind": None, "arm": None}
    old = {"a": {"wiki_title": "A Man (cricketer)", "dob": "1972-08-07", "bat_hand": "right", "bowl": none}}
    d = {"a": {"dob": "1999-01-01", "bat_hand": "left", "bowl": {"type": "spin", "kind": "off_spin", "arm": "right"}},
         "b": {"dob": "2001-01-01", "bat_hand": "left", "bowl": none, "name": "B Man"}}
    s = A.merge(old, d, {"a": "1992-08-07"})
    assert s["a"]["bat_hand"] == "right" and s["a"]["dob"] == "1992-08-07" and s["a"]["bowl"]["kind"] == "off_spin" and s["a"]["name"] == "A Man"
    rows = {"a": {"name": "A Man", "dob": "1972-08-07", "bat_hand": "right", "bowl_type": None, "bowl_role": "spec_unk"},
            "b": {"name": "BX Man", "dob": None, "bat_hand": None, "bowl_type": None, "bowl_role": "part_unk"}}
    A.into_ratings(rows, s, {"a": "1992-08-07"})
    assert rows["a"]["dob"] == "1992-08-07" and rows["a"]["bowl_role"] == "spec_spin" and "full_name" not in rows["a"]
    assert rows["b"]["bat_hand"] == "left" and rows["b"]["bowl_role"] == "part_unk" and rows["b"]["full_name"] == "B Man"


def shipped() -> str:
    from engine.data import search
    styles = D.read("raw_stats/styles.json")
    ratings = {f: D.read(f"ratings_{f}.json")["players"] for f in A.FMTS}
    rows = lambda i: [r[i] for r in ratings.values() if i in r]
    for s in D.read("league_seasons.json")["ipl"]["seasons"][:1]:
        for i in {i for t in s["teams"] for i in t["players"]}:
            k = D.known(i, styles, ratings)
            assert k["bat_hand"] and k["dob"], (i, rows(i)[0]["name"] if rows(i) else "", k)
    n = 0
    for i in set().union(*D.squads().values()):
        first = [int(c["first"][:4]) for r in rows(i) for c in (r.get("career") or {}).values() if isinstance(c, dict) and c.get("first")]
        dob = D.known(i, styles, ratings)["dob"]
        if first and dob:
            assert 14 <= min(first) - int(dob[:4]) <= 38, (i, rows(i)[0]["name"], dob, min(first))
            n += 1
    for i, born in {"23eeb873": 1992, "e824e6ee": 1992, "dadbdb68": 1994}.items():       # Chahar, Latham, Duffy
        assert all(r["dob"].startswith(str(born)) for r in rows(i)), rows(i)[0]["dob"]
    him = rows("764f35d8")[0]
    assert him["full_name"] == "Naavya Sharma" and him["dob"] == "2005-09-10", "not Neha Sharma"
    dates = json.loads((A.STATS / "birth_dates.json").read_text(encoding="utf-8"))
    assert all(r["dob"] == d for i, d in dates.items() for r in rows(i)), "the ratings hold the corrected dates"
    assert search("t20", "virat kohli")[0][1] == "V Kohli"
    return f"{n} squad players of a possible age"


if __name__ == "__main__":
    reading()
    filling()
    print(shipped())
    print("player details tests passed")
