/**
 * node asset-sheet-capture.mjs OUT PORT sheets.json|FOLDER
 *   sheets.json: [{ name, title, columns, entries: [...] }] (see asset-sheet.ts),
 *   or a picture of another review page: [{ name, url, ready, js, size }].
 *   A folder of such files is watched for a minute after its last sheet, so that
 *   one turn on a busy machine does as much as possible.
 * Writes OUT/<name>.png and OUT/<name>.json with the measured sizes. Sheets that
 * exist already are kept, so a stopped run goes on where it was.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, port, file] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const watched = statSync(file).isDirectory(),
  tried = new Set();
const next = () =>
  (watched
    ? readdirSync(file)
        .filter((name) => name.endsWith(".json"))
        .sort()
        .map((name) => `${file}/${name}`)
    : [file]
  )
    .flatMap((path) => JSON.parse(readFileSync(path, "utf8")))
    .find(({ name }) => !tried.has(name) && !existsSync(`${out}/${name}.png`));
const vite = await startHarness(Number(port));
const { chrome, endpoint, profile } = await launchChrome(800, 600);
process.on("exit", () => {
  chrome.kill();
  vite?.kill();
  rmSync(profile, { recursive: true, force: true });
});
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(130));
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
      m.params.exceptionDetails.exception?.description ??
        m.params.exceptionDetails.text,
    );
});
await page("Runtime.enable");
await page("Page.enable");
const js = async (expression) => {
  // A page that loads again on its own never answers; go on with the next one.
  const r = await Promise.race([
    page("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    }),
    sleep(300000).then(() => {
      throw Error("no answer from the page in five minutes");
    }),
  ]);
  if (r.exceptionDetails)
    throw Error(r.exceptionDetails.exception?.description ?? expression);
  return r.result.value;
};
let shown;
async function open(url, ready) {
  if (shown === url) return;
  shown = undefined;
  await page("Page.navigate", { url: `http://127.0.0.1:${port}/${url}` });
  const started = Date.now();
  await sleep(300);
  while (!(await js(`!!(${ready})`).catch(() => false))) {
    if (Date.now() - started > 600000) throw Error(`${url} did not start`);
    await sleep(250);
  }
  shown = url;
}
const size = (width, height) =>
  page("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
let failed = 0,
  idleSince = Date.now();
for (;;) {
  const sheet = next();
  if (!sheet) {
    if (!watched || Date.now() - idleSince > 60000) break;
    await sleep(500);
    continue;
  }
  const {
    name,
    entries,
    url,
    ready,
    js: script,
    size: wanted,
    ...options
  } = sheet;
  tried.add(name);
  const from = Date.now();
  try {
    if (url) {
      await size(...(wanted ?? [1600, 900]));
      await open(url, ready);
      const { png, ...said } = Object((script && (await js(script))) || {}),
        data = png
          ? png.split(",")[1]
          : (await page("Page.captureScreenshot", { format: "png" })).data;
      writeFileSync(`${out}/${name}.png`, Buffer.from(data, "base64"));
      console.log(name, Date.now() - from, "ms", JSON.stringify(said));
    } else {
      await open("asset-sheet.html", "window.__sheetReady");
      const { png, measures } = await js(
        `window.__sheet.draw(${JSON.stringify(entries)},${JSON.stringify(options)})`,
      );
      const bad = measures.filter((m) => m.error);
      writeFileSync(`${out}/${name}.json`, JSON.stringify(measures));
      writeFileSync(
        `${out}/${name}.png`,
        Buffer.from(png.split(",")[1], "base64"),
      );
      console.log(
        name,
        entries.length,
        "models",
        Date.now() - from,
        "ms",
        bad.map((m) => `${m.id}: ${m.error}`).join("; "),
      );
    }
  } catch (error) {
    failed++;
    shown = undefined;
    console.error(name, String(error));
  }
  idleSince = Date.now();
}
process.exit(failed ? 1 : 0);
