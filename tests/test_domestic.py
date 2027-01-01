"""Domestic cup presets (data/domestic_seasons.json): every season is complete and plays as a tournament.

    python tests/test_domestic.py          (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine.domestic import competitions, match_total, season, tournament_args  # noqa: E402
from engine.leagues import LEAGUES  # noqa: E402
from engine.tournament import play_tournament  # noqa: E402

RATED = set(json.loads((ROOT / "data" / "ratings_t20.json").read_text(encoding="utf-8"))["players"])


def test_every_season_is_complete():
    seasons = competitions()["sma"]["seasons"]
    new, old = seasons[:2]
    assert (new["season"], new["squads"]) == ("2026-27", "real") and (old["season"], old["squads"]) == ("2025-26", "latest")
    assert [len(g) for g in new["format"]["groups"].values()] == [8] * 4 and len(new["format"]["plate"]["teams"]) == 6
    assert new["real"] == {"winner": "Baroda", "runner_up": "Andhra"} and "Kerala" in {t["name"] for t in new["teams"]}
    assert {"2018-19", "2019-20", "2020-21", "2021-22"} <= {s["season"] for s in seasons}
    assert not LEAGUES["sma"].league_season, "SMAT seasons live here, not in League Season"
    for s in seasons:
        f = s["format"]
        names = [t["name"] for t in s["teams"]]
        in_groups = [n for g in f["groups"].values() for n in g] + (f["plate"]["teams"] if f["plate"] else [])
        assert sorted(names) == sorted(in_groups) and len(set(names)) == len(names), s["season"]
        for t in s["teams"]:
            assert len(t["players"]) >= 11 and set(t["players"]) <= RATED, (s["season"], t["name"])
        assert s["real"]["winner"] in names and s["real"]["runner_up"] in names if s["real"] else s["note"], s["season"]
        assert f["win_points"] == 4 and s["venues"]
        args = tournament_args(season("sma", s["season"]))
        assert len(args["teams"]) + len((args.get("plate") or {}).get("teams", [])) == len(names)


def test_listed_seasons():
    """2016-17 and 2022-23 to 2024-25: the squads of the lists, nobody in two states, the men of the matches in the data."""
    got = {s["season"]: s for s in competitions()["sma"]["seasons"] if s["squads"] == "listed"}
    assert set(got) == {"2016-17", "2022-23", "2023-24", "2024-25"}
    names = {p: r["name"] for p, r in json.loads((ROOT / "data" / "ratings_t20.json").read_text(encoding="utf-8"))["players"].items()}
    for k, s in got.items():
        ids = [p for t in s["teams"] for p in t["players"]]
        assert len(ids) == len(set(ids)) and all(len(t["players"]) >= 13 for t in s["teams"]), k
        assert sum(t["topped_up"] for t in s["teams"]) <= (60 if k == "2016-17" else 5), k
    side = lambda k, st: {names[p] for t in got[k]["teams"] if t["name"] == st for p in t["players"]}
    assert "Punit Bisht" in side("2022-23", "Meghalaya") and "AM Rahane" in side("2022-23", "Mumbai") and "Tilak Varma" in side("2024-25", "Hyderabad")
    assert match_total(got["2022-23"]) == 135


def test_home_grounds_have_their_pitch():
    """Cricsheet renamed grounds; the league seasons' home grounds must still be found in the fitted table."""
    from engine.conditions import venue_factor
    from engine.auction import league_data
    assert venue_factor("t20", "Marvel Stadium, Melbourne") == venue_factor("t20", "Docklands Stadium, Melbourne")
    lost = {t["home_venue"] for c in league_data().values() for s in c["seasons"] for t in s["teams"]
            if t.get("home_venue") and not venue_factor("t20", t["home_venue"])["known"]}
    assert not lost, lost


def test_a_season_plays_through():
    s = season("sma", "2020-21")
    res = play_tournament(**tournament_args(s), seed=3)
    assert len(res["matches"]) == match_total(s)
    assert [k["stage"] for k in res["knockouts"]][-3:] == ["Semi-final 1", "Semi-final 2", "Final"]
    qf_teams = {t for k in res["knockouts"] if k["stage"].startswith("Quarter") for t in k["teams"]}
    assert res["plate"]["winner"] in qf_teams, "2020-21: the Plate winner plays the quarter-finals"
    venues = set(s["venues"]) | set(s["knockout_venues"])
    assert all(c["venue"] in venues for c in res["matches"])
    assert res["competition"] == "sma" and res["winner"] in res["teams"] + res["plate"]["teams"]


def test_web_mode():
    import tempfile
    import web_ui
    from test_public import wait_done  # noqa: E402
    web_ui.LAST = Path(tempfile.mkdtemp()) / "last"      # don't touch the user's last results
    c = web_ui.app.test_client()
    meta = c.get("/api/meta").get_json()
    cup = meta["domestic"][0]
    assert cup["id"] == "sma" and len(cup["seasons"]) == len(competitions()["sma"]["seasons"])
    s = next(x for x in cup["seasons"] if x["season"] == "2017-18")
    bad = c.post("/api/run", json={"mode": "domestic", "season": "2017-18", "captain": "Nowhere"})
    assert bad.status_code == 400
    assert c.post("/api/run", json={"mode": "domestic", "season": "2017-18", "seed": "4"}).status_code == 200
    st = wait_done(c, 300)
    assert st["status"] == "done" and st["done"] == s["matches"]
    r = c.get("/api/results").get_json()
    assert r["mode"] == "domestic" and r["competition"] == "sma" and r["domestic"]["season"] == "2017-18"
    assert list(r["super_league"]) == ["Super League A", "Super League B"]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok  {name}")
