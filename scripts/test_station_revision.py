import copy
import json
import re
import unittest
from unittest import mock

import station_revision as tool

ARGS = ['--server', 'http://test', '--database', 'copy', '--station', 'keystone']
PLACE = ['place', *ARGS, '--revision', '2', '--confirm-database', 'copy']
HOST = {'station_id': 'keystone', 'plan_id': 'keystone', 'plan_revision': 1, 'system_id': 'sol', 'name': 'Keystone',
        'faction_id': 'industrial', 'x': -5.5, 'y': 3.0, 'heading': 0.25, 'stage': 'public'}
WORLD = {
    'station_plan_host': [HOST],
    'ship': [{'id': 'moth', 'owner': 'a', 'name': 'Moth'}],
    'station_berth_claim': [{'ship_id': 'moth', 'station_id': 'keystone', 'berth_id': 'R1', 'phase': 'docked'}],
    'ship_world_motion': [{'ship_id': 'moth', 'x': 1.0, 'y': 2.0, 'heading': 0.0}],
    'inventory_item': [{'id': 'cell', 'container_id': 'locker', 'slot': 1, 'quantity': 5}],
}


class StationRevision(unittest.TestCase):
    def run_tool(self, argv, world=WORLD, change=lambda world: None):
        world, calls = copy.deepcopy(world), []

        def cli(args):
            calls.append(args)
            change(world)
        with mock.patch.object(tool, 'sql', lambda server, database, query: copy.deepcopy(world.get(re.search(r'FROM (\w+)', query)[1], []))), \
                mock.patch.object(tool, 'cli', cli), mock.patch('builtins.print') as said:
            try:
                tool.main(argv)
                ended = None
            except SystemExit as stop:
                ended = stop.code
        return calls, ended, ' '.join(str(call.args[0]) for call in said.call_args_list)

    def test_show_changes_nothing(self):
        self.assertEqual(self.run_tool(['show', *ARGS])[0], [])

    def test_only_the_revision_changes(self):
        def eats(world):
            world['inventory_item'][0]['quantity'] = 4
        (call,), ended, said = self.run_tool(PLACE, change=eats)
        after = call[call.index('operator_place_station') + 2:]
        self.assertEqual([json.loads(a) for a in after], ['keystone', 'keystone', 2, 'sol', 'Keystone', 'industrial', -5.5, 3.0, 0.25, 'public'])
        self.assertIsNone(ended)
        self.assertIn('Nothing is gone', said)

    def test_it_names_what_is_gone_or_moved(self):
        def breaks(world):
            world['inventory_item'].clear()
            world['ship_world_motion'][0]['x'] = 9.0
        _, ended, said = self.run_tool(PLACE, change=breaks)
        self.assertEqual(ended, 1)
        self.assertIn('inventory_item "cell": gone', said)
        self.assertIn('x 1.0 -> 9.0', said)

    def test_a_ship_is_brought_below_and_only_its_berth_changes(self):
        def below(world):
            world['station_berth_claim'][0]['berth_id'] = 'P1'
            world['ship_world_motion'][0]['x'] = 9.0
        bring = ['bring', *ARGS, '--ship', 'moth', '--confirm-database', 'copy']
        (call,), ended, said = self.run_tool(bring, change=below)
        self.assertEqual(json.loads(call[-1]), 'moth')
        self.assertIsNone(ended)
        self.assertIn('Nothing is gone', said)

    def test_a_layout_from_the_designer_is_not_thrown_away(self):
        calls, ended, _ = self.run_tool(PLACE, {**WORLD, 'station_plan_host': [{**HOST, 'plan_revision': 1_000_001}]})
        self.assertEqual(calls, [])
        self.assertIn('designer', ended)


if __name__ == '__main__':
    unittest.main()
