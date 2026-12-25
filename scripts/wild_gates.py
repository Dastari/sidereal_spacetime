#!/usr/bin/env python3
"""Place the pair of wild gates, or take it away again (#248). It never picks a server by itself.

  wild_gates.py show  --server URL --database NAME
  wild_gates.py place --server URL --database NAME --confirm-database NAME [--pirates 1]
  wild_gates.py undo  --server URL --database NAME --confirm-database NAME

show only reads. place puts one gate behind Bise II and one beyond Alisio; the second system must be open.
Nobody gets a marker: a gate is for whoever comes near it, or is told of it. With --pirates that many
pirates at once watch the way out at Alisio. undo takes away both gates, what players knew of them, and
switches those pirates off; it refuses while a ship is at a gate or on its way through.
"""
import argparse
import json
import time

from ship_wipe import cli, sql

GATES = ('wild-gate-bise', 'wild-gate-alisio')  # as in packages/content/src/wild-gates.ts
SYSTEM = '3ad2d360-961a-5d83-8dd4-9ce340bca4be'  # Acubens, as in packages/content/src/star-systems.ts
BASE = 'alisio'  # as in packages/world/src/pirate-ships.ts


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=('show', 'place', 'undo'))
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--confirm-database', help='Repeat --database exactly to place or undo')
    parser.add_argument('--pirates', type=int, choices=range(1, 6), metavar='1-5', help='Pirates at once near the gate at Alisio')
    args = parser.parse_args(argv)
    if args.action != 'show' and args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    read = lambda query: sql(args.server, args.database, query)
    stamp = time.strftime('%Y%m%d-%H%M%S', time.gmtime())
    run = lambda reducer, *rest: cli(['call', '--server', args.server, '--yes', '--no-config', '--', args.database, reducer, *map(json.dumps, rest)])

    def state():
        gates = [g for g in read('SELECT gate_id, name, x, y, destination_gate_id FROM transit_gate_structure') if g['gate_id'] in GATES]
        hosts = [h for h in read('SELECT station_id, stage FROM station_plan_host') if h['station_id'].rsplit('-', 1)[0] in GATES]
        base = next((b for b in read('SELECT * FROM pirate_base') if b['id'] == BASE), None)
        for g in gates:
            print(f"{g['name']}: {g['x']:.0f}, {g['y']:.0f}, leads to {g['destination_gate_id'] or 'nowhere'}")
        if not gates:
            print('No wild gates')
        print('Seen by: ' + (', '.join(sorted({h['stage'] for h in hosts})) or 'nobody') +
              f", found by {len(read('SELECT key FROM station_found')) // max(1, len(hosts))} accounts")
        print('Pirates at Alisio: ' + (f"up to {base['ships']}" if base and base['on'] else 'off'))
        return gates, base

    gates, base = state()
    if args.action == 'show':
        return
    if args.action == 'place':
        if not any(s['id'] == SYSTEM for s in read('SELECT id FROM world_system')):
            raise SystemExit('The second system is not open yet: open it first')
        run('operator_set_wild_gates', f'wild-gates-on-{stamp}', True)
        if args.pirates:
            run('operator_set_pirate_base', f'wild-pirates-on-{stamp}', BASE, True, args.pirates)
    else:
        if gates:
            run('operator_set_wild_gates', f'wild-gates-off-{stamp}', False)
        if base and base['on']:
            run('operator_set_pirate_base', f'wild-pirates-off-{stamp}', BASE, False, base['ships'])
    print('Now:')
    state()


if __name__ == '__main__':
    main()
