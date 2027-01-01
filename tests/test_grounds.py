"""Country maps, prepared pitch overrides and automatic match conditions."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from engine import ballphys, conditions  # noqa: E402
from engine.tournament import play_series  # noqa: E402
from server.core import home_grounds, stadiums, venues  # noqa: E402


def test_stadium_catalogue():
    for fmt in ("t20", "odi", "test"):
        for row in venues(fmt):
            assert row["country"], row
        for country, name in stadiums(fmt).items():
            assert conditions.venue_host(name) == country, (country, name)
        for name in home_grounds()[fmt].values():
            assert conditions.venue_host(name), name
    assert conditions.venue_host("Dubai International Cricket Stadium, Dubai") == "United Arab Emirates"
    assert conditions.venue_host("The Oval, London") == "England"
    assert conditions.venue_host(None) is None


def test_surface_overrides():
    assert conditions.SURFACES.keys() == ballphys.PITCHES.keys()
    for kind in conditions.SURFACES:
        pitch = conditions.prepared_pitch(kind)
        # Even a strongly batting-friendly venue must honour a selected green top.
        c = dict(venue_runs=1.2, venue_known=True, pitch_runs=pitch["runs"], pitch_kind=kind)
        g = ballphys.ground(c, .5, .5)
        assert g["kind"] == kind and g["outfield"] == "fast"
    del c["pitch_kind"]
    assert ballphys.ground(c, .5, .5)["kind"] == "flat"


def test_series_conditions():
    teams = {t["name"]: t for t in json.loads((ROOT / "data/teams_default.json").read_text(encoding="utf8"))}
    for fmt, label, kind in [("t20", "T20 2024", "green"), ("odi", "ODI 2023", "dry"), ("test", "Test 2025", "hard")]:
        sides = [teams[name + " " + label] for name in ("India", "Australia")]
        tour = play_series(*sides, n=2, fmt=fmt, seed=20, venues=["Lord's", "Wankhede Stadium"],
                           pitch=conditions.prepared_pitch(kind))
        for card, host in zip(tour["matches"], ("England", "India")):
            c = card["conditions"]
            assert c["report"] == conditions.SURFACES[kind][3]
            assert c["spin_edge"]["wkt"] == conditions.SURFACES[kind][2]
            g = conditions.live_ground(c)
            assert g["country"] == host and ballphys.ground(g, 0, 0)["kind"] == kind


if __name__ == "__main__":
    test_stadium_catalogue()
    test_surface_overrides()
    test_series_conditions()
    print("Stadium and pitch tests passed")
