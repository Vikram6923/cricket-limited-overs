"""run_all.py --changed picks the scripts a change can affect, and all of them when it cannot tell.

    python tests/test_run_all.py          (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import run_all  # noqa: E402

FILES = sorted(run_all.HERE.glob("test_*.py"))


def _picked(*changed: str) -> set[str]:
    return {f.stem.removeprefix("test_") for f in run_all.affected(list(changed), FILES)}


def test_anything_the_matches_use_runs_everything():
    for c in ("engine/look.py", "server/runs.py", "data/engine/odi_model.json", "web_ui.py", "requirements.txt",
              "tests/run_all.py", "some/new/file.txt"):
        assert len(_picked(c)) == len(FILES), c
        assert len(_picked("webui/app.js", c)) == len(FILES), c


def test_a_page_change_runs_what_reads_the_page():
    page = _picked("webui/app.js")
    assert {"animation", "arms", "ballphys", "bowl3d", "gear", "judge", "live_play", "public", "regressions", "run_outs",
            "show", "skeleton", "sounds", "talk", "usage"} <= page
    assert not page & {"engine", "career", "auction", "shots", "aggression", "test_engine"}   # matches only
    assert _picked("scripts/audit_animation.mjs") == page


def test_a_changed_script_runs_with_those_that_import_it():
    assert _picked("tests/test_look.py") == {"look"}
    assert {"engine", "aggression", "shots", "talk"} <= _picked("tests/test_engine.py")


def test_documents():
    assert _picked("docs/sound.md") == _picked("README.md") == {"sounds", "run_all"}      # this script names them
    assert _picked() == set()


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok  {name}")
