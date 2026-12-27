import { expect, it } from "vitest";
import { burn } from "./exhaust";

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
