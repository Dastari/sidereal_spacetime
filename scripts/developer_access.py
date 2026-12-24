#!/usr/bin/env python3
"""Give an account developer mode inside the game, or take it away (#876).

  developer_access.py list
  developer_access.py give --character "Ada" --may inspect
  developer_access.py give --character "Ada" --may edit --days 30
  developer_access.py take --character "Ada" --may edit

inspect: enter developer mode, fly anywhere and read every value.
edit:    also change the running world. It works only together with inspect.
design:  also make and change drafts of ships. A draft changes nothing in the world. It works only
         together with inspect.
Definitions and publishing keep their own rights (definition.* and blueprint.publish), so a helper
can have one without the other.

give and take only say what they would do until --apply is added. Server and database are always
explicit, and the database name is repeated to confirm. Only the deployment identity may do this.
"""
import argparse
import time
import uuid

from ship_wipe import call, require_operation_id, sql

WORKSPACE = 'developer'
FOREVER = 18446744073709551615


def account(server, database, args):
    """The account as (identity, who it is). Exactly one has to fit."""
    if args.identity:
        return args.identity.removeprefix('0x'), 'the given identity'
    name = args.character.replace("'", "''")
    rows = sql(server, database, f"SELECT id, owner FROM character WHERE name = '{name}'")
    owners = {identity(row['owner']) for row in rows}
    if len(owners) != 1:
        raise SystemExit(f'{len(owners)} accounts have a character with this name; use --identity')
    return owners.pop(), f'the account of {args.character}'


def identity(value):
    while isinstance(value, (list, dict)):
        value = next(iter(value.values() if isinstance(value, dict) else value))
    return str(value).removeprefix('0x')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('action', choices=('list', 'give', 'take'))
    who = parser.add_mutually_exclusive_group()
    who.add_argument('--character', help='A character of the account')
    who.add_argument('--identity', help='The account itself, as 64 hexadecimal figures')
    parser.add_argument('--may', choices=('inspect', 'edit', 'design'))
    parser.add_argument('--days', type=float, help='Ends by itself after this many days')
    parser.add_argument('--apply', action='store_true', help='Really do it')
    parser.add_argument('--server', required=True, help='Explicit SpacetimeDB URL')
    parser.add_argument('--database', required=True, help='Explicit database name')
    parser.add_argument('--confirm-database', required=True, help='Repeat --database exactly')
    parser.add_argument('--operation-id', help='Reuse a prior ID to retry the same request safely')
    args = parser.parse_args(argv)
    if args.confirm_database != args.database:
        raise SystemExit('--confirm-database must repeat --database exactly')
    if args.action == 'list':
        rows = sql(args.server, args.database,
                   f"SELECT * FROM construction_grant WHERE workspace_id = '{WORKSPACE}'")
        for row in rows:
            state = 'taken away' if row['revoked'] else 'held'
            print(f"{identity(row['principal'])[:12]}…  {row['capability']}  {state}")
        print(f'{len(rows)} developer rights in {args.database}')
        return
    if not args.may or not (args.character or args.identity):
        raise SystemExit('Say who (--character or --identity) and what (--may)')
    if args.days is not None and args.days <= 0:
        raise SystemExit('--days must be above zero')
    principal, name = account(args.server, args.database, args)
    expires = FOREVER if args.days is None else int((time.time() + args.days * 86_400) * 1e6)
    operation = require_operation_id(args.operation_id or f'developer-{uuid.uuid4()}')
    until = '' if args.days is None else f' for {args.days:g} days'
    print(f'{args.action} developer.{args.may}: {name} ({principal[:12]}…){until} in {args.database}')
    if not args.apply:
        print('Nothing was changed. Add --apply to do it.')
        return
    call(args.server, args.database, 'operator_set_developer_grant', operation, principal,
         f'developer.{args.may}', expires, args.action == 'take')
    print(f'Done ({operation}).')


if __name__ == '__main__':
    main()
