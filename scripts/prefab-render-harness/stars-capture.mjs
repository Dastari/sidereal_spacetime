#!/usr/bin/env node
/** Pictures of stars from `stars.html`, one browser for all of them.
 *   node scripts/prefab-render-harness/stars-capture.mjs --out DIR --looks looks.json [--w 960 --h 540] [--api webgpu]
 *   ... --film: every look has `seconds` and may have `to`, where its camera goes meanwhile; one film.mp4 of all.
 * `looks.json`: { "name": { appearance, radius, camera, ... } }, see `Look` in stars.ts. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const args = process.argv.slice(2),
  opt = (name, other) => {
    const at = args.indexOf(name);
    return at < 0 ? other : args[at + 1];
  };
const out = resolve(opt("--out", "output/stars")),
  looks = JSON.parse(readFileSync(opt("--looks"), "utf8")),
  only = opt("--only")?.split(","),
  W = Number(opt("--w", 960)),
  H = Number(opt("--h", 540)),
  port = Number(opt("--port", 5437));
mkdirSync(out, { recursive: true });
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(W, H);
try {
  const session = await cdp(endpoint),
    { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
    }),
    { sessionId } = await session.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    }),
    page = (method, params) => session.send(method, params, sessionId),
    run = async (expression) => {
      const { result, exceptionDetails: bad } = await page("Runtime.evaluate", {
        ...{ expression, awaitPromise: true, returnByValue: true },
      });
      if (bad) throw Error(bad.exception?.description ?? bad.text);
      return result.value;
    };
  session.on((m) => {
    if (m.method === "Runtime.exceptionThrown")
      console.error(m.params.exceptionDetails.exception?.description);
  });
  await page("Runtime.enable");
  await page("Page.enable");
  await page("Emulation.setDeviceMetricsOverride", {
    ...{ width: W, height: H, deviceScaleFactor: 1, mobile: false },
  });
  const api = opt("--api");
  await page("Page.navigate", {
    url: `http://127.0.0.1:${port}/stars.html?${api ? `api=${api}` : ""}`,
  });
  for (let i = 0; !(await run("!!window.stars?.ready")); i++) {
    if (i > 600) throw Error("The page did not start");
    await sleep(250);
  }
  // `--portraits`: the small pictures of the map, instead of scenes.
  if (process.argv.includes("--portraits"))
    for (const id of await run("window.stars.kinds")) {
      const data = await run(`stars.portrait(${JSON.stringify(id)})`);
      writeFileSync(
        join(out, `${id}-alpha-v1.webp`),
        Buffer.from(data.split(",")[1], "base64"),
      );
    }
  const costs = {},
    FPS = 30,
    film =
      process.argv.includes("--film") &&
      spawn(
        "ffmpeg",
        [
          ...[
            "-y",
            "-loglevel",
            "error",
            "-f",
            "image2pipe",
            "-framerate",
            FPS,
          ],
          ...["-c:v", "mjpeg", "-i", "-", "-c:v", "libx264", "-crf", "20"],
          ...["-pix_fmt", "yuv420p", "-movflags", "+faststart"],
          join(out, "film.mp4"),
        ].map(String),
        { stdio: ["pipe", "inherit", "inherit"] },
      );
  for (const [name, look] of Object.entries(looks)) {
    if (only && !only.some((o) => name.startsWith(o))) continue;
    const began = Date.now();
    costs[name] = await run(`stars.look(${JSON.stringify(look)})`);
    if (film) {
      const from = look.camera,
        to = look.to ?? from,
        frames = Math.round(look.seconds * FPS);
      for (let i = 0; i < frames; i++) {
        const s = i / Math.max(1, frames - 1),
          soft = s * s * (3 - 2 * s),
          eye = from.map((v, k) => v + (to[k] - v) * soft);
        await run(`stars.next(${1 / FPS},${JSON.stringify(eye)})`);
        const { data } = await page("Page.captureScreenshot", {
          ...{ format: "jpeg", quality: 95 },
        });
        if (!film.stdin.write(Buffer.from(data, "base64")))
          await once(film.stdin, "drain");
      }
    }
    const { data } = await page("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(out, `${name}.png`), Buffer.from(data, "base64"));
    console.log(name, JSON.stringify(costs[name]), `${Date.now() - began} ms`);
  }
  if (film) {
    film.stdin.end();
    await once(film, "close");
  }
  writeFileSync(join(out, "costs.json"), JSON.stringify(costs, null, 2));
  session.close();
} finally {
  chrome.kill();
  vite?.kill();
}
process.exit(0);
