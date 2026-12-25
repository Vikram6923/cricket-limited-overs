"""Run every test script, several at a time, and say which failed.

    python tests/run_all.py            # all of them, on most of this computer's cores (about a minute)
    python tests/run_all.py -j 1       # one at a time
    python tests/run_all.py engine tournament     # only tests/test_engine.py and tests/test_tournament.py
    python tests/run_all.py --changed             # only what this branch's changes since origin/main can affect
    python tests/run_all.py --changed HEAD        # ... what is not committed yet

--changed is for the page (webui/), scripts, tests and documents: it finds the scripts that use them. A change to
the engine, the server, the data or anything it does not know runs them all, as nearly every script plays matches.

Each script is its own process (they patch engine functions and start servers, so they must not share one), and
the longest ones start first, by their times in the last runs on this computer. As many run at once as there is free
memory for. A second full run (from another checkout, or another person's or agent's terminal) waits for the first:
two at once take longer than one after the other. Exit code 1 if any script failed; a failed script's output is
printed in full.
"""
from __future__ import annotations

import argparse
import ast
import contextlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from engine.pool import default_jobs  # noqa: E402

SLOW_FIRST = ("shots", "aggression", "animation", "bowling", "multiplayer", "test_balls", "state_career",
              "test_career", "test_control", "career", "show", "auction")      # until this computer has times of its own
FEW = 5                                         # a run of this many scripts does not wait its turn
SCRIPT_MB = 250                                 # what one script takes, the larger ones
KEEP = Path(tempfile.gettempdir()) / "cricket-tests"         # every checkout's: the last times, and the queue's lock


def last_times() -> dict:
    try:
        return {k: float(v) for k, v in json.loads((KEEP / "times.json").read_text(encoding="utf-8")).items()}
    except (OSError, ValueError, AttributeError, TypeError):
        return {}


def save_times(times: dict) -> None:
    with contextlib.suppress(OSError):          # only a hint for the next run's order
        KEEP.mkdir(exist_ok=True)
        new = KEEP / f"times.{os.getpid()}.tmp"
        new.write_text(json.dumps({**last_times(), **times}), encoding="utf-8")
        new.replace(KEEP / "times.json")


def longest_first(files: list[Path], times: dict) -> list[Path]:
    """By the last times; those without one first, in case they are long, in SLOW_FIRST's order."""
    name = lambda f: f.stem.removeprefix("test_")
    rank = {n: i for i, n in enumerate(SLOW_FIRST)}
    return sorted(files, key=lambda f: (-times.get(name(f), float("inf")), rank.get(name(f), len(rank))))


def _try_lock(f) -> bool:
    try:
        if os.name == "nt":
            import msvcrt
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except OSError:
        return False


@contextlib.contextmanager
def our_turn(wait: bool = True):
    """Holds this computer's one place for a full run. The system lets go of it when the process ends, however it
    ends, so a killed run never blocks the next."""
    try:
        KEEP.mkdir(exist_ok=True)
        f = open(KEEP / "running.lock", "a+b")
    except OSError:                             # no place for a lock (another user's folder): run without one
        yield
        return
    with f:
        if wait and not _try_lock(f):
            print("another full test run is going on this computer: waiting for it (--no-wait to start now)", flush=True)
            while not _try_lock(f):
                time.sleep(1)
        yield


@lru_cache(maxsize=None)
def uses(path: Path) -> tuple[set[str], str]:
    """(the modules a test script imports, its other strings joined: the files and programs it names). Its
    docstrings are left out: they name documents it does not read."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    docs = {id(n.body[0].value) for n in ast.walk(tree)
            if isinstance(n, (ast.Module, ast.ClassDef, ast.FunctionDef)) and n.body and isinstance(n.body[0], ast.Expr)}
    mods, names = set(), []
    for n in ast.walk(tree):
        if isinstance(n, ast.Import):
            mods |= {a.name for a in n.names}
        elif isinstance(n, ast.ImportFrom) and n.module:
            mods |= {n.module, *(f"{n.module}.{a.name}" for a in n.names)}
        elif isinstance(n, ast.Constant) and isinstance(n.value, str) and id(n) not in docs:
            names.append(n.value)
    return mods, "\n".join(names)


def affected(changed: list[str], files: list[Path]) -> list[Path]:
    """The test scripts these changed files (paths from the project folder) can affect; all of them when in doubt."""
    use = {f: uses(f) for f in files}
    out: set[Path] = set()
    for c in changed:
        if re.fullmatch(r"tests/test_\w+\.py", c):
            new = {f for f in files if f.name == Path(c).name}
            while new:                              # and the scripts that import it, and those that import them
                out |= new
                new = {f for f in files for n in new if n.stem in use[f][0]} - out
        elif re.match(r"webui/|(tests|scripts)/[^/]+\.(m?js|html)$", c):       # the page, and what checks it in node
            out |= {f for f, (_, names) in use.items() if re.search(r"webui|\.(m?js|css|html)\b|\bnode\b|<\w+|^/$", names, re.M)}
        elif re.match(r"scripts/", c):
            out |= {f for f, (mods, names) in use.items()
                    if "scripts" in names or Path(c).stem in names or any(Path(c).stem in m.split(".") for m in mods)}
        elif re.match(r"docs/|[^/]+\.md$|LICENSE$", c):
            out |= {f for f, (_, names) in use.items() if re.search(r"docs|\.md\b|LICENSE", names)}
        else:
            return files
    return [f for f in files if f in out]


def changed_since(base: str) -> list[str]:
    """Files changed since this branch left base, committed or not, new ones too."""
    def git(*a: str) -> list[str]:
        p = subprocess.run(["git", "-c", "core.quotepath=off", *a], cwd=HERE.parent, capture_output=True, text=True,
                           encoding="utf-8")
        if p.returncode:
            sys.exit(f"--changed: git {a[0]} failed: {p.stderr.strip()}")
        return p.stdout.splitlines()
    start = git("merge-base", base, "HEAD")[0]
    return sorted({*git("diff", "--name-only", "--no-renames", start), *git("ls-files", "--others", "--exclude-standard")})


def run(path: Path) -> tuple[str, int, float, str]:
    t = time.time()
    env = {"CRICKET_JOBS": "2", **os.environ, "PYTHONHASHSEED": os.environ.get("PYTHONHASHSEED", "random")}
    p = subprocess.run([sys.executable, str(path)], cwd=HERE.parent, capture_output=True, text=True, env=env)
    return path.stem, p.returncode, time.time() - t, p.stdout + p.stderr


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("names", nargs="*", help="test scripts to run (engine, tournament ...); default: all")
    ap.add_argument("-j", "--jobs", type=int, help="scripts at once (default: what the cores and free memory allow)")
    ap.add_argument("--no-wait", action="store_true", help="do not wait for another full run to finish")
    ap.add_argument("--changed", nargs="?", const="origin/main", metavar="BASE",
                    help="only the scripts that changes since BASE (default origin/main) can affect")
    a = ap.parse_args(argv)
    files = sorted(HERE.glob("test_*.py"))
    if a.changed and a.names:
        ap.error("give --changed or names, not both")
    if a.changed:
        changed, every = changed_since(a.changed), len(files)
        files = affected(changed, files)
        print(f"{len(changed)} files changed since {a.changed}: {len(files)} of {every} test scripts")
    if a.names:
        want = {n.removeprefix("test_").removesuffix(".py") for n in a.names}
        missing = want - {f.stem.removeprefix("test_") for f in files}
        if missing:
            print("no such test script:", ", ".join(sorted(missing)))
            return 2
        files = [f for f in files if f.stem.removeprefix("test_") in want]
    files = longest_first(files, last_times())
    if len(files) <= FEW:
        return play(files, a.jobs)
    with our_turn(not a.no_wait):
        return play(files, a.jobs)


def play(files: list[Path], jobs: int | None) -> int:
    jobs = jobs or default_jobs(each_mb=SCRIPT_MB)
    t0, failed, times = time.time(), [], {}
    print(f"{len(files)} test scripts, {jobs} at a time", flush=True)
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        for name, code, secs, out in pool.map(run, files):
            print(f"{'ok  ' if code == 0 else 'FAIL'} {name:22} {secs:5.0f}s", flush=True)
            if code == 0:
                times[name.removeprefix("test_")] = round(secs, 1)
            if code:
                failed.append(name)
                print(out.rstrip())
    save_times(times)
    print(f"{len(files) - len(failed)} of {len(files)} test scripts passed in {time.time() - t0:.0f}s"
          + (f"; failed: {', '.join(failed)}" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
