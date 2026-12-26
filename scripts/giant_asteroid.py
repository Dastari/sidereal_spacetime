#!/usr/bin/env python3
"""Put a giant asteroid into a world, or take it away again. It never picks a server by itself.

  giant_asteroid.py show  --server URL --database NAME --plan FILE
  giant_asteroid.py place --server URL --database NAME --plan FILE --confirm-database NAME
  giant_asteroid.py undo  --server URL --database NAME --plan FILE --confirm-database NAME

The plan is a file that does not belong into this repository, because its ways and what lies in them are
for players to find: {id, near: {station, x, y}, shell, heart, contents}. x and y count from the station.
show only reads: where it would stand and what is near. place on a plan that is there already replaces it,
with fresh rocks and a fresh ship. The server refuses while somebody is near.
"""
import argparse
import json
import math
import time

from ship_wipe import cli, sql

GATE_M, STATION_M, ROOM_M = 2000, 2000, 200


def reach(shell):
    """Metres from the middle to the farthest lump, about."""
    return max(math.hypot(b['x'], b['y']) + b['r'] for b in shell['body'])


def surroundings(read, system, own):
    """Name, place and metres that have to stay free, of everything in the system."""
    here = lambda rows: [r for r in rows if r['system_id'] == system]
    keep = [('station ' + h['station_id'], h['x'], h['y'], STATION_M)
            for h in here(read('SELECT station_id, system_id, x, y FROM station_plan_host'))]
    gates = read('SELECT gate_id, system_id, x, y, destination_system_id, destination_x, destination_y FROM transit_gate_structure')
    keep += [('gate ' + g['gate_id'], g['x'], g['y'], GATE_M) for g in here(gates)]
    keep += [('arrival from ' + g['gate_id'], g['destination_x'], g['destination_y'], GATE_M)
             for g in gates if g['destination_system_id'] == system]
    keep += [('ship ' + s['ship_id'][:8], s['x'], s['y'], ROOM_M)
             for s in here(read('SELECT ship_id, system_id, x, y FROM ship_world_motion')) if s['ship_id'] != own]
    keep += [('rock', r['x'], r['y'], r['radius'] + ROOM_M)
             for r in here(read('SELECT system_id, x, y, radius FROM field_asteroid'))]
    return keep


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=('show', 'place', 'undo'))
    parser.add_argument('--freight', nargs=2, metavar=('CRATE', 'REVISION'),
                        help='Move an unclaimed crate of a lost shipment into the ship')
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--plan', required=True, help='File with the plan, outside the repository')
    parser.add_argument('--confirm-database', help='Repeat --database exactly to place or undo')
    args = parser.parse_args(argv)
    if args.action != 'show' and args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    with open(args.plan) as file:
        plan = json.load(file)
    read = lambda query: sql(args.server, args.database, query)
    stamp = time.strftime('%Y%m%d-%H%M%S', time.gmtime())
    # Behind '--', because x and y can be negative.
    run = lambda *rest: cli(['call', '--server', args.server, '--yes', '--no-config', '--', args.database,
                             'operator_set_giant_asteroid', *map(json.dumps, rest)])
    old = next((g for g in read('SELECT id, system_id, x, y FROM giant_asteroid') if g['id'] == plan['id']), None)
    print(f"Now: at {old['x']:.0f}, {old['y']:.0f}" if old else 'Now: not placed')
    if args.action == 'undo':
        if not old:
            raise SystemExit('It is not placed')
        run(f'giant-off-{stamp}', plan['id'], old['system_id'], old['x'], old['y'], '', '', '')
        print('It is gone')
        return

    near = plan['near']
    host = next((h for h in read('SELECT * FROM station_plan_host') if h['station_id'] == near['station']), None)
    if not host:
        raise SystemExit(f"There is no station {near['station']}")
    x, y, radius = host['x'] + near['x'], host['y'] + near['y'], reach(plan['shell'])
    print(f"Place: {x:.0f}, {y:.0f}, about {radius:.0f} m all round, {math.hypot(near['x'], near['y']) / 1000:.1f} km from {near['station']}")
    wreck = next((g['derelict_id'] for g in read('SELECT id, derelict_id FROM giant_asteroid_plan') if g['id'] == plan['id']), None)
    keep = sorted(surroundings(read, host['system_id'], wreck), key=lambda k: math.dist((x, y), k[1:3]))
    for name, px, py, _ in keep[:6]:
        print(f'  {math.dist((x, y), (px, py)):7.0f} m from its middle to {name}')
    close = [name for name, px, py, need in keep if math.dist((x, y), (px, py)) < radius + need]
    if close:
        raise SystemExit('Too near: ' + ', '.join(close[:5]))
    if args.action == 'show':
        if plan['contents'].get('derelict'):
            lost = {f['ship_id'] for f in read("SELECT ship_id, stage FROM freighter") if f['stage'] == 'beaten'}
            crates = read("SELECT id, revision, source_id, system_id, ship_id, kind FROM salvage_container")
            for c in crates:
                if (c['system_id'] == host['system_id'] and not c['ship_id'] and
                        c['kind'] == 'loot_crate' and c['source_id'] in lost):
                    print(f"  available for verification: --freight {c['id']} {c['revision']}")
        return
    if args.freight:
        if not plan['contents'].get('derelict'):
            raise SystemExit('This plan has no ship for freight')
        crate, revision = args.freight
        plan['contents']['derelict']['freight'] = {'id': crate, 'revision': revision}
    run(f'giant-place-{stamp}', plan['id'], host['system_id'], x, y,
        *(json.dumps(plan[key], separators=(',', ':')) for key in ('shell', 'heart', 'contents')))
    print('It stands there now')


if __name__ == '__main__':
    main()
