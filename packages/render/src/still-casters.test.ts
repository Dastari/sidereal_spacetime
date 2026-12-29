import "@babylonjs/core/Meshes/thinInstanceMesh";
import { afterEach, expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import {
  createShadowCasterTransformCache,
  registerOwnedShadowCasterBank,
} from "./shadow-transform-refresh";
import { mergeStillCasters } from "./still-casters";

const engines: NullEngine[] = [];
afterEach(() => engines.splice(0).forEach((engine) => engine.dispose()));

function ship(now?: () => number) {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  engines.push(engine);
  new FreeCamera("eye", new Vector3(0, 0, -20), scene);
  const sun = new DirectionalLight("sun", new Vector3(-0.6, -1, 0.4), scene),
    shadow = new ShadowGenerator(64, sun),
    root = new TransformNode("ship", scene);
  root.position.set(300, 2, -40);
  root.rotation.y = 0.7;
  const plain = new StandardMaterial("plain", scene),
    open = new StandardMaterial("open", scene),
    glass = new StandardMaterial("glass", scene);
  open.backFaceCulling = false;
  glass.alpha = 0.4;
  const parts = Array.from({ length: 9 }, (_, i) => {
    const mesh = CreateBox(`part-${i}`, { size: 1 + i / 10 }, scene);
    mesh.position.set(i * 2, (i % 3) - 1, i);
    mesh.rotation.x = i / 5;
    mesh.parent = root;
    mesh.material = i === 8 ? glass : i % 2 ? open : plain;
    shadow.addShadowCaster(mesh);
    return mesh;
  });
  const person = CreateBox("person", { size: 1 }, scene);
  person.material = plain;
  shadow.addShadowCaster(person);
  const bank = registerOwnedShadowCasterBank(root, parts),
    merge = mergeStillCasters(shadow, [{ frame: root, sources: parts }], now),
    map = shadow.getShadowMap()!;
  const list = (): readonly AbstractMesh[] =>
    map.getCustomRenderList!(0, map.renderList, map.renderList!.length) ??
    map.renderList!;
  const pass = (pictures: number) => {
    for (let i = 0; i < pictures; i++)
      scene.onBeforeRenderObservable.notifyObservers(scene);
  };
  return { scene, map, root, parts, person, bank, merge, list, pass };
}
const corners = (meshes: readonly AbstractMesh[]) =>
  meshes
    .flatMap((mesh) => {
      const at = mesh.getVerticesData("position")!,
        to = mesh.getVerticesData("normal")!,
        world = mesh.computeWorldMatrix(true);
      return Array.from(mesh.getIndices()!, (i) =>
        [
          ...Vector3.TransformCoordinates(
            Vector3.FromArray(at, i * 3),
            world,
          ).asArray(),
          ...Vector3.TransformNormal(
            Vector3.FromArray(to, i * 3),
            world,
          ).asArray(),
        ]
          .map((n) => (Math.round(n * 100) / 100 || 0).toFixed(2))
          .join(),
      );
    })
    .sort();

test("the still parts of a ship are one draw for each kind of face, with the same corners at the same place", () => {
  const { scene, map, root, parts, person, list, pass } = ship();
  expect(list()).toHaveLength(10);
  const solid = parts.slice(0, 8);
  pass(120);
  const now = list();
  expect(now).toHaveLength(4);
  expect(now.slice(0, 2)).toEqual([parts[8], person]);
  expect(corners(now.slice(2))).toEqual(corners(solid));
  // The light still fits itself to the parts, and nothing else sees the merged ones.
  expect(map.renderList).toHaveLength(10);
  expect(scene.meshes.some((m) => m.name === "ship-shadow-casters")).toBe(
    false,
  );
  root.position.x += 25;
  root.rotation.y += 0.4;
  root.computeWorldMatrix(true);
  expect(corners(list().slice(2))).toEqual(corners(solid));
});

test("a complete bank starts immediately and reuses only the list storage", () => {
  const { scene, list, map, person, pass, bank } = ship(() => 0);
  pass(1);
  const first = list();
  expect(first).toHaveLength(4);
  const visitor = CreateBox("visitor", {}, scene);
  const index = map.renderList!.indexOf(person);
  map.renderList![index] = visitor;
  expect(list()).toBe(first);
  expect(first).toContain(visitor);
  expect(first).not.toContain(person);
  bank.invalidate();
  expect(list()).toBe(map.renderList);
  pass(90);
  expect(list()).toBe(map.renderList);
  pass(1);
  expect(list()).toHaveLength(4);
});

test.each<
  [string, (mesh: Mesh, bank: ReturnType<typeof ship>["bank"]) => void]
>([
  ["hidden", (mesh) => mesh.setEnabled(false)],
  ["out of view", (mesh) => void (mesh.isVisible = false)],
  ["in other paint", (mesh) => void (mesh.material = null)],
  ["with a hole", (mesh) => mesh.setIndices([0, 1, 2])],
  ["said to have moved", (_, bank) => bank.invalidate()],
  ["gone", (mesh) => mesh.dispose()],
])("a part that is %s brings the parts back at once", (_, change) => {
  const { map, parts, bank, list, pass } = ship();
  pass(120);
  expect(list().length).toBeLessThan(5);
  change(parts[2]!, bank);
  expect(list()).toEqual(map.renderList);
  pass(120);
  expect(list().length).toBeLessThan(6);
});

test("hidden skinned casters share one parent refresh and keep their own moving bounds", () => {
  const { scene } = ship();
  const root = new TransformNode("rig", scene);
  const skin = new Skeleton("skin", "skin", scene);
  const parts = [0, 1].map((x) => {
    const part = CreateBox("part", {}, scene);
    part.skeleton = skin;
    part.parent = root;
    part.position.x = x;
    part.isVisible = false;
    part.computeWorldMatrix(true);
    return part;
  });
  const cache = createShadowCasterTransformCache();
  const before = root._childUpdateId;
  root.position.x = 3;
  cache.update(parts);
  cache.refreshHidden();
  expect(root._childUpdateId - before).toBe(1);
  expect(
    parts.map((part) => part.getBoundingInfo().boundingBox.centerWorld.x),
  ).toEqual([3, 4]);
  const rig = root._childUpdateId,
    body = parts[0]!._childUpdateId;
  cache.update(parts);
  cache.refreshHidden();
  expect([root._childUpdateId, parts[0]!._childUpdateId]).toEqual([rig, body]);
  // A lift can move again before the next render ID.
  root.position.x += 1;
  parts[1]!.position.x += 0.125;
  cache.update(parts);
  cache.refreshHidden();
  expect(
    parts.map((part) => part.getBoundingInfo().boundingBox.centerWorld.x),
  ).toEqual([4, 5.125]);
  cache.dispose();
});

test("it leaves the map as it was", () => {
  const { map, merge, list, pass } = ship();
  pass(120);
  const made = list().slice(2) as Mesh[];
  merge.dispose();
  expect(map.getCustomRenderList).toBe(null);
  expect(made.every((mesh) => mesh.isDisposed())).toBe(true);
});

test("hidden as a whole they draw nothing, and are still merged when they come back", () => {
  const { map, root, person, list, pass } = ship();
  pass(120);
  const made = list().slice(2);
  root.setEnabled(false);
  expect(list().filter((mesh) => mesh.isEnabled())).toEqual([person]);
  expect(list()).toEqual(map.renderList);
  root.setEnabled(true);
  expect(list().slice(2)).toEqual(made);
});

test("a live sibling of a fixed deck only updates the changing part of its rig", () => {
  const { root, parts, person, scene } = ship();
  const shipFrame = new TransformNode("ship frame", scene);
  root.parent = shipFrame;
  person.parent = shipFrame;
  person.skeleton = new Skeleton("idle crew", "idle crew", scene);
  const cache = createShadowCasterTransformCache();
  const casters = [...parts, person];
  for (let i = 0; i < 3; i++) cache.update(casters);
  const frame = shipFrame._childUpdateId,
    idle = person._childUpdateId;
  // The skeleton still casts its current pose. A repeated placement does
  // not require the stationary ancestors to compute a new world matrix.
  expect(cache.update(casters).dirty).toBe(true);
  expect([shipFrame._childUpdateId, person._childUpdateId]).toEqual([
    frame,
    idle,
  ]);
  person.position.y += 2;
  cache.update(casters);
  expect(person.worldMatrixFromCache.m[13]).toBe(2);
  expect(shipFrame._childUpdateId).toBe(frame);
  // Even a second write before Babylon advances the render id must be seen.
  shipFrame.position.x = 7;
  cache.update(casters);
  expect(person.worldMatrixFromCache.m[12]).toBe(7);
  person.scalingDeterminant = -1;
  cache.update(casters);
  expect(person.worldMatrixFromCache.m[0]).toBe(-1);
  cache.dispose();
});

test("a thin cargo batch refreshes its own bounds without invalidating a still deck", () => {
  const { scene } = ship();
  const frame = new TransformNode("ship frame", scene);
  const hold = new TransformNode("hold", scene);
  hold.parent = frame;
  const crate = CreateBox("cargo", {}, scene);
  crate.parent = hold;
  crate.metadata = { shipCargoIds: ["box"] };
  const matrices = Float32Array.from(Matrix.Translation(4, 0, 0).m);
  crate.thinInstanceSetBuffer("matrix", matrices, 16, true);
  const cache = createShadowCasterTransformCache();
  const refresh = () => {
    expect(cache.update([crate]).dirty).toBe(true);
    return crate.getBoundingInfo().boundingBox.centerWorld.x;
  };
  expect(refresh()).toBe(4);
  const version = frame._childUpdateId;
  // Same buffer, different placement, even within this render id.
  matrices[12] = 7;
  expect(refresh()).toBe(7);
  expect(frame._childUpdateId).toBe(version);
  frame.position.x = 3;
  expect(refresh()).toBe(10);
  hold.position.x = 1;
  expect(refresh()).toBe(11);
  frame.position.x = 5;
  expect(refresh()).toBe(13);

  // A custom observer or a different kind of thin batch keeps the full refresh.
  const moved = frame._childUpdateId;
  const watcher = crate.onAfterWorldMatrixUpdateObservable.add(() => {});
  expect(refresh()).toBe(13);
  expect(frame._childUpdateId).toBeGreaterThan(moved);
  crate.onAfterWorldMatrixUpdateObservable.remove(watcher);
  crate.metadata = {};
  const previous = frame._childUpdateId;
  refresh();
  expect(frame._childUpdateId).toBeGreaterThan(previous);
  cache.dispose();
});
