import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { Ray } from "@babylonjs/core/Culling/ray";
import {
  createCombatPicker,
  createIndexedPicker,
  primeCombatPick,
} from "./combat-pick";

it("matches triangle picks across rotated batches, foreground actors and replaced furnishing positions", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    scene.activeCamera = new FreeCamera(
      "camera",
      new Vector3(0, 0, -10),
      scene,
    );
    const mesh = CreateSphere("batch", { diameter: 4, segments: 28 }, scene);
    mesh.material = new StandardMaterial("surface", scene);
    mesh.metadata = { authoredStudy: {} };
    mesh.rotation.y = 0.51;
    mesh.scaling.set(1.4, 1, 0.8);
    mesh.computeWorldMatrix(true);
    primeCombatPick(mesh);
    const box = CreateBox("actor", {}, scene);
    box.position.z = -4;
    box.computeWorldMatrix(true);
    const pick = createCombatPicker(scene);
    function compare() {
      for (let x = -4; x <= 5; x += 0.25) {
        const ray = new Ray(new Vector3(x, 0, -10), Vector3.Forward());
        const before = scene.pickWithRay(ray, (m) =>
          m.isEnabled(),
        )?.pickedPoint;
        const after = pick(ray, (m) => m.isEnabled());
        if (before)
          expect(Vector3.Distance(before, after!)).toBeLessThan(0.00001);
        else expect(after).toBeUndefined();
      }
    }
    compare();
    box.setEnabled(false);
    const p = mesh.getVerticesData("position")!.slice();
    for (let i = 0; i < p.length; i += 3) p[i] += 2;
    mesh.setVerticesData("position", p, true);
    compare();
  } finally {
    engine.dispose();
  }
});

function shipScene() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -20), scene);
  const material = new StandardMaterial("surface", scene);
  const ship = new TransformNode("ship", scene);
  ship.position.set(3, -1, 2);
  ship.rotation.set(0.2, 0.7, -0.1);
  const batch = CreateSphere("batch", { diameter: 5, segments: 24 }, scene);
  batch.metadata = { authoredStudy: {} };
  batch.scaling.set(1.3, 0.9, -1.1);
  primeCombatPick(batch);
  // Below the index size, and never tagged as authored.
  const wall = CreateBox("wall", { width: 3, height: 2, depth: 0.2 }, scene);
  wall.position.set(-2, 0, -4);
  const crates = CreateBox("crates", { size: 0.9 }, scene);
  crates.thinInstanceSetBuffer(
    "matrix",
    Float32Array.from(
      [-4, -2, 0, 2, 4].flatMap((x) => [
        ...Matrix.Translation(x, x / 4, -5).asArray(),
      ]),
    ),
    16,
    false,
  );
  crates.thinInstanceEnablePicking = true;
  for (const mesh of [batch, wall, crates]) {
    mesh.parent = ship;
    mesh.material = material;
  }
  return { engine, scene, ship, batch, wall, crates };
}
const usable = (mesh: AbstractMesh) =>
  mesh.isEnabled() && mesh.isVisible && mesh.isPickable;
/** Every ray must agree with Babylon on identity, not only on position. */
function expectParity(scene: Scene, accepts = usable) {
  const pick = createIndexedPicker(scene);
  const seen = new Set<string>();
  for (let x = -4; x <= 9; x += 0.61)
    for (let y = -5; y <= 4; y += 0.57) {
      const ray = new Ray(
        new Vector3(x, y, -20),
        new Vector3(x / 60, -y / 70, 1).normalize(),
      );
      const before = scene.pickWithRay(ray, accepts)!,
        after = pick(ray, accepts);
      expect(after.hit).toBe(before.hit);
      expect(after.pickedMesh?.name).toBe(before.pickedMesh?.name);
      expect(after.faceId).toBe(before.faceId);
      expect(after.thinInstanceIndex).toBe(before.thinInstanceIndex);
      if (!before.hit) continue;
      expect(after.distance).toBeCloseTo(before.distance, 9);
      expect(after.bu).toBeCloseTo(before.bu, 9);
      expect(after.bv).toBeCloseTo(before.bv, 9);
      seen.add(`${after.pickedMesh!.name}:${after.thinInstanceIndex}`);
    }
  return seen;
}

it("returns Babylon's mesh, face and thin instance through moving, hidden and disabled geometry", () => {
  const { engine, scene, ship, batch, wall, crates } = shipScene();
  try {
    const seen = expectParity(scene);
    expect(seen).toContain("batch:-1");
    expect(seen).toContain("wall:-1");
    expect(
      [...seen].filter((id) => id.startsWith("crates:")).length,
    ).toBeGreaterThan(2);
    const before = batch.getAbsolutePosition().clone();
    ship.position.x -= 1.5;
    ship.rotation.y = 0.2;
    scene.render();
    expect(batch.getAbsolutePosition().equals(before)).toBe(false);
    expectParity(scene);
    wall.isPickable = false;
    expect(expectParity(scene)).not.toContain("wall:-1");
    crates.isVisible = false;
    expect(expectParity(scene)).toEqual(new Set(["batch:-1"]));
    batch.setEnabled(false);
    expect(expectParity(scene)).toEqual(new Set());
  } finally {
    engine.dispose();
  }
});

it("follows replaced furnishing buffers, in-place edits and split materials", () => {
  const { engine, scene, batch, wall } = shipScene();
  try {
    // A deleted furnishing collapses its triangles onto one vertex.
    const indices = Uint32Array.from(batch.getIndices()!);
    indices.fill(indices[0], 0, indices.length / 2);
    batch.setIndices(indices, null, true);
    expectParity(scene);
    const moved = Float32Array.from(batch.getVerticesData("position")!);
    for (let i = 1; i < moved.length; i += 3) moved[i] += 1.5;
    batch.setVerticesData("position", moved, true);
    expectParity(scene);
    // Articulated batches rewrite one array and upload it again.
    const joint = Float32Array.from(wall.getVerticesData("position")!);
    wall.setVerticesData("position", joint, true);
    expectParity(scene);
    for (let i = 0; i < joint.length; i += 3) joint[i] += 2;
    wall.updateVerticesData("position", joint, true);
    expectParity(scene);
    const total = batch.getTotalIndices(),
      half = Math.floor(total / 6) * 3;
    batch.releaseSubMeshes();
    new SubMesh(0, 0, batch.getTotalVertices(), 0, half, batch);
    new SubMesh(0, 0, batch.getTotalVertices(), half, total - half, batch);
    expect(expectParity(scene)).toContain("batch:-1");
  } finally {
    engine.dispose();
  }
});

it("keeps the first of two coincident surfaces and stops at a distance limit", () => {
  const { engine, scene, batch } = shipScene();
  try {
    batch.parent = null;
    batch.scaling.setAll(1);
    batch.position.setAll(0);
    for (const mesh of [...scene.meshes])
      if (mesh !== batch) mesh.dispose(false, true);
    batch.material = new StandardMaterial("surface", scene);
    // Coincident copies on both sides of the index and Babylon paths.
    const copy = batch.clone("copy", null) as Mesh;
    copy.metadata = {};
    const skinned = batch.clone("fallback", null) as Mesh;
    skinned.thinInstanceSetBuffer(
      "matrix",
      Float32Array.from(Matrix.Identity().asArray()),
      16,
    );
    skinned.thinInstanceEnablePicking = true;
    const pick = createIndexedPicker(scene);
    const ray = new Ray(new Vector3(0.3, 0.2, -20), Vector3.Forward());
    expect(pick(ray, usable).pickedMesh?.name).toBe("batch");
    scene.meshes.reverse();
    expect(pick(ray, usable).pickedMesh?.name).toBe("fallback");
    const { distance } = pick(ray, usable);
    const only = (mesh: AbstractMesh) => mesh === batch;
    expect(pick(ray, only, distance - 0.01).hit).toBe(false);
    expect(pick(ray, only, distance + 0.01).distance).toBeCloseTo(distance, 9);
  } finally {
    engine.dispose();
  }
});

it("never expands a large authored batch triangle by triangle", () => {
  const { engine, scene, batch } = shipScene();
  try {
    const expand = vi.spyOn(batch, "intersects");
    const read = vi.spyOn(batch, "_generatePointsArray");
    const pick = createIndexedPicker(scene);
    for (let x = -2; x < 6; x += 0.5)
      pick(new Ray(new Vector3(x, 0, -20), Vector3.Forward()), usable);
    expect(expand).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  } finally {
    engine.dispose();
  }
});
