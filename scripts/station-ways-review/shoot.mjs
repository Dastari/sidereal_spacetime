/** Film the station walk, or take single pictures of it.
 *
 *   node scripts/station-ways-review/shoot.mjs --out=DIR [--name=walk] [--query=view=watcher]
 *     [--size=1280x720] [--fps=20] [--from=0] [--to=40] [--stills=1,5.5,9] [--outside=x,y,halfHeight] [--budget=600]
 *     [--landings=ID,ID or all] one picture before each way down, from the deck above;
 *     [--off=6] with the person that many metres away from it
 *     [--at=deck,x,y] one picture with the person at that place
 *
 * The page advances by exact steps, so a slow computer films the same walk. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import {
  cdp,
  launchChrome,
  repo,
  sleep,
  up,
} from "../prefab-render-harness/cdp.mjs";

const flags = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = /^--([a-z]+)=(.*)$/s.exec(a);
    if (!m) throw Error(`Unknown argument ${a}`);
    return [m[1], m[2]];
  }),
);
const out = flags.out ?? "output/station-ways",
  name = flags.name ?? "walk",
  port = flags.port ?? "5519",
  fps = Number(flags.fps ?? 20),
  from = Number(flags.from ?? 0),
  to = Number(flags.to ?? 60),
  budget = Number(flags.budget ?? Infinity),
  stills = flags.stills?.split(",").map(Number),
  [width, height] = (flags.size ?? "1280x720").split("x").map(Number);
const base = `http://127.0.0.1:${port}/index.html`,
  frames = `${out}/${name}-frames`;
const standing = flags.landings ?? flags.at;
mkdirSync(stills || standing ? out : frames, { recursive: true });
let server;
if (!(await up(base))) {
  server = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--config",
      "scripts/station-ways-review/vite.config.ts",
      "--port",
      port,
      // Two films may be made at once: each has its own port and cache.
      "--bypass-lock",
    ],
    {
      cwd: repo,
      stdio: ["ignore", "ignore", "inherit"],
      env: { ...process.env, STATION_WAYS_CACHE: port },
    },
  );
  for (let i = 0; i < 120 && !(await up(base)); i++) await sleep(250);
}
const { chrome, endpoint, profile } = await launchChrome(width, height);
let failed = false;
try {
  const client = await cdp(endpoint);
  const { targetId } = await client.send("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await client.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  client.on((msg) => {
    if (msg.method !== "Runtime.exceptionThrown") return;
    failed = true;
    const e = msg.params.exceptionDetails;
    console.error(e.exception?.description ?? e.text);
  });
  const send = (method, params) => client.send(method, params, sessionId);
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails)
      throw Error(r.exceptionDetails.exception?.description ?? "page error");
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
  await send("Page.navigate", {
    url: `${base}?${flags.query ?? ""}${standing ? "&stand" : ""}`,
  });
  for (
    const start = Date.now();
    !(await evaluate("!!window.review?.ready()"));
  ) {
    if (failed || Date.now() - start > 90_000)
      throw Error("The review page did not start");
    await sleep(100);
  }
  let shot = 0;
  const began = Date.now(),
    spent = () => (Date.now() - began) / 1000;
  const jpeg = async (file) => {
    const { data } = await send("Page.captureScreenshot", {
      format: "jpeg",
      quality: 92,
    });
    writeFileSync(file, Buffer.from(data, "base64"));
  };
  if (standing) {
    const wanted = flags.landings?.split(",") ?? ["at"],
      place = (flags.at ?? "").split(",").map(Number);
    let time = 0.1;
    for (const { id, deck, x, y } of flags.at
      ? [{ id: "at", deck: place[0], x: place[1], y: place[2] }]
      : await evaluate(`review.landings(${flags.off ?? ""})`)) {
      if (flags.landings !== "all" && !wanted.some((w) => id.startsWith(w)))
        continue;
      await evaluate(`review.stand(${deck},${x},${y})`);
      // Enough steps for the rooms around to be built and the doors to settle.
      for (let i = 0; i < 24; i++)
        await evaluate(`review.frame(${(time += 0.05)})`);
      await jpeg(`${out}/${name}-${id}.jpg`);
      console.log(id, "draws", await evaluate("review.draws()"));
    }
  }
  for (let i = 1; !standing && i / fps <= to; i++) {
    if (spent() > budget) {
      console.log("Out of time after", i / fps, "seconds of the walk");
      break;
    }
    // A later part of the walk needs only a second of run-up.
    if (i / fps < from - 1) continue;
    const time = i / fps + 0.1;
    await evaluate(`review.frame(${time})`);
    const { step, of } = await evaluate("review.route()");
    const still = stills?.some((s) => Math.abs(s - i / fps) < 0.5 / fps);
    if (still || (!stills && i / fps >= from))
      await jpeg(
        still
          ? `${out}/${name}-${String(i / fps).padStart(5, "0")}.jpg`
          : `${frames}/${String(shot++).padStart(4, "0")}.jpg`,
      );
    if (step >= of) {
      console.log("The walk ended after", i / fps, "seconds");
      break;
    }
  }
  if (flags.outside) {
    const [x, y, half] = flags.outside.split(",").map(Number);
    console.log("outside", await evaluate(`review.outside(${x},${y},${half})`));
    await jpeg(`${out}/${name}-outside.jpg`);
  }
  console.log("Drawn in", Math.round(spent()), "seconds");
  console.log(
    JSON.stringify(
      await evaluate(
        "({...review.worst, at: undefined, end: (({deck,x,y,link}) => ({deck,x,y,link}))(review.at())})",
      ),
    ),
  );
} finally {
  chrome.kill();
  server?.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true });
}
if (!stills && !standing) {
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-framerate",
    String(fps),
    "-i",
    `${frames}/%04d.jpg`,
    "-c:v",
    "libx264",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    `${out}/${name}.mp4`,
  ]);
  rmSync(frames, { recursive: true });
}
if (failed) process.exitCode = 1;
