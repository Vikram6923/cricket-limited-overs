"""Run live delivery, tracking and UI regressions without a GPU."""
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import web_ui
from server import runs


class LivePlay(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_live_controls(self):
        subprocess.run(["node", "tests/live_play.js"], cwd=ROOT, check=True)

    def test_estimates_are_deferred_only_for_quick_start(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(web_ui.LOCAL, "root", Path(tmp)), \
                patch.object(runs, "with_estimates", side_effect=lambda teams: teams) as estimates:
            client = web_ui.app.test_client()
            fast = client.get("/api/meta?quick=1").get_json()
            self.assertTrue(fast["teams"])
            estimates.assert_not_called()
            self.assertEqual(client.get("/api/teams?estimates=1").get_json(), fast["teams"])
            self.assertEqual(estimates.call_count, 1)
            self.assertEqual(client.get("/api/meta").get_json()["teams"], fast["teams"])
            self.assertEqual(estimates.call_count, 2)


if __name__ == "__main__":
    unittest.main()
