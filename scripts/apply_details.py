"""Puts what scripts/fetch_details.py found into styles.json and the ratings, without fitting anything again: blanks are
filled, dates of birth that the player's own article gives differently are put right, and full names are added. A
bowler of unknown type gets his type in his role; his numbers change only when scripts/build_ratings.py is next run.

Reads   data/raw_stats/player_details.json, birth_dates.json
Writes  data/raw_stats/styles.json, data/ratings_{t20,odi,test}.json

    python scripts/apply_details.py"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
DATA = ROOT / "data"
STATS = DATA / "raw_stats"
FMTS = ("t20", "odi", "test")
from fetch_details import NOT_HIS_NUMBER, bare  # noqa: E402


def merge(styles: dict, details: dict, dates: dict) -> dict:
    """styles.json with the details in it: only blanks are filled, only `dates` replace something."""
    for pid in NOT_HIS_NUMBER:
        styles.pop(pid, None)
    for pid, d in details.items():
        s = styles.setdefault(pid, {"cricinfo_id": None, "wiki_title": None, "dob": None, "bat_hand": None,
                                    "bowl": {"type": None, "kind": None, "arm": None}, "bowling_text": None, "role": None,
                                    "list_a": None, "t20": None, "first_class": None, "odi": None, "t20i": None})
        s["dob"], s["bat_hand"] = s.get("dob") or d.get("dob"), s.get("bat_hand") or d.get("bat_hand")
        s["cricinfo_id"] = s.get("cricinfo_id") or d.get("cricinfo_id")
        if not (s.get("bowl") or {}).get("type") and (d.get("bowl") or {}).get("type"):
            s["bowl"], s["bowling_text"] = d["bowl"], d.get("bowling_text")
        if d.get("name"):
            s["name"] = d["name"]
    for pid, d in dates.items():
        if pid in styles:
            styles[pid]["dob"] = d
    for s in styles.values():
        if s.get("wiki_title") and not s.get("name"):
            s["name"] = bare(s["wiki_title"])
    return styles


def into_ratings(rows: dict, styles: dict, dates: dict) -> dict:
    n = {"hand": 0, "bowling": 0, "dob": 0, "dob_fixed": 0, "name": 0}
    for pid, r in rows.items():
        s = styles.get(pid)
        if pid in NOT_HIS_NUMBER:                  # what is there is somebody else's
            r.update(dob=None, bat_hand=None, bowl_type=None, bowl_kind=None, bowl_arm=None, cricinfo_id=None)
            r.pop("full_name", None)
            r["bowl_role"] = re.sub(r"_(?:pace|spin)$", "_unk", r.get("bowl_role") or "") or None
        if not s:
            continue
        if not r.get("bat_hand") and s.get("bat_hand"):
            r["bat_hand"] = s["bat_hand"]
            n["hand"] += 1
        b = s.get("bowl") or {}
        if not r.get("bowl_type") and b.get("type"):
            r["bowl_type"], r["bowl_kind"], r["bowl_arm"] = b["type"], b["kind"], b["arm"]
            if (r.get("bowl_role") or "").endswith("_unk"):
                r["bowl_role"] = r["bowl_role"][:-3] + b["type"]
            n["bowling"] += 1
        if s.get("dob") and r.get("dob") != s["dob"] and (pid in dates or not r.get("dob")):
            n["dob_fixed" if r.get("dob") else "dob"] += 1
            r["dob"] = s["dob"]
        if s.get("name") and s["name"] != r["name"]:
            r["full_name"] = s["name"]
            n["name"] += 1
    return n


def main() -> int:
    load = lambda p: json.loads(p.read_text(encoding="utf-8"))
    details, dates = load(STATS / "player_details.json"), load(STATS / "birth_dates.json")
    styles = merge(load(STATS / "styles.json"), details, dates)
    (STATS / "styles.json").write_text(json.dumps(styles, indent=1, ensure_ascii=False), encoding="utf-8")
    for f in FMTS:
        p = DATA / f"ratings_{f}.json"
        d = load(p)
        print(f, into_ratings(d["players"], styles, dates))
        p.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
