"""A league season known only from its announced squads (data/announced_squads.json): the squads are valid, a rebuild
keeps the season until Cricsheet has it, and it can be played, auctioned and used in a career."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine.auction import season_pool  # noqa: E402
from engine.data import ratings  # noqa: E402
from engine.tournament import play_tournament  # noqa: E402
from scripts.build_league_presets import with_announced  # noqa: E402

IPL = json.loads((ROOT / "data" / "league_seasons.json").read_text(encoding="utf-8"))["ipl"]["seasons"]
S27 = next(s for s in IPL if s["season"] == "2027")


def test_the_squads():
    assert IPL[0] is S27 and len(S27["teams"]) == 10
    seen = [p for t in S27["teams"] for p in t["players"]]
    assert len(seen) == len(set(seen)), "a player is in two squads"
    assert all(p in ratings("t20")["players"] for p in seen)
    for t in S27["teams"]:
        assert 18 <= len(t["players"]) <= 25 and len(t["overseas"]) <= 8, t["name"]
        assert set(t["overseas"]) <= set(t["players"]) and t["home_venue"]


def test_a_rebuild_keeps_it_until_the_real_season_comes():
    rated = set(ratings("t20")["players"])
    rest = [s for s in IPL if s["season"] != "2027"]
    assert with_announced("ipl", rest, rated)[0] == S27
    assert with_announced("ipl", IPL, rated) == IPL
    real = [{**S27, "announced": False, "teams": S27["teams"][:9]}] + rest
    assert with_announced("ipl", real, rated) == real


def test_it_can_be_played():
    teams = [{"name": t["franchise"], "squad": t["players"], "overseas": t["overseas"],
              "max_overseas": t["max_overseas"]} for t in S27["teams"]]
    res = play_tournament(teams, fmt="t20", comp="ipl", year=2027, seed=1)
    assert len(res["matches"]) >= 45 and res["winner"] in {t["name"] for t in teams}
    pool = season_pool("ipl", "2027")
    assert pool["prev_label"] == "2026" and len(pool["lots"]) == sum(len(t["players"]) for t in S27["teams"])


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok  {name}")
