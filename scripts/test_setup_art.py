"""Focused tests for art tooling lock consistency and non-destructive setup."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

SCRIPTS_DIR = Path(__file__).resolve().parent
ROOT = SCRIPTS_DIR.parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import setup_art  # noqa: E402


class SetupArtTests(unittest.TestCase):
    def test_art_lock_matches_art_library_requirements(self):
        setup_art.verify_lock_consistency(setup_art.DEFAULT_LOCK, setup_art.ART_REQUIREMENTS)
        lock_pins = setup_art.parse_pinned_requirements(setup_art.DEFAULT_LOCK)
        art_pins = setup_art.parse_pinned_requirements(setup_art.ART_REQUIREMENTS)
        self.assertEqual(art_pins.get('pillow'), '13.0.0')
        self.assertEqual(lock_pins.get('pillow'), art_pins['pillow'])

    def test_art_lock_preserves_provenance_blender_mcp_revision(self):
        provenance = json.loads(
            (ROOT / 'assets/source/legacy_art_tools/provenance.json').read_text(encoding='utf-8')
        )['blender_mcp']
        expected_archive = f"{provenance['repository']}/archive/{provenance['revision']}.zip#sha256="
        lock_lines = setup_art.DEFAULT_LOCK.read_text(encoding='utf-8').splitlines()
        blender_lines = [line for line in lock_lines if line.startswith('blender-mcp @ ')]
        self.assertEqual(len(blender_lines), 1)
        self.assertIn(expected_archive, blender_lines[0])
        self.assertIn(expected_archive, setup_art.BLENDER_MCP_SOURCE)

    def test_verify_lock_consistency_rejects_omitted_or_mismatched_pin(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            art_req = root / 'requirements.txt'
            art_req.write_text('Pillow==13.0.0\n', encoding='utf-8')

            missing_lock = root / 'missing.lock'
            missing_lock.write_text('mcp==1.30.0\n', encoding='utf-8')
            with self.assertRaises(ValueError):
                setup_art.verify_lock_consistency(missing_lock, art_req)

            stale_lock = root / 'stale.lock'
            stale_lock.write_text('mcp==1.30.0\npillow==12.3.0\n', encoding='utf-8')
            with self.assertRaises(ValueError):
                setup_art.verify_lock_consistency(stale_lock, art_req)

    def test_build_install_args_includes_art_requirements_with_and_without_lock(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            art_req = root / 'requirements.txt'
            art_req.write_text('Pillow==13.0.0\n', encoding='utf-8')
            lock = root / 'art.lock'

            fresh_args = setup_art.build_install_args(lock, art_req)
            self.assertEqual(fresh_args, [setup_art.BLENDER_MCP_SOURCE, '-r', str(art_req)])

            lock.write_text('pillow==13.0.0\n', encoding='utf-8')
            locked_args = setup_art.build_install_args(lock, art_req)
            self.assertEqual(locked_args, ['-r', str(lock), '-r', str(art_req)])

    def test_main_is_non_destructive_for_existing_lock_and_runs_pip_check(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / 'venv'
            art_req = root / 'requirements.txt'
            art_req.write_text('Pillow==13.0.0\n', encoding='utf-8')
            lock = root / 'art.lock'
            original_lock = 'mcp==1.30.0\npillow==13.0.0\n'
            lock.write_text(original_lock, encoding='utf-8')

            with (
                mock.patch.object(setup_art.venv.EnvBuilder, 'create') as create_mock,
                mock.patch.object(setup_art.subprocess, 'run') as run_mock,
                mock.patch.object(setup_art.subprocess, 'check_output') as freeze_mock,
            ):
                rc = setup_art.main([
                    '--target', str(target),
                    '--lock', str(lock),
                    '--art-requirements', str(art_req),
                ])

            self.assertEqual(rc, 0)
            create_mock.assert_called_once_with(target)
            python = str(target / 'bin/python')
            self.assertEqual(
                run_mock.call_args_list,
                [
                    mock.call(
                        [python, '-m', 'pip', 'install', '--disable-pip-version-check',
                         '-r', str(lock), '-r', str(art_req)],
                        check=True,
                    ),
                    mock.call([python, '-m', 'pip', 'check'], check=True),
                ],
            )
            freeze_mock.assert_not_called()
            self.assertEqual(lock.read_text(encoding='utf-8'), original_lock)


if __name__ == '__main__':
    unittest.main()
