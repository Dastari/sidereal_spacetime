from pathlib import Path
import tempfile
import unittest
import json
import subprocess
from types import SimpleNamespace
from unittest.mock import patch
from public_client import command, source_file, source_words, validate_build


class PublicBuildTests(unittest.TestCase):
    def test_private_documents_reject_even_with_valid_index(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'index.html').write_text('game')
            (root / 'docs').mkdir()
            with self.assertRaisesRegex(RuntimeError, 'internal'):
                validate_build(root)

    def test_digest_detects_changed_runtime_bytes(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            page = root / 'index.html'
            page.write_text('first')
            first = validate_build(root)
            self.assertEqual(first, validate_build(root))
            page.write_text('second')
            self.assertNotEqual(first, validate_build(root))

    def test_links_cannot_escape_release(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'index.html').write_text('game')
            (root / 'outside').symlink_to('/etc')
            with self.assertRaisesRegex(RuntimeError, 'symlink'):
                validate_build(root)

    def test_stage_does_not_stop_or_replace_live_client(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'apps/client/dist').mkdir(parents=True)
            (root / 'apps/client/dist/index.html').write_text('candidate')
            calls = []
            lifecycle = SimpleNamespace(run=lambda _: calls.append('build'),
                down=lambda _: calls.append('stop'))
            cfg = {'public_client': {}, 'auth': {'client_origin': 'https://example.test'}}
            with patch('public_client.ROOT', root):
                command('stage', cfg, lifecycle)
            self.assertEqual(calls, ['build'])
            self.assertTrue((root / '.runtime/public-client/staged.json').is_file())
            self.assertFalse((root / '.runtime/public-client/current').exists())

    def test_tampered_stage_rejected_before_stopping_live_client(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'apps/client/dist').mkdir(parents=True)
            (root / 'apps/client/dist/index.html').write_text('candidate')
            calls = []
            lifecycle = SimpleNamespace(run=lambda _: None, down=lambda _: calls.append('stop'))
            cfg = {'public_client': {}, 'auth': {'client_origin': 'https://example.test'}}
            with patch('public_client.ROOT', root):
                command('stage', cfg, lifecycle)
                page = next((root / '.runtime/public-client/releases').glob('*/index.html'))
                page.write_text('tampered')
                with self.assertRaisesRegex(RuntimeError, 'verification'):
                    command('activate', cfg, lifecycle)
            self.assertEqual(calls, [])


class PrebuiltClientTests(unittest.TestCase):
    def test_expected_release_guards_reject_concurrent_change_before_stop(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            home = root / '.runtime/public-client'
            live = home / 'releases/live'
            staged = home / 'releases/staged'
            for path, content in [(live, 'old'), (staged, 'reviewed')]:
                path.mkdir(parents=True)
                (path / 'index.html').write_text(content)
            live_digest, staged_digest = validate_build(live), validate_build(staged)
            (home / 'current').symlink_to(live, target_is_directory=True)
            live_record = {'sha256': live_digest, 'release': str(live)}
            staged_record = {'sha256': staged_digest, 'release': str(staged)}
            (home / 'release.json').write_text(json.dumps(live_record))
            (home / 'staged.json').write_text(json.dumps(staged_record))
            calls = []
            lifecycle = SimpleNamespace(down=lambda _: calls.append('stop'))
            cfg = {'public_client': {}}
            with patch('public_client.ROOT', root):
                for expected_live, expected_staged in [('changed', staged_digest), (live_digest, 'changed')]:
                    with self.assertRaisesRegex(RuntimeError, 'changed since review'):
                        command('activate', cfg, lifecycle, expected_live_sha256=expected_live, expected_staged_sha256=expected_staged)
                (live / 'index.html').write_text('unexpected edit')
                with self.assertRaisesRegex(RuntimeError, 'differs from expected'):
                    command('activate', cfg, lifecycle, expected_live_sha256=live_digest, expected_staged_sha256=staged_digest)
            self.assertEqual(calls, [])
            self.assertEqual((home / 'current').resolve(), live)
            self.assertEqual(json.loads((home / 'release.json').read_text()), live_record)
            # A matching review promotes exactly its staged artifact after the
            # mismatch cases left the previous release and service untouched.
            (live / 'index.html').write_text('old')
            lifecycle.load = lambda: {'public-client': {}}
            lifecycle.alive = lambda _: True
            lifecycle.port_free = lambda *_: None
            lifecycle.launch = lambda *_: calls.append('launch')
            lifecycle.ready = lambda *_: None
            cfg = {'public_client': {'host': '127.0.0.1', 'port': 9999}, 'auth': {'client_origin': 'https://example.test'}}
            with patch('public_client.ROOT', root):
                command('activate', cfg, lifecycle, expected_live_sha256=live_digest, expected_staged_sha256=staged_digest)
            self.assertEqual(calls, ['stop', 'launch'])
            self.assertEqual((home / 'current').resolve(), staged)
            self.assertEqual(json.loads((home / 'release.json').read_text()), {**staged_record, 'earlier': [live_record]})

    def test_exact_prebuilt_stage_never_builds_or_stops_and_rejects_tampering(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / 'isolated/dist'
            source.mkdir(parents=True)
            (source / 'index.html').write_text('pinned isolated client')
            digest = validate_build(source)
            calls = []
            lifecycle = SimpleNamespace(run=lambda _: calls.append('build'), down=lambda _: calls.append('stop'))
            cfg = {'public_client': {}, 'auth': {'client_origin': 'https://example.test'}}
            with patch('public_client.ROOT', root):
                command('stage', cfg, lifecycle, artifact=source, artifact_sha256=digest)
                self.assertEqual(calls, [])
                self.assertFalse((root / '.runtime/public-client/current').exists())
                staged = (root / '.runtime/public-client/staged.json').read_text()
                (source / 'index.html').write_text('later edit')
                with self.assertRaisesRegex(RuntimeError, 'digest mismatch'):
                    command('stage', cfg, lifecycle, artifact=source, artifact_sha256=digest)
                self.assertEqual((root / '.runtime/public-client/staged.json').read_text(), staged)
                with self.assertRaisesRegex(RuntimeError, 'stage only'):
                    command('activate', cfg, lifecycle, artifact=source, artifact_sha256=digest)
                self.assertEqual(calls, [])

    def test_prebuilt_symlink_directory_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / 'source'
            source.mkdir()
            (source / 'index.html').write_text('client')
            alias = root / 'alias'
            alias.symlink_to(source, target_is_directory=True)
            with patch('public_client.ROOT', root), self.assertRaisesRegex(RuntimeError, 'regular directory'):
                command('stage', {'public_client': {}}, SimpleNamespace(), artifact=alias, artifact_sha256=validate_build(source))


class SourceTests(unittest.TestCase):
    """The receipt says which source a build came from, and never guesses (#364)."""
    cfg = {'public_client': {}, 'auth': {'client_origin': 'https://example.test'}}

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.git('init', '-q')
        (self.root / '.gitignore').write_text('dist\n*.source.json\n.runtime\n')
        (self.root / 'code.ts').write_text('one')
        self.git('add', '.')
        self.git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'one')
        self.dist = self.root / 'apps/client/dist'
        self.revision = self.git('rev-parse', 'HEAD')

    def git(self, *args):
        return subprocess.run(['git', '-C', self.root, *args], check=True, capture_output=True, text=True).stdout.strip()

    def run_command(self, action, during=lambda: None, **kwargs):
        def build(_):
            self.dist.mkdir(parents=True, exist_ok=True)
            (self.dist / 'index.html').write_text((self.root / 'code.ts').read_text())
            during()
        # Two builds of one second would get one folder name.
        self.times = getattr(self, 'times', 0) + 1
        with patch('public_client.ROOT', self.root), patch('public_client.time.strftime', return_value=str(self.times)):
            command(action, self.cfg, SimpleNamespace(run=build), **kwargs)

    def staged(self):
        return json.loads((self.root / '.runtime/public-client/staged.json').read_text())

    def test_a_local_build_is_clean_only_when_nothing_differs_from_the_commit_until_it_ends(self):
        self.run_command('stage')
        self.assertEqual(self.staged()['source']['state'], 'clean')
        self.assertEqual(self.staged()['source']['revision'], self.revision)
        self.run_command('stage', during=lambda: (self.root / 'code.ts').write_text('two'))
        self.assertEqual(self.staged()['source']['state'], 'modified')
        self.run_command('stage')
        self.assertIn('not committed', source_words(self.staged()))

    def test_a_prebuilt_client_brings_its_own_record_and_the_checkout_that_stages_it_is_not_asked(self):
        self.run_command('build')
        digest = validate_build(self.dist)
        (self.root / 'code.ts').write_text('later work in the checkout')
        self.run_command('stage', artifact=self.dist, artifact_sha256=digest)
        self.assertEqual(self.staged()['source']['state'], 'clean')
        source_file(self.dist).unlink()
        self.run_command('stage', artifact=self.dist, artifact_sha256=digest)
        self.assertEqual(self.staged()['source'], {'state': 'unknown'})

    def test_a_record_of_another_build_is_refused(self):
        self.run_command('build')
        (self.dist / 'index.html').write_text('changed after the build')
        with self.assertRaisesRegex(RuntimeError, 'another build'):
            self.run_command('stage', artifact=self.dist, artifact_sha256=validate_build(self.dist))
        self.assertFalse((self.root / '.runtime/public-client/staged.json').exists())

    def test_an_old_receipt_reads_as_unknown(self):
        self.assertEqual(source_words({'origin': 'x', 'sha256': 'y', 'release': 'z'}), 'source unknown')
