"""The server's shared base: the Flask app, visitors (one per browser with --public), limits and housekeeping,
saved teams, the catalogue the page needs (competitions, venues, players), and where runs and careers are kept.

The server was one file (web_ui.py); it is now split by mode, and every part starts from this one:
    core.py     this file
    runs.py     the background job that plays a run, and the routes every mode uses (meta, teams, run, status)
    draft.py    Fantasy Draft          auction.py   Auction
    rooms.py    Two players            careers.py   Career
    saved.py    saved runs and results
    usage.py    --public: how much the site is used, and the owner's page (/stats)
web_ui.py starts it (python web_ui.py) and still offers every name (web_ui.app, web_ui.ROOMS ...).
"""
from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import os
import random
import re
import secrets
import shutil
import socket
import threading
import time
import mimetypes
import traceback
from collections import Counter
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from flask import Flask, Response, abort, g, jsonify, request, send_from_directory
from werkzeug.exceptions import HTTPException

from engine.conditions import venue_host, venue_table
from engine.control import DEFAULT_KINDS, KINDS, Cancelled, WaitingController
from engine.judge import AllBut, season_report
from engine import history
from engine.auction import Auction, season_pool, years_pool
from engine.career import Career
from engine.state_career import StateCareer, load as career_from_json, start_seasons
from engine import test_career
from engine.test_career import TestCareer
from engine.draft import DEFAULT_TEAMS, Draft
from engine import domestic, first_class
from engine.leagues import FIRST_CLASS, LEAGUES, ui_info as league_info
from engine import stand_in
from engine.data import ratings
from engine.render import full_text, match_report
from engine.tournament import KO_NEED, match_count, play_series, play_tournament, save
from engine.test_series import SIZES as TEST_SIZES, nation_of, play_test_series
from engine.test_tournament import WTC_TESTS, play_wtc, wtc_match_count
from engine.first_class import play_first_class

ROOT = Path(__file__).resolve().parent.parent
UI = ROOT / "webui"
TEAMS = ROOT / "data" / "teams.json"
TEAMS_DEFAULT = ROOT / "data" / "teams_default.json"
LAST = ROOT / "results" / "last"
SAVED = ROOT / "results" / "saved"        # runs the user saved: one folder each (summary.json, matches/, meta.json)
AUCTION_LAST = ROOT / "results" / "auction_last.json"   # squads of the last finished auction (to retain from)
CAREERS = ROOT / "results" / "careers"    # one folder per career: career.json, seasons/<season>/
VISITORS_DIR = ROOT / "results" / "visitors"   # --public: one folder per visitor, laid out like results/
SEASONS = ROOT / "data" / "league_seasons.json"   # every season of 11 leagues (scripts/build_league_presets.py)


@lru_cache(maxsize=1)
def _league_seasons(path: Path, stamp: float) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def league_seasons() -> dict:
    """Read once, and again when the file changes. Everyone shares it: copy a season before changing it."""
    return _league_seasons(SEASONS, SEASONS.stat().st_mtime) if SEASONS.exists() else {}


def league_season(league: str | None, season: str | None) -> dict | None:
    """One season of a league (the latest if `season` is not given), with the league's label."""
    lg = league_seasons().get(league or "")
    if not lg:
        return None
    s = next((x for x in lg["seasons"] if x["season"] == season), None) if season else lg["seasons"][0]
    return {**s, "label": lg["label"]} if s else None

# The formats, in one place. A domestic cup and a career are real T20 competitions; a league season is T20 unless an
# ODI or Test season is asked for (the same squads and fixtures); a two-player draft or auction is limited overs
# only. Everything else can be a Test.
LIMITED = ("t20", "odi")
FMTS = LIMITED + ("test",)
FMT_NAME = history.FMT_NAME
TEST_MODES = ("series", "tournament", "draft", "auction", "wtc", "league", "firstclass")       # the run modes a Test can be played in
TEST_LENGTHS = ("3", "4", "5", "6", "timeless")       # days in a Test (every mode that plays Tests chooses)
SERIES_MAX = 10                # matches in a limited-overs series (a Test series: engine/test_series.py SIZES)


def test_options(p: dict) -> dict:
    """The playing conditions a run asks for ("length", "day_night"), as engine.test_match arguments."""
    kw: dict = {}
    n = str(p.get("length") or "5")
    if n == "timeless":
        kw["timeless"] = True
    elif n in TEST_LENGTHS and n != "5":
        kw["days"] = int(n)
    if p.get("day_night"):
        kw["day_night"] = True
    return kw


def test_length_words(p: dict) -> str:
    """", six-day Tests" / ", timeless Tests" / ", day-night": the conditions chosen, for a run's title."""
    n = str(p.get("length") or "5")
    words = {"3": "three-day Tests", "4": "four-day Tests", "6": "six-day Tests", "timeless": "timeless Tests"}
    out = [words[n]] if n in words else []
    if p.get("day_night"):
        out.append("day-night")
    return "".join(f", {w}" for w in out)


NOT_FOR_TESTS = ("Tests can be played as a Match / Series, a Tournament, the World Test Championship, a League "
                 "season, a first-class season, a draft or auction league, a Test career, or a Two players game; "
                 "this mode is for T20 and ODI.")

COMP_LABELS = {
    "t20i_full": "T20 internationals (full members)", "t20i": "T20 internationals (all teams)",
    **{c: lg.long for c, lg in LEAGUES.items()},
    **{c: lg.long for c, lg in FIRST_CLASS.items()},
    "odi_full": "ODIs (full members)", "odi": "ODIs (all teams)",
    "test_full": "Tests (full members)", "test": "Tests (all teams)",
}
KNOCKOUTS = {"semis": "Semi-finals + final", "qf": "Quarter-finals, semi-finals + final",
             "ipl": "IPL playoffs (Q1, Eliminator, Q2, Final)",
             "final": "Final (top two)", "none": "No knockouts (league winner)"}
ROUNDS = (1, 2, 3, 4)          # times round the league (single, double, triple, quadruple round robin)
GROUPS = (1, 2, 4)             # groups in a league stage


def league_format_error(n_teams: int, rounds: int, groups: int, ko: str) -> str | None:
    """Why n_teams cannot play this league stage and knockout, or None. Four groups send their best one (semi-
    finals) or two (quarter-finals) on; each group needs at least two sides and as many as it sends on."""
    if ko not in KNOCKOUTS:
        return "Unknown knockout format."
    if rounds not in ROUNDS:
        return "A league is played once, twice, three or four times round."
    if groups not in GROUPS:
        return "A league stage has one, two or four groups."
    need = KO_NEED.get(ko, 1)
    if groups > 1 and ko == "ipl":
        return "IPL playoffs need a single league (1 group)."
    if groups == 4 and ko not in ("semis", "qf"):
        return "Four groups need semi-finals or quarter-finals."
    least = groups * max(2, need // groups)
    if groups > 1 and n_teams < least:
        return f"{'Two' if groups == 2 else 'Four'} groups need at least {least} teams."
    if n_teams < need:
        return f"This knockout format needs at least {need} teams."
    return None

# ES modules (webui/vendor/three) are refused unless served as JavaScript; some Windows set-ups map .js to text/plain
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("application/manifest+json", ".webmanifest")
app = Flask(__name__, static_folder=None)
# MULTI (set by --public): every browser is its own visitor. Otherwise everyone shares LOCAL (one person, maybe
# with a phone on the same Wi-Fi), with the folders above.
app.config.update(MULTI=False, PASSWORD=None, MAX_JOBS=None, LIMITS=None)


# ------------------------------------------------------------------------------------------------ visitors

class Visitor:
    """One person's state: their job, draft and auction (in memory) and their folders. root None: the local
    user, whose folders are the module paths (read at call time, so tests can point them elsewhere)."""

    def __init__(self, vid: str, root: Path | None = None):
        self.id, self.root = vid, root
        self.teams_lock = threading.RLock()
        self.job: Job | None = None
        self.draft: Draft | None = None     # the draft in progress (or just finished, waiting for its league)
        self.auction: Auction | None = None  # the auction in progress (or just finished, waiting for its league)
        self.seen = time.time()

    def _p(self, local: Path, name: str) -> Path:
        return local if self.root is None else self.root / name

    @property
    def teams_file(self) -> Path:
        return self._p(TEAMS, "teams.json")

    @property
    def last(self) -> Path:
        return self._p(LAST, "last")

    @property
    def saved(self) -> Path:
        return self._p(SAVED, "saved")

    @property
    def careers(self) -> Path:
        return self._p(CAREERS, "careers")

    @property
    def auction_last(self) -> Path:
        return self._p(AUCTION_LAST, "auction_last.json")

    def busy(self) -> bool:
        return bool(self.job and self.job.status == "running")


LOCAL = Visitor("local")
VISITORS: dict[str, Visitor] = {}      # --public: cookie id -> visitor
VID = re.compile(r"[A-Za-z0-9_-]{16,40}")
VLOCK = threading.Lock()


def V() -> Visitor:
    """The visitor making this request."""
    return g.get("visitor") or LOCAL


def _own_host(host: str) -> bool:
    """Is this how someone reaches a server on their own computer or Wi-Fi: localhost, an IP address, or a name of
    the local network (no dot, or .local)? Anything else is another site's name pointed at this computer."""
    name = (urlsplit(f"//{host}").hostname or "").rstrip(".")
    try:
        ipaddress.ip_address(name)
        return True
    except ValueError:
        return bool(name) and ("." not in name or name.endswith((".localhost", ".local")))


def _foreign_request() -> str | None:
    """Why this request is refused, or None. Any web page can make the browser send requests here, and nothing but
    the browser's own headers tells them from the app's: a request that changes something must come from the app's
    own page. Programs (tests, curl) send neither header and are let through."""
    if not app.config.get("MULTI") and not _own_host(request.host):
        return "Open the simulator by localhost or this computer's address."
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return None
    site = request.headers.get("Sec-Fetch-Site")      # browsers send it over HTTPS and to localhost
    origin = request.headers.get("Origin")
    if site:
        own = site in ("same-origin", "none")
    else:                                             # plain HTTP on the Wi-Fi: the page's address must be ours
        own = origin is None or urlsplit(origin).netloc.lower() == request.host.lower()
    return None if own else "This request came from another website."


UNREADABLE = "Something in that request could not be read."
SURROGATE = re.compile("[\ud800-\udfff]")        # half a character: it cannot be written to a file


@app.errorhandler(TypeError)
@app.errorhandler(AttributeError)
@app.errorhandler(ValueError)
@app.errorhandler(KeyError)
def _unreadable(e):
    """A request with the wrong kind of value in it (a list for a name): said in words. The server's log has the rest."""
    if isinstance(e, HTTPException):
        return e
    traceback.print_exception(e)
    return jsonify(error=UNREADABLE), 400


@app.before_request
def _before():
    if why := _foreign_request():
        return jsonify(error=why), 403
    stats = request.path.startswith("/stats")       # the owner's page (usage.py): its own password, not the friends'
    pw = app.config.get("STATS_PASSWORD" if stats else "PASSWORD")
    if pw:                                 # one shared password (any user name), so strangers and bots stay out
        a = request.authorization
        if not a or not hmac.compare_digest(str(a.password or "").encode(), pw.encode()):
            realm = "Cricket simulator usage" if stats else "Cricket simulator"
            return Response("This page needs the owner's password (STATS_PASSWORD)." if stats else
                            "This cricket simulator needs the password you were given.", 401,
                            {"WWW-Authenticate": f'Basic realm="{realm}", charset="UTF-8"'})
    if request.method == "POST" and request.path.startswith("/api/") and request.data:
        d = request.get_json(force=True, silent=True)
        if not isinstance(d, dict) or SURROGATE.search(json.dumps(d, ensure_ascii=False)):
            return jsonify(error=UNREADABLE), 400
    if not app.config.get("MULTI"):
        g.visitor = LOCAL
        return None
    vid = request.cookies.get("vid") or ""
    if not VID.fullmatch(vid):
        vid = g.new_vid = secrets.token_urlsafe(18)
    with VLOCK:
        v = VISITORS.get(vid)
        if v is None:
            v = VISITORS[vid] = Visitor(vid, VISITORS_DIR / vid)
            if v.root.exists():            # back after a restart: keep the folder from being cleaned up
                os.utime(v.root)
    v.seen = time.time()
    g.visitor = v
    return None


@app.after_request
def _after(resp):
    if g.get("new_vid") and not resp.cache_control.public:       # never on a file that caches on the way may give to others
        resp.set_cookie("vid", g.new_vid, max_age=400 * 86400, httponly=True, samesite="Lax", secure=request.is_secure)
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "SAMEORIGIN"                 # no other site may show the game inside its own page
    resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return _gzip(resp)


# Compression. Nothing in front of the server compressed anything: the 3D view's first load was 10 MB as it lies on
# disk (three.js 2.2 MB of it, the body and kit models 4 MB), 5.7 MB gzipped. The page's files, the models and the
# JSON answers go gzipped to a browser that asks for it; pictures and the GPU textures (PNG, JPEG, KTX2) are
# compressed already and go as they are, as do partial (206) and small answers. A file's gzip is kept, by its ETag
# (its name, time and size), so it is made once; and a browser that has it gets "not modified" as before.
GZIP_TYPES = {"text/html", "text/css", "text/javascript", "application/javascript", "application/json",
              "application/wasm", "application/octet-stream", "image/svg+xml", "image/vnd.radiance"}
GZIP_MIN = 1024
GZIP_SKIP = (".ktx2",)                        # GPU textures, compressed already (served as octet-stream)
_GZ_CACHE: dict[str, bytes] = {}
_GZ_LOCK = threading.Lock()


def _gzip(resp):
    import gzip
    if (resp.status_code != 200 or resp.mimetype not in GZIP_TYPES or request.path.endswith(GZIP_SKIP) or "Content-Encoding" in resp.headers
            or "gzip" not in request.headers.get("Accept-Encoding", "").lower()):
        return resp
    resp.vary.add("Accept-Encoding")
    etag, weak = resp.get_etag()
    if etag and request.if_none_match.contains(etag + "-gz"):    # the browser has this file's gzip already
        resp.direct_passthrough = False
        resp.set_data(b"")
        resp.status_code = 304
        resp.set_etag(etag + "-gz", weak)
        for h in ("Content-Length", "Content-Type"):
            resp.headers.pop(h, None)
        return resp
    resp.direct_passthrough = False
    data = resp.get_data()
    if len(data) < GZIP_MIN:
        return resp
    key = f"{etag}|{len(data)}" if etag else None
    with _GZ_LOCK:
        gz = _GZ_CACHE.get(key) if key else None
    if gz is None:
        gz = gzip.compress(data, 6)
        if key:
            with _GZ_LOCK:
                if len(_GZ_CACHE) > 400:
                    _GZ_CACHE.clear()
                _GZ_CACHE[key] = gz
    if len(gz) >= len(data):
        return resp
    resp.set_data(gz)
    resp.headers["Content-Encoding"] = "gzip"
    if etag:
        resp.set_etag(etag + "-gz", weak)
    return resp


def _limit(kind: str) -> int | None:
    """--public: how many saved teams / runs / careers one visitor may keep (None: no limit)."""
    return (app.config.get("LIMITS") or {}).get(kind) if V().root is not None else None


def _running_jobs() -> list:
    jobs = [v.job for v in [LOCAL, *VISITORS.values()]] + [r.get("job") for r in ROOMS.values()]
    return [j for j in dict.fromkeys(j for j in jobs if j) if j.status == "running"]


def _capacity_error(*people: Visitor, room: dict | None = None) -> str | None:
    """--public: at most MAX_JOBS simulations at once (one process, so they share one CPU core), and one for each of
    these people, the two-player rooms they play in included (room: the one that is starting)."""
    if app.config.get("MULTI"):
        for v in people:
            if v and (v.busy() or any(r is not room and r.get("job") and r["job"].status == "running"
                                      and any(s["visitor"] is v for s in r["seats"]) for r in ROOMS.values())):
                return ("One of you has another simulation running. Finish or stop it first." if room else
                        "You are playing in a two-player room. Finish that first.")
    cap = app.config.get("MAX_JOBS")
    if cap and len(_running_jobs()) >= cap:
        return f"The server is busy ({cap} simulations are running). Try again in a minute."
    return None


def _cancel(job) -> None:
    if job and job.status == "running":
        job.cancel = True
        if job.controller:
            job.controller.cancel()
        for c in (job.controllers or {}).values():
            c.cancel()


IDLE_CANCEL = 15 * 60     # --public: stop a run nobody has looked at for this long (it would hold a job slot)
VISITOR_FORGET = 24 * 3600  # drop an idle visitor's in-memory draft / auction
ROOM_FORGET = 3 * 3600    # close a room neither player has opened for this long
KEEP_DAYS = 30            # delete a visitor's folder this long after their last visit


def _reaper() -> None:
    """--public housekeeping, once a minute: abandoned runs, idle visitors and rooms, old visitor folders."""
    while True:
        time.sleep(60)
        try:
            now = time.time()
            with LOCK:
                for code, r in list(ROOMS.items()):
                    seen = max(s["seen"] for s in r["seats"])
                    if now - seen > IDLE_CANCEL:
                        _cancel(r.get("job"))
                    if now - seen > ROOM_FORGET and not (r.get("job") and r["job"].status == "running"):
                        del ROOMS[code]
            with VLOCK:
                for vid, v in list(VISITORS.items()):
                    if now - v.seen > IDLE_CANCEL:
                        _cancel(v.job)
                    if now - v.seen > VISITOR_FORGET and not v.busy():
                        del VISITORS[vid]
                    elif v.root.exists() and now - v.seen < 3600:
                        os.utime(v.root)
                live = set(VISITORS)
            if VISITORS_DIR.exists():
                for d in VISITORS_DIR.iterdir():
                    if d.name not in live and now - d.stat().st_mtime > KEEP_DAYS * 86400:
                        shutil.rmtree(d, ignore_errors=True)
        except Exception:  # noqa: BLE001 - housekeeping must never stop
            traceback.print_exc()


# ------------------------------------------------------------------------------------------------ teams

PRESET = re.compile(r" (T20|ODI|Test) \d{4}$")     # a nation's preset side: "India Test 2025"


@lru_cache(maxsize=None)
def _default_teams(stamp: float) -> list[dict]:
    return json.loads(TEAMS_DEFAULT.read_text(encoding="utf-8"))


def default_teams() -> list[dict]:
    return _default_teams(TEAMS_DEFAULT.stat().st_mtime)


def team_format(name: str) -> str | None:
    """The format a preset side is for ("India Test 2025" -> "test"); None for a side with no format in its
    name (your own teams, franchises)."""
    m = PRESET.search(name)
    return m.group(1).lower() if m else None


def load_teams(v: Visitor | None = None) -> list[dict]:
    """A person's saved teams. The file starts as a copy of the default teams; default teams added to the
    program later (the Test sides) are added to it once. teams_seen.json beside it lists the defaults already
    offered, so a default the person deleted stays deleted."""
    v = v or V()
    with v.teams_lock:
        return _read_teams(v.teams_file)


def write_text(p: Path, text: str) -> None:
    """Write a file in full beside the old one, then swap it in: a failure (a full disk, a character that cannot be
    written, the program stopped) leaves the old file as it was."""
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(f".{p.name}-{secrets.token_hex(4)}.tmp")
    try:
        tmp.write_text(text, encoding="utf-8")
        _retry(lambda: tmp.replace(p))
    finally:
        tmp.unlink(missing_ok=True)


def _read_teams(p: Path) -> list[dict]:
    if not p.exists():                          # nothing of his own yet: no copy for every visitor of a public site
        return json.loads(TEAMS_DEFAULT.read_text(encoding="utf-8"))
    teams = json.loads(p.read_text(encoding="utf-8"))
    defaults = default_teams()
    seen_p = p.with_name("teams_seen.json")
    try:
        seen = set(json.loads(seen_p.read_text(encoding="utf-8")))
        first = False
    except (OSError, ValueError):
        seen, first = {t["name"] for t in teams}, True
    have = {t["name"] for t in teams}
    new = [t for t in defaults if t["name"] not in seen and t["name"] not in have]
    if new:                                     # after the last nation's side, before franchises and own teams
        at = max((i for i, t in enumerate(teams) if PRESET.search(t["name"])), default=len(teams) - 1) + 1
        teams[at:at] = new
        write_text(p, json.dumps(teams, indent=1, ensure_ascii=False))
    if new or first or any(t["name"] not in seen for t in defaults):
        write_text(seen_p, json.dumps(sorted(seen | {t["name"] for t in defaults}), indent=1, ensure_ascii=False))
    return teams


def save_teams(teams: list[dict]) -> None:
    p = V().teams_file
    seen_p = p.with_name("teams_seen.json")
    if not p.exists() and not seen_p.exists():  # the first of his own: the default teams have all been offered
        write_text(seen_p, json.dumps(sorted(t["name"] for t in default_teams()), indent=1, ensure_ascii=False))
    write_text(p, json.dumps(teams, indent=1, ensure_ascii=False))


@lru_cache(maxsize=None)
def home_grounds() -> dict:
    p = ROOT / "data" / "home_grounds.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def home_ground(entry, fmt: str, v: Visitor | None = None) -> str | None:
    """Primary home ground of a tournament side: a franchise's own ground (league presets), else its nation's
    (scripts/build_home_grounds.py): the historical team's nation, or the nation most of a saved team's players play
    for (at least 6). None (neutral venues) for mixed sides such as draft teams."""
    if isinstance(entry, dict):
        return home_grounds().get(fmt, {}).get(entry.get("nation"))
    saved = next((t for t in load_teams(v) if t["name"] == entry), None)
    if not saved:
        return None
    if saved.get("home_venue"):
        return saved["home_venue"]
    rows = ratings(fmt)["players"]
    nat = Counter((rows.get(p["id"]) or {}).get("team") for p in saved["players"])
    nat.pop(None, None)
    top = nat.most_common(1)
    return home_grounds().get(fmt, {}).get(top[0][0]) if top and top[0][1] >= 6 else None


def replay_code(d: dict) -> int | None:
    """The replay code (seed) of a request, None when it was left empty; a ValueError in words if it is no code."""
    s = str(d.get("seed") or "").strip()
    try:
        return int(s) if s else None
    except ValueError:
        raise ValueError("The replay code is a whole number, or empty for a new match each time.") from None


def team_spec(entry, fmt: str = "t20", squad_size: int | None = history.SQUAD_SIZE, years_mode: str = "blend",
              v: Visitor | None = None) -> dict:
    """A saved team (by name, from v's teams) or a historical team ({"nation", "y1", "y2"}; squad = the most-capped
    squad_size, None = everyone who played; years_mode "blend" | "only", see engine/periods.py)."""
    if isinstance(entry, dict):
        return history.historical_team(fmt, entry["nation"], int(entry["y1"]), int(entry["y2"]), size=squad_size,
                                       years_mode=years_mode)
    t = next((t for t in load_teams(v) if t["name"] == entry), None)
    if not t:
        raise ValueError(f"no saved team called {entry!r}")
    ids = [p["id"] for p in t["players"]]
    spec = {"name": t["name"], "squad" if len(ids) > 11 else "players": ids}
    for k in ("overseas", "max_overseas"):   # league presets (e.g. IPL: at most 4 overseas players in the XI)
        if t.get(k) is not None:
            spec[k] = t[k]
    return spec


def wrong_format(team: dict, fmt: str, teams: list[dict]) -> str | None:
    """Why a saved team cannot play this format, or None. A player with no record in the format is estimated
    from another he played (engine/stand_in.py: an IPL side plays an ODI or a Test), so only a player rated in no
    format stops it, and a nation's side named for another format ("India T20 2024" in a Test) when some of its
    players have no record in this one: that side has a side of its own for the format, named in the message."""
    rows = ratings(fmt)["players"]
    out = [p for p in team["players"] if p["id"] not in rows]
    other = team_format(team["name"]) not in (None, fmt)
    if not other:
        out = [p for p in out if not stand_in.source(fmt, p["id"])]
    if not out:
        return None
    out = [p["name"] for p in out]
    f = FMT_NAME[fmt]
    a = "an" if fmt == "odi" else "a"
    who = ", ".join(out[:3]) + (f" and {len(out) - 3} more" if len(out) > 3 else "")
    if not other:
        return (f"{team['name']} cannot play {a} {f} match: {len(out)} of its {len(team['players'])} players have "
                f"no record in any format ({who}). Rebuild it in Team builder.")
    nation = PRESET.sub("", team["name"])
    alt = next((t["name"] for t in teams if team_format(t["name"]) == fmt and PRESET.sub("", t["name"]) == nation),
               None)
    fix = f"Choose {alt} instead" if alt else f"Choose {a} {f} side"
    return (f"{team['name']} cannot play {a} {f} match: {len(out)} of its "
            f"{len(team['players'])} players have no {f} record ({who}). {fix}, or build one in Team builder.")


def estimated(team: dict, fmt: str) -> list[str]:
    """Names of a saved team's players whose ratings in fmt are estimated from another format."""
    return [p["name"] for p in team["players"] if stand_in.source(fmt, p["id"])]


def friendly_error(e: Exception) -> str:
    """What to tell the person when a run stops: the engine's own message for a problem with what was asked
    (a ValueError), else a plain line; the traceback goes under Technical details."""
    text = " ".join(str(e).split())
    if isinstance(e, (ValueError, FileNotFoundError)) and text:
        return text[0].upper() + text[1:] + ("" if text.endswith((".", "?", "!")) else ".")
    return ("Something went wrong inside the simulator, so this could not be finished. Nothing you saved is "
            "affected. Try again; if it happens again, the technical details below say where.")


def check_entries(entries: list, fmt: str, owners: list | None = None) -> str | None:
    """Error message for a list of team entries, or None. Historical entries need a nation that played then.
    owners: whose saved teams each entry is (two players: each seat's own; default: this visitor's)."""
    owners = owners or [V()] * len(entries)
    lo, hi = history.first_year(fmt), history.last_year(fmt)
    seen = set()
    for e in entries:
        if isinstance(e, dict):
            try:
                y1, y2 = int(e.get("y1")), int(e.get("y2"))
            except (TypeError, ValueError):
                return "Years must be numbers."
            if y1 > y2:
                return f"Start year {y1} is after end year {y2}."
            if y1 < lo or y2 > hi:
                return f"{FMT_NAME[fmt]} data covers {lo}-{hi}."
            if e.get("nation") not in dict(history.nations(fmt, y1, y2)):
                return f"{e.get('nation')} has too few {FMT_NAME[fmt]} players in {y1}-{y2}."
            key = history.team_name(e["nation"], y1, y2)
        else:
            mine = load_teams(owners[len(seen)])
            t = next((t for t in mine if t["name"] == e), None)
            if not t:
                return f"No saved team called {e!r}."
            if err := wrong_format(t, fmt, mine):
                return err
            key = e
        if key in seen:
            return f"{key} is picked twice."
        seen.add(key)
    return None


# ------------------------------------------------------------------------------------------------ reference data

@lru_cache(maxsize=None)
def competitions(fmt: str) -> list[dict]:
    base = ratings(fmt)["baselines"]
    out = []
    for comp, years in base.items():
        if comp.endswith("_mixed") or comp.endswith("_assoc"):
            continue
        ys = sorted(int(y) for y in years)
        out.append({"id": comp, "label": COMP_LABELS.get(comp, comp), "first": ys[0], "last": ys[-1]})
    order = list(COMP_LABELS)
    out.sort(key=lambda c: order.index(c["id"]) if c["id"] in order else 99)
    return out


@lru_cache(maxsize=None)
def venues(fmt: str) -> list[dict]:
    v = venue_table(fmt).get("venues", {})
    rows = [{"name": x["name"], "country": venue_host(x["name"]), "matches": x["matches"], "runs": x["runs"]}
            for x in v.values() if x["matches"] >= 5]
    return sorted(rows, key=lambda r: -r["matches"])


@lru_cache(maxsize=None)
def stadiums(fmt: str) -> dict:
    """One quick pick per host. Otherwise prefer this format's busiest ground."""
    picks = {"England": "Lord's", "Australia": "Melbourne Cricket Ground"}
    for f in (fmt, "t20", "odi", "test"):
        for row in venues(f):
            if row["country"]:
                picks.setdefault(row["country"], row["name"])
    picks.setdefault("Afghanistan", "Kabul International Cricket Stadium")
    return picks


def _role(r: dict) -> str:
    """Display role for the builder: WK / All-rounder / Pace / Spin / Batter."""
    bowl = r.get("bowl") or {}
    spec = (r.get("bowl_role") or "").startswith("spec") and bowl.get("balls", 0) >= 300
    if r.get("keeper"):
        return "WK"
    if spec and r.get("bat_role") in ("top", "middle"):
        return "All-rounder"
    if spec:
        return "Spin" if r.get("bowl_type") == "spin" else "Pace"
    return "Batter"


@lru_cache(maxsize=None)
def player_names() -> dict:
    """{player id: name} over every format's ratings."""
    return {pid: r["name"] for f in reversed(FMTS) for pid, r in ratings(f)["players"].items()}


@lru_cache(maxsize=None)
def players(fmt: str) -> list[dict]:
    from engine.data import basics
    keepers = set(basics(fmt).get("keepers", []))
    out = []
    for pid, r in ratings(fmt)["players"].items():
        b, w = r.get("bat") or {}, r.get("bowl") or {}
        if b.get("balls", 0) < 60 and w.get("balls", 0) < 60:
            continue
        years = [(c.get("first") or "")[:4] for c in (r.get("career") or {}).values() if c.get("first")]
        lasts = [(c.get("last") or "")[:4] for c in (r.get("career") or {}).values() if c.get("last")]
        rr = dict(r, keeper=pid in keepers)
        out.append({"id": pid, "name": r["name"], "full": r.get("full_name") or "", "team": r.get("team") or "", "role": _role(rr),
                    "kind": (r.get("bowl_kind") or "").replace("_", " "), "hand": r.get("bat_hand") or "",
                    "bat_balls": b.get("balls", 0), "bat_avg": (b.get("ref") or {}).get("avg"),
                    "bat_sr": (b.get("ref") or {}).get("sr"),
                    "bowl_balls": w.get("balls", 0), "econ": (w.get("ref") or {}).get("econ"),
                    "bowl_avg": (w.get("ref") or {}).get("avg"),
                    "first": min(years) if years else "", "last": max(lasts) if lasts else ""})
    return out


@lru_cache(maxsize=None)
def players_json(fmt: str) -> tuple[bytes, str]:
    """players() as the browser gets it, with an ETag: the ratings do not change while the server runs."""
    body = app.json.dumps(players(fmt)).encode("utf-8")
    return body, hashlib.sha256(body).hexdigest()[:20]


# ------------------------------------------------------------------------------------------------ two players: the rooms

LOCK = threading.Lock()
ROOMS: dict[str, dict] = {}   # code -> room


def _room_visitors(r: dict) -> list:
    """Everyone in the room (the seats, then the spectators): they all get the results."""
    return list(dict.fromkeys([s["visitor"] for s in r["seats"] if s["visitor"]] + list(r["spectators"].values())))


# ------------------------------------------------------------------------------------------------ where careers are kept

def _safe(name: str) -> str:
    return "".join(ch if ch.isalnum() or ch in "-_" else "-" for ch in str(name))[:60] or "x"


def _career_path(cid: str | None, v: Visitor | None = None) -> Path:
    root = (v or V()).careers
    d = root / _safe(cid or "")
    if d.parent != root:
        raise FileNotFoundError(cid)
    return d / "career.json"


def load_career(cid: str | None, v: Visitor | None = None) -> Career:
    d = json.loads(_career_path(cid, v).read_text(encoding="utf-8"))
    return TestCareer.from_json(d) if d.get("kind") == "test" else career_from_json(d)


def save_career(cid: str, c: Career, v: Visitor | None = None) -> None:
    p = _career_path(cid, v)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(c.to_json()), encoding="utf-8")
    tmp.replace(p)


def careers_list() -> list[dict]:
    out = []
    root = V().careers
    if root.exists():
        for d in root.iterdir():
            p = d / "career.json"
            if p.exists():
                c = json.loads(p.read_text(encoding="utf-8"))
                out.append({"id": d.name, "name": c["name"], "league": c["league_label"], "user": c["user"],
                            "kind": c.get("kind", "franchise"), "ipl": bool(c.get("ipl")),
                            "season": c["season_label"], "played": len(c["history"]), "phase": c["phase"],
                            "titles": sum(h["champion"] == c["user"] for h in c["history"]) if c["user"] else None,
                            "updated": p.stat().st_mtime})
    return sorted(out, key=lambda r: -r["updated"])


def career_count() -> int:
    """Careers of every kind: seasons of a league (career.json) and as one player (player.json)."""
    root = V().careers
    return sum(1 for d in root.iterdir() if any((d / n).exists() for n in ("career.json", "player.json"))) if root.exists() else 0


def career_running(cid: str | None, v: Visitor | None = None) -> bool:
    """Is a season of this career being played? It ends by saving the career it started with, so a change made
    meanwhile would be undone. Ask with LOCK held: api_run starts a season under it."""
    job = (v or V()).job
    return bool(job and job.status == "running" and job.career and job.career == _safe(cid or ""))


# ------------------------------------------------------------------------------------------------ where runs are kept

def _retry(fn, tries: int = 20) -> None:
    """fn(), again for about two seconds while Windows refuses because a file in the folder is being read."""
    for i in range(tries):
        try:
            return fn()
        except PermissionError:
            if i == tries - 1:
                raise
            time.sleep(0.1)


def replace_dir(dst: Path, write) -> None:
    """Replace the folder dst with what write(folder) makes: written in full beside it first, then swapped in, so
    that a failure leaves the old results as they were."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    tag = secrets.token_hex(4)
    new, old = (dst.with_name(f".{dst.name}-{tag}.{k}") for k in ("new", "old"))
    try:
        write(new)
        had = dst.exists()
        if had:
            _retry(lambda: dst.rename(old))
        try:
            _retry(lambda: new.rename(dst))
        except OSError:
            if had:
                _retry(lambda: old.rename(dst))
            raise
    finally:
        shutil.rmtree(new, ignore_errors=True)
    shutil.rmtree(old, ignore_errors=True)


def _run_dir(run: str | None) -> Path:
    """The last run, a saved one (by folder name) or a career's season ("career/<id>/<season>")."""
    v = V()
    if not run:
        return v.last
    if run.startswith("career/"):
        parts = run.split("/")
        d = v.careers / parts[1] / "seasons" / parts[-1] if len(parts) == 3 else None
        if not d or d.parent.parent.parent != v.careers or not (d / "summary.json").exists():
            abort(404)
        return d
    d = v.saved / run
    if d.parent != v.saved or not (d / "summary.json").exists():
        abort(404)
    return d


def _base_team(name: str) -> str:
    """A League Season side is named "<franchise> <season>": the franchise, for retention."""
    head, _, last = name.rpartition(" ")
    return head if head and any(ch.isdigit() for ch in last) else name


def _run_meta(d: Path) -> dict:
    """What the saved-runs list and retention need (cached in meta.json): mode, league / format, year, winner, the
    user's team, and every side's squad (an auction's or draft's squads; otherwise everyone who played)."""
    mp = d / "meta.json"
    if mp.exists():
        return json.loads(mp.read_text(encoding="utf-8"))
    s = json.loads((d / "summary.json").read_text(encoding="utf-8"))
    dr = s.get("draft") or {}
    mode = s.get("mode") or ("auction" if dr.get("auction") else "draft" if dr else s.get("kind"))
    squads: dict = {}
    if dr.get("board"):
        squads = {t: [p["id"] for p in ps] for t, ps in dr["board"].items()}
    else:
        for r in s.get("batting", []) + s.get("bowling", []):
            ids = squads.setdefault(_base_team(r["team"]), [])
            if r["id"] not in ids:
                ids.append(r["id"])
    meta = {"id": d.name, "name": d.name, "saved": time.strftime("%Y-%m-%d %H:%M", time.localtime(d.stat().st_mtime)),
            "mode": mode, "fmt": s.get("format"), "comp": s.get("competition"), "year": s.get("year"),
            "title": s.get("title"), "winner": s.get("winner") or s.get("result"), "user": dr.get("user"),
            "squads": squads}
    mp.write_text(json.dumps(meta), encoding="utf-8")
    return meta


def saved_runs() -> list[dict]:
    root = V().saved
    if not root.exists():
        return []
    out = []
    for d in root.iterdir():
        if (d / "summary.json").exists():
            m = _run_meta(d)
            out.append({k: v for k, v in m.items() if k != "squads"} | {"teams": sorted(m["squads"])})
    return sorted(out, key=lambda m: m["saved"], reverse=True)


def lan_addresses() -> list[str]:
    """This computer's IPv4 addresses on the local network (best guess, for the --lan message)."""
    found = []
    try:  # the address the OS would use to reach the outside; a UDP connect sends no packet
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1", 80))
            found.append(s.getsockname()[0])
    except OSError:
        pass
    try:
        found += socket.gethostbyname_ex(socket.gethostname())[2]
    except OSError:
        pass
    return [ip for ip in dict.fromkeys(found) if not ip.startswith("127.")]


__all__ = [n for n in dir() if not n.startswith("__")]      # everything, underscore names too: one program in several files
