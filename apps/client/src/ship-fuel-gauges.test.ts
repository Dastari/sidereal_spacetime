import { expect, it, vi } from "vitest";
import { shipFuelGauges } from "./ship-fuel-gauges";

vi.mock("@sidereal/content/technology-open", () => ({ OPEN_TECHNOLOGY: 4 }));

it("uses the reported total for every visible upgraded tank without inferring flow", () => {
  const power = new Map([["mount:b", { level: 0.8, charging: true }]]);
  const mounts = [
    "fuel-tank.sm",
    "fuel-tank.t2.sm",
    "fuel-tank.t4.lg",
    "fuel-tank.t5.sm",
    "oxygen-tank.t3.md",
  ].map((component, i) => ({ component, id: String(i) }));
  const read = (remainingL: number, capacityL = 80) =>
    shipFuelGauges(power, mounts, { remainingL, capacityL });
  expect(read(20)).toEqual(
    new Map([
      ...power,
      ["mount:1", { level: 0.25, charging: false }],
      ["mount:2", { level: 0.25, charging: false }],
    ]),
  );
  expect(read(0)?.get("mount:2")?.level).toBe(0);
  expect(read(10, 0)).toBe(power);
  expect(read(NaN)).toBe(power);
  expect(shipFuelGauges(power, mounts, undefined)).toBe(power);
  expect(power.size).toBe(1);
});
