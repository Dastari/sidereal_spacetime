/** node scripts/item-icon-review/shoot.mjs <list.json> <output-directory>
 * One picture for each entry of the list (`Shot` in page.ts, with `file`), drawn by the game's own renderer.
 * Uses the Playwright Chromium cache. No Vite or game server. */
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { build } from "esbuild";
import { cdp, launchChrome, repo } from "../prefab-render-harness/cdp.mjs";

const [list, output] = process.argv.slice(2);
const shots = JSON.parse(readFileSync(list, "utf8"));
const root = join(repo, "assets/runtime");
const { outputFiles } = await build({
  entryPoints: [join(repo, "scripts/item-icon-review/page.ts")],
  bundle: true,
  format: "iife",
  globalName: "Review",
  write: false,
  target: "es2022",
  logLevel: "error",
  loader: { ".wasm": "empty" },
});
mkdirSync(output, { recursive: true });
const { chrome, endpoint, profile } = await launchChrome(256, 256);
try {
  const session = await cdp(endpoint);
  const { targetId } = await session.send("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await session.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const send = (method, params) => session.send(method, params, sessionId);
  session.on(({ method, params }) => {
    if (method !== "Fetch.requestPaused") return;
    const { requestId, request } = params;
    const { pathname } = new URL(request.url);
    if (pathname === "/")
      return send("Fetch.fulfillRequest", {
        requestId,
        responseCode: 200,
        body: Buffer.from("<!doctype html>").toString("base64"),
      });
    const file = resolve(
      root,
      decodeURIComponent(pathname).slice("/assets/".length),
    );
    try {
      if (!file.startsWith(root + sep)) throw Error("Unexpected " + pathname);
      return send("Fetch.fulfillRequest", {
        requestId,
        responseCode: 200,
        body: readFileSync(file, "base64"),
      });
    } catch (error) {
      console.error(String(error));
      return send("Fetch.failRequest", { requestId, errorReason: "Failed" });
    }
  });
  await send("Fetch.enable", {});
  await send("Page.navigate", { url: "https://icons.invalid/" });
  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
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
  await run(outputFiles[0].text + "\nglobalThis.Review = Review; 0");
  for (let i = 0; i < shots.length; i += 8) {
    if (i % 80 === 0) console.log(i, "of", shots.length);
    const some = shots.slice(i, i + 8);
    const pictures = await run(`Review.shoot(${JSON.stringify(some)})`);
    pictures.forEach((data, k) =>
      writeFileSync(
        join(output, some[k].file),
        Buffer.from(data.split(",")[1], "base64"),
      ),
    );
  }
  console.log(shots.length, "pictures in", output);
} finally {
  chrome.kill();
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}
