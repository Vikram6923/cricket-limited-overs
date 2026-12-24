"""How much the hosted site is used (--public only): browsers, devices, countries and matches, kept in
results/usage.db, and the owner's page that shows them (/stats, with STATS_PASSWORD).

Visitors' folders are deleted 30 days after their last visit; this small database is not, so the totals last. It
holds no names, cookies or IP addresses: a browser is a hash of its cookie, and a network (an IP address, or an IPv6
/64) a keyed hash, enough to count different ones. The key is in results/usage.key: leave that file out of any copy
of the database you give away, because with it the addresses could be worked out by trying them all.

A browser is counted when the page's own script asks for the catalogue with its cookie, which most bots never do.
Nothing here may break the site: every call from it is guarded, and a failure is only printed.
"""
from __future__ import annotations

import functools
import hashlib
import html
import sqlite3
from contextlib import closing

from . import core
from .core import *  # noqa: F401,F403
from flask import redirect

app.config.update(USAGE_DB=None, STATS_PASSWORD=None)      # the database's path (None: nothing is recorded)

SCHEMA = """
create table if not exists visitors(id text primary key, first text not null, last text not null, device text,
    os text, browser text, country text, mine integer not null default 0);
create table if not exists visits(day text not null, visitor text not null, network text not null,
    primary key(day, visitor, network));
create table if not exists runs(id integer primary key, started real not null, finished real, visitor text not null,
    guest text, mode text, fmt text, status text not null, planned integer, matches integer not null default 0,
    captained integer not null default 0);
create table if not exists meta(key text primary key, value text);
"""
BOT = re.compile(r"bot\b|crawl|spider|slurp|preview|headless|monitor|curl|wget|python|scrapy|http-?client", re.I)
_SEEN: set = set()             # today's visits already written (most requests then cost nothing)
_KEYS: dict[str, bytes] = {}


def _guarded(fn):
    """The site goes on if the counting fails; with no database (not --public) nothing is counted."""
    @functools.wraps(fn)
    def call(*a, **kw):
        if not app.config["USAGE_DB"]:
            return None
        try:
            return fn(*a, **kw)
        except Exception:  # noqa: BLE001
            traceback.print_exc()
            return None
    return call


def _connect() -> sqlite3.Connection:
    con = sqlite3.connect(app.config["USAGE_DB"], timeout=5)
    con.row_factory = sqlite3.Row
    return con


def _day(t: float | None = None) -> str:
    return time.strftime("%Y-%m-%d", time.gmtime(t))


def _visitor_id(vid: str) -> str:
    return hashlib.sha256(vid.encode()).hexdigest()[:24]       # the cookie itself would open the visitor's runs


def _key() -> bytes:
    p = Path(app.config["USAGE_DB"]).with_suffix(".key")
    if str(p) not in _KEYS:
        try:
            with open(os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
                f.write(secrets.token_bytes(32))
        except FileExistsError:
            pass
        _KEYS[str(p)] = p.read_bytes()
    return _KEYS[str(p)]


def _network(ip: str | None) -> str:
    try:
        a = ipaddress.ip_address((ip or "").strip())
    except ValueError:
        return ""
    if a.version == 6:                         # one home has a whole /64, and its devices change address in it
        a = a.ipv4_mapped or ipaddress.ip_network((a, 64), strict=False).network_address
    return hmac.new(_key(), a.packed, hashlib.sha256).hexdigest()[:24]


def device(ua: str) -> tuple[str, str, str]:
    """(device, system, browser) from a User-Agent. An iPad asks for desktop pages, so it counts as a Mac."""
    first = lambda pairs: next((name for mark, name in pairs if mark in ua), "Other")
    system = first((("iPhone", "iOS"), ("iPad", "iOS"), ("Android", "Android"), ("Windows", "Windows"),
                    ("CrOS", "ChromeOS"), ("Mac OS X", "macOS"), ("Linux", "Linux")))
    browser = first((("Edg", "Edge"), ("OPR/", "Opera"), ("SamsungBrowser", "Samsung Internet"),
                     ("Firefox", "Firefox"), ("FxiOS", "Firefox"), ("CriOS", "Chrome"), ("Chrome", "Chrome"),
                     ("Safari", "Safari")))
    kind = "Tablet" if "iPad" in ua or "Android" in ua and "Mobile" not in ua else \
        "Phone" if "Mobile" in ua or "iPhone" in ua else "Computer"
    return kind, system, browser


# ------------------------------------------------------------------------------------------------ recording

@app.before_request
def _count_visit():
    if request.path == "/api/meta" and not g.get("new_vid") and V().root is not None:
        _visit()


@_guarded
def _visit() -> None:
    ua = request.headers.get("User-Agent", "")
    if not ua or BOT.search(ua):
        return
    cc = request.headers.get("CF-IPCountry", "")
    cc = cc if re.fullmatch(r"[A-Z]{2}", cc) and cc != "XX" else None         # XX: unknown (T1, Tor: no country)
    net = _network(request.headers.get("CF-Connecting-IP") or request.remote_addr)
    row = (_day(), _visitor_id(V().id), net, *device(ua), cc)
    seen = (app.config["USAGE_DB"], *row)
    if seen in _SEEN:
        return
    day, who, net, kind, system, browser, cc = row
    with closing(_connect()) as con, con:
        con.execute("insert into visitors(id, first, last, device, os, browser, country) values(?,?,?,?,?,?,?) "
                    "on conflict(id) do update set last=excluded.last, device=excluded.device, os=excluded.os, "
                    "browser=excluded.browser, country=coalesce(excluded.country, country)",
                    (who, day, day, kind, system, browser, cc))
        con.execute("insert or ignore into visits values(?,?,?)", (day, who, net))
    if any(s[1] != day for s in list(_SEEN)[:1]) or len(_SEEN) > 20000:
        _SEEN.clear()
    _SEEN.add(seen)


@_guarded
def run_started(job, params: dict, v: Visitor) -> None:
    if v.root is None:
        return
    guest = job.room["seats"][1]["visitor"] if job.room else None
    with closing(_connect()) as con, con:
        job.usage = con.execute(
            "insert into runs(started, visitor, guest, mode, fmt, status, planned) values(?,?,?,?,?,'running',?)",
            (job.started, _visitor_id(v.id), guest and _visitor_id(guest.id), params.get("mode"), params.get("fmt"),
             job.total)).lastrowid


@_guarded
def run_finished(job) -> None:
    """Counts the matches that were played to the end, also in a run stopped halfway."""
    if job.usage is not None:
        with closing(_connect()) as con, con:
            con.execute("update runs set finished=?, status=?, matches=?, captained=? where id=?",
                        (job.finished, job.status, job.done, job.captained, job.usage))


# ------------------------------------------------------------------------------------------------ starting

def start(db: Path, password: str | None) -> None:
    """--public: count from now on in db. The first time, what is still in the visitors' folders goes in too."""
    app.config["STATS_PASSWORD"] = password or None
    try:
        db.parent.mkdir(parents=True, exist_ok=True)
        app.config["USAGE_DB"] = str(db)
        with closing(_connect()) as con, con:
            con.executescript(SCHEMA)
            con.execute("update runs set status='interrupted' where status='running'")     # the server stopped
            fresh = not con.execute("select 1 from meta where key='imported'").fetchone()
    except (sqlite3.Error, OSError):
        traceback.print_exc()
        app.config["USAGE_DB"] = None
        return
    if fresh:
        threading.Thread(target=import_saved, args=(core.VISITORS_DIR, time.time()), daemon=True).start()


@_guarded
def import_saved(folder: Path, before: float) -> None:
    """Visitors and runs from before the counting began, from the visitors' folders. A run is there more than once
    (the last run, a saved copy, a career's season, the other player's copy): it counts once. It is not known which
    device they used, nor what was played and then overwritten."""
    runs, days = {}, {}
    for root in [d for d in folder.iterdir() if d.is_dir()] if folder.exists() else []:
        who = _visitor_id(root.name)
        days.setdefault(who, set()).add(_day(min(root.stat().st_mtime, before)))
        for f in root.rglob("summary.json"):
            if any(p.startswith(".") for p in f.relative_to(root).parts):      # half-written (replace_dir)
                continue
            try:
                t, s = f.stat().st_mtime, json.loads(f.read_text(encoding="utf-8"))
                if t >= before:                                                # played since: counted as it was played
                    continue
                key = json.dumps([s.get("seed"), s.get("title"), s.get("fixtures")], sort_keys=True)
                if key not in runs:
                    cards = [json.loads(m.read_text(encoding="utf-8")) for m in (f.parent / "matches").glob("*.json")]
                    called = sum(any((c.get("captaincy") or {}).values()) for c in cards)
                    runs[key] = [t, who, None, s.get("mode") or s.get("kind"), s.get("format"), len(cards), called]
                elif runs[key][1] != who and runs[key][3] == "mp":
                    runs[key][2] = runs[key][2] or who
                runs[key][0] = min(runs[key][0], t)
                days[who].add(_day(t))
            except (OSError, ValueError):      # deleted or replaced while it was read
                continue
    with closing(_connect()) as con, con:
        for who, ds in days.items():
            con.execute("insert into visitors(id, first, last) values(?,?,?) on conflict(id) do update set "
                        "first=min(first, excluded.first)", (who, min(ds), max(ds)))
            con.executemany("insert or ignore into visits values(?,?,'')", [(d, who) for d in ds])
        con.executemany("insert into runs(started, finished, visitor, guest, mode, fmt, status, planned, matches, "
                        "captained) values(?,?,?,?,?,?,'done',?,?,?)",
                        [(t, t, a, b, mode, fmt, n, n, c) for t, a, b, mode, fmt, n, c in runs.values()])
        con.execute("insert or replace into meta values('imported', ?)", (_day(before) if days else "",))


# ------------------------------------------------------------------------------------------------ the owner's page

MODES = {"series": "Match / Series", "tournament": "Tournament", "league": "League Season", "draft": "Fantasy Draft",
         "auction": "Auction", "career": "Career", "mp": "Two players", "wtc": "World Test Championship",
         "domestic": "Domestic tournament", "firstclass": "First-class season"}


def usage_totals(everyone: bool = False) -> dict:
    """The numbers of the page. everyone=False leaves out the browsers the owner marked as their own (a two-player
    match counts if either player is someone else)."""
    ours = "1" if everyone else "v.mine=0"
    run = "from runs r left join visitors v on v.id=r.visitor left join visitors w on w.id=r.guest where " + (
        "1" if everyone else "(coalesce(v.mine,0)=0 or r.guest is not null and coalesce(w.mine,0)=0)")
    with closing(_connect()) as con:
        one = lambda q: con.execute(q).fetchone()[0] or 0
        many = lambda q: [tuple(r) for r in con.execute(q)]
        group = lambda col: many(f"select coalesce({col},'Not known'), count(*) n from visitors v where {ours} "
                                 "group by 1 order by n desc, 1")
        seen = f"from visits s join visitors v on v.id=s.visitor where {ours}"
        days = {d: [n, 0] for d, n in many(f"select s.day, count(distinct s.visitor) {seen} group by 1")}
        for d, n in many(f"select date(r.started,'unixepoch'), sum(r.matches) {run} group by 1"):
            days.setdefault(d, [0, 0])[1] = n
        return {
            "since": one("select min(first) from visitors") or _day(),
            "imported": one("select value from meta where key='imported'") or None,
            "browsers": one(f"select count(*) from visitors v where {ours}"),
            "returning": one(f"select count(*) from (select 1 {seen} group by s.visitor having count(distinct s.day)>1)"),
            "networks": one(f"select count(distinct s.network) {seen} and s.network<>''"),
            "matches": one(f"select sum(r.matches) {run}"), "captained": one(f"select sum(r.captained) {run}"),
            "two_player": one(f"select sum(r.matches) {run} and r.mode='mp'"),
            "countries": group("country"), "devices": group("device"), "systems": group("os"),
            "browser_names": group("browser"),
            "modes": [(MODES.get(m, m or "Not known"), n) for m, n in
                      many(f"select r.mode, sum(r.matches) n {run} group by 1 having n>0 order by n desc")],
            "days": sorted(([d, *n] for d, n in days.items()), reverse=True)[:30],
            "mine": one("select count(*) from visitors where mine=1"),
        }


def _table(title: str, heads: tuple, rows: list, attr: str = "") -> str:
    e = html.escape
    body = "".join("<tr>" + "".join(f"<td{attr if i == 0 else ' class=n'}>{e(f'{c:,}' if isinstance(c, int) else str(c))}</td>"
                                    for i, c in enumerate(r)) + "</tr>" for r in rows)
    return (f"<section><h2>{e(title)}</h2><table><tr>"
            + "".join(f"<th{'' if i == 0 else ' class=n'}>{e(h)}</th>" for i, h in enumerate(heads))
            + f"</tr>{body or f'<tr><td colspan={len(heads)}>Nothing yet</td></tr>'}</table></section>")


PAGE = """<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Site usage</title>
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<style>
body{margin:0 auto;max-width:960px;padding:28px 18px;background:#060a12;color:#e8eefb;font:15px/1.55 system-ui,sans-serif}
h1{font-size:1.5rem;margin:0 0 8px}h2{font-size:1rem;margin:0 0 6px}p{margin:0 0 14px;max-width:70ch}
.lead{font-size:1.15rem}.quiet{color:#9fb0cf}.grid{display:grid;gap:26px;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));margin:26px 0}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:6px 4px;border-bottom:1px solid #1f2c45}
th{color:#9fb0cf;font-weight:500}.n{text-align:right;font-variant-numeric:tabular-nums}
a{color:#2ee88a}button{font:inherit;color:#04130b;background:#2ee88a;border:0;border-radius:8px;padding:9px 14px;cursor:pointer}
button:focus-visible,a:focus-visible{outline:2px solid #fff;outline-offset:2px}
</style></head><body>%s
<script>const n=new Intl.DisplayNames(['en'],{type:'region'});
document.querySelectorAll('[data-cc]').forEach(e=>{if(/^[A-Z]{2}$/.test(e.textContent))e.textContent=n.of(e.textContent)})</script>
</body></html>"""


def _count(n: int, one: str, many: str | None = None) -> str:
    return f"{n:,} {one if n == 1 else many or one + 's'}"


@app.get("/stats")
def stats_page():
    if not app.config["USAGE_DB"] or not app.config["STATS_PASSWORD"]:
        abort(404)
    everyone = request.args.get("all") == "1"
    t = usage_totals(everyone)
    with closing(_connect()) as con:
        r = con.execute("select mine from visitors where id=?", (_visitor_id(V().id),)).fetchone()
    mine = bool(r and r["mine"])
    known = [c for c in t["countries"] if c[0] != "Not known"]
    where = f" in {_count(len(known), 'country', 'countries')}" if known else ""
    old = (f" Visits and matches from before {t['imported']} come from the files that were still on the server: "
           "there were more, and their devices are not known.") if t["imported"] else ""
    body = f"""<h1>Site usage</h1>
<p class="lead">Used from {_count(t['browsers'], 'browser')}{where} since {t['since']}.
{_count(t['matches'], 'match', 'matches')} simulated, {t['captained']:,} of them captained by a person.</p>
<p class="quiet">{'Your own browsers are included.' if everyone else f"Left out: {_count(t['mine'], 'browser')} marked as yours."}
<a href="/stats{'' if everyone else '?all=1'}">{'Leave mine out' if everyone else 'Include mine'}</a></p>
<form method="post" action="/stats/mine"><input type="hidden" name="mine" value="{0 if mine else 1}">
<button>{'Count this browser again' if mine else 'This browser is mine: leave it out'}</button></form>
<div class="grid">
{_table('People', ('', 'Count'), [('Browsers', t['browsers']), ('Came back on another day', t['returning']),
                                  ('Networks (different IP addresses)', t['networks'])])}
{_table('Matches', ('', 'Count'), [('Simulated', t['matches']), ('Captained by a person', t['captained']),
                                   ('Between two people', t['two_player'])])}
{_table('Countries', ('Country', 'Browsers'), t['countries'], ' data-cc')}
{_table('Devices', ('Device', 'Browsers'), t['devices'])}
{_table('Systems', ('System', 'Browsers'), t['systems'])}
{_table('Browsers', ('Browser', 'Count'), t['browser_names'])}
{_table('Matches by mode', ('Mode', 'Matches'), t['modes'])}
{_table('Last 30 active days', ('Day (UTC)', 'Browsers', 'Matches'), t['days'])}
</div>
<p class="quiet">One person with a phone and a laptop is two browsers. Many phones can share one IP address, and one
phone can have several, so networks are not people either. A league season is dozens of simulated matches.{old}</p>"""
    resp = Response(PAGE.replace("%s", body, 1), mimetype="text/html")
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.post("/stats/mine")
def stats_mine():
    if not app.config["USAGE_DB"] or not app.config["STATS_PASSWORD"]:
        abort(404)
    day = _day()
    with closing(_connect()) as con, con:
        con.execute("insert into visitors(id, first, last, mine) values(?,?,?,?) on conflict(id) do update set "
                    "mine=excluded.mine", (_visitor_id(V().id), day, day, int(request.form.get("mine") == "1")))
    return redirect("/stats", 303)
