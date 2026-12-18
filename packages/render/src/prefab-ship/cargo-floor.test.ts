import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { prefabById } from "@sidereal/content/prefabs";
import { prefabCargoGrids, prefabOrigin } from "@sidereal/content/ship-prefab";
import { attachCargoFloor, cargoPigments } from "./cargo-floor";

it("marks every half-metre cargo socket exactly once and leaves both aisles clear", () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    scene.useRightHandedSystem = true;
    const root = new TransformNode("deck", scene);
    const doc = prefabById("fed.l.bastion")!;
    const origin = prefabOrigin(doc);
    expect(attachCargoFloor(root, doc, 1, origin)).toBeUndefined();
    expect(
      attachCargoFloor(root, prefabById("fed.s.wren")!, 0, origin),
    ).toBeUndefined();
    expect(scene.meshes).toHaveLength(0);
    const mesh = attachCargoFloor(root, doc, 0, origin)!;
    const positions = mesh.getVerticesData("position")!;
    const uvs = mesh.getVerticesData("uv")!;
    let i = 0;
    for (const {
      rect: [l, b, r, t],
    } of prefabCargoGrids(doc)) {
      for (let y = b; y < t; y += 0.5)
        for (let x = l; x < r; x += 0.5) {
          const j = i * 12;
          expect(positions[j + 1]).toBeCloseTo(0.1975, 5);
          expect([
            origin[0] - positions[j + 2],
            origin[1] - positions[j],
          ]).toEqual([x, y]);
          expect([
            origin[0] - positions[j + 8],
            origin[1] - positions[j + 6],
          ]).toEqual([x + 0.5, y + 0.5]);
          expect(uvs[8 * i] * 4).toBe(x === l ? 1 : x + 0.5 === r ? 2 : 0);
          expect(uvs[8 * i + 1] * 4).toBe(y === b ? 1 : y + 0.5 === t ? 2 : 0);
          i++;
        }
    }
    expect(i).toBe(184);
    expect(mesh.getTotalIndices()).toBe(i * 6);
    expect(scene.meshes).toHaveLength(1);
    attachCargoFloor(root, doc, 0, origin);
    expect(
      scene.textures.filter((t) => t.name === "Cargo deck markings"),
    ).toHaveLength(1);
  } finally {
    engine.dispose();
  }
});

it("only paints hazard stripes at bay edges and retains recessed locking points", () => {
  const rgba = cargoPigments();
  const rgb = (x: number, y: number) => {
    const i = 4 * (x + 256 * y);
    return Array.from(rgba.subarray(i, i + 3));
  };
  expect(rgb(6, 28)).toEqual([67, 89, 114]);
  expect(rgb(64 + 6, 28)).toEqual([249, 174, 38]);
  expect(rgb(64 + 6, 36)).toEqual([32, 37, 50]);
  expect(rgb(32, 32)).toEqual([16, 27, 43]);
  expect(rgb(35, 32)).toEqual([245, 177, 67]);
});
