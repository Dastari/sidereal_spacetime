import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { createWallQuery } from "../hit-surface";
import { bodyLampsOf } from "./bodies";
import { chooseLamps, MOST_WALLED, WALL_RAYS } from "./choose";

it("shines ahead of the wearer as far as the wall there, however the ship lies", () => {
  const scene = new Scene(new NullEngine()),
    ship = new TransformNode("ship", scene),
    root = new TransformNode("person", scene);
  root.parent = ship;
  // Ship metres (2, 3), looking ahead; the picture has ahead at -z.
  root.position.set(2, 0, -3);
  // A wall across, 5 m ahead, that ends in line with the wearer: to starboard the way is open.
  const wall = createWallQuery({
    segments: [{ id: "w", kind: "wall", a: [-20, 8], b: [2, 8], halfM: 0 }],
  });
  for (const turn of [0, 1.1]) {
    ship.rotation.y = turn;
    const [lamp] = bodyLampsOf([{ id: "a", lamps: ["helmet", "gun"], root }], {
        root: ship,
        wall,
        dark: () => 1,
      }),
      metres = lamp!.walls!();
    expect(metres).toHaveLength(WALL_RAYS);
    // One edge of the cone meets the wall, the other goes past its end.
    const ends = [metres[0]!, metres.at(-1)!].sort((a, b) => a - b);
    expect(ends[0]).toBeGreaterThan(4.5);
    expect(ends[0]).toBeLessThan(7);
    expect(ends[1]).toBe(lamp!.reach);
    // The rays run as the shader counts them: from the side where the turn is negative.
    const starboard = Vector3.TransformNormal(
        new Vector3(1, 0, 0),
        ship.getWorldMatrix(),
      ),
      [x, , z] = lamp!.way,
      last = x * starboard.z - z * starboard.x > 0;
    expect(metres.at(-1) === lamp!.reach).toBe(last);
  }
  // In a lit room it is much weaker than in a dark one.
  const [x, y] = [2, 3],
    strengthIn = (dark: number) =>
      bodyLampsOf([{ id: "a", lamps: ["helmet"], root }], {
        root: ship,
        wall,
        // Asked at the place of the wearer.
        dark: (...at) =>
          Math.hypot(at[0] - x, at[1] - y) < 1 ? dark : Number.NaN,
      })[0]!.strength;
  expect(strengthIn(0)).toBeLessThan(strengthIn(1) * 0.3);
  expect(strengthIn(0)).toBeGreaterThan(0);
  // A gun that is put away gives no light, and outside there are no walls.
  const outside = bodyLampsOf([{ id: "a", lamps: ["helmet", "gun"], root }]);
  expect(outside.map((l) => l.id)).toEqual(["a/helmet"]);
  expect(outside[0]!.walls).toBeUndefined();
});

it("puts lamps that know their walls first and leaves out those for which there is no room", () => {
  const lamp = (id: string, walls: boolean, own = false) => ({
      id,
      own,
      at: [0, 0, 0] as const,
      way: [0, 0, -1] as const,
      ...{ inner: 10, outer: 20, reach: 15, strength: 3 },
      colour: [1, 1, 1] as const,
      ...(walls && { walls: () => [] }),
    }),
    list = [
      lamp("ship", false, true),
      ...Array.from({ length: 6 }, (_, i) => lamp(`p${i}`, true)),
    ],
    chosen = chooseLamps(list, [0, 0, 0], new Set());
  expect(chosen.map((l) => !!l.walls)).toEqual([
    ...Array.from({ length: MOST_WALLED }, () => true),
    false,
  ]);
});
