import contextlib
import io
import json
import os
from pathlib import Path
import struct
import tempfile
import unittest
from unittest import mock

import log_growth as growth

SECOND = 1_000_000
DAY = 86_400 * SECOND
START = 20_000 * DAY  # a UTC midnight
DOCUMENT = {
    'typespace': {'types': [
        {'Product': {'elements': [{'algebraic_type': {'U32': []}}, {'algebraic_type': {'String': []}}]}},
        {'Product': {'elements': [
            {'algebraic_type': {'U64': []}},
            {'algebraic_type': {'Array': {'U16': []}}},
            {'algebraic_type': {'Sum': {'variants': [
                {'algebraic_type': {'F64': []}}, {'algebraic_type': {'Product': {'elements': []}}}]}}},
        ]}},
    ]},
    'tables': [{'name': 'ship', 'product_type_ref': 0}, {'name': 'power', 'product_type_ref': 1}],
}
NAMES = {4097: 'ship', 4098: 'power'}


def ship(number, name):
    return struct.pack('<II', number, len(name)) + name.encode()


def power(tick, loads, value=None):
    row = struct.pack('<QI', tick, len(loads)) + b''.join(struct.pack('<H', n) for n in loads)
    return row + (b'\x01' if value is None else b'\x00' + struct.pack('<d', value))


def rows(changes):
    out = bytes([len(changes)])
    for table, items in changes.items():
        out += struct.pack('<I', table) + bytes([len(items)]) + b''.join(items)
    return out


def commit(name, stamp, inserts, deletes):
    call = bytes([len(name)]) + name.encode() + bytes(48) + struct.pack('<q', stamp)
    payload = bytes([0xA0]) + struct.pack('<I', len(call)) + call + rows(inserts) + rows(deletes) + b'\0'
    return growth.COMMIT.pack(0, 0, 1, len(payload)) + payload + b'crc!'


def update(name, stamp, table, old, new):
    return commit(name, stamp, {table: [new]}, {table: [old]})


HEADER = growth.MAGIC + bytes(4)


class LogGrowth(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.data = Path(folder.name)
        self.log = self.data / 'replicas' / '7' / 'clog'
        self.log.mkdir(parents=True)
        self.schema = growth.Schema(DOCUMENT, NAMES)

    def segment(self, number, *parts, header=HEADER):
        path = self.log / f'{number:020}.stdb.log'
        path.write_bytes(header + b''.join(parts))
        return path

    def test_every_update_counts_the_old_and_the_new_row(self):
        old, new = power(1, [5, 6, 7], 2.5), power(2, [5, 6])
        steps = [update('step_world', START + i * 50_000, 4098, old, new) for i in range(21)]
        walk = commit('set_intent', START + 60_000, {4097: [ship(1, 'Wren')]}, {})
        self.segment(0, *steps[:2], walk, *steps[2:])
        report = growth.recent(growth.segments(self.log.parent), self.schema, START)
        self.assertEqual(report['steps'], 21)
        self.assertEqual(report['stepsPerSecond'], 21)
        self.assertEqual(report['bytes'], 21 * len(steps[0]) + len(walk))
        self.assertEqual(report['bytesPerStep'], len(steps[0]))
        self.assertEqual(report['unreadBytes'], 0)
        self.assertEqual(report['megabytesPerDay'], round(report['bytes'] * 86_400 / 1e6, 1))
        table = report['tables']['step_world']['power']
        self.assertEqual(table['rowChanges'], 42)
        self.assertEqual(table['bytesPerCall'], len(old) + len(new) + 2 * 5)
        self.assertEqual(report['tables']['set_intent']['ship']['rowChanges'], 1)

    def test_only_the_asked_time_is_counted_across_files(self):
        def step(at):
            return update('step_world', START + at * SECOND, 4097, ship(1, 'a'), ship(1, 'b'))
        self.segment(0, step(0), step(1))
        self.segment(2, step(2), step(3))
        self.segment(4, step(4))
        paths = growth.segments(self.log.parent)
        self.assertEqual(growth.recent(paths, None, START + SECOND)['steps'], 4)
        self.assertEqual(growth.recent(paths, None, START + SECOND, START + 3 * SECOND)['steps'], 2)
        self.assertEqual(growth.recent(paths, None, START + 9 * SECOND)['megabytesPerDay'], None)

    def test_a_table_without_a_schema_is_reported_not_guessed(self):
        self.segment(0, commit('step_world', START, {9: [b'\x01\x02']}, {}))
        report = growth.recent(growth.segments(self.log.parent), self.schema, START)
        self.assertEqual(report['unreadBytes'], report['bytes'])

    def test_rows_from_before_a_table_changed_are_reported_not_guessed(self):
        def before(name):  # the table had only its text then
            return struct.pack('<I', len(name)) + name.encode()
        new = [update('step_world', START + i * SECOND, 4097, ship(1, 'a'), ship(1, 'b')) for i in (3, 4)]
        for name in ('', 'a', 'Wren', 'x' * 300):
            old = [update('step_world', START + i * SECOND, 4097, before(name), before(name)) for i in range(3)]
            self.segment(0, *old, *new)
            report = growth.recent(growth.segments(self.log.parent), self.schema, START)
            self.assertEqual(report['steps'], 5)
            self.assertEqual(report['unreadBytes'], sum(map(len, old)))
            table = report['tables']['step_world']['ship']
            self.assertEqual(table['rowChanges'], 4)
            self.assertEqual(table['bytesPerCall'], 2 * len(ship(1, 'a')) + 2 * 5)

    def test_a_commit_that_is_still_being_written_is_left_out(self):
        whole = update('step_world', START, 4097, ship(1, 'a'), ship(1, 'b'))
        for cut in (1, 10, len(whole) - 1):
            self.segment(0, whole, whole[:cut], bytes(0))
            self.assertEqual(growth.recent(growth.segments(self.log.parent), self.schema, 0)['steps'], 1)
        self.segment(0, whole, bytes(4096))  # space set aside for later commits
        self.assertEqual(growth.recent(growth.segments(self.log.parent), self.schema, 0)['steps'], 1)

    def test_days_split_a_file_that_crosses_midnight_and_date_compressed_files(self):
        def step(at):
            return update('step_world', at, 4097, ship(1, 'a'), ship(1, 'b'))
        noon = START + DAY // 2
        first = self.segment(0, b'packed' * 100, header=b'(\xb5/\xfd' + bytes(6))
        index = first.with_suffix('.ofs')
        index.write_bytes(b'')
        os.utime(index, (noon // SECOND, noon // SECOND))
        second = self.segment(5, step(noon), step(noon + SECOND))
        days = growth.per_day(growth.segments(self.log.parent), START + DAY + DAY // 2)
        half = second.stat().st_size / 2
        self.assertEqual(list(days), ['2024-10-04', '2024-10-05'])
        self.assertAlmostEqual(days['2024-10-04'], first.stat().st_size + half, delta=1)
        self.assertAlmostEqual(days['2024-10-05'], half, delta=1)

    def run_main(self, *extra):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = growth.main(['--data-dir', str(self.data), '--minutes', '1e9', *extra])
        return code, out.getvalue(), err.getvalue()

    def test_command_reads_only_and_can_fail_above_a_limit(self):
        path = self.segment(0, *(
            update('step_world', START + i * 50_000, 4097, ship(1, 'a'), ship(1, 'b')) for i in range(41)))
        before = path.read_bytes(), path.stat().st_mtime_ns, sorted(os.listdir(self.log))
        with mock.patch.object(growth, 'inspect_server', return_value=(self.schema, '7')):
            code, text, _ = self.run_main()
            self.assertEqual(code, 0)
            self.assertIn('41 steps', text)
            self.assertIn('ship', text)
            rate = json.loads(self.run_main('--json')[1])['recent']['megabytesPerDay']
            self.assertEqual(self.run_main('--limit-mb', str(rate + 1))[0], 0)
            code, _, error = self.run_main('--limit-mb', str(rate - 1))
        self.assertEqual(code, 1)
        self.assertIn('above the limit', error)
        self.assertEqual(before, (path.read_bytes(), path.stat().st_mtime_ns, sorted(os.listdir(self.log))))

    def test_no_tables_never_contacts_the_server(self):
        self.segment(0, update('step_world', START, 4097, ship(1, 'a'), ship(1, 'b')))
        with mock.patch.object(growth, 'get', side_effect=AssertionError('contacted')):
            self.assertEqual(self.run_main('--no-tables')[0], 0)


if __name__ == '__main__':
    unittest.main()
