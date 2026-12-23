#!/usr/bin/env python3
"""Report how fast a SpacetimeDB database log grows: per day, per world step, per table.

Read-only. It opens the log files for reading and asks the server for table names and the
schema; it never writes, and it is safe while the server runs.

    python3 scripts/log_growth.py                 # configured database, recent steps
    python3 scripts/log_growth.py --minutes 60    # look back further
    python3 scripts/log_growth.py --limit-mb 1500 # exit 1 above this many MB a day
"""
import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import json
import mmap
from pathlib import Path
import re
import struct
import sys
import tomllib
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
MAGIC = b'(ds)^2'
SEGMENT_HEADER = 10  # "(ds)^2", format version, checksum kind, reserved
COMMIT = struct.Struct('<QQHI')  # first transaction, epoch, transactions, payload bytes
CHECKSUM = 4
STEP = 'step_world'
MICROS = 1_000_000
DAY = 86_400
FIXED = {'Bool': 1, 'I8': 1, 'U8': 1, 'I16': 2, 'U16': 2, 'I32': 4, 'U32': 4, 'F32': 4,
         'I64': 8, 'U64': 8, 'F64': 8, 'I128': 16, 'U128': 16, 'I256': 32, 'U256': 32}


def commits(data):
    """(offset, transactions, start, end) of each complete commit. A commit still being written ends the walk."""
    if data[:len(MAGIC)] != MAGIC:
        return  # The server compresses finished segments in place.
    at = SEGMENT_HEADER
    while at + COMMIT.size <= len(data):
        first, _, count, length = COMMIT.unpack_from(data, at)
        start, end = at + COMMIT.size, at + COMMIT.size + length
        if not count or end + CHECKSUM > len(data):
            return
        yield first, count, start, end
        at = end + CHECKSUM


def varint(data, at):
    value = shift = 0
    while True:
        byte = data[at]
        at += 1
        value |= (byte & 127) << shift
        if byte < 128:
            return value, at
        shift += 7


def reducer(data, at):
    """(name, timestamp in microseconds, offset of the row changes) of one transaction."""
    flags = data[at]
    at += 1
    if not flags & 0x80:
        return '(no reducer)', None, at if flags & 0x20 and not flags & 0x40 else None
    length, = struct.unpack_from('<I', data, at)
    at += 4
    size = data[at]
    name = data[at + 1:at + 1 + size].decode('utf-8', 'replace')
    # Caller identity (32) and connection (16) come before the timestamp.
    stamp, = struct.unpack_from('<q', data, at + 1 + size + 48)
    return name, stamp, at + length if flags & 0x20 and not flags & 0x40 else None


class Schema:
    """Just enough of the row format to find where each row ends."""

    def __init__(self, document, names):
        self.types = document['typespace']['types']
        refs = {t['name']: t['product_type_ref'] for t in document['tables']}
        self.names = names
        self.rows = {i: {'Ref': refs[n]} for i, n in names.items() if n in refs}
        self.steps = {}

    def skip(self, kind, data, at):
        (tag, body), = kind.items()
        if tag in FIXED:
            return at + FIXED[tag]
        if tag == 'Ref':
            return self.skip(self.types[body], data, at)
        if tag == 'String':
            return at + 4 + struct.unpack_from('<I', data, at)[0]
        if tag == 'Product':
            for element in body['elements']:
                at = self.skip(element['algebraic_type'], data, at)
            return at
        if tag == 'Sum':
            return self.skip(body['variants'][data[at]]['algebraic_type'], data, at + 1)
        if tag == 'Array':
            count, = struct.unpack_from('<I', data, at)
            at += 4
            if count > len(data) - at:
                raise ValueError('not this row format')
            for _ in range(count):
                at = self.skip(body, data, at)
            return at
        raise KeyError(tag)

    def changes(self, data, at, end):
        """Bytes and rows by table for one transaction; None when they cannot be read.

        The server only gives the present row formats. A record from before a release that changed
        a table does not fit them, so a record counts only when it reads exactly to its end.
        """
        data = data[at:end]
        try:
            return self.split(data)
        except (IndexError, ValueError, struct.error):
            return None

    def split(self, data):
        size, rows = Counter(), Counter()
        at = 0
        for side in range(2):  # inserted rows, then deleted rows
            tables, at = varint(data, at)
            for _ in range(tables):
                start = at
                table, = struct.unpack_from('<I', data, at)
                count, at = varint(data, at + 4)
                kind = self.rows.get(table)
                if kind is None:
                    return None
                for _ in range(count):
                    at = self.skip(kind, data, at)
                    if at > len(data):
                        return None
                size[self.names[table]] += at - start
                rows[self.names[table]] += count
        emptied, at = varint(data, at)  # IDs of tables that were cleared
        return (size, rows) if at + 4 * emptied == len(data) else None


def open_log(path):
    with path.open('rb') as file:
        return mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ)


def segments(replica):
    found = [(int(p.name.split('.')[0]), p) for p in (replica / 'clog').glob('*.stdb.log')]
    return [p for _, p in sorted(found) if p.stat().st_size > SEGMENT_HEADER]


def first_time(path):
    with open_log(path) as data:
        for _, _, start, _ in commits(data):
            _, stamp, _ = reducer(data, start)
            if stamp is not None:
                return stamp
    return None


def spans(paths, now):
    """(start, end, bytes) of each segment, in microseconds.

    A compressed segment cannot be read here. Its offset index keeps the time of the last
    write, and it began where the one before it ended."""
    starts = [first_time(p) for p in paths]
    previous = None
    for i, path in enumerate(paths):
        following = starts[i + 1] if i + 1 < len(paths) else now
        if following is None:
            index = path.with_suffix('.ofs')
            following = round((index if index.is_file() else path).stat().st_mtime * MICROS)
        start = starts[i] if starts[i] is not None else previous
        yield following - 1 if start is None else start, following, path.stat().st_size
        previous = following


def per_day(paths, now):
    """Bytes on disk by UTC day. A segment's bytes are spread evenly over the time it covers."""
    days = defaultdict(float)
    for start, end, size in spans(paths, now):
        end = max(end, start + 1)
        at = start
        while at < end:
            until = min(end, (at // (DAY * MICROS) + 1) * DAY * MICROS)
            days[at // (DAY * MICROS)] += size * (until - at) / (end - start)
            at = until
    return {datetime.fromtimestamp(d * DAY, timezone.utc).strftime('%Y-%m-%d'): round(b)
            for d, b in sorted(days.items())}


def recent(paths, schema, since, until=None):
    """What the log gained in [since, until), by reducer, and by table when the schema is known."""
    by_reducer, calls, read = Counter(), Counter(), Counter()
    tables = {}
    unread = total = 0
    first = last = None
    for path in reversed(paths):
        with open_log(path) as data:
            segment_first = None
            for _, count, start, end in commits(data):
                name, stamp, at = reducer(data, start)
                if stamp is None:
                    continue
                segment_first = segment_first or stamp
                if stamp < since or (until is not None and stamp >= until):
                    continue
                size = end - start + COMMIT.size + CHECKSUM
                total += size
                calls[name] += 1
                by_reducer[name] += size
                first = min(first or stamp, stamp)
                last = max(last or stamp, stamp)
                if at is None or schema is None:
                    continue
                changed = schema.changes(data, at, end) if count == 1 else None
                if changed is None:
                    unread += size
                    continue
                read[name] += 1
                sizes, rows = tables.setdefault(name, (Counter(), Counter()))
                sizes.update(changed[0])
                rows.update(changed[1])
            if segment_first is not None and segment_first < since:
                break
    seconds = (last - first) / MICROS if total and last > first else 0
    steps = calls[STEP]
    return {
        'seconds': round(seconds, 1),
        'bytes': total,
        'megabytesPerDay': round(total / seconds * DAY / 1e6, 1) if seconds else None,
        'steps': steps,
        'stepsPerSecond': round(steps / seconds, 2) if seconds else None,
        'bytesPerStep': round(by_reducer[STEP] / steps, 1) if steps else None,
        'unreadBytes': unread,
        'reducers': {n: {'calls': calls[n], 'bytes': b} for n, b in by_reducer.most_common()},
        'tables': {n: {t: {'bytes': b, 'rowChanges': rows[t],
                           'bytesPerCall': round(b / read[n], 1)}
                       for t, b in sizes.most_common()}
                   for n, (sizes, rows) in tables.items()},
    }


def get(url):
    with urllib.request.urlopen(url, timeout=10) as answer:
        return answer.read()


def inspect_server(url, database):
    """(schema, replica folder name). Both come from open endpoints, so no owner login is needed."""
    document = json.loads(get(f'{url}/v1/database/{database}/schema?version=9'))
    identity = get(f'{url}/v1/database/{database}/identity').decode().strip()
    names, replica = {}, None
    for line in get(f'{url}/v1/metrics').decode().splitlines():
        if identity not in line:
            continue
        table = re.search(r'table_id="(\d+)",table_name="([^"]+)"', line)
        if table:
            names[int(table[1])] = table[2]
        found = re.search(r'replica_id="(\d+)"', line)
        replica = found[1] if found else replica
    return Schema(document, names), replica


def newest_replica(data_dir):
    """The database written most recently, which is the live one on a normal host."""
    replicas = [r for r in (data_dir / 'replicas').iterdir() if r.is_dir() and segments(r)]
    if not replicas:
        raise SystemExit('No database log found')
    return max(replicas, key=lambda r: segments(r)[-1].stat().st_mtime)


def show(report):
    now = report['recent']
    print(f"Log {report['replica']}: {report['totalBytes'] / 1e9:.2f} GB in {report['segments']} files")
    print('\nPer day (UTC, MB on disk; the server compresses finished files)')
    for day, size in report['days'].items():
        print(f'  {day}  {size / 1e6:9.1f}')
    print(f"\nLast {now['seconds']} s: {now['steps']} steps, {now['stepsPerSecond']} a second, "
          f"{now['bytesPerStep']} bytes a step, {now['megabytesPerDay']} MB a day at this rate")
    for name, row in now['reducers'].items():
        print(f"  {name}: {row['calls']} calls, {row['bytes']} bytes")
        for table, cost in now['tables'].get(name, {}).items():
            print(f"      {table:34} {cost['bytesPerCall']:9.1f} bytes a call, {cost['rowChanges']} row changes")
    if now['unreadBytes']:
        print(f"  {now['unreadBytes']} bytes could not be split by table, "
              'for example from before a release that changed a table')


def main(argv=None):
    config = tomllib.loads((ROOT / 'dev.toml').read_text())
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--data-dir', type=Path, default=ROOT / '.spacetime-data')
    parser.add_argument('--replica', help='replica folder; default is the one the server names')
    parser.add_argument('--url', default=f"http://{config['server']['host']}:{config['server']['port']}")
    parser.add_argument('--database', default=config['project']['database'])
    parser.add_argument('--minutes', type=float, default=5)
    parser.add_argument('--no-tables', action='store_true', help='do not contact the server')
    parser.add_argument('--limit-mb', type=float, help='exit 1 when the recent rate is above this many MB a day')
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args(argv)
    schema, name = (None, None) if args.no_tables else inspect_server(args.url, args.database)
    name = args.replica or name
    replica = args.data_dir / 'replicas' / name if name else newest_replica(args.data_dir)
    paths = segments(replica)
    now = round(datetime.now(timezone.utc).timestamp() * MICROS)
    report = {
        'replica': replica.name,
        'segments': len(paths),
        'totalBytes': sum(p.stat().st_size for p in paths),
        'days': per_day(paths, now),
        'recent': recent(paths, schema, now - round(args.minutes * 60 * MICROS)),
    }
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        show(report)
    rate = report['recent']['megabytesPerDay']
    if args.limit_mb is not None and rate is not None and rate > args.limit_mb:
        print(f'Log growth of {rate} MB a day is above the limit of {args.limit_mb} MB', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
