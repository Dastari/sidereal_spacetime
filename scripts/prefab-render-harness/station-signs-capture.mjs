/** node station-signs-capture.mjs OUT PORT shots.json [query]   One picture for each shot. */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";
const [out, port, file, query = ""] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const shots = JSON.parse(readFileSync(file, "utf8"));
const vite = await startHarness(Number(port));
const { chrome, endpoint, profile } = await launchChrome(1920, 1080);
const end = () => {
  chrome.kill();
  vite?.kill();
  rmSync(profile, { recursive: true, force: true });
};
process.on("exit", end);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(130));
const session = await cdp(endpoint);
const { targetId } = await session.send("Target.createTarget", {
  url: "about:blank",
});
const { sessionId } = await session.send("Target.attachToTarget", {
  targetId,
  flatten: true,
});
const page = (m, p) => session.send(m, p, sessionId);
session.on((m) => {
  if (m.method === "Runtime.exceptionThrown")
    console.error(
      m.params.exceptionDetails.exception?.description ??
        m.params.exceptionDetails.text,
    );
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
    console.error(m.params.args.map((a) => a.value ?? a.description).join(" "));
});
await page("Runtime.enable");
await page("Page.enable");
const size = (w, h) =>
  page("Emulation.setDeviceMetricsOverride", {
    width: w,
    height: h,
    deviceScaleFactor: 1,
    mobile: false,
  });
const js = async (expression) => {
  const r = await page("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails)
    throw Error(r.exceptionDetails.exception?.description ?? expression);
  return r.result.value;
};
await size(1920, 1080);
let shown;
async function open(query) {
  if (query === shown) return;
  shown = undefined;
  await page("Page.navigate", {
    url: `http://127.0.0.1:${port}/station-signs.html${query}`,
  });
  await sleep(500);
  const started = Date.now();
  while (!(await js("window.__signsReady===true").catch(() => false))) {
    if (Date.now() - started > 90000)
      throw Error("The review scene did not start");
    await sleep(250);
  }
  shown = query;
}
let failed = 0;
for (const shot of shots) {
  try {
    const [w, h] = shot.size ?? [1920, 1080];
    await open(shot.query ?? query);
    await size(w, h);
    const stats = await js(
      `(${shot.js ?? "(s)=>window.__signs.look(s)"})(${JSON.stringify(shot)})`,
    );
    await js(
      "(async()=>{window.__signs.engine.resize();await window.__signs.scene.whenReadyAsync();for(let i=0;i<4;i++)await new Promise(requestAnimationFrame)})()",
    );
    const { data } = await page("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${out}/${shot.name}.png`, Buffer.from(data, "base64"));
    console.log(shot.name, JSON.stringify(stats));
  } catch (e) {
    // The other pictures are still worth having.
    failed++;
    console.error(shot.name, e.message);
  }
}
session.close();
end();
process.exit(failed ? 1 : 0);
