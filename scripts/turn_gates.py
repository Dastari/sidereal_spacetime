#!/usr/bin/env python3
"""Turn the live jump gates the way the star systems say (packages/content/src/systems/*.json).

  turn_gates.py --server URL --database NAME                                    what would change
  turn_gates.py --server URL --database NAME --apply --confirm-database NAME    do it

A gate has one front: ships go in there and come out there. Only the direction changes, never the place, so a
ship beside a gate stays where it is. The server refuses while a ship is on its way through the pair. It can
be repeated: a gate that stands right already is left alone.
"""
import argparse
import json
import math
import time
from pathlib import Path

from ship_wipe import cli, sql

SYSTEMS = Path(__file__).parent.parent / 'packages/content/src/systems'


def apart(a, b):
    return abs(math.remainder(a - b, 2 * math.pi))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--apply', action='store_true', help='Turn the gates')
    parser.add_argument('--confirm-database', help='Repeat --database exactly. Required with --apply')
    args = parser.parse_args(argv)
    if args.apply and args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')

    def gates():
        rows = sql(args.server, args.database, 'SELECT * FROM transit_gate_structure')
        return {row['gate_id']: row for row in rows}

    wanted = [gate for file in sorted(SYSTEMS.glob('*.json')) for gate in json.loads(file.read_text()).get('gates', [])]
    for gate in wanted:
        live = gates()
        row = live.get(gate['id'])
        if not row:
            print(f"{gate['id']}: not in this world")
            continue
        old, new = float(row['heading']), gate['heading']
        if apart(old, new) < 1e-6:
            print(f"{gate['id']}: stands right, ships go in with heading {math.degrees(old):.0f}")
            continue
        print(f"{gate['id']}: from heading {math.degrees(old):.0f} to {math.degrees(new):.0f}")
        if not args.apply:
            continue
        # Its ships come out at the front of the other gate, against the way in there.
        other = live.get(row['destination_gate_id'])
        end = ([float(other['x']), float(other['y']), float(other['heading']) + math.pi] if other else
               [float(row[f'destination_{key}']) for key in ('x', 'y', 'heading')])
        values = [f"turn-gate-{time.time_ns()}", row['gate_id'], row['system_id'], row['name'], float(row['x']),
                  float(row['y']), new, row['spec_json'], row['destination_system_id'], row['destination_gate_id'], *end,
                  float(row['power_available_mw']), row['powered'] in (True, 'true'), int(row['revision'])]
        # Behind "--", or a negative number is taken for an option.
        cli(['call', '--server', args.server, '--yes', '--no-config', '--', args.database, 'register_transit_gate',
             *(json.dumps(value) for value in values)])
    print('Done:' if args.apply else 'Dry run, nothing is changed. Now:')
    for gate_id, row in gates().items():
        print(f"  {gate_id}: in with heading {math.degrees(float(row['heading'])):.0f}, its ships come out over there with "
              f"{math.degrees(float(row['destination_heading'])):.0f}")


if __name__ == '__main__':
    main()
