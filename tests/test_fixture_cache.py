"""The calibrations' real matches are read from the archive once, and again when anything they come from changes.

    python tests/test_fixture_cache.py          (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import json
import sys
import tempfile
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engine import calibrate as C  # noqa: E402


def _match(year: int) -> dict:
    ball = {"batter": "A1", "non_striker": "A2", "bowler": "B1", "runs": {"batter": 4, "extras": 0, "total": 4}}
    inns = [{"team": t, "overs": [{"over": 0, "deliveries": [{**ball, "batter": f"{t}1", "non_striker": f"{t}2"}]}]}
            for t in "AB"]
    return {"info": {"dates": [f"{year}-05-01"], "gender": "male", "teams": ["A", "B"], "overs": 20,
                     "outcome": {"winner": "A"}, "toss": {"winner": "A", "decision": "bat"}, "venue": "Somewhere",
                     "players": {t: [f"{t}1", f"{t}2"] for t in "AB"},
                     "registry": {"people": {f"{t}{i}": f"id{t}{i}" for t in "AB" for i in (1, 2)}}}, "innings": inns}


def test_read_once_until_something_changes():
    was, reads = (C.RAW, C.CACHE, C.read_fixtures), []
    with tempfile.TemporaryDirectory() as d:
        C.RAW, C.CACHE = Path(d), Path(d) / "cache"
        C.read_fixtures = lambda s: (reads.append(1), was[2](s))[1]
        try:
            suite = {"fmt": "t20", "zip": "x_json.zip", "comp": "ipl", "years": (2020, 2022), "full": False}

            def archive(*years):
                with zipfile.ZipFile(Path(d) / "x_json.zip", "w") as zf:
                    for y in years:
                        zf.writestr(f"{y}.json", json.dumps(_match(y)))
            archive(2021)
            first = C.fixtures(suite)
            assert len(first) == 1 and first[0]["real"]["inns"][0]["fours"] == 1
            assert C.fixtures(suite) == first and len(reads) == 1            # kept, tuples and all
            archive(2021, 2022)
            assert len(C.fixtures(suite)) == 2 and len(reads) == 2           # a new download
            assert len(C.fixtures({**suite, "years": (2022, 2022)})) == 1 and len(reads) == 3        # another suite
            (C.CACHE / "fixtures_x.pkl").write_bytes(b"broken")
            assert len(C.fixtures(suite)) == 2 and len(reads) == 4
        finally:
            C.RAW, C.CACHE, C.read_fixtures = was


if __name__ == "__main__":
    test_read_once_until_something_changes()
    print("ok  test_read_once_until_something_changes")
