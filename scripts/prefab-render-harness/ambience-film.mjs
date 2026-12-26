/**
 * A flight into the dark field as numbered pictures, ten a second, one page load.
 *   node scripts/prefab-render-harness/ambience-film.mjs OUT_DIR [--port 5462] [--size 640x360] [--frames 200] [--from 0]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  port = Number(option("port", 5462)),
  frames = Number(option("frames", 200)),
  // To take the rest of a film again.
  from = Number(option("from", 0)),
  [width, height] = option("size", "640x360").split("x").map(Number);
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
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height, deviceScaleFactor: 1, mobile: false },
  });
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/ambience.html?w=${width}&h=${height}`,
  });
  for (let i = 0; !(await run("!!window.__ready || !!window.__error")); i++) {
    if (i > 1200) throw Error("Never ready");
    await sleep(500);
  }
  await run(`window.__next = () => new Promise((r) => __scene.onAfterRenderObservable.addOnce(r));
    window.__at = async (i) => {
      const t = i / 10, helm = i >= ${Math.round(frames * 0.65)};
      // Fast through the edge, then slowly between the rocks.
      const x = 3500 - 150 * Math.min(t, 9) - 45 * Math.max(0, t - 9);
      __areas.tick();
      Object.assign(__areas, { at: { x, y: 60 + 20 * Math.sin(t / 4), heading: Math.PI / 2 },
        view: helm ? "helm" : "flight", half: 75, thrust: 0.75 });
      __areas.show();
      await __next();
    };
    (async () => { for (let i = 0; i < 12; i++) await __at(${from}); })()`);
  for (let i = from; i < frames; i++) {
    await run(`__at(${i})`);
    const { data } = await send("Page.captureScreenshot", {
      ...{ format: "jpeg", quality: 92 },
    });
    writeFileSync(
      `${out}/${String(i).padStart(4, "0")}.jpg`,
      Buffer.from(data, "base64"),
    );
  }
} finally {
  chrome.kill();
  vite?.kill();
}
