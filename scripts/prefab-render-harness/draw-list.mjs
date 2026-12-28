/**
 * Every draw of a picture by name and by pass (#766), in the real game renderer:
 *   node scripts/prefab-render-harness/draw-list.mjs OUT.json "gate=ring&prefab=fed.s.wayfarer-plan" "0,0.02,400" [...more cameras] [--ice] [--port 5495]
 * The first text is the query of game.html, the others are cameras: alpha, beta, metres (and a target). `out=2000`
 * after a camera moves a ship at a berth so far out along its way.
 */
import { writeFileSync } from "node:fs";
import { cdp, launchChrome, sleep, startHarness } from "./cdp.mjs";

const args = process.argv.slice(2),
  port = Number(args[args.indexOf("--port") + 1] || 5495),
  at = args.findIndex((a) => a.startsWith("--")),
  [out, query, ...cameras] = at < 0 ? args : args.slice(0, at),
  [width, height] = [1372, 986];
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
    url: `http://127.0.0.1:${port}/game.html?interior=0&w=${width}&h=${height}&cam=${cameras[0].split(" ")[0]}&${query}`,
  });
  for (let i = 0; !(await run("!!window.__prefabReady").catch(() => 0)); i++) {
    const error = await run("window.__prefabError");
    if (error) throw Error(error);
    if (i > 3000) throw Error("Never ready");
    await sleep(200);
  }
  if (args.includes("--ice"))
    await run(`(() => {
      __prefabState.bodies = [{ id: "ice", kind: "planet", appearance: "ice", radius: 300, height: -900, seed: 7,
        x: 500, y: 300, vx: 0, vy: 0, heading: 0, omega: 0 }];
      __prefabWorld.update({ ...__prefabState });
    })()`);
  for (const text of cameras) {
    const [view, move] = text.split(" ");
    const row = await run(`(async () => {
      const scene = __prefabScene, engine = scene.getEngine(), wait = (ms) => new Promise((r) => setTimeout(r, ms)),
        cam = [${view}], move = ${move ? Number(move.replace("out=", "")) : -1};
      if (move >= 0) __berthMetres(move, undefined, cam);
      else __prefabGate({}, cam);
      scene.activeCamera.maxZ = 30000;
      // Until nothing new has come for a while.
      const seen = () => scene.meshes.filter((m) => m.isEnabled()).length;
      for (let still = 0, last = -1, i = 0; i < 16 && still < 4; i++) {
        await wait(1000);
        still = seen() === last ? still + 1 : 0;
        last = seen();
      }
      const list = [];
      let proto = scene.meshes.find((m) => m._draw);
      while (!Object.hasOwn(proto, "_draw")) proto = Object.getPrototypeOf(proto);
      const own = proto._draw, frames = [];
      const frame = () => new Promise((done) => scene.onAfterRenderObservable.addOnce(() => done()));
      let now;
      proto._draw = function (part, ...rest) {
        now?.push([this.name, engine._renderPassNames?.[engine.currentRenderPassId] ?? String(engine.currentRenderPassId),
          part.indexCount * Math.max(1, rest[1] || this.thinInstanceCount || 1), this.parent?.name ?? "",
          this.material?.name ?? "", (() => { let n = this; while (n.parent) n = n.parent; return n.name; })()]);
        return own.call(this, part, ...rest);
      };
      const bare = WebGL2RenderingContext.prototype, kept = {};
      let calls = 0;
      for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) {
        kept[name] = bare[name];
        bare[name] = function (...a) { calls++; return kept[name].apply(this, a); };
      }
      await frame();
      for (let i = 0; i < 6; i++) { now = []; calls = 0; await frame(); frames.push({ calls, list: now }); }
      now = undefined;
      proto._draw = own;
      Object.assign(bare, kept);
      frames.sort((a, b) => a.calls - b.calls);
      return { calls: frames.map((f) => f.calls), list: frames[3].list, radius: scene.activeCamera.radius };
    })()`);
    rows.push({ view: text, ...row });
    console.log(
      `${text}: ${row.calls} draws in six pictures, ${row.list.length} with a name`,
    );
    // By owner and pass; each draw with its name is in OUT.json.
    const by = {};
    for (const [, pass, indices, , , root] of row.list) {
      const key = `${root.replace(/[0-9a-f-]{30,}/g, "*")} | ${pass}`;
      (by[key] ??= [0, 0])[0]++;
      by[key][1] += indices;
    }
    for (const [key, [n, i]] of Object.entries(by).sort(
      (a, b) => b[1][0] - a[1][0],
    ))
      console.log(
        `${String(n).padStart(5)} ${String(Math.round(i / 1000)).padStart(6)}k  ${key}`,
      );
  }
} finally {
  writeFileSync(out, JSON.stringify(rows));
  chrome.kill();
  vite?.kill();
}
