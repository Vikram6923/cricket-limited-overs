"""The background job that plays a run (a match, series, tournament, season, career season ...) and the routes
every mode uses: the page itself, the catalogue, saved teams, starting a run, its status and its questions."""
from __future__ import annotations

import zlib
from html import escape
from posixpath import normpath

from .core import *  # noqa: F401,F403
from . import usage
from engine.conditions import SURFACES, prepared_pitch, venue_key
from engine.boundaries import PROFILES
from engine.season_book import SeasonBook
from engine.one_player import OnePlayer
from engine import growth

# ------------------------------------------------------------------------------------------------ job

class Stopped(Exception):
    pass


class Job:
    def __init__(self, title: str, total: int):
        self.title, self.total, self.done = title, total, 0
        self.status, self.error = "running", None
        self.detail: str | None = None          # the traceback of an error (shown under Technical details)
        self.started, self.finished = time.time(), None
        self.cancel = False
        self.controller: WaitingController | None = None   # manual captaincy: the side the person captains
        self.controllers: dict | None = None    # two players: team name -> WaitingController (see ROOMS)
        self.winners: list = []                 # winner of each finished match (None: tie / no result)
        self.room: dict | None = None           # two players: the room the match belongs to
        self.career: str | None = None          # a career's season: the career's folder name (career_running)
        self.player_career: str | None = None   # a career as one player: its folder name (server/player_career.py)
        self.usage: int | None = None           # --public: its row in the usage database (usage.py)
        self.called = False                     # a person has made a decision in the match being played ...
        self.captained = 0                      # ... and in how many of the finished ones

    def answer(self, c: WaitingController, p: dict) -> bool:
        """A person's answer {id, choice, auto, skip} to controller c's open question."""
        q = c.pending
        if q and q.get("kind") != "result" and not p.get("skip"):     # not "next match" or "simulate the rest"
            self.called = True
        return c.answer(int(p.get("id") or 0), p.get("choice"), p.get("auto"), p.get("skip"))

    def to_dict(self) -> dict:
        d = {"status": self.status, "title": self.title, "done": self.done, "total": self.total,
             "elapsed": round((self.finished or time.time()) - self.started, 1), "error": self.error,
             "detail": self.detail}
        if self.player_career:
            d["player_career"] = self.player_career
        c = self.controller
        if c:
            d["captain"] = {"team": c.team, "manual": sorted(c.manual_kinds), "pending": c.pending,
                            "skip": (c.skip or {}).get("scope")}
            if not c.captains:                 # one man of the side, not its captain (engine/one_player.py)
                d["captain"]["player"] = {"id": c.player, "name": c.name or player_names().get(c.player, c.player),
                                          "leads": bool(getattr(c, "leads", False))}
            if self.status == "done":
                d["captain"]["last"] = c.last_balls
        return d




def _augment(res: dict) -> None:
    """Links the UI needs: match numbers for each player's fifties, hundreds, five-fors, top score and best figures;
    player-of-the-match counts; fielding merged into the batting rows."""
    fifties, hundreds, fives = {}, {}, {}
    hs, best, pom = {}, {}, {}
    for c in res["matches"]:
        n = c["match_no"]
        man = c.get("player_of_match") or {}
        if man.get("id"):
            p = man["id"], man.get("team")
            pom[p] = pom.get(p, 0) + 1
        for inn in c["innings"]:
            for b in inn["batting"]:
                if not b["batted"]:
                    continue
                k = (b["id"], inn["team"])
                x = {"n": n, "runs": b["runs"], "balls": b["balls"], "no": not b["out"], "opp": inn["bowling_team"]}
                if b["runs"] >= 100:
                    hundreds.setdefault(k, []).append(x)
                elif b["runs"] >= 50:
                    fifties.setdefault(k, []).append(x)
                if k not in hs or (b["runs"], not b["out"]) > (hs[k]["runs"], hs[k]["no"]):
                    hs[k] = x
            for w in inn["bowling"]:
                k = (w["id"], inn["bowling_team"])
                x = {"n": n, "wkts": w["wickets"], "runs": w["runs"], "overs": w["overs"], "opp": inn["team"]}
                if w["wickets"] >= 5:
                    fives.setdefault(k, []).append(x)
                if k not in best or (w["wickets"], -w["runs"]) > (best[k]["wkts"], -best[k]["runs"]):
                    best[k] = x
    field = {(f["id"], f["team"]): f for f in res.get("fielding", [])}
    for r in res["batting"]:
        k = (r["id"], r["team"])
        r["fifty_list"], r["hundred_list"] = fifties.get(k, []), hundreds.get(k, [])
        r["hs_match"] = hs.get(k, {}).get("n")
        r["pom"] = pom.get(k, 0)
        f = field.get(k, {})
        r["catches"], r["stumpings"] = f.get("catches", 0), f.get("stumpings", 0)
    for r in res["bowling"]:
        k = (r["id"], r["team"])
        r["five_list"] = fives.get(k, [])
        r["best_match"] = best.get(k, {}).get("n")
    for f in res["fixtures"]:
        f["winner"] = next((c["result"].get("winner") for c in res["matches"] if c["match_no"] == f["match_no"]), None)


def league_test_grounds(league: str, teams: list[dict], specs: list[dict]) -> dict:
    """A league season played as Tests: every side is of the league's country, so a side whose own ground is a
    Test ground plays its home Tests there and the others go round that country's Test grounds
    (engine/test_tournament.py). The caller turns off the home edge: both sides are at home. Returns the grounds."""
    known = venue_table("test")["venues"]
    for sp in specs:
        sp["nation"] = LEAGUES[league].home
    return {t["name"]: t["home_venue"] for t in teams if venue_key(t.get("home_venue")) in known}


def _run(job: Job, params: dict, v: Visitor) -> None:
    """The run in a background thread, for visitor v (two players: the host). The results go to v's last run
    (two players: to everyone in the room)."""
    usage.run_started(job, params, v)
    try:
        def on_match(card):
            job.done += 1
            job.captained += job.called
            job.called = False
            job.winners.append(card["result"].get("winner"))
            if book:
                book.add(card)
            if job.cancel:
                raise Stopped()
        fmt, comp, year = params["fmt"], params.get("comp"), int(params["year"])
        seed = replay_code(params)
        if seed is None:
            seed = random.randrange(1 << 30)
        venues_ = params.get("venues") or None
        rain_ = bool(params.get("rain"))
        size = history.SQUAD_SIZE          # Classic modes: most-capped N of the period ("" = everyone)
        if "squad_size" in params:
            size = int(params["squad_size"]) if params["squad_size"] else None
        ym = params.get("years_mode") if params.get("years_mode") in ("blend", "only") else "blend"
        control = {job.controller.team: job.controller} if job.controller else None   # a side the user captains
        if job.controllers:                    # two players, each captaining a side
            control = dict(job.controllers)
        # a captained run keeps the players' numbers so far, for the live screen; one match has none to keep
        book = SeasonBook(params["mode"]) if control and job.total > 1 else None
        for ctl in (control or {}).values():
            ctl.book = book
        skill = AllBut(params.get("opponents") or "expert", job.controller.team) if job.controller else None
        mine = params.get("mine")              # a player he made, in the squad of his side (created_player)

        def team_spec(*args):                  # noqa: F811 - the side's squad, with him in it
            return with_mine(core_team_spec(*args), mine, job)
        test_kw = test_options(params) if fmt == "test" else {}   # every Test's length and ball (a Test competition)
        surface = str(params.get("surface") or "")
        if surface in SURFACES:
            test_kw["pitch"] = prepared_pitch(surface)
        if params["mode"] == "league":
            s = league_season(params["league"], params.get("season"))
            specs = [{"name": t["name"], "squad": t["players"], "overseas": t["overseas"],
                      "max_overseas": t["max_overseas"]} for t in s["teams"]]
            specs = [with_mine(sp, mine, job) for sp in specs]
            homes = {t["name"]: t["home_venue"] for t in s["teams"] if t.get("home_venue")}
            if fmt == "test":
                homes, test_kw = league_test_grounds(params["league"], s["teams"], specs), {**test_kw, "use_home": False}
            res = play_tournament(specs, fmt=fmt, comp=comp, year=s["year"], rounds=2, knockout="ipl",
                                  venues=venues_, home_venues=homes, seed=seed, rain=rain_, on_match=on_match,
                                  control=control, skill=skill, match_kw=test_kw)
        elif params["mode"] == "domestic":
            s = domestic.season(params.get("cup") or "sma", params.get("season"))
            res = play_tournament(**domestic.tournament_args(s), seed=seed, rain=rain_, on_match=on_match,
                                  control=control, skill=skill)
            res["domestic"] = {"cup": s["comp"], "label": s["label"], "season": s["season"], "squads": s["squads"],
                               "real": s["real"]}
        elif params["mode"] == "firstclass":    # a County Championship, Sheffield or Plunket Shield season
            s = first_class.season(params.get("cup") or "cch", params.get("season"))
            res = play_first_class(s, seed=seed, on_match=on_match, control=control, skill=skill)
        elif params["mode"] == "draft":
            groups = int(params.get("groups") or 1)
            dr = v.draft
            res = play_tournament(dr.team_specs(), fmt=fmt, comp=comp, year=year,
                                  rounds=int(params.get("rounds") or 1), groups=groups if groups > 1 else None,
                                  knockout=params.get("knockout") or "semis", venues=venues_, seed=seed, rain=rain_,
                                  on_match=on_match, control=control, skill=skill, match_kw=test_kw)
            res["draft"] = {"teams": dr.teams, "user": dr.user,
                            "board": dr.state()["board"], "years": [dr.y1, dr.y2]}
        elif params["mode"] == "auction":
            a = v.auction
            if a.comp:                         # a real season: its conditions, home grounds and IPL playoffs
                res = play_tournament(a.team_specs(), fmt="t20", comp=a.comp, year=a.year, rounds=2, knockout="ipl",
                                      home_venues={t: h for t, h in a.homes.items() if h}, seed=seed, rain=rain_,
                                      on_match=on_match, control=control, skill=skill)
            else:
                res = play_tournament(a.team_specs(), fmt=fmt, comp=comp, year=year,
                                      rounds=int(params.get("rounds") or 1), knockout=params.get("knockout") or "semis",
                                      venues=venues_, seed=seed, rain=rain_, on_match=on_match, control=control, skill=skill,
                                      match_kw=test_kw)
            sm = a.summary()
            res["draft"] = {"teams": sm["teams"], "user": sm["user"], "board": sm["board"], "auction": True,
                            "purse": sm["purse"]}
        elif params["mode"] == "career":
            car = load_career(params["career"], v)
            if book:
                book.career = car.stats
            res = play_tournament(car.specs(), **car.play_args(), rain=rain_, on_match=on_match, control=control,
                                  skill=skill)
            res["career"] = {"id": params["career"], "name": car.name, "season": car.season_label}
        elif params["mode"] == "mp" and len(params.get("specs") or []) > 2:   # two players + computer teams
            res = play_tournament(params["specs"], fmt=fmt, comp=comp, year=year, rounds=int(params.get("rounds") or 1),
                                  knockout=params["knockout"], venues=venues_, home_venues=params.get("homes") or None,
                                  seed=seed, rain=rain_, on_match=on_match, control=control, match_kw=test_kw)
            res["draft"] = params["draft_info"]
        elif params["mode"] == "mp" and fmt == "test":   # two players: a Test or a Test series, every Test played
            a, b = params["specs"]
            where = params.get("host") or "neutral"
            host = "neutral" if where == "neutral" else (nation_of(b) or "neutral") if where == "away" else None
            res = play_test_series(a, b, n=int(params.get("series") or 1), comp=comp, year=year, venues=venues_,
                                   seed=seed, on_match=on_match, host=host, control=control,
                                   best_of=bool(params.get("best_of")), **test_kw)
            if params.get("draft_info"):       # drafted or bought squads
                res["draft"] = params["draft_info"]
        elif params["mode"] == "mp":           # a single match or a best-of series between the two players
            a, b = params["specs"]
            res = play_series(a, b, n=int(params.get("series") or 1), best_of=True,
                              fmt=fmt, comp=comp, year=year, venues=venues_, seed=seed, rain=rain_, on_match=on_match,
                              control=control, **test_kw)
            if params.get("draft_info"):
                res["draft"] = params["draft_info"]
        elif params["mode"] == "series" and fmt == "test":
            # a Test series: its host (the first side's country, the second's, or nobody's), that country's
            # grounds in rotation unless grounds were ticked, its weather and the home edge
            t1, t2 = (team_spec(params[k], fmt, size, ym, v) for k in ("team1", "team2"))
            where = params.get("host") or "home"
            host = "neutral" if where == "neutral" else (nation_of(t2) or "neutral") if where == "away" else None
            # a person may captain one side (engine/test_control.py); the other is the fitted captain, or a
            # weaker one (engine/test_captain.py Loose)
            res = play_test_series(t1, t2, n=int(params["matches"]), comp=comp, year=year, venues=venues_, seed=seed,
                                   on_match=on_match, host=host, control=control, skill=skill,
                                   **test_kw)
        elif params["mode"] == "wtc":          # the World Test Championship: home and away series, then a final
            specs = [team_spec(t, fmt, size, ym, v) for t in params["teams"]]
            res = play_wtc(specs, comp=comp, year=year, tests=int(params.get("tests") or 2), seed=seed,
                           on_match=on_match, control=control, skill=skill,
                           home_series=params.get("home_series") or None, **test_kw)
        elif params["mode"] == "series":
            res = play_series(team_spec(params["team1"], fmt, size, ym, v), team_spec(params["team2"], fmt, size, ym, v),
                              n=int(params["matches"]),
                              fmt=fmt, comp=comp, year=year, venues=venues_, seed=seed, rain=rain_, on_match=on_match,
                              control=control, skill=skill, **test_kw)
        else:
            groups = int(params.get("groups") or 1)
            specs = [team_spec(t, fmt, size, ym, v) for t in params["teams"]]
            # a Test side's home Tests go round its country's grounds (engine/test_tournament.py), not to one
            homes = {} if fmt == "test" else {sp["name"]: h for t, sp in zip(params["teams"], specs)
                                              if (h := home_ground(t, fmt, v))}
            res = play_tournament(specs, fmt=fmt, comp=comp, year=year,
                                  rounds=int(params.get("rounds") or 1), groups=groups if groups > 1 else None,
                                  knockout=params.get("knockout") or "semis", venues=venues_, home_venues=homes,
                                  seed=seed, rain=rain_, on_match=on_match, control=control, skill=skill,
                                  match_kw=test_kw)
        res["title"] = job.title
        res["mode"] = params["mode"]
        res["run_id"] = secrets.token_hex(6)      # so that "Save this run" saves this one (server/saved.py)
        if job.controller:                     # how the person's calls compared with the computer's
            res["captaincy"] = season_report(res["matches"], job.controller.team)
            if res["captaincy"]:
                res["captaincy"]["opponents"] = params.get("opponents") or "expert"
        if job.controllers:                    # each player's calls against the computer's
            res["captaincy_by"] = {t: season_report(res["matches"], t) for t in job.controllers}
            for r in res["captaincy_by"].values():
                if r:
                    r["opponents"] = "the other player"
            from .rooms import _mp_record       # rooms.py builds on this file
            _mp_record(job, res)
        _augment(res)
        if job.cancel:                         # stopped (or abandoned) after the last match: keep the last run
            raise Stopped()
        dests = [v] if job.room is None else _room_visitors(job.room)
        for i, dv in enumerate(dests):         # two players: everyone in the room sees these results
            if i == 0:
                replace_dir(dv.last, lambda d: save(res, d))
            else:
                replace_dir(dv.last, lambda d: shutil.copytree(dests[0].last, d))
        if params["mode"] == "career":           # into the career: its season folder, history and statistics
            label = _safe(car.season_label)
            d = v.careers / params["career"] / "seasons" / label
            replace_dir(d, lambda new: shutil.copytree(v.last, new))
            car.record(res, run=f"career/{params['career']}/{label}")
            ipl = getattr(car, "ipl", None) and car.ipl_label()
            if ipl:                              # the IPL alongside a state career: auction and season, unwatched
                def bg_match(card):
                    if job.cancel:
                        raise Stopped()
                    job.done += 1
                folder = _safe(f"IPL-{ipl}")
                r2 = car.play_ipl(run=f"career/{params['career']}/{folder}", on_match=bg_match, rain=rain_)
                if r2:
                    r2["title"], r2["mode"] = f"{car.name} - IPL {ipl}", "career"
                    r2["career"] = {"id": params["career"], "name": car.name, "season": f"IPL {ipl}"}
                    _augment(r2)
                    d2 = v.careers / params["career"] / "seasons" / folder
                    replace_dir(d2, lambda new: save(r2, new))
            car.advance()
            save_career(params["career"], car, v)
        squads = {"auction": v.auction, "draft": v.draft}.get(params["mode"])
        if squads is not None:
            squads.played = True                 # nothing waits any more (api_status)
        job.status = "done"
    except (Stopped, Cancelled):
        job.status = "stopped"
    except Exception as e:  # noqa: BLE001 - shown to the user
        job.status, job.error, job.detail = "error", friendly_error(e), traceback.format_exc()
    finally:
        job.finished = time.time()
        usage.run_finished(job)


# ------------------------------------------------------------------------------------------------ routes

@app.get("/")
def index():
    """The page, with each script's and style sheet's version in its address (see ui below), so that a second visit asks
    for none of the 55 again; and for a hosted site the whole address of the link preview's picture."""
    page = (UI / "index.html").read_text(encoding="utf-8")
    page = re.sub(r'(src|href)="/ui/([^"?]+\.(?:js|css))"', lambda m: f'{m[1]}="/ui/{m[2]}?v={_version(m[2])}"', page)
    if app.config["MULTI"]:
        page = page.replace('content="/ui/icons/', f'content="{escape(request.host_url)}ui/icons/')
    out = app.response_class(page, mimetype="text/html")
    out.add_etag()
    out.cache_control.no_cache = True
    return out.make_conditional(request)


def _version(name: str) -> str:
    """Another one when the file has changed."""
    try:
        s = (UI / name).stat()
    except OSError:
        return ""
    return f"{zlib.crc32(f'{name} {s.st_mtime_ns} {s.st_size}'.encode()):x}"


@app.get("/ui/<path:name>")
def ui(name):
    if app.config["MULTI"] and normpath(name).lower() == "b3bowl.json":
        abort(404)
    resp = send_from_directory(UI, name)
    if request.args.get("v") and resp.status_code in (200, 304) and request.args["v"] == _version(name):
        resp.cache_control.no_cache = None          # this address never means anything but this file: kept for a year
        resp.cache_control.max_age, resp.cache_control.immutable = 365 * 86400, True
        setattr(resp.cache_control, "private" if app.config["PASSWORD"] else "public", True)
    return resp


def with_estimates(teams: list[dict]) -> list[dict]:
    """The teams with, on each player who has no record in a format, est = {format: the format his ratings
    there are estimated from} and est_with = {format: the domestic record that also informed them ("first_class",
    "list_a")}, where one did (the set-up screen marks them)."""
    for t in teams:
        for p in t["players"]:
            est = {f: s for f in FMTS if (s := stand_in.source(f, p["id"]))}
            if est:
                p["est"] = est
                dom = {f: w for f in est if (w := (stand_in.record(f, p["id"]) or {}).get("estimated_with"))}
                if dom:
                    p["est_with"] = dom
    return teams


@app.get("/api/meta")
def api_meta():
    return jsonify({
        "boundaries": PROFILES,
        "formats": {f: {"competitions": competitions(f), "venues": venues(f), "stadiums": stadiums(f)} for f in FMTS},
        "surfaces": {k: v[3] for k, v in SURFACES.items()},
        # a list, not a dict: Flask sorts dict keys, which would put "final" first in the dropdown
        "knockouts": [{"id": k, "label": v} for k, v in KNOCKOUTS.items()],
        "draft_teams": DEFAULT_TEAMS,
        "league_info": league_info(),     # labels and badges of every league (engine/leagues.py)
        "leagues": [{"id": k, "label": lg["label"],
                     "seasons": [{"season": s["season"], "year": s["year"], "max_overseas": s["max_overseas"],
                                  "teams": [{"name": t["name"], "franchise": t.get("franchise", t["name"]),
                                             "n": len(t["players"]), "overseas": len(t["overseas"])}
                                            for t in s["teams"]]} for s in lg["seasons"]]}
                    for k, lg in league_seasons().items()],
        # domestic cups (data/domestic_seasons.json): the Mushtaq Ali Trophy's seasons, groups and format
        "domestic": [{"id": k, "label": c["label"], "short": c.get("short", k.upper()),
                      "seasons": [{"season": s["season"], "year": s["year"], "squads": s["squads"],
                                   "knockout": s["format"]["knockout"],
                                   "groups": [len(g) for g in s["format"]["groups"].values()],
                                   "plate": len(s["format"]["plate"]["teams"]) if s["format"]["plate"] else 0,
                                   "matches": domestic.match_total(s), "real": s["real"], "note": s.get("note"),
                                   "teams": [{"name": t["name"], "n": len(t["players"]),
                                              "plate": bool(s["format"]["plate"])
                                              and t["name"] in s["format"]["plate"]["teams"]} for t in s["teams"]]}
                                  for s in c["seasons"]],
                      "career_seasons": start_seasons() if k == "sma" else []}
                     for k, c in domestic.competitions().items()],
        # domestic first-class seasons (data/first_class_seasons.json): County Championship, Sheffield and Plunket
        # Shields, with their divisions, real outcome and points
        "first_class": [{"id": k, "label": c["label"], "long": c["long"],
                         "seasons": [{"season": s["season"], "year": s["year"], "divisions": s["divisions"],
                                      "games": s["games"], "matches": first_class.match_total({**s, "comp": k}),
                                      "up": s.get("up", 0), "down": s.get("down", 0), "real": s["real"],
                                      "final": bool(first_class.rules(k, s["year"])["final"]),
                                      "teams": [{"name": t["name"], "n": len(t["players"])} for t in s["teams"]]}
                                     for s in c["seasons"]]}
                        for k, c in first_class.competitions().items()],
        "years": {f: [history.first_year(f), history.last_year(f)] for f in FMTS},
        "teams": load_teams() if request.args.get("quick") == "1" else with_estimates(load_teams()),
        "has_results": (V().last / "summary.json").exists(), "saved": saved_runs(),
        "careers": careers_list(),
        "test_career": {"years": test_career.start_years(),
                        "nations": {str(y): test_career.nations_in(y) for y in test_career.start_years()}},
        "job": V().job.to_dict() if V().job else None,
        "public": bool(app.config.get("MULTI")),
    })


@app.get("/api/players")
def api_players():
    fmt = request.args.get("fmt", "t20")
    if fmt not in FMTS:
        abort(400)
    body, etag = players_json(fmt)
    resp = Response(body, mimetype="application/json")
    resp.set_etag(etag)
    resp.headers["Cache-Control"] = "no-cache"       # keep it, but ask first: "not modified" costs nothing
    return resp.make_conditional(request)


# ------------------------------------------------------------------ the player creator (engine/look.py)
@app.get("/api/look/<pid>")
def api_look(pid):
    """a player's appearance record: as made from his id, what has been set for him, the two together, and what a
    player creator may set (with ranges)"""
    from engine import look as L
    from engine.data import player
    fmt = request.args.get("fmt", "t20")
    if fmt not in FMTS:
        abort(400)
    p = player(fmt, pid)
    return jsonify(id=pid, name=p.name, team=p.team, made=L.made(p), own=L.own(pid), look=L.look(p),
                   options=L.options(), editable=not app.config.get("MULTI"))


@app.post("/api/look/<pid>")
def api_look_save(pid):
    """set a player's look (only what differs from his made one need be sent). Not on a public site: the records
    are one file for everyone (data/looks.json) and every match reads them"""
    from engine import look as L
    if app.config.get("MULTI"):
        return jsonify(error="Player looks can only be changed when the simulator runs on your own computer."), 403
    try:
        rec = L.clean((request.get_json(silent=True) or {}).get("look"))
        if rec:
            L.save(pid, rec)
        else:
            L.forget(pid)
    except ValueError as e:
        return jsonify(error=str(e)), 400
    return jsonify(ok=True, own=L.own(pid))


@app.post("/api/look/<pid>/reset")
def api_look_reset(pid):
    from engine import look as L
    if app.config.get("MULTI"):
        return jsonify(error="Player looks can only be changed when the simulator runs on your own computer."), 403
    try:
        L.forget(pid)
    except ValueError as e:
        return jsonify(error=str(e)), 400
    return jsonify(ok=True)


@app.get("/api/nations")
def api_nations():
    """Nations with enough players in a format and year range (for the Classic modes)."""
    fmt = request.args.get("fmt", "t20")
    if fmt not in FMTS:
        abort(400)
    lo, hi = history.first_year(fmt), history.last_year(fmt)
    try:
        y1, y2 = int(request.args.get("y1", lo)), int(request.args.get("y2", hi))
    except ValueError:
        return jsonify(error="Years must be numbers."), 400
    return jsonify(first=lo, last=hi,
                   nations=[{"name": n, "matches": m} for n, m in history.nations(fmt, max(y1, lo), min(y2, hi))])


@app.get("/api/teams")
def api_teams():
    teams = load_teams()
    return jsonify(with_estimates(teams) if request.args.get("estimates") == "1" else teams)


TEAM_NAME_MAX = 60


@app.post("/api/team")
def api_team_save():
    d = request.get_json(force=True)
    name = " ".join((d.get("name") or "").split())
    ps = d.get("players") or []
    if not name:
        return jsonify(error="Give the team a name."), 400
    if len(name) > TEAM_NAME_MAX and name != d.get("replace"):
        return jsonify(error=f"Give the team a name of at most {TEAM_NAME_MAX} characters."), 400
    if not 11 <= len(ps) <= 15:
        return jsonify(error="A team needs 11 to 15 players."), 400
    if len({p["id"] for p in ps}) != len(ps):
        return jsonify(error="A player is in the team twice."), 400
    with V().teams_lock:
        teams = load_teams()
        original, keep = d.get("replace"), {}
        if original:
            old = next((t for t in teams if t["name"] == original), None)
            if old is None:
                return jsonify(error="The original team no longer exists. Reload your teams."), 409
            # a franchise side keeps its home ground and overseas limit (its new players count as home players)
            keep = {k: old[k] for k in ("overseas", "max_overseas", "home_venue") if k in old}
            if "overseas" in keep:
                keep["overseas"] = [i for i in keep["overseas"] if i in {p["id"] for p in ps}]
            teams = [t for t in teams if t["name"] != original]
        if any(t["name"] == name for t in teams):
            return jsonify(error=f"There is already a team called {name!r}."), 400
        if (cap := _limit("teams")) and len(teams) >= cap:
            return jsonify(error=f"You can keep up to {cap} teams here: delete one first."), 400
        teams.append({"name": name, "players": [{"id": str(p["id"])[:80], "name": str(p["name"])[:80]} for p in ps], **keep})
        save_teams(teams)
    return jsonify(teams=teams)


@app.post("/api/team/delete")
def api_team_delete():
    name = request.get_json(force=True).get("name")
    with V().teams_lock:
        teams = [t for t in load_teams() if t["name"] != name]
        save_teams(teams)
    return jsonify(teams=teams)


MATCHES_MAX = 2000           # in one run; fewer on a public site (LIMITS in web_ui.py)


@app.post("/api/run")
def api_run():
    v = V()
    p = request.get_json(force=True)
    with LOCK:
        if v.busy():
            return jsonify(error="A simulation is already running."), 409
        if err := _capacity_error(v):
            return jsonify(error=err), 503
        if p.get("mode") in ("domestic", "career") or (p.get("mode") == "league" and not p.get("fmt")):
            p["fmt"] = "t20"
        test_career_run = False
        if p.get("mode") == "career":           # a Test career's seasons are Tests
            try:
                car = load_career(p.get("career"), v)
            except FileNotFoundError:
                return jsonify(error="Unknown career."), 400
            test_career_run = getattr(car, "fmt", "t20") == "test"
            if test_career_run:
                p["fmt"] = "test"
        if p.get("mode") in ("wtc", "firstclass"):
            p["fmt"] = "test"
        fmt = p.get("fmt")
        if fmt not in FMTS:
            return jsonify(error="Choose T20, ODI or Test."), 400
        try:
            replay_code(p)
        except ValueError as e:
            return jsonify(error=str(e)), 400
        test = fmt == "test"
        if test and p.get("mode") not in TEST_MODES and not test_career_run:
            return jsonify(error=NOT_FOR_TESTS), 400
        if test and str(p.get("length") or "5") not in TEST_LENGTHS:
            return jsonify(error="A Test lasts three, four, five or six days, or is timeless."), 400
        label = lambda e: history.team_name(e["nation"], int(e["y1"]), int(e["y2"])) if isinstance(e, dict) else e
        if p.get("mode") == "series":
            a, b = p.get("team1"), p.get("team2")
            if not a or not b:
                return jsonify(error="Choose two teams."), 400
            err = check_entries([a, b], fmt)
            if err:
                return jsonify(error=err), 400
            a, b = label(a), label(b)
            n = int(p.get("matches") or 1)
            if test and n not in TEST_SIZES:
                return jsonify(error=f"A Test series has {TEST_SIZES[0]} to {TEST_SIZES[-1]} matches."), 400
            if test and p.get("host") not in (None, "", "home", "away", "neutral"):
                return jsonify(error="The series is played at home, away or on neutral grounds."), 400
            if not 1 <= n <= SERIES_MAX:
                return jsonify(error=f"A series has 1 to {SERIES_MAX} matches."), 400
            title = f"{a} v {b}" + (f" - {n}-{'Test' if test else 'match'} series" if n > 1 else "")
            title += test_length_words(p) if test else ""
            sides = [a, b]
            total = n
        elif p.get("mode") == "league":
            s = league_season(p.get("league"), p.get("season"))
            if not s:
                return jsonify(error="Unknown league or season."), 400
            # an ODI or Test season: the same squads and fixtures, in that format's international conditions
            p["comp"], p["year"] = p["league"] if fmt == "t20" else None, s["year"]
            total = match_count(len(s["teams"]), 2, None, "ipl")
            kind = {"t20": "", "odi": " in ODIs", "test": " in Tests"}[fmt]
            title = (f"{s['label']} {s['season']}{kind} - {len(s['teams'])} teams, double round robin + playoffs"
                     + (test_length_words(p) if test else ""))
        elif p.get("mode") == "domestic":
            s = domestic.season(p.get("cup") or "sma", p.get("season"))
            if not s:
                return jsonify(error="Unknown season."), 400
            p["comp"], p["year"] = s["comp"], s["year"]
            total = domestic.match_total(s)
            title = f"{s['label']} {s['season']} - {len(s['teams'])} teams"
        elif p.get("mode") == "firstclass":
            s = first_class.season(p.get("cup") or "cch", p.get("season"))
            if not s:
                return jsonify(error="Unknown competition or season."), 400
            p["comp"], p["year"] = s["comp"], s["year"]
            total = first_class.match_total(s)
            title = f"{s['label']} {s['season']} - {len(s['teams'])} sides, four-day matches"
        elif p.get("mode") == "draft":
            dr = v.draft
            if not dr or not dr.done:
                return jsonify(error="Finish the draft first."), 400
            if dr.fmt != fmt:
                return jsonify(error=f"The squads were drafted for {dr.fmt.upper()}."), 400
            teams = dr.teams
            groups = int(p.get("groups") or 1)
            ko = p.get("knockout") or "semis"
            err = league_format_error(len(teams), int(p.get("rounds") or 1), groups, ko)
            if err:
                return jsonify(error=err), 400
            total = match_count(len(teams), int(p.get("rounds") or 1), groups if groups > 1 else None, ko)
            title = f"Fantasy draft league - {len(teams)} teams, players from {dr.y1}-{dr.y2}" + (test_length_words(p) if test else "")
            sides = list(teams)
        elif p.get("mode") == "auction":
            a = v.auction
            if not a or not a.done:
                return jsonify(error="Finish the auction first."), 400
            if a.comp:
                p["fmt"], p["comp"], p["year"] = "t20", a.comp, a.year
                total = match_count(len(a.teams), 2, None, "ipl")
            else:
                if a.fmt != fmt:
                    return jsonify(error=f"The squads were bought for {a.fmt.upper()}."), 400
                ko = p.get("knockout") or "semis"
                err = league_format_error(len(a.teams), int(p.get("rounds") or 1), 1, ko)
                if err:
                    return jsonify(error=err), 400
                total = match_count(len(a.teams), int(p.get("rounds") or 1), None, ko)
            title = f"Auction league - {a.label}, {len(a.teams)} teams" + (test_length_words(p) if test else "")
            if p.get("captain") and p["captain"] != a.user:
                return jsonify(error="You can captain the team you bought for."), 400
            if p.get("captain"):
                title += f" - you captain {p['captain']}"
        elif p.get("mode") == "career":
            if car.phase != "season":
                return jsonify(error="Hold the auction before the season."), 400
            p["fmt"], p["comp"], p["year"] = getattr(car, "fmt", "t20"), car.league, car.cond_year()
            total = car.match_total() + car.background_matches()
            title = f"{car.name} - season {car.season_label}" + (" and the IPL" if car.background_matches() else "")
            if p.get("captain") and car.user:
                p["captain"] = car.user
                title += f" - you captain {car.user}"
            else:
                p["captain"] = None
        elif p.get("mode") == "wtc":
            teams = p.get("teams") or []
            if len(teams) < 3:
                return jsonify(error="The World Test Championship needs at least three teams."), 400
            err = check_entries(teams, fmt)
            if err:
                return jsonify(error=err), 400
            if str(p.get("tests") or 2) not in map(str, WTC_TESTS):
                return jsonify(error=f"A Championship series has {WTC_TESTS[0]} to {WTC_TESTS[-1]} Tests."), 400
            p["tests"] = int(p.get("tests") or 2)
            hs = str(p.get("home_series") or "").strip()      # "" the usual cycle, a number, or "all"
            if hs == "all":
                p["home_series"] = len(teams) - 1
            elif hs:
                if not hs.isdigit() or not 1 <= int(hs) <= len(teams) - 1:
                    return jsonify(error=f"With {len(teams)} teams each plays 1 to {len(teams) - 1} series at home."), 400
                p["home_series"] = int(hs)
            else:
                p["home_series"] = None
            total = wtc_match_count(len(teams), p["tests"], p["home_series"])
            title = f"World Test Championship - {len(teams)} teams, {p['tests']}-Test series" + test_length_words(p)
            sides = [label(e) for e in teams]
        elif p.get("mode") == "tournament":
            teams = p.get("teams") or []
            if len(teams) < 2:
                return jsonify(error="Pick at least two teams."), 400
            err = check_entries(teams, fmt)
            if err:
                return jsonify(error=err), 400
            groups = int(p.get("groups") or 1)
            ko = p.get("knockout") or "semis"
            err = league_format_error(len(teams), int(p.get("rounds") or 1), groups, ko)
            if err:
                return jsonify(error=err), 400
            total = match_count(len(teams), int(p.get("rounds") or 1), groups if groups > 1 else None, ko)
            title = f"Tournament - {len(teams)} teams" + (test_length_words(p) if test else "")
            sides = [label(e) for e in teams]
        else:
            return jsonify(error="Unknown mode."), 400
        most = _limit("matches") or MATCHES_MAX
        if p.get("mode") in ("tournament", "wtc", "draft", "auction") and total > most:
            return jsonify(error=f"That would be {total:,} matches; one run can have {most:,}. Choose fewer teams or rounds."), 400
        cap = p.get("captain") if p.get("mode") in ("league", "domestic", "firstclass", "auction", "career") else None
        if cap and p["mode"] in ("league", "domestic", "firstclass"):
            if cap not in {x["name"] for x in s["teams"]}:
                return jsonify(error="Choose a team from this season to captain."), 400
            title += f" - you captain {cap}"
        if p.get("mode") in ("series", "tournament", "draft", "wtc") and str(p.get("captain_i", "")).strip() != "":
            try:
                cap = sides[int(p["captain_i"])]
            except (ValueError, IndexError):
                return jsonify(error="Choose a team from this run to captain."), 400
            title += f" - you captain {cap}"
        one = str(p.get("player") or "").strip() if cap else ""       # he is one man of the side, not its captain
        if one:
            if p.get("mode") not in (("series", "tournament") if test else ("series", "tournament", "league", "domestic")):
                return jsonify(error="You cannot play as one player in this mode."), 400
            if one.startswith("mine-"):        # a player he made (engine/growth.py)
                p["mine"] = created_player(v, one)
                if p["mine"] is None or p["mode"] == "domestic":
                    return jsonify(error="That player of yours is not there any more." if p["mine"] is None else
                                   "Your own player can play in a match, a series, a tournament or a league season."), 400
            elif one not in {x["id"] for x in side_players(p, cap, v)}:
                return jsonify(error=f"Choose a player of {cap}."), 400
            title = title.replace(f" - you captain {cap}", f" - you are {p['mine']['name'] if p.get('mine') else player_names().get(one, one)} ({cap})")
        job = v.job = Job(title, total)
        job.fmt = fmt
        if p.get("mode") == "career":
            job.career = _safe(p.get("career"))
        if cap:
            manual = set(p["manual"]) & set(KINDS) if isinstance(p.get("manual"), list) else set(DEFAULT_KINDS)
            job.controller = (OnePlayer(cap, one, {"ball", "catch", "result"} if total > 1 else {"ball", "catch"}) if one
                              else WaitingController(cap, manual))
            job.controller.name = p["mine"]["name"] if one and p.get("mine") else None
            job.controller.ready_balls = True   # the 3D view shows a shot's result without waiting
        threading.Thread(target=_run, args=(job, p, v), daemon=True).start()
    return jsonify(ok=True)


# ------------------------------------------------------------------ players he made (engine/growth.py)
MINE_MAX = 30


def _mine_file(v) -> Path:
    return v._p(Path("results") / "my_players.json", "my_players.json")


def my_players(v) -> dict:
    """{id: {"rec": the created record, "look": his look or None}}"""
    f = _mine_file(v)
    try:
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    except ValueError:
        return {}


def save_mine(v, d: dict) -> None:
    f = _mine_file(v)
    write_text(f, json.dumps(d, ensure_ascii=False, indent=1))


def created_player(v, pid: str) -> dict | None:
    x = my_players(v).get(pid)
    return {"id": pid, "name": x["rec"]["name"], **x} if x else None


core_team_spec = team_spec


def with_mine(spec: dict, mine: dict | None, job) -> dict:
    """A side's spec with the person's own player in its squad."""
    if not mine or not job.controller or spec["name"] != job.controller.team:
        return spec
    me = growth.engine_player(mine["rec"], job_fmt(job), pid=mine["id"], look=mine.get("look"))
    out = {k: v for k, v in spec.items() if k != "players"}
    return {**out, "squad": list(spec.get("squad") or spec.get("players") or []) + [me]}


def job_fmt(job) -> str:
    return getattr(job, "fmt", None) or "t20"


def clean_name(s) -> str:
    s = " ".join(str(s or "").split())
    if not 2 <= len(s) <= 30 or not all(c.isalpha() or c in " .'-" for c in s):
        raise ValueError("Give him a name of 2 to 30 letters.")
    return s


def created_record(p: dict, seed: int = 0, **kw) -> dict:
    """The record of the player the form describes; ValueError in words when it cannot be."""
    from engine.home_league import HOME
    pts = p.get("points") if isinstance(p.get("points"), dict) else {}
    kw.setdefault("nation", p["nation"] if p.get("nation") in HOME else "India")
    return growth.create(clean_name(p.get("name")), str(p.get("type") or ""), str(p.get("hand") or "right"),
                         str(p.get("arm") or "right"), p.get("strength") or None, pts, p.get("bowl_kind"), seed, face=max(0, min(10 ** 9, int(p.get("face") or 0))), **kw)


def look_of(p: dict) -> dict | None:
    from engine import look as L
    return L.clean(p["look"]) or None if p.get("look") else None


@app.get("/api/mine/options")
def api_mine_options():
    """What a player can be made of: types, strengths, skills and points."""
    return jsonify(types=[{"id": k, "label": t["label"], "bowls": bool(t.get("bowls")), "bats": "bat" in t["main"],
                           "shape": t["shape"], "main": t["main"], "kinds": list(growth.SPIN + growth.PACE_KINDS)
                           if k in ("bat_ar", "bowl_ar") else list(growth.PACE_KINDS) if k == "fast" else [],
                           "start": {s: round(v) for s, v in growth.create("A B", k)["skills"].items()}}
                          for k, t in growth.TYPES.items()],
                   strengths=[{"id": k, "label": a, "skill": b} for k, (a, b) in growth.STRENGTHS.items()],
                   skills=[{"id": k, "label": growth.LABELS[k]} for k in growth.SKILLS], points=growth.POINTS, most=growth.MOST,
                   levels=[[27, "a local side"], [50, "a state side"], [70, "an IPL side"], [88, "the best in the world"]])


@app.get("/api/mine")
def api_mine():
    return jsonify(players=[{"id": k, "name": x["rec"]["name"], "type": growth.TYPES[x["rec"]["type"]]["label"],
                             "level": round(growth.overall(x["rec"])), "rec": x["rec"], "look": x.get("look")}
                            for k, x in my_players(V()).items()])


@app.post("/api/mine")
def api_mine_save():
    """Make a player, or change one ({id}). level: how good he is overall (for a single match he need not be 16)."""
    p, v = request.get_json(force=True) or {}, V()
    try:
        lvl = growth.clamp(float(p.get("level") or 60), 20, 90)
        rec = created_record(p, start=lvl, ceiling=95)
        look = look_of(p)
    except (ValueError, TypeError) as e:
        return jsonify(error=str(e)), 400
    with LOCK:
        d = my_players(v)
        pid = str(p.get("id") or "")
        if pid not in d:
            if len(d) >= MINE_MAX:
                return jsonify(error=f"You can keep {MINE_MAX} players: delete one first."), 400
            pid = f"mine-{max([int(k.split('-')[1]) for k in d] or [0]) + 1}"
        d[pid] = {"rec": {**rec, "form": {"level": lvl, "points": p.get("points") or {}}}, "look": look}
        save_mine(v, d)
    return jsonify(ok=True, id=pid)


@app.post("/api/mine/delete")
def api_mine_delete():
    v = V()
    with LOCK:
        d = my_players(v)
        if d.pop(str((request.get_json(force=True) or {}).get("id") or ""), None) is None:
            return jsonify(error="That player is not there any more."), 404
        save_mine(v, d)
    return jsonify(ok=True)


@app.post("/api/mine/look")
def api_mine_look():
    """The look the form's player would have ({name, type, hand, ..., look}): made from him, and what may be set."""
    from engine import look as L
    p = request.get_json(force=True) or {}
    try:
        rec = created_record({**p, "name": p.get("name") or "New Player"})
        m = growth.engine_player(rec, pid="new", look=look_of(p))
    except (ValueError, TypeError) as e:
        return jsonify(error=str(e)), 400
    return jsonify(id=m.id, name=m.name, team=str(p.get("team") or "India"), made=L.made(m), own=m.own_look, look=L.look(m),
                   options=L.options(), editable=True)


def side_players(p: dict, name: str, v=None) -> list[dict]:
    """The players of one side of the run p describes: [{id, name, role}], batters first, as the format rates them."""
    fmt = p.get("fmt") or "t20"
    if p.get("mode") in ("league", "domestic"):
        s = league_season(p.get("league"), p.get("season")) if p["mode"] == "league" else \
            domestic.season(p.get("cup") or "sma", p.get("season"))
        ids = next((t["players"] for t in (s or {}).get("teams", []) if t["name"] == name), [])
    else:
        entries = [p.get("team1"), p.get("team2"), *(p.get("teams") or [])]
        e = next((e for e in entries if e and (history.team_name(e["nation"], int(e["y1"]), int(e["y2"]))
                                               if isinstance(e, dict) else e) == name), None)
        if e is None:
            return []
        size = None if str(p.get("squad_size")) == "all" else int(p.get("squad_size") or history.SQUAD_SIZE)
        sp = team_spec(e, fmt, size, p.get("years_mode") or "blend", v)
        ids = sp.get("squad") or sp.get("players") or []
    ids = [i["id"] if isinstance(i, dict) else i for i in ids]
    names, role = player_names(), {r["id"]: r["role"] for r in players(fmt)}
    order = ["Batter", "WK", "All-rounder", "Spin", "Pace"]
    rows = [{"id": i, "name": names.get(i, i), "role": role.get(i, "")} for i in ids]
    mine = [{"id": k, "name": x["rec"]["name"], "role": "your player"} for k, x in my_players(v).items()] \
        if v and rows and p.get("mode") != "domestic" else []
    return mine + sorted(rows, key=lambda r: order.index(r["role"]) if r["role"] in order else 9)


@app.post("/api/side")
def api_side():
    """The players of the side named `side` in the run the form describes, to play as one of them."""
    p = request.get_json(force=True) or {}
    try:
        return jsonify(players=side_players(p, str(p.get("side") or ""), V()))
    except (ValueError, KeyError, TypeError) as e:
        return jsonify(error=str(e)), 400


@app.get("/api/status")
def api_status():
    """The run, and an auction or a draft that waits for its next answer or its league (after the page was closed)."""
    v = V()
    job, open_ = v.job, None
    for kind, x in (("auction", v.auction), ("draft", v.draft)):
        if x is not None and x.user is not None and not getattr(x, "played", False) and not getattr(x, "career_id", None):
            t = getattr(x, "opened", 0)
            if open_ is None or t > open_["t"]:
                open_ = {"t": t, "kind": kind, "done": x.done, "team": x.user, "label": x.label if kind == "auction" else f"players from {x.y1}-{x.y2}"}
    return jsonify({**(job.to_dict() if job else {"status": "idle"}), "waiting": open_})


@app.post("/api/stop")
def api_stop():
    _cancel(V().job)
    return jsonify(ok=True)


@app.post("/api/decide")
def api_decide():
    """The captain's answer to the open question: {id, choice (None = the computer's), auto: {kind: bool},
    skip: "innings" | "match" | "all"}."""
    p = request.get_json(force=True)
    job = V().job
    c = job.controller if job and job.status == "running" else None
    if not c:
        return jsonify(error="No match is waiting for a decision."), 409
    if not job.answer(c, p):
        return jsonify(error="That decision has already been made."), 409
    return jsonify(ok=True)


@app.post("/api/seen")
def api_seen():
    """What the person watched of a match's last balls ({key: the match's key, seen: [...]}, webui/captain.js): it
    reaches here once the match is over, with no answer left to carry it. Kept on the match's scorecard: the run's
    copy while it goes on (the controller's last card, the same dict the results are saved from) and the results
    already saved for it (engine/scorebook.py take_seen_card)."""
    from engine.scorebook import take_seen_card
    p = request.get_json(force=True) or {}
    key, seen = str(p.get("key") or ""), p.get("seen")
    if not key or not isinstance(seen, list):
        return jsonify(error="Nothing to keep."), 400
    def is_it(c):
        return isinstance(c, dict) and f"{c.get('seed')}|{'|'.join(c.get('teams') or [])}" == key
    v, kept = V(), 0
    job = v.job
    ctrls = ([job.controller] if job and job.controller else []) + list(((job and job.controllers) or {}).values())
    for c in ctrls:
        if is_it(getattr(c, "last_card", None)) and take_seen_card(c.last_card, seen):
            kept += 1
    d = v.last / "matches"
    for f in sorted(d.glob("*.json"), reverse=True) if d.exists() else []:
        card = json.loads(f.read_text(encoding="utf-8"))
        if is_it(card):
            if take_seen_card(card, seen):
                f.write_text(json.dumps(card, ensure_ascii=False, indent=1), encoding="utf-8")
                kept += 1
            break
    return jsonify(ok=True, kept=kept)


__all__ = [n for n in dir() if not n.startswith("__")]      # everything, underscore names too: one program in several files
