import { shaderBudget } from "../shader-budget";
import { remainingExterior } from "./compact-exterior";
import { createFlightMotion } from "../flight-motion";
import { afterEach, describe, expect, it, test, vi } from "vitest";
import { readFileSync } from "node:fs";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabExteriorAssetIdForDocument } from "@sidereal/sim/ship-exterior";
import { createLegacyPrefabShipView as createPrefabShipView } from "./ship-view";
import { prefabNozzleLayout } from "./exhaust";
import {
  createRemoteShipExteriors,
  loadRemoteExteriorPrototype,
  resolvePublishedExterior,
  type RemoteShipSnapshot,
} from "./remote-exteriors";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";

// This suite qualifies the retained historical batching/proxy path; native template
// admission and lifecycle are covered separately by authored-template-view.test.ts.
vi.mock("./ship-view", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ship-view")>();
  return { ...actual, createPrefabShipView: actual.createLegacyPrefabShipView };
});

const engines: NullEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function headless() {
  // No GLBs in unit tests: kit pieces warn, components draw procedural stand-ins.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false })),
  );
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const stub: object = new Proxy(() => stub, {
    get: (_t, key) =>
      key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : stub,
    apply: () => stub,
  });
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      constructor(
        public width: number,
        public height: number,
      ) {}
      getContext() {
        return stub;
      }
    },
  );
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  return scene;
}

/** Minimal accepted store: rows plus a fixed pose per ship. */
function fakeStore(
  ships: {
    id: string;
    x: number;
    y: number;
    exterior?: string;
    name?: string;
  }[],
) {
  const listeners = new Set<() => void>();
  let snapshot: RemoteShipSnapshot;
  const set = (rows: typeof ships) => {
    snapshot = {
      epoch: 1,
      shipMotion: rows.map((s) => ({ shipId: s.id })),
      shipDescription: rows.map((s) => ({
        shipId: s.id,
        publishedExteriorAssetId: s.exterior ?? "prefab:fed.s.wren",
        appearanceRevision: BigInt(
          prefabById(s.exterior?.replace("prefab:", "") ?? "fed.s.wren")
            ?.revision ?? 1,
        ),
        displayName: s.name,
      })),
    };
    for (const l of [...listeners]) l();
  };
  let poses = new Map(ships.map((s) => [s.id, s]));
  set(ships);
  return {
    getSnapshot: () => snapshot,
    subscribeTable: (_t: string, l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    sampleShip: (id: string) => {
      const p = poses.get(id);
      return p ? { x: p.x, y: p.y, heading: 0.5 } : undefined;
    },
    replace(rows: typeof ships) {
      poses = new Map(rows.map((s) => [s.id, s]));
      set(rows);
    },
    nextEpoch() {
      snapshot = {
        epoch: snapshot.epoch + 1,
        shipMotion: [],
        shipDescription: [],
      };
      for (const l of [...listeners]) l();
    },
    motionOnly(rows: typeof ships) {
      poses = new Map(rows.map((s) => [s.id, s]));
      snapshot = {
        ...snapshot,
        shipMotion: rows.map((s) => ({ shipId: s.id })),
      };
      for (const l of [...listeners]) l();
    },
  };
}

test("the accepted own exterior is warm while suppressed and reveals without another load", async () => {
  const scene = headless();
  const store = fakeStore([{ id: "home", x: 0, y: 0 }]);
  let local: string | undefined = "home";
  const load = vi.fn(
    (s: Scene, r: Parameters<typeof loadRemoteExteriorPrototype>[1]) =>
      loadRemoteExteriorPrototype(s, r, { standinComponents: true }),
  );
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => local,
    load,
  });
  await remote.warmLocal();
  expect(load).toHaveBeenCalledTimes(1);
  expect(remote.count).toBe(0);
  const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now());
  remote.prepareLanded();
  const formation = scene.getTransformNodeByName(
    "remote-ship-home:full:formation",
  )!;
  expect(formation.isEnabled(false)).toBe(false);
  expect(
    scene
      .getTransformNodeByName("remote-ship-home:full:close")!
      .isEnabled(false),
  ).toBe(true);
  const check = vi.spyOn(formation.getChildMeshes()[0]!, "isReady");
  // The work stops after 8 ms in each frame. With the clock held, one frame is enough for all of it.
  scene.onAfterRenderObservable.notifyObservers(scene);
  await new Promise((turn) => setTimeout(turn));
  clock.mockRestore();
  expect(check).toHaveBeenCalledWith(true);
  local = undefined;
  const camera = new FreeCamera("camera", new Vector3(0, 60, 0), scene);
  remote.update({ x: 0, y: 0 }, 0, camera, 1000);
  expect(remote.diagnostics().ships[0].loaded).toBe(true);
  expect(load).toHaveBeenCalledTimes(1);
  local = "home";
  remote.update({ x: 0, y: 0 }, 1, camera, 1000);
  local = undefined;
  remote.update({ x: 0, y: 0 }, 2, camera, 1000);
  expect(remote.diagnostics().ships[0].loaded).toBe(true);
  expect(load).toHaveBeenCalledTimes(1);
  remote.dispose();
  scene.dispose();
  scene.getEngine().dispose();
});

test("cold own-ship warming includes delayed native doors and retains the exact public consumer across long aboard visits", async () => {
  const scene = headless();
  const store = fakeStore([
    { id: "home", x: 0, y: 0, exterior: "prefab:fed.m.heron-fleet" },
  ]);
  let local: string | undefined = "home";
  let complete!: () => void;
  const gate = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const resolver = vi.fn(async (piece: { file: string }) => {
    if (piece.file.includes("personnel")) await gate;
    return new Uint8Array(
      readFileSync(
        new URL(
          `../../../../assets/runtime/wayfarer-access/r003/${piece.file}`,
          import.meta.url,
        ),
      ),
    );
  });
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => local,
    warmShipId: () => "home",
    accessResolver: resolver,
    load: (s, r) =>
      loadRemoteExteriorPrototype(s, r, {
        standinComponents: true,
        accessResolver: resolver,
      }),
  });
  let finished = false;
  const warming = remote.warmLocal().then(() => {
    finished = true;
  });
  await vi.waitFor(() =>
    expect(remote.diagnostics().warm?.accessPending).toBe(true),
  );
  expect(finished).toBe(false);
  const full = scene.getTransformNodeByName("remote-ship-home:full")!;
  const root = scene.getTransformNodeByName("remote-ship-home")!;
  const proxy = scene.getTransformNodeByName("remote-ship-home:proxy")!;
  expect(root.isEnabled()).toBe(false);
  complete();
  await warming;
  const access = scene.getTransformNodeByName("remote-ship-home:access")!;
  expect(remote.diagnostics().warm?.accessPending).toBe(false);
  const calls = resolver.mock.calls.length;
  const camera = new FreeCamera("camera", new Vector3(0, 20, 0), scene);
  const logic = new Map([
    ["home", { doors: new Map([["cargo-outer", true]]), panels: new Map() }],
  ]);
  for (const aboard of [false, true, false]) {
    local = aboard ? "home" : undefined;
    for (let frame = 0; frame < 3; frame++) {
      remote.update(
        { x: 0, y: 0 },
        (aboard ? 30_000 : 40_000) + frame,
        camera,
        1000,
        undefined,
        0,
        logic,
      );
      expect(proxy.isEnabled()).toBe(false);
      expect(root.isEnabled()).toBe(!aboard);
      expect(full.isEnabled()).toBe(!aboard);
      expect(scene.getTransformNodeByName("remote-ship-home:access")).toBe(
        access,
      );
    }
  }
  expect(resolver).toHaveBeenCalledTimes(calls);
  store.replace([]);
  expect(root.isDisposed()).toBe(true);
  expect(access.isDisposed()).toBe(true);
  remote.dispose();
});

test("public projection revocation cancels own door warming without waiting for delayed source bytes", async () => {
  const scene = headless();
  const store = fakeStore([
    { id: "home", x: 0, y: 0, exterior: "prefab:fed.m.heron-fleet" },
  ]);
  let complete!: () => void;
  const gate = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const resolver = async (piece: { file: string }) => {
    if (piece.file.includes("personnel")) await gate;
    return new Uint8Array(
      readFileSync(
        new URL(
          `../../../../assets/runtime/wayfarer-access/r003/${piece.file}`,
          import.meta.url,
        ),
      ),
    );
  };
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => "home",
    warmShipId: () => "home",
    accessResolver: resolver,
    load: (s, r) =>
      loadRemoteExteriorPrototype(s, r, {
        standinComponents: true,
        accessResolver: resolver,
      }),
  });
  const warming = remote.warmLocal();
  await vi.waitFor(() =>
    expect(remote.diagnostics().warm?.accessPending).toBe(true),
  );
  store.replace([]);
  await warming;
  expect(scene.getTransformNodeByName("remote-ship-home")).toBeNull();
  complete();
  remote.dispose();
});

test("says that every ship goes while they can still be drawn", () => {
  const scene = headless();
  const store = fakeStore([{ id: "home", x: 0, y: 0 }]);
  const seen: boolean[] = [];
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => undefined,
    onLeave: () => seen.push(!!scene.getNodeByName("remote-ship-home")),
  });
  store.replace([{ id: "home", x: 1, y: 0 }]);
  expect(seen).toEqual([]);
  store.nextEpoch();
  store.nextEpoch(); // Nothing is left to go.
  expect(seen).toEqual([true]);
  expect(scene.getNodeByName("remote-ship-home")).toBeNull();
  remote.dispose();
});

test("row revocation and pin replacement release consumers of a delayed shared prototype", async () => {
  const scene = headless();
  const row = { id: "home", x: 0, y: 0 };
  const store = fakeStore([row]);
  let complete!: () => void;
  const gate = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => "home",
    warmShipId: () => "home",
    load: async (s, r) => {
      await gate;
      return loadRemoteExteriorPrototype(s, r, { standinComponents: true });
    },
  });
  const first = remote.warmLocal();
  store.replace([{ ...row, exterior: "prefab:fed.m.heron-fleet" }]);
  await first;
  const replacement = remote.warmLocal();
  store.replace([]);
  await replacement;
  expect(remote.count).toBe(0);
  complete();
  await remote.settled();
  expect(scene.getTransformNodeByName("remote-ship-home")).toBeNull();
  remote.dispose();
});

test("a detailed exterior takes a later turn and respects retry backoff", async () => {
  const scene = headless();
  const store = fakeStore([{ id: "ship", x: 0, y: 0 }]);
  const ensureFull = vi.fn(async () => true);
  let canStart = false;
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => undefined,
    stagePrototypes: true,
    load: async (s, r) => ({
      ...(await loadRemoteExteriorPrototype(s, r, { standinComponents: true })),
      ensureFull,
      fullReady: () => false,
      canStartFull: () => canStart,
    }),
  });
  const here = { x: 0, y: 0 };
  remote.prepareNearest(here, Infinity);
  await remote.settled();
  const camera = new FreeCamera("camera", new Vector3(0, 20, 0), scene);
  camera.getViewMatrix(true);
  remote.update(here, 0, camera, 1000);
  remote.prepareNearest(here, Infinity);
  canStart = true;
  remote.update(here, 10, camera, 1000);
  expect(ensureFull).not.toHaveBeenCalled();
  remote.prepareNearest(here, Infinity);
  expect(ensureFull).toHaveBeenCalledTimes(1);
  remote.dispose();
});

test("staged public exteriors start nearest first and discard obsolete demand", () => {
  const scene = headless();
  const far = { id: "far", x: 0, y: 0, exterior: "prefab:fed.m.heron-fleet" };
  const near = { id: "near", x: 90, y: 0 };
  const same = { id: "same", x: 85, y: 0 };
  const store = fakeStore([far, near, same]);
  const started: string[] = [];
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => undefined,
    stagePrototypes: true,
    load: (_scene, design) => {
      started.push(design.doc.id);
      return new Promise(() => {});
    },
  });
  const here = { x: 100, y: 0 };
  remote.prepareNearest(here, performance.now() - 1);
  expect(started).toEqual([]);
  remote.prepareNearest(here, Infinity);
  expect(started).toEqual(["fed.s.wren"]);
  store.replace([near, same]);
  remote.prepareNearest(here, Infinity);
  expect(started).toEqual(["fed.s.wren"]);
  store.replace([near, same, far]);
  remote.prepareNearest(here, Infinity);
  expect(started).toEqual(["fed.s.wren", "fed.m.heron-fleet"]);
  remote.dispose();
});

describe("remote prefab exteriors (other ships never render interiors)", () => {
  it("skips appearance resolution on hot poses but applies membership, pin and local-ship changes immediately", async () => {
    const scene = headless();
    const rows = [
      { id: "a", x: 0, y: 0 },
      { id: "b", x: 20, y: 0 },
    ];
    const store = fakeStore(rows);
    let local: string | undefined;
    const resolve = vi.fn(resolvePublishedExterior);
    const remote = createRemoteShipExteriors(scene, store, {
      localShipId: () => local,
      resolve,
      load: (s, r) =>
        loadRemoteExteriorPrototype(s, r, { standinComponents: true }),
    });
    await remote.settled();
    resolve.mockClear();
    for (let i = 0; i < 50; i++)
      store.motionOnly(rows.map((r) => ({ ...r, x: r.x + i })));
    expect(resolve).not.toHaveBeenCalled();
    store.motionOnly([rows[0]]);
    expect(remote.diagnostics().ships.map((s) => s.shipId)).toEqual(["a"]);
    store.motionOnly(rows);
    expect(remote.diagnostics().ships.map((s) => s.shipId)).toEqual(["a", "b"]);
    local = "a";
    const camera = new FreeCamera("camera", new Vector3(0, 60, 0), scene);
    remote.update({ x: 0, y: 0 }, 0, camera, 1000);
    expect(remote.diagnostics().ships.map((s) => s.shipId)).toEqual(["b"]);
    store.replace([{ ...rows[1], exterior: "unpublished" }]);
    expect(remote.diagnostics().ships[0].loaded).toBe(false);
    store.motionOnly([]);
    expect(remote.count).toBe(0);
    remote.dispose();
  });
  it("cancels late detail after cooldown and applies current accepted doors before re-promotion", async () => {
    const scene = headless();
    const store = fakeStore([
      { id: "fleet", x: 0, y: 0, exterior: "prefab:fed.m.heron-fleet" },
    ]);
    let complete!: () => void;
    const gate = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const resolver = async (piece: { file: string }) => {
      if (piece.file.includes("personnel")) await gate;
      return new Uint8Array(
        readFileSync(
          new URL(
            `../../../../assets/runtime/wayfarer-access/r003/${piece.file}`,
            import.meta.url,
          ),
        ),
      );
    };
    const remote = createRemoteShipExteriors(scene, store, {
      localShipId: () => undefined,
      accessResolver: resolver,
      load: (s, r) =>
        loadRemoteExteriorPrototype(s, r, {
          standinComponents: true,
          accessResolver: resolver,
        }),
    });
    await remote.settled();
    const camera = new FreeCamera("camera", new Vector3(0, 20, 0), scene);
    remote.update({ x: 0, y: 0 }, 0, camera, 1000);
    expect(remote.diagnostics().ships[0].accessPending).toBe(true);
    await vi.waitFor(() =>
      expect(
        scene.getTransformNodeByName("access-door:cargo-outer"),
      ).not.toBeNull(),
    );
    const pendingRoot = scene.getTransformNodeByName(
      "remote-ship-fleet:access",
    )!;
    const obsoleteLeaf = scene.getTransformNodeByName(
      "access-door:cargo-outer:left",
    )!;
    camera.position.y = 4000;
    camera.getViewMatrix(true);
    remote.update({ x: 0, y: 0 }, 6000, camera, 1000);
    const full = scene.getTransformNodeByName("remote-ship-fleet:full")!;
    expect(full.getChildMeshes()).toHaveLength(0);
    expect(pendingRoot.isDisposed()).toBe(true);
    expect(obsoleteLeaf.isDisposed()).toBe(true);
    complete();
    // A disposed request parent prevents late native parts from being assembled.
    await Promise.resolve();
    expect(full.getChildMeshes()).toHaveLength(0);
    camera.position.y = 20;
    camera.getViewMatrix(true);
    remote.update({ x: 0, y: 0 }, 6010, camera, 1000);
    await vi.waitFor(() =>
      expect(remote.diagnostics().ships[0].accessPending).toBe(false),
    );
    remote.update(
      { x: 0, y: 0 },
      6010,
      camera,
      1000,
      undefined,
      100,
      new Map([
        [
          "fleet",
          { doors: new Map([["personnel-outer", true]]), panels: new Map() },
        ],
      ]),
    );
    expect(full.isEnabled()).toBe(true);
    const leaf = scene.getTransformNodeByName(
      "access-door:personnel-outer:leaf",
    )!;
    expect(Math.abs(leaf.position.x)).toBeGreaterThan(1);
    store.motionOnly([]);
    expect(remote.count).toBe(0);
    expect(leaf.isDisposed()).toBe(true);
    remote.dispose();
  });
  it("shows a safe proxy after native access failure and retries after backoff", async () => {
    const scene = headless();
    const doc = prefabById("fed.s.petrel-fleet")!;
    const store = {
      getSnapshot: () => ({
        epoch: 1,
        shipMotion: [{ shipId: "fleet" }],
        shipDescription: [
          {
            shipId: "fleet",
            publishedExteriorAssetId: `prefab:${doc.id}`,
            appearanceRevision: 1n,
          },
        ],
      }),
      subscribeTable: () => () => {},
      sampleShip: () => ({ x: 0, y: 0, heading: 0 }),
    };
    let now = 10_000,
      available = false;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const resolver = vi.fn(async (piece: { file: string }) => {
      if (!available) throw Error("temporary byte fetch failure");
      return new Uint8Array(
        readFileSync(
          new URL(
            `../../../../assets/runtime/wayfarer-access/r003/${piece.file}`,
            import.meta.url,
          ),
        ),
      );
    });
    const error = vi.fn();
    const remote = createRemoteShipExteriors(scene, store, {
      localShipId: () => undefined,
      accessResolver: resolver,
      onError: error,
      load: (s, r) =>
        loadRemoteExteriorPrototype(s, r, {
          standinComponents: true,
          accessResolver: resolver,
        }),
    });
    await remote.settled();
    const camera = new FreeCamera("camera", new Vector3(0, 20, 0), scene);
    remote.update({ x: 0, y: 0 }, 0, camera, 1000);
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    remote.update({ x: 0, y: 0 }, 1, camera, 1000);
    expect(remote.diagnostics().ships[0]).toMatchObject({
      accessPending: false,
      accessUnavailable: true,
    });
    expect(
      scene.getTransformNodeByName("remote-ship-fleet:full")!.isEnabled(),
    ).toBe(false);
    expect(
      scene.getTransformNodeByName("remote-ship-fleet:proxy")!.isEnabled(),
    ).toBe(true);
    const attempts = resolver.mock.calls.length;
    now += 999;
    remote.update({ x: 0, y: 0 }, 16, camera, 1000);
    expect(resolver).toHaveBeenCalledTimes(attempts);
    available = true;
    now++;
    remote.update({ x: 0, y: 0 }, 32, camera, 1000);
    await vi.waitFor(() =>
      expect(remote.diagnostics().ships[0]).toMatchObject({
        accessPending: false,
        accessUnavailable: false,
      }),
    );
    expect(resolver.mock.calls.length).toBeGreaterThan(attempts);
    remote.update({ x: 0, y: 0 }, 48, camera, 1000);
    expect(
      scene.getTransformNodeByName("remote-ship-fleet:full")!.isEnabled(),
    ).toBe(true);
    remote.dispose();
  });
  it("keeps the engine plumes when another pilot fits a technology 2 radiator (#2092)", () => {
    const wren = prefabById("fed.s.wren")!;
    const asset = prefabExteriorAssetIdForDocument(wren, {
      ...wren,
      mounts: wren.mounts.map((mount) =>
        mount.id === "rad-b"
          ? { ...mount, component: "radiator.t2.md" }
          : mount,
      ),
    });
    const { doc, catalog } = resolvePublishedExterior(
      asset,
      BigInt(wren.revision),
    )!;
    expect(doc.mounts.some((m) => m.component === "radiator.t2.md")).toBe(true);
    expect(prefabNozzleLayout(doc, catalog)).toEqual(
      prefabNozzleLayout(wren, defaultPrefabComponentCatalog()),
    );
  });

  it("resolves a published prefab exterior to the bundled developer prefab only", () => {
    const wren = prefabById("fed.s.wren")!;
    expect(
      resolvePublishedExterior("prefab:fed.s.wren", BigInt(wren.revision)),
    ).toMatchObject({
      key: `prefab:fed.s.wren@r${wren.revision}`,
      exact: true,
    });
    // A legacy live pin draws the current bundled revision, flagged inexact.
    expect(resolvePublishedExterior("prefab:fed.s.wren", 1n)?.exact).toBe(
      false,
    );
    expect(
      resolvePublishedExterior("prefab:fed.l.bastion", 6n)?.doc.mounts,
    ).toHaveLength(prefabById("fed.l.bastion")!.mounts.length + 1);
    expect(resolvePublishedExterior("unpublished", 0n)).toBeUndefined();
    expect(resolvePublishedExterior("prefab:no.such.ship", 1n)).toBeUndefined();
    expect(
      resolvePublishedExterior("prefab:fed.s.petrel-fleet", 2n),
    ).toBeUndefined();
    expect(
      resolvePublishedExterior("prefab:fed.s.petrel-fleet", 1n)?.exact,
    ).toBe(true);
  });

  it("builds the exterior prototype with no deck geometry, furniture, lights or labels", async () => {
    const scene = headless();
    const wren = prefabById("fed.s.wren")!;
    const deck = await createPrefabShipView(scene, wren, {
      catalog: defaultPrefabComponentCatalog(),
      view: "deck",
      standinComponents: true,
    });
    const deckTriangles = deck.metrics().triangles;
    const lightsBefore = scene.lights.length;
    deck.dispose();
    const lightsAfterDeck = scene.lights.length;
    const prototype = await loadRemoteExteriorPrototype(
      scene,
      resolvePublishedExterior("prefab:fed.s.wren", BigInt(wren.revision))!,
      { standinComponents: true },
    );
    expect(lightsBefore).toBeGreaterThan(0); // the deck view has room lights
    expect(scene.lights.filter((l) => l instanceof PointLight)).toHaveLength(
      lightsAfterDeck,
    );
    const names = prototype.sources.map((m) => m.name);
    expect(names.length).toBeGreaterThan(0);
    for (const forbidden of [
      ":batch:deck",
      "object-fill",
      "object-frame",
      "light-pools",
      "contact-shadows",
      ":label:",
      ":plumes:",
    ])
      expect(
        names.some((n) => n.includes(forbidden)),
        forbidden,
      ).toBe(false);
    // Exterior hull and proxy both exist; the proxy is far cheaper than the exterior.
    expect(prototype.metrics.exteriorTriangles).toBeGreaterThan(0);
    expect(prototype.metrics.exteriorTriangles).toBeLessThan(deckTriangles);
    expect(prototype.metrics.proxyTriangles).toBeGreaterThan(0);
    expect(prototype.metrics.proxyTriangles).toBeLessThan(
      prototype.metrics.exteriorTriangles / 4,
    );
    expect(prototype.radius).toBeGreaterThan(3);
    expect(prototype.radius).toBeLessThan(20);
    prototype.dispose();
  });

  it("represents every perceived ship, shares one prototype per hull and picks LOD by size", async () => {
    const scene = headless();
    const camera = new FreeCamera("camera", new Vector3(0, 60, 0), scene);
    camera.fov = 0.8;
    const store = fakeStore([
      { id: "local", x: 0, y: 0 },
      { id: "near", x: 20, y: 0 },
      { id: "far", x: 380, y: 0 },
      { id: "odd", x: 40, y: 0, exterior: "unpublished" },
    ]);
    const remote = createRemoteShipExteriors(scene, store, {
      localShipId: () => "local",
      load: (s, r) =>
        loadRemoteExteriorPrototype(s, r, { standinComponents: true }),
    });
    await remote.settled();
    remote.update({ x: 0, y: 0 }, 0, camera, 1000);
    await vi.waitFor(() =>
      expect(
        remote.diagnostics().ships.find((s) => s.shipId === "near")!
          .accessPending,
      ).toBe(false),
    );
    remote.update({ x: 0, y: 0 }, 0, camera, 1000);
    const d = remote.diagnostics();
    // The own ship is never drawn as a remote exterior; every other perceived ship is.
    expect(d.ships.map((s) => s.shipId)).toEqual(["far", "near", "odd"]);
    expect(d.prototypes).toHaveLength(1);
    const tier = (id: string) => d.ships.find((s) => s.shipId === id)!.tier;
    expect(tier("near")).toBe("exterior");
    expect(tier("far")).not.toBe("exterior");
    expect(tier("odd")).toBe("marker");
    // Instances of the same hull share the prototype's GPU geometry.
    const instances = scene.meshes.filter(
      (m): m is InstancedMesh =>
        m instanceof InstancedMesh && m.name.startsWith("remote-ship-near--"),
    );
    expect(instances.length).toBeGreaterThan(0);
    const sources = new Set(remote.sourceMeshes());
    expect(instances.every((m) => sources.has(m.sourceMesh))).toBe(true);
    // Poses follow the store relative to the camera origin; nothing is written back.
    const near = scene.getTransformNodeByName("remote-ship-near")!;
    expect(near.position.x).toBeCloseTo(20);
    expect(near.rotation.y).toBeCloseTo(0.5);
    // Legacy Wren gets its own outer leaves without any interior leaf geometry.
    const outerDoors = near
      .getChildMeshes()
      .filter(
        (m): m is Mesh =>
          m instanceof Mesh && m.name.startsWith("prefab-doors:"),
      );
    expect(outerDoors.length).toBeGreaterThan(0);
    const matrices = () =>
      // A pocketed door has no active instances. Babylon retains the last
      // matrices on its disabled meshes, even with thinInstanceCount zero.
      outerDoors
        .filter((m) => m.isEnabled(false))
        .map((m) =>
          m.thinInstanceGetWorldMatrices().flatMap((matrix) => [...matrix.m]),
        );
    const closed = matrices();
    remote.update(
      { x: 0, y: 0 },
      1016,
      camera,
      1000,
      undefined,
      100,
      new Map([
        ["near", { doors: new Map([["airlock", true]]), panels: new Map() }],
      ]),
    );
    expect(closed.length).toBeGreaterThan(0);
    expect(matrices()).toEqual([]);
    remote.update({ x: 0, y: 0 }, 2016, camera, 1000);
    expect(matrices()).toEqual(closed);
    // Remote plumes: the server's coarse throttle per blueprint mount lights that jet only.
    const wren = prefabById("fed.s.wren")!;
    const jet = prefabNozzleLayout(wren, defaultPrefabComponentCatalog())[0];
    expect(jet).toBeDefined();
    remote.update(
      { x: 0, y: 0 },
      16,
      camera,
      1000,
      new Map([
        ["near", new Map([[jet.id, 1]])],
        ["odd", new Map([[jet.id, 1]])],
      ]),
    );
    const lit = (id: string) =>
      remote.diagnostics().ships.find((s) => s.shipId === id)!.litJets;
    expect(lit("near")).toBe(1);
    expect(lit("far")).toBe(0);
    expect(lit("odd")).toBe(0); // unpublished hull: marker only, no guessed nozzles
    // The flame dies away, it does not vanish.
    for (const at of [32, 1032])
      remote.update({ x: 0, y: 0 }, at, camera, 1000, new Map());
    expect(lit("near")).toBe(0);
    // A row leaving the view removes the ship at once.
    store.replace([
      { id: "local", x: 0, y: 0 },
      { id: "near", x: 20, y: 0 },
    ]);
    expect(remote.diagnostics().ships.map((s) => s.shipId)).toEqual(["near"]);
    expect(scene.getTransformNodeByName("remote-ship-far")).toBeNull();
    remote.dispose();
  });

  it("draws 100 ships: none dropped, full detail within the budget", async () => {
    const scene = headless();
    const camera = new FreeCamera("camera", new Vector3(0, 40, 0), scene);
    const rows = [{ id: "local", x: 0, y: 0 }];
    for (let i = 0; i < 100; i++)
      rows.push({
        id: `s${i}`,
        x: (i % 10) * 25 - 120,
        y: Math.floor(i / 10) * 25 - 120,
      });
    const remote = createRemoteShipExteriors(scene, fakeStore(rows), {
      localShipId: () => "local",
      fullDetailBudget: 8,
      load: (s, r) =>
        loadRemoteExteriorPrototype(s, r, { standinComponents: true }),
    });
    await remote.settled();
    remote.update({ x: 0, y: 0 }, 0, camera, 1000);
    const ships = remote.diagnostics().ships;
    expect(ships).toHaveLength(100);
    expect(ships.every((s) => s.enabled)).toBe(true);
    expect(
      ships.filter((s) => s.tier === "exterior").length,
    ).toBeLessThanOrEqual(8);
    const allocated = () =>
      ships.filter(
        (s) =>
          scene
            .getTransformNodeByName(`remote-ship-${s.shipId}:full`)!
            .getChildMeshes().length > 0,
      );
    expect(allocated().length).toBeLessThanOrEqual(8);
    // Rapid traversal cannot accumulate hidden full-detail ships during cooldown.
    for (let i = 1; i <= 8; i++) {
      camera.position.x = (i % 4) * 100 - 120;
      camera.position.z = Math.floor(i / 4) * 100 - 120;
      camera.getViewMatrix(true);
      remote.update({ x: 0, y: 0 }, i * 16, camera, 1000);
      expect(allocated().length).toBeLessThanOrEqual(8);
      expect(remote.diagnostics().ships).toHaveLength(100);
    }
    // All remain represented when zooming out; obsolete detail is released
    // after cooldown, rather than accumulating across a moving camera.
    camera.position.y = 4000;
    camera.getViewMatrix(true);
    remote.update({ x: 0, y: 0 }, 6000, camera, 1000);
    expect(allocated()).toHaveLength(0);
    expect(remote.diagnostics().ships).toHaveLength(100);
    expect(remote.diagnostics().ships.every((s) => s.enabled)).toBe(true);
    remote.dispose();
  });
});

test("Wren keeps its public outer leaf through EVA and drops only the field on supply loss", async () => {
  const scene = headless();
  const store = fakeStore([{ id: "home", x: 0, y: 0 }]);
  const resolver = async (piece: { file: string }) =>
    new Uint8Array(
      readFileSync(
        new URL(
          `../../../../assets/runtime/wayfarer-access/r003/${piece.file}`,
          import.meta.url,
        ),
      ),
    );
  let aboard = true;
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => (aboard ? "home" : undefined),
    warmShipId: () => "home",
    accessResolver: resolver,
    load: (s, r) =>
      loadRemoteExteriorPrototype(s, r, {
        standinComponents: true,
        accessResolver: resolver,
      }),
  });
  try {
    await remote.warmLocal();
    aboard = false;
    const camera = new FreeCamera("camera", new Vector3(0, 20, 0), scene);
    let frame = 0;
    const drive = (open: boolean, powered: boolean) => {
      const logic = new Map([
        [
          "home",
          {
            doors: new Map([["airlock", open]]),
            fields: new Set(powered ? ["airlock"] : []),
            panels: new Map(),
          },
        ],
      ]);
      for (let i = 0; i < 16; i++)
        remote.update(
          { x: 0, y: 0 },
          ++frame * 100,
          camera,
          1000,
          undefined,
          0,
          logic,
        );
    };
    drive(false, false);
    const door = scene.meshes.find(
      (m) => m.metadata?.authoredAccessDoor?.part === "leaf",
    )!;
    const field = scene.meshes.find((m) => m.metadata?.airRetentionField)!;
    expect(door.isEnabled()).toBe(true);
    expect(field.isEnabled()).toBe(false);
    const closed = door.computeWorldMatrix(true).getTranslation();
    drive(true, true);
    expect(field.isEnabled()).toBe(true);
    const open = door.computeWorldMatrix(true).getTranslation();
    expect(Vector3.Distance(closed, open)).toBeGreaterThan(0.3);
    drive(true, false);
    expect(field.isEnabled()).toBe(false);
    expect(
      Vector3.Distance(open, door.computeWorldMatrix(true).getTranslation()),
    ).toBeLessThan(0.001);
  } finally {
    remote.dispose();
  }
});

test("single-view fleets skip offscreen detail without promoting more distant ships after a pan and rebase", async () => {
  const scene = headless();
  const camera = new FreeCamera("camera", new Vector3(0, 0, 0), scene);
  const store = fakeStore([
    { id: "behind", x: 5000, y: 9060 },
    { id: "ahead", x: 5000, y: 8900 },
    { id: "far", x: 5000, y: 8870 },
  ]);
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => undefined,
    fullDetailBudget: 2,
    viewDependentDetail: true,
    load: (s, r) =>
      loadRemoteExteriorPrototype(s, r, { standinComponents: true }),
  });
  await remote.settled();
  function look(z: number, now: number) {
    camera.setTarget(new Vector3(0, 0, z));
    remote.update({ x: 5000, y: 9000 }, now, camera, 1800);
    return Object.fromEntries(
      remote.diagnostics().ships.map((s) => [s.shipId, s.desiredTier]),
    );
  }
  expect(look(100, 0)).toEqual({ ahead: 0, behind: 1, far: 1 });
  expect(look(-100, 16)).toEqual({ ahead: 1, behind: 0, far: 1 });
  camera.setTarget(new Vector3(100, 0, 0));
  remote.update({ x: 5000, y: 9000 }, 32, camera, 1800);
  expect(
    remote.diagnostics().ships.every((s) => s.tier === "proxy" && s.enabled),
  ).toBe(true);
  remote.dispose();
});

test("stationary fleet roots reuse transforms but follow even small origin shifts", () => {
  const scene = headless();
  const store = fakeStore([
    { id: "fixed", x: 12000, y: -6000, exterior: "unknown" },
  ]);
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => undefined,
  });
  const root = scene.getTransformNodeByName("remote-ship-fixed")!;
  const updates = vi.fn();
  root.onAfterWorldMatrixUpdateObservable.add(updates);
  function tick(offset: number) {
    scene.incrementRenderId();
    remote.update(
      { x: 12000 + offset, y: -6000 + offset },
      scene.getRenderId(),
      null,
      800,
    );
    return root.computeWorldMatrix().getTranslation().asArray();
  }
  expect(tick(0)).toEqual([0, 0, 0]);
  updates.mockClear();
  tick(0);
  expect(updates).not.toHaveBeenCalled();
  expect(tick(0.125)).toEqual([-0.125, 0, 0.125]);
  expect(updates).toHaveBeenCalledTimes(1);
  remote.dispose();
});

test("two ships coasting together stay in formation despite uneven arrivals on the remote feed", () => {
  const scene = headless();
  const store = fakeStore([{ id: "wing", x: 20, y: 0, exterior: "unknown" }]);
  let received = 0,
    tick = 0;
  const remote = createRemoteShipExteriors(
    scene,
    {
      ...store,
      sampleShip: (_id, now = 0, delay = 100) => ({
        serverTick: BigInt(tick),
        systemId: "system",
        vx: 90,
        vy: 0,
        heading: 0,
        y: 0,
        x:
          20 +
          Math.max(0, 4.5 * tick + 0.09 * Math.min(0, now - received - delay)),
      }),
    },
    { localShipId: () => undefined },
  );
  const root = scene.getTransformNodeByName("remote-ship-wing")!;
  const jitter = [0, 12, 2, 22, 4, 6, 28, 1];
  let previous = 0,
    maxDrift = 0,
    maxStep = 0;
  for (let frame = 0; frame < 59 * 8; frame++) {
    const now = (frame * 1000) / 59;
    while (now >= (tick + 1) * 50 + jitter[(tick + 1) % jitter.length]) {
      tick++;
      received = now;
    }
    const origin = { x: Math.max(0, now - 100) * 0.09, y: 0 };
    remote.update(origin, now, null, 800);
    const x = root.position.x;
    if (frame > 59) {
      maxStep = Math.max(maxStep, Math.abs(x - previous));
      maxDrift = Math.max(maxDrift, Math.abs(x - 20));
    }
    previous = x;
  }
  remote.dispose();
  expect(maxStep).toBeLessThan(0.13);
  expect(maxDrift).toBeLessThan(3);
});

it.each(["helm", "wing"])(
  "shares a temporary formation reserve when only %s updates stall",
  (side) => {
    const scene = headless(),
      local = createFlightMotion();
    let wingTick = 0,
      helmTick = -1;
    const pose = (n: number) => ({
      x: n * 4.5,
      y: 0,
      heading: 0,
      vx: 90,
      vy: 0,
    });
    const shown = pose(0);
    const store = fakeStore([{ id: "wing", x: 20, y: 0, exterior: "unknown" }]);
    const remote = createRemoteShipExteriors(
      scene,
      {
        ...store,
        sampleShip: () => ({
          ...pose(wingTick),
          x: 20 + 4.5 * wingTick,
          serverTick: BigInt(wingTick),
          systemId: "s",
        }),
      },
      { localShipId: () => undefined },
    );
    const root = scene.getTransformNodeByName("remote-ship-wing")!;
    let maxDrift = 0,
      maxStep = 0,
      prev = 0;
    for (let frame = 0; frame < 59 * 40; frame++) {
      const now = (frame * 1000) / 59,
        next = Math.floor(now / 50);
      const gap = next >= 40 && next < 200 && next % 40 < 3;
      if (side !== "wing" || !gap) wingTick = next;
      if (next !== helmTick && (side !== "helm" || !gap)) {
        helmTick = next;
        local.receive(
          { scope: "s", tick: BigInt(next) },
          pose(next),
          next * 50,
        );
      }
      local.sample(shown, now, remote.nearbyReserveMs);
      remote.update(
        { ...shown, formationMs: local.targetDelay },
        now,
        null,
        800,
      );
      const x = root.position.x;
      if (frame > 4 * 59) {
        maxStep = Math.max(maxStep, Math.abs(x - prev));
        maxDrift = Math.max(maxDrift, Math.abs(x - 20));
      }
      prev = x;
    }
    remote.dispose();
    expect(maxDrift).toBeLessThan(2);
    expect(maxStep).toBeLessThan(0.15);
    expect(local.targetDelay).toBe(100);
  },
);

test("zoom keeps painted articulated shells in spare slots and never requests distant native banks", async () => {
  const scene = headless();
  const store = fakeStore(
    Array.from({ length: 10 }, (_, i) => ({ id: "fleet-" + i, x: 0, y: 0 })),
  );
  const levels = new Map<string, string>();
  const ensureFull = vi.fn(async () => true);
  let ready = false;
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => undefined,
    fullDetailBudget: 3,
    load: async (s, r) => {
      const original = await loadRemoteExteriorPrototype(s, r, {
        standinComponents: true,
      });
      return {
        ...original,
        radius: 10,
        ensureFull,
        fullReady: () => false,
        hasShell: () => ready,
        instantiate(parent, id) {
          return {
            ...original.instantiate(parent, id),
            updateMotion(_dt, _px, level) {
              levels.set(id, level);
            },
          };
        },
      };
    },
  });
  await remote.settled();
  const camera = new FreeCamera("camera", new Vector3(0, 100, 0), scene);
  camera.getViewMatrix(true);
  const zoom = (px: number) => {
    const height = (2 * px * 100 * Math.tan(camera.fov / 2)) / 10;
    remote.update({ x: 0, y: 0 }, 100, camera, height);
    return [...levels.values()].filter((level) => level === "proxy").length;
  };
  expect(zoom(40)).toBe(0);
  ready = true;
  expect(zoom(40)).toBe(3);
  expect(zoom(26)).toBe(3);
  expect(zoom(22)).toBe(0);
  expect(zoom(28)).toBe(0);
  expect(zoom(35)).toBe(3);
  expect(ensureFull).not.toHaveBeenCalled();
  remote.dispose();
});

test("a ship first seen from afar gets its own far shape, one design at a time, never by a download", async () => {
  const scene = headless();
  const store = fakeStore([
    { id: "a", x: 0, y: 0, exterior: "prefab:fed.s.wren" },
    { id: "b", x: 0, y: 0, exterior: "prefab:fed.m.heron-fleet" },
    { id: "c", x: 0, y: 0, exterior: "prefab:ind.m.mule" },
  ]);
  const asked: string[] = [];
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => undefined,
    load: async (s, r) => ({
      ...(await loadRemoteExteriorPrototype(s, r, {
        standinComponents: true,
      })),
      radius: 10,
      fullReady: () => r.doc.id !== "ind.m.mule",
      prepareProxy: () => {
        asked.push(r.doc.id);
        return false;
      },
    }),
  });
  await remote.settled();
  const camera = new FreeCamera("camera", new Vector3(0, 100, 0), scene);
  camera.getViewMatrix(true);
  const look = (px: number, now: number) =>
    remote.update(
      { x: 0, y: 0 },
      now,
      camera,
      (2 * px * 100 * Math.tan(camera.fov / 2)) / 10,
    );
  look(8, 100);
  expect(asked).toHaveLength(0);
  look(30, 200);
  look(30, 216);
  expect(asked).toHaveLength(1);
  for (let now = 1000; now < 9000; now += 1000) look(30, now);
  expect(asked).toHaveLength(2);
  expect(new Set(asked).size).toBe(2);
  expect(asked).not.toContain("ind.m.mule");
  remote.dispose();
});

test("a coupled hull follows the rendered deck through rotation and releases to interpolation", () => {
  const scene = headless();
  const store = fakeStore([
    { id: "mate", x: 7001, y: 8002, exterior: "unknown" },
  ]);
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => "home",
  });
  const origin = { x: 7000, y: 8000, heading: Math.PI / 2 };
  const coupled = new Map([["mate", { x: 9.4, y: 0, heading: Math.PI }]]);
  remote.update({ ...origin, coupled }, 1, null, 800);
  const root = scene.getTransformNodeByName("remote-ship-mate")!;
  expect(root.position.x).toBeCloseTo(0);
  expect(root.position.z).toBeCloseTo(-9.4);
  expect(root.rotation.y).toBeCloseTo(1.5 * Math.PI);
  remote.update(origin, 2, null, 800);
  expect(root.position.asArray()).toEqual([1, 0, -2]);
  expect(root.rotation.y).toBe(0.5);
  remote.dispose();
  scene.dispose();
});

test("a ship that runs dark puts out its lamps for others and lights up again", async () => {
  const scene = headless();
  const store = fakeStore([
    { id: "dark", x: 0, y: 0 },
    { id: "lit", x: 20, y: 0 },
  ]);
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => undefined,
    load: (s, r) =>
      loadRemoteExteriorPrototype(s, r, { standinComponents: true }),
  });
  await remote.settled();
  const camera = new FreeCamera("camera", new Vector3(0, 60, 0), scene);
  camera.getViewMatrix(true);
  let now = 0;
  const step = (dark: string[], ms: number) => {
    now += ms;
    remote.update(
      { x: 0, y: 0 },
      now,
      camera,
      8000,
      undefined,
      undefined,
      undefined,
      new Set(dark),
    );
  };
  const out = (id: string) =>
    scene
      .getTransformNodeByName(`remote-ship-${id}`)!
      .getChildMeshes()
      // The hull itself waits for its doors. Only the twins matter here.
      .filter((m) => m.metadata?.runningDark && m.isEnabled(false)).length;
  step([], 0);
  expect(out("dark")).toBe(0);
  // It takes a moment, as the ship's own crew sees it.
  step(["dark"], 100);
  expect(out("dark")).toBe(0);
  step(["dark"], 500);
  expect(out("dark")).toBeGreaterThan(0);
  expect(out("lit")).toBe(0);
  step([], 1000);
  expect(out("dark")).toBe(0);
  remote.dispose();
  // A ship that comes into view while dark is dark at once.
  const late = createRemoteShipExteriors(scene, store, {
    localShipId: () => undefined,
    load: (s, r) =>
      loadRemoteExteriorPrototype(s, r, { standinComponents: true }),
  });
  await late.settled();
  late.update(
    { x: 0, y: 0 },
    now,
    camera,
    8000,
    undefined,
    undefined,
    undefined,
    new Set(["lit"]),
  );
  expect(out("lit")).toBeGreaterThan(0);
  late.dispose();
});

const readAccess = async (piece: { file: string }) =>
  new Uint8Array(
    readFileSync(
      new URL(
        `../../../../assets/runtime/wayfarer-access/r003/${piece.file}`,
        import.meta.url,
      ),
    ),
  );

test("a late own exterior prepares its copies only while quiet aboard", async () => {
  const scene = headless();
  let aboard = true;
  const remote = createRemoteShipExteriors(
    scene,
    fakeStore([{ id: "one", x: 0, y: 0 }]),
    {
      localShipId: () => (aboard ? "one" : undefined),
      accessResolver: readAccess,
      load: (s, r) =>
        loadRemoteExteriorPrototype(s, r, {
          standinComponents: true,
          accessResolver: readAccess,
        }),
    },
  );
  const camera = new FreeCamera("camera", new Vector3(0, 60, 0), scene);
  const budget = shaderBudget(scene);
  budget.hold(true, false);
  const update = () =>
    remote.update({ x: 0, y: 0 }, performance.now(), camera, 8000);
  try {
    await remote.settled();
    await vi.waitFor(() => {
      update();
      const warm = remote.diagnostics().warm!;
      expect(
        warm.loaded && !warm.accessPending && !warm.accessUnavailable,
      ).toBe(true);
      expect(warm.enabled).toBe(false);
    });
    const copy = remote
      .warmLocalMeshes()
      .find((m) => m.isAnInstance && m.isEnabled(false))!;
    const check = vi.spyOn(copy, "isReady").mockReturnValue(true);
    const tick = async () => {
      update();
      scene.onAfterRenderObservable.notifyObservers(scene);
      await Promise.resolve();
    };
    await tick();
    expect(check).not.toHaveBeenCalled();
    expect(remote.preparingOutside).toBe(true);
    budget.hold(false, false);
    vi.spyOn(performance, "now").mockReturnValue(performance.now());
    await tick();
    await tick();
    expect(check).toHaveBeenCalledTimes(1);
    expect(copy.isEnabled()).toBe(false);
    aboard = false;
    await tick();
    await vi.waitFor(() => expect(remote.preparingOutside).toBe(false));
  } finally {
    remote.dispose();
    scene.dispose();
    scene.getEngine().dispose();
  }
});

test("what a hit needs is made ready while a ship near by is whole, one ship in a picture", async () => {
  const scene = headless(),
    remote = createRemoteShipExteriors(
      scene,
      fakeStore([
        { id: "one", x: 0, y: 0 },
        { id: "two", x: 20, y: 0 },
      ]),
      {
        localShipId: () => undefined,
        wounds: () => new Map(),
        accessResolver: readAccess,
        load: (s, r) =>
          loadRemoteExteriorPrototype(s, r, {
            standinComponents: true,
            accessResolver: readAccess,
          }),
      },
    );
  await remote.settled();
  const camera = new FreeCamera("camera", new Vector3(0, 60, 0), scene);
  camera.getViewMatrix(true);
  // Its doors are fetched when it is first seen from near.
  remote.update({ x: 0, y: 0 }, 0, camera, 8000);
  await vi.waitFor(() => {
    remote.update({ x: 0, y: 0 }, 0, camera, 8000);
    expect(
      remote.diagnostics().ships.every(({ tier }) => tier === "exterior"),
    ).toBe(true);
  });
  const layers = [];
  for (const now of [100, 500, 900, 1200, 1300, 1400]) {
    remote.update({ x: 0, y: 0 }, now, camera, 8000);
    layers.push(
      scene.transformNodes.filter((n) => n.name === "ship-wounds").length,
    );
  }
  expect(layers).toEqual([0, 0, 0, 1, 2, 2]);
  remote.dispose();
});

test("what a hit needs of the own ship is made ready while its player is aboard and does not see it", async () => {
  const scene = headless();
  let wounds = "";
  const remote = createRemoteShipExteriors(
    scene,
    fakeStore([{ id: "one", x: 0, y: 0 }]),
    {
      localShipId: () => "one",
      wounds: () => new Map([["one", wounds]]),
      accessResolver: readAccess,
      load: (s, r) =>
        loadRemoteExteriorPrototype(s, r, {
          standinComponents: true,
          accessResolver: readAccess,
        }),
    },
  );
  await remote.settled();
  const camera = new FreeCamera("camera", new Vector3(0, 60, 0), scene),
    layers = (now: number) => {
      remote.update({ x: 0, y: 0 }, now, camera, 8000);
      return scene.transformNodes.filter((n) => n.name === "ship-wounds");
    };
  await vi.waitFor(() => expect(layers(performance.now())).toHaveLength(1), {
    timeout: 10_000,
  });
  expect(layers(1e6)[0]!.isEnabled()).toBe(false);
  // It is hit meanwhile: outside its holes are there, and nothing is played late for a hit that is over.
  wounds = "x";
  expect(layers(1e6 + 20)).toHaveLength(0);
  remote.dispose();
});

test("a renamed ship has its own name on its hull, beside one with the design's", async () => {
  const scene = headless();
  const camera = new FreeCamera("camera", new Vector3(0, 60, 0), scene);
  camera.fov = 0.8;
  const ships = (name: string) => [
    { id: "own", x: 15, y: 0, name },
    { id: "plain", x: -15, y: 0, name: "Teal" },
  ];
  const store = fakeStore(ships("Late Again"));
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => undefined,
    load: (s, r) =>
      loadRemoteExteriorPrototype(s, r, { standinComponents: true }),
  });
  await remote.settled();
  const update = (ms: number, height = 60) => {
    camera.position.y = height;
    camera.getViewMatrix(true);
    remote.update({ x: 0, y: 0 }, ms, camera, 1000);
  };
  // Nothing of a hull is shown before its doors are there.
  const doorsLoaded = async () => {
    await vi.waitFor(() =>
      expect(remote.diagnostics().ships.some((s) => s.accessPending)).toBe(
        false,
      ),
    );
    update(0);
  };
  store.replace(ships("Teal"));
  update(0);
  await doorsLoaded();
  const shared = scene.textures.length;
  store.replace(ships("Late Again"));
  const drawn = (id: string) => {
    const meshes = scene
      .getTransformNodeByName(`remote-ship-${id}:full`)!
      .getChildMeshes()
      .filter((m) => m.isEnabled());
    return {
      marks: meshes.filter(
        (m) =>
          m instanceof InstancedMesh &&
          m.sourceMesh.metadata?.nameMark === true,
      ).length,
      boards: meshes.filter((m) => m.name.endsWith(":name")).length,
    };
  };
  // Near, and in the merged form of the middle distance.
  for (const height of [30, 90]) {
    update(0, height);
    expect(drawn("own")).toEqual({ marks: 0, boards: 1 });
    expect(drawn("plain").marks).toBeGreaterThan(0);
    expect(drawn("plain").boards).toBe(0);
    expect(
      !!scene
        .getTransformNodeByName("remote-ship-own:full:formation")
        ?.isEnabled(),
    ).toBe(height === 90);
  }
  expect(scene.textures.length).toBe(shared + 1);
  // Another name goes into the same texture.
  const board = scene.getMeshByName("remote-ship-own:full:name");
  store.replace(ships("Early Again"));
  update(16);
  expect(remote.ownName("own")).toBe("Early Again");
  expect(scene.getMeshByName("remote-ship-own:full:name")).toBe(board);
  expect(scene.textures.length).toBe(shared + 1);
  // The design's name again, by its old or its new one.
  store.replace(ships("Wren"));
  update(32);
  expect(drawn("own")).toEqual(drawn("plain"));
  expect(scene.textures.length).toBe(shared);
  // Nothing is left once the detail is put away, or once the ship is gone.
  store.replace(ships("Late Again"));
  update(48);
  expect(scene.textures.length).toBe(shared + 1);
  update(64, 9000);
  update(6000, 9000);
  expect(scene.textures.length).toBe(shared);
  update(6016);
  await doorsLoaded();
  expect(drawn("own")).toEqual({ marks: 0, boards: 1 });
  store.replace(ships("Late Again").slice(1));
  expect(scene.textures.length).toBe(shared);
  remote.dispose();
});

it("resolves swapped exterior guns and shares one prototype for identical outsides (#1064)", async () => {
  const doc = prefabById("fed.s.wren")!;
  const asset = "prefab:fed.s.wren;guns-a=flak-cannon.sm,guns-b=flak-cannon.sm";
  const resolved = resolvePublishedExterior(asset, BigInt(doc.revision))!;
  expect(resolved.key).toBe(`${asset}@r${doc.revision}`);
  expect(resolved.doc.mounts.find((m) => m.id === "guns-a")?.component).toBe(
    "flak-cannon.sm",
  );
  expect(resolved.doc.mounts.find((m) => m.id === "guns-b")?.component).toBe(
    "flak-cannon.sm",
  );

  const scene = headless();
  const store = {
    getSnapshot: () => ({
      epoch: 1,
      shipMotion: [{ shipId: "a" }, { shipId: "b" }],
      shipDescription: [
        {
          shipId: "a",
          publishedExteriorAssetId: asset,
          appearanceRevision: BigInt(doc.revision),
        },
        {
          shipId: "b",
          publishedExteriorAssetId: asset,
          appearanceRevision: BigInt(doc.revision),
        },
      ],
    }),
    subscribeTable: () => () => {},
    sampleShip: (id: string) => ({ x: id === "a" ? 0 : 25, y: 0, heading: 0 }),
  };
  const load = vi.fn((s, r) =>
    loadRemoteExteriorPrototype(s, r, { standinComponents: true }),
  );
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => undefined,
    load,
  });
  await remote.settled();
  expect(load).toHaveBeenCalledOnce();
  expect(remote.count).toBe(2);
  remote.dispose();
});

test("a broken mount leaves no triangles in the shared paint of this ship alone", () => {
  const scene = new Scene(new NullEngine());
  try {
    const mesh = new Mesh("paint", scene);
    mesh.setVerticesData("position", [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
    mesh.setIndices([0, 1, 2, 1, 2, 3]);
    mesh.metadata = {
      authoredStudy: {
        placementRanges: [
          { object: "mount:turret", indexStart: 0, indexCount: 3 },
          { object: "mount:sensor", indexStart: 3, indexCount: 3 },
        ],
      },
    };
    const close = new Mesh("contact", scene);
    const [cut] = remainingExterior([{ mesh }], new Set(["sensor"]), close);
    expect([...cut!.mesh.getIndices()!]).toEqual([0, 1, 2, 1, 1, 1]);
    expect([...mesh.getIndices()!]).toEqual([0, 1, 2, 1, 2, 3]);
    expect(remainingExterior([{ mesh }], new Set(), close)[0]?.mesh).toBe(mesh);
    close.dispose();
    expect(cut!.mesh.isDisposed()).toBe(true);
  } finally {
    scene.dispose();
  }
});

test("deferOwnExterior skips eager own-ship prototype loading until released and warms cleanly in play", async () => {
  const scene = headless();
  const store = fakeStore([{ id: "home", x: 0, y: 0 }]);
  let deferOwn = true;
  const load = vi.fn(
    (s: Scene, r: Parameters<typeof loadRemoteExteriorPrototype>[1]) =>
      loadRemoteExteriorPrototype(s, r, { standinComponents: true }),
  );
  const remote = createRemoteShipExteriors(scene, store, {
    localShipId: () => "home",
    deferOwnExterior: () => deferOwn,
    stagePrototypes: true,
    load,
  });
  remote.prepareNearest({ x: 0, y: 0 }, performance.now() + 50);
  expect(load).not.toHaveBeenCalled();
  deferOwn = false;
  await remote.warmLocal({ inPlay: true });
  expect(load).toHaveBeenCalledTimes(1);
  expect(remote.warmLocalMeshes().length).toBeGreaterThan(0);
  remote.dispose();
  scene.dispose();
  scene.getEngine().dispose();
});
