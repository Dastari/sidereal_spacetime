import { expect, it } from "vitest";
import { createEffectMix } from "./mix";

const run = (
  mix: ReturnType<typeof createEffectMix>,
  seconds: number,
  ...rest: [Parameters<typeof mix.step>[0], Parameters<typeof mix.step>[2]?]
) => {
  let any = false;
  for (let t = 0; t < seconds; t += 0.05)
    any = mix.step(rest[0], 0.05, rest[1]);
  return any;
};

it("takes the strongest reason, comes and goes softly, and ends at nothing at all", () => {
  const mix = createEffectMix(),
    asked = [
      { name: "low-air", strength: 0.4 },
      { name: "low-air", strength: 0.9 },
    ] as const;
  mix.step(asked, 0.05);
  expect(mix.now["low-air"]).toBeGreaterThan(0);
  expect(mix.now["low-air"]).toBeLessThan(0.1);
  run(mix, 3, asked);
  expect(mix.now["low-air"]).toBe(0.9);
  expect(run(mix, 0.2, [])).toBe(true);
  // False takes the pass off the camera: an effect that is over costs nothing.
  expect(run(mix, 3, [])).toBe(false);
});

it("follows the player's strength, but never weakens the night vision, and drops areas where asked", () => {
  const mix = createEffectMix();
  run(
    mix,
    5,
    [
      { name: "hurt", strength: 1 },
      { name: "night-vision", strength: 1 },
      { name: "interference", strength: 1 },
    ],
    { amount: 0.5, areas: false },
  );
  expect(mix.now).toMatchObject({
    ...{ hurt: 0.5, "night-vision": 1, interference: 0 },
  });
});

it("is never seen to beat more than three times a second, however bad it is", () => {
  const mix = createEffectMix();
  let beats = 0,
    high = false;
  for (let i = 0; i < 1000; i++) {
    mix.step(
      [
        { name: "low-air", strength: 1 },
        { name: "hurt", strength: 1 },
      ],
      0.01,
    );
    if (mix.beat > 0.25 && !high) beats++;
    high = mix.beat > 0.25;
  }
  expect(beats / 10).toBeLessThanOrEqual(3);
});
