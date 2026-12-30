import { expect, test } from "vitest";
import { pilotedShip } from "./pilot-test-support";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { stepShipHazards } from "./ship-hazards";
import { vitalsView } from "./combat-damage";
import { radiationStep } from "./crew-radiation";
import { starHazard } from "@sidereal/sim/stellar-radiation";

test("an unshielded Wren wears outside, then on its hull, before the crew take a hit", () => {
  const ship = pilotedShip("radiation", FED_WREN_PLAN_PIN, 281);
  const { db, shipId, characterId } = ship;
  const { systemId } = ship.motion();
  const star = [...db.systemBody.by_system.filter(systemId)].find(
    (b) => b.kind === "star",
  )!;
  const at = db.bodyWorldMotion.bodyId.find(star.id)!;
  ship.move({ x: at.x, y: at.y });
  const step = () => {
    ship.advanceMicros(2_000_000n);
    ship.operator((ctx) =>
      stepShipHazards(ctx, ctx.timestamp.microsSinceUnixEpoch - 2_000_000n),
    );
  };
  const dose = () => db.characterRadiation.characterId.find(characterId);
  const hull = () => [...db.shipVoxelDamage.by_ship.filter(shipId)];
  const parts = () => [...db.shipComponentDamage.by_ship.filter(shipId)];
  const health = () =>
    db.characterVitals.characterId.find(characterId)?.health ?? 100;
  // Standing up partway through the warning neither stops it nor restarts the clock.
  for (let i = 0; i < 5; i++) step();
  const warned = db.shipRadiation.shipId.find(shipId)!.toldMicros;
  ship.helm(false);
  for (let i = 0; i < 5; i++) step();
  expect(db.shipRadiation.shipId.find(shipId)?.toldMicros).toBe(warned);
  expect(parts()).toHaveLength(0);
  for (let i = 0; i < 30 && !parts().length; i++) step();
  expect(parts()).toHaveLength(1);
  expect(hull()).toHaveLength(0);
  expect(dose()).toBeFalsy();
  step();
  expect(hull().length).toBeGreaterThan(0);
  expect(dose()?.dose).toBeGreaterThan(0);
  expect(health()).toBe(100);
  const other = ship.connectDevPlayer("other");
  ship.enterPlayer(other, "Other");
  expect(
    vitalsView(ship.harness.viewContext(other.auth))[0]?.radiationDose,
  ).toBe(0);
  expect(
    vitalsView(ship.harness.viewContext(ship.pilot.auth))[0]?.radiationExposed,
  ).toBe(true);
  for (let i = 0; i < 70 && health() === 100; i++) step();
  expect(health()).toBeLessThan(100);
  expect(parts().every((p) => p.hp >= p.maxHp * 0.25)).toBe(true);
  expect(hull().every((c) => c.integrity >= 0.25)).toBe(true);
  ship.move({ x: at.x + 50_000 });
  const left = health();
  for (let i = 0; i < 26; i++) step();
  expect(dose()).toBeFalsy();
  expect(health()).toBe(left);
}, 60000);

test("EVA uses the person's position and only a worn pressure suit reduces the dose", () => {
  const ship = pilotedShip("eva-radiation", FED_WREN_PLAN_PIN, 282);
  const { characterId, db } = ship,
    { systemId } = ship.motion();
  const star = starHazard({ id: "star", x: 0, y: 0, reachM: 6000, perS: 60 });
  const dose = () =>
    db.characterRadiation.characterId.find(characterId)?.dose ?? 0;
  const step = (x: number, suit: boolean) => {
    ship.advanceMicros(2_000_000n);
    ship.operator((ctx) => {
      const testCtx = {
        ...ctx,
        db: {
          characterRadiation: ctx.db.characterRadiation,
          character: ctx.db.character,
          stationVisit: ctx.db.stationVisit,
          characterVitals: ctx.db.characterVitals,
          evaBody: { iter: () => [{ characterId, systemId, x, y: 0 }] },
          inventoryItem: {
            by_character: {
              filter: () => [
                {
                  definitionId: "wardrobe-suit-body",
                  equipmentSlot: suit ? "uniform" : "",
                },
              ],
            },
          },
        },
      } as unknown as typeof ctx;
      const r = radiationStep(testCtx, ctx.timestamp.microsSinceUnixEpoch);
      r.outside(systemId, [star]);
      r.finish();
    });
  };
  step(7000, false);
  expect(dose()).toBe(0);
  step(3000, false);
  const first = dose();
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThan(50);
  step(3000, true);
  expect(dose() - first).toBeCloseTo(first * 0.2);
  // Closer to the star follows the same steep curve: suited EVA right over the star takes far more than at half reach.
  const beforeNear = dose();
  step(0, true);
  expect(dose() - beforeNear).toBeGreaterThan(first * 5);
}, 60000);
