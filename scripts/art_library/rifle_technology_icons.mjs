import { build } from "esbuild";
import { resolve, join, sep } from "node:path";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { cdp, launchChrome, repo } from "../prefab-render-harness/cdp.mjs";
// Run after rifle_technology_pack.py. This isolated renderer opens every level locally.
const wd = resolve(process.argv[2]);
const ids = process.argv.slice(3);
if (ids.length && ids.length !== 2) throw Error("Expected two model ids");
const pair = JSON.stringify(ids.length ? ids : ["rifle", "beam-rifle"]);
const src = (
  await build({
    entryPoints: [join(import.meta.dirname, "rifle_technology_view.mjs")],
    plugins: [
      {
        name: "open",
        setup(b) {
          b.onLoad({ filter: /technology-open\.ts$/ }, () => ({
            contents: "export const OPEN_TECHNOLOGY=5;",
            loader: "ts",
          }));
        },
      },
    ],
    bundle: true,
    format: "iife",
    globalName: "Bench",
    write: false,
    target: "es2022",
    logLevel: "error",
  })
).outputFiles[0].text;
const { chrome, endpoint } = await launchChrome(900, 600);
let session;
try {
  session = await cdp(endpoint);
  const { targetId } = await session.send("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await session.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const send = (method, params) => session.send(method, params, sessionId);
  const root = join(repo, "assets/runtime/crew");
  session.on(({ method, params }) => {
    if (
      method === "Runtime.consoleAPICalled" &&
      params.args[0]?.value?.toString().startsWith("BENCH")
    )
      console.log(...params.args.map((o) => o.value));
    if (method !== "Fetch.requestPaused") return;
    const {
        requestId,
        request: { url },
      } = params,
      path = decodeURIComponent(new URL(url).pathname);
    try {
      const asset = resolve(root, path.slice("/assets/crew/".length));
      const file =
        path === "/"
          ? Buffer.from("<!doctype html>")
          : path.startsWith("/assets/crew/first-guns-r001/items/tech/")
            ? readFileSync(join(wd, "packed", path.split("/").pop()))
            : asset.startsWith(root + sep) && path.startsWith("/assets/crew/")
              ? readFileSync(asset)
              : null;
      if (!file) throw Error(path);
      send("Fetch.fulfillRequest", {
        requestId,
        responseCode: 200,
        body: file.toString("base64"),
      });
    } catch (e) {
      console.log("missing", path);
      send("Fetch.failRequest", { requestId, errorReason: "Failed" });
    }
  });
  await send("Runtime.enable", {});
  await send("Fetch.enable", {});
  await send("Page.navigate", { url: "https://review.invalid/" });
  const go = async (expression) => {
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
  await go(src + "\n; true");
  mkdirSync(join(root, "first-guns-r001/icons/tech"), { recursive: true });
  const pics = await go(`Bench.icons(${pair})`);
  for (const [file, value] of Object.entries(pics)) {
    const path = file.endsWith(".webp")
      ? join(root, "first-guns-r001/icons/tech", file)
      : join(wd, file);
    writeFileSync(path, Buffer.from(value.split(",")[1], "base64"));
  }
  const poses = await go(`Bench.inspection(${pair})`);
  writeFileSync(
    join(wd, "inspection.png"),
    Buffer.from(poses.split(",")[1], "base64"),
  );
} finally {
  session?.close();
  chrome.kill();
}
