"""Worker processes that never outlive the process that started them.

A ProcessPoolExecutor's workers wait for work on a pipe that every one of them also holds open, so when the parent
is killed (a server stopped from a task manager, a run that hit a time limit) they wait for ever, each with the
ratings in memory: about 130 MB. Here each worker also watches its parent and leaves when it is gone.
"""
from __future__ import annotations

import multiprocessing
import os
import threading
from concurrent.futures import ProcessPoolExecutor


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
