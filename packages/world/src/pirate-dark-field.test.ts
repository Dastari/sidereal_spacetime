import { expect, test } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { levelStart } from "@sidereal/sim/progression";
import { spatialCell } from "@sidereal/sim/spatial-cells";
import * as worldModule from "./index";
import { addGridCrate } from "./grid-storage-test-fixture";
import { pilotedShip } from "./pilot-test-support";
import { PIRATE_BASES } from "./pirate-ships";
import { FED_WAYFARER_PLAN_PIN, FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { saveShipMotion } from "./ship-place";
import { readState, save } from "./ship-strike";

const shipCell = (at: { x: number; y: number }) => {
  const { cellX, cellY } = spatialCell(at);
  return { cellX: BigInt(cellX), cellY: BigInt(cellY) };
};
const BASE = PIRATE_BASES.find(({ id }) => id === "dark-field")!;

/** One player with cargo in the clearing of the dark field, between its real rocks. */
function visit(subject: string, pin = FED_WREN_PLAN_PIN, level = 12) {
  const ship = pilotedShip(subject, pin),
    { db, shipId, characterId } = ship,
    { x, y, systemId } = ship.motion(),
    host = { x: x + 30_000, y: y + 30_000, heading: 0 };
  ship.operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      ...{ stationId: "keystone", planId: KEYSTONE_PLAN.id, name: "Keystone" },
      ...{ planRevision: KEYSTONE_PLAN.revision, systemId, factionId: "" },
      ...{ ...host, stage: "public", revision: 1n, updatedMicros: 0n },
    });
    ctx.db.characterProgress.characterId.delete(characterId);
    ctx.db.characterProgress.insert({
      ...{ characterId, experience: BigInt(levelStart(level)) },
      ...{ treeRevision: 0n, lastOperationId: "", day: 0, dayBonus: 0 },
      ...{ hourStartMicros: 0n, hourPaid: 0, gainSequence: 0n, gainDeed: "" },
      ...{ gainSkill: "", gainAmount: 0, gainMicros: 0n },
    });
    addGridCrate(ctx.db, shipId, `${subject}-crate`);
    ctx.db.inventoryItem.insert({
      grade: 1,
      ...{ id: `${subject}-ore`, characterId: "", quantity: 20 },
      ...{ containerId: `${subject}-crate`, definitionId: "iron-ore" },
      ...{ equipmentSlot: "", x: 0, y: 0, rotated: false },
    });
  });
  ship.operator((ctx) =>
    worldModule.operatorApplySystemFields(ctx, {
      ...{ operationId: `${subject}-rocks`, system: "dark-field" },
      ...{ dryRun: false, expectedRevision: 0n },
    }),
  );
  // No patrol of Keystone flies this far, so none has to be on.
  ship.operator((ctx) =>
    worldModule.operatorSetPirateBase(ctx, {
      ...{ operationId: `${subject}-base`, baseId: BASE.id },
      ...{ on: true, ships: 1 },
    }),
  );
  ship.move({ x: host.x + BASE.x, y: host.y + BASE.y, vx: 0, vy: 0 });
  const pirate = () => [...db.pirateShip.iter()][0];
  return {
    ...{ ...ship, pirate },
    news: () =>
      (
        worldModule.ownPirateNotices as unknown as (
          ctx: object,
        ) => { stage: string; tooSmall: boolean; fromLevel: number }[]
      )(ship.harness.viewContext(ship.pilot.auth))[0],
    until(done: () => boolean, most: number) {
      for (let i = 0; i < most; i += 2) {
        if (done()) return i;
        ship.stepWorldTicks(2);
      }
      throw Error(`Not within ${most} ticks: ${pirate()?.stage}`);
    },
  };
}

test("the Marauder in the dark field finds its way between the rocks to a Wayfarer, warns it and attacks", () => {
  const v = visit("dark-m", FED_WAYFARER_PLAN_PIN);
  v.until(() => !!v.pirate(), 160);
  const { shipId } = v.pirate()!;
  v.until(() => v.pirate()!.stage === "warning", 2_400);
  expect(v.news()).toMatchObject({ stage: "warning", tooSmall: false });
  v.until(() => v.pirate()!.stage === "attack", 440);
  v.until(
    () => [...v.db.shipVoxelDamage.by_ship.filter(v.shipId)].length > 0,
    1_000,
  );
  // Its missiles too, not only its guns.
  expect(
    [...v.db.shipWeaponCycle.by_ship.filter(shipId)].map((c) => c.mountId),
  ).toContain("missiles");
  // It has not flown into anything.
  expect([...v.db.shipVoxelDamage.by_ship.filter(shipId)]).toEqual([]);
}, 240_000);

test("it spares a small ship, whoever flies it, until that one shoots", () => {
  const v = visit("dark-s", FED_WREN_PLAN_PIN, 20);
  v.until(() => !!v.pirate(), 160);
  // It comes from 1,500 m away and is in no hurry; put it in sight, as it would be two minutes later.
  const { shipId } = v.pirate()!,
    { x, y } = v.motion();
  v.operator((ctx) =>
    saveShipMotion(ctx.db, {
      ...shipMotionOf<ShipMotionRow>(ctx.db, shipId)!,
      ...shipCell({ x, y: y + 380 }),
      ...{ x, y: y + 380, vx: 0, vy: 0, omega: 0 },
    }),
  );
  v.until(() => v.pirate()!.stage === "watching", 40);
  expect(v.news()).toMatchObject({ stage: "watching", tooSmall: true });
  v.stepWorldTicks(25 * 20);
  expect(v.pirate()!.stage).toBe("watching");
  v.operator((ctx) => {
    const state = readState(ctx, shipId);
    save(ctx, {
      ...state,
      attacker: v.shipId,
      untilMicros: ctx.timestamp.microsSinceUnixEpoch + 5_000_000n,
    });
  });
  v.until(() => v.pirate()!.stage === "attack", 20);
}, 240_000);
