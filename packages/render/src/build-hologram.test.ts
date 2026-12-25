import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it } from "vitest";
import { createBuildHologram, hologramData } from "./build-hologram";

const engines: NullEngine[] = [];
afterEach(() => engines.splice(0).forEach((engine) => engine.dispose()));
function shipWithPiece() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine),
    ship = new TransformNode("ship", scene),
    piece = CreateBox("piece", { size: 2 }, scene),
    hull = new PBRMaterial("hull", scene);
  ship.position.set(40, 3, -7);
  piece.parent = ship;
  piece.position.y = 1;
  piece.material = hull;
  return { scene, ship, piece, hull };
}

it("cuts the real piece at the height of the work and gives it back whole", () => {
  const { scene, ship, piece, hull } = shipWithPiece();
  const view = createBuildHologram(ship);
  view.dress([piece]);
  expect([view.bottom, view.top]).toEqual([0, 2]);
  view.update({ state: "building", progress: 0.5, cut: 0.5, time: 0 });
  // The ship stands 3 m up: what lies above 3.5 m in the world is not built yet.
  const plane = piece.material!.clipPlane!;
  expect(plane.normal.y * 3.5 + plane.d).toBeCloseTo(0);
  expect(hull.clipPlane ?? null).toBeNull();
  expect(view.update({ state: "finished", progress: 1, time: 10 })).toBe(true);
  expect(view.update({ state: "finished", progress: 1, time: 11 })).toBe(false);
  view.dispose();
  expect(piece.material).toBe(hull);
  expect(scene.meshes).toEqual([piece]);
});

it("draws the real edges of a shape, not its triangles", () => {
  const { piece } = shipWithPiece();
  const { data } = hologramData([{ mesh: piece, to: Matrix.Identity() }]);
  // Twelve triangles with two real edges each; the third is the diagonal of a flat side.
  const kinds = Array.from({ length: 12 }, (_, t) =>
    [0, 1, 2].filter((k) => data.colors![t * 12 + k]! > 90),
  );
  expect(kinds.map((k) => k.length)).toEqual(Array(12).fill(1));
});
