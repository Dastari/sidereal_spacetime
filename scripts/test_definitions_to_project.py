"""python3 -m unittest scripts/test_definitions_to_project.py"""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from definitions_to_project import merged, published  # noqa: E402


def row(name, revision, damage, status='published', source='studio', kind='weapon'):
    return {'kind': kind, 'definition_id': name, 'revision': revision, 'status': status,
            'source': source, 'payload_json': json.dumps({'damage': damage})}


class WriteBack(unittest.TestCase):
    def test_takes_the_newest_that_is_not_retired(self):
        found = published([row('a', 1, 5, source='seed:x'), row('a', 2, 6), row('a', 10, 7),
                           row('a', 11, 8, status='retired'), row('b', 1, 5, source='seed:x')])
        self.assertEqual(found, {('weapon', 'a'): {'damage': 7}})

    def test_keeps_what_the_database_does_not_know(self):
        before = {'item': {}, 'weapon': {'old': {'damage': 1}}}
        after, changed, left = merged(before, published([row('a', 2, 6), row('c', 2, 1, kind='component')]))
        self.assertEqual(after, {'item': {}, 'weapon': {'a': {'damage': 6}, 'old': {'damage': 1}}})
        self.assertEqual((changed, left), (['weapon a: added'], ['component']))
        self.assertEqual(merged(after, published([row('a', 2, 6)]))[1], [])


if __name__ == '__main__':
    unittest.main()
