"""The hosted site's usage counts (server/usage.py): who is counted and what is kept about them, matches simulated and
captained, two players, runs from before the counting, the owner's page, and that a failure never reaches a visitor."""
from __future__ import annotations

import base64
import json
import os
import sqlite3
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

import web_ui  # noqa: E402
from server import usage  # noqa: E402
from test_public import Public, series, wait_done  # noqa: E402

IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"
ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"
TABLET = "Mozilla/5.0 (Linux; Android 15; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"


class Counted(Public):
    """The hosted site with counting on, its database beside the visitors' folders (in a temporary directory)."""

    def __init__(self, stats="owner", **config):
        super().__init__(USAGE_DB=None, STATS_PASSWORD=None, **config)
        self.stats = stats

    def __enter__(self):
        super().__enter__()
        web_ui.VISITORS_DIR = self.tmp / "visitors"
        self.begin()
        return self

    def begin(self):
        usage.start(self.tmp / "usage.db", self.stats)
        until(lambda: self.rows("select 1 from meta where key='imported'"))

    def rows(self, sql):
        con = sqlite3.connect(self.tmp / "usage.db")
        try:
            return con.execute(sql).fetchall()
        finally:
            con.close()


def until(ready, timeout=60):
    deadline = time.time() + timeout
    while not (got := ready()):
        assert time.time() < deadline, "waited too long"
        time.sleep(0.02)
    return got


def visit(ua=WINDOWS, ip="203.0.113.5", country="IN", cl=None):
    cl = cl or web_ui.app.test_client()
    h = {"User-Agent": ua, "CF-Connecting-IP": ip, "CF-IPCountry": country}
    cl.get("/", headers=h)                          # the page gives the cookie; its script then asks for the catalogue
    assert cl.get("/api/meta?quick=1", headers=h).status_code == 200
    return cl


def owner(password="owner"):
    return {"Authorization": "Basic " + base64.b64encode(f"me:{password}".encode()).decode()}


def finished(pub, n):
    """The runs' rows, once n of them have ended (the row is written just after the visitor sees "done")."""
    until(lambda: pub.rows("select count(*) from runs where finished is not null")[0][0] >= n)
    return pub.rows("select mode, fmt, status, matches, captained from runs order by id")


def test_devices():
    assert usage.device(IPHONE) == ("Phone", "iOS", "Safari")
    assert usage.device(WINDOWS) == ("Computer", "Windows", "Chrome")
    assert usage.device(ANDROID) == ("Phone", "Android", "Chrome")
    assert usage.device(TABLET)[0] == "Tablet"
    assert usage.device(WINDOWS + " Edg/140.0")[2] == "Edge"
    assert usage.device("") == ("Computer", "Other", "Other")


def test_visitors():
    with Counted() as pub:
        a = visit(IPHONE)
        visit(IPHONE, cl=a), visit(IPHONE, cl=a)                                # the same browser again
        visit(WINDOWS)                                                          # another one on the same Wi-Fi
        visit(ANDROID, ip="2001:db8:1:2::1", country="CA"), visit(ANDROID, ip="2001:db8:1:2:9::7", country="XX")
        visit("Mozilla/5.0 (compatible; Googlebot/2.1)", ip="198.51.100.1")
        web_ui.app.test_client().get("/", headers={"User-Agent": WINDOWS})      # the page alone: no script ran
        web_ui.app.test_client().get("/api/meta", headers={"User-Agent": WINDOWS})          # keeps no cookie
        t = usage.usage_totals()
        assert (t["browsers"], t["networks"], t["returning"]) == (4, 2, 0), t
        assert t["devices"] == [("Phone", 3), ("Computer", 1)]
        assert t["countries"] == [("IN", 2), ("CA", 1), ("Not known", 1)]
        # nothing that names a visitor is in the file
        raw = (pub.tmp / "usage.db").read_bytes()
        for secret in ("203.0.113.5", "2001:db8", a.get_cookie("vid").value, "Mozilla"):
            assert secret.encode() not in raw, secret
        # back on another day
        usage._SEEN.clear()
        real, usage._day = usage._day, lambda t=None: "2099-01-01"
        try:
            visit(IPHONE, cl=a)
        finally:
            usage._day = real
        assert usage.usage_totals()["returning"] == 1 and usage.usage_totals()["browsers"] == 4


def test_matches():
    """Simulated, captained (a decision was made in it), handed straight to the computer, and stopped halfway."""
    with Counted() as pub:
        cl = visit()
        assert cl.post("/api/run", json=series(1, n=2)).status_code == 200
        assert wait_done(cl)["status"] == "done"
        assert finished(pub, 1) == [("series", "t20", "done", 2, 0)]

        def captain(seed, n, answers):
            r = cl.post("/api/run", json={**series(seed, n=n), "captain_i": 0, "manual": ["toss", "xi", "bowler", "result"]})
            assert r.status_code == 200, r.get_json()
            for extra in answers:
                q = until(lambda: (cl.get("/api/status").get_json().get("captain") or {}).get("pending"))
                assert cl.post("/api/decide", json={"id": q["id"], "choice": None, **extra}).status_code == 200
                until(lambda: ((cl.get("/api/status").get_json().get("captain") or {}).get("pending") or {}).get("id") != q["id"])

        captain(2, 1, [{"skip": "all"}])
        assert wait_done(cl)["status"] == "done"
        assert finished(pub, 2)[1][3:] == (1, 0)                  # captain by name only
        captain(3, 2, [{}, {"skip": "all"}])
        assert wait_done(cl)["status"] == "done"
        assert finished(pub, 3)[2][3:] == (2, 1)                  # one call in the first match, none in the second
        captain(4, 2, [{}])
        until(lambda: cl.get("/api/status").get_json()["captain"]["pending"])
        cl.post("/api/stop")
        assert wait_done(cl)["status"] == "stopped"
        assert finished(pub, 4)[3] == ("series", "t20", "stopped", 0, 0)
        t = usage.usage_totals()
        assert (t["matches"], t["captained"], t["modes"]) == (5, 1, [("Match / Series", 5)]), t
        assert sum(d[2] for d in t["days"]) == 5
        # a run the server didn't live to finish isn't left "running"
        with sqlite3.connect(pub.tmp / "usage.db") as con:
            con.execute("insert into runs(started, visitor, status) values(1,'x','running')")
        con.close()
        pub.begin()
        assert pub.rows("select count(*) from runs where status='interrupted'") == [(1,)]


def test_two_players_and_own_browsers():
    with Counted() as pub:
        host, guest = visit(), visit(IPHONE)
        conds = {"fmt": "t20", "comp": "t20i_full", "year": 2024, "venues": [], "rain": False, "seed": "9",
                 "clock": "off", "series": "1"}
        h = host.post("/api/mp/create", json=conds).get_json()
        g = guest.post("/api/mp/join", json={"code": h["code"]}).get_json()
        for cl, tok, team in ((host, h["token"], "India T20 2024"), (guest, g["token"], "England T20 2024")):
            r = cl.post("/api/mp/lobby", json={"token": tok, "team": team, "manual": [], "ready": True})
            assert r.status_code == 200, r.get_json()
        assert finished(pub, 1) == [("mp", "t20", "done", 1, 0)]
        mine = lambda cl, v: cl.post("/stats/mine", data={"mine": v}, headers=owner())
        assert usage.usage_totals()["two_player"] == 1
        assert mine(host, "1").status_code == 303
        t = usage.usage_totals()                                  # still someone else's match too
        assert (t["browsers"], t["matches"], t["mine"]) == (1, 1, 1), t
        mine(guest, "1")
        t = usage.usage_totals()
        assert (t["browsers"], t["matches"], t["networks"], t["days"]) == (0, 0, 0, []), t
        assert usage.usage_totals(everyone=True)["matches"] == 1
        visit(IPHONE, ip="203.0.113.99", cl=guest)                # another visit doesn't undo it
        mine(host, "0")
        assert usage.usage_totals()["browsers"] == 1


def test_runs_from_before():
    """The first start counts what is still in the visitors' folders, each run once, and only the first start."""
    pub = Counted()
    Public.__enter__(pub)
    try:
        web_ui.VISITORS_DIR = pub.tmp / "visitors"

        def run(vid, where, seed, n, captaincy=None, mode="series", days=5):
            d = pub.tmp / "visitors" / vid / where
            (d / "matches").mkdir(parents=True)
            (d / "summary.json").write_text(json.dumps({"seed": seed, "mode": mode, "format": "t20", "title": "t",
                                                        "fixtures": [seed]}), encoding="utf-8")
            for i in range(n):
                (d / "matches" / f"{i:03d}.json").write_text(json.dumps({"captaincy": captaincy}), encoding="utf-8")
            os.utime(d / "summary.json", (time.time() - days * 86400,) * 2)
        a, b = "a" * 24, "b" * 24
        run(a, "last", 1, 3, {"India": [{"kind": "toss"}]}), run(a, "saved/kept", 1, 3, {"India": [{"kind": "toss"}]})
        run(a, "careers/c/seasons/2025", 2, 60, {"India": []}, "career", 9)
        run(b, "last", 3, 1, None, "mp"), run(a, "saved/friend", 3, 1, None, "mp")
        run(b, ".last-ab12.new", 4, 7)                            # half-written
        (pub.tmp / "visitors" / b / "saved" / "bad").mkdir(parents=True)
        (pub.tmp / "visitors" / b / "saved" / "bad" / "summary.json").write_text("{", encoding="utf-8")
        os.utime(pub.tmp / "visitors" / b / "saved" / "bad" / "summary.json", (1e9, 1e9))
        pub.begin()
        t = usage.usage_totals()
        assert (t["browsers"], t["matches"], t["captained"], t["two_player"]) == (2, 64, 3, 1), t
        assert t["networks"] == 0 and t["devices"] == [("Not known", 2)] and t["returning"] == 2
        assert t["since"] == usage._day(time.time() - 9 * 86400)
        page = web_ui.app.test_client().get("/stats", headers=owner()).get_data(as_text=True)
        assert "from before " + t["imported"] in page
        run(a, "saved/later", 9, 5)
        pub.begin()
        assert usage.usage_totals()["matches"] == 64
        # the same visitor, now seen with a device, is still the same one
        cl = web_ui.app.test_client()
        cl.set_cookie("vid", a)
        visit(IPHONE, cl=cl)
        t = usage.usage_totals()
        assert t["browsers"] == 2 and t["devices"] == [("Not known", 1), ("Phone", 1)]
    finally:
        pub.__exit__()


def test_page():
    with Counted(PASSWORD="friends") as pub:
        cl = web_ui.app.test_client()
        assert cl.get("/stats").status_code == 401
        assert cl.get("/stats", headers=owner("friends")).status_code == 401      # the friends' password doesn't open it
        assert cl.post("/stats/mine", data={"mine": "1"}, headers=owner("friends")).status_code == 401
        assert cl.get("/", headers=owner()).status_code == 401                    # nor the owner's the site
        r = cl.get("/stats", headers=owner())
        page = r.get_data(as_text=True)
        assert r.status_code == 200 and "Used from 0 browsers" in page and "from before" not in page and r.headers["Cache-Control"] == "no-store"
        r = cl.post("/stats/mine", data={"mine": "1"}, headers={**owner(), "Sec-Fetch-Site": "cross-site"})
        assert r.status_code == 403
        assert "leave it out" in page
        cl.post("/stats/mine", data={"mine": "1"}, headers=owner())
        assert "Count this browser again" in cl.get("/stats", headers=owner()).get_data(as_text=True)
        assert "Your own browsers are included" in cl.get("/stats?all=1", headers=owner()).get_data(as_text=True)
    with Counted(stats=None):                                     # no password set: no page, but it still counts
        visit()
        assert web_ui.app.test_client().get("/stats").status_code == 404
        assert usage.usage_totals()["browsers"] == 1
    assert web_ui.app.test_client().get("/stats").status_code == 404              # on your own computer: nothing


def test_failures_stay_inside():
    with Counted() as pub:
        import contextlib
        import io
        web_ui.app.config["USAGE_DB"] = str(pub.tmp / "gone" / "usage.db")
        with contextlib.redirect_stderr(io.StringIO()) as err:
            cl = visit()
            assert cl.post("/api/run", json=series(1)).status_code == 200
            assert wait_done(cl)["status"] == "done" and cl.get("/api/results").status_code == 200
        assert "Error" in err.getvalue()


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("ok ", name)
