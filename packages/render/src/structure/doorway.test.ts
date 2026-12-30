import "@babylonjs/core/Meshes/thinInstanceMesh";
import { afterEach, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { playback } from "../orbital-motion";
import { prefabDoorSpecs } from "../prefab-ship/doors";
import { createStructureDoors } from "./doors";
import { createShipStructure } from "./ship";
import { deckParts, doorwayMesh } from "./doorway";

const catalog = defaultPrefabComponentCatalog(),
  doc = prefabById("fed.s.wren-plan")!,
  door = "personnel-outer";
let engine: NullEngine;
afterEach(() => engine.dispose());
function setup() {
  engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  const parent = new TransformNode("exterior", scene),
    root = new TransformNode("parked", scene);
  root.setEnabled(false);
  const deck = createShipStructure(scene, root, doc, catalog, "deck", {
    controls: playback(),
  });
  const doors = createStructureDoors(scene, parent, doc, catalog, {
    exteriorOnly: true,
  });
  const mesh = () =>
    parent.getChildMeshes().find((m) => m.name.startsWith("doorway:"));
  return { scene, root, parent, deck, doors, mesh };
}
const open = { nowMs: 0, dt: 1, actors: [], logic: new Map([[door, true]]) };

it("copies only the Wren lock from the parked deck and keeps it behind the moving leaves", () => {
  const { scene, root, parent, deck, doors, mesh } = setup();
  const before = scene.materials.length;
  expect(mesh()).toBeUndefined();
  doors.update({ ...open, dt: 0.2 }, { root, door });
  const room = mesh()!;
  expect(room.name).toBe("doorway:personnel-outer:room");
  expect(room.isPickable).toBe(false);
  expect(root.isEnabled()).toBe(false);
  const p = room.getVerticesData("position")!;
  const expected: number[] = [];
  for (const m of deck.meshes) {
    const part = deckParts.get(m)?.part;
    if (!part) continue;
    part.spans.forEach(({ start, layer }, i) => {
      if (layer.zone !== "lock") return;
      const end = part.spans[i + 1]?.start ?? part.positions.length / 3;
      expected.push(...part.positions.subarray(3 * start, 3 * end));
    });
  }
  expect(expected.length).toBeGreaterThan(100);
  expect(Array.from(p).slice(0, -24)).toEqual(expected);
  expect(room.getIndices()!.every((i) => i >= 0 && i < p.length / 3)).toBe(
    true,
  );
  expect(room.getVerticesData("color")!.every(Number.isFinite)).toBe(true);
  parent.rotation.y = Math.PI / 2;
  for (let i = 0; i < 30; i++) doors.update(open, { root, door });
  expect(mesh()).toBe(room);
  expect(doors.doors().find((d) => d.id === door)?.open).toBe(1);
  expect(scene.materials.length).toBe(before + 1);
  doors.update(open);
  expect(room.isDisposed()).toBe(true);
  expect(mesh()?.getTotalVertices()).toBe(8);
  const inset = mesh()!;
  doors.update({ ...open, logic: new Map() });
  expect(inset.isDisposed()).toBe(true);
  expect(scene.materials.length).toBe(before);
  expect(mesh()).toBeUndefined();
  doors.update(open, { root, door });
  const last = mesh()!;
  doors.dispose();
  expect(last.isDisposed()).toBe(true);
  expect(root.isDisposed()).toBe(false);
});

it("uses only a recessed dark reveal for a public shell, wrong door, missing deck or stale revision", () => {
  const { root, parent, doors, mesh, deck } = setup();
  const spec = prefabDoorSpecs(doc, catalog).find((s) => s.id === door)!;
  const stale = doorwayMesh(
    parent,
    { ...doc, revision: doc.revision + 1 },
    spec,
    root,
  );
  expect(stale.getTotalVertices()).toBe(8);
  stale.dispose();
  doors.update(open, { root, door: "elsewhere" });
  expect(mesh()?.getTotalVertices()).toBe(8);
  deck.dispose();
  doors.update(open, { root, door });
  const m = mesh()!;
  expect(m.getTotalIndices()).toBe(30);
  const p = m.getVerticesData("position")!;
  for (let i = 0; i < p.length; i += 3) {
    expect(p[i]).toBeLessThan(spec.center[0] - 1 / 16);
    expect(p[i]).toBeGreaterThan(spec.center[0] - 0.4);
    expect(Math.abs(p[i + 2]! + spec.center[1])).toBeLessThan(1);
  }
  doors.dispose();
});
