"""A career as one player (engine/player_career.py): its routes and its job. Kept in results/careers/<id>/player.json,
beside the league careers (which are career.json); the matches of the competition being played are one small file
each in cards/, written as each match ends, so that nothing played is ever lost. When a competition is over, the figures of
its best players stay in awards/, and his own matches in cards/ until the season after it is over too."""
from __future__ import annotations

import gzip

from flask import make_response

from .runs import *  # noqa: F401,F403
from .careers import SEASON_ON
from engine import player_career as PC
from engine.state_career import _presets
from engine.leagues import LEAGUES
from engine.test_series import test_stats
from engine.tournament import _wins, tournament_stats


LATER_START = 42             # his level when he skips the early years
# how hard a career is (growth.DIFFICULTY), in words; the figures are those of scripts/career_targets.py
DIFFICULTIES = (("real", "Realistic", "Most reach a state side, usually at about 20. About one Indian in three plays in the IPL, and luck decides a good deal of how far he can go."), 
                ("easy", "Easier", "He starts better and has more in him: a state side at about 19, then an even chance of the IPL and of India."), 
                ("star", "Future star", "A rare talent: a state side at about 18, and most play for India. The matches are as hard as ever."))


class CareerMan(PC.Man, WaitingController):
    """The person playing as him: picked on merit, or because the career owes him a match."""


def _pc_dir(pid: str | None, v: Visitor | None = None) -> Path:
    return _career_path(pid, v).parent


def load_player(pid: str | None, v: Visitor | None = None) -> PC.PlayerCareer:
    p = _pc_dir(pid, v) / "player.json"
    if not p.exists():
        raise FileNotFoundError(pid)
    return PC.PlayerCareer.from_json(json.loads(p.read_text(encoding="utf-8")))


def save_player(pid: str, c: PC.PlayerCareer, v: Visitor | None = None) -> None:
    d = _pc_dir(pid, v)
    d.mkdir(parents=True, exist_ok=True)
    head = {"name": c.name, "age": c.age, "season": c.world.season_label, "state": c.state, "team": c.team(), "over": bool(c.over),
            "level": round(c.level()), "type": growth.TYPES[c.me["type"]]["label"], "reached_state": "state_squad" in c.flags}
    for name, data in (("player", c.to_json()), ("head", head)):
        tmp = d / f"{name}.tmp"
        tmp.write_text(json.dumps(data), encoding="utf-8")
        _retry(lambda: tmp.replace(d / f"{name}.json"))


def players_list(v: Visitor | None = None) -> list[dict]:
    root = (v or V()).careers
    out = []
    for h in root.glob("*/head.json") if root.exists() else ():
        out.append({"id": h.parent.name, **json.loads(h.read_text(encoding="utf-8")), "updated": h.stat().st_mtime})
    return sorted(out, key=lambda r: -r["updated"])


def _cards_dir(pid: str, c: PC.PlayerCareer, v: Visitor | None = None) -> Path:
    return _pc_dir(pid, v) / "cards" / f"{c.year}-{PC.key_of(c.event)}"


def load_cards(d: Path) -> dict:
    out = {}
    for f in sorted(d.glob("*.json.gz")) if d.exists() else ():
        try:
            out[int(f.name[:4])] = json.loads(gzip.decompress(f.read_bytes()))
        except (OSError, EOFError, ValueError):      # half written when the program was stopped: played again
            f.unlink()
    return out


def _keep(folder: Path, card: dict) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    f = folder / f"{card['match_no']:04d}.json.gz"
    tmp = f.with_suffix(".tmp")
    tmp.write_bytes(gzip.compress(json.dumps(card, ensure_ascii=False).encode("utf-8"), 5))
    tmp.replace(f)


BEST_N = 25                  # of each ranking, whose figures are kept


def best_players(cards: dict) -> dict | None:
    """The best players of a competition that is over, by both rankings, and him: what the comparison needs. None after
    fewer than three matches."""
    ms = [cards[no] for no in sorted(cards)]
    if len(ms) < 3:
        return None
    st = (test_stats if ms[0]["format"] == "test" else tournament_stats)(ms, _wins(ms))
    keep = {(r["id"], r["team"]) for k in ("official", "balanced") for r in st["mvp"][k] if r["rank"] <= BEST_N or r["id"] == PC.ME}
    some = lambda rows: [r for r in rows if (r["id"], r["team"]) in keep]
    return {"format": ms[0]["format"], "matches": len(ms), "batting": some(st["batting"]), "bowling": some(st["bowling"]),
            "mvp": {**st["mvp"], "official": some(st["mvp"]["official"]), "balanced": some(st["mvp"]["balanced"])}}


def _keep_awards(folder: Path, cards: dict, n: int) -> None:
    """Keeps the best players of the competition whose matches are in `folder`: the n-th he has been through."""
    got = best_players(cards)
    if not got:
        return
    d = folder.parent.parent / "awards"
    d.mkdir(exist_ok=True)
    tmp = d / f"{folder.name}.tmp"
    tmp.write_bytes(gzip.compress(json.dumps(got, ensure_ascii=False).encode("utf-8"), 5))
    tmp.replace(d / f"{n:04d}-{folder.name}.json.gz")


def _last_awards(pid: str, c: PC.PlayerCareer, v: Visitor | None = None) -> None:
    """The competition he has just been through, where its best players were not kept (a career of an older version, or the
    program stopped): worked out from its matches, which stay until the next one is played."""
    root = _pc_dir(pid, v)
    now = _cards_dir(pid, c, v) if c.event else None
    for folder in (root / "cards").glob("*") if c.history and (root / "cards").exists() else ():
        last = c.history[-1]
        if folder != now and folder.name[:4] == last["season"][:4] and last.get("key") in (None, folder.name[5:]) and not any((root / "awards").glob(f"????-{folder.name}.json.gz")):
            _keep_awards(folder, load_cards(folder), len(c.history))


def _tidy(c: PC.PlayerCareer, now: Path) -> None:
    """Of the competitions that are over, the scorecards of his own matches stay for this season and the last one. The rest
    go: nothing opens them, and the best players are kept."""
    for old in now.parent.glob("*") if now.parent.exists() else ():
        year, key = old.name[:4], old.name[5:]
        if old == now:
            continue
        his = {r["no"] for r in c.log if r["s"][:4] == year and key.endswith(r.get("league", "") + (r.get("leg") or r["c"]))}
        if int(year) < c.year - 1 or not his:
            shutil.rmtree(old, ignore_errors=True)
            continue
        for f in old.glob("*.json.gz"):
            if int(f.name[:4]) not in his:
                f.unlink(missing_ok=True)


def _to_first(pid: str, c: PC.PlayerCareer, v: Visitor | None = None) -> None:
    """A competition of his has just begun: plays what comes before his first match, so that it can be shown."""
    t = c.todo()
    if t["kind"] == "comp" and t["team"] and not c.event["next"]:
        folder = _cards_dir(pid, c, v)
        c.play(load_cards(folder), None, lambda card: _keep(folder, card), 0)


def _pc_run(job: Job, pid: str, v: Visitor, matches: int | None) -> None:
    """Plays the open competition on: his next match, or the rest of it."""
    usage.run_started(job, {"mode": "player", "fmt": "t20"}, v)
    try:
        c = load_player(pid, v)
        folder, man = _cards_dir(pid, c, v), job.controller
        team = c.event["team"]
        _last_awards(pid, c, v)
        _tidy(c, folder)
        cards = load_cards(folder)

        def on_match(card):
            _keep(folder, card)
            job.done = len(cards)
            if team in card["teams"]:
                job.captained += job.called
                job.called = False
                save_player(pid, c, v)
            if job.cancel:
                raise Stopped()
        over = c.play(cards, man, on_match, matches)
        n = len(c.history)
        _to_first(pid, c, v)                   # the next competition may begin at once
        save_player(pid, c, v)
        if over:
            _keep_awards(folder, cards, n)
        job.status = "done"
    except (Stopped, Cancelled):
        job.status = "stopped"
    except Exception as e:  # noqa: BLE001 - shown to the user
        job.status, job.error, job.detail = "error", friendly_error(e), traceback.format_exc()
    finally:
        job.finished = time.time()
        usage.run_finished(job)


def _pc_reply(pid: str, c: PC.PlayerCareer, **more):
    return jsonify(id=pid, state=c.view(), careers=players_list(), **more)


def _pc_get(pid):
    try:
        return load_player(pid)
    except FileNotFoundError:
        abort(make_response(jsonify(error="Unknown career."), 404))


@app.get("/api/pc")
def api_pc():
    pid = request.args.get("id")
    if pid:
        return _pc_reply(pid, _pc_get(pid))
    got, world = players_list(), request.args.get("world")
    from engine import home_league as H
    def seasons(n):
        began, ps = PC.starts(n), _presets()
        return [{"id": x, "label": f"{x}, today's players" if x == began[0] else x, "listed": n == "India" and ps[x]["squads"] == "listed",
                 "sides": sorted(t["name"] for t in ps[x]["teams"]) if n == "India" else H.sides(n, int(x[:4]))} for x in began]
    nations = [{"id": "India", "league": "Mushtaq Ali Trophy", "seasons": seasons("India")}] + \
        [{"id": n, "league": LEAGUES[k].label, "seasons": seasons(n), "ipl": n not in H.NO_IPL} for n, k in H.HOME.items()]
    return jsonify(careers=got, nations=nations, world_sides=_pc_get(world).world.franchises if world else None, skip=any(h["reached_state"] for h in got),
                   difficulties=[{"id": k, "label": a, "text": b, "up": growth.DIFFICULTY[k][0] - growth.START} for k, a, b in DIFFICULTIES],
                   paces=[{"id": "fast", "label": "Quickly"}, {"id": "normal", "label": "Normally"}, {"id": "slow", "label": "Slowly"}])


@app.post("/api/pc/new")
def api_pc_new():
    v, d = V(), request.get_json(force=True) or {}
    if v.busy():
        return jsonify(error="A simulation is running."), 409
    if (cap := _limit("careers")) and career_count() >= cap:
        return jsonify(error=f"You can keep up to {cap} careers here: delete one first."), 400
    try:
        seed = replay_code(d)
        seed = random.randrange(1 << 30) if seed is None else seed
        later = bool(d.get("skip")) and any(h["reached_state"] for h in players_list())
        world = load_player(str(d["world"])) if d.get("world") else None
        nation = world.nation if world else str(d.get("nation") or "India")
        hard = str(d.get("difficulty") or "real")
        if hard not in growth.DIFFICULTY:
            raise ValueError("Choose how hard the career is.")
        rec = created_record({**d, "nation": nation}, seed, difficulty=hard,
                             **({"start": LATER_START + growth.DIFFICULTY[hard][0] - growth.START} if later else {}))
        c = PC.PlayerCareer(rec, str(d.get("state") or ""), seed=seed, pace=d.get("pace") or "normal", age=19 if later else PC.START_AGE,
                            at_state=later, nation=nation, world=world.next_world() if world else None,
                            season=None if world or d.get("season") in (None, "", PC.starts(nation)[0]) else str(d["season"]))
        c.rec["look"] = look_of(d)
    except (ValueError, TypeError, FileNotFoundError) as e:
        return jsonify(error=str(e) or "Could not start the career."), 400
    c.todo()
    pid = _safe(f"player-{time.strftime('%Y%m%d-%H%M%S')}-{secrets.token_hex(2)}")
    save_player(pid, c)
    return _pc_reply(pid, c)


@app.post("/api/pc/answer")
def api_pc_answer():
    """What he does in a step without matches: training {focus, effort}, or reading on."""
    d = request.get_json(force=True) or {}
    with LOCK:
        if career_running(d.get("id")):
            return jsonify(error=SEASON_ON), 409
        c = _pc_get(d.get("id"))
        try:
            did = c.answer(d)
        except ValueError as e:
            return jsonify(error=str(e)), 400
        _to_first(d["id"], c)
        save_player(d["id"], c)
    return _pc_reply(d["id"], c, did=did)


@app.post("/api/pc/staff")
def api_pc_staff():
    """Takes somebody on for money (engine/life.py STAFF), or lets him go."""
    d = request.get_json(force=True) or {}
    with LOCK:
        if career_running(d.get("id")):
            return jsonify(error=SEASON_ON), 409
        c = _pc_get(d.get("id"))
        try:
            if c.over:
                raise ValueError("His career is over.")
            PC.life.staff(c, str(d.get("who")))
        except ValueError as e:
            return jsonify(error=str(e)), 400
        save_player(d["id"], c)
    return _pc_reply(d["id"], c)


@app.post("/api/pc/play")
def api_pc_play():
    """Plays on. how: "play" (his next match, his balls asked), "sim" (his next match) or "rest" (the competition)."""
    v, d = V(), request.get_json(force=True) or {}
    with LOCK:
        if v.busy():
            return jsonify(error="A simulation is already running."), 409
        if err := _capacity_error(v):
            return jsonify(error=err), 503
        c = _pc_get(d.get("id"))
        t = c.todo()
        if t["kind"] != "comp":
            return jsonify(error="There is no match to play now."), 400
        how = d.get("how")
        ev = c.event
        job = v.job = Job(f"{ev['label']}" + (f" - {c.name}, {ev['team']}" if ev["team"] else ""), ev["total"])
        job.fmt, job.done, job.career = PC.FORMAT.get(ev["comp"], "t20"), ev["played"], _safe(d["id"])
        job.player_career = _safe(d["id"])
        if how == "play" and ev["team"]:
            job.controller = CareerMan(ev["team"], PC.ME, {"ball", "catch"} | ({"toss", "xi", "bowler", "batter", "impact"} if c.leads_now() else set()))
            job.controller.name, job.controller.ready_balls = c.name, True
        matches = 1 if ev["team"] and how in ("play", "sim") else None
        threading.Thread(target=_pc_run, args=(job, job.career, v, matches), daemon=True).start()
    return jsonify(ok=True)


@app.get("/api/pc/card")
def api_pc_card():
    """The full scorecard of a match of the competition being played (or of the last one)."""
    pid = request.args.get("id")
    _pc_get(pid)
    want, no, year = str(request.args.get("comp") or ""), int(request.args.get("no") or 0), str(request.args.get("season") or "*")[:4]
    for d in (_pc_dir(pid) / "cards").glob(f"{year if year.isdigit() else '*'}-*{_safe(want)}"):
        f = d / f"{no:04d}.json.gz"
        if f.exists():
            return jsonify(card=json.loads(gzip.decompress(f.read_bytes())))
    return jsonify(error="That scorecard is not kept any more."), 404


@app.get("/api/pc/awards")
def api_pc_awards():
    """The best players of one competition he has been through (n), or the list of those that are kept, newest first."""
    pid, n = request.args.get("id"), request.args.get("n")
    root = _pc_dir(pid) / "awards"
    if n:
        f = next(iter(root.glob(f"{int(n):04d}-*.json.gz")), None) if n.isdigit() else None
        if not f:
            return jsonify(error="The best players of that competition are not kept."), 404
        return jsonify(json.loads(gzip.decompress(f.read_bytes())))
    with LOCK:
        c = _pc_get(pid)
        if not career_running(pid):
            _last_awards(pid, c)
    rows = []
    for f in sorted(root.glob("*.json.gz"), reverse=True) if root.exists() else ():
        k = int(f.name[:4])
        if 0 < k <= len(c.history):
            h = c.history[k - 1]
            rows.append({"n": k, "label": h["label"], "season": h["season"], "comp": h["comp"], "m": h["m"]})
    return jsonify(awards=rows)


@app.post("/api/pc/look")
def api_pc_look():
    d = request.get_json(force=True) or {}
    with LOCK:
        if career_running(d.get("id")):
            return jsonify(error=SEASON_ON), 409
        c = _pc_get(d.get("id"))
        try:
            c.rec["look"] = look_of(d)
            if d.get("face"):
                c.me["face"] = f"{max(1, min(10 ** 9, int(d['face'])))}@{c.nation}"
        except (ValueError, TypeError) as e:
            return jsonify(error=str(e)), 400
        save_player(d["id"], c)
    return _pc_reply(d["id"], c)


@app.post("/api/pc/delete")
def api_pc_delete():
    pid = (request.get_json(force=True) or {}).get("id")
    with LOCK:
        if career_running(pid):
            return jsonify(error=SEASON_ON), 409
        d = _pc_dir(pid)
        if (d / "player.json").exists():
            shutil.rmtree(d)
    return jsonify(careers=players_list())


__all__ = [n for n in dir() if not n.startswith("__")]
