// cap.mjs OUT PAGE_WITH_QUERY READY_EXPR jobs.json : [{name, setup, frames:[[name, expr]]}]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "../../scripts/prefab-render-harness/cdp.mjs";
const [out, url, ready, list, size = "800x500"] = process.argv.slice(2), [w, h] = size.split("x").map(Number);
mkdirSync(out, { recursive: true }); process.env.NO_HMR = "1";
const vite = await startHarness(5463), { chrome, endpoint } = await launchChrome(w, h);
try {
  const c = await cdp(endpoint), { targetId } = await c.send("Target.createTarget", { url: "about:blank" }), { sessionId } = await c.send("Target.attachToTarget", { targetId, flatten: true }),
    send = (m, p) => c.send(m, p, sessionId), run = async (e) => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description); return r.result.value; };
  c.on((m) => { if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") console.log(m.params.args.map((a) => a.value).join(" ").slice(0, 300)); });
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `http://127.0.0.1:${5463}/${url}&w=${w}&h=${h}` });
  for (let i = 0; !(await run(`!!(${ready})`)); i++) { if (i > 400) throw Error("never ready " + (await run("window.__error"))); await sleep(500); }
  for (const { name, setup, frames } of JSON.parse(readFileSync(list, "utf8"))) {
    await run(`(async () => { ${setup ?? ""} })()`);
    for (const [n, e] of frames) { const v = await run(`(async () => { ${e} })()`); if (n) { const { data } = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(`${out}/${name}@${n}.png`, Buffer.from(data, "base64")); } if (v) console.log(name, n, v); }
  }
} finally { chrome.kill(); vite?.kill(); }
