import "@babylonjs/core/Meshes/thinInstanceMesh";
import { afterEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import {
  deriveInterior,
  SINGLE_DOOR_JAMB_M,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  PREFAB_SHIPS,
  prefabById,
  SHIP_PLANS,
  STATION_PLANS,
} from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  DOOR_TRAVEL_S,
  doorInstancePoses,
  prefabDoorSpecs,
} from "../prefab-ship/doors";
import { createStructureDoors, exteriorDoorPlan } from "./doors";
import { playback } from "../orbital-motion";
import { createShipStructure, type ShipHood } from "./ship";
import { shipHasStructure, STRUCTURE_CUT } from "./switch";

const catalog = defaultPrefabComponentCatalog(),
  wren = prefabById("fed.s.wren")!,
  jackal = prefabById("rj.s.jackal")!;
const engines: NullEngine[] = [];
afterEach(() => {
  for (const e of engines.splice(0)) e.dispose();
});
function make(
  doc: ShipPrefabDocumentV1,
  options?: Parameters<typeof createStructureDoors>[4],
) {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  return createStructureDoors(
    scene,
    new TransformNode("ship", scene),
    doc,
    catalog,
    options,
  );
}
const still = { nowMs: 0, actors: [] };

it("has a leaf for every door of every ship", () => {
  for (const doc of PREFAB_SHIPS.filter(shipHasStructure)) {
    const doors = make(doc);
    for (const spec of prefabDoorSpecs(doc, catalog))
      expect(
        doors
          .meshes()
          .flatMap((mesh) => doorInstancePoses(mesh, spec.id) ?? [])
          .some(({ instance }) => instance.determinant() > 0),
        `${doc.id} ${spec.id}`,
      ).toBe(true);
    doors.dispose();
  }
}, 60_000);
it("opens a room door for whoever comes near, in the usual time, into the wall", () => {
  const doors = make(wren),
    spec = prefabDoorSpecs(wren, catalog).find((d) => !d.exterior)!,
    [x, y] = spec.center,
    before = doors.instances(),
    state = () => doors.doors().find((d) => d.id === spec.id)!.open;
  doors.update({ ...still, actors: [{ x, y }], dt: DOOR_TRAVEL_S / 2 });
  expect(state()).toBeCloseTo(0.5);
  doors.update({ ...still, actors: [{ x, y }], dt: DOOR_TRAVEL_S });
  expect(state()).toBe(1);
  expect(doors.instances()).toBeLessThan(before);
  doors.update({ ...still, dt: DOOR_TRAVEL_S });
  expect(state()).toBe(0);
  expect(doors.instances()).toBe(before);
});
it("slides the same leaves in place and moves their bounds with the ship", () => {
  const doors = make(wren, { controls: playback() }),
    spec = prefabDoorSpecs(wren, catalog).find((d) => !d.exterior)!,
    [x, y] = spec.center,
    slab = doors.meshes().find(({ name }) => name.endsWith(":slab"))!,
    ship = slab.parent as TransformNode,
    engine = slab.getEngine(),
    replace = vi.spyOn(slab, "thinInstanceSetBuffer"),
    send = vi.spyOn(slab, "thinInstancePartialBufferUpdate"),
    measure = vi.spyOn(slab, "thinInstanceRefreshBoundingInfo"),
    matrices = () =>
      slab.thinInstanceGetWorldMatrices().map((m) => Array.from(m.m)),
    closed = matrices();
  doors.update({ ...still, actors: [{ x, y }], dt: DOOR_TRAVEL_S / 100 });
  expect(replace).not.toHaveBeenCalled();
  // Their places, and how much of its picture each one shows.
  expect(send.mock.calls.map(([kind]) => kind)).toEqual([
    "matrix",
    "skinWindow",
  ]);
  const open = matrices();
  expect(open).not.toEqual(closed);
  const before = slab.getBoundingInfo().boundingBox.minimumWorld.x;
  measure.mockClear();
  ship.position.x += 7;
  slab.computeWorldMatrix(true);
  expect(slab.getBoundingInfo().boundingBox.minimumWorld.x).toBeCloseTo(
    before + 7,
  );
  expect(measure).not.toHaveBeenCalled();
  engine.onContextRestoredObservable.notifyObservers(engine);
  expect(replace).toHaveBeenCalled();
  expect(matrices()).toEqual(open);
  doors.dispose();
  replace.mockClear();
  engine.onContextRestoredObservable.notifyObservers(engine);
  expect(replace).not.toHaveBeenCalled();
});
it("keeps the leaves of a half open door inside its frame", () => {
  const doors = make(wren),
    spec = prefabDoorSpecs(wren, catalog).find((d) => !d.exterior)!;
  doors.update({
    ...still,
    logic: new Map([[spec.id, true]]),
    dt: DOOR_TRAVEL_S / 2,
  });
  for (const { instance: pose } of doors
    .meshes()
    .flatMap((mesh) => doorInstancePoses(mesh, spec.id) ?? [])) {
    if (!pose.determinant()) continue;
    const m = pose.m,
      half = Math.hypot(m[0]!, m[2]!) / 2,
      // Along the door, from its middle.
      away = Math.abs(
        (m[12]! - spec.center[0]) * spec.along[0] +
          (-m[14]! - spec.center[1]) * spec.along[1],
      );
    expect(away + half).toBeLessThanOrEqual(spec.span / 2 + 0.2);
  }
});
it("closes a door one tile wide with one leaf that never leaves its opening, on every ship", () => {
  let some = 0;
  for (const doc of [...PREFAB_SHIPS, ...SHIP_PLANS, ...STATION_PLANS].filter(
    shipHasStructure,
  )) {
    const doors = make(doc),
      single = prefabDoorSpecs(doc, catalog).filter(
        ({ slide }) => slide !== undefined,
      );
    for (const step of [0, 0.3, 0.7, 1]) {
      doors.update({
        ...still,
        logic: new Map(single.map(({ id }) => [id, true])),
        dt: step ? (step === 0.7 ? 0.4 : 0.3) * DOOR_TRAVEL_S : 0,
      });
      for (const spec of single) {
        const name = `${doc.id} ${spec.id} ${step}`,
          half = spec.span / 2 - SINGLE_DOOR_JAMB_M,
          slabs = new Set<string>();
        let [low, high, foot] = [Infinity, -Infinity, Infinity];
        for (const mesh of doors.meshes())
          for (const { instance: pose } of doorInstancePoses(mesh, spec.id) ??
            []) {
            if (Math.abs(pose.determinant()) < 1e-12) continue;
            const m = pose.m,
              r = Math.hypot(m[0]!, m[2]!) / 2,
              [x, y] = [m[12]! - spec.center[0], -m[14]! - spec.center[1]],
              u = x * spec.along[0] + y * spec.along[1],
              deep = Math.abs(x * spec.normal[0] + y * spec.normal[1]);
            // Neither in the wall beside it nor out of the frame into a room.
            expect(Math.abs(u) + r, name).toBeLessThanOrEqual(half + 1e-5);
            expect(deep + Math.hypot(m[8]!, m[10]!) / 2, name).toBeLessThan(
              0.125,
            );
            expect(m[13]! + m[5]! / 2, name).toBeLessThan(STRUCTURE_CUT / 16);
            if (!mesh.name.endsWith(":slab")) continue;
            slabs.add(u.toFixed(4));
            low = Math.min(low, u - r);
            high = Math.max(high, u + r);
            foot = Math.min(foot, m[13]! - m[5]! / 2);
          }
        if (step === 1) {
          expect(slabs.size, name).toBe(0);
          continue;
        }
        some++;
        // One board, seen from both sides, over the whole way or what is left of it.
        expect(slabs.size, name).toBe(1);
        const wide = high - low;
        // Beside a slanted wall the posts are wider.
        if (!step) expect(wide, name).toBeGreaterThan(0.4);
        else if (!spec.slide) expect(foot, name).toBeGreaterThan(0.5);
        else {
          expect(wide, name).toBeLessThanOrEqual(2 * half * (1 - step) + 1e-5);
          expect(Math.sign(low + high), name).toBe(spec.slide);
        }
      }
    }
    doors.dispose();
  }
  expect(some).toBeGreaterThan(300);
}, 60_000);
it("moves the picture of a leaf with it, and does not squeeze it", () => {
  const doc = prefabById("fed.m.crest-plan")!,
    doors = make(doc),
    slab = doors.meshes().find(({ name }) => name.endsWith(":slab"))!,
    set = vi.spyOn(slab, "thinInstanceSetAttributeAt");
  doors.update({
    ...still,
    logic: new Map([["d-cells", true]]),
    dt: DOOR_TRAVEL_S / 20,
  });
  // Both sides show what is left of their picture, at its full height.
  expect(set.mock.calls.map(([kind]) => kind)).toEqual([
    "skinWindow",
    "skinWindow",
  ]);
  for (const [, , [across, up]] of set.mock.calls) {
    expect(across).toBeCloseTo(0.95);
    expect(up).toBeCloseTo(1);
  }
});
it("lights a room door like the wall beside it, and red while the room has no air", () => {
  const doors = make(wren, { controls: playback() }),
    spec = prefabDoorSpecs(wren, catalog).find((d) => !d.exterior)!,
    rooms = deriveInterior(wren, 0, catalog)
      .doors.find(({ id }) => id === spec.id)!
      .rooms.filter((room) => room !== null),
    slab = doors.meshes().find(({ name }) => name.endsWith(":slab"))!,
    // One value for each leaf, not for each corner: only the buffer itself has them.
    light = () =>
      Array.from(
        (
          slab as unknown as {
            _userThinInstanceBuffersStorage: {
              data: Record<string, Float32Array>;
            };
          }
        )._userThinInstanceBuffersStorage.data.cabinWeights!,
      ).filter((_, i) => i % 4 === 3),
    red = () => light().filter((sky) => sky < 0).length;
  expect(Math.min(...light())).toBeGreaterThan(0.2);
  doors.update({ ...still, alarm: rooms.slice(0, 1), dt: 0 });
  expect(red()).toBeGreaterThan(0);
  expect(red()).toBeLessThan(light().length);
  doors.update({ ...still, dt: 0 });
  expect(red()).toBe(0);
});
it("opens an outer door by the ship's logic or by its airlock, never by a step beside it", () => {
  for (const doc of [wren, jackal]) {
    const doors = make(doc),
      spec = prefabDoorSpecs(doc, catalog).find((d) => d.airlock)!,
      [x, y] = spec.center,
      open = () => doors.doors().find((d) => d.id === spec.id)!.open;
    doors.update({ ...still, actors: [{ x, y }], dt: 9 });
    expect(open(), doc.id).toBe(0);
    doors.update({ ...still, logic: new Map([[spec.id, true]]), dt: 9 });
    expect(open(), doc.id).toBe(1);
    doors.dispose();
  }
});
it("shows only outer doors from outside, and only the doors a visitor may see", () => {
  const outside = make(wren, { exteriorOnly: true });
  expect(outside.doors().length).toBe(
    prefabDoorSpecs(wren, catalog).filter((d) => d.exterior).length,
  );
  const doors = make(wren),
    all = doors.instances();
  doors.setShown(() => false);
  const few = doors.instances();
  expect(few).toBeLessThan(all);
  expect(few).toBeGreaterThan(0);
  doors.setShown(undefined);
  expect(doors.instances()).toBe(all);
  doors.setView("flight");
  expect(doors.instances()).toBeLessThan(all);
});

it("lifts the glass hood of a fighter with its side hatch, about the edge behind the seat", () => {
  const doc = prefabById("fed.xs.fighter-plan")!,
    engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const ship = new TransformNode("ship", scene),
    outside = createShipStructure(scene, ship, doc, catalog, "flight", {
      controls: playback(),
    }),
    doors = createStructureDoors(scene, ship, doc, catalog),
    moving = outside.meshes.filter((m) => m.parent !== ship),
    /** Highest point, and how far aft the hood reaches. */
    reach = () => {
      const boxes = moving.map((m) => {
        m.computeWorldMatrix(true);
        return m.getBoundingInfo().boundingBox;
      });
      return [
        Math.max(...boxes.map((b) => b.maximumWorld.y)),
        Math.max(...boxes.map((b) => b.maximumWorld.z)),
      ] as const;
    },
    { door } = (moving[0]!.parent!.metadata as { shipHood: ShipHood }).shipHood,
    [low, aft] = reach();
  expect(door).toBe("canopy");
  doors.update({ ...still, logic: new Map([[door!, true]]), dt: 60 });
  const [high, back] = reach();
  expect(high).toBeGreaterThan(low + 1.5);
  // It stands up over the seat and does not cut into the tail behind it.
  expect(back).toBeLessThan(aft + 0.5);
  doors.update({ ...still, logic: new Map([[door!, false]]), dt: 60 });
  expect(reach()[0]).toBeCloseTo(low);
});

it("keeps the same outer leaves without evaluating cabin button placement", () => {
  const doc = prefabById("fed.l.bastion")!;
  const flight = make(doc, { view: "flight" });
  const exteriorPlan = exteriorDoorPlan(doc, catalog);
  const remote = make(doc, { exteriorOnly: true, exteriorPlan });
  expect(exteriorPlan.specs.length).toBeGreaterThan(0);
  const poses = (doors: typeof flight, id: string) =>
    doors
      .meshes()
      .flatMap((mesh) =>
        (doorInstancePoses(mesh, id) ?? []).map((p) =>
          Array.from(p.instance.m),
        ),
      );
  for (const { id } of exteriorPlan.specs) {
    const shown = poses(remote, id);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown).toEqual(poses(flight, id));
  }
  remote.dispose();
  flight.dispose();
});
