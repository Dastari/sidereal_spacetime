"""Operator CLI tests use no running database and never invoke live reducers."""
import unittest
from types import SimpleNamespace
from unittest.mock import patch
import ship_replace as tool

class ReplacementToolTests(unittest.TestCase):
    def args(self, **over):
        return SimpleNamespace(server='http://127.0.0.1:3391',database='isolated-review',
                               confirm_database='isolated-review',discard_ship_storage=True,
                               from_dry_run='replace-dry-0001',backup='/private/backup.json',
                               operation_id='replace-apply-0001',**over)
    def request(self):
        return dict(characterId='actor',shipId='ship',expectedSourceBlueprintSha256='source',
                    expectedInstanceRevision={'$bigint':'5'},targetPrefabId='fed.m.wayfarer',
                    expectedTargetCatalogRevision='ship-components-v1@4',
                    expectedTargetBlueprintSha256='target',discardShipStorage=True)
    def backup(self):
        return {'server':'http://127.0.0.1:3391','tables':{'construction_instance':[dict(id='ship',blueprint_sha_256='source',revision=5)],
                          'character':[dict(id='actor',ship_id='ship')],
                          'game_ship_access':[dict(ship_id='ship',character_id='actor')]}}
    def test_apply_uses_pinned_dry_run_not_newly_resolved_state(self):
        with patch.object(tool,'ledger',return_value={'kind':'replace-prefab-dry-run','request':self.request()}), patch.object(tool,'load_backup',return_value=self.backup()), patch.object(tool,'invoke',return_value={'ok':True}) as invoke:
            self.assertEqual(tool.apply(self.args()),{'ok':True})
            self.assertEqual(invoke.call_args.args[1]['expectedInstanceRevision'],5)
            self.assertEqual(invoke.call_args.args[1]['shipId'],'ship')
            self.assertFalse(invoke.call_args.args[2])
    def test_database_confirmation_and_loss_flag_are_required_before_mutation(self):
        for attr,value in [('confirm_database','other'),('discard_ship_storage',False)]:
            args=self.args();setattr(args,attr,value)
            with patch.object(tool,'invoke') as invoke:
                with self.assertRaises(RuntimeError):tool.apply(args)
                invoke.assert_not_called()
    def test_backup_must_match_exact_source_revision(self):
        backup=self.backup();backup['tables']['construction_instance'][0]['revision']=6
        with patch.object(tool,'ledger',return_value={'kind':'replace-prefab-dry-run','request':self.request()}), patch.object(tool,'load_backup',return_value=backup), patch.object(tool,'invoke') as invoke:
            with self.assertRaisesRegex(RuntimeError,'pinned source'):tool.apply(self.args())
            invoke.assert_not_called()
    def test_a_parked_ship_needs_its_owner_in_the_backup_not_the_owner_aboard(self):
        for owner,ok in [('actor',True),('other',False)]:
            backup=self.backup();backup['tables']['character'][0]['ship_id']='elsewhere'
            backup['tables']['game_ship_access'][0]['character_id']=owner
            with patch.object(tool,'ledger',return_value={'kind':'replace-prefab-dry-run','request':self.request()}), patch.object(tool,'load_backup',return_value=backup), patch.object(tool,'invoke') as invoke:
                if ok: tool.apply(self.args());invoke.assert_called_once()
                else:
                    with self.assertRaisesRegex(RuntimeError,'pinned source'):tool.apply(self.args())
                    invoke.assert_not_called()
    def test_plan_takes_the_named_parked_ship(self):
        args=SimpleNamespace(server='s',database='d',character_id='actor',target_prefab_id='x',ship_id='parked')
        def sql(_s,_d,query):
            if 'FROM character' in query: return [dict(id='actor',ship_id='ship',connected=True)]
            self.assertIn("'parked'",query); return [dict(blueprint_sha_256='b',revision=1)]
        pin=dict(prefabId='x',catalogRevision='c',blueprintSha256='t')
        with patch.object(tool,'sql',side_effect=sql),patch.object(tool,'target_pin',return_value=(pin,None)):
            self.assertEqual(tool.plan(args)['shipId'],'parked')
    def test_foreign_operation_kind_and_unapproved_loss_are_refused(self):
        for prior in [{'kind':'upgrade-prefab-dry-run','request':self.request()}, {'kind':'replace-prefab-dry-run','request':{**self.request(),'discardShipStorage':False}}]:
            with patch.object(tool,'ledger',return_value=prior),patch.object(tool,'invoke') as invoke:
                with self.assertRaises(RuntimeError):tool.apply(self.args())
                invoke.assert_not_called()
    def _verify_tables(self):
        tables = {name: [] for name in tool.WIPED_SHIP_TABLES}
        for name in (
            'character', 'character_appearance', 'identity_link', 'personal_starter_receipt',
            'inventory_container', 'inventory_item', 'inventory_container_scope',
            'inventory_item_membership', 'inventory_hotbar', 'storage_binding',
            'weapon_energy', 'inventory_item_pin', 'inventory_state',
        ):
            tables[name] = []
        tables['character'] = [dict(id='actor', owner='owner-1', name='Pilot', ship_id='ship')]
        tables['game_ship_access'] = [dict(ship_id='ship', character_id='actor')]
        tables['construction_instance'] = [
            dict(id='ship', blueprint_sha_256='source', revision=5),
            dict(id='other-ship', blueprint_sha_256='other', revision=1),
        ]
        tables['ship_fuel_meter'] = [dict(id=2, remaining_tenths=500, capacity_l=100.0)]
        tables['ship_plumes'] = [dict(id=2, percent=[0, 0], redline=False)]
        tables['ship_burner_meter'] = [dict(id=2, flags=0, heat_pct=0)]
        tables['ship_run'] = [dict(id=2, burn_tick=10, energy_j=100.0, generation_w=50.0, demand_w=20.0, heat=0.0, fuel_l=[50.0], burns=[])]
        return tables
    def test_verify_allows_live_flight_meters_to_move_while_guarding_other_tables(self):
        before = self._verify_tables()
        after = {k: [dict(r) for r in v] for k, v in before.items()}
        after['construction_instance'][0] = dict(id='ship', blueprint_sha_256='target', revision=6)
        # Another flying ship updates its live fuel meter, plumes, burner meter and compact run row.
        after['ship_fuel_meter'] = [dict(id=2, remaining_tenths=485, capacity_l=100.0)]
        after['ship_plumes'] = [dict(id=2, percent=[80, 80], redline=True)]
        after['ship_burner_meter'] = [dict(id=2, flags=3, heat_pct=25)]
        after['ship_run'] = [dict(id=2, burn_tick=25, energy_j=95.0, generation_w=50.0, demand_w=40.0, heat=0.25, fuel_l=[48.5], burns=[12.0])]
        backup = {'server': 'http://127.0.0.1:3391', 'mapFingerprint': {'world_system': 'fp'}, 'tables': before}
        applied = {
            'kind': 'replace-prefab',
            'summary': dict(shipId='ship', characterId='actor', targetBlueprintSha256='target', targetInstanceRevision=6),
        }
        with patch.object(tool, 'load_backup', return_value=backup), \
             patch.object(tool, 'ledger', return_value=applied), \
             patch.object(tool, 'table', side_effect=lambda _s, _d, name: after[name]), \
             patch.object(tool, 'map_fingerprint', return_value={'world_system': 'fp'}):
            result = tool.verify(self.args())
            self.assertTrue(result['verified'])
            self.assertEqual(result['issues'], [])

            # Mutating an unrelated static ship table must still fail verification.
            after['construction_instance'][1]['revision'] = 2
            with self.assertRaisesRegex(RuntimeError, 'construction_instance unrelated rows changed'):
                tool.verify(self.args())

if __name__=='__main__':unittest.main()
