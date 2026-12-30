import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, expect, it } from "vitest";
import { hidesShip, opensForPlayer } from "../see-player";
import { createAtRest, REST_MS } from "./at-rest";
import { sourceOf } from "./joined";

let engine: NullEngine, scene: Scene, owner: TransformNode;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("camera", new Vector3(0, 9, 0), scene);
  owner = new TransformNode("station", scene);
  owner.position.set(40, 2, -7);
  owner.rotation.y = 0.7;
});
afterEach(() => engine.dispose());

const drawn = (parts: readonly AbstractMesh[]) =>
  parts.filter((m) => m.isEnabled() && m.layerMask);
const joined = () =>
  scene.meshes.filter((m) => m.name.endsWith(":joined") && m.isEnabled());
/** The corners of all triangles in the scene, with the way their faces look. */
function corners(meshes: readonly AbstractMesh[]) {
  return meshes
    .flatMap((mesh) => {
      const source = sourceOf(mesh),
        at = source.getVerticesData("position")!,
        way = source.getVerticesData("normal")!,
        place = mesh.computeWorldMatrix(true),
        turn = place.clone().invert().transpose();
      return Array.from(source.getIndices()!, (p) =>
        [
          Vector3.TransformCoordinates(Vector3.FromArray(at, p * 3), place),
          Vector3.TransformNormal(
            Vector3.FromArray(way, p * 3),
            turn,
          ).normalize(),
        ]
          .flatMap((v) => v.asArray())
          .map((v) => Math.round(v * 100) / 100 || 0)
          .join(),
      );
    })
    .sort();
}

function stand(asInstance = false) {
  const steel = new StandardMaterial("steel", scene),
    glass = new StandardMaterial("glass", scene);
  glass.alpha = 0.4;
  const kinds = ["base", "arm", "lid", "pane", "gate"].map((name, i) => {
    const source = MeshBuilder.CreateCylinder(
      name,
      { height: 1 + i, diameter: 1, tessellation: 5 },
      scene,
    );
    source.isVisible = false;
    source.material = name === "pane" ? glass : steel;
    source.metadata = { role: "environment", seePlayer: true };
    if (name === "gate") source.metadata.seeShip = true;
    return source;
  });
  const parts = Array.from({ length: 3 }, (_, berth) =>
    kinds.map((source, i) => {
      const node = new TransformNode(`berth-${berth}`, scene),
        copy = source.createInstance(`${source.name}-${berth}`);
      node.parent = owner;
      node.position.set(berth * 9, 0, i * 3);
      node.rotation.y = berth;
      node.scaling.z = i === 1 ? 0.4 : 1;
      copy.parent = node;
      return copy;
    }),
  ).flat();
  const rest = createAtRest("docks", owner, asInstance);
  let now = 0;
  /** Pictures for so many seconds. */
  const run = async (seconds: number) => {
    let changed = 0;
    for (const end = now + seconds * 1000; now < end; now += 100) {
      if (rest.update(parts, now)) changed++;
      scene.render();
      await Promise.resolve();
    }
    return changed;
  };
  return { parts, rest, run };
}

it("draws what stands still as one mesh, with every triangle in its place", async () => {
  const { parts, run } = stand(),
    before = corners(parts);
  expect(await run(REST_MS / 1000)).toBe(0);
  expect(drawn(parts)).toHaveLength(15);
  // Settled, joined and its shader built.
  expect(await run(6)).toBe(1);
  // Glass is sorted by itself; the only kind that opens for the ship gains nothing alone.
  const left = drawn(parts);
  expect(new Set(left.map((m) => sourceOf(m).name))).toEqual(
    new Set(["pane", "gate"]),
  );
  const [one, ...more] = joined();
  expect(more).toHaveLength(0);
  expect(corners([one!, ...left])).toEqual(before);
  expect(one!.material).toBe(parts[0]!.material);
  expect(opensForPlayer(one!)).toBe(true);
  expect(hidesShip(one!)).toBe(false);
  expect(await run(5)).toBe(0);
});

it("gives every part back at once when one moves, goes or fades", async () => {
  const { parts, rest, run } = stand(),
    [base, arm] = parts;
  const settled = async (alone: number) => {
    await run(8);
    expect(joined()).toHaveLength(1);
    expect(drawn(parts)).toHaveLength(alone);
  };
  await settled(6);
  // It moves for some seconds: the others are joined again without it.
  const arms = arm!.parent as TransformNode;
  for (let i = 0; i < 60; i++) {
    arms.scaling.z += 0.01;
    await run(0.1);
    if (!i) {
      expect(joined()).toHaveLength(0);
      expect(drawn(parts)).toHaveLength(15);
    }
  }
  expect(joined()).toHaveLength(1);
  expect(drawn(parts)).toHaveLength(7);
  expect(arm!.layerMask).toBeTruthy();
  const now = corners(parts);
  await settled(6);
  expect(corners([...joined(), ...drawn(parts)])).toEqual(now);

  base!.setEnabled(false);
  await run(0.1);
  expect(joined()).toHaveLength(0);
  expect(drawn(parts)).toHaveLength(14);
  base!.setEnabled(true);
  await settled(6);

  base!.sourceMesh.visibility = 0.5;
  await run(0.1);
  expect(joined()).toHaveLength(0);
  base!.sourceMesh.visibility = 1;
  await settled(6);

  // Nothing of it is left, and every part is itself again.
  rest.dispose();
  expect(drawn(parts)).toHaveLength(15);
  expect(scene.meshes.some((m) => m.name.endsWith(":joined"))).toBe(false);
  expect(scene.meshes.filter((m) => m instanceof Mesh)).toHaveLength(5);
});

it("keeps the instanced gun program with one visible copy until the parts move", async () => {
  const { parts, rest, run } = stand(true);
  const before = corners(parts);
  expect(await run(6)).toBe(1);
  const [source] = joined() as Mesh[];
  expect(source!.isVisible).toBe(false);
  expect(source!.instances).toHaveLength(1);
  const copy = source!.instances[0]!;
  expect(copy.isEnabled()).toBe(true);
  expect(copy.isVisible).toBe(true);
  expect(copy.isPickable).toBe(false);
  expect(copy.layerMask).toBe(source!.layerMask);
  expect(opensForPlayer(copy)).toBe(true);
  expect(corners([copy, ...drawn(parts)])).toEqual(before);
  parts[0]!.position.x++;
  await run(0.1);
  expect(copy.isDisposed()).toBe(true);
  expect(source!.isDisposed()).toBe(true);
  expect(drawn(parts)).toHaveLength(parts.length);
  await run(6);
  rest.dispose();
  expect(scene.meshes.some((m) => m.name.includes(":joined"))).toBe(false);
});

it("breaks joined meshes when a shared ancestor is disabled, reparented, or moved", async () => {
  const { parts, rest, run } = stand();
  await run(8);
  expect(joined()).toHaveLength(1);
  const sharedParent = parts[0]!.parent as TransformNode;
  sharedParent.setEnabled(false);
  await run(0.1);
  expect(joined()).toHaveLength(0);
  sharedParent.setEnabled(true);
  await run(8);
  expect(joined()).toHaveLength(1);
  const wrapper = new TransformNode("wrapper", scene);
  wrapper.parent = owner;
  sharedParent.parent = wrapper;
  await run(0.1);
  expect(joined()).toHaveLength(0);
  await run(8);
  expect(joined()).toHaveLength(1);
  wrapper.position.x = 2;
  await run(0.1);
  expect(joined()).toHaveLength(0);
  rest.dispose();
});
