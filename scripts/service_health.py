"""What `dev.py <name>-serve` watches while a service runs, and what it writes down when one ends (#387).

A process that is still there but no longer answers, a world that no longer steps, and a disk that is
almost full all end the same way: the supervisor stops the service cleanly, says why, and exits with a
failure, so that systemd starts it again after a growing pause.
"""
from pathlib import Path
import json
import os
import re
import shutil
import threading
import time
import urllib.request

GIB = 1024 ** 3
# Exit status of a database that must not write now; systemd tries again until there is room.
DISK_FULL_EXIT = 4
DEFAULTS = {
    'probe_seconds': 10,       # between two questions to the service
    'probe_timeout': 10,       # a busy machine may take this long for one answer
    'hang_seconds': 90,        # no answer at all for this long: restart
    'world_probe_seconds': 60, # the counters are 7 MB of text, so ask seldom
    'world_stall_seconds': 300,  # the world stepped in this run and then stood still for this long: restart
    'disk_warn_gib': 20,
    'disk_stop_gib': 3,        # stop while a clean stop still fits on the disk
    'disk_start_gib': 6,       # more than disk_stop_gib, or it would start and stop in turns
}
KEEP_EXITS = 200


def settings(cfg):
    values = {**DEFAULTS, **cfg.get('recovery', {})}
    unknown = set(values) - set(DEFAULTS)
    if unknown:
        raise ValueError(f'dev.toml [recovery] has unknown settings: {sorted(unknown)}')
    if not values['disk_stop_gib'] < values['disk_start_gib'] <= values['disk_warn_gib']:
        raise ValueError('dev.toml [recovery]: disk_stop_gib < disk_start_gib <= disk_warn_gib')
    return values


def free_gib(path):
    """Free space where `path` is, or where it will be made."""
    path = Path(path)
    while not path.exists():
        path = path.parent
    return shutil.disk_usage(path).free / GIB


def fetch(url, timeout):
    with urllib.request.urlopen(url, timeout=timeout) as response:
        if response.status != 200:
            raise OSError(f'HTTP {response.status}')
        return response.read()


def world_steps(text, identity):
    """Work the world step has used since the server started, or None while the world has not stepped."""
    found = re.search(r'^reducer_wasmtime_fuel_used\{db="%s",reducer="step_world"\} (\d+)' % re.escape(identity), text, re.M)
    return int(found[1]) if found and int(found[1]) else None


class Health:
    """Asks the service in a thread of its own, so that a slow answer never delays a stop.

    `fault()` is a sentence when the service must be started again, else None. A world that is still
    loading has not stepped yet: that is reported and never ends the service, or a long load would
    begin again and again.
    """

    def __init__(self, url, values, *, database_url=None, database=None, disk=None, clock=time.monotonic, get=fetch, free=free_gib):
        self.url, self.values, self.database_url, self.database, self.disk = url, values, database_url, database, disk
        self.clock, self.get, self.free = clock, get, free
        self.answered = clock()
        self.error = None
        self.steps = None
        self.stepped = None
        self.world_asked = None
        self.identity = None
        self.disk_free = None
        self.stalled = False
        self._end = threading.Event()

    def look(self):
        """One round of questions."""
        try:
            self.get(self.url, self.values['probe_timeout'])
            self.answered, self.error = self.clock(), None
        except Exception as error:
            self.error = f'{type(error).__name__}: {error}'
            return
        if self.database and (self.world_asked is None or self.clock() - self.world_asked >= self.values['world_probe_seconds']):
            self.world_asked = self.clock()
            try:
                self.identity = self.identity or self.get(f'{self.database_url}/v1/database/{self.database}/identity', self.values['probe_timeout']).decode().strip()
                steps = world_steps(self.get(f'{self.database_url}/v1/metrics', 30).decode(), self.identity)
            except Exception:
                return  # Not known is not the same as standing still.
            if steps is None:
                self.wake()
            if steps is not None and (steps != self.steps or self.stepped is None):
                self.stepped = self.clock()
            elif steps is not None and self.clock() - self.stepped >= self.values['world_stall_seconds']:
                self.stalled = True
            self.steps = steps

    def wake(self):
        """SpacetimeDB loads a database when somebody first asks for something in it. Without this a world
        stands still after a restart until a player comes, and a world that cannot load goes unseen."""
        try:
            self.get(f'{self.database_url}/v1/database/{self.database}/schema?version=9', 60)
        except Exception as error:
            print(f'the world was asked to load: {type(error).__name__}: {error}', flush=True)

    def start(self):
        def run():
            while not self._end.wait(self.values['probe_seconds']):
                self.look()
        threading.Thread(target=run, daemon=True, name='health').start()

    def end(self):
        self._end.set()

    def disk_full(self):
        if self.disk is None:
            return None
        self.disk_free = self.free(self.disk)
        if self.disk_free < self.values['disk_stop_gib']:
            return f"only {self.disk_free:.1f} GiB are free on the disk of the world; it starts again at {self.values['disk_start_gib']} GiB"
        return None

    def fault(self):
        silent = self.clock() - self.answered
        if silent >= self.values['hang_seconds']:
            return f'no answer for {silent:.0f} s ({self.error or "the question itself hangs"})'
        if self.stalled:
            return f"the world has not stepped for {self.values['world_stall_seconds']} s"
        return None

    def sentence(self):
        parts = ['answers' if self.error is None else f'does not answer: {self.error}']
        if self.database:
            parts.append('world steps' if self.stepped is not None else 'world has not stepped yet')
        if self.disk_free is not None:
            low = self.disk_free < self.values['disk_warn_gib']
            parts.append(f'{self.disk_free:.0f} GiB free' + (' (LOW)' if low else ''))
        return ', '.join(parts)


def process_facts(pid):
    """Memory and control group of a live process. The group names the session that will take it along when it ends."""
    facts = {}
    try:
        for line in Path(f'/proc/{pid}/status').read_text().splitlines():
            if line.startswith(('VmHWM:', 'VmRSS:', 'Threads:')):
                key, value = line.split(':', 1)
                facts[key] = value.strip()
        facts['cgroup'] = Path(f'/proc/{pid}/cgroup').read_text().strip().rsplit(':', 1)[-1]
    except OSError:
        pass
    return facts


def stuck_threads(pid, limit=40):
    """Where the threads of a hung process wait; it must be read before the process is stopped."""
    rows = []
    try:
        for task in sorted(os.listdir(f'/proc/{pid}/task'), key=int)[:limit]:
            base = Path(f'/proc/{pid}/task/{task}')
            state = (base / 'stat').read_text().rsplit(')', 1)[1].split()[0]
            try:
                where = (base / 'wchan').read_text()
            except OSError:
                where = '?'
            rows.append(f"{(base / 'comm').read_text().strip()} {state} {where}")
    except OSError:
        pass
    return rows


def record_exit(folder, entry):
    """Add one line to exits.jsonl; the newest KEEP_EXITS stay. Never the reason that a restart fails."""
    path = Path(folder) / 'exits.jsonl'
    try:
        lines = path.read_text().splitlines()[-(KEEP_EXITS - 1):] if path.exists() else []
        lines.append(json.dumps({'at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), **entry}))
        pending = path.with_name(path.name + '.tmp')
        pending.write_text('\n'.join(lines) + '\n')
        pending.chmod(0o600)
        pending.replace(path)
    except OSError as error:
        print(f'exits.jsonl was not written: {error}', flush=True)
