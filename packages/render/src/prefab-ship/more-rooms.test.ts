import { fleetAsset } from "./fleet-test-assets";
import { afterEach, expect, it, vi } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { prefabById, SHIP_PLANS } from "@sidereal/content/prefabs";
import { readShipPrefab } from "@sidereal/content/ship-prefab";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  buildStructure,
  outsideOfStructure,
} from "@sidereal/sim/structure/build";
import { structureOfShip } from "@sidereal/sim/structure/from-ship";
import { planConstructionInstance } from "@sidereal/sim/construction-instance";
import { compileConstruction } from "@sidereal/sim/construction-transactions";
import {
  prefabConstructionDocument,
  PREFAB_DECK_ID,
} from "@sidereal/sim/prefab-construction";
import {
  mergeVisitorDocument,
  splitVisitorDocument,
} from "@sidereal/sim/visitor-document";
import { shaderBudget } from "../shader-budget";
import { cabinLighting } from "../cabin-lighting";
import { createInteriorScope } from "../interior-scope";
import { prefabBindingOf } from "../prefab-ship-interaction";
import { moldedLightRig } from "../molded-plastic";
import { createPbrLightBudget, protectPbrLight } from "../pbr-light-budget";
import { loadPrefabShipPresentation } from "../prefab-ship-presentation";
import { configureShipBatches } from "./ship-palette";

const runtime = fileURLToPath(
  new URL("../../../../assets/runtime/", import.meta.url),
);
const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
  vi.unstubAllGlobals();
});
function serveAssets() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => {
      const name = String(url);
      if (!name.startsWith("/assets/")) return { ok: false };
      if (name.startsWith("/assets/ship-components/fleet/"))
        return fleetAsset(name);
      const path = join(runtime, name.slice(8));
      if (!existsSync(path)) return { ok: false };
      const b = readFileSync(path);
      return {
        ok: true,
        json: async () => JSON.parse(b.toString()),
        arrayBuffer: async () =>
          b.buffer.slice(b.byteOffset, b.byteOffset + b.length),
      };
    }),
  );
  const stub: object = new Proxy(() => stub, {
    get: (_, key) =>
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
}
function makeScene() {
  const e = new NullEngine();
  engines.push(e);
  const s = new Scene(e);
  s.useRightHandedSystem = true;
  return s;
}
/** The document of a ship as a reducer installs it: with ids of its own. */
function installed(prefabId: string) {
  const snapshot = compileConstruction(
    JSON.stringify(
      prefabConstructionDocument(
        prefabById(prefabId)!,
        defaultPrefabComponentCatalog(),
      ),
    ),
  );
  let id = 0;
  return JSON.stringify(
    planConstructionInstance(
      snapshot,
      {
        blueprintRevisionId: "b",
        expectedBlueprintSha256: snapshot.sha256,
        sourceDeckId: PREFAB_DECK_ID,
        bodyRadiusM: 0.3,
        bodyHeightM: 1.8,
        perimeterHalfWidthM: 0,
        partitionHalfWidthM: 0,
        objectCollisionBindings: [],
      },
      () => `00000000-0000-4000-8000-${String(++id).padStart(12, "0")}`,
    ).document,
  );
}

/** What a guest knows of a ship after the first `n` rooms. */
function guest(prefabId: string) {
  const { shellJson, rooms } = splitVisitorDocument(installed(prefabId))!;
  return {
    rooms: rooms.length,
    knows: (n: number) =>
      mergeVisitorDocument(
        shellJson,
        JSON.parse(JSON.stringify(rooms.slice(0, n).map((r) => r.pieces))),
      ),
  };
}

it("a guest who sees another room gets the same ship as if it was built anew, and its outside stays", async () => {
  serveAssets();
  const scene = makeScene();
  configureShipBatches(scene);
  const ship = guest("fed.s.wren-plan"),
    build = async (n: number) => {
      const root = new TransformNode("ship", scene),
        view = (await loadPrefabShipPresentation(
          scene,
          root,
          ship.knows(n),
          undefined,
          "{}",
          undefined,
          true,
        ))!;
      return { root, view };
    },
    /** Every mesh with its corners, its place and whether it is shown. */
    shape = (root: TransformNode) =>
      root
        .getChildMeshes()
        .map((m) =>
          [
            m.name,
            m.material?.name,
            m.isEnabled(),
            m.getTotalIndices(),
            (m as Mesh).thinInstanceCount,
            ...["position", "color", "cabinWeights"].map((kind) =>
              // Copies have their own colours and light: one value for each copy.
              Array.from(
                (
                  m as unknown as {
                    _userThinInstanceBuffersStorage?: {
                      data: Record<string, Float32Array>;
                    };
                  }
                )._userThinInstanceBuffersStorage?.data[
                  kind === "color" ? "instanceColor" : kind
                ] ??
                  m.getVerticesData(kind) ??
                  [],
              ).reduce(
                (sum, v, i) => (sum * 31 + Math.round(v * 1024) + i) % 1e9,
                7,
              ),
            ),
          ].join(),
        )
        .sort();
  const { root, view } = await build(2),
    outside = () =>
      root
        .getChildTransformNodes(false, (n) => n.name.endsWith(":flight"))
        .find((n) => n.name.startsWith("authored-template:"))!,
    before = outside(),
    counted = () => scene.meshes.map((m) => m.name).sort();
  const settled = () => new Promise((done) => setTimeout(done, 50));
  let steps = 0;
  const next = (await view.prepareRooms!(ship.knows(5), "{}", async () => {
    steps++;
  }))!;
  expect(steps).toBeGreaterThan(2);
  next.show();
  // The model of the wall buttons comes a moment later.
  await settled();
  expect(outside()).toBe(before);
  expect(before.isDisposed()).toBe(false);
  const after = counted();
  // Another view that is not wanted any more leaves nothing behind.
  (await view.prepareRooms!(ship.knows(6), "{}", async () => {}))!.drop();
  expect(counted()).toEqual(after);
  expect(outside()).toBe(before);

  const fresh = await build(5);
  await settled();
  expect(shape(root)).toEqual(shape(fresh.root));
  fresh.view.dispose();
  view.dispose();
  expect(before.isDisposed()).toBe(true);
}, 120_000);

async function visitorDeck(prefabId: string, first: string[]) {
  serveAssets();
  const scene = makeScene();
  configureShipBatches(scene);
  const { shellJson, rooms } = splitVisitorDocument(
    JSON.stringify(
      prefabConstructionDocument(
        prefabById(prefabId)!,
        defaultPrefabComponentCatalog(),
      ),
    ),
  )!;
  const doc = (...ids: string[]) =>
    mergeVisitorDocument(
      shellJson,
      rooms
        .filter((room) => ids.includes(room.roomId))
        .map((room) => room.pieces),
    );
  const root = new TransformNode("ship", scene);
  const place = { instanceId: "ship", deckId: PREFAB_DECK_ID };
  const current = doc(...first);
  const scope = createInteriorScope(scene, {
    ...place,
    root,
    documentJson: current,
    prefab: prefabBindingOf(current)!.doc,
    glowMasks: () => [],
    setFittings() {},
  })!;
  const frame = (visibleRooms: string[], x = 0, y = 1) =>
    scope.frame({
      scope: { ...place, visibleRooms },
      interior: true,
      x,
      y,
      dt: 0.05,
    });
  const view = (await loadPrefabShipPresentation(
    scene,
    root,
    current,
    undefined,
    "{}",
    undefined,
    true,
  ))!;
  return { scene, root, scope, frame, view, doc };
}

it("stages the airlock and its threshold paint without rebuilding either neighbour", async () => {
  const first = ["room-hall", "room-eng", "room-bridge", "room-cabin"];
  const { scene, root, scope, frame, view, doc } = await visitorDeck(
    "fed.s.wren-plan",
    first,
  );
  const revealed = doc(...first, "room-lock");
  const banks = () =>
    root
      .getChildTransformNodes()
      .filter((node) => node.name.startsWith("authored-template:"));
  const old = new Set(banks());
  const equipment = root
    .getChildMeshes()
    .filter((mesh) => mesh.name.includes(":batch:"));
  const fresh = () => banks().filter((node) => !old.has(node));
  frame(first);
  const visible = [...first, "room-lock"];
  frame(visible);
  const next = (await view.prepareRooms!(revealed, "{}", async () => {}))!;
  expect(fresh().every((node) => !node.isEnabled())).toBe(true);
  expect(scope.diagnostics().drawn.sort()).toEqual([...first].sort());
  expect(scope.shows(2.7, 1.55)).toBe(false);
  // Movement can outrun the build. Only the cover under the visitor
  // drops to deck level, leaving the empty shell out of the draw list.
  frame(visible, 2.7, 1.55);
  expect(scope.shows(2.7, 1.55)).toBe(false);
  const cover = scene.getMeshByName("room-cover")!;
  expect(cover.getBoundingInfo().boundingBox.minimum.y).toBe(0);
  expect(cover.getBoundingInfo().boundingBox.maximum.y).toBeGreaterThan(1);
  frame(visible);
  next.show();
  scope.extend(prefabBindingOf(revealed)!.doc);
  frame(visible);
  expect(scope.shows(2.7, 1.55)).toBe(true);
  expect(Object.keys(scope.diagnostics().fading)).toEqual(["room-lock"]);
  scope.dispose();
  expect(
    fresh()
      .map((node) => node.name.split(":").at(-1))
      .sort(),
  ).toEqual(["floor-marks", "lock"]);
  expect(equipment.length).toBeGreaterThan(0);
  expect(equipment.every((mesh) => !mesh.isDisposed())).toBe(true);
  view.dispose();
  expect(equipment.every((mesh) => mesh.isDisposed())).toBe(true);
}, 120_000);

it("opens the Wayfarer mess around a stationary guest even when every frame has compiled a shader (#3023)", async () => {
  const first = ["room-bunks", "room-plants", "room-way"];
  const visibleRooms = [
    "room-way",
    "room-plants",
    "room-commons",
    "room-shop",
    "room-galley",
    "room-lounge",
    "room-suit",
    "room-lock",
  ];
  const { scene, scope, frame, view, doc } = await visitorDeck(
    "fed.m.wayfarer-plan",
    first,
  );
  const next = doc(...first, ...visibleRooms);
  const still = () => frame(visibleRooms, 1, 1);
  frame(first, -2.97, -2.97);
  expect(scope.diagnostics().drawn.sort()).toEqual([...first].sort());
  still();
  expect(scope.shows(1, 1)).toBe(false);
  // Render a new frame at every yield. The onscreen scene takes the one
  // shader slot every time, even after the room geometry has finished.
  const engine = scene.getEngine();
  shaderBudget(scene);
  let tick = 0;
  const frameId = vi.spyOn(scene, "getFrameId").mockImplementation(() => tick);
  const clock = vi
    .spyOn(performance, "now")
    .mockImplementation(() => tick * 50);
  try {
    const staged = await view.prepareRooms!(next, "{}", async () => {
      if (++tick > 60) throw Error("Room is still waiting for a shader slot");
      engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
      still();
    });
    staged!.show();
    scope.extend(prefabBindingOf(next)!.doc);
    still();
    expect(scope.shows(1, 1)).toBe(true);
    expect(scope.shows(0, 2)).toBe(true); // owner beside the guest
    for (let i = 0; i < 20; i++) still();
    expect(scope.diagnostics().drawn.sort()).toEqual([...visibleRooms].sort());
    expect(scope.diagnostics().fading).toEqual({});
    expect(scene.getMeshByName("room-cover")).toBeTruthy();
  } finally {
    clock.mockRestore();
    frameId.mockRestore();
    scope.dispose();
    view.dispose();
  }
}, 120_000);

it("keeps the compiled cabin finish on an existing wall while another room arrives", () => {
  const scene = makeScene();
  const cabin = cabinLighting(scene, []);
  const paint = new PBRMaterial("shared", scene);
  const outside = new Mesh("hull", scene);
  outside.material = paint;
  const wall = () => {
    const mesh = new Mesh("inside", scene);
    mesh.metadata = { role: "wall" };
    mesh.material = paint;
    return mesh;
  };
  const first = wall();
  cabin.structure([first]);
  cabin.update(true);
  const indoor = first.material;
  expect(indoor).not.toBe(paint);
  const second = wall();
  cabin.structure([first, second], true);
  cabin.update(true);
  expect(first.material).toBe(indoor);
  expect(second.material).toBe(indoor);
  expect(outside.material).toBe(paint);
  first.dispose();
  second.dispose();
  cabin.structure([], true);
  expect(scene.materials).not.toContain(indoor);
});

it("the shaders of new rooms, and no others, are built before the rooms are shown", async () => {
  serveAssets();
  const scene = makeScene();
  scene.activeCamera = new FreeCamera("eye", Vector3.Zero(), scene);
  const sun = new DirectionalLight("sun", Vector3.Down(), scene),
    cabin = cabinLighting(scene, [sun, ...moldedLightRig(scene).globalLights]),
    budget = createPbrLightBudget(scene);
  protectPbrLight(sun, 0);
  configureShipBatches(scene);
  const ship = guest("fed.s.wren-plan"),
    root = new TransformNode("ship", scene),
    view = (await loadPrefabShipPresentation(
      scene,
      root,
      ship.knows(3),
      undefined,
      "{}",
      undefined,
      true,
    ))!,
    built = () =>
      Object.keys(
        (scene.getEngine() as unknown as { _compiledEffects: object })
          ._compiledEffects,
      ).sort(),
    draw = (inside: boolean) => {
      view.setInterior(inside);
      cabin.structure(root.getChildMeshes());
      cabin.update(inside);
      budget.update(Vector3.Zero());
      scene.incrementRenderId();
      const used = new Set<string>();
      for (const mesh of root.getChildMeshes())
        if (mesh.isEnabled() && mesh.isVisible && mesh.getTotalVertices()) {
          mesh.isReady(true);
          for (const { effect } of mesh.subMeshes)
            if (effect) used.add(effect._key);
        }
      return used;
    };
  // The model of the wall buttons comes a moment later.
  const settled = () => new Promise((done) => setTimeout(done, 50));
  await settled();
  draw(true);
  for (let i = 0; i < 20; i++) view.warmInactiveBank!(50);
  const before = built(),
    rooms = (await view.prepareRooms!(
      ship.knows(4),
      "{}",
      async () => {},
      cabin.cover,
    ))!,
    ready = built(),
    ahead = ready.filter((shader) => !before.includes(shader));
  expect(ahead).not.toEqual([]);
  rooms.show();
  await settled();
  const used = draw(true);
  expect(built().filter((shader) => !ready.includes(shader))).toEqual([]);
  for (const shader of draw(false)) used.add(shader);
  expect(ahead.filter((shader) => !used.has(shader))).toEqual([]);

  // A camera outside sees the hull as it is in flight; the player inside does not.
  const shown = () =>
    root
      .getChildMeshes()
      .filter((mesh) => mesh.isEnabled() && mesh.getTotalVertices() > 0)
      .map(({ uniqueId }) => uniqueId);
  draw(false);
  const closed = new Set(shown());
  draw(true);
  const open = shown(),
    shaders = built();
  let outside: number[] = [];
  view.withHullClosed(() => {
    outside = shown();
    for (const mesh of root.getChildMeshes())
      if (mesh.isEnabled()) mesh.isReady(true);
  });
  expect(built()).toEqual(shaders);
  const roof = [...closed].filter((id) => !open.includes(id));
  expect(roof.length).toBeGreaterThan(0);
  expect(outside.filter((id) => roof.includes(id)).length).toBeGreaterThan(
    roof.length * 0.8,
  );
  expect(shown()).toEqual(open);
  view.dispose();
}, 120_000);

it("the hull seen from outside needs no more than the rooms that show there", () => {
  const catalog = defaultPrefabComponentCatalog();
  let same = 0;
  for (const { id } of SHIP_PLANS) {
    const ship = guest(id),
      hull = (n: number) =>
        structureOfShip(
          readShipPrefab(JSON.parse(ship.knows(n)).prefab.document),
          catalog,
        ),
      whole = hull(ship.rooms),
      outside = outsideOfStructure(whole);
    expect(buildStructure(outside), id).toEqual(buildStructure(whole));
    if (
      JSON.stringify(outsideOfStructure(hull(ship.rooms - 1))) ===
      JSON.stringify(outside)
    )
      same++;
  }
  // All but the fighters, whose cockpit one looks into.
  expect(same).toBeGreaterThan(SHIP_PLANS.length / 2);
}, 120_000);

it("warms the Bastion’s outside door layout but skips empty room door batches", async () => {
  serveAssets();
  const scene = makeScene();
  configureShipBatches(scene);
  const root = new TransformNode("ship", scene),
    view = (await loadPrefabShipPresentation(
      scene,
      root,
      installed("fed.l.bastion-plan"),
      undefined,
      "{}",
      undefined,
      true,
    ))!;
  const gate = root
    .getChildMeshes()
    .find((mesh) => mesh.material?.name === "structure-door-gate")!;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const sample = scene.meshes.find(
    (m) =>
      m !== gate &&
      m.geometry === gate.geometry &&
      m.material === gate.material,
  )!;
  expect(sample.hasThinInstances).toBe(true);
  expect(sample.isEnabled()).toBe(false);
  const slab = root
    .getChildMeshes()
    .find((mesh) => mesh.material?.name === "structure-door-slab")!;
  expect(slab.hasThinInstances).toBe(true);
  view.setInterior(false);
  expect(slab.hasThinInstances).toBe(false);
  const check = vi.spyOn(slab, "isReady");
  view.warmInactiveBank!(scene.meshes.length);
  expect(check).not.toHaveBeenCalled();
  view.setInterior(true);
  expect(slab.hasThinInstances).toBe(true);
  view.dispose();
  expect(sample.isDisposed()).toBe(true);
}, 120_000);

it("what a hit needs of the outside is built while somebody walks aboard, and is what the view from above asks for", async () => {
  serveAssets();
  const isReady = Mesh.prototype.isReady;
  /** The shaders that are made ready for a hit, by what was in the picture meanwhile. */
  const forHit = async (views: boolean[]) => {
    const scene = makeScene();
    scene.activeCamera = new FreeCamera("eye", Vector3.Zero(), scene);
    const sun = new DirectionalLight("sun", Vector3.Down(), scene),
      cabin = cabinLighting(scene, [
        sun,
        ...moldedLightRig(scene).globalLights,
      ]),
      budget = createPbrLightBudget(scene);
    protectPbrLight(sun, 0);
    configureShipBatches(scene);
    let picture = 0;
    vi.spyOn(scene, "getFrameId").mockImplementation(() => picture);
    const root = new TransformNode("ship", scene),
      view = (await loadPrefabShipPresentation(
        scene,
        root,
        guest("fed.s.wren-plan").knows(99),
        undefined,
        "{}",
        undefined,
        true,
      ))!,
      shaders = views.map(() => new Set<string>());
    let now = shaders[0]!;
    const spy = vi
      .spyOn(Mesh.prototype, "isReady")
      .mockImplementation(function (this: Mesh, ...how) {
        const ready = isReady.apply(this, how);
        if (this.name !== "ship-shader") return ready;
        for (const { effect } of this.subMeshes)
          if (effect) now.add(effect._key);
        // Nothing here ever has a finished shader. It is asked for, and that is enough.
        return true;
      });
    for (const [i, inside] of views.entries()) {
      now = shaders[i]!;
      view.setInterior(inside);
      cabin.structure(root.getChildMeshes());
      cabin.update(inside);
      budget.update(Vector3.Zero());
      for (let n = 0; n < 1500; n++) {
        picture++;
        scene.incrementRenderId();
        view.setWounds!("");
      }
    }
    spy.mockRestore();
    view.dispose();
    return shaders.map((some) => [...some].sort());
  };
  const [aboard, above] = await forHit([true, false]),
    [cold] = await forHit([false]);
  expect(cold!.length).toBeGreaterThan(2);
  expect(aboard).toEqual(cold);
  expect(above).toEqual([]);
}, 120_000);
