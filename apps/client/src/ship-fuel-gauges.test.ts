import { expect, it } from "vitest";
import { shipFuelGauges } from "./ship-fuel-gauges";
import { partReading } from "./part-readings";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";

it("reads the two outlets independently and shows neither flow nor filling without a sample", () => {
  const tank = prefabComponentDefinition("fuel-tank.sm")!;
  const a = partReading({ fuelL: 100, fuelMlS: -250 }, tank)!;
  const b = partReading({ fuelL: 200, fuelMlS: 100 }, tank)!;
  expect(a.figures.map((f) => f.value)).toEqual([
    "100 / 400 L",
    "0.25 L/s",
    "50%",
  ]);
  expect(b.figures.at(-1)).toMatchObject({
    label: "Filling",
    value: "0.1 L/s",
  });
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
