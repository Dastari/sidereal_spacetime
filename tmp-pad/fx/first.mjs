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
  // Every program that is built from now on: when, for what, and what it has that the nearest known one has not.
  await run(`(() => {
    const engine = __scene.getEngine(), real = Performance.prototype.now.bind(performance), seen = new Set(), sets = [];
    window.__made = []; let who = "";
    const lines = (d) => new Set(String(d ?? "").replaceAll("#define ", "").split("\\n").filter(Boolean));
    const told = new WeakSet();
    window.__hook = () => { for (const m of __scene.materials) { let P = Object.getPrototypeOf(m); while (P && !Object.hasOwn(P, "isReadyForSubMesh")) P = Object.getPrototypeOf(P); if (P && !told.has(P)) { told.add(P); const old = P.isReadyForSubMesh; P.isReadyForSubMesh = function (mesh, ...r) { who = mesh.name + " / " + this.name + " / " + mesh.parent?.name; return old.call(this, mesh, ...r); }; } } };
    __hook(); __scene.onNewMaterialAddedObservable.add(() => setTimeout(__hook, 0));
    const made = engine.createEffect;
    engine.createEffect = function (n, ...o) {
      const t = real(), e = made.call(this, n, ...o); if (seen.has(e)) return e; seen.add(e);
      const name = typeof n === "string" ? n : n.fragment ?? n.fragmentElement ?? JSON.stringify(n).slice(0, 60), mine = lines(e.defines), attr = [...(o[0]?.attributes ?? [])].join(",");
      let best, least = 1e9; const raw = String(e.defines);
      for (const one of sets) if (one.name === name) { let d = 0; for (const x of mine) d += !one.mine.has(x); for (const x of one.mine) d += !mine.has(x); if (d < least) { least = d; best = one; } }
      const diff = best ? [...[...mine].filter((x) => !best.mine.has(x)).map((x) => "+" + x), ...[...best.mine].filter((x) => !mine.has(x)).map((x) => "-" + x)].map((x) => x.length > 90 ? x.slice(0, 90) + "~" : x).join(" ") : "FIRST";
      sets.push({ name, mine, who, raw, e }); if (best && !least) who += best.raw !== raw ? ' SAME-OTHER-ORDER' : best.e.isDisposed ? ' SAME-WAS-THROWN-AWAY' : ' SAME-??'; const paint = who.split(' / ')[1], stood = sets.filter((x) => x.who.startsWith('ship-shader') && x.who.split(' / ')[1] === paint && x.mine !== mine).map((x) => [...[...mine].filter((d) => !x.mine.has(d)).map((d) => '+' + d), ...[...x.mine].filter((d) => !mine.has(d)).map((d) => '-' + d)].join(' ').slice(0, 260)).join(' ## ');
      __made.push({ at: Math.round(performance.now() - (window.__zero ?? 0)), ms: Math.round(real() - t), name: String(name).slice(0, 40), who: who.slice(0, 170), like: best?.who.slice(0, 90), diff: diff.slice(0, 700) + (stood ? ' STAND-IN: ' + stood : '') });
      return e;
    };
    const gl = engine._gl, wait = window.__wait = { ms: 0 };
    if (gl) for (const f of ["getProgramParameter", "getShaderParameter", "linkProgram", "compileShader", "getUniformLocation", "getActiveUniform"]) { const old = gl[f]; gl[f] = function (...x) { const t = real(); const v = old.apply(this, x); wait.ms += real() - t; return v; }; }
    return !!engine.getCaps().parallelShaderCompile;
  })()`).then((v) => console.log("parallel", v));
  for (const { name, frames, settle = 10, cost, ...shot } of JSON.parse(
    readFileSync(list, "utf8"),
  )) {
    if (only.length && !only.some((o) => name.startsWith(o))) continue;
    // The ships come first, without the fight.
    await run("__made.length = 0; __zero = performance.now(); __wait.ms = 0");
    await run(`(async () => {
      const shot = ${JSON.stringify(shot)};
      __fx.play({ ...shot, acts: [] });
      for (let i = 0; i < 200 && !__fx.ready(); i++) { await __fx.frames(1); await new Promise((r) => setTimeout(r, 20)); }
      for (let i = 0; i < ${settle}; i++) { await __fx.frames(1); await new Promise((r) => setTimeout(r, 25)); }
      __fx.play(shot); await __fx.frames(2);
    })()`);
    console.log("BEFORE", name, "programs", await run("__made.length"));
    await run("__made.length = 0; __wait.ms = 0; __zero = performance.now(); __hook()");
    for (const ms of frames ?? []) {
      await run(`__fx.at(${ms})`);
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(
        `${out}/${name}@${String(ms).padStart(5, "0")}.png`,
        Buffer.from(data, "base64"),
      );
    }
    if (rest.includes("--profile")) { await send("Profiler.enable"); await send("Profiler.setSamplingInterval", { interval: 500 }); await send("Profiler.start"); }
    const facts =
      cost &&
      (await run(`(async () => {
        const real = Performance.prototype.now.bind(performance), engine = __scene.getEngine(), times = [];
        if (!window.__still) { const still = window.__still = performance.now; performance.now = () => still.call(performance) + (window.__tick ? 32 * (1 - Math.exp((window.__tick - real()) / 32)) : 0); } const px = new Uint8Array(4), drain = () => engine._gl?.readPixels(0, 0, 1, 1, 6408, 5121, px); const busy = { ms: 0 }, raf = window.requestAnimationFrame; if (!window.__raf) { window.__raf = busy; window.requestAnimationFrame = (f) => raf.call(window, (t) => { const b = real(); try { f(t); } finally { window.__raf.ms += real() - b; } }); } let begun = 0, draws = 0; const all = [], ticks = [];
        const a = __scene.onBeforeRenderObservable.add(() => (begun = real())), b = __scene.onAfterRenderObservable.add(() => { times.push(real() - begun); all.push([Math.round(real() - begun), Math.round(performance.now() - __zero)]); });
        let last = engine._drawCalls?.current ?? 0;
        for (let i = 0; i < ${cost}; i++) { const now = engine._drawCalls?.current ?? 0; if (i) draws = Math.max(draws, now - last); last = now; drain(); const t0 = real(), w0 = __wait.ms; window.__tick = t0; const b0 = window.__raf.ms, going = __fx.at(${(frames?.at(-1) ?? 0) + 33} + i * 33), told = real() - t0; await going; await new Promise((r) => setTimeout(r, 0)); ticks.push([Math.round(told + window.__raf.ms - b0), Math.round(performance.now() - __zero), Math.round(__wait.ms - w0)]); }
        a.remove(); b.remove(); times.sort((x, y) => x - y);
        return JSON.stringify({ ms: Math.round(times[times.length >> 1] * 100) / 100, top: all.sort((x, y) => y[0] - x[0]).slice(0, 8).map((x) => x.join('@')).join(' '), worst: Math.round(times.at(-1) * 100) / 100, whole: ticks.sort((x, y) => y[0] - x[0]).slice(0, 12).map(([t, at, w]) => t + '@' + at + '(' + w + ')').join(' '), draws, active: __scene.getActiveMeshes().length });
      })()`));
    if (rest.includes("--profile")) writeFileSync(`${out}/${name}.cpuprofile`, JSON.stringify((await send("Profiler.stop")).profile));
    console.log(name, facts ?? "");
    for (const e of JSON.parse(await run("JSON.stringify(__made)"))) console.log("NEW", name, e.at, e.name, "|", e.who, "| like", e.like, "|", e.diff);
    console.log("WAITED", name, await run("Math.round(__wait.ms)"));
  }
} finally {
  chrome.kill();
  vite?.kill();
}
