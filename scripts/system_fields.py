#!/usr/bin/env python3
"""Put the asteroid fields that belong to the star systems onto their live maps (#1180).

  system_fields.py --server URL --database NAME                                    what would change
  system_fields.py --server URL --database NAME --apply --confirm-database NAME    do it

The fields are in packages/content/src/mapped-fields.ts. Everything else on the maps stays. Without
--apply nothing changes but the list of operator operations. --apply does the dry run first and stops
if a map is changed in between. It can be repeated, also after a run that stopped half way: a map that
has these fields already stays as it is. The maps from before are kept in system_map_edit.
"""
import argparse
import time

from ship_wipe import call, ledger, sql

# The words of the server (MAPPED_FIELDS), and the systems they mean.
SYSTEMS = {'home': 'ad7bf00a-caa0-50ee-b307-332afaac71a1', 'acubens': '3ad2d360-961a-5d83-8dd4-9ce340bca4be'}


def step(server, database, system, dry_run, revision=0):
    """One call. What the server says of it, from the list of operator operations."""
    operation = f"fields-{system}-{'plan' if dry_run else 'apply'}-{time.time_ns()}"
    call(server, database, 'operator_apply_system_fields', operation, system, dry_run, revision)
    return ledger(server, database, operation)['summary']


def tell(summary):
    revision = summary['fromRevision']
    print(f"{summary['system']}, map revision {revision}:")
    if not summary['changed']:
        print('  has these fields already, nothing to do')
    for line in summary['differences']:
        print(f'  {line}')
    for field in summary['fields']:
        print(f"  {field['name']}: about {field['rocks']} rocks around {field['x']:.0f}, {field['y']:.0f}")
    if summary['old']:
        print(f"  still of the old kind, with nothing to mine: {', '.join(summary['old'])}")
    if summary['playersThere']:
        print(f"  players in this system, who see it at once: {summary['playersThere']}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--system', choices=SYSTEMS, action='append', help='Only this one')
    parser.add_argument('--apply', action='store_true', help='Change the maps')
    parser.add_argument('--confirm-database', help='Repeat --database exactly. Required with --apply')
    args = parser.parse_args(argv)
    if args.apply and args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    there = {row['id'] for row in sql(args.server, args.database, 'SELECT id FROM world_system')}
    plans = {}
    for system in args.system or SYSTEMS:
        if SYSTEMS[system] not in there:
            print(f'{system}: not in this world. It gets its fields when it is opened')
            continue
        plans[system] = step(args.server, args.database, system, True)
        tell(plans[system])
    if not args.apply:
        print('Dry run: nothing is changed')
        return
    for system, plan in plans.items():
        if plan['changed']:
            done = step(args.server, args.database, system, False, int(plan['fromRevision']))
            print(f"{done['system']}: done, map revision {done['revision']}")


if __name__ == '__main__':
    main()
