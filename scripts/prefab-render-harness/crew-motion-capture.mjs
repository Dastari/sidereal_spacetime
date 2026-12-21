#!/usr/bin/env node
/**
 * Record crew motion clips from crew-motion.ts (real crew pipeline, SwiftShader WebGL, 127.0.0.1).
 *   node crew-motion-capture.mjs --web BUILD/web --out DIR --port 5488 --only walk,run [--gait /assets/..glb]
 *     [--query "body=female&view=side"] [--size 960x540] [--every 2] [--from s] [--to s] [--name suffix]
 * Writes DIR/frames/<clip>/NNNN.jpg, DIR/<clip>.mp4 and DIR/<clip>-strip.jpg.
 */
import { execFileSync } from "node:child_process";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { cdp, launchChrome, repo, sleep } from "./cdp.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i < 0 ? d : args[i + 1];
};
const web = resolve(opt("--web")),
  out = resolve(opt("--out")),
  port = Number(opt("--port", 5488));
const [W, H] = opt("--size", "960x540").split("x").map(Number);
const every = Number(opt("--every", 2)),
  suffix = opt("--name", "");
const types = {
  ".js": "text/javascript",
  ".glb": "model/gltf-binary",
  ".json": "application/json",
  ".png": "image/png",
};
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "POST") {
    const [, , clip, n] = url.pathname.split("/");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      writeFileSync(
        join(
          out,
          "frames",
          clip.replace(/[^\w.-]/g, ""),
          `${String(Number(n)).padStart(4, "0")}.jpg`,
        ),
        Buffer.concat(chunks),
      );
      res.end();
    });
    return;
  }
  if (url.pathname === "/") {
    res.setHeader("Content-Type", "text/html");
    return res.end(
      '<!doctype html><body style="margin:0;background:#111"><canvas id="view"></canvas><script type="module" src="/web/crew-motion.js"></script>',
    );
  }
  const path = normalize(decodeURIComponent(url.pathname));
  const file = path.startsWith("/web/")
    ? join(web, path.slice(5))
    : path.startsWith("/assets/")
      ? join(repo, "assets/runtime", path.slice(8))
      : "";
  if (
    !file ||
    path.includes("..") ||
    !existsSync(file) ||
    !statSync(file).isFile()
  ) {
    res.statusCode = 404;
    return res.end();
  }
  res.setHeader(
    "Content-Type",
    types[extname(file)] ?? "application/octet-stream",
  );
  createReadStream(file).pipe(res);
});
await new Promise((r, x) => server.listen(port, "127.0.0.1", r).on("error", x));
const { chrome, endpoint, profile } = await launchChrome(W, H);
process.on("exit", () => {
  chrome.kill();
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    /* chrome is still closing */
  }
});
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
      m.params.exceptionDetails?.exception?.description?.slice(0, 600),
    );
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
    console.error(
      m.params.args
        .map((a) => a.value ?? a.description ?? "")
        .join(" ")
        .slice(0, 600),
    );
});
await page("Runtime.enable");
const js = async (expression, awaitPromise = false) => {
  const r = await page("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise,
  });
  if (r.exceptionDetails)
    throw Error(r.exceptionDetails.exception?.description ?? expression);
  return r.result.value;
};
const gait = opt("--gait", "");
await page("Page.navigate", {
  url: `http://127.0.0.1:${port}/?w=${W}&h=${H}${gait ? `&gait=${encodeURIComponent(gait)}` : ""}&${opt("--query", "")}`,
});
for (
  let i = 0;
  i < 400 &&
  !(await js("window.__ready || !!window.__error").catch(() => false));
  i++
)
  await sleep(150);
const error = await js("window.__error || ''");
if (error) throw Error(error);
for (const name of opt("--only", "walk").split(",")) {
  const clip = name + suffix,
    dir = join(out, "frames", clip);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  const shots = await js(
    `window.__motion.play(${JSON.stringify(name)}, ${JSON.stringify(clip)}, ${every}, ${Number(opt("--from", 0))}, ${Number(opt("--to", 1e9))})`,
    true,
  );
  const fps = 62.5 / every;
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-threads",
    "2",
    "-framerate",
    String(fps),
    "-i",
    join(dir, "%04d.jpg"),
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    "20",
    join(out, `${clip}.mp4`),
  ]);
  console.log(
    clip,
    shots,
    "frames",
    ((Date.now() - t0) / 1000).toFixed(1) + "s",
    readdirSync(dir).length,
  );
}
session.close();
chrome.kill();
server.close();
process.exit(0);
