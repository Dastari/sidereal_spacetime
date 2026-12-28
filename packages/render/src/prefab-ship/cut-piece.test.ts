import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { expect, test } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { boxCut, cutPiece, cutting } from "./cut-piece";

function ship() {
  const scene = new Scene(new NullEngine()),
    root = new TransformNode("ship", scene),
    layer = new TransformNode("layer", scene),
    hull = MeshBuilder.CreateBox("hull", { size: 4 }, scene);
  root.position.set(100, 0, -40);
  root.rotation.y = 0.7;
  layer.parent = hull.parent = root;
  hull.material = new PBRMaterial("armour", scene);
  hull.setVerticesData("shipSkin", new Float32Array(48).fill(0.5), false, 2);
  scene.render = () => {};
  return { scene, root, layer, hull };
}
/** Volume by its faces, which is right only while all of them look outwards. */
function facing(mesh: AbstractMesh) {
  const p = mesh.getVerticesData("position")!,
    n = mesh.getVerticesData("normal")!,
    at = (a: ArrayLike<number>, i: number) =>
      new Vector3(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]),
    index = mesh.getIndices()!,
    signs = new Set<number>();
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => at(p, index[i + k]!)),
      face = Vector3.Cross(b!.subtract(a!), c!.subtract(a!));
    if (face.length() > 1e-6)
      signs.add(Math.sign(Vector3.Dot(face, at(n, index[i]!))));
  }
  return [...signs];
}

test("a piece is the armour of the ship as it lies there, with its paint and no more than the cut", () => {
  const { root, layer, hull } = ship();
  // One corner of the box, on a ship that is turned and far from the origin.
  const node = cutPiece(
      root,
      layer,
      boxCut(new Vector3(2, 2, 2), 0.5, 1, 1.4, 3),
      "remote",
    )!,
    [piece] = node.getChildMeshes().filter((m) => m.isVisible);
  expect(piece!.material).toBe(hull.material);
  const positions = piece!.getVerticesData("position")!,
    axis = (k: number) => positions.filter((_, i) => i % 3 === k);
  expect(Math.min(...axis(0))).toBeCloseTo(-0.5);
  expect(Math.max(...axis(0))).toBeCloseTo(0);
  expect(Math.min(...axis(1))).toBeCloseTo(-0.6);
  expect(Math.min(...axis(2))).toBeCloseTo(-1);
  // What the shader of the hull reads is there for each corner.
  expect(piece!.getVerticesData("shipSkin")).toHaveLength(
    (positions.length / 3) * 2,
  );
  // It shares the shader of the torn hull, which has colours in its corners.
  expect(new Set(piece!.getVerticesData("color"))).toEqual(new Set([1]));
  expect(facing(piece!)).toEqual(facing(hull));
  expect(
    cutPiece(root, layer, boxCut(new Vector3(9, 2, 0), 1, 1, 0, 3), "remote"),
  ).toBeUndefined();
});

test("a part that is drawn mirrored does not come off inside out", () => {
  const { root, layer, hull } = ship(),
    right = facing(hull);
  hull.scaling.x = -1;
  const node = cutPiece(
    root,
    layer,
    boxCut(new Vector3(2, 2, 2), 0.5, 1, 1.4, 3),
    "equipment",
  )!;
  expect(facing(node.getChildMeshes()[0]!)).toEqual(right);
});

test("what the graphics card is told for each copy of a mesh is not cut", () => {
  const { root, layer, hull, scene } = ship();
  hull.setVerticesBuffer(
    new VertexBuffer(scene.getEngine(), new Float32Array(16), "world0", {
      instanced: true,
      size: 4,
      stride: 16,
    }),
  );
  const [piece] = cutPiece(
    root,
    layer,
    boxCut(new Vector3(2, 2, 2), 0.5, 1, 1.4, 3),
    "equipment",
  )!.getChildMeshes();
  expect(piece!.isVerticesDataPresent(VertexBuffer.PositionKind)).toBe(true);
  expect(piece!.isVerticesDataPresent("world0")).toBe(false);
});

test("a piece of a large hull is cut in many small steps, also when the ship leaves the part out meanwhile", () => {
  const { scene, root, layer, hull } = ship(),
    large = MeshBuilder.CreateGround(
      ...(["large", { width: 40, height: 40, subdivisions: 150 }] as const),
      scene,
    ),
    cut = boxCut(new Vector3(6, 0, 3), 2, 3, -1, 1);
  large.material = hull.material;
  large.parent = root;
  const corners = (node?: TransformNode) =>
      node!.getChildMeshes()[0]!.getTotalVertices(),
    whole = corners(cutPiece(root, layer, cut, "equipment"));
  const work = cutting(root, layer, cut, "equipment");
  work.next();
  large.dispose();
  let steps = 1,
    step = work.next();
  for (; !step.done; step = work.next()) {
    steps++;
    // Nobody sees half a piece.
    expect(
      layer.getChildTransformNodes(true).filter((n) => n.isEnabled(false)),
    ).toHaveLength(1);
  }
  expect(steps).toBeGreaterThan(30);
  expect(corners(step.value)).toBe(whole);
  // Given up half way it leaves nothing behind.
  const nodes = scene.getNodes().length,
    other = cutting(
      root,
      layer,
      boxCut(new Vector3(2, 2, 2), 1, 1, 1, 3),
      "remote",
    );
  while (scene.getNodes().length === nodes) other.next();
  other.return(undefined);
  expect(scene.getNodes().length).toBe(nodes);
});
