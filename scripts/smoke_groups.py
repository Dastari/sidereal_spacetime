"""Grouped and parallel isolated smoke execution (#970).

Never targets port 3100 or the live database. Each group gets its own isolated
`-smoke` database so groups can run side by side without clobbering each other,
and a fault in one group never cancels the others.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import time
from urllib.parse import urlparse

SMOKE_GROUPS = ('ships', 'inventory', 'combat', 'station')
PRIVATE_SMOKE_HOST = '127.0.0.2'


def parse_groups(spec):
    """Parse a comma-separated group list or 'all' into canonical unique group names."""
    if not spec:
        return list(SMOKE_GROUPS)
    parts = [part.strip() for part in spec.split(',') if part.strip()]
    if not parts:
        raise ValueError(f'Smoke group selector cannot be empty; valid: {", ".join(SMOKE_GROUPS)}, all')
    selected = []
    for part in parts:
        if part == 'all':
            for group in SMOKE_GROUPS:
                if group not in selected:
                    selected.append(group)
        elif part in SMOKE_GROUPS:
            if part not in selected:
                selected.append(part)
        else:
            raise ValueError(f'Unknown smoke group {part!r}; valid: {", ".join(SMOKE_GROUPS)}, all')
    return selected


def group_database_name(base_database, group, smoke_name=None):
    if group not in SMOKE_GROUPS:
        raise ValueError(f'Unknown smoke group {group!r}')
    suffix = f'{smoke_name}-{group}' if smoke_name else group
    database = f'{base_database}-{suffix}-smoke'
    if len(database) > 63:
        raise ValueError(f'Smoke database name exceeds 63 characters: {database}')
    return database


def refuse_live_port(url):
    parsed = urlparse(url)
    if parsed.port == 3100:
        raise RuntimeError(
            'Refusing smoke run against live port 3100. Pass --private-server or configure an isolated port.'
        )


def pick_private_port(host=PRIVATE_SMOKE_HOST, requested=None):
    if requested is not None:
        if int(requested) == 3100 or not (1024 <= int(requested) <= 65535):
            raise ValueError('Private smoke port must be between 1024 and 65535 and never 3100')
        return int(requested)
    for _ in range(32):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind((host, 0))
            port = sock.getsockname()[1]
        if port != 3100:
            return port
    raise RuntimeError('Unable to allocate an ephemeral non-3100 port for private smoke server')


@contextmanager
def private_smoke_server(dev_module, *, host=PRIVATE_SMOKE_HOST, port=None):
    """Launch a throw-away SpacetimeDB instance on a private non-3100 port and clean it up."""
    chosen_port = pick_private_port(host, port)
    url = f'http://{host}:{chosen_port}'
    refuse_live_port(url)
    data_dir = dev_module.STATE / f'private-smoke-{os.getpid()}-{chosen_port}'
    shutil.rmtree(data_dir, ignore_errors=True)
    data_dir.mkdir(parents=True, mode=0o700)
    log_path = data_dir / 'spacetimedb.log'
    cmd = dev_module.CLI + [
        'start',
        '--listen-addr', f'{host}:{chosen_port}',
        '--data-dir', str(data_dir),
        '--non-interactive',
    ]
    with log_path.open('wb') as log_file:
        proc = subprocess.Popen(cmd, cwd=dev_module.ROOT, stdout=log_file, stderr=subprocess.STDOUT)
    try:
        dev_module.ready(url + '/v1/ping', f'private-smoke-database:{chosen_port}')
        yield url
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=10)
        shutil.rmtree(data_dir, ignore_errors=True)


def _smoke_env_for_url(dev_module, url):
    module_env = {dev_module.OPERATOR_IDENTITY_ENV_KEY: dev_module.ensure_local_cli_identity(url)}
    if os.environ.get(dev_module.SHOP_TEST_PLAN_ENV_KEY):
        module_env[dev_module.SHOP_TEST_PLAN_ENV_KEY] = os.environ[dev_module.SHOP_TEST_PLAN_ENV_KEY]
    return dev_module.cli_env(module_env)


def _publish_group_database(dev_module, database, url, *, reset, env):
    arguments = [
        'publish', database,
        '--server', url,
        '--module-path', 'packages/world',
        '--yes', '--no-config',
        '--delete-data=always' if reset else '--delete-data=never',
    ]
    dev_module.cli(*arguments, env=env)


def _run_one_group(dev_module, group, database, url, evidence_dir):
    started = time.monotonic()
    print(f'[smoke-runner] START group={group} db={database}', flush=True)
    env = os.environ.copy()
    env.update(SIDEREAL_SMOKE_URL=url, SIDEREAL_SMOKE_DATABASE=database)
    if evidence_dir:
        env['SIDEREAL_SMOKE_EVIDENCE_DIR'] = str(evidence_dir)
    else:
        env.pop('SIDEREAL_SMOKE_EVIDENCE_DIR', None)
    command = [str(dev_module.ROOT / 'node_modules/.bin/tsx'), 'scripts/smoke.ts', '--group', group]
    completed = subprocess.run(command, cwd=dev_module.ROOT, env=env, capture_output=True, text=True)
    duration_s = time.monotonic() - started
    if completed.stdout:
        for line in completed.stdout.splitlines():
            print(f'[{group}] {line}', flush=True)
    if completed.stderr:
        for line in completed.stderr.splitlines():
            print(f'[{group}:err] {line}', flush=True)
    faults = []
    results_root = Path(evidence_dir) if evidence_dir else dev_module.ROOT / '.runtime'
    results_file = results_root / f'smoke-results-{group}.json'
    if results_file.is_file():
        try:
            payload = json.loads(results_file.read_text())
            for item in payload.get('faults', []):
                faults.append(f"[{group}] {item.get('name', '?')}: {item.get('error', 'failed')}")
        except (OSError, ValueError):
            pass
    if completed.returncode != 0 and not faults:
        tail = (completed.stderr or completed.stdout or '').strip().splitlines()
        summary = tail[-1] if tail else f'exit code {completed.returncode}'
        faults.append(f'[{group}] process exited {completed.returncode}: {summary}')
    status = 'PASS' if completed.returncode == 0 and not faults else 'FAIL'
    print(f'[smoke-runner] {status} group={group} ({duration_s:.2f}s)', flush=True)
    return {
        'group': group,
        'database': database,
        'ok': status == 'PASS',
        'durationS': round(duration_s, 2),
        'faults': faults,
    }


def run_smoke_groups(dev_module, groups, *, url, smoke_name=None, parallel=False, evidence=None, reset=True):
    """Publish one private -smoke database per group and execute all selected groups."""
    refuse_live_port(url)
    dev_module.require_development()
    dev_module.run(['npm', 'run', 'typecheck', '--workspace', '@sidereal/world'])
    pub_env = _smoke_env_for_url(dev_module, url)
    base_db = dev_module.CFG['project']['database']
    targets = [(group, group_database_name(base_db, group, smoke_name)) for group in groups]
    for _group, database in targets:
        _publish_group_database(dev_module, database, url, reset=reset, env=pub_env)

    results = []
    if parallel and len(targets) > 1:
        with ThreadPoolExecutor(max_workers=len(targets)) as pool:
            futures = [
                pool.submit(_run_one_group, dev_module, group, database, url, evidence)
                for group, database in targets
            ]
            for future in futures:
                results.append(future.result())
    else:
        for group, database in targets:
            results.append(_run_one_group(dev_module, group, database, url, evidence))

    all_faults = [fault for row in results for fault in row['faults']]
    print('=== Grouped Smoke Summary ===', flush=True)
    for row in results:
        state = 'PASS' if row['ok'] else 'FAIL'
        print(f"  {state} {row['group']} ({row['durationS']:.2f}s, db={row['database']})", flush=True)
    if all_faults:
        print('=== All Faults ===', flush=True)
        for fault in all_faults:
            print(f'  - {fault}', flush=True)
        raise RuntimeError(f'Smoke failed with {len(all_faults)} fault(s) across {sum(not r["ok"] for r in results)} group(s)')
    return results
