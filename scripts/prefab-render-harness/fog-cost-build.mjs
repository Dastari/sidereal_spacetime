/**
 * Makes a folder that shows `fog-cost.html` on any web server, at any address, and tries it once.
 *   node scripts/prefab-render-harness/fog-cost-build.mjs OUT_DIR [--port 5464]
 * OUT_DIR must be new or an earlier one of these. It holds only the files that the page asked for.
 */
import { createServer } from "node:http";
import {
  copyFileSync,
  createReadStream,
  readFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { build, preview } from "vite";
import { cdp, launchChrome, repo, sleep, WEBGPU_FLAGS } from "./cdp.mjs";

const [target, ...rest] = process.argv.slice(2),
  out = resolve(target),
  port = Number(rest[rest.indexOf("--port") + 1] || 5464),
  configFile = join(repo, "scripts/prefab-render-harness/vite.config.ts");
if (
  existsSync(out) &&
  readdirSync(out).length &&
  !existsSync(join(out, "fog-cost.html"))
)
  throw Error(`${out} holds something else`);
await build({
  ...{ configFile, base: "./", logLevel: "warn" },
  build: {
    ...{ outDir: out, emptyOutDir: true },
    rolldownOptions: {
      input: join(repo, "scripts/prefab-render-harness/fog-cost.html"),
    },
  },
});

/** Opens the page in its short form and says what it answered and which files it asked for. */
async function open(url, flags = []) {
  const { chrome, endpoint } = await launchChrome(480, 270, flags),
    files = new Map();
  try {
    const client = await cdp(endpoint),
      { targetId } = await client.send("Target.createTarget", {
        url: "about:blank",
      }),
      { sessionId } = await client.send("Target.attachToTarget", {
        ...{ targetId, flatten: true },
      }),
      send = (method, params) => client.send(method, params, sessionId);
    client.on((m) => {
      if (m.method === "Network.responseReceived")
        files.set(m.params.response.url, m.params.response.status);
      if (m.method === "Runtime.exceptionThrown")
        console.log(m.params.exceptionDetails.exception?.description);
    });
    await send("Network.enable");
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Page.navigate", { url });
    for (let i = 0; i < 1800; i++) {
      const { result } = await send("Runtime.evaluate", {
        ...{ returnByValue: true },
        expression: `window.__fogCost ? JSON.stringify(__fogCost) : window.__error ? "!" + __error : ""`,
      });
      if (result.value?.startsWith("!")) throw Error(result.value.slice(1));
      if (result.value) {
        const { data } = await send("Page.captureScreenshot", {
          format: "png",
        });
        return { files, report: JSON.parse(result.value), data };
      }
      await sleep(500);
    }
    throw Error("No numbers after a quarter of an hour");
  } finally {
    chrome.kill();
  }
}
const QUICK = "fog-cost.html?quick&size=480x270";
// First from the repository's own files: whatever the page asks for goes into the folder.
const server = await preview({
  ...{ configFile, base: "/", logLevel: "warn" },
  build: { outDir: out },
  preview: { host: "127.0.0.1", port, strictPort: true },
});
const from = `http://127.0.0.1:${port}/`;
try {
  for (const [backend, flags] of [
    ["webgl", []],
    // Use the same Vulkan presentation path for ANGLE and WebGPU. Mixed
    // surfaces can lose the device on headless Chromium at the first frame.
    [
      "webgpu",
      [
        ...WEBGPU_FLAGS,
        "--use-angle=vulkan",
        "--use-vulkan=swiftshader",
        "--disable-vulkan-surface",
      ],
    ],
  ]) {
    let files;
    try {
      ({ files } = await open(`${from}${QUICK}&backend=${backend}`, flags));
    } catch (error) {
      // WebGPU on the processor often fails; its files are those of WebGL2.
      if (backend === "webgl") throw error;
      console.log(`webgpu here: ${error.message}`);
      continue;
    }
    for (const [url, status] of files) {
      const path = decodeURIComponent(new URL(url).pathname),
        file = join(out, normalize(path));
      if (!url.startsWith(from) || path === "/" || existsSync(file)) continue;
      if (status !== 200) {
        console.log(status, path);
        continue;
      }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, Buffer.from(await (await fetch(url)).arrayBuffer()));
    }
  }
} finally {
  await server.close();
}

// The game streams the full animation pack after the ship is ready. A quick
// pass can finish before the request, depending on the speed of the machine.
const animations = JSON.parse(
  readFileSync(
    join(repo, "packages/content/src/crew-anims.catalog.json"),
    "utf8",
  ),
);
for (const file of Object.keys(animations.packs)) {
  const path = join("crew", animations.revision, file);
  const to = join(out, "assets", path);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(repo, "assets/runtime", path), to);
}

// Then as it will be shown: a plain server, not at the root of its address.
const TYPES = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".wasm": "application/wasm",
    ".json": "application/json",
    ".png": "image/png",
  },
  plain = createServer((request, response) => {
    const path = decodeURIComponent(request.url.split("?")[0]),
      file = join(out, normalize(path.replace(/^\/some\/where\//, "/")));
    if (
      !path.startsWith("/some/where/") ||
      !existsSync(file) ||
      !statSync(file).isFile()
    )
      return response.writeHead(404).end();
    response.writeHead(200, {
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    });
    createReadStream(file).pipe(response);
  });
await new Promise((done) => plain.listen(port, "127.0.0.1", done));
try {
  const { files, report, data } = await open(
    `http://127.0.0.1:${port}/some/where/${QUICK}&backend=webgl`,
  );
  const lost = [...files].filter(([, status]) => status !== 200);
  writeFileSync(`${out}-tried.png`, Buffer.from(data, "base64"));
  console.log(JSON.stringify(report));
  console.log(
    lost.length ? `Lost files: ${JSON.stringify(lost)}` : "All files there",
  );
  if (lost.length) process.exitCode = 1;
} finally {
  plain.close();
  plain.closeAllConnections();
}
