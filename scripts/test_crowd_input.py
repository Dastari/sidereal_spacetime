import os
import tempfile
import unittest
from unittest.mock import patch

import crowd


class PairedInputTests(unittest.TestCase):
    def test_restore_transmitter_and_retry_rules_only_for_browser_traffic(self):
        for heartbeat in ("false", "true"):
            with patch.dict(os.environ, CROWD_HEARTBEAT=heartbeat), patch.object(crowd.dev, "run") as run:
                crowd.take("revision")
                args = run.call_args.args[0]
                self.assertIn("packages", args)
                for name in ("intent-transmitter", "pilot-power"):
                    self.assertEqual("apps/client/src/" + name + ".ts" in args, heartbeat == "true")

    def test_failed_motion_preserves_both_comparisons_and_fails_the_job(self):
        good = dict.fromkeys(crowd.JUDGED, 1)
        good["incomplete"] = False
        runs = [[dict(good, incomplete=True)], [good], [good], [good]]
        with (
            tempfile.NamedTemporaryFile() as summary,
            patch.dict(os.environ, GITHUB_STEP_SUMMARY=summary.name),
            patch.object(crowd.dev, "run"),
            patch.object(crowd.subprocess, "check_output", side_effect=["base", "head"]),
            patch.object(crowd, "build"),
            patch.object(crowd, "take") as take,
            patch.object(crowd, "play", side_effect=runs) as play,
        ):
            with self.assertRaisesRegex(SystemExit, "Incomplete measurement"):
                crowd.pair("base")
            self.assertEqual([c.args[0] for c in take.call_args_list[-4:]], ["base", "head", "head", "base"])
            self.assertEqual([c.args[1] for c in play.call_args_list], ["old", "new", "new", "old"])
            self.assertIn(b"Incomplete movement", summary.read())
