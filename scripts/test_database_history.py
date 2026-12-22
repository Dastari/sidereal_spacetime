from pathlib import Path
import os
import tempfile
import time
import unittest

from database_history import plan, trim


class DatabaseHistoryTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        self.replica = self.data / 'replicas/1'
        (self.replica / 'clog').mkdir(parents=True)
        (self.replica / 'snapshots').mkdir()

    def snapshot(self, offset, age=3600, complete=True):
        path = self.replica / 'snapshots' / f'{offset:020}.snapshot_dir'
        (path / 'objects').mkdir(parents=True)
        if complete:
            state = path / f'{offset:020}.snapshot_bsatn'
            state.write_bytes(b'state')
            os.utime(state, (time.time() - age,) * 2)
        return path

    def segments(self, *offsets):
        for offset in offsets:
            for kind in ('log', 'ofs'):
                (self.replica / 'clog' / f'{offset:020}.stdb.{kind}').write_bytes(b'x' * 100)

    def logs(self):
        return [int(p.name.split('.')[0]) for p in sorted((self.replica / 'clog').glob('*.log'))]

    def test_keeps_every_segment_the_oldest_kept_snapshot_needs(self):
        self.segments(0, 100, 200, 300, 400)
        for offset in (99, 250, 299, 399):
            self.snapshot(offset)
        trim(self.data, keep=3, apply=True)
        # Transaction 250 is inside segment 200, so that segment stays.
        self.assertEqual(self.logs(), [200, 300, 400])
        self.assertEqual(len(list((self.replica / 'snapshots').iterdir())), 3)
        self.assertEqual(len(list((self.replica / 'clog').glob('*.ofs'))), 3)

    def test_segment_that_starts_at_or_after_the_snapshot_stays(self):
        self.segments(0, 100, 101)
        for offset in (50, 100, 150):
            self.snapshot(offset)
        trim(self.data, keep=2, apply=True)
        self.assertEqual(self.logs(), [100, 101])

    def test_never_deletes_the_newest_segment(self):
        self.segments(0)
        for offset in (10, 20, 30, 40):
            self.snapshot(offset)
        trim(self.data, keep=2, apply=True)
        self.assertEqual(self.logs(), [0])

    def test_unfinished_locked_and_new_snapshots_do_not_count(self):
        self.segments(0, 100, 200, 300)
        self.snapshot(99)
        self.snapshot(199)
        self.snapshot(299, complete=False)
        self.snapshot(310, age=5)
        self.snapshot(320)
        (self.replica / 'snapshots' / f'{320:020}.lock').touch()
        self.assertEqual(plan(self.replica, keep=2), ([], []))

    def test_does_nothing_when_the_log_does_not_reach_the_snapshots(self):
        self.segments(500)
        for offset in (100, 200, 300, 600):
            self.snapshot(offset)
        self.assertEqual(plan(self.replica, keep=2), ([], []))

    def test_lists_without_deleting_by_default(self):
        self.segments(0, 100, 200)
        for offset in (99, 199, 250):
            self.snapshot(offset)
        report = trim(self.data, keep=2)
        self.assertEqual((report[0]['snapshots'], report[0]['logFiles'], report[0]['deleted']), (1, 2, False))
        self.assertEqual(self.logs(), [0, 100, 200])

    def test_refuses_to_keep_fewer_than_two_snapshots(self):
        with self.assertRaises(ValueError):
            plan(self.replica, keep=1)


if __name__ == '__main__':
    unittest.main()
