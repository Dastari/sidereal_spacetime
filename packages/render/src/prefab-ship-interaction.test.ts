import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { cargoBeamObjects } from "@sidereal/sim/cargo-containers";
import {
  prefabShipObjects,
  shipToPlanMetres,
} from "@sidereal/sim/prefab-deck-objects";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { prefabDoorSpecs } from "./prefab-ship/doors";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PREFAB_SHIPS, prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabConstructionDocument } from "@sidereal/sim/prefab-construction";
import {
  FLOOR_TOP_M,
  type BeamObject,
  castPrefabBeam,
  prefabBeamModel,
  withStanding,
} from "@sidereal/sim/prefab-beam";
import {
  HOVER_PICK_INTERVAL_MS,
  PREFAB_OBJECT_PREFIX,
  createImpactFlash,
  createPrefabBeamClip,
  createPrefabObjectPicker,
  prefabBindingOf,
} from "./prefab-ship-interaction";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});
const catalog = defaultPrefabComponentCatalog();
const FED_WREN = prefabById("fed.s.wren")!;
const binding = prefabBindingOf(
  JSON.stringify(prefabConstructionDocument(FED_WREN, catalog)),
)!;

function fixture() {
  const engine = new NullEngine({
    renderWidth: 1600,
    renderHeight: 1200,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(120, 30, -39.99), scene);
  camera.setTarget(new Vector3(120, 0, -40));
  scene.activeCamera = camera;
  const ship = new TransformNode("ship", scene);
  // A moved and turned ship: every helper must work in the ship's own frame.
  ship.position.set(120, 0, -40);
  ship.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), 0.7);
  const rect = { left: 0, top: 0, width: 800, height: 600 };
  const canvas = {
    getBoundingClientRect: () => rect,
    addEventListener() {},
    removeEventListener() {},
    style: {} as CSSStyleDeclaration,
  } as unknown as HTMLCanvasElement;
  function screen(world: Vector3) {
    camera.getViewMatrix(true);
    scene.updateTransformMatrix(true);
    const p = Vector3.Project(
      world,
      Matrix.IdentityReadOnly,
      scene.getTransformMatrix(),
      camera.viewport.toGlobal(
        engine.getRenderWidth(),
        engine.getRenderHeight(),
      ),
    );
    return {
      clientX: (p.x / engine.getRenderWidth()) * rect.width,
      clientY: (p.y / engine.getRenderHeight()) * rect.height,
    };
  }
  cleanup.push(() => {
    scene.dispose();
    engine.dispose();
  });
  /** A box for every object of a view: only what is drawn is found. */
  function draw(of: { doc: typeof binding.doc }, deck: boolean) {
    const [ox, oy] = prefabOrigin(of.doc);
    scene.getMeshesById("drawn").forEach((mesh) => mesh.dispose());
    for (const o of prefabShipObjects(of.doc, catalog)) {
      if (o.view !== "both" && (o.view === "deck") !== deck) continue;
      const box = CreateBox("drawn", { size: 1 }, scene);
      box.parent = ship;
      box.scaling.set(
        o.max[1] - o.min[1],
        o.max[2] - o.min[2],
        o.max[0] - o.min[0],
      );
      box.position.set(
        oy - (o.min[1] + o.max[1]) / 2,
        (o.min[2] + o.max[2]) / 2,
        ox - (o.min[0] + o.max[0]) / 2,
      );
    }
    scene.render();
  }
  return { scene, camera, ship, canvas, screen, draw };
}

describe("prefab ship interaction presentation", () => {
  it("only binds trusted prefab construction documents", () => {
    expect(binding.doc.id).toBe("fed.s.wren");
    expect(prefabBindingOf(undefined)).toBeUndefined();
    expect(prefabBindingOf(JSON.stringify({ layout: {} }))).toBeUndefined();
  });

  it("clips a horizontal beam where the authoritative planar cast stops it", () => {
    const { ship } = fixture();
    const clip = createPrefabBeamClip(ship, binding);
    const world = ship.computeWorldMatrix(true);
    // Engine room walkway (plan 1.5,3 -> ship-local (0.5, -4.5)), muzzle 1.3 m above the floor
    // top, aiming port at the reactor.
    const local = new Vector3(0.5, 0.1875 + 1.3, 4.5);
    const origin = Vector3.TransformCoordinates(local, world);
    const direction = Vector3.TransformNormal(new Vector3(-1, 0, 0), world);
    const expected = castPrefabBeam(
      prefabBeamModel(binding.doc, binding.catalog),
      [0.5, -4.5],
      -Math.PI / 2,
      60,
    );
    expect(expected.kind).toBe("object");
    expect(expected.targetId).toBe("mount:reactor");
    expect(clip(origin, direction, 60)).toBeCloseTo(expected.distanceM, 5);
    // A crate that comes aboard stops it too, where the server ends the shot.
    let cargo: Parameters<typeof cargoBeamObjects>[0] = [];
    const laden = createPrefabBeamClip(ship, binding, () => ({ cargo }));
    expect(laden(origin, direction, 60)).toBeCloseTo(expected.distanceM, 5);
    const { doc } = binding,
      [px, py] = shipToPlanMetres(doc)([-0.3, -4.5]);
    cargo = [
      {
        id: "c",
        sizeClass: "cargo-crate-tall",
        x: px - 0.5,
        y: py - 0.5,
        quarterTurns: 0,
      },
    ];
    const crate = castPrefabBeam(
      withStanding(prefabBeamModel(doc, binding.catalog), () =>
        cargoBeamObjects(cargo, prefabOrigin(doc)),
      ),
      [0.5, -4.5],
      -Math.PI / 2,
      60,
    );
    expect(crate.targetId).toBe("ship-cargo:c");
    expect(laden(origin, direction, 60)).toBeCloseTo(crate.distanceM, 5);
    // The cursor finds the top of a machine of a production line.
    const machine: BeamObject = {
      id: "factory:l:0",
      polygon: [
        [0, -5],
        [1, -5],
        [1, -4],
        [0, -4],
      ],
      z: [0, FLOOR_TOP_M + 1.8],
    };
    const { cursor } = createPrefabBeamClip(ship, binding, () => lined);
    const lined = { lines: [machine] };
    const above = Vector3.TransformCoordinates(
      new Vector3(0.5, 0.1875 + 10, 4.5),
      world,
    );
    const straightDown = Vector3.TransformNormal(Vector3.Down(), world);
    expect(cursor(above, straightDown)).toBeCloseTo(8.2, 5);
    // Pitched down towards the open engine-room door, the floor stops it first.
    const down = Vector3.TransformNormal(
      new Vector3(0, -1, -1).normalize(),
      world,
    );
    expect(clip(origin, down, 60)).toBeCloseTo(1.3 * Math.SQRT2, 5);
  });

  it("picks the object under the cursor in the ship frame and ignores deck objects in flight view", () => {
    const { scene, ship, canvas, screen, draw } = fixture();
    let deck = true;
    draw(binding, true);
    const picker = createPrefabObjectPicker(
      scene,
      canvas,
      ship,
      binding,
      () => deck,
    );
    cleanup.push(() => picker.dispose());
    const world = ship.computeWorldMatrix(true);
    const surfaces = vi.spyOn(scene, "getActiveMeshes");
    const changed = vi.fn();
    ship.onAfterWorldMatrixUpdateObservable.add(changed);
    expect(picker.pick({ clientX: 5, clientY: 5 })).toBeUndefined();
    expect(surfaces).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    // Reactor centre: plan (1.5, 5.5, top 2.79) -> ship-root local (-2, 2.79, 4.5).
    const reactorTop = Vector3.TransformCoordinates(
      new Vector3(-2, 2.7, 4.5),
      world,
    );
    expect(picker.pick(screen(reactorTop))).toBe(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
    );
    expect(surfaces).toHaveBeenCalledTimes(1);
    surfaces.mockRestore();
    deck = false;
    draw(binding, false);
    // A roof radiator (flight view only) above the reactor: plan (1.5, 5, top 3.59) -> ship-root
    // local (-1.5, 3.5, 4.5).
    const radiatorTop = Vector3.TransformCoordinates(
      new Vector3(-1.5, 3.5, 4.5),
      world,
    );
    expect(picker.pick(screen(radiatorTop))).toBe(
      PREFAB_OBJECT_PREFIX + "mount:rad-b",
    );
    expect(picker.pick(screen(reactorTop))).not.toBe(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
    );
    expect(picker.objectIds()).toContain(
      PREFAB_OBJECT_PREFIX + "socket:bunks:0",
    );
    picker.select(PREFAB_OBJECT_PREFIX + "mount:reactor");
    expect(scene.meshes.some((m) => m.name === "prefab-object-selected")).toBe(
      true,
    );
    picker.select(undefined);
    expect(scene.meshes.some((m) => m.name === "prefab-object-selected")).toBe(
      false,
    );
  });

  it("keeps the interact cursor without allocating hover outlines", () => {
    const { scene, ship, screen, draw } = fixture();
    draw(binding, true);
    let offers = true;
    const listeners = new Map<string, (event: PointerEvent) => void>();
    const rect = { left: 0, top: 0, width: 800, height: 600 };
    const canvas = {
      getBoundingClientRect: () => rect,
      addEventListener: (type: string, fn: (event: PointerEvent) => void) =>
        listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
      style: {} as CSSStyleDeclaration,
      dataset: {} as DOMStringMap,
    } as unknown as HTMLCanvasElement;
    let nowMs = 0;
    const picker = createPrefabObjectPicker(
      scene,
      canvas,
      ship,
      binding,
      () => true,
      () => true,
      { offers: () => offers, now: () => nowMs },
    );
    const world = ship.computeWorldMatrix(true);
    const at = (x: number, y: number, z: number) =>
      screen(Vector3.TransformCoordinates(new Vector3(x, y, z), world));
    const hoverMeshes = () =>
      scene.meshes.filter((m) => m.name === "prefab-object-hover");
    const point = () => {
      listeners.get("pointermove")!(at(-2, 2.7, 4.5) as PointerEvent);
      scene.render();
      nowMs += HOVER_PICK_INTERVAL_MS;
    };
    // Nothing to do with it: the pointer passes over it like over a wall.
    offers = false;
    point();
    expect(canvas.dataset.prefabObject ?? "").toBe("");
    expect(picker.pick(at(-2, 2.7, 4.5))).toBe(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
    );
    offers = true;
    point();
    expect(canvas.dataset.prefabObject).toBe(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
    );
    expect(hoverMeshes()).toHaveLength(0);
    listeners.get("pointerleave")!({} as PointerEvent);
    expect(canvas.dataset.prefabObject).toBe("");
    expect(hoverMeshes()).toHaveLength(0);
    picker.dispose();
    expect(listeners.size).toBe(0);
  });

  it("throttles hover picking to 20 Hz, updates while walking with a still mouse, clears and pauses while turning, keeps clicks immediate, and caches canvas rect", () => {
    const { scene, camera, ship, screen, draw } = fixture();
    draw(binding, true);
    let nowMs = 100;
    let turning = false;
    const listeners = new Map<string, (event: PointerEvent) => void>();
    const rect = { left: 0, top: 0, width: 800, height: 600 };
    const getRect = vi.fn(() => rect);
    const canvas = {
      getBoundingClientRect: getRect,
      addEventListener: (type: string, fn: (event: PointerEvent) => void) =>
        listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
      style: {} as CSSStyleDeclaration,
      dataset: {} as DOMStringMap,
    } as unknown as HTMLCanvasElement;
    const picker = createPrefabObjectPicker(
      scene,
      canvas,
      ship,
      binding,
      () => true,
      () => true,
      { now: () => nowMs, isCameraTurning: () => turning },
    );
    cleanup.push(() => picker.dispose());
    const world = ship.computeWorldMatrix(true);
    const reactorPt = screen(
      Vector3.TransformCoordinates(new Vector3(-2, 2.7, 4.5), world),
    );
    const emptyPt = { clientX: 5, clientY: 5 };
    const rayCalls = vi.spyOn(scene, "createPickingRayToRef");
    // Prime initial camera view matrix.
    scene.render();
    rayCalls.mockClear();
    // First hover pick runs immediately and caches canvas rect once.
    listeners.get("pointermove")!({ ...reactorPt, buttons: 0 } as PointerEvent);
    scene.render();
    expect(canvas.dataset.prefabObject).toBe(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
    );
    expect(getRect).toHaveBeenCalledTimes(1);
    expect(rayCalls).toHaveBeenCalledTimes(1);
    // Rapid pointer moves within 50 ms do not re-run hover picking or re-read rect.
    nowMs += 16;
    listeners.get("pointermove")!({ ...emptyPt, buttons: 0 } as PointerEvent);
    scene.render();
    nowMs += 16;
    listeners.get("pointermove")!({ ...emptyPt, buttons: 0 } as PointerEvent);
    scene.render();
    expect(canvas.dataset.prefabObject).toBe(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
    );
    expect(rayCalls).toHaveBeenCalledTimes(1);
    expect(getRect).toHaveBeenCalledTimes(1);
    // Click pick() always runs immediately even inside the throttle window.
    expect(picker.pick(reactorPt)).toBe(PREFAB_OBJECT_PREFIX + "mount:reactor");
    expect(rayCalls).toHaveBeenCalledTimes(2);
    expect(getRect).toHaveBeenCalledTimes(1);
    // Once 50 ms elapses, the pending pointer settles without another move.
    nowMs += 20;
    scene.render();
    expect(canvas.dataset.prefabObject).toBe("");
    expect(rayCalls).toHaveBeenCalledTimes(3);

    // Walking camera + still mouse: place the resting cursor at reactorPt while
    // the camera is shifted away so nothing is under it, then walk the camera
    // back into place without moving the mouse -> new hover arrives within 50 ms.
    const origCamX = camera.position.x;
    camera.position.x = origCamX + 20;
    nowMs += 50;
    listeners.get("pointermove")!({ ...reactorPt, buttons: 0 } as PointerEvent);
    scene.render();
    expect(canvas.dataset.prefabObject).toBe("");
    expect(rayCalls).toHaveBeenCalledTimes(4);
    camera.position.x = origCamX;
    nowMs += 16;
    scene.render();
    expect(canvas.dataset.prefabObject).toBe("");
    expect(rayCalls).toHaveBeenCalledTimes(4);
    nowMs += 34;
    scene.render();
    expect(canvas.dataset.prefabObject).toBe(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
    );
    expect(rayCalls).toHaveBeenCalledTimes(5);
    // Once the camera stops walking and mouse stays still, no extra picks run.
    nowMs += 100;
    scene.render();
    expect(rayCalls).toHaveBeenCalledTimes(5);

    // Turning with the mouse button clears hover immediately and pauses picks.
    turning = true;
    nowMs += 100;
    scene.render();
    expect(canvas.dataset.prefabObject).toBe("");
    expect(rayCalls).toHaveBeenCalledTimes(5);
    listeners.get("pointermove")!({ ...reactorPt, buttons: 0 } as PointerEvent);
    nowMs += 100;
    scene.render();
    expect(canvas.dataset.prefabObject).toBe("");
    expect(rayCalls).toHaveBeenCalledTimes(5);
    // Clicks still work immediately while turning.
    expect(picker.pick(reactorPt)).toBe(PREFAB_OBJECT_PREFIX + "mount:reactor");
    expect(rayCalls).toHaveBeenCalledTimes(6);
    // Releasing the turn restores hover at the resting cursor.
    turning = false;
    nowMs += 100;
    scene.render();
    expect(canvas.dataset.prefabObject).toBe(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
    );
    expect(rayCalls).toHaveBeenCalledTimes(7);

    // Right-button drag also clears hover immediately and pauses picks until release.
    listeners.get("pointermove")!({ ...reactorPt, buttons: 2 } as PointerEvent);
    expect(canvas.dataset.prefabObject).toBe("");
    nowMs += 100;
    scene.render();
    expect(canvas.dataset.prefabObject).toBe("");
    expect(rayCalls).toHaveBeenCalledTimes(7);
    listeners.get("pointerup")!({ button: 2, buttons: 0 } as PointerEvent);
    nowMs += 100;
    scene.render();
    expect(canvas.dataset.prefabObject).toBe(
      PREFAB_OBJECT_PREFIX + "mount:reactor",
    );
    expect(rayCalls).toHaveBeenCalledTimes(8);
    expect(getRect).toHaveBeenCalledTimes(1);
  });

  it("plays a short impact flash at a ship-local point and cleans it up", () => {
    const { scene, ship } = fixture();
    let now = 0;
    const flash = createImpactFlash(scene, ship, () => now);
    cleanup.push(() => flash.dispose());
    expect(scene.getMaterialByName("prefab-impact-flash")).toBeNull();
    const meshes = flash.play(1, 2, 1.3);
    expect(meshes.every((m) => m.material === meshes[0].material)).toBe(true);
    expect(meshes.length).toBeGreaterThan(1);
    expect(meshes[0].position.x).toBeCloseTo(1, 9);
    expect(meshes[0].position.z).toBeCloseTo(-2, 9);
    expect(meshes[0].parent).toBe(ship);
    now = 200;
    scene.render();
    expect(flash.meshes().length).toBe(meshes.length);
    now = 400;
    scene.render();
    expect(flash.meshes().length).toBe(0);
    // Subsequent hits reuse the pooled rig without growing scene.meshes.
    const countAfterFirst = scene.meshes.length;
    const second = flash.play(3, 4, 1.3);
    expect(second).toEqual(meshes);
    expect(scene.meshes.length).toBe(countAfterFirst);
    expect(second[0].position.x).toBeCloseTo(3, 9);
    expect(second[0].position.z).toBeCloseTo(-4, 9);
    expect(second[0].isEnabled()).toBe(true);
    now = 800;
    scene.render();
    expect(flash.meshes().length).toBe(0);
    expect(second.every((m) => !m.isEnabled())).toBe(true);
    // Disposed pooled rigs (e.g. after shipRoot disposal) are skipped cleanly.
    for (const m of second) m.dispose();
    const third = flash.play(5, 6, 1.4);
    expect(third).not.toEqual(second);
    expect(third.every((m) => !m.isDisposed() && m.isEnabled())).toBe(true);
    flash.dispose();
    expect(third.every((m) => m.isDisposed())).toBe(true);
  });
});
it("clips a pointing cue on the sliding leaf until the central passage is clear", () => {
  const { ship } = fixture();
  const door = prefabDoorSpecs(binding.doc, catalog).find((d) => !d.exterior)!;
  const [x, y] = door.center,
    [nx, ny] = door.normal;
  const world = ship.computeWorldMatrix(true);
  const origin = Vector3.TransformCoordinates(
    new Vector3(x + 0.45 * nx, 1.2, -y - 0.45 * ny),
    world,
  );
  const dir = Vector3.TransformNormal(new Vector3(-nx, 0, ny), world);
  const clip = createPrefabBeamClip(ship, binding);
  expect(clip(origin, dir, 0.7, [{ id: door.id, open: 0 }])).toBeCloseTo(0.415);
  expect(clip(origin, dir, 0.7, [{ id: door.id, open: 1 }])).toBeUndefined();
});

it("selects both Bastion launchers and moving barrels in a rotated top-down flight view", () => {
  const { scene, ship, screen, canvas, camera, draw } = fixture();
  const doc = PREFAB_SHIPS.find((p) => p.id === "fed.l.bastion")!;
  const picker = createPrefabObjectPicker(
    scene,
    canvas,
    ship,
    { doc, catalog },
    () => false,
  );
  cleanup.push(() => picker.dispose());
  camera.position.copyFrom(ship.position).addInPlaceFromFloats(0, 110, 0.01);
  camera.setTarget(ship.position);
  draw({ doc }, false);
  const world = ship.computeWorldMatrix(true);
  const [ox, oy] = prefabOrigin(doc);
  for (const id of ["missiles-p", "missiles-s"]) {
    const mount = prefabShipObjects(doc, catalog).find(
      (o) => o.id === "mount:" + id,
    )!;
    const pos = new Vector3(
      oy - (mount.min[1] + mount.max[1]) / 2,
      mount.max[2],
      ox - (mount.min[0] + mount.max[0]) / 2,
    );
    expect(picker.pick(screen(Vector3.TransformCoordinates(pos, world)))).toBe(
      "prefab:mount:" + id,
    );
  }
  const gun = prefabShipObjects(doc, catalog).find(
    (o) => o.attach === "top" && o.componentId?.includes("cannon"),
  )!;
  const barrel = CreateBox("rotated-barrel", { size: 1 }, scene);
  barrel.parent = ship;
  barrel.position.set(17, 4, 2);
  barrel.isPickable = false;
  barrel.metadata = {
    authoredStudy: {
      placementRanges: [{ indexStart: 0, indexCount: 36, object: gun.id }],
    },
  };
  barrel.computeWorldMatrix(true);
  scene.render();
  const point = screen(barrel.getAbsolutePosition());
  expect(picker.pick(point)).toBe("prefab:" + gun.id);
  barrel.setEnabled(false);
  expect(picker.pick(point)).toBeUndefined();
});
