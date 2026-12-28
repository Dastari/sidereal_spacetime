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
  for (const { name, frames, settle = 10, cost, ...shot } of JSON.parse(
    readFileSync(list, "utf8"),
  )) {
    if (only.length && !only.some((o) => name.startsWith(o))) continue;
    // The ships come first, without the fight.
    await run(`(async () => {
      const shot = ${JSON.stringify(shot)};
      __fx.play({ ...shot, acts: [] });
      for (let i = 0; i < 200 && !__fx.ready(); i++) { await __fx.frames(1); await new Promise((r) => setTimeout(r, 20)); }
      for (let i = 0; i < ${settle}; i++) { await __fx.frames(1); await new Promise((r) => setTimeout(r, 25)); }
      __fx.play(shot); await __fx.frames(2);
    })()`);
    for (const ms of frames ?? []) {
      await run(`__fx.at(${ms})`);
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(
        `${out}/${name}@${String(ms).padStart(5, "0")}.png`,
        Buffer.from(data, "base64"),
      );
    }
    writeFileSync(`${out}/${name}.txt`, await run(`__scene.meshes.filter((m) => m.isEnabled() && m.isVisible && m.layerMask && m.material).map((m) => [m.name.slice(0, 90), m.metadata?.torn ? "TORN" : "", m.getClassName(), m.material.name, m.material.albedoTexture?.name ?? "-", m.material.albedoTexture ? m.material.albedoTexture.isReady() : "", (m.sourceMesh ?? m).getVerticesDataKinds().join("+"), m.getTotalVertices(), (m.sourceMesh ?? m).useVertexColors, m.metadata?.orbitalJoint ? "JOINT" : "", m.subMeshes?.[0]?.materialDefines?.ALBEDO, m.parent?.name].join(" | ")).join("\\n")`));
    const facts =
      cost &&
      (await run(`(async () => {
        const real = Performance.prototype.now.bind(performance), engine = __scene.getEngine(), times = [];
        let begun = 0, draws = 0;
        const a = __scene.onBeforeRenderObservable.add(() => (begun = real())), b = __scene.onAfterRenderObservable.add(() => times.push(real() - begun));
        let last = engine._drawCalls?.current ?? 0;
        for (let i = 0; i < ${cost}; i++) { const now = engine._drawCalls?.current ?? 0; if (i) draws = Math.max(draws, now - last); last = now; await __fx.at(${(frames?.at(-1) ?? 0) + 33} + i * 33); }
        a.remove(); b.remove(); times.sort((x, y) => x - y);
        return JSON.stringify({ ms: Math.round(times[times.length >> 1] * 100) / 100, worst: Math.round(times.at(-1) * 100) / 100, draws, active: __scene.getActiveMeshes().length });
      })()`));
    console.log(name, facts ?? "");
  }
} finally {
  chrome.kill();
  vite?.kill();
}
