"""The batter's arms stay out of his own body and helmet (webui/b3arms.js): runs tests/arms_check.js in node."""
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_arms():
    node = shutil.which("node")
    if not node:
        print("node is not installed: skipped")
        return
    r = subprocess.run([node, str(ROOT / "tests" / "arms_check.js")], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stdout + r.stderr


if __name__ == "__main__":
    test_arms()
    print("arms: ok")
