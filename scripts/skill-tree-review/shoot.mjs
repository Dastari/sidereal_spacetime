/** node scripts/skill-tree-review/shoot.mjs <out> <port> "name|WxH[@factor]|query" ... */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep } from "../prefab-render-harness/cdp.mjs";
const [out, port, ...shots] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const { chrome, endpoint, profile } = await launchChrome(1920, 1080);
let bad = false;
try {
  const client = await cdp(endpoint);
  client.on((m) => {
    if (m.method !== "Runtime.exceptionThrown") return;
    bad = true;
    const e = m.params.exceptionDetails;
    console.error(e.exception?.description ?? e.text);
  });
  const take = async (shot) => {
    const [name, size, query] = shot.split("|");
    const [, w, h, f] = /^(\d+)x(\d+)(?:@([\d.]+))?$/.exec(size).map(Number);
    const { targetId } = await client.send("Target.createTarget", {
      url: "about:blank",
    });
    const { sessionId } = await client.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const send = (m, p) => client.send(m, p, sessionId);
    const run = async (expression) =>
      (
        await send("Runtime.evaluate", {
          expression,
          awaitPromise: true,
          returnByValue: true,
        })
      ).result.value;
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", {
      width: w,
      height: h,
      deviceScaleFactor: f || 1,
      mobile: false,
    });
    await send("Page.navigate", {
      url: `http://127.0.0.1:${port}/scripts/skill-tree-review/index.html?${query}`,
    });
    for (let i = 0; i < 300; i++) {
      if (await run("!!window.ui?.paintMetrics().repaints")) break;
      await sleep(100);
    }
    await run(
      "document.fonts.ready.then(()=>new Promise(d=>setTimeout(d,500))).then(()=>(again(),new Promise(d=>setTimeout(d,400))))",
    );
    const told = await run("JSON.stringify({cut:[...cut],notes:[...notes]})");
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${out}/${name}.png`, Buffer.from(data, "base64"));
    console.log(name, told);
    await client.send("Target.closeTarget", { targetId });
  };
  const queue = [...shots];
  await Promise.all(
    [1, 2, 3].map(async () => {
      for (let s; (s = queue.shift());) await take(s);
    }),
  );
} finally {
  chrome.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(bad ? 1 : 0);
