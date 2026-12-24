#!/usr/bin/env node
/**
 * Wardrobe items on a player in the real game renderer (crew.html). Review only.
 *
 *   node scripts/prefab-render-harness/wardrobe-capture.mjs JOBS.json OUT [--port 5407] [--tile 360x560] [--backdrop r,g,b]
 *
 * JOBS: [{ name, body, wear: [inventory definition ids], hand?, hair?, look?, views?: ["front"|"q"|"back"|"backgun"|"face"|"nape"|"game"|"gameback"|"gamegun"], poses?: [{ name, motion?, aim?, walk?, sprint?, visor?, ms?, view? }] }]
 * Writes OUT/<name>_<view or pose>.png and OUT/metrics.json (triangles, draw calls, console problems).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [jobsFile, outDir, ...args] = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const out = resolve(outDir);
const PORT = Number(opt("--port", 5407));
const [W, H] = opt("--tile", "360x560").split("x").map(Number);
const jobs = JSON.parse(readFileSync(jobsFile, "utf8"));
mkdirSync(out, { recursive: true });
const [X, Y] = [0, -1];
const VIEWS = {
  front: [-Math.PI / 2, 1.45, 5.2, X, Y, 0.86],
  q: [-Math.PI / 2 + 0.6, 1.36, 5.2, X, Y, 0.86],
  side: [0, 1.45, 5.2, X, Y, 0.86],
  back: [Math.PI / 2, 1.45, 5.2, X, Y, 0.86],
  backq: [Math.PI / 2 + 0.6, 1.36, 5.2, X, Y, 0.86],
  // From behind on the right, where a long weapon hangs beside the pack.
  backgun: [Math.PI / 2 - 0.75, 1.3, 5.2, X, Y, 0.86],
  game: [-Math.PI / 4, 0.9553, 7.4, X, Y, 0.8],
  face: [-Math.PI / 2 + 0.7, 1.4, 2.1, X, Y, 1.42],
  nape: [Math.PI / 2 + 0.7, 1.3, 2.1, X, Y, 1.42],
  gameback: [Math.PI * 0.75, 0.9553, 7.4, X, Y, 0.8],
  gamegun: [Math.PI * 0.25, 0.9553, 7.4, X, Y, 0.8],
};
const vite = await startHarness(PORT);
const { chrome, endpoint, profile } = await launchChrome(W, H);
process.on("exit", () => {
  chrome.kill();
  vite?.kill();
  rmSync(profile, { recursive: true, force: true });
});
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(130));
const session = await cdp(endpoint);
const { targetId } = await session.send("Target.createTarget", {
  url: "about:blank",
});
const { sessionId } = await session.send("Target.attachToTarget", {
  targetId,
  flatten: true,
});
const page = (m, p) => session.send(m, p, sessionId);
let logs = [];
session.on((m) => {
  if (m.sessionId !== sessionId) return;
  if (m.method === "Runtime.exceptionThrown")
    logs.push(m.params.exceptionDetails?.exception?.description);
  if (
    m.method === "Runtime.consoleAPICalled" &&
    ["error", "warning"].includes(m.params.type)
  )
    logs.push(
      m.params.args.map((a) => a.value ?? a.description ?? "").join(" "),
    );
});
await page("Runtime.enable");
await page("Page.enable");
await page("Emulation.setDeviceMetricsOverride", {
  width: W,
  height: H,
  deviceScaleFactor: 1,
  mobile: false,
});
const js = async (expression) => {
  const r = await page("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails)
    throw Error(r.exceptionDetails.exception?.description ?? expression);
  return r.result.value;
};
const shot = async (name) => {
  const s = await page("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(out, `${name}.png`), Buffer.from(s.data, "base64"));
};
let ahead = 0;
/** Which way the wearer faces, radians. */
const facing = () =>
  js(
    "(()=>{const m=window.__crew.visual().root.getWorldMatrix().m;return Math.atan2(m[8],m[10])})()",
  );
const turned = async () => Math.cos((await facing()) - ahead) < 0.99;
/** A few steps forward to the same spot: moving back from a walk leaves the wearer turned round. */
const faceAhead = () =>
  js(
    "(async()=>{const c=window.__crew,y=c.state.localY;for(let i=8;i>=0;i--){c.state.localY=y-i*0.07;c.visor(false);await new Promise(r=>setTimeout(r,200))}})()",
  );
let opened = "";
const metrics = {};
for (const j of jobs) {
  const search = `?prefab=fed.s.wren&interior=1&clear=stage&x=${X}&y=${Y}&w=${W}&h=${H}&body=${j.body ?? "male"}${j.hair ? `&hair=${j.hair}` : ""}${j.look ? `&look=${encodeURIComponent(JSON.stringify(j.look))}` : ""}`;
  if (search !== opened) {
    await page("Page.navigate", {
      url: `http://127.0.0.1:${PORT}/crew.html${search}`,
    });
    const t0 = Date.now();
    for (;;) {
      try {
        if (
          await js(
            `location.search === ${JSON.stringify(search)} && window.__crewReady === true`,
          )
        )
          break;
      } catch {
        /* navigating */
      }
      if (Date.now() - t0 > 600000)
        throw Error("harness page did not become ready");
      await sleep(250);
    }
    const err = await js("window.__crewError || ''");
    if (err) throw Error(err);
    await js("document.getElementById('hud').style.display='none'");
    const backdrop = opt("--backdrop");
    if (backdrop) await js(`window.__crewScene.clearColor.set(${backdrop},1)`);
    ahead = await facing();
    opened = search;
  }
  logs = [];
  await js(
    `window.__crew.dress(${JSON.stringify(j.wear)}, ${JSON.stringify(j.hand)})`,
  );
  await sleep(1500);
  for (let i = 0; i < 240 && !(await js("window.__crew.settled()")); i++)
    await sleep(250);
  for (let i = 0; i < 4 && (await turned()); i++) {
    await faceAhead();
    await sleep(1000);
  }
  if (await turned()) console.log(j.name, "still turned");
  for (const v of j.views ?? ["q"]) {
    await js(`window.__crewCam=${JSON.stringify(VIEWS[v])}`);
    await sleep(500);
    await shot(`${j.name}_${v}`);
  }
  const m = await js("window.__crew.metrics()");
  for (const p of j.poses ?? []) {
    await js(
      `window.__crew.motion(${JSON.stringify(p.motion) ?? "undefined"})`,
    );
    // Weapon drawn and pointed ahead (angle 0 is ahead).
    await js(
      `window.__crew.state.combat=${p.aim ? "{active:true,drawn:true,angle:0,range:8}" : "undefined"}`,
    );
    await js(`window.__crew.walk(${p.walk ?? 0}, ${!!p.sprint})`);
    await js(`window.__crew.visor(${!!p.visor})`);
    await sleep(600);
    await js("window.__crew.freeze()");
    await js(`window.__crew.advance(${p.ms ?? 1200})`);
    const c = VIEWS[p.view ?? "q"];
    await js(
      `(()=>{const a=window.__crew.visual().root.getAbsolutePosition();window.__crewCam=[${c[0]},${c[1]},${c[2]},a.x,-a.z,${p.height ?? c[5]}]})()`,
    );
    await js("window.__crew.advance(16)");
    p.clips = await js("window.__crew.visual().activeClips");
    await shot(`${j.name}_${p.name}`);
    await js("window.__crew.thaw()");
    await js("window.__crew.state.combat=undefined");
    await js("window.__crew.walk(0)");
    await js("window.__crew.motion(undefined)");
    await js("window.__crew.visor(false)");
  }
  metrics[j.name] = {
    ...m,
    names: undefined,
    poses: j.poses?.map((p) => [p.name, p.clips]),
    logs: [...new Set(logs)].map((l) => String(l).slice(0, 400)),
  };
  console.log(j.name, JSON.stringify(metrics[j.name]));
}
writeFileSync(join(out, "metrics.json"), JSON.stringify(metrics, null, 1));
session.close();
process.exit(0);
