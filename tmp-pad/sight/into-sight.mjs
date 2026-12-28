/**
 * What snaps into or out of the picture? (into-sight.ts, #1841)
 *   node scripts/prefab-render-harness/into-sight.mjs OUT_DIR [--only ship,rock] [--views 645,200,55,helm] [--port 5493]
 * Of each kind and view: the largest share of the thing that comes or goes in one picture of 40 ms, and how long
 * all of it takes. A fade of half a second gives about 0.1, a snap 1. `zoom` looks for the change of its models:
 * the camera goes from near to far, and one picture that differs much more than those beside it is a snap.
 * Writes OUT_DIR/into-sight.json and a strip of pictures of each.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  port = Number(option("port", 5493)),
  [width, height] = option("size", "480x270").split("x").map(Number);
/** Metres across, and how far ahead it is at the helm. */
const SIZE = {
  ...{ ship: 25, "large-ship": 90, station: 220, gate: 90, ring: 260 },
  ...{ "wild-gate": 260, wreck: 6, piece: 4, crate: 2, ore: 2, "air-cache": 2 },
  ...{ rock: 12, planet: 64, ringed: 100, moon: 24, person: 2, drone: 3 },
  missile: 3,
};
mkdirSync(out, { recursive: true });
process.env.NO_HMR = "1";
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(width, height);
const results = [];
try {
  const client = await cdp(endpoint),
    { targetId } = await client.send("Target.createTarget", {
      url: "about:blank",
    }),
    { sessionId } = await client.send("Target.attachToTarget", {
      ...{ targetId, flatten: true },
    }),
    send = (method, params) => client.send(method, params, sessionId),
    run = async (expression) => {
      const r = await send("Runtime.evaluate", {
        ...{ expression, returnByValue: true, awaitPromise: true },
      });
      if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description);
      return r.result.value;
    };
  const said = new Set();
  client.on((m) => {
    const words =
      m.method === "Runtime.exceptionThrown"
        ? m.params.exceptionDetails.exception?.description
        : m.method === "Runtime.consoleAPICalled" && m.params.type !== "log"
          ? m.params.args.map((a) => a.value ?? a.description).join(" ")
          : undefined;
    if (!words || said.has(words)) return;
    said.add(words);
    console.log(words.slice(0, 600));
  });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height, deviceScaleFactor: 1, mobile: false },
  });
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/into-sight.html?w=${width}&h=${height}`,
  });
  for (let i = 0; !(await run("!!window.__ready")); i++) {
    const error = await run("window.__error");
    if (error) throw Error(error);
    if (i > 900) throw Error("Never ready");
    await sleep(200);
  }
  for (const kind of ["cutpiece","cutfield","plainfield","handback"]) {
    const path=out+"/"+kind;mkdirSync(path,{recursive:true});
    await run(`(async () => {
      const s=__sight; s.half=65; s.view='flight';
      const kind="${kind}", show=x=>s.show(x,32,18);
      window.present=show;
      show(kind==='handback'?'plainfield':kind);
      await s.rest(4,kind==='cutpiece'?7000:2400);
      const full=await s.look(40);
      show();
      await s.rest(3);
      const empty=await s.look(40);
      const part=${''}(picture, whole) => {
          let sum = 0, all = 0;
          for (let i = 0; i < full.length; i += 4) {
            const a = Math.abs(full[i] - empty[i]) + Math.abs(full[i + 1] - empty[i + 1]) + Math.abs(full[i + 2] - empty[i + 2]);
            if (a < 30) continue;
            all += a;
            const b = Math.abs(picture[i] - empty[i]) + Math.abs(picture[i + 1] - empty[i + 1]) + Math.abs(picture[i + 2] - empty[i + 2]);
            sum += Math.min(a, b);
          }
          return whole ? all : all ? sum / all : 0;
      };
      const scene=__scene,e=scene.getEngine();
      window.picture=async()=>{
        const was=e._drawCalls.current;
        const image=await s.look(40);
        const draws=e._drawCalls.current-was;
        const mesh={};
        for(const m of scene.meshes){
          if(!m.getTotalVertices?.()||!m.isVisible||!m.isEnabled()||!m.material)continue;
          let k;
          for(let p=m;p;p=p.parent){
            if(p.name.startsWith("physical-asteroid-"))k="field";
            if(p.name==="worked-rock")k="cut";
          }
          if(!k)continue;
          const n=Math.round((m.getWorldMatrix().m[15]-1)*4194304);
          mesh[k+'-'+m.uniqueId]=n?(Math.abs(n)-1)/64:1;
        }
        return {image:window.jpg,share:part(image),pixels:part(full,true),draws,mesh};
      };
    })()`);
    const details=[];
    for(let i=0;i<76;++i){
      if(i===4)await run('present('+JSON.stringify(kind==="handback"?"cutfield":kind==="cutfield"?"plainfield":kind)+')');
      if(i===10&&kind==="cutfield")await run('present("cutfield")');
      if(i===11&&kind==="handback")await run('present("plainfield")');
      if(i===51)await run('present()');
      const {image,...row}=await run('picture()');
      writeFileSync(path+"/"+String(i).padStart(3,"0")+".jpg",Buffer.from(image,"base64"));
      details.push(row);
    }
    writeFileSync(path+"/frames.json",JSON.stringify(details));
    console.log(kind,details[47],details[74]);
  }

} finally {

  chrome.kill();
  vite?.kill();
}
