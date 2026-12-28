const { chromium } = require("playwright");
const fs = require("node:fs");
const sleep = ms => new Promise(r => setTimeout(r,ms));
(async () => {
  const side = process.env.SIDE;
  const browser = await chromium.launch({headless:true, args:["--no-sandbox","--enable-unsafe-swiftshader","--use-gl=angle","--use-angle=swiftshader"]});
  try {
    const page = await browser.newPage({viewport:{width:960,height:540}});
    const out = "out/"+side;
    fs.mkdirSync(out,{recursive:true});
    page.on("pageerror",err=>console.log("page",err.name,String(err.message).slice(0,120)));
    const snap=async name=>{
      await page.screenshot({path:out+"/"+name+".png",timeout:240000});
      console.log(side,name);
    };
    await page.goto("http://127.0.0.1:54267/sight-run.html",{waitUntil:"domcontentloaded",timeout:180000});
    await sleep(44000);
    await snap("characters");
    await page.keyboard.press("Enter");
    await sleep(31000);
    await snap("aboard");
    await page.keyboard.press("e");
    await sleep(7000);
    await page.keyboard.press("Tab");
    await sleep(7000);
    await page.mouse.move(480,270);
    for(let i=0;i<18;i++){await page.mouse.wheel(0,400);await sleep(300);}
    await sleep(5000);
    await snap("helm");
    await page.evaluate('('+fs.readFileSync("tmp-pad/sight/watch.js","utf8")+')()');
    for(const [field,seconds] of [["pass",50]]){
      await sleep(3500);
      const dir=out+"/"+field;
      fs.mkdirSync(dir,{recursive:true});
      const cdp=await page.context().newCDPSession(page);
      const started=Date.now();
      let saved=-250;
      cdp.on('Page.screencastFrame',async ({data,sessionId})=>{
       const at=Date.now()-started;
       try {await cdp.send('Page.screencastFrameAck',{sessionId});}catch{}
       if(at>saved+245){
        saved=at;
        fs.writeFileSync(dir+"/"+String(at).padStart(7,"0")+".png",Buffer.from(data,"base64"));
       }
      });
      await cdp.send('Page.startScreencast',{format:"png",everyNthFrame:1});
      await page.keyboard.down("w");
      try{
        await sleep(1000*seconds);
        await cdp.send('Page.stopScreencast');
      } finally {await page.keyboard.up("w");}
      console.log(side,field,fs.readdirSync(dir).length);
      await sleep(3000);
      fs.writeFileSync(out+"/frames.json",JSON.stringify(await page.evaluate(()=>window.edgeReport())));
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
