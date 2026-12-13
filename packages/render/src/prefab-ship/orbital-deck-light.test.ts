import { it, expect } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { bakeOrbitalDeckLighting } from "./orbital-deck-light";

it("bakes local lamp colour and static foot contacts without new lights, meshes, or cumulative tint", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const source = (
    piece: string,
    role: string,
    material: string,
    positions: number[],
  ) => {
    const m = new Mesh(piece, scene);
    m.setVerticesData("position", positions);
    m.setIndices([0, 1, 2]);
    m.material = new StandardMaterial(material, scene);
    m.metadata = {
      role,
      authoredStudy: {
        placementRanges: [
          { role, piece, object: piece, indexStart: 0, indexCount: 3 },
        ],
      },
    };
    return m;
  };
  const floor = source(
    "floor.square.plate",
    "floor",
    "deck",
    [0, 0.1875, 0, 1.8, 0.1875, 0, 5, 0.1875, 0],
  );
  const lamp = source(
    "wall.straight.a",
    "wall",
    "emit_b",
    [-0.1, 1.25, 0, 0.1, 1.25, 0, 0, 1.3, 0],
  );
  const desk = source(
    "prop.props_quarters.desk_set",
    "equipment",
    "primary",
    [1.7, 0.1875, 0, 1.9, 0.1875, 0, 1.7, 0.98, 0.2],
  );
  const enginePart = source(
    "engine.pod",
    "equipment",
    "primary",
    [0, 0, 0, 1, 0, 0, 1, 1, 0],
  );
  const meshes = [floor, lamp, desk, enginePart];
  bakeOrbitalDeckLighting(meshes, "federation");
  const original = Array.from(floor.getVerticesData("color")!);
  expect(original[0]).toBeGreaterThan(original[1]);
  expect(original[1]).toBeGreaterThan(original[2]);
  expect(original[4]).toBeLessThan(0.5);
  expect(original.slice(-4)).toEqual([1, 1, 1, 1]);
  expect(lamp.isVerticesDataPresent("color")).toBe(false);
  expect(enginePart.isVerticesDataPresent("color")).toBe(false);
  bakeOrbitalDeckLighting(meshes, "riftjack");
  expect(floor.getVerticesData("color")![1]).toBeLessThan(original[1]);
  bakeOrbitalDeckLighting(meshes, "federation");
  expect(Array.from(floor.getVerticesData("color")!)).toEqual(original);
  expect(scene.meshes.length).toBe(4);
  expect(scene.lights.length).toBe(0);
  scene.dispose();
  engine.dispose();
});
