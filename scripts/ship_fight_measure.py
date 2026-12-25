"""Measure a fight of six ships on a throw-away server, never port 3100 (see ship-fight-measure.ts)."""
import os
import subprocess
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dev
import smoke_groups

DATABASE = dev.CFG['project']['database'] + '-fight-smoke'

with smoke_groups.private_smoke_server(dev) as url:
    smoke_groups._publish_group_database(
        dev, DATABASE, url, reset=False, env=smoke_groups._smoke_env_for_url(dev, url))
    if '--metric-names' in sys.argv:
        text = urllib.request.urlopen(url + '/v1/metrics', timeout=5).read().decode()
        print('\n'.join(sorted({line.split()[2] for line in text.splitlines() if line.startswith('# TYPE')})))
    env = os.environ | {'SIDEREAL_SMOKE_URL': url, 'SIDEREAL_SMOKE_DATABASE': DATABASE}
    sys.exit(subprocess.run(
        [str(dev.ROOT / 'node_modules/.bin/tsx'), 'scripts/ship-fight-measure.ts'],
        cwd=dev.ROOT, env=env).returncode)
