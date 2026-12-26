/**
 * Pictures of the interface on glasses of every size.
 *   node scripts/prefab-render-harness/interface-screens-capture.mjs OUT PORT [tiles.json]
 * A tile is { name, page, size, theme, press, viewer, wide }; without a file: every page at
 * every size.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, port = "5431", file] = process.argv.slice(2);
if (!out) throw Error("Say where the pictures go");
mkdirSync(out, { recursive: true });
const vite = await startHarness(Number(port));
const { chrome, endpoint, profile } = await launchChrome(1280, 720);
process.on("exit", () => {
  chrome.kill();
  vite?.kill();
  rmSync(profile, { recursive: true, force: true });
});
const session = await cdp(endpoint);
const { targetId } = await session.send("Target.createTarget", {
  url: "about:blank",
});
const { sessionId } = await session.send("Target.attachToTarget", {
  targetId,
  flatten: true,
});
const page = (method, params) => session.send(method, params, sessionId);
await page("Runtime.enable");
await page("Page.enable");
const js = async (expression) => {
  const r = await page("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails)
    throw Error(r.exceptionDetails.exception?.description ?? expression);
  return r.result.value;
};
session.on((m) => {
  if (m.method === "Runtime.exceptionThrown")
    console.error(m.params.exceptionDetails.exception?.description);
});
await page("Page.navigate", {
  url: `http://127.0.0.1:${port}/interface-screens.html`,
});
for (let i = 0; !(await js("!!window.__interface")); i++) {
  if (i > 400) throw Error("The page did not load");
  await sleep(200);
}
const sizes = await js("__interface.sizes.map((s) => s.id)");
const tiles = file
  ? JSON.parse(readFileSync(file, "utf8"))
  : ["shop", "jobs", "power"].flatMap((name) =>
      ["today", ...sizes].map((size) => ({ page: name, size })),
    );
let failed = 0;
// The first round asks for the pictures of the goods.
for (const wait of [true, false]) {
  for (const t of tiles)
    try {
      const url = await js(`__interface.tile(${JSON.stringify(t)})`);
      if (wait) continue;
      const name =
        t.name ?? [t.page, t.size, t.theme].filter(Boolean).join("-");
      writeFileSync(
        join(out, `${name}.png`),
        Buffer.from(url.split(",")[1], "base64"),
      );
    } catch (error) {
      if (wait) continue;
      failed++;
      console.error(JSON.stringify(t), String(error));
    }
  if (wait) await sleep(1500);
}
console.log(`${tiles.length - failed} pictures in ${out}`);
session.close();
process.exit(failed ? 1 : 0);
