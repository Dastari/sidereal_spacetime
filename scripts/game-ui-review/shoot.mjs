/** Capture the game interface from fixture data.
 *
 *   node scripts/game-ui-review/shoot.mjs [--out=output/game-ui] [--back=picture.png] SHOT ...
 *
 * SHOT is `name|WIDTHxHEIGHT|query|script`. The script runs in the page with
 * `review` in scope and may await; a returned value is printed. The query `same`
 * goes on with the page of the shot before. The page and
 * browser are reused, so a set of shots takes seconds. */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    const [name, size = "1920x1080", query = "", ...script] = arg.split("|");
    const [width, height] = size.split("x").map(Number);
    shots.push({ name, width, height, query, script: script.join("|") });
  }
}
const out = flags.out ?? "output/game-ui";
const port = flags.port ?? "5492";
const base = `http://127.0.0.1:${port}/index.html`;
mkdirSync(out, { recursive: true });
const back =
  flags.back &&
  `data:image/${flags.back.endsWith(".png") ? "png" : "jpeg"};base64,${readFileSync(flags.back, "base64")}`;

let server;
if (!(await up(base))) {
  server = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--config",
      "scripts/game-ui-review/vite.config.ts",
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
  const { targetId } = await client.send("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await client.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  let current = "";
  client.on((msg) => {
    if (
      msg.method === "Runtime.consoleAPICalled" &&
      msg.params.type === "warning"
    )
      console.error(
        current,
        ...msg.params.args.map((a) => a.value ?? a.description),
      );
    if (msg.method !== "Runtime.exceptionThrown") return;
    failed = true;
    const e = msg.params.exceptionDetails;
    console.error(current, e.exception?.description ?? e.text);
  });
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
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const { name, width, height, query, script } of shots) {
    current = name;
    try {
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        // A small screen is a phone: a thumb instead of a mouse.
        deviceScaleFactor: Math.min(width, height) < 500 ? 2 : 1,
        mobile: Math.min(width, height) < 500,
      });
      await send("Emulation.setTouchEmulationEnabled", {
        enabled: Math.min(width, height) < 500,
      });
      if (query !== "same")
        await send("Page.navigate", { url: `${base}?${query}` });
      const started = Date.now();
      while (!(await evaluate("!!window.review?.ready()"))) {
        if (Date.now() - started > 30_000)
          throw new Error("The review page did not start");
        await sleep(50);
      }
      if (back)
        await evaluate(
          `document.querySelector("canvas").style.background = ${JSON.stringify(
            `#02040b url(${back}) ${flags.at ?? "center"} / ${flags.zoom ?? "cover"} no-repeat`,
          )}`,
        );
      // Item pictures and fonts arrive after the first paint.
      await evaluate("review.settle(350)");
      if (script) {
        const value = await evaluate(`(async () => { ${script} })()`);
        if (value !== undefined) console.log(name, JSON.stringify(value));
      }
      if (flags.pictures !== "no") {
        await evaluate("review.settle(120)");
        const { data } = await send("Page.captureScreenshot", {
          format: "png",
        });
        writeFileSync(`${out}/${name}.png`, Buffer.from(data, "base64"));
      }
    } catch (reason) {
      failed = true;
      console.error(name, String(reason));
    }
  }
} finally {
  chrome.kill();
  server?.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
