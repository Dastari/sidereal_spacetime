/**
 * The fog that moves with ships, missiles, blasts and lightning, as numbered pictures, fifteen a second.
 *   node scripts/prefab-render-harness/living-fog.mjs OUT_DIR [--motion full|low|off] [--port 5463]
 *     [--size 640x360] [--seconds 13] [--only 40,90,150] [--view flight|helm] [--quiet]
 *     [--looks dark-field,plasma-storm] [--from 60]   one folder for each kind of field, from this picture on
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  port = Number(option("port", 5463)),
  frames = Math.round(Number(option("seconds", 13)) * 15),
  looks = option("looks", "dark-field").split(","),
  from = Number(option("from", 0)),
  only = option("only", "").split(",").filter(Boolean).map(Number),
  [width, height] = option("size", "640x360").split("x").map(Number);
mkdirSync(out, { recursive: true });
process.env.NO_HMR = "1";
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(width, height);
const problems = [];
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
  client.on((m) => {
    if (m.method === "Runtime.consoleAPICalled" && m.params.type !== "log")
      problems.push(
        m.params.args
          .map((a) => a.value ?? a.description)
          .join(" ")
          .slice(0, 600),
      );
    if (m.method === "Runtime.exceptionThrown")
      problems.push(m.params.exceptionDetails.exception?.description);
  });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height, deviceScaleFactor: 1, mobile: false },
  });
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/ambience.html?w=${width}&h=${height}&fogMotion=${option("motion", "full")}`,
  });
  for (let i = 0; !(await run("!!window.__ready || !!window.__error")); i++) {
    // The server packed a file anew while the page loaded: once more, then it has them all.
    if (problems.some((p) => /dynamically imported/.test(p))) {
      problems.length = 0;
      await sleep(3000);
      await send("Page.reload");
      await sleep(2000);
    }
    if (i > 1400) throw Error("Never ready: " + (await run("window.__error")));
    await sleep(500);
  }
  for (const look of looks) {
    const folder = looks.length > 1 ? `${out}/${look}` : out;
    mkdirSync(folder, { recursive: true });
    await run(`(async () => { __areas.look = ${JSON.stringify(look)};
    window.__next ??= () => new Promise((r) => __scene.onAfterRenderObservable.addOnce(r));
    const T0 = 4_000_000, HIT = 7.4, quiet = ${rest.includes("--quiet")};
    const struck = __areas.nearStrike(T0 + 10_000), start = struck - 10_000;
    // The way of the ship, a step at a time: straight on, a hard turn, then it glides.
    const way = [{ x: 1480, y: -180, heading: 0 }];
    for (let i = 1; i < 400; i++) {
      const t = i / 15, a = way[i - 1];
      const speed = quiet ? 5 : t < 3 ? 48 : t < 7 ? 62 : Math.max(14, 62 - (t - 7) * 16);
      const turn = quiet ? 0 : t > 3 && t < 6.4 ? -0.62 * Math.min(1, (t - 3) * 2, (6.4 - t) * 2) : 0;
      const heading = a.heading + turn / 15;
      way.push({ heading, x: a.x - Math.sin(heading) * speed / 15, y: a.y + Math.cos(heading) * speed / 15 });
    }
    const hit = { x: way[111].x + 6, y: way[111].y + 44 };
    window.__at = async (i) => {
      const t = i / 15;
      __areas.hold(start + i * 1000 / 15);
      const left = HIT - t;
      Object.assign(__areas, { at: way[Math.max(0, i)], view: ${JSON.stringify(option("view", "flight"))}, half: 66,
        thrust: quiet ? 0 : t < 7 ? 0.9 : 0,
        missiles: !quiet && t > 5.6 && left > 0 ? [{ id: "m1", x: hit.x - 118 * left, y: hit.y - 16 * left, vx: 118, vy: 16 }] : [],
        bursts: !quiet && left <= 0 && left > -1 ? [{ id: "m1", x: hit.x, y: hit.y, at: 1_800_000_000_000 + start + HIT * 1000 }] : [] });
      __areas.show();
      await __next();
    };
    // The shaders come first, then the fog has stood for a while.
      for (let i = 0; i < 400 && (i < 60 || !(__scene.getMeshByName("fog-stream")?.isEnabled() || ${option("motion", "full") === "off"})); i++) {
        await __at(${from}); __areas.hold(start - 60_000 + i * 66); __areas.show(); await __next(); await new Promise((r) => setTimeout(r, 20));
      }
      for (let i = 0; i < 30; i++) { __areas.hold(start - 2100 + i * 66); __areas.show(); await __next(); }
    })()`);
    const began = Date.now();
    for (let i = from; i < frames; i++) {
      await run(`__at(${i})`);
      if (only.length && !only.includes(i)) continue;
      const { data } = await send("Page.captureScreenshot", {
        ...{ format: "jpeg", quality: 92 },
      });
      writeFileSync(
        `${folder}/${String(i).padStart(4, "0")}.jpg`,
        Buffer.from(data, "base64"),
      );
      if (only.length && i >= Math.max(...only)) break;
    }
    console.log(
      `${Math.round((Date.now() - began) / 1000)} s of pictures, ${look}`,
    );
  }
} finally {
  if (problems.length)
    console.log([...new Set(problems)].slice(0, 12).join("\n"));
  chrome.kill();
  vite?.kill();
}
