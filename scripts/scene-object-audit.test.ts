import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { expect, it } from "vitest";
import { auditScene } from "./prefab-render-harness/scene-object-audit";

it("counts the active batch once and leaves the next frame uninstrumented even on failure", () => {
  const engine = new NullEngine();
  engine.getCaps().instancedArrays = true;
  try {
    const scene = new Scene(engine);
    new FreeCamera("view", new Vector3(0, 0, -5), scene);
    const box = CreateBox("box", {}, scene);
    box.metadata = { role: "equipment" };
    box.thinInstanceAdd([Matrix.Identity(), Matrix.Translation(1, 0, 0)]);
    const hidden = CreateBox("hidden", {}, scene);
    hidden.metadata = box.metadata;
    hidden.setEnabled(false);
    const original = box.computeWorldMatrix;
    const r = auditScene(scene);
    expect(r.roles.find((g) => g.role === "equipment")).toMatchObject({
      nodes: 2,
      meshes: 2,
      subMeshes: 2,
      thin: 2,
      active: 1,
      activeVisits: 1,
    });
    expect(() =>
      auditScene(scene, 1, () => {
        throw Error("broken");
      }),
    ).toThrow("broken");
    expect(box.computeWorldMatrix).toBe(original);
    expect(Object.hasOwn(box, "_draw")).toBe(false);
  } finally {
    engine.dispose();
  }
});
