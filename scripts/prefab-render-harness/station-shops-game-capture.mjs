/** Shops of Keystone as the game draws them, on the station's own furniture:
 * node …/station-shops-game-capture.mjs <out> [port] [shop …] */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [, , out = "output/station-shops-game", port = "5392", ...only] =
  process.argv;
/** Middle of the picture, and half its height in metres. */
const looks = {
  weapons: { x: 92, y: 97, zoom: 9 },
  "weapons-close": { x: 88, y: 100, zoom: 4 },
  "weapons-counter": { x: 95, y: 99, zoom: 3.5 },
  armour: { x: 108, y: 96, zoom: 9 },
  general: { x: 89, y: 69, zoom: 8 },
  eva: { x: 99, y: 69, zoom: 8 },
  engines: { x: 158, y: 97, zoom: 9 },
  "ship-hall": { x: 198, y: 84, zoom: 14 },
  "ship-hall-close": { x: 206, y: 90, zoom: 7 },
  "noodle-bar": { x: 110, y: 69, zoom: 7 },
  freight: { x: 78, y: 90, zoom: 7 },
  "kiosk-street": { x: 97, y: 80, zoom: 5 },
};
mkdirSync(out, { recursive: true });
const vite = await startHarness(Number(port));
const { chrome, endpoint, profile } = await launchChrome(1600, 900);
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
  const run = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    return r.exceptionDetails?.exception?.description ?? r.result?.value;
  };
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1600,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/station-kit.html?parts&faction=federation`,
  });
  for (let i = 0; i < 400 && !(await run("!!window.__kitReady")); i++)
    await sleep(250);
  for (const [name, look] of Object.entries(looks)) {
    if (only.length && !only.includes(name)) continue;
    const facts = await run(
      `__kit.look(${JSON.stringify(look)}).then(JSON.stringify)`,
    );
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${out}/${name}.png`, Buffer.from(data, "base64"));
    console.log(name, facts);
  }
} finally {
  chrome.kill();
  vite?.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
