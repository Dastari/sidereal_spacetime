import { newMapZone } from "@sidereal/content/zones";
import { prefabById } from "@sidereal/content/prefabs";
import { SHIELD_SECTORS } from "@sidereal/sim/combat-damage";
import { SHIELD_FIELD_M2, SHIP_SHIELD } from "@sidereal/sim/shield-endurance";
import { plannedShield } from "@sidereal/sim/ship-outer-area";
import { expect, test } from "vitest";
import {
  createHarmQuestion,
  hazardWarning,
  knownHazards,
  shieldNow,
} from "./star-radiation";

const area = (look: string) => [
  {
    ...newMapZone("a"),
    ...{ name: "Somewhere", shape: "ellipsoid" as const, x: 1000, y: 0 },
    ...{ width: 800, length: 800, depth: 800, height: 0, ambience: { look } },
  },
];

test("the pilot is asked before the autopilot flies into a field that hurts", () => {
  const ask = createHarmQuestion(),
    ship = { x: 0, y: 0 },
    inside = { x: 1000, y: 0 },
    storm = area("plasma-storm");
  expect(ask(inside, ship, storm, 0)).toContain("Somewhere");
  // The same order again is the yes, but only soon, and only to the same place.
  expect(ask(inside, ship, storm, 3_000)).toBeUndefined();
  expect(ask(inside, ship, storm, 4_000)).toBeTruthy();
  expect(ask({ x: 1200, y: 0 }, ship, storm, 5_000)).toBeTruthy();
  expect(ask({ x: 1200, y: 0 }, ship, storm, 60_000)).toBeTruthy();
  // Nothing to ask: outside, already in it, or a field that does no harm.
  expect(ask({ x: 0, y: 900 }, ship, storm, 0)).toBeUndefined();
  expect(ask({ x: 1200, y: 0 }, inside, storm, 0)).toBeUndefined();
  expect(ask(inside, ship, area("grey-fog"), 0)).toBeUndefined();
});

/** What the helm of a ship is told in the heart of a storm, or before it. */
function told(
  plan: string,
  change: { emptied?: boolean; waitS?: number; outside?: boolean },
) {
  const { now } = plannedShield(prefabById(plan)!, "ship-components-v1@4"),
    capacityHp = now.chargePerM2 * SHIP_SHIELD.sideM2,
    rows = Array.from({ length: SHIELD_SECTORS }, (_, side) => {
      const low = change.emptied && side === 3;
      return {
        ...{ powered: true, capacityHp, chargeHp: low ? 0 : capacityHp },
        rechargeAtMicros: low ? BigInt((100 + (change.waitS ?? 0)) * 1e6) : 0n,
        // As the server has it: nothing for a full side, everything for the one that needs it.
        rechargePerS:
          low && !change.waitS ? now.rechargePerM2S * SHIELD_FIELD_M2 : 0,
      };
    }),
    [storm] = knownHazards([], area("plasma-storm"));
  return hazardWarning(
    { shipId: "s", starId: storm!.id, harmMicros: 0n },
    [storm!],
    { x: change.outside ? 0 : 1000, y: 0 },
    shieldNow(rows, now, 100),
  )!;
}
test("the forecast counts the generators as working and the weakest side", () => {
  const wayfarer = "fed.m.wayfarer-plan",
    bastion = "fed.l.bastion-plan";
  for (const outside of [true, false]) {
    const full = told(wayfarer, { outside });
    expect(full.notice.stage).toBe(outside ? "ahead" : "fails");
    expect(full.notice.failsInS).toBeGreaterThan(27);
    expect(full.notice.failsInS).toBeLessThan(33);
    expect(told(bastion, { outside }).notice.failsInS).toBe(Infinity);
    for (const plan of [wayfarer, bastion])
      expect(
        told(plan, { outside, emptied: true, waitS: 5 }).notice.failsInS,
      ).toBe(0);
  }
  expect(told(bastion, {}).notice.stage).toBe("holds");
  expect(told(wayfarer, {}).strain).toBeGreaterThan(1);
  expect(told(bastion, {}).strain).toBeLessThan(1);
});
