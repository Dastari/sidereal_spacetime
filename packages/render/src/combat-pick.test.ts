import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Ray } from "@babylonjs/core/Culling/ray";
import { createCombatPicker, primeCombatPick } from "./combat-pick";

it("matches triangle picks across rotated batches, foreground actors and replaced furnishing positions", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    scene.activeCamera = new FreeCamera(
      "camera",
      new Vector3(0, 0, -10),
      scene,
    );
    const mesh = CreateSphere("batch", { diameter: 4, segments: 28 }, scene);
    mesh.material = new StandardMaterial("surface", scene);
    mesh.metadata = { authoredStudy: {} };
    mesh.rotation.y = 0.51;
    mesh.scaling.set(1.4, 1, 0.8);
    mesh.computeWorldMatrix(true);
    primeCombatPick(mesh);
    const box = CreateBox("actor", {}, scene);
    box.position.z = -4;
    box.computeWorldMatrix(true);
    const pick = createCombatPicker(scene);
    function compare() {
      for (let x = -4; x <= 5; x += 0.25) {
        const ray = new Ray(new Vector3(x, 0, -10), Vector3.Forward());
        const before = scene.pickWithRay(ray, (m) =>
          m.isEnabled(),
        )?.pickedPoint;
        const after = pick(ray, (m) => m.isEnabled());
        if (before)
          expect(Vector3.Distance(before, after!)).toBeLessThan(0.00001);
        else expect(after).toBeUndefined();
      }
    }
    compare();
    box.setEnabled(false);
    const p = mesh.getVerticesData("position")!.slice();
    for (let i = 0; i < p.length; i += 3) p[i] += 2;
    mesh.setVerticesData("position", p, true);
    compare();
  } finally {
    engine.dispose();
  }
});
