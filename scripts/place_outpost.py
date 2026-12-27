#!/usr/bin/env python3
"""Place the outpost Tumbe near the wild gate, or take it away again. It never picks a server by itself.

  place_outpost.py show  --server URL --database NAME
  place_outpost.py place --server URL --database NAME --confirm-database NAME [--stage testers] [--character ID]
  place_outpost.py undo  --server URL --database NAME --confirm-database NAME [--character ID]

show only reads: it says where the outpost would stand and what is near. place does the same and then
places it; without --at it takes the free spot nearest to the planned one. The second system must be open.
undo switches the station off and leaves its row, so a later place brings back its shops as they were.
"""
import argparse
import json
import math
import time

from ship_wipe import ROOT, cli, sql

STATION = PLAN = 'tumbe'
SYSTEM = '3ad2d360-961a-5d83-8dd4-9ce340bca4be'  # Acubens, as in packages/content/src/star-systems.ts
FROM_GATE = (-900, -700)  # off the line from the gate to the ice field, near enough to see on arrival
GATE_M, STATION_M, SHIP_M, ROCK_M = 1000, 1000, 150, 60  # free space round the outline


def outline(plan):
    """Middle and radius of the station with its moored ships, metres from the plan's (0, 0)."""
    wings = {w['id']: w for w in plan['wings']}
    points = []
    for room in plan['rooms']:
        wing, (x0, y0, x1, y1) = wings[room['wing']], room['rect']
        c, s = math.cos(math.radians(wing['angleDeg'])), math.sin(math.radians(wing['angleDeg']))
        points += [(wing['origin'][0] + x * c - y * s, wing['origin'][1] + x * s + y * c)
                   for x in (x0, x1) for y in (y0, y1)]
    mid = [(min(p[i] for p in points) + max(p[i] for p in points)) / 2 for i in (0, 1)]
    return mid[0], mid[1], max(math.dist(mid, p) for p in points) + 40


def in_the_way(x, y, keep, ring):
    """What is too near when the plan's (0, 0) lies at x, y: name and metres that are missing."""
    cx, cy, radius = ring
    gaps = [(name, math.dist((x + cx, y + cy), (px, py)) - radius - need) for name, px, py, need in keep]
    return [(name, -gap) for name, gap in gaps if gap < 0]


def find(x, y, keep, ring, step=50, most=1500):
    """The free spot nearest to x, y."""
    for far in range(0, most + 1, step):
        turns = max(1, int(2 * math.pi * far / step))
        for k in range(turns):
            a = 2 * math.pi * k / turns
            at = round(x + far * math.cos(a)), round(y + far * math.sin(a))
            if not in_the_way(*at, keep, ring):
                return at
    return None


def surroundings(read, system=SYSTEM, station=STATION):
    """Everything of the system that the station has to keep away from, and the gate."""
    here = lambda rows: [r for r in rows if r['system_id'] == system]
    gates = read('SELECT gate_id, system_id, x, y, destination_system_id, destination_x, destination_y FROM transit_gate_structure')
    keep = [(f"gate {g['gate_id']}", g['x'], g['y'], GATE_M) for g in here(gates)]
    keep += [(f"arrival from {g['gate_id']}", g['destination_x'], g['destination_y'], GATE_M)
             for g in gates if g['destination_system_id'] == system]
    keep += [('rock', r['x'], r['y'], r['radius'] + ROCK_M) for r in here(read('SELECT system_id, x, y, radius FROM field_asteroid'))]
    keep += [('ship ' + s['ship_id'][:8], s['x'], s['y'], SHIP_M) for s in here(read('SELECT ship_id, system_id, x, y FROM ship_world_motion'))]
    keep += [('station ' + h['station_id'], h['x'], h['y'], STATION_M)
             for h in here(read('SELECT station_id, system_id, x, y FROM station_plan_host')) if h['station_id'] != station]
    return keep, here(gates)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=('show', 'place', 'undo'))
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--confirm-database', help='Repeat --database exactly to place or undo')
    parser.add_argument('--stage', choices=('testers', 'public'), default='testers')
    parser.add_argument('--character', help='Id of a character whose player may see it while it is for testers')
    parser.add_argument('--at', nargs=2, type=float, metavar=('X', 'Y'), help='World metres instead of the planned place')
    args = parser.parse_args(argv)
    if args.action != 'show' and args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    read = lambda query: sql(args.server, args.database, query)
    stamp = time.strftime('%Y%m%d-%H%M%S', time.gmtime())
    # Behind '--', because x and y can be negative.
    run = lambda reducer, *rest: cli(['call', '--server', args.server, '--yes', '--no-config', '--', args.database, reducer, *map(json.dumps, rest)])
    old = next((h for h in read('SELECT * FROM station_plan_host') if h['station_id'] == STATION), None)
    print(f"Now: {old['stage']} at {old['x']:.0f}, {old['y']:.0f}" if old else 'Now: not placed')

    if args.action == 'undo':
        if not old:
            raise SystemExit('Tumbe is not placed')
        run('operator_place_station', f'outpost-off-{stamp}', STATION, old['plan_id'], old['plan_revision'], old['system_id'],
            old['name'], old['faction_id'], old['x'], old['y'], old['heading'], 'off')
        if args.character:
            run('operator_set_station_tester', f'outpost-tester-off-{stamp}', args.character, False)
        print('Tumbe is switched off')
        return

    if not any(s['id'] == SYSTEM for s in read('SELECT id FROM world_system')):
        raise SystemExit('The second system is not open yet: open it first')
    plan = json.loads((ROOT / f'packages/content/src/station-{PLAN}.v1.json').read_text())
    ring = outline(plan)
    keep, gates = surroundings(read)
    if args.at:
        at = args.at
        near = in_the_way(*at, keep, ring)
        if near:
            raise SystemExit('Not free: ' + ', '.join(f'{name} ({gap:.0f} m too near)' for name, gap in near[:5]))
    else:
        if not gates:
            raise SystemExit('There is no gate in the second system: say where with --at')
        at = find(gates[0]['x'] + FROM_GATE[0], gates[0]['y'] + FROM_GATE[1], keep, ring)
        if not at:
            raise SystemExit('No free spot within 1.5 km of the planned place')
    x, y = at
    print(f"Place: {x:.0f}, {y:.0f}, {ring[2]:.0f} m all round its middle")
    for name, px, py, _ in sorted(keep, key=lambda k: math.dist((x + ring[0], y + ring[1]), k[1:3]))[:6]:
        print(f'  {math.dist((x + ring[0], y + ring[1]), (px, py)):7.0f} m from its middle to {name}')
    if args.action == 'show':
        return
    run('operator_place_station', f'outpost-place-{stamp}', STATION, PLAN, plan['revision'], SYSTEM, plan['name'], 'industrial', x, y, 0, args.stage)
    if args.character:
        run('operator_set_station_tester', f'outpost-tester-{stamp}', args.character, True)
    print(f'Tumbe stands there now, stage {args.stage}')


if __name__ == '__main__':
    main()
