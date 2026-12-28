const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch({args:['--no-sandbox']});
try{for(const k of [1,2,4,5,3]){try{
 const p=await b.newPage({viewport:{width:960,height:540},deviceScaleFactor:1.25});
 p.on('pageerror',e=>console.log(e.message));await p.setContent('<style>*{margin:0}canvas{width:100vw;height:100vh;background:#13233a}</style><canvas width="960" height="540"></canvas>');
 await p.addScriptTag({path:__dirname+'/visual.js'});await p.evaluate(k=>window.demo(k),k);await p.waitForTimeout(500);await p.screenshot({path:'tmp-pad/play/shots/fix'+k+'.png'});await p.close();
}catch(e){console.log(k,String(e));process.exitCode=1}}}finally{await b.close()}})()
