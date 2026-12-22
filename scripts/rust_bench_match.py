"""Match speed, Rust v Python (docs/rust_rewrite_plan.md, phase 4): the same matches played by both engines,
interleaved, best of several rounds, this process and its children pinned to one core at high priority (timings on
a laptop vary 2x otherwise). Rust's time per match leaves out loading the data: `cricket play --time` reports the time spent on
every match after the first, which loads the data. Python plays one match of each kind first for the same reason.

    python scripts/rust_bench_match.py [--rounds 5] [--n 30] [--cli PATH]

Prints a table of ms per match and the ratio.
"""
from __future__ import annotations

import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from engine import simulate_match  # noqa: E402
from tests.test_golden import _ipl, _presets  # noqa: E402

EXE = ROOT / "rust" / "target" / "release" / ("cricket.exe" if sys.platform == "win32" else "cricket")


def pin() -> None:
    """One core, high priority, inherited by the Rust processes started from here."""
    if sys.platform == "win32":
        import ctypes
        h = ctypes.windll.kernel32.GetCurrentProcess()
        ctypes.windll.kernel32.SetProcessAffinityMask(h, 1)
        ctypes.windll.kernel32.SetPriorityClass(h, 0x80)


def kinds() -> dict[str, list[dict]]:
    P = _presets()
    xi = lambda n: {"name": n, "players": P[n][:11]}          # noqa: E731
    sq = lambda n: {"name": n, "squad": P[n]}                 # noqa: E731
    ia, au, io, ao = "India T20 2024", "Australia T20 2024", "India ODI 2023", "Australia ODI 2023"
    ipl = _ipl(2024)
    return {
        "T20, fixed XIs": [dict(team_a=xi(ia), team_b=xi(au), fmt="t20", comp="t20i_full", year=2024)],
        "T20, squads": [dict(team_a=sq(ia), team_b=sq(au), fmt="t20", comp="t20i_full", year=2024,
                             venue="Wankhede Stadium, Mumbai")],
        "T20, rain": [dict(team_a=sq(ia), team_b=sq("England T20 2024"), fmt="t20", comp="t20i_full", year=2024,
                           venue="Kensington Oval, Bridgetown, Barbados", rain_on=True)],
        "IPL, Impact Player": [dict(team_a=ipl[0], team_b=ipl[1], fmt="t20", comp="ipl", year=2024,
                                    venue=ipl[0]["venue"])],
        "T20, weaker captains": [dict(team_a=sq(ia), team_b=sq(au), fmt="t20", comp="t20i_full", year=2024,
                                      skill={ia: "easy", au: "average"})],
        "ODI, fixed XIs": [dict(team_a=xi(io), team_b=xi(ao), fmt="odi", comp="odi_full", year=2023)],
        "ODI, squads": [dict(team_a=sq(io), team_b=sq(ao), fmt="odi", comp="odi_full", year=2023,
                             venue="Melbourne Cricket Ground")],
        "Test, squads": [dict(team_a=sq("India Test 2025"), team_b=sq("Australia Test 2025"), fmt="test",
                              comp="test_full", year=2025, venue="Melbourne Cricket Ground")],
    }


def specs(base: list[dict], n: int) -> list[dict]:
    return [dict(base[k % len(base)], seed=20000 + k) for k in range(n)]


def python_ms(ss: list[dict]) -> float:
    t = time.perf_counter()
    for s in ss:
        simulate_match(s["team_a"], s["team_b"], **{k: v for k, v in s.items() if k not in ("team_a", "team_b")})
    return (time.perf_counter() - t) * 1000 / len(ss)


def rust_ms(cli: Path, ss: list[dict]) -> float:
    """ms per match over all but the first (`--time`)."""
    text = "".join(json.dumps(s) + "\n" for s in ss[:1] + ss)
    run = subprocess.run([str(cli), "play", "--data", str(ROOT / "data"), "--time"], input=text,
                         capture_output=True, text=True, encoding="utf-8")
    assert run.returncode == 0, run.stderr
    return float(run.stderr.strip().splitlines()[-1]) * 1000 / len(ss)


def main() -> int:
    a = sys.argv[1:]
    rounds = int(a[a.index("--rounds") + 1]) if "--rounds" in a else 5
    n = int(a[a.index("--n") + 1]) if "--n" in a else 30
    cli = Path(a[a.index("--cli") + 1]) if "--cli" in a else EXE
    pin()
    rows = []
    for name, base in kinds().items():
        ss = specs(base, n)
        python_ms(ss[:1])                       # loads this kind's data in Python
        best_py, best_rs = float("inf"), float("inf")
        for _ in range(rounds):
            best_py = min(best_py, python_ms(ss))
            best_rs = min(best_rs, rust_ms(cli, ss))
        rows.append((name, best_py, best_rs))
        print(f"{name:24} python {best_py:7.1f} ms   rust {best_rs:6.2f} ms   {best_py / best_rs:5.1f}x", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
