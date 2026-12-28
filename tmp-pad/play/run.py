"""The real client in a browser against a throw-away server (never port 3100), following command files in cmd/."""
import os, signal, subprocess, sys, time, fcntl
R='__REPO__'; P='__REPO__/tmp-pad/play'
os.chdir(R); os.environ['SIDEREAL_SYSTEMD']='off'; sys.path.insert(0, R+'/scripts')
import dev, smoke_groups
DB='play-e2e-smoke'; vite=None
with smoke_groups.private_smoke_server(dev) as url:
    assert ':3100' not in url and ':3200' not in url
    env=smoke_groups._smoke_env_for_url(dev, url)
    with open('/tmp/publish.lock','w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX); smoke_groups._publish_group_database(dev, DB, url, reset=False, env=env)
    e=os.environ|{'SIDEREAL_SMOKE_URL':url,'SIDEREAL_SMOKE_DATABASE':DB,'PLAY_URL':url,'PLAY_DB':DB,'VITE_DATABASE':DB}
    subprocess.run(['npx','tsx',P+'/op.mts','starter',os.environ.get('PLAY_PREFAB','fed.s.wren-plan')],check=True,env=e,stdin=subprocess.DEVNULL)
    try:
        vite=subprocess.Popen(['node','node_modules/vite/bin/vite.js','apps/client','--config',P+'/vite.config.ts','--host','::1','--port','5817','--strictPort'],stdout=open(P+'/vite.log','w'),stderr=subprocess.STDOUT,start_new_session=True,env=e)
        time.sleep(8)
        code=subprocess.run(['node',P+'/run.mjs'],timeout=6000,env=e).returncode
    finally:
        if vite: os.killpg(vite.pid, signal.SIGTERM)
print('play finished',code); sys.exit(code)
