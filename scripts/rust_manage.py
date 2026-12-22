"""Drafts, auctions and careers, Python v Rust: made-up people pick, bid, retain, release and keep wishlists (sensibly
and not), and careers go on for some seasons, in the Python engine; the Rust engine gets the same settings and the same
moves, and what a page would show after every move must be the same, key by key and in order.

    python scripts/rust_manage.py [--cli PATH] [--n 2] [--from 0] [--procs 4] [--only NAME]

--n: seeds a case. Give it a build with the system's maths, as Python's (see scripts/rust_captain.py). One thing may
differ: which player the planner says a new one "replaces" when several drop out of the XI, as Python takes any of a set.
"""
from __future__ import annotations

import argparse
import json
import random
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import career, state_career, test_career  # noqa: E402
from engine.auction import Auction, league_data, season_pool, years_pool  # noqa: E402
from engine.draft import DEFAULT_TEAMS, Draft  # noqa: E402
from engine.tournament import play_tournament  # noqa: E402

EXE = ROOT / "rust" / "target" / "sys" / "debug" / ("cricket.exe" if sys.platform == "win32" else "cricket")
FULL = ["India", "Australia", "England", "Pakistan", "South Africa", "West Indies", "New Zealand", "Sri Lanka"]


def plain(x):
    """As it reads after JSON."""
    return json.loads(json.dumps(x))


# ------------------------------------------------------------------------------------------------ drafts

def draft_case(r: random.Random, fmt: str, people: int) -> tuple[dict, list]:
    y1 = r.randrange(*{"t20": (2006, 2022), "odi": (1975, 2020), "test": (1890, 2020)}[fmt])
    y2 = min(2025, y1 + r.randrange(2, 12))
    k = r.randrange(2, 9)
    teams = r.sample(DEFAULT_TEAMS, k)
    users = r.sample(teams, min(people, k))
    a = {"kind": "draft", "fmt": fmt, "y1": y1, "y2": y2, "teams": teams, "user": users[0] if people == 1 else None,
         "users": users if people > 1 else [], "seed": r.randrange(1 << 30), "squad": r.choice([15, 15, 11, 18]),
         "source": r.choice(["full", "intl", "leagues"]), "years_mode": r.choice(["blend", "only"]), "picks": []}
    out = []
    try:
        d = Draft(fmt, y1, y2, teams, a["user"], a["source"], a["seed"], a["squad"], years_mode=a["years_mode"],
                  users=a["users"] or None)
    except ValueError as e:
        return a, [{"error": str(e)}]
    d.run_cpu()
    out.append(plain(d.state()))
    while not d.done:
        free = [p.id for p in d.available()]
        x = r.random()
        if x < 0.03:
            pick = [r.choice(sorted(d.taken) or ["nobody"]), d.current()]
        elif x < 0.05:
            pick = [r.choice(free), r.choice(teams)]
        else:
            sugg = [p.id for p in d.suggestions(d.current())]
            pick = [r.choice(sugg if r.random() < 0.7 else free[:80]), r.choice([None, d.current()])]
        err = None
        try:
            d.pick(*pick)
        except ValueError as e:
            err = str(e)
        d.run_cpu()
        a["picks"].append(pick)
        out.append({"error": err, "state": plain(d.state())})
    out.append(plain({"pool": [p.row() for p in d.pool], "log": d.log, "specs": d.team_specs()}))
    return a, out


# ------------------------------------------------------------------------------------------------ auctions

def answer(r: random.Random, q: dict) -> dict:
    """What a made-up person says to a question: often what is suggested, sometimes nonsense."""
    kind = q["kind"]
    ids = lambda rows: [p["id"] for p in rows]
    if kind in ("retain", "release"):
        rows = ids(q["candidates"] if kind == "retain" else q["squad"])
        x = r.random()
        if x < 0.5:
            return {"ids": q["suggested"]}
        if x < 0.6:
            return {"ids": ["nobody"]}
        return {"ids": r.sample(rows, r.randrange(0, min(len(rows), 8 if kind == "retain" else 12) + 1))}
    if kind == "nominate":
        return {"ids": q["suggested"] if r.random() < 0.6 else r.sample(ids(q["players"]), min(3, len(q["players"])))}
    if kind == "set":
        return r.choice([{}, {}, {"self": True}])
    if kind == "bid":
        x, worth = r.random(), q["advice"] >= q["next"]
        if x < 0.02:
            return {"skip": r.choice(["set", "set", "all"])}
        if x < 0.06:
            return {"max": max(q["next"], q["advice"] + r.randrange(-60, 120))}
        if x < 0.08:
            return {"max": q["next"] - 5}
        if x < 0.12:
            return {"auto": True}
        if x < 0.13:
            return {"bid": True, "seq": q["seq"] - 1}
        return {"bid": True, "seq": q["seq"]} if worth or x > 0.95 else {"pass": True}
    if kind == "rtm_raise":
        return r.choice([{"amount": r.randrange(q["price"], q["cap"] + 1)}, {}, {"auto": True},
                         {"amount": q["cap"] + 100}])
    return r.choice([{"yes": True}, {"yes": q["advice"] >= q["price"]}, {}, {"auto": True}])


def auction_case(r: random.Random, what: str, people: int, style: str) -> tuple[dict, list]:
    a: dict = {"kind": "auction", "seed": r.randrange(1 << 30), "prev": {}, "kept": None}
    if what in ("t20", "odi", "test"):
        y1 = r.randrange(*{"t20": (2008, 2020), "odi": (1980, 2018), "test": (1930, 2018)}[what])
        teams = r.sample(DEFAULT_TEAMS, r.randrange(3, 9))
        a["pool"] = p = {"fmt": what, "y1": y1, "y2": min(2025, y1 + r.randrange(3, 9)), "teams": teams,
                         "source": r.choice(["full", "intl"] + ["leagues"] * (what == "t20")),
                         "home": r.choice([None, "India", "Australia"]), "years_mode": r.choice(["blend", "only"])}
        pool = years_pool(what, p["y1"], p["y2"], teams, p["source"], p["home"], p["years_mode"])
    else:
        leagues = [lg for lg, v in league_data().items() if len(v["seasons"]) > 1]
        lg = "ipl" if what == "ipl" else r.choice(leagues)
        season = r.choice(league_data()[lg]["seasons"])["season"]
        a["pool"] = {"league": lg, "season": season, "hindsight": r.random() < 0.3}
        pool = season_pool(lg, season, "hindsight" if a["pool"]["hindsight"] else "realistic")
        teams = pool["teams"]
        if r.random() < 0.5 and pool["prev"]:                    # a mini auction
            price = lambda: r.choice([None, None, r.randrange(30, 1500)])
            pool["kept"] = a["kept"] = {t: {pid: price() for pid in ids} for t, ids in pool["prev"].items()
                                        if t in teams}
        elif r.random() < 0.8:
            a["prev"] = None
    users = r.sample(teams, min(people, len(teams)))
    a["users"], a["ops"] = users, []
    out = []
    try:
        x = Auction(pool, user=users[0] if len(users) == 1 else None, prev=a["prev"], seed=a["seed"],
                    users=users if len(users) > 1 else None)
    except ValueError as e:
        return a, [{"error": str(e)}]
    views = lambda: [plain(x.state())] if len(users) < 2 else [plain(x.state(u)) for u in users]
    lots = lambda: plain([y.row() for y in x.lots.values()])
    out.append({"lots": lots(), "state": views(), "to_you": plain(x.to_you())})
    drive(r, x, style, a["ops"], lambda err: out.append({"error": err, "state": views(), "to_you": plain(x.to_you())}))
    out.append({"lots": lots(), "specs": plain(x.team_specs()), "summary": plain(x.summary())})
    return a, out


def drive(r: random.Random, x: Auction, style: str, ops: list, after=lambda err: None) -> None:
    """Made-up people play the auction to its end; what they did goes to ops."""
    while not x.done:
        u = r.choice(sorted(x.questions))
        q = x.questions[u]
        z = r.random()
        if style == "computer":
            op = {"auto": "all"} if x.autos[u] != "all" else {"act": {"ids": q.get("suggested", [])}}
        elif z < (0.3 if style == "wish" else 0.01) and x.autos[u] != "wish":
            op = {"auto": "wish"}
        elif z < 0.25 and style == "wish":
            pid = r.choice([i for i, y in x.lots.items()])
            op = {"wish": [pid, r.choice([None, x.lots[pid].est + r.randrange(-50, 300), 20]), r.random() < 0.3]}
        elif z < 0.28 and style == "wish":
            op = {"pause": r.random() < 0.5}
        elif z < 0.31 and style != "ask":
            op = {"auto": r.choice(["set", "set", "ask"])}
        elif len(ops) > 150 and style != "ask":
            op = {"auto": "all"} if x.autos[u] != "all" else {"act": answer(r, q)}
        else:
            op = {"act": answer(r, q)}
        op["user"] = u
        err = None
        try:
            if "auto" in op:
                x.auto(op["auto"], user=u)
            elif "wish" in op:
                x.set_wish(*op["wish"], user=u)
            elif "pause" in op:
                if x.user:
                    x.pause_sets = op["pause"]
            else:
                x.act(op["act"], user=u)
        except ValueError as e:
            err = str(e)
        ops.append(plain(op))
        after(err)


# ------------------------------------------------------------------------------------------------ careers

def career_case(r: random.Random, kind: str, seasons: int, late: bool = False) -> tuple[dict, list]:
    """late: from the newest season, so the next ones are made up."""
    seed, know = r.randrange(1 << 30), r.choice(["realistic", "realistic", "hindsight", None])
    pick = lambda xs: xs[-1] if late else r.choice(xs)
    if kind == "test":
        year, rounds = pick(test_career.start_years()), r.choice([1, 1, 2])
        all_ = test_career.nations_in(year)
        nations = r.sample(all_, r.randrange(3, 1 + min(5, len(all_)))) if r.random() < 0.7 else []
        new = {"league": "test", "season": year, "nations": nations, "user": r.choice([None, (nations or all_)[0]]),
               "rounds": rounds, "seed": seed}
        make = lambda: test_career.TestCareer(year, nations=nations or None, user=new["user"], rounds=rounds, seed=seed)
        load = test_career.TestCareer.from_json
    elif kind in ("state", "state_ipl"):
        season = pick(sorted(state_career.start_seasons()))
        side = r.choice([t["name"] for t in state_career._presets()[season]["teams"]])
        new = {"league": "sma", "season": season, "user": r.choice([None, side, side]), "seed": seed, "knowledge": know,
               "ipl": kind == "state_ipl", "name": r.choice([None, "Mine"])}
        make = lambda: state_career.StateCareer(season, user=new["user"], seed=seed, name=new["name"], knowledge=know,
                                                ipl=new["ipl"])
        load = state_career.StateCareer.from_json
    else:
        lg = r.choice([k for k, v in league_data().items() if len(v["seasons"]) > 1]) if kind == "league" else kind
        x = pick(league_data()[lg]["seasons"][::-1])
        user = r.choice([None] + [t["franchise"] for t in x["teams"]] * 2)
        new = {"league": lg, "season": x["season"], "user": user, "mega_every": r.choice([1, 2, 3]), "seed": seed,
               "knowledge": know}
        make = lambda: career.Career(lg, x["season"], user=user, mega_every=new["mega_every"], seed=seed, knowledge=know)
        load = career.Career.from_json
    a, out = {"kind": "career", "new": new, "ops": []}, []
    c = make()
    show = lambda **k: out.append(plain({**k, "saved": c.to_json(), "state": c.state(),
                                         "matches": [c.match_total(), c.background_matches()]}))
    show()

    def did(op: dict, res=None) -> None:
        a["ops"].append(op)
        show(result={k: v for k, v in res.items() if k != "matches"} if res else None)
    for _ in range(seasons):
        res = play_tournament(c.specs(), **c.play_args())
        c.record(res, run="a run")
        did({"play": True}, res)
        if kind == "state_ipl":
            did({"ipl": True}, c.play_ipl(run="another run"))
        if r.random() < 0.5:
            c = load(plain(c.to_json()))
            did({"reload": True})
        c.advance()
        did({"advance": True})
        if c.phase == "auction" and (c.user is None or r.random() < 0.4):
            c.auto_auction()
            did({"auction": "auto"})
        elif c.phase == "auction":
            x, moves = c.auction(), []
            drive(r, x, r.choice(["mixed", "wish"]), moves)
            c.apply_auction(x)
            did({"auction": moves}, x.summary())
    return a, out


# ------------------------------------------------------------------------------------------------ comparing

CASES = {
    "draft_t20": lambda r: draft_case(r, "t20", 1),
    "draft_odi": lambda r: draft_case(r, "odi", 1),
    "draft_test": lambda r: draft_case(r, "test", 1),
    "draft_two": lambda r: draft_case(r, r.choice(["t20", "odi", "test"]), 2),
    "draft_none": lambda r: draft_case(r, r.choice(["t20", "odi", "test"]), 0),
    "auction_ipl": lambda r: auction_case(r, "ipl", 1, "ask"),
    "auction_mixed": lambda r: auction_case(r, "league", 1, "mixed"),
    "auction_wish": lambda r: auction_case(r, "league", 1, "wish"),
    "auction_two": lambda r: auction_case(r, "league", 2, "mixed"),
    "auction_computer": lambda r: auction_case(r, "league", 1, "computer"),
    "auction_t20": lambda r: auction_case(r, "t20", 1, "mixed"),
    "auction_odi": lambda r: auction_case(r, "odi", 1, "mixed"),
    "auction_test": lambda r: auction_case(r, "test", 1, "mixed"),
    "career_ipl": lambda r: career_case(r, "ipl", 2),
    "career_ipl_late": lambda r: career_case(r, "ipl", 2, True),
    "career_league": lambda r: career_case(r, "league", 3),
    "career_league_late": lambda r: career_case(r, "league", 3, True),
    "career_state": lambda r: career_case(r, "state", 2),
    "career_state_late": lambda r: career_case(r, "state", 2, True),
    "career_state_ipl": lambda r: career_case(r, "state_ipl", 2),
    "career_state_ipl_late": lambda r: career_case(r, "state_ipl", 2, True),
    "career_test": lambda r: career_case(r, "test", 3),
    "career_test_late": lambda r: career_case(r, "test", 3, True),
    "auction_three": lambda r: auction_case(r, r.choice(["t20", "odi", "test"]), 3, "wish"),
}


def differs(p, q, path: str = "") -> str | None:
    """The first difference, keys in order."""
    if isinstance(p, dict) and isinstance(q, dict):
        if path.startswith(".saved.players."):
            p = {k: p[k] for k in sorted(p)}                 # a record's keys come as they are first set
            q = {k: q[k] for k in sorted(q)}
        if list(p) != list(q):
            return f"{path}: keys {[k for k in p if k not in q] or list(p)} v {[k for k in q if k not in p] or list(q)}"
        for k in p:
            if k == "replaces" and p[k] != q[k] and None not in (p[k], q[k]):
                continue                                     # any of a set: see the note at the top
            if d := differs(p[k], q[k], f"{path}.{k}"):
                return d
        return None
    if isinstance(p, list) and isinstance(q, list):
        if len(p) != len(q):
            return f"{path}: {len(p)} v {len(q)} items"
        return next((d for i, (x, y) in enumerate(zip(p, q)) if (d := differs(x, y, f"{path}[{i}]"))), None)
    return None if p == q and isinstance(p, bool) == isinstance(q, bool) else f"{path}: {p!r} v {q!r}"


def one(job: tuple) -> tuple:
    name, seed, cli = job
    t0 = time.perf_counter()
    args, want = CASES[name](random.Random(f"{name}|{seed}"))
    t1 = time.perf_counter()
    p = subprocess.run([cli, "manage"], input=json.dumps(args) + "\n", capture_output=True, text=True,
                       encoding="utf-8", cwd=ROOT)
    t2 = time.perf_counter()
    if p.returncode:
        return name, seed, len(want), t1 - t0, t2 - t1, p.stderr.strip()[-400:]
    got = [json.loads(x) for x in p.stdout.splitlines() if x]
    if d := next((f"step {i}{d}" for i, (x, y) in enumerate(zip(want, got)) if (d := differs(x, y))), None):
        return name, seed, len(want), t1 - t0, t2 - t1, d
    bad = None if len(got) == len(want) else f"{len(want)} v {len(got)} steps"
    return name, seed, len(want), t1 - t0, t2 - t1, bad


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cli", default=str(EXE))
    ap.add_argument("--n", type=int, default=2)
    ap.add_argument("--from", dest="start", type=int, default=0)
    ap.add_argument("--procs", type=int, default=4)
    ap.add_argument("--only")
    a = ap.parse_args()
    jobs = [(c, s, str(Path(a.cli).resolve())) for s in range(a.start, a.start + a.n) for c in CASES if not a.only or a.only in c]
    bad = steps = 0
    t0 = time.time()
    with ProcessPoolExecutor(a.procs) as ex:
        for name, seed, n, tp, tr, d in ex.map(one, jobs):
            steps += n
            bad += d is not None
            print(f"{name:<21} seed {seed:>3}: {n:>4} steps  Python {tp:5.1f} s  Rust {tr:5.1f} s  {d or 'identical'}",
                  flush=True)
    print(f"{len(jobs) - bad} of {len(jobs)} identical, {steps} steps compared; {time.time() - t0:.0f} s")
    return bad > 0


if __name__ == "__main__":
    sys.exit(main())
