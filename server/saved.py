"""Saved runs and results: the list of saved runs, saving / renaming / deleting one, and the results of a run."""
from __future__ import annotations

from .runs import *  # noqa: F401,F403
from engine.test_report import day_strip
from .rooms import _seat

@app.get("/api/saved")
def api_saved():
    return jsonify(saved_runs())


@app.post("/api/saved")
def api_save():
    """Save the last run under a name (a copy of results/last; the next run no longer overwrites it)."""
    v = V()
    if not (v.last / "summary.json").exists():
        return jsonify(error="No results to save."), 400
    req = request.get_json(force=True)
    if "run_id" in req and req["run_id"] != json.loads((v.last / "summary.json").read_text(encoding="utf-8")).get("run_id"):
        return jsonify(error="A newer run has taken the place of these results (in another tab?), so they can no longer be saved. Open Results again to see it."), 409
    name = " ".join(str(req.get("name") or "").split())
    name = "".join(ch for ch in name if ch.isalnum() or ch in " -_.,()'&+")[:80].strip(" .")
    if not name:
        return jsonify(error="Give the run a name."), 400
    d = v.saved / name
    if d.exists():
        return jsonify(error=f"There is already a saved run called {name!r}."), 400
    if (cap := _limit("saved")) and len(saved_runs()) >= cap:
        return jsonify(error=f"You can keep up to {cap} saved runs here: delete one first."), 400
    v.saved.mkdir(parents=True, exist_ok=True)
    shutil.copytree(v.last, d)
    m = _run_meta(d)
    m["name"] = name
    write_text(d / "meta.json", json.dumps(m))
    return jsonify(saved=saved_runs())


def _saved_dir(d: dict) -> Path:
    """The saved run a request wants to change. _run_dir also finds the last results (no id) and a career's
    seasons, which are to be read, never renamed or deleted here."""
    run = str(d.get("id") or "")
    if not run or run.startswith("career/"):
        abort(app.make_response((jsonify(error="Choose a saved run."), 400)))
    return _run_dir(run)


@app.post("/api/saved/rename")
def api_saved_rename():
    d = request.get_json(force=True)
    src = _saved_dir(d)
    m = _run_meta(src)
    m["name"] = " ".join(str(d.get("name") or "").split())[:80] or m["name"]
    write_text(src / "meta.json", json.dumps(m))
    return jsonify(saved=saved_runs())


@app.post("/api/saved/delete")
def api_saved_delete():
    shutil.rmtree(_saved_dir(request.get_json(force=True)))
    return jsonify(saved=saved_runs())


@app.get("/api/results")
def api_results():
    p = _run_dir(request.args.get("run")) / "summary.json"
    if not p.exists():
        return jsonify(error="No results yet - run a simulation first."), 404
    return app.response_class(p.read_text(encoding="utf-8"), mimetype="application/json")


@app.get("/api/match/<int:n>")
def api_match(n: int):
    p = _run_dir(request.args.get("run")) / "matches" / f"{n:03d}.json"
    if not p.exists():
        abort(404)
    return jsonify(_match_payload(json.loads(p.read_text(encoding="utf-8"))))


def _match_payload(card: dict) -> dict:
    strip = day_strip(card) if card.get("days") else None        # Tests: lunch, tea and stumps of every day
    return {"card": card, "text": full_text(card), "report": match_report(card), "strip": strip}


@app.get("/api/captain/card")
def api_captain_card():
    """The full card of the match a captain has just finished, while its result waits (before the next match of a
    tournament or series starts). Two players pass their room token."""
    tok = request.args.get("token")
    if tok:
        r, _ = _seat(tok)
        job = r.get("job") if r else None
        ctls = list((job.controllers or {}).values()) if job else []
    else:
        job = V().job
        ctls = [job.controller] if job and job.controller else []
    card = next((c.last_card for c in ctls if c.last_card), None)
    if not card:
        return jsonify(error="No finished match to show yet."), 404
    return jsonify(_match_payload(card))


__all__ = [n for n in dir() if not n.startswith("__")]      # everything, underscore names too: one program in several files
