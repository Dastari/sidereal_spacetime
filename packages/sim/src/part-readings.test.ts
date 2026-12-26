import { expect, test } from "vitest";
import { airDuty, driveHeat, tankSample } from "./part-readings";

test("a hot unit cools to silence, and the other unit follows its own load", () => {
  let hot = 0,
    half = 0;
  for (let i = 0; i < 12; i++) {
    hot = driveHeat(hot, 1, true);
    half = driveHeat(half, 0.5, false);
  }
  expect(hot).toBe(1000);
  expect(half).toBeGreaterThan(100);
  expect(half).toBeLessThan(250);
  for (let i = 0; i < 60; i++) hot = driveHeat(hot, 0, false);
  expect(hot).toBe(0);
  expect(tankSample(2).flow).toBeUndefined();
  expect(tankSample(1.875, 2000).flow).toBe(-125);
  expect(tankSample(2, 1875).flow).toBe(125);
});

test("crew duty uses only available air capacity and reports excess demand", () => {
  const plant = { id: "a", crewSupported: 4, airSupplyM3s: 0.2, share: 0.5 };
  const pair = [plant, { ...plant, id: "b", share: 0 }];
  expect(airDuty(pair, 1).get("a")?.airLps).toBe(50);
  expect(airDuty(pair, 3).get("a")).toMatchObject({
    airLps: 100,
    overCapacity: true,
  });
  expect(airDuty(pair, 3).get("b")).toMatchObject({
    airLps: 0,
    overCapacity: false,
  });
});
