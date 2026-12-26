import { expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { plannedShield } from "@sidereal/sim/ship-outer-area";
import { shieldLines } from "./ship-shield-words";

const planned = (id: string) =>
  plannedShield(prefabById(id)!, "ship-components-v1@4");
const told = (id: string) => {
  const plan = planned(id);
  return shieldLines(plan.now, plan).map(({ value }) => value);
};

test("a ship says what its shield withstands, and what one more generator would do", () => {
  expect(told("fed.m.wayfarer-plan")).toEqual([
    "2.5 per m²",
    "Edge: stands, heart: 30 s",
    "5.1 per m². Edge: stands, heart: 4 min",
  ]);
  expect(told("fed.l.bastion-plan")[1]).toBe("Edge: stands, heart: stands");
  expect(told("fed.s.wren-plan").slice(0, 2)).toEqual([
    "None",
    "Nothing holds it off",
  ]);
});

test("damage counts in the shield that is there, and in the one with another generator", () => {
  const plan = planned("fed.m.wayfarer-plan"),
    broken = { chargePerM2: 0, rechargePerM2S: 0 };
  expect(shieldLines(broken, plan).map(({ value }) => value)).toEqual([
    "None",
    "Nothing holds it off",
    "2.5 per m². Edge: stands, heart: 30 s",
  ]);
  expect(shieldLines(undefined, plan)).toEqual([]);
});
