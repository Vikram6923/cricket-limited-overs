"""How far do created players get? A quick model of the career as one player (engine/player_career.py), for setting
its assumed numbers: thousands of careers in about a minute. The growth, the belief and the rule for a squad place are
the career's own; the matches are not played (his record is drawn from his level, engine/belief.py outside_obs), and
the men he competes with stay those of today's squads. scripts/career_targets.py --full plays whole careers instead.

    python scripts/career_targets.py [careers] [--jobs 5] [--pace normal] [--full]"""
from __future__ import annotations

import argparse
import json
import random
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engine import belief, growth, player_career as PC  # noqa: E402
from engine.data import baseline  # noqa: E402
from engine.selection import value_parts  # noqa: E402
from engine.tournament import set_jobs  # noqa: E402

TARGETS = {"state": 70, "ipl": 35, "india": 10}
BALLS = {"district": 7, "u19": 6, "state": 7, "ipl": 10, "india": 5}        # matches he plays of each a year
YEARS = 3
CACHE = Path(__file__).resolve().parent.parent / "results" / "career_targets_world.json"
_world = None


def world():
    """The squads after YEARS seasons and auctions of the world: per kind of player, what a place in each side takes."""
    global _world
    if _world is None:
        d = json.loads(CACHE.read_text(encoding="utf-8"))
        _world = baseline("t20", "sma", d["year"]), d["states"], d["indians"]
    return _world


def make_world() -> None:
    """Plays the world on (about 20 seconds, once) and keeps what its squads look like."""
    if CACHE.exists():
        return
    set_jobs(None)
    c = PC.PlayerCareer(growth.create("A B", "middle", ceiling=35), "Kerala", seed=1)
    for _ in range(YEARS):
        y = c.year
        while c.year == y:
            c.play({}, matches=None) if c.todo()["kind"] == "comp" else c.answer({"choice": 0})
    w = c.world
    val = lambda pid: (lambda p: (PC.group_of(p), c.value(p)))(w.seen_player(pid))
    CACHE.parent.mkdir(exist_ok=True)
    CACHE.write_text(json.dumps({
        "year": w.cond_year(), "states": [[val(p) for p in w.squads[s]] for s in w.franchises],
        "indians": [val(p) for t in w.ipl.franchises for p in w.ipl.squads[t] if not w.players[p]["overseas"]]}))


def rows(vals):
    return [{"id": str(i), "group": g, "value": v} for i, (g, v) in enumerate(vals)]


def career(task) -> dict:
    seed, pace = task
    base, states, indians = world()
    rng = random.Random(seed)
    kind = rng.choice(list(growth.TYPES))
    skills = growth.BAT + growth.BOWL if growth.TYPES[kind].get("bowls") else growth.BAT
    pts = {k: 10 for k in rng.sample(skills, 2)}
    rec = growth.create("A B", kind, points=pts, strength=rng.choice(list(growth.STRENGTHS)), seed=seed)
    squad, stuck, obs, out = rows(rng.choice(states)), 0, {}, {"kind": kind, "ceiling": rec["ceiling"]}
    inn, ipl, best = False, False, 0.0
    for age in range(16, 36):
        growth.grow(rec, age, 1 / 3, 1.0, pace=PC.PACE[pace])
        real = growth.engine_player(rec, age=age)
        p = growth.seen(rec, age, obs, real)
        me = {"id": "me", "group": PC.group_of(p), "value": sum(value_parts(p, "t20", base))}
        inn = PC.PlayerCareer.good_enough(squad + [me], me, inn)
        stuck = 0 if inn else stuck + 1
        if stuck > 3 and age >= 19:            # another state may want him (engine/life.py "move")
            for s in rng.sample(states, PC.LOOKING):
                if PC.PlayerCareer.good_enough(rows(s) + [me], me, entry=PC.MOVE_ENTRY):
                    squad, inn, stuck = rows(s), True, 0
                    break
        if inn:
            out.setdefault("state", age)
        n = BALLS["district"] + (BALLS["state"] if inn else BALLS["u19"] if age <= 19 else 0) + (BALLS["ipl"] if ipl else 0)
        obs = growth.fade(obs)
        share = {"bat": {1: 20, 3: 18, 4: 15, 5: 13, 6: 11, 7: 9}.get(growth.TYPES[kind]["slot"], 5), "bowl": 5.5 * growth.TYPES[kind].get("bowls", 0)}
        got = belief.outside_obs(real, {s: n * v for s, v in share.items()}, base, rng)
        for s, r in got.items():
            obs[s] = belief._add(obs.get(s), r)
        growth.grow(rec, age, 2 / 3, 1.0, pace=PC.PACE[pace])
        kinds = sorted((v for g, v in indians if g == me["group"]), reverse=True)
        ipl = (age >= 19 or "state" in out) and me["value"] > kinds[int(len(kinds) * (.88 if ipl else 1 - PC.SHORTLIST))]
        if ipl:
            out.setdefault("ipl", age)
            places = {"wk": 2, "bat": 5, "ar": 3, "bowl": 5}[me["group"]]
            if me["value"] > kinds[places - 1]:
                out.setdefault("india", age)
        best = max(best, growth.overall(rec))
    return {**out, "best": round(best, 1)}


def full(task) -> dict:
    """A whole career, every match played, by the computer."""
    seed, pace = task
    rng = random.Random(seed)
    kind = rng.choice(list(growth.TYPES))
    c = PC.PlayerCareer(growth.create("A B", kind, seed=seed, points={"fitness": 5}), rng.choice(["Kerala", "Assam", "Mumbai", "Bihar", "Punjab", "Goa"]),
                        seed=seed, pace=pace)
    while c.age < 26 and not c.over:
        if c.todo()["kind"] == "comp":
            c.play({}, matches=None)
        else:
            c.answer({"choice": 0} if c.todo()["kind"] == "event" else {"goal": 0})
    out = {"kind": kind, "ceiling": c.me["ceiling"], "best": round(growth.overall(c.me), 1)}
    for a, b in (("state", "state_squad"), ("ipl", "ipl"), ("india", "india")):
        if b in c.flags:
            out[a] = c.flags[b]["age"]
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("n", nargs="?", type=int, default=2000)
    ap.add_argument("--jobs", type=int, default=5)
    ap.add_argument("--pace", default="normal", choices=list(PC.PACE))
    ap.add_argument("--full", action="store_true")
    ap.add_argument("--first", type=int, default=0)
    a = ap.parse_args()
    if not a.full:
        make_world()
    with ProcessPoolExecutor(a.jobs) as ex:
        got = list(ex.map(full if a.full else career, [(a.first + i, a.pace) for i in range(a.n)], chunksize=1 if a.full else 20))
    for k, want in TARGETS.items():
        ages = sorted(r[k] for r in got if k in r)
        mid = [ages[int(len(ages) * q)] for q in (.1, .5, .9)] if ages else []
        print(f"{k:6} {100 * len(ages) / len(got):5.1f}%  (target about {want}%)  age at the first time, 10/50/90%: {mid}")
    top = sorted(r["best"] for r in got)
    print("best level, 10/50/90/99%:", [top[int(len(top) * q)] for q in (.1, .5, .9, .99)], f" 90 or more: {100 * sum(b >= 90 for b in top) / len(top):.1f}%")
    for kind in growth.TYPES:
        g = [r for r in got if r["kind"] == kind]
        if g:
            print(f"  {growth.TYPES[kind]['label']:20}", " ".join(f"{k} {100 * sum(k in r for r in g) / len(g):3.0f}%" for k in TARGETS), f" ({len(g)})")


if __name__ == "__main__":
    main()
