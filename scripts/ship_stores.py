#!/usr/bin/env python3
"""Plan or apply the additive Bastion r6 stores fit: cargo crates, suit lockers, suit propellant tank.

Without --apply this records an operator dry run and prints where everything would go. The ship is
not changed. --apply plans again inside the reducer and commits everything or nothing. Server,
database and character are always explicit.
"""
import argparse
import json
import uuid

from ship_upgrade import quote
from ship_wipe import call, ledger, require_operation_id, sql

FIT = 'bastion-stores-v1'


def resolve(server, database, name):
    """The one character with this exact name, and their current ship's installed instance."""
    actors = sql(server, database, f'SELECT id, ship_id FROM character WHERE name = {quote(name)}')
    if len(actors) != 1 or not actors[0]['ship_id']:
        raise SystemExit('Expected one character with an assigned ship')
    ship = actors[0]['ship_id']
    instances = sql(server, database, 'SELECT id, revision, blueprint_sha_256 FROM construction_instance '
                                      f'WHERE id = {quote(ship)}')
    if len(instances) != 1:
        raise SystemExit('The character is not assigned to an installed ship')
    return actors[0]['id'], instances[0]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('character', help='Exact character name')
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--apply', action='store_true', help='Commit the fit instead of a dry run')
    parser.add_argument('--operation-id', help='Reuse a prior ID to retry the same request safely')
    parser.add_argument('--confirm-database', help='Repeat --database exactly. Required with --apply')
    args = parser.parse_args(argv)
    if args.apply and args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    character, instance = resolve(args.server, args.database, args.character)
    operation = require_operation_id(args.operation_id or f'stores-{uuid.uuid4()}')
    print(f"{'Applying' if args.apply else 'Planning'} {FIT} on {instance['id']} "
          f"revision {instance['revision']} in {args.database} ({operation})", flush=True)
    call(args.server, args.database, 'operator_fit_ship_stores', operation, not args.apply, character,
         instance['id'], FIT, int(instance['revision']), instance['blueprint_sha_256'])
    summary = ledger(args.server, args.database, operation)['summary']
    print(json.dumps(summary, indent=2))
    if summary['refusals']:
        raise SystemExit('Refused: ' + '; '.join(summary['refusals']))


if __name__ == '__main__':
    main()
