"""The cutaways in the 3D view while play has stopped: run in Node, without a page."""
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_breaks():
    node = shutil.which("node")
    if not node:
        print("Skipping the break scenes without Node")
        return
    subprocess.run([node, "tests/breaks.js"], cwd=ROOT, check=True)


if __name__ == "__main__":
    test_breaks()
