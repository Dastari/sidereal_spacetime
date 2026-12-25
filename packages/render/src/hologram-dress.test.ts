import { describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { dressHologramMeshes } from "./hologram-dress";

describe("dressHologramMeshes (#986)", () => {
  it("dresses meshes with an upper-half cutting plane, updates state/progress/time, and disposes cleanly", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const box = MeshBuilder.CreateBox("piece", { size: 1 }, scene);
      const dressing = dressHologramMeshes({
        scene,
        meshes: [box],
        name: "test-piece",
        cuttingHeight: 0.4,
        cutPoint: new Vector3(0, 0.4, 0),
        cutNormal: new Vector3(0, 1, 0),
        progress: 0.4,
        state: "building",
        timeMs: 1000,
      });

      expect(box.isVisible).toBe(true);
      expect(box.isPickable).toBe(false);
      expect(box.material?.clipPlane?.normal.y).toBeCloseTo(-1, 5);
      expect(box.material?.clipPlane?.d).toBeCloseTo(0.4, 5);

      dressing.update({
        cuttingHeight: 0.8,
        cutPoint: new Vector3(0, 0.8, 0),
        cutNormal: new Vector3(0, 1, 0),
        progress: 0.8,
        state: "repairing",
        timeMs: 2000,
      });
      expect(box.isVisible).toBe(true);
      expect(box.material?.clipPlane?.d).toBeCloseTo(0.8, 5);

      dressing.update({
        cuttingHeight: 1.0,
        cutPoint: new Vector3(0, 1.0, 0),
        cutNormal: new Vector3(0, 1, 0),
        progress: 1.0,
        state: "repairing",
        timeMs: 3000,
      });
      expect(box.isVisible).toBe(false);

      dressing.dispose();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
