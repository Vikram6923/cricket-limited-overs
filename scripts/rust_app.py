"""The web pages' server calls, Flask v Rust (rust/cricket-app, `cricket app`): the same calls in the same order to
both, and every status and every answer must be the same. Captained runs are answered by the made-up people of
scripts/rust_captain.py. Half-way through the captained ones the Rust side is stopped and started again from what it
kept, as when a browser tab is closed.

    python scripts/rust_app.py [--cli PATH] [--procs 3] [--only NAME] [--n 1] [--data DIR]

Give it a build with the system's maths, as Python's (scripts/rust_captain.py says how). Not compared: times, and what
the app says about the modes it does not have (its own answers are checked in rust/cricket-app/tests). A career's id is
the time it was started: the Rust side's is read as Flask's.
"""
from __future__ import annotations

import argparse
import json
import random
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from engine.control import KINDS  # noqa: E402
from rust_captain import EXE, Person, where  # noqa: E402


class Flask:
    """The real server, its files in a temporary folder."""

    def __init__(self, folder: Path):
        import web_ui
        from engine import look
        from server import core, runs
        runs._mine_file = lambda v: folder / "my_players.json"       # never the real one
        core.TEAMS, core.LAST, core.SAVED = folder / "teams.json", folder / "last", folder / "saved"
        look.STORE = folder / "looks.json"                 # never the real one
        look._stored.cache_clear()
        core.CAREERS, core.AUCTION_LAST = folder / "careers", folder / "auction_last.json"
        web_ui.app.testing = False
        self.me = core.LOCAL
        self.me.job = self.me.auction = self.me.draft = None
        self.c = web_ui.app.test_client()

    def call(self, url: str, body=None) -> tuple:
        r = self.c.get(url) if body is None else self.c.post(url, json=body)
        return r.status_code, r.get_json(silent=True)

    def settle(self) -> dict:
        while True:
            st = self.call("/api/status")[1]
            if st["status"] != "running" or (st.get("captain") or {}).get("pending"):
                return st
            time.sleep(0.002)


class Rust:
    """`cricket app`, with what it asks to keep in a dict."""

    def __init__(self, exe: str, data: str):
        self.exe, self.data, self.kept, self.p = exe, data, {}, None
        self.start()

    def start(self):
        if self.p:
            self.p.stdin.close()
            self.p.wait()
        self.p = subprocess.Popen([self.exe, "app", "--data", self.data], stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE, text=True, encoding="utf-8")
        small = {k: t for k, t in self.kept.items() if "/" not in k or k.endswith("/meta.json")}
        self.send(op="start", keys=list(self.kept), texts=small)

    def send(self, **m) -> dict:
        m |= {"now": time.time(), "tz": 330, "seed": 5}
        self.p.stdin.write(json.dumps(m) + "\n")
        self.p.stdin.flush()
        r = json.loads(self.p.stdout.readline())
        for what, a, b in ((*c, None)[:3] for c in r["changes"]):
            if what == "put":
                self.kept[a] = b
            elif what == "remove":
                self.kept = {k: t for k, t in self.kept.items() if not k.startswith(a)}
            else:
                self.kept |= {b + k[len(a):]: t for k, t in self.kept.items() if k.startswith(a)}
        self.more = r["more"]
        return r

    def call(self, url: str, body=None) -> tuple:
        while True:
            r = self.send(op="call", method="GET" if body is None else "POST", url=url, body=json.dumps(body))
            if r["status"]:
                return r["status"], json.loads(r["body"])
            self.send(op="text", key=r["body"], text=self.kept[r["body"]])

    def settle(self) -> dict:
        self.call("/api/status")                               # after a start: what the run needs to go on is fetched
        while self.more:
            self.send(op="work")
        return self.call("/api/status")[1]


def drop(v, *keys):
    return {k: x for k, x in v.items() if k not in keys} if isinstance(v, dict) else v


def tidy(url: str, body):
    """An answer without what is not compared."""
    if url.startswith("/api/meta"):
        body = drop(body, "modes")
        body["careers"] = [drop(c, "updated") for c in body["careers"]]
        for s in body["saved"]:
            del s["saved"]
        if body["job"]:
            body["job"] = drop(body["job"], "elapsed", "detail")
    elif url.startswith("/api/status"):
        body = {**drop(body, "elapsed", "detail"), "waiting": drop(body["waiting"], "t")}
    elif url.startswith("/api/saved") and isinstance(body, (dict, list)):
        for s in body if isinstance(body, list) else body.get("saved", []):
            del s["saved"]
    elif url.startswith(("/api/career", "/api/pc")) and body:
        rows = body if isinstance(body, list) else body.get("careers", [])
        for c in rows:
            c.pop("updated", None)
    return body


def same(v):
    """As a page reads it: keys sorted (what order they are written in does not reach it), 27.0 the same as 27."""
    return json.loads(json.dumps(v, sort_keys=True), parse_float=lambda t: int(float(t)) if float(t).is_integer() else float(t))


class Pair:
    def __init__(self, exe: str, data: str, folder: Path):
        self.py, self.rs, self.calls = Flask(folder), Rust(exe, data), 0
        self.ids = {}                                          # a career's or a run's id: Flask's -> Rust's

    def call(self, url: str, body=None):
        theirs = [url, json.dumps(body)]
        for k, v in self.ids.items():
            theirs = [x.replace(k, v) for x in theirs]
        a, b = self.py.call(url, body), self.rs.call(theirs[0], json.loads(theirs[1]))
        if url in ("/api/career/new", "/api/pc/new") and a[0] == b[0] == 200:
            self.ids[a[1]["id"]] = b[1]["id"]
        if url.startswith("/api/results") and a[0] == b[0] == 200 and "run_id" in a[1]:
            self.ids[a[1]["run_id"]] = b[1]["run_id"]
        b = b[0], json.loads(self.back(json.dumps(b[1])))
        self.calls += 1
        self.check(url, a, b)
        return a[1]

    def back(self, text: str) -> str:
        """Rust's text with Flask's ids of the careers."""
        for k, v in self.ids.items():
            text = text.replace(v, k)
        return text

    def give(self, name: str, v):
        """A kept file put there for both, as if an earlier version had written it."""
        from server import core
        (core.TEAMS.parent / name).write_text(json.dumps(v), encoding="utf-8")
        self.rs.kept[name] = json.dumps(v)
        self.restart()

    def restart(self):
        """The Rust side stopped and started again. A finished run is then only its results (Flask's job: the same)."""
        self.rs.start()
        if self.py.me.job and self.py.me.job.status != "running":
            self.py.me.job = None

    def check(self, what, a, b):
        if a[0] == 404 and a[1] is None:                       # Flask's own page for "not found"
            a = (404, b[1])
        w = where(same([a[0], tidy(what, a[1])]), same([b[0], tidy(what, b[1])]))
        assert not w, f"{what}: {w}"

    def settle(self) -> dict:
        a, b = self.py.settle(), self.rs.settle()
        b = json.loads(self.back(json.dumps(b)))
        self.calls += 1
        self.check("/api/status", (200, a), (200, b))
        return a

    def play(self, body: dict, style: str = "wild", seed: int = 0, restart: int = 0) -> dict:
        """A run to its end, answering what is asked; the Rust side starts again after `restart` answers."""
        self.call("/api/run", body)
        st = self.go_on(style, seed, restart)
        if st["status"] == "done":
            self.results("")
        return st

    def go_on(self, style: str = "wild", seed: int = 0, restart: int = 0) -> dict:
        """What is on to its end."""
        st, n = self.settle(), 0
        who = Person((st.get("captain") or {}).get("team"), [], [], seed, style)
        r = random.Random(seed)
        while st["status"] == "running":
            q = st["captain"]["pending"]
            n += 1
            if n == restart:
                self.restart()
                self.check("/api/status", (200, st), (200, json.loads(self.back(json.dumps(self.rs.settle())))))
            if q["kind"] == "result":
                card = self.call("/api/captain/card")["card"]
                self.call("/api/seen", seen_of(card, r))
            a = json.loads(json.dumps(getattr(who, style)(q)))
            self.call("/api/decide", {"id": q["id"], "auto": {}, "choice": None, **a})
            if r.random() < 0.02:
                self.call("/api/decide", {"id": q["id"], "choice": None})
            st = self.settle()
        return st

    def results(self, run: str):
        s = self.call("/api/results" + (f"?run={run}" if run else ""))
        ns = [f["match_no"] for f in s["fixtures"]] if s and "fixtures" in s else []
        for n in ns if len(ns) < 12 else ns[:3] + ns[-5:]:
            self.call(f"/api/match/{n}" + (f"?run={run}" if run else ""))


def seen_of(card: dict, r: random.Random) -> dict:
    """What someone saw of the card's last balls."""
    inn = card["innings"][-1]
    n = len(inn["deliveries"])
    seen = [{"src": "3d", "inn": inn["number"], "n": i, "bat": inn["deliveries"][i]["batter_id"], "ang": r.uniform(-90, 90),
             "len": 4.2, "line": 0.1, "spd": 131, "word": "good"} for i in range(max(0, n - 3), n)
            if "batter_id" in inn["deliveries"][i]]
    return {"key": f"{card['seed']}|{'|'.join(card['teams'])}", "seen": seen}


# ------------------------------------------------------------------------------------------------ what is called

T20 = {"fmt": "t20", "comp": "t20i_full", "year": 2024, "opponents": "expert"}
ODI = {"fmt": "odi", "comp": "odi_full", "year": 2023}
IND, AUS, ENG, PAK = (f"{n} T20 2024" for n in ("India", "Australia", "England", "Pakistan"))
ALL = ["toss", "xi", "bowler", "batter", "impact", "result", "ball"]
TEST = {"fmt": "test", "comp": "test_full", "year": 2025, "opponents": "expert"}
SIDES = [f"{n} Test 2025" for n in ("India", "Australia", "England", "Pakistan")]
CALLS = [k for k in KINDS if k != "impact"]
OLD = [{"nation": n, "y1": a, "y2": b} for n, a, b in (("India", 2007, 2011), ("Australia", 2006, 2010),
                                                       ("Sri Lanka", 2009, 2014), ("West Indies", 2012, 2016))]


OLD_TEST = [{"nation": n, "y1": a, "y2": b} for n, a, b in (("West Indies", 1980, 1986), ("India", 1981, 1987),
                                                            ("England", 1905, 1913), ("Australia", 1955, 1962))]


def catalogue(x: Pair, seed: int):
    x.call("/api/meta?quick=1")
    x.call("/api/meta")
    x.call("/api/teams?estimates=1")
    for f in ("t20", "odi", "test"):
        x.call(f"/api/players?fmt={f}")
        for y1, y2 in ((1900, 2100), (2007, 2011), (2015, 2015), (1996, 1999), (2030, 2031)):
            x.call(f"/api/nations?fmt={f}&y1={y1}&y2={y2}")
    x.call("/api/nations?fmt=t20&y1=x")
    x.call("/api/status")
    x.call("/api/captain/card")
    x.call("/api/results")
    x.call("/api/match/1")
    x.call("/api/stop", {})
    x.call("/api/decide", {"id": 1})
    x.call("/api/seen", {"key": "", "seen": []})


def teams(x: Pair, seed: int):
    saved = x.call("/api/teams")
    ps = [p for t in saved[:3] for p in t["players"][:5]]
    for body in ([], "Mine", {"name": "half \ud800", "players": ps[:11]}, {"name": "N" * 61, "players": ps[:11]},
                 {"name": "  A   long   name " + "N" * 47, "players": [*ps[:11], {"id": ps[11]["id"], "name": "n" * 99}]},
                 {"name": " ", "players": ps[:11]}, {"name": "Mine", "players": ps[:10]},
                 {"name": "Mine", "players": ps[:11] + ps[:1]}, {"name": " Mine ", "players": ps[:11]},
                 {"name": "Mine", "players": ps[:12]}, {"name": "It's", "players": ps[:12]},
                 {"name": "It's", "players": ps[:12]}, {"name": "Ours", "players": ps[:15], "replace": "Mine"},
                 {"name": "Ours", "players": ps[:15], "replace": "Nobody"}):
        x.call("/api/team", body)
    # a franchise side keeps its ground and its overseas limit when it is changed
    own = x.call("/api/teams")
    own[2] |= {"overseas": [p["id"] for p in own[2]["players"][:4]], "max_overseas": 4, "home_venue": "Eden Gardens"}
    x.give("teams.json", own)
    x.call("/api/team", {"name": "City", "players": own[2]["players"][2:14], "replace": own[2]["name"]})
    x.call("/api/team/delete", {"name": saved[1]["name"]})
    x.restart()
    x.call("/api/teams?estimates=1")
    x.play({**T20, "mode": "series", "team1": "Ours", "team2": "It's", "matches": 1, "seed": "7"})
    x.play({**ODI, "mode": "series", "team1": "Ours", "team2": "It's", "matches": 1, "seed": "7"})


def surfaces(x: Pair, seed: int):
    """A prepared pitch in every mode that can have one."""
    s = {"seed": str(seed), "surface": "green"}
    odi = [t["name"] for t in x.call("/api/teams") if " ODI " in t["name"]]
    x.play({**T20, **s, "mode": "series", "team1": IND, "team2": AUS, "matches": 2, "venues": ["Eden Gardens"]})
    x.play({**ODI, **s, "mode": "series", "team1": odi[0], "team2": odi[1], "matches": 1, "surface": "dry"})
    x.play({**T20, **s, "mode": "tournament", "teams": [IND, AUS, ENG], "knockout": "final", "surface": "flat"})
    x.play({**T20, **s, "mode": "series", "team1": IND, "team2": AUS, "matches": 1, "surface": "lunar"})
    x.play({"mode": "league", "league": "mlc", "season": "2024", **s, "surface": "hard"})
    x.play({"mode": "domestic", "season": "2021-22", **s})
    x.play({**TEST, **s, "mode": "series", "team1": SIDES[0], "team2": SIDES[1], "matches": 1, "surface": "slow", "length": "3"})
    x.play({**TEST, **s, "mode": "wtc", "teams": SIDES[:3], "tests": 1, "surface": "dry"})


def refusals(x: Pair, seed: int):
    odi = [t["name"] for t in x.call("/api/teams") if " ODI " in t["name"]]
    s = {**T20, "mode": "series", "seed": "1"}
    t = {**T20, "mode": "tournament", "seed": "1"}
    old = {"nation": "India", "y1": 2007, "y2": 2011}
    d = {**TEST, "mode": "series", "seed": "1", "team1": SIDES[0], "team2": SIDES[1], "matches": 1}
    w = {**TEST, "mode": "wtc", "seed": "1", "teams": SIDES}
    for body in ({**s}, {**s, "team1": IND, "team2": "Nobody"}, {**s, "team1": IND, "team2": IND},
                 {**s, "team1": IND, "team2": odi[1], "matches": 1}, {**s, "team1": IND, "team2": AUS, "matches": 11},
                 {**s, "team1": IND, "team2": {**old, "y1": "x"}}, {**s, "team1": IND, "team2": {**old, "y1": 2012}},
                 {**s, "team1": IND, "team2": {**old, "y1": 1950}}, {**s, "team1": IND, "team2": {**old, "nation": "Peru"}},
                 {**s, "team1": old, "team2": old}, {**s, "team1": IND, "team2": AUS, "captain_i": "5"},
                 {**s, "team1": IND, "team2": AUS, "captain_i": "x"},
                 {**ODI, "mode": "series", "seed": "1", "team1": PAK, "team2": odi[0], "matches": 1},
                 {**t, "teams": [IND]}, {**t, "teams": [IND, AUS]}, {**t, "teams": [IND, AUS], "knockout": "cup"},
                 {**t, "teams": [IND, AUS, ENG, PAK], "groups": 2, "knockout": "ipl"},
                 {**t, "teams": [IND, AUS, ENG], "groups": 2, "knockout": "final"},
                 {**t, "teams": [IND, AUS, ENG, PAK], "groups": 4, "knockout": "final"},
                 {**t, "teams": [IND, AUS, ENG, PAK], "groups": 4}, {**t, "teams": [IND, AUS, ENG, PAK], "groups": 3},
                 {**t, "teams": [IND, AUS, ENG, PAK], "rounds": 5}, {**t, "teams": [IND, AUS, ENG], "knockout": "qf"},
                 {"mode": "league", "league": "nope"}, {"mode": "league", "league": "ipl", "season": "1999"},
                 {"mode": "league", "league": "ipl", "captain": "Nowhere"}, {"mode": "domestic", "season": "1999"},
                 {"mode": "domestic", "captain": "Nowhere"}, {"mode": "domestic", "cup": "nope"},
                 {"fmt": "t20"}, {"mode": "series", "fmt": "t10"},
                 {**d, "length": "2"}, {**d, "matches": 7}, {**d, "host": "moon"}, {**d, "team2": AUS},
                 {**w, "teams": SIDES[:2]}, {**w, "tests": 7}, {**w, "home_series": "4"}, {**w, "home_series": "0"},
                 {**w, "home_series": "x"}, {**w, "teams": SIDES[:3] + [IND]}):
        x.call("/api/run", body)
        x.settle()
    many = [{"nation": n, "y1": a, "y2": a + k} for n in ("India", "Australia") for a in (2007, 2008, 2009) for k in range(1, 8)]
    for n, rounds in ((33, 4), (40, 3), (12, 1)):              # the last: fewer, and no captain of that number
        x.call("/api/run", {**t, "teams": many[:n], "rounds": rounds, "captain_i": "99"})
    for code in ("x", "1.5", 1.5, " ", 0, "0", " 12 ", True, None):           # the replay code
        x.call("/api/run", {**d, "seed": code, "matches": 7})
        x.call("/api/run", {"mode": "league", "league": "ipl", "season": "1999", "seed": code})
    x.call("/api/run", {**T20, "mode": "league", "fmt": "test", "league": "nope", "seed": "x"})
    x.call("/api/draft/start", {"fmt": "t20", "y1": 2010, "y2": 2016, "teams": ["A", "B"], "seed": "one"})
    x.call("/api/auction/start", {"pool": "season", "league": "ipl", "season": "2023", "seed": "one"})
    x.call("/api/career/new", {"league": "mlc", "season": "2024", "seed": "one"})
    x.call("/api/saved", {"name": "x"})
    x.call("/api/saved/delete", {"id": ""})
    x.call("/api/saved/rename", {"id": "x", "name": "y"})


def saved(x: Pair, seed: int):
    x.play({**T20, "mode": "series", "team1": IND, "team2": AUS, "matches": 2, "seed": "3"})
    for name in ("  ", "First  run: *2*", "First run 2", "Second"):
        x.call("/api/saved", {"name": name})
    old = x.call("/api/results")["run_id"]
    x.call("/api/saved", {"name": "By its id", "run_id": old})
    x.play({**T20, "mode": "tournament", "teams": [ENG, PAK, AUS], "knockout": "final", "seed": "4"})
    x.call("/api/saved", {"name": "..."})
    x.call("/api/saved", {"name": "Too late", "run_id": old})
    x.call("/api/saved", {"name": "Of none", "run_id": None})
    x.results("First run 2")
    x.results("Nothing")
    x.call("/api/saved/rename", {"id": "Second", "name": "The  second"})
    x.call("/api/saved/rename", {"id": "Second", "name": " "})
    x.call("/api/saved/delete", {"id": "First run 2"})
    x.call("/api/saved/delete", {"id": "First run 2"})
    x.restart()
    x.call("/api/saved")
    x.call("/api/meta?quick=1")
    x.results("Second")


def series(x: Pair, seed: int):
    odi = [t["name"] for t in x.call("/api/teams") if " ODI " in t["name"]]
    x.play({**T20, "mode": "series", "team1": IND, "team2": AUS, "matches": 3, "seed": str(seed), "rain": True})
    x.play({**ODI, "mode": "series", "team1": odi[0], "team2": odi[1], "matches": 2, "seed": str(seed),
            "venues": ["Lord's", "Melbourne Cricket Ground"]})
    x.play({**ODI, "mode": "series", "team1": OLD[0], "team2": OLD[1], "matches": 2, "seed": str(seed), "years_mode": "only"})
    x.play({**T20, "mode": "series", "team1": OLD[0], "team2": IND, "matches": 1, "seed": str(seed), "squad_size": ""})


def tournaments(x: Pair, seed: int):
    x.play({**T20, "mode": "tournament", "teams": [IND, AUS, ENG, PAK], "groups": 2, "knockout": "final", "seed": str(seed)})
    x.play({**T20, "mode": "tournament", "teams": OLD, "knockout": "ipl", "seed": str(seed), "squad_size": 15,
            "year": 2011, "comp": "t20i"})


def groups(x: Pair, seed: int):
    """Three groups and more: who goes through."""
    six = [IND, AUS, ENG, PAK, "South Africa T20 2024", "New Zealand T20 2024"]
    for n, ko in ((3, "final"), (3, "semis"), (2, "semis"), (3, "super_league")):
        x.play({**T20, "mode": "tournament", "teams": six, "groups": n, "knockout": ko, "seed": str(seed)})
    x.play({**TEST, "mode": "tournament", "teams": SIDES, "groups": 2, "knockout": "final", "seed": str(seed)})


def tests(x: Pair, seed: int):
    s = {**TEST, "mode": "series", "seed": str(seed)}
    x.play({**s, "team1": SIDES[0], "team2": SIDES[1], "matches": 3})
    x.play({**s, "team1": SIDES[2], "team2": SIDES[3], "matches": 2, "host": "away", "length": "4"})
    x.play({**s, "team1": SIDES[2], "team2": SIDES[3], "matches": 1, "host": "neutral", "length": "timeless", "day_night": True})
    x.play({**s, "team1": OLD_TEST[0], "team2": OLD_TEST[1], "matches": 2, "year": 1984, "years_mode": "only"})
    x.play({**s, "team1": OLD_TEST[2], "team2": OLD_TEST[0], "matches": 1, "year": 1910, "venues": ["Lord's"]})


def test_cups(x: Pair, seed: int):
    x.play({**TEST, "mode": "tournament", "teams": SIDES, "knockout": "final", "seed": str(seed), "length": "3"})
    x.play({**TEST, "mode": "tournament", "teams": OLD_TEST, "knockout": "none", "seed": str(seed), "year": 1960})


def championship(x: Pair, seed: int):
    x.play({**TEST, "mode": "wtc", "teams": SIDES, "tests": 1, "seed": str(seed)})
    x.play({**TEST, "mode": "wtc", "teams": SIDES[:3], "home_series": "all", "seed": str(seed), "length": "6"})


def league_test(x: Pair, seed: int):
    x.play({"mode": "league", "league": "mlc", "season": "2024", "fmt": "test", "seed": str(seed), "length": "3"})
    x.play({"mode": "league", "league": "lpl", "season": None, "fmt": "test", "seed": str(seed)})


def captain_test(x: Pair, seed: int):
    x.play({**TEST, "mode": "series", "team1": SIDES[0], "team2": SIDES[1], "matches": 2, "seed": str(seed),
            "captain_i": "1", "manual": CALLS, "opponents": "average"}, seed=seed, restart=80)
    x.play({**TEST, "mode": "wtc", "teams": SIDES[1:], "tests": 1, "seed": str(seed), "captain_i": "0"}, seed=seed)


def league(x: Pair, seed: int):
    x.play({"mode": "league", "league": "sat", "season": None, "fmt": None, "seed": str(seed)})


def league_odi(x: Pair, seed: int):
    x.play({"mode": "league", "league": "mlc", "season": "2024", "fmt": "odi", "seed": str(seed), "rain": True})


def cup(x: Pair, seed: int):
    x.play({"mode": "domestic", "season": "2021-22", "seed": str(seed)})


def captain(x: Pair, seed: int):
    x.play({**T20, "mode": "series", "team1": IND, "team2": AUS, "matches": 2, "seed": str(seed), "captain_i": "0",
            "manual": ALL}, seed=seed, restart=150)
    x.play({**ODI, "mode": "series", "team1": OLD[0], "team2": OLD[1], "matches": 1, "seed": str(seed), "captain_i": 1,
            "manual": ["bowler", "batter", "nonsense"], "opponents": "average"}, seed=seed, restart=20)


def captain_league(x: Pair, seed: int):
    x.play({"mode": "league", "league": "ilt", "season": None, "seed": str(seed), "opponents": "easy",
            "captain": x.call("/api/meta?quick=1")["leagues"][5]["seasons"][0]["teams"][0]["name"]},
           seed=seed, restart=40)


def captain_cup(x: Pair, seed: int):
    x.play({**T20, "mode": "tournament", "teams": [IND, AUS, ENG, PAK], "knockout": "semis", "seed": str(seed),
            "captain_i": "2", "manual": ["result", "toss", "impact", "xi"], "opponents": "average"}, seed=seed, restart=3)
    x.call("/api/run", {**T20, "mode": "series", "team1": IND, "team2": AUS, "matches": 2, "seed": 1, "captain_i": "0"})
    x.settle()
    x.call("/api/run", {**T20, "mode": "series", "team1": IND, "team2": AUS})
    x.call("/api/stop", {})
    x.settle()
    x.call("/api/meta?quick=1")


def looks(x: Pair, seed: int):
    """The player creator: made and set looks, wrong values, and a captained match that shows them."""
    r = random.Random(seed)
    ids = [p["id"] for t in x.call("/api/teams") for p in t["players"]]
    odd = [None, True, False, 0, 1, -3, 0.4567, 1.0, 2.5, "", "x", [], {}, "#A1b2C3", "#12345g", "std", "left", 1000, 75, "bowl_L_fast"]
    o = x.call(f"/api/look/{ids[0]}")["options"]
    parts = {k: list(o[k]) + ["else"] for k in ("keys", "bones", "gear")} | {"kit": ["number", "name", "else"]}
    for pid in r.sample(ids, 60) + ["nobody", "a%20b+c"]:
        x.call(f"/api/look/{pid}?fmt={r.choice(['t20', 'odi'])}")
        for _ in range(6):
            rec = {k: r.choice(odd) for k in ("skin", "hair", "height", "beard", "shades", "bat_style", "bowl_action", "v", "else")
                   if r.random() < 0.12}
            for k, names in parts.items():
                if r.random() < 0.3:
                    good = {"keys": r.uniform(-2, 2), "bones": r.uniform(0.8, 1.2), "gear": "std", "kit": r.randint(0, 99)}[k]
                    rec[k] = {n: good if r.random() < 0.9 else r.choice(odd) for n in r.sample(names, 2)}
            if not any(isinstance(v, (list, dict)) for k in ("gear", "kit") for v in rec.get(k, {}).values()):    # (Flask: an error page)
                x.call(f"/api/look/{pid}", {"look": rec})
        if r.random() < 0.3:
            x.call(f"/api/look/{pid}/reset", {})
        x.call(f"/api/look/{pid}")
    for rec in (None, [], "x", {}):
        x.call(f"/api/look/{ids[0]}", {"look": rec})
    x.restart()
    x.play({**T20, "mode": "series", "team1": IND, "team2": AUS, "matches": 1, "seed": str(seed), "captain_i": "0",
            "manual": ["ball"]}, seed=seed, restart=9)
    for pid in ids[:80]:
        x.call(f"/api/look/{pid}")


def first_class(x: Pair, seed: int):
    x.call("/api/run", {"mode": "firstclass", "cup": "nope"})
    x.call("/api/run", {"mode": "firstclass", "cup": "ssh", "season": "1901-02"})
    x.call("/api/run", {"mode": "firstclass", "cup": "ssh", "captain": "Nowhere"})
    x.play({"mode": "firstclass", "cup": "ssh", "season": None, "seed": str(seed)})
    x.play({"mode": "firstclass", "cup": "pks", "season": "2024-25", "seed": str(seed), "captain": "Otago",
            "opponents": "average"}, seed=seed, restart=60)


def pick_all(x: Pair, r: random.Random, fmt: str, restart: int = 0):
    """A person's draft to its end: some of their own picks, some the computer's."""
    y1, y2 = {"t20": (2010, 2016), "odi": (1992, 2003), "test": (1950, 1975)}[fmt]
    teams = ["London", "Mumbai ", "Perth", "Dhaka", "Lahore"]
    st = x.call("/api/draft/start", {"fmt": fmt, "y1": y1, "y2": str(y2), "teams": teams, "user": "Perth", "seed": "11",
                                     "source": r.choice(["full", "intl", "leagues"]), "years_mode": "only"})["state"]
    n = 0
    while not st["done"]:
        n += 1
        if n == restart:
            x.restart()
            x.call("/api/draft")
        if r.random() < 0.1:
            x.call("/api/draft/pick", {"id": r.choice([*st["taken"], "nobody"])})
        body = {"auto": True} if r.random() < 0.3 else {"id": r.choice(st["suggestions"])}
        st = x.call("/api/draft/pick", {"auto": "rest"} if n > 11 else body)["state"]
    x.call("/api/draft/pick", {"auto": True})
    x.call("/api/draft")


def draft(x: Pair, seed: int):
    r = random.Random(seed)
    ok = {"fmt": "t20", "y1": 2010, "y2": 2016, "teams": ["A", "B"], "seed": "1"}
    x.call("/api/draft")
    x.call("/api/draft/pick", {"auto": True})
    x.call("/api/run", {**T20, "mode": "draft"})
    for body in ({"fmt": "t10"}, {**ok, "y1": "x"}, {**ok, "y1": 2017}, {**ok, "y2": 2050}, {**ok, "teams": ["A"]},
                 {**ok, "teams": ["A", " "]}, {**ok, "teams": ["A", "a"]}, {**ok, "user": "C"},
                 {**ok, "teams": [str(i) for i in range(17)]}, {**ok, "fmt": "odi", "y1": 1971, "y2": 1971}):
        x.call("/api/draft/start", body)
    pick_all(x, r, "t20", 4)
    x.call("/api/run", {**ODI, "mode": "draft"})
    x.call("/api/run", {**T20, "mode": "draft", "knockout": "qf"})
    x.play({**T20, "mode": "draft", "seed": "5", "knockout": "final", "captain_i": "2"}, seed=seed, restart=20)
    x.call("/api/saved", {"name": "My draft"})
    pick_all(x, r, "test")
    x.play({**TEST, "mode": "draft", "seed": "5", "length": "4"})
    x.call("/api/meta?quick=1")


def bid_all(x: Pair, r: random.Random, restart: int = 0, own: int = 60):
    """A person's auction to its end (scripts/rust_manage.py `answer`), the computer bidding for them after `own`
    answers."""
    from rust_manage import answer
    a, n = x.call("/api/auction"), 0
    pool = [p["id"] for p in a["pool"]]
    while not a["state"]["done"]:
        n += 1
        if n == restart:
            x.restart()
            x.call("/api/auction")
        q = a["state"]["question"]
        if r.random() < 0.1:
            x.call("/api/auction/wish", {"id": r.choice(pool), "max": r.choice([None, "", 400, "900"]), "ask": r.random() < 0.3})
        if r.random() < 0.03:
            x.call("/api/auction/wish", {"pause": r.random() < 0.5})
        body = {"answer": answer(r, q)} if n < own else {"auto": "all"} if n == own else {"answer": {"ids": q.get("suggested", [])}}
        got = x.call("/api/auction/act", body if r.random() > 0.05 or n >= own else {"auto": r.choice(["set", "wish", "ask"])})
        a = got if "state" in got else x.call("/api/auction")
    x.call("/api/auction/act", {"answer": {}})
    x.call("/api/auction/last")


def auction(x: Pair, seed: int):
    r = random.Random(seed)
    lg = {"pool": "season", "league": "ipl", "season": "2023", "user": "Punjab Kings", "seed": "21"}
    yr = {"pool": "years", "fmt": "t20", "y1": 2014, "y2": 2019, "teams": ["A", "B", "C", "D"], "user": "B", "seed": "3"}
    x.call("/api/auction")
    x.call("/api/auction/last")
    x.call("/api/auction/act", {"auto": "all"})
    x.call("/api/auction/wish", {"pause": True})
    x.call("/api/run", {**T20, "mode": "auction"})
    for body in ({**lg, "season": "1999"}, {**lg, "league": "x"}, {**lg, "kind": "mini"}, {**lg, "retain": "last"},
                 {**lg, "retain": "saved:Nothing"}, {**lg, "user": "Nobody"}, {**yr, "fmt": "x"}, {**yr, "y1": 1950},
                 {**lg, "season": "2007/08", "retain": "previous", "kind": "mini"}, {**yr, "teams": ["A", "A"]},
                 {**yr, "teams": ["A"]}, {**yr, "teams": ["A", "B" * 41]}):
        x.call("/api/auction/start", body)
    x.call("/api/auction/start", {**lg, "retain": "previous"})
    bid_all(x, r, restart=30)
    x.call("/api/run", {"mode": "auction", "captain": "Delhi Capitals"})
    x.play({"mode": "auction", "fmt": "t20", "seed": "4"})
    x.call("/api/saved", {"name": "Sold"})
    x.call("/api/auction/start", {**lg, "season": "2024", "retain": "last", "kind": "mini", "knowledge": "hindsight"})
    bid_all(x, r, own=25)
    x.call("/api/auction/start", {**lg, "season": "2024", "retain": "saved:Sold", "kind": r.choice(["mini", "mega"])})
    bid_all(x, r, own=10)


def auction_years(x: Pair, seed: int):
    r = random.Random(seed)
    names = ["London", "Mumbai", "Perth", "Dhaka", "Lahore"]
    for fmt, y1, y2 in (("odi", 1996, 2003), ("test", 1960, 1980)):
        x.call("/api/auction/start", {"pool": "years", "fmt": fmt, "y1": y1, "y2": y2, "teams": names, "user": "Perth",
                                      "seed": str(seed), "home": "India", "source": "intl", "years_mode": "only"})
        bid_all(x, r, own=30)
        base = ODI if fmt == "odi" else TEST
        x.call("/api/run", {**(TEST if fmt == "odi" else ODI), "mode": "auction"})
        x.play({**base, "mode": "auction", "knockout": "final", "seed": "9"})
    x.call("/api/auction/start", {"pool": "years", "fmt": "t20", "y1": 2015, "y2": 2020, "teams": names, "seed": str(seed),
                                  "retain": "last", "user": "London"})
    bid_all(x, r, own=20)
    x.play({**T20, "mode": "auction", "knockout": "none", "seed": "9", "captain": "London"}, seed=seed, restart=25)


def seasons(x: Pair, cid: str, n: int, captain: bool = False, seed: int = 0):
    """n seasons of a career, every answer looked at; its auctions the person's own, then the computer's."""
    r = random.Random(seed)
    for i in range(n):
        x.play({"mode": "career", "career": cid, "captain": captain, "opponents": "average", "manual": ["toss", "bowler", "result"]},
               seed=seed, restart=15 if i else 40)
        st = x.call(f"/api/career?id={cid}")["state"]
        for h in st["history"]:
            for run in (h["run"], (h.get("ipl") or {}).get("run")):
                if run:
                    x.results(run)
        x.call("/api/careers")
        if st["phase"] == "auction":
            x.call("/api/run", {"mode": "career", "career": cid})
            if i % 2 or not st["user"]:
                x.call("/api/career/auction", {"id": cid, "auto": True})
            else:
                if not i:                                       # later, Flask would take the last season's auction
                    x.call("/api/career/auction_done", {"id": cid})
                x.call("/api/career/auction", {"id": cid})
                bid_all(x, r, restart=12, own=20)
                x.call("/api/career/auction_done", {"id": cid})
                x.call("/api/career/auction_done", {"id": cid})
        x.call("/api/career/auction", {"id": cid})


def career_league(x: Pair, seed: int):
    for body in ({"league": "nope", "season": "1"}, {"league": "mlc", "season": "1999"},
                 {"league": "mlc", "season": "2024", "user": "Nobody"}):
        x.call("/api/career/new", body)
    x.call("/api/career?id=nothing")
    x.call("/api/career/rename", {"id": "nothing", "name": "x"})
    x.call("/api/career/auction", {"id": "nothing"})
    x.call("/api/career/auction_done", {"id": "nothing"})
    x.call("/api/run", {"mode": "career", "career": "nothing"})
    user = x.call("/api/meta?quick=1")["leagues"]
    user = next(lg for lg in user if lg["id"] == "mlc")["seasons"][0]["teams"][1]["franchise"]
    cid = x.call("/api/career/new", {"league": "mlc", "season": "2024", "user": user, "seed": str(seed), "mega_every": "2",
                                     "name": " My   career "})["id"]
    x.call("/api/career/rename", {"id": cid, "name": "  A new  name"})
    seasons(x, cid, 3, True, seed)
    x.call("/api/meta?quick=1")
    x.call("/api/career/delete", {"id": cid})
    x.call(f"/api/career?id={cid}")


def career_state(x: Pair, seed: int):
    x.call("/api/career/new", {"league": "sma", "season": "2012-13"})
    x.call("/api/career/new", {"league": "sma", "season": "2021-22", "user": "Nobody"})
    s = x.call("/api/meta?quick=1")["domestic"][0]["career_seasons"][0]
    cid = x.call("/api/career/new", {"league": "sma", "season": s, "user": "Mumbai", "seed": str(seed), "ipl": True})["id"]
    seasons(x, cid, 2, True, seed)


def career_test(x: Pair, seed: int):
    for body in ({"season": "1999"}, {"season": "2010", "nations": ["India", "Australia"]},
                 {"season": "2010", "user": "Peru"}, {"season": "2010", "rounds": 3}):
        x.call("/api/career/new", {"league": "test", **body})
    year = str(max(x.call("/api/meta?quick=1")["test_career"]["years"]))
    cid = x.call("/api/career/new", {"league": "test", "season": year, "user": "India", "seed": str(seed), "rounds": 1,
                                     "nations": ["India", "Australia", "England"]})["id"]
    seasons(x, cid, 3, True, seed)


FORMS = [("opener", "wall"), ("middle", None), ("finisher", "closer"), ("keeper", "busy"), ("bat_ar", "hitter"), ("bowl_ar", "taker"),
         ("fast", "death"), ("swing", "new_ball"), ("off", "miser"), ("leg", None), ("left_arm", "engine")]


def form(r: random.Random, kind: str, strength, **more) -> dict:
    """The maker's form filled in."""
    pts = {k: r.randrange(1, 7) for k in r.sample(["defence", "rotation", "power", "accuracy", "threat", "fitness"], 3)}
    return {"name": r.choice(["Arjun Test", "José  O'Neil-Smith", "A. B."]), "type": kind, "hand": r.choice(["right", "left"]),
            "arm": r.choice(["right", "left"]), "strength": strength, "points": pts, "face": r.randrange(10 ** 6),
            "bowl_kind": r.choice([None, "leg_spin", "left_arm_wrist", "medium", "nonsense"]), **more}


def mine(x: Pair, seed: int):
    """Players the person makes, and playing as one of them."""
    r = random.Random(seed)
    x.call("/api/mine/options")
    x.call("/api/mine")
    good = form(r, "opener", None, level=62)
    for bad in ({}, {"name": "X"}, {"name": "Bob 7"}, {"type": "juggler"}, {"hand": "both"}, {"strength": "none"},
                {"points": {"power": 11}}, {"points": {"power": 10, "defence": 10, "threat": 1}}, {"points": {"speed": 1}},
                {"points": {"power": -1}}, {"look": {"skin": 1000}}):
        x.call("/api/mine", {**good, **bad} if bad else {})
    for i, (kind, strength) in enumerate(FORMS):
        f = form(r, kind, strength, level=r.choice([None, 20, 95, "71.5", 60, 88]), nation=r.choice(["India", "England", "Peru", None]))
        if i % 3 == 1:
            f["look"] = {"skin": "#a1b2c3", "kit": {"number": 7}}
        x.call("/api/mine/look", {**f, "name": None, "team": r.choice([None, "England"])})
        x.call("/api/mine", f)
    x.call("/api/mine", form(r, "fast", None, level=90, id="mine-1"))
    x.call("/api/mine/delete", {"id": "mine-3"})
    x.call("/api/mine/delete", {"id": "mine-3"})
    x.call("/api/mine")
    x.restart()
    x.call("/api/mine")
    s = {**T20, "mode": "series", "team1": IND, "team2": AUS, "matches": 1, "seed": str(seed), "captain_i": "0"}
    x.call("/api/run", {**s, "player": "mine-3"})
    x.call("/api/run", {"mode": "domestic", "season": "2021-22", "captain": "Mumbai", "player": "mine-1"})
    x.play({**s, "player": "mine-1", "matches": 2}, seed=seed, restart=12)
    x.play({**s, "player": "mine-5", "captain_i": 1, "opponents": "easy"}, "hand", seed)
    x.play({**ODI, "mode": "series", "team1": OLD[0], "team2": OLD[1], "matches": 1, "seed": "5", "captain_i": 1, "player": "mine-6"},
           "key", seed)
    x.play({**TEST, "mode": "series", "team1": SIDES[0], "team2": SIDES[1], "matches": 1, "seed": "5", "captain_i": 1, "player": "mine-2"},
           "key", seed, restart=30)
    x.play({"mode": "league", "league": "mlc", "season": "2024", "seed": str(seed), "player": "mine-1",
            "captain": x.call("/api/meta?quick=1")["leagues"][8]["seasons"][0]["teams"][0]["name"]}, "key", seed)


def one_man(x: Pair, seed: int):
    """Playing as one of a side's own men."""
    s = {**T20, "mode": "series", "team1": IND, "team2": AUS, "matches": 2, "seed": str(seed)}
    x.call("/api/side", {})
    for body in ({**s, "side": IND}, {**s, "side": "Nobody"}, {**s, "squad_size": 11, "side": AUS}, {**ODI, "mode": "series", "side": IND, "team1": IND},
                 {**T20, "mode": "tournament", "teams": OLD, "side": "India 2007-11"}, {**T20, "mode": "tournament", "teams": OLD, "side": "India 2007-2011"},
                 {**TEST, "mode": "tournament", "teams": SIDES, "side": SIDES[2], "squad_size": "all"},
                 {"mode": "league", "league": "ipl", "side": "Mumbai Indians"}, {"mode": "league", "league": "nope", "side": "Mumbai Indians"},
                 {"mode": "domestic", "season": "2021-22", "side": "Kerala"}, {"mode": "domestic", "cup": "nope", "side": "Kerala"}):
        x.call("/api/side", body)
    squad = [p["id"] for p in x.call("/api/side", {**s, "side": IND})["players"]]
    x.call("/api/run", {**s, "captain_i": "0", "player": "nobody"})
    x.call("/api/run", {**TEST, "mode": "wtc", "teams": SIDES, "captain_i": "0", "player": squad[0]})
    x.play({**s, "captain_i": "", "player": squad[0]})
    x.play({**s, "captain_i": "0", "player": squad[0]}, seed=seed, restart=10)
    x.play({**s, "captain_i": "0", "player": squad[-1], "matches": 1, "opponents": "average"}, "hand", seed)


def one_man_season(x: Pair, seed: int):
    """One of the men of a state side, for a season of the Mushtaq Ali Trophy."""
    r = random.Random(seed)
    x.play({"mode": "domestic", "season": "2021-22", "seed": str(seed), "captain": "Kerala",
            "player": r.choice(x.call("/api/side", {"mode": "domestic", "season": "2021-22", "side": "Kerala"})["players"])["id"]}, "key", seed, restart=5)


def one_man_tests(x: Pair, seed: int):
    """The last man of a Test side, in a Test tournament."""
    men = [p["id"] for p in x.call("/api/side", {**TEST, "mode": "tournament", "teams": SIDES[:3], "side": SIDES[0]})["players"]]
    x.play({**TEST, "mode": "tournament", "teams": SIDES[:3], "knockout": "none", "seed": str(seed), "captain_i": "0", "player": men[-1]},
           "key", seed, restart=60)


def live(x: Pair, cid: str, r: random.Random, steps: int) -> dict:
    """A career as one player for this many steps with something to do."""
    s = x.call(f"/api/pc?id={cid}")["state"]
    for n in range(steps):
        t = s["todo"]
        if t["kind"] == "over":
            x.call("/api/pc/answer", {"id": cid})
            x.call("/api/pc/play", {"id": cid, "how": "rest"})
            x.call("/api/pc/staff", {"id": cid, "who": "coach"})
            break
        z = r.random()
        if z < 0.05:
            x.restart()
            x.call("/api/pc")
        elif z < 0.1:
            x.call("/api/pc/look", {"id": cid, "face": r.choice([None, 0, 77, "123"]), "look": r.choice([None, {"skin": "#a1b2c3"}, {"skin": 1000}])})
        elif z < 0.2:
            x.call("/api/pc/staff", {"id": cid, "who": r.choice(["coach", "physio", "bats", "cook"])})
        elif t["kind"] == "comp":
            x.call("/api/pc/answer", {"id": cid, "choice": 0})
            x.call("/api/pc/play", {"id": cid, "how": r.choice(["play", "sim", "sim", "rest", "rest", None])})
            x.call("/api/pc/play", {"id": cid, "how": "sim"}) if x.py.me.job.controller else None
            x.go_on(r.choice(["wild", "key", "hand"]), r.randrange(1000), restart=r.choice([0, 3, 9]))
            comp = t["step"] if t["step"].startswith("tour") else t.get("comp") or t["step"]
            for no in (1, r.randrange(2, 30), 999):
                season = r.choice(["", f"&season={s['season']}", "&season=2019-20"])
                x.call(f"/api/pc/card?id={cid}&comp={comp}&no={no}{season}")
        else:
            x.call("/api/pc/play", {"id": cid, "how": "sim"})
            x.call("/api/pc/answer", {"id": cid, "effort": r.choice(["easy", "normal", "hard"]), "focus": r.choice(["all", "power", "threat"]),
                                      "choice": r.choice([0, 1, 1, 2]), "goal": r.choice([None, 0, 1]), "retire": r.random() < 0.05,
                                      "rest": r.choice([None, None, ["odi"], ["test", "t20"]])})
            kept = x.call(f"/api/pc/awards?id={cid}").get("awards")
            for row in kept[:1] + [{"n": 999}, {"n": "x"}]:
                x.call(f"/api/pc/awards?id={cid}&n={row['n']}")
        s = x.call(f"/api/pc?id={cid}")["state"]
    x.call(f"/api/pc?world={cid}")
    return s


def player_career(x: Pair, seed: int):
    """A career as one player from 16."""
    r = random.Random(seed)
    x.call("/api/pc")
    f = form(r, "bat_ar", "hitter", state="Kerala", nation="India", pace="fast", seed=str(seed))
    for bad in ({"state": "Atlantis"}, {"pace": "warp"}, {"season": "1999-00"}, {"season": "2022-23", "nation": "England"}, {"nation": "Mars"}, {"difficulty": "none"}, {"type": ""}, {"seed": "x"}, {"world": "nothing"}, {"name": ""}):
        x.call("/api/pc/new", {**f, **bad})
    for u in ("answer", "staff", "play", "look"):
        x.call(f"/api/pc/{u}", {"id": "nothing"})
    x.call("/api/pc?id=nothing")
    x.call("/api/pc/card?id=nothing&comp=state&no=1")
    x.call("/api/pc/delete", {"id": "nothing"})
    cid = x.call("/api/pc/new", f)["id"]
    live(x, cid, r, 25)
    x.call("/api/pc/delete", {"id": cid})
    x.call("/api/pc")


def player_state(x: Pair, seed: int):
    """One that starts with the state side."""
    r = random.Random(seed)
    cid = x.call("/api/pc/new", {**form(r, "bat_ar", "hitter", state="Kerala", nation="India", pace="fast", seed=str(seed)), "skip": True,
                                 "season": r.choice(x.call("/api/pc")["nations"][0]["seasons"])["id"], "difficulty": r.choice(["real", "easy", "star"])})["id"]
    live(x, cid, r, 30)
    x.call("/api/pc")


def player_abroad(x: Pair, seed: int):
    """The same for a man of another country."""
    r = random.Random(seed)
    n = next(n for n in x.call("/api/pc")["nations"] if n["id"] == r.choice(["England", "Australia", "West Indies"]) or n["id"] == "Pakistan")
    s = r.choice(n["seasons"])
    cid = x.call("/api/pc/new", {**form(r, "fast", "death", look={"skin": "#a1b2c3"}), "nation": n["id"], "state": s["sides"][1], "seed": str(seed),
                                 "season": s["id"]})["id"]
    live(x, cid, r, 40)
    x.call("/api/careers")


CASES = [mine, one_man, one_man_season, one_man_tests, player_career, player_state, player_abroad, first_class, draft, auction, auction_years, career_league, career_state, career_test,
         catalogue, looks, teams, surfaces, refusals, saved, series, tournaments, groups, league, league_odi, cup, captain, captain_league,
         captain_cup, tests, test_cups, championship, league_test, captain_test]


def one(job) -> tuple:
    exe, data, name, seed = job
    t = time.time()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
        x = Pair(exe, data, Path(d))
        try:
            next(c for c in CASES if c.__name__ == name)(x, seed)
            bad = ""
        except Exception as e:  # noqa: BLE001 - reported
            bad = f"{type(e).__name__}: {str(e)[:600]}"
        x.rs.p.kill()
    return name, seed, x.calls, bad, time.time() - t


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cli", default=str(EXE))
    ap.add_argument("--data", default=str(ROOT / "data"), help="the Rust side's data (dist/web/data: the web build's)")
    ap.add_argument("--procs", type=int, default=3)
    ap.add_argument("--n", type=int, default=1, help="seeds a case")
    ap.add_argument("--from", dest="start", type=int, default=1)
    ap.add_argument("--only")
    o = ap.parse_args()
    t = time.time()
    jobs = [(str(Path(o.cli).resolve()), o.data, c.__name__, s) for c in CASES if not o.only or o.only in c.__name__
            for s in range(o.start, o.start + o.n)]
    calls = bad = 0
    with ProcessPoolExecutor(o.procs) as ex:
        for name, seed, n, b, secs in ex.map(one, jobs):
            calls += n
            bad += bool(b)
            print(f"{name:15} seed {seed}: {n:5} calls {secs:5.0f} s  {b or 'identical'}", flush=True)
    print(f"{len(jobs) - bad} of {len(jobs)} cases identical, {calls} calls compared; {time.time() - t:.0f} s")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
