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
prepare=crowd.PREPARE.replace('const x = 100000',"""if(index===0){
  const old=ctx.db.systemMapDefinition.id.find(motion.systemId);
  const doc=surveyDoc(motion.systemId);
  const revision=(old?.revision??0n)+1n;
  const row={id:motion.systemId,documentJson:JSON.stringify(doc),revision};
  if(old)ctx.db.systemMapDefinition.id.update(row);else ctx.db.systemMapDefinition.insert(row);
  surveyZones(ctx,doc,revision);
}
const x = index===0 ? 599880-16200 : 100000""").replace('y = 99999','y = index===0 ? 554185-17800 : 99999')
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
def bench():
 test=(root/'scripts/crowd.ts').read_text().replace('const players = await setup();','const players = await setup();\nconsole.log("Field rocks",players[0].c.db.nearbyFieldAsteroids.count());')
 (root/'scripts/sight-test.ts').write_text(test)
 def launched(pid):
  os.environ.update(CROWD_SERVER_PID=str(pid),CROWD_CLOCK_HZ=str(os.sysconf('SC_CLK_TCK')))
 with private_smoke_server(dev,host='127.0.0.1',on_started=launched) as url:
  env=published(url)
  env['GITHUB_STEP_SUMMARY']=str(root/'out'/('cost-'+side))
  dev.run(['node_modules/.bin/tsx','scripts/sight-test.ts','60','space'],env=env)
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
try:bench()
finally:film()
