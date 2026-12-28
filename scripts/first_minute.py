"""What the server does for one player in the first moments after signing in, also after a restart.

A throw-away server on a private port, never port 3100. `python3 scripts/first_minute.py [seconds]`
"""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import dev
import smoke_groups as smoke

DATABASE = 'first-minute-smoke'


def main():
    port = smoke.pick_private_port()
    url = f'http://{smoke.PRIVATE_SMOKE_HOST}:{port}'
    smoke.refuse_live_port(url)
    data = Path(tempfile.mkdtemp(prefix='first-minute-', dir=str(smoke._private_data_root())))
    log = data / 'server.log'

    def start():
        with log.open('ab') as out:
            proc = subprocess.Popen(dev.CLI + ['start', '--listen-addr', url[7:], '--data-dir', str(data), '--non-interactive'],
                                    cwd=dev.ROOT, stdout=out, stderr=subprocess.STDOUT)
        try:
            smoke._wait_private_ping(url, proc, log)
        except BaseException:
            stop(proc)
            raise
        return proc

    def stop(proc):
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(20)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(10)

    env = dict(os.environ, SIDEREAL_SMOKE_URL=url, SIDEREAL_SMOKE_DATABASE=DATABASE, SECONDS=(sys.argv + ['20'])[1],
               TOKEN_FILE=str(data / 'token'))

    def play(*what):
        dev.run(['node_modules/.bin/tsx', 'scripts/first-minute.ts', *what], env=env)

    server = start()
    try:
        smoke._publish_group_database(dev, DATABASE, url, reset=False, env=smoke._smoke_env_for_url(dev, url))
        play('new')
        play('ship')
        stop(server)
        server = start()
        play('ship', 'restarted')
        play('go-to-station')
        play('station')
        stop(server)
        server = start()
        play('station', 'restarted')
    finally:
        stop(server)
        shutil.rmtree(data)


if __name__ == '__main__':
    main()
