import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { createMagazineStock } from "./magazine-stock";

it("shows as many missiles in a magazine as there are in it", () => {
  const scene = new Scene(new NullEngine()),
    mesh = new Mesh("stock", scene),
    data = new VertexData(),
    // Three rows of six, a triangle for each.
    at = Array.from({ length: 18 }, (_, i) => [
      ((i % 6) - 2.5) * 0.413,
      (Math.floor(i / 6) - 1) * 0.487,
    ]);
  data.positions = at.flatMap(([x, z]) => [x, 1, z, x + 0.1, 1, z, x, 1.2, z]);
  data.indices = at.flatMap((_, i) => [i * 3, i * 3 + 1, i * 3 + 2]);
  data.applyToMesh(mesh);
  mesh.metadata = {
    orbitalJoint: "stock",
    orbitalPiece: "module.magazine.missile.lg",
    orbitalFrame: Matrix.Identity(),
    authoredStudy: { placementRanges: [{ object: "mount:mag" }] },
  };
  const stock = createMagazineStock(),
    view = {},
    // Forty places, `53` is one with a missile.
    show = (n: number) =>
      stock.update(view, () => [mesh], [
        {
          rackId: "ship:deck:mag/ammo",
          slotId: "",
          definitionId: "53".repeat(n) + "..".repeat(40 - n),
        },
      ]),
    seen = () => [...new Set(mesh.getIndices())].map((i) => at[~~(i / 3)]![1]!);
  expect(show(40)).toBe(false);
  expect(show(20)).toBe(true);
  expect(mesh.getTotalIndices()).toBe(9 * 3);
  // The front row went first.
  expect(Math.min(...seen())).toBe(0);
  show(1);
  expect(mesh.getTotalIndices()).toBe(3);
  show(0);
  expect(new Set(mesh.getIndices()).size).toBe(1);
  show(40);
  expect(mesh.getTotalIndices()).toBe(18 * 3);
  scene.dispose();
});
