#!/usr/bin/env python3
"""After every release, plan or apply the fleet migration and verify its private receipt.

Apply requires the release backup manifest. Undo checks that archive and reports the recovery
point. It deliberately never restores over a running database. See Operations/Ship Wipe Runbook.
"""
import argparse
from collections import Counter
import hashlib
import json
import math
import os
from pathlib import Path
import sys
import time

from ship_wipe import ROOT, call, cli, require_operation_id, sql, table

TABLES = ('ship', 'construction_instance_head', 'ship_world_motion', 'ship_motion',
          'station_berth_claim', 'game_ship_access', 'station', 'construction_flight_binding',
          'inventory_container', 'inventory_container_scope', 'inventory_item',
          'inventory_item_membership', 'inventory_item_pin', 'ship_mount_slot', 'ship_exterior',
          'ship_cargo_container', 'station_crate', 'character_wallet', 'character_currency',
          'ship_newest_wake', 'construction_flight_compiled', 'instance_inventory_binding')


def keyed(rows, key='id'):
    return {row[key]: row for row in rows}


def inspect(args):
    rows = []
    for ship_id in sorted(keyed(table(args.server, args.database, 'ship'))):
        result = cli(['call', '--server', args.server, '--yes', '--no-config', '--',
                      args.database, 'operator_newest_plan', json.dumps(ship_id)])
        row = json.loads(result)
        row = json.loads(row) if isinstance(row, str) else row
        if 'refused' in row:
            raise SystemExit(row['refused'])
        rows.append(row)
    return rows


def snapshot(args):
    return {name: table(args.server, args.database, name) for name in TABLES}


def recovery(manifest, database):
    meta = json.loads(Path(manifest).read_text())
    path = Path(meta['archive'])
    if meta['targetDatabase'] != database or not meta['gzipIntegrityVerified'] or not meta['memberValidationPassed']:
        raise ValueError('Expected a verified release backup of this database')
    with path.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    if digest != meta['sha256']:
        raise ValueError('Backup digest mismatch')
    return dict(database=database, archive=str(path), sha256=digest, createdUtc=meta['createdUtc'])


def receipt(args):
    return ROOT / '.runtime' / 'ships-newest' / (args.operation_id + '.json')


def operation(args, row):
    return args.operation_id + ':' + row['shipId']


def record(args, row):
    op = require_operation_id(row.get('pending') or operation(args, row))
    found = sql(args.server, args.database,
                f"SELECT kind, summary_json FROM ship_operator_operation WHERE operation_id = '{op}'")
    expected = 'first-crate' if row.get('then', row['action']) == 'crate' else 'upgrade-prefab'
    if found and found[0]['kind'] == expected:
        return json.loads(found[0]['summary_json'])
    if found:
        raise ValueError(f"{op} stopped or reused ({found[0]['kind']}). Inspect again.")
    return None


def motion(tables):
    small = keyed(tables['ship_motion'])
    return {r['ship_id']: {**r, **small.get(r['motion_id'], {})} for r in tables['ship_world_motion']}


def cargo(tables, ship_id, overflow):
    boxes = {r['id']: r for r in tables['inventory_container']
             if r['ship_id'] == ship_id or r['id'] in overflow}
    items = {i['id']: i for i in tables['inventory_item'] if i['container_id'] in boxes}
    return boxes, items


def verify(args, saved):
    before, after = saved['before'], snapshot(args)
    problems, ships, waiting = [], [], []
    for name in ('character_wallet', 'character_currency', 'ship_mount_slot'):
        if sorted(map(str, before[name])) != sorted(map(str, after[name])):
            problems.append(name + ' changed')
    for mount in before['ship_mount_slot']:
        iid = mount['socketed_item_id']
        if iid and keyed(before['inventory_item']).get(iid) != keyed(after['inventory_item']).get(iid):
            problems.append('Fitted item changed ' + iid)
    if set(keyed(before['ship'])) != set(keyed(after['ship'])):
        problems.append('fleet membership changed')
    old_motion, new_motion = motion(before), motion(after)
    pins = keyed(after['construction_instance_head'])
    scopes = keyed(after['inventory_container_scope'], 'container_id')
    old_pins, new_pins = (keyed(t['inventory_item_pin'], 'item_id') for t in (before, after))
    def equipment(tables):
        return keyed(i for i in tables['inventory_item'] if i['equipment_slot'])
    worn, still_worn = equipment(before), equipment(after)
    for iid in worn.keys() | still_worn.keys():
        if worn.get(iid) != still_worn.get(iid) or old_pins.get(iid) != new_pins.get(iid):
            problems.append('Equipped item changed ' + iid)
    members = keyed(after['inventory_item_membership'], 'item_id')
    pending = keyed(after['ship_newest_wake'], 'ship_id')
    for row in saved['plan']:
        sid = row['shipId']
        def check(ok, message):
            if not ok:
                problems.append(sid + ' ' + message)
        if sid in pending:
            waiting.append(dict(shipId=sid, reason=row['reason'], operation=pending[sid]['operation_id']))
            continue
        summary = record(args, row) if row['action'] != 'current' else None
        check(row['action'] == 'current' or summary, row['reason'] or 'missing applied operation')
        first_crate = (summary or {}).get('firstCrate')
        if row.get('then', row['action']) == 'crate':
            check(bool(first_crate) and summary['shipId'] == sid, 'missing crate decision')
            summary = None  # No hull upgrade or inventory displacement.
            for crate in before['ship_cargo_container']:
                if crate['ship_id'] == sid:
                    check(keyed(after['ship_cargo_container']).get(crate['id']) == crate,
                          'existing cargo changed ' + crate['id'])
        if first_crate and first_crate.get('containerId'):
            cid = first_crate['containerId']
            check(keyed(after['ship_cargo_container']).get(cid, {}).get('ship_id') == sid
                  and scopes.get(cid, {}).get('lifecycle') == 'active', 'missing cargo crate ' + cid)
        expected = row.get('target')
        if summary:
            check(summary['source']['blueprintSha256'] == row['source'] and summary['familyPin'] == expected,
                  'unexpected upgrade source or family pin')
            if row['custom']:
                expected = summary['target']['blueprintSha256']
        check(expected and pins.get(sid, {}).get('blueprint_sha_256') == expected, 'wrong pin')
        for name, key, fields in (
            ('ship', 'id', ('owner', 'name')),
            ('game_ship_access', 'ship_id', ('owner', 'character_id', 'deck_id', 'lifecycle')),
            ('station_berth_claim', 'ship_id', ('station_id', 'berth_key', 'berth_id', 'kind', 'phase', 'door_opened')),
            ('station', 'ship_id', ('id', 'operational')),
        ):
            if name == 'station_berth_claim' and row['action'] == 'wait':
                continue  # The queued ship may have finished docking before its upgrade.
            a, b = (keyed(t[name], key).get(sid, {}) for t in (before, after))
            check(all(a.get(f) == b.get(f) for f in fields), name + ' changed')
        a, b = old_motion.get(sid, {}), new_motion.get(sid, {})
        if summary:
            a = summary['pose']
            check(a['systemId'] == b.get('system_id'), 'system changed')
        if row['action'] in ('current', 'crate') and a and (math.hypot(a['vx'], a['vy']) > 0.05 or abs(a['omega']) > 0.01):
            check(a.get('system_id', a.get('systemId')) == b.get('system_id'), 'moving ship changed system')
        elif a and b:
            displacement = math.hypot(a['x'] - b['x'], a['y'] - b['y'])
            turn = math.remainder(a['heading'] - b['heading'], 2 * math.pi)
            check(displacement < 0.1 and abs(turn) < 0.01, 'pose changed')
        else:
            check(False, 'missing position')
        if summary:
            access = keyed(after['game_ship_access'], 'ship_id').get(sid)
            binding = keyed(after['construction_flight_binding'], 'ship_id').get(sid, {})
            check(binding.get('lifecycle') == 'active', 'flight inactive')
            check(binding.get('blueprint_sha_256') == expected, 'flight pin stale')
            check(not access or access['template_sha_256'] == expected, 'access pin stale')
            compiled = keyed(after['construction_flight_compiled'], 'ship_id').get(sid, {})
            check(compiled.get('status') == 'ready', 'flight compilation failed')
            for move in summary['overflow']:
                stored = keyed(after['station_crate'], 'container_id').get(move['containerId'], {})
                check(stored.get('owner') == keyed(before['ship'])[sid]['owner'] and
                      stored.get('station_id') == move['stationId'] and stored.get('place') == 'store',
                      'overflow missing from owner storage ' + move['containerId'])
            for socket in summary['sockets']:
                cid = socket['containerId']
                bound = keyed(after['instance_inventory_binding'], 'container_id').get(cid, {})
                check(bound.get('instance_id') == sid and bound.get('placed_object_id', '').endswith(':' + socket['socketKey'])
                      and scopes.get(cid, {}).get('lifecycle') == 'active', 'unreachable storage ' + cid)
        overflow = {cid for move in (summary or {}).get('overflow', []) for cid in move['containers']}
        old_boxes, old_items = cargo(before, sid, set())
        boxes, items = cargo(after, sid, overflow)
        def amounts(rows):
            goods = Counter()
            for i in rows.values():
                goods[i['definition_id']] += i['quantity']
            return goods
        check(amounts(old_items) == amounts(items), 'item totals changed')
        def ammo(i):
            return i['definition_id'].startswith('ship-ammo-')
        old_bindings = {r['container_id'] for r in before['instance_inventory_binding'] if r['instance_id'] == sid}
        new_crates = {r['id'] for r in after['ship_cargo_container'] if r['ship_id'] == sid}
        for cid, box in old_boxes.items():
            if cid not in boxes and any(r['container_id'] == cid and r['placed_object_id'].endswith('/ammo')
                                        for r in before['inventory_container_scope']):
                continue
            current = boxes.get(cid, {})
            promoted = cid in old_bindings and cid in new_crates
            def box_ok(k, v):
                if k in ('local_x', 'local_y', 'ship_id'):
                    return True
                if promoted:
                    if k in ('width', 'height', 'max_mass_kg'):
                        return current.get(k, -1) >= v
                    if k == 'name' and v in ('Storage crate', 'Cargo crate', 'Storage', '') and current.get(k) == 'Small crate':
                        return True
                return current.get(k) == v
            check(bool(current) and all(box_ok(k, v) for k, v in box.items()),
                  'missing or changed container ' + cid)
        for iid, item in old_items.items():
            if not ammo(item):
                check(items.get(iid) == item and old_pins.get(iid) == new_pins.get(iid), 'changed item ' + iid)
        for iid, item in items.items():
            cid = item['container_id']
            check(members.get(iid, {}).get('container_id') == cid, 'missing membership ' + iid)
            check(cid in scopes, 'missing scope ' + cid)
        def manifest(entries, containers):
            return [dict(id=i['id'], item=i['definition_id'], quantity=i['quantity'],
                         container=i['container_id'], name=containers[i['container_id']]['name'],
                         location=containers[i['container_id']]['ship_id']) for i in entries.values()]
        ships.append(dict(shipId=sid, name=row.get('name'), action=row['action'], pin=expected,
                          firstCrate=first_crate, containersBefore=len(old_boxes), containersAfter=len(boxes),
                          before=manifest(old_items, old_boxes), after=manifest(items, boxes)))
    no_room = [dict(shipId=row['shipId'], name=row['name']) for row in ships
               if (row['firstCrate'] or {}).get('status') == 'no room']
    return dict(ok=not problems and not waiting, waiting=waiting, problems=problems, ships=ships,
                noRoom=no_room,
                equipmentBefore=list(worn.values()), equipmentAfter=list(still_worn.values()))


def run(args):
    if args.command == 'plan':
        return inspect(args)
    require_operation_id(args.operation_id)
    path = receipt(args)
    if args.command == 'apply':
        if args.confirm_database != args.database:
            raise ValueError('--confirm-database must match --database')
        plan = inspect(args)
        todo = [r for r in plan if r['action'] in ('wait', 'upgrade', 'replace', 'crate')]
        if not todo:
            return dict(ok=all(r['action'] == 'current' for r in plan), plan=plan)
        for row in todo:
            require_operation_id(operation(args, row))
            if row.get('pending'):
                continue
            if record(args, row):
                raise ValueError('Use a fresh operation ID')
        saved = dict(server=args.server, database=args.database, operationId=args.operation_id,
                     backup=recovery(args.backup, args.database), plan=plan, before=snapshot(args),
                     createdUtc=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()))
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with path.open('x') as stream:
            json.dump(saved, stream)
            stream.flush()
            os.fsync(stream.fileno())
        print('Private verification receipt ' + str(path), file=sys.stderr, flush=True)
        for row in todo:
            if row.get('pending'):
                continue
            call(args.server, args.database, 'operator_newest_ship', row['shipId'], operation(args, row),
                 row['source'], int(row['revision']), row['target'])
    else:
        saved = json.loads(path.read_text())
        if (saved['server'], saved['database'], saved['operationId']) != (args.server, args.database, args.operation_id):
            raise ValueError('Receipt is for a different target or operation')
        if args.command == 'undo':
            archive = Path(saved['backup']['archive'])
            if recovery(archive.with_suffix('.json'), args.database) != saved['backup']:
                raise ValueError('Recovery point changed')
            return dict(recovery=saved['backup'], restored=False,
                        instruction='Follow Operations/Backups and Recovery for an offline restore')
    return verify(args, saved)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    for command in ('plan', 'apply', 'verify', 'undo'):
        p = commands.add_parser(command)
        p.add_argument('--server', required=True)
        p.add_argument('--database', required=True)
        if command != 'plan':
            p.add_argument('--operation-id', required=True)
        if command == 'apply':
            p.add_argument('--confirm-database', required=True)
            p.add_argument('--backup', required=True, help='Release backup .tar.json manifest')
    result = run(parser.parse_args())
    print(json.dumps(result, indent=2))
    if isinstance(result, dict) and result.get('ok') is False:
        sys.exit(2 if result.get('waiting') and not result.get('problems') else 1)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError) as error:
        sys.exit(str(error))
