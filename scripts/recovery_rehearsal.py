"""Prove the automatic recovery of the game services with real systemd units on a private copy (#387).

    python3 scripts/recovery_rehearsal.py --module WORLD.js [--old-database REV --old-page REV]

Builds two private checkouts in .runtime/recovery-rehearsal, one for the database and one for the page,
with their own ports, data, CLI identity and unit names (sidereal-recoverytest-*, in /run, gone after a
reboot). It starts them as the live services run today (`--old-*`), upgrades them the way the live ones
are upgraded, then breaks them in every way we know and measures how long the game is away.
Needs root. Removes its units, processes and files at the end. Never touches a live unit, port or file.
"""
from pathlib import Path
import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / '.runtime/recovery-rehearsal'
UNIT_DIR = Path('/run/systemd/system')
PORTS = {'database': 5893, 'page': 5894}
UNITS = {'database': 'sidereal-recoverytest-database.service', 'page': 'sidereal-recoverytest-page.service'}
DATABASE = 'recovery-rehearsal-smoke'
# What an upgrade copies into a live checkout; everything else there stays as it is.
FILES = {'database': ('dev.py', 'service_health.py'),
         'page': ('dev.py', 'service_health.py', 'public_delivery.py', 'public_client_preview.mjs', 'public_status.mjs')}
WATCHDOG = 20
results = []


def sh(*command, cwd=ROOT, check=True, **kwargs):
    return subprocess.run([str(part) for part in command], cwd=cwd, check=check, capture_output=True, text=True, **kwargs)


def note(name, value, ok=True):
    results.append({'step': name, 'result': value, 'ok': bool(ok)})
    print(('ok    ' if ok else 'FAULT ') + f'{name}: {value}', flush=True)


def answer(kind):
    path = '/v1/ping' if kind == 'database' else '/'
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{PORTS[kind]}{path}', timeout=1) as response:
            return response.status == 200
    except Exception:
        return False


def wait(condition, seconds, every=.1):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if condition():
            return True
        time.sleep(every)
    return False


def unit(kind, *properties):
    text = sh('systemctl', 'show', UNITS[kind], '--property=' + ','.join(properties)).stdout
    return dict(line.split('=', 1) for line in text.splitlines())


def row(kind):
    name = 'database' if kind == 'database' else 'public-client'
    path = BASE / kind / '.runtime/processes.json'
    return (json.loads(path.read_text()) if path.exists() else {}).get(name)


def configure(kind, extra=''):
    text = sh('git', 'show', f'{revisions[kind]}:dev.toml').stdout
    text = text.split('\n[recovery]')[0].replace('port = 3100', f"port = {PORTS['database']}").replace('port = 5183', f"port = {PORTS['page']}")
    text = text.replace('"sidereal-spacetime-dev"', f'"{DATABASE}"').replace('sidereal-database.service', UNITS['database']) \
               .replace('sidereal-public-client.service', UNITS['page']).replace('sidereal-studio.service', 'sidereal-recoverytest-none.service')
    assert '3100' not in text and '5183' not in text
    (BASE / kind / 'dev.toml').write_text(text + extra)


def install_unit(kind, template):
    """The template as install.sh renders it, under the private name."""
    folder = BASE / kind
    node = shutil.which('node')
    text = template.replace('@ROOT@', str(folder)).replace('@PYTHON@', sys.executable) \
                   .replace('@PATH@', f'{Path(node).parent}:/usr/local/bin:/usr/bin:/bin').replace('sidereal-database.service', UNITS['database']) \
                   .replace('WatchdogSec=120', f'WatchdogSec={WATCHDOG}').replace('SyslogIdentifier=sidereal-', 'SyslogIdentifier=recoverytest-') \
                   .replace('RestartMaxDelaySec=300', 'RestartMaxDelaySec=20')
    (UNIT_DIR / UNITS[kind]).write_text(text)


def template(kind, revision=None):
    name = 'ops/systemd/sidereal-' + ('database' if kind == 'database' else 'public-client') + '.service.in'
    return sh('git', 'show', f'{revision}:{name}').stdout if revision else (ROOT / name).read_text()


def build(module):
    if BASE.exists():
        raise SystemExit(f'{BASE} exists; an earlier rehearsal did not clean up. Look at it, then remove it.')
    for kind in PORTS:
        folder = BASE / kind
        folder.mkdir(parents=True)
        archive = subprocess.Popen(['git', 'archive', revisions[kind], 'scripts'], cwd=ROOT, stdout=subprocess.PIPE)
        subprocess.run(['tar', '-x', '-C', str(folder)], stdin=archive.stdout, check=True)
        configure(kind)
        (folder / 'node_modules').symlink_to(ROOT / 'node_modules')
    tools = BASE / 'database/.tools/spacetime'
    source = Path(args.tools).resolve()
    (tools / 'bin').mkdir(parents=True)
    shutil.copy2(source / 'spacetime', tools / 'spacetime')
    shutil.copytree((source / 'bin/current').resolve(), tools / 'bin' / (source / 'bin/current').resolve().name)
    (tools / 'bin/current').symlink_to((source / 'bin/current').resolve().name)
    (BASE / 'database/.spacetime-data').mkdir()
    release = BASE / 'page/.runtime/public-client/releases/r1'
    release.mkdir(parents=True)
    (release / 'index.html').write_text('<!doctype html><title>private</title>')
    (release.parents[1] / 'current').symlink_to(release)
    shutil.copy2(module, BASE / 'world.js')


def publish():
    script = ('import dev,sys\nidentity=dev.ensure_local_cli_identity(dev.DB_URL)\n'
              'dev.run(dev.CLI+["publish",sys.argv[1],"--server",dev.DB_URL,"--js-path",sys.argv[2],"--yes","--no-config","--delete-data=never"],env=dev.cli_env({dev.OPERATOR_IDENTITY_ENV_KEY:identity}))')
    sh(sys.executable, '-c', script, DATABASE, BASE / 'world.js', cwd=BASE / 'database/scripts', env=dict(os.environ, SIDEREAL_SYSTEMD='off'))


def steps():
    """The work of the world step so far, read as the health check reads it."""
    sys.path.insert(0, str(ROOT / 'scripts'))
    import service_health
    url = f"http://127.0.0.1:{PORTS['database']}"
    try:
        identity = service_health.fetch(f'{url}/v1/database/{DATABASE}/identity', 5).decode().strip()
        return service_health.world_steps(service_health.fetch(f'{url}/v1/metrics', 10).decode(), identity)
    except Exception:
        return None


def rows():
    text = sh('.tools/spacetime/spacetime', '--root-dir=.tools/spacetime', 'sql', '--server', f"http://127.0.0.1:{PORTS['database']}", '--no-config', '--yes',
              DATABASE, 'SELECT COUNT(*) AS n FROM system_body', cwd=BASE / 'database', check=False)
    return ''.join(part for part in text.stdout if part.isdigit())


def outage(name, break_it, kinds=('database', 'page'), within=60):
    """Break something, then time how long each service is away and see that it is a new process."""
    before = {kind: row(kind)['pid'] for kind in kinds}
    began = time.monotonic()
    break_it()
    back = {}

    def recovered():
        for kind in kinds:
            now = row(kind)
            if kind not in back and now and now['pid'] != before[kind] and answer(kind):
                back[kind] = round(time.monotonic() - began, 1)
        return len(back) == len(kinds)
    ok = wait(recovered, within)
    last = {kind: json.loads((BASE / kind / '.runtime/exits.jsonl').read_text().splitlines()[-1])['reason']
            for kind in kinds if (BASE / kind / '.runtime/exits.jsonl').exists()}
    note(name, {'seconds until it answers again': back, 'written down as': last}, ok)


def kill(kind, signum, whole=True):
    pid = row(kind)['pid']
    os.killpg(pid, signum) if whole else os.kill(pid, signum)


def session_ends(detach):
    """Start the database detached inside a scope, as an agent tool does, end the scope, and look."""
    sh('systemctl', 'stop', UNITS['database'])
    wait(lambda: not answer('database'), 20)
    script = ('import dev,time\n' + (f"dev.PUBLIC_PORTS=frozenset({{{PORTS['database']}}})\n" if detach else 'dev.PUBLIC_PORTS=frozenset()\n') +
              'dev.launch("database", dev.database_command())\ntime.sleep(300)')
    scope = subprocess.Popen(['systemd-run', '--scope', '--quiet', '--collect', '--unit=sidereal-recoverytest-agent', sys.executable, '-c', script],
                             cwd=BASE / 'database/scripts', env=dict(os.environ, SIDEREAL_SYSTEMD='off'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    up = wait(lambda: answer('database'), 40)
    sh('systemctl', 'stop', 'sidereal-recoverytest-agent.scope')
    scope.wait(20)
    time.sleep(2)
    lives = up and answer('database')
    # By hand, whatever is left of it; then the unit again.
    sh(sys.executable, 'dev.py', 'down', cwd=BASE / 'database/scripts', check=False, env=dict(os.environ, SIDEREAL_SYSTEMD='off'))
    sh('systemctl', 'start', UNITS['database'])
    return up, lives


def rehearse():
    for kind in PORTS:
        install_unit(kind, template(kind, revisions[kind]) if revisions[kind] != 'HEAD' else template(kind))
    sh('systemctl', 'daemon-reload')
    for kind in PORTS:
        sh('systemctl', 'enable', '--runtime', UNITS[kind])
        sh('systemctl', 'start', UNITS[kind])
    publish()
    note('today: both services run', {kind: answer(kind) for kind in PORTS}, all(map(answer, PORTS)))
    count = rows()

    # The upgrade, first without any restart: the old supervisors know nothing of a watchdog.
    before = {kind: row(kind)['pid'] for kind in PORTS}
    for kind, names in FILES.items():
        for name in names:
            shutil.copy2(ROOT / 'scripts' / name, BASE / kind / 'scripts' / name)
        configure(kind, '\n[recovery]\nprobe_seconds = 2\nprobe_timeout = 2\nhang_seconds = 12\nworld_probe_seconds = 5\n')
        install_unit(kind, template(kind))
    sh('systemctl', 'daemon-reload')
    time.sleep(WATCHDOG * 1.5)
    note('new units installed, nothing restarted', 'both processes are the same after the watchdog time',
         all(answer(kind) and row(kind)['pid'] == before[kind] for kind in PORTS))
    for kind, script in (('page', ('public-client-stop', 'public-client-up')), ('database', ('restart-database',))):
        began, away = time.monotonic(), 0
        for command in script:
            sh(sys.executable, 'scripts/dev.py', command, cwd=BASE / kind)
        note(f'{kind} restarted into the new supervisor', f'{time.monotonic() - began:.1f} s with the command itself', answer(kind))
    time.sleep(WATCHDOG * 1.5)
    note('the new supervisors answer the watchdog', {kind: unit(kind, 'NRestarts', 'StatusText') for kind in PORTS},
         all(unit(kind, 'NRestarts')['NRestarts'] == '0' for kind in PORTS))
    wait(lambda: steps() is not None, 30, 1)
    first = steps()
    note('the world runs without a player after a restart', f'{first} then {time.sleep(3) or steps()}', first is not None and steps() != first)
    wait(lambda: fetch_status()[0] == 200, 30, 1)
    note('public status page', fetch_status(), fetch_status() == (200, '{"game":"up"}'))

    outage('both services killed at once, as on 2026-12-18', lambda: [kill(kind, signal.SIGKILL) for kind in PORTS])
    outage('database asked to end from outside', lambda: kill('database', signal.SIGTERM), ('database',))
    outage('supervisors ended without systemctl', lambda: [os.kill(row(kind)['supervisor']['pid'], signal.SIGTERM) for kind in PORTS])
    outage('database hangs but is still there', lambda: kill('database', signal.SIGSTOP), ('database',), 90)
    outage('page server hangs but is still there', lambda: kill('page', signal.SIGSTOP), ('page',), 90)
    outage('the supervisor itself hangs', lambda: os.kill(row('database')['supervisor']['pid'], signal.SIGSTOP), ('database',), WATCHDOG * 6)
    note('stored rows are the same', {'before': count, 'after': rows()}, count and rows() == count)

    # No room: it waits, says so, and comes back alone.
    configure('database', '\n[recovery]\ndisk_warn_gib = 900000\ndisk_start_gib = 900000\n')
    kill('database', signal.SIGKILL)
    held = wait(lambda: 'disk space' in unit('database', 'StatusText')['StatusText'] or unit('database', 'ExecMainStatus')['ExecMainStatus'] == '4', 40)
    note('no room on the disk', {'database answers': answer('database'), 'page answers': answer('page'), 'status page': fetch_status()},
         held and not answer('database') and answer('page') and fetch_status()[1] == '{"game":"down"}')
    configure('database')
    began = time.monotonic()
    note('room again', 'back by itself' if wait(lambda: answer('database'), 60) else 'not back', answer('database'))

    sh(sys.executable, 'scripts/dev.py', 'down', cwd=BASE / 'database')
    time.sleep(12)
    note('stopped on purpose stays stopped', unit('database', 'ActiveState'), not answer('database'))
    sh('systemctl', 'start', UNITS['database'])

    up, lives = session_ends(False)
    note('cause of 2026-12-18: a detached start inside an agent session', 'ended with the session' if not lives else 'lived on', up and not lives)
    up, lives = session_ends(True)
    note('the same with the repair', 'lived on' if lives else 'ended with the session', up and lives)


def fetch_status():
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORTS['page']}/status.json", timeout=20) as response:
            return response.status, response.read().decode()
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode()


def clean():
    sh('systemctl', 'stop', 'sidereal-recoverytest-agent.scope', check=False)
    for kind, name in UNITS.items():
        sh('systemctl', 'disable', '--runtime', '--now', name, check=False)
        (UNIT_DIR / name).unlink(missing_ok=True)
        path = BASE / kind / 'scripts/dev.py'
        if path.exists():
            sh(sys.executable, path, 'down', cwd=BASE / kind, check=False, env=dict(os.environ, SIDEREAL_SYSTEMD='off'))
    sh('systemctl', 'daemon-reload')
    sh('systemctl', 'reset-failed', 'sidereal-recoverytest-*', check=False)
    shutil.rmtree(BASE, ignore_errors=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--module', required=True, help='a built world module (packages/world/dist/bundle.js)')
    parser.add_argument('--tools', default=ROOT / '.tools/spacetime', help='SpacetimeDB tools to copy (default: this checkout)')
    parser.add_argument('--old-database', default='HEAD', help='revision the live database checkout runs')
    parser.add_argument('--old-page', default='HEAD', help='revision the live page checkout runs')
    args = parser.parse_args()
    if os.geteuid() != 0 or not Path('/run/systemd/system').is_dir():
        raise SystemExit('needs root and systemd')
    revisions = {'database': args.old_database, 'page': args.old_page}
    try:
        build(args.module)
        rehearse()
    except Exception as error:
        note('rehearsal', f'{type(error).__name__}: {error} {getattr(error, "stderr", "")}'[:900], False)
    finally:
        clean()
    print(json.dumps({'faults': [entry['step'] for entry in results if not entry['ok']], 'steps': len(results)}))
    sys.exit(any(not entry['ok'] for entry in results))
