import { expect, test } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { STATION_DEFENCE } from "@sidereal/sim/station-defence";
import { CAPTAIN } from "@sidereal/sim/ship-captain";
import { PATROL } from "@sidereal/sim/ship-patrol";
import * as worldModule from "./index";
import { damageComponent } from "./combat-damage";
import { addGridCrate } from "./grid-storage-test-fixture";
import { pilotedShip } from "./pilot-test-support";
import { PIRATE_BASES } from "./pirate-ships";
import { FED_WREN_PLAN_PIN } from "./prefab-ship-pins";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { noteStationHit } from "./station-defence";
import { applyShipStrike } from "./ship-strike";

const BASE = PIRATE_BASES.find(({ station }) => station === "keystone")!;

/** One player with cargo in the ice field near Keystone, where pirates and the patrol are on. */
function visit(subject: string, experience = 100_000n) {
  const ship = pilotedShip(subject, FED_WREN_PLAN_PIN),
    { db, shipId } = ship,
    { x, y, systemId } = ship.motion(),
    host = { x: x + 30_000, y: y + 30_000, heading: 0 },
    set = (patrol: boolean, n: number) =>
      ship.operator((ctx) =>
        worldModule.operatorSetStationPatrol(ctx, {
          ...{ operationId: `${subject}-patrol-${n}`, on: patrol },
          stationId: "keystone",
        }),
      ),
    pirates = (on: boolean, n: number) =>
      ship.operator((ctx) =>
        worldModule.operatorSetPirateBase(ctx, {
          ...{ operationId: `${subject}-base-${n}`, baseId: BASE.id },
          ...{ on, ships: 1 },
        }),
      );
  ship.operator((ctx) => {
    ctx.db.stationPlanHost.insert({
      ...{ stationId: "keystone", planId: KEYSTONE_PLAN.id, name: "Keystone" },
      ...{ planRevision: KEYSTONE_PLAN.revision, systemId, factionId: "" },
      ...{ ...host, stage: "public", revision: 1n, updatedMicros: 0n },
    });
    ctx.db.characterProgress.characterId.delete(ship.characterId);
    ctx.db.characterProgress.insert({
      ...{ characterId: ship.characterId, experience, treeRevision: 0n },
      ...{ lastOperationId: "", day: 0, dayBonus: 0, hourStartMicros: 0n },
      ...{ hourPaid: 0, gainSequence: 0n, gainDeed: "", gainSkill: "" },
      ...{ gainAmount: 0, gainMicros: 0n },
    });
    addGridCrate(ctx.db, shipId, `${subject}-crate`);
    ctx.db.inventoryItem.insert({
      grade: 1,
      ...{ id: `${subject}-ore`, characterId: "", quantity: 20 },
      ...{ containerId: `${subject}-crate`, definitionId: "iron-ore" },
      ...{ equipmentSlot: "", x: 0, y: 0, rotated: false },
    });
  });
  // No pirate near a station that sends no help.
  expect(() => pirates(true, 1)).toThrow("patrol");
  set(true, 1);
  pirates(true, 2);
  ship.move({ x: host.x + BASE.x, y: host.y + BASE.y, vx: 0, vy: 0 });
  const pirate = () => [...db.pirateShip.iter()][0],
    patrol = () => [...db.patrolShip.iter()][0];
  return {
    ...{ ...ship, host, pirate, patrol },
    stock: () => db.stationPatrol.stationId.find("keystone")!.stock,
    at: (id: string) => shipMotionOf(db, id)!,
    news: () =>
      (
        worldModule.ownPatrolNotices as unknown as (
          ctx: object,
        ) => { stage: string; name: string }[]
      )(ship.harness.viewContext(ship.pilot.auth))[0],
    threats: () =>
      (worldModule.ownPirateNotices as unknown as (ctx: object) => object[])(
        ship.harness.viewContext(ship.pilot.auth),
      ),
    until(done: () => boolean, most: number) {
      for (let i = 0; i < most; i += 2) {
        if (done()) return i;
        ship.stepWorldTicks(2);
      }
      throw Error(
        `Not within ${most} ticks: ${pirate()?.stage} ${patrol()?.stage}`,
      );
    },
  };
}
const apart = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

test("the patrol comes when a pirate threatens a ship, warns it first, drives it off and goes home", () => {
  const v = visit("patrol-helps");
  // Its scanner has the ship from the start, 1.5 km away. It comes nearer first, and nobody hears of it.
  v.until(() => v.pirate()?.targetShipId === v.shipId, 200);
  expect(v.pirate()!.stage).toBe("patrol");
  expect(v.threats()).toEqual([]);
  v.until(() => v.pirate()!.stage === "warning", 2_400);
  expect(apart(v.at(v.pirate()!.shipId), v.motion())).toBeLessThanOrEqual(
    CAPTAIN.seesM,
  );
  expect(v.threats()).toHaveLength(1);
  expect(v.db.ship.id.find(v.shipId)).toBeDefined();
  v.until(() => !!v.patrol(), 160);
  const { shipId } = v.patrol()!;
  // It comes from the side of the station, and nobody sees it appear.
  expect(apart(v.at(shipId), v.motion())).toBeGreaterThan(
    PATROL.outOfSightM - 60,
  );
  expect(apart(v.at(shipId), v.host)).toBeLessThan(apart(v.motion(), v.host));
  expect(v.stock()).toBe(PATROL.ships - 1);
  expect(v.news()).toBeUndefined(); // Dispatch is still outside local sight.
  const came = v.until(() => v.patrol()!.stage === "warning", 1_600);
  // Help that comes after the fight is none: 24 s of fire take the helm of a small ship.
  expect(came / 20).toBeLessThan(CAPTAIN.warningS + 20);

  expect(v.news()).toMatchObject({ stage: "warning" });
  const shot = () =>
    [...v.db.shipWeaponCycle.by_ship.filter(shipId)].some(
      ({ sequence }) => sequence > 0n,
    );
  // The gun crew waits while the word stands.
  v.stepWorldTicks(PATROL.warningS * 20 - 20);
  expect([v.patrol()!.stage, shot()]).toEqual(["warning", false]);
  v.until(() => v.patrol()!.stage === "attack", 60);
  // A pirate does not stay for that.
  v.until(() => v.pirate()!.stage === "leaving", 20);
  v.until(shot, 200);
  v.until(() => ["home"].includes(v.patrol()!.stage), 1_200);
  v.until(() => !v.patrol(), 4_000);
  expect(v.db.ship.id.find(shipId)).toBeFalsy();
  expect(v.stock()).toBe(PATROL.ships);
  // Nor does the next pirate follow at once.
  v.stepWorldTicks(400);
  expect(v.pirate()).toBeUndefined();
}, 240_000);

test("whoever hits the patrol gets words, and it never turns on a player", () => {
  const v = visit("patrol-forgives");
  v.until(() => v.patrol()?.stage === "warning", 4_000);
  const { shipId } = v.patrol()!,
    hit = () =>
      v.operator((ctx) => {
        applyShipStrike(ctx, v.shipId, shipId, [0, 0], 40, "kinetic", "test");
        noteStationHit(ctx, shipId, v.shipId);
      });
  hit();
  expect([...v.db.stationCaution.iter()]).toEqual([]);
  v.stepWorldTicks(65);
  expect([...v.db.stationCaution.iter()]).toMatchObject([
    { stationId: "keystone", shipId: v.shipId, step: 1, struck: "patrol ship" },
  ]);
  for (let i = 0; i < STATION_DEFENCE.words; i++) {
    v.stepWorldTicks(STATION_DEFENCE.incidentS * 20 + 2);
    hit();
  }
  v.stepWorldTicks(65);
  // Its station has had enough. The ship itself still only deals with the pirate.
  expect([...v.db.stationAttacker.iter()]).toHaveLength(1);
  v.stepWorldTicks(100);
  expect(v.patrol()!.pirateShipId).toBe(v.pirate()!.shipId);
  expect(v.db.shipDefense.shipId.find(v.shipId)?.attacker).not.toBe(shipId);

  // The patrol shoots last, and the pirate still counts for the player who fought it.
  const pirate = v.pirate()!.shipId;
  v.move({ x: v.at(pirate).x + 200, y: v.at(pirate).y });
  v.operator((ctx) => {
    applyShipStrike(ctx, v.shipId, pirate, [0, 0], 40, "kinetic", "test");
    applyShipStrike(ctx, shipId, pirate, [0, 0], 40, "kinetic", "test");
  });
  expect(v.db.shipDefense.shipId.find(pirate)!.attacker).toBe(v.shipId);
  v.operator((ctx) => {
    for (const { id } of shipPrefabBinding(ctx.db, shipId)!.doc.mounts)
      damageComponent(ctx, shipId, "mount:" + id, 100_000, false, {
        causationId: "test",
      });
  });
  v.until(() => v.patrol()!.stage === "beaten", 200);
  expect(v.stock()).toBe(PATROL.ships - 1);
}, 240_000);

test("near a station a pirate leaves beginners alone", () => {
  const v = visit("patrol-beginner", 0n);
  v.until(() => !!v.pirate(), 400);
  v.stepWorldTicks(1_600);
  expect(v.pirate()!.stage).toBe("patrol");
  expect(v.patrol()).toBeUndefined();
}, 240_000);
