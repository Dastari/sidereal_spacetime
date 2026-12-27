"""Unit tests for grouped/parallel smoke orchestration and port-3100 guards (#970)."""
import json
import sys
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import smoke_groups as sg


class SmokeGroupsTests(unittest.TestCase):
    def test_parse_groups_and_database_names(self):
        self.assertEqual(sg.parse_groups(None), ['ships', 'inventory', 'combat', 'station', 'yard'])
        self.assertEqual(sg.parse_groups('all'), ['ships', 'inventory', 'combat', 'station', 'yard'])
        self.assertEqual(sg.parse_groups('combat,station,combat'), ['combat', 'station'])
        with self.assertRaises(ValueError):
            sg.parse_groups('unknown')
        self.assertEqual(
            sg.group_database_name('sidereal-spacetime-dev', 'combat'),
            'sidereal-spacetime-dev-combat-smoke',
        )
        self.assertEqual(
            sg.group_database_name('sidereal-spacetime-dev', 'station', 'r37'),
            'sidereal-spacetime-dev-r37-station-smoke',
        )

    def test_refuses_live_ports_3100_and_3200(self):
        for port in (3100, 3200):
            with self.assertRaises(RuntimeError):
                sg.refuse_live_port(f'http://127.0.0.1:{port}')
            with self.assertRaises(ValueError):
                sg.pick_private_port(requested=port)
        port = sg.pick_private_port()
        self.assertNotIn(port, (3100, 3200))
        self.assertGreaterEqual(port, 1024)

    def test_private_data_root_outside_repo_and_wait_ping_checks_early_exit(self):
        with TemporaryDirectory() as tmp:
            with patch.dict('os.environ', {'SIDEREAL_SCRATCH': tmp}):
                self.assertEqual(sg._private_data_root(), Path(tmp))
            log_path = Path(tmp) / 'spacetimedb.log'
            log_path.write_text('bind failed: address in use\n')
            dead_proc = SimpleNamespace(poll=lambda: 1, returncode=1)
            with self.assertRaises(RuntimeError) as ctx:
                sg._wait_private_ping('http://127.0.0.2:49999', dead_proc, log_path, timeout_s=1)
            self.assertIn('exited early', str(ctx.exception))
            self.assertIn('bind failed', str(ctx.exception))

    def test_a_group_that_hangs_is_ended_and_names_its_last_step(self):
        # The child of the child holds the output open, as node does under tsx.
        code = (
            "import subprocess, sys; print('[smoke:combat] START station-watch', flush=True); "
            "subprocess.run([sys.executable, '-c', 'import time; time.sleep(60)'])"
        )
        started = time.monotonic()
        done = sg._run_limited([sys.executable, '-c', code], None, None, 2)
        self.assertLess(time.monotonic() - started, 20)
        self.assertEqual(done.returncode, 124)
        self.assertIn('START station-watch', done.stdout)
        self.assertIn('last step: [smoke:combat] START station-watch', done.stderr.splitlines()[-1])
        ended = sg._run_limited([sys.executable, '-c', "print('ok')"], None, None, 20)
        self.assertEqual((ended.returncode, ended.stdout), (0, 'ok\n'))

    def test_parallel_run_continues_after_fault_and_collects_all_faults(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            evidence = root / 'evidence'
            evidence.mkdir()
            dev_stub = SimpleNamespace(
                ROOT=root,
                CFG={'project': {'database': 'sidereal-test'}},
                OPERATOR_IDENTITY_ENV_KEY='SIDEREAL_OPERATOR_IDENTITY',
                SHOP_TEST_PLAN_ENV_KEY='SIDEREAL_SHOP_TEST_PLAN',
                require_development=Mock(),
                run=Mock(),
                cli=Mock(),
                ensure_local_cli_identity=Mock(return_value='a' * 64),
                cli_env=lambda env: dict(env),
            )
            executed = []

            def fake_group(command, cwd, env, limit_s):
                group = command[-1]
                executed.append((group, env['SIDEREAL_SMOKE_DATABASE'], env['SIDEREAL_SMOKE_URL']))
                if group == 'combat':
                    (evidence / 'smoke-results-combat.json').write_text(
                        json.dumps({'faults': [{'name': 'arena-and-armoury', 'error': 'drone missed'}]})
                    )
                    return SimpleNamespace(returncode=1, stdout='[smoke:combat] FAIL arena-and-armoury', stderr='')
                if group == 'station':
                    (evidence / 'smoke-results-station.json').write_text(
                        json.dumps({'faults': [{'name': 'station-cargo', 'error': 'bay jam'}]})
                    )
                    return SimpleNamespace(returncode=1, stdout='[smoke:station] FAIL station-cargo', stderr='')
                (evidence / f'smoke-results-{group}.json').write_text(json.dumps({'faults': []}))
                return SimpleNamespace(returncode=0, stdout=f'[smoke:{group}] PASS', stderr='')

            with patch.object(sg, '_run_limited', side_effect=fake_group):
                with self.assertRaises(RuntimeError) as ctx:
                    sg.run_smoke_groups(
                        dev_stub,
                        ['ships', 'combat', 'station'],
                        url='http://127.0.0.2:5883',
                        parallel=True,
                        evidence=evidence,
                    )

            self.assertIn('2 fault(s) across 2 group(s)', str(ctx.exception))
            self.assertEqual(
                {g for g, _db, _url in executed},
                {'ships', 'combat', 'station'},
            )
            self.assertEqual(
                {db for _g, db, _url in executed},
                {
                    'sidereal-test-ships-smoke',
                    'sidereal-test-combat-smoke',
                    'sidereal-test-station-smoke',
                },
            )
            # Typecheck ran once even across 3 groups; each group got its own publish call.
            dev_stub.run.assert_called_once_with(['npm', 'run', 'typecheck', '--workspace', '@sidereal/world'])
            self.assertEqual(dev_stub.cli.call_count, 3)

            # With a built world, as in a release, nothing is built again.
            dev_stub.run.reset_mock()
            dev_stub.cli.reset_mock()
            with patch.object(sg, '_run_limited', side_effect=fake_group):
                sg.run_smoke_groups(dev_stub, ['ships'], url='http://127.0.0.2:5883', evidence=evidence, module='world.js')
            dev_stub.run.assert_not_called()
            published = dev_stub.cli.call_args.args
            self.assertEqual(published[published.index('--js-path') + 1], 'world.js')
            self.assertNotIn('--module-path', published)


if __name__ == '__main__':
    unittest.main()
