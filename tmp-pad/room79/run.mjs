import {startHarness,launchChrome,cdp,sleep} from '../../scripts/prefab-render-harness/cdp.mjs'
import {writeFileSync,mkdirSync} from 'node:fs'
import assert from 'node:assert/strict'
const shots='tmp-pad/room79/shots';mkdirSync(shots,{recursive:true})
const server=await startHarness(5848)
let chrome,client
try{
 const c=await launchChrome(960,600);chrome=c.chrome;client=await cdp(c.endpoint)
 const {targetId}=await client.send('Target.createTarget',{url:'about:blank'})
 const {sessionId}=await client.send('Target.attachToTarget',{targetId,flatten:true})
 const send=(m,p={})=>client.send(m,p,sessionId)
 const errors=[]
 client.on(m=>{if(m.sessionId!==sessionId)return
 if(m.method==='Runtime.exceptionThrown'||m.method==='Runtime.consoleAPICalled'&&m.params.type==='error'){
 const e=m.params.exceptionDetails?.exception?.description??m.params.args?.map(a=>a.value??a.description).join(' ')??'exception'
 console.log('ERROR',e.slice(0,450));errors.push(e.slice(0,150))}})
 const ev=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
 await send('Runtime.enable');await send('Page.enable');await send('Emulation.setFocusEmulationEnabled',{enabled:true})
 await send('Page.navigate',{url:'http://127.0.0.1:5848/station-kit.html?backend=webgl&quality=medium&roomAhead=1&glow=0&lines=0'})
 for(let i=0;i<200;i++){await sleep(1000);const r=await ev('window.__kitError||window.__kitReady').catch(()=>false);if(r===true)break;if(r)throw Error(r)}
 console.log('loaded',await ev('window.__kitReady'))
 const save=async (name,exp)=>{const {png,...info}=await ev(exp);console.log(name,JSON.stringify(info).slice(0,1000));if(png)writeFileSync(shots+'/'+name+'.png',Buffer.from(png.split(',')[1],'base64'));return info}
 await ev(`(async()=>{
 const {world,tick,adjust,engine,station,scene,drawing,state}=__kit;
 const wait=ms=>new Promise(r=>setTimeout(r,ms))
 Object.assign(window,{log:[],missing:[],frames:0})
 const ui=await import('/@fs${process.cwd()}/packages/render/src/render-quality.ts')
 window.pause=true
 ui.stationIdleInput(scene,()=>!window.pause)
 window.gaps=[];window.go=async(x,orbit=0,ms=50)=>{
   adjust(x,80,orbit);tick(ms);await wait(5);frames++;
   const r=window.lastRoom
   if(!r)return
   if(!r.first&&r.own&&r.enabled){
    const n=scene.getTransformNodeByName('station-room:'+r.own)
    if(!n?.isEnabled()||!n.getChildMeshes().some(m=>m.isEnabled()&&m.isVisible&&m.getTotalVertices()>0)) gaps.push([frames,r.own,r.x])
   }
   if(r.own!==log.at(-1)?.own)log.push({own:r.own,x:r.x,frame:frames})
   if(!r.first&&(r.absent||r.missing.length))missing.push([frames,r.own,r.x,r.missing])
 }
 window.shot=async()=>{
  drawing(true);for(let i=0;i<3;i++){tick(33);await wait(25)}
  tick(33);const png=document.getElementById('view').toDataURL()
  drawing(false);return {png,drawn:scene.getActiveMeshes().length,hero:lastRoom,builds:startedIdle.length}
 }
 drawing(false)
 for(let i=0;i<550;i++){await go(134,0,100);if(i>65&&lastRoom?.enabled&&!lastRoom.first&&lastRoom.own&&!lastRoom.absent&&!lastRoom.missing.length)break}
 })()`)
 const first=await save('hall','shot()')
 const motion=await ev(`(async()=>{
  window.missing=[];window.gaps=[];window.log=[];window.pause=false;
  for(let i=0;i<45;i++)await go(134,0,100)
  const before=startedIdle.length
  for(let i=0;i<49;i++)await go(134,15,100)
  const turned=startedIdle.length
  for(let i=0;i<110;i++)await go(134,15,100)
  const rested=startedIdle.length
  for(let i=1;i<=200;i++)await go(134-i*.2,15)
  return {before,turned,rested,walked:startedIdle.length,steps:startedIdle.slice(0,4),log,missing:missing.slice(0,3)}
 })()`);console.log('motion',JSON.stringify(motion))
 await save('next','shot()')
 const back=await ev(`(async()=>{
  const start=startedIdle.length
  for(let i=1;i<=200;i++)await go(94+i*.2,15)
  return {start,after:startedIdle.length,log,missing:missing.slice(0,8),gaps:gaps.slice(0,5),min:Math.min(...startedIdle.map(a=>a[2]))}
 })()`)
 console.log('back',JSON.stringify(back))
 await save('back','shot()')
 const boarded=await save('board',`(async()=>{
  const {world,tick,scene,drawing}=__kit
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  const [{HULL_ACCESS_SOURCE:doc},{defaultPrefabComponentCatalog},{prefabConstructionDocument}]=await Promise.all([
   import('/@fs${process.cwd()}/packages/content/src/hull-access-profile.ts'),
   import('/@fs${process.cwd()}/packages/content/src/ship-prefab-catalog.ts'),
   import('/@fs${process.cwd()}/packages/sim/src/prefab-construction.ts')])
  const model=prefabConstructionDocument(doc,defaultPrefabComponentCatalog()), deckId=model.layout.decks[0].id
  const construction={instanceId:model.layout.id,documentJson:JSON.stringify(model),deckId,visitId:'fixture-visit',furnishingsJson:'{}',furnishingRevision:1n}
  const input={construction,authoredFlightEffects:true}
  world.prepareVessel({input})
  for(let i=0;i<150;i++){await go(134,15,100);await wait(12)}
  const spare=lastRoom.spare, nodes=scene.transformNodes.filter(n=>spare.includes(n.name.replace(/^station-room:/,'')))
  let done=false,err=''
  window.boarding=true;world.setVessel(input).then(r=>done=r).catch(e=>err=String(e))
  const ship={heading:0,x:0,y:0,localX:0,localY:0,interior:true,inspect:false,grid:false,constructionDeckId:deckId,constructionSupportElevation:.1875,crewAppearance:{outfit:'engineer'},bodies:[]}
  for(let i=0;i<420;i++){world.update(ship);tick(50);await wait(15);if(err||done&&world.deckPrepared(construction.instanceId)&&i>60)break}
  const prepared=world.deckPrepared(construction.instanceId)
  scene.activeCamera.target.set(0,.8,0)
  return {...await shot(),spare,retained:nodes.filter(n=>!n.isDisposed()).length,prepared,done,err}
 })()`)
 console.log('console errors',errors.length)
 assert.equal(errors.length,0);assert.equal(motion.turned,0);assert.equal(motion.rested,motion.walked);assert.equal(back.missing.length,0);assert.equal(back.gaps.length,0);assert.equal(back.start,back.after);assert.ok(back.start>0&&back.min>=5)
 assert.ok(back.log.length>=3);assert.ok(boarded.done&&boarded.prepared&&!boarded.err);assert.equal(boarded.retained,0)
 console.log('WALK-PASS')
}finally{client?.close?.();chrome?.kill();server?.kill()}
