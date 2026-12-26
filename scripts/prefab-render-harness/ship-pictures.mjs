#!/usr/bin/env node
/**
 * Photographs ships from above with the real game renderer, for the Ship Hall and the ship builder:
 * the bow to the right, nothing behind the ship.
 *
 *   node scripts/prefab-render-harness/ship-pictures.mjs [--out DIR] ID...
 *
 * Without --out the pictures go to assets/runtime/ship-components/pictures-r001 and are entered in
 * packages/content/src/ship-pictures.catalog.json. Take a picture again when a design changes to the eye.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cdp, launchChrome, repo, sleep, startHarness } from "./cdp.mjs";

const args = process.argv.slice(2);
const at = args.indexOf("--out");
const own = at >= 0 ? resolve(args.splice(at, 2)[1]) : undefined;
const out = own ?? join(repo, "assets/runtime/ship-components/pictures-r001");
const catalogFile = join(
  repo,
  "packages/content/src/ship-pictures.catalog.json",
);
const [PORT, W, H, LONG_PX] = [5398, 1440, 960, 384];
mkdirSync(out, { recursive: true });

const vite = await startHarness(PORT);
const { chrome, endpoint, profile } = await launchChrome(W, H);
const session = await cdp(endpoint);
const { targetId } = await session.send("Target.createTarget", {
  url: "about:blank",
});
const { sessionId } = await session.send("Target.attachToTarget", {
  targetId,
  flatten: true,
});
const page = (method, params) => session.send(method, params, sessionId);
const run = async (expression) => {
  const { result, exceptionDetails } = await page("Runtime.evaluate", {
    ...{ expression, awaitPromise: true, returnByValue: true },
  });
  if (exceptionDetails)
    throw Error(exceptionDetails.exception?.description ?? "page error");
  return result.value;
};
await page("Page.enable");
await page("Emulation.setDeviceMetricsOverride", {
  ...{ width: W, height: H, deviceScaleFactor: 1, mobile: false },
});
const shoot = async () =>
  (await page("Page.captureScreenshot", { format: "png" })).data;

const catalog = own ? {} : JSON.parse(readFileSync(catalogFile, "utf8"));
try {
  for (const id of args) {
    const began = Date.now(),
      search = `?prefab=${id}&interior=0&cam=0,0.001,60&w=${W}&h=${H}`;
    await page("Page.navigate", {
      url: `http://127.0.0.1:${PORT}/game.html${search}`,
    });
    for (let i = 0; ; i++) {
      if (i > 1200) throw Error(`${id} did not get ready`);
      try {
        if (
          await run(
            `location.search === ${JSON.stringify(search)} && window.__prefabReady === true`,
          )
        )
          break;
      } catch {
        /* the page is still changing */
      }
      await sleep(250);
    }
    const fault = await run("window.__prefabError || ''");
    if (fault) throw Error(`${id}: ${fault}`);
    // Only the ship, straight from above, once before black and once before white.
    const half = await run(`(() => {
      const scene = window.__prefabScene,
        ship = scene.getTransformNodeByName("prefab-ship:${id}"),
        parts = new Set(ship.getChildMeshes(false)),
        box = ship.getHierarchyBoundingVectors(true, (m) => !m.getTotalVertices || (m.isEnabled() && m.isVisible && m.getTotalVertices() > 0)),
        camera = scene.activeCamera,
        middle = box.min.add(box.max).scale(0.5),
        half = Math.max((box.max.x - box.min.x) / 2 / ${H} * ${W}, (box.max.z - box.min.z) / 2) * 1.4;
      document.getElementById("hud").style.display = "none";
      window.pictureFrame = () => {
        for (const mesh of scene.meshes) if (!parts.has(mesh) && mesh.isVisible) mesh.isVisible = false;
        for (const layer of scene.layers ?? []) layer.isEnabled = false;
        scene.fogMode = 0;
        const shade = window.pictureShade ?? 0;
        scene.autoClear = true;
        scene.clearColor.set(shade, shade, shade, 1);
        camera.minZ = 0.1; camera.maxZ = 400;
        camera.target = middle;
        camera.alpha = 0; camera.beta = 0.001; camera.radius = 80;
        camera.mode = 1;
        camera.orthoLeft = -half; camera.orthoRight = half;
        camera.orthoTop = half * ${H / W}; camera.orthoBottom = -half * ${H / W};
      };
      scene.onBeforeRenderObservable.add(window.pictureFrame);
      return half;
    })()`);
    await sleep(2500);
    const dark = await shoot();
    await run("window.pictureShade = 1");
    await sleep(1500);
    const light = await shoot();
    if (own) {
      writeFileSync(join(out, `${id}-dark.png`), Buffer.from(dark, "base64"));
      writeFileSync(join(out, `${id}-light.png`), Buffer.from(light, "base64"));
    }
    // What the light picture has more than the dark one is what one sees through.
    const { picture, lengthM, beamM } = await run(`(async () => {
      const read = async (data) => {
        const image = await createImageBitmap(await (await fetch("data:image/png;base64," + data)).blob()),
          canvas = new OffscreenCanvas(image.width, image.height), c = canvas.getContext("2d");
        c.drawImage(image, 0, 0);
        return c.getImageData(0, 0, image.width, image.height);
      };
      const dark = await read(${JSON.stringify(dark)}), light = await read(${JSON.stringify(light)}),
        d = dark.data, l = light.data, w = dark.width, h = dark.height,
        most = Math.max(1, l[1] - d[1]);
      let [x0, y0, x1, y1] = [w, h, 0, 0];
      for (let i = 0; i < d.length; i += 4) {
        const through = Math.min(1, Math.max(0, (l[i + 1] - d[i + 1]) / most)), cover = 1 - through;
        for (let k = 0; k < 3; k++) d[i + k] = cover ? Math.min(255, Math.max(0, d[i + k] - d[k] * through) / cover) : 0;
        d[i + 3] = Math.round(255 * cover);
        if (cover < 0.25) continue;
        const x = (i / 4) % w, y = Math.floor(i / 4 / w);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
      }
      const whole = new OffscreenCanvas(w, h); whole.getContext("2d").putImageData(dark, 0, 0);
      const k = ${LONG_PX} / Math.max(x1 - x0, y1 - y0),
        small = new OffscreenCanvas(Math.round((x1 - x0) * k), Math.round((y1 - y0) * k)), c = small.getContext("2d");
      c.imageSmoothingQuality = "high";
      c.drawImage(whole, x0, y0, x1 - x0, y1 - y0, 0, 0, small.width, small.height);
      const blob = await small.convertToBlob({ type: "image/webp", quality: 0.88 });
      const metres = (px) => Math.round(px * 100 * ${(2 * half) / W}) / 100;
      return {
        picture: btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer()))),
        lengthM: metres(x1 - x0), beamM: metres(y1 - y0),
      };
    })()`);
    const file = Buffer.from(picture, "base64");
    writeFileSync(join(out, `${id}.webp`), file);
    catalog[id] = {
      revision: await run("window.__prefabRevision"),
      sha256: createHash("sha256").update(file).digest("hex"),
      ...{ lengthM, beamM },
    };
    if (!own)
      writeFileSync(catalogFile, JSON.stringify(catalog, null, 2) + "\n");
    console.log(
      id,
      catalog[id],
      `${((Date.now() - began) / 1000).toFixed(0)} s`,
    );
  }
} finally {
  session.close?.();
  chrome.kill();
  vite?.kill();
  rmSync(profile, { recursive: true, force: true });
}
