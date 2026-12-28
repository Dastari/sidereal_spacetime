import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { createAppearFades } from "../appear-fade";
import { createDeepRocks, deepRockIn } from "./deep-rocks";

it("deep rocks lie well under every ship and are the same for everybody", () => {
  const rocks = Array.from({ length: 400 }, (_, i) =>
    deepRockIn((i % 20) - 10, Math.floor(i / 20) - 10, 0.6),
  ).filter((r) => !!r);
  expect(rocks.length).toBeGreaterThan(180);
  expect(rocks.length).toBeLessThan(300);
  expect(Math.max(...rocks.map((r) => r.radius - r.depth))).toBeLessThan(-40);
  expect(deepRockIn(3, -4, 0.6)).toEqual(deepRockIn(3, -4, 0.6));
  expect(deepRockIn(3, -4, 0)).toBeUndefined();
});

it("deep rocks out of reach go dot by dot in their place, and turn round when they are near again", () => {
  const scene = new Scene(new NullEngine()),
    fades = createAppearFades(scene),
    root = new TransformNode("space", scene),
    rocks = createDeepRocks(root, ({ id }) => ({
      node: new TransformNode(id, scene),
      detail() {},
      ready: () => true,
    }));
  let ms = 0;
  const go = (x: number, pictures: number, share = 1) => {
    for (let i = 0; i < pictures; i++) {
      fades.step((ms += 50));
      rocks.update(x, 0, share, 0.05);
    }
  };
  fades.settle();
  go(0, 120);
  const all = rocks.size,
    edge = scene.getTransformNodeByName("deep--3:0")!,
    at = edge.position.x;
  expect(all).toBeGreaterThan(20);
  go(110, 4);
  expect(edge.isDisposed()).toBe(false);
  expect(edge.position.x).toBeCloseTo(at - 110);
  const left = fades.share(edge);
  expect(left).toBeGreaterThan(0.3);
  expect(left).toBeLessThan(1);
  go(0, 20);
  expect(fades.share(edge)).toBe(1);
  go(110, 20);
  expect(edge.isDisposed()).toBe(true);
  // The fog is gone, and at another place all of them are there or gone at once.
  go(110, 20, 0);
  expect(rocks.size).toBe(0);
  go(0, 60);
  fades.settle();
  go(1e5, 1);
  expect(scene.getTransformNodeByName("deep-0:0")).toBeNull();
  scene.dispose();
});
