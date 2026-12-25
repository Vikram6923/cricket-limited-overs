"""Worker processes: how many, and that they end with the process that started them, even when it is killed
(engine/pool.py).

    python tests/test_pool.py          (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import pool as P  # noqa: E402
from engine.pool import default_jobs, workers  # noqa: E402

PARENT = """
import os, sys, time
sys.path.insert(0, {root!r})
from engine.pool import workers
if __name__ == "__main__":
    pool = workers(2)
    list(pool.map(time.sleep, [0.5] * 4))
    print(*pool._processes, flush=True)
    time.sleep(120)
"""


def _alive(pid: int) -> bool:
    if os.name != "nt":
        try:
            os.kill(pid, 0)
            return True
        except ProcessLookupError:
            return False
    import ctypes
    k = ctypes.windll.kernel32
    k.OpenProcess.restype = ctypes.c_void_p
    h = k.OpenProcess(0x00100000, False, pid)              # SYNCHRONIZE
    if not h:
        return False
    try:
        return k.WaitForSingleObject(ctypes.c_void_p(h), 0) != 0
    finally:
        k.CloseHandle(ctypes.c_void_p(h))


def test_as_many_workers_as_there_is_memory_for():
    free, cores, env = P.free_mb, os.cpu_count, os.environ.pop("CRICKET_JOBS", None)
    try:
        os.cpu_count = lambda: 12
        for mb, n in ((None, 8), (64000, 8), (1500, 5), (700, 2), (100, 1), (0, 1)):
            P.free_mb = lambda mb=mb: mb
            assert default_jobs() == n, (mb, default_jobs())
        P.free_mb = lambda: 64000
        assert default_jobs(4) == 4 and default_jobs(16) == 11
        os.environ["CRICKET_JOBS"] = "2"
        assert default_jobs() == 2 and default_jobs(1) == 1
        os.cpu_count = lambda: 1
        assert default_jobs() == 1
    finally:
        P.free_mb, os.cpu_count = free, cores
        os.environ.pop("CRICKET_JOBS", None)
        if env is not None:
            os.environ["CRICKET_JOBS"] = env
    real = free()
    assert real is None or 0 < real < 10 ** 8


def test_workers_do_the_work():
    with workers(2) as pool:
        assert list(pool.map(abs, [-1, 2, -3])) == [1, 2, 3]


def test_workers_leave_when_the_parent_is_killed():
    with tempfile.TemporaryDirectory() as d:
        script = Path(d) / "parent.py"                     # a file: started processes import the main module again
        script.write_text(PARENT.format(root=str(ROOT)), encoding="utf-8")
        p = subprocess.Popen([sys.executable, str(script)], stdout=subprocess.PIPE, text=True)
        try:
            pids = [int(x) for x in p.stdout.readline().split()]
            assert len(pids) == 2 and all(map(_alive, pids)), pids
        finally:
            p.kill()
            p.wait()
            p.stdout.close()
        end = time.time() + 30
        while any(map(_alive, pids)) and time.time() < end:
            time.sleep(0.1)
        assert not any(map(_alive, pids)), "workers outlived their parent"


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok  {name}")
