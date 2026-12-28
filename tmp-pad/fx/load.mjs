/**
 * Pictures of a fight (effects.ts), one page load for all of them.
 *   node scripts/prefab-render-harness/effects-film.mjs OUT_DIR shots.json [--port 5463] [--size 480x300] [--only name,name] [--query "&engine=webgl"]
 * shots.json: [{ "name", "frames": [ms, ...], ...the fields of `Shot` in effects.ts }]
 * With "cost": n frames of the shot are drawn and the time of the page in each of them is told.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "../../scripts/prefab-render-harness/cdp.mjs";

const [out, list, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  port = Number(option("port", 5463)),
  only = option("only", "").split(",").filter(Boolean),
  [width, height] = option("size", "480x300").split("x").map(Number);
mkdirSync(out, { recursive: true });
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
      const r = await Promise.race([
        send("Runtime.evaluate", {
          ...{ expression, returnByValue: true, awaitPromise: true },
        }),
        // A fault while drawing ends the frames, and nobody would say so.
        sleep(150_000).then(() => {
          throw Error("No picture any more after: " + expression.slice(0, 80));
        }),
      ]);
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
    url: `http://127.0.0.1:${port}/effects.html?w=${width}&h=${height}${option("query", "")}`,
  });
  for (let i = 0; !(await run("!!window.__ready || !!window.__error")); i++) {
    if (i > 1200) throw Error("Never ready");
    await sleep(500);
  }
  console.log("ready", (await run("window.__error")) ?? "");
  await run(`(() => { const gl = __scene.getEngine()._gl, n = window.__n = { draws: 0, tris: 0, on: false };
    const tri = (mode, count) => mode === 4 ? count / 3 : mode === 5 || mode === 6 ? count - 2 : 0;
    for (const [f, at, many] of [["drawElements", 1], ["drawArrays", 2], ["drawElementsInstanced", 1, 4], ["drawArraysInstanced", 2, 3]]) { const old = gl[f]; gl[f] = function (...x) { if (n.on) { n.draws++; n.tris += tri(x[0], x[at]) * (many ? x[many] : 1); } return old.apply(this, x); }; }
    __scene.onBeforeRenderObservable.add(() => { n.draws = n.tris = 0; n.on = true; }, undefined, true); __scene.onAfterRenderObservable.add(() => { n.on = false; n.last = [n.draws, Math.round(n.tris), __scene.getActiveMeshes().length]; }); })()`);
  for (const { name, frames, ...shot } of JSON.parse(readFileSync(list, "utf8"))) {
    if (only.length && !only.some((o) => name.startsWith(o))) continue;
    await run(`(async () => { const shot = ${JSON.stringify(shot)}; __fx.play({ ...shot, acts: [] });
      for (let i = 0; i < 200 && !__fx.ready(); i++) { await __fx.frames(1); await new Promise((r) => setTimeout(r, 20)); }
      for (let i = 0; i < 25; i++) { await __fx.frames(1); await new Promise((r) => setTimeout(r, 25)); }
      __fx.play(shot); await __fx.frames(2); })()`);
    for (const ms of frames) {
      await run(`__fx.at(${ms})`);
      console.log("LOAD", name, ms, JSON.stringify(await run("__n.last")));
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${out}/${name}@${String(ms).padStart(5, "0")}.png`, Buffer.from(data, "base64"));
    }
  }
} finally {
  chrome.kill();
  vite?.kill();
}
