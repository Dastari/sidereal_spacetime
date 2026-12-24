#!/usr/bin/env python3
"""Write what was published in developer mode back into the project (#876).

  definitions_to_project.py --server URL --database NAME            only says what differs
  definitions_to_project.py --server URL --database NAME --write    changes the file

It only reads the database. The file is packages/content/src/published-definitions.json; put the
change into a pull request like any other, so it goes out with a release and a new world starts
with these values. Definitions that are in the file and not in the database stay in the file.
"""
import argparse
import json
from pathlib import Path

from ship_wipe import sql

FILE = Path(__file__).resolve().parent.parent / 'packages/content/src/published-definitions.json'


def published(rows):
    """The newest published revision of each definition that differs from what the game ships with."""
    newest = {}
    for row in rows:
        if row['status'] != 'published' or str(row['source']).startswith('seed:'):
            continue
        key = row['kind'], row['definition_id']
        if key not in newest or int(row['revision']) > int(newest[key]['revision']):
            newest[key] = row
    return {key: json.loads(row['payload_json']) for key, row in newest.items()}


def merged(before, found):
    """(the new file, what changed, kinds that have no place in the file yet)."""
    after = {kind: dict(entries) for kind, entries in before.items()}
    changed, left = [], set()
    for (kind, name), payload in sorted(found.items()):
        if kind not in after:
            left.add(kind)
        elif after[kind].get(name) != payload:
            changed.append(f'{kind} {name}: ' + ('new values' if name in after[kind] else 'added'))
            after[kind][name] = payload
    return {k: dict(sorted(v.items())) for k, v in sorted(after.items())}, changed, sorted(left)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--write', action='store_true', help='Really change the file')
    args = parser.parse_args(argv)
    rows = sql(args.server, args.database, 'SELECT * FROM content_definition')
    after, changed, left = merged(json.loads(FILE.read_text()), published(rows))
    print('\n'.join(changed) or 'The project already has everything that is published.')
    for kind in left:
        print(f'Not written: definitions of the kind {kind} have no place in the file yet.')
    if changed and args.write:
        FILE.write_text(json.dumps(after, indent=2, ensure_ascii=False) + '\n')
        print(f'Written to {FILE.name}. Run the tests and open a pull request.')
    elif changed:
        print('Nothing was changed. Add --write to do it.')


if __name__ == '__main__':
    main()
