import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import ship_upgrade
import ship_wipe


class ChosenUpgradePlanTests(unittest.TestCase):
    def test_other_ship_solver_clocks_are_table_specific(self):
        clocks = ship_upgrade.SOLVER_CLOCKS
        for table, clock in [('ship_power_installation', 'last_solved_tick'),
                             ('ship_power_state', 'solved_micros'),
                             ('prefab_compartment_atmosphere', 'updated_micros')]:
            self.assertEqual(clocks[table], {clock})
        self.assertNotIn('ship_power_device', clocks)

    def test_a_store_of_the_new_plan_is_expected(self):
        def tables(stores, fitted):
            return {'inventory_container': [{'id': i, 'ship_id': ship, 'name': name} for i, ship, name in stores],
                    'instance_inventory_binding': [{'container_id': i, 'instance_id': 'mine'} for i in fitted]}
        before = tables([('locker', 'mine', 'Gear locker')], ['locker'])
        after = tables([('locker', 'mine', 'Gear locker'), ('cold', 'mine', 'Cold store'),
                        ('loose', 'mine', 'Medium crate'), ('theirs', 'other', 'Cold store')], ['locker', 'cold'])
        self.assertEqual(ship_upgrade.new_stores(before, after, 'mine'), {'cold': 'Cold store'})

    def test_a_failed_check_names_who_else_was_online(self):
        def tables(*online):
            return {'character': [{'id': i, 'name': i.title(), 'connected': i in online} for i in ('ada', 'ben', 'cy')]}
        said = ship_upgrade.played_meanwhile
        self.assertEqual(said(tables('ada'), tables('ada'), {'ada'}), '')
        self.assertIn('(Ben, Cy)', said(tables('ben'), tables('ada', 'cy'), {'ada'}))

    def args(self):
        return SimpleNamespace(
            server='http://fixture.invalid', database='fixture', operation_id='upgrade-apply-0001',
            ship_id='fixture-ship', character_id=None, target_prefab_id='fed.m.wayfarer',
            from_dry_run='upgrade-plan-0001', confirm_database='fixture', backup=None,
            owner_waived_backup=True,
        )

    def plan(self, **summary):
        return {
            'kind': 'upgrade-prefab-dry-run',
            'request': {
                'shipId': 'fixture-ship', 'expectedSourceBlueprintSha256': 'source-pin',
                'expectedInstanceRevision': '6', 'targetPrefabId': 'fed.m.wayfarer',
                'expectedTargetBlueprintSha256': 'target-pin',
            },
            'summary': {'shipId': 'fixture-ship', 'refusals': [], **summary},
        }

    def test_dry_run_sends_no_apply_plan_association(self):
        args = self.args()
        with patch.object(ship_upgrade, 'expectations', return_value=(
            'fixture-ship', 'source-pin', 6, {'blueprintSha256': 'target-pin'},
        )), patch.object(ship_upgrade, 'call') as call, patch.object(
            ship_upgrade, 'ledger', return_value=self.plan(),
        ), patch('builtins.print'):
            ship_upgrade.dry_run(args)
        self.assertEqual(call.call_args.args, (
            args.server, args.database, 'operator_upgrade_prefab_ship', args.operation_id,
            True, 'fixture-ship', 'source-pin', 6, 'fed.m.wayfarer', 'target-pin', None,
        ))

    def test_apply_passes_exact_chosen_clean_plan_with_owner_waiver(self):
        args = self.args()
        with patch.object(ship_upgrade, 'ledger', side_effect=[self.plan(), {'kind': 'upgrade-prefab'}]) as ledger, \
                patch.object(ship_upgrade, 'call') as call, patch.object(ship_upgrade, 'load_backup') as load, \
                patch('builtins.print'):
            ship_upgrade.apply(args)
        self.assertEqual(ledger.call_args_list[0].args, (args.server, args.database, args.from_dry_run))
        self.assertEqual(call.call_args.args, (
            args.server, args.database, 'operator_upgrade_prefab_ship', args.operation_id,
            False, 'fixture-ship', 'source-pin', 6, 'fed.m.wayfarer', 'target-pin', {'some': args.from_dry_run},
        ))
        load.assert_not_called()

    def test_chosen_plan_reaches_cli_as_tagged_some_json(self):
        args = self.args()
        with patch.object(ship_upgrade, 'ledger', side_effect=[self.plan(), {'kind': 'upgrade-prefab'}]), \
                patch.object(ship_wipe, 'cli') as cli, patch('builtins.print'):
            ship_upgrade.apply(args)
        command = cli.call_args.args[0]
        self.assertEqual(command[:7], [
            'call', '--server', args.server, '--yes', '--no-config', args.database,
            'operator_upgrade_prefab_ship',
        ])
        self.assertEqual(json.loads(command[-1]), {'some': args.from_dry_run})

    def test_refused_plan_never_calls_apply(self):
        with patch.object(ship_upgrade, 'ledger', return_value=self.plan(refusals=['blocked furniture'])), \
                patch.object(ship_upgrade, 'call') as call:
            with self.assertRaises(SystemExit):
                ship_upgrade.apply(self.args())
        call.assert_not_called()

    def upgrade(self, sha, confirm=None):
        """The reducer calls (dry or not) that `upgrade` makes for a ship with this blueprint."""
        known = {'registered': [{'prefabId': 'p', 'blueprintSha256': 'new'}], 'repair': {'blueprintSha256': 'bay'},
                 'sources': [{'prefabId': 'p', 'blueprintSha256': 'old'}]}
        rows = {'ship ': [{'id': 'ship-0001', 'name': 'Ship'}], 'ship_build': [{'blueprint_sha_256': 'own'}],
                'game_ship_access': [{'ship_id': 'ship-0001', 'character_id': 'c'}],
                'construction_instance': [{'id': 'ship-0001', 'blueprint_sha_256': sha, 'revision': 1,
                                           'document_json': '{"prefab":{"id":"p","revision":1}}'}]}
        args = SimpleNamespace(server='s', database='fixture', ship_id='ship-0001', confirm_database=confirm)
        with patch.object(ship_upgrade, 'pins', return_value=known), \
                patch.object(ship_upgrade, 'sql', side_effect=lambda _s, _d, q: next(
                    v for k, v in rows.items() if f'FROM {k}' in f'{q} ')), \
                patch.object(ship_upgrade, 'ledger', return_value=self.plan()), \
                patch.object(ship_upgrade, 'account_text', return_value=''), \
                patch.object(ship_upgrade, 'export', return_value={'backup': 'b'}) as export, \
                patch.object(ship_upgrade, 'verify') as verify, \
                patch.object(ship_upgrade, 'call') as call, patch('builtins.print'):
            try:
                ship_upgrade.upgrade(args)
            except SystemExit:
                return 'refused', call.call_count
        return [c.args[4] for c in call.call_args_list], export.called and verify.called

    def test_upgrade_in_one_line(self):
        self.assertEqual(self.upgrade('old'), ([True], False))
        self.assertEqual(self.upgrade('old', 'fixture'), ([True, False], True))
        self.assertEqual(self.upgrade('old', 'other'), ('refused', 0))
        self.assertEqual(self.upgrade('new', 'fixture'), ([], False))
        self.assertEqual(self.upgrade('own', 'fixture'), ('refused', 0))


if __name__ == '__main__':
    unittest.main()
