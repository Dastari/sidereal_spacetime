import { expect, test } from "vitest";
import { prefabById } from "@sidereal/content/prefabs";
import { compilePrefabShipSystems } from "./prefab-ship-systems";
import {
  SHIP_SHIELD,
  shieldEndurance,
  shieldStrength,
} from "./shield-endurance";
import { shipOuterAreaM2 } from "./ship-outer-area";

const MD = { sizeClass: "MD", capacityHp: 2400, rechargePerS: 60 } as const;
const planOf = (id: string) => prefabById(id)!;
const side = (id: string) => {
  const { defense } = compilePrefabShipSystems(
    planOf(id),
    "ship-components-v1@4",
  ).report;
  return defense.shieldPerM2!.chargePerM2 * SHIP_SHIELD.sideM2;
};

test("a second generator doubles the shield, a hull twice as large halves it", () => {
  const one = shieldStrength([MD], 900);
  expect(shieldStrength([MD, MD], 900)).toEqual({
    chargePerM2: one.chargePerM2 * 2,
    rechargePerM2S: one.rechargePerM2S * 2,
  });
  expect(shieldStrength([MD], 1800).chargePerM2).toBe(one.chargePerM2 / 2);
});

test("the ships of the approved fights keep the sides they had", () => {
  expect(side("fed.m.wayfarer-plan") / 300).toBeCloseTo(1, 1);
  expect(side("fed.l.bastion-plan") / 812.5).toBeCloseTo(1, 1);
  expect(side("fed.s.wren-plan")).toBe(0);
});

test("the outside of a ship grows with its hull", () => {
  const [shuttle, starter, wayfarer, bastion] = [
    "fed.s.shuttle-plan",
    "fed.s.wren-plan",
    "fed.m.wayfarer-plan",
    "fed.l.bastion-plan",
  ].map((id) => shipOuterAreaM2(planOf(id)));
  expect(shuttle).toBeGreaterThan(80);
  expect(starter).toBeGreaterThan(shuttle! * 2);
  expect(wayfarer).toBeGreaterThan(starter! * 2);
  expect(bastion).toBeGreaterThan(wayfarer! * 1.5);
});

test("a load below the recharge is held for ever, a stronger one for as long as the charge lasts", () => {
  const shield = { chargePerM2: 2, rechargePerM2S: 0.1 };
  expect(
    shieldEndurance(shield, { kind: "plasma", perM2S: 0.08 }).failsInS,
  ).toBe(Infinity);
  const heart = shieldEndurance(shield, { kind: "plasma", perM2S: 0.16 });
  expect(heart.holds).toBe(false);
  expect(heart.failsInS).toBeCloseTo(20);
  const none = { chargePerM2: 0, rechargePerM2S: 0 };
  expect(shieldEndurance(none, { kind: "plasma", perM2S: 0.01 })).toMatchObject(
    { holds: false, failsInS: 0 },
  );
});
