import { thrustByMount } from "./remote-exhaust";
import { expect, it } from "vitest";
import { shipFuelGauges } from "./ship-fuel-gauges";
import { partReading, shipReadings, visibleInstruments } from "./part-readings";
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

it("uses the private oxygen level for the correct glass and distinguishes wear from duty", () => {
  const tank = prefabComponentDefinition("oxygen-tank.sm")!;
  const a = partReading(
    { oxygenHours: 12, oxygenMax: 48, oxygenDraw: 2, airLow: true },
    tank,
  )!;
  expect(
    shipFuelGauges(undefined, new Map([["port", a]]))?.get("port")?.level,
  ).toBe(0.25);
  expect(a.airWarning).toBeTruthy();
  const plant = partReading(
    {
      airLps: 50,
      filterWear: 0.5,
      waterL: 1,
      waterMaxL: 8,
      motorC: 85,
      motorLimitC: 80,
      airFlying: false,
    },
    prefabComponentDefinition("life-support.sm")!,
  )!;
  expect(plant.load).toBe(0.25);
  expect(plant.figures.find((r) => r.label === "Filter wear")?.meter).toBe(0.5);
  expect(plant.figures.find((r) => r.label === "Water")?.meter).toBe(0.125);
  expect(plant.figures.find((r) => r.label === "Motor")?.value).toContain(
    "Limited",
  );
  expect(partReading({}, tank)).toBeUndefined();
});

it("keeps the current ship's live readings separate from ratings and other ships", () => {
  const rows = [
    { shipId: "here", heatPct: 27, outletMlS: 19 },
    { shipId: "here", heatPct: 9, outletMlS: 0 },
    { shipId: "here", oxygenHours: 1.25, oxygenMax: 48 },
    { shipId: "here", oxygenHours: 0, airLps: 0 },
    { shipId: "away", heatPct: 96, outletMlS: 500, oxygenHours: 48 },
  ];
  expect(shipReadings("here", rows).map((line) => line.value)).toEqual([
    "27% of limit",
    "0.019 L/s",
    "1.25 crew-h",
    "0 L/s",
  ]);
  expect(shipReadings("away", rows).map((line) => line.label)).not.toContain(
    "Air delivered",
  );
  expect(shipReadings("here", [])).toEqual([]);
});

it("lists only visible devices matched to a private instrument on this ship", () => {
  const shipId = "here",
    mountId = "mount:starboard";
  const sample = { id: "new", shipId, mountId, fuelL: 100, outletMlS: 250 };
  const part = prefabComponentDefinition(
    "fuel-tank.sm",
    "ship-components-v1@4",
  )!;
  const device = {
    shipId,
    mountId,
    definition: `ship-components-v1@4/${part.id}@${part.revision}`,
  };
  const samples = [
    sample,
    { ...sample, id: "old" },
    { ...sample, shipId: "other" },
  ];
  const read = (shown?: typeof device) =>
    visibleInstruments(shipId, samples, (id) =>
      id === "new" ? shown : undefined,
    );
  expect(read(device)).toMatchObject([
    {
      id: "new",
      name: "Fuel tank 1",
      figures: [
        { label: "Fuel", short: "100 L" },
        { label: "Engine feed", value: "0.25 L/s" },
        { label: "Outlet load", value: "50%" },
      ],
    },
  ]);
  expect(read({ ...device, mountId: "mount:port" })).toEqual([]);
  expect(read({ ...device, shipId: "other" })).toEqual([]);
  expect(read({ ...device, definition: device.definition + "0" })).toEqual([]);
  expect(read()).toEqual([]);
});

it("pairs heat only with the strongest firing nozzle of the same mount", () => {
  const shipId = "ship",
    mountId = "mount:bow",
    id = "jet";
  const part = prefabComponentDefinition("rcs.sm", "ship-components-v1@4")!;
  const thrust = thrustByMount({
    shipId,
    sources: ["mount-bow#fore", "mount-bow#aft", "mount-other"],
    levels: [4, 2, 8],
    redline: false,
  });
  const read = (heatPct?: number) =>
    visibleInstruments(
      shipId,
      [{ id, mountId, shipId, heatPct }],
      () => ({
        mountId,
        shipId,
        definition: `ship-components-v1@4/${part.id}@${part.revision}`,
      }),
      thrust,
    );
  expect(read(6)?.[0]?.figures).toMatchObject([
    { label: "Engine heat", meter: 0.06 },
    { label: "Thrust", value: "50%", meter: 0.5 },
  ]);
  expect(read()).toEqual([]);
  thrust.clear();
  expect(read(6)?.[0]?.figures).toHaveLength(1);
});
