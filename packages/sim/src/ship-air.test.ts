import { expect, test } from "vitest";
import { AIR, shipAir, type AirSystem, type AirStores } from "./ship-air";
import { stepCompartmentNetwork } from "./compartment-pressure";

const life = {
  id: "life",
  maker: true,
  technology: 1,
  connected: true,
  oxygen: 0,
  airSupplyM3s: 0.2,
  crewSupported: 4,
  share: 1,
};
const tank = {
  ...life,
  id: "a",
  maker: false,
  oxygen: 48,
  airSupplyM3s: 0.1,
  crewSupported: 0,
};
const ship = { units: [life, tank], crew: 2, holes: 0, pumps: 1 };

function fly(system: AirSystem, hours: number, initial: AirStores = {}) {
  let stores = initial;
  for (let i = 0; i < hours * 120; i++)
    stores = shipAir(system, stores, 30, true).stores;
  return shipAir(system, stores, 0, true);
}

test("a month parked, twelve hours underway, a breach, a long flight and shore service", () => {
  const full = shipAir(ship, {}, 0, false);
  expect(shipAir(ship, full.stores, 28 * 86400, false).stores).toEqual(
    full.stores,
  );
  const trip = fly(ship, 12);
  expect(trip.stores.a!.oxygen).toBeCloseTo(35.7);
  expect(trip.stores.life!.water).toBeCloseTo(6.695);
  expect(trip.stores.life!.wear).toBeCloseTo(1 / 12);
  expect(trip.stores.life!.rise).toBeCloseTo(25);
  const hole = fly({ ...ship, holes: 1 }, 6, trip.stores);
  expect(hole.stores.a!.oxygen).toBeCloseTo(11.2);
  expect(hole.stores.life!.wear).toBeCloseTo(0.125);
  expect(hole.stores.life!.water).toBeCloseTo(5.76);
  expect(hole.readings.get("a")!.low).toBe(true);
  expect(hole.readings.get("a")!.draw).toBe(6);
  const empty = fly({ ...ship, holes: 1 }, 5, hole.stores);
  expect(empty.recovery).toBe(0);
  const room = {
    id: "one",
    pressureKpa: 46,
    volume: 10,
    vented: false,
    breached: false,
  };
  expect(
    stepCompartmentNetwork([room], [], 1, true, empty.recovery).get("one"),
  ).toBe(46);
  const refilled = shipAir(ship, empty.stores, 0, false, true);
  expect(refilled.stores.a!.oxygen).toBe(48);
  expect(refilled.stores.life!.water).toBe(8);
  expect(refilled.stores.life!.wear).toBe(empty.stores.life!.wear);
  expect(refilled.recovery).toBeGreaterThan(0);
});

test("holding the oxygen target shows actual production without charging for inspection", () => {
  const s = { ...ship, crew: 1 };
  const level = shipAir(s, { a: { oxygen: 36 } }, 0, true);
  expect(level.readings.get("life")!.made).toBeCloseTo(1);
  expect(level.stores.life!.water).toBe(8);
  const next = shipAir(s, level.stores, 30, true);
  expect(next.stores.a!.oxygen).toBe(36);
  expect(next.stores.life!.water).toBeLessThan(8);
});

test("sequential connected tanks, no electrolysis or recycling without power, no water overdraft", () => {
  const dead = {
    ...ship,
    pumps: 0,
    units: [
      { ...life, share: 0 },
      { ...tank, id: "cut", connected: false },
      tank,
      { ...tank, id: "b" },
    ],
  };
  const dark = fly(dead, 25);
  expect(dark.stores.cut!.oxygen).toBe(48);
  expect(dark.stores.a!.oxygen).toBe(0);
  expect(dark.stores.b!.oxygen).toBeCloseTo(46);
  expect(dark.stores.life).toMatchObject({ wear: 0, rise: 0 });
  expect(dark.stores.life!.water).toBeCloseTo(3);
  expect(dark.readings.get("life")?.airLps).toBe(0);
  const dry = shipAir(
    ship,
    { life: { water: 0 }, a: { oxygen: 10 } },
    3600,
    true,
  );
  expect(dry.stores.a!.oxygen).toBeCloseTo(8);
  expect(dry.stores.life!.water).toBe(0);
});

test("a hot motor and a spent filter reduce service, cooling restores it and technology lowers heat", () => {
  const hard = { ...ship, units: [life], crew: 4, pumps: 0 };
  const hot = fly(hard, 0.25);
  expect(hot.stores.life!.rise).toBeGreaterThan(AIR.limit);
  expect(hot.readings.get("life")!.airLps).toBeLessThan(120);
  const stop = shipAir(hard, hot.stores, 0, false);
  expect(stop.coolSeconds).toBeGreaterThan(0);
  expect(
    shipAir(hard, stop.stores, stop.coolSeconds!, false).recovery,
  ).toBeGreaterThan(stop.recovery);
  const cold = shipAir(hard, hot.stores, 3600, false);
  expect(cold.stores.life!.rise).toBeLessThan(0.01);
  expect(
    shipAir(hard, cold.stores, 0, true).readings.get("life")!.airLps,
  ).toBeGreaterThan(190);
  const better = fly({ ...hard, units: [{ ...life, technology: 5 }] }, 0.25);
  expect(better.stores.life!.rise).toBeLessThan(AIR.limit);
  expect(better.stores.life!.wear).toBeLessThan(hot.stores.life!.wear!);
  const worn = shipAir(hard, { life: { wear: 1 } }, 0, true);
  expect(worn.readings.get("life")!.airLps).toBe(120);
  expect(worn.recovery).toBe(0.6);
});
