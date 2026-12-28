/**
 * Pictures of a station plan in the game's own station view (station-kit.html), several in one go.
 *   node scripts/prefab-render-harness/station-look-capture.mjs OUT_DIR SHOTS.json [--port 5587] [--size 1280x800]
 * SHOTS.json: [{ "name": "hall", "query": "plan=nelcynda&faction=riftjack", "look": { "x": 1, "y": 2 } }]
 * `look` is what `window.__kit.look` takes: see station-room.ts, or station-kit.ts for a query with `parts`. Shots with the same query share one page.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, list] = process.argv.slice(2),
  option = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at < 0 ? fallback : process.argv[at + 1];
  },
  port = Number(option("port", 5587)),
  only = option("only", ""),
  [width, height] = option("size", "1280x800").split("x").map(Number),
  shots = JSON.parse(readFileSync(list, "utf8")).filter(
    ({ name }) => !only || only.split(",").some((part) => name.includes(part)),
  );
mkdirSync(out, { recursive: true });
const vite = await startHarness(port);
let chrome;
try {
  const started = await launchChrome(width, height);
  chrome = started.chrome;
  const session = await cdp(started.endpoint),
    { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
    }),
    { sessionId } = await session.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    }),
    page = (method, params) => session.send(method, params, sessionId),
    run = async (expression) => {
      const { result, exceptionDetails } = await page("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails)
        throw Error(
          exceptionDetails.exception?.description ?? exceptionDetails.text,
        );
      return result.value;
    };
  session.on(({ method, params }) => {
    if (method === "Runtime.exceptionThrown")
      console.error(params.exceptionDetails.exception?.description);
  });
  await page("Runtime.enable");
  await page("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  let shown;
  for (const { name, query, look } of shots) {
    if (query !== shown) {
      await page("Page.navigate", {
        url: `http://127.0.0.1:${port}/station-kit.html?${query}`,
      });
      for (let i = 0; ; i++) {
        await sleep(250);
        if (await run("!!window.__kitReady").catch(() => false)) break;
        if (i > 480) throw Error(`${query} did not load`);
      }
      shown = query;
    }
    // A file that was saved meanwhile makes the page load again.
    for (let i = 0; i < 480; i++) {
      if (await run("!!window.__kitReady").catch(() => false)) break;
      await sleep(250);
    }
    const from = Date.now(),
      facts = await run(`__kit.look(${JSON.stringify(look)})`),
      { data } = await page("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(out, `${name}.png`), Buffer.from(data, "base64"));
    console.log(name, Date.now() - from, "ms", JSON.stringify(facts));
  }
} finally {
  chrome?.kill();
  vite?.kill();
}
