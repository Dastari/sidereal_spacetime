#!/usr/bin/env python3
"""Give a placed station another revision of its plan while it is in use, and count what must not move.
It never picks a server by itself.

  station_revision.py show  --server URL --database NAME --station keystone
  station_revision.py place --server URL --database NAME --station keystone --revision 2 --confirm-database NAME

show only reads: the revision now, the ships at its berths, and how many of each thing there are. place
does the same, changes the revision, reads all of it again and names every row that is gone or moved.
The way back is place with the old revision. The server refuses, and changes nothing, when somebody or
something is where a part comes or goes; it says who.
"""
import argparse
import json
import time

from ship_wipe import cli, sql

# What people own or left there. The columns are where a thing is and whose it is; anything else may
# change by itself while the server runs.
KEEP = {
    'ship': ('id', ('owner', 'name')),
    'station_berth_claim': ('ship_id', ('station_id', 'berth_id', 'phase', 'to_x', 'to_y', 'to_heading')),
    'character': ('id', ('ship_id',)),
    'inventory_container': ('id', ('ship_id', 'local_x', 'local_y')),
    'inventory_item': ('id', ('container_id', 'slot', 'definition_id')),
    'placed_gear': ('id', ('ship_id', 'deck_id', 'x', 'y')),
    'salvage_container': ('id', ('ship_id', 'deck_id')),
    'ship_cargo_container': ('id', ('ship_id',)),
    'station_rack_guest': (None, ()),
    'station_shop_stock': (None, ()),
    'station_yard': (None, ()),
    'station_crate': (None, ()),
    'station_crane': (None, ()),
    'station_crane_orders': (None, ()),
    'factory_line': ('id', ('instance_id', 'deck_id', 'x', 'y')),
    'station_visit': ('character_id', ('station_id', 'deck')),
}
DESIGNER = 1_000_000  # revisions that the station designer made begin here


def key(table, row):
    column = KEEP[table][0] or next(iter(row))
    return json.dumps(row[column])


def look(read, station):
    """Every row that has to stay, by table, and where the held ships stand."""
    seen = {table: {key(table, row): row for row in read(f'SELECT * FROM {table}')} for table in KEEP}
    held = {row['ship_id'] for row in seen['station_berth_claim'].values()
            if row['station_id'] == station and row['phase'] == 'docked'}
    seen['ships at the station'] = {json.dumps(row['ship_id']): row for row in read('SELECT * FROM ship_world_motion')
                                    if row['ship_id'] in held}
    return seen


def compare(before, after):
    """The rows that are gone and those that moved, in words."""
    found = []
    for table, rows in before.items():
        columns = ('x', 'y', 'heading') if table not in KEEP else KEEP[table][1]
        for name, row in rows.items():
            now = after[table].get(name)
            moved = now and [c for c in columns if c in row and row[c] != now[c]]
            if not now or moved:
                found.append(f'{table} {name}: ' + ('gone' if not now else ', '.join(f'{c} {row[c]} -> {now[c]}' for c in moved)))
    return found


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=('show', 'place'))
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--station', required=True, help='Id of the placed station')
    parser.add_argument('--revision', type=int, help='The revision of its plan that it gets')
    parser.add_argument('--confirm-database', help='Repeat --database exactly to place')
    args = parser.parse_args(argv)
    if args.action == 'place' and (args.confirm_database != args.database or not args.revision):
        raise SystemExit('place needs --revision, and --confirm-database must repeat --database exactly')
    read = lambda query: sql(args.server, args.database, query)
    old = next((h for h in read('SELECT * FROM station_plan_host') if h['station_id'] == args.station), None)
    if not old:
        raise SystemExit(f'{args.station} is not placed')
    print(f"Now: {old['name']}, plan {old['plan_id']} revision {old['plan_revision']}, stage {old['stage']}, at {old['x']:.0f}, {old['y']:.0f}")
    before = look(read, args.station)
    names = {row['id']: row['name'] for row in before['ship'].values()}
    for row in before['station_berth_claim'].values():
        if row['station_id'] == args.station:
            print(f"  berth {row['berth_id'] or '-'}: {names.get(row['ship_id'], '?')} {row['ship_id']} ({row['phase']})")
    people = [row for row in before['station_visit'].values() if row['station_id'] == args.station]
    print(f'  {len(people)} people on it')
    if args.action == 'show':
        for table, rows in before.items():
            print(f'  {len(rows):6} {table}')
        return
    if old['plan_revision'] > DESIGNER:
        raise SystemExit('Its layout was made in the station designer, and another revision would throw that away')
    if old['plan_revision'] == args.revision:
        raise SystemExit('It has that revision already')
    # Behind '--', because x and y can be negative.
    cli(['call', '--server', args.server, '--yes', '--no-config', '--', args.database, 'operator_place_station', *map(json.dumps, (
        f"station-revision-{args.revision}-{time.strftime('%Y%m%d-%H%M%S', time.gmtime())}", args.station, old['plan_id'], args.revision,
        old['system_id'], old['name'], old['faction_id'], old['x'], old['y'], old['heading'], old['stage']))])
    after = look(read, args.station)
    print(f'{args.station} has revision {args.revision} now')
    for table, rows in before.items():
        print(f'  {len(rows):6} before {len(after[table]):6} after  {table}')
    found = compare(before, after)
    print('Nothing is gone and nothing moved' if not found else 'LOOK AT THESE:\n  ' + '\n  '.join(found[:40]))
    if found:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
