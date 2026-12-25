"""Tests for year-range ratings and historical teams (engine/periods.py, engine/history.py).

    python tests/test_history.py          (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import history, simulate_match  # noqa: E402
from engine.data import PHASES, player  # noqa: E402
from engine.periods import period_indexes  # noqa: E402


def test_shrinkage_toward_career():
    # one player far above his career level in the period, with little data -> stays close to career;
    # with lots of data -> moves toward the period rate (tau^2 estimated from players with data in and out)
    rows, career = {}, {}
    for i in range(300):   # population: period rate = career rate +- noise
        rows[f"p{i}"] = {"2010": [600, 480, 480, 20, 20, 300, 300, 50, 50, 10, 10, 1200],
                         "2015": [600, 480 + (i % 7 - 3) * 20, 480, 20, 20, 300, 300, 50, 50, 10, 10, 1200]}
        career[f"p{i}"] = {"runs": 1.0, "wkt": 1.0, "dot": 1.0, "four": 1.0, "six": 1.0}
    rows["thin"] = {"2015": [30, 48, 24, 1, 1, 15, 15, 2, 2, 1, 1, 60], "2010": [600, 480, 480, 20, 20, 300, 300, 50, 50, 10, 10, 1200]}
    rows["thick"] = {"2015": [3000, 4800, 2400, 100, 100, 1500, 1500, 250, 250, 50, 50, 6000],
                     "2010": [600, 480, 480, 20, 20, 300, 300, 50, 50, 10, 10, 1200]}
    career["thin"] = career["thick"] = {"runs": 1.0, "wkt": 1.0, "dot": 1.0, "four": 1.0, "six": 1.0}
    idx, tau, balls = period_indexes(rows, career, 2015, 2015)
    assert tau["runs"] > 0
    assert 1.0 <= idx["thin"]["runs"] < idx["thick"]["runs"] < 2.0
    assert balls["thick"] == 3000


def test_period_changes_ratings_and_slot():
    career = player("odi", "740742ef")                      # RG Sharma
    early = player("odi", "740742ef", years=(2007, 2011))   # middle order then, weaker than his career
    assert early.bat["middle"]["runs"] < career.bat["middle"]["runs"]
    assert early.usual_slot >= 4 and career.usual_slot <= 2
    assert set(early.bat) == set(PHASES)


def test_nations_count_the_players_who_appeared():
    """nations() counts every nation's players in one pass: the same players appearances() finds for each."""
    from engine import history as H
    for fmt, y1, y2 in (("t20", 2010, 2015), ("odi", 1975, 1996), ("test", 1877, 1914), ("test", 2020, 2024)):
        found = {n for n, _ in H.nations(fmt, y1, y2)}
        every = {t for by in H._intl_years(fmt).values() for y, ts in by.items() if y1 <= y <= y2 for t in ts}
        assert found and found == {n for n in every if len(H.appearances(fmt, n, y1, y2)) >= H.MIN_PLAYERS}


def test_historical_team_and_match():
    t = history.historical_team("odi", "Australia", 2003, 2007)
    assert t["years"] == [2003, 2007] and len(t["squad"]) == 20
    assert len(history.historical_team("odi", "Australia", 2003, 2007, size=None)["squad"]) > 20
    names = [player("odi", p).name for p in t["squad"][:10]]
    assert "RT Ponting" in names and "AC Gilchrist" in names
    other = history.historical_team("odi", "India", 2011, 2011)
    c1 = simulate_match(t, other, fmt="odi", comp="odi_full", year=2011, seed=5)
    c2 = simulate_match(t, other, fmt="odi", comp="odi_full", year=2011, seed=5)
    assert c1["result"] == c2["result"]
    assert set(c1["teams"]) == {"Australia 2003-07", "India 2011"}


def test_nations_by_era():
    early = dict(history.nations("t20", 2005, 2008))
    assert "India" in early and "Nepal" not in early      # Nepal's T20Is start in 2014
    try:
        history.historical_team("t20", "Nepal", 2005, 2008)
        assert False, "expected an error"
    except ValueError:
        pass


def test_raw_career_files_are_parsed_once():
    """Five modules read data/raw_stats/players_*.json (23 MB for T20): each file is parsed once a process, and
    what one of them adds to its own tables does not reach the others."""
    import json
    from engine import auction, data, draft
    for f in (data._raw_players, data._positions, data.year_records, history._intl_years, auction.first_cap):
        f.cache_clear()
    loads, sizes = json.loads, []
    json.loads = lambda s, *a, **k: (sizes.append(len(s)), loads(s, *a, **k))[1]
    try:
        for fmt in ("t20", "odi", "test"):
            data._positions(fmt), data.year_records(fmt), history._intl_years(fmt)
            draft._appearances(fmt, 2005, 2022, "leagues" if fmt == "t20" else "full")
        auction.first_cap()
    finally:
        json.loads = loads
    names = {f for fs in data.RAW_STATS.values() for f in fs}
    big = {len((data.DATA / "raw_stats" / f).read_text(encoding="utf-8")) for f in names}
    assert sorted(n for n in sizes if n in big) == sorted(big), sizes
    covered = next(p for p, r in data.raw_players("players_test.json").items() if r["by_year"])
    y = next(iter(data.raw_players("players_test.json")[covered]["by_year"]))
    history._intl_years("test")[covered][int(y)]["Nowhere"] = 1
    assert "Nowhere" not in data.raw_players("players_test.json")[covered]["by_year"][y]["teams"]
    history._intl_years.cache_clear()


def test_positions_file_matches_the_raw_stats():
    """data/engine/positions_*.json is what the raw stats say, to the order (it settles ties for a usual slot). If
    this fails, the raw stats were rebuilt without scripts/build_ratings.py."""
    from engine import data
    order = lambda d: [(pid, list(h.items())) for pid, h in d.items()]
    for fmt in ("t20", "odi", "test"):
        assert (data.DATA / "engine" / f"positions_{fmt}.json").exists()
        assert order(data._positions(fmt)) == order(data.raw_positions(fmt)), fmt


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok  {name}")
