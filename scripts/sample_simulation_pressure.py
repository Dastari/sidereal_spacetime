"""Sample server tick windows alongside Linux host pressure on the database host.

Writes JSON lines to stdout. Each tick represents the preceding 20 callbacks.
Pressure uses Linux PSI "some" cumulative stall times between observations.
"""
import argparse
import json
import time
from pathlib import Path
from urllib.parse import urlsplit

from ship_wipe import sql


def stall_us(resource):
    try:
        lines = Path('/proc/pressure', resource).read_text().splitlines()
        for line in lines:
            if line.startswith('some '):
                return int(dict(pair.split('=') for pair in line.split()[1:])['total'])
    except (OSError, ValueError, KeyError):
        return None
    return None


def percent(start, end, seconds):
    if start is None or end is None or start > end or seconds <= 0:
        return None
    return round((end - start) / (seconds * 10000), 3)


def sample(server, database, duration):
    deadline = time.monotonic() + duration
    previous = None
    while True:
        rows = sql(server, database, 'SELECT * FROM simulation_sample')
        now = time.monotonic()
        if rows and (previous is None or previous[0] != rows[0]['tick']):
            cpu, io = stall_us('cpu'), stall_us('io')
            row = rows[0]
            row['observed_unix_s'] = time.time()
            if previous:
                elapsed = now - previous[1]
                row.update(interval_s=elapsed, cpu_stall_pct=percent(previous[2], cpu, elapsed),
                           io_stall_pct=percent(previous[3], io, elapsed))
            yield row
            previous = row['tick'], now, cpu, io
        if now >= deadline:
            break
        time.sleep(min(1, deadline - now))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server', required=True)
    parser.add_argument('--database', required=True)
    parser.add_argument('--seconds', type=int, default=60)
    args = parser.parse_args()
    if urlsplit(args.server).hostname not in ('127.0.0.1', 'localhost', '::1'):
        parser.error('Run on the database host with a loopback URL to measure its pressure.')
    if args.seconds <= 0:
        parser.error('Duration must be positive.')
    for reading in sample(args.server, args.database, args.seconds):
        print(json.dumps(reading, allow_nan=False), flush=True)
