import { readFileSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import legacyWayfarer from "@sidereal/content/wayfarer-prefab.v1.json";
import { readShipPrefab } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { createRenderDiagnostics } from "./diagnostics";
import { createCabinVisibility } from "./cabin-visibility";
import { createVesselLifecycle } from "./vessel-lifecycle";
import { createEvaReturn } from "./eva-return";
import {
  createSessionResourceTracker,
  enableSceneSessionTracking,
  getSceneSessionTracker,
  notifySceneViewTransition,
  readSceneResourceCounts,
  readSessionTrackingQuery,
  RESOURCE_COUNT_KEYS,
  runRepeatedViewSwitchProbe,
  sanitizeSessionResourceSnapshot,
} from "./session-resources";
import { fleetAsset } from "./prefab-ship/fleet-test-assets";
import { createWayfarerLiveView } from "./prefab-ship/wayfarer-live-view";

vi.mock("./prefab-ship/wayfarer-authored-study", async (original) => {
  const actual =
    await original<typeof import("./prefab-ship/wayfarer-authored-study")>();
  return {
    ...actual,
    loadAuthoredStudy: vi.fn(
      async (
        ...[scene, pieces, instances, , , , options]: Parameters<
          typeof actual.loadAuthoredStudy
        >
      ) => {
        const regions = new Set(options?.batchRegions?.values());
        const meshes = [...regions].map((region) => {
          const mesh = new Mesh(region, scene);
          const material = new PBRMaterial(region, scene);
          material.emissiveColor = Color3.FromHexString("#2288cc");
          mesh.material = material;
          mesh.metadata = {
            authoredStudy: { receiverRegion: region, placementRanges: [] },
          };
          return mesh;
        });
        let disposed = false;
        return {
          meshes,
          report: {
            pieces: pieces.length,
            instances: instances.length,
            importedPrimitives: 0,
            uniqueTriangles: 0,
            placedTriangles: 0,
            batches: meshes.length,
            vertexBufferBytes: 0,
            ownedImportedTextures: 0,
            materialPolicy: [],
            placementRanges: [],
            presentationOnly: true,
          },
          dispose() {
            for (const mesh of meshes) mesh.dispose(false, true);
            disposed = true;
          },
          get disposed() {
            return disposed;
          },
        };
      },
    ),
  };
});

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("session resource tracking is opt-in, attaches no per-frame observer by default, and supports query opt-in", () => {
  expect(readSessionTrackingQuery("")).toBe(false);
  expect(readSessionTrackingQuery("?foo=1")).toBe(false);
  expect(readSessionTrackingQuery("?renderSessionTrack=0")).toBe(false);
  expect(readSessionTrackingQuery("?renderSessionTrack=1")).toBe(true);
  expect(readSessionTrackingQuery("?foo=1&renderSessionTrack=true")).toBe(true);

  const engine = new NullEngine();
  const scene = new Scene(engine);
  cleanups.push(
    () => engine.dispose(),
    () => scene.dispose(),
  );

  const beforeObservers = scene.onAfterRenderObservable.observers.length;
  const diagnostics = createRenderDiagnostics(scene, { querySearch: "" });
  cleanups.push(() => diagnostics.dispose());

  // Off by default: no session tracker, no extra render observers, no-op notifications.
  expect(getSceneSessionTracker(scene)).toBeUndefined();
  expect(diagnostics.sessionResources()).toBeUndefined();
  expect(notifySceneViewTransition(scene, "view:deck")).toBeUndefined();
  expect(scene.onAfterRenderObservable.observers.length).toBe(beforeObservers);

  diagnostics.read(true);
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(diagnostics.read(true)?.sessionResources).toBeUndefined();
  diagnostics.read(false);

  // Opt-in via query string on a second scene attaches zero per-frame observers by default.
  const scene2 = new Scene(engine);
  cleanups.push(() => scene2.dispose());
  const baseline2 = scene2.onAfterRenderObservable.observers.length;
  const diag2 = createRenderDiagnostics(scene2, {
    querySearch: "?renderSessionTrack=1",
  });
  cleanups.push(() => diag2.dispose());
  expect(getSceneSessionTracker(scene2)?.enabled).toBe(true);
  expect(scene2.onAfterRenderObservable.observers.length).toBe(baseline2);
  expect(diag2.sessionResources()?.enabled).toBe(true);

  // Runtime opt-in via enableSceneSessionTracking is picked up automatically by diagnostics.
  const externalTracker = enableSceneSessionTracking(scene);
  cleanups.push(() => externalTracker.dispose());
  expect(diagnostics.sessionResources()?.enabled).toBe(true);
  const transition = notifySceneViewTransition(scene, "view:flight");
  expect(transition?.to).toBe("view:flight");
  expect(diagnostics.sessionResources()?.transitionCount).toBe(1);
});

test("tracks real Babylon resource counts, deltas, peaks, and bounded long-session history", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  cleanups.push(
    () => engine.dispose(),
    () => scene.dispose(),
  );

  let now = 0;
  const tracker = createSessionResourceTracker(scene, {
    maxHistory: 5,
    maxViews: 4,
    now: () => now,
  });
  cleanups.push(() => tracker.dispose());

  const initial = readSceneResourceCounts(scene);
  expect(tracker.snapshot().baseline).toEqual(initial);
  expect(tracker.snapshot().deltaFromBaseline.meshes).toBe(0);

  // Allocate transient meshes, materials, light, shadow map and observer, then free them.
  now = 100;
  const transientMesh = new Mesh("transient", scene);
  const transientMat = new StandardMaterial("transient-mat", scene);
  transientMesh.material = transientMat;
  const light = new DirectionalLight("temp-light", Vector3.Down(), scene);
  const shadow = new ShadowGenerator(16, light);
  const obs = scene.onBeforeRenderObservable.add(() => {});

  const spike = tracker.recordTransition("view:deck")!;
  expect(spike.deltaFromPrevious.meshes).toBe(1);
  expect(spike.deltaFromPrevious.materials).toBe(1);
  expect(spike.deltaFromPrevious.lights).toBe(1);
  expect(spike.deltaFromPrevious.shadowMaps).toBe(1);
  expect(spike.deltaFromPrevious.renderObservers).toBe(1);

  // Dispose everything and switch back: deltas return to 0 while peaks retain the spike!
  now = 200;
  scene.onBeforeRenderObservable.remove(obs);
  shadow.dispose();
  light.dispose();
  transientMesh.dispose(false, true);

  const afterFree = tracker.recordTransition("view:flight")!;
  expect(afterFree.deltaFromBaseline.meshes).toBe(0);
  expect(afterFree.deltaFromBaseline.materials).toBe(0);
  expect(afterFree.deltaFromBaseline.lights).toBe(0);
  expect(afterFree.deltaFromBaseline.shadowMaps).toBe(0);
  expect(afterFree.deltaFromBaseline.renderObservers).toBe(0);

  const snapAfterFree = tracker.snapshot();
  expect(snapAfterFree.peakDeltaFromBaseline.meshes).toBe(1);
  expect(snapAfterFree.peakDeltaFromBaseline.materials).toBe(1);
  expect(snapAfterFree.peakDeltaFromBaseline.lights).toBe(1);
  expect(snapAfterFree.peakDeltaFromBaseline.shadowMaps).toBe(1);
  expect(snapAfterFree.peakDeltaFromBaseline.renderObservers).toBe(1);

  // Long-session stress: 250 transitions stay strictly bounded in memory.
  for (let i = 0; i < 250; i++) {
    now += 10;
    tracker.recordTransition(`view:${i % 10}`);
  }
  const longSnap = tracker.snapshot();
  expect(longSnap.transitionCount).toBe(252);
  expect(longSnap.recentTransitions).toHaveLength(5);
  expect(longSnap.droppedTransitions).toBe(247);
  expect(Object.keys(longSnap.views).length).toBeLessThanOrEqual(4);
  expect(longSnap.recentTransitions[0]!.seq).toBe(248);
  expect(longSnap.recentTransitions[4]!.seq).toBe(252);

  // Sanitizer whitelists fields and strips private extras.
  const sanitized = sanitizeSessionResourceSnapshot({
    ...longSnap,
    privateAccountId: "secret-user-123",
  } as never);
  expect(JSON.stringify(sanitized)).not.toContain("secret-user-123");
});

test("optional periodic sampleIntervalMs throttles onAfterRenderObservable and cleans up on dispose", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  cleanups.push(
    () => engine.dispose(),
    () => scene.dispose(),
  );

  let now = 0;
  const baselineObservers = scene.onAfterRenderObservable.observers.length;
  const tracker = createSessionResourceTracker(scene, {
    sampleIntervalMs: 500,
    now: () => now,
  });
  expect(scene.onAfterRenderObservable.observers.length).toBe(
    baselineObservers + 1,
  );
  expect(tracker.snapshot().sampleCount).toBe(1);

  // Sub-interval renders do not resample.
  now = 250;
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(tracker.snapshot().sampleCount).toBe(1);

  // Crossing the interval takes one sample.
  now = 500;
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(tracker.snapshot().sampleCount).toBe(2);

  tracker.dispose();
  expect(
    scene.onAfterRenderObservable.observers.filter(
      (o) => !o._willBeUnregistered,
    ).length,
  ).toBe(baselineObservers);
});

test("repeated view-switch memory harness: real Wayfarer live view deck <-> flight and cabin visibility stay flat over 40 cycles", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  cleanups.push(
    () => engine.dispose(),
    () => scene.dispose(),
  );

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith("/assets/ship-components/fleet/"))
        return fleetAsset(url);
      const data = readFileSync(
        new URL(
          `../../../assets/runtime/${url.replace("/assets/", "")}`,
          import.meta.url,
        ),
      );
      return {
        ok: true,
        arrayBuffer: async () => Uint8Array.from(data).buffer,
      };
    }),
  );

  const view = await createWayfarerLiveView(
    scene,
    readShipPrefab(legacyWayfarer),
    {
      catalog: defaultPrefabComponentCatalog(),
      view: "deck",
    },
  );
  cleanups.push(() => view.dispose());

  const actor = new TransformNode("actor", scene);
  const cabinMesh = new Mesh("GEO-deck-floor", scene);
  const cabinVisibility = createCabinVisibility(
    [cabinMesh],
    actor,
    [],
    new Set(),
  );

  const diagnostics = createRenderDiagnostics(scene, {
    sessionTracking: { maxHistory: 32 },
  });
  cleanups.push(() => diagnostics.dispose());

  const report = await runRepeatedViewSwitchProbe(
    scene,
    [
      {
        view: "view:flight",
        apply: () => {
          view.setView("flight");
          cabinVisibility.update(false, []);
        },
      },
      {
        view: "view:deck",
        apply: () => {
          view.setView("deck");
          cabinVisibility.update(true, []);
        },
      },
    ],
    {
      warmupCycles: 2,
      measuredCycles: 40,
      afterTransition: () => {
        scene.onAfterRenderObservable.notifyObservers(scene);
      },
    },
  );

  expect(
    report.passed,
    JSON.stringify({ leaks: report.leaks, viewLeaks: report.viewLeaks }),
  ).toBe(true);
  expect(report.leaks).toEqual({});
  expect(report.viewLeaks).toEqual({});
  for (const key of RESOURCE_COUNT_KEYS) {
    expect(report.snapshot.deltaFromBaseline[key], key).toBe(0);
  }
  expect(report.snapshot.views["view:deck"]?.visits).toBe(40);
  expect(report.snapshot.views["view:flight"]?.visits).toBe(40);
  expect(report.snapshot.recentTransitions.length).toBeLessThanOrEqual(32);
  expect(report.snapshot.droppedTransitions).toBeGreaterThan(0);
});

test("repeated vessel lifecycle + EVA return + diagnostics toggle cycles have zero resource leaks", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  cleanups.push(
    () => engine.dispose(),
    () => scene.dispose(),
  );

  const diagnostics = createRenderDiagnostics(scene, {
    sessionTracking: true,
  });
  cleanups.push(() => diagnostics.dispose());

  const evaReturn = createEvaReturn<{
    root: TransformNode;
    dispose(): void;
  }>();
  cleanups.push(() => evaReturn.clear());

  let activeVessel: { root: TransformNode; dispose(): void } | undefined;
  const lifecycle = createVesselLifecycle<
    { id: string },
    { root: TransformNode; dispose(): void }
  >({
    initialKey: "",
    clear: () => {
      activeVessel?.dispose();
      activeVessel = undefined;
    },
    prepare: ({ id }) => {
      const root = new TransformNode(`vessel-${id}`, scene);
      const hull = new Mesh(`hull-${id}`, scene);
      const mat = new StandardMaterial(`mat-${id}`, scene);
      hull.material = mat;
      hull.parent = root;
      return {
        cancel: () => {
          hull.dispose(false, true);
          root.dispose();
        },
        ready: Promise.resolve({
          root,
          dispose: () => {
            hull.dispose(false, true);
            root.dispose();
          },
        }),
      };
    },
    install: (value) => {
      activeVessel = value;
    },
    discard: (value) => value.dispose(),
  });
  cleanups.push(() => lifecycle.dispose());

  let stepIndex = 0;
  const report = await runRepeatedViewSwitchProbe(
    scene,
    [
      {
        view: "vessel:mounted",
        apply: async () => {
          await lifecycle.replace(`ship-${stepIndex++}`, {
            id: String(stepIndex),
          });
          diagnostics.read(true);
          scene.onAfterRenderObservable.notifyObservers(scene);
        },
      },
      {
        view: "vessel:unmounted",
        apply: async () => {
          await lifecycle.replace("outside");
          diagnostics.read(false);
          scene.onAfterRenderObservable.notifyObservers(scene);
        },
      },
    ],
    {
      warmupCycles: 2,
      measuredCycles: 25,
    },
  );

  expect(
    report.passed,
    JSON.stringify({ leaks: report.leaks, viewLeaks: report.viewLeaks }),
  ).toBe(true);
  expect(report.snapshot.deltaFromBaseline.meshes).toBe(0);
  expect(report.snapshot.deltaFromBaseline.materials).toBe(0);
  expect(report.snapshot.deltaFromBaseline.transformNodes).toBe(0);
  expect(report.snapshot.deltaFromBaseline.renderObservers).toBe(0);
  // Peaks captured the mounted vessel's allocations even though steady state returned to 0.
  expect(report.snapshot.peakDeltaFromBaseline.meshes).toBeGreaterThanOrEqual(
    1,
  );
  expect(
    report.snapshot.peakDeltaFromBaseline.materials,
  ).toBeGreaterThanOrEqual(1);
});

test("repeated view-switch probe reliably catches an intentional per-switch resource leak", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  cleanups.push(
    () => engine.dispose(),
    () => scene.dispose(),
  );

  const leaked: Mesh[] = [];
  const leakedObservers: Array<
    ReturnType<typeof scene.onBeforeRenderObservable.add>
  > = [];
  cleanups.push(() => {
    for (const obs of leakedObservers)
      scene.onBeforeRenderObservable.remove(obs);
    for (const mesh of leaked) mesh.dispose(false, true);
  });

  const report = await runRepeatedViewSwitchProbe(
    scene,
    [
      {
        view: "view:flight",
        apply: () => {},
      },
      {
        view: "view:deck",
        apply: () => {
          const mesh = new Mesh(`leak-${leaked.length}`, scene);
          mesh.material = new StandardMaterial(
            `leak-mat-${leaked.length}`,
            scene,
          );
          leaked.push(mesh);
          leakedObservers.push(scene.onBeforeRenderObservable.add(() => {}));
        },
      },
    ],
    {
      warmupCycles: 1,
      measuredCycles: 10,
    },
  );

  expect(report.passed).toBe(false);
  expect(report.leaks.meshes).toBe(10);
  expect(report.leaks.materials).toBe(10);
  expect(report.leaks.renderObservers).toBe(10);
  expect(report.viewLeaks["view:deck"]?.meshes).toBe(9);
  expect(report.viewLeaks["view:flight"]?.meshes).toBe(9);
});

test("adjacent cabin-visibility hook records view transitions automatically only when opt-in tracking is enabled", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  cleanups.push(
    () => engine.dispose(),
    () => scene.dispose(),
  );

  const actor = new TransformNode("actor", scene);
  const deckMesh = new Mesh("GEO-deck-floor", scene);
  const cabin = createCabinVisibility([deckMesh], actor, [], new Set());

  const diagnostics = createRenderDiagnostics(scene, { querySearch: "" });
  cleanups.push(() => diagnostics.dispose());

  // Disabled: toggling cabin visibility does not start tracking or record transitions.
  cabin.update(false, []);
  cabin.update(true, []);
  expect(diagnostics.sessionResources()).toBeUndefined();

  // Opt in at runtime: subsequent cabin visibility flips are recorded automatically.
  diagnostics.enableSessionTracking();
  cabin.update(false, []);
  cabin.update(true, []);
  cabin.update(false, []);

  const snap = diagnostics.sessionResources()!;
  expect(snap.enabled).toBe(true);
  expect(snap.transitionCount).toBe(3);
  expect(snap.recentTransitions.map((t) => t.to)).toEqual([
    "cabin:hidden",
    "cabin:visible",
    "cabin:hidden",
  ]);
  expect(snap.views["cabin:hidden"]?.visits).toBe(2);
  expect(snap.views["cabin:visible"]?.visits).toBe(1);
});
