"""When a supervised service is started again, and when it is left alone (#387)."""
from pathlib import Path
import json
import tempfile
import unittest

import service_health
from service_health import DEFAULTS, Health, record_exit, settings

IDENTITY = 'ab' * 32


class World:
    """A database server with a clock of its own; the test says what it answers."""

    def __init__(self, **overrides):
        self.now, self.answers, self.steps, self.free, self.loaded = 0, True, 0, 100, 0
        self.health = Health('ping', {**DEFAULTS, **overrides}, database_url='', database='demo', disk='/',
                             clock=lambda: self.now, get=self.get, free=lambda _: self.free)

    def get(self, url, _timeout):
        if not self.answers:
            raise TimeoutError('timed out')
        if '/schema' in url:
            self.loaded += 1
        if url.endswith('/identity'):
            return IDENTITY.encode()
        return f'reducer_wasmtime_fuel_used{{db="{IDENTITY}",reducer="step_world"}} {self.steps}\n'.encode()

    def run(self, seconds, step=0):
        """Let time pass; the first fault ends it."""
        for _ in range(seconds // 10):
            self.now += 10
            self.steps += step
            self.health.look()
            if self.health.fault():
                return self.health.fault()
        return None


class HealthTests(unittest.TestCase):
    def test_a_silent_service_is_a_fault_and_a_short_silence_is_not(self):
        world = World()
        self.assertIsNone(world.run(60, step=1))
        world.answers = False
        self.assertIsNone(world.run(80))
        world.answers = True
        self.assertIsNone(world.run(60, step=1), 'it answers again: the silence starts from zero')
        world.answers = False
        self.assertIn('no answer', world.run(100))

    def test_a_world_that_stops_stepping_is_a_fault(self):
        world = World()
        self.assertIsNone(world.run(3600, step=7))
        self.assertIn('not stepped', world.run(500))

    def test_a_world_that_still_loads_is_left_alone(self):
        self.assertIsNone(World().run(7200))

    def test_a_world_is_loaded_before_the_first_player_comes(self):
        world = World()
        world.run(10)
        self.assertEqual(world.loaded, 1)
        world.run(3600, step=7)
        self.assertEqual(world.loaded, 1, 'a world that steps is not asked again')

    def test_the_disk_guard_stops_early_and_starts_with_a_margin(self):
        world = World()
        self.assertIsNone(world.health.disk_full())
        world.free = DEFAULTS['disk_stop_gib'] - .1
        self.assertIn('GiB are free', world.health.disk_full())
        with self.assertRaises(ValueError):
            settings({'recovery': {'disk_stop_gib': 6, 'disk_start_gib': 6}})
        with self.assertRaisesRegex(ValueError, 'disk_sotp_gib'):
            settings({'recovery': {'disk_sotp_gib': 1}})

    def test_exit_records_keep_the_newest(self):
        with tempfile.TemporaryDirectory() as folder:
            for number in range(service_health.KEEP_EXITS + 5):
                record_exit(folder, {'reason': number})
            rows = [json.loads(line) for line in (Path(folder) / 'exits.jsonl').read_text().splitlines()]
        self.assertEqual(len(rows), service_health.KEEP_EXITS)
        self.assertEqual(rows[-1]['reason'], service_health.KEEP_EXITS + 4)


if __name__ == '__main__':
    unittest.main()
