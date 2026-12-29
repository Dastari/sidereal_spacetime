#!/usr/bin/env python3
"""Preview, place or retire Nelcynda. Requires an explicit target. No tester grants.
upgrade adds the outer pier in place. undo-upgrade removes just that pier.
undo withdraws access to the whole port and keeps its current revision."""
import argparse
import json
import math
import uuid

from place_outpost import find, in_the_way, surroundings
from ship_wipe import cli, sql
from station_revision import compare

SYSTEM = 'ad7bf00a-caa0-50ee-b307-332afaac71a1'
PORT = 'nelcynda'
PREVIOUS = 2
REVISION = 3
# Metres from the middle of Keystone: past the gate and out of every rock field, two minutes of flight.
FROM_KEYSTONE = (6800, 4200)
# Both pad axes, hold points, starter berths and the flight paths between them.
CLEARANCE = (0, 0, 450)


def snapshot(read):
    """Only the port in question. Travellers at another station can come and go."""
    def here(table, key):
        return {row[key]: row for row in read(f"SELECT * FROM {table} WHERE station_id = '{PORT}'")}

    claims = here('station_berth_claim', 'ship_id')
    held = {ship for ship, row in claims.items() if row['phase'] == 'docked'}
    return {
        'station_berth_claim': claims,
        'station_visit': here('station_visit', 'character_id'),
        'ships at the station': {r['ship_id']: r for r in read('SELECT ship_id, x, y, heading FROM ship_world_motion')
                                 if r['ship_id'] in held},
        'station_shop_stock': {r['id']: r for r in read('SELECT id, shop_key, quantity FROM station_shop_stock')
                               if json.loads(r['shop_key'])[0] == PORT},
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=('show', 'place', 'undo', 'upgrade', 'undo-upgrade'))
    parser.add_argument('--server', required=True)
    parser.add_argument('--database', required=True)
    parser.add_argument('--confirm-database')
    parser.add_argument('--stage', choices=('testers', 'public'))
    parser.add_argument('--at', nargs=2, type=float, metavar=('X', 'Y'))
    args = parser.parse_args(argv)
    if args.action != 'show' and args.confirm_database != args.database:
        parser.error('Repeat the target name with --confirm-database')

    def read(query):
        return sql(args.server, args.database, query)

    def host():
        return next((h for h in read('SELECT * FROM station_plan_host') if h['station_id'] == PORT), None)

    old = host()
    if old and ((old['plan_id'], old['system_id'], old['faction_id'], old['heading']) != (PORT, SYSTEM, 'riftjack', 0)
                or old['plan_revision'] not in (1, PREVIOUS, REVISION)):
        parser.error('Unexpected existing station or revision. No change.')
    changing = args.action in ('upgrade', 'undo-upgrade')
    revision = old['plan_revision'] if old else REVISION
    stage = 'off' if args.action == 'undo' else args.stage or 'testers'
    if changing:
        if not old or revision not in (PREVIOUS, REVISION):
            parser.error('Expected an existing revision 2 or 3 port')
        if args.stage:
            parser.error('A revision change always preserves the access stage')
        stage = old['stage']
        revision = REVISION if args.action == 'upgrade' else PREVIOUS
    if old:
        at = old['x'], old['y']
        print('Current stage:', old['stage'], 'at', at, 'revision', old['plan_revision'])
        if args.at and tuple(args.at) != at:
            parser.error('This command never moves an existing port')
        if args.action != 'show' and (old['stage'], old['plan_revision']) == (stage, revision):
            print('Already at requested stage and revision')
            return
        if args.action == 'undo-upgrade':
            if any(h['berth_id'] in ('T2', 'EVA') for h in
                   read(f"SELECT berth_id FROM station_hatch WHERE station_id = '{PORT}'")):
                parser.error('Wait for both outer pier locks to finish cycling')
        if not changing and stage != 'public' and args.action != 'show':
            for table in ('station_visit', 'station_berth_claim'):
                if read(f"SELECT station_id FROM {table} WHERE station_id = '{PORT}'"):
                    parser.error('Clear all visitors and ships before withdrawing access')
    elif stage == 'off':
        print('Already absent')
        return
    # The server checks free ships and suits against the changed outline in the write transaction.
    if stage != 'off' and (not old or old['stage'] == 'off' or args.action == 'upgrade'):
        if not any(s['id'] == SYSTEM for s in read('SELECT id FROM world_system')):
            parser.error('Open the home system first')
        keep, _ = surroundings(read, SYSTEM, PORT)
        if changing:
            keep = [item for item in keep if not item[0].startswith('ship ')]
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
    print('Nelcynda revision', revision, 'at', at, 'stage', stage)
    if args.action == 'show':
        return
    if changing:
        before = snapshot(read)
        if args.action == 'undo-upgrade' and any(
            row['station_id'] == PORT and 'T2' in (row['berth_id'], row.get('wanted_berth_id'))
            for row in before['station_berth_claim'].values()
        ):
            parser.error('Clear T2 and its queue before removing the pier')
        if host() != old:
            parser.error('The placed station changed during inspection')
    values = [str(uuid.uuid4()), PORT, PORT, revision, SYSTEM,
              old['name'] if old else 'Nelcynda', 'riftjack', *at, 0, stage]
    cli(['call', '--server', args.server, '--yes', '--no-config', '--', args.database,
         'operator_place_station', *map(json.dumps, values)])
    if changing:
        current = host()
        if not current or current['plan_revision'] != revision or any(
                old[key] != current[key] for key in ('system_id', 'plan_id', 'name', 'faction_id', 'x', 'y', 'heading', 'stage')):
            raise SystemExit('Placement returned but the station did not match. Inspect before retrying.')
        after = snapshot(read)
        changes = compare(before, after)
        for key, row in before['station_shop_stock'].items():
            current_stock = after['station_shop_stock'].get(key)
            if current_stock and row != current_stock:
                changes.append(f'Stock changed for {key}')
        if changes:
            raise SystemExit('Revision applied. Inspect changed rows before proceeding:\n' + '\n'.join(changes[:40]))
        print('Revision verified. No missing rows or moved ships.')


if __name__ == '__main__':
    main()
