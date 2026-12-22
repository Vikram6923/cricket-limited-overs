"""Golden test for the Rust engine (docs/rust_rewrite_plan.md, section 4): every case, played by `cricket play`,
`cricket series` and `cricket tournament` (rust/), must give the facts recorded in tests/golden/limited_overs.json and
tests/golden/tests.json, through the same facts() and digest() as tests/test_golden.py and tests/test_golden_tests.py.

    python tests/test_golden_rust.py [--cli PATH]

Skipped (exit 0) when there is no Rust build, as on CI: build it with `cargo build --release` in rust/.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from tests import test_golden_tests as T  # noqa: E402
from tests.test_golden import GOLDEN, digest  # noqa: E402
from trace_diff import PORTED, competitions, specs  # noqa: E402

EXE = ROOT / "rust" / "target" / "release" / ("cricket.exe" if sys.platform == "win32" else "cricket")


def play(cli: Path, ss: list[dict]) -> list[dict]:
    run = subprocess.run([str(cli), "play", "--data", str(ROOT / "data")], capture_output=True, text=True,
                         encoding="utf-8", input="".join(json.dumps(s) + "\n" for s in ss))
    assert run.returncode == 0, f"cricket play failed:\n{run.stderr}"
    return [json.loads(x) for x in run.stdout.splitlines()]


def run_competition(cli: Path, command: str, args: dict) -> dict:
    """`cricket series` / `cricket tournament`: the whole result of one call."""
    run = subprocess.run([str(cli), command, "--data", str(ROOT / "data")], capture_output=True, text=True,
                         encoding="utf-8", input=json.dumps(args) + "\n")
    assert run.returncode == 0, f"cricket {command} failed:\n{run.stderr}"
    return json.loads(run.stdout)


def test_ported_cases_match_golden(cli: Path = EXE) -> list[str]:
    want = json.loads(GOLDEN.read_text(encoding="utf-8"))
    bad = []
    comps = competitions()
    for case in PORTED + list(comps):
        cards = (run_competition(cli, *comps[case])["matches"] if case in comps else play(cli, specs(case)))
        got = digest(cards)
        if got["sha256"] != want[case]["sha256"]:
            diff = [f"    match {i + 1}: golden {w}\n             rust   {g}"
                    for i, (w, g) in enumerate(zip(want[case]["results"], got["results"])) if w != g]
            bad.append(f"  {case}:\n" + ("\n".join(diff) if diff else "    same results, other facts differ"))
    assert not bad, "the Rust engine does not play these golden cases as recorded:\n" + "\n".join(bad)
    return PORTED + list(comps)


def test_golden_tests_match(cli: Path = EXE) -> list[str]:
    """The Test matches of tests/test_golden_tests.py."""
    cases = T.specs()
    cards = iter(play(cli, [s for ss in cases.values() for s in ss]))
    T.check({c: T.digest([next(cards) for _ in ss]) for c, ss in cases.items()}, "the Rust engine does not play Tests")
    return list(cases)


if __name__ == "__main__":
    cli = Path(sys.argv[sys.argv.index("--cli") + 1]) if "--cli" in sys.argv else EXE
    if not cli.exists():
        print(f"skipped: no Rust build at {cli.relative_to(ROOT) if cli.is_relative_to(ROOT) else cli}")
        sys.exit(0)
    cases = test_ported_cases_match_golden(cli)
    n = sum(len(json.loads(GOLDEN.read_text(encoding="utf-8"))[c]["results"]) for c in cases)
    print(f"ok: {n} matches in {len(cases)} cases ({', '.join(cases)}) identical to the golden file")
    cases = test_golden_tests_match(cli)
    n = sum(len(v["results"]) for v in json.loads(T.GOLDEN.read_text(encoding="utf-8")).values())
    print(f"ok: {n} Tests in {len(cases)} cases ({', '.join(cases)}) identical to the golden file")
