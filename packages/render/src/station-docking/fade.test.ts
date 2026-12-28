import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAppearFades, shareOf } from "../appear-fade";
import { createPracticeBuoys } from "../practice-buoys";
import { createStationKit, readStationKitFile } from "../station-kit/kit-file";
import { createStationDockingView, type StationDockingState } from "./index";

const file = readFileSync(
    new URL(
      "../../../../assets/runtime/station/kit-r001/docks.glb",
      import.meta.url,
    ),
  ),
  kit = createStationKit(
    readStationKitFile(
      file.buffer.slice(
        file.byteOffset,
        file.byteOffset + file.byteLength,
      ) as ArrayBuffer,
    ),
  ),
  now: StationDockingState = {
    ...{ revision: "quiet", stationId: "k", plan: KEYSTONE_PLAN },
    pose: { x: 30, y: -20, heading: 0.4 },
    traffic: { taken: new Set(), closed: new Set() },
    ...{ ships: [], inside: false },
  },
  origin = { x: 0, y: 0 };
let engine: NullEngine,
  scene: Scene,
  fades: ReturnType<typeof createAppearFades>,
  ms: number;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  fades = createAppearFades(scene);
  // Here no texture is ever loaded.
  for (const kind of [AbstractMesh, Mesh])
    vi.spyOn(kind.prototype, "isReady").mockReturnValue(true);
  ms = 0;
  fades.settle();
  // The first picture is long over.
  for (; ms < 2000; ms += 100) fades.step(ms);
});
afterEach(() => {
  vi.restoreAllMocks();
  scene.dispose();
  engine.dispose();
});
const named = (name: string) => scene.getTransformNodeByName(name)!,
  shown = (name: string) => {
    named(name).computeWorldMatrix(true);
    return shareOf(named(name));
  };

it("lets the docks of a station come and go dot by dot, all at once", async () => {
  let files = (_: typeof kit) => {};
  const view = createStationDockingView(
      scene,
      () => new Promise((done) => (files = done)),
    ),
    step = (state: StationDockingState | undefined, times = 1) => {
      for (; times > 0; times--) {
        view.update(state, origin, ms / 1000);
        fades.step((ms += 100));
      }
    };
  step(now, 5);
  // Its lamps do not hang there alone while the berths are loading.
  expect(shown("station-docking")).toBe(0);
  files(kit);
  await new Promise((done) => setTimeout(done));
  await vi.waitUntil(() => {
    step(now);
    return shown("station-docking") > 0;
  }, 20_000);
  expect(shown("station-docking")).toBeLessThan(0.5);
  step(now, 6);
  expect([shown("station-docking"), fades.count]).toEqual([1, 0]);

  // It is no longer told of: nothing of it can be aimed at, and it goes where it stood.
  step(undefined, 2);
  expect(view.outsideTargets()).toEqual([]);
  const left = shown("station-docking");
  expect(left).toBeGreaterThan(0.4);
  expect(left).toBeLessThan(0.9);
  view.update(undefined, { x: 10, y: 0 }, ms / 1000);
  expect(named("station-docking").position.x).toBe(20);

  // It comes back: the same docks turn round.
  const root = named("station-docking");
  step(now, 6);
  expect(named("station-docking")).toBe(root);
  expect(shown("station-docking")).toBe(1);
  expect(view.outsideTargets().length).toBeGreaterThan(0);

  step(undefined, 7);
  expect(scene.meshes).toHaveLength(0);
  view.dispose();
});

it("takes the docks away at once behind the walls of a jump", async () => {
  const view = createStationDockingView(scene, () => Promise.resolve(kit));
  view.update(now, origin, 0);
  fades.settle();
  view.update(undefined, origin, 0);
  expect(scene.meshes).toHaveLength(0);
  view.dispose();
});

it("lets the buoys of a practice flight come and go dot by dot", async () => {
  const buoys = createPracticeBuoys(scene, () => Promise.resolve(kit)),
    step = (wanted: boolean, times: number) => {
      for (; times > 0; times--) {
        buoys.update(wanted, origin);
        fades.step((ms += 100));
      }
    };
  buoys.update(true, origin);
  await new Promise((done) => setTimeout(done));
  step(true, 2);
  expect(shown("practice-buoys")).toBeGreaterThan(0);
  expect(shown("practice-buoys")).toBeLessThan(0.6);
  step(true, 6);
  expect(shown("practice-buoys")).toBe(1);
  step(false, 2);
  expect(shown("practice-buoys")).toBeLessThan(0.9);
  // Said again while they go: they turn round.
  step(true, 6);
  expect(shown("practice-buoys")).toBe(1);
  step(false, 8);
  expect(scene.meshes).toHaveLength(0);
  expect(buoys.update(false, origin)).toBe(false);
  buoys.dispose();
});

it("waits for each new crane program in a separate picture before fading the dock in", async () => {
  const view = createStationDockingView(scene, async () => undefined);
  let frame = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  view.update(now, origin, 0);
  const built: number[] = [];
  for (const name of ["track", "portal", "lamp"]) {
    const mesh = CreateBox(name, {}, scene);
    mesh.parent = named("station-docking");
    let ready = false;
    mesh.isReady = () => {
      if (!ready) {
        built.push(frame);
        engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
        ready = true;
      }
      return true;
    };
  }
  await vi.waitUntil(() => {
    frame++;
    fades.step((ms += 16));
    return shown("station-docking") > 0;
  }, 10_000);
  expect(built).toHaveLength(3);
  expect(new Set(built).size).toBe(3);
  expect(frame).toBeGreaterThan(built[2]!);
  view.dispose();
});
