/**
 * Pictures of the areas of a star system (ambience.ts), one page load for all of them.
 *   node scripts/prefab-render-harness/ambience-capture.mjs OUT_DIR shots.json [--port 5461] [--prefab ID] [--size 960x540]
 * shots.json: [{ "name", "at": {x, y, heading}, "view", "half", "bodies", "gate", "station", "storm": "near"|"far"|"none", "after", "strike": [seconds before it hits, x, y of the ship, seed], "wait", "measure": frames, "hide": [names of meshes], "quality": {settings of the graphics}, "slices": true for the fog without its far sheets }]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, list, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  port = Number(option("port", 5461)),
  [width, height] = option("size", "960x540").split("x").map(Number);
mkdirSync(out, { recursive: true });
// Somebody may edit the source meanwhile.
process.env.NO_HMR = "1";
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(width, height);
try {
  const client = await cdp(endpoint),
    { targetId } = await client.send("Target.createTarget", {
      url: "about:blank",
    }),
    { sessionId } = await client.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    }),
    send = (method, params) => client.send(method, params, sessionId),
    run = async (expression) => {
      const r = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description);
      return r.result.value;
    };
  client.on((m) => {
    if (m.method === "Runtime.exceptionThrown")
      console.log(m.params.exceptionDetails.exception?.description);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
      console.log(m.params.args.map((a) => a.value).join(" "));
  });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height, deviceScaleFactor: 1, mobile: false },
  });
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/ambience.html?w=${width}&h=${height}&prefab=${option("prefab", "ind.m.mule-plan")}${option("query", "")}`,
  });
  for (let i = 0; !(await run("!!window.__ready || !!window.__error")); i++) {
    if (i > 1200) throw Error("Never ready");
    await sleep(500);
  }
  console.log("ready", (await run("window.__error")) ?? "");
  for (const shot of JSON.parse(readFileSync(list, "utf8"))) {
    const {
      name,
      wait = 3,
      storm,
      strike,
      after = 0,
      measure = 0,
      hide = [],
      slices = false,
      quality,
      ...set
    } = shot;
    const facts = await run(`(async()=>{
      Object.assign(__areas, ${JSON.stringify(set)}); __areas.show();
      ${storm ? `__areas.storm(${JSON.stringify(storm)}, ${after}); __areas.show();` : "__areas.go();"}
      ${strike ? `__areas.strike(...${JSON.stringify(strike)});` : ""}
      const frames = async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => __scene.onAfterRenderObservable.addOnce(r)); };
      ${quality ? `__world.setRenderQuality(${JSON.stringify(quality)});` : ""}
      const engine = __scene.getEngine(), start = performance.now();
      // The glide takes seconds of the game: empty pictures until it is there.
      if (${wait} > 6) {
        const shown = __scene.meshes.map((m) => [m, m.layerMask]);
        for (const [m] of shown) m.layerMask = 0;
        engine.setHardwareScalingLevel(8);
        // A tenth of a second each, however fast this machine is.
        const usual = engine.getDeltaTime;
        engine.getDeltaTime = () => 100;
        await frames(${wait});
        engine.getDeltaTime = usual;
        engine.setHardwareScalingLevel(1);
        for (const [m, mask] of shown) m.layerMask = mask;
      }
      // Planets, stars, gates and stations are loaded while the game runs.
      const lies = new Set((__areas.bodies ?? []).filter((b) => Math.hypot(b.x, b.y) < 6000).map((b) => b.id)), far = __areas.gate || __areas.station;
      if (lies.size || far) {
        engine.setHardwareScalingLevel(8);
        let still = 0, count = 0;
        for (const begun = performance.now(); performance.now() - begun < 90000 && still < 25; ) {
          await frames(1);
          await new Promise((r) => setTimeout(r, 150));
          const there = __scene.meshes.filter((m) => m.isEnabled());
          for (const m of [...there, ...__scene.transformNodes.filter((n) => n.isEnabled())]) lies.delete(m.metadata?.bodyId);
          still = there.length === count && (!lies.size || far) ? still + 1 : 0;
          count = there.length;
        }
        engine.setHardwareScalingLevel(1);
      }
      await frames(3);
      for (const m of __scene.meshes) {
        m.__mask ??= m.layerMask;
        m.layerMask = ${JSON.stringify(slices ? [...hide, "area-far-floor", "area-far-veil"] : hide)}.includes(m.name) ? 0 : m.__mask;
        if (!m.name.startsWith("area-fog")) continue;
        // The slices alone, as before there were sheets.
        m.material.__set ??= m.material.setVector4.bind(m.material);
        m.material.setVector4 = (name, v) =>
          m.material.__set(name, ${slices} && name === "fogFar" ? v.scale(0) : v);
      }
      // Time of the page itself in a picture, and from one picture to the next (here without a graphics card).
      let own = 0, begun = 0, all = performance.now();
      if (${measure}) {
        const a = __scene.onBeforeAnimationsObservable.add(() => (begun = performance.now())),
          b = __scene.onAfterRenderObservable.add(() => (own += performance.now() - begun));
        await frames(${measure});
        a.remove(); b.remove();
      }
      all = performance.now() - all;
      const { ambience, strike } = __areas.now;
      return JSON.stringify({ s: Math.round((performance.now() - start) / 100) / 10, rocks: __areas.rocks, missing: [...lies],
        fog: ambience.fog.density, sky: ambience.backdrop, strike: strike && strike.light,
        ...(${measure} && { ownMs: Math.round(own / ${measure} * 100) / 100, pictureMs: Math.round(all / ${measure}), draws: engine._drawCalls?.current }) });
    })()`);
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${out}/${name}.png`, Buffer.from(data, "base64"));
    console.log(name, facts);
  }
} finally {
  chrome.kill();
  vite?.kill();
}
