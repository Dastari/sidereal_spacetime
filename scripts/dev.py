#!/usr/bin/env python3
"""Project-owned lifecycle; application operations never rebuild or stop their sibling."""
from contextlib import contextmanager
from pathlib import Path
import argparse
import base64
import errno
import fcntl
import ipaddress
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import time
import tomllib
from urllib.parse import urlsplit
import urllib.request

import service_health

ROOT = Path(__file__).resolve().parents[1]
CFG = tomllib.loads((ROOT / 'dev.toml').read_text())
STATE = ROOT / '.runtime'
STATE.mkdir(exist_ok=True, mode=0o700)
TOOLS = ROOT / '.tools/spacetime'
CLI = [str(TOOLS / 'spacetime'), f'--root-dir={TOOLS}']
LIVE_SERVER_PORT = int(CFG['server']['port'])
PROTECTED_LIVE_PORTS = frozenset({3100})
# Services that must not end with the agent session or terminal that started them (#387).
PUBLIC_PORTS = PROTECTED_LIVE_PORTS | {5183}
SMOKE_COMMANDS = ('smoke', 'smoke-prepare', 'smoke-update', 'smoke-restart', 'smoke-auth-admission')
DB_URL = f"http://{CFG['server']['host']}:{CFG['server']['port']}"
# Long-running services with a supervised foreground mode (`<name>-serve`). Each may be
# owned by a systemd unit named in dev.toml [systemd] (installed from ops/systemd/).
SERVE = ('database', 'public-client', 'dashboard')
# Seconds a supervised service gets between SIGTERM and SIGKILL; units allow more (TimeoutStopSec).
STOP_GRACE = {'database': 60}
DEFAULT_STOP_GRACE = 10
# Readiness budget for a supervised start; the dashboard also prepares its public assets first.
READY_TIMEOUT = {'database': 280, 'dashboard': 280}
DEFAULT_READY_TIMEOUT = 110
# A service that has not answered for a minute and a half gets this long to end by itself.
HANG_GRACE = 15
# Exit status for "already running elsewhere / port taken"; systemd tries again after a growing pause.
CONFLICT_EXIT = 3
OPERATOR_IDENTITY_ENV_KEY = 'SIDEREAL_OPERATOR_IDENTITY'
# Opens the station shops of one plan without a station to stand on (#490).
# Handed to smoke databases only; see packages/world/src/station-shop-place.ts.
SHOP_TEST_PLAN_ENV_KEY = 'SIDEREAL_SHOP_TEST_PLAN'
MODULE_ENV_KEYS = (OPERATOR_IDENTITY_ENV_KEY, SHOP_TEST_PLAN_ENV_KEY)
OPERATOR_IDENTITY_RE = re.compile(r'^[0-9a-f]{64}$')
ZERO_OPERATOR_IDENTITY = '0' * 64
DATABASE_NAME_RE = re.compile(r'^[a-z0-9][a-z0-9-]{0,62}$')


def validate_operator_identity(value):
    if not isinstance(value, str) or not OPERATOR_IDENTITY_RE.fullmatch(value) or value == ZERO_OPERATOR_IDENTITY:
        raise ValueError('Operator identity must be 64 lowercase hexadecimal characters and non-zero')
    return value


def is_isolated_smoke_database(database):
    live = CFG['project']['database']
    return bool(database) and database != live and database.endswith('-smoke')


def _live_data_dirs():
    dirs = [ROOT / '.spacetime-data', Path('/root/sidereal_spacetime/.spacetime-data')]
    resolved = []
    for path in dirs:
        try:
            resolved.append(path.resolve())
        except OSError:
            resolved.append(path)
    return resolved


def _path_overlaps(candidate, protected):
    c = Path(candidate).resolve()
    p = Path(protected).resolve()
    return c == p or p in c.parents or c in p.parents


def _command_flag_value(command, flag):
    if not isinstance(command, (list, tuple)):
        return None
    prefix = flag + '='
    for index, part in enumerate(command):
        if part == flag and index + 1 < len(command):
            return command[index + 1]
        if isinstance(part, str) and part.startswith(prefix):
            return part[len(prefix):]
    return None


def _listen_addr_port(addr):
    if not isinstance(addr, str) or ':' not in addr:
        return None
    try:
        return int(addr.rsplit(':', 1)[1])
    except ValueError:
        return None


def _is_loopback_host(hostname):
    if not hostname:
        return False
    if hostname == 'localhost':
        return True
    try:
        return ipaddress.ip_address(hostname).is_loopback
    except ValueError:
        return False


def require_isolated_smoke_target(url=None, data_dir=None):
    """Refuse any smoke operation targeting the live server port or live data directory (#457)."""
    target_url = DB_URL if url is None else url
    try:
        parsed = urlsplit(target_url)
        port = parsed.port
    except ValueError as error:
        raise RuntimeError(f'Smoke commands require a valid loopback http://host:port URL (got {target_url!r}).') from error
    if (
        parsed.scheme != 'http'
        or not _is_loopback_host(parsed.hostname)
        or port is None
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in ('', '/')
        or parsed.query
        or parsed.fragment
    ):
        raise RuntimeError(
            f'Smoke commands require an isolated loopback http://host:port server (got {target_url!r}).'
        )
    if port in PROTECTED_LIVE_PORTS or port == LIVE_SERVER_PORT:
        raise RuntimeError(
            f'Smoke commands refuse live server port {port} ({target_url}); '
            'point smoke at a private non-live server and data directory.'
        )
    live_dirs = _live_data_dirs()
    if data_dir is not None:
        resolved = Path(data_dir).resolve()
        if any(_path_overlaps(resolved, live_dir) for live_dir in live_dirs):
            raise RuntimeError(
                f'Smoke commands refuse live data directory {resolved}; use a private throw-away data directory.'
            )
    row = load().get('database')
    if row and alive(row):
        row_dir = _command_flag_value(row.get('command'), '--data-dir')
        row_port = _listen_addr_port(_command_flag_value(row.get('command'), '--listen-addr'))
        if row_dir is not None and any(_path_overlaps(row_dir, live_dir) for live_dir in live_dirs):
            if row_port is None or row_port == port:
                raise RuntimeError(
                    f'Smoke commands refuse a database server backed by live data directory {Path(row_dir).resolve()}.'
                )


def cli_env(module_env=None):
    """Return a subprocess env with declared module env vars stripped unless explicitly provided."""
    env = os.environ.copy()
    for key in MODULE_ENV_KEYS:
        env.pop(key, None)
    if module_env:
        for key, value in module_env.items():
            if key not in MODULE_ENV_KEYS:
                raise ValueError(f'Unknown module environment key: {key}')
            if key == OPERATOR_IDENTITY_ENV_KEY:
                value = validate_operator_identity(value)
            env[key] = value
    return env


def smoke_env():
    """Module settings of an isolated smoke database; never used for the live one."""
    module_env = {OPERATOR_IDENTITY_ENV_KEY: ensure_local_cli_identity(DB_URL)}
    if os.environ.get(SHOP_TEST_PLAN_ENV_KEY):
        module_env[SHOP_TEST_PLAN_ENV_KEY] = os.environ[SHOP_TEST_PLAN_ENV_KEY]
    return cli_env(module_env)


def read_cli_identity():
    """Read the logged-in local SpacetimeDB CLI identity from .tools/spacetime/config/cli.toml, or None."""
    config = TOOLS / 'config/cli.toml'
    if not config.is_file():
        return None
    token = tomllib.loads(config.read_text()).get('spacetimedb_token')
    if not isinstance(token, str) or token.count('.') != 2:
        return None
    payload_b64 = token.split('.')[1]
    payload_b64 += '=' * (-len(payload_b64) % 4)
    try:
        payload = json.loads(base64.urlsafe_b64decode(payload_b64).decode('utf-8'))
    except (ValueError, UnicodeDecodeError):
        return None
    identity = payload.get('hex_identity')
    if isinstance(identity, str) and OPERATOR_IDENTITY_RE.fullmatch(identity) and identity != ZERO_OPERATOR_IDENTITY:
        return identity
    return None


def cli_login_identity():
    result = subprocess.run(CLI + ['login', 'show'], cwd=ROOT, capture_output=True, text=True)
    if result.returncode != 0:
        return None
    match = re.search(r'\b([0-9a-f]{64})\b', result.stdout)
    if not match or match.group(1) == ZERO_OPERATOR_IDENTITY:
        return None
    return match.group(1)


def ensure_local_cli_identity(server_url=None):
    """Return the local CLI identity, provisioning a server-issued identity if needed for isolated smoke."""
    identity = read_cli_identity() or cli_login_identity()
    if identity is not None:
        return identity
    run(CLI + ['list', '--server', server_url or DB_URL, '--yes', '--no-config'],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    identity = read_cli_identity() or cli_login_identity()
    if identity is None:
        raise RuntimeError('Unable to determine local SpacetimeDB CLI identity for isolated smoke database')
    return identity


def run(command, **kwargs):
    return subprocess.run(command, cwd=ROOT, check=True, **kwargs)


def cli(*arguments, env=None):
    if arguments and arguments[0] == 'publish':
        if len(arguments) >= 2 and '--env-only' not in arguments and is_isolated_smoke_database(arguments[1]):
            server_url = _command_flag_value(arguments, '--server') or DB_URL
            require_isolated_smoke_target(server_url)
            if env is None:
                env = smoke_env()
        elif env is None:
            env = cli_env()
    return run(CLI + list(arguments), **({} if env is None else {'env': env}))


def load():
    path = STATE / 'processes.json'
    return json.loads(path.read_text()) if path.exists() else {}


def save(state):
    path = STATE / 'processes.json'
    temporary = path.with_name(path.name + '.tmp')
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, 'w') as stream:
        stream.write(json.dumps(state, indent=2))
    temporary.chmod(0o600)
    temporary.replace(path)


@contextmanager
def state_lock():
    """Serialise read-modify-write of processes.json between dev.py invocations and supervisors."""
    with (STATE / 'processes.lock').open('a') as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def proc(pid):
    try:
        fields = Path(f'/proc/{pid}/stat').read_text().split()
        return None if fields[2] == 'Z' else fields[21]
    except (FileNotFoundError, ProcessLookupError):
        return None


def alive(row):
    return row['start'] is not None and proc(row['pid']) == row['start']


def supervisor_of(row):
    """The live foreground supervisor that owns a row, if any (rows from `launch` have none)."""
    supervisor = row.get('supervisor')
    if supervisor and supervisor.get('start') is not None and proc(supervisor['pid']) == supervisor['start']:
        return supervisor
    return None


def port_free(host, port):
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((host, port))


def systemctl(*arguments):
    return subprocess.run(['systemctl', *arguments], check=True)


def unit_properties(unit):
    try:
        result = subprocess.run(['systemctl', 'show', unit, '--property=LoadState,UnitFileState,ActiveState,WorkingDirectory'],
                                capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.TimeoutExpired):
        return {}
    if result.returncode:
        return {}
    return dict(line.split('=', 1) for line in result.stdout.splitlines() if '=' in line)


def managed_unit(name):
    """The enabled systemd unit that runs `name` from this checkout, or None.

    A unit counts only when it is loaded, enabled and its WorkingDirectory is this ROOT, so
    worktrees and other checkouts never drive the live units. SIDEREAL_SYSTEMD=off forces the
    detached flow (rollback, emergencies); a supervised process never recurses into systemd.
    """
    unit = CFG.get('systemd', {}).get(name)
    if not unit or os.environ.get('SIDEREAL_SUPERVISOR_UNIT'):
        return None
    if os.environ.get('SIDEREAL_SYSTEMD', '').strip().lower() in ('0', 'off', 'false', 'no'):
        return None
    properties = unit_properties(unit)
    if properties.get('LoadState') != 'loaded' or properties.get('UnitFileState') not in ('enabled', 'enabled-runtime'):
        return None
    directory = properties.get('WorkingDirectory')
    if not directory or Path(directory).resolve() != ROOT.resolve():
        return None
    return unit


def outlive_session(name, command):
    """The command in a control group of its own, for a detached start of the live database or public page.

    A new session or process group is not enough: agent tools and terminals run in a systemd scope,
    and systemd stops every process of a scope with it. That ended both live services on 2026-12-18
    and twice on 2026-12-19. `systemd-run --scope` becomes the command, so its pid stays the service's.
    """
    port = CFG['server']['port'] if name == 'database' else CFG['public_client']['port'] if name == 'public-client' else None
    if port not in PUBLIC_PORTS or os.geteuid() != 0 or not Path('/run/systemd/system').is_dir() or not shutil.which('systemd-run'):
        return command
    return ['systemd-run', '--scope', '--quiet', '--collect', f'--unit=sidereal-detached-{name}-{os.getpid()}', '--', *command]


def launch(name, command, env=None):
    unit = managed_unit(name)
    with state_lock():
        state = load()
        if name in state and alive(state[name]):
            return
        if unit is None:
            logfile = STATE / f'{name}.log'
            with logfile.open('ab') as output:
                logfile.chmod(0o600)
                process = subprocess.Popen(outlive_session(name, command), cwd=ROOT, stdout=output, stderr=output, env=env, start_new_session=True)
            state[name] = {'pid': process.pid, 'start': proc(process.pid), 'command': command}
            save(state)
            return
    # The unit re-derives its own command at start (e.g. the current public release). With
    # Type=notify this returns once the supervisor has recorded its child and seen readiness.
    systemctl('start', unit)


def ready(url, name):
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        row = load().get(name)
        if not row or not alive(row):
            raise RuntimeError(f'{name} stopped; inspect .runtime/{name}.log (systemd units: journalctl -u <unit>)')
        try:
            with urllib.request.urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except Exception:
            time.sleep(.15)
    raise RuntimeError(f'{name} readiness timed out')


def wait_for(condition, seconds):
    deadline = time.monotonic() + seconds
    while not condition() and time.monotonic() < deadline:
        time.sleep(.1)
    return condition()


def stop_row(name, row):
    supervisor = supervisor_of(row)
    if supervisor and supervisor.get('unit'):
        # systemd owns this process: killing it directly would count as a failure and
        # Restart=on-failure would bring it straight back.
        systemctl('stop', supervisor['unit'])
    elif supervisor:
        os.kill(supervisor['pid'], signal.SIGTERM)
        wait_for(lambda: supervisor_of(row) is None and not alive(row), STOP_GRACE.get(name, DEFAULT_STOP_GRACE) + 5)
    if alive(row) or lingering(row):
        signal_group(row['pid'], signal.SIGTERM)
        if not wait_for(lambda: released(row), 8):
            signal_group(row['pid'], signal.SIGKILL)
            wait_for(lambda: released(row), 5)


def lingering(row):
    """The recorded process's leader is a zombie but other threads still run (and may hold its port).

    A multi-threaded server such as SpacetimeDB can end its main thread first; `alive` then
    reports it stopped while worker threads still listen, and an immediate restart fails
    with EADDRINUSE (seen during the 2026-09-28 systemd cutover).
    """
    if row['start'] is None or proc(row['pid']) is not None:
        return False
    try:
        fields = Path(f"/proc/{row['pid']}/stat").read_text().rsplit(')', 1)[1].split()
        if fields[19] != row['start']:
            return False
        for task in os.listdir(f"/proc/{row['pid']}/task"):
            if Path(f"/proc/{row['pid']}/task/{task}/stat").read_text().rsplit(')', 1)[1].split()[0] not in ('Z', 'X'):
                return True
    except (FileNotFoundError, ProcessLookupError, IndexError):
        return False
    return False


def released(row):
    return not alive(row) and not lingering(row)


def signal_group(pid, signum):
    try:
        os.killpg(pid, signum)
    except ProcessLookupError:
        pass


def down(only=None):
    for name, row in reversed(list(load().items())):
        if only is not None and name != only:
            continue
        stop_row(name, row)
        with state_lock():
            state = load()
            # Keep the row only if something else started a new live process meanwhile.
            if name in state and (state[name]['pid'] == row['pid'] or not alive(state[name])):
                del state[name]
            save(state)
    for name in (only,) if only is not None else SERVE:
        # A unit that waits to try again (port taken, disk full) has no row, and would start in the
        # middle of whatever the service was stopped for.
        unit = managed_unit(name)
        if unit and unit_properties(unit).get('ActiveState') in ('activating', 'active', 'reloading'):
            systemctl('stop', unit)
    with state_lock():
        save(load())
    print(f'Stopped {only or "this project’s managed services"}.')


def notify(message):
    """sd_notify for Type=notify units; a no-op outside systemd."""
    address = os.environ.get('NOTIFY_SOCKET')
    if not address:
        return
    if address.startswith('@'):
        address = '\0' + address[1:]
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sock:
        sock.connect(address)
        sock.sendall(message.encode())


def probe(url):
    try:
        with urllib.request.urlopen(url, timeout=1) as response:
            return response.status == 200
    except Exception:
        return False


def terminate_group(child, grace):
    try:
        os.killpg(child.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        child.wait(timeout=grace)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        child.wait()


def supervise(name, command, env, url, bind, *, prepare=None, grace=None, ready_timeout=None, health=None):
    """Run one service in the foreground, recorded in processes.json like `launch`.

    The child gets its own process group, so a terminal Ctrl-C reaches only the supervisor,
    which forwards SIGTERM to the whole group. The row keeps the child's pid, so `status`,
    `ready`, `backup` and `backup-database` see it exactly like a detached service; its
    `supervisor` entry tells `down` to stop it through the supervisor or its systemd unit.
    Returns 0 after a requested stop (SIGTERM/SIGINT/SIGHUP), CONFLICT_EXIT when the service
    already runs or its port is taken, DISK_FULL_EXIT when the disk has no room for the world, and
    otherwise non-zero, so that the unit starts it again.

    `health` is asked while the service runs: a service that hangs, or a world that stands still, is
    stopped and counts as a failure. Every end leaves a line in .runtime/exits.jsonl.
    """
    grace = STOP_GRACE.get(name, DEFAULT_STOP_GRACE) if grace is None else grace
    ready_timeout = READY_TIMEOUT.get(name, DEFAULT_READY_TIMEOUT) if ready_timeout is None else ready_timeout
    unit = os.environ.get('SIDEREAL_SUPERVISOR_UNIT') or None
    stopping = []
    for signum in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(signum, lambda received, _frame: stopping.append(received))

    def conflict():
        row = load().get(name)
        if row and alive(row):
            owner = supervisor_of(row)
            where = f"systemd unit {owner['unit']}" if owner and owner.get('unit') else 'outside this supervisor'
            print(f'{name} is already running (pid {row["pid"]}, {where}); stop it before serving.', file=sys.stderr, flush=True)
            return True
        try:
            port_free(*bind)
        except OSError as error:
            if error.errno != errno.EADDRINUSE:
                raise
            print(f'{name}: {bind[0]}:{bind[1]} is in use by an unrecorded process; stop it before serving.', file=sys.stderr, flush=True)
            return True
        return False

    if conflict():
        return CONFLICT_EXIT
    if health is not None and health.disk is not None:
        free, needed = health.free(health.disk), health.values['disk_start_gib']
        if free < needed:
            print(f'{name}: not started, only {free:.1f} GiB are free and {needed} GiB are needed. Free some space; it starts by itself.', file=sys.stderr, flush=True)
            notify(f'STATUS=waiting for disk space: {free:.1f} of {needed} GiB')
            return service_health.DISK_FULL_EXIT
    if prepare is not None:
        prepare()
    if stopping:
        return 0
    # The child sees the same environment as a detached launch; systemd's notification
    # socket and unit marker belong to the supervisor only.
    child_env = {key: value for key, value in (os.environ if env is None else env).items()
                 if key not in ('NOTIFY_SOCKET', 'SIDEREAL_SUPERVISOR_UNIT')}
    with state_lock():
        if conflict():
            return CONFLICT_EXIT
        child = subprocess.Popen(command, cwd=ROOT, env=child_env, stdin=subprocess.DEVNULL, start_new_session=True)
        state = load()
        state[name] = {'pid': child.pid, 'start': proc(child.pid), 'command': command,
                       'supervisor': {'pid': os.getpid(), 'start': proc(os.getpid()), 'unit': unit}}
        save(state)
    print(f'{name}: supervising pid {child.pid}' + (f' for {unit}' if unit else ''), flush=True)
    status = 1
    began = time.monotonic()
    reason, facts, threads = 'supervisor failed', {}, []
    beat = 0
    try:
        deadline = time.monotonic() + ready_timeout
        is_ready = False
        while not stopping:
            code = child.poll()
            if code is not None:
                reason = f'ended by {signal.Signals(-code).name}' if code < 0 else f'exited with status {code}'
                print(f'{name} exited unexpectedly with status {code}.', file=sys.stderr, flush=True)
                # These two say something else to systemd and to an operator.
                status = code if code > 0 and code not in (CONFLICT_EXIT, service_health.DISK_FULL_EXIT) else 1
                break
            if not is_ready:
                if probe(url):
                    is_ready = True
                    notify(f'READY=1\nSTATUS={name} ready at {url}')
                    print(f'{name}: ready at {url}', flush=True)
                    if health is not None:
                        health.answered = health.clock()
                        health.start()
                    continue
                if time.monotonic() > deadline:
                    reason = f'not ready after {ready_timeout} s'
                    print(f'{name} readiness timed out after {ready_timeout}s.', file=sys.stderr, flush=True)
                    break
            if time.monotonic() >= beat:
                # The unit's WatchdogSec covers this loop itself.
                beat = time.monotonic() + 5
                facts = service_health.process_facts(child.pid) or facts
                full = health.disk_full() if health is not None else None
                fault = health.fault() if health is not None and is_ready else None
                if full or fault:
                    reason, status = full or fault, service_health.DISK_FULL_EXIT if full else 1
                    if fault and not health.stalled:
                        grace = min(grace, HANG_GRACE)
                    threads = service_health.stuck_threads(child.pid) if fault else []
                    print(f'{name}: stopping, {reason}.', file=sys.stderr, flush=True)
                    break
                notify('WATCHDOG=1' + (f'\nSTATUS={name} {health.sentence()}' if health is not None and is_ready else ''))
            time.sleep(.2 if not is_ready else .5)
        if stopping:
            notify('STOPPING=1')
            if reason == 'supervisor failed':
                reason = f'stop requested ({signal.Signals(stopping[0]).name})'
            print(f'{name}: stopping (signal {stopping[0]}).', flush=True)
            status = 0
    finally:
        if health is not None:
            health.end()
        if child.poll() is None:
            terminate_group(child, grace)
        with state_lock():
            state = load()
            if state.get(name, {}).get('pid') == child.pid:
                del state[name]
                save(state)
        service_health.record_exit(STATE, {'service': name, 'unit': unit, 'pid': child.pid, 'reason': reason, 'status': status,
                                           'ranSeconds': round(time.monotonic() - began), 'freeGiB': round(service_health.free_gib(ROOT), 1),
                                           **facts, **({'threads': threads} if threads else {})})
    return status


def require_development():
    if CFG["auth"]["mode"] != "development":
        raise RuntimeError("This scaffold has no production authentication adapter yet; M1 must pass before enabling another auth mode.")


def publish(database=None, reset=False, *, operator_identity=None):
    require_development()
    target = database or CFG['project']['database']
    if is_isolated_smoke_database(target):
        require_isolated_smoke_target(DB_URL)
    run(["npm", "run", "typecheck", "--workspace", "@sidereal/world"])
    if operator_identity is not None:
        env = cli_env({OPERATOR_IDENTITY_ENV_KEY: validate_operator_identity(operator_identity)})
    elif is_isolated_smoke_database(target):
        env = smoke_env()
    else:
        env = cli_env()
    arguments = ['publish', target, '--server', DB_URL, '--module-path', 'packages/world', '--yes', '--no-config']
    arguments.append('--delete-data=always' if reset else '--delete-data=never')
    cli(*arguments, env=env)


def env_list(database):
    require_development()
    cli('env', 'list', '--server', DB_URL, '--yes', '--no-config', database)


def env_set(database, *, operator_identity=None, unset_operator_identity=False):
    require_development()
    if (operator_identity is not None) == bool(unset_operator_identity):
        raise ValueError('Specify exactly one of operator_identity or unset_operator_identity')
    arguments = ['publish', database, '--server', DB_URL, '--yes', '--no-config', '--env-only']
    if unset_operator_identity:
        arguments.extend(['--unset-env', OPERATOR_IDENTITY_ENV_KEY])
        cli(*arguments, env=cli_env())
    else:
        validated = validate_operator_identity(operator_identity)
        cli(*arguments, env=cli_env({OPERATOR_IDENTITY_ENV_KEY: validated}))


def database_up(publish_module=True, data_dir=None):
    require_development()
    state = load()
    if 'database' in state and alive(state['database']):
        ready(DB_URL + '/v1/ping', 'database')
        return
    port_free(CFG['server']['host'], CFG['server']['port'])
    launch('database', database_command(data_dir))
    ready(DB_URL + '/v1/ping', 'database')
    if publish_module:
        publish()


def database_command(data_dir=None):
    return CLI + ['start', '--listen-addr', f"{CFG['server']['host']}:{CFG['server']['port']}", '--data-dir', str(ROOT / '.spacetime-data' if data_dir is None else data_dir), '--non-interactive']


def app_command(name):
    settings = CFG[name]
    env = os.environ.copy()
    env.update(SIDEREAL_DB_URL=DB_URL, VITE_DATABASE=CFG['project']['database'], SIDEREAL_ALLOWED_HOSTS=json.dumps(settings.get('allowed_hosts', [])), VITE_CLIENT_PORT=str(CFG['client']['port']), VITE_DASHBOARD_PORT=str(CFG['dashboard']['port']))
    return ['node', 'node_modules/vite/bin/vite.js', '--config', f'apps/{name}/vite.config.ts', '--host', settings['host'], '--port', str(settings['port']), '--strictPort'], env


def prepare_app(name):
    run([sys.executable, 'scripts/prepare_app.py', name])


def app_up(name):
    require_development()
    settings = CFG[name]
    state = load()
    running = name in state and alive(state[name])
    if running or managed_unit(name) is None:
        # A systemd-managed app prepares its assets in its own `<name>-serve` start.
        prepare_app(name)
    if not running:
        port_free(settings['host'], settings['port'])
        command, env = app_command(name)
        launch(name, command, env)
    ready(f"http://127.0.0.1:{settings['port']}", name)
    print(f'{name}: http://localhost:{settings["port"]}')


def serve(name):
    """Foreground `<name>-serve`: what a systemd unit runs as ExecStart, or an operator in a terminal."""
    require_development()
    values = service_health.settings(CFG)
    if name == 'database':
        url = DB_URL + '/v1/ping'
        return supervise(name, database_command(), None, url, (CFG['server']['host'], CFG['server']['port']),
                         health=service_health.Health(url, values, database_url=DB_URL, database=CFG['project']['database'], disk=ROOT / '.spacetime-data'))
    if name == 'public-client':
        from public_client import serve_command
        command, env = serve_command(CFG)
        settings = CFG['public_client']
        url = f"http://127.0.0.1:{settings['port']}"
        return supervise(name, command, env, url, (settings['host'], settings['port']), health=service_health.Health(url, values))
    settings = CFG[name]
    command, env = app_command(name)
    return supervise(name, command, env, f"http://127.0.0.1:{settings['port']}", (settings['host'], settings['port']),
                     prepare=lambda: prepare_app(name))


def status():
    rows = {}
    for name, row in load().items():
        entry = {'running': alive(row), 'pid': row['pid']}
        if row.get('supervisor'):
            entry.update(supervisor=row['supervisor']['pid'], supervised=supervisor_of(row) is not None, unit=row['supervisor'].get('unit'))
        rows[name] = entry
    for name in CFG.get('systemd', {}):
        unit = managed_unit(name)
        if unit:
            entry = rows.setdefault(name, {'running': False, 'pid': None})
            entry.update(unit=unit, unitState=unit_properties(unit).get('ActiveState'))
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['database-up', 'restore-review-prepare', 'restore-review-up', 'restore-review-restart', 'restore-review-stop', 'backup-database', 'public-client-delivery-stage', 'public-client-delivery-activate', 'public-client-delivery-rollback', 'public-client-build', 'public-client-stage', 'public-client-activate', 'public-client-rollback', 'public-client-deploy', 'public-client-up', 'public-client-stop', 'public-client-proxy', 'auth-https-setup', 'auth-https-status', 'auth-https-stop', 'keycloak-theme-status', 'keycloak-theme-stage', 'keycloak-theme-activate', 'keycloak-theme-rollback', 'keycloak-setup', 'keycloak-start', 'keycloak-stop', 'keycloak-status', 'keycloak-bootstrap', 'keycloak-authoring', 'keycloak-game-origin', 'keycloak-repair-cache', 'keycloak-review-grant', 'keycloak-review-revoke', 'keycloak-rotate-review-password', 'keycloak-shared-review-account', 'keycloak-native-public-review-account', 'keycloak-development-review-account', 'keycloak-development-review-grant', 'keycloak-development-review-revoke', 'setup', 'up', 'up-client', 'up-dashboard', 'down', 'stop-client', 'stop-dashboard', 'status', 'build-world', 'generate', 'publish', 'publish-review', 'env-list', 'env-set', 'export-equipment', 'export-materials', 'export-crew-items', 'export-inventory-icons', 'mcp', 'smoke-prepare', 'smoke-update', 'smoke', 'smoke-restart', 'smoke-auth-admission', 'restart-database', 'backup', *(f'{name}-serve' for name in SERVE)])
    parser.add_argument('--theme-revision', help='Immutable installed theme name; keycloak-theme-activate/rollback only')
    parser.add_argument('--theme-artifact-sha256', help='Reviewed complete theme archive digest')
    parser.add_argument('--expected-client-theme', help='Current sidereal-game login theme, or __realm_default__')
    parser.add_argument('--theme-operation-id', help='32-character hex operation ID; reuse for rollback')
    parser.add_argument('--review-name', help='Named additive test database suffix; publish-review only')
    parser.add_argument('--client-artifact', help='Pinned prebuilt client directory with its <name>.source.json beside it; public-client-stage only')
    parser.add_argument('--client-artifact-sha256', help='Required complete tree digest with --client-artifact')
    parser.add_argument('--expected-live-client-sha256', help='Required live digest together with expected staged digest; public-client-activate only')
    parser.add_argument('--expected-staged-client-sha256', help='Exact reviewed staged digest; public-client-activate only')
    parser.add_argument('--module-artifact', help='Pinned compiled JS/WASM; publish-review only')
    parser.add_argument('--artifact-sha256', help='Required digest with --module-artifact')
    parser.add_argument('--capacity', action='store_true', help='Run isolated 50/100-client SDK replication baseline')
    parser.add_argument('--clients', type=int, choices=(50, 100), help='Distinct SDK actors for --capacity only')
    parser.add_argument('--prefab', action='store_true', help='Assign, walk and fly a developer prefab ship in an isolated module copy')
    parser.add_argument('--smoke-name', help='Separate named smoke database; additive publication, never reset')
    parser.add_argument('--fresh-smoke', action='store_true', help='Reserve an unused numbered fixture for a named smoke run; never reset')
    parser.add_argument('--group', help='Smoke group(s) to run (ships, inventory, combat, station, yard, comma-separated, or all); smoke only')
    parser.add_argument('--parallel', action='store_true', help='Run selected smoke groups side by side in separate isolated -smoke databases; smoke only')
    parser.add_argument('--private-server', action='store_true', help='Start a private throw-away SpacetimeDB server off port 3100 for this smoke run; smoke only')
    parser.add_argument('--world-module', type=Path, help='Built world module for smoke groups, as a release publishes it; default: build it')
    parser.add_argument('--private-port', type=int, help='Explicit non-3100 port for --private-server')
    parser.add_argument('--archive', help='Private cold archive; restore-review-prepare only')
    parser.add_argument('--expected-sha256', help='Pinned cold archive digest; restore-review-prepare only')
    parser.add_argument('--database', help='Explicit database name; env-list and env-set only')
    parser.add_argument('--operator-identity', help='64-lowercase-hex non-zero deployment operator identity; env-set only')
    parser.add_argument('--unset-operator-identity', action='store_true', help='Remove stored SIDEREAL_OPERATOR_IDENTITY override; env-set only')
    args = parser.parse_args()
    command = args.command
    theme_args = (args.theme_revision, args.theme_artifact_sha256, args.expected_client_theme, args.theme_operation_id)
    if any(theme_args) and command not in ('keycloak-theme-activate', 'keycloak-theme-rollback'):
        parser.error('Theme mutation arguments require keycloak-theme-activate or keycloak-theme-rollback')
    if command in ('keycloak-theme-activate', 'keycloak-theme-rollback') and not all(theme_args):
        parser.error('Theme mutation requires all four pinned revision, digest, expected theme and operation arguments')
    if (args.archive is not None or args.expected_sha256 is not None) and command != 'restore-review-prepare':
        parser.error('Recovery archive arguments are valid only for restore-review-prepare')
    if args.prefab and (command != 'smoke' or not args.fresh_smoke or not args.smoke_name):
        parser.error('--prefab requires smoke --smoke-name LABEL --fresh-smoke')
    if args.capacity and (command != 'smoke' or not args.fresh_smoke or not args.smoke_name or args.clients is None or args.prefab):
        parser.error('--capacity requires smoke --clients 50|100 --smoke-name LABEL --fresh-smoke')
    if args.clients is not None and not args.capacity:
        parser.error('--clients requires --capacity')
    if args.world_module is not None and (command != 'smoke' or not (args.group or args.parallel or args.private_server) or not args.world_module.is_file()):
        parser.error('--world-module needs an existing file and smoke with --group, --parallel or --private-server')
    if (args.group is not None or args.parallel or args.private_server or args.private_port is not None) and command != 'smoke':
        parser.error('--group, --parallel, --private-server and --private-port require the smoke command')
    if (args.group is not None or args.parallel) and (args.prefab or args.capacity):
        parser.error('--group and --parallel cannot be combined with --prefab or --capacity')
    if args.private_port is not None and not args.private_server:
        parser.error('--private-port requires --private-server')
    smoke_database = CFG['project']['database'] + '-smoke'
    if args.smoke_name is not None:
        if command not in ('smoke', 'smoke-restart', 'smoke-auth-admission', 'smoke-update', 'env-list', 'env-set') or not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,39}', args.smoke_name):
            parser.error('--smoke-name requires a smoke or env command and lowercase name of at most 40 characters')
        smoke_database = CFG['project']['database'] + '-' + args.smoke_name + '-smoke'
    if args.fresh_smoke and (command != 'smoke' or not args.smoke_name or len(args.smoke_name) > 32):
        parser.error('--fresh-smoke requires smoke --smoke-name with a label of at most32 characters; restart reuses the printed name')
    if args.module_artifact is not None or args.artifact_sha256 is not None:
        if command != 'publish-review' or not args.module_artifact or not args.artifact_sha256:
            parser.error('Pinned module artifact and SHA-256 are paired publish-review-only arguments')
    if args.client_artifact is not None or args.client_artifact_sha256 is not None:
        if command != 'public-client-stage' or not args.client_artifact or not args.client_artifact_sha256:
            parser.error('Prebuilt client path and SHA-256 are paired public-client-stage-only arguments')
    if args.expected_live_client_sha256 is not None or args.expected_staged_client_sha256 is not None:
        if command != 'public-client-activate' or not args.expected_live_client_sha256 or not args.expected_staged_client_sha256:
            parser.error('Expected live and staged digests are paired public-client-activate-only arguments')
    if args.review_name is not None and command not in ('publish-review', 'env-list', 'env-set'):
        parser.error('--review-name is valid only for publish-review, env-list or env-set')
    if args.review_name is not None and command in ('env-list', 'env-set') and not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,39}', args.review_name):
        parser.error('--review-name requires a lowercase name of at most 40 characters')
    if args.database is not None and command not in ('env-list', 'env-set'):
        parser.error('--database is valid only for env-list or env-set')
    if args.database is not None and not DATABASE_NAME_RE.fullmatch(args.database):
        parser.error('--database requires a lowercase database name of at most 63 characters')
    if (args.operator_identity is not None or args.unset_operator_identity) and command != 'env-set':
        parser.error('--operator-identity and --unset-operator-identity are valid only for env-set')
    if command in ('env-list', 'env-set'):
        selectors = [x for x in (args.database, args.smoke_name, args.review_name) if x is not None]
        if len(selectors) > 1:
            parser.error('Specify at most one of --database, --smoke-name or --review-name')
        if command == 'env-set':
            if not selectors:
                parser.error('env-set requires an explicit target (--smoke-name, --review-name or --database)')
            if (args.operator_identity is not None) == bool(args.unset_operator_identity):
                parser.error('env-set requires exactly one of --operator-identity or --unset-operator-identity')
            if args.operator_identity is not None:
                try:
                    validate_operator_identity(args.operator_identity)
                except ValueError as error:
                    parser.error(str(error))
    # --private-server starts a server of its own; every publish to it is checked again.
    if command in SMOKE_COMMANDS and not (args.private_server or args.capacity):
        require_isolated_smoke_target(DB_URL)
    if command.endswith('-serve'):
        return serve(command.removesuffix('-serve'))
    if command.startswith('restore-review-'):
        from restore_review import command as restore_command
        restore_command(command.removeprefix('restore-review-'), sys.modules[__name__], args.archive, args.expected_sha256)
    elif command.startswith('public-client-'):
        if command == 'public-client-stop':
            down('public-client')
        else:
            from public_client import command as public_command
            expected = {} if args.expected_live_client_sha256 is None else {'expected_live_sha256': args.expected_live_client_sha256, 'expected_staged_sha256': args.expected_staged_client_sha256}
            public_command(command.removeprefix('public-client-'), CFG, sys.modules[__name__], artifact=args.client_artifact, artifact_sha256=args.client_artifact_sha256, **expected)
    elif command.startswith('auth-https-'):
        from auth_https import command as auth_https_command
        auth_https_command(command.removeprefix('auth-https-'), CFG)
    elif command.startswith('keycloak-'):
        from keycloak_service import command as keycloak_command
        keycloak_command(command.removeprefix('keycloak-'), theme_revision=args.theme_revision,
            expected_client_theme=args.expected_client_theme, theme_artifact_sha256=args.theme_artifact_sha256,
            theme_operation_id=args.theme_operation_id)
    elif command == 'setup':
        if not (TOOLS / 'bin' / CFG['project']['spacetime_version'] / 'spacetimedb-cli').exists():
            installer = STATE / 'install-spacetime.sh'
            urllib.request.urlretrieve('https://install.spacetimedb.com', installer)
            run(['sh', str(installer), '--root-dir', str(TOOLS), '--yes'])
            cli('version', 'install', CFG['project']['spacetime_version'])
        cli('version', 'use', CFG['project']['spacetime_version'])
        print('Pinned local SpacetimeDB ready; no global PATH changes.')
    elif command == 'build-world':
        run(['npm', 'run', 'typecheck', '--workspace', '@sidereal/world'])
        cli('build', '--module-path', 'packages/world')
    elif command == 'generate':
        cli('generate', '--lang', 'typescript', '--out-dir', 'packages/net/src/generated', '--module-path', 'packages/world', '--yes')
    elif command == 'publish':
        publish()
    elif command == 'publish-review':
        if not args.review_name or not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,39}', args.review_name):
            parser.error('publish-review requires a lowercase --review-name of at most40 characters')
        if args.module_artifact:
            from review_module import publish as publish_artifact
            print(json.dumps(publish_artifact(sys.modules[__name__], args.review_name, args.module_artifact, args.artifact_sha256)))
        else:
            publish(CFG['project']['database'] + '-review-' + args.review_name, reset=False)
    elif command == 'env-list':
        target = args.database or (smoke_database if args.smoke_name else (CFG['project']['database'] + '-review-' + args.review_name if args.review_name else CFG['project']['database']))
        env_list(target)
    elif command == 'env-set':
        target = args.database or (smoke_database if args.smoke_name else CFG['project']['database'] + '-review-' + args.review_name)
        env_set(target, operator_identity=args.operator_identity, unset_operator_identity=args.unset_operator_identity)
    elif command == 'smoke-update':
        publish(smoke_database, reset=False)
    elif command == 'smoke-prepare':
        publish(CFG['project']['database'] + '-smoke', reset=True)
    elif command in ('smoke', 'smoke-restart', 'smoke-auth-admission'):
        if args.capacity:
            from capacity_smoke_module import publish as publish_capacity, finalize_driver_run, validate_target
            from fresh_smoke import reserve
            from smoke_groups import private_smoke_server, pick_private_port
            from types import SimpleNamespace
            require_development()
            host = '127.0.0.1'
            port = pick_private_port(host, args.private_port)
            private_url = f'http://{host}:{port}'
            require_isolated_smoke_target(private_url)
            # Keep the configured lifecycle untouched, including on failed startup.
            target = SimpleNamespace(
                ROOT=ROOT, STATE=STATE, DB_URL=private_url, cli=cli, run=run,
                CFG={**CFG, 'server': {'host': host, 'port': port}},
                load=load, alive=alive, ensure_local_cli_identity=ensure_local_cli_identity, cli_env=cli_env,
                OPERATOR_IDENTITY_ENV_KEY=OPERATOR_IDENTITY_ENV_KEY,
            )
            validate_target(target)
            with private_smoke_server(sys.modules[__name__], host=host, port=port) as url:
                if url != private_url:
                    raise RuntimeError('Capacity server address changed')
                fixture = reserve(target, args.smoke_name)
                print(json.dumps({'freshCapacitySmoke': fixture}), flush=True)
                bindings = publish_capacity(target, fixture['database'], fixture['evidenceDirectory'])
                import hashlib
                driver_paths = sorted([*list((ROOT/'packages/net/src').rglob('*.ts')), *list((ROOT/'scripts').glob('capacity-*.ts')), ROOT/'scripts/capacity_smoke_module.py', ROOT/'scripts/dev.py', ROOT/'package-lock.json'])
                driver_hashes = {path.relative_to(ROOT).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest() for path in driver_paths}
                driver_manifest = Path(fixture['evidenceDirectory']) / 'capacity-driver-manifest.json'
                driver_manifest.write_text(json.dumps(driver_hashes, sort_keys=True, indent=2) + '\n')
                driver_manifest.chmod(0o600)
                driver_digest = hashlib.sha256(driver_manifest.read_bytes()).hexdigest()
                env = os.environ.copy()
                manifest = Path(fixture['evidenceDirectory']) / 'capacity-module-manifest.json'
                env['SIDEREAL_CAPACITY_MODULE_SHA256'] = hashlib.sha256(manifest.read_bytes()).hexdigest()
                env.update(SIDEREAL_CAPACITY_DRIVER_SHA256=driver_digest, SIDEREAL_SMOKE_URL=private_url, SIDEREAL_SMOKE_DATABASE=fixture['database'],
                           SIDEREAL_SMOKE_EVIDENCE_DIR=fixture['evidenceDirectory'],
                           SIDEREAL_IFCS_TEST_BINDINGS=bindings, SIDEREAL_CAPACITY_CLIENTS=str(args.clients))
                driver_failed = False
                try:
                    run([str(ROOT/'node_modules/.bin/tsx'), 'scripts/capacity-smoke.ts'], env=env, stderr=subprocess.DEVNULL)
                except subprocess.CalledProcessError:
                    driver_failed = True
                unchanged, driver_status = finalize_driver_run(ROOT, fixture['evidenceDirectory'], driver_hashes, driver_failed=driver_failed)
                if not unchanged:
                    raise RuntimeError('Capacity driver sources changed during run')
                if driver_failed or driver_status != 'passed':
                    raise RuntimeError('Capacity driver failed; inspect the sanitized capacity-result.json') from None
            return
        if command == 'smoke' and (args.group is not None or args.parallel or args.private_server) and not args.prefab and not args.capacity:
            from smoke_groups import parse_groups, private_smoke_server, run_smoke_groups
            try:
                selected_groups = parse_groups(args.group)
            except ValueError as error:
                parser.error(str(error))
            if args.private_server:
                with private_smoke_server(sys.modules[__name__], port=args.private_port) as private_url:
                    run_smoke_groups(
                        sys.modules[__name__],
                        selected_groups,
                        url=private_url,
                        smoke_name=args.smoke_name,
                        parallel=args.parallel,
                        reset=args.smoke_name is None,
                        module=args.world_module,
                    )
            else:
                run_smoke_groups(
                    sys.modules[__name__],
                    selected_groups,
                    url=DB_URL,
                    smoke_name=args.smoke_name,
                    parallel=args.parallel,
                    reset=args.smoke_name is None,
                    module=args.world_module,
                )
            return
        evidence = None
        if args.fresh_smoke:
            from fresh_smoke import reserve
            fixture = reserve(sys.modules[__name__], args.smoke_name)
            smoke_database = fixture['database']
            evidence = fixture['evidenceDirectory']
            print(json.dumps({'freshSmoke': fixture, 'restartCommand': 'python3 scripts/dev.py smoke-restart --smoke-name ' + fixture['smokeName']}), flush=True)
        elif args.smoke_name:
            from fresh_smoke import evidence_directory
            evidence = evidence_directory(sys.modules[__name__], smoke_database)
            if evidence and command == 'smoke':
                raise RuntimeError('Reserved fresh fixture already exists; use a new --fresh-smoke run or smoke-restart for persistence')
        ifcs_bindings = None
        if command == 'smoke':
            if args.prefab:
                from prefab_smoke_module import publish as publish_prefab_smoke
                ifcs_bindings = publish_prefab_smoke(sys.modules[__name__], smoke_database, evidence)
            else:
                publish(smoke_database, reset=args.smoke_name is None)
        env = os.environ.copy()
        env.update(SIDEREAL_SMOKE_URL=DB_URL, SIDEREAL_SMOKE_DATABASE=smoke_database)
        if evidence:
            env['SIDEREAL_SMOKE_EVIDENCE_DIR'] = evidence
        else:
            env.pop('SIDEREAL_SMOKE_EVIDENCE_DIR', None)
        if ifcs_bindings:
            env['SIDEREAL_IFCS_TEST_BINDINGS'] = ifcs_bindings
        arguments = ['--verify-restart'] if command == 'smoke-restart' else []
        script = 'scripts/prefab-smoke.ts' if args.prefab else ('scripts/auth-admission-smoke.ts' if command == 'smoke-auth-admission' else 'scripts/smoke.ts')
        run([str(ROOT/'node_modules/.bin/tsx'), script, *arguments], env=env)
    elif command == 'database-up':
        database_up(publish_module=False)
    elif command == 'restart-database':
        require_development()
        previous = load().get('database')
        if not previous or not alive(previous):
            raise RuntimeError('A managed running database is required for restart proof.')
        down('database')
        database_up(publish_module=False)
        current = load()['database']
        print(json.dumps({'database_restarted': True, 'previous_pid': previous['pid'], 'current_pid': current['pid'], 'module_published': False,
                          'systemd_unit': (current.get('supervisor') or {}).get('unit')}))
    elif command == 'down':
        down()
    elif command.startswith('stop-'):
        down(command.removeprefix('stop-'))
    elif command == 'status':
        print(json.dumps(status(), indent=2))
        for name in ['client', 'dashboard']:
            print(f'{name}: http://localhost:{CFG[name]["port"]}')
        print(f'Database: {DB_URL}')
    elif command.startswith('up'):
        if command != 'up-dashboard':
            database_up()
        for name in (['client', 'dashboard'] if command == 'up' else [command.removeprefix('up-')]):
            app_up(name)
    elif command == 'export-equipment':
        run([CFG['art']['blender'], '--background', '--factory-startup', '--python-exit-code', '1', '--python', 'scripts/build_equipment_source.py'])
    elif command == 'export-materials':
        # Brushed-metal maps and the frontier-workshop HDR (assets/runtime/materials); no-op when the recipe is unchanged.
        run([CFG['art']['blender'], '--background', '--factory-startup', '--python-exit-code', '1', '--python', 'scripts/build_metal_materials.py'])
    elif command == 'export-crew-items':
        # Proposal art kit (unpublished): GLBs, content JSON, source .blend, icons and review renders.
        run([CFG['art']['blender'], '--background', '--factory-startup', '--python-exit-code', '1', '--python',
             'scripts/art_library/crew_items/build.py', '--', '--renders', str(ROOT/'.runtime/crew-items-r001-renders'),
             '--sheets', 'icons,held'])
    elif command == 'export-inventory-icons':
        run([CFG['art']['blender'], '--background', '--factory-startup', '--python-exit-code', '1', '--python', 'scripts/build_inventory_icons.py'])
    elif command == 'mcp':
        run([sys.executable, 'scripts/blender_mcp.py'])
    elif command == 'backup-database':
        from release_backup import backup_database
        backup_database(sys.modules[__name__])
    elif command == 'backup':
        if any(alive(row) for row in load().values()):
            raise RuntimeError('Stop the new stack before a consistent cold backup.')
        import tarfile
        destination = STATE / f'world-{time.strftime("%Y%m%d-%H%M%S")}.tar.gz'
        with tarfile.open(destination, 'w:gz') as archive:
            archive.add(ROOT / '.spacetime-data', arcname='database')
        destination.chmod(0o600)
        print(f'Private cold backup: {destination}')


if __name__ == '__main__':
    try:
        sys.exit(main() or 0)
    except (RuntimeError, subprocess.CalledProcessError, OSError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
