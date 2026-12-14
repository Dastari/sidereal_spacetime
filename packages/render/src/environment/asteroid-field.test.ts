import { createSpaceEnvironment, type SpaceBodyState } from "./index";
import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import {
  createAsteroidField,
  rubbleContacts,
  asteroidMesh,
  asteroidMaterial,
} from "./asteroid-field";
import { buildAsteroid } from "./asteroid-voxel";

test.each([true, false])(
  "field shares geometry without coupling contact transforms or lifetime (instances=%s)",
  (useInstances) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const root = new TransformNode("environment", scene);
    const add = createAsteroidField(root, useInstances);
    const first = add({ id: "a", seed: 5, radius: 2 }, 2);
    const second = add({ id: "b", seed: 5, radius: 9 }, 2);
    const a = first.getChildMeshes()[0],
      b = second.getChildMeshes()[0];
    expect(a instanceof InstancedMesh).toBe(useInstances);
    expect(a.material).toBe(b.material);
    expect(a.getIndices()).toBe(b.getIndices());
    expect(first.scaling.x).toBe(2);
    expect(second.scaling.x).toBe(9);
    first.position.set(2, 3, -6);
    expect(second.position.asArray()).toEqual([0, 0, 0]);
    first.dispose(false, false);
    expect(b.isEnabled()).toBe(true);
    expect(b.isPickable && b.isVisible).toBe(true);
    expect(
      add({ id: "c", seed: 5, radius: 9 }, 0)
        .getChildMeshes()[0]
        .getTotalVertices(),
    ).toBeGreaterThan(b.getTotalVertices());
    root.dispose(false, true);
    expect(scene.meshes).toHaveLength(0);
    scene.dispose();
    engine.dispose();
  },
);

test("XY cuts at positive Y remove only the corresponding negative Z columns", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  new FreeCamera("camera", new Vector3(0, 2, -1), scene);
  const data = buildAsteroid({
    seed: 941,
    resolution: 48,
    mineral: "iron",
    cuts: [{ x: 0, y: 0.31, radius: 0.2 }],
  });
  const mesh = asteroidMesh(data, asteroidMaterial(scene));
  mesh.computeWorldMatrix(true);
  const hit = (z: number) =>
    scene.pickWithRay(new Ray(new Vector3(0.01, 2, z), Vector3.Down()))?.hit;
  expect(hit(-0.31)).toBe(false);
  expect(hit(0.31)).toBe(true);
  scene.dispose();
  engine.dispose();
});

test("live environment keeps XY contact transforms and switches LOD only on visual changes", async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const camera = new FreeCamera("flight", Vector3.Zero(), scene);
  const environment = createSpaceEnvironment(scene);
  await environment.ready;
  const body: SpaceBodyState = {
    kind: "asteroid",
    id: "field-rock",
    appearance: "stone",
    x: 101,
    y: 100,
    height: 2,
    vx: 0,
    vy: 0,
    omega: 0,
    seed: 5,
    radius: 3,
    heading: 0.57,
  };
  const options = {
    id: "deep-space",
    x: 100,
    y: 300,
    enabled: true,
    dt: 1 / 60,
    reducedMotion: false,
    bodies: [body],
  };
  environment.update(options);
  const current = () =>
    scene.getTransformNodeByName("physical-asteroid-field-rock")!;
  const far = current(),
    count = far.getChildMeshes()[0].getTotalVertices();
  expect(far.position.asArray()).toEqual([1, 2, 200]);
  expect(far.rotation.y).toBe(0.57);
  expect(far.metadata.bodyId).toBe("field-rock");
  body.x += 0.5;
  environment.update(options);
  expect(current()).toBe(far);
  camera.position.z = 198;
  environment.update(options);
  const near = current();
  expect(far.isDisposed()).toBe(true);
  expect(near.getChildMeshes()[0].getTotalVertices()).toBeGreaterThan(count);
  environment.update({ ...options, bodies: [] });
  expect(near.isDisposed()).toBe(true);
  environment.dispose();
  scene.dispose();
  engine.dispose();
});

test("studio rubble is seeded, separated and outside the fragment envelope", () => {
  const field = rubbleContacts(941);
  expect(field).toEqual(rubbleContacts(941));
  expect(field).not.toEqual(rubbleContacts(942));
  expect(field.length).toBe(43);
  for (const [i, body] of field.entries()) {
    expect(Math.hypot(body.x, body.y) - body.radius).toBeGreaterThanOrEqual(
      2.16,
    );
    for (const p of field.slice(i + 1)) {
      if (Math.hypot(p.x - body.x, p.y - body.y) < p.radius + body.radius)
        throw Error("Overlapping rubble");
    }
  }
});
