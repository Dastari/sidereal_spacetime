"""Operator-only repair and rearm of the named character's current test ship."""
import argparse
import json
import uuid

from dev import DB_URL
from ship_upgrade import quote
from ship_wipe import call, ledger, sql


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('character', help='Exact character name')
    parser.add_argument('--database', required=True, help='Explicit local test database name')
    parser.add_argument('--operation-id', help='Reuse a prior ID to safely retry the same request')
    args = parser.parse_args()
    actors = sql(DB_URL, args.database,
                 f'SELECT id, ship_id FROM character WHERE name = {quote(args.character)}')
    if len(actors) != 1 or not actors[0]['ship_id']:
        raise SystemExit('Expected one character with an assigned ship')
    actor = actors[0]
    operation = args.operation_id or 'range-' + str(uuid.uuid4())
    print(f"Resetting {actor['ship_id']} in {args.database} ({operation})", flush=True)
    call(DB_URL, args.database, 'operator_reset_test_ship', actor['id'], actor['ship_id'], operation)
    print(json.dumps(ledger(DB_URL, args.database, operation)['summary'], indent=2))


if __name__ == '__main__':
    main()
