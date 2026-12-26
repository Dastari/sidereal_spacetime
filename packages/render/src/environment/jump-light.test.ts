import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { createWallLight } from "./jump-light";

it("colours the lamps on the way and puts them back exactly", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    fill = new HemisphericLight("fill", Vector3.Up(), scene),
    star = new DirectionalLight("star", Vector3.Down(), scene);
  fill.intensity = 0.35;
  fill.groundColor.set(0.04, 0.06, 0.11);
  star.diffuse.set(1, 0.87, 0.61);
  const seen = () => [
      fill.intensity,
      ...fill.diffuse.asArray(),
      ...fill.groundColor.asArray(),
      ...star.diffuse.asArray(),
      ...fill.direction.asArray(),
    ],
    before = seen(),
    walls = createWallLight(),
    colour = new Color3(0.4, 0.4, 1);
  walls.set([fill, star]);
  for (const amount of [0, 0.5, 1]) walls.update({ colour, amount });
  expect(star.diffuse.asArray()).toEqual(colour.asArray());
  expect(fill.intensity).toBeGreaterThan(0.35);
  walls.update({ colour, amount: 0.3 });
  walls.update(undefined);
  expect(seen()).toEqual(before);
  // An area takes light away and lightning gives some; the colour of the star is somebody else's.
  const dark = {
    ...{ key: 0.2, ambient: 0.4, flash: 0 },
    ...{ tint: [0.5, 1, 0.6] as const, hue: [0.6, 1, 0.7] as const },
    from: { x: 1, y: 0.2, z: 0 },
  };
  walls.update(undefined, dark);
  expect(star.intensity).toBeCloseTo(0.2);
  expect(fill.intensity).toBeCloseTo(0.14);
  star.diffuse.set(1, 0.2, 0.1);
  walls.update(undefined, { ...dark, flash: 1 });
  expect(fill.intensity).toBeGreaterThan(0.8);
  // It comes from the side of the strike.
  expect(fill.direction.x).toBeGreaterThan(0.5);
  walls.update(undefined, { ...dark, key: 1, ambient: 1, tint: [1, 1, 1] });
  expect(star.diffuse.asArray()).toEqual([1, 0.2, 0.1]);
  star.diffuse.set(1, 0.87, 0.61);
  expect(seen()).toEqual(before);
  scene.dispose();
  engine.dispose();
});
