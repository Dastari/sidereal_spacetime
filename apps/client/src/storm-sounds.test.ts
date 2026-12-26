import { expect, it, vi } from "vitest";
import { createStormSounds } from "./storm-sounds";

it("is heard once for each strike, after its light, and the near one louder", () => {
  const play = vi.fn(),
    storm = createStormSounds(play),
    strike = (n: number, near: boolean, x: number, age: number) => ({
      ...{ storm: 1, x: 0, y: 0 },
      strike: {
        ...{ n, near, x, y: 0, height: -38, age, seed: 1 },
        ...{ light: 1, brightness: 1, calm: false, startS: 0, lengthS: 0.9 },
        way: [
          { x, y: 100, height: -38, atS: 0 },
          { x, y: -100, height: -38, atS: 0.056 },
        ] as const,
        branches: [],
      },
    }),
    run = (n: number, near: boolean, x: number, from: number) => {
      for (let t = 0; t < 4; t += 1 / 60)
        storm.moment(
          t < 0.9
            ? strike(n, near, x, t)
            : { storm: 1, x: 0, y: 0, strike: undefined },
          from + t,
          (at) => Math.sign(at),
        );
    };
  storm.moment(strike(1, true, 165, 0), 10, () => 1);
  expect(play).not.toHaveBeenCalled();
  run(1, true, 165, 10);
  run(2, false, -700, 20);
  expect(play.mock.calls.map(([cue]) => cue)).toEqual([
    "thunder-near",
    "thunder-far",
  ]);
  const [near, far] = play.mock.calls;
  expect(near![1]).toBeGreaterThan(far![1]);
  expect([near![2], far![2]].map(Math.sign)).toEqual([1, -1]);
});
