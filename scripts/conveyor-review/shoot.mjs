/** Stills and clips of the conveyor review page.
 *
 *   node scripts/conveyor-review/shoot.mjs <shots.mjs> [out folder]
 *
 * The shot file exports a list of { page, name, size?, do?, fps?, scenes? }.
 * `do` runs in the page with `review` in scope. A shot with `scenes` becomes an
 * MP4: each scene is { do?, seconds, rate? } in simulation time. */
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  cdp,
  launchChrome,
  repo,
  sleep,
  up,
} from "../prefab-render-harness/cdp.mjs";

const [shotFile, out = "output/conveyor-review"] = process.argv.slice(2);
const { default: shots } = await import(pathToFileURL(resolve(shotFile)).href);
const port = "5490";
const base = `http://127.0.0.1:${port}/scripts/conveyor-review/index.html`;
mkdirSync(out, { recursive: true });
let server;
if (!(await up(base))) {
  server = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--config",
      "scripts/conveyor-review/vite.config.ts",
      "--port",
      port,
    ],
    { cwd: repo, stdio: "ignore" },
  );
  for (let i = 0; i < 240 && !(await up(base)); i++) await sleep(250);
}
const { chrome, endpoint, profile } = await launchChrome(1600, 900);
let failed = false;
try {
  const client = await cdp(endpoint);
  client.on((m) => {
    if (m.method === "Runtime.exceptionThrown") {
      failed = true;
      const e = m.params.exceptionDetails;
      console.error(e.exception?.description ?? e.text);
    }
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
      console.error(...m.params.args.map((a) => a.value ?? a.description));
  });
  let open, send, evaluate;
  for (const shot of shots) {
    const [width, height] = shot.size ?? [1600, 900];
    const key = shot.page + width + "x" + height;
    if (open?.key !== key || shot.fresh) {
      if (open) await client.send("Target.closeTarget", { targetId: open.id });
      const { targetId } = await client.send("Target.createTarget", {
        url: "about:blank",
      });
      const { sessionId } = await client.send("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      open = { key, id: targetId };
      send = (method, params) => client.send(method, params, sessionId);
      evaluate = async (expression) => {
        const r = await send("Runtime.evaluate", {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        if (r.exceptionDetails)
          throw Error(
            r.exceptionDetails.exception?.description ??
              r.exceptionDetails.text,
          );
        return r.result.value;
      };
      await send("Runtime.enable");
      await send("Page.enable");
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await send("Page.navigate", { url: base + "?" + shot.page });
      for (let i = 0; !(await evaluate("!!window.review?.ready")); i++) {
        if (failed || i > 1200) throw Error(shot.page + " did not start");
        await sleep(100);
      }
    }
    const run = (code) =>
      evaluate(`(async () => { const review = window.review; ${code} })()`);
    const grab = async (format, quality) =>
      Buffer.from(
        (await send("Page.captureScreenshot", { format, quality })).data,
        "base64",
      );
    const started = Date.now();
    if (shot.do) {
      const said = await run(shot.do);
      if (said !== undefined) console.log(shot.name, JSON.stringify(said));
    }
    if (shot.scenes) {
      const fps = shot.fps ?? 20;
      const file = `${out}/${shot.name}.mp4`;
      const film = spawn(
        "ffmpeg",
        // prettier-ignore
        ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
          "-threads", "2", "-c:v", "libx264", "-crf", "19", "-pix_fmt", "yuv420p", "-movflags", "+faststart", file],
        { stdio: ["pipe", "inherit", "inherit"] },
      );
      const closed = new Promise((done) => film.on("close", done));
      let frames = 0;
      for (const scene of shot.scenes) {
        if (scene.do) await run(scene.do);
        const rate = scene.rate ?? 1;
        const n = Math.round(scene.seconds * fps);
        for (let i = 0; i < n; i++, frames++) {
          await run(`review.advance(${rate / fps})`);
          film.stdin.write(await grab("jpeg", 93));
        }
      }
      film.stdin.end();
      await closed;
      console.log(file, frames, "frames", (Date.now() - started) / 1000, "s");
    } else if (!shot.quiet) {
      await run("review.draw()");
      writeFileSync(`${out}/${shot.name}.png`, await grab("png"));
      console.log(`${out}/${shot.name}.png`, (Date.now() - started) / 1000);
    }
  }
} finally {
  chrome.kill();
  server?.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
