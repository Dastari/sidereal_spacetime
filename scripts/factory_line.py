#!/usr/bin/env python3
"""Set up, fill or take away a production line on a plan station (#565).

  factory_line.py place   STATION_ID [--design keystone-iron]
  factory_line.py supply  STATION_ID --quantity 1200 [--store ore --item iron-ore]
  factory_line.py remove  STATION_ID

Server and database are always explicit, and the database name is repeated to confirm. Taking a line
away deletes the goods in its crates.
"""
import argparse
import json
import uuid

from ship_wipe import call, ledger, require_operation_id


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=('place', 'supply', 'remove'))
    parser.add_argument('station', help='Station id, for example keystone')
    parser.add_argument('--design', default='keystone-iron')
    parser.add_argument('--store', default='ore')
    parser.add_argument('--item', default='iron-ore')
    parser.add_argument('--quantity', type=int, default=1200, help='Fills up to what the crate can hold')
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--confirm-database', required=True, help='Repeat --database exactly')
    parser.add_argument('--operation-id', help='Reuse a prior ID to retry the same request safely')
    args = parser.parse_args(argv)
    if args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    if args.quantity <= 0:
        raise SystemExit('--quantity must be above zero')
    operation = require_operation_id(args.operation_id or f'factory-{uuid.uuid4()}')
    line = f'{args.station}/{args.design}'
    print(f'{args.action} {line} in {args.database} ({operation})', flush=True)
    if args.action == 'place':
        call(args.server, args.database, 'operator_place_factory_line', operation, args.station, args.design)
    elif args.action == 'supply':
        call(args.server, args.database, 'operator_supply_factory_line', operation, line, args.store, args.item,
             args.quantity)
    else:
        call(args.server, args.database, 'operator_remove_factory_line', operation, line)
    print(json.dumps(ledger(args.server, args.database, operation)['summary'], indent=2))


if __name__ == '__main__':
    main()
