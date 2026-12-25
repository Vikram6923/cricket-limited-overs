"""Worker processes: as many as this computer has memory for, and none that outlive the process that started them.

A ProcessPoolExecutor's workers wait for work on a pipe that every one of them also holds open, so when the parent
is killed (a server stopped from a task manager, a run that hit a time limit) they wait for ever, each with the
ratings in memory: about 130 MB. Here each worker also watches its parent and leaves when it is gone.
"""
from __future__ import annotations

import multiprocessing
import os
import threading
from concurrent.futures import ProcessPoolExecutor

WORKER_MB = 150          # a process that has played T20s (ODIs and Tests: about 60)


def free_mb() -> float | None:
    """Memory that new processes can take now, or None where it cannot be told."""
    if os.name == "nt":
        import ctypes

        class Status(ctypes.Structure):
            _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32)] + [
                (k, ctypes.c_uint64) for k in ("total", "free", "total_commit", "free_commit", "tv", "av", "ave")]
        s = Status(length=ctypes.sizeof(Status))
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(s)):
            return None
        return min(s.free, s.free_commit) / 2 ** 20      # commit runs out first when much is reserved and unused
    try:
        with open("/proc/meminfo", encoding="ascii") as f:
            return next(int(x.split()[1]) / 1024 for x in f if x.startswith("MemAvailable"))
    except (OSError, StopIteration):
        return None


def default_jobs(most: int = 8, each_mb: int = WORKER_MB) -> int:
    """How many processes to use: the cores but one, at most `most`, in at most half the free memory (each takes
    each_mb). CRICKET_JOBS in the environment lowers `most` (for a run beside others)."""
    n = min(most, (os.cpu_count() or 2) - 1, int(os.environ.get("CRICKET_JOBS") or most))
    free = free_mb()
    if free is not None:
        n = min(n, int(free / 2 / each_mb))
    return max(1, n)


def _leave_with_parent() -> None:
    parent = multiprocessing.parent_process()
    if parent is None:
        return

    def watch() -> None:
        parent.join()          # returns when the parent has ended, however it ended
        os._exit(1)            # the main thread is blocked on the pipe: sys.exit would not reach it
    threading.Thread(target=watch, daemon=True, name="leave-with-parent").start()


def workers(n: int) -> ProcessPoolExecutor:
    """A ProcessPoolExecutor of n processes that end with this one."""
    return ProcessPoolExecutor(max_workers=n, initializer=_leave_with_parent)
