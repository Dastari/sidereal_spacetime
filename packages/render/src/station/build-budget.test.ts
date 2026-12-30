import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById } from "@sidereal/content/prefabs";
import {
  KEYSTONE_PLAN,
  NELCYNDA_PLAN,
  TUMBE_PLAN,
  stationPlanErrors,
  stationPlanErrorsSteps,
} from "@sidereal/content/station-plan";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import {
  compileStation,
  pinnedStationPlan,
  prepareStationPlan,
  registerStationPlanDocument,
} from "@sidereal/sim/station-structure";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PLANET_PREP_MAX_WAIT_MS } from "../environment/planet-shadow-preparation";
import {
  createRockBuilder,
  MAX_ROCK_WORKER_RETRIES,
  ROCK_WORKER_STALL_TIMEOUT_MS,
} from "../mining/look/rock-builder";
import { createPlanetShadows } from "../environment/planet-shadows";
import { moldedLightRig } from "../molded-plastic";
import { paintAhead } from "../prefab-ship/paint-ahead";
import { createShipWoundLayer } from "../prefab-ship/ship-wounds";
import { stationShadows } from "../ship-lamps/shadow-outlines";
import {
  backgroundPrepRemainingMs,
  chargeBackgroundPrep,
  FIRST_MINUTE_BUDGET_MS,
  isStationBuilding,
  markSceneOpened,
  setStationBuildingCount,
} from "./build-budget";
import { createStationDockingView } from "../station-docking";
import { createStationExteriors } from "./exterior";
import {
  buildExteriorPacked,
  buildExteriorQuickFar,
  compileForWorker,
  stationRoofItems,
} from "./exterior-build";
import {
  createExteriorWorkerClient,
  WORKER_STALL_TIMEOUT_MS,
} from "./exterior-worker-client";
import { createStationPieces } from "./pieces";
import { createStationTilt } from "./tilt";

let engine: NullEngine;
let scene: Scene;

beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.useRightHandedSystem = true;
});

afterEach(() => {
  scene.dispose();
  engine.dispose();
});

it("runs the worker inside prepareEntry/readyForEntry/stopLoading and ignores late replies after cancellation", () => {
  const camera = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
  const doc = pinnedStationPlan(TUMBE_PLAN.id, TUMBE_PLAN.revision)!;
  const compiled = compileStation(doc.plan, doc.furnish);
  const pieces = createStationPieces();
  const quick = buildExteriorQuickFar(compiled);
  const { near, far } = buildExteriorPacked(compiled, pieces);
  const posted: number[] = [];
  const cancelled: number[] = [];
  let onMsg: ((ev: MessageEvent) => void) | null = null;
  const fakeWorker = {
    set onmessage(fn: ((ev: MessageEvent) => void) | null) {
      onMsg = fn;
    },
    get onmessage() {
      return onMsg;
    },
    onerror: null,
    onmessageerror: null,
    postMessage(msg: { kind: string; id?: number; request?: { id: number } }) {
      if (msg.kind === "build" && msg.request) posted.push(msg.request.id);
      if (msg.kind === "cancel" && msg.id !== undefined) cancelled.push(msg.id);
    },
    terminate: vi.fn(),
  };
  const ext = createStationExteriors(scene, {
    worker: true,
    workerClient: createExteriorWorkerClient({
      createWorker: () => fakeWorker as unknown as Worker,
    }),
    pieces,
    fadeInMs: 600,
  });
  const pose = {
    id: "outpost-1",
    planId: TUMBE_PLAN.id,
    planRevision: TUMBE_PLAN.revision,
    x: 0,
    y: 200,
    heading: 0,
  };
  const broken = {
    id: "missing-1",
    planId: "nonexistent-plan",
    planRevision: 1,
    x: 0,
    y: 200,
    heading: 0,
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    ext.prepareEntry([pose, broken], { x: 0, y: 0 });
    vi.advanceTimersByTime(10);
    expect(posted).toHaveLength(1);
    // Waiting on worker before 4 s cap, released at 4 s cap.
    expect(ext.readyForEntry(100, 3999)).toBe(false);
    expect(ext.readyForEntry(100, 4100)).toBe(true);

    // Deliver worker replies while under cover -> full visibility on first picture (no quickFar).
    const id = posted[0]!;
    const deliver = (data: unknown) =>
      fakeWorker.onmessage?.({ data } as MessageEvent);
    deliver({ kind: "quickFar", id, data: quick });
    deliver({ kind: "near", id, data: near });
    deliver({ kind: "far", id, data: { ...far } });
    vi.advanceTimersByTime(10);
    // Covered update presents the assembled station before opening.
    ext.update(
      [pose, broken],
      { x: 0, y: 0 },
      undefined,
      camera,
      720,
      { x: 0, y: 0 },
      false,
    );
    const root = ext.root("outpost-1");
    expect(root).toBeDefined();
    expect(root!.isEnabled()).toBe(true);
    expect(scene.getMeshByName("station-exterior:far:quick")).toBeNull();
    expect(scene.getMeshByName("station-exterior:shell")!.visibility).toBe(1);
    expect(ext.readyForEntry(100, 200)).toBe(true);
    ext.stopLoading();
    expect(vi.getTimerCount()).toBe(0);

    // Interrupted build: departing mid-worker-build cancels the job and late replies leave nothing behind.
    const pose2 = { ...pose, id: "outpost-2" };
    ext.update([pose2], { x: 0, y: 0 }, undefined, camera, 720);
    expect(posted).toHaveLength(2);
    const id2 = posted[1]!;
    const meshesBeforeLeave = scene.meshes.length;
    ext.update([], { x: 0, y: 0 }, undefined, camera, 720);
    expect(cancelled).toContain(id2);
    deliver({ kind: "quickFar", id: id2, data: quick });
    deliver({ kind: "near", id: id2, data: near });
    deliver({ kind: "far", id: id2, data: { ...far } });
    ext.update([], { x: 0, y: 0 }, undefined, camera, 720);
    expect(ext.root("outpost-2")).toBeUndefined();
    expect(scene.meshes.length).toBeLessThanOrEqual(meshesBeforeLeave);
  } finally {
    ext.dispose();
    vi.useRealTimers();
  }
});

it("pauses paintAhead and planet-shadow-preparation while a station is building and shares the 1 ms first-minute budget", async () => {
  let now = 10_000;
  let frame = 1;
  const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => now);
  const frameSpy = vi
    .spyOn(scene, "getFrameId")
    .mockImplementation(() => frame);
  try {
    markSceneOpened(scene, now);
    expect(backgroundPrepRemainingMs(scene, now)).toBe(FIRST_MINUTE_BUDGET_MS);

    // Charging 1.1 ms exhausts the shared budget for this frame, then resets next frame.
    chargeBackgroundPrep(scene, now - 1.1, now);
    expect(backgroundPrepRemainingMs(scene, now)).toBe(0);
    frame++;
    expect(backgroundPrepRemainingMs(scene, now)).toBe(FIRST_MINUTE_BUDGET_MS);

    // While a station is building, paintAhead must not run.
    setStationBuildingCount(scene, 1);
    expect(isStationBuilding(scene)).toBe(true);
    expect(backgroundPrepRemainingMs(scene, now)).toBe(0);

    const hull = CreateBox("hull", {}, scene);
    hull.material = new PBRMaterial("armour", scene);
    moldedLightRig(scene).include([hull]);
    const isReadySpy = vi
      .spyOn(Mesh.prototype, "isReady")
      .mockReturnValue(true);
    const ahead = paintAhead(scene);
    ahead.ask([{ mesh: hull, role: "remote", coloured: true }]);
    ahead.step();
    expect(isReadySpy).not.toHaveBeenCalled();

    // Planet shadow preparation also defers while a station is building, then resumes once done.
    const shadows = createPlanetShadows(scene);
    shadows.setPrimaryLight(new DirectionalLight("sun", Vector3.Down(), scene));
    const planet = CreateBox("planet", {}, scene);
    planet.metadata = { planetShadow: { cast: false } };
    const planetMat = new PBRMaterial("ground", scene);
    planet.material = planetMat;
    const compiledOnFrames: number[] = [];
    vi.spyOn(planetMat, "forceCompilationAsync").mockImplementation(
      async () => {
        compiledOnFrames.push(frame);
      },
    );
    const prep = shadows.prepare(planet, async () => {
      frame++;
      if (frame === 4) setStationBuildingCount(scene, 0);
    });
    await prep;
    // Did not compile while building on frames 2 & 3; started on frame 4.
    expect(compiledOnFrames[0]).toBe(4);

    // Now that building finished, paintAhead runs on a fresh frame.
    frame++;
    ahead.step();
    expect(isReadySpy).toHaveBeenCalled();

    isReadySpy.mockRestore();
    ahead.dispose();
    shadows.dispose();
  } finally {
    nowSpy.mockRestore();
    frameSpy.mockRestore();
  }
});

it("pauses station-docking background prep while a station builds and keeps tilt/transforms clean", () => {
  const docking = createStationDockingView(scene, async () => undefined);
  const state = {
    revision: "r1",
    stationId: "outpost-1",
    plan: TUMBE_PLAN,
    pose: { x: 0, y: 4000, heading: 0 },
    traffic: { taken: new Set<string>(), closed: new Set<string>() },
    ships: [],
    inside: false,
  };
  try {
    // Far station with quiet=true must NOT create docking meshes while a station is building.
    setStationBuildingCount(scene, 1);
    docking.update(state, { x: 0, y: 0 }, 1, false, "all", 0, true, false);
    expect(scene.getTransformNodeByName("station-docking")).toBeNull();

    // Once station build finishes, docking prep proceeds and stationary updates do not dirty root.
    setStationBuildingCount(scene, 0);
    const nearState = { ...state, pose: { x: 0, y: 100, heading: 0.25 } };
    docking.update(nearState, { x: 0, y: 0 }, 1, false, "all", 0, false, false);
    const root = scene.getTransformNodeByName("station-docking")!;
    expect(root).not.toBeNull();
    root.computeWorldMatrix(true);
    expect(root.isSynchronized()).toBe(true);
    docking.update(nearState, { x: 0, y: 0 }, 2, false, "all", 0, false, false);
    expect(root.isSynchronized()).toBe(true);

    // Tilt safely handles removed/disposed temporary Stage 1 meshes.
    const tilt = createStationTilt();
    const box = CreateBox("temp-far", {}, scene);
    const total = box.getTotalIndices();
    tilt.addPrecomputed(box, new Uint32Array(20).fill(total));
    tilt.remove(box);
    box.dispose();
    expect(() => tilt.update(0.2, 1000)).not.toThrow();
  } finally {
    setStationBuildingCount(scene, 0);
    docking.dispose();
  }
});

it("times out a silent or stalled exterior worker and falls back to the main thread", () => {
  vi.useFakeTimers();
  try {
    // Case A: fake worker stays completely silent -> terminates and falls back to main thread.
    const silent = {
      onmessage: null as ((ev: MessageEvent) => void) | null,
      onerror: null as ((ev: ErrorEvent) => void) | null,
      onmessageerror: null as (() => void) | null,
      postMessage: vi.fn(),
      terminate: vi.fn(),
    };
    const silentClient = createExteriorWorkerClient({
      createWorker: () => silent as unknown as Worker,
      timeoutMs: 1000,
    });
    const camera = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
    const ext = createStationExteriors(scene, {
      worker: true,
      workerClient: silentClient,
    });
    const pose = {
      id: "outpost-silent",
      planId: TUMBE_PLAN.id,
      planRevision: TUMBE_PLAN.revision,
      x: 0,
      y: 200,
      heading: 0,
    };
    ext.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
    expect(silent.postMessage).toHaveBeenCalledTimes(1);
    expect(silentClient.available).toBe(true);
    expect(scene.getMeshByName("station-exterior:shell")).toBeNull();

    vi.advanceTimersByTime(1000);
    expect(silent.terminate).toHaveBeenCalledTimes(1);
    expect(silentClient.available).toBe(false);

    // Next update falls back cleanly to the main-thread builder and produces the shell.
    ext.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
    expect(scene.getMeshByName("station-exterior:shell")).not.toBeNull();
    ext.dispose();

    // Case B: fake worker sends quickFar then stalls -> timer resets on quickFar, then times out.
    const stalled = {
      onmessage: null as ((ev: MessageEvent) => void) | null,
      onerror: null as ((ev: ErrorEvent) => void) | null,
      onmessageerror: null as (() => void) | null,
      postMessage: vi.fn(),
      terminate: vi.fn(),
    };
    const stalledClient = createExteriorWorkerClient({
      createWorker: () => stalled as unknown as Worker,
      timeoutMs: 1000,
    });
    const onQuickFar = vi.fn();
    const onError = vi.fn();
    stalledClient.start(
      {
        stationId: "outpost-stalled",
        planId: TUMBE_PLAN.id,
        planRevision: TUMBE_PLAN.revision,
        plan: TUMBE_PLAN,
        roofFields: [],
        roofBatteries: [],
        roofItems: [],
      },
      { onQuickFar, onNear: vi.fn(), onFar: vi.fn(), onError },
    );
    const reqId = (
      stalled.postMessage.mock.calls[0]![0] as { request: { id: number } }
    ).request.id;

    vi.advanceTimersByTime(600);
    stalled.onmessage?.({
      data: {
        kind: "quickFar",
        id: reqId,
        data: { center: { x: 0, y: 0 }, radius: 10, worn: false },
      },
    } as MessageEvent);
    expect(onQuickFar).toHaveBeenCalledTimes(1);

    // 600 ms after quickFar (1200 ms total): still alive because quickFar reset the stall timer.
    vi.advanceTimersByTime(600);
    expect(onError).not.toHaveBeenCalled();
    expect(stalledClient.available).toBe(true);

    // 400 ms more (1000 ms since quickFar): times out, terminates, and reports error.
    vi.advanceTimersByTime(400);
    expect(stalled.terminate).toHaveBeenCalledTimes(1);
    expect(stalledClient.available).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
    stalledClient.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it("lets damaged ship wounds proceed while a station builds and caps planet shadow wait & async charging", async () => {
  let now = 20_000;
  let frame = 1;
  const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => now);
  const frameSpy = vi
    .spyOn(scene, "getFrameId")
    .mockImplementation(() => frame);
  try {
    markSceneOpened(scene, now);
    setStationBuildingCount(scene, 1);

    // A ship that takes a hit beside a building station still shows holes immediately.
    const doc = prefabById("fed.s.wren")!;
    const catalog = prefabComponentCatalogFor("ship-components-v1@4");
    const root = new TransformNode("ship", scene);
    const hull = CreateBox("hull", { size: 7, height: 5 }, scene);
    hull.parent = root;
    const layer = createShipWoundLayer(scene, root, doc, catalog, {
      exteriorOnly: true,
    });
    const row = "55,31 -56,-1|turret";
    layer.set(row, 0);
    for (let i = 0; i < 20; i++) {
      frame++;
      if (!layer.set(row, 16 * (i + 1))) break;
    }
    expect(
      scene.meshes.filter((m) => m.name.startsWith("ship-wounds:")).length,
    ).toBeGreaterThanOrEqual(3);
    layer.dispose();

    // Planet shadow prep never starves forever while stations keep building, and charges only sync work.
    const shadows = createPlanetShadows(scene);
    shadows.setPrimaryLight(new DirectionalLight("sun", Vector3.Down(), scene));
    const planet = CreateBox("planet", {}, scene);
    planet.metadata = { planetShadow: { cast: false } };
    const planetMat = new PBRMaterial("ground", scene);
    planet.material = planetMat;

    let compileCalls = 0;
    vi.spyOn(planetMat, "forceCompilationAsync").mockImplementation(() => {
      compileCalls++;
      // 0.1 ms of synchronous work, followed by 50 ms of asynchronous GPU wait.
      now += 0.1;
      return new Promise<void>((resolve) => {
        queueMicrotask(() => {
          now += 50;
          resolve();
        });
      });
    });

    // Keep station building continuously, advancing clock past PLANET_PREP_MAX_WAIT_MS.
    let yields = 0;
    const stepMs = Math.ceil(PLANET_PREP_MAX_WAIT_MS / 2);
    await shadows.prepare(planet, async () => {
      yields++;
      frame++;
      now += stepMs;
    });
    expect(compileCalls).toBeGreaterThan(0);
    expect(yields).toBeGreaterThanOrEqual(3);

    // Synchronous-only charging: 50 ms async wait must NOT exhaust the 1 ms budget.
    setStationBuildingCount(scene, 0);
    frame++;
    now = 25_000;
    const planet2 = CreateBox("planet-2", {}, scene);
    planet2.metadata = { planetShadow: { cast: false } };
    const mat2 = new PBRMaterial("ground-2", scene);
    planet2.material = mat2;
    let remainingAfterSync = -1;
    vi.spyOn(mat2, "forceCompilationAsync").mockImplementation(() => {
      now += 0.15;
      return new Promise<void>((resolve) => {
        queueMicrotask(() => {
          remainingAfterSync = backgroundPrepRemainingMs(scene, now);
          now += 50;
          resolve();
        });
      });
    });
    await shadows.prepare(planet2, async () => {
      frame++;
    });
    // Async 50 ms wait was NOT charged; only ~0.15 ms sync work was charged.
    expect(remainingAfterSync).toBeGreaterThan(0.5);
    shadows.dispose();
  } finally {
    setStationBuildingCount(scene, 0);
    nowSpy.mockRestore();
    frameSpy.mockRestore();
  }
});

it("handles per-key worker errors, sync postMessage throws, simulated silence, open roofs, and visible berths", () => {
  // 1. Per-key {kind:'error'} falls back once to main thread instead of retrying forever.
  let buildsSent = 0;
  const perKeyWorker = {
    onmessage: null as ((ev: MessageEvent) => void) | null,
    onerror: null as ((ev: ErrorEvent) => void) | null,
    onmessageerror: null as (() => void) | null,
    postMessage(msg: { kind: string; request?: { id: number } }) {
      if (msg.kind === "build" && msg.request) {
        buildsSent++;
        this.onmessage?.({
          data: { kind: "error", id: msg.request.id, message: "kit failed" },
        } as MessageEvent);
      }
    },
    terminate: vi.fn(),
  };
  const camera = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
  const pose = {
    id: "outpost-err",
    planId: TUMBE_PLAN.id,
    planRevision: TUMBE_PLAN.revision,
    x: 0,
    y: 200,
    heading: 0,
  };
  const extErr = createStationExteriors(scene, {
    worker: true,
    workerClient: createExteriorWorkerClient({
      createWorker: () => perKeyWorker as unknown as Worker,
    }),
  });
  for (let i = 0; i < 10; i++)
    extErr.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
  expect(buildsSent).toBe(1);
  expect(scene.getMeshByName("station-exterior:shell")).not.toBeNull();
  extErr.dispose();

  // 2. Synchronous postMessage throw does not escape update() and falls back to main thread.
  const throwWorker = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage() {
      throw new Error("sync clone failure");
    },
    terminate: vi.fn(),
  };
  const extThrow = createStationExteriors(scene, {
    worker: true,
    workerClient: createExteriorWorkerClient({
      createWorker: () => throwWorker as unknown as Worker,
    }),
  });
  expect(() =>
    extThrow.update([pose], { x: 0, y: 0 }, undefined, camera, 720),
  ).not.toThrow();
  expect(throwWorker.terminate).toHaveBeenCalledTimes(1);
  expect(scene.getMeshByName("station-exterior:shell")).not.toBeNull();
  extThrow.dispose();

  // 3. Simulated clock silence (no real setTimeout) clears isStationBuilding and falls back.
  let now = 50_000;
  const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => now);
  try {
    const quietWorker = {
      onmessage: null,
      onerror: null,
      onmessageerror: null,
      postMessage: vi.fn(),
      terminate: vi.fn(),
    };
    const extSilent = createStationExteriors(scene, {
      worker: true,
      workerClient: createExteriorWorkerClient({
        createWorker: () => quietWorker as unknown as Worker,
        timeoutMs: 1000,
      }),
    });
    extSilent.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
    expect(isStationBuilding(scene)).toBe(true);
    now += 2000;
    extSilent.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
    expect(quietWorker.terminate).toHaveBeenCalledTimes(1);
    expect(isStationBuilding(scene)).toBe(false);
    expect(scene.getMeshByName("station-exterior:shell")).not.toBeNull();
    extSilent.dispose();
  } finally {
    nowSpy.mockRestore();
  }

  // 4. Open roofs on a worker-built pad station after a 1-frame ready=false delay populate bay + floorSeen + glow.
  const doc = pinnedStationPlan(TUMBE_PLAN.id, TUMBE_PLAN.revision)!;
  const station = compileStation(doc.plan, doc.furnish);
  const padRoom = doc.plan.berths.find((b) => b.kind === "pad")!.room;
  const pieces = createStationPieces();
  const quick = buildExteriorQuickFar(station);
  const { near, far } = buildExteriorPacked(station, pieces);
  let allowReady = false;
  const realishWorker = {
    onmessage: null as ((ev: MessageEvent) => void) | null,
    onerror: null,
    onmessageerror: null,
    postMessage(msg: { kind: string; request?: { id: number } }) {
      if (msg.kind === "build" && msg.request) {
        const id = msg.request.id;
        this.onmessage?.({
          data: { kind: "quickFar", id, data: quick },
        } as MessageEvent);
        this.onmessage?.({
          data: { kind: "near", id, data: near },
        } as MessageEvent);
        this.onmessage?.({
          data: { kind: "far", id, data: { ...far } },
        } as MessageEvent);
      }
    },
    terminate: vi.fn(),
  };
  const extPad = createStationExteriors(scene, {
    worker: true,
    workerClient: createExteriorWorkerClient({
      createWorker: () => realishWorker as unknown as Worker,
    }),
    pieces,
    ready: () => allowReady,
    fadeInMs: 600,
    glassFadeMs: 0,
  });
  for (let i = 0; i < 25; i++)
    extPad.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
  // Open pad roof while ready=false for 1 frame, then ready=true -> bay must still build and show floorSeen=true.
  extPad.setOpenRoofs(pose.id, new Set([padRoom]));
  extPad.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
  allowReady = true;
  for (let i = 0; i < 5; i++)
    extPad.update([pose], { x: 0, y: 0 }, undefined, camera, 720);
  expect(extPad.floorSeen(pose.id, padRoom)).toBe(true);
  extPad.dispose();

  // 5. Mid-fade keeps quickFar solid (visibility = 1) while stippling in near/far, including far at cam.y = 2500.
  let fadeNow = 80_000;
  const fadeSpy = vi
    .spyOn(performance, "now")
    .mockImplementation(() => fadeNow);
  try {
    const farCam = new FreeCamera("farcam", new Vector3(0, 2500, 0), scene);
    const extFade = createStationExteriors(scene, {
      worker: true,
      workerClient: createExteriorWorkerClient({
        createWorker: () => realishWorker as unknown as Worker,
      }),
      pieces,
      fadeInMs: 600,
    });
    for (let i = 0; i < 30; i++) {
      fadeNow += 16;
      extFade.update([pose], { x: 0, y: 0 }, undefined, farCam, 720);
      if (scene.getMeshByName("station-exterior:far")?.isEnabled(false)) break;
    }
    const qf = scene.getMeshByName("station-exterior:far:quick");
    const exactFar = scene.getMeshByName("station-exterior:far");
    expect(exactFar).not.toBeNull();
    // At mid-fade, quickFar remains solid (1) while exact far fades in (< 1) so no shared stipple dots punch holes.
    if (qf && !qf.isDisposed()) expect(qf.visibility).toBe(1);
    expect(exactFar!.visibility).toBeLessThan(1);
    fadeNow += 1000;
    extFade.update([pose], { x: 0, y: 0 }, undefined, farCam, 720);
    expect(exactFar!.visibility).toBe(1);
    expect(scene.getMeshByName("station-exterior:far:quick")).toBeNull();
    extFade.dispose();
  } finally {
    fadeSpy.mockRestore();
  }

  // 6. Visible near station in station-docking (assembling=false) still builds berths while another station builds.
  const fakeKit = {
    has: () => false,
    piece: () => undefined,
    ids: () => [],
    stamp: () => {},
  };
  const docking = createStationDockingView(scene, async () => fakeKit as never);
  const nearDock = {
    revision: "r1",
    stationId: "other-visible",
    plan: TUMBE_PLAN,
    pose: { x: 0, y: 100, heading: 0 },
    traffic: { taken: new Set<string>(), closed: new Set<string>() },
    ships: [],
    inside: false,
  };
  setStationBuildingCount(scene, 1);
  // First call kicks off fetchKit(); let microtask settle, then step while isStationBuilding remains true.
  docking.update(nearDock, { x: 0, y: 0 }, 1, false, "all", 0, false, false);
  return Promise.resolve().then(() => {
    for (let i = 0; i < 60; i++)
      docking.update(
        nearDock,
        { x: 0, y: 0 },
        1 + i * 0.016,
        false,
        "all",
        0,
        false,
        false,
      );
    expect(scene.getTransformNodeByName("station-berth-lamps")).not.toBeNull();
    setStationBuildingCount(scene, 0);
    docking.dispose();
  });
});

it("handles SecurityError on Worker construction without leaks, published baseRevision roof items, and shifted cargo far views", () => {
  // 1. SecurityError from new Worker on a large station in a rock does not throw or leak nodes/materials.
  const origWorker = globalThis.Worker;
  const nodesBefore = scene.transformNodes.length;
  const matsBefore = scene.materials.length;
  (globalThis as { Worker?: unknown }).Worker = class {
    constructor() {
      throw new DOMException("blocked", "SecurityError");
    }
  };
  try {
    const camera = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
    const ext = createStationExteriors(scene, { worker: true });
    const pose = {
      id: "rock-sec",
      planId: NELCYNDA_PLAN.id,
      planRevision: NELCYNDA_PLAN.revision,
      x: 0,
      y: 200,
      heading: 0,
    };
    expect(() => {
      ext.prepareEntry([pose], { x: 0, y: 0 });
      for (let i = 0; i < 3; i++)
        ext.update(
          [pose],
          { x: 0, y: 0 },
          undefined,
          camera,
          720,
          { x: 0, y: 0 },
          false,
        );
    }).not.toThrow();
    ext.dispose();
    expect(scene.transformNodes.length).toBe(nodesBefore);
    expect(scene.materials.length).toBe(matsBefore);
  } finally {
    (globalThis as { Worker?: unknown }).Worker = origWorker;
  }

  // 2. Published plan (revision >= 1_000_000) with baseRevision preserves roof items in isolated worker compile.
  const baseDoc = pinnedStationPlan(NELCYNDA_PLAN.id, NELCYNDA_PLAN.revision)!;
  const pubDoc = {
    plan: {
      ...baseDoc.plan,
      revision: 1_000_010,
      baseRevision: baseDoc.plan.revision,
    },
    furnish: baseDoc.furnish,
  };
  const compiled = compileForWorker({
    plan: pubDoc.plan,
    furnish: pubDoc.furnish,
  });
  expect(compiled).toBeDefined();
  expect(stationRoofItems(compiled!.plan).length).toBe(
    stationRoofItems(baseDoc.plan).length,
  );
  expect(stationRoofItems(compiled!.plan).length).toBeGreaterThan(0);

  // 3. Shifted cargo-room station measures far view in station-local space (matches origin 0,0,0).
  const cargoDoc = pinnedStationPlan(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
  const cargoStation = compileStation(cargoDoc.plan, cargoDoc.furnish);
  const pieces = createStationPieces();
  const quick = buildExteriorQuickFar(cargoStation);
  const { near } = buildExteriorPacked(cargoStation, pieces);
  const measureCargoFarVerts = (x: number, y: number, heading: number) => {
    const s = new Scene(engine);
    s.useRightHandedSystem = true;
    const cam = new FreeCamera("c", new Vector3(0, 200, 0), s);
    let sentQuick = false;
    const w = {
      onmessage: null as ((ev: MessageEvent) => void) | null,
      onerror: null,
      onmessageerror: null,
      postMessage(msg: { kind: string; request?: { id: number } }) {
        if (msg.kind === "build" && msg.request) {
          const id = msg.request.id;
          // Send quickFar first so root moves to (x, 0, -y) with rotation heading before near arrives.
          this.onmessage?.({
            data: { kind: "quickFar", id, data: quick },
          } as MessageEvent);
          sentQuick = true;
          setTimeout(() => {}, 0);
          (w as { deliverNear?: () => void }).deliverNear = () =>
            this.onmessage?.({
              data: { kind: "near", id, data: near },
            } as MessageEvent);
        }
      },
      terminate: vi.fn(),
    } as {
      onmessage: ((ev: MessageEvent) => void) | null;
      onerror: null;
      onmessageerror: null;
      postMessage: (msg: { kind: string; request?: { id: number } }) => void;
      terminate: ReturnType<typeof vi.fn>;
      deliverNear?: () => void;
    };
    const ext = createStationExteriors(s, {
      worker: true,
      workerClient: createExteriorWorkerClient({
        createWorker: () => w as unknown as Worker,
      }),
      pieces,
    });
    const pose = {
      id: "cargo-shifted",
      planId: KEYSTONE_PLAN.id,
      planRevision: KEYSTONE_PLAN.revision,
      x,
      y,
      heading,
    };
    ext.update([pose], { x: 0, y: 0 }, undefined, cam, 720);
    expect(sentQuick).toBe(true);
    w.deliverNear?.();
    for (let i = 0; i < 400; i++) {
      ext.update([pose], { x: 0, y: 0 }, undefined, cam, 720);
      if (s.getMeshByName("station-exterior:far")) break;
    }
    const farMesh = s.getMeshByName("station-exterior:far");
    const verts = farMesh?.getTotalVertices() ?? 0;
    ext.dispose();
    s.dispose();
    return verts;
  };
  const atOrigin = measureCargoFarVerts(0, 0, 0);
  const shifted = measureCargoFarVerts(680, 200, 0.2);
  expect(atOrigin).toBeGreaterThan(0);
  expect(shifted).toBe(atOrigin);
});

it("computes station shadows without compiling the plan, caps simultaneous uploads, and slices plan validation", () => {
  // 1. stationShadows computes shadow outlines from the raw StationPlan without triggering main-thread compileStation.
  const baseRockDoc = pinnedStationPlan(
    NELCYNDA_PLAN.id,
    NELCYNDA_PLAN.revision,
  )!;
  const freshRev = 1_000_099;
  registerStationPlanDocument({
    plan: {
      ...baseRockDoc.plan,
      revision: freshRev,
      baseRevision: baseRockDoc.plan.revision,
    },
    furnish: baseRockDoc.furnish,
  });
  const rockPose = {
    id: "rock-shadow-check",
    planId: NELCYNDA_PLAN.id,
    planRevision: freshRev,
    x: 680,
    y: 200,
    heading: 0.2,
  };
  const root = new TransformNode("station-exterior:rock-shadow-check", scene);
  const ref = { ...rockPose, stationId: rockPose.id };
  expect(prepareStationPlan(ref).next().done).toBe(false);
  const rockShadows = [...stationShadows([rockPose], () => root)];
  expect(rockShadows).toHaveLength(1);
  expect(rockShadows[0]!.outline.edges.length).toBeGreaterThan(100);
  // Still uncached on main thread: stationShadows did not call hostedStation/compileStation.
  expect(prepareStationPlan(ref).next().done).toBe(false);
  root.dispose();

  // 2. stationPlanErrorsSteps yields incrementally and matches stationPlanErrors exactly.
  const gen = stationPlanErrorsSteps(NELCYNDA_PLAN);
  let steps = 0;
  let res = gen.next();
  while (!res.done) {
    steps++;
    res = gen.next();
  }
  expect(steps).toBeGreaterThan(5);
  expect(res.value).toEqual(stationPlanErrors(NELCYNDA_PLAN));

  // 3. Two simultaneous arriving stations share a per-frame upload cap (<= 3 meshes/frame) and defer heavy init off Frame 0.
  const doc = pinnedStationPlan(NELCYNDA_PLAN.id, NELCYNDA_PLAN.revision)!;
  const compiled = compileStation(doc.plan, doc.furnish);
  const pieces = createStationPieces();
  const quick = buildExteriorQuickFar(compiled);
  const { near, far } = buildExteriorPacked(compiled, pieces);
  const camera = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
  const reqIds: number[] = [];
  let onMsg: ((ev: MessageEvent) => void) | null = null;
  const worker = {
    set onmessage(fn: ((ev: MessageEvent) => void) | null) {
      onMsg = fn;
    },
    get onmessage() {
      return onMsg;
    },
    onerror: null,
    onmessageerror: null,
    postMessage(msg: { kind: string; request?: { id: number } }) {
      if (msg.kind === "build" && msg.request) reqIds.push(msg.request.id);
    },
    terminate: vi.fn(),
  };
  const origWorker = globalThis.Worker;
  (globalThis as { Worker?: unknown }).Worker = class {
    onmessage = null;
    onerror = null;
    postMessage() {}
    terminate() {}
  };
  const ext = createStationExteriors(scene, {
    worker: true,
    workerClient: createExteriorWorkerClient({
      createWorker: () => worker as unknown as Worker,
    }),
    pieces,
    fadeInMs: 600,
  });
  try {
    const rows = [
      {
        id: "st-cap-0",
        planId: NELCYNDA_PLAN.id,
        planRevision: NELCYNDA_PLAN.revision,
        x: 680,
        y: 200,
        heading: 0.2,
      },
      {
        id: "st-cap-1",
        planId: NELCYNDA_PLAN.id,
        planRevision: NELCYNDA_PLAN.revision,
        x: 1180,
        y: 200,
        heading: 0.2,
      },
    ];
    const matsBefore = scene.materials.length;
    ext.update(
      rows,
      { x: 0, y: 0 },
      undefined,
      camera,
      720,
      { x: 0, y: 0 },
      true,
    );
    // Materials & rock are deferred off Frame 0.
    expect(scene.materials.length).toBe(matsBefore);
    expect(reqIds).toHaveLength(2);
    const deliver = (data: unknown) =>
      worker.onmessage?.({ data } as MessageEvent);
    for (const id of reqIds) {
      deliver({ kind: "quickFar", id, data: quick });
      deliver({ kind: "near", id, data: near });
      deliver({ kind: "far", id, data: { ...far } });
    }
    let maxMeshesAdded = 0;
    for (let i = 0; i < 80; i++) {
      const before = scene.meshes.length;
      ext.update(
        rows,
        { x: 0, y: 0 },
        undefined,
        camera,
        720,
        { x: 0, y: 0 },
        true,
      );
      maxMeshesAdded = Math.max(maxMeshesAdded, scene.meshes.length - before);
    }
    expect(maxMeshesAdded).toBeGreaterThan(0);
    expect(maxMeshesAdded).toBeLessThanOrEqual(3);
    expect(
      scene.meshes.filter((m) => m.name === "station-exterior:far").length,
    ).toBe(2);
  } finally {
    ext.dispose();
    (globalThis as { Worker?: unknown }).Worker = origWorker;
  }
});

it("holds readyForEntry until occupied hangar or open pad floor is built when local kit is delayed", async () => {
  const doc = pinnedStationPlan(TUMBE_PLAN.id, TUMBE_PLAN.revision)!;
  const compiled = compileStation(doc.plan, doc.furnish);
  const basePieces = createStationPieces();
  const quick = buildExteriorQuickFar(compiled);
  const { near, far } = buildExteriorPacked(compiled, basePieces);
  const berth = TUMBE_PLAN.berths.find((b) => b.id === "P1")!;
  const pose = {
    id: "dock-wait",
    planId: TUMBE_PLAN.id,
    planRevision: TUMBE_PLAN.revision,
    x: 0,
    y: 0,
    heading: 0,
  };
  for (const mode of ["hangar", "pad"] as const) {
    const s = new Scene(engine);
    s.useRightHandedSystem = true;
    const cam = new FreeCamera("cam", new Vector3(0, 200, 0), s);
    let releasePieces!: () => void;
    let onMsg: ((ev: MessageEvent) => void) | null = null;
    const reqIds: number[] = [];
    const fakeWorker = {
      set onmessage(fn: ((ev: MessageEvent) => void) | null) {
        onMsg = fn;
      },
      get onmessage() {
        return onMsg;
      },
      onerror: null,
      onmessageerror: null,
      postMessage(msg: { kind: string; request?: { id: number } }) {
        if (msg.kind === "build" && msg.request) reqIds.push(msg.request.id);
      },
      terminate: vi.fn(),
    };
    const ext = createStationExteriors(s, {
      worker: true,
      workerClient: createExteriorWorkerClient({
        createWorker: () => fakeWorker as unknown as Worker,
      }),
      pieces: async () => {
        await new Promise<void>((r) => (releasePieces = r));
        return basePieces;
      },
      fadeInMs: 600,
    });
    try {
      if (mode === "hangar")
        ext.setHangar(pose.id, {
          room: berth.hangar!,
          liftM: 12.6,
          alone: true,
          dark: true,
        });
      else ext.setOpenRoofs(pose.id, new Set([berth.room]));
      ext.prepareEntry([pose], pose, pose.id);
      await new Promise((r) => setTimeout(r, 10));
      expect(reqIds).toHaveLength(1);
      fakeWorker.onmessage?.({
        data: { kind: "quickFar", id: reqIds[0]!, data: quick },
      } as MessageEvent);
      fakeWorker.onmessage?.({
        data: { kind: "near", id: reqIds[0]!, data: near },
      } as MessageEvent);
      fakeWorker.onmessage?.({
        data: { kind: "far", id: reqIds[0]!, data: { ...far } },
      } as MessageEvent);
      ext.update([pose], pose, undefined, cam, 720, pose, false);
      // Worker finished, but local kit is still pending: entry must NOT open with empty hangar / missing bay floor.
      expect(ext.readyForEntry(0, 317)).toBe(false);
      // 4 s entry cap is preserved.
      expect(ext.readyForEntry(0, 4000)).toBe(true);
      releasePieces();
      await new Promise((r) => setTimeout(r, 10));
      ext.update([pose], pose, undefined, cam, 720, pose, false);
      expect(ext.readyForEntry(0, 997)).toBe(true);
      if (mode === "hangar") {
        expect(
          s.meshes.filter(
            (m) => m.isEnabled() && m.name.includes(berth.hangar!),
          ).length,
        ).toBeGreaterThan(0);
      } else {
        expect(ext.floorSeen(pose.id, berth.room)).toBe(true);
      }
    } finally {
      ext.dispose();
      s.dispose();
    }
  }
});

it("fails fast on worker assetError without showing a partial station and rebuilds on askAgain", async () => {
  const doc = pinnedStationPlan(TUMBE_PLAN.id, TUMBE_PLAN.revision)!;
  const compiled = compileStation(doc.plan, doc.furnish);
  const pieces = createStationPieces();
  const quick = buildExteriorQuickFar(compiled);
  const { near, far } = buildExteriorPacked(compiled, pieces);
  const cam = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
  let onMsg: ((ev: MessageEvent) => void) | null = null;
  const reqIds: number[] = [];
  const fakeWorker = {
    set onmessage(fn: ((ev: MessageEvent) => void) | null) {
      onMsg = fn;
    },
    get onmessage() {
      return onMsg;
    },
    onerror: null,
    onmessageerror: null,
    postMessage(msg: { kind: string; request?: { id: number } }) {
      if (msg.kind === "build" && msg.request) reqIds.push(msg.request.id);
    },
    terminate: vi.fn(),
  };
  const ext = createStationExteriors(scene, {
    worker: true,
    workerClient: createExteriorWorkerClient({
      createWorker: () => fakeWorker as unknown as Worker,
    }),
    pieces,
    fadeInMs: 600,
  });
  const pose = {
    id: "asset-503",
    planId: TUMBE_PLAN.id,
    planRevision: TUMBE_PLAN.revision,
    x: 0,
    y: 0,
    heading: 0,
  };
  try {
    ext.prepareEntry([pose], pose, pose.id);
    await new Promise((r) => setTimeout(r, 10));
    expect(reqIds).toHaveLength(1);
    fakeWorker.onmessage?.({
      data: { kind: "quickFar", id: reqIds[0]!, data: quick },
    } as MessageEvent);
    fakeWorker.onmessage?.({
      data: {
        kind: "assetError",
        id: reqIds[0]!,
        urls: ["/assets/station/furnish-r008/outpost.glb"],
        kit: false,
        message: "/assets/station/furnish-r008/outpost.glb: 503",
      },
    } as MessageEvent);
    // Gate unlocks immediately with no partial root even before stopLoading / 4 s.
    expect(ext.readyForEntry(0, 3999)).toBe(true);
    expect(ext.root(pose.id)).toBeUndefined();
    ext.stopLoading();
    ext.update([pose], pose, undefined, cam, 720, pose, true);
    expect(ext.root(pose.id)).toBeUndefined();
    // Recovery via askAgain() retries the worker and builds the complete station.
    ext.askAgain();
    ext.update([pose], pose, undefined, cam, 720, pose, true);
    expect(reqIds).toHaveLength(2);
    fakeWorker.onmessage?.({
      data: { kind: "near", id: reqIds[1]!, data: near },
    } as MessageEvent);
    fakeWorker.onmessage?.({
      data: { kind: "far", id: reqIds[1]!, data: { ...far } },
    } as MessageEvent);
    for (let i = 0; i < 60; i++)
      ext.update([pose], pose, undefined, cam, 720, pose, true);
    expect(ext.root(pose.id)?.isEnabled()).toBe(true);
    expect(ext.assembling(pose.id)).toBe(false);
  } finally {
    ext.dispose();
  }
});

it("unblocks cargo station entry and background prep when main pieces or furnish fail", async () => {
  const doc = pinnedStationPlan(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
  const compiled = compileStation(doc.plan, doc.furnish);
  const pieces = createStationPieces();
  const { near, far } = buildExteriorPacked(compiled, pieces);
  const pose = {
    id: "cargo-fail",
    planId: KEYSTONE_PLAN.id,
    planRevision: KEYSTONE_PLAN.revision,
    x: 0,
    y: 0,
    heading: 0,
  };
  for (const mode of ["kit503", "furnishFailed"] as const) {
    const s = new Scene(engine);
    s.useRightHandedSystem = true;
    const cam = new FreeCamera("cam", new Vector3(0, 200, 0), s);
    let onMsg: ((ev: MessageEvent) => void) | null = null;
    const reqIds: number[] = [];
    const fakeWorker = {
      set onmessage(fn: ((ev: MessageEvent) => void) | null) {
        onMsg = fn;
      },
      get onmessage() {
        return onMsg;
      },
      onerror: null,
      onmessageerror: null,
      postMessage(msg: { kind: string; request?: { id: number } }) {
        if (msg.kind === "build" && msg.request) reqIds.push(msg.request.id);
      },
      terminate: vi.fn(),
    };
    const ext = createStationExteriors(s, {
      worker: true,
      workerClient: createExteriorWorkerClient({
        createWorker: () => fakeWorker as unknown as Worker,
      }),
      pieces:
        mode === "kit503"
          ? async () => {
              throw new Error("503");
            }
          : pieces,
      ready: mode === "furnishFailed" ? () => false : undefined,
      failed: mode === "furnishFailed" ? () => true : undefined,
      fadeInMs: 600,
    });
    try {
      ext.prepareEntry([pose], pose, pose.id);
      await new Promise((r) => setTimeout(r, 10));
      fakeWorker.onmessage?.({
        data: { kind: "near", id: reqIds[0]!, data: near },
      } as MessageEvent);
      fakeWorker.onmessage?.({
        data: { kind: "far", id: reqIds[0]!, data: { ...far } },
      } as MessageEvent);
      await new Promise((r) => setTimeout(r, 10));
      ext.update([pose], pose, undefined, cam, 720, pose, false);
      expect(ext.readyForEntry(0, 3999)).toBe(true);
      expect(ext.root(pose.id)).toBeUndefined();
      ext.stopLoading();
      markSceneOpened(s);
      ext.update([pose], pose, undefined, cam, 720, pose, true);
      expect(isStationBuilding(s)).toBe(false);
      expect(backgroundPrepRemainingMs(s)).toBeGreaterThan(0);
    } finally {
      ext.dispose();
      s.dispose();
    }
  }
});

it("keeps cargo room meshes when ensureDock sets structure before worker near reply (duo)", async () => {
  const doc = pinnedStationPlan(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
  const compiled = compileStation(doc.plan, doc.furnish);
  const basePieces = createStationPieces();
  const quick = buildExteriorQuickFar(compiled);
  const { near, far } = buildExteriorPacked(compiled, basePieces);
  const berth = KEYSTONE_PLAN.berths.find((b) => b.id === "P1")!;
  for (const mode of ["hangar", "bay"] as const) {
    const s = new Scene(engine);
    s.useRightHandedSystem = true;
    const cam = new FreeCamera("cam", new Vector3(0, 200, 0), s);
    let onMsg: ((ev: MessageEvent) => void) | null = null;
    const reqs: { id: number; stationId: string }[] = [];
    const fakeWorker = {
      set onmessage(fn: ((ev: MessageEvent) => void) | null) {
        onMsg = fn;
      },
      get onmessage() {
        return onMsg;
      },
      onerror: null,
      onmessageerror: null,
      postMessage(msg: {
        kind: string;
        request?: { id: number; stationId: string };
      }) {
        if (msg.kind === "build" && msg.request)
          reqs.push({ id: msg.request.id, stationId: msg.request.stationId });
      },
      terminate: vi.fn(),
    };
    const ext = createStationExteriors(s, {
      worker: true,
      workerClient: createExteriorWorkerClient({
        createWorker: () => fakeWorker as unknown as Worker,
      }),
      pieces: async () => basePieces,
      fadeInMs: 600,
    });
    const rows = [
      {
        id: "one",
        planId: KEYSTONE_PLAN.id,
        planRevision: KEYSTONE_PLAN.revision,
        x: 0,
        y: 0,
        heading: 0,
      },
      {
        id: "two",
        planId: KEYSTONE_PLAN.id,
        planRevision: KEYSTONE_PLAN.revision,
        x: 240,
        y: 0,
        heading: 0,
      },
    ];
    // Run the covered loading slice for both stations before replying. On a busy
    // host the first station can otherwise consume the entire real-time slice.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
      if (mode === "hangar")
        ext.setHangar("one", {
          room: berth.hangar!,
          liftM: 12,
          alone: true,
          dark: true,
        });
      else ext.setOpenRoofs("one", new Set([berth.room]));
      ext.prepareEntry(rows, rows[0]!);
      await vi.advanceTimersByTimeAsync(1);
      expect(reqs.map((r) => r.stationId).sort()).toEqual(["one", "two"]);
      for (const req of reqs)
        fakeWorker.onmessage?.({
          data: { kind: "quickFar", id: req.id, data: quick },
        } as MessageEvent);
      ext.update(rows, rows[0]!, undefined, cam, 720, rows[0]!, false);
      for (const req of reqs) {
        fakeWorker.onmessage?.({
          data: { kind: "near", id: req.id, data: near },
        } as MessageEvent);
        fakeWorker.onmessage?.({
          data: { kind: "far", id: req.id, data: { ...far } },
        } as MessageEvent);
      }
      for (let i = 0; i < 6; i++)
        ext.update(rows, rows[0]!, undefined, cam, 720, rows[0]!, false);
      ext.stopLoading();
      ext.setHangar("one", undefined);
      ext.setOpenRoofs("one", new Set());
      for (let i = 0; i < 80; i++)
        ext.update(rows, rows[0]!, undefined, cam, 720, rows[0]!, true);
      const cargoCount = (id: string) =>
        (ext.root(id)?.getChildMeshes() ?? []).filter((m) =>
          m.name.startsWith("station:cargo:"),
        ).length;
      expect(cargoCount("two")).toBeGreaterThan(0);
      expect(cargoCount("one")).toBe(cargoCount("two"));
    } finally {
      ext.dispose();
      s.dispose();
      vi.useRealTimers();
    }
  }
});

it("shows station shell without rock when rock Worker throws SecurityError or stays silent after retries", () => {
  const pieces = createStationPieces();
  const pose = {
    id: "rock-fallback",
    planId: NELCYNDA_PLAN.id,
    planRevision: NELCYNDA_PLAN.revision,
    x: 0,
    y: 0,
    heading: 0,
  };
  const origWorker = globalThis.Worker;
  // 1. Persistent SecurityError from Worker constructor shows shell without blocking entry or running rock synchronously.
  try {
    (globalThis as { Worker?: unknown }).Worker = class {
      constructor() {
        throw new DOMException("Worker blocked", "SecurityError");
      }
    };
    const s = new Scene(engine);
    s.useRightHandedSystem = true;
    const cam = new FreeCamera("cam", new Vector3(0, 200, 0), s);
    const errors: unknown[] = [];
    const ext = createStationExteriors(s, {
      worker: true,
      pieces,
      fadeInMs: 600,
      onError: (e) => errors.push(e),
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      ext.prepareEntry([pose], pose, pose.id);
      vi.runAllTimers();
      ext.update([pose], pose, undefined, cam, 720, pose, false);
      expect(errors).toHaveLength(0);
      expect(ext.readyForEntry(0, 2500)).toBe(true);
      expect(ext.root(pose.id)?.isEnabled()).toBe(true);
      expect(s.getMeshByName("station-exterior:shell")?.isEnabled()).toBe(true);
      expect(s.getMeshByName("station-exterior:rock")).toBeNull();
    } finally {
      vi.useRealTimers();
      ext.dispose();
      s.dispose();
    }
  } finally {
    (globalThis as { Worker?: unknown }).Worker = origWorker;
  }

  // 2. Silent rock worker restarts at most MAX_ROCK_WORKER_RETRIES times, then shows shell without blocking or syncing rock.
  let now = 1000;
  const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => now);
  let rockCreated = 0;
  const rockTerminate = vi.fn();
  try {
    (globalThis as { Worker?: unknown }).Worker = class {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      constructor() {
        rockCreated++;
      }
      postMessage() {}
      terminate = rockTerminate;
    };
    const s = new Scene(engine);
    s.useRightHandedSystem = true;
    const cam = new FreeCamera("cam", new Vector3(0, 200, 0), s);
    const ext = createStationExteriors(s, {
      worker: false,
      pieces,
    });
    try {
      ext.update([pose], pose, undefined, cam, 720, pose, true);
      expect(rockCreated).toBe(1);
      // Stall 1 and stall 2 restart a fresh rock worker (MAX_ROCK_WORKER_RETRIES = 2).
      for (let retry = 1; retry <= MAX_ROCK_WORKER_RETRIES; retry++) {
        now += ROCK_WORKER_STALL_TIMEOUT_MS + 100;
        ext.update([pose], pose, undefined, cam, 720, pose, true);
        expect(rockCreated).toBe(retry + 1);
        expect(rockTerminate).toHaveBeenCalledTimes(retry);
      }
      // Next stall exhausts retries: terminates worker, does not create another, marks rock unavailable without freezing.
      now += ROCK_WORKER_STALL_TIMEOUT_MS + 100;
      ext.update([pose], pose, undefined, cam, 720, pose, true);
      expect(rockCreated).toBe(MAX_ROCK_WORKER_RETRIES + 1);
      expect(rockTerminate).toHaveBeenCalledTimes(MAX_ROCK_WORKER_RETRIES + 1);
      expect(ext.root(pose.id)?.isEnabled()).toBe(true);
      expect(s.getMeshByName("station-exterior:rock")).toBeNull();
      expect(isStationBuilding(s)).toBe(false);
    } finally {
      ext.dispose();
      s.dispose();
    }
  } finally {
    nowSpy.mockRestore();
    (globalThis as { Worker?: unknown }).Worker = origWorker;
  }
});

it("never ends a slow but living rock or exterior worker over 40s+ and pauses silence clock while tab is hidden or idle", () => {
  expect(ROCK_WORKER_STALL_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
  expect(WORKER_STALL_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
  let now = 1_000;
  const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => now);
  const origWorker = globalThis.Worker;
  const origDocument = globalThis.document;
  let hidden = false;
  const listeners = new Set<() => void>();
  const setHidden = (next: boolean) => {
    hidden = next;
    for (const fn of listeners) fn();
  };
  (globalThis as { document?: unknown }).document = {
    get hidden() {
      return hidden;
    },
    addEventListener(type: string, fn: () => void) {
      if (type === "visibilitychange") listeners.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      if (type === "visibilitychange") listeners.delete(fn);
    },
  };
  try {
    // 1. Slow but living rock worker running 90 s (well past 40 s and 60 s silence limit) with periodic heartbeats.
    const rockTerminate = vi.fn();
    let rockWorkerInstance:
      | {
          onmessage: ((ev: MessageEvent) => void) | null;
          postMessage: (m: { id: number }) => void;
          ids: number[];
        }
      | undefined;
    (globalThis as { Worker?: unknown }).Worker = class {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      ids: number[] = [];
      constructor() {
        rockWorkerInstance = this;
      }
      postMessage(m: { id: number }) {
        this.ids.push(m.id);
      }
      terminate = rockTerminate;
    };
    const rockBuilder = createRockBuilder();
    const rockDone = vi.fn();
    try {
      rockBuilder.build(
        { kind: "whole", body: {} as never, step: 1 },
        () => 0,
        rockDone,
      );
      const rockId = rockWorkerInstance!.ids[0]!;
      // 90 s total with a sign of life every 5 s -> never terminated.
      for (let step = 0; step < 18; step++) {
        now += 5_000;
        rockBuilder.checkStalls();
        rockWorkerInstance!.onmessage?.({
          data: { id: rockId, alive: true },
        } as MessageEvent);
      }
      expect(rockTerminate).not.toHaveBeenCalled();
      expect(rockBuilder.unavailable).toBe(false);
      // Hidden tab for 120 s (2x silence limit) does not advance silence clock.
      setHidden(true);
      now += 120_000;
      rockBuilder.checkStalls();
      expect(rockTerminate).not.toHaveBeenCalled();
      setHidden(false);
      now += 30_000;
      rockBuilder.checkStalls();
      expect(rockTerminate).not.toHaveBeenCalled();
      // Worker completes cleanly and idle queue never times out.
      rockWorkerInstance!.onmessage?.({
        data: { id: rockId, rocks: [undefined], ms: 90_000 },
      } as MessageEvent);
      expect(rockDone).toHaveBeenCalledOnce();
      now += 180_000;
      rockBuilder.checkStalls();
      expect(rockTerminate).not.toHaveBeenCalled();
    } finally {
      rockBuilder.dispose();
    }

    // 2. Slow but living exterior worker running 90 s with periodic progress heartbeats + hidden tab pause.
    const extTerminate = vi.fn();
    const extIds: number[] = [];
    const extWorker = {
      onmessage: null as ((ev: MessageEvent) => void) | null,
      onerror: null as ((ev: ErrorEvent) => void) | null,
      onmessageerror: null as (() => void) | null,
      postMessage(m: { kind: string; request?: { id: number } }) {
        if (m.kind === "build" && m.request) extIds.push(m.request.id);
      },
      terminate: extTerminate,
    };
    const extClient = createExteriorWorkerClient({
      createWorker: () => extWorker as unknown as Worker,
    });
    const onError = vi.fn();
    const onFar = vi.fn();
    try {
      extClient.start(
        {
          stationId: "slow-living",
          planId: TUMBE_PLAN.id,
          planRevision: TUMBE_PLAN.revision,
          plan: TUMBE_PLAN,
          roofFields: [],
          roofBatteries: [],
          roofItems: [],
        },
        {
          onQuickFar: vi.fn(),
          onNear: vi.fn(),
          onFar,
          onError,
        },
      );
      const id = extIds[0]!;
      for (let step = 0; step < 18; step++) {
        now += 5_000;
        extClient.checkStalls(now);
        extWorker.onmessage?.({
          data: { kind: "progress", id },
        } as MessageEvent);
      }
      expect(extTerminate).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
      expect(extClient.available).toBe(true);
      // Hidden tab for 120 s pauses silence clock.
      setHidden(true);
      now += 120_000;
      extClient.checkStalls(now);
      expect(extTerminate).not.toHaveBeenCalled();
      setHidden(false);
      now += 30_000;
      extClient.checkStalls(now);
      expect(extTerminate).not.toHaveBeenCalled();
      // Final reply finishes job; idle queue for 180 s never triggers stall.
      extWorker.onmessage?.({
        data: { kind: "far", id, data: {} },
      } as MessageEvent);
      expect(onFar).toHaveBeenCalledOnce();
      now += 180_000;
      extClient.checkStalls(now);
      expect(extTerminate).not.toHaveBeenCalled();
      expect(extClient.available).toBe(true);
    } finally {
      extClient.dispose();
    }
    expect(listeners.size).toBe(0);
  } finally {
    nowSpy.mockRestore();
    (globalThis as { Worker?: unknown }).Worker = origWorker;
    (globalThis as { document?: unknown }).document = origDocument;
  }
});

it("handles absent Worker API, async script-load errors, messageerror, malformed replies, and persistent rock OOM without hiding the station", () => {
  const rockPose = {
    id: "rock-fail-modes",
    planId: NELCYNDA_PLAN.id,
    planRevision: NELCYNDA_PLAN.revision,
    x: 0,
    y: 0,
    heading: 0,
  };
  const origWorker = globalThis.Worker;
  const origDocument = globalThis.document;
  try {
    // 1. No Worker API at all (both without and with document): builds station shell without running sync rock job.
    (globalThis as { Worker?: unknown }).Worker = undefined;
    for (const hasDocument of [false, true]) {
      (globalThis as { document?: unknown }).document = hasDocument
        ? {
            hidden: false,
            addEventListener() {},
            removeEventListener() {},
          }
        : undefined;
      const e = new NullEngine();
      const s = new Scene(e);
      const cam = new FreeCamera("c", new Vector3(0, 200, 0), s);
      const ext = createStationExteriors(s, {
        worker: true,
        fadeInMs: 600,
      });
      try {
        ext.prepareEntry([rockPose], rockPose);
        for (let i = 0; i < 400; i++) {
          ext.update([rockPose], rockPose, undefined, cam, 720);
          if (ext.readyForEntry(0, 100) && ext.root(rockPose.id)) break;
        }
        ext.stopLoading();
        ext.update([rockPose], rockPose, undefined, cam, 720);
        expect(ext.readyForEntry(0, 100)).toBe(true);
        expect(ext.root(rockPose.id)?.isEnabled()).toBe(true);
        expect(s.getMeshByName("station-exterior:rock")).toBeNull();
      } finally {
        ext.dispose();
        s.dispose();
        e.dispose();
      }
    }

    // 2. Exterior worker async script-load error: retries once, then marks unavailable on 2nd load failure and builds on main thread.
    let extLoadCreations = 0;
    const extLoadWorkers: {
      onerror: ((ev: ErrorEvent) => void) | null;
      onmessage: ((ev: MessageEvent) => void) | null;
      onmessageerror: (() => void) | null;
      terminate: ReturnType<typeof vi.fn>;
      postMessage: ReturnType<typeof vi.fn>;
    }[] = [];
    const extLoadClient = createExteriorWorkerClient({
      createWorker: () => {
        extLoadCreations++;
        const w = {
          onerror: null as ((ev: ErrorEvent) => void) | null,
          onmessage: null as ((ev: MessageEvent) => void) | null,
          onmessageerror: null as (() => void) | null,
          terminate: vi.fn(),
          postMessage: vi.fn(),
        };
        extLoadWorkers.push(w);
        return w as unknown as Worker;
      },
    });
    const loadErrCb = vi.fn();
    try {
      extLoadClient.start(
        {
          stationId: "load-err",
          planId: TUMBE_PLAN.id,
          planRevision: TUMBE_PLAN.revision,
          plan: TUMBE_PLAN,
          roofFields: [],
          roofBatteries: [],
          roofItems: [],
        },
        {
          onQuickFar: vi.fn(),
          onNear: vi.fn(),
          onFar: vi.fn(),
          onError: loadErrCb,
        },
      );
      expect(extLoadCreations).toBe(1);
      // 1st load error retries once without failing the build yet.
      extLoadWorkers[0]!.onerror?.({ message: "404 worker" } as ErrorEvent);
      expect(extLoadCreations).toBe(2);
      expect(extLoadClient.available).toBe(true);
      expect(loadErrCb).not.toHaveBeenCalled();
      // 2nd load error marks unavailable for the session and triggers main-thread fallback.
      extLoadWorkers[1]!.onerror?.({ message: "404 worker" } as ErrorEvent);
      expect(extLoadClient.available).toBe(false);
      expect(loadErrCb).toHaveBeenCalledOnce();
    } finally {
      extLoadClient.dispose();
    }

    // 3. Exterior worker messageerror and malformed/wrong replies fall back cleanly without uncaught throws.
    for (const badPayload of [
      "messageerror",
      null,
      { id: 1, kind: "bogus" },
      { id: 1, kind: "near", data: {} },
    ]) {
      const w = {
        onerror: null as ((ev: ErrorEvent) => void) | null,
        onmessage: null as ((ev: MessageEvent) => void) | null,
        onmessageerror: null as (() => void) | null,
        terminate: vi.fn(),
        postMessage: vi.fn(),
      };
      const client = createExteriorWorkerClient({
        createWorker: () => w as unknown as Worker,
      });
      const onError = vi.fn();
      try {
        client.start(
          {
            stationId: "bad-reply",
            planId: TUMBE_PLAN.id,
            planRevision: TUMBE_PLAN.revision,
            plan: TUMBE_PLAN,
            roofFields: [],
            roofBatteries: [],
            roofItems: [],
          },
          {
            onQuickFar: vi.fn(),
            onNear: vi.fn(),
            onFar: vi.fn(),
            onError,
          },
        );
        if (badPayload === "messageerror") w.onmessageerror?.();
        else w.onmessage?.({ data: badPayload } as MessageEvent);
        expect(client.available).toBe(false);
        expect(onError).toHaveBeenCalledOnce();
        expect(w.terminate).toHaveBeenCalledOnce();
      } finally {
        client.dispose();
      }
    }

    // 4. Rock worker async script-load error, messageerror, malformed reply, and persistent OOM on a station:
    // retries boundedly then gives up cleanly, keeping station shell visible without its rock.
    for (const mode of [
      "loadError",
      "messageerror",
      "malformed",
      "oom",
    ] as const) {
      let rockSpawns = 0;
      const pendingRockWorkers: {
        onmessage: ((ev: MessageEvent) => void) | null;
        onerror: ((ev: ErrorEvent) => void) | null;
        onmessageerror: (() => void) | null;
        ids: number[];
      }[] = [];
      (globalThis as { Worker?: unknown }).Worker = class {
        onmessage: ((ev: MessageEvent) => void) | null = null;
        onerror: ((ev: ErrorEvent) => void) | null = null;
        onmessageerror: (() => void) | null = null;
        ids: number[] = [];
        terminate = vi.fn();
        constructor() {
          rockSpawns++;
          pendingRockWorkers.push(this);
        }
        postMessage(m: { id: number }) {
          this.ids.push(m.id);
        }
      };
      const flushRocks = () => {
        for (let guard = 0; guard < 12; guard++) {
          const w = pendingRockWorkers.shift();
          if (!w) break;
          if (mode === "loadError")
            w.onerror?.({ message: "blocked" } as ErrorEvent);
          else if (mode === "messageerror") w.onmessageerror?.();
          else if (mode === "malformed")
            w.onmessage?.({ data: { id: w.ids[0] ?? 1 } } as MessageEvent);
          else
            for (const id of w.ids)
              w.onmessage?.({
                data: { id, error: "RangeError: out of memory" },
              } as MessageEvent);
        }
      };
      const e = new NullEngine();
      const s = new Scene(e);
      const cam = new FreeCamera("c", new Vector3(0, 200, 0), s);
      const ext = createStationExteriors(s, { fadeInMs: 600 });
      try {
        ext.prepareEntry([rockPose], rockPose);
        for (let i = 0; i < 400; i++) {
          flushRocks();
          ext.update([rockPose], rockPose, undefined, cam, 720);
          if (ext.readyForEntry(0, 100) && ext.root(rockPose.id)) break;
        }
        ext.stopLoading();
        for (let i = 0; i < 400; i++) {
          flushRocks();
          ext.update([rockPose], rockPose, undefined, cam, 720);
          if (
            ext.root(rockPose.id)?.isEnabled() &&
            !ext.assembling(rockPose.id)
          )
            break;
        }
        expect(rockSpawns).toBeGreaterThanOrEqual(2);
        expect(ext.root(rockPose.id)?.isEnabled()).toBe(true);
        expect(s.getMeshByName("station-exterior:rock")).toBeNull();
      } finally {
        ext.dispose();
        s.dispose();
        e.dispose();
      }
    }
  } finally {
    (globalThis as { Worker?: unknown }).Worker = origWorker;
    (globalThis as { document?: unknown }).document = origDocument;
  }
});

it("emits progress heartbeats per downloaded stream chunk so a 65s slow GLB download is never killed as silent", async () => {
  let now = 0;
  const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => now);
  const origSelf = (globalThis as { self?: unknown }).self;
  const origPostMessage = (globalThis as { postMessage?: unknown }).postMessage;
  const origFetch = globalThis.fetch;

  // Build a minimal valid GLB containing empty nodes padded so it splits cleanly into >=65 chunks.
  const jsonText = `{"asset":{"version":"2.0"},"nodes":[]${" ".repeat(300)}}`;
  const jsonBytes = new TextEncoder().encode(jsonText);
  const padLen = (4 - (jsonBytes.byteLength % 4)) % 4;
  const chunkLen = jsonBytes.byteLength + padLen;
  const totalLen = 12 + 8 + chunkLen;
  const glb = new Uint8Array(totalLen);
  const view = new DataView(glb.buffer);
  view.setUint32(0, 0x46546c67, true); // glTF
  view.setUint32(4, 2, true); // version 2
  view.setUint32(8, totalLen, true);
  view.setUint32(12, chunkLen, true);
  view.setUint32(16, 0x4e4f534a, true); // JSON
  glb.set(jsonBytes, 20);
  glb.fill(0x20, 20 + jsonBytes.byteLength);

  let dead = false;
  let progressCount = 0;
  let workerPromise: Promise<void> | undefined;
  const workerStub = {
    onmessage: null as ((ev: MessageEvent) => void) | null,
    onerror: null as ((ev: ErrorEvent) => void) | null,
    onmessageerror: null as (() => void) | null,
    terminate() {
      dead = true;
    },
    postMessage(data: unknown) {
      const handler = (
        globalThis as { onmessage?: (ev: MessageEvent) => Promise<void> }
      ).onmessage;
      workerPromise = handler?.({ data } as MessageEvent);
    },
  };
  const client = createExteriorWorkerClient({
    createWorker: () => workerStub as unknown as Worker,
  });
  try {
    (globalThis as { self?: unknown }).self = globalThis;
    (globalThis as { postMessage?: unknown }).postMessage = (msg: {
      kind?: string;
    }) => {
      if (dead) return;
      if (msg.kind === "progress") progressCount++;
      workerStub.onmessage?.({ data: msg } as MessageEvent);
    };
    let chunksSent = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.endsWith("/hull.glb")) return new Response(glb);
      let pos = 0;
      const step = Math.max(1, Math.floor(glb.byteLength / 65));
      return new Response(
        new ReadableStream<Uint8Array>({
          async pull(controller) {
            await Promise.resolve();
            if (dead || pos >= glb.byteLength) {
              controller.close();
              return;
            }
            now += 1_000;
            chunksSent++;
            const next = Math.min(pos + step, glb.byteLength);
            controller.enqueue(glb.subarray(pos, next));
            pos = next;
            client.checkStalls(now);
          },
        }),
      );
    }) as typeof fetch;

    await import("./exterior-worker");
    const onNear = vi.fn();
    const onFar = vi.fn();
    const onError = vi.fn();
    client.start(
      {
        stationId: "slow-stream",
        planId: TUMBE_PLAN.id,
        planRevision: TUMBE_PLAN.revision,
        plan: TUMBE_PLAN,
        roofFields: [],
        roofBatteries: [],
        roofItems: [],
      },
      {
        onQuickFar: vi.fn(),
        onNear,
        onFar,
        onError,
      },
    );
    await workerPromise;
    expect(chunksSent).toBeGreaterThanOrEqual(65);
    expect(now).toBeGreaterThanOrEqual(65_000);
    expect(dead).toBe(false);
    expect(client.available).toBe(true);
    expect(progressCount).toBeGreaterThanOrEqual(65);
    // The synthetic empty GLB parses cleanly after all 65 chunks and reaches kit lookup without timing out.
    expect(onError.mock.calls.flat().join(" ")).not.toContain("timed out");
    expect(onError.mock.calls.flat().join(" ")).not.toContain("GLB");
  } finally {
    client.dispose();
    nowSpy.mockRestore();
    (globalThis as { self?: unknown }).self = origSelf;
    (globalThis as { postMessage?: unknown }).postMessage = origPostMessage;
    globalThis.fetch = origFetch;
  }
});
