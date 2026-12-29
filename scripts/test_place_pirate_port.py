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


class ChangePort(unittest.TestCase):
    def setUp(self):
        self.host = dict(station_id=tool.PORT, plan_id=tool.PORT, plan_revision=2, system_id=tool.SYSTEM,
                         name='Old quay', faction_id='riftjack', x=601234, y=554321, heading=0, stage='testers')
        self.tables = {
            'station_plan_host': [self.host],
            'world_system': [{'id': tool.SYSTEM}],
            'station_visit': [dict(station_id=tool.PORT, character_id='guest', deck=2)],
            'station_berth_claim': [dict(station_id=tool.PORT, ship_id='held', berth_id='T1', phase='docked')],
            'ship_world_motion': [dict(ship_id='held', x=601249, y=554366, heading=0)],
            'station_shop_stock': [dict(id='stock', shop_key='["nelcynda","freight"]', quantity=19)],
        }
        self.calls = []

    def write(self, args):
        values = [json.loads(x) for x in args[args.index('operator_place_station') + 1:]]
        self.calls.append(values[1:])
        self.host = {**self.host, 'plan_revision': values[3]}
        self.tables['station_plan_host'] = [self.host]

    def change(self, action, *extra):
        def read(server, database, query):
            return self.tables.get(re.search(r'FROM (\w+)', query)[1], [])

        with mock.patch.object(tool, 'sql', read), mock.patch.object(tool, 'cli', self.write), \
                mock.patch('builtins.print'), mock.patch('sys.stderr', io.StringIO()), \
                mock.patch.object(tool, 'surroundings', lambda *_: ([('ship held', 601249, 554366, 60)], [])):
            tool.main([action, *ARGS, '--confirm-database', 'copy', *extra])

    def test_changes_only_the_pin_and_is_repeatable(self):
        for action in ('upgrade', 'upgrade', 'undo-upgrade', 'undo-upgrade'):
            self.change(action, '--at', '601234', '554321')
        self.assertEqual(self.calls, [[tool.PORT, tool.PORT, rev, tool.SYSTEM, 'Old quay', 'riftjack',
                                      601234, 554321, 0, 'testers'] for rev in (3, 2)])

    def test_rejects_the_wrong_place_stage_revision_or_confirmation(self):
        for extra in (['--at', '1', '2'], ['--stage', 'public'], ['--confirm-database', 'elsewhere']):
            with self.assertRaises(SystemExit):
                self.change('upgrade', *extra)
        self.host['plan_revision'] = 1
        with self.assertRaises(SystemExit):
            self.change('upgrade')
        self.assertFalse(self.calls)

    def test_never_removes_a_busy_pier(self):
        self.host['plan_revision'] = 3
        self.tables['station_hatch'] = [{'berth_id': 'EVA'}]
        with self.assertRaises(SystemExit):
            self.change('undo-upgrade')
        self.tables['station_hatch'] = []
        claim = self.tables['station_berth_claim'][0]
        for berth in ('T2', ''):
            claim.update(berth_id=berth, wanted_berth_id='T2')
            with self.assertRaises(SystemExit):
                self.change('undo-upgrade')
        self.assertFalse(self.calls)


if __name__ == '__main__':
    unittest.main()
