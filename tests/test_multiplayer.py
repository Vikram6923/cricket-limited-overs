"""Two players (docs/multiplayer_design.md): both sides' questions are open at once; two people who leave everything
to the computer get the computer's match; random play keeps the laws; a skip hands the bars back to the computer;
the shot clock answers for a slow player; the server shows each seat only its own question; one person bowls by
hand (3D) while the other chooses an intent and guesses the length (docs/bowling_plan.md step 11)."""
from __future__ import annotations

import json
import random
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import simulate_match  # noqa: E402
from engine.control import KINDS, Controller, WaitingController  # noqa: E402
from test_control import RandomCaptain, ipl_teams  # noqa: E402
from test_engine import check_card  # noqa: E402

TEAMS = {t["name"]: t for t in json.loads((ROOT / "data" / "teams_default.json").read_text(encoding="utf-8"))}
ALL = set(KINDS) - {"result"}


class Recorder(Controller):
    """The computer's choice for everything; logs when questions are opened and awaited."""

    def __init__(self, team, log):
        super().__init__(team, ALL)
        self.log = log

    def post(self, q):
        self.log.append(("post", self.team, q["kind"], q.get("over"), q.get("ball")))
        super().post(q)

    def wait(self):
        self.log.append(("wait", self.team))
        return super().wait()


def test_both_sides_asked_at_once():
    a, b = TEAMS["India T20 2024"], TEAMS["Australia T20 2024"]
    log = []
    ctl = {a["name"]: Recorder(a["name"], log), b["name"]: Recorder(b["name"], log)}
    simulate_match(a, b, fmt="t20", comp="t20i_full", year=2024, seed=1, control=ctl)
    balls = [i for i, e in enumerate(log) if e[0] == "post" and e[2] == "ball"]
    assert len(balls) >= 2 * 200, len(balls)
    for i in balls[::2]:                         # each ball: both posted, then both awaited
        assert log[i + 1][0] == "post" and log[i + 1][2] == "ball" and log[i + 1][3:] == log[i][3:], log[i:i + 4]
        assert {log[i][1], log[i + 1][1]} == set(ctl)
        assert log[i + 2][0] == "wait" and log[i + 3][0] == "wait"
    xi = [i for i, e in enumerate(log) if e[0] == "post" and e[2] == "xi"]
    assert len(xi) == 2 and xi[1] == xi[0] + 1   # the XIs too


def test_defaults_match_the_computer():
    a, b = ipl_teams("2022")                     # no Impact Player
    for fmt, seeds in (("t20", range(10)), ("odi", range(3))):
        for seed in seeds:
            ctl = {a["name"]: Controller(a["name"], ALL), b["name"]: Controller(b["name"], ALL)}
            c1 = simulate_match(a, b, fmt=fmt, comp="ipl" if fmt == "t20" else "odi_full", year=2022, seed=seed,
                                control=ctl)
            c2 = simulate_match(a, b, fmt=fmt, comp="ipl" if fmt == "t20" else "odi_full", year=2022, seed=seed)
            assert [i["runs"] for i in c1["innings"]] == [i["runs"] for i in c2["innings"]], (fmt, seed)


class RandomBars(RandomCaptain):
    """Random answers to every question, random bars and pace for ball by ball."""

    def __init__(self, team, seed):
        super().__init__(team, seed)
        self.manual_kinds = set(ALL)

    def decide(self, q):
        if q["kind"] != "ball":
            return super().decide(q)
        r = self.rng
        ids = [q["striker"]["id"], q["non_striker"]["id"]] if q["side"] == "bat" else [q["bowler"]["id"]]
        return {q["side"]: {i: r.randint(1, 9) for i in ids}, "until": r.choice(["ball", "ball", "over", "wicket"])}


def test_random_play_keeps_the_laws():
    for fmt, (x, y), comp in (("t20", ("India T20 2024", "Australia T20 2024"), "t20i_full"),
                              ("odi", ("India ODI 2023", "Australia ODI 2023"), "odi_full")):
        a, b = TEAMS[x], TEAMS[y]
        for seed in range(6 if fmt == "t20" else 2):
            ctl = {a["name"]: RandomBars(a["name"], seed), b["name"]: RandomBars(b["name"], seed + 99)}
            check_card(simulate_match(a, b, fmt=fmt, comp=comp, year=2024, seed=seed, control=ctl))
    a, b = ipl_teams("2024")                     # Impact Player on both sides
    for seed in range(6):
        ctl = {a["name"]: RandomBars(a["name"], seed), b["name"]: RandomBars(b["name"], seed + 7)}
        check_card(simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=seed, control=ctl))


def test_skip_hands_the_bars_to_the_computer():
    """Bars set to 9, then a skip to the end of the match: the computer plays at 5, as with no person at all."""
    a, b = ipl_teams("2022")

    class SkipAt9(Controller):
        def decide(self, q):
            if q["kind"] != "ball":
                return None
            self.skip = {"scope": "match", "match": q["match_key"], "innings": q["innings"]}
            ids = [q["striker"]["id"], q["non_striker"]["id"]] if q["side"] == "bat" else [q["bowler"]["id"]]
            return {q["side"]: {i: 9 for i in ids}}
    for seed in range(5):
        ctl = {a["name"]: SkipAt9(a["name"], {"ball"}), b["name"]: SkipAt9(b["name"], {"ball"})}
        c1 = simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=seed, control=ctl)
        c2 = simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=seed)
        assert [i["runs"] for i in c1["innings"]] == [i["runs"] for i in c2["innings"]], seed


class HandAndGuess(Controller):
    """Two players, step 11: bowling, every ball by hand (a length and line drawn as a person might aim, the
    ball and speed his); batting, an intent and a guess of the length. Keeps the events it is shown."""

    def __init__(self, team, seed):
        super().__init__(team, {"ball"})
        self.rng, self.events = random.Random(seed), []

    def decide(self, q):
        if q["kind"] != "ball":
            return None
        self.events += q.get("since") or []
        r = self.rng
        if q["side"] == "bowl":
            spin = (q["bowler"].get("type") == "spin")
            y = r.choice([0.8, 3.5, 6.5, 9.5]) * (0.7 if spin else 1.0) + r.gauss(0, 0.5)
            return {"bowl": {}, "ball": {"kind": "offbreak" if spin else r.choice(["stock", "outswing", "yorker"]),
                                         "y": y, "line": r.gauss(0.1, 0.25), "speed": 90.0 if spin else 135.0,
                                         "q": r.uniform(-1, 1), "nb": r.random() < 0.01, "spin": spin}}
        return {"bat": {}, "shot": {"intent": r.choice(["block", "ground", "ground", "loft"]), "q": 0,
                                    "guess": r.choice(["yorker", "full", "good", "short"])}}


def test_one_bowls_by_hand_the_other_guesses():
    a, b = TEAMS["India T20 2024"], TEAMS["Australia T20 2024"]
    for seed in range(3):
        ctl = {a["name"]: HandAndGuess(a["name"], seed), b["name"]: HandAndGuess(b["name"], seed + 50)}
        check_card(simulate_match(a, b, fmt="t20", comp="t20i_full", year=2024, seed=seed, control=ctl))
        ev = [e for c in ctl.values() for e in c.events]
        hand = [e for e in ev if e.get("bowled")]
        assert len(hand) > 150, len(hand)                     # (each side sees the balls since it last chose)
        assert all(e["shot"] and e["shot"]["guess"] in ("yorker", "full", "good", "short") for e in hand
                   if e.get("shot")), hand[:3]
        assert sum(1 for e in hand if e.get("shot")) > 100
        assert all(e["bars"] in (2, 5, 8) for e in hand if e.get("shot"))   # (the intent set the striker's bars)


def test_shot_clock_answers_for_a_slow_player():
    a, b = TEAMS["India T20 2024"], TEAMS["Australia T20 2024"]
    slow = WaitingController(a["name"], {"ball", "bowler"}, clock={"ball": 0.01, "bowler": 0.01})
    t0 = time.time()
    c = simulate_match(a, b, fmt="t20", comp="t20i_full", year=2024, seed=4, control={a["name"]: slow})
    check_card(c)
    assert time.time() - t0 < 60 and slow.pending is None


def test_server_room():
    import web_ui
    tmp = Path(tempfile.mkdtemp())
    web_ui.LAST = tmp / "last"                    # don't touch the user's last results
    cl = web_ui.app.test_client()
    post = lambda path, body: cl.post(path, json=body)
    r = post("/api/mp/create", {"fmt": "t20", "comp": "t20i_full", "year": 2024, "venues": [], "rain": False,
                                "seed": "11", "clock": "off"})
    assert r.status_code == 200, r.get_json()
    code, host = r.get_json()["code"], r.get_json()["token"]
    assert post("/api/mp/join", {"code": "ZZZZ"}).status_code == 404
    guest = post("/api/mp/join", {"code": code.lower(), "name": "  Asha   K  "}).get_json()
    watcher = post("/api/mp/join", {"code": code}).get_json()
    assert guest["seat"] == 1 and watcher["seat"] == "spectator"
    state = lambda tok: cl.get("/api/mp/state?token=" + tok).get_json()
    assert state(host)["phase"] == "lobby" and state("nope")["phase"] == "none"
    assert [x["player"] for x in state(host)["seats"]] == [None, "Asha K"]                   # the guest's name
    assert post("/api/mp/lobby", {"token": host, "ready": True}).status_code == 400          # no team yet
    post("/api/mp/lobby", {"token": host, "team": "India T20 2024", "manual": ["ball", "bowler", "toss"]})
    r = post("/api/mp/lobby", {"token": guest["token"], "team": "India T20 2024", "ready": True})
    assert r.status_code == 200
    r = post("/api/mp/lobby", {"token": host, "ready": True})
    assert r.status_code == 400 and "same team" in r.get_json()["error"]
    post("/api/mp/lobby", {"token": guest["token"], "team": "Australia T20 2024", "manual": ["ball"], "ready": True})
    assert post("/api/mp/lobby", {"token": host, "ready": True}).status_code == 200
    seen = {0: set(), 1: set()}
    both_ball = 0
    rng = random.Random(3)
    deadline = time.time() + 120
    while time.time() < deadline:
        st = [state(host), state(guest["token"])]
        if st[0]["phase"] == "over":
            break
        assert st[0]["phase"] == "playing", st[0]
        assert "me" not in state(watcher["token"])
        mine = [s["me"]["pending"] for s in st]
        if all(q and q["kind"] == "ball" for q in mine):
            both_ball += 1
            assert {q["side"] for q in mine} == {"bat", "bowl"}
        for i, (tok, q) in enumerate(((host, mine[0]), (guest["token"], mine[1]))):
            if not q:
                continue
            assert q["team"] == st[i]["me"]["team"]           # only your own side's questions
            seen[i].add(q["kind"])
            choice = None
            if q["kind"] == "ball":
                ids = [q["striker"]["id"], q["non_striker"]["id"]] if q["side"] == "bat" else [q["bowler"]["id"]]
                choice = {q["side"]: {x: rng.randint(3, 7) for x in ids}, "until": rng.choice(["ball", "over"])}
            skip = "match" if q["kind"] == "ball" and q["innings"] == 2 and q["over"] >= 5 else None
            assert post("/api/mp/decide", {"token": tok, "id": q["id"], "choice": choice, "skip": skip}).status_code == 200
        time.sleep(0.005)
    st = state(host)
    assert st["phase"] == "over" and st["job"]["status"] == "done", st
    assert seen[0] >= {"ball", "bowler"} and seen[1] == {"ball"}, seen
    assert both_ball > 10
    res = json.loads((tmp / "last" / "summary.json").read_text(encoding="utf-8"))
    assert res["mode"] == "mp" and set(res["captaincy_by"]) == {"India T20 2024", "Australia T20 2024"}
    assert post("/api/mp/lobby", {"token": guest["token"], "rematch": True}).status_code == 200
    assert state(host)["phase"] == "lobby"
    post("/api/mp/lobby", {"token": host, "leave": True})
    assert state(guest["token"])["phase"] == "none"


def test_best_of_series_stops_when_decided():
    from engine.tournament import play_series
    a, b = TEAMS["India T20 2024"], TEAMS["Australia T20 2024"]
    lengths = set()
    for seed in range(8):
        res = play_series(a, b, n=3, fmt="t20", comp="t20i_full", year=2024, seed=seed, best_of=True)
        ws = [c["result"].get("winner") for c in res["matches"]]
        lengths.add(len(ws))
        assert res["best_of"] == 3 and len(ws) in (2, 3)
        if len(ws) == 2:
            assert ws[0] == ws[1] and ws[0] is not None, ws
        assert res["winner"] is None or res["score"][res["winner"]] == 2 or len(ws) == 3
    assert lengths == {2, 3}, lengths                 # some series are decided early, some go the distance
    full = play_series(a, b, n=3, fmt="t20", comp="t20i_full", year=2024, seed=0)
    assert len(full["fixtures"]) == 3 and full["best_of"] is None
    one = play_series(a, b, n=1, fmt="t20", comp="t20i_full", year=2024, seed=0)
    assert "series" not in one["result"] and one["result"] == one["matches"][0]["result"]["text"]


def test_result_pause_shown_to_both_at_once():
    from engine.tournament import play_series
    a, b = TEAMS["India T20 2024"], TEAMS["Australia T20 2024"]
    log = []
    ctl = {}
    for t in (a, b):
        c = Recorder(t["name"], log)
        c.manual_kinds = {"result"}
        ctl[t["name"]] = c
    res = play_series(a, b, n=2, fmt="t20", comp="t20i_full", year=2024, seed=4, control=ctl)
    posts = [e for e in log if e[0] == "post"]
    assert [e[2] for e in posts] == ["result"] * 4
    assert [e[0] for e in log] == ["post", "post", "wait", "wait"] * 2
    assert len(res["fixtures"]) == 2


def test_server_room_series():
    import web_ui
    tmp = Path(tempfile.mkdtemp())
    web_ui.LAST = tmp / "last"
    cl = web_ui.app.test_client()
    post = lambda path, body: cl.post(path, json=body)
    state = lambda tok: cl.get("/api/mp/state?token=" + tok).get_json()
    host = post("/api/mp/create", {"fmt": "t20", "comp": "t20i_full", "year": 2024, "venues": [], "rain": False,
                                   "seed": "5", "clock": "off", "series": "3"}).get_json()["token"]
    code = state(host)["code"]
    guest = post("/api/mp/join", {"code": code}).get_json()["token"]
    assert state(host)["settings"]["series"] == 3
    # the host changes it in the room: both must say ready again
    post("/api/mp/lobby", {"token": host, "team": "India T20 2024", "manual": ["toss"], "ready": True})
    st = dict(state(host)["settings"], series=9)
    post("/api/mp/lobby", {"token": host, "settings": st})
    assert state(host)["settings"]["series"] == 1 and not state(host)["seats"][0]["ready"]   # 9 is not offered (1, 3, 5 or 7)
    post("/api/mp/lobby", {"token": host, "settings": dict(st, series=3)})
    post("/api/mp/lobby", {"token": guest, "team": "Australia T20 2024", "manual": ["toss"], "ready": True})
    assert post("/api/mp/lobby", {"token": host, "ready": True}).status_code == 200
    pauses = []
    deadline = time.time() + 120
    while time.time() < deadline:
        sts = [state(host), state(guest)]
        if sts[0]["phase"] == "over":
            break
        mine = [s.get("me", {}).get("pending") for s in sts]
        if all(q and q["kind"] == "result" for q in mine):        # both see the result together
            sr = sts[0]["series"]
            assert sr == sts[1]["series"] and sr["of"] == 3 and sum(sr["wins"]) <= sr["finished"]
            pauses.append(sr)
        elif any(q and q["kind"] == "result" for q in mine):      # asked for one after the other: the second is about to see it
            time.sleep(0.005)
            continue
        for tok, q in zip((host, guest), mine):
            if q:
                post("/api/mp/decide", {"token": tok, "id": q["id"], "choice": None})
        time.sleep(0.005)
    st = state(host)
    assert st["phase"] == "over" and st["job"]["status"] == "done", st
    res = json.loads((tmp / "last" / "summary.json").read_text(encoding="utf-8"))
    n = len(res["fixtures"])
    assert res["best_of"] == 3 and n in (2, 3) and res["mode"] == "mp"
    assert [p["finished"] for p in pauses] == list(range(1, n + 1)), pauses
    rec = st["record"]
    assert sum(rec["matches"]) == sum(1 for f in res["fixtures"] if f["winner"]) and rec["played"] == 1
    assert sum(rec["series"]) == (1 if res["winner"] else 0)
    post("/api/mp/lobby", {"token": guest, "rematch": True})
    assert state(host)["phase"] == "lobby" and state(host)["record"] == rec      # kept for the rematch
    post("/api/mp/lobby", {"token": host, "leave": True})


def _draft_room(cl, cpu: int, series: int = 1):
    """A draft room with both seats named and ready: (post, state, host token, guest token)."""
    post = lambda path, body: cl.post(path, json=body)
    state = lambda tok: cl.get("/api/mp/state?token=" + tok).get_json()
    host = post("/api/mp/create", {"fmt": "t20", "comp": "t20i_full", "year": 2024, "venues": [], "rain": False,
                                   "seed": "7", "clock": "off", "series": str(series), "teams": "draft",
                                   "y1": 2016, "y2": 2024, "cpu": cpu}).get_json()["token"]
    guest = post("/api/mp/join", {"code": state(host)["code"]}).get_json()["token"]
    assert post("/api/mp/lobby", {"token": host, "ready": True}).status_code == 400        # no name yet
    post("/api/mp/lobby", {"token": host, "name": "  Riverside ", "manual": [], "ready": True})
    r = post("/api/mp/lobby", {"token": guest, "name": "riverside", "manual": [], "ready": True})
    assert r.status_code == 400 and "same team name" in r.get_json()["error"]
    post("/api/mp/lobby", {"token": host, "ready": True})
    assert post("/api/mp/lobby", {"token": guest, "name": "Hilltop", "ready": True}).status_code == 200
    return post, state, host, guest


def test_server_draft_then_series():
    import web_ui
    tmp = Path(tempfile.mkdtemp())
    web_ui.LAST = tmp / "last"
    cl = web_ui.app.test_client()
    post, state, host, guest = _draft_room(cl, cpu=0, series=3)
    st = state(host)
    assert st["phase"] == "draft" and st["draft"]["teams"] == ["Riverside", "Hilltop"]
    assert post("/api/mp/lobby", {"token": host, "team": "India T20 2024"}).status_code == 409   # the draft is on
    pool = cl.get("/api/mp/draft/pool?token=" + guest).get_json()["pool"]
    assert len(pool) >= 30
    picks = 0
    while True:
        sts = {tok: state(tok)["draft"] for tok in (host, guest)}
        if sts[host]["done"]:
            break
        cur = sts[host]["current"]
        on, off = (host, guest) if cur == "Riverside" else (guest, host)
        assert sts[on]["user"] == cur and sts[on]["suggestions"] and not sts[off]["suggestions"]
        sug = sts[on]["suggestions"][0]
        assert post("/api/mp/draft", {"token": off, "id": sug}).status_code == 400      # not your pick
        if picks % 3 == 0:
            assert post("/api/mp/draft", {"token": on, "auto": "one"}).status_code == 200
        else:
            assert post("/api/mp/draft", {"token": on, "id": sug}).status_code == 200
        picks += 1
    board = state(host)["draft"]["board"]
    assert picks == 30 and all(len(board[t]) == 15 for t in board)
    assert post("/api/mp/draft", {"token": guest, "redo": True}).status_code == 403       # host only
    post("/api/mp/draft", {"token": host, "ready": True})
    assert state(host)["phase"] == "draft"                                                  # waiting for the guest
    assert post("/api/mp/draft", {"token": guest, "ready": True}).status_code == 200
    deadline = time.time() + 120
    while time.time() < deadline:
        sts = [state(host), state(guest)]
        if sts[0]["phase"] == "over":
            break
        for tok, s in zip((host, guest), sts):
            q = (s.get("me") or {}).get("pending")
            if q:                                                   # the result pauses between matches
                assert q["kind"] == "result"
                post("/api/mp/decide", {"token": tok, "id": q["id"], "choice": None})
        time.sleep(0.005)
    res = json.loads((tmp / "last" / "summary.json").read_text(encoding="utf-8"))
    assert res["kind"] == "series" and res["teams"] == ["Riverside", "Hilltop"] and res["best_of"] == 3
    assert res["draft"]["board"] == board and res["draft"]["players"] == ["Riverside", "Hilltop"]
    card = json.loads((tmp / "last" / "matches" / "001.json").read_text(encoding="utf-8"))
    xi = {p["id"] for t in card["xi"].values() for p in t}
    assert len(xi) == 22, card["xi"]
    assert xi <= {p["id"] for t in board.values() for p in t}                              # drafted players only
    post("/api/mp/lobby", {"token": guest, "rematch": True})
    st = state(host)
    assert st["phase"] == "draft" and st["draft"]["done"]                                   # same squads again
    assert post("/api/mp/draft", {"token": host, "redo": True}).status_code == 200
    assert state(guest)["phase"] == "lobby"
    post("/api/mp/lobby", {"token": host, "leave": True})


def test_server_draft_league_with_computer_teams():
    import web_ui
    tmp = Path(tempfile.mkdtemp())
    web_ui.LAST = tmp / "last"
    cl = web_ui.app.test_client()
    post, state, host, guest = _draft_room(cl, cpu=2)
    d = state(host)["draft"]
    assert len(d["teams"]) == 4 and d["current"] in d["players"]   # the computer teams have picked up to a person
    for tok in (host, guest):
        assert post("/api/mp/draft", {"token": tok, "auto": "rest"}).status_code == 200
    d = state(host)["draft"]
    assert d["done"] and d["auto"] == [True, True] and all(len(v) == 15 for v in d["board"].values())
    for tok in (host, guest):
        post("/api/mp/draft", {"token": tok, "ready": True})
    leagues = set()
    deadline = time.time() + 180
    while time.time() < deadline:
        sts = [state(host), state(guest)]
        if sts[0]["phase"] == "over":
            break
        if sts[0]["phase"] == "playing":
            leagues.add(sts[0]["series"].get("league"))
        for tok, s in zip((host, guest), sts):
            q = (s.get("me") or {}).get("pending")
            if q:
                post("/api/mp/decide", {"token": tok, "id": q["id"], "choice": None})
        time.sleep(0.005)
    st = state(host)
    assert st["phase"] == "over" and st["job"]["status"] == "done", st
    assert leagues == {True}
    res = json.loads((tmp / "last" / "summary.json").read_text(encoding="utf-8"))
    assert res["kind"] != "series" and len(res["fixtures"]) == 6 + 1 and res["draft"]["teams"][:2] == ["Riverside", "Hilltop"]
    cards = [json.loads(f.read_text(encoding="utf-8")) for f in sorted((tmp / "last" / "matches").glob("*.json"))]
    h2h = [c for c in cards if set(c["teams"]) == {"Riverside", "Hilltop"}]
    rec = st["record"]
    assert sum(rec["matches"]) == sum(1 for c in h2h if c["result"].get("winner"))
    assert sum(rec["titles"]) == (1 if res["winner"] in ("Riverside", "Hilltop") else 0) and rec["played"] == 0
    post("/api/mp/lobby", {"token": host, "leave": True})


def _play_out(post, state, host, guest, limit=300) -> dict:
    """Answer every result pause until the run is over; the host's last state."""
    deadline = time.time() + limit
    while time.time() < deadline:
        sts = [state(host), state(guest)]
        if sts[0]["phase"] == "over":
            return sts[0]
        for tok, s in zip((host, guest), sts):
            q = (s.get("me") or {}).get("pending")
            if q:
                post("/api/mp/decide", {"token": tok, "id": q["id"], "choice": None})
        time.sleep(0.005)
    raise AssertionError("the run did not finish")


def test_server_auction_then_series():
    """Player-pool years, no computer teams: both bid live (asked at once, first paddle up wins, a late press is
    refused), wishlists and advice stay private, a version number spares unchanged polls; then a best of 3 with
    the bought squads."""
    import web_ui
    tmp = Path(tempfile.mkdtemp())
    web_ui.LAST = tmp / "last"
    cl = web_ui.app.test_client()
    post = lambda path, body: cl.post(path, json=body)
    state = lambda tok, v="": cl.get(f"/api/mp/state?token={tok}&v={v}").get_json()
    host = post("/api/mp/create", {"fmt": "t20", "comp": "t20i_full", "year": 2024, "venues": [], "rain": False,
                                   "seed": "5", "clock": "off", "series": "3", "teams": "auction", "a_pool": "years",
                                   "y1": 2016, "y2": 2024, "cpu": 0, "after": "league"}).get_json()["token"]
    guest = post("/api/mp/join", {"code": state(host)["code"]}).get_json()["token"]
    room = web_ui.ROOMS[state(host)["code"]]
    assert post("/api/mp/lobby", {"token": host, "ready": True}).status_code == 400        # no name yet
    post("/api/mp/lobby", {"token": host, "name": "Riverside", "manual": [], "ready": True})
    post("/api/mp/lobby", {"token": guest, "name": "Hilltop", "manual": [], "ready": True})
    st = state(host)
    assert st["phase"] == "auction" and st["auction"]["players"] == ["Riverside", "Hilltop"]
    assert post("/api/mp/lobby", {"token": host, "name": "X"}).status_code == 409          # the auction is on
    pool = cl.get("/api/mp/auction/pool?token=" + guest).get_json()["pool"]
    assert len(pool) >= 36
    v = st["auction"]["v"]
    assert state(host, v)["auction"]["same"]                                                # nothing new
    # the first lot both are asked about: the guest's paddle is up first
    a = room["auction"]
    while set(a.questions) != {"Riverside", "Hilltop"}:
        u = next(iter(a.questions))
        post("/api/mp/auction", {"token": host if u == "Riverside" else guest, "answer": {"bid": False}})
    qh, qg = (state(t)["auction"]["state"]["question"] for t in (host, guest))
    assert qh["kind"] == qg["kind"] == "bid" and qh["next"] == qg["next"]
    assert post("/api/mp/auction", {"token": guest, "answer": {"bid": True, "seq": qg["seq"]}}).status_code == 200
    r = post("/api/mp/auction", {"token": host, "answer": {"bid": True, "seq": qh["seq"]}})
    assert r.status_code == 400 and "Too late" in r.get_json()["error"]
    sh, sg = state(host)["auction"]["state"], state(guest)["auction"]["state"]
    assert sh["lot"]["leader"] == "Hilltop" and sh["question"]["next"] > qh["next"] and sg["question"] is None
    assert sg["waiting"] == ["Riverside"]
    # a wishlist is private
    pid = sh["upcoming"][0]
    assert post("/api/mp/auction", {"token": guest, "wish": {"id": pid, "max": 5000}}).status_code == 200
    assert pid in state(guest)["auction"]["state"]["wish"] and not state(host)["auction"]["state"]["wish"]
    assert state(host)["auction"]["to_you"]                                                  # your advice
    assert post("/api/mp/auction", {"token": host, "ready": True}).status_code == 400       # not finished
    # the computer bids for both for the rest of the auction
    post("/api/mp/auction", {"token": host, "auto": "all"})
    while room["auction"].questions:
        u = next(iter(room["auction"].questions))
        post("/api/mp/auction", {"token": guest if u == "Hilltop" else host, "auto": "all"})
    st = state(host)["auction"]
    assert st["state"]["done"] and st["state"]["report"] and st["auto"] == [True, True]
    board = st["state"]["board"]
    assert post("/api/mp/auction", {"token": guest, "redo": True}).status_code == 403        # host only
    post("/api/mp/auction", {"token": host, "ready": True})
    assert state(host)["phase"] == "auction"                                                 # waiting for the guest
    post("/api/mp/auction", {"token": guest, "ready": True})
    _play_out(post, state, host, guest)
    res = json.loads((tmp / "last" / "summary.json").read_text(encoding="utf-8"))
    assert res["kind"] == "series" and res["teams"] == ["Riverside", "Hilltop"] and res["best_of"] == 3
    assert res["draft"]["auction"] and res["draft"]["players"] == ["Riverside", "Hilltop"]
    card = json.loads((tmp / "last" / "matches" / "001.json").read_text(encoding="utf-8"))
    xi = {p["id"] for t in card["xi"].values() for p in t}
    assert len(xi) == 22 and xi <= {p["id"] for t in board.values() for p in t}             # bought players only
    post("/api/mp/lobby", {"token": guest, "rematch": True})
    st = state(host)
    assert st["phase"] == "auction" and st["auction"]["state"]["done"]                      # same squads again
    assert post("/api/mp/auction", {"token": host, "redo": True}).status_code == 200
    assert state(guest)["phase"] == "lobby"
    post("/api/mp/lobby", {"token": host, "leave": True})


def test_server_auction_real_season_league():
    """A real IPL season: each player picks a franchise, retentions asked of both at once, an absent player
    handed to the computer, then the season's league and playoffs with the eight computer franchises."""
    import web_ui
    tmp = Path(tempfile.mkdtemp())
    web_ui.LAST = tmp / "last"
    cl = web_ui.app.test_client()
    post = lambda path, body: cl.post(path, json=body)
    state = lambda tok: cl.get(f"/api/mp/state?token={tok}").get_json()
    host = post("/api/mp/create", {"fmt": "t20", "comp": "t20i_full", "year": 2024, "venues": [], "rain": False,
                                   "seed": "3", "clock": "off", "series": "1", "teams": "auction", "a_pool": "season",
                                   "league": "ipl", "season": "2025", "retain": True,
                                   "after": "league"}).get_json()["token"]
    guest = post("/api/mp/join", {"code": state(host)["code"]}).get_json()["token"]
    room = web_ui.ROOMS[state(host)["code"]]
    teams = web_ui.league_season("ipl", "2025")["teams"]
    f1, f2 = teams[0]["franchise"], teams[1]["franchise"]
    post("/api/mp/lobby", {"token": host, "team": f1, "manual": [], "ready": True})
    r = post("/api/mp/lobby", {"token": guest, "team": f1, "manual": [], "ready": True})
    assert r.status_code == 400 and "same franchise" in r.get_json()["error"]
    post("/api/mp/lobby", {"token": host, "ready": True})
    post("/api/mp/lobby", {"token": guest, "team": f2, "ready": True})
    sh, sg = state(host)["auction"]["state"], state(guest)["auction"]["state"]
    assert sh["question"]["kind"] == sg["question"]["kind"] == "retain" and sh["user"] == f1 and sg["user"] == f2
    assert post("/api/mp/auction", {"token": host, "answer": {"ids": []}}).status_code == 200
    assert state(host)["auction"]["state"]["waiting"] == [f2] and state(host)["auction"]["state"]["phase"] == "retain"
    assert post("/api/mp/auction", {"token": host, "take": True}).status_code == 409         # the guest is here
    room["seats"][1]["seen"] = 0.0                                                     # ... and now away
    assert state(host)["can_take"]
    assert post("/api/mp/auction", {"token": host, "take": True}).status_code == 200
    a = room["auction"]
    assert a.autos[f2] == "all" and a.phase != "retain"           # the guest's retentions: the computer's choice
    post("/api/mp/auction", {"token": host, "auto": "all"})
    while a.questions:                                         # Right to Match etc. for either: the computer's call
        u = next(iter(a.questions))
        web_ui._mp_auction_default(a, u)
    assert a.done
    for tok in (host, guest):
        post("/api/mp/auction", {"token": tok, "ready": True})
    st = _play_out(post, state, host, guest, limit=600)
    assert st["job"]["status"] == "done", st["job"]
    res = json.loads((tmp / "last" / "summary.json").read_text(encoding="utf-8"))
    assert res["kind"] != "series" and len(res["draft"]["teams"]) == 10 and res["draft"]["auction"]
    cards = [json.loads(f.read_text(encoding="utf-8")) for f in sorted((tmp / "last" / "matches").glob("*.json"))]
    assert len(cards) == 94 and sum(1 for c in cards if set(c["teams"]) == {f1, f2}) >= 2
    assert web_ui.league_seasons() == json.loads(web_ui.SEASONS.read_text(encoding="utf-8")), "a run changed the shared seasons"
    post("/api/mp/lobby", {"token": host, "leave": True})


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok ", name)
