"""Check that the Rust engine builds every player exactly as Python's data.player does (docs/rust_rewrite_plan.md,
phase 2).

    python scripts/rust_players.py                       T20 and ODI, all cases (about 150,000 players)
    python scripts/rust_players.py --formats t20 --quick  rated players only, no year ranges
    python scripts/rust_players.py --cli PATH             a cricket binary other than rust/target/release/cricket

Cases, for each format: every rated player; every player rated only in another format (a stand-in, estimated by
engine/stand_in.py); a few unknown ids; and every one of those rated on several year ranges in both modes
("blend", "only"), including years before ball-by-ball coverage. A few cases pass a name and a team.

The Rust side (`cricket players`) reads the cases on stdin and writes one player a line; this script compares each
field with Python's `dataclasses.asdict(player)`: same keys in the same order, same types, floats bit for bit.
It stops after 20 differences and prints them.
"""
from __future__ import annotations

import argparse
import dataclasses
import json
import math
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine.data import player, ratings  # noqa: E402

# (first, last, mode): ranges of every kind (early careers, recent years, before ball-by-ball records)
PERIODS = [(2005, 2009, "blend"), (2010, 2014, "only"), (2016, 2019, "blend"), (2021, 2025, "only"),
           (1996, 2001, "blend"), (1990, 2001, "only")]
OTHER = {"t20": ("odi", "test"), "odi": ("t20", "test")}


def cases(fmt: str, quick: bool) -> list[tuple]:
    rated = list(ratings(fmt)["players"])
    stand_ins = [] if quick else sorted({p for o in OTHER[fmt] for p in ratings(o)["players"]} - set(rated))
    ids = rated + stand_ins + ["no-such-player", "00000000"]
    out = [(fmt, p, None, None, None, None, None) for p in ids]
    out += [(fmt, "no-such-player", None, None, None, "Somebody", "India"), (fmt, rated[0], None, None, None, "X", "")]
    if not quick:
        for y1, y2, mode in PERIODS:
            out += [(fmt, p, y1, y2, mode, None, None) for p in ids]
    return out


def norm(v):
    """A value as a comparable form that tells ints from floats and keeps dict order."""
    if isinstance(v, bool) or v is None or isinstance(v, str):
        return v
    if isinstance(v, int):
        return ("int", v)
    if isinstance(v, float):
        return ("float", v.hex() if math.isfinite(v) else repr(v))
    if isinstance(v, dict):
        return ("dict", [(k, norm(x)) for k, x in v.items()])
    if isinstance(v, (list, tuple)):
        return ("list", [norm(x) for x in v])
    raise TypeError(type(v))


def diff(a, b, path="") -> list[str]:
    """Where two normalised values differ."""
    if a == b:
        return []
    if isinstance(a, tuple) and isinstance(b, tuple) and a[0] == b[0] == "dict":
        ka, kb = [k for k, _ in a[1]], [k for k, _ in b[1]]
        if ka != kb:
            return [f"{path}: keys {ka} v {kb}"]
        return [d for (k, x), (_, y) in zip(a[1], b[1]) for d in diff(x, y, f"{path}.{k}")]
    return [f"{path}: python {a!r} rust {b!r}"]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--formats", nargs="+", default=["t20", "odi"], choices=["t20", "odi"])
    ap.add_argument("--quick", action="store_true", help="rated players only, no year ranges")
    ap.add_argument("--cli", type=Path, default=ROOT / "rust" / "target" / "release" / "cricket")
    args = ap.parse_args()

    todo = [c for fmt in args.formats for c in cases(fmt, args.quick)]
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".tsv", delete=False) as f:
        for c in todo:
            f.write("\t".join("" if x is None else str(x) for x in c) + "\n")
        case_file = Path(f.name)
    t = time.perf_counter()
    with case_file.open(encoding="utf-8") as stdin:
        rust = subprocess.run([str(args.cli), "players", "--data", str(ROOT / "data")], stdin=stdin,
                              capture_output=True, text=True, encoding="utf-8")
    t_rust = time.perf_counter() - t
    case_file.unlink()
    if rust.returncode:
        sys.exit(f"cricket players failed:\n{rust.stderr}")
    lines = rust.stdout.splitlines()
    if len(lines) != len(todo):
        sys.exit(f"{len(todo)} cases, {len(lines)} players from Rust")

    t = time.perf_counter()
    bad, by_kind = [], {}
    for (fmt, pid, y1, y2, mode, name, team), line in zip(todo, lines):
        years = (y1, y2) if y1 else None
        p = player(fmt, pid, name=name, team=team, years=years, years_mode=mode or "blend")
        d = diff(norm(dataclasses.asdict(p)), norm(json.loads(line)))
        kind = (fmt, "estimated" if p.estimated_from else "rated" if p.rated_bat or p.rated_bowl else "unrated",
                "years" if years else "career")
        by_kind[kind] = by_kind.get(kind, 0) + 1
        if d:
            bad.append((fmt, pid, years, mode, d))
            if len(bad) >= 20:
                break
    t_py = time.perf_counter() - t
    for kind, n in sorted(by_kind.items()):
        print(f"  {' '.join(kind):<28} {n:>7}")
    print(f"{len(todo)} players compared; Rust {t_rust:.1f} s (incl. start and loading), Python {t_py:.1f} s")
    for fmt, pid, years, mode, d in bad:
        print(f"DIFFERS {fmt} {pid} {years} {mode}:")
        for x in d[:8]:
            print("    " + x)
    if bad:
        sys.exit(1)
    print("ok: every player identical")


if __name__ == "__main__":
    main()
