"""The website without a server: the worker that stands in for it (webui/offline/worker.js) and the one that keeps the
site for when there is no network (webui/offline/sw.js), both in Node, and what scripts/build_web.py writes. The engine is the release build of rust/ (skipped without it, or without Node).

    python tests/test_offline_web.py          (no pytest needed; also works under pytest)
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import threading
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import build_web  # noqa: E402
import serve_web  # noqa: E402

EXE = ROOT / "rust" / "target" / "release" / ("cricket.exe" if sys.platform == "win32" else "cricket")


def test_the_worker():
    if not EXE.exists() or not shutil.which("node"):
        print("skipped: needs Node and cargo build --release in rust/")
        return
    with tempfile.TemporaryDirectory() as d:                # with the site's own data
        build_web.write_data(Path(d))
        p = subprocess.run(["node", str(ROOT / "tests" / "offline_worker.js"), str(EXE), d], capture_output=True, text=True,
                           encoding="utf-8", timeout=120)
    assert p.returncode == 0 and p.stdout.startswith("ok"), p.stdout + p.stderr


def test_the_site_without_a_network():
    if not shutil.which("node"):
        print("skipped: needs Node")
        return
    with tempfile.TemporaryDirectory() as d:
        build_web.write_data(Path(d) / "data")
        build_web.write_pages(Path(d))
        (Path(d) / "cricket.wasm").write_bytes(b"in its place")
        build_web.write_sw(Path(d))
        p = subprocess.run(["node", str(ROOT / "tests" / "offline_sw.js"), d], capture_output=True, text=True,
                           encoding="utf-8", timeout=120)
    assert p.returncode == 0 and p.stdout.startswith("ok"), p.stdout + p.stderr


def test_the_server_for_trying_it():
    """A first visit asks for many files at once: none is refused, and the browser asks again whether one changed."""
    with tempfile.TemporaryDirectory() as d:
        (Path(d) / "a.js").write_text("1", encoding="utf-8")
        with serve_web.Server(("127.0.0.1", 0), partial(serve_web.Handler, directory=d)) as server:
            threading.Thread(target=server.serve_forever, daemon=True).start()

            def get(_):
                with urllib.request.urlopen(f"http://127.0.0.1:{server.server_port}/a.js", timeout=20) as r:
                    return r.status, r.headers["Cache-Control"], r.headers["Content-Type"]
            with ThreadPoolExecutor(64) as pool:
                assert set(pool.map(get, range(300))) == {(200, "no-cache", "text/javascript")}
            server.shutdown()


def test_the_page_loads_the_worker_first():
    with tempfile.TemporaryDirectory() as d:
        build_web.write_pages(Path(d))
        page = (Path(d) / "index.html").read_text(encoding="utf-8")
        scripts = [x.split('"')[0] for x in page.split('<script src="')[1:]]
        assert scripts[0] == "/ui/offline/page.js" and scripts[-1] == "/ui/offline/names.js"
        assert all((Path(d) / s.lstrip("/")).exists() for s in scripts)
    assert "offline" not in (ROOT / "webui" / "index.html").read_text(encoding="utf-8"), "the server's page has none"


def test_the_data_is_all_there():
    files = build_web.data_files()
    assert len(set(files)) == len(files) and all((ROOT / "data" / f).exists() for f in files)
    assert {"engine/positions_t20.json", "engine/positions_odi.json", "engine/positions_test.json"} <= set(files)
    r = {"positions": {"3": 2}, "by_year": {"2020": {"m": 2, "bowl": {"balls": 6, "runs": 9}, "teams": {"X": 2}, "z": 1}}}
    assert json.loads(json.dumps(build_web.career(r))) == {
        "by_year": {"2020": {"m": 2, "teams": {"X": 2}, "bowl": {"balls": 6}}}}


if __name__ == "__main__":
    for name, f in list(globals().items()):
        if name.startswith("test_") and callable(f):
            f()
            print("ok  ", name)
