#!/usr/bin/env node
/**
 * Run weapon-feel.ts in headless Chrome (software WebGL, 127.0.0.1 only).
 *   node weapon-feel-capture.mjs --web BUILD --out DIR --jobs jobs.json [--port 5491] [--size 1280x540]
 *   [--page weapon-surfaces | station-arena | seats], station-arena with --data its recorded fight.
 * jobs: [{ "kind": "play" | "cover" | "stills" | "patrol" | "measure", "clip", "take", "mode", "options" | "times" | "frames" }]
 * Frames go to DIR/frames/<clip>/NNNN.jpg, clips to DIR/<clip>.mp4 at 60 fps, numbers to stdout.
 */
import { execFileSync } from "node:child_process";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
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
  port = Number(opt("--port", 5491)),
  view = opt("--page", "weapon-feel"),
  jobs = JSON.parse(readFileSync(resolve(opt("--jobs")), "utf8"));
const [W, H] = opt("--size", "1280x540").split("x").map(Number);
const clean = (s) => s.replace(/[^\w.-]/g, "");
const types = { ".js": "text/javascript", ".glb": "model/gltf-binary" };
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "POST") {
    const [, , clip, n] = url.pathname.split("/");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const file = `${String(Number(n)).padStart(4, "0")}.jpg`;
      writeFileSync(
        join(out, "frames", clean(clip), file),
        Buffer.concat(chunks),
      );
      res.end();
    });
    return;
  }
  if (url.pathname === "/") {
    res.setHeader("Content-Type", "text/html");
    return res.end(
      `<!doctype html><body style="margin:0;background:#111"><canvas id="view"></canvas><script type="module" src="/web/${clean(view)}.js"></script>`,
    );
  }
  const path = normalize(decodeURIComponent(url.pathname));
  const file = path.startsWith("/web/fonts/")
    ? join(repo, "packages/canvas-ui/src/fonts", path.slice(11))
    : path === "/data/recording.json" && opt("--data")
      ? resolve(opt("--data"))
      : path.startsWith("/web/")
        ? join(web, path.slice(5))
        : path.startsWith("/assets/ship-components/fleet/")
          ? join(repo, ".runtime/prefab-harness", path.slice(8))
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
  if (
    m.method === "Runtime.consoleAPICalled" &&
    ["error", "warning"].includes(m.params.type)
  )
    console.error(
      m.params.args
        .map((a) => a.value ?? a.description ?? "")
        .join(" ")
        .slice(0, 900),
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
await page("Page.navigate", {
  url: `http://127.0.0.1:${port}/?w=${W}&h=${H}&${opt("--query", "")}`,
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
const call = (method, ...values) =>
  js(
    `window.__feel.${method}(${values.map((v) => JSON.stringify(v ?? null)).join(",")})`,
    true,
  );
for (const job of jobs) {
  const t0 = Date.now();
  if (job.kind === "measure") {
    const result = await call("measure", job.take, job.frames ?? 240);
    console.log(JSON.stringify({ clip: job.clip, ...result }));
    continue;
  }
  const dir = join(out, "frames", clean(job.clip));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const result =
    job.kind === "stills" || job.kind === "patrol"
      ? await call(job.kind, job.clip, job.take, job.times)
      : await call(
          job.kind === "cover" ? "cover" : "play",
          job.clip,
          job.take,
          job.mode,
          job.options ?? {},
        );
  if (job.kind === "play" || job.kind === "cover")
    execFileSync("ffmpeg", [
      ...["-v", "error", "-y", "-threads", "2", "-framerate"],
      String(60 / (job.options?.every ?? 1)),
      ...["-i", join(dir, "%04d.jpg"), "-c:v", "libx264"],
      ...["-pix_fmt", "yuv420p", "-crf", "19", join(out, `${job.clip}.mp4`)],
    ]);
  console.log(
    job.clip,
    JSON.stringify(result),
    ((Date.now() - t0) / 1000).toFixed(1) + "s",
    JSON.stringify(await js("window.__feel.events")),
  );
}
session.close();
chrome.kill();
server.close();
process.exit(0);
