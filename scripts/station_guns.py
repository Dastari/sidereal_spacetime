#!/usr/bin/env python3
"""Show or switch the guns of a station (#490). They are delivered switched off.

  station_guns.py show STATION_ID --server URL --database NAME
  station_guns.py on   STATION_ID --server URL --database NAME --confirm-database NAME
  station_guns.py off  STATION_ID --server URL --database NAME --confirm-database NAME

off undoes on. Both can be repeated, also after a run that stopped half way: a gun that already
stands as asked stays as it is. Staff can still switch single guns at a power console.
"""
import argparse
import json
import time
from pathlib import Path

from ship_wipe import ROOT, call, sql

SERVICES = ROOT / 'packages/content/src'


def guns_of(plan_id, folder=SERVICES):
    """The mounts of a plan that hold a weapon. Magazines have no switch."""
    for path in sorted(Path(folder).glob('station-*-services*.json')):
        services = json.loads(path.read_text())
        if services['planId'] == plan_id:
            return [m['id'] for arm in services['arms'] for m in arm['mounts']
                    if not m['component'].startswith('magazine.')]
    raise SystemExit(f'No list of services for the plan {plan_id}')


def states(guns, station, devices, faults):
    """Each gun: on, off, cut, broken, or new when the station has not taken it over yet."""
    known = {row['device_id'] for row in devices if row['station_id'] == station}
    bad = {}
    for row in faults:
        if row['station_id'] == station:
            bad.setdefault(row['target_id'], set()).add(row['kind'])
    return {gun: '+'.join(sorted(bad[gun])) if gun in bad else 'on' if gun in known else 'new' for gun in guns}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=('show', 'on', 'off'))
    parser.add_argument('station', help='Station id, for example keystone')
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--confirm-database', help='Repeat --database exactly to switch')
    args = parser.parse_args(argv)
    if args.action != 'show' and args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    read = lambda table: sql(args.server, args.database, f'SELECT * FROM {table}')
    host = [row for row in read('station_plan_host') if row['station_id'] == args.station]
    if not host:
        raise SystemExit(f'No station {args.station} in {args.database}')
    guns = guns_of(host[0]['plan_id'])
    now = lambda: states(guns, args.station, read('station_power_device'), read('station_power_fault'))
    if args.action != 'show':
        stamp = time.strftime('%Y%m%d-%H%M%S', time.gmtime())
        for gun in guns:
            call(args.server, args.database, 'operator_set_station_fault', f'guns-{args.action}-{stamp}-{gun}',
                 args.station, 'off', gun, args.action == 'off')
    result = now()
    for gun, state in result.items():
        print(f'{gun:18} {state}')
    print(f"{sum(s == 'on' for s in result.values())} of {len(guns)} guns of {args.station} are switched on")
    # A cut or broken gun keeps that state; only its switch is asked for here.
    wrong = [g for g, s in result.items() if s == 'new' or ('off' in s.split('+')) != (args.action == 'off')]
    if args.action != 'show' and wrong:
        raise SystemExit(f"Not switched {args.action}: {', '.join(wrong)}")


if __name__ == '__main__':
    main()
