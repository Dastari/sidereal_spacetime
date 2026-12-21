import unittest
from unittest.mock import patch

import sample_simulation_pressure as probe


class SimulationPressureTest(unittest.TestCase):
    def test_missing_or_reset_counters_are_unknown(self):
        self.assertIsNone(probe.percent(0, None, 1))
        self.assertIsNone(probe.percent(3, 2, 1))
        self.assertIsNone(probe.percent(1, 2, 0))
        self.assertEqual(probe.percent(0, 0, 1), 0)

    def test_repeated_ticks_do_not_double_count_and_stalls_use_elapsed_time(self):
        with (patch.object(probe, 'sql', side_effect=[[], [{'tick': 1}], [{'tick': 1}], [{'tick': 2}]]),
              patch.object(probe, 'stall_us', side_effect=[10, 100, 500010, 20100]),
              patch.object(probe.time, 'monotonic', side_effect=[0, 0, 1, 2, 3]),
              patch.object(probe.time, 'sleep')):
            start, end = probe.sample('http://localhost', 'test', 3)
        self.assertNotIn('cpu_stall_pct', start)
        self.assertEqual(end['cpu_stall_pct'], 25)
        self.assertEqual(end['io_stall_pct'], 1)
