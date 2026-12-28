/** Walk towards the Wren's airlock with the whole plan and with scoped rooms.
 * node scripts/prefab-render-harness/visitor-door.mjs OUT_DIR [PORT] [PAIRS] */
import { mkdirSync, writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

async function walk() {
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const before = window.__prefabState.interiorScope.visibleRooms;
  // Use object identity. A replacement with the same names looks identical in a still.
  const scene = window.__prefabScene;
  const banks = () =>
    new Map(
      scene.transformNodes
        .filter((node) => node.name.startsWith("authored-template:"))
        .map((node) => [node.name, node]),
    );
  const previous = banks();
  const tasks = [];
  const observer = new PerformanceObserver((list) =>
    tasks.push(...list.getEntries()),
  );
  observer.observe({ type: "longtask" });
  const times = [];
  const start = await frame();
  let done = false;
  // The rAF timestamp can precede the callback by a whole slow draw.
  // Keep the historical full-frame window and report the walk itself too.
  const walking = performance.now();
  let staged = 0;
  let shown = walking;
  const move = window.__prefabMove(0, 1).finally(() => {
    staged = times.length;
    shown = performance.now();
    done = true;
  });
  const sample = async () => {
    for (let i = 0; i < 12 || !done || i < staged + 2; i++)
      times.push(await frame());
  };
  const [rooms] = await Promise.all([move, sample()]);
  const finished = performance.now();
  const intervals = times.map((at, i) => at - (times[i - 1] ?? start));
  await frame();
  tasks.push(...observer.takeRecords());
  observer.disconnect();
  if (before.includes("room-lock") || !rooms.includes("room-lock"))
    throw Error("The walk did not open the airlock room");
  const next = banks();
  const retained = [...previous]
    .filter(([key, node]) => next.get(key) === node)
    .map(([key]) => key);
  const built = [...next.keys()].filter((key) => !retained.includes(key));
  return {
    before,
    retained,
    built,
    staged,
    revealMs: shown - walking,
    longestAfterMove: Math.max(
      0,
      ...tasks
        .filter((t) => t.startTime >= walking && t.startTime < finished)
        .map((t) => t.duration),
    ),
    rooms,
    frames: times.length,
    over50: intervals.filter((ms) => ms > 50).length,
    longestFrame: Math.max(...intervals),
    longestTask: Math.max(
      0,
      ...tasks
        .filter((t) => t.startTime >= start && t.startTime < times.at(-1))
        .map((t) => t.duration),
    ),
  };
}
const [out, port = "55692", pairs = "3"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
process.env.NO_HMR = "1";
const server = await startHarness(Number(port));
let chrome;
try {
  const browser = await launchChrome(640, 360);
  chrome = browser.chrome;
  const c = await cdp(browser.endpoint);
  const { targetId } = await c.send("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await c.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const send = (method, params = {}) => c.send(method, params, sessionId);
  const run = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails)
      throw Error(
        r.exceptionDetails.exception?.description ?? r.exceptionDetails.text,
      );
    return r.result.value;
  };
  const results = [];
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 640,
    height: 360,
    mobile: false,
    deviceScaleFactor: 1,
  });
  for (let pair = 0; pair < Number(pairs); pair++)
    for (const mode of ["whole", "rooms"]) {
      const url = `http://127.0.0.1:${port}/game.html?prefab=fed.s.wren-plan&interior=1&visitor=${mode === "whole" ? "1" : "rooms"}&frames=10&pair=${pair}`;
      await send("Page.navigate", { url });
      for (let i = 0; ; i++) {
        await sleep(250);
        const status = await run(
          `location.href===${JSON.stringify(url)}&&(window.__prefabError||window.__prefabReady)`,
        ).catch(() => false);
        if (status === true) break;
        if (status || i > 1400) throw Error(String(status || "Game not ready"));
      }
      const row = { mode, pair, ...(await run(`(${walk})()`)) };
      results.push(row);
      console.log(JSON.stringify(row));
      writeFileSync(
        out + "/visitor-door.json",
        JSON.stringify(results, null, 2),
      );
      if (!pair) {
        const { data } = await send("Page.captureScreenshot", {
          format: "png",
        });
        writeFileSync(out + "/" + mode + ".png", Buffer.from(data, "base64"));
      }
    }
} finally {
  chrome?.kill();
  server?.kill();
}
