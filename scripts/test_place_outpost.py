import json
import math
import re
import unittest
from unittest import mock

import place_outpost as tool

PLAN = json.loads((tool.ROOT / 'packages/content/src/station-tumbe.v1.json').read_text())
SYSTEMS = (tool.ROOT / 'packages/content/src/star-systems.ts').read_text()
ARGS = ['--server', 'http://test', '--database', 'copy']


def world(open_=True, host=(), gate=(1000.0, 2000.0), rocks=()):
    tables = {
        'station_plan_host': list(host),
        'world_system': [{'id': tool.SYSTEM}] if open_ else [],
        'transit_gate_structure': [{'gate_id': 'g', 'system_id': tool.SYSTEM, 'x': gate[0], 'y': gate[1],
                                    'destination_system_id': 'home', 'destination_x': 0.0, 'destination_y': 0.0}],
        'field_asteroid': [{'system_id': tool.SYSTEM, 'x': x, 'y': y, 'radius': r} for x, y, r in rocks],
        'ship_world_motion': [],
    }
    return lambda server, database, query: tables[re.search(r'FROM (\w+)', query)[1]]


class PlaceOutpost(unittest.TestCase):
    def run_tool(self, *argv, **how):
        calls = []
        with mock.patch.object(tool, 'sql', world(**how)), mock.patch.object(tool, 'cli', lambda args: calls.append(args)), \
                mock.patch('builtins.print'):
            tool.main([argv[0], *ARGS, *argv[1:]])
        return calls

    def test_system_is_the_one_of_the_game(self):
        self.assertIn(tool.SYSTEM, SYSTEMS)

    def test_show_changes_nothing_and_changes_need_the_name_twice(self):
        self.assertEqual(self.run_tool('show'), [])
        for action in ('place', 'undo'):
            with self.assertRaises(SystemExit):
                self.run_tool(action)

    def test_places_clear_of_the_gate_and_of_rocks(self):
        ring = tool.outline(PLAN)
        planned = (1000 + tool.FROM_GATE[0] + ring[0], 2000 + tool.FROM_GATE[1] + ring[1])
        line, = self.run_tool('place', '--confirm-database', 'copy', rocks=[(*planned, 40)])
        at = line.index('operator_place_station')
        x, y = (float(v) for v in line[at + 8:at + 10])
        middle = (x + ring[0], y + ring[1])
        self.assertGreaterEqual(math.dist(middle, (1000, 2000)), tool.GATE_M)
        self.assertGreaterEqual(math.dist(middle, planned), 40 + tool.ROCK_M + ring[2])
        self.assertEqual(json.loads(line[-1]), 'testers')

    def test_does_not_place_in_a_closed_system_or_in_a_rock(self):
        with self.assertRaises(SystemExit):
            self.run_tool('place', '--confirm-database', 'copy', open_=False)
        with self.assertRaises(SystemExit):
            self.run_tool('place', '--confirm-database', 'copy', '--at', '0', '0', rocks=[(20.0, 0.0, 30)])

    def test_undo_switches_off_where_it_stands(self):
        host = dict(station_id='tumbe', plan_id='tumbe', plan_revision=1, system_id=tool.SYSTEM, name='Tumbe',
                    faction_id='industrial', x=5.0, y=-6.0, heading=0.0, stage='public')
        line, = self.run_tool('undo', '--confirm-database', 'copy', host=[host])
        self.assertEqual([json.loads(v) for v in line[-4:]], [5.0, -6.0, 0.0, 'off'])


if __name__ == '__main__':
    unittest.main()
