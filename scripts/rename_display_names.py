#!/usr/bin/env python3
"""Give stored rows the new display names of ship designs and planets (#899). Names only, never ids.

  rename_display_names.py show  --server URL --database NAME
  rename_display_names.py apply --server URL --database NAME --confirm-database NAME
  rename_display_names.py undo  --server URL --database NAME --confirm-database NAME

New ships take the new name by themselves. This covers the rows a world already has: ships, their
layout copy and the saved system map. A ship is renamed only while it carries the old name of its
design, or the name of another design that an operator replaced; a ship that its owner renamed, or
that has any other name, is left alone. undo is the
reverse, by the same rules. All three can be repeated, also after a run that stopped half way.
"""
import argparse
import json
import re

from ship_wipe import cli, sql

# design -> (old name, new name); it covers the design's -plan and -fleet versions. The new names must match packages/content/src/display-names.ts.
SHIPS = {
    'fed.s.wren': ('Wren', 'Teal'),
    'fed.m.crest': ('Orion Crest', 'Sand Key'),
    'fed.l.bastion': ('Bastion', 'Minots'),
    'fed.l.kestrel': ('Kestrel', 'Lapwing'),
    'fed.s.sentinel': ('Sentinel', 'Nore'),
    'rj.s.jackal': ('Jackal', 'Snaffler'),
    'rj.m.marauder': ('Marauder', 'High Pad'),
    'au.s.lumen': ('Lumen', 'Telum'),
    'ind.m.mule': ('Mule', 'Rinsey'),
    'cry.m.shard': ('Shard', 'Dulcian'),
    'cw.s.patrol': ('Lantern', 'Tipstaff'),
}
# Moons keep their number: "Cinder II" becomes "Leste II". Must match solar-system.json.
BODIES = {
    'Helion': 'Bosona', 'Cinder': 'Leste', 'Dunes': 'Cers', 'Frost': 'Karakaze', 'Viridian': 'Cierzo',
    'Azure': 'Pampero', 'Amethyst': 'Sarma', 'Prism': 'Lodos', 'Pelagic': 'Bise', 'Basalt': 'Ostro',
}
# Items take their names from the code unless the content registry has a published row: that row wins.
ITEM_WORDS = re.compile(r'\b(Vantage|Bastion|Bulwark|Eclipse|Thunderhead|Longwatch|Frontier Industrial|Aegis Naval|'
                        r'Helix Research|Corsair Salvage|Verdant Logistics|Umbra Syndicate|Aurelian|Vitreous Choir|'
                        r'Federation)\b')
MAX_DOCUMENT = 120_000  # One command line argument holds 128 KiB.


def quote(value):
    return "'" + value.replace("'", "''") + "'"


def ship_plan(ships, instances, receipts, undo=False):
    """(ship id, old, new) for every ship that has the name of a design, but not the new one of its own."""
    design = {}
    for row in instances:
        match = re.fullmatch(r'trusted-prefab:([a-z0-9.-]+?)(?:-plan|-fleet)?:r\d+', row['blueprint_id'])
        if match:
            design[row['id']] = match[1]
    renamed = {row['ship_id'] for row in receipts}
    defaults = {name for pair in SHIPS.values() for name in pair}
    result, kept = [], []
    for ship in ships:
        old, new = SHIPS.get(design.get(ship['id']), (None, None))
        if undo:
            old, new = new, old
        if old is None or ship['name'] == new:
            continue
        if ship['id'] in renamed or ship['name'] not in defaults:
            kept.append((ship['id'], ship['name']))
        else:
            result.append((ship['id'], ship['name'], new))
    return result, kept


def body_name(name, undo=False):
    """The new name of a star, planet, moon or "<star> system"; any other name stays."""
    names = {new: old for old, new in BODIES.items()} if undo else BODIES
    match = re.fullmatch(r'(\w+)( I{1,3}| system)?', name)
    return names[match[1]] + (match[2] or '') if match and match[1] in names else name


def map_document(text, undo=False):
    """The saved map with new names. Fields and zones that staff drew keep theirs."""
    document = json.loads(text)
    changes = []
    for entry in [document, *document['bodies']]:
        new = body_name(entry['name'], undo)
        if new != entry['name']:
            changes.append((entry['name'], new))
            entry['name'] = new
    return json.dumps(document, ensure_ascii=False, separators=(',', ':')), changes


def published_items(rows):
    """(definition, name) of published registry rows with an old name. Staff publish a new revision for these."""
    names = [(row['definition_ref'], json.loads(row['payload_json']).get('name', '')) for row in rows
             if row['status'] == 'published']
    return [entry for entry in names if ITEM_WORDS.search(entry[1])]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=('show', 'apply', 'undo'))
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--confirm-database', help='Repeat --database exactly to write')
    args = parser.parse_args(argv)
    write = args.action != 'show'
    undo = args.action == 'undo'
    if write and args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    read = lambda query: sql(args.server, args.database, query)
    # Each statement repeats the old value, so a rename by the owner in the same moment wins.
    update = lambda query: cli(['sql', '--server', args.server, '--yes', '--no-config', args.database, query])

    def plan():
        ships, kept = ship_plan(read('SELECT id, name FROM ship'), read('SELECT id, blueprint_id FROM construction_instance'),
                                read('SELECT ship_id FROM edit_receipt'), undo)
        maps = [(row, *map_document(row['document_json'], undo)) for row in read('SELECT * FROM system_map_definition')]
        return ships, kept, [entry for entry in maps if entry[2]]

    ships, kept, maps = plan()
    for ship, old, new in ships:
        print(f'ship {ship}: {old} -> {new}')
    for ship, name in kept:
        print(f'ship {ship}: keeps "{name}"')
    for row, _, changes in maps:
        for old, new in changes:
            print(f"map {row['id']}: {old} -> {new}")
    for definition, name in published_items(read('SELECT * FROM content_definition')):
        print(f'item {definition}: published as "{name}", publish a new revision to rename it')
    if not write:
        print(f'{len(ships)} ships and {len(maps)} maps would change')
        return
    if any(len(text.encode()) > MAX_DOCUMENT for _, text, _ in maps):
        raise SystemExit('A saved map is too long for one statement: nothing was changed')
    for ship, old, new in ships:
        # The ship goes last: a run that stops in between finds it again.
        for table in ('construction_instance', 'ship'):
            update(f'UPDATE {table} SET name = {quote(new)} WHERE id = {quote(ship)} AND name = {quote(old)}')
    for row, text, _ in maps:
        revision = int(row['revision'])
        update(f'UPDATE system_map_definition SET document_json = {quote(text)}, revision = {revision + 1} '
               f"WHERE id = {quote(row['id'])} AND revision = {revision}")
    ships_left, _, maps_left = plan()
    if ships_left or maps_left:
        raise SystemExit(f'{len(ships_left)} ships and {len(maps_left)} maps still have the old names: run it again')
    print(f'{len(ships)} ships and {len(maps)} maps changed')


if __name__ == '__main__':
    main()
