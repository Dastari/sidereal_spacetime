/** Private synthetic public wound rows. Two ships at 20 hits/s each for one
 * second of simulation and a third arriving halfway through. Run once with
 * structureWorker=0 and once with 1. Events run independently of GPU speed. */
import { Engine } from "@babylonjs/core/Engines/engine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  createShipStructure,
  planShipStructure,
} from "../../packages/render/src/structure/ship";
import { playback } from "../../packages/render/src/orbital-motion";
import { createShipWoundLayer } from "../../packages/render/src/prefab-ship/ship-wounds";
import { workerEnabled } from "../../packages/render/src/structure/work";

async function run() {
  const params = new URLSearchParams(location.search),
    canvas = document.querySelector("canvas")!,
    engine =
      params.get("backend") === "webgpu"
        ? await (
            await import("../../packages/render/src/webgpu-backend")
          ).createWebGPUEngine(canvas)
        : new Engine(canvas, false, { preserveDrawingBuffer: true });
  if (!engine) throw Error("No backend");
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0.028, 0.034, 0.052, 1);
  const camera = new ArcRotateCamera(
    "look",
    0.48,
    0.9,
    27,
    new Vector3(0, 1.35, 0),
    scene,
  );
  new HemisphericLight("sky", Vector3.Up(), scene).intensity = 1.2;
  new DirectionalLight("sun", new Vector3(-0.7, -1, 0.4), scene).intensity =
    2.4;
  const catalog = defaultPrefabComponentCatalog(),
    doc = prefabById("fed.s.wren")!;
  // With ?warm=1 the two ships already present use the same preparation
  // path as arrivals. Keep the original cold case available for comparison.
  const warm = params.get("warm") === "1";
  const setup: number[] = [];
  async function ship(x: number, view: "flight" | "deck") {
    const start = performance.now();
    const planned = planShipStructure(scene, doc, catalog, view, {});
    const prepared = warm ? await planned.prepare(undefined, false) : undefined;
    const root = new TransformNode("ship", scene);
    root.position.x = x;
    createShipStructure(scene, root, doc, catalog, view, {
      controls: playback(),
      planned,
      prepared,
    });
    setup.push(performance.now() - start);
    return root;
  }
  const ships: ReturnType<typeof createShipWoundLayer>[] = [];
  for (const view of ["flight", "deck"] as const) {
    const root = await ship(view === "deck" ? 5 : -5, view);
    ships.push(createShipWoundLayer(scene, root, doc, catalog, { view }));
  }
  // Tick the same frame budget without timing shader compilation or software rasterisation.
  const tasks: number[] = [],
    ticks: number[] = [];
  let measuredFrom = Infinity;
  const observer = new PerformanceObserver((list) =>
    tasks.push(
      ...list
        .getEntries()
        .filter((e) => e.startTime >= measuredFrom)
        .map((e) => e.duration),
    ),
  );
  observer.observe({ entryTypes: ["longtask"] });
  const delay = (ms: number) =>
    new Promise<void>((done) => setTimeout(done, ms));
  const update = (hits: number, time: number) => {
    const text =
      Array.from({ length: hits }, (_, i) =>
        [i < 10 ? 55 : -56, 31 + 5 * (i % 10)].join(","),
      ).join(" ") + "|";
    n++;
    let busy = false;
    for (const layer of ships) if (layer.set(text, time)) busy = true;
    return busy;
  };
  const frame = scene.getFrameId.bind(scene);
  let n = frame();
  scene.getFrameId = () => n;
  update(0, 0);
  await delay(40);
  let arrival = 0,
    arrivalWait = 0,
    arrivalWorker = false,
    arriving: Promise<void> | undefined;
  async function arrive() {
    const start = performance.now(),
      planned = planShipStructure(scene, doc, catalog, "deck", {});
    const asked = performance.now();
    const prepared = await planned.prepare(undefined, false);
    const back = performance.now();
    arrivalWorker = !!prepared;
    const third = new TransformNode("ship", scene);
    third.position.z = 80;
    createShipStructure(scene, third, doc, catalog, "deck", {
      controls: playback(),
      planned,
      prepared,
    });
    arrival = prepared
      ? Math.max(asked - start, performance.now() - back)
      : performance.now() - start;
    arrivalWait = performance.now() - start;
  }

  const start = performance.now();
  measuredFrom = start;
  for (let i = 1; i <= 60; i++) {
    await delay(Math.max(0, start + (i * 1000) / 60 - performance.now()));
    const before = performance.now();
    update(Math.floor(i / 3), (i * 1000) / 60);
    ticks.push(performance.now() - before);
    if (i === 30) arriving = arrive();
  }
  await arriving;
  for (let i = 0; i < 600; i++) {
    await delay(12);
    const at = performance.now();
    const busy = update(20, 6000 + i * 160);
    ticks.push(performance.now() - at);
    if (
      !busy &&
      scene.meshes.some((m) => m.name === "ship-open-room" && m.isEnabled()) &&
      i >= 24
    )
      break;
    if (i === 599) throw Error("Salvo did not settle");
  }
  await delay(80);
  observer.disconnect();
  scene.getFrameId = frame;
  const marks = scene.meshes
    .filter((m) => m.name.includes(":hole:"))
    .map((m) => [
      m.name,
      ...m.position.asArray(),
      ...m.rotationQuaternion!.asArray(),
    ])
    .sort();
  const rooms = scene.meshes
    .filter((m) => m.name === "ship-open-room" && m.isEnabled())
    .map((m) => [m.getTotalVertices(), m.getTotalIndices()]);
  const report = {
    worker: workerEnabled(),
    warm,
    setup,
    marks,
    rooms,
    arrival,
    arrivalWait,
    arrivalWorker,
    maxUpdate: Math.max(...ticks),
    longest: Math.max(0, ...tasks),
    tasks,
    elapsed: performance.now() - start,
  };
  const render = async (reverse = false) => {
    camera.alpha = reverse ? -0.5 : 0.48;
    camera.beta = reverse ? 1.25 : 0.9;
    for (let i = 0; i < 4; i++) {
      engine.beginFrame();
      scene.render();
      engine.endFrame();
      await new Promise(requestAnimationFrame);
    }
    await scene.whenReadyAsync();
    engine.beginFrame();
    scene.render();
    engine.endFrame();
  };
  await render();
  const programs = Object.keys(
    (engine as unknown as { _compiledEffects: Record<string, unknown> })
      ._compiledEffects,
  ).length;
  Object.assign(window, { report: { ...report, programs }, render });
}
run().catch((e) => Object.assign(window, { failure: String(e) }));
