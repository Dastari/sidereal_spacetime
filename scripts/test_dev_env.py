"""Typed persistent database environment provisioning and safety gates in dev.py."""
import base64
import contextlib
import io
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import dev

VALID_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0'
ALT_ID = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210'


def make_jwt(payload):
    header = base64.urlsafe_b64encode(b'{"typ":"JWT","alg":"ES256"}').decode().rstrip('=')
    body = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip('=')
    return f'{header}.{body}.sig'


class DevEnvironmentTests(unittest.TestCase):
    def invoke(self, *arguments):
        with patch('sys.argv', ['dev.py', *arguments]):
            dev.main()

    def test_validate_operator_identity_accepts_canonical_and_rejects_invalid(self):
        self.assertEqual(dev.validate_operator_identity(VALID_ID), VALID_ID)
        for bad in (
            None,
            123,
            '',
            ' ',
            ' ' + VALID_ID,
            VALID_ID + ' ',
            VALID_ID.upper(),
            '0x' + VALID_ID,
            VALID_ID[:-1],
            VALID_ID + '0',
            'g' * 64,
            '0' * 64,
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                dev.validate_operator_identity(bad)

    def test_cli_env_strips_stray_shell_vars_and_validates_explicit_overrides(self):
        with patch.dict(os.environ, {'SIDEREAL_OPERATOR_IDENTITY': VALID_ID, 'KEEP_ME': '1'}):
            sanitized = dev.cli_env()
            self.assertNotIn('SIDEREAL_OPERATOR_IDENTITY', sanitized)
            self.assertEqual(sanitized['KEEP_ME'], '1')

            overridden = dev.cli_env({'SIDEREAL_OPERATOR_IDENTITY': ALT_ID})
            self.assertEqual(overridden['SIDEREAL_OPERATOR_IDENTITY'], ALT_ID)

            with self.assertRaises(ValueError):
                dev.cli_env({'SIDEREAL_OPERATOR_IDENTITY': 'not-hex'})
            with self.assertRaises(ValueError):
                dev.cli_env({'UNKNOWN_KEY': 'x'})

    def test_shop_test_plan_reaches_smoke_databases_only(self):
        with patch.dict(os.environ, {'SIDEREAL_SHOP_TEST_PLAN': 'keystone'}), \
                patch.object(dev, 'ensure_local_cli_identity', return_value=VALID_ID):
            self.assertEqual(dev.smoke_env()['SIDEREAL_SHOP_TEST_PLAN'], 'keystone')
            self.assertNotIn('SIDEREAL_SHOP_TEST_PLAN', dev.cli_env())

    def test_read_cli_identity_parses_jwt_and_rejects_invalid_tokens(self):
        with TemporaryDirectory() as folder:
            tools = Path(folder)
            (tools / 'config').mkdir()
            cfg = tools / 'config/cli.toml'
            with patch.object(dev, 'TOOLS', tools):
                self.assertIsNone(dev.read_cli_identity())
                cfg.write_text('default_server = "local"\n')
                self.assertIsNone(dev.read_cli_identity())
                cfg.write_text(f'spacetimedb_token = "{make_jwt({"hex_identity": VALID_ID})}"\n')
                self.assertEqual(dev.read_cli_identity(), VALID_ID)
                cfg.write_text(f'spacetimedb_token = "{make_jwt({"hex_identity": "0" * 64})}"\n')
                self.assertIsNone(dev.read_cli_identity())
                cfg.write_text(f'spacetimedb_token = "{make_jwt({"hex_identity": VALID_ID.upper()})}"\n')
                self.assertIsNone(dev.read_cli_identity())
                cfg.write_text('spacetimedb_token = "not-a-jwt"\n')
                self.assertIsNone(dev.read_cli_identity())

    def test_ensure_local_cli_identity_provisions_once_when_unauthenticated(self):
        with patch.object(dev, 'read_cli_identity', side_effect=[None, VALID_ID]), \
                patch.object(dev, 'cli_login_identity', return_value=None), \
                patch.object(dev, 'run') as run:
            self.assertEqual(dev.ensure_local_cli_identity('http://127.0.0.1:3199'), VALID_ID)
        run.assert_called_once()
        self.assertEqual(run.call_args.args[0][-5:], ['list', '--server', 'http://127.0.0.1:3199', '--yes', '--no-config'])

        with patch.object(dev, 'read_cli_identity', return_value=None), \
                patch.object(dev, 'cli_login_identity', return_value=None), \
                patch.object(dev, 'run'):
            with self.assertRaises(RuntimeError):
                dev.ensure_local_cli_identity('http://127.0.0.1:3199')

    def test_live_publish_strips_shell_override_while_isolated_smoke_provisions_local_cli_identity(self):
        with patch.dict(os.environ, {'SIDEREAL_OPERATOR_IDENTITY': ALT_ID}), \
                patch.object(dev, 'run'), \
                patch.object(dev, 'cli') as cli, \
                patch.object(dev, 'ensure_local_cli_identity', return_value=VALID_ID) as ensure:
            dev.publish()
            ensure.assert_not_called()
            self.assertNotIn('SIDEREAL_OPERATOR_IDENTITY', cli.call_args.kwargs['env'])

            cli.reset_mock()
            dev.publish(dev.CFG['project']['database'] + '-review-check', reset=False)
            ensure.assert_not_called()
            self.assertNotIn('SIDEREAL_OPERATOR_IDENTITY', cli.call_args.kwargs['env'])

            cli.reset_mock()
            with patch.object(dev, 'DB_URL', 'http://127.0.0.2:5883'):
                dev.publish(dev.CFG['project']['database'] + '-smoke', reset=True)
                ensure.assert_called_once_with('http://127.0.0.2:5883')
                self.assertEqual(cli.call_args.kwargs['env']['SIDEREAL_OPERATOR_IDENTITY'], VALID_ID)

    def test_direct_cli_publish_sanitizes_non_smoke_and_provisions_isolated_smoke(self):
        with patch.dict(os.environ, {'SIDEREAL_OPERATOR_IDENTITY': ALT_ID}), \
                patch.object(dev, 'run') as run, \
                patch.object(dev, 'ensure_local_cli_identity', return_value=VALID_ID) as ensure:
            dev.cli('publish', dev.CFG['project']['database'], '--yes')
            ensure.assert_not_called()
            self.assertNotIn('SIDEREAL_OPERATOR_IDENTITY', run.call_args.kwargs['env'])

            run.reset_mock()
            with patch.object(dev, 'DB_URL', 'http://127.0.0.2:5883'):
                dev.cli('publish', dev.CFG['project']['database'] + '-prefab-r0001-smoke', '--yes')
                ensure.assert_called_once_with('http://127.0.0.2:5883')
                self.assertEqual(run.call_args.kwargs['env']['SIDEREAL_OPERATOR_IDENTITY'], VALID_ID)

    def test_env_list_and_env_set_cli_contracts_and_guards(self):
        with patch.object(dev, 'cli') as cli:
            self.invoke('env-list')
            cli.assert_called_once_with(
                'env', 'list', '--server', dev.DB_URL, '--yes', '--no-config', dev.CFG['project']['database']
            )

            cli.reset_mock()
            self.invoke('env-list', '--smoke-name', 'cfg-r001')
            cli.assert_called_once_with(
                'env', 'list', '--server', dev.DB_URL, '--yes', '--no-config',
                dev.CFG['project']['database'] + '-cfg-r001-smoke'
            )

            cli.reset_mock()
            self.invoke('env-set', '--smoke-name', 'cfg-r001', '--operator-identity', VALID_ID)
            self.assertEqual(
                cli.call_args.args,
                ('publish', dev.CFG['project']['database'] + '-cfg-r001-smoke',
                 '--server', dev.DB_URL, '--yes', '--no-config', '--env-only'),
            )
            self.assertEqual(cli.call_args.kwargs['env']['SIDEREAL_OPERATOR_IDENTITY'], VALID_ID)

            cli.reset_mock()
            self.invoke('env-set', '--review-name', 'safe', '--unset-operator-identity')
            self.assertEqual(
                cli.call_args.args,
                ('publish', dev.CFG['project']['database'] + '-review-safe',
                 '--server', dev.DB_URL, '--yes', '--no-config', '--env-only',
                 '--unset-env', 'SIDEREAL_OPERATOR_IDENTITY'),
            )
            self.assertNotIn('SIDEREAL_OPERATOR_IDENTITY', cli.call_args.kwargs['env'])

        with patch.object(dev, 'cli') as cli, patch.object(dev, 'publish') as publish, contextlib.redirect_stderr(io.StringIO()):
            bad_invocations = [
                ('env-set', '--operator-identity', VALID_ID),  # never defaults to live
                ('env-set', '--database', 'custom-db'),  # missing action
                ('env-set', '--database', 'custom-db', '--operator-identity', VALID_ID, '--unset-operator-identity'),
                ('env-set', '--database', 'custom-db', '--operator-identity', 'bad'),
                ('env-set', '--database', '../escape', '--operator-identity', VALID_ID),
                ('env-set', '--smoke-name', 'a', '--review-name', 'b', '--operator-identity', VALID_ID),
                ('env-list', '--smoke-name', 'a', '--database', 'b'),
                ('publish', '--operator-identity', VALID_ID),
                ('publish', '--unset-operator-identity'),
                ('publish', '--database', 'other'),
                ('smoke', '--operator-identity', VALID_ID),
            ]
            for args in bad_invocations:
                with self.subTest(args=args), self.assertRaises(SystemExit):
                    self.invoke(*args)
        cli.assert_not_called()
        publish.assert_not_called()

    def capacity(self, *args):
        self.invoke('smoke', '--capacity', '--fresh-smoke', '--smoke-name', 'load', '--clients', '50', *args)

    def test_capacity_refuses_protected_ports_before_startup(self):
        with patch('smoke_groups.private_smoke_server') as server, patch.object(dev, 'down') as down, \
                patch.object(dev, 'LIVE_SERVER_PORT', 54321):
            for port in ('3100', '3200', '54321'):
                with self.subTest(port=port), self.assertRaises((ValueError, RuntimeError)):
                    self.capacity('--private-server', '--private-port', port)
        server.assert_not_called()
        down.assert_not_called()

    def test_capacity_owns_only_its_private_server_even_on_failure(self):
        url = dev.DB_URL
        config = dev.CFG['server'].copy()
        for flags in ((), ('--private-server', '--private-port', '54001')):
            with self.subTest(flags=flags), patch.object(dev, 'load', return_value={}), \
                    patch('smoke_groups.pick_private_port', return_value=54001), \
                    patch('smoke_groups.private_smoke_server') as server, \
                    patch('fresh_smoke.reserve', side_effect=RuntimeError('allocation failed')) as reserve, \
                    patch.object(dev, 'down') as down, patch.object(dev, 'database_up') as up:
                server.return_value.__enter__.return_value = 'http://127.0.0.1:54001'
                with self.assertRaisesRegex(RuntimeError, 'allocation failed'):
                    self.capacity(*flags)
                target, label = reserve.call_args.args
                self.assertEqual(label, 'load')
                self.assertEqual(target.DB_URL, 'http://127.0.0.1:54001')
                self.assertEqual(target.CFG['server'], {'host': '127.0.0.1', 'port': 54001})
                self.assertEqual(dev.DB_URL, url)
                self.assertEqual(dev.CFG['server'], config)
                server.return_value.__exit__.assert_called_once()
                up.assert_not_called()
                down.assert_not_called()

    def test_capacity_snapshot_uses_current_starter_and_unchanged_passenger_rules(self):
        import capacity_smoke_module as capacity
        import fresh_smoke
        with TemporaryDirectory() as temporary, patch.object(dev, 'STATE', Path(temporary)), \
                patch.object(dev, 'DB_URL', 'http://127.0.0.1:54001'), \
                patch.dict(dev.CFG, server={'host': '127.0.0.1', 'port': 54001}):
            fixture = fresh_smoke.reserve(dev, 'load', exists=lambda *_: False)
            stage = capacity.stage_module(dev, fixture['database'], fixture['evidenceDirectory'])
            rules = 'packages/world/src/ship-feature-qualification.ts'
            self.assertEqual((stage / rules).read_bytes(), (dev.ROOT / rules).read_bytes())
            for asset in capacity.ASSETS:
                self.assertEqual((stage / asset).read_bytes(), (dev.ROOT / asset).read_bytes())
            pins = (stage / 'packages/world/src/prefab-ship-pins.ts').read_text()
            starter = pins.split('export const FED_WREN_PLAN_PIN:')[1].split('};')[0]
            self.assertIn(capacity.WREN_SHA256, starter)
            self.assertIn('fed.s.wren-plan', starter)
            self.assertIn('fed.s.wren-plan', capacity.ADDON)

    def test_smoke_schema_markers_match_real_world_index_with_typed_env(self):
        import capacity_smoke_module
        import prefab_smoke_module

        source = (dev.ROOT / 'packages/world/src/index.ts').read_text()
        self.assertEqual(len(list(capacity_smoke_module.SCHEMA_MARKER.finditer(source))), 1)
        self.assertEqual(len(list(prefab_smoke_module.SCHEMA_MARKER.finditer(source))), 1)
        integrated = capacity_smoke_module.integrate_index(source)
        self.assertIn('capacityHost, capacityMember,', integrated)
        self.assertIn('[OPERATOR_IDENTITY_ENV_KEY]: t.option(t.string())', integrated)


if __name__ == '__main__':
    unittest.main()
