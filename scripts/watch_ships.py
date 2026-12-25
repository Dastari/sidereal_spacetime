#!/usr/bin/env python3
"""Operator tooling: the parked ships of the Common Watch (#1652).

  list     read-only: every parked ship of the Watch with its design and berth
  replace  the plan of today in the place of each of them (or of one, with --ship-id): a dry run that says
           what happens; with --confirm-database equal to --database also a backup, and the change.
           A ship with the newest plan: "nothing to do".

A ship keeps its ID, name and berth. It is refused while somebody is aboard or on its hull, while
another ship is docked to it, or with things in its storage. What a player laid down on its deck lies
in front of the berth afterwards. The old rows stay in the archive under the operation.
Every command names the server and database. The CLI identity is the deployment owner, as in ship_wipe.py.

See the wiki: Operations/Ship Wipe Runbook ("The parked ships of the Common Watch").
"""
import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ship_wipe import call, export, ledger, sql  # noqa: E402

PREFIX = 'trusted-prefab:'
# Must mirror WATCH_SHIPS and WATCH_SHIP_SUCCESSORS in packages/content/src/prefabs/common-watch.ts.
DESIGNS = {'cw.s.patrol', 'cw.s.patrol-plan', 'cw.m.cutter', 'cw.m.cutter-plan'}
NEWEST = 'it has the newest plan already'


def parked(server, database):
    """The ships of the Watch that nobody owns."""
    owned = {r['ship_id'] for r in sql(server, database, 'SELECT ship_id FROM game_ship_access')}
    berths = {r['ship_id']: r for r in sql(server, database, 'SELECT ship_id, station_id, berth_id FROM station_berth_claim')}
    ships = []
    for row in sql(server, database, 'SELECT id, name, blueprint_id, revision FROM construction_instance'):
        design = row['blueprint_id'].removeprefix(PREFIX)
        if design.split(':')[0] not in DESIGNS or row['id'] in owned:
            continue
        berth = berths.get(row['id'])
        ships.append({'shipId': row['id'], 'name': row['name'], 'revision': int(row['revision']),
                      'design': design,
                      'berth': f"{berth['station_id']} {berth['berth_id']}" if berth else 'no berth'})
    return sorted(ships, key=lambda s: (s['name'], s['shipId']))


def show(ship):
    return f"{ship['name']}  {ship['design']}  {ship['berth']}  {ship['shipId']}"


def list_ships(args):
    ships = parked(args.server, args.database)
    for ship in ships:
        print(show(ship))
    print(f'{len(ships)} parked ships of the Watch')
    return ships


def plan_text(summary):
    old, new = summary['from'], summary['to']
    lines = [f"  {old['design']} r{old['revision']} -> {new['design']} r{new['revision']},"
             f" stays at {summary['stationId'] or 'its place'} {summary['berthId']}"]
    where = summary.get('thingsGoTo')
    for thing in summary['things']:
        lines.append(f"  {thing['name']} of character {thing['characterId']} goes to"
                     + (f" {where['stationId']}, {where['x']:g}, {where['y']:g}" if where else ' no free place'))
    return '\n'.join(lines)


def replace(args):
    if args.confirm_database and args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    ships = [s for s in parked(args.server, args.database) if args.ship_id in (None, s['shipId'])]
    if not ships:
        raise SystemExit('No such parked ship of the Watch')
    # To the millisecond: a second look in the same second must not find the answer of the first.
    stamp, ready, refused = f"{time.strftime('%Y%m%d-%H%M%S', time.gmtime())}-{time.time_ns() // 1_000_000 % 1000:03}", [], 0

    def run(ship, operation, dry):
        call(args.server, args.database, 'operator_replace_watch_ship', operation, dry, ship['shipId'], ship['revision'])
        return ledger(args.server, args.database, operation)['summary']

    for ship in ships:
        print(show(ship))
        operation = f"watch-{ship['shipId'][:8]}-{stamp}"
        plan = run(ship, operation + '-dry', True)
        if NEWEST in plan['refusals']:
            print('  Nothing to do.')
            continue
        print(plan_text(plan))
        for reason in plan['refusals']:
            print(f'  REFUSED: {reason}', file=sys.stderr)
        if plan['refusals']:
            refused += 1
        else:
            ready.append((ship, operation))
    if ready and not args.confirm_database:
        print(f'Dry run: nothing changed. To replace: the same line with --confirm-database {args.database}')
    elif ready:
        export(args)
        for ship, operation in ready:
            run(ship, operation, False)
            now = next(s for s in parked(args.server, args.database) if s['shipId'] == ship['shipId'])
            if now['name'] != ship['name'] or now['berth'] != ship['berth'] or now['revision'] != ship['revision'] + 1:
                raise SystemExit(f"{ship['name']} is not as it should be: {show(now)}")
            print(f'Replaced: {show(now)}, operation {operation}')
    if refused:
        sys.exit(2)
    return ready


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    for name, func in (('list', list_ships), ('replace', replace)):
        p = sub.add_parser(name)
        p.add_argument('--server', required=True, help='explicit server URL (no default)')
        p.add_argument('--database', required=True, help='explicit database name (no default)')
        p.set_defaults(func=func)
        if name == 'replace':
            p.add_argument('--ship-id', help='only this ship')
            p.add_argument('--confirm-database', help='replace really; without it a dry run only')
            p.add_argument('--out-dir', help='for the backup; defaults to .runtime/ship-wipe-backups (outside git)')
    args = parser.parse_args()
    args.func(args)


if __name__ == '__main__':
    try:
        main()
    except RuntimeError as error:
        print(f'error: {error}', file=sys.stderr)
        sys.exit(1)
