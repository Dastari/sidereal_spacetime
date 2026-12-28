import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import "@babylonjs/core/Meshes/thinInstanceMesh";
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
import { createWreckHull, tornMesh } from "./wreck-hull";
import { inTear, tear, tearsOf } from "./wreck-tears";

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
  const hole = tear(
      [1, 1],
      [
        [-1, 0.2],
        [2.6, -0.4],
        [3, 1.7],
        [0.4, 2.4],
      ],
      1,
    ),
    { value } = finish(tornMesh(plate, Matrix.Identity(), [hole], () => 1)),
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
  const { outline } = hole,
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
      for (const one of tears)
        expect(inTear(one, hatch[0], -hatch[1], 0.6), id).toBe(false);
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

test("the own ship, made of single meshes, is torn too, without its lost gun, and is whole again", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("ship", scene),
    hull = MeshBuilder.CreateGround(
      "own hull",
      { width: 14, height: 22, subdivisions: 8 },
      scene,
    ),
    rooms = MeshBuilder.CreateGround("own rooms", { width: 5 }, scene);
  for (const mesh of [hull, rooms]) {
    mesh.parent = root;
    mesh.material = new PBRMaterial(mesh.name, scene);
    mesh.metadata = { role: "hull", authoredStudy: { placementRanges: [] } };
  }
  const lamp = MeshBuilder.CreateBox("own lamp", { size: 1 }, scene),
    fans = MeshBuilder.CreateBox("own fans", { size: 1 }, scene);
  lamp.position.set(-6, 0, 9);
  for (const mesh of [lamp, fans]) mesh.parent = root;
  lamp.material = new PBRMaterial("emit_a", scene);
  fans.material = hull.material;
  scene.getEngine().getCaps().instancedArrays = true;
  fans.thinInstanceAdd(Matrix.Translation(-6, 0, 8));
  fans.metadata = { instancedJoints: [{}] };
  // Seen from outside its rooms are switched off.
  rooms.setEnabled(false);
  let picture = 0;
  scene.getFrameId = () => picture++;
  const layer = createShipWoundLayer(
    scene,
    root,
    prefabById("fed.s.wren-plan")!,
    catalog,
  );
  let news = 0;
  const run = (text: string, from: number) => {
    for (let i = 0; i < 300; i++) news += +layer.set(text, from + i * 16);
  };
  run("||x", 5000);
  const torn = hull.getChildMeshes()[0]!;
  expect(torn.isEnabled() && torn.isVisible && torn.layerMask).toBeTruthy();
  expect(hull.layerMask).toBe(0);
  // One mesh is not a copy: that would need a shader of its own.
  expect(torn.getClassName()).toBe("Mesh");
  // The list of parts goes with the triangles of the whole mesh.
  expect(torn.metadata.authoredStudy).toBeUndefined();
  expect(rooms.getChildMeshes()).toHaveLength(0);
  // A lamp still goes dark with the ship, and the fans are blown out of their rings.
  expect(lamp.getChildMeshes()[0]!.material).toBe(lamp.material);
  expect(fans.layerMask).toBe(0);
  expect(fans.getChildMeshes().map((m) => m.name)).toEqual([]);
  // It rests: nothing is said to have changed when nothing has.
  news = 0;
  run("||x", 20_000);
  expect(news).toBe(0);
  // A gun that is left out of the hull now is left out of the torn one as well.
  const before = torn.getTotalIndices();
  hull.setIndices(hull.getIndices()!.slice(0, 300));
  run("|turret|x", 40_000);
  const next = hull.getChildMeshes().find((m) => m.isEnabled())!;
  expect(next.getTotalIndices()).toBeLessThan(before);
  layer.set("", 60_000);
  layer.set("", 60_016);
  expect(hull.layerMask && fans.layerMask).not.toBe(0);
  expect(hull.getChildMeshes().filter((m) => m.isEnabled())).toHaveLength(0);
  scene.dispose();
});

test("the torn machines of a wreck are drawn together, where they stood, until one of them goes", () => {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("ship", scene),
    paint = new PBRMaterial("paint", scene),
    // Each has its own paint, but they are the same.
    model = (name: string, size: number) => {
      const made = MeshBuilder.CreateBox(name, { size }, scene);
      made.material = paint.clone(`paint of ${name}`);
      made.material.metadata = { sameAs: "machine" };
      made.isVisible = false;
      return made;
    },
    [fan, gun] = [model("fan", 0.5), model("gun", 0.9)],
    parts = [fan, gun, fan, gun].map((source, i) => {
      const part = source!.createInstance(`part ${i}`),
        stand = Matrix.Translation(2 * i - 3, 3, i - 1);
      part.parent = root;
      part.position.set(2 * i - 3, 3.2, i - 1);
      part.rotation.y = i;
      // One is mirrored.
      if (i === 3) part.scaling.x = -1;
      part.metadata = {
        ...{ role: "remote", orbitalJoint: "yaw", orbitalFrame: stand },
      };
      return part;
    });
  root.position.set(40, 0, -7);
  root.rotation.y = 0.6;
  const hull = createWreckHull(
      ...([root, new TransformNode("wounds", scene), () => []] as const),
      { radiusM: 10, engines: [] },
    ),
    /** One picture with a step of work: tearing them, or putting them together. */
    step = (join = true) => {
      (hull.work() ?? (join ? hull.join() : undefined))?.next();
      return hull.show();
    };
  const drawn = () =>
    root
      .getChildMeshes()
      .filter(
        (m) =>
          m.name.endsWith(":torn") &&
          m.isVisible &&
          m.isEnabled() &&
          m.layerMask,
      ) as InstancedMesh[];
  const placed = (node: TransformNode): void => {
    if (node.parent) placed(node.parent as TransformNode);
    node.computeWorldMatrix(true);
  };
  /** Each triangle in the world, and which way round it is seen. */
  const triangles = () =>
    drawn()
      .flatMap((mesh) => {
        placed(mesh);
        const p = mesh.getVerticesData("position")!,
          world = mesh.getWorldMatrix(),
          at = mesh.getIndices()!,
          mirrored = world.determinant() < 0,
          corner = (i: number) =>
            Vector3.TransformCoordinates(
              Vector3.FromArray(p, at[i]! * 3),
              world,
            );
        return Array.from({ length: at.length / 3 }, (_, t) => {
          const [a, b, c] = [0, 1, 2].map((k) => corner(3 * t + k)) as [
              Vector3,
              Vector3,
              Vector3,
            ],
            front = Vector3.Cross(b.subtract(a), c.subtract(a)).scale(
              mirrored ? -1 : 1,
            ),
            middle = a.add(b).add(c);
          return [middle, front]
            .flatMap((v) => v.asArray())
            .map((n) => (Math.round(n * 1000) / 1000 + 0).toFixed(2))
            .join();
        });
      })
      .sort();
  while (hull.work()) step(false);
  step(false);
  const single = triangles();
  expect(drawn()).toHaveLength(4);
  // Whoever was drawn as copies holds the places of the copies beside its corners. Only the card has them.
  const onCard = scene
    .getEngine()
    .createDynamicVertexBuffer(new Float32Array(64));
  for (const mesh of new Set(drawn().map((copy) => copy.sourceMesh)))
    for (const row of [0, 1, 2, 3])
      mesh.setVerticesBuffer(
        new VertexBuffer(scene.getEngine(), onCard, `world${row}`, {
          ...{ updatable: true, stride: 16, instanced: true },
          ...{ offset: row * 4, size: 4 },
        }),
      );
  for (let k = 0; k < 200; k++) {
    // The wreck drifts on meanwhile.
    root.position.x += 0.01;
    step();
  }
  root.position.x = 40;
  expect(drawn()).toHaveLength(1);
  expect(triangles()).toEqual(single);
  // Now nothing changes any more.
  expect(hull.join()).toBeUndefined();
  expect(step()).toBe(false);
  // One is not shown any more: the others stay, and find together again.
  parts[1]!.setEnabled(false);
  step();
  expect(drawn()).toHaveLength(3);
  for (let k = 0; k < 200; k++) step();
  expect(drawn()).toHaveLength(1);
  // Another version of the ship takes the place of all of them.
  for (const part of parts) part.isVisible = false;
  step();
  expect(drawn()).toHaveLength(0);
  for (const part of parts) part.isVisible = true;
  step();
  expect(drawn()).toHaveLength(1);
  // Whole again, and nothing is left over.
  hull.hide();
  expect(drawn()).toHaveLength(0);
  expect(scene.meshes.filter((m) => m.name === "wreck-parts:torn")).toEqual([]);
  scene.dispose();
});
