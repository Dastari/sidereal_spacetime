import { expect, it } from "vitest";
import { shipFuelGauges } from "./ship-fuel-gauges";
import { partReading } from "./part-readings";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";

it("reads the two outlets independently and shows neither flow nor filling without a sample", () => {
  const tank = prefabComponentDefinition("fuel-tank.sm")!;
  const a = partReading({ fuelL: 100, fuelMlS: -250, outletMlS: 0 }, tank)!;
  const b = partReading({ fuelL: 200, fuelMlS: 100, outletMlS: 250 }, tank)!;
  expect(a.figures.map((f) => f.value)).toEqual([
    "100 / 400 L",
    "0.25 L/s",
    "0 L/s",
    "0%",
  ]);
  expect(a.load).toBe(0);
  expect(b.figures.slice(1)).toEqual([
    { label: "Net filling", value: "0.1 L/s" },
    { label: "Engine feed", value: "0.25 L/s" },
    { label: "Outlet load", value: "50%", meter: 0.5 },
  ]);
  expect(b.load).toBe(0.5);
  expect(partReading({ fuelL: 10, fuelMlS: -250 }, tank)?.load).toBeUndefined();
  const power = new Map([["battery", { level: 1, charging: false }]]);
  const gauges = shipFuelGauges(
    power,
    new Map([
      ["a", a],
      ["b", b],
    ]),
  )!;
  expect(gauges.get("a")).toEqual({ level: 0.25, charging: false });
  expect(gauges.get("b")).toEqual({ level: 0.5, charging: true });
  expect(power.size).toBe(1);
  expect(partReading({}, tank)).toBeUndefined();
  expect(partReading({ fuelL: 20 }, tank)?.figures).toHaveLength(1);
  expect(shipFuelGauges(power)).toBe(power);
});
