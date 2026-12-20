"""List mounted drone bays, optionally supplying assembly parts on a test ship."""
import argparse
import json
import re
import uuid

from dev import DB_URL
from ship_upgrade import quote
from ship_wipe import call, ledger, sql


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('character', help='Exact character name')
    parser.add_argument('--database', required=True, help='Explicit local test database name')
    parser.add_argument('--supply', metavar='DEVICE_ID', help='Supply the listed device with test parts')
    parser.add_argument('--operation-id', help='Reuse a prior ID to retry the same supply request')
    args = parser.parse_args()
    actors = sql(DB_URL, args.database,
                 f'SELECT ship_id FROM character WHERE name = {quote(args.character)}')
    if len(actors) != 1 or not actors[0]['ship_id']:
        raise SystemExit('Expected one character with an assigned ship')
    ship = actors[0]['ship_id']
    devices = sql(DB_URL, args.database,
                  f'SELECT id, mount_id, definition FROM ship_power_device WHERE ship_id = {quote(ship)}')
    bays = [d for d in devices if re.search(r'/drone-bay\.(md|lg)@', d['definition'])]
    if args.supply is None:
        print(json.dumps({'ship': ship, 'bays': bays}, indent=2))
        return
    if not any(d['id'] == args.supply for d in bays):
        raise SystemExit('Expected a listed drone bay device ID on the current ship')
    operation = args.operation_id or 'bay-' + str(uuid.uuid4())
    print(f"Supplying {args.supply} on {ship} in {args.database} ({operation})", flush=True)
    call(DB_URL, args.database, 'operator_supply_repair_bay', args.supply, operation)
    print(json.dumps(ledger(DB_URL, args.database, operation)['summary'], indent=2))


if __name__ == '__main__':
    main()
