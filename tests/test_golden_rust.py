"""Golden test for the Rust engine (docs/rust_rewrite_plan.md, section 4): the cases ported so far, played by
`cricket play` (rust/), must give the facts recorded in tests/golden/limited_overs.json, through the same facts()
and digest() as tests/test_golden.py.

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

from tests.test_golden import GOLDEN, digest  # noqa: E402
from trace_diff import PORTED, specs  # noqa: E402

EXE = ROOT / "rust" / "target" / "release" / ("cricket.exe" if sys.platform == "win32" else "cricket")


def play(cli: Path, ss: list[dict]) -> list[dict]:
    run = subprocess.run([str(cli), "play", "--data", str(ROOT / "data")], capture_output=True, text=True,
                         encoding="utf-8", input="".join(json.dumps(s) + "\n" for s in ss))
    assert run.returncode == 0, f"cricket play failed:\n{run.stderr}"
    return [json.loads(x) for x in run.stdout.splitlines()]


def test_ported_cases_match_golden(cli: Path = EXE) -> list[str]:
    want = json.loads(GOLDEN.read_text(encoding="utf-8"))
    bad = []
    for case in PORTED:
        got = digest(play(cli, specs(case)))
        if got["sha256"] != want[case]["sha256"]:
            diff = [f"    match {i + 1}: golden {w}\n             rust   {g}"
                    for i, (w, g) in enumerate(zip(want[case]["results"], got["results"])) if w != g]
            bad.append(f"  {case}:\n" + ("\n".join(diff) if diff else "    same results, other facts differ"))
    assert not bad, "the Rust engine does not play these golden cases as recorded:\n" + "\n".join(bad)
    return PORTED


if __name__ == "__main__":
    cli = Path(sys.argv[sys.argv.index("--cli") + 1]) if "--cli" in sys.argv else EXE
    if not cli.exists():
        print(f"skipped: no Rust build at {cli.relative_to(ROOT) if cli.is_relative_to(ROOT) else cli}")
        sys.exit(0)
    cases = test_ported_cases_match_golden(cli)
    n = sum(len(json.loads(GOLDEN.read_text(encoding="utf-8"))[c]["results"]) for c in cases)
    print(f"ok: {n} matches in {len(cases)} cases ({', '.join(cases)}) identical to the golden file")
