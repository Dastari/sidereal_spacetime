import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { createSkillGear } from "./skill-gear";
import { createPlacedGear } from "./placed-gear";

test("a beacon stands where the server says, its lights go out with its time, and nothing stays", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    ship = new TransformNode("ship", scene);
  new FreeCamera("eye", new Vector3(0, 5, -5), scene);
  let now = 0;
  const gear = createPlacedGear(scene, ship, {
    floorAt: () => 0.5,
    reducedMotion: () => true,
    nowMicros: () => now,
    models: createSkillGear(scene),
  });
  const row = {
    ...{ id: "b", kind: "rally-point", shown: true, localX: 2, localY: 3 },
    ...{ health: 100, startedMicros: 0n, untilMicros: 100n },
  };
  gear.sync([row, { ...row, id: "elsewhere", shown: false }]);
  const roots = scene.transformNodes.filter((n) => n.name === "placed-gear"),
    lit = () =>
      scene.meshes.filter((m) => m.name === "gear-light" && m.isEnabled())
        .length;
  expect(roots.map((r) => r.position.asArray())).toEqual([[2, 0.5, -3]]);
  const all = lit();
  now = 50;
  scene.render();
  expect(lit()).toBe(all / 2);
  gear.sync([]);
  expect(scene.meshes).toHaveLength(0);
  gear.dispose();
  engine.dispose();
});
