"""Smoke commands must refuse the live port and live data directory before building or publishing (#457)."""
from http.server import BaseHTTPRequestHandler, HTTPServer
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import patch

import dev

VALID_ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0'


class SmokeLiveGuardTests(unittest.TestCase):
    def invoke(self, *arguments):
        with patch('sys.argv', ['dev.py', *arguments]):
            dev.main()

    def test_all_smoke_commands_refuse_live_port_before_build_or_publish(self):
        live_urls = (
            'http://127.0.0.1:3100',
            'http://localhost:3100',
            'http://127.0.0.2:3100',
            'http://[::1]:3100',
            'http://example.test:5883',
            'http://127.0.0.2:5883/extra',
        )
        commands = (
            ('smoke',),
            ('smoke-prepare',),
            ('smoke-update',),
            ('smoke-restart',),
            ('smoke-auth-admission',),
        )
        with patch.object(dev, 'run') as run, \
                patch.object(dev, 'cli') as cli, \
                patch.object(dev, 'publish') as publish, \
                patch.object(dev, 'database_up') as database_up, \
                patch('fresh_smoke.reserve') as reserve:
            for url in live_urls:
                for cmd in commands:
                    with self.subTest(url=url, cmd=cmd), patch.object(dev, 'DB_URL', url):
                        with self.assertRaises(RuntimeError):
                            self.invoke(*cmd)
        run.assert_not_called()
        cli.assert_not_called()
        publish.assert_not_called()
        database_up.assert_not_called()
        reserve.assert_not_called()

    def test_smoke_publish_and_cli_publish_refuse_live_port_before_typecheck_or_cli(self):
        smoke_db = dev.CFG['project']['database'] + '-smoke'
        with patch.object(dev, 'DB_URL', 'http://127.0.0.1:3100'), \
                patch.object(dev, 'run') as run, \
                patch.object(dev, 'cli') as cli:
            with self.assertRaises(RuntimeError):
                dev.publish(smoke_db, reset=True)
        run.assert_not_called()
        cli.assert_not_called()

        with patch.object(dev, 'run') as run:
            with self.assertRaises(RuntimeError):
                dev.cli('publish', smoke_db, '--server', 'http://127.0.0.1:3100', '--yes')
        run.assert_not_called()

    def test_smoke_guard_refuses_live_data_dir_and_live_backed_running_server(self):
        with TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            live_link = tmp_path / 'alias-live'
            live_link.symlink_to(dev.ROOT / '.spacetime-data')
            for bad_dir in (
                dev.ROOT / '.spacetime-data',
                dev.ROOT / '.spacetime-data' / 'sub',
                Path('/root/sidereal_spacetime/.spacetime-data'),
                live_link,
            ):
                with self.subTest(bad_dir=bad_dir):
                    with self.assertRaises(RuntimeError):
                        dev.require_isolated_smoke_target('http://127.0.0.2:5883', data_dir=bad_dir)

            # Even on a non-3100 port, refuse a running managed DB backed by the live data dir.
            fake_live_row = {
                'database': {
                    'pid': os.getpid(),
                    'start': 'live-start',
                    'command': [
                        'spacetime', 'start',
                        '--listen-addr', '127.0.0.2:5883',
                        '--data-dir', str(dev.ROOT / '.spacetime-data'),
                    ],
                }
            }
            with patch.object(dev, 'load', return_value=fake_live_row), \
                    patch.object(dev, 'alive', return_value=True):
                with self.assertRaises(RuntimeError):
                    dev.require_isolated_smoke_target('http://127.0.0.2:5883')

    def test_standin_server_receives_zero_requests_when_guarded_and_private_smoke_path_works(self):
        requests_seen = []

        class StandInHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                requests_seen.append((self.command, self.path))
                self.send_response(200)
                self.end_headers()

            def do_POST(self):
                requests_seen.append((self.command, self.path))
                self.send_response(200)
                self.end_headers()

            def log_message(self, format, *args):
                pass

        server = HTTPServer(('127.0.0.1', 0), StandInHandler)
        standin_port = server.server_address[1]
        self.assertNotEqual(standin_port, 3100)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            standin_url = f'http://127.0.0.1:{standin_port}'
            # 1) Stand-in acting as the live port: refused before any build, publish, or HTTP hit.
            with patch.object(dev, 'LIVE_SERVER_PORT', standin_port), \
                    patch.object(dev, 'DB_URL', standin_url), \
                    patch.object(dev, 'run') as run:
                with self.assertRaises(RuntimeError):
                    self.invoke('smoke')
            self.assertEqual(requests_seen, [])
            run.assert_not_called()

            # 2) Private smoke path (private_smoke.py pattern): non-live port + throw-away data dir succeeds.
            with TemporaryDirectory() as tmp:
                private_data = Path(tmp) / 'private-smoke-data'
                private_row = {
                    'database': {
                        'pid': os.getpid(),
                        'start': 'private-start',
                        'command': [
                            'spacetime', 'start',
                            '--listen-addr', f'127.0.0.1:{standin_port}',
                            '--data-dir', str(private_data),
                        ],
                    }
                }
                with patch.object(dev, 'DB_URL', standin_url), \
                        patch.object(dev, 'load', return_value=private_row), \
                        patch.object(dev, 'alive', return_value=True), \
                        patch.object(dev, 'ensure_local_cli_identity', return_value=VALID_ID), \
                        patch.object(dev, 'run') as run:
                    dev.require_isolated_smoke_target(standin_url, data_dir=private_data)
                    self.invoke('smoke')
                commands_run = [call.args[0] for call in run.call_args_list]
                self.assertEqual(len(commands_run), 3)
                self.assertEqual(commands_run[0][:3], ['npm', 'run', 'typecheck'])
                self.assertIn('publish', commands_run[1])
                self.assertIn(standin_url, commands_run[1])
                self.assertIn('scripts/smoke.ts', commands_run[2])
                self.assertEqual(run.call_args_list[2].kwargs['env']['SIDEREAL_SMOKE_URL'], standin_url)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == '__main__':
    unittest.main()
