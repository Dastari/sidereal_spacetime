#!/usr/bin/env node
/**
 * Every full screen effect at half and full strength over one real game scene (one page load).
 *   node scripts/prefab-render-harness/screen-effects-sheet.mjs --out DIR [--query "prefab=..."]
 *     [--only cold,heat] [--with dark:1] [--strengths 0.5,1] [--w 960 --h 540] [--port 5393]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const out = resolve(opt("--out")),
  W = Number(opt("--w", 960)),
  H = Number(opt("--h", 540)),
  PORT = Number(opt("--port", 5393)),
  strengths = opt("--strengths", "0.5,1").split(",").map(Number),
  always = opt("--with", "").split(",").filter(Boolean),
  query = opt("--query", "prefab=fed.s.wren&interior=1");
const names = opt(
  "--only",
  "night-vision,low-air,blackout,hurt,stun,interference,heat,cold,poison,dark",
).split(",");
mkdirSync(out, { recursive: true });

// A file that is saved meanwhile must not load the page again.
process.env.NO_HMR = "1";
const vite = await startHarness(PORT);
const { chrome, endpoint } = await launchChrome(W, H);
try {
  const session = await cdp(endpoint);
  const { targetId } = await session.send("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await session.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const page = (method, params) => session.send(method, params, sessionId);
  session.on((m) => {
    if (
      m.method === "Runtime.consoleAPICalled" &&
      m.params.type === "error" &&
      m.sessionId === sessionId
    )
      console.error(
        m.params.args.map((a) => a.value ?? a.description).join(" "),
      );
  });
  const run = async (expression) => {
    const { result, exceptionDetails: wrong } = await page("Runtime.evaluate", {
      ...{ expression, returnByValue: true, awaitPromise: true },
    });
    if (wrong) throw Error(wrong.exception?.description ?? wrong.text);
    return result.value;
  };
  await page("Runtime.enable");
  await page("Page.enable");
  await page("Emulation.setDeviceMetricsOverride", {
    ...{ width: W, height: H, deviceScaleFactor: 1, mobile: false },
  });
  await page("Page.navigate", {
    url: `http://127.0.0.1:${PORT}/game.html?${query}&w=${W}&h=${H}`,
  });
  for (let i = 0; !(await run("!!window.__prefabReady")); i++) {
    const error = await run("window.__prefabError");
    if (error || i > 600) throw Error(error || "the scene did not appear");
    await sleep(500);
  }
  // The picture can be there although the page broke before it took the camera and the state.
  if (!(await run("!!(window.__prefabState && window.__prefabWorld)")))
    throw Error(
      (await run("window.__prefabError")) || "the scene was not set up",
    );
  const list = (extra) =>
    JSON.stringify(
      [...always, ...extra].map((e) => {
        const [name, strength] = e.split(":");
        return { name, strength: Number(strength) };
      }),
    );
  const shoot = async (file, extra) => {
    const frames = await run(`new Promise((done) => {
      const asked = ${list(extra)}, state = window.__prefabState;
      window.__prefabWorld.update(Object.assign(state, { screenEffects: () => asked, screenEffectsAtOnce: true }));
      const at = performance.now(); let n = 0, drawn = 0;
      const ready = () => !asked.length ||
        window.__prefabScene.activeCamera._postProcesses.some((p) => p?.name === "screen-effects");
      const seen = window.__prefabScene.onAfterRenderObservable.add(() => {
        n++;
        if (!ready() || ++drawn < 2) return;
        window.__prefabScene.onAfterRenderObservable.remove(seen);
        done(Math.round((performance.now() - at) / n));
      });
    })`);
    const shot = await page("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(out, file + ".png"), Buffer.from(shot.data, "base64"));
    console.log(file, frames + " ms a picture (software renderer)");
  };
  await shoot("none", []);
  for (const name of names)
    for (const s of strengths) await shoot(`${name}_${s}`, [`${name}:${s}`]);
} finally {
  chrome.kill();
  vite?.kill();
}
