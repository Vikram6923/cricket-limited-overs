"""The players' numbers so far (engine/season_book.py): they add up to the scorecards, a career is added on top, and a
question carries them only when the run keeps a book. Run: python tests/test_season_book.py"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from engine import simulate_match  # noqa: E402
from engine.control import Controller  # noqa: E402
from engine.season_book import SeasonBook  # noqa: E402


def sides():
    teams = json.loads((ROOT / "data" / "teams_default.json").read_text(encoding="utf-8"))
    return [{"name": t["name"], "players": [p["id"] for p in t["players"][:11]]} for t in teams[:2]]


def test_adds_up():
    a, b = sides()
    book, cards = SeasonBook("series"), []
    for i in range(4):
        cards.append(simulate_match(a, b, "t20", year=2025, seed=100 + i))
        book.add(cards[-1])
    for pid in a["players"] + b["players"]:
        bat = [x for c in cards for inn in c["innings"] for x in inn["batting"] if x["id"] == pid and x["batted"]]
        bowl = [x for c in cards for inn in c["innings"] for x in inn["bowling"] if x["id"] == pid]
        r = book.line(pid)
        assert r["label"] == "This series" and r["matches"] == 4
        assert (r["runs"], r["inns"], r["outs"]) == (sum(x["runs"] for x in bat), len(bat), sum(x["out"] for x in bat))
        assert r["hs"] == max([x["runs"] for x in bat], default=0)
        assert (r["wkts"], r["conceded"]) == (sum(x["wickets"] for x in bowl), sum(x["runs"] for x in bowl))
        assert "career" not in r


def test_career_on_top():
    a, b = sides()
    pid = a["players"][0]
    book = SeasonBook("career", {pid: {"matches": 20, "runs": 700, "wkts": 3}, "gone": {"matches": 0}})
    assert book.line(pid) == {"career": {"matches": 20, "runs": 700, "wkts": 3}}
    assert book.line("gone") is None and book.line("") is None
    book.add(simulate_match(a, b, "t20", year=2025, seed=5))
    r = book.line(pid)
    assert r["label"] == "This season" and r["career"]["runs"] == 700 + r["runs"] and r["career"]["matches"] == 21


def test_questions():
    a, _ = sides()
    c, q = Controller(a["name"]), {"kind": "ball", "striker": {"id": a["players"][0]}, "bowler": {"id": "new"}}
    assert c.numbers(q) == {}                                       # no book: the question as it was
    c.book = SeasonBook("league", {a["players"][0]: {"matches": 1, "runs": 10, "wkts": 0}})
    assert c.numbers(q)["so_far"]["striker"]["career"]["runs"] == 10 and c.numbers(q)["so_far"]["bowler"] is None
    assert c.numbers({"kind": "toss"}) == {} and c.numbers({"kind": "ball"}) == {}


if __name__ == "__main__":
    tests = [f for n, f in list(globals().items()) if n.startswith("test_")]
    for f in tests:
        f()
        print("ok  ", f.__name__)
    print(len(tests), "tests passed")
