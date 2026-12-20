import argparse
import unittest

import shield_range


class ShieldRangeTest(unittest.TestCase):
    def test_table_lists_before_after_and_hull_overflow(self):
        text = shield_range.table({'pulses': [{
            'weapon': 'railgun.md', 'kind': 'kinetic', 'damage': 420, 'beforeHp': 300, 'afterHp': 0,
            'drainedHp': 300, 'absorbed': 300, 'hullOverflow': 120, 'strikesPerShot': 1}]})
        self.assertIn('to hull', text.splitlines()[0])
        self.assertEqual(text.splitlines()[1].split(),
                         ['railgun.md', 'kinetic', '420.0', '300.0', '0.0', '300.0', '300.0', '120.0', '1'])

    def test_sector_is_bounded(self):
        self.assertEqual(shield_range.sector('7'), 7)
        for value in ('8', '-1'):
            with self.assertRaises(argparse.ArgumentTypeError):
                shield_range.sector(value)


if __name__ == '__main__':
    unittest.main()
