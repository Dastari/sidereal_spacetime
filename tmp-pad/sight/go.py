import os,sys,shutil
from pathlib import Path
if os.environ.get("RUNNER_ENVIRONMENT")!="github-hosted": raise RuntimeError("Requires a hosted runner")
root=Path.cwd()
fixture=root/'tmp-pad'/'sight'
scratch=root/'.sight'
scratch.mkdir(exist_ok=True)
sys.path.insert(0,str(root/'scripts'))
import crowd
from crowd import dev, private_smoke_server,_publish_group_database,_smoke_env_for_url
dev.require_development()
side=sys.argv[1]
os.environ.update(SIDEREAL_SCRATCH=str(scratch))
source=root/'packages/world/src/index.ts'
base=source.read_text()
prepare=crowd.PREPARE.split("export const crowdRing")[0]
def module():
 try:
  source.write_text(base+prepare+(fixture/'fields').read_text())
  dev.run(['npm','run','world:build'])
 finally: source.write_text(base)
 return root/'packages/world/dist/bundle.js'
bundle=module()
db='crowd-smoke'
def published(url):
 _publish_group_database(dev,db,url,reset=False,env=_smoke_env_for_url(dev,url),module=bundle)
 return dict(os.environ,SIDEREAL_SMOKE_URL=url,SIDEREAL_SMOKE_DATABASE=db,SIDE=side)
def film():
 import subprocess
 shutil.copy(fixture/'play',root/'scripts/sight-play.ts')
 shutil.copy(fixture/'vite',scratch/'vite.config.ts')
 with private_smoke_server(dev,host='127.0.0.1') as url:
  play=published(url)
  dev.CFG['client'].update(port=54267,host='127.0.0.1')
  dev.DB_URL=url
  dev.CFG['project']['database']=db
  cmd,env=dev.app_command('client')
  cmd[cmd.index('apps/client/vite.config.ts')]='.sight/vite.config.ts'
  app=subprocess.Popen(cmd,env=env)
  try:dev.run(['node_modules/.bin/tsx','scripts/sight-play.ts','2','space'],env=play)
  finally:
   app.terminate()
   app.wait()
(root/'out').mkdir(exist_ok=True)
film()
