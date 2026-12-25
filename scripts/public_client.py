"""Managed immutable public game build, independent of both development apps."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import shlex
import subprocess
import time
import fcntl

ROOT = Path(__file__).resolve().parents[1]


def validate_build(folder):
    folder = Path(folder)
    if not (folder / 'index.html').is_file():
        raise RuntimeError('Build has no index.html')
    for name in ('docs', 'reference', 'PIVOT.md'):
        if (folder / name).exists():
            raise RuntimeError('Build exposes internal files: ' + name)
    digest = hashlib.sha256()
    for file in sorted(folder.rglob('*')):
        if file.is_symlink():
            raise RuntimeError('Public build must contain files, not symlinks')
        if file.is_file():
            digest.update(file.relative_to(folder).as_posix().encode() + b'\0')
            with file.open('rb') as stream:
                digest.update(hashlib.file_digest(stream, 'sha256').digest())
    return digest.hexdigest()


SOURCE_SCHEMA = 'sidereal.client-build-source.v1'
UNKNOWN_SOURCE = {'state': 'unknown'}


def look_at_source(root):
    """The revision and tree of a checkout, and whether every tracked file is as committed and none was added."""
    def git(*args):
        return subprocess.run(['git', '-C', str(root), *args], check=True, capture_output=True, text=True).stdout.strip()
    try:
        return {'state': 'modified' if git('status', '--porcelain') else 'clean',
                'revision': git('rev-parse', 'HEAD'), 'tree': git('rev-parse', 'HEAD^{tree}')}
    except (OSError, subprocess.CalledProcessError):
        return dict(UNKNOWN_SOURCE)


def build_client(lifecycle, root):
    """Build the client here and say from which source; files that change during the build are a modified tree."""
    before = look_at_source(root)
    lifecycle.run(['npm', 'run', 'build:client'])
    after = look_at_source(root)
    return before if before == after else {**before, 'state': 'modified'}


def source_file(artifact):
    """Beside a build, never inside it: its content is public and part of the digest."""
    artifact = Path(artifact).absolute()
    return artifact.with_name(artifact.name + '.source.json')


def write_source(artifact, source):
    source_file(artifact).write_text(json.dumps({'schema': SOURCE_SCHEMA, 'sha256': validate_build(artifact), 'source': source}, indent=2))


def source_of_artifact(artifact, digest):
    """What the builder wrote down for exactly these files. The checkout that stages them proves nothing."""
    path = source_file(artifact)
    if not path.exists():
        return dict(UNKNOWN_SOURCE)
    record = json.loads(path.read_text())
    source = record.get('source', {})
    if record.get('schema') != SOURCE_SCHEMA or source.get('state') not in ('clean', 'modified', 'unknown'):
        raise RuntimeError(f'{path.name} is not a client build record')
    if record.get('sha256') != digest:
        raise RuntimeError(f'{path.name} describes another build')
    return {key: source[key] for key in ('state', 'revision', 'tree') if key in source}


def source_words(record):
    """For people. A receipt from before #364 has no source."""
    source = record.get('source', UNKNOWN_SOURCE)
    if source['state'] == 'unknown':
        return 'source unknown'
    return f"source {source['revision'][:12]}" + (' with changes that are not committed' if source['state'] == 'modified' else '')


def command(action, cfg, lifecycle, *, artifact=None, artifact_sha256=None, expected_live_sha256=None, expected_staged_sha256=None):
    # Managed publishers share this lock through validation and activation, so a
    # second release cannot replace the live/staged metadata between the guards
    # and the symlink switch. Staging still leaves the running service alone.
    home = ROOT / '.runtime/public-client'
    home.mkdir(parents=True, exist_ok=True)
    with (home / '.release.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        return _command(action, cfg, lifecycle, artifact=artifact, artifact_sha256=artifact_sha256,
            expected_live_sha256=expected_live_sha256, expected_staged_sha256=expected_staged_sha256)


def _command(action, cfg, lifecycle, *, artifact=None, artifact_sha256=None, expected_live_sha256=None, expected_staged_sha256=None):
    if expected_live_sha256 is not None or expected_staged_sha256 is not None:
        if action != 'activate' or not expected_live_sha256 or not expected_staged_sha256:
            raise RuntimeError('Expected live and staged digests require activate only')
    if artifact is not None or artifact_sha256 is not None:
        if action != 'stage' or not artifact or not artifact_sha256:
            raise RuntimeError('Prebuilt client path and digest require stage only')
    if action == 'proxy':
        host = 'toby@10.0.1.248'
        container = 'nginx-proxy-manager-app-1'
        lifecycle.run(['scp', '-q', str(ROOT / 'ops/keycloak/npm-game-host.mjs'), host + ':/tmp/sidereal-game-host.mjs'])
        for args in (
            ['docker', 'cp', '/tmp/sidereal-game-host.mjs', container + ':/app/sidereal-game-host.mjs'],
            ['docker', 'exec', '-w', '/app', container, 'node', '/app/sidereal-game-host.mjs'],
        ):
            lifecycle.run(['ssh', '-o', 'BatchMode=yes', host, shlex.join(args)])
        return
    if action.startswith('delivery-'):
        from public_delivery import command as delivery_command
        return delivery_command(action, ROOT, cfg, lifecycle, validate_build, lambda: _command('up', cfg, lifecycle))
    settings = cfg['public_client']
    home = ROOT / '.runtime/public-client'
    current = home / 'current'
    if action == 'build':
        source = ROOT / 'apps/client/dist'
        write_source(source, build_client(lifecycle, ROOT))
        digest = validate_build(source)
        print('Client built:', digest, source_words({'source': source_of_artifact(source, digest)}))
        return
    if action in ('deploy', 'stage'):
        if artifact is None:
            origin = build_client(lifecycle, ROOT)
            source = ROOT / 'apps/client/dist'
        else:
            source = Path(artifact).absolute()
            if source.is_symlink() or not source.is_dir():
                raise RuntimeError('Prebuilt client must be a regular directory')
        digest = validate_build(source)
        if artifact is not None and digest != artifact_sha256:
            raise RuntimeError('Prebuilt client digest mismatch')
        if artifact is not None:
            origin = source_of_artifact(source, digest)
        release = home / 'releases' / (time.strftime('%Y%m%d-%H%M%S') + '-' + digest[:12])
        shutil.copytree(source, release)
        if validate_build(release) != digest:
            raise RuntimeError('Release copy verification failed')
        staged = {'origin': cfg['auth']['client_origin'], 'sha256': digest, 'release': str(release), 'source': origin}
        (home / 'staged.json').write_text(json.dumps(staged, indent=2))
        print('Public build staged:', digest, source_words(staged))
    if action in ('deploy', 'activate', 'rollback'):
        from public_delivery import read, refuse_page_it_cannot_serve, verify
        live = read(home / 'release.json') or {}
        earlier = live.pop('earlier', [])
        if action == 'rollback':
            if not earlier:
                raise RuntimeError('The live record names no page before this one')
            staged = earlier[0]
        else:
            staged = json.loads((home / 'staged.json').read_text())
        if expected_staged_sha256 is not None:
            if live['sha256'] != expected_live_sha256 or staged['sha256'] != expected_staged_sha256:
                raise RuntimeError('Public release changed since review; reconcile before activation')
            if current.resolve() != Path(live['release']).resolve() or validate_build(current.resolve()) != expected_live_sha256:
                raise RuntimeError('Current public artifact differs from expected live digest')
        release = Path(staged['release'])
        if release.resolve().parent != (home / 'releases').resolve() or validate_build(release) != staged['sha256']:
            raise RuntimeError('Staged public release failed verification')
        refuse_page_it_cannot_serve(release, verify(home, read(home / 'delivery.json')) or ROOT / 'scripts')
        lifecycle.down('public-client')
        pending = home / 'next'
        pending.unlink(missing_ok=True)
        pending.symlink_to(release)
        pending.replace(current)
        # The pages that were really live, the last one first: the way back, and the files of pages still open.
        # The folders alone do not tell, for most of them were only staged.
        earlier = [record for record in ([live] if live else []) + earlier if record['sha256'] != staged['sha256']][:3]
        (home / 'release.json').write_text(json.dumps({**staged, 'earlier': earlier}, indent=2))
        print('Public build activated:', staged['sha256'], source_words(staged))
    if action in ('deploy', 'activate', 'rollback', 'up'):
        command, env = serve_command(cfg)
        existing = lifecycle.load().get('public-client')
        if not existing or not lifecycle.alive(existing):
            lifecycle.port_free(settings['host'], settings['port'])
        # A systemd-managed public client re-derives this same command in `public-client-serve`,
        # so activation (stop, switch `current`, launch) serves the new release either way.
        lifecycle.launch('public-client', command, env)
        lifecycle.ready(f"http://127.0.0.1:{settings['port']}", 'public-client')
        print('Public game:', cfg['auth']['client_origin'])


def serve_command(cfg):
    """The preview-server command and environment for the currently activated release."""
    settings = cfg['public_client']
    current = ROOT / '.runtime/public-client/current'
    if not (current / 'index.html').is_file():
        raise RuntimeError('Deploy a public build before starting it')
    from public_delivery import launch_options
    preview_config, preview_env = launch_options(ROOT, cfg)
    return [
        'node', 'node_modules/vite/bin/vite.js', 'preview',
        '--config', preview_config, '--host', settings['host'],
        '--port', str(settings['port']), '--strictPort', '--outDir', str(current.resolve()),
    ], preview_env
