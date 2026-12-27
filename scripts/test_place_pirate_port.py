import io
import json
import math
import re
import unittest
from unittest import mock

import place_pirate_port as tool

HOME = (600000.0, 550000.0)
ARGS = ['--server', 'http://test', '--database', 'copy']


def world(home=True, rock=None):
    tables = {
        'station_plan_host': [{'station_id': 'keystone', 'system_id': tool.SYSTEM, 'x': HOME[0], 'y': HOME[1]}] if home else [],
        'world_system': [{'id': tool.SYSTEM}],
        'giant_asteroid': [{'system_id': tool.SYSTEM, 'x': rock[0], 'y': rock[1], 'radius': rock[2]}] if rock else [],
    }
    return lambda server, database, query: tables.get(re.search(r'FROM (\w+)', query)[1], [])


class PlacePort(unittest.TestCase):
    def place(self, *more, **how):
        calls = []
        with mock.patch.object(tool, 'sql', world(**how)), mock.patch.object(tool, 'cli', calls.append), mock.patch('builtins.print'), \
                mock.patch.object(tool, 'surroundings', lambda *_: ([], [])):
            tool.main(['place', *ARGS, '--confirm-database', 'copy', *more])
        at = calls[0].index('operator_place_station')
        self.assertEqual(json.loads(calls[0][-1]), 'testers')
        return tuple(float(v) for v in calls[0][at + 8:at + 10])

    def test_counts_from_keystone_wherever_that_stands(self):
        planned = (HOME[0] + tool.FROM_KEYSTONE[0], HOME[1] + tool.FROM_KEYSTONE[1])
        self.assertEqual(self.place(), planned)
        self.assertGreater(math.dist(self.place(rock=(*planned, 500)), planned), 900)

    def test_says_what_is_in_the_way(self):
        with self.assertRaises(SystemExit), mock.patch("sys.stderr", io.StringIO()) as said:
            self.place("--at", "0", "0", rock=(0, 900, 500))
        self.assertIn("In the way: rock", said.getvalue())

    def test_without_keystone_the_place_must_be_said(self):
        with self.assertRaises(SystemExit):
            self.place(home=False)
        self.assertEqual(self.place('--at', '10', '20', home=False), (10, 20))


if __name__ == '__main__':
    unittest.main()
