import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { ABILITY_RULES } from "@sidereal/content/progression";
import { expect, test } from "vitest";
import { createSkillGear } from "./skill-gear";
import { createSpaceFinds, wakeStrength } from "./space-finds";

test("a tank shows how many it still serves, a trail points the way the ship went, and both go", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  let changes = 0;
  const finds = createSpaceFinds(scene, {
    reducedMotion: () => true,
    changed: () => changes++,
    nowMicros: () => 0,
    models: createSkillGear(scene),
  });
  const cache = { id: "c", x: 110, y: 205, left: 2 },
    // Heading 90 degrees to the left: the ship went towards smaller x.
    wake = {
      ...{ id: "w", x: 100, y: 200, heading: Math.PI / 2 },
      ...{ hull: "M", jumpedMicros: 0n },
    };
  finds.update([cache], [wake], { x: 100, y: 200 }, 10);
  const tank = scene.getTransformNodeByName("air-cache")!;
  expect([tank.position.x, tank.position.z]).toEqual([10, -5]);
  expect(
    scene.meshes.filter((m) => m.name === "air-lamp" && m.isEnabled()),
  ).toHaveLength(2);
  const trail = scene.getMeshByName("ship-wake")!,
    [x, , z] = trail.getVerticesData("position")!,
    tip = Vector3.TransformCoordinates(
      new Vector3(x, 0, z),
      trail.computeWorldMatrix(true),
    );
  expect(tip.x).toBeLessThan(-5);
  expect(tip.z).toBeCloseTo(0, 5);
  finds.update([cache], [wake], { x: 100, y: 200 }, 10);
  expect(changes).toBe(1);
  finds.update([], [], { x: 100, y: 200 }, 10);
  expect(scene.meshes).toHaveLength(0);
  finds.dispose();
  engine.dispose();
  expect(wakeStrength(0n, ABILITY_RULES.wakeMs * 500)).toBeCloseTo(0.5);
});
