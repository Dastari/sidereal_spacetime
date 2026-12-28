/**
 * Which code of ours keeps the processor busy in each picture though nothing changes (#766)?
 *   node scripts/prefab-render-harness/cpu-cost.mjs OUT.json shots.json [--port 5498] [--frames 150]
 * shots.json as for ambience-capture.mjs: [{ "name", "view", "half", "bodies", "gate", "station", "look", "plain" }].
 * Prints milliseconds of a picture by file and by function; those called by a function count for themselves.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, list, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  port = Number(option("port", 5498)),
  count = Number(option("frames", 150)),
  [width, height] = [320, 180];
process.env.NO_HMR = "1";
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(width, height),
  results = [];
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
  for (const on of ["Runtime", "Page", "Profiler"]) await send(`${on}.enable`);
  await send("Profiler.setSamplingInterval", { interval: 200 });
  await send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height, deviceScaleFactor: 1, mobile: false },
  });
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/ambience.html?w=${width}&h=${height}`,
  });
  for (let i = 0; !(await run("!!window.__ready || !!window.__error")); i++) {
    if (i > 1200) throw Error("Never ready");
    await sleep(250);
  }
  const frames = (n) =>
    run(
      `(async()=>{ for (let i = 0; i < ${n}; i++) await new Promise((r) => __scene.onAfterRenderObservable.addOnce(r)); })()`,
    );
  for (const { name, wait = 60, ...set } of JSON.parse(
    readFileSync(list, "utf8"),
  )) {
    await run(
      `Object.assign(__areas, { bodies: [], gate: undefined, station: undefined, plain: false, look: "dark-field" }, ${JSON.stringify(set)}); __areas.storm("none"); __areas.show();`,
    );
    // The glide into the area takes seconds of the game, and models load.
    await run(
      `(()=>{ const e = __scene.getEngine(); e.__delta ??= e.getDeltaTime; e.getDeltaTime = () => 100; })()`,
    );
    await frames(wait);
    if (set.bodies || set.gate || set.station) {
      await sleep(9000);
      await frames(20);
    }
    await run(
      `(()=>{ const e = __scene.getEngine(); e.getDeltaTime = () => 16; })()`,
    );
    await frames(5);
    await send("Profiler.start");
    await frames(count);
    const { profile } = await send("Profiler.stop"),
      nodes = new Map(profile.nodes.map((n) => [n.id, n])),
      files = {},
      functions = {};
    profile.samples.forEach((id, i) => {
      const { callFrame: f } = nodes.get(id),
        ms = profile.timeDeltas[i] / 1000 / count,
        file =
          f.url
            .replace(/\?.*$/, "")
            .replace(/^https?:\/\/[^/]+\//, "")
            .replace(/^@fs.*?\/(packages|node_modules)\//, "$1/") || "native";
      if (/^\((idle|program|root)\)$/.test(f.functionName)) return;
      files[file] = (files[file] ?? 0) + ms;
      const key = `${file} ${f.functionName || "(no name)"}:${f.lineNumber + 1}`;
      functions[key] = (functions[key] ?? 0) + ms;
    });
    const top = (of, n) =>
        Object.entries(of)
          .sort((a, b) => b[1] - a[1])
          .slice(0, n)
          .map(([key, ms]) => `  ${ms.toFixed(3)} ${key}`),
      all = Object.values(files).reduce((a, b) => a + b, 0),
      ours = Object.fromEntries(
        Object.entries(functions).filter(([key]) => key.startsWith("packages")),
      );
    results.push({ name, all, files, functions });
    console.log(
      [
        `${name}: ${all.toFixed(2)} ms a picture`,
        ...top(files, 25),
        " our functions",
        ...top(ours, 25),
      ].join("\n"),
    );
  }
} finally {
  writeFileSync(out, JSON.stringify(results, null, 1));
  chrome.kill();
  vite?.kill();
}
