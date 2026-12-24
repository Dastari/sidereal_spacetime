#!/usr/bin/env node
/**
 * Pictures and films of the people of a station (#877), with station-people.ts.
 *   node station-people-capture.mjs --script FILE.mjs --out DIR
 *     [--page station-people-poses.html] [--port 5484] [--size 1280x720] [--from S] [--to S]
 * The script gives `film({ page, save, from, to })`; `page` runs code in the page.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i < 0 ? fallback : args[i + 1];
};
const out = resolve(opt("--out")),
  port = Number(opt("--port", 5484)),
  [W, H] = opt("--size", "1280x720").split("x").map(Number),
  { film } = await import(pathToFileURL(resolve(opt("--script"))).href);
mkdirSync(out, { recursive: true });
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(W, H),
  session = await cdp(endpoint);
try {
  const { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
      width: W,
      height: H,
    }),
    { sessionId } = await session.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    }),
    send = (m, p) => session.send(m, p, sessionId);
  session.on((m) => {
    if (m.method === "Runtime.exceptionThrown")
      console.error(m.params.exceptionDetails.exception?.description);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type !== "debug")
      console.log(
        "page:",
        ...m.params.args.map((a) => a.value ?? a.description).slice(0, 4),
      );
  });
  const page = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails)
      throw Error(r.exceptionDetails.exception?.description ?? expression);
    return r.result.value;
  };
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: W,
    height: H,
    deviceScaleFactor: 1,
    mobile: false,
  });
  // A file that is saved meanwhile must not start the page again.
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source:
      "window.WebSocket = class extends EventTarget { send() {} close() {} };",
  });
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/${opt("--page", "station-people.html")}`,
  });
  for (
    let i = 0;
    i < 1200 &&
    !(await page("window.__ready || !!window.__error").catch(() => false));
    i++
  )
    await sleep(250);
  const error = await page("window.__error || ''");
  if (error) throw Error(error);
  await film({
    page,
    from: Number(opt("--from", 0)),
    to: Number(opt("--to", Infinity)),
    save: (name, url) =>
      writeFileSync(join(out, name), Buffer.from(url.split(",")[1], "base64")),
  });
} finally {
  session.close();
  chrome.kill();
  vite?.kill();
}
