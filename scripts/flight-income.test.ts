import { expect, it } from "vitest";
import { startingCredits } from "@sidereal/content/currencies";
import { flightIncome, flight } from "./flight-income";

it("charges each alternative once and never books a deposit, missing bid or hypothetical haul as pay", () => {
  const unpaid = {
    definitionId: "iron-ore",
    quantity: 1,
    deposit: startingCredits() + 1,
    credits: 500,
  };
  const cost = flight(1);
  expect(cost.seconds).toBe(60);
  const result = flightIncome([], [unpaid], 0, 0, cost);
  expect(result.rows.map((r) => r.level)).toEqual([1, 3, 6]);
  expect(result.fuel).toBeGreaterThan(0);
  expect(result.ammo).toBeGreaterThan(0);
  for (const {
    empty,
    rescue,
    escort,
    hauling,
    mining,
    salvage,
    bounty,
  } of result.rows) {
    expect(empty.net).toBe(-result.fuel);
    expect(rescue.kits).toBe(result.kit);
    expect(escort.gross).toBe(0);
    expect(escort.kits).toBe(0);
    expect(bounty.repair).toBeGreaterThan(0);
    expect(bounty.ammo).toBe(result.ammo);
    for (const r of [hauling, mining, salvage]) expect(r.gross).toBe(0);
    for (const r of [empty, rescue, escort, hauling, mining, salvage, bounty])
      expect(r.net).toBe(r.gross - result.fuel - r.ammo - r.repair - r.kits);
  }
  const [row] = flightIncome(
    [],
    [{ ...unpaid, deposit: startingCredits(), credits: 28 }],
    1,
    1,
    cost,
  ).rows;
  expect(row?.escort.gross).toBeGreaterThan(0);
  expect(row?.hauling.gross).toBe(28);
}, 120000);
