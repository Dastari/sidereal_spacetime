/**
 * Pictures of marks.html: each step is JavaScript that runs in the page, and a name when a picture is wanted.
 *   node scripts/prefab-render-harness/marks-capture.mjs OUT_DIR STEPS.json [--port 5593] [--size 1280x800] [--gpu]
 * "page" and "ready" name another page of the harness and what it sets when it is loaded.
 * A step { "go": "query" } opens the page anew, to compare two of them on one machine.
 * With "frames": n a step is a film, and its JavaScript gives picture i as a data address.
 * STEPS.json: { "query": "plan=keystone&marks=1", "steps": [{ "run": "await __marks.wall([0,0,0])", "name": "a" }] }
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  cdp,
  launchChrome,
  sleep,
  startHarness,
  WEBGPU_FLAGS,
} from "./cdp.mjs";

const [out, list] = process.argv.slice(2),
  option = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at < 0 ? fallback : process.argv[at + 1];
  },
  gpu = process.argv.includes("--gpu"),
  port = Number(option("port", 5593)),
  [width, height] = option("size", "1280x800").split("x").map(Number),
  {
    query,
    steps,
    page: file = "marks.html",
    ready = "__marksReady",
    /** What the page finds in the memory of the browser, as the quality. */
    storage = {},
  } = JSON.parse(readFileSync(list, "utf8"));
mkdirSync(out, { recursive: true });
/** Seconds of processor that a program and all that it started have used: a busy computer does not change them. */
function spent(pid) {
  const used = new Map(),
    of = new Map();
  for (const id of readdirSync("/proc")) {
    if (!/^\d+$/.test(id)) continue;
    try {
      const f = readFileSync(`/proc/${id}/stat`, "utf8")
        .split(") ")
        .at(-1)
        .split(" ");
      of.set(+id, +f[1]);
      used.set(+id, (+f[11] + +f[12]) / 100);
    } catch {
      // It ended meanwhile.
    }
  }
  let sum = 0;
  for (const [id, seconds] of used)
    for (let up = id; up > 1; up = of.get(up))
      if (up === pid) {
        sum += seconds;
        break;
      }
  return sum;
}
const vite = await startHarness(port);
let chrome;
try {
  const started = await launchChrome(
    width,
    height,
    // Without these the browser takes the slow card for a dead one, and the page quietly goes on with WebGL2.
    gpu
      ? [
          ...WEBGPU_FLAGS,
          "--use-vulkan=swiftshader",
          "--use-angle=vulkan",
          "--disable-vulkan-surface",
          "--disable-gpu-watchdog",
        ]
      : undefined,
  );
  chrome = started.chrome;
  const session = await cdp(started.endpoint),
    { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
    }),
    { sessionId } = await session.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    }),
    page = (method, params) => session.send(method, params, sessionId),
    run = async (expression) => {
      const { result, exceptionDetails } = await page("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails)
        throw Error(
          exceptionDetails.exception?.description ?? exceptionDetails.text,
        );
      return result.value;
    };
  session.on(({ method, params }) => {
    if (method === "Runtime.exceptionThrown")
      console.error(params.exceptionDetails.exception?.description);
    if (method === "Runtime.consoleAPICalled" && /error|warn/.test(params.type))
      console.error(
        params.args
          .map((a) => a.value ?? a.description ?? "")
          .join(" ")
          .slice(0, 1500),
      );
  });
  await page("Runtime.enable");
  await page("Page.enable");
  await page("Page.addScriptToEvaluateOnNewDocument", {
    source: `for(const [k,v] of Object.entries(${JSON.stringify(storage)}))localStorage.setItem(k,v)`,
  });
  await page("Emulation.setDeviceMetricsOverride", {
    ...{ width, height, deviceScaleFactor: 1, mobile: false },
  });
  const load = async (query) => {
    await page("Page.navigate", {
      url: `http://127.0.0.1:${port}/${file}?${query}`,
    });
    for (let i = 0; ; i++) {
      await sleep(250);
      if (await run(`!!window.${ready}`).catch(() => false)) break;
      const failed = await run("window.__kitError").catch(() => undefined);
      if (failed) throw Error(failed);
      if (i > 480) throw Error("The page did not load");
    }
  };
  await load(query);
  for (const { run: script, name, frames, go, cost, again } of steps) {
    if (go) {
      await load(go);
      continue;
    }
    // What one picture costs all processors together: on a machine without a graphics card that is all of it.
    if (cost) {
      if (again !== undefined) await run(`__marks.again(${again})`);
      const before = spent(chrome.pid);
      await run(`__marks.frames(${cost})`);
      console.log(
        name,
        Math.round(((spent(chrome.pid) - before) / cost) * 1000),
        "ms of processor for a picture",
        JSON.stringify(await run("__marks.counts()")),
      );
      continue;
    }
    // A film: `run` gives picture i of them as a data address.
    if (frames) {
      const from = Date.now();
      mkdirSync(join(out, name), { recursive: true });
      await run(`window.__shoot=async(i)=>{${script}}`);
      for (let i = 0; i < frames; i++)
        writeFileSync(
          join(out, name, `${String(i).padStart(4, "0")}.jpg`),
          Buffer.from((await run(`__shoot(${i})`)).split(",")[1], "base64"),
        );
      console.log(name, frames, "pictures", Date.now() - from, "ms");
      continue;
    }
    const from = Date.now(),
      value = await run(`(async()=>{${script}})()`);
    if (name) {
      const { data } = await page("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(out, `${name}.png`), Buffer.from(data, "base64"));
    }
    console.log(name ?? "-", Date.now() - from, "ms", JSON.stringify(value));
  }
} finally {
  chrome?.kill();
  vite?.kill();
}
