"""run_all.py: the longest scripts first, and one full run at a time on a computer.

    python tests/test_run_order.py          (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import run_all  # noqa: E402

HOLD = """
import sys, time
from pathlib import Path
sys.path.insert(0, {here!r})
import run_all
run_all.KEEP = Path({keep!r})
with run_all.our_turn():
    print("in", flush=True)
    time.sleep({secs})
"""


def _hold(keep: str, secs: float) -> subprocess.Popen:
    return subprocess.Popen([sys.executable, "-c", HOLD.format(here=str(HERE), keep=keep, secs=secs)],
                            stdout=subprocess.PIPE, text=True)


def test_longest_first():
    files = [Path(f"test_{n}.py") for n in ("a", "auction", "animation", "z")]
    names = lambda fs: [f.stem.removeprefix("test_") for f in fs]
    assert names(run_all.longest_first(files, {})) == ["animation", "auction", "a", "z"]
    assert names(run_all.longest_first(files, {"a": 5, "auction": 50, "animation": 9})) == ["z", "auction", "animation", "a"]
    assert names(run_all.longest_first(files, {"a": 5})) == ["animation", "auction", "z", "a"]      # after a small run


def test_times_are_kept_and_a_bad_file_is_no_trouble():
    keep = run_all.KEEP
    with tempfile.TemporaryDirectory() as d:
        run_all.KEEP = Path(d) / "k"
        try:
            assert run_all.last_times() == {}
            run_all.save_times({"a": 1.5})
            run_all.save_times({"b": 2})
            assert run_all.last_times() == {"a": 1.5, "b": 2.0}
            for bad in ("{", "[1]", '{"a": null}'):
                (run_all.KEEP / "times.json").write_text(bad, encoding="utf-8")
                assert run_all.last_times() == {}
        finally:
            run_all.KEEP = keep


def test_the_second_run_waits_and_a_killed_one_does_not_block():
    with tempfile.TemporaryDirectory() as d:
        first = _hold(d, 60)
        assert first.stdout.readline().strip() == "in"
        second = _hold(d, 0)
        try:
            assert second.stdout.readline().startswith("another full test run")
            time.sleep(1.5)
            assert second.poll() is None                      # still waiting
        finally:
            first.kill()
            first.wait()
        assert second.communicate(timeout=30)[0].strip() == "in"
        first.stdout.close()


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok  {name}")
