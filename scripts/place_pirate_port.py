#!/usr/bin/env python3
"""Preview, place or retire Nelcynda. Requires an explicit target. No tester grants."""
import argparse
import json
import math
import uuid

from place_outpost import find, in_the_way, surroundings
from ship_wipe import cli, sql

SYSTEM = 'ad7bf00a-caa0-50ee-b307-332afaac71a1'
PORT = 'nelcynda'
# The plan that ships now. A port with the one before gets it at the same place, as soon as nobody is in the way.
REVISION = 2
# Metres from the middle of Keystone: past the gate and out of every rock field, two minutes of flight.
FROM_KEYSTONE = (6800, 4200)
# Both pad axes, hold points, starter berths and the flight paths between them.
CLEARANCE = (0, 0, 450)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('show', 'place', 'undo'))
    parser.add_argument('--server', required=True)
    parser.add_argument('--database', required=True)
    parser.add_argument('--confirm-database')
    parser.add_argument('--stage', choices=('testers', 'public'), default='testers')
    parser.add_argument('--at', nargs=2, type=float, metavar=('X', 'Y'))
    args = parser.parse_args(argv)
    if args.action != 'show' and args.confirm_database != args.database:
        parser.error('Repeat the target name with --confirm-database')

    def read(query):
        return sql(args.server, args.database, query)

    old = next((h for h in read('SELECT * FROM station_plan_host') if h['station_id'] == PORT), None)
    if old and ((old['plan_id'], old['system_id'], old['faction_id'], old['heading']) != (PORT, SYSTEM, 'riftjack', 0)
                or old['plan_revision'] not in (1, REVISION)):
        parser.error('Unexpected existing station or revision. No change.')
    stage = 'off' if args.action == 'undo' else args.stage
    if old:
        at = old['x'], old['y']
        print('Current stage:', old['stage'], 'at', at, 'revision', old['plan_revision'])
        if args.at and tuple(args.at) != at:
            parser.error('This command never moves an existing port')
        if args.action != 'show' and (old['stage'], old['plan_revision']) == (stage, REVISION):
            print('Already at requested stage')
            return
        if stage != 'public' and args.action != 'show':
            for table in ('station_visit', 'station_berth_claim'):
                if read(f"SELECT station_id FROM {table} WHERE station_id = '{PORT}'"):
                    parser.error('Clear all visitors and ships before withdrawing access')
    elif stage == 'off':
        print('Already absent')
        return
    # Where it stands already, ships come and go: nothing to check any more.
    if stage != 'off' and (not old or old['stage'] == 'off'):
        if not any(s['id'] == SYSTEM for s in read('SELECT id FROM world_system')):
            parser.error('Open the home system first')
        keep, _ = surroundings(read, SYSTEM, PORT)
        keep += [('rock', r['x'], r['y'], r['radius'] + CLEARANCE[2])
                 for r in read('SELECT system_id, x, y, radius FROM giant_asteroid') if r['system_id'] == SYSTEM]
        if not old:
            home = next((h for h in read("SELECT * FROM station_plan_host WHERE station_id = 'keystone'") if h['system_id'] == SYSTEM), None)
            if not args.at and not home:
                parser.error('Keystone is not placed: say where with --at')
            at = args.at or find(home['x'] + FROM_KEYSTONE[0], home['y'] + FROM_KEYSTONE[1], keep, CLEARANCE)
        if not at or not all(map(math.isfinite, at)):
            parser.error('No clear approach here')
        near = in_the_way(*at, keep, CLEARANCE)
        if near:
            problem = 'In the way: ' + ', '.join(f'{name} ({metres:.0f} m too near)' for name, metres in near)
            if args.action != 'show':
                parser.error(problem)
            print(problem)
    print('Nelcynda revision', REVISION, 'at', at, 'stage', stage)
    if args.action == 'show':
        return
    values = [str(uuid.uuid4()), PORT, PORT, REVISION, SYSTEM, 'Nelcynda', 'riftjack', *at, 0, stage]
    cli(['call', '--server', args.server, '--yes', '--no-config', '--', args.database,
         'operator_place_station', *map(json.dumps, values)])


if __name__ == '__main__':
    main()
