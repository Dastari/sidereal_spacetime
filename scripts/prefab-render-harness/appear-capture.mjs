#!/usr/bin/env node
/** Pictures and films of what comes into and goes out of view (packages/render/src/appear-fade.ts), from
 * `mining.html`, which runs the real game renderer. The clock of the page is held, so that every moment is exact.
 *   node scripts/prefab-render-harness/appear-capture.mjs --out DIR [--only ship,rock,film-edge] [--moments 0,200] [--api webgpu]
 *   ... --cost: frame times with 20 ships at rest and while ten of them fade, and the shaders built meanwhile. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  cdp,
  launchChrome,
  sleep,
  startHarness,
  WEBGPU_FLAGS,
} from "./cdp.mjs";

const args = process.argv.slice(2),
  opt = (name, other) => {
    const at = args.indexOf(name);
    return at < 0 ? other : args[at + 1];
  };
const out = resolve(opt("--out", "output/appear")),
  only = opt("--only")?.split(","),
  W = Number(opt("--w", 640)),
  H = Number(opt("--h", 360)),
  port = Number(opt("--port", 5439)),
  api = opt("--api", "webgl"),
  MOMENTS = opt("--moments", "0,100,200,300,400,550").split(",").map(Number);
mkdirSync(out, { recursive: true });
const SHIP = "fed.s.wren",
  LIGHT = {
    ...{ center: { x: 0, y: 0, height: 0 }, radius: 1e9 },
    ...{ backgroundId: "deep-space", fields: [] },
    ambience: {
      fog: {
        ...{ density: 1, color: [0.85, 0.9, 0.95], glow: [1, 1, 1] },
        ...{ clearM: 20, reachM: 160, lanes: 0 },
      },
    },
  };
/** What is there before, and what comes: `at` 0, 60 is ahead of the own ship. */
const THINGS = {
  ship: {
    camera: { at: [0, 60, 0], radius: 42, beta: 0.55, alpha: -Math.PI / 2 },
    others: [{ id: "new", prefab: SHIP, x: 0, y: 60, heading: 0.7 }],
  },
  rock: {
    camera: { at: [0, 60, 0], radius: 34, beta: 0.55, alpha: -Math.PI / 2 },
    rock: ["new", 0, 60, 6, "copper", 3],
  },
  crate: {
    camera: { at: [0, 60, 0.9], radius: 10, beta: 0.7, alpha: -Math.PI / 2 },
    piles: [
      {
        ...{ id: "crate", x: 0.9, y: 60, theme: "federation" },
        ...{ debris: "", find: "crate" },
      },
      { id: "wreck", x: -1.6, y: 60, theme: "federation", debris: "hull:3" },
    ],
  },
};
const vite = await startHarness(port),
  { chrome, endpoint } = await launchChrome(
    W,
    H,
    api === "webgpu" ? WEBGPU_FLAGS : [],
  );
try {
  const session = await cdp(endpoint),
    { targetId } = await session.send("Target.createTarget", {
      url: "about:blank",
    }),
    { sessionId } = await session.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    }),
    page = (method, params) => session.send(method, params, sessionId),
    run = async (expression) => {
      const { result, exceptionDetails: bad } = await page("Runtime.evaluate", {
        ...{ expression, awaitPromise: true, returnByValue: true },
      });
      if (bad) throw Error(bad.exception?.description ?? bad.text);
      return result.value;
    };
  session.on((m) => {
    if (m.method === "Runtime.exceptionThrown")
      console.error(m.params.exceptionDetails.exception?.description);
    if (
      m.method === "Runtime.consoleAPICalled" &&
      /^(warning|error)$/.test(m.params.type)
    )
      console.error(m.params.args.map((a) => a.value ?? "").join(" "));
  });
  await page("Runtime.enable");
  await page("Page.enable");
  await page("Emulation.setDeviceMetricsOverride", {
    ...{ width: W, height: H, deviceScaleFactor: 1, mobile: false },
  });
  await page("Page.addScriptToEvaluateOnNewDocument", {
    source: `{
      localStorage.setItem("sidereal.render-backend.v1", "${api}");
      const real = performance.now.bind(performance);
      let held;
      performance.now = () => held ?? real();
      const drawn = (n) => new Promise((done) => {
        const o = __scene.onAfterRenderObservable.add(() => {
          if (--n) return;
          __scene.onAfterRenderObservable.remove(o);
          done();
        });
      });
      window.clock = {
        hold: () => void (held ??= real()),
        free: () => void (held = undefined),
        /** So many milliseconds later, in pictures of a twentieth of a second. */
        async pass(ms, step = 50, after = 2) {
          for (let left = ms; left > 0; left -= step) {
            held += Math.min(step, left);
            await drawn(1);
          }
          await drawn(after);
        },
      };
    }`,
  });
  await page("Page.navigate", {
    url: `http://127.0.0.1:${port}/mining.html?w=${W}&h=${H}`,
  });
  for (let i = 0; !(await run("!!window.__ready || !!window.__error")); i++) {
    if (i > 900) throw Error("The page did not start");
    await sleep(200);
  }
  const error = await run("window.__error");
  if (error) throw Error(error);
  console.log(await run("__scene.getEngine().name"));
  /** Everything has its files before the first fade: a ship of the same design far below the picture. */
  await run(`(async () => {
    const m = __mining, later = (ms) => new Promise((done) => setTimeout(done, ms));
    m.others = [{ id: "known", prefab: "${SHIP}", x: 0, y: -260, heading: 0 }];
    m.piles = [
      { id: "k1", x: 0, y: -250, theme: "federation", debris: "", find: "crate" },
      { id: "k2", x: 0, y: -254, theme: "federation", debris: "hull:3" },
    ];
    m.bodies = [m.rock("k", 0, -240, 6, "copper", 3)];
    m.camera = { at: [0, -250, 0], radius: 45, beta: 0.55, alpha: -Math.PI / 2 };
    m.show();
    for (let i = 0; i < 100; i++) {
      await later(200);
      const full = __scene.getTransformNodeByName("remote-ship-known:full");
      if (i > 12 && full?.isEnabled() && __scene.isReady(true)) break;
    }
    clock.hold();
    await clock.pass(3000, 100);
  })()`);
  /** Drawn, but without the dots in its shader: it would stand there whole while the rest fades. */
  const whole = await run(`(() => {
    const below = (name) => __scene.getTransformNodeByName(name)?.getChildMeshes() ?? [];
    return ["remote-ships", "remote-crew"].flatMap(below).filter((mesh) => {
      const source = mesh.sourceMesh ?? mesh;
      return mesh.isEnabled() && source.subMeshes?.some(({ effect }) =>
        effect?.isReady() && !effect.defines.includes("#define APPEARS"));
    }).map((mesh) => mesh.name);
  })()`);
  console.log("cannot fade:", [...new Set(whole)].join(", ") || "nothing");
  const shoot = async () =>
      Buffer.from(
        (await page("Page.captureScreenshot", { format: "png" })).data,
        "base64",
      ),
    set = (thing, light) =>
      run(`(() => {
        const m = __mining, t = ${JSON.stringify(thing)};
        m.region = ${light ? JSON.stringify(LIGHT) : "undefined"};
        m.camera = t.camera;
        m.others = [{ id: "known", prefab: "${SHIP}", x: 0, y: -260, heading: 0 }, ...(t.others ?? [])];
        m.piles = t.piles ?? [];
        m.bodies = t.rock ? [m.rock(...t.rock)] : [];
        m.show();
      })()`);
  const wanted = (name) => !only || only.includes(name);
  // First all in the dark: the fog takes some time to go.
  for (const light of [false, true]) {
    if (light && Object.keys(THINGS).some(wanted)) {
      await set({ camera: THINGS.ship.camera }, light);
      await run("clock.pass(6000, 100)");
    }
    for (const [name, thing] of Object.entries(THINGS)) {
      if (!wanted(name)) continue;
      for (const way of ["in", "out"]) {
        const empty = { camera: thing.camera };
        await set(way === "in" ? empty : thing, light);
        await run("clock.pass(1200, 100)");
        await set(way === "in" ? thing : empty, light);
        let at = 0;
        for (const ms of MOMENTS) {
          await run(`clock.pass(${ms - at || 0.001})`);
          at = ms;
          writeFileSync(
            join(out, `${name}-${light ? "light" : "dark"}-${way}-${ms}.png`),
            await shoot(),
          );
        }
        console.log(name, light ? "light" : "dark", way);
      }
    }
  }
  /** `moment(t)`: what is there at a time, as code of the page. */
  const film = async (name, seconds, moment) => {
    if (!wanted(name)) return;
    const FPS = 25,
      ffmpeg = spawn(
        "ffmpeg",
        [
          ...["-y", "-loglevel", "error", "-f", "image2pipe"],
          ...["-framerate", String(FPS), "-i", "-", "-c:v", "libx264"],
          ...["-pix_fmt", "yuv420p", "-crf", "14", join(out, `${name}.mp4`)],
        ],
        { stdio: ["pipe", "inherit", "inherit"] },
      );
    await run(`(${moment})(0)`);
    await run("clock.pass(3000, 100)");
    for (let i = 0; i < seconds * FPS; i++) {
      await run(`(${moment})(${i / FPS})`);
      await run(`clock.pass(${1000 / FPS}, 40, 1)`);
      const picture = await shoot();
      if (!ffmpeg.stdin.write(picture)) await once(ffmpeg.stdin, "drain");
    }
    ffmpeg.stdin.end();
    await once(ffmpeg, "close");
    console.log(name);
  };
  await film(
    "film-edge",
    4,
    `(t) => {
      const m = __mining, x = -34 + 18 * t, seen = Math.abs(x) < 20;
      m.region = undefined;
      m.piles = [];
      m.bodies = [m.rock("still", 9, 72, 4, "iron", 5)];
      m.camera = { at: [0, 60, 0], radius: 60, beta: 0.5, alpha: -Math.PI / 2 };
      m.others = [
        { id: "known", prefab: "${SHIP}", x: 0, y: -260, heading: 0 },
        ...(seen ? [{ id: "new", prefab: "${SHIP}", x, y: 58, heading: -Math.PI / 2 }] : []),
      ];
      m.show();
    }`,
  );
  await film(
    "film-rock",
    4,
    `(t) => {
      const m = __mining, x = -40 + 20 * t;
      m.region = undefined;
      m.piles = [];
      m.camera = { at: [x, 60, 0], radius: 60, beta: 0.5, alpha: -Math.PI / 2 };
      m.others = [];
      m.bodies = [[-26, 66, 5, 3], [-2, 54, 7, 4], [22, 68, 4, 6]].flatMap(([at, y, size, seed]) =>
        Math.abs(at - x) < 21 ? [m.rock("r" + at, at, y, size, "iron", seed)] : []);
      m.show();
    }`,
  );
  await film(
    "film-swap",
    5,
    `(t) => {
      const m = __mining, far = 0.5 - 0.5 * Math.cos((t / 5) * 2 * Math.PI);
      m.region = undefined;
      m.piles = [];
      m.bodies = [];
      m.camera = { at: [0, 60, 0], radius: 60 + 190 * far, beta: 0.5, alpha: -Math.PI / 2 };
      m.others = [
        { id: "new", prefab: "${SHIP}", x: 0, y: 60, heading: 0.6 },
      ];
      m.show();
    }`,
  );
  if (args.includes("--cost")) {
    const costs = await run(`(async () => {
      const m = __mining,
        fleet = Array.from({ length: 20 }, (_, i) => ({
          id: "f" + i, prefab: "${SHIP}",
          x: ((i % 5) - 2) * 26, y: 60 + (Math.floor(i / 5) - 1.5) * 26, heading: i,
        })),
        engine = __scene.getEngine(),
        median = (all) => all.sort((a, b) => a - b)[all.length >> 1],
        // Of each picture: the time until the next one, the work of the page itself without the graphics card, and the draw calls.
        times = (n) => new Promise((done) => {
          const all = [], work = [], calls = [];
          let last, from, drawn;
          const before = __scene.onBeforeAnimationsObservable.add(() => void (from = performance.now()));
          const o = __scene.onAfterRenderObservable.add(() => {
            const now = performance.now(), total = engine._drawCalls.current;
            if (last !== undefined) all.push(now - last), work.push(now - from), calls.push(total - drawn);
            last = now;
            drawn = total;
            if (all.length < n) return;
            __scene.onAfterRenderObservable.remove(o);
            __scene.onBeforeAnimationsObservable.remove(before);
            done({ frame: all.map(Math.round), page: work.map((ms) => +ms.toFixed(1)), calls });
          });
        }),
        middle = ({ frame, page, calls }) => ({ frame: median(frame), page: median(page), calls: median(calls) });
      m.region = undefined;
      m.piles = [];
      m.bodies = [];
      m.camera = { at: [0, 60, 0], radius: 170, beta: 0.4, alpha: -Math.PI / 2 };
      m.others = fleet;
      m.show();
      clock.hold();
      await clock.pass(4000, 100);
      clock.free();
      await times(5);
      let built = 0;
      const create = engine.createEffect;
      engine.createEffect = function (...args) {
        const before = Object.keys(engine._compiledEffects ?? {}).length,
          made = create.apply(this, args);
        built += Object.keys(engine._compiledEffects ?? {}).length > before;
        return made;
      };
      const rest = middle(await times(24));
      const during = [];
      for (let round = 0; round < 4; round++) {
        m.others = round % 2 ? fleet : fleet.slice(0, 10);
        m.show();
        during.push(await times(16));
      }
      engine.createEffect = create;
      return {
        api: engine.name, meshes: __scene.getActiveMeshes().length,
        rest, during, shadersBuilt: built,
      };
    })()`);
    writeFileSync(join(out, "cost.json"), JSON.stringify(costs, null, 2));
    console.log(JSON.stringify(costs));
  }
} finally {
  chrome.kill();
  vite?.kill();
}
