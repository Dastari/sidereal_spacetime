#!/usr/bin/env python3
"""Operator tooling: upgrade ONE game-owned prefab ship to the registered revision in place.

Calls the operator-only reducer ``operator_upgrade_prefab_ship`` with the local SpacetimeDB CLI
identity (the deployment owner, same as scripts/ship_wipe.py). The reducer keeps the ship/instance
id, deck id, owner, name, pose, berth, damage, every ship container and item (same UUIDs and grid
positions) and rebuilds the prefab-derived rows at the next instance revision. Rounds of a magazine
that the newer plan has no more go into the weapons, then into crates on the cargo grid, then into
new ammunition crates there. The owner may be ashore; people aboard stay on a walkable floor.
Unsafe states (moving or piloted ship, running autopilot, a ship that a player changed, unknown
containers, ...) are refused before any change. Every command names the server and database.

  list     read-only: every ship with its plan, and which of them have an older plan
  upgrade  one ship, all steps in one: dry run with the account of everything aboard; with
           --confirm-database equal to --database also backup, upgrade and verify.
           A ship of the newest plan: "nothing to do".

The single steps:

  resolve  read-only: the character's ship, its prefab pin and bound storage sockets
  export   private JSON backup (same format as ``ship_wipe.py export``)
  dry-run  record the upgrade plan in the operator ledger (no other change)
  apply    upgrade, using the expectations recorded by a clean dry-run (--from-dry-run)
           (requires --confirm-database equal to --database and a backup unless waived)
  verify   compare the database with the pre-upgrade backup: items, containers, other ships,
           characters and map state unchanged; the ship now carries the target pins
  ledger   print the ledger row of an operation

See the wiki: Operations/Ship Wipe Runbook ("Upgrading a ship of an older plan in place").
"""
import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ship_wipe import (  # noqa: E402
    MAP_TABLES, ROOT, call, export, ledger, load_backup, map_fingerprint, require_operation_id,
    sql, table, WIPED_SHIP_TABLES, CHARACTER_AND_INVENTORY_TABLES, OPERATOR_TABLES,
)

# Columns the world step keeps changing on ships that are not being upgraded.
MOTION_COLUMNS = {'x', 'y', 'vx', 'vy', 'heading', 'omega', 'tick', 'server_tick', 'cell_x', 'cell_y'}
# Other ships keep solving during export. Ignore only table-specific clocks.
SOLVER_CLOCKS = {
    'ship_power_installation': {'last_solved_tick'},
    'ship_power_state': {'solved_micros'},
    'prefab_compartment_atmosphere': {'updated_micros'},
}
# What other ships show while they fly and run: different at every look. `ship_world_motion` says that
# they are all there.
RUNNING_TABLES = {
    'ship_motion',
    'ship_run', 'ship_running', 'ship_burner_shown', 'ship_burner_meter', 'ship_fuel_shown', 'ship_fuel_meter',
    'ship_lamps', 'ship_lamp_aim', 'ship_lamp_wish', 'ship_power_meter', 'ship_ping_charge', 'ship_instruments', 'ship_power_level', 'ship_power_state', 'ship_tanks_shown', 'ship_jets_shown', 'ship_engines_shown',
    'ship_plumes', 'ship_vicinity', 'ship_area', 'area_ready', 'space_contacts',
    # The keys that others hold, the rest and the drone bays of their ships: somebody may play during an upgrade.
    'input', 'ship_rest', 'ship_repair_bay',
}
EVA_MOVING_COLUMNS = MOTION_COLUMNS | {
    'local_x', 'local_y', 'local_heading', 'ref_ship_id', 'ref_vx', 'ref_vy', 'forward', 'strafe',
    'turn', 'walking', 'revision', 'phase', 'anchor_ship_id', 'return_ends_micros', 'ends_micros',
    'started_micros', 'lock_key', 'ship_id', 'airlock_id', 'direction',
}


def quote(value):
    return "'" + value.replace("'", "''") + "'"


def pins():
    source = ("import { REGISTERED_PREFAB_PINS, PREFAB_UPGRADE_SOURCES, FED_BASTION_REPAIR_PIN } from "
              "'./packages/world/src/prefab-ship-pins.ts';"
              "console.log(JSON.stringify({ registered: REGISTERED_PREFAB_PINS, sources: PREFAB_UPGRADE_SOURCES, repair: FED_BASTION_REPAIR_PIN }));")
    out = subprocess.run([str(ROOT / 'node_modules/.bin/tsx'), '-e', source], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def target_pin(prefab_id, repair_bay=False):
    known = pins()
    for pin in known['registered']:
        if pin['prefabId'] == prefab_id:
            if repair_bay:
                if prefab_id != known['repair']['prefabId']:
                    raise SystemExit('--repair-bay requires --target-prefab-id fed.l.bastion')
                return known['repair'], [pin]
            return pin, known['sources']
    raise SystemExit(f'{prefab_id} is not a registered prefab; registered: '
                     + ', '.join(p['prefabId'] for p in known['registered']))


def plan_state(sha, known, custom):
    """(state, pin of the newest plan or None) of an instance blueprint."""
    newest = {p['prefabId']: p for p in known['registered']}
    if any(p['blueprintSha256'] == sha for p in [*newest.values(), known['repair']]):
        return 'newest plan', None
    source = next((p for p in known['sources'] if p['blueprintSha256'] == sha), None)
    if source and source['prefabId'] in newest:
        return 'OLDER PLAN', newest[source['prefabId']]
    return ('changed by a player' if custom else 'unknown plan'), None


def fleet(server, database, ship_id=None):
    """Every ship (or one) with the plan that it has and the newest plan of the same ship."""
    known = pins()
    one = f' WHERE id = {quote(ship_id)}' if ship_id else ''
    names = {r['id']: r['name'] for r in sql(server, database, f'SELECT id, name FROM ship{one}')}
    captains = {r['ship_id']: r['character_id']
                for r in sql(server, database, 'SELECT ship_id, character_id FROM game_ship_access')}
    custom = {r['blueprint_sha_256'] for r in sql(server, database, 'SELECT blueprint_sha_256 FROM ship_build')}
    ships = []
    for row in sql(server, database,
                   f'SELECT id, blueprint_sha_256, revision, document_json FROM construction_instance{one}'):
        if row['id'] not in names:
            continue
        prefab = json.loads(row['document_json']).get('prefab') or {}
        prefab = prefab.get('document') or prefab
        state, target = plan_state(row['blueprint_sha_256'], known, row['blueprint_sha_256'] in custom)
        if state == 'unknown plan' and row['id'] not in captains:
            state = "no player's ship"
        ships.append({'shipId': row['id'], 'ship': names[row['id']], 'plan': prefab.get('id'),
                      'planRevision': prefab.get('revision'), 'blueprintSha256': row['blueprint_sha_256'],
                      'instanceRevision': int(row['revision']), 'state': state, 'target': target,
                      'captain': captains.get(row['id'])})
    return sorted(ships, key=lambda s: (s['state'] != 'OLDER PLAN', s['plan'] or '', s['ship']))


def list_ships(args):
    ships = fleet(args.server, args.database)
    if args.json:
        print(json.dumps(ships, indent=1))
        return ships
    for s in ships:
        print(f"{s['state']:<20}{s['plan'] or '?'} r{s['planRevision'] or '?'}  {s['ship']}  {s['shipId']}")
    older = sum(1 for s in ships if s['state'] == 'OLDER PLAN')
    print(f'{len(ships)} ships, {older} with an older plan')
    return ships


def number(value):
    value = value.get('$bigint', value) if isinstance(value, dict) else value
    return f'{float(value):g}' if isinstance(value, float) else str(value)


def account_text(summary):
    """The plan or result of an upgrade in plain lines: where the rounds go, what is aboard before and after."""
    before, after = summary['account']['before'], summary['account'].get('after')
    source, target = summary['source'], summary['target']
    lines = [f"{summary['shipName']} ({summary['shipId']}): {source['prefabId']} r{source['prefabRevision']}"
             f" -> r{target['prefabRevision']}"]

    def row(label, was, now):
        lines.append(f'  {label:<34} {number(was):>11}' + (f'{number(now):>12}' if after is not None else '')
                     + ('  <-- differs' if after is not None and was != now else ''))

    lines.append(f"  {'Aboard':<34}{'before':>12}" + (f"{'after':>12}" if after is not None else ''))
    for kind, unit in (('goods', ''), ('liquidsL', ' (litres)')):
        for name in sorted({*before[kind], *((after or {}).get(kind) or {})}):
            row(name + unit, before[kind].get(name, 0), (after or before)[kind].get(name, 0))
    for key, label in (('fuelL', 'fuel in the tanks (litres)'), ('quantumFuelL', 'quantum fuel (litres)'),
                       ('chargeKwh', 'charge in the batteries (kWh)'), ('credits', 'credits of the owner')):
        row(label, before[key], (after or before)[key])
    hurt, hurt_after = before['damage'], (after or before)['damage']
    for part in sorted({*hurt['parts'], *hurt_after['parts']}):
        row(f'damaged part {part}', hurt['parts'].get(part, 'whole'), hurt_after['parts'].get(part, 'whole'))
    for key, label in (('hullCells', 'damaged pieces of the hull'), ('hullLost', 'hull lost (whole pieces)'),
                       ('scrapShed', 'pieces of scrap shed')):
        row(label, hurt[key], hurt_after[key])

    rounds = summary.get('rounds') or {}
    gone = {}
    for m in rounds.get('from', []):
        kinds = gone.setdefault(m['mountId'], {})
        kinds[m['definitionId']] = kinds.get(m['definitionId'], 0) + m['quantity']
    into = {m['mountId']: m['rounds'] for m in rounds.get('intoParts', [])}
    for title, moves in (('Rounds of', gone), ('  go into', into)):
        for mount, kinds in moves.items():
            lines.append(f'  {title} {mount}: ' + ', '.join(f'{n} {i}' for i, n in kinds.items()))
    for m in rounds.get('intoCrates', []):
        lines.append(f"    go into crate {m['containerId']}: {m['quantity']} {m['definitionId']}")
    for crate in rounds.get('newCrates', []):
        total = {}
        for item in crate['rounds']:
            total[item['definitionId']] = total.get(item['definitionId'], 0) + item['quantity']
        lines.append(f"    go into a new {crate['label'].lower()} ({crate['sizeClass']}) at {crate['x']}, {crate['y']}: "
                     + ', '.join(f'{n} {i}' for i, n in total.items()))
    parts = summary.get('parts') or {}
    for title, names in (('Parts that go', parts.get('goes')), ('Parts that come', parts.get('comes'))):
        lines.append(f"  {title}: " + (', '.join(names) if names else 'none'))
    people = summary.get('people') or []
    moved = sum(1 for p in people if p['fromM'] != p['toM'])
    lines.append(f"  Owner {'aboard' if summary.get('ownerAboard') else 'ashore'};"
                 f" people aboard: {len(people)}, of whom {moved} step aside to free floor")
    return '\n'.join(lines)


def upgrade(args):
    """Dry run and account; with --confirm-database also backup, upgrade and verify."""
    if args.confirm_database and args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    ships = fleet(args.server, args.database, args.ship_id)
    if not ships:
        raise SystemExit(f'No ship {args.ship_id}')
    ship = ships[0]
    print(f"{ship['ship']}: {ship['plan']} r{ship['planRevision']}, {ship['state']}")
    if ship['state'] in ('newest plan', "no player's ship"):
        print('Nothing to do.')
        return None
    if ship['state'] == 'changed by a player':
        print('REFUSED: a player changed this ship; its owner takes the newer plan at the Ship Hall', file=sys.stderr)
        sys.exit(2)
    if not ship['target']:
        print('REFUSED: this plan has no newer one that the tool knows', file=sys.stderr)
        sys.exit(2)
    pin, operation = ship['target'], f"upgrade-{ship['shipId'][:8]}-{time.strftime('%Y%m%d-%H%M%S', time.gmtime())}"
    plan_id = f'{operation}-dry'

    def run(operation_id, dry, chosen):
        call(args.server, args.database, 'operator_upgrade_prefab_ship', operation_id, dry, ship['shipId'],
             ship['blueprintSha256'], ship['instanceRevision'], pin['prefabId'], pin['blueprintSha256'], chosen)
        return ledger(args.server, args.database, operation_id)['summary']

    plan = run(plan_id, True, None)
    print(account_text(plan))
    if plan['refusals']:
        print('REFUSED, nothing changed:\n' + '\n'.join(f'  - {r}' for r in plan['refusals']), file=sys.stderr)
        sys.exit(2)
    if not args.confirm_database:
        print(f'Dry run {plan_id}: nothing changed. To upgrade: the same line with --confirm-database {args.database}')
        return plan
    args.backup, args.operation_id = export(args)['backup'], operation
    started = time.monotonic()
    result = run(operation, False, {'some': plan_id})
    seconds = time.monotonic() - started
    print(account_text(result))
    print(f'Upgraded in {seconds:.1f} s, operation {operation}.')
    return verify(args)


def ship_of(args):
    if args.ship_id:
        return args.ship_id
    rows = sql(args.server, args.database, f'SELECT id, ship_id FROM character WHERE id = {quote(args.character_id)}')
    if not rows or not rows[0]['ship_id']:
        raise SystemExit('Character not found or has no ship')
    return rows[0]['ship_id']


def resolve(args):
    ship_id = ship_of(args)
    instance = sql(args.server, args.database,
                   'SELECT id, blueprint_id, blueprint_sha_256, revision, workspace_id FROM construction_instance '
                   f'WHERE id = {quote(ship_id)}')
    pin, sources = target_pin(args.target_prefab_id, getattr(args, "repair_bay", False))
    source = next((s for s in sources if instance and s['blueprintSha256'] == instance[0]['blueprint_sha_256']), None)
    report = {
        'shipId': ship_id,
        'ship': sql(args.server, args.database, f'SELECT id, name FROM ship WHERE id = {quote(ship_id)}'),
        'instance': instance,
        'access': sql(args.server, args.database,
                      f'SELECT character_id, lifecycle, instance_revision FROM game_ship_access WHERE ship_id = {quote(ship_id)}'),
        'socketBindings': sql(args.server, args.database,
                              'SELECT placed_object_id, container_id FROM instance_inventory_binding '
                              f'WHERE instance_id = {quote(ship_id)}'),
        'sourcePin': source,
        'targetPin': pin,
    }
    print(json.dumps(report, indent=1))
    return report


def expectations(args):
    ship_id = ship_of(args)
    rows = sql(args.server, args.database,
               f'SELECT blueprint_sha_256, revision FROM construction_instance WHERE id = {quote(ship_id)}')
    if not rows:
        raise SystemExit(f'No construction instance {ship_id}')
    pin, _ = target_pin(args.target_prefab_id, getattr(args, "repair_bay", False))
    return ship_id, rows[0]['blueprint_sha_256'], int(rows[0]['revision']), pin


def dry_run(args):
    require_operation_id(args.operation_id)
    ship_id, source_sha, revision, pin = expectations(args)
    call(args.server, args.database, 'operator_upgrade_prefab_ship', args.operation_id, True, ship_id,
         source_sha, revision, args.target_prefab_id, pin['blueprintSha256'], None)
    result = ledger(args.server, args.database, args.operation_id)
    print(json.dumps(result, indent=1))
    if result['summary'].get('refusals'):
        print('Upgrade would be REFUSED: ' + '; '.join(result['summary']['refusals']), file=sys.stderr)
        sys.exit(2)
    return result


def apply(args):
    require_operation_id(args.operation_id)
    if args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    plan = ledger(args.server, args.database, args.from_dry_run)
    if plan['kind'] != 'upgrade-prefab-dry-run':
        raise SystemExit(f'{args.from_dry_run} is not an upgrade dry-run')
    summary = plan['summary']
    if summary.get('refusals'):
        raise SystemExit('The dry-run recorded refusals: ' + '; '.join(summary['refusals']))
    if args.backup:
        snapshot = load_backup(args.backup, args.database)
        if not any(r['id'] == summary['shipId'] for r in snapshot['tables']['ship']):
            raise SystemExit('Backup does not contain the ship; export again')
    elif not args.owner_waived_backup:
        raise SystemExit('A pre-upgrade backup (--backup) is required unless the owner waived it (--owner-waived-backup)')
    request = plan['request']
    call(args.server, args.database, 'operator_upgrade_prefab_ship', args.operation_id, False,
         request['shipId'], request['expectedSourceBlueprintSha256'], int(request['expectedInstanceRevision']),
         request['targetPrefabId'], request['expectedTargetBlueprintSha256'], {'some': args.from_dry_run})
    result = ledger(args.server, args.database, args.operation_id)
    print(json.dumps(result, indent=1))
    return result


def _key(row):
    return json.dumps(row, sort_keys=True)


def moved_rounds(before, after, summary):
    """(ids of the stacks and boxes that hold moved rounds, {definition: (before, after)} aboard)."""
    ship_id, plan = summary['shipId'], summary.get('rounds') or {}
    kinds = {m['definitionId'] for m in plan.get('from', [])}
    ids, totals = set(), []
    for tables in (before, after):
        held = {r['id'] for r in tables['inventory_container'] if r['ship_id'] == ship_id}
        boxes = {r['container_id'] for r in tables['instance_inventory_binding']
                 if r['instance_id'] == ship_id and r['placed_object_id'].endswith('/ammo')}
        total = dict.fromkeys(sorted(kinds), 0)
        for item in tables['inventory_item']:
            if item['container_id'] in held and (item['definition_id'] in kinds or item['container_id'] in boxes):
                ids.add(item['id'])
                if item['definition_id'] in kinds:
                    total[item['definition_id']] += int(item['quantity'])
        ids |= boxes
        totals.append(total)
    known = {r['id'] for r in before['inventory_container']}
    ids |= {r['id'] for r in after['inventory_container']
            if r['ship_id'] == ship_id and r['id'] not in known and plan.get('newCrates')}
    return ids, {k: (totals[0][k], totals[1][k]) for k in totals[0]}


def new_stores(before, after, ship_id):
    """{id: name} of the stores that the new plan brings, such as a cold store. What is in them shows
    in `inventory_item`, which has to stay the same."""
    known = {r['id'] for r in before['inventory_container']}
    fitted = {r['container_id'] for r in after['instance_inventory_binding'] if r['instance_id'] == ship_id}
    return {r['id']: r['name'] for r in after['inventory_container']
            if r['ship_id'] == ship_id and r['id'] in fitted - known}


def played_meanwhile(before, after, people):
    """Whoever else was online changes rows of their own: name them, so that nobody takes it for a fault."""
    names = sorted({r['name'] for tables in (before, after) for r in tables['character']
                    if r.get('connected') and r['id'] not in people})
    return f". Others were online ({', '.join(names)}): a change of their ships or goods may be their own" if names else ''


def _owned(row, ship_id):
    return any(row.get(c) == ship_id for c in ('id', 'ship_id', 'instance_id'))


def verify(args):
    """Post-upgrade invariants against the pre-upgrade backup (a ship_wipe export)."""
    before = load_backup(args.backup, args.database)['tables']
    result = ledger(args.server, args.database, args.operation_id)
    if result['kind'] != 'upgrade-prefab':
        raise SystemExit(f'{args.operation_id} is not an applied upgrade')
    summary = result['summary']
    ship_id, character_id = summary['shipId'], summary['characterId']
    names = [*WIPED_SHIP_TABLES, *CHARACTER_AND_INVENTORY_TABLES, *MAP_TABLES, *OPERATOR_TABLES]
    after = {name: table(args.server, args.database, name) for name in names}
    problems = []

    def same(name, keep=lambda r: True, drop=frozenset()):
        a = sorted(_key({k: v for k, v in r.items() if k not in drop}) for r in before[name] if keep(r))
        b = sorted(_key({k: v for k, v in r.items() if k not in drop}) for r in after[name] if keep(r))
        if a != b:
            problems.append(f'{name} changed ({len(a)} -> {len(b)} compared rows)')

    # Other ships and their rows: untouched (motion columns keep simulating).
    for name in WIPED_SHIP_TABLES:
        if name in RUNNING_TABLES:
            continue
        if name in ('construction_location', 'world_admission'):
            same(name, keep=lambda r: r.get('character_id') != character_id)
        elif name in ('eva_body', 'eva_airlock_cycle'):
            # EVA rows keep simulating (bodies drift and follow hulls); compare identity and state only.
            same(name, keep=lambda r: r.get('character_id') != character_id, drop=EVA_MOVING_COLUMNS)
        else:
            same(name, keep=lambda r: not _owned(r, ship_id), drop=MOTION_COLUMNS | SOLVER_CLOCKS.get(name, set()))
    # The upgraded ship now carries the target pins at the next instance revision.
    instance = [r for r in after['construction_instance'] if r['id'] == ship_id]
    access = [r for r in after['game_ship_access'] if r['ship_id'] == ship_id]
    target = summary['target']
    if not instance or instance[0]['blueprint_sha_256'] != target['blueprintSha256'] \
            or str(instance[0]['revision']) != str(target['instanceRevision']['$bigint']
                                                    if isinstance(target['instanceRevision'], dict)
                                                    else target['instanceRevision']):
        problems.append('upgraded instance does not carry the target blueprint/revision')
    if not access or access[0]['lifecycle'] != 'active' or access[0]['character_id'] != character_id:
        problems.append('game-ship access is not active for the character')
    # Rounds of magazines that are gone moved into other stacks and crates; the ledger holds their
    # account. Everything else is byte-identical.
    rounds, moved = moved_rounds(before, after, summary)
    fresh = new_stores(before, after, ship_id)
    def besides_rounds(row):
        return not (rounds | fresh.keys()).intersection(v for v in row.values() if isinstance(v, str))
    for name in ('inventory_item', 'inventory_item_membership', 'instance_inventory_binding', 'storage_binding',
                 'inventory_hotbar', 'weapon_energy', 'inventory_item_pin', 'inventory_state', 'personal_starter_receipt',
                 'identity_link', 'character_appearance'):
        same(name, keep=besides_rounds)
    # Containers: identical except the ship-held containers' deck positions.
    same('inventory_container', keep=besides_rounds, drop={'local_x', 'local_y'})
    same('inventory_container', keep=lambda r: r['ship_id'] != ship_id)
    # Scopes: identical except the rebound roots' access point, instance revision and revision.
    same('inventory_container_scope', keep=besides_rounds, drop={'access_x', 'access_y', 'access_z', 'instance_revision', 'revision'})
    same('inventory_container_scope', keep=lambda r: r['instance_id'] != ship_id)
    # Characters: only the deck position of the people aboard changes.
    people = {p['characterId'] for p in summary.get('people', [])} | {character_id}
    same('character', drop={'local_x', 'local_y', 'sprinting', 'connected'})
    same('character', keep=lambda r: r['id'] not in people, drop={'connected'})
    # Map state and starter policy unchanged; the ledger only gains rows.
    fingerprint = map_fingerprint(after)
    backup_fingerprint = map_fingerprint(before)
    if fingerprint != backup_fingerprint:
        problems.append('map tables changed: ' + ', '.join(k for k in fingerprint if fingerprint[k] != backup_fingerprint[k]))
    same('ship_policy')
    old_ops = {r['operation_id'] for r in before['ship_operator_operation']}
    if not old_ops <= {r['operation_id'] for r in after['ship_operator_operation']}:
        problems.append('ledger rows disappeared')
    lost = [f'{i}: {was} -> {now}' for i, (was, now) in moved.items() if now < was]
    if lost:
        problems.append('rounds are missing: ' + ', '.join(lost))
    account = summary.get('account', {})
    if account and any(account['before'][k] != account['after'][k] for k in ('goods', 'liquidsL', 'credits', 'damage')):
        problems.append('the account differs')
    held = {r['id'] for r in after['inventory_container'] if r['ship_id'] == ship_id}
    report = {
        'ok': not problems,
        'problems': problems,
        'shipId': ship_id,
        'containers': len(held),
        'items': sum(1 for r in after['inventory_item'] if r['container_id'] in held),
        'newStores': sorted(fresh.values()),
        'movedRounds': {i: now for i, (_, now) in moved.items()},
        'sockets': [{k: s[k] for k in ('socketKey', 'containerId', 'fromCentreM', 'toCentreM')} | {'items': len(s['itemIds'])}
                    for s in summary['sockets']],
        'instance': {k: instance[0][k] for k in ('id', 'revision', 'blueprint_sha_256')} if instance else None,
    }
    print(json.dumps(report, indent=1))
    if not report['ok']:
        raise SystemExit('Post-upgrade verification failed' + played_meanwhile(before, after, people))
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)

    def common(p):
        p.add_argument('--server', required=True, help='explicit server URL (no default)')
        p.add_argument('--database', required=True, help='explicit database name (no default)')
        return p

    def which(p):
        who = p.add_mutually_exclusive_group(required=True)
        who.add_argument('--ship-id')
        who.add_argument('--character-id')
        p.add_argument('--target-prefab-id', default='fed.s.wren')
        p.add_argument('--repair-bay', action='store_true', help='Fit the four-drone Bastion r6 roof bay')

    p = common(sub.add_parser('list', help='read-only: every ship with its plan'))
    p.add_argument('--json', action='store_true')
    p.set_defaults(func=list_ships)
    p = common(sub.add_parser('upgrade', help='upgrade one ship of an older plan: account, backup, upgrade, verify'))
    p.add_argument('--ship-id', required=True)
    p.add_argument('--confirm-database', help='upgrade really; without it a dry run only')
    p.add_argument('--out-dir', help='for the backup; defaults to .runtime/ship-wipe-backups (outside git)')
    p.set_defaults(func=upgrade)
    p = common(sub.add_parser('resolve', help='read-only ship / pin / socket lookup'))
    which(p)
    p.set_defaults(func=resolve)
    p = common(sub.add_parser('export', help='write a private pre-upgrade JSON backup'))
    p.add_argument('--out-dir', help='defaults to .runtime/ship-wipe-backups (outside git)')
    p.set_defaults(func=export)
    p = common(sub.add_parser('dry-run', help='record the upgrade plan (no other change)'))
    p.add_argument('--operation-id', required=True)
    which(p)
    p.set_defaults(func=dry_run)
    p = common(sub.add_parser('apply', help='upgrade the ship in place'))
    p.add_argument('--operation-id', required=True)
    p.add_argument('--from-dry-run', required=True, help='operation id of a clean dry-run of the same ship')
    p.add_argument('--backup', help='backup file from `export` of this database')
    p.add_argument('--owner-waived-backup', action='store_true')
    p.add_argument('--confirm-database', required=True)
    p.set_defaults(func=apply)
    p = common(sub.add_parser('verify', help='compare with the pre-upgrade backup'))
    p.add_argument('--operation-id', required=True, help='the applied upgrade operation')
    p.add_argument('--backup', required=True)
    p.set_defaults(func=verify)
    p = common(sub.add_parser('ledger', help='print an operation ledger row'))
    p.add_argument('--operation-id', required=True)
    p.set_defaults(func=lambda a: print(json.dumps(ledger(a.server, a.database, a.operation_id), indent=1)))
    args = parser.parse_args()
    args.func(args)


if __name__ == '__main__':
    try:
        main()
    except RuntimeError as error:
        print(f'error: {error}', file=sys.stderr)
        sys.exit(1)
