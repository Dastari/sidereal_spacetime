/**
 * Pictures of the tractor beam (tractor.ts).
 *   node scripts/prefab-render-harness/tractor-film.mjs OUT_DIR --size 1280x720 --design ribbon --from 0 --to 24 [--fps 24]
 *   ... OUT_DIR --shots shots.json   // [{ "name", "t", "camera"?: [x, y, height, half, beta, alpha, inside?], "js"? }], places of the plan
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  cdp,
  launchChrome,
  sleep,
  startHarness,
  WEBGPU_FLAGS,
} from "./cdp.mjs";

const [out, ...rest] = process.argv.slice(2),
  option = (name, fallback) =>
    rest.includes(`--${name}`) ? rest[rest.indexOf(`--${name}`) + 1] : fallback,
  port = Number(option("port", 5477)),
  design = option("design", "ribbon"),
  fps = Number(option("fps", 24)),
  [width, height] = option("size", "960x540").split("x").map(Number);
mkdirSync(out, { recursive: true });
process.env.NO_HMR = "1";
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(
    width,
    height,
    rest.includes("--webgpu") ? WEBGPU_FLAGS : [],
  );
try {
  const client = await cdp(endpoint),
    { targetId } = await client.send("Target.createTarget", {
      url: "about:blank",
    }),
    { sessionId } = await client.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    }),
    send = (method, params) => client.send(method, params, sessionId),
    run = async (expression) => {
      const r = await Promise.race([
        send("Runtime.evaluate", {
          expression,
          returnByValue: true,
          awaitPromise: true,
        }),
        new Promise((_, reject) => {
          setTimeout(
            () => reject(Error("Render timeout at " + expression.slice(0, 80))),
            240_000,
          ).unref();
        }),
      ]);
      if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description);
      return r.result.value;
    },
    shoot = async (name) => {
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${out}/${name}.png`, Buffer.from(data, "base64"));
    };
  client.on((m) => {
    if (m.method === "Runtime.exceptionThrown")
      console.log(m.params.exceptionDetails.exception?.description);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
      console.log(
        m.params.args
          .map((a) => a.value)
          .join(" ")
          .slice(0, 400),
      );
  });
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/tractor.html?w=${width}&h=${height}&design=${design}${option("query", "")}`,
  });
  for (let i = 0; !(await run("!!window.__ready || !!window.__error")); i++) {
    if (i > 1200) throw Error("Never ready");
    await sleep(500);
  }
  console.log(
    "ready",
    (await run("window.__error")) ?? "",
    await run("JSON.stringify(__tractor.times)"),
  );
  const list = option("shots", "");
  if (list)
    for (const { name, t, camera, js } of JSON.parse(
      readFileSync(list, "utf8"),
    )) {
      const begun = Date.now();
      if (js) await run(js);
      await run(
        `(async () => { __tractor.camera = ${camera ? `__tractor.look(...${JSON.stringify(camera)})` : "null"}; await __tractor.jump(${t}); await __tractor.frames(2); })()`,
      );
      await shoot(name);
      console.log(
        name,
        Date.now() - begun,
        "ms",
        await run("JSON.stringify(__tractor.cost())"),
      );
    }
  else {
    const first = Math.round(Number(option("from", 0)) * fps),
      last = Math.round(
        Number(option("to", await run("__tractor.times.end"))) * fps,
      );
    // What the first picture shows has settled, wherever the piece of film begins.
    await run(`__tractor.jump(${first / fps}, 1.2, ${Math.min(fps, 24)})`);
    for (let i = first; i < last; i++) {
      await run(`__tractor.at(${i / fps}, ${1 / fps})`);
      await shoot(`f${String(i).padStart(5, "0")}`);
      if (i % 24 === 0) console.log(i, "of", last);
    }
  }
} finally {
  chrome.kill();
  vite?.kill();
}
