/**
 * The lightning of the dark field as numbered pictures, twenty a second, and a list of its strikes, so that
 * sounds can be laid under it. Four views of 15 seconds; each can be taken alone.
 *   node scripts/prefab-render-harness/ambience-lightning.mjs OUT_DIR [--views 0,1,2,3] [--part 1/3] [--start 272.3] [--port 5463] [--size 960x540]
 * A part of a view goes through the seconds before it with small pictures, but the fog does not fit exactly
 * where two parts meet: take a view whole for a film that is shown.
 * Writes OUT_DIR/00000.jpg ... and OUT_DIR/strikes-VIEW.json. Time 0 is picture 0.
 */
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const FPS = 20,
  VIEW_S = 15,
  VIEWS = [
    { view: "flight", half: 75, x: 500, heading: 1.57 },
    { view: "helm", x: 340, heading: 1.57 },
    { view: "deck", half: 48, x: 120, heading: 1.2 },
    { view: "helm", x: -80, heading: 2.4 },
  ];
const [out, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  [part, parts] = option("part", "1/1").split("/").map(Number),
  port = Number(option("port", 5463)),
  /** The first two views have two strikes close by and one deep in the cloud between them. */
  START_S = 1_800_000_000 + Number(option("start", 272.3)),
  [width, height] = option("size", "960x540").split("x").map(Number);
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
  // The game counts the time between two pictures of the film, not the time it takes to draw them.
  await run(`window.__step = 100;
    __scene.getEngine().getDeltaTime = () => __step;
    window.__at = async (view, s, step) => {
      __step = step;
      __areas.clock(${START_S} + s);
      const { x, heading, ...how } = view, go = 14 * (s % ${VIEW_S});
      Object.assign(__areas, how, { thrust: 0.6,
        at: { x: x - go * Math.sin(heading), y: 60 + go * Math.cos(heading), heading } });
      __areas.show();
      await new Promise((r) => __scene.onAfterRenderObservable.addOnce(r));
      // The page goes on drawing between two pictures of the film; no time passes in those.
      __step = 0.001;
      return __areas.now?.strike;
    }`);
  for (const n of option("views", "0,1,2,3").split(",").map(Number)) {
    const view = JSON.stringify(VIEWS[n]),
      first = n * VIEW_S * FPS,
      strikes = new Map();
    // Small pictures until the ship is wholly in the field.
    await run(`(async () => {
      const engine = __scene.getEngine();
      engine.setHardwareScalingLevel(8);
      for (let i = 0; i < 90; i++) await __at(${view}, ${n * VIEW_S}, 100);
      engine.setHardwareScalingLevel(1);
      for (let i = 0; i < 3; i++) await __at(${view}, ${n * VIEW_S}, 10);
    })()`);
    let drawn = first - 2;
    const length = (VIEW_S * FPS) / parts,
      from = first + (part - 1) * length;
    if (from > first) {
      await run("__scene.getEngine().setHardwareScalingLevel(8)");
      for (let i = first; i < from; drawn = i, i += 2)
        await run(`__at(${view}, ${i / FPS}, ${((i - drawn) * 1000) / FPS})`);
      await run("__scene.getEngine().setHardwareScalingLevel(1)");
    }
    for (let i = from; i < from + length; i++) {
      const name = (k) => `${out}/${String(k).padStart(5, "0")}.jpg`,
        s = i / FPS;
      // Between strikes every second picture stands twice as long.
      if (
        i > from &&
        i % 2 &&
        !(await run(`__areas.strikes(${START_S + s})`))
      ) {
        copyFileSync(name(i - 1), name(i));
        continue;
      }
      const strike = await run(
        `__at(${view}, ${s}, ${((i - drawn) * 1000) / FPS})`,
      );
      drawn = i;
      const { data } = await send("Page.captureScreenshot", {
        ...{ format: "jpeg", quality: 90 },
      });
      writeFileSync(name(i), Buffer.from(data, "base64"));
      if (strike && !strikes.has(strike.n)) {
        const { age: _, light: __, ...kept } = strike;
        strikes.set(strike.n, {
          filmS: Number((strike.startS - START_S).toFixed(3)),
          ...{ view: VIEWS[n].view, heading: VIEWS[n].heading },
          ship: await run("({ x: __areas.ship.x, y: __areas.ship.y })"),
          ...kept,
        });
      }
    }
    writeFileSync(
      `${out}/strikes-${n}-${part}.json`,
      JSON.stringify([...strikes.values()], null, 1),
    );
    console.log("view", n, "strikes", strikes.size);
  }
} finally {
  chrome.kill();
  vite?.kill();
}
