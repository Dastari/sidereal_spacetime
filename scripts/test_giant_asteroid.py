import json
import re
import tempfile
import unittest
from unittest import mock

import giant_asteroid as tool

PLAN = {'id': 'g', 'near': {'station': 'port', 'x': 9000, 'y': -100}, 'contents': {'rocks': []},
        'shell': {'body': [{'x': 100, 'y': 0, 'r': 150}]}, 'heart': {'hollows': []}}
ARGS = ['--server', 'http://test', '--database', 'copy']
SURE = ['--confirm-database', 'copy']


class GiantAsteroid(unittest.TestCase):
    def run_tool(self, *argv, giants=(), ships=()):
        calls, tables = [], {
            'giant_asteroid': list(giants),
            'giant_asteroid_plan': list(giants),
            'station_plan_host': [{'station_id': 'port', 'system_id': 's', 'x': 1000.0, 'y': 50.0}],
            'ship_world_motion': [{'ship_id': i, 'system_id': 's', 'x': x, 'y': y} for i, x, y in ships],
        }
        with tempfile.NamedTemporaryFile('w', suffix='.json') as file, mock.patch('builtins.print'), \
                mock.patch.object(tool, 'sql', lambda _s, _d, query: tables.get(re.search(r'FROM (\w+)', query)[1], [])), \
                mock.patch.object(tool, 'cli', calls.append):
            json.dump(PLAN, file)
            file.flush()
            tool.main([argv[0], *ARGS, '--plan', file.name, *argv[1:]])
        return calls

    def test_show_changes_nothing_and_changes_need_the_name_twice(self):
        self.assertEqual(self.run_tool('show'), [])
        for action in ('place', 'undo'):
            with self.assertRaises(SystemExit):
                self.run_tool(action)

    def test_places_from_the_station_but_not_on_a_ship_of_others(self):
        line, = self.run_tool('place', *SURE)
        at = line.index('operator_set_giant_asteroid')
        self.assertEqual([json.loads(v) for v in line[at + 2:at + 6]], ['g', 's', 10000.0, -50.0])
        self.assertEqual(json.loads(json.loads(line[at + 6])), PLAN['shell'])
        with self.assertRaises(SystemExit):
            self.run_tool('place', *SURE, ships=[('other', 10100.0, 0.0)])
        old = {'id': 'g', 'system_id': 's', 'x': 10000.0, 'y': -50.0, 'derelict_id': 'wreck'}
        self.assertEqual(len(self.run_tool('place', *SURE, giants=[old], ships=[('wreck', 10100.0, 0.0)])), 1)

    def test_undo_sends_no_plan(self):
        with self.assertRaises(SystemExit):
            self.run_tool('undo', *SURE)
        old = {'id': 'g', 'system_id': 's', 'x': 5.0, 'y': 6.0, 'derelict_id': ''}
        line, = self.run_tool('undo', *SURE, giants=[old])
        self.assertEqual([json.loads(v) for v in line[-3:]], ['', '', ''])


if __name__ == '__main__':
    unittest.main()
