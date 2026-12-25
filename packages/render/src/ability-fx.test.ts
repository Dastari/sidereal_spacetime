import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, test } from "vitest";
import { createAbilityFx } from "./ability-fx";

test("Cover Me draws a line from the guardian to everybody it covers and the viewer sees", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    ship = new TransformNode("ship", scene),
    bodies = new Map(
      [
        ["guard", 0],
        ["friend", 4],
      ].map(([id, x]) => {
        const root = new TransformNode(id as string, scene);
        root.position.x = x as number;
        return [id as string, { root }];
      }),
    );
  new FreeCamera("eye", new Vector3(0, 5, -5), scene);
  const fx = createAbilityFx(scene, ship, {
    bodyOf: (id) => bodies.get(id),
    reducedMotion: () => true,
  });
  fx.sync([
    {
      key: "k",
      characterId: "guard",
      ability: "cover-me",
      target: "friend,unseen",
    },
  ]);
  scene.render();
  const lines = scene.meshes.filter((m) => m.name === "ability-line");
  expect(lines.map((m) => m.isEnabled())).toEqual([true, false]);
  const { min, max } = lines[0]!.getHierarchyBoundingVectors();
  expect([min.x, max.x].map((v) => Math.round(v))).toEqual([0, 4]);
  fx.sync([]);
  expect(scene.meshes).toHaveLength(0);
  fx.dispose();
  engine.dispose();
});
