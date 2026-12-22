#!/usr/bin/env node
/**
 * Pictures of livery.html. node scripts/prefab-render-harness/livery-capture.mjs jobs.json OUT [--port N]
 * jobs.json: { "w": 1400, "h": 900, "shots": [{ "name", "query", "livery": {...}, "frames"?: [server milliseconds, ...] }] }
 * With "frames" the page is loaded once and one picture is written per entry (name000.png ...).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [jobsFile, outDir] = process.argv.slice(2);
const at = process.argv.indexOf("--port");
const port = at > 0 ? Number(process.argv[at + 1]) : 5613;
const jobs = JSON.parse(readFileSync(jobsFile, "utf8"));
const out = resolve(outDir);
mkdirSync(out, { recursive: true });

const vite = await startHarness(port);
const { chrome, endpoint, profile } = await launchChrome(jobs.w, jobs.h);
const session = await cdp(endpoint);
let failed = 0;
try {
  for (const shot of jobs.shots) {
    const { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
    });
    const { sessionId } = await session.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const page = (method, params) => session.send(method, params, sessionId);
    const read = async (expression) =>
      (
        await page("Runtime.evaluate", {
          expression,
          returnByValue: true,
          awaitPromise: true,
        })
      ).result.value;
    const log = [];
    session.on((m) => {
      if (m.sessionId !== sessionId) return;
      if (
        m.method === "Runtime.consoleAPICalled" &&
        ["warning", "error"].includes(m.params.type)
      )
        log.push(
          m.params.args.map((a) => a.value ?? a.description ?? "").join(" "),
        );
    });
    await page("Runtime.enable");
    await page("Page.enable");
    const w = shot.w ?? jobs.w;
    const h = shot.h ?? jobs.h;
    await page("Emulation.setDeviceMetricsOverride", {
      width: w,
      height: h,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__livery = ${JSON.stringify(shot.livery)};`,
    });
    const started = Date.now();
    await page("Page.navigate", {
      url: `http://127.0.0.1:${port}/livery.html?w=${w}&h=${h}&${shot.query}`,
    });
    while (!(await read("window.__prefabReady === true").catch(() => false))) {
      if (Date.now() - started > 240000) throw Error(`${shot.name}: timed out`);
      await sleep(250);
    }
    const error = await read("window.__prefabError ?? ''");
    if (error) {
      failed++;
      console.log(`${shot.name}: ${error}`);
    }
    const save = async (name) => {
      const image = await page("Page.captureScreenshot", { format: "png" });
      writeFileSync(
        join(out, `${name}.png`),
        Buffer.from(image.data, "base64"),
      );
    };
    if (shot.frames)
      for (const [i, ms] of shot.frames.entries()) {
        await read(`window.__setTime(${ms})`);
        await save(`${shot.name}${String(i).padStart(3, "0")}`);
      }
    else await save(shot.name);
    writeFileSync(
      join(out, `${shot.name}.json`),
      JSON.stringify(await read("window.__prefabMetrics"), null, 1) ?? "",
    );
    console.log(`${shot.name} ${((Date.now() - started) / 1000).toFixed(1)} s`);
    for (const l of new Set(log)) console.log(`   ${l.slice(0, 400)}`);
    await session.send("Target.closeTarget", { targetId });
  }
} finally {
  session.close();
  chrome.kill();
  vite?.kill();
  rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
