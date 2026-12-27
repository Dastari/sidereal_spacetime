import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { createTornMachines, freshTear, noteTear } from "./torn-machines";
import { Shape } from "./weapon-feel/batch";
import type { EffectKit } from "./weapon-feel/player";

it("smokes only where the player can see it, and stops with the repair", () => {
  const scene = new Scene(new NullEngine()),
    ship = new TransformNode("ship", scene);
  ship.position.x = 500;
  const put: { shape: Shape; x: number }[] = [];
  const kit = {
    add: (shape: Shape, _c: unknown, { x }: { x: number }) =>
      void put.push({ shape, x }),
    ...{ some: (n: number) => Math.round(n), spread: () => 0 },
    ...{ random: () => 0.5, calm: () => false, reduced: () => false },
    pieces: () => {},
  } as unknown as EffectKit;
  const step = createTornMachines(scene, ship, kit, ([x], [dx], far) =>
    // A wall stands at x = 5.
    dx > 0 && x < 5 ? 5 - x : far,
  );
  const tear = (x: number) => {
    const mesh = new Mesh("cover", scene);
    mesh.parent = ship;
    mesh.position.x = x;
    mesh.computeWorldMatrix(true);
    noteTear({ mesh, at: new Vector3(0, 1, 0), radius: 0.4, broken: true });
    return mesh;
  };
  const near = tear(3);
  tear(8);
  const run = (seconds: number) => {
    put.length = 0;
    for (let t = 0; t < seconds; t += 0.05) step(0.05, [0, 0]);
    return put;
  };
  const found = run(6);
  expect(found.some((p) => p.shape === Shape.Smoke)).toBe(true);
  expect(found.some((p) => p.shape === Shape.Spark)).toBe(true);
  // It was found like that: no burst and no flames any more.
  expect(found.some((p) => p.shape === Shape.Flame)).toBe(false);
  expect(Math.max(...found.map((p) => p.x))).toBeLessThan(5);

  const now = tear(2);
  freshTear(now);
  expect(run(1).some((p) => p.shape === Shape.Flame)).toBe(true);
  near.dispose();
  now.dispose();
  expect(run(3)).toHaveLength(0);
  scene.dispose();
});
