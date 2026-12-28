#!/usr/bin/env python3
"""Set up, fill or take away a production line on a station or a ship (#565).

  factory_line.py place   PLACE_ID [--design keystone-iron]
  factory_line.py supply  PLACE_ID --quantity 1200 [--store ore --item iron-ore]
  factory_line.py metal   PLACE_ID [--design bastion-iron]
  factory_line.py policy  PLACE_ID --store ore --policy staff_only
  factory_line.py remove  PLACE_ID

metal puts 100 iron ingots and 24 copper cathodes into the crate for what the line makes, enough
to build two small lines (#699), until a shop sells them.

Designs for the station: keystone-iron, -frames, -cells, -benches and -bench-recycler in the factory
hall, -sheets, -press, -glass and -crystals in the refinery, -recycling in Recycling (supply it with
--item raw-scrap), -bench-composite and -bench-heavy (public heavy fabricator) in the factory hall,
-drones in the shops (supply it with --store resin --item polymer-resin, its tank, --store carbon
--item carbon-powder and --store frames --item metal-frame), -sorting at the ore hoppers, -street-west and
-street-east in Belt Street (each name begins with keystone-);
bastion-iron for a ship of the kind fed.l.bastion.

Server and database are always explicit, and the database name is repeated to confirm. Taking a
station's line away deletes the goods in its crates; the crates of a ship's line must be empty.
"""
import argparse
import json
import uuid

from ship_wipe import call, ledger, require_operation_id

BUILDING_METAL = {'iron-ingot': 100, 'copper-cathode': 24}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=('place', 'supply', 'metal', 'policy', 'remove'))
    parser.add_argument('place', help='Station id, for example keystone, or ship id')
    parser.add_argument('--design', default='keystone-iron')
    parser.add_argument('--store', default='ore')
    parser.add_argument('--item', default='iron-ore')
    parser.add_argument('--quantity', type=int, default=1200, help='Fills up to what the crate can hold')
    parser.add_argument('--policy', default='staff_only', choices=('read_only', 'staff_only', 'free'),
                        help='Who may use a crate of a line on a station; testers are staff')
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
    line = f'{args.place}/{args.design}'
    print(f'{args.action} {line} in {args.database} ({operation})', flush=True)
    if args.action == 'place':
        call(args.server, args.database, 'operator_place_factory_line', operation, args.place, args.design)
    elif args.action == 'supply':
        call(args.server, args.database, 'operator_supply_factory_line', operation, line, args.store, args.item,
             args.quantity)
    elif args.action == 'metal':
        for item, quantity in BUILDING_METAL.items():
            call(args.server, args.database, 'operator_supply_factory_line', f'{operation}-{item}', line, 'goods',
                 item, quantity)
        operation = f'{operation}-{item}'
    elif args.action == 'policy':
        call(args.server, args.database, 'operator_set_factory_crate_policy', operation, line, args.store, args.policy)
    else:
        call(args.server, args.database, 'operator_remove_factory_line', operation, line)
    print(json.dumps(ledger(args.server, args.database, operation)['summary'], indent=2))


if __name__ == '__main__':
    main()
