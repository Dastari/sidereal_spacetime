/**
 * What one picture inside a station costs, counted in the game's own renderer (station-room.ts).
 *   node scripts/prefab-render-harness/station-cost.mjs OUT_DIR SHOTS.json [--port 5588] [--size 960x540] [--profile]
 * SHOTS.json: [{ "name": "hall", "query": "plan=nelcynda", "look": { "x": 1, "y": 2, "aim": false } }]
 * Every draw is noted with its pass, mesh, material and triangles, and whether any point of it is
 * seen. `--profile` adds where the processor time of a frame goes, function by function: shares, for
 * a software renderer never says how long a frame of a player takes.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

/** Runs in the page. */
async function count({ frames }) {
  const { scene, engine, tick } = window.__kit,
    wait = () => new Promise((done) => setTimeout(done, 4));
  let P = Object.getPrototypeOf(scene.meshes.find((m) => m.geometry));
  while (!Object.hasOwn(P, "_processRendering")) P = Object.getPrototypeOf(P);
  const own = P._processRendering;
  let rows;
  const passOf = () =>
    engine.getRenderPassNames()[engine.currentRenderPassId] ??
    String(engine.currentRenderPassId);
  P._processRendering = function (mesh, sub, effect, fill, batch, ...rest) {
    const before = engine._drawCalls.current,
      result = own.call(this, mesh, sub, effect, fill, batch, ...rest);
    if (rows) {
      const draws = engine._drawCalls.current - before,
        material = rest[2] ?? sub.getMaterial(),
        key = [passOf(), this.uniqueId, sub._id, material?.uniqueId].join("|"),
        copies = 1 + (batch?.visibleInstances?.[sub._id]?.length ?? 0),
        thin = this.hasThinInstances ? this.thinInstanceCount : 1;
      const row = (rows[key] ??= {
        ...{ pass: passOf(), id: this.uniqueId, mesh: this.name, draws: 0 },
        ...{ material: material?.name ?? "", triangles: 0 },
        lamps: this.lightSources.filter((l) => l.isEnabled() && l.intensity)
          .length,
        parent: (() => {
          const names = [];
          for (let n = this.parent; n; n = n.parent) names.push(n.name);
          return names.slice(0, 4).join(" < ");
        })(),
      });
      row.draws += draws;
      row.triangles += ((sub.indexCount / 3) * copies * thin) | 0;
    }
    return result;
  };
  rows = {};
  let total = 0;
  for (let i = 0; i < frames; i++) {
    tick(50);
    total += engine._drawCalls.current;
    await wait();
  }
  const draws = Object.values(rows).map((row) => ({
    ...row,
    draws: row.draws / frames,
    triangles: row.triangles / frames,
  }));
  rows = undefined;
  const report = {
    draws,
    total: total / frames,
    frames,
    meshes: scene.meshes.length,
    enabled: scene.meshes.filter((m) => m.isEnabled()).length,
    active: scene.getActiveMeshes().length,
    materials: scene.materials.length,
    lights: scene.lights
      .filter((l) => l.isEnabled() && l.intensity)
      .map((l) => l.name),
    passes: scene.customRenderTargets.map((t) => t.name),
    // What every walk over the scene passes by, drawn or not: by name, without numbers.
    census: Object.entries(
      Object.groupBy(scene.meshes, (m) =>
        [
          (m.name.split(/[:#]/)[0] ?? "").replace(/[\d.,-]+/g, "*"),
          m.parent?.name.split(":")[0].replace(/[\d.,-]+/g, "*") ?? "",
          !m.isEnabled() ? "off" : m.isVisible ? "on" : "hidden",
        ].join(" | "),
      ),
    )
      .map(([name, list]) => [name, list.length])
      .sort((a, b) => b[1] - a[1]),
  };
  // The same picture once more over the depth of the finished one: a draw of which no point
  // passes lies behind something in all its points.
  const gl = document.getElementById("view").getContext("webgl2"),
    seen = new Map(),
    drawn = P._processRendering;
  tick(0);
  gl.clear = (bits) =>
    WebGL2RenderingContext.prototype.clear.call(gl, bits & ~256);
  gl.invalidateFramebuffer = () => {};
  P._processRendering = function (...args) {
    const query = gl.createQuery();
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, query);
    const result = drawn.apply(this, args);
    gl.endQuery(gl.ANY_SAMPLES_PASSED);
    if (passOf().startsWith("Camera"))
      seen.set(this.uniqueId, [...(seen.get(this.uniqueId) ?? []), query]);
    return result;
  };
  tick(0);
  delete gl.clear;
  delete gl.invalidateFramebuffer;
  const last = [...seen.values()].at(-1)?.[0];
  while (last && !gl.getQueryParameter(last, gl.QUERY_RESULT_AVAILABLE))
    await wait();
  report.idle = [...seen]
    .filter(([, queries]) =>
      queries.every((q) => !gl.getQueryParameter(q, gl.QUERY_RESULT)),
    )
    .map(([id]) => id);
  P._processRendering = own;
  return report;
}

/** Shares of the processor time of `frames` pictures: by function alone, and with all it calls. */
function shares({ nodes, samples, timeDeltas }, frames) {
  const byId = new Map(nodes.map((n) => [n.id, n])),
    parent = new Map(),
    own = new Map(),
    all = new Map(),
    name = ({ callFrame: { functionName, url, lineNumber } }) =>
      `${functionName || "(anonymous)"} ${url.split("/").slice(-2).join("/").split("?")[0]}:${lineNumber + 1}`,
    add = (to, key, ms) => to.set(key, (to.get(key) ?? 0) + ms / 1000 / frames);
  for (const n of nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  samples.forEach((id, i) => {
    const seen = new Set();
    for (let at = id; at !== undefined; at = parent.get(at))
      seen.add(name(byId.get(at)));
    add(own, name(byId.get(id)), timeDeltas[i]);
    for (const key of seen) add(all, key, timeDeltas[i]);
  });
  const sorted = (map) =>
    [...map].sort((a, b) => b[1] - a[1]).map(([k, ms]) => [k, +ms.toFixed(3)]);
  return { own: sorted(own).slice(0, 80), all: sorted(all).slice(0, 160) };
}

const [out, list] = process.argv.slice(2),
  option = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at < 0 ? fallback : process.argv[at + 1];
  },
  [width, height] = option("size", "960x540").split("x").map(Number),
  shots = JSON.parse(readFileSync(list, "utf8"));
mkdirSync(out, { recursive: true });
const port = Number(option("port", 5588)),
  vite = await startHarness(port);
let chrome;
try {
  const started = await launchChrome(width, height);
  chrome = started.chrome;
  const session = await cdp(started.endpoint),
    { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
    }),
    { sessionId } = await session.send("Target.attachToTarget", {
      ...{ targetId, flatten: true },
    }),
    page = (method, params) => session.send(method, params, sessionId),
    run = async (expression) => {
      const { result, exceptionDetails } = await page("Runtime.evaluate", {
        ...{ expression, awaitPromise: true, returnByValue: true },
      });
      if (exceptionDetails)
        throw Error(
          exceptionDetails.exception?.description ?? exceptionDetails.text,
        );
      return result.value;
    };
  await page("Runtime.enable");
  await page("Emulation.setDeviceMetricsOverride", {
    ...{ width, height, deviceScaleFactor: 1, mobile: false },
  });
  let shown;
  for (const { name, query, look } of shots) {
    if (shown !== query) {
      await page("Page.navigate", {
        url: `http://127.0.0.1:${port}/station-kit.html?${query}`,
      });
      shown = query;
      await sleep(3000);
      while (!(await run("!!(window.__kitReady||window.__kitError)")))
        await sleep(500);
      const error = await run("window.__kitError");
      if (error) throw Error(error);
    }
    const { png } = await run(
      `window.__kit.look(${JSON.stringify({ ...look, save: true })})`,
    );
    writeFileSync(
      join(out, `${name}.png`),
      Buffer.from(png.slice(22), "base64"),
    );
    const report = await run(`(${count})(${JSON.stringify({ frames: 12 })})`);
    if (process.argv.includes("--profile")) {
      const frames = 240;
      await page("Profiler.enable");
      await page("Profiler.setSamplingInterval", { interval: 250 });
      await page("Profiler.start");
      // Without the pixels: they are drawn by the processor here, and every call waits for them.
      await run(`(async () => {
        const gl = document.getElementById("view").getContext("webgl2"),
          calls = ["Elements", "Arrays"].flatMap((of) => ["draw" + of, "draw" + of + "Instanced"]);
        for (const call of calls) gl[call] = () => {};
        gl.finish();
        await new Promise((done) => setTimeout(done, 200));
        for (let i = 0; i < ${frames}; i++) {
          __kit.tick(16);
          if (i % 4 === 3) await new Promise((done) => setTimeout(done, 1));
        }
        for (const call of calls) delete gl[call];
      })()`);
      const { profile } = await page("Profiler.stop");
      report.profile = shares(profile, frames);
    }
    writeFileSync(join(out, `${name}.json`), JSON.stringify(report));
    const sum = (rows, key) => Math.round(rows.reduce((n, r) => n + r[key], 0)),
      idle = new Set(report.idle),
      drawn = report.draws,
      wasted = drawn.filter((r) => idle.has(r.id));
    console.log(
      ...[name, "draws", report.total.toFixed(0)],
      ...["triangles", sum(drawn, "triangles"), "lamps", report.lights.length],
      ...["for nothing", sum(wasted, "draws"), sum(wasted, "triangles")],
    );
    const passes = Map.groupBy(drawn, (r) => r.pass);
    for (const [pass, rows] of passes)
      console.log(
        ...["  ", pass, sum(rows, "draws"), sum(rows, "triangles")],
        ...["materials", new Set(rows.map((r) => r.material)).size],
      );
  }
} finally {
  chrome?.kill();
  vite?.kill();
}
