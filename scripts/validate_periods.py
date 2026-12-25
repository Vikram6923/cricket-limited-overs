"""Out-of-sample checks of year-range ratings (engine/periods.py) against career-long ratings.

1. Forecast (default): fit on data up to --until, rate every player on the last 1 / 2 / 3 / 5 years before the
   cut, predict every later ball (as validate_ratings.py).
2. Held-out year (--holdout 2012 2016 ...): the use case of historical teams. Leave one calendar year out of the
   fit entirely, rate players on the years around it (Y-w..Y+w, w = 1, 2, 3) and predict the held-out year.
   Career = the same fit without the year range. The baseline factor of the held-out year is the mean of its
   neighbours.

Skill = 1 - MSE / MSE(flat), per player over balls, players with >= --min-balls balls in the test data.
Also prints the fitted tau^2 (how far true period level strays from the career level).

    python scripts/validate_periods.py
    python scripts/validate_periods.py --holdout 2012 2016 2019 2022
"""
from __future__ import annotations

import argparse
import copy
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import build_ratings  # noqa: E402
from build_ratings import METRICS, baselines, fit, load_cells, merge_tiers  # noqa: E402
from engine.periods import period_indexes  # noqa: E402
from validate_ratings import CHECK, predict, score  # noqa: E402

WINDOWS = (1, 2, 3, 5)
SCALES = (0.05, 0.1, 0.2)   # held-out mode: multiples of the fitted tau^2 to compare


def with_indexes(r: dict, index_of) -> dict:
    """Copy of the fit whose phase indexes are scaled by a player's index over some of his cricket / his career's.
    index_of(side, career) -> {player number: {metric: index}}."""
    out = copy.copy(r)
    out["phase"] = {"bat": {}, "bowl": {}}
    for side in ("bat", "bowl"):
        career = {i: {m: r[side][m][i] for m in METRICS} for i in range(len(r[side + "_ids"]))}
        idx = index_of(side, career)
        for m in METRICS:
            out["phase"][side][m] = {}
            for ph in build_ratings.PHASES:     # the phases of the format just fitted
                base = r["phase"][side][m][ph]
                new = list(base["idx"])
                for i, d in idx.items():
                    if career[i][m]:
                        new[i] *= d[m] / career[i][m]
                out["phase"][side][m][ph] = {**base, "idx": new}
    return out


def by_player(rows: dict) -> dict:
    """{(player, key): row} as {player: {key: row}}"""
    out = defaultdict(dict)
    for (i, k), row in rows.items():
        out[i][k] = row
    return out


def with_period(r: dict, y1: int, y2: int, tau_scale: float = 1.0) -> tuple[dict, dict]:
    """The fit with each player's rating of the years y1-y2, and the spreads (tau) used."""
    taus = {}

    def index_of(side, career):
        idx, taus[side], _ = period_indexes(by_player(r["years"][side]), career, y1, y2, tau_scale)
        return idx
    return with_indexes(r, index_of), taus


def holdout(fmt: str, years: list[int], min_balls: int) -> None:
    data = merge_tiers(load_cells(fmt))
    base_all = baselines(data["cells"], data["extras"], data["other"])
    combos = [(w, k) for w in (1, 2, 3) for k in SCALES]
    names = ["career"] + [f"Y-{w}..Y+{w} tau x{k}" for w, k in combos]
    tot = {n: defaultdict(lambda: [0.0, 0.0]) for n in names + ["flat"]}   # (side, m) -> [sum mse*n, sum n]
    print(f"\n=== {fmt.upper()}: held-out years {years}; players with >= {min_balls} balls in the held-out year")
    for year in years:
        test = {k: v for k, v in data["cells"].items() if k[3] == year}
        r = fit(fmt, exclude=(year,), verbose=False)
        known = set(r["bat_ids"]) | set(r["bowl_ids"])
        variants = [("career", r)]
        taus = []
        for w, k in combos:
            rv, t = with_period(r, year - w, year + w, k)
            variants.append((f"Y-{w}..Y+{w} tau x{k}", rv))
            taus.append(t)
        rows = {"flat": score(predict(None, test, base_all, flat=True), min_balls, known)}
        for name, rv in variants:
            rows[name] = score(predict(rv, test, base_all, fmt=fmt, held_out=year), min_balls, known)
        print(f"  {year} done", flush=True)
        for n, sc in rows.items():
            for key, v in sc.items():
                tot[n][key][0] += v
                tot[n][key][1] += 1
    hdr = "".join(f"{s[:4]} {m:>5}".rjust(12) for s in ("bat", "bowl") for m in CHECK)
    print(f"{'mean skill vs flat (higher = better)':38}{hdr}")
    flat = {k: v[0] / v[1] for k, v in tot["flat"].items()}
    for n in names:
        row = "".join(f"{(1 - tot[n][(s, m)][0] / tot[n][(s, m)][1] / flat[(s, m)]) * 100:11.1f}%"
                      for s in ("bat", "bowl") for m in CHECK)
        print(f"{n:38}{row}")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--format", choices=["odi", "t20", "test"], action="append")
    ap.add_argument("--until", type=int, default=2023)
    ap.add_argument("--min-balls", type=int, default=120)
    ap.add_argument("--holdout", type=int, nargs="+", help="held-out-year mode: these years")
    args = ap.parse_args(argv)
    for fmt in args.format or ["odi", "t20"]:
        if args.holdout:
            holdout(fmt, args.holdout, args.min_balls)
            continue
        data = merge_tiers(load_cells(fmt))
        base_all = baselines(data["cells"], data["extras"], data["other"])
        test = {k: v for k, v in data["cells"].items() if k[3] > args.until}
        r = fit(fmt, until=args.until, verbose=False)
        known = set(r["bat_ids"]) | set(r["bowl_ids"])
        flat = score(predict(None, test, base_all, flat=True), args.min_balls, known)
        print(f"\n=== {fmt.upper()}: train <= {args.until}, test {args.until + 1}+; "
              f"players with >= {args.min_balls} test balls")
        hdr = "".join(f"{s[:4]} {m:>5}".rjust(12) for s in ("bat", "bowl") for m in CHECK)
        print(f"{'skill vs flat (higher = better)':32}{hdr}")
        variants = [("career", r, None)]
        for w in WINDOWS:
            rv, taus = with_period(r, args.until - w + 1, args.until)
            variants.append((f"last {w} year{'s' if w > 1 else ''}", rv, taus))
        for name, rv, taus in variants:
            sc = score(predict(rv, test, base_all, fmt=fmt), args.min_balls, known)
            row = "".join(f"{(1 - sc[(s, m)] / flat[(s, m)]) * 100:11.1f}%" for s in ("bat", "bowl") for m in CHECK)
            print(f"{name:32}{row}")
        print("fitted tau^2 (period vs career):")
        for name, _, taus in variants[1:]:
            print(f"  {name:14}" + "  ".join(f"{s} {m} {taus[s][m]:.4f}" for s in ("bat", "bowl") for m in ("runs", "wkt")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
