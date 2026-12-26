"""The created player (engine/growth.py): his skills are the engine's indexes, so a made player plays like the real one
he matches; growth stays inside its ceiling; what is made is checked."""
from __future__ import annotations

import copy
import math
import random
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import growth as G  # noqa: E402
from engine import simulate_match  # noqa: E402
from engine.data import player, ratings  # noqa: E402
from test_control import ipl_teams  # noqa: E402


def twin(p):
    """The man made by hand with a rated player's skills: everything but his indexes is the rated man's own."""
    rec = {"name": p.name, "type": "opener", "hand": "right", "arm": "right", "bowl_kind": None, "skills": G.skills_from(p)}
    made, q = G.engine_player(rec), copy.deepcopy(p)
    q.bat, q.bowl = made.bat, made.bowl
    return q


def figures(task):
    """[runs, balls, outs, runs conceded, balls bowled, wickets] of player k of the first side over matches."""
    k, made, seeds = task
    a, b = ipl_teams("2022")
    ids = [p["id"] for p in simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=1)["xi"][a["name"]]]
    xi = [player("t20", i) for i in ids]
    pid = ids[k]
    if made:
        xi[k] = twin(xi[k])
    out = [0] * 6
    for seed in seeds:
        c = simulate_match({"name": a["name"], "players": xi}, b, fmt="t20", comp="ipl", year=2022, seed=seed)
        for inn in c["innings"]:
            for x in inn["batting"]:
                if x["id"] == pid:
                    out[0], out[1], out[2] = out[0] + x["runs"], out[1] + x["balls"], out[2] + x["out"]
            for x in inn["bowling"]:
                if x["id"] == pid:
                    out[3], out[4], out[5] = out[3] + x["runs"], out[4] + x["balls"], out[5] + x["wickets"]
    return out


def made_like_real(n=300, jobs=2, men=(1, 4, 8, 10)):
    tasks = [(k, made, range(j, n, 2)) for k in men for made in (False, True) for j in (0, 1)]
    with ProcessPoolExecutor(jobs) as ex:
        res = list(ex.map(figures, tasks))
    for i, k in enumerate(men):
        real, made = ([a + b for a, b in zip(*res[4 * i + 2 * m:4 * i + 2 * m + 2])] for m in (0, 1))
        line = []
        for what, x, y, u in (("strike rate", 0, 1, 100), ("average", 0, 2, 1), ("economy", 3, 4, 6), ("balls a wicket", 4, 5, 1)):
            if min(real[y], made[y], real[x], made[x]) < 60:
                continue
            r, m = u * real[x] / real[y], u * made[x] / made[y]
            events = min(real[y], made[y]) if what in ("average", "balls a wicket") else min(real[y], made[y]) / 9
            assert abs(math.log(m / r)) < 0.10 + 3.2 * math.sqrt(2 / events), (k, what, r, m)
            line.append(f"{what} {r:.1f} v {m:.1f}")
        print(f"  man {k + 1}, real v made:", ", ".join(line))


def there_and_back():
    """Skills -> engine -> skills: the numbers come back."""
    r = random.Random(1)
    for _ in range(200):
        s = {k: r.uniform(20, 85) for k in G.SKILLS}
        s["power"] = s["rotation"] + r.uniform(-8, 8)
        p = G.engine_player({"name": "x", "type": "bat_ar", "hand": "left", "arm": "left", "bowl_kind": "medium", "skills": s})
        b = G.skills_from(p)
        for k in ("defence", "accuracy", "threat"):
            assert abs(b[k] - s[k]) < 0.2, (k, s[k], b[k])
        assert abs(G.level(b, "bat") - G.level(s, "bat")) < 6, (s, b)


def everyone_reads():
    rows = [G.player_level(player("t20", pid)) for pid in list(ratings("t20")["players"])[::40]]
    assert all(1 <= x <= 99 for x in rows) and max(rows) - min(rows) > 40


def making():
    for kind in G.TYPES:
        rec = G.create("A B", kind, points={"fitness": 10, "defence": 10}, seed=3, strength="engine")
        p = G.engine_player(rec, age=16)
        assert abs(G.overall(rec) - G.START) < 7, (kind, G.overall(rec))
        assert p.rated_bowl == bool(G.TYPES[kind].get("bowls")) and all(p.bat[ph]["wkt"] > 1 for ph in p.bat)
    for bad in ({"points": {"defence": 11}}, {"points": {"defence": 10, "power": 10, "rotation": 1}}, {"points": {"luck": 1}},
                {"strength": "magic"}, {"hand": "both"}, {"points": {"defence": -5}}):
        try:
            G.create("A B", "opener", **bad)
        except ValueError:
            continue
        raise AssertionError(bad)


def growing():
    a = {}
    for effort in ("easy", "normal", "hard"):
        rec = G.create("A B", "middle", seed=5, ceiling=70)
        for age in range(16, 30):
            before = dict(rec["skills"])
            G.grow(rec, age, .5, effort=effort, focus="power")
            G.grow(rec, age, .5, effort=effort)
            assert all(rec["skills"][k] >= before[k] - 1e-6 for k in G.BAT + G.BOWL)
        a[effort] = G.overall(rec)
    assert a["easy"] < a["normal"] < a["hard"] <= 73, a
    p, q = (G.create("A B", "middle", seed=5, ceiling=70) for _ in range(2))
    G.grow(p, 17, 1, focus="power")
    G.grow(q, 17, 1, focus="new_ball_bat")
    assert p["skills"]["power"] > q["skills"]["power"] and p["skills"]["defence"] < q["skills"]["defence"]
    old = G.engine_player(p, age=36).bat["middle"]["runs"], G.engine_player(p, age=26).bat["middle"]["runs"]
    assert old[0] < old[1], "nobody bats better at 36"


def in_a_match():
    """Made over the web, he is on his side's Play-as list and plays the match; anything wrong is said in words."""
    import json
    import shutil
    import tempfile
    import time

    import web_ui
    tmp, old = Path(tempfile.mkdtemp()), web_ui.LOCAL.root
    web_ui.LOCAL.root = tmp
    try:
        cl = web_ui.app.test_client()
        body = {"name": "Test Player", "type": "leg", "level": 85, "points": {"threat": 5}, "look": {"beard": 0.5}}
        assert cl.post("/api/mine", json={**body, "name": "<b>"}).status_code == 400
        assert cl.post("/api/mine", json={**body, "points": {"threat": 50}}).status_code == 400
        assert cl.post("/api/mine", json={**body, "look": {"skin": "green"}}).status_code == 400
        pid = cl.post("/api/mine", json=body).get_json()["id"]
        k = cl.post("/api/mine/look", json=body).get_json()
        faces = [cl.post("/api/mine/look", json={**body, "face": i}).get_json()["look"] for i in range(40)]
        assert len({json.dumps(f["keys"]) for f in faces}) == 40 and max(f["keys"]["asian"] for f in faces) <= .25   # south Asian
        assert k["own"] == {"beard": 0.5} and k["look"]["beard"] == 0.5 and k["options"]
        meta = cl.get("/api/meta?quick=1").get_json()
        for fmt, kind in (("t20", "T20"), ("test", "Test")):              # a Test asks for his own balls too
            names = [t["name"] for t in meta["teams"] if t["name"].startswith((f"India {kind}", f"Australia {kind}"))]
            run = {"mode": "series", "fmt": fmt, "n": 1, "year": 2025, "matches": 1, "seed": 3, "player": pid,
                   "team1": names[0], "team2": names[1], "captain_i": 0}
            rows = cl.post("/api/side", json={**run, "side": names[0]}).get_json()["players"]
            assert rows[0]["id"] == pid and rows[0]["name"] == "Test Player", rows[:2]
            r = cl.post("/api/run", json=run)
            assert r.status_code == 200, r.get_json()
            t0 = time.time()
            while time.time() - t0 < 60:
                j = cl.get("/api/status").get_json()
                q = (j.get("captain") or {}).get("pending")
                if q or j["status"] != "running":
                    break
                time.sleep(.05)
            assert q and q["kind"] == "ball" and q["state"]["format"] == fmt, (fmt, j["status"], j.get("error"))
            assert j["captain"]["player"] == {"id": pid, "name": "Test Player", "leads": False}, j["captain"]["player"]
            assert pid in ((q.get("striker") or {}).get("id"), (q.get("bowler") or {}).get("id"))
            cl.post("/api/stop", json={})
            while cl.get("/api/status").get_json()["status"] == "running" and time.time() - t0 < 60:
                time.sleep(.05)
        assert cl.post("/api/mine/delete", json={"id": pid}).status_code == 200
        assert json.loads((tmp / "my_players.json").read_text()) == {}
    finally:
        web_ui.LOCAL.root = old
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    in_a_match()
    there_and_back()
    everyone_reads()
    making()
    growing()
    made_like_real(int(sys.argv[1]) if len(sys.argv) > 1 else 300, int(sys.argv[2]) if len(sys.argv) > 2 else 2)
    print("created player tests passed")
