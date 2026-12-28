/**
 * What does a thing in space cost a picture: draws, materials and corners of triangles (#766)?
 *   node scripts/prefab-render-harness/space-cost.mjs OUT.json "gate@200,800,2000;planet:ice-r026@25,100px" [--port 5495]
 * The picture with it less the picture without it, seen from the helm. A distance in metres, or with `px` the
 * points from the middle of a planet to its edge.
 */
import { writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const [out, wanted, ...rest] = process.argv.slice(2),
  port = Number(rest[rest.indexOf("--port") + 1] || 5495),
  [width, height] = [960, 540];
process.env.NO_HMR = "1";
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(width, height),
  rows = [];
try {
  const client = await cdp(endpoint),
    { targetId } = await client.send("Target.createTarget", {
      url: "about:blank",
    }),
    { sessionId } = await client.send("Target.attachToTarget", {
      ...{ targetId, flatten: true },
    }),
    send = (method, params) => client.send(method, params, sessionId),
    run = async (expression) => {
      const r = await send("Runtime.evaluate", {
        ...{ expression, returnByValue: true, awaitPromise: true },
      });
      if (r.exceptionDetails)
        throw Error(r.exceptionDetails.exception?.description);
      return r.result.value;
    };
  await send("Runtime.enable");
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    ...{ width, height, deviceScaleFactor: 1, mobile: false },
  });
  await send("Page.navigate", {
    url: `http://127.0.0.1:${port}/into-sight.html?w=${width}&h=${height}${process.env.SIGHT_QUERY ?? ""}`,
  });
  for (let i = 0; !(await run("!!window.__ready").catch(() => 0)); i++) {
    const error = await run("window.__error");
    if (error) throw Error(error);
    if (i > 3000) throw Error("Never ready");
    await sleep(200);
  }
  for (const group of wanted.split(";")) {
    const [kind, list] = group.split("@"),
      px = list.endsWith("px");
    for (const far of list.replace("px", "").split(",").map(Number)) {
      const row = await run(`(async () => {
        const s = __sight, scene = __scene, engine = scene.getEngine();
        s.view = "helm";
        const camera = scene.activeCamera, scale = engine.getRenderHeight() / 2 / Math.tan(camera.fov / 2),
          // The camera stands behind the ship; a planet lies below the plane.
          away = ${px} ? Math.sqrt(Math.max(1, (30 * scale / ${far}) ** 2 - 90 ** 2)) - 30 : ${far};
        const count = async () => {
          const calls = WebGL2RenderingContext.prototype;
          if (!window.__draws)
            for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) {
              const own = calls[name];
              calls[name] = function (...a) { (window.__draws ??= { n: 0 }).n++; return own.apply(this, a); };
            }
          window.__draws = { n: 0 };
          await s.frame(40);
          const drawn = window.__draws.n, meshes = scene.getActiveMeshes(), names = {};
          let indices = 0;
          const materials = new Set();
          for (let i = 0; i < meshes.length; i++) {
            const m = meshes.data[i], n = m.getTotalIndices() * Math.max(1, m.instances?.length ? 1 : m.thinInstanceCount || 1);
            indices += n;
            materials.add(m.material);
            const name = m.name.replace(/[0-9a-f-]{30,}|:.*$/g, "");
            (names[name] ??= [0, 0])[0]++;
            names[name][1] += n;
          }
          return { draws: drawn, meshes: meshes.length, indices, materials, names };
        };
        s.show();
        await s.rest(2, 300);
        const without = await count();
        s.show(${JSON.stringify(kind)}, 0, away);
        // Models come from files and workers: until nothing new has come for a while.
        const seen = () => scene.meshes.filter((m) => m.isEnabled()).length,
          before = seen();
        for (let still = 0, last = -1, i = 0; i < 60 && still < 3; i++) {
          await s.rest(1, 1500);
          still = seen() === last && last !== before ? still + 1 : 0;
          last = seen();
        }
        // While it rests the picture is small. In its full size a nearer version may be wanted.
        for (let until = __real.now() + 12000; __real.now() < until; )
          await s.frame(40).then(() => new Promise((r) => setTimeout(r, 200)));
        const now = await count(), only = {};
        for (const [name, [n, i]] of Object.entries(now.names)) {
          const [n0, i0] = without.names[name] ?? [0, 0];
          if (n !== n0 || i !== i0) only[name] = [n - n0, i - i0];
        }
        return { away: Math.round(away), draws: now.draws - without.draws, meshes: now.meshes - without.meshes,
          indices: now.indices - without.indices, materials: [...now.materials].filter((m) => !without.materials.has(m)).length, only,
          // Which version of a planet is shown, and which are kept.
          levels: scene.transformNodes.filter((n) => n.metadata?.lod !== undefined).map((n) => [n.metadata.lod, n.isEnabled()]),
          height: engine.getRenderHeight(),
          around: { draws: without.draws, meshes: without.meshes, indices: without.indices } };
      })()`);
      rows.push({ kind, far, px, ...row });
      const { away, draws, meshes, materials, indices } = row;
      console.log(
        `${kind} ${far}${px ? " px" : " m"} (${away} m): ${draws} draws, ${meshes} meshes, ${materials} materials, ${Math.round(indices / 1000)}k indices`,
      );
      if (row.levels.length)
        console.log(
          "  versions",
          JSON.stringify(row.levels),
          "height",
          row.height,
        );
    }
  }
} finally {
  writeFileSync(out, JSON.stringify(rows, null, 1));
  chrome.kill();
  vite?.kill();
}
