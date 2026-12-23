/** Pictures of every walk-in shop's goods: node …/station-shops-capture.mjs <out> [port] */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const out = process.argv[2] ?? "output/station-shops";
const port = Number(process.argv[3] ?? 5391);
const pages = [
  "weapons",
  "weapons:front",
  "weapons:case",
  "weapons:counter",
  "armour",
  "armour:front",
  "general",
  "general:front",
  "general:counter",
  "eva",
  "engines",
  "engines:front",
  "power",
  "guns-and-shields",
  "noodle-bar:front",
  "noodle-bar:counter",
];
mkdirSync(out, { recursive: true });
const vite = await startHarness(port);
const { chrome, endpoint, profile } = await launchChrome(1280, 720);
try {
  const client = await cdp(endpoint);
  const { targetId } = await client.send("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await client.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const send = (method, params) => client.send(method, params, sessionId);
  client.on((m) => {
    if (m.method === "Runtime.exceptionThrown")
      console.log(m.params.exceptionDetails.exception?.description);
  });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });
  for (const page of pages) {
    const [shop, view = "room"] = page.split(":");
    await send("Page.navigate", {
      url: `http://127.0.0.1:${port}/station-shops.html?shop=${shop}&view=${view}`,
    });
    let facts;
    for (let i = 0; i < 160 && !facts; i++) {
      await sleep(250);
      const r = await send("Runtime.evaluate", {
        expression:
          "window.shopReview?.ready ? JSON.stringify({ draws: shopReview.draws(), triangles: shopReview.triangles(), goods: shopReview.goods }) : ''",
        returnByValue: true,
      });
      facts = r.result?.value;
    }
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${out}/${shop}-${view}.png`, Buffer.from(data, "base64"));
    console.log(page, facts || "never ready");
  }
} finally {
  chrome.kill();
  vite?.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
