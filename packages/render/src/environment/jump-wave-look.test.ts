import { expect, it } from "vitest";
import { JUMP_CLOSE_S, JUMP_PULL_S, JUMP_RING_S } from "./jump-wave";
import { jumpWaveLook } from "./jump-wave-look";

const ship = { length: 19.5, width: 9 },
  at = (kind: "leave" | "arrive", t: number, calm = false) =>
    jumpWaveLook({ kind, at: t }, ship, calm);

it("draws space in until the ship is thrown away, lets it snap shut, and is over in time", () => {
  const before = [-0.6, -0.4, -0.2, -0.01].map((t) => at("leave", t)!),
    after = [0, 0.2, 0.4].map((t) => at("leave", t)!);
  // Ever closer, ever stronger, inwards; then outwards while the hollow closes.
  for (let i = 1; i < before.length; i++) {
    expect(before[i]!.ring).toBeLessThan(before[i - 1]!.ring);
    expect(before[i]!.pull).toBeGreaterThan(before[i - 1]!.pull);
  }
  for (const look of before) expect(look.push).toBeLessThan(0);
  for (const look of after) expect(look.push).toBeGreaterThan(0);
  expect(after[2]!.wide).toBeLessThan(after[1]!.wide);
  // The hollow does not jump at the launch.
  expect(after[0]!.hollow).toBeCloseTo(before[3]!.hollow, -1);
  expect(after[0]!.pull).toBeCloseTo(before[3]!.pull, -1);
  expect(at("leave", -JUMP_PULL_S - 0.01)).toBeUndefined();
  expect(at("leave", JUMP_CLOSE_S)).toBeUndefined();
  expect(at("arrive", JUMP_RING_S)).toBeUndefined();
  expect(at("arrive", JUMP_RING_S - 0.01)!.push).toBeLessThan(0.15);
});

it("moves nothing for who asked for less motion", () => {
  for (const t of [-0.1, 0.1, 0.4])
    for (const kind of ["leave", "arrive"] as const) {
      const { push, pull, wide } = at(kind, t, true)!;
      expect([push, pull, wide].map(Math.abs)).toEqual([0, 0, 0]);
    }
});
