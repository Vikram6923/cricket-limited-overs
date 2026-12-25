"""How sides bat in a super over (engine/situation.py: Situation.super_over).

    python -m engine.fit.fit_super_over        -> data/engine/super_over.json

The situation tables know innings of 20 or 50 overs. A super over is one over with two wickets, so read there it
looks like the first over of a full innings, and a side needing 20 off 6 batted like one needing 2. Every real
super over since 2012 (T20 internationals and the leagues) gives, for each metric,

    multiplier = observed / (death-overs baseline x batter index x bowler index)

once for the side batting first, and for the chase by the runs still needed for each ball left (NEED_EDGES). A
chase group is shrunk by SHRINK_BALLS pseudo-balls towards the chase as a whole, and that towards the side batting
first: there are only about 70 super overs. Settling in is not applied on top: these are all fresh batters.
ODIs have had six, so theirs are the T20 multipliers x the ratio of the two formats' death-overs baselines
("odi_scale"): a super over is the same six balls in either format.
"""
from __future__ import annotations

import json
from collections import defaultdict

from engine.fit.fit_situation import CFG, METRICS, ROOT, bucket, iter_matches, load_ratings

OUT = ROOT / "data" / "engine" / "super_over.json"
NEED_EDGES = [1.0, 2.0, 3.0]              # runs needed per ball left (inclusive upper bounds)
SHRINK_BALLS = 60
BOWLER_WICKETS = ("bowled", "caught", "caught and bowled", "lbw", "stumped", "hit wicket")
NOT_OUT = ("retired hurt", "retired not out")
BASE_KEY = {"run_out": "other_out"}       # the baseline's name for a metric, where it differs


def collect() -> tuple[dict, dict, dict, int]:
    """Observed and expected counts and balls: "first", or the chase's need group -> [per metric]."""
    base, bat, bowl, ro = load_ratings("t20")
    act, exp, balls = defaultdict(lambda: [0.0] * len(METRICS)), defaultdict(lambda: [0.0] * len(METRICS)), defaultdict(int)
    n = 0
    for comp, _full, yr, m in iter_matches(CFG["t20"]):
        overs = [i for i in m.get("innings", []) if i.get("super_over")]
        bp = ((base.get(comp) or {}).get(str(yr)) or {}).get("death")
        if not overs or not bp:
            continue
        reg = m["info"]["registry"]["people"]
        n += len(overs) // 2
        for k, inn in enumerate(overs):
            target = sum(d["runs"]["total"] for ov in overs[k - 1]["overs"] for d in ov["deliveries"]) + 1 if k % 2 else None
            runs = legal = 0
            free = False
            for d in (d for ov in inn["overs"] for d in ov["deliveries"]):
                ex = d.get("extras", {})
                wide, nb = "wides" in ex, "noballs" in ex
                bid, wid = reg.get(d["batter"]), reg.get(d["bowler"])
                if not wide and not nb and not free and bid in bat and wid in bowl:
                    bi, wi = bat[bid]["death"], bowl[wid]["death"]
                    kinds = [w["kind"] for w in d.get("wickets", [])]
                    br = d["runs"]["batter"]
                    seen = (br, any(x in BOWLER_WICKETS for x in kinds), br == 0,
                            br == 4 and not d["runs"].get("non_boundary"), br == 6, "run out" in kinds)
                    key = "first" if target is None else bucket((target - runs) / max(6 - legal, 1), NEED_EDGES)
                    for j, mt in enumerate(METRICS):
                        act[key][j] += seen[j]
                        exp[key][j] += (bp["other_out"] * ro.get(bid, 1.0) if mt == "run_out"
                                        else bp[mt] * bi[mt] * wi[mt])
                    balls[key] += 1
                free = nb or (free and wide)
                runs += d["runs"]["total"]
                legal += not wide and not nb
    return act, exp, balls, n


def shrunk(a: list, e: list, n: int, prior: list) -> list:
    """Observed / expected with SHRINK_BALLS pseudo-balls at the prior."""
    out = []
    for j in range(len(METRICS)):
        k = SHRINK_BALLS * e[j] / n if n else 1.0
        out.append((a[j] + k * prior[j]) / (e[j] + k))
    return out


def odi_scale() -> dict:
    """T20 over ODI death-overs baselines between full members, the mean over the years both have."""
    t, o = load_ratings("t20")[0]["t20i_full"], load_ratings("odi")[0]["odi_full"]
    ys = [y for y in t if y in o and int(y) >= 2012]
    out = {}
    for mt in METRICS:
        b = BASE_KEY.get(mt, mt)
        out[mt] = round(sum(t[y]["death"][b] / o[y]["death"][b] for y in ys) / len(ys), 4)
    return out


def main() -> int:
    act, exp, balls, n = collect()
    row = lambda v: {mt: round(x, 4) for mt, x in zip(METRICS, v)}
    first = shrunk(act["first"], exp["first"], balls["first"], [1.0] * len(METRICS))
    groups = range(len(NEED_EDGES) + 1)
    tot = lambda d: [sum(d[g][j] for g in groups) for j in range(len(METRICS))]
    chase = shrunk(tot(act), tot(exp), sum(balls[g] for g in groups), first)
    out = {"super_overs": n, "need_edges": NEED_EDGES, "first": row(first),
           "chase": [row(shrunk(act[g], exp[g], balls[g], chase)) for g in groups],
           "balls": {"first": balls["first"], "chase": [balls[g] for g in groups]}, "odi_scale": odi_scale()}
    OUT.write_text(json.dumps(out, indent=1), encoding="utf-8")
    print(json.dumps(out, indent=1))
    print(f"-> {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
