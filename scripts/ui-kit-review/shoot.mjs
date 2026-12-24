/** Capture kit gallery pages, three at a time.
 *
 *   node scripts/ui-kit-review/shoot.mjs [--out=output/ui-kit] [--port=5480]
 *     [--size=1440x900] [--full] [--do="<js>"] [page ...]
 *
 * Starts the review server when the port is free. Pages default to all of them;
 * a prefix such as `forms` selects a section. `--full` grows the canvas to the
 * page. `--do` runs in the page before the capture, with `kit` in scope, for
 * example --do="press('Quantity')" to click a control by its label or id. */
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import {
  assertServerCheckout,
  cdp,
  launchChrome,
  repo,
  sleep,
  up,
} from "../prefab-render-harness/cdp.mjs";

const flags = {},
  prefixes = [];
for (const arg of process.argv.slice(2)) {
  const m = /^--([a-z]+)(?:=(.*))?$/s.exec(arg);
  if (m) flags[m[1]] = m[2] ?? true;
  else prefixes.push(arg);
}
const out = flags.out ?? "output/ui-kit";
const port = flags.port ?? "5480";
const [width, height] = String(flags.size ?? "1440x900")
  .split("x")
  .map(Number);
const base = `http://127.0.0.1:${port}/scripts/ui-kit-review/index.html`;

let server;
if (await up(base)) {
  await assertServerCheckout(base, "ui-kit-review");
} else {
  server = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--config",
      "scripts/ui-kit-review/vite.config.ts",
      "--port",
      port,
    ],
    { cwd: repo, stdio: "ignore" },
  );
  for (let i = 0; i < 120 && !(await up(base)); i++) await sleep(250);
  if (!(await up(base))) {
    server.kill();
    throw new Error(`UI kit review server did not start on ${base}`);
  }
  try {
    await assertServerCheckout(base, "ui-kit-review");
  } catch (error) {
    server.kill();
    throw error;
  }
}
const { chrome, endpoint, profile } = await launchChrome(width, height);
let failed = false;
try {
  mkdirSync(out, { recursive: true });
  const client = await cdp(endpoint);
  const labels = new Map();
  client.on((msg) => {
    if (msg.method !== "Runtime.exceptionThrown") return;
    failed = true;
    const e = msg.params.exceptionDetails;
    console.error(
      labels.get(msg.sessionId),
      e.exception?.description ?? e.text,
    );
  });
  const open = async (path) => {
    const { targetId } = await client.send("Target.createTarget", {
      url: "about:blank",
    });
    const { sessionId } = await client.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    labels.set(sessionId, path);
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
    const resize = (h) =>
      send("Emulation.setDeviceMetricsOverride", {
        width,
        height: h,
        deviceScaleFactor: 1,
        mobile: false,
      });
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await resize(height);
    await send("Page.navigate", {
      url: `${base}?still&page=${encodeURIComponent(path)}`,
    });
    for (let i = 0; ; i++) {
      if (await evaluate("!!window.kit?.ui.paintMetrics().repaints")) break;
      if (i > 240) throw new Error(`${path} never painted`);
      await sleep(100);
    }
    await evaluate("document.fonts.ready.then(() => kit.ui.invalidate())");
    await sleep(120);
    return {
      send,
      evaluate,
      resize,
      close: () => client.send("Target.closeTarget", { targetId }),
    };
  };
  const first = await open("");
  const all = await first.evaluate("window.kit.paths");
  await first.close();
  const queue = all.filter(
    (p) =>
      !prefixes.length ||
      prefixes.some((q) => p === q || p.startsWith(q + "/")),
  );
  if (!queue.length)
    throw new Error(`No matching pages. Available: ${all.join(", ")}`);
  const work = async () => {
    for (let path; (path = queue.shift());) {
      const page = await open(path);
      if (flags.full) {
        const extra = await page.evaluate("kit.overflow()");
        if (extra > 0)
          await page.resize(Math.min(8000, Math.ceil(height + extra)));
        await sleep(150);
      }
      if (flags.do) {
        await page.evaluate(`(async () => { ${flags.do} })()`);
        await sleep(200);
      }
      const { data } = await page.send("Page.captureScreenshot", {
        format: "png",
      });
      const file = `${out}/${path.replace("/", "--")}.png`;
      writeFileSync(file, Buffer.from(data, "base64"));
      console.log(file);
      await page.close();
    }
  };
  await Promise.all([work(), work(), work()]);
} finally {
  chrome.kill();
  server?.kill();
  await sleep(200);
  rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
