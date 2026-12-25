"""Career: the routes of the career modes (a league career, engine/career.py; a state career,
engine/state_career.py; a Test career, engine/test_career.py). Where careers are kept is in core.py."""
from __future__ import annotations

from .runs import *  # noqa: F401,F403
from .auction import _auction_reply

def _career_reply(cid: str, c: Career | None = None):
    c = c or load_career(cid)
    return jsonify(id=cid, state=c.state(), careers=careers_list())


SEASON_ON = "A season of this career is being played. Let it finish, or stop it, first."


@app.get("/api/careers")
def api_careers():
    return jsonify(careers_list())


@app.post("/api/career/new")
def api_career_new():
    d = request.get_json(force=True)
    if V().busy():
        return jsonify(error="A simulation is running."), 409
    try:
        seed = replay_code(d)
        name = " ".join(str(d.get("name") or "").split())[:80] or None
        know = d.get("knowledge") or "realistic"  # what the person sees of the players (engine/career.py)
        if d.get("league") == "test":            # a Test career (engine/test_career.py): nations, no auction
            c = TestCareer(d.get("season") or "", nations=d.get("nations") or None, user=d.get("user") or None,
                           rounds=int(d.get("rounds") or 2), seed=seed, name=name)
        elif d.get("league") == "sma":           # a state career (engine/state_career.py): Elite and Plate, no auction
            c = StateCareer(d.get("season") or "", user=d.get("user") or None, seed=seed, name=name, knowledge=know,
                            ipl=bool(d.get("ipl")))
        else:
            c = Career(d.get("league") or "", d.get("season") or "", user=d.get("user") or None,
                       mega_every=int(d.get("mega_every") or 3), seed=seed, name=name, knowledge=know)
    except (ValueError, KeyError, StopIteration) as e:
        return jsonify(error=str(e) or "Could not start the career."), 400
    if (cap := _limit("careers")) and len(careers_list()) >= cap:
        return jsonify(error=f"You can keep up to {cap} careers here: delete one first."), 400
    cid = _safe(f"{c.league}-{c.start_season}-{time.strftime('%Y%m%d-%H%M%S')}")
    save_career(cid, c)
    return _career_reply(cid, c)


@app.get("/api/career")
def api_career():
    try:
        return _career_reply(request.args.get("id"))
    except FileNotFoundError:
        return jsonify(error="Unknown career."), 404


@app.post("/api/career/rename")
def api_career_rename():
    d = request.get_json(force=True)
    with LOCK:
        if career_running(d.get("id")):
            return jsonify(error=SEASON_ON), 409
        try:
            c = load_career(d.get("id"))
        except FileNotFoundError:
            return jsonify(error="Unknown career."), 404
        c.name = " ".join(str(d.get("name") or "").split())[:80] or c.name
        save_career(d["id"], c)
    return _career_reply(d["id"], c)


@app.post("/api/career/delete")
def api_career_delete():
    cid = request.get_json(force=True).get("id")
    with LOCK:
        if career_running(cid):
            return jsonify(error=SEASON_ON), 409
        p = _career_path(cid)
        if p.exists():
            shutil.rmtree(p.parent)
    return jsonify(careers=careers_list())


@app.post("/api/career/auction")
def api_career_auction():
    """Open the career's auction in the auction room (auto=true: the computer decides everything)."""
    v = V()
    d = request.get_json(force=True)
    if v.busy():
        return jsonify(error="A simulation is running."), 409
    try:
        c = load_career(d.get("id"))
    except FileNotFoundError:
        return jsonify(error="Unknown career."), 404
    if c.phase != "auction":
        return jsonify(error="No auction is due."), 400
    if d.get("auto") or not c.user:
        c.auto_auction()
        save_career(d["id"], c)
        return _career_reply(d["id"], c)
    v.auction = c.auction()
    v.auction.career_id, v.auction.career_season = d["id"], c.season_label
    return _auction_reply(pool=True)


@app.post("/api/career/auction_done")
def api_career_auction_done():
    d = request.get_json(force=True)
    a = V().auction
    if not a or getattr(a, "career_id", None) != d.get("id") or not a.done:
        return jsonify(error="Finish the auction first."), 400
    try:
        c = load_career(d["id"])
    except FileNotFoundError:
        return jsonify(error="Unknown career."), 404
    if a.career_season != c.season_label:      # an earlier season's auction, still in the room
        return jsonify(error="Finish the auction first."), 400
    if c.phase != "auction":
        return jsonify(error="This auction is already saved."), 400
    c.apply_auction(a)
    save_career(d["id"], c)
    return _career_reply(d["id"], c)


__all__ = [n for n in dir() if not n.startswith("__")]      # everything, underscore names too: one program in several files
