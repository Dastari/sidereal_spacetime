"""Offline checks of the private crowd runner's phase report."""
import contextlib
import io
import json
from pathlib import Path
import unittest

from crowd_phases import BOUNDARIES, instrument, readers, report, summarize


class CrowdPhaseTests(unittest.TestCase):
    window = dict(scene="mixed", n=100, pilots=50, waiting=0, steps=2,
                  views=192, inputs=128, viewMs=3., inputMs=4.)
    lines = [
        'Timing span "crowd_ships": 0.002s', 'Timing span "crowd_walking": 1800µs', 'Timing span "crowd_ships": 1ms',
        'crowd_step [125,{"ships":[8,3],"walking":[4,1]}]',
        'crowd_batch views 128 0', 'crowd_batch inputs 320 60',
        'Timing span "crowd_ships": 1ms', 'Timing span "crowd_walking": 200000ns',
        'crowd_step [125,{"ships":[12,3],"walking":[6,1]}]',
    ]

    def test_exclusive_intervals_and_batched_calls(self):
        result = summarize(self.lines, self.window)
        self.assertEqual(result["sampleSteps"], 2)
        phases = result["phases"]
        self.assertEqual(phases["walking"]["step"], [1, 5, 1])
        self.assertEqual(phases["ships"]["step"], [2, 10, 3])
        self.assertEqual(phases["ships"]["ship"], [.016, .08, .024])
        self.assertEqual(phases["ships"]["pilot"], [.04, .2, .06])
        self.assertEqual(phases["views"]["player"], [.03, 1.92, 0])
        self.assertEqual(phases["inputs"]["step"], [4, 320, 60])

    def test_two_windows_and_no_pilots(self):
        records = [*self.lines, *self.lines, 'Timing span "crowd_walking": 20ms']
        logs = '\n'.join(json.dumps({"ts": i, "message": line}) for i, line in enumerate(records))
        logs += '\n{"message":"crowd_step '
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            report(logs, [{**self.window, "start": 0, "end": len(self.lines)},
                          {**self.window, "start": len(self.lines), "end": 60, "pilots": 0}])
        a, b = (json.loads(line.removeprefix("PHASES ")) for line in output.getvalue().splitlines())
        self.assertEqual(a["phases"]["walking"]["step"], b["phases"]["walking"]["step"])
        self.assertIsNone(b["phases"]["walking"]["pilot"])

    def test_readers_of_rows(self):
        told = readers(['crowd_paths {"walking;character;find;walkFor;walkFor":3,"walking;station;walkFor":1}'], 101)
        self.assertEqual(told["tables"], {"walking character": 3, "walking station": 1})
        self.assertEqual(told["functions"], {"walking walkFor": 4, "walking find": 3})

    def test_the_step_still_makes_the_calls_it_is_cut_at(self):
        """The profiler cuts the built step at these calls. A rename shows here, not on a runner."""
        source = Path(__file__, "../../packages/world/src/index.ts").resolve().read_text()
        step = source.split("function runWorldStep(", 1)[1].split("restoreCaller();", 1)[0]
        calls = [cut for cut, _ in BOUNDARIES if cut.startswith("step")]
        self.assertEqual([cut for cut in calls if step.count(cut) != 1], [])

    def test_drift_and_incomplete_samples_fail(self):
        with self.assertRaises(ValueError):
            instrument("changed SDK")
        with self.assertRaises(ValueError):
            summarize([s for s in self.lines if not s.startswith("crowd_batch")], self.window)
        with self.assertRaises(ValueError):
            report("", [self.window])
