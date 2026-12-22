/** node scripts/art_library/crew-inventory-icons.mjs [output-directory] [--catalogue <armour catalogue revision>]
 * One sheet for each armour catalogue (`crew-arsenal.ts`), and one for everything else.
 * Uses the existing Playwright Chromium cache. No Vite or game server. */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve, join, sep } from "node:path";
import { build } from "esbuild";
import { format } from "prettier";
import { cdp, launchChrome, repo } from "../prefab-render-harness/cdp.mjs";

const args = process.argv.slice(2);
const flag = args.indexOf("--catalogue");
const [, catalogue] = flag < 0 ? [] : args.splice(flag, 2);
const output = args[0] ? resolve(args[0]) : repo;
const { outputFiles } = await build({
  entryPoints: [join(repo, "scripts/art_library/crew-inventory-icons.ts")],
  bundle: true,
  format: "iife",
  globalName: "Icons",
  write: false,
  target: "es2022",
});
const { chrome, endpoint, profile } = await launchChrome(512, 512);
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
  const root = join(repo, "assets/runtime/crew");
  const failures = [];
  session.on(({ method, params }) => {
    if (method !== "Fetch.requestPaused") return;
    const {
      requestId,
      request: { url },
    } = params;
    const path = decodeURIComponent(new URL(url).pathname);
    const asset = resolve(root, path.slice("/assets/crew/".length));
    try {
      if (url === "https://icons.invalid/")
        return send("Fetch.fulfillRequest", {
          requestId,
          responseCode: 200,
          body: Buffer.from("<!doctype html>").toString("base64"),
        });
      if (
        !url.startsWith("https://icons.invalid/assets/crew/") ||
        !asset.startsWith(root + sep)
      )
        throw Error("Unexpected asset " + url);
      return send("Fetch.fulfillRequest", {
        requestId,
        responseCode: 200,
        body: readFileSync(asset, "base64"),
      });
    } catch (error) {
      failures.push(String(error));
      return send("Fetch.failRequest", { requestId, errorReason: "Failed" });
    }
  });
  await send("Fetch.enable", {});
  await send("Page.navigate", { url: "https://icons.invalid/" });
  const { result, exceptionDetails } = await send("Runtime.evaluate", {
    expression:
      outputFiles[0].text + `\nIcons.bake(${JSON.stringify(catalogue)})`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails)
    throw Error(
      exceptionDetails.exception?.description ?? exceptionDetails.text,
    );
  if (failures.length) throw Error(failures.join("\n"));
  const { data, mask, ...manifest } = result.value;
  if (!mask.startsWith("data:image/png;base64,"))
    throw Error("Missing wardrobe mask");
  // Unlike the colour atlas, the mask must preserve exact channel IDs.
  const pixels = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      "pipe:0",
      "-c:v",
      "libwebp",
      "-lossless",
      "1",
      "-compression_level",
      "6",
      "-f",
      "webp",
      "pipe:1",
    ],
    { input: Buffer.from(mask.split(",")[1], "base64") },
  );
  const maskFile =
    "crew/inventory-icons-r001/" +
    createHash("sha256").update(pixels).digest("hex").slice(0, 16) +
    ".pack";
  if (!data.startsWith("data:image/webp;base64,"))
    throw Error("WebP encoder required");
  const image = Buffer.from(data.split(",")[1], "base64");
  const digest = createHash("sha256").update(image).digest("hex").slice(0, 16);
  const file = "crew/inventory-icons-r001/" + digest + ".pack";
  const json = `packages/canvas-ui/src/${catalogue ? "gear-icons-" + catalogue : "crew-inventory-icons"}.json`;
  for (const folder of [
    "assets/runtime/crew/inventory-icons-r001",
    "packages/canvas-ui/src",
  ])
    mkdirSync(join(output, folder), { recursive: true });
  writeFileSync(join(output, "assets/runtime", file), image);
  writeFileSync(join(output, "assets/runtime", maskFile), pixels);
  writeFileSync(
    join(output, json),
    await format(
      JSON.stringify({
        url: "/assets/" + file,
        maskUrl: "/assets/" + maskFile,
        ...manifest,
      }),
      {
        parser: "json",
      },
    ),
  );
  console.log(
    file,
    image.length,
    Object.keys(manifest.cells).length,
    "definitions",
  );
} finally {
  chrome.kill();
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}
