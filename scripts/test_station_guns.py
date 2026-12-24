import contextlib
import io
import unittest
from unittest import mock

import station_guns

LIVE = ['--server', 'http://127.0.0.2:1', '--database', 'world']


class Station:
    """Answers like the server: the first call takes over the guns, all switched off."""

    def __init__(self, stuck=()):
        self.devices, self.faults, self.calls, self.stuck = [], {}, [], stuck

    def call(self, _server, _database, reducer, operation, station, kind, gun, present):
        self.calls.append((reducer, operation, station, kind, gun, present))
        if not self.devices:
            self.devices = station_guns.guns_of('keystone')
            self.faults = dict.fromkeys(self.devices, 'off')
        if gun not in self.stuck:
            self.faults.pop(gun, None)
            if present:
                self.faults[gun] = kind

    def sql(self, _server, _database, query):
        return {
            'station_plan_host': [{'station_id': 'keystone', 'plan_id': 'keystone'}],
            'station_power_device': [{'station_id': 'keystone', 'device_id': d} for d in self.devices],
            'station_power_fault': [{'station_id': 'keystone', 'target_id': g, 'kind': k}
                                    for g, k in self.faults.items()],
        }[query.split()[-1]]


class StationGunsTests(unittest.TestCase):
    def run_tool(self, station, *args):
        out = io.StringIO()
        with mock.patch.multiple(station_guns, call=station.call, sql=station.sql), contextlib.redirect_stdout(out):
            station_guns.main([*args, *LIVE])
        return out.getvalue()

    def test_guns_come_from_the_plan_without_magazines(self):
        guns = station_guns.guns_of('keystone')
        self.assertEqual(len(guns), 18)
        self.assertFalse([g for g in guns if 'magazine' in g])
        with self.assertRaises(SystemExit):
            station_guns.guns_of('nowhere')

    def test_on_and_off_undo_each_other(self):
        station, sure = Station(), ('--confirm-database', 'world')
        self.assertIn('0 of 18', self.run_tool(station, 'show', 'keystone'))
        self.assertEqual(station.calls, [])
        self.assertIn('18 of 18', self.run_tool(station, 'on', 'keystone', *sure))
        self.assertEqual({(c[0], c[3], c[5]) for c in station.calls}, {('operator_set_station_fault', 'off', False)})
        self.assertEqual(len({c[1] for c in station.calls}), 18)
        self.assertIn('0 of 18', self.run_tool(station, 'off', 'keystone', *sure))

    def test_nothing_is_switched_without_the_name_repeated(self):
        station = Station()
        for name in ((), ('--confirm-database', 'other')):
            with self.assertRaises(SystemExit):
                self.run_tool(station, 'on', 'keystone', *name)
        self.assertEqual(station.calls, [])

    def test_a_gun_that_did_not_switch_is_named(self):
        with self.assertRaisesRegex(SystemExit, 'gun-2-cannon'):
            self.run_tool(Station(stuck=('gun-2-cannon',)), 'on', 'keystone', '--confirm-database', 'world')


if __name__ == '__main__':
    unittest.main()
