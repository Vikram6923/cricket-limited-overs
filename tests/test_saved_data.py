"""What the server keeps is not lost: a career changed while its season is played, requests from other websites,
deleting without saying what, and results that fail to save."""
from __future__ import annotations

import shutil
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import web_ui  # noqa: E402
from server import core, runs  # noqa: E402

FOLDERS = {"LAST": "last", "SAVED": "saved", "CAREERS": "careers", "TEAMS": "teams.json", "AUCTION_LAST": "auction.json"}


class Temp:
    """The local user's folders in a temporary directory (restored afterwards)."""

    def __enter__(self):
        self.old = {k: getattr(core, k) for k in FOLDERS}
        self.tmp = Path(tempfile.mkdtemp())
        for k, n in FOLDERS.items():
            setattr(web_ui, k, self.tmp / n)
        return web_ui.app.test_client()

    def __exit__(self, *exc):
        web_ui._cancel(web_ui.LOCAL.job)
        for k, p in self.old.items():
            setattr(web_ui, k, p)
        web_ui.LOCAL.job = None
        shutil.rmtree(self.tmp, ignore_errors=True)


def wait_done(cl, timeout=180) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        st = cl.get("/api/status").get_json()
        if st["status"] != "running":
            return st
        time.sleep(0.05)
    raise AssertionError("the run did not finish")


def fake_run(d: Path, title="Old") -> None:
    d.mkdir(parents=True)
    (d / "summary.json").write_text(f'{{"title": "{title}", "batting": [], "bowling": []}}', encoding="utf-8")


MATCH = {"mode": "series", "fmt": "t20", "comp": "t20i_full", "year": 2024, "team1": "India T20 2024",
         "team2": "Australia T20 2024", "matches": 1, "seed": "3"}


def test_career_unchanged_during_its_season():
    with Temp() as cl:
        new = {"league": "test", "season": "2018", "nations": ["Australia", "England", "India", "New Zealand"],
               "rounds": 1, "seed": 5, "name": "Old"}
        cid = cl.post("/api/career/new", json=new).get_json()["id"]
        assert cl.post("/api/run", json={"mode": "career", "career": cid}).status_code == 200
        for path, body in (("rename", {"name": "New"}), ("delete", {})):
            r = cl.post(f"/api/career/{path}", json={"id": cid, **body})
            assert r.status_code == 409 and "season" in r.get_json()["error"], (path, r.status_code)
        assert wait_done(cl)["status"] == "done"
        assert cl.post("/api/career/rename", json={"id": cid, "name": "New"}).status_code == 200
        assert [c["name"] for c in cl.get("/api/careers").get_json()] == ["New"]
        assert cl.post("/api/career/delete", json={"id": cid}).get_json()["careers"] == []
        assert cl.post("/api/career/rename", json={"id": cid, "name": "x"}).status_code == 404


def test_other_websites_refused():
    with Temp() as cl:
        fake_run(core.SAVED / "a")
        evil = [{"Origin": "https://evil.example"}, {"Origin": "null"}, {"Origin": "http://localhost:3000"},
                {"Sec-Fetch-Site": "cross-site"}, {"Sec-Fetch-Site": "same-site"}, {"Host": "evil.example"}]
        for h in evil:
            r = cl.post("/api/saved/delete", data='{"id": "a"}', content_type="text/plain", headers=h)
            assert r.status_code == 403 and (core.SAVED / "a").exists(), h
        assert cl.get("/api/saved", headers={"Host": "evil.example"}).status_code == 403
        # the app's own page: here, on the Wi-Fi (plain HTTP, no Sec-Fetch-Site), and a bookmark
        own = [{"Origin": "http://localhost:5070", "Host": "localhost:5070", "Sec-Fetch-Site": "same-origin"},
               {"Origin": "http://192.168.1.7:5070", "Host": "192.168.1.7:5070"},
               {"Origin": "http://my-laptop:5070", "Host": "my-laptop:5070"},
               {"Origin": "http://[::1]:5070", "Host": "[::1]:5070"}, {}]
        for h in own:
            assert cl.post("/api/saved/rename", json={"id": "a", "name": "b"}, headers=h).status_code == 200, h


def test_hosted_site_by_its_own_name():
    """--public is reached by a real name, and a proxy may pass another Host: the browser's word is enough."""
    old = web_ui.app.config["MULTI"], core.VISITORS_DIR
    tmp = Path(tempfile.mkdtemp())
    web_ui.app.config["MULTI"], web_ui.VISITORS_DIR = True, tmp
    try:
        cl = web_ui.app.test_client()
        h = {"Host": "10.0.0.2:8080", "Origin": "https://cricket.example", "Sec-Fetch-Site": "same-origin"}
        assert cl.post("/api/saved/delete", json={}, headers=h).status_code == 400      # reached: no id given
        assert cl.get("/api/saved", headers={"Host": "cricket.example"}).status_code == 200
        assert cl.post("/api/saved/delete", json={}, headers={**h, "Sec-Fetch-Site": "cross-site"}).status_code == 403
    finally:
        web_ui.app.config["MULTI"], web_ui.VISITORS_DIR = old
        web_ui.VISITORS.clear()
        shutil.rmtree(tmp, ignore_errors=True)


def test_only_saved_runs_are_deleted():
    with Temp() as cl:
        fake_run(core.LAST)
        fake_run(core.CAREERS / "c" / "seasons" / "2024")
        fake_run(core.SAVED / "a")
        for run in (None, "", "career/c/2024"):
            for path in ("delete", "rename"):
                r = cl.post(f"/api/saved/{path}", json={"id": run, "name": "x"})
                assert r.status_code == 400 and r.get_json()["error"], (path, run)
        assert not (core.LAST / "meta.json").exists() and (core.CAREERS / "c" / "seasons" / "2024").exists()
        assert cl.post("/api/saved/delete", json={"id": "a"}).get_json()["saved"] == []
        assert (core.LAST / "summary.json").exists()


def test_failed_save_keeps_old_results():
    with Temp() as cl:
        fake_run(core.LAST)
        real = runs.save

        def broken(res, d):
            real(res, d)
            raise OSError("disk full")
        runs.save = broken
        try:
            assert cl.post("/api/run", json=MATCH).status_code == 200
            assert wait_done(cl)["status"] == "error"
        finally:
            runs.save = real
        assert cl.get("/api/results").get_json()["title"] == "Old"
        assert cl.post("/api/run", json=MATCH).status_code == 200
        assert wait_done(cl)["status"] == "done"
        assert cl.get("/api/results").get_json()["title"] != "Old" and cl.get("/api/match/1").status_code == 200
        assert [p.name for p in core.LAST.parent.iterdir() if p.name.startswith(".")] == []


def test_swap_waits_for_a_reader():
    """Windows refuses to move a folder while one of its files is open: the swap waits, and gives up unharmed."""
    import threading
    tmp = Path(tempfile.mkdtemp())
    try:
        fake_run(tmp / "last")
        f = open(tmp / "last" / "summary.json", encoding="utf-8")
        threading.Timer(0.4, f.close).start()
        core.replace_dir(tmp / "last", lambda d: fake_run(d, "New"))
        assert '"New"' in (tmp / "last" / "summary.json").read_text(encoding="utf-8")
        if sys.platform == "win32":
            with open(tmp / "last" / "summary.json", encoding="utf-8"):
                try:
                    core.replace_dir(tmp / "last", lambda d: fake_run(d, "Newer"))
                    raise AssertionError("moved an open folder")
                except PermissionError:
                    pass
            assert '"New"' in (tmp / "last" / "summary.json").read_text(encoding="utf-8")
            assert [p.name for p in tmp.iterdir()] == ["last"]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok ", name)
