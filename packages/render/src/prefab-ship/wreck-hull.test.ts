import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { prefabById, SHIP_PLANS } from "@sidereal/content/prefabs";
import { canOccupyDeck } from "@sidereal/sim/construction-collision";
import { hullSurfaceAt, prefabEvaModel } from "@sidereal/sim/eva";
import { prefabComponentCatalogFor } from "@sidereal/sim/prefab-catalog";
import { prefabWalkFrame } from "@sidereal/sim/prefab-construction";
import { createShipWoundLayer } from "./ship-wounds";
import { createRemoteDarkness } from "./remote-dark";
import { wreckFloor } from "./wreck-floor";
import { tearsOf, tornMesh } from "./wreck-hull";

const catalog = prefabComponentCatalogFor("ship-components-v1@4");
function finish<T>(work: Generator<void, T>) {
  for (let steps = 1; ; steps++) {
    const { done, value } = work.next();
    if (done) return { value: value as T, steps };
  }
}

test("a mesh loses exactly what lies in the hole, and its paint is burnt", () => {
  const scene = new Scene(new NullEngine()),
    plate = MeshBuilder.CreateGround(
      "plate",
      { width: 10, height: 10, subdivisions: 3 },
      scene,
    );
  plate.setVerticesData(
    "color",
    new Float32Array(plate.getTotalVertices() * 4).fill(0.8),
  );
  const [hole] = tearsOf(
      { hull: [], radiusM: 5 } as never,
      [{ at: [1, -1], half: [2, 1.5], angle: 0.3 }],
      () => true,
    ),
    { value } = finish(tornMesh(plate, Matrix.Identity(), [hole!], () => 1)),
    { positions: p, indices, data } = value!;
  const area = (at: (i: number) => readonly number[], n: number) => {
    let sum = 0;
    for (let i = 0; i < n; i += 3) {
      const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
      sum +=
        Math.abs(
          (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!),
        ) / 2;
    }
    return sum;
  };
  const { outline } = hole!,
    gone = area(
      (i) => (i % 3 ? outline[((i / 3) | 0) + (i % 3)]! : outline[0]!),
      (outline.length - 2) * 3,
    );
  expect(
    area((i) => [p[indices[i]! * 3]!, p[indices[i]! * 3 + 2]!], indices.length),
  ).toBeCloseTo(100 - gone, 3);
  const { values } = data.get("color")!;
  for (let i = 0; i < values.length; i += 4) {
    expect(values[i]).toBeLessThan(0.1);
    // Not a colour but the finish of the surface.
    expect(values[i + 3]).toBeCloseTo(0.8);
  }
  scene.dispose();
});

test("every ship breaks at its edge, so that its outline tells it from far away", () => {
  for (const { id } of SHIP_PLANS) {
    const doc = prefabById(id)!,
      hull = prefabEvaModel(doc, catalog),
      tears = tearsOf(hull, [], () => true),
      beyond = tears.filter(({ outline }) => {
        const inside = outline.filter(
          ([x, z]) => hullSurfaceAt(hull, [x, -z]) !== undefined,
        ).length;
        return inside > 0 && inside < outline.length;
      });
    expect(beyond.length, id).toBeGreaterThan(2);
    // An outer door keeps its wall.
    for (const { hatch } of hull.entries)
      for (const { at, reach } of tears)
        expect(
          Math.hypot(at[0] - hatch[0], at[1] + hatch[1]),
          id,
        ).toBeGreaterThan(reach);
  }
});

test("what lies on the deck of a wreck is low and never inside of a wall or a machine", () => {
  const doc = prefabById("fed.m.wayfarer-plan")!,
    hull = prefabEvaModel(doc, catalog),
    tears = tearsOf(hull, [{ at: [0, 3], half: [3, 2], angle: 0 }], () => true),
    { value, steps } = finish(
      wreckFloor(doc, catalog, tears, [[0.4, 0.4, 0.4, 1]]),
    ),
    frame = prefabWalkFrame(doc, catalog),
    { positions } = value.metal;
  expect(steps).toBeGreaterThan(20);
  expect(positions.length).toBeGreaterThan(900);
  let inside = 0;
  for (let i = 0; i < positions.length; i += 3) {
    expect(positions[i + 1]).toBeLessThan(0.45);
    const at = { shipId: frame.shipId, deckId: frame.deckId };
    if (
      !canOccupyDeck(
        frame,
        { ...at, position: [positions[i]!, -positions[i + 2]!] },
        0.01,
      )
    )
      inside++;
  }
  expect(inside).toBe(0);
});

test("whoever comes later sees the torn hull, and a ship that is saved is whole again", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("ship", scene),
    source = MeshBuilder.CreateGround(
      "hull",
      { width: 14, height: 22, subdivisions: 8 },
      scene,
    );
  source.material = new PBRMaterial("paint", scene);
  source.isVisible = false;
  const shown = source.createInstance("hull of one ship") as InstancedMesh;
  shown.parent = root;
  shown.position.y = 3;
  let picture = 0;
  scene.getFrameId = () => picture++;
  const layer = createShipWoundLayer(
    scene,
    root,
    prefabById("fed.s.wren-plan")!,
    catalog,
    { exteriorOnly: true },
  );
  // Never whole, also not while it is still being torn.
  for (let i = 0; i < 3; i++) layer.set("||x", 5000 + i * 16);
  expect(shown.layerMask).toBe(0);
  for (let i = 0; i < 400; i++) layer.set("||x", 5100 + i * 16);
  const twin = shown.getChildMeshes()[0] as InstancedMesh;
  expect(shown.layerMask).toBe(0);
  expect(twin.layerMask).not.toBe(0);
  expect(twin.sourceMesh.getTotalIndices()).not.toBe(source.getTotalIndices());
  expect(scene.meshes.filter((m) => m.name.endsWith(":bones"))).toHaveLength(1);
  // The far version of a ship gets its paint late: the torn one then as well.
  source.material = new PBRMaterial("late paint", scene);
  const unlit = new PBRMaterial("late paint without its lights", scene);
  source.metadata = { role: "remote", unlit };
  for (let i = 0; i < 100; i++) layer.set("||x", 11500 + i);
  const [late] = shown.getChildMeshes() as InstancedMesh[];
  expect(late!.sourceMesh.material!.name).toBe("late paint");
  // Its lights go out, its paint stays: without a paint it would be drawn white.
  const darkness = createRemoteDarkness(scene);
  for (let i = 0; i < 3; i++) darkness.apply(root, "federation", true, true);
  const dark = late!.getChildMeshes()[0] as InstancedMesh;
  expect(dark.sourceMesh.material).toBe(unlit);
  darkness.apply(root, "federation", false);
  layer.set("", 12000);
  layer.set("", 12016);
  expect(shown.layerMask).not.toBe(0);
  expect(late!.isDisposed()).toBe(true);
  scene.dispose();
});
