/** Capture the character screen from fixture data.
 *
 * With --fps=25 the script is a list such as `wait 1; press slot-b; wait 2` and every
 * frame is saved to OUT/NAME/ for a video. Add `clock` to the query.
 *
 *   node scripts/character-select-review/shoot.mjs [--out=output/select] [--port=5487] SHOT ...
 *
 * --page=inventory-review takes the pictures from another page folder that has the same hooks.
 *
 * SHOT is `name|WIDTHxHEIGHT|query|script`. The script is optional, runs in the page
 * with `review` in scope, and may await. Shots run in one browser, two at a time. */
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import {
  cdp,
  launchChrome,
  repo,
  sleep,
  up,
} from "../prefab-render-harness/cdp.mjs";

const flags = {},
  shots = [];
for (const arg of process.argv.slice(2)) {
  const m = /^--([a-z]+)=(.*)$/s.exec(arg);
  if (m) flags[m[1]] = m[2];
  else {
    const [name, size = "1920x1080", query = "", script = ""] = arg.split("|");
    const [width, height] = size.split("x").map(Number);
    shots.push({ name, width, height, query, script });
  }
}
const out = flags.out ?? "output/select";
const page = flags.page ?? "character-select-review";
const port = flags.port ?? (page === "inventory-review" ? "5489" : "5487");
const base = `http://127.0.0.1:${port}/index.html`;
mkdirSync(out, { recursive: true });

let server;
if (!(await up(base))) {
  server = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--config",
      `scripts/${page}/vite.config.ts`,
      "--port",
      port,
    ],
    { cwd: repo, stdio: "ignore" },
  );
  for (let i = 0; i < 120 && !(await up(base)); i++) await sleep(250);
}
const { chrome, endpoint, profile } = await launchChrome(1920, 1080);
let failed = false;
try {
  const client = await cdp(endpoint);
  const names = new Map();
  client.on((msg) => {
    const name = names.get(msg.sessionId);
    if (msg.method === "Runtime.exceptionThrown") {
      failed = true;
      const e = msg.params.exceptionDetails;
      console.error(name, e.exception?.description ?? e.text);
    } else if (
      msg.method === "Log.entryAdded" &&
      msg.params.entry.level === "error"
    ) {
      console.error(name, msg.params.entry.text, msg.params.entry.url ?? "");
    } else if (
      msg.method === "Runtime.consoleAPICalled" &&
      ["error", "warning"].includes(msg.params.type)
    )
      console.error(
        name,
        msg.params.args
          .map((a) => a.value ?? a.description)
          .join(" ")
          .slice(0, 400),
      );
  });
  const take = async ({ name, width, height, query, script }) => {
    const { targetId } = await client.send("Target.createTarget", {
      url: "about:blank",
    });
    const { sessionId } = await client.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    names.set(sessionId, name);
    const send = (method, params) => client.send(method, params, sessionId);
    const evaluate = async (expression) => {
      const r = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails)
        throw new Error(
          r.exceptionDetails.exception?.description ?? r.exceptionDetails.text,
        );
      return r.result.value;
    };
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Log.enable");
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: Math.min(width, height) < 500,
    });
    // A phone: its own pages and no hover.
    await send("Emulation.setTouchEmulationEnabled", {
      enabled: Math.min(width, height) < 500,
      maxTouchPoints: 5,
    });
    const started = Date.now();
    await send("Page.navigate", { url: `${base}?${query}` });
    for (;;) {
      if (await evaluate("!!window.review?.ready()")) break;
      if (Date.now() - started > 15_000 && !(await evaluate("!!window.review")))
        throw new Error("The review page did not start");
      if (Date.now() - started > 60_000) {
        console.error(name, "was not ready after 60 s; captured as it stands");
        failed = true;
        break;
      }
      await evaluate("window.review?.run(0, 1)");
      await sleep(100);
    }
    await evaluate("window.review.run(0, 4)");
    /** Save the page as numbered pictures while a script moves the clock. */
    if (flags.fps) {
      mkdirSync(`${out}/${name}`, { recursive: true });
      const ms = 1000 / Number(flags.fps);
      let frame = 0;
      // `wait 1.2; press slot-b; type Mara` and so on.
      for (const step of script.split(";").map((v) => v.trim())) {
        const [verb, ...rest] = step.split(" ");
        const value = rest.join(" ");
        if (verb !== "wait") {
          await evaluate(`review.${verb}(${JSON.stringify(value)})`);
          continue;
        }
        for (let left = Number(value) * 1000; left > 0; left -= ms) {
          await evaluate(`review.step(${ms})`);
          const { data } = await send("Page.captureScreenshot", {
            format: "jpeg",
            quality: 92,
          });
          writeFileSync(
            `${out}/${name}/${String(frame++).padStart(4, "0")}.jpg`,
            Buffer.from(data, "base64"),
          );
        }
      }
      console.log(name, frame, "frames");
    } else if (script) {
      const value = await evaluate(`(async () => { ${script} })()`);
      if (value !== undefined) console.log(name, JSON.stringify(value));
    }
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(`${out}/${name}.png`, Buffer.from(data, "base64"));
    console.log(
      `${out}/${name}.png`,
      ((Date.now() - started) / 1000).toFixed(1) + " s",
    );
    await client.send("Target.closeTarget", { targetId });
  };
  const work = async () => {
    for (let shot; (shot = shots.shift());)
      await take(shot).catch((reason) => {
        failed = true;
        console.error(shot.name, String(reason));
      });
  };
  await Promise.all([work(), work()]);
} finally {
  chrome.kill();
  server?.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
