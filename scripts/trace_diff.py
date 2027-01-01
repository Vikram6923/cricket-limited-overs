"""Play the same matches in Python and in Rust and compare them ball by ball (docs/rust_rewrite_plan.md, section 4).

    python scripts/trace_diff.py [CASE ...] [--cli PATH] [--keep DIR]

CASE: a case of tests/test_golden.py (t20i_xi, flags_off, ...), optionally with match numbers from 1
(t20i_xi:1 or t20i_xi:1-3); default: the cases ported so far. For each match, Python is traced
(scripts/trace_match.py) and Rust plays the same spec (`cricket play --trace`); the script reports the first record
where they differ, with the balls before it, and then compares the golden test's facts of the two cards. --keep
writes the specs, traces and cards there.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

import trace_match  # noqa: E402
from tests.test_golden import _ipl, _presets, facts  # noqa: E402

PORTED = ["t20i_xi", "flags_off", "t20i_squads_venue", "t20i_rain", "ipl_impact", "ipl_2019_no_impact",
          "classic_t20", "weaker_captains", "odi_xi", "odi_squads_venue", "odi_rain", "classic_odi", "classic_pre2002"]
TIES = "super_over"                 # not a golden case: matches that end in super overs
PITCH = "prepared_pitch"            # every prepared surface
TWICE = "same_men"                  # India of two years: some men are in both teams


def competitions() -> dict:
    """The golden cases that are a series or a tournament: case -> (cricket command, the call's arguments). Their
    matches depend on earlier results (who reaches the final), so they are run whole, not as match specs."""
    P = _presets()
    sq = lambda n: {"name": n, "squad": P[n]}                 # noqa: E731
    return {"series": ("series", dict(team_a=sq("India ODI 2023"), team_b=sq("Australia ODI 2023"), n=3, fmt="odi",
                                      comp="odi_full", year=2023, seed=800)),
            "tournament": ("tournament", dict(teams=[sq(n) for n in ("India T20 2024", "Australia T20 2024",
                                                                     "England T20 2024", "South Africa T20 2024")],
                                              fmt="t20", comp="t20i_full", year=2024, knockout="final", rain=True,
                                              seed=900))}


def specs(case: str) -> list[dict]:
    """The matches of a golden case as simulate_match specs (cases that are single simulate_match calls only)."""
    P = _presets()
    xi = lambda n: {"name": n, "players": P[n][:11]}          # noqa: E731
    ia, au = "India T20 2024", "Australia T20 2024"
    io, ao = "India ODI 2023", "Australia ODI 2023"
    if case == "t20i_xi":
        return [dict(team_a=xi(ia), team_b=xi(au), fmt="t20", comp="t20i_full", year=2024, seed=s) for s in range(1, 9)]
    if case == TIES:
        return ([dict(specs("t20i_xi")[0], seed=s) for s in (1010, 1025, 1131, 1198, 1231, 1370, 1531, 1627, 1671)]
                + [dict(specs("odi_xi")[0], seed=s) for s in (1106, 1163, 1752, 1995)])
    if case == PITCH:
        from engine.conditions import SURFACES, prepared_pitch
        return [dict(specs(c)[0], seed=40 + i, pitch=prepared_pitch(k), venue=v)
                for i, k in enumerate(SURFACES) for c, v in (("t20i_xi", "Eden Park, Auckland"), ("odi_xi", None))]
    if case == TWICE:
        from engine.history import historical_team
        old, new = (dict(historical_team("odi", "India", *y), name=f"India {y[0]}") for y in ((2011, 2012), (2013, 2016)))
        return [dict(team_a=old, team_b=new, fmt="odi", comp="odi_full", year=2013, seed=s) for s in (70, 71, 72)]
    sq = lambda n: {"name": n, "squad": P[n]}                 # noqa: E731
    if case == "t20i_squads_venue":
        pairs = [(ia, au), ("England T20 2024", "Pakistan T20 2024"), ("South Africa T20 2024", "New Zealand T20 2024"),
                 ("West Indies T20 2024", "Afghanistan T20 2024")]
        return [dict(team_a=sq(a), team_b=sq(b), fmt="t20", comp="t20i_full", year=2024,
                     venue="Wankhede Stadium, Mumbai", seed=100 + s) for s, (a, b) in enumerate(pairs)]
    if case == "t20i_rain":
        return [dict(team_a=sq(ia), team_b=sq("England T20 2024"), fmt="t20", comp="t20i_full", year=2024,
                     venue="Kensington Oval, Bridgetown, Barbados", rain_on=True, seed=s) for s in range(200, 208)]
    if case == "ipl_impact":
        ipl = _ipl(2024)
        return [dict(team_a=ipl[i], team_b=ipl[i + 1], fmt="t20", comp="ipl", year=2024, venue=ipl[i]["venue"],
                     seed=400 + i) for i in range(0, 8, 2)]
    if case == "ipl_2019_no_impact":
        t = _ipl(2019)[:2]
        return [dict(team_a=t[0], team_b=t[1], fmt="t20", comp="ipl", year=2019, seed=s) for s in (450, 451)]
    if case == "classic_t20":
        from engine.history import historical_team
        t1, t2 = historical_team("t20", "India", 2007, 2010), historical_team("t20", "Pakistan", 2007, 2010)
        return [dict(team_a=t1, team_b=t2, fmt="t20", comp="t20i_full", year=2009, seed=s) for s in (520, 521)]
    if case == "weaker_captains":
        return [dict(team_a=sq(ia), team_b=sq(au), fmt="t20", comp="t20i_full", year=2024, seed=600 + i,
                     skill={ia: lvl, au: "average"}) for i, lvl in enumerate(("easy", "average", "easy"))]
    if case == "odi_xi":
        return [dict(team_a=xi(io), team_b=xi(ao), fmt="odi", comp="odi_full", year=2023, seed=s) for s in range(11, 17)]
    if case == "odi_squads_venue":
        return [dict(team_a=sq(io), team_b=sq(ao), fmt="odi", comp="odi_full", year=2023,
                     venue="Melbourne Cricket Ground", seed=s) for s in (21, 22, 23)]
    if case == "odi_rain":
        return [dict(team_a=sq(io), team_b=sq(ao), fmt="odi", comp="odi_full", year=2023,
                     venue="R Premadasa Stadium, Colombo", rain_on=True, seed=s) for s in range(300, 308)]
    if case in ("classic_odi", "classic_pre2002"):
        from engine.history import historical_team
        if case == "classic_odi":
            aus, ind = historical_team("odi", "Australia", 2003, 2007), historical_team("odi", "India", 2011, 2011)
            return [dict(team_a=aus, team_b=ind, fmt="odi", comp="odi_full", year=2011, seed=s) for s in (500, 501)]
        old = historical_team("odi", "West Indies", 1979, 1984)
        only = historical_team("odi", "India", 2011, 2011, years_mode="only")
        return [dict(team_a=old, team_b=only, fmt="odi", comp="odi_full", year=1983, seed=510)]
    if case == "flags_off":
        off = {k: False for k in ("use_situation", "use_plan", "use_venue", "use_pitch", "use_matchups", "use_spin",
                                   "use_reactive", "use_depth")}
        return [dict(team_a=xi(ia), team_b=xi(au), fmt="t20", comp="t20i_full", year=2024, seed=700, **off),
                dict(team_a=xi(io), team_b=xi(ao), fmt="odi", comp="odi_full", year=2023, seed=701, overs=30,
                     toss="b", decision="bowl")]
    raise SystemExit(f"case {case!r} is not ported to Rust yet")


def parse(arg: str) -> tuple[str, list[int] | None]:
    case, _, nums = arg.partition(":")
    if not nums:
        return case, None
    lo, _, hi = nums.partition("-")
    return case, list(range(int(lo), int(hi or lo) + 1))


def first_diff(py: list, rs: list) -> int | None:
    for i, (a, b) in enumerate(zip(py, rs)):
        if a != b:
            return i
    return None if len(py) == len(rs) else min(len(py), len(rs))


def show(recs: list, i: int, who: str) -> str:
    lines = [f"  {who}:"]
    for j in range(max(0, i - 3), min(len(recs), i + 1)):
        lines.append(f"    {'>' if j == i else ' '} {json.dumps(recs[j])}")
    if i >= len(recs):
        lines.append("    > (no more records)")
    return "\n".join(lines)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cases", nargs="*")
    ap.add_argument("--cli", type=Path, default=ROOT / "rust" / "target" / "release" / "cricket.exe")
    ap.add_argument("--keep", type=Path)
    args = ap.parse_args()
    todo = []
    for arg in args.cases or [*PORTED, TIES, PITCH, TWICE]:
        case, nums = parse(arg)
        ss = specs(case)
        for n in nums or range(1, len(ss) + 1):
            todo.append((f"{case}:{n}", ss[n - 1]))
    tmp = args.keep or Path(tempfile.mkdtemp(prefix="trace_diff_"))
    tmp.mkdir(parents=True, exist_ok=True)
    # Rust: all matches in one run
    rs_trace = tmp / "rust.jsonl"
    run = subprocess.run([str(args.cli), "play", "--data", str(ROOT / "data"), "--trace", str(rs_trace)],
                         input="".join(json.dumps(s) + "\n" for _, s in todo), capture_output=True, text=True,
                         encoding="utf-8")
    if run.returncode:
        sys.exit(f"cricket play failed:\n{run.stderr}")
    rs_cards = [json.loads(x) for x in run.stdout.splitlines()]
    rs_recs: list[list] = [[] for _ in todo]
    for line in rs_trace.read_text(encoding="utf-8").splitlines():
        r = json.loads(line)
        rs_recs[r.pop("match")].append(r)
    bad = 0
    for k, (name, spec) in enumerate(todo):
        card, recs = trace_match.trace(spec)
        if args.keep:
            stem = name.replace(":", "_")
            (tmp / f"{stem}.spec.json").write_text(json.dumps(spec), encoding="utf-8")
            (tmp / f"{stem}.py.jsonl").write_text("".join(json.dumps(r) + "\n" for r in recs), encoding="utf-8")
            (tmp / f"{stem}.py.card.json").write_text(json.dumps(card), encoding="utf-8")
            (tmp / f"{stem}.rs.card.json").write_text(json.dumps(rs_cards[k]), encoding="utf-8")
        i = first_diff(recs, rs_recs[k])
        balls = sum(r["t"] == "ball" for r in recs)
        draws = recs[-1]["draws"] if recs else {}
        if i is not None:
            bad += 1
            print(f"{name}: traces differ at record {i} of {len(recs)} (Python) / {len(rs_recs[k])} (Rust)")
            print(show(recs, i, "Python"))
            print(show(rs_recs[k], i, "Rust"))
            continue
        fp, fr = facts(card), facts(rs_cards[k])
        if fp != fr:
            bad += 1
            keys = [x for x in fp if fp[x] != fr.get(x)]
            print(f"{name}: same balls, but the cards' facts differ in {keys}")
            for x in keys:
                print(f"  Python {x}: {json.dumps(fp[x])[:400]}\n  Rust   {x}: {json.dumps(fr.get(x))[:400]}")
            continue
        whole = json.loads(json.dumps(card))
        if whole != rs_cards[k]:
            bad += 1
            print(f"{name}: same balls and facts, but the cards differ in "
                  f"{[x for x in {**whole, **rs_cards[k]} if whole.get(x) != rs_cards[k].get(x)]}")
            continue
        print(f"{name}: identical ({balls} balls, draws {draws}); {card['result']['text']}")
    print(f"{len(todo) - bad} of {len(todo)} matches identical")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
