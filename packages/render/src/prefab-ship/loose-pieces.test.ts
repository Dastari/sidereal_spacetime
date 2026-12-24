import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import { dressShip } from "@sidereal/sim/ship-dresser";
import { vesselPieces } from "@sidereal/sim/vessel-edit";
import {
  authoredTemplateComponents,
  authoredTemplateObjects,
} from "./authored-template-objects";
import { prefabToShipLocal, transformPoint } from "./frames";
import { createHiddenPieces, looseMatrix, looseModel } from "./loose-pieces";

it("shows a loose piece exactly where the ship shows it once it is built in", () => {
  const catalog = defaultPrefabComponentCatalog(),
    ship = prefabById("fed.s.wren-plan")!,
    dressed = dressShip(ship, { catalog });
  // Lopsided, so a wrong turn or a mirror cannot hide.
  const box = {
    boundsMin: [-0.3, -0.2, 0] as [number, number, number],
    boundsMax: [0.4, 0.3, 0.7] as [number, number, number],
  };
  const any = { get: () => box } as never;
  const built = [
    ...authoredTemplateObjects(dressed, any, true),
    ...authoredTemplateComponents(dressed, any, true),
  ];
  const chair = ship.fixtures!.some((f) => f.design.endsWith("pilot-seat"));
  let compared = 0;
  for (const piece of vesselPieces(ship, catalog)) {
    if (piece.kind !== "part" && piece.kind !== "furniture") continue;
    const { prop } = looseModel(piece.what, chair),
      row = built.find(({ object }) =>
        ["furnishing:", "mount:"].some((kind) => object === kind + piece.id),
      );
    if (!prop || !row) continue;
    expect(prop).toBe(row.piece);
    const loose = looseMatrix(
      { piece, ship, catalog },
      // The same box as it lies in the file: Y up.
      [-0.3, 0, -0.3, 0.4, 0.7, 0.2],
      true,
    );
    for (const [x, y, z] of [
      [0.4, 0.3, 0.7],
      [-0.3, 0.1, 0.2],
    ] as const) {
      const at = row.matrix
        .slice(0, 3)
        .map((r) => r[0]! * x + r[1]! * y + r[2]! * z + r[3]!);
      const wanted = prefabToShipLocal(
        at as [number, number, number],
        prefabOrigin(ship),
      );
      transformPoint(loose, [x, z, -y]).forEach((v, i) =>
        expect(v, piece.id).toBeCloseTo(wanted[i]!, 5),
      );
    }
    compared++;
  }
  expect(compared).toBeGreaterThan(4);
});

it("leaves a built piece out, and puts it back as it was", () => {
  const scene = new Scene(new NullEngine()),
    ship = new TransformNode("ship", scene),
    mesh = new Mesh("batch", scene);
  mesh.parent = ship;
  const data = new VertexData();
  data.positions = Array.from({ length: 27 }, (_, i) => i);
  data.indices = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  data.applyToMesh(mesh, true);
  mesh.metadata = {
    authoredStudy: {
      placementRanges: [
        "furnishing:table",
        "mount:table-2",
        "furnishing:chair",
      ].map((object, i) => ({ object, indexStart: i * 3, indexCount: 3 })),
    },
  };
  const hide = createHiddenPieces(ship),
    now = () => [...mesh.getIndices()!];
  hide(["table-2"]);
  expect(now()).toEqual([0, 1, 2, 3, 3, 3, 6, 7, 8]);
  hide(["table"]);
  expect(now()).toEqual([0, 0, 0, 3, 4, 5, 6, 7, 8]);
  hide([]);
  expect(now()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  scene.dispose();
});
