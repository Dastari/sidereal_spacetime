import { expect, it } from "vitest";
import { createCabinBlows, type Leak } from "./cabin-blows";
import type { Blow } from "./ship-activation";
import { Shape } from "./weapon-feel/batch";
import type { EffectKit, Particle } from "./weapon-feel/player";

type Put = Partial<Particle> & { shape: Shape };
function setup(wall?: Parameters<typeof createCabinBlows>[1]) {
  const put: Put[] = [];
  let n = 0;
  const random = () => (n = (n * 7 + 3) % 101) / 101;
  const kit = {
    add: (shape: Shape, _c: unknown, init: Partial<Particle>) =>
      void put.push({ ...init, shape }),
    ...{ some: Math.round, random, spread: (k = 1) => (random() - 0.5) * k },
    ...{ calm: () => false, reduced: () => false, seen: () => 1 },
  } as unknown as EffectKit;
  return { put, step: createCabinBlows(kit, wall) };
}
const shell: Blow = { x: -6, y: 0, dx: 1, dy: 0, strong: 1, shield: false };

it("jumps away from the hit, comes to rest, and does the same at any frame time", () => {
  const way = (dt: number, blow = shell) => {
    const { step } = setup();
    const xs: number[] = [];
    for (let t = 0; t < 1.5; t += dt)
      xs.push(step(dt, [0, 0], t ? [] : [blow])?.x ?? 0);
    return xs;
  };
  const fast = way(1 / 120),
    slow = way(1 / 30);
  expect(Math.max(...fast)).toBeGreaterThan(0.07);
  expect(Math.max(...fast)).toBeLessThan(0.18);
  expect(fast.at(-1)).toBe(0);
  for (const [i, x] of slow.entries())
    if (fast[i * 4 + 3] !== undefined)
      expect(x).toBeCloseTo(fast[i * 4 + 3], 2);
  expect(Math.max(...way(1 / 60, { ...shell, shield: true }))).toBeLessThan(
    0.06,
  );
  // A whole salvo at once moves it no further than a bound.
  expect(Math.max(...way(1 / 60, { ...shell, strong: 40 }))).toBeLessThan(0.3);
});

it("stands still for reduced motion, and only the wall that was struck throws sparks", () => {
  const { step, put } = setup();
  expect(step(0.02, [0, 0], [shell], [], true)).toBeUndefined();
  expect(put.some((p) => p.shape === Shape.Spark)).toBe(true);
  // A wall two metres away hides the hit.
  const other = setup(() => 2);
  other.step(0.02, [0, 0], [shell]);
  expect(other.put.some((p) => p.shape === Shape.Spark)).toBe(false);
  expect(other.put.length).toBeGreaterThan(0);
  expect(Math.min(...other.put.map((p) => p.x!))).toBeGreaterThan(-3.3);
});

it("draws the air to the hole, and only while one can see it", () => {
  const leak: Leak = { at: [-4, 2], from: [-1, 2], strong: 1 };
  const { step, put } = setup();
  for (let t = 0; t < 1; t += 0.05) step(0.05, [0, 2], [], [leak]);
  expect(put.length).toBeGreaterThan(20);
  for (const p of put.filter((p) => !p.gravity)) {
    const far = (v: number) => (v * (Math.exp(-p.drag! * p.life!) - 1)) / 4;
    expect(p.x! + far(p.vx!)).toBeCloseTo(-4, 5);
    expect(p.z! + far(p.vz!)).toBeCloseTo(-2, 5);
  }
  const hidden = setup(() => 1);
  for (let t = 0; t < 1; t += 0.05) hidden.step(0.05, [0, 2], [], [leak]);
  expect(hidden.put).toHaveLength(0);
});
