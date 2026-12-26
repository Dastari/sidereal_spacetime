#!/usr/bin/env python3
"""Release 54 operator steps, each with --server URL --database NAME.

  plan       Read the current map and technology. No writes.
  apply      Add titanium to the two existing hazard fields while closed.
  verify     Check both ore entries, without opening production.
  open       Open T5 through the shared economy setting after verification.
  close      Return to T1 without changing property.
  undo       Remove only this rollout's two additions after closing.

For each write repeat the explicit database name with --confirm-database NAME.
The server checks the deployment operator, operation ID, map revision, technology
and normal map safety rules. A later edit to the map blocks automatic undo.
"""
import argparse
import json
import time

from ship_wipe import call, sql
from system_fields import HOME

FIELDS = ('dark-field-rocks', 'plasma-storm-rocks')
CAP = 'setting:workshop:technology'


def inspect(server, database):
    rows = sql(server, database, f"SELECT revision, document_json FROM system_map_definition WHERE id = '{HOME}'")
    if len(rows) != 1:
        raise SystemExit('Home map missing')
    levels = sql(server, database, f"SELECT price FROM economy_factor WHERE definition_id = '{CAP}'")
    level = round(levels[0]['price']) if levels else 1
    revision = int(rows[0]['revision'])
    fields = json.loads(rows[0]['document_json'])['fields']
    print(f'Map revision {revision}, open through T{level}')
    present = []
    for name in FIELDS:
        field = next((f for f in fields if f['id'] == name and f.get('procedural')), None)
        if not field:
            raise SystemExit(f'Missing hazard field {name}')
        ore = next((m for m in field['materials'] if m['materialId'] == 'titanium-ore'), None)
        present.append(ore is not None)
        if ore is None:
            print(f'{name} needs titanium')
            continue
        kg = [ore['richness'][size] for size in ('small', 'medium', 'large')]
        print(f"{name} titanium {ore['chancePct']}%, {kg} kg")
        if ore['chancePct'] <= 0 or min(kg) <= 0:
            raise SystemExit('Invalid titanium vein')
    return revision, level, sum(present)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=('plan', 'apply', 'verify', 'open', 'close', 'undo'))
    parser.add_argument('--server', required=True)
    parser.add_argument('--database', required=True)
    parser.add_argument('--confirm-database')
    args = parser.parse_args(argv)
    action = args.action
    if action not in ('plan', 'verify') and args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    where = args.server, args.database
    revision, level, ores = inspect(*where)
    if action == 'plan':
        return
    if action in ('verify', 'open') and ores != 2:
        raise SystemExit('Both fields must have titanium')
    if action == 'verify':
        print('Both titanium veins verified')
        return
    if action in ('apply', 'undo') and (level != 1 or ores == 1):
        raise SystemExit('Close technology and inspect any partial placement first')
    expected = {'apply': (1, 2), 'undo': (1, 0), 'open': (5, 2), 'close': (1, ores)}[action]
    if (level, ores) == expected:
        print('Already done')
        return
    operation = f'grades-{action}-{time.time_ns()}'
    call(*where, 'operator_grade_rollout', operation, action, revision, level)
    print(operation)
    after, new_level, new_ores = inspect(*where)
    if after != revision + int(action in ('apply', 'undo')) or (new_level, new_ores) != expected:
        raise SystemExit('Unexpected result. Inspect the operator history before proceeding')


if __name__ == '__main__':
    main()
