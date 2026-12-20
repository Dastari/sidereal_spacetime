"""Operator-only shield test range.

Fires measured test pulses at one shield sector of a named pilot's current ship.
The server applies the live shield rules, but no round, hull damage or equipment
disruption. By default every weapon starts from the same charge and the bank is
put back afterwards. With --cumulative the charge stays spent and recovers at
the generator's real rate.
"""
import argparse
import json
import time
import uuid

from dev import DB_URL
from ship_upgrade import quote
from ship_wipe import call, ledger, sql

DEFAULT_WEAPONS = [
    'autocannon.md', 'side-cannon.md', 'railgun.md', 'laser-cannon.md', 'plasma-turret.md',
    'point-defense.md', 'flak-cannon.md', 'missile-pod.md:he', 'missile-pod.md:emp', 'missile-pod.md:cluster',
]


def table(summary):
    rows = [['weapon', 'kind', 'damage', 'before', 'after', 'drained', 'absorbed', 'to hull', 'strikes/shot']]
    for p in summary['pulses']:
        rows.append([p['weapon'], p['kind'],
                     *(f"{p[k]:.1f}" for k in ('damage', 'beforeHp', 'afterHp', 'drainedHp', 'absorbed', 'hullOverflow')),
                     str(p['strikesPerShot'])])
    widths = [max(len(r[i]) for r in rows) for i in range(len(rows[0]))]
    return '\n'.join('  '.join(c.ljust(w) for c, w in zip(r, widths)).rstrip() for r in rows)


def sector(value):
    n = int(value)
    if not 0 <= n < 8:
        raise argparse.ArgumentTypeError('sector must be 0-7')
    return n


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('character', help='Exact character name')
    parser.add_argument('--database', required=True, help='Explicit local test database name')
    parser.add_argument('--sector', type=sector, default=0, help='0 is the bow, counted anticlockwise (default 0)')
    parser.add_argument('--weapons', default=','.join(DEFAULT_WEAPONS),
                        help='Comma list of catalogue IDs. Missiles take :he, :emp or :cluster')
    parser.add_argument('--cumulative', action='store_true', help='Keep the drain and let the sector recharge')
    parser.add_argument('--watch', type=int, default=0, metavar='SECONDS', help='Then sample the sector each second')
    parser.add_argument('--operation-id', help='Reuse a prior ID to safely retry the same request')
    args = parser.parse_args()
    actors = sql(DB_URL, args.database,
                 f'SELECT id, ship_id FROM character WHERE name = {quote(args.character)}')
    if len(actors) != 1 or not actors[0]['ship_id']:
        raise SystemExit('Expected one character with an assigned ship')
    actor = actors[0]
    operation = args.operation_id or 'shield-range-' + str(uuid.uuid4())
    weapons = [w.strip() for w in args.weapons.split(',') if w.strip()]
    call(DB_URL, args.database, 'operator_shield_range_pulse', operation, actor['id'], actor['ship_id'],
         args.sector, weapons, not args.cumulative)
    summary = ledger(DB_URL, args.database, operation)['summary']
    print(f"{args.character}: sector {summary['sector']}, capacity {summary['capacityHp']:.1f} HP, "
          f"{'equal start' if summary['compare'] else 'cumulative'} ({operation})")
    print(table(summary))
    key = quote(f"{actor['ship_id']}|{args.sector}")
    for second in range(args.watch):
        time.sleep(1)
        row = sql(DB_URL, args.database, f'SELECT * FROM shield_sector WHERE key = {key}')[0]
        print(json.dumps({'t': second + 1, 'chargeHp': round(row['charge_hp'], 1),
                          'rechargePerS': row['recharge_per_s'], 'powered': row['powered']}), flush=True)


if __name__ == '__main__':
    main()
