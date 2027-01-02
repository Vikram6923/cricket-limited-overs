"""The first-visit 3D batting tutorial (webui/tutorial.js): when it opens, its balls and what each lesson accepts."""
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Tutorial(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_lessons(self):
        subprocess.run(["node", "tests/tutorial.js"], cwd=ROOT, check=True)

    def test_page_loads_it_before_the_start(self):
        page = (ROOT / "webui" / "index.html").read_text(encoding="utf-8")
        order = [page.index(f'/ui/{name}.js"') for name in ("bat3d", "captain", "tips", "tutorial", "app")]
        self.assertEqual(order, sorted(order))
        self.assertIn('id="tut-again"', page)


if __name__ == "__main__":
    unittest.main()
