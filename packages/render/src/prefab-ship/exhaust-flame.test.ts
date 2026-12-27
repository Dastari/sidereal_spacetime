import { expect, it } from "vitest";
import { boostedBow, burn, type ExhaustJet } from "./exhaust";

it("lights an engine with a gulp, follows the throttle and dies away", () => {
  const main = { kind: "main" as const, throttle: 1, shown: 0, kick: 0 };
  expect(burn(main, 1 / 60)).toBeLessThan(0.3);
  expect(main.kick).toBeGreaterThan(0.8);
  for (let i = 0; i < 60; i++) burn(main, 1 / 60);
  expect(main.shown).toBe(1);
  expect(main.kick).toBeLessThan(0.05);
  main.throttle = 0;
  expect(burn(main, 0.1)).toBeGreaterThan(0.5);
  for (let i = 0; i < 90; i++) burn(main, 1 / 60);
  expect(main.shown).toBe(0);
  // A long frame never goes past the throttle.
  main.throttle = 0.4;
  expect(burn(main, 5)).toBeLessThanOrEqual(0.4);
});

it("the overdrive lights the small jets in the bow that push the ship back, and no others", () => {
  const jet = (id: string, kind: ExhaustJet["kind"], y: number, throttle = 1) =>
    ({
      ...{ id, kind, radius: 0.1, nozzleX: 0, nozzleY: 4 * y, height: 1 },
      ...{ exhaustX: Math.sqrt(1 - y * y), exhaustY: y, throttle },
    }) satisfies ExhaustJet;
  const back = [
      jet("bow-p", "rcs", 1),
      jet("bow-s", "rcs", 1, 0.3),
      jet("side", "rcs", 0),
      jet("main", "main", -1, 0),
    ],
    flames = (heat: number, on = true, jets: ExhaustJet[] = back) =>
      boostedBow(jets, heat, on)
        .slice(jets.length)
        .map(({ id, throttle }) => [id, throttle]);
  expect(flames(0)).toEqual([]);
  expect(flames(1)).toEqual([
    ["boost:bow-p", 1],
    ["boost:bow-s", 0.3],
  ]);
  // It grows with the overdrive, and sinks back when that stops.
  expect(flames(0.5)[0]![1]).toBe(0.5);
  expect(flames(0.5, false)[0]![1]).toBe(0);
  // Ahead at full boost the jets in the bow only steer.
  expect(flames(1, true, [back[0]!, jet("main", "main", -1)])).toEqual([]);
});
